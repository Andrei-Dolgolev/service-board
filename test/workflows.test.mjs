import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {activity} from '../lib/activity.mjs';
import {openCatalog} from '../lib/catalog.mjs';
import {desktopSteps,localLinks,storeSchedules} from '../lib/workflow-store.mjs';
import {workflows,workflowCards} from '../lib/workflows.mjs';
import {turns} from '../lib/funes.mjs';
import {snapshot,saveService} from '../lib/history.mjs';

const cwd='C:/Dev/Workspace One';
const scratch='C:/Users/demo/.codex/visualizations/2025/03/22/baaf0123-1234-5432-faed-baaf01234567';
const ts=Date.parse('2025-03-22T11:00:00Z');
const agent='Codex Desktop';
function make(t){
  const tmp=mkdtempDisposableSync(join(tmpdir(),'workflow-history-'));
  const root=join(tmp.path,'.codex','sessions');
  mkdirSync(root,{recursive:true});
  const source={label:'Codex',kind:'codex',root};
  const catalog=openCatalog(tmp.path), tracker=activity(tmp.path);
  const history=new DatabaseSync(join(root,'..','thread_history_1.sqlite'));
  history.exec('CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,item_id TEXT,created_at_ms INTEGER,item_type TEXT,item_json TEXT)');
  let seq=0;
  const put=(type,body,turn='a',thread='abc')=>history.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?,?)')
    .run(thread,turn,'cmd-'+(++seq),ts+seq*1000,type,JSON.stringify(body));
  const run=(file,turn='a',opts={},thread)=>put('commandExecution',{
    command:'& "C:/Program Files/Runtime/python.exe" "'+scratch+'/'+file+'.py" --language INTERNAL_ARG',
    cwd,status:'completed',exitCode:0,aggregatedOutput:'PRIVATE_STDOUT',...opts},turn,thread);
  const answer=(text,turn='a')=>put('agentMessage',{text,phase:'final_answer'},turn);
  const scan=async()=>{
    await desktopSteps(tracker.db,source,new Map([['abc',agent]]));
    return workflows(tracker.db,tracker.getRuns()).cards;
  };
  t.after(()=>{tracker.close();catalog.close();history.close();tmp.remove();});
  return {run,answer,scan,history,tracker,catalog,root};
}

test('Desktop backfill recovers a dated feed from unrelated project names and a later answer',async t=>{
  const {run,answer,scan,tracker,catalog}=make(t);
  run('collect_orchid','a',{exitCode:1,status:'failed'});
  run('collect_orchid');
  run('render_orchid','b',{cwd:scratch},'helper');
  const before=await scan();
  assert.equal(before.length,1);
  assert.equal(before[0].workflow.outputs.length,0);
  const url=cwd+'/reports/orchid-lab-2025-01-02-to-03-22/';
  answer('PRIVATE_MESSAGE [page](<'+url+'index.html>) [feed]('+url.replaceAll(' ','%20')+'feed.xml) '+
    '[unsafe](<C:/Other/private.json>) [outside](<'+cwd+'/../escape.xml>) [config](<'+cwd+'/.env.json>)');
  const [card,...rest]=await scan();
  assert.equal(rest.length,0);
  assert.equal(card.id,before[0].id);
  assert.equal(card.name,'Orchid Lab · RSS feed');
  assert.equal(card.count,3);
  assert.equal(card.workflow.state,'completed');
  assert.equal(card.workflow.scripts.length,2);
  assert.deepEqual(card.workflow.outputs.map(p=>p.split('\\').at(-1)),['index.html','feed.xml']);
  assert.equal(card.start,'');
  assert.equal(card.url,'');
  assert.deepEqual(await scan(),[card]);
  assert.equal(snapshot(catalog,tracker,'orchid').services.length,0);
  assert.equal(snapshot(catalog,tracker,'orchid','',true).services[0].id,card.id);
  assert.throws(()=>saveService(catalog,tracker,{id:card.id,name:'Override'}));
  const docs=turns([],[card]);
  assert.match(docs[0].blocks[0].text,/Orchid Lab/);
  const stored=tracker.db.prepare('select data from workflow_steps').all();
  assert.doesNotMatch(JSON.stringify([stored,card,docs]),/PRIVATE_|INTERNAL_ARG|escape.xml|\.env|private.json/);
});

test('Scoped links and subject matching split independent exports sharing a folder and turn',async t=>{
  const {run,answer,scan}=make(t);
  run('collect_coral');run('collect_lilac');
  answer('[A](<'+cwd+'/coral/news.html>) [B](<'+cwd+'/lilac/feed.xml>) [other](<'+cwd+'/else.html>)');
  // Use two index pages to match the output folders explicitly.
  answer('[A](<'+cwd+'/coral/index.html>) [B](<'+cwd+'/lilac/feed.xml>) [other](<'+cwd+'/else.html>)');
  answer('[irrelevant](<'+cwd+'/another.html>)','unrelated');
  const cards=await scan();
  assert.equal(cards.length,2);
  for(const name of ['coral','lilac']){
    const card=cards.find(c=>c.workflow.scripts[0].includes(name));
    assert.equal(card.workflow.outputs.length,1);
    assert.ok(card.workflow.outputs[0].includes(name));
  }
  assert.deepEqual(localLinks('[x](https://example.test/a.html) [y](<C:/Dev/Workspace One2/b.xml>)',
    [{location:cwd,script:cwd+'/a.py'}]),[]);
});

