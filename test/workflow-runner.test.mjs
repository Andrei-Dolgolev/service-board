import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {existsSync,readFileSync,realpathSync,writeFileSync,mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initWorkflows} from '../lib/workflow-store.mjs';
import {controlRunner,work,addRunnerDetails,syncTimers,resultLine,prepareRunner} from '../lib/workflow-runner.mjs';

const id='abcdef0123456789'.repeat(2);
const scriptBody=[
  "import {writeFileSync} from 'node:fs';",
  "writeFileSync('receipt.txt',JSON.stringify({args:process.argv.slice(2),pwd:process.cwd()}));",
  "console.log('unrelated private text');",
  "console.log('SERVICE_BOARD_RESULT 3 items added');"
].join('\n');

function fixture(t){
  const tmp=mkdtempDisposableSync(join(tmpdir(),'Board runner '));
  const db=new DatabaseSync(':memory:');
  initWorkflows(db);
  t.after(()=>{db.close();tmp.remove();});
  const script=join(tmp.path,'test & report.mjs');
  writeFileSync(script,scriptBody);
  const card=()=>({id,location:tmp.path,tags:'',evidence:[],recent:0,uses:[],workflow:{kind:'once',scripts:['never replay this'],lastSuccess:''}});
  const view=()=>addRunnerDetails(db,[card()])[0];
  const queue=[],timers=[];
  const options={app:tmp.path,stateDir:tmp.path,lookup:card,background:async token=>queue.push(token),
    timer:async request=>{timers.push(request);return {next:'2030-01-01 09:00'};}};
  const action=(action,args={})=>controlRunner(db,{action,id,script,fingerprint:view().workflow.runner?.fingerprint,...args},options);
  return {db,script,queue,timers,view,options,action};
}

test('Manual runs require explicit setup, use a literal local entry file once and append activity',async t=>{
  const {db,script,queue,view,action}=fixture(t);
  await assert.rejects(action('run'),/review/i);
  await action('configure');
  const runner=view().workflow.runner;
  assert.equal(runner.timerEnabled,false);
  assert.equal(existsSync(join(runner.directory,'receipt.txt')),false);
  await action('run',{script:'untrusted.mjs',args:['--override'],command:'untrusted'});
  assert.equal(view().workflow.runner.state,'running');
  await assert.rejects(action('run'),/in progress/);
  await assert.rejects(action('unlink'),/in progress/);
  assert.equal(queue.length,1);
  const result=await work(db,queue[0]);
  assert.deepEqual(result,{ok:true,message:'3 items added'});
  const receipt=JSON.parse(readFileSync(join(runner.directory,'receipt.txt'),'utf8'));
  assert.deepEqual(receipt,{args:[],pwd:runner.directory});
  assert.equal(view().workflow.runner.script,realpathSync.native(script));
  assert.equal(view().workflow.runner.state,'completed');
  assert.equal(view().uses[0].source,'Service Board');
  assert.doesNotMatch(JSON.stringify(view()),/unrelated private/);
  await assert.rejects(work(db,queue[0]),/claimed/);
  await action('unlink');
  assert.equal(view().workflow.runner,undefined);
  assert.equal(view().uses.length,1);
});

test('Manual and daily workers fail closed when a script changes, including while queued',async t=>{
  const {db,script,queue,action,view}=fixture(t);
  await action('configure');
  await action('schedule',{time:'09:00'});
  await action('run');
  writeFileSync(script,scriptBody+'\n// changed');
  assert.match(view().workflow.runner.problem,/changed/);
  assert.equal((await work(db,queue[0])).ok,false);
  assert.equal((await action('daily')).ok,false);
  assert.equal(view().workflow.runner.state,'failed');
  await assert.rejects(action('run'),/changed/);
  await assert.rejects(action('configure'),/schedule/);
  await action('schedule',{time:''});
  const fingerprint=view().workflow.runner.fingerprint;
  await action('configure');
  await assert.rejects(action('run',{fingerprint}),/review/i);
  assert.equal(existsSync(join(view().workflow.runner.directory,'receipt.txt')),false);
});

test('Daily task lifecycle with simulated Windows scheduler and actual isolated JS entry point',async t=>{
  const {db,action,timers,view}=fixture(t);
  await action('configure');
  await assert.rejects(action('daily'),/disabled/);
  await assert.rejects(action('schedule',{time:'24:01'}),/24-hour/);
  await action('schedule',{time:'09:00'});
  assert.equal(timers.length,1);
  assert.equal(view().workflow.runner.schedule,'09:00');
  assert.equal((await action('daily')).ok,true);
  assert.match(view().uses[0].why,/Daily/);
  await syncTimers(db,'fake',async()=>[{...timers[0],enabled:false}]);
  assert.equal(view().workflow.runner.timerEnabled,false);
  await assert.rejects(action('daily'),/disabled/);
  await action('schedule',{time:'13:00'});
  await action('schedule',{time:''});
  assert.equal(timers.at(-1).time,'');
  await assert.rejects(action('daily'),/disabled/);
});

test('Failed registration rolls back and the worker records a nonzero exit without capturing output',async t=>{
  const {db,script,options,queue,view,action}=fixture(t);
  writeFileSync(script,"console.log('sensitive output'); process.exitCode=2");
  await action('configure');
  options.timer=async()=>{throw Error('offline');};
  await assert.rejects(action('schedule',{time:'09:00'}),/offline/);
  assert.equal(view().workflow.runner.schedule,'');
  await action('run');
  assert.equal((await work(db,queue[0])).ok,false);
  assert.equal(view().workflow.runner.message,'Script exited with code 2.');
  assert.doesNotMatch(JSON.stringify(view()),/sensitive output/);
});

test('Refuse unsafe paths, unknown cards and external tasks, redact log data',async t=>{
  const {options,action}=fixture(t);
  for(const file of ['relative.py','\\\\host\\share\\job.py','https://invalid/job.js',join(tmpdir(),'file.bat')])
    assert.throws(()=>prepareRunner(file));
  options.lookup=()=>({workflow:{kind:'scheduled'}});
  await assert.rejects(action('configure'),/read-only/);
  options.lookup=()=>null;
  await assert.rejects(action('configure'),/workflow/);
  assert.equal(resultLine('SERVICE_BOARD_RESULT token=123'),'');
  assert.equal(resultLine('SERVICE_BOARD_RESULT https://example.invalid'),'');
  assert.equal(resultLine('ordinary stdout'),'');
});
