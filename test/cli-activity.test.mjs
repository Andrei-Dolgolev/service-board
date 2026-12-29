import assert from 'node:assert/strict';
import test from 'node:test';
import {join} from 'node:path';
import {mkdtempDisposableSync, writeFileSync, mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
const cli=join(import.meta.dirname,'..','board.mjs');
test('Desktop connects only the supplied agent history directory via structured input',t=>{
  const dir=mkdtempDisposableSync(join(tmpdir(),'board-connection-'));
  t.after(()=>dir.remove());
  const env={SERVICE_BOARD_HOME:join(dir.path,'index'),USERPROFILE:dir.path,HOME:dir.path,SystemRoot:process.env.SystemRoot};
  const root=join(dir.path,'Agent history & notes','sessions');
  mkdirSync(root,{recursive:true});
  const invoke=(kind,input)=>spawnSync(process.execPath,[cli,'add',kind,'--input'],{encoding:'utf8',env,input:JSON.stringify(input)});
  if(process.platform==='win32'){
    const first=invoke('codex',{root});
    assert.equal(first.status,0,first.stderr);
    const {id}=JSON.parse(first.stdout);
    assert.ok(id);
    assert.equal(JSON.parse(invoke('codex',{root}).stdout).id,id);
    const status=spawnSync(process.execPath,[cli,'status','--all','--json'],{encoding:'utf8',env});
    const source=JSON.parse(status.stdout).sources[0];
    assert.equal(source.id,id);
    assert.equal(source.root,root);
    assert.equal(source.kind,'codex');
  }
  for (const supplied of [null,{}, {root:32},{root:'relative'},{root:'D:\\logs" --root extra'},{root:'D:\\one\\..\\two'}])
    assert.notEqual(invoke('codex',supplied).status,0);
  assert.notEqual(invoke('folder',{root}).status,0);
});
test('Normal board add and find need no repository and limit history to the selected year',t=>{
  const dir=mkdtempDisposableSync(join(tmpdir(),'board-usage-cli-'));
  t.after(()=>dir.remove());
  const env={SERVICE_BOARD_HOME:join(dir.path,'index'),USERPROFILE:dir.path,HOME:dir.path,SystemRoot:process.env.SystemRoot,CODEX_HOME:join(dir.path,'agent')};
  const source=join(env.CODEX_HOME,'sessions');
  mkdirSync(source,{recursive:true});
  const rows=[{type:'session_meta',payload:{cwd:'/home/demo/preview'}}];
  for(const year of ['2024','2025']){
    const timestamp=year+'-11-05T12:15:00Z',call_id='session-'+year;
    rows.push({timestamp,type:'response_item',payload:{type:'function_call',name:'exec_command',call_id,arguments:JSON.stringify({cmd:'npm run dev -- --port 4123'})}});
    rows.push({timestamp,type:'response_item',payload:{type:'function_call_output',call_id,output:'Listening on http://127.0.0.1:4123/'}});
  }
  for(const [name,call_id,cmd,output] of [
    ['exec_command','render','python report.py --output plot.html',{exit_code:0}],
    ['exec_command','ping','curl -fsS http://localhost:3311/','HTTP/1.1 200 OK'],
    ['mcp__demo_catalog__find','search','',{isError:false}]
  ]){
    const timestamp='2025-11-05T13:00:00Z';
    rows.push({timestamp,type:'response_item',payload:{type:'function_call',name,call_id,arguments:JSON.stringify({cmd})}});
    rows.push({timestamp,type:'response_item',payload:{type:'function_call_output',call_id,output}});
  }
  writeFileSync(join(source,'activity.jsonl'),rows.map(r=>JSON.stringify(r)+'\n').join(''));
  const invoke=(...args)=>{
    const p=spawnSync(process.execPath,[cli,...args,'--json'],{encoding:'utf8',env,windowsHide:true,timeout:15000});
    assert.equal(p.status,0,p.stderr);return JSON.parse(p.stdout).services;
  };
  assert.equal(invoke('add','codex')[0].count,2);
  assert.equal(invoke('status').length,1);
  const all=invoke('status','--all');
  assert.equal(all.filter(item=>item.status!=='workflow').length,4);
  assert.equal(all.filter(item=>item.status==='workflow').length,1);
  const [flow]=invoke('status','--workflows');
  assert.deepEqual(flow.workflow.outputs,['/home/demo/preview/plot.html']);
  assert.equal(flow.count,1);
  assert.equal(invoke('find','--scripts','plot.html')[0].artifact,'/home/demo/preview/plot.html');
  assert.equal(invoke('find','--tools')[0].status,'tool');
  assert.equal(invoke('find','--http')[0].status,'contact');
  assert.equal(invoke('find','plot.html').length,0);
  const old=invoke('find','4123','--year','2024');
  assert.equal(old.length,1);assert.equal(old[0].count,1);assert.match(old[0].last,/^2024-/);
  assert.equal(invoke('find','4123','--year','2023').length,0);
  assert.equal(invoke('find','--path','/home/demo')[0].count,2);
  assert.equal(invoke('find','--path','/home/demo','--exact').length,0);
  assert.equal(invoke('find','--path','/home/demo/preview','--exact','--year','2025')[0].count,1);
  assert.equal(invoke('find','--path','/home/dem').length,0);
  assert.equal(invoke('find','4123')[0].count,2);
});
