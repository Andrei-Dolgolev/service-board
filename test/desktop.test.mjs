import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdirSync,mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {activity} from '../lib/activity.mjs';
import {commandText} from '../lib/codex-db.mjs';
import {desktopCandidate,desktopOutcome} from '../lib/desktop.mjs';
import {serviceView} from '../lib/history.mjs';
import {turns} from '../lib/funes.mjs';

const cwd='C:\\Work\\Studio';
const launcher="& '.\\demo\\open_dashboard.ps1' -NoBrowser";
const pid="(Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList 'packages/site/server.mjs' -WorkingDirectory (Get-Location).Path -WindowStyle Hidden -PassThru).Id";
const literal=s=>"pwsh.exe -NoProfile -Command '"+s.replaceAll("'",()=>"'\"'\"'")+"'";

test('Decode adjacent quote spans in Codex Desktop records without running code',()=>{
  const text="$port=6155; "+launcher;
  assert.equal(commandText(literal(text)),text);
  assert.equal(commandText("pwsh.exe -Command 'prefix '\"'foo' suffix\""),"prefix 'foo' suffix");
  assert.equal(commandText(literal(pid)),pid);
});
test('Check the individual launch and its result before recognizing a compound command',()=>{
  const run=desktopCandidate("if ($busy) { throw 'busy' }\n"+launcher+" -PythonPath $localPython",cwd);
  const event={completed:true};
  assert.equal(run.name,'Studio · open dashboard');
  assert.equal(run.start,launcher.replaceAll("'",""));
  assert.deepEqual(desktopOutcome(run,event,{output:'http://127.0.0.1:6155\n'}),{status:'available',port:6155});
  for(const output of ['http://127.0.0.1:6155/other', 'http://example.org:6155', 'http://localhost:90000','EADDRINUSE\nhttp://localhost:6155'])
    assert.equal(desktopOutcome(run,event,{output}),undefined);
  assert.equal(desktopOutcome(run,{failed:true},{output:'http://localhost:6155'}),undefined);
  for(const command of ['Write-Output "'+launcher+'"', '# '+launcher, 'if ($false) { '+launcher+' }',
    "function inactive { "+launcher+" }", "@'\n"+launcher+"\n'@ | python -", launcher+" -WhatIf",
    launcher+"; "+pid, launcher+"; Write-Output 'http://localhost:6155/'",pid.replace('-PassThru','-WhatIf -PassThru'),
    "Get-Content .\\demo\\open_dashboard.ps1", "rg 'Start-Process' server.mjs"])
    assert.equal(desktopCandidate(command,cwd),undefined,command);
});
test('Support PID-returning PowerShell wrappers, resolved path variables and a served Python endpoint',()=>{
  const node=desktopCandidate("$loc=(Resolve-Path '.').Path; $node=(Get-Command node.exe).Source; "+
    pid.replace('(Get-Location).Path','$loc').replace('(Get-Command node.exe).Source','$node')+
    "; Get-NetTCPConnection -LocalPort 4200",cwd);
  assert.equal(node.location,cwd);assert.equal(node.start,'node packages/site/server.mjs');
  assert.deepEqual(desktopOutcome(node,{completed:true},{output:'7240\n'}),{status:'process',port:4200});
  assert.equal(desktopOutcome(node,{completed:true},{output:'Start-Process : Failed to start'}),undefined);
  for(const output of ['ready: false','running=false','{"ok":false}','OK','What if: ready'])
    assert.equal(desktopOutcome(node,{completed:true},{output}),undefined,output);
  assert.equal(desktopCandidate(pid+' # http://localhost:4210/',cwd).port,0);
  const py=desktopCandidate('py -3 -B demo_server.py --port 6101',cwd);
  const banner='Example site: http://127.0.0.1:6101\n';
  const served='127.0.0.1 - - [date] "GET / HTTP/1.1" 200 -';
  assert.equal(desktopOutcome(py,{failed:true},{output:banner}),undefined);
  assert.equal(desktopOutcome(py,{failed:true},{output:banner+served+'\nAddress already in use'}),undefined);
  assert.deepEqual(desktopOutcome(py,{failed:true},{output:banner+served}),{status:'ready',port:6101});
});
test('Quoted launchers need an unambiguous URL returned by the command',()=>{
  const start="& '.\\Start Preview.ps1' -NoBrowser";
  const run=desktopCandidate(start,cwd);
  assert.equal(run.start,start);
  assert.equal(desktopCandidate(start.replaceAll("'",""),cwd),undefined);
  assert.equal(desktopOutcome(run,{completed:true},{output:'HTTP 200'}),undefined);
  assert.deepEqual(desktopOutcome(run,{completed:true},{output:'http://localhost:6201/'}),{status:'available',port:6201});
});
test('A PowerShell background job requires the matching health response',()=>{
  const job=desktopCandidate("$workspace=(Get-Location).Path; $job=Start-Job -ScriptBlock { param($dir) Set-Location -LiteralPath $dir; $env:PORT='6042'; node web/index.mjs } -ArgumentList $workspace; Invoke-RestMethod http://127.0.0.1:6042/health",cwd);
  assert.equal(desktopOutcome(job,{completed:true},{output:'{"ok":false}'}),undefined);
  assert.deepEqual(desktopOutcome(job,{completed:true},{output:'{"ok":true}'}),{status:'ready',port:6042});
});

