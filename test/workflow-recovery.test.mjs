import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {mkdtempDisposableSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {initWorkflows,transcriptStep} from '../lib/workflow-store.mjs';
import {workflowInvocation} from '../lib/workflow-step.mjs';
import {workflowCards,workflows} from '../lib/workflows.mjs';
import {controlRunner,recoverRunners,work} from '../lib/workflow-runner.mjs';
import {executeSequence,indexSteps,recover,selectSequence,verifySequence} from '../lib/workflow-recovery.mjs';

const cwd='/home/demo/Project';
const make=(cmd,t,overrides={})=>{
  const invocation=workflowInvocation(cmd,cwd);
  return {invocation,desktop:true,source:'Agent',ref:'record-'+t,session:'a',turn:'b',state:'completed',
    time:1700000000000+t*1000,script:invocation.script,location:cwd,outputs:[],...overrides};
};
const run='python3 collect_catalog.py --limit 3';
const publish='python3 -u render_catalog.py --output summary.html';
function memory(t,rows){
  const db=new DatabaseSync(':memory:');
  initWorkflows(db);
  t.after(()=>db.close());
  for(const s of rows)db.prepare('INSERT INTO workflow_steps VALUES(?,?)').run(s.ref,JSON.stringify(s));
  return db;
}

test('A proposal only uses one actual batch and never silently strips unsupported arguments',()=>{
  const rows=[make(run,0,{state:'failed'}),make(run,1),make(run,2),make(publish,3)];
  const card=workflowCards(rows)[0];
  const seq=selectSequence(card,indexSteps(rows));
  assert.deepEqual(seq.steps.map(s=>s.target),['collect_catalog.py','render_catalog.py']);
  assert.deepEqual(seq.steps[0].args,['--limit','3']);
  assert.match(seq.provenance,/2 failed or repeated/);
  assert.match(selectSequence(card,indexSteps([...rows.slice(0,3),make(publish,3,{turn:'other'})])).issue,/single recorded/);
  assert.match(selectSequence(card,indexSteps([...rows.slice(0,3),make(publish,3,{state:'failed'})])).issue,/successfully/);
  assert.match(selectSequence(card,indexSteps([...rows.slice(0,3),make(publish,3,{invocation:undefined})])).issue,/unsupported/);
  assert.match(selectSequence(card,indexSteps([])).issue,/No complete command/);
});

test('Inspection proposes a review without authorizing a timer, pins commands and checks every file before replay',async t=>{
  const rows=[make(run,1),make(publish,2)],db=memory(t,rows);
  const mock=async steps=>steps.map(()=>({hash:'a'.repeat(64),interpreter:'/usr/bin/python3',problem:''}));
  await recover(db,workflowCards(rows),null,mock);
  assert.equal(db.prepare('SELECT * FROM workflow_runners').get(),undefined);
  assert.equal(db.prepare('SELECT * FROM workflow_runs').get(),undefined);
  const card=workflows(db,[]).cards[0],view=card.workflow.runner;
  assert.equal(view.schedule,'');
  assert.equal(view.steps,undefined);
  assert.deepEqual(view.commands,['/usr/bin/python3 collect_catalog.py --limit 3','/usr/bin/python3 -u render_catalog.py --output summary.html']);
  const c=JSON.parse(db.prepare('SELECT data FROM workflow_recovery').get().data);
  await verifySequence(c,null,mock);
  await assert.rejects(verifySequence({...c,commands:['python other.py']},null,mock),/displayed commands/);
  await assert.rejects(verifySequence({...c,directory:'/home/demo/elsewhere'},null,mock),/displayed commands/);
  await assert.rejects(verifySequence(c,null,async s=>(await mock(s)).slice(0,1)),/changed/);
  let count=0;
  const failed=await executeSequence(c,null,5000,async()=>{count++;return {ok:false,message:'stopped'};});
  assert.equal(count,1);
  assert.match(failed.message,/Step 1 of 2 failed/);
  c.steps[0].args=['--limit','200'];
  await assert.rejects(verifySequence(c,null,mock),/invalid/);
});

test('Literal directory prefix is data only. Antigravity inference requires absolute arguments.',()=>{
  function invocation(cmd,kind='codex'){
    const hits=[],ctx={};
    transcriptStep({type:'call',command:cmd,time:99},{kind},ctx,1,hits,'cmd','');
    return ctx.workflowPending[0];
  }
  assert.equal(invocation('cd /home/demo/Daily && python3 build_report.py').invocation.directory,'/home/demo/Daily');
  assert.equal(invocation('cd ../Daily && python3 build_report.py'),undefined);
  assert.equal(invocation('cd /home/demo/Daily && python3 build_report.py && echo x'),undefined);
  const base='/home/demo/Daily/.venv/bin/python /home/demo/Daily/tools/render.py ';
  assert.equal(invocation(base+'/home/demo/Daily/inputs --out /mnt/d/weekly.html','agy').inferredFolder,true);
  assert.equal(invocation(base+'relative.json','agy'),undefined);
});

test('Windows recovers two Node steps with real arguments and cwd, then stops stale daily runs',
  {skip:process.platform!=='win32'?'Windows integration':false},async t=>{
    const tmp=mkdtempDisposableSync(join(import.meta.dirname,'..','Sample batch '));
    t.after(()=>tmp.remove());
    const file=join(tmp.path,'collect_weekly.mjs'),receipt=join(tmp.path,'sample.json');
    writeFileSync(file,"import {writeFileSync} from 'node:fs'; writeFileSync('sample.json',JSON.stringify(process.argv.slice(2)))");
    writeFileSync(join(tmp.path,'render_weekly.mjs'),"import {readFileSync} from 'node:fs'; if(readFileSync('sample.json','utf8')!=='[\"--limit\",\"4\"]')process.exit(2)");
    const rows=['node collect_weekly.mjs --limit 4','node render_weekly.mjs'].map((cmd,i)=>{
      const invocation=workflowInvocation(cmd,tmp.path);
      return make(run,i,{invocation,script:invocation.script,location:tmp.path});
    });
    const db=memory(t,rows),cards=workflowCards(rows);
    const id=cards[0].id;
    await recoverRunners(db,cards);
    const view=()=>workflows(db,[]).cards[0].workflow.runner;
    const {fingerprint}=view();
    assert.ok(view().recovered);
    assert.ok(!existsSync(receipt));
    let token;
    const action=(action,args={})=>controlRunner(db,{action,id,fingerprint,...args},
      {app:tmp.path,stateDir:tmp.path,background:async k=>{token=k;},timer:async()=>({next:''})});
    await action('run');
    assert.equal((await work(db,token)).ok,true);
    assert.deepEqual(JSON.parse(readFileSync(receipt,'utf8')),['--limit','4']);
    await action('schedule',{time:'09:45'});
    writeFileSync(file,'throw Error("new version");');
    await recoverRunners(db,cards);
    assert.equal(view().fingerprint,fingerprint);
    assert.equal((await action('daily')).ok,false);
    await action('schedule',{time:''});
    assert.notEqual(view().fingerprint,fingerprint);
    await assert.rejects(action('run'),/review/i);
  });