test('A pending execution can complete in place and has no invented running or success status',async t=>{
  const {run,scan,history}=make(t);
  run('export_larch','a',{status:'inProgress',exitCode:null});
  assert.deepEqual(await scan(),[]);
  history.exec("UPDATE thread_items SET item_json=json_set(item_json,'$.status','completed','$.exitCode',1)");
  const [failed]=await scan();
  assert.equal(failed.workflow.state,'failed');
  assert.equal(failed.workflow.lastSuccess,'');
  run('export_larch','b',{status:'cancelled',exitCode:null});
  assert.equal((await scan())[0].workflow.state,'incomplete');
});

test('Deduplicate projections by thread, retain independent and repeated invocations',()=>{
  const step={session:'a',source:agent,script:scratch+'/collect_iris.py',location:cwd,outputs:[],state:'completed',time:ts};
  const archived={thread:'a',start:'python "'+step.script+'"',location:cwd,status:'script',time:ts,source:agent};
  const [card]=workflowCards([{...step,desktop:true},step,{...step,time:ts+1100},
    {...step,session:'b',time:ts+500}], [archived]);
  assert.equal(card.count,3);
});

test('Unrelated scripts in one turn do not absorb a stray link. Explicit HTML outputs qualify.',async t=>{
  const {run,answer,scan}=make(t);
  run('daily','a',{command:'python collect_daily.py'});
  run('billing','a',{command:'python update_billing.py'});
  answer('[unrelated](<'+cwd+'/invoices.pdf>)');
  assert.deepEqual(await scan(),[]);
  run('report','b',{command:'python export_report.py --output home.html'});
  const [card]=await scan();
  assert.equal(card.name,'Home');
  assert.equal(card.workflow.scripts.length,1);
});

test('An extensionless tool can match an exact scheduler path',async t=>{
  const {run,scan,tracker}=make(t);
  const location='/home/demo/ops',script=location+'/tools/run-hourly';
  storeSchedules(tracker.db,{items:[{id:'hourly',name:'Hourly reports',scheduler:'Scheduler',
    script,location,state:'Enabled',schedule:'Every hour',outcome:'Unknown'}]});
  run('hourly','a',{command:'./tools/run-hourly',cwd:location});
  const [scheduled]=await scan();
  assert.equal(scheduled.count,1);
  assert.equal(scheduled.workflow.kind,'scheduled');
});

test('JSONL script results with named XML files stay separate from services and untrusted text',async t=>{
  const {tracker,root}=make(t);
  const source={kind:'claude',label:'Claude Code',root};
  const parts=[['assistant',{type:'tool_use',name:'Bash',id:'id-1',input:{command:'python export_news.py --output news.xml'}}],
    ['user',{type:'tool_result',tool_use_id:'id-1',content:'PRIVATE_RESULT',is_error:false}]];
  writeFileSync(join(root,'session.jsonl'),parts.map(([type,part])=>JSON.stringify({type,cwd,timestamp:ts,message:{role:type,content:[part]}})+'\n').join(''));
  await tracker.scan(source);await tracker.scan(source);
  const cards=workflows(tracker.db,tracker.getRuns()).cards;
  assert.equal(cards.length,1);
  assert.equal(cards[0].uses[0].source,source.label);
  assert.match(cards[0].workflow.outputs[0],/news.xml$/);
  assert.doesNotMatch(JSON.stringify(cards),/PRIVATE_RESULT/);
  assert.ok(!tracker.getRuns().some(r=>r.status==='ready'));
});

test('Only an exact scheduler path can link an invocation, and missed runs remain visible',t=>{
  const {tracker}=make(t);
  const item={id:'rotate',name:'Rotate reports',scheduler:'Scheduler',script:'/home/demo/ops/rotate.py',
    location:'/home/demo/ops',state:'Disabled',last:ts,next:ts+10000,outcome:'Interrupted',schedule:'Daily',missed:4};
  const step={session:'a',source:'Claude',script:item.script,location:item.location,outputs:[],state:'completed',time:ts+1};
  const [card]=workflowCards([step,{...step,script:'/home/demo/else/rotate.py'}],[],[item]);
  assert.equal(card.count,2);
  assert.equal(card.workflow.state,'disabled');
  assert.equal(card.workflow.next,'');
  assert.equal(card.workflow.lastSuccess,'');
  assert.match(card.workflow.outcome,/4 missed/);
  storeSchedules(tracker.db,{items:[{...item,last:0,outcome:'Unknown'}],checks:[]});
  assert.deepEqual(workflows(tracker.db,[]).cards[0].uses,[]);
  storeSchedules(tracker.db,{items:[],checks:[]});
  assert.deepEqual(workflows(tracker.db,[]).cards,[]);
});