test('Command launches survive a rescan with the correct Codex client and no browser contents',async t=>{
  const tmp=mkdtempDisposableSync(join(tmpdir(),'board-desktop-'));
  const root=join(tmp.path,'.codex','sessions');
  mkdirSync(root,{recursive:true});
  const tracker=activity(tmp.path);
  t.after(()=>{tracker.close();tmp.remove()});
  const state=new DatabaseSync(join(dirname(root),'state_5.sqlite'));
  state.exec("CREATE TABLE threads(id TEXT, originator TEXT); INSERT INTO threads VALUES('desktop','Codex Desktop'),('terminal','codex-tui')");
  state.close();
  const db=new DatabaseSync(join(dirname(root),'thread_history_1.sqlite'));
  db.exec('CREATE TABLE thread_items(thread_id,item_id,created_at_ms,item_type,item_json)');
  const put=db.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?)');
  const at=Date.parse('2026-03-01T10:00:00Z');
  put.run('desktop','ignored',at,'mcpToolCall',JSON.stringify({status:'completed',result:'PRIVATE BROWSER OUTPUT'}));
  put.run('desktop','d',at,'commandExecution',JSON.stringify({command:literal(launcher),cwd,status:'completed',exitCode:0,
    aggregatedOutput:'http://127.0.0.1:6155\nPRIVATE JOB OUTPUT'}));
  put.run('terminal','t',at,'commandExecution',JSON.stringify({command:'node api.js',cwd,status:'completed',exitCode:0,
    aggregatedOutput:'Listening on localhost:5111'}));
  put.run('older','old',at,'commandExecution',JSON.stringify({command:'node server.js',cwd,status:'completed',exitCode:0,
    aggregatedOutput:'Listening on localhost:5112'}));
  db.close();
  const lines=[
    {type:'session_meta',payload:{id:'older',originator:'Codex Desktop',cwd}},
    {type:'function_call',name:'exec_command',call_id:'dev',arguments:{cmd:'npm run dev'},timestamp:at},
    {type:'function_call_output',call_id:'dev',output:'Listening on localhost:4001',timestamp:at}
  ];
  writeFileSync(join(root,'local.jsonl'),lines.map(x=>JSON.stringify(x)+'\n').join(''));
  const source={kind:'codex',label:'Windows sessions',root};
  await tracker.scan(source);const runs=tracker.getRuns();await tracker.scan(source);
  assert.deepEqual(tracker.getRuns(),runs);
  assert.deepEqual(runs.filter(r=>r.source==='Codex Desktop').map(r=>r.status).sort(),['available','ready','ready']);
  assert.equal(runs.find(r=>r.source==='Codex CLI').port,5111);
  assert.equal(serviceView(runs).length,4);
  assert.doesNotMatch(JSON.stringify([runs,turns(runs)]),/PRIVATE|mcpToolCall/);
});
