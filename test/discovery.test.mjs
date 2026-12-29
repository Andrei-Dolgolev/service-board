import test from 'node:test';
import assert from 'node:assert/strict';
import {accept} from '../lib/activity.mjs';
import {parseHits,turns} from '../lib/funes.mjs';
import {commandText,scanCommands} from '../lib/codex-db.mjs';
import {mkdtempDisposableSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {serviceView} from '../lib/history.mjs';

const cwd='/home/demo/atlas',timestamp='2026-04-04T08:00:00Z';
test('Only completed Codex image jobs with a saved path contribute file evidence',async t=>{
  const tmp=mkdtempDisposableSync(join(tmpdir(),'board-image-'));
  t.after(()=>tmp.remove());
  const home=join(tmp.path,'.codex');
  mkdirSync(home);
  const db=new DatabaseSync(join(home,'thread_history_1.sqlite'));
  db.exec('create table thread_items(thread_id,item_id,created_at_ms,item_json,item_type)');
  const insert=db.prepare("insert into thread_items values('session',?,1234,?,'imageGeneration')");
  const id='00000000-0000-0000-0000-000000000000';
  const path='/home/demo/.codex/generated_images/'+id+'/call-'+id+'.png';
  insert.run('a',JSON.stringify({status:'completed',savedPath:path,revisedPrompt:'PRIVATE'}));
  insert.run('b',JSON.stringify({status:'generating',savedPath:path}));
  insert.run('c',JSON.stringify({status:'completed',savedPath:'/tmp/untrusted.png'}));
  db.close();
  const files=[];
  const state=await scanCommands(join(home,'sessions'),null,()=>assert.fail(),(...args)=>files.push(args));
  assert.deepEqual(files,[['session','a',1,1234,path]]);
  assert.deepEqual(state.pending,[2]);
  assert.doesNotMatch(JSON.stringify(state),/PRIVATE|untrusted|session/);
});
function execute(cmd,result,id='a'){
  const hits=[],context={pending:[],cwd},source={kind:'codex',file:'one.jsonl',label:'Codex'};
  accept(JSON.stringify({type:'function_call',name:'exec_command',timestamp,call_id:id,arguments:{cmd}}),1,source,context,hits);
  accept(JSON.stringify({type:'function_call_output',timestamp,call_id:id,...result}),2,source,context,hits);
  return hits.filter(r=>!r.fail);
}
test('An inline Python invocation records the task and no source, stdout or secret',()=>{
  const cmd="python3 - <<'PY'\nPath('report.html').write_text('REDACTED')\nPY";
  const [file]=execute(cmd,{exit_code:0,output:'HIDDEN'});
  assert.equal(file.artifact,cwd+'/report.html');
  assert.equal(file.start,'');
  assert.doesNotMatch(JSON.stringify(file),/REDACTED|HIDDEN/);
  const [multiple]=execute(cmd+'\necho done',{exit_code:0});
  assert.equal(multiple.status,'script');
  assert.equal(multiple.artifact,undefined);
  assert.deepEqual(execute(cmd,{exit_code:1}),[]);
  assert.deepEqual(execute(cmd,{output:'Documentation'}),[]);
  assert.deepEqual(execute("echo '"+cmd+"'",{exit_code:0}),[]);
  assert.deepEqual(execute(cmd.replace('report.html','secret-token.html'),{exit_code:0}),[]);
});
test('A project script with an output argument is a target, never a creation claim',()=>{
  assert.equal(execute('python draw.py -o graph.svg',{exit_code:0})[0].family,'Script output target');
  assert.equal(execute('python app.py',{exit_code:0})[0].status,'script');
  assert.equal(execute('python draw.py -o graph.svg',{exit_code:1}).length,0);
  assert.equal(execute('python draw.py -o graph.svg',{output:'still pending'}).length,0);
});
test('AGY absolute Python previews without cwd keep their script and document identities',()=>{
  const src={kind:'agy',label:'Antigravity',file:'id/.system_generated/logs/transcript.jsonl'};
  const context={pending:[],cwd:''},hits=[];
  function run(i,doc){
    const row={created_at:timestamp,source:'MODEL',status:'DONE',step_index:i,type:'PLANNER_RESPONSE',
      tool_calls:[{name:'run_command',args:{CommandLine:'/usr/bin/python3 /home/demo/tools/board.py /home/demo/'+doc+'.yaml --port 6420'}}]};
    accept(JSON.stringify(row),i,src,context,hits);
    accept(JSON.stringify({...row,type:'GENERIC',step_index:i+1,status:'RUNNING',content:'Started background task'}),i+1,src,context,hits);
  }
  run(0,'first');run(3,'second');run(5,'first');
  assert.deepEqual(serviceView(hits).map(c=>c.count).sort(),[1,2]);
  assert.ok(hits.every(h=>h.status==='process'&&h.port===6420&&h.location==='/home/demo/tools'));
});
test('Funes search projects only normalized local runs and matches current IDs',()=>{
  const [run]=execute('node api.js --port 3010',{output:'Listening on localhost:3010\nPRIVATE STDOUT',exit_code:0});
  const docs=turns([run,...['tool','contact','attempt'].map(status=>({...run,status,name:'DO NOT INDEX'}))]);
  const key=docs[0].session_id;
  assert.equal(docs.length,1);
  assert.equal(docs[0].blocks[0].block_type,'tool_use');
  assert.equal(docs[0].cwd,undefined);
  assert.doesNotMatch(JSON.stringify(docs),/PRIVATE|DO NOT INDEX|\.jsonl/);
  const line='[2026-04-04T08:00:00Z] service-board /abcd tool_use  score=0.017  → get '+key+' --from 0 --to 3 --memory local · api.js';
  assert.deepEqual(parseHits([line,line,'→ get '+key,line.replace('service-board','other')].join('\n'),docs),[run.identity]);
  assert.deepEqual(parseHits(line,[]),[]);
});
test('PowerShell and Bash command projections are decoded as text without evaluation',()=>{
  assert.equal(commandText('"C:\\Program Files\\PowerShell\\pwsh.exe" -NoProfile -Command "node web.js"'),'node web.js');
  assert.equal(commandText("powershell.exe -Command 'node web.js'"),'node web.js');
  assert.equal(commandText("/bin/bash -lc 'python -m http.server 7021'"),'python -m http.server 7021');
  const results=execute('python -m http.server 7021',{exit_code:143,output:'Serving HTTP on 0.0.0.0 port 7021'});
  assert.equal(results[0].status,'ready');
  assert.equal(serviceView(results)[0].url,'http://127.0.0.1:7021/');
  assert.deepEqual(execute('python -m http.server 7021',{exit_code:143,output:'Address already in use'}),[]);
});
