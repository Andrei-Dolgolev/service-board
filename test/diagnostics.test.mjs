import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempDisposableSync,mkdirSync,writeFileSync} from 'node:fs';
import {activity} from '../lib/activity.mjs';
import {coverage} from '../lib/coverage.mjs';
import {classify,families} from '../lib/diagnostics.mjs';

test('Diagnostic launch patterns produce only fixed labels, independent of execution support',()=>{
  for(const [cmd,label] of [['dotnet run --secret PRIVATE','Other development server'],
    ['docker compose -f test.yml up','Containers'],['npm run dev','Package script'],['python -m http.server','Python server'],
    ['npx vite --host localhost','Web dev server'],['serve ./dist','Web dev server'],['vite preview','Web dev server'],['node server.mjs','Node server'],['start_dashboard.ps1','PowerShell launcher']])
    assert.equal(families[classify(cmd)],label);
  for(const cmd of ["echo npm run dev","@'\nnode server.js\n'@ | node -",'curl http://localhost:8111',"python - <<'PY'\n  serve(app)\nPY", "@'\"'\n  'http-server|serve'\n'\"'@ | node -", 'serve()', 'serve = handler', 'vite.config.ts', 'npx vite build', 'uvicorn --help',null])assert.equal(classify(cmd),0);
});

test('Claude and Antigravity commands are checked independently without extracting prompts, labels or arguments',async t=>{
  const dir=mkdtempDisposableSync(join(tmpdir(),'example-check-'));
  const root=join(dir.path,'projects'),agy=join(dir.path,'brain'),logs=join(agy,'11111111-2222-4333-8444-555555555555','.system_generated','logs');
  mkdirSync(root);mkdirSync(logs,{recursive:true});
  const tracker=activity(dir.path);
  t.after(()=>{tracker.close();dir.remove();});
  const timestamp=new Date(2026,1,7,12).toISOString();
  const sources=[{kind:'claude',label:'Claude Code',root},{kind:'agy',label:'Antigravity',root:agy}];
  const write=(dir,file,records)=>writeFileSync(join(dir,file),records.map(r=>JSON.stringify({...r,timestamp,created_at:timestamp})).join('\n')+'\n');
  const use=id=>({type:'assistant',message:{content:[{type:'tool_use',id,name:'Bash',input:{command:'dotnet run --secret PRIVATE'}}]}});
  const result=(id,is_error)=>({type:'user',message:{content:[{type:'tool_result',tool_use_id:id,is_error,content:'PRIVATE'}]}});
  write(root,'private.jsonl',[{type:'user',message:{content:'npm run dev'}},use('a'),result('a',false),use('b'),result('b',true)]);
  write(logs,'transcript.jsonl',[
    {source:'MODEL',step_index:1,type:'PLANNER_RESPONSE',status:'DONE',tool_calls:[{name:'run_command',args:{CommandLine:'rails server PRIVATE'}}]},
    {source:'MODEL',step_index:2,type:'RUN_COMMAND',status:'DONE',content:'Command exited with code 0.'}
  ]);
  const run=()=>coverage({read:()=>({sources})},tracker);
  const first=await run();
  assert.equal(first.commands,3);assert.equal(first.candidates,2);
  assert.equal(first.signals[0].reason,'Pending scan');
  assert.equal(first.signals.length,2);
  assert.equal(first.months.find(m=>m.source==='All sources'&&m.month==='2026-02').candidates,2);
  assert.doesNotMatch(JSON.stringify(first),/PRIVATE|rails|dotnet|commandline|jsonl|11111111/i);
  await tracker.scan(sources[0]);
  const after=await run();
  assert.equal(after.signals.find(s=>s.source==='Claude Code').reason,'No matching service');
  assert.equal(after.sources[0].pending,0);
  assert.equal(after.sources[1].pending,1);
  assert.equal(tracker.getRuns().length,0);
});
