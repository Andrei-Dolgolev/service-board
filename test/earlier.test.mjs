import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdirSync,mkdtempDisposableSync,renameSync,writeFileSync} from 'node:fs';
import {zstdCompressSync} from 'node:zlib';
import {activity} from '../lib/activity.mjs';
import {recognize} from '../lib/launch.mjs';
import {desktopCandidate,desktopOutcome} from '../lib/desktop.mjs';
import {workspace} from '../lib/sources.mjs';

const cwd='C:\\Projects\\Studio';
const id='11111111-2222-3333-4444-000000000000';
const time=Date.parse('2026-04-04T10:00:00Z');
const header={type:'session_meta',payload:{id,cwd,originator:'Codex Desktop',instructions:'PRIVATE'}};
const call={type:'function_call',name:'exec_command',timestamp:time,call_id:'abc',arguments:{cmd:'node server.js'}};
const output={type:'function_call_output',timestamp:time+100,call_id:'abc',output:'Listening on localhost:3210\nPRIVATE OUTPUT'};
const fixture=t=>{
  const tmp=mkdtempDisposableSync(join(tmpdir(),'board-earlier-'));
  const root=join(tmp.path,'.codex','sessions');
  const relative='2026/04/04/rollout-'+id+'.jsonl.zst';
  const file=join(root,relative);
  mkdirSync(dirname(file),{recursive:true});
  const tracker=activity(tmp.path);
  t.after(()=>{tracker.close();tmp.remove();});
  return {file,relative,root,tracker,scan:()=>tracker.scan({root,kind:'codex',label:'Local Codex'})};
};
const lines=items=>items.map(item=>JSON.stringify(item)).join('\n');

test('Read a compressed Codex history once and correlate matching SQLite executions',async t=>{
  const {file,relative,root,tracker,scan}=fixture(t);
  const raw=lines([header,{type:'message',text:'PRIVATE'.repeat(250000)},call,output]);
  writeFileSync(file,zstdCompressSync(raw));
  assert.equal((await scan()).scanned,1);
  const [found]=tracker.getRuns();
  assert.equal(found.port,3210);
  assert.equal(found.source,'Codex Desktop');
  assert.ok(found.ref.startsWith(relative+' · 3 → 4'));
  assert.equal((await scan()).scanned,0);
  const db=new DatabaseSync(join(dirname(root),'thread_history_1.sqlite'));
  db.exec('CREATE TABLE thread_items(thread_id,item_id,created_at_ms,item_type,item_json)');
  db.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?)').run(id,'cmd',time,'commandExecution',JSON.stringify({
    cwd,command:'node server.js',status:'completed',exitCode:0,aggregatedOutput:output.output}));
  db.close();
  await scan();
  assert.equal(tracker.getRuns().length,1);
  assert.doesNotMatch(JSON.stringify([tracker.getRuns(),tracker.db.prepare('select data from positions').all()]),/PRIVATE/);
});

test('Compression of an indexed rollout does not count a second service or MCP call',async t=>{
  const {file,tracker,scan}=fixture(t);
  const tool={...call,call_id:'tool',name:'mcp__demo_catalog__find',arguments:{}};
  const done={...output,call_id:'tool',output:{isError:false,content:'PRIVATE'}};
  const raw=lines([header,call,output,tool,done])+'\n';
  const original=file.slice(0,-4);
  writeFileSync(original,raw);await scan();
  renameSync(original,file);writeFileSync(file,zstdCompressSync(raw));await scan();
  assert.deepEqual(tracker.getRuns().map(r=>r.status).sort(),['ready','tool']);
  for(const record of tracker.getRuns())assert.match(record.ref,/\.jsonl\.zst · /);
});

test('One damaged compressed rollout cannot block healthy files, and is retried when repaired',async t=>{
  const {file,tracker,scan}=fixture(t);
  writeFileSync(file,'not a valid zstd stream');
  writeFileSync(join(dirname(file),'sibling.jsonl.zst'),zstdCompressSync(lines([header,call,output])));
  assert.equal((await scan()).skipped,1);
  assert.equal(tracker.getRuns().length,1);
  assert.equal((await scan()).skipped,1);
  writeFileSync(file,zstdCompressSync(lines([header,call,{...output,output:'Listening on localhost:3211\n'}])));
  assert.equal((await scan()).skipped,0);
  assert.equal(tracker.getRuns().length,2);
});

test('npm workspaces and named Compose services preserve their own identities and reject unrelated commands',()=>{
  assert.equal(recognize('npm run dev -w client -- --host 127.0.0.1 --port 5173',cwd)?.start,'npm run dev -w client -- --port 5173');
  assert.equal(recognize('npm run dev --workspace server',cwd)?.start,'npm run dev -w server');
  assert.equal(recognize('docker compose up -d studio-api-dev',cwd)?.start,'docker compose up -d studio-api-dev');
  for(const cmd of ['npm run dev -w ../other','npm run dev -w $target','npm run dev -w secret',
    'npm run dev -- -w server','docker compose up -d http://example.com','docker compose up -d $project',
    'docker compose up -d foo; echo ready','docker compose up -d --force-recreate foo','docker compose up -d foo-token'])
    assert.equal(recognize(cmd,cwd),null,cmd);
});

test('A PowerShell-wrapped npm server needs a matching process, status request and response',()=>{
  const cmd=[
    '$out = Join-Path $env:TEMP "local.log"',
    '$cmd = "Set-Location -LiteralPath \''+cwd+'\'; npm.cmd run dev -- --host 127.0.0.1 --port 3000 *> \'$out\'"',
    "$p = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-Command',$cmd) -WindowStyle Hidden -PassThru",
    "try { $status = (Invoke-WebRequest -Uri 'http://127.0.0.1:3000/' -UseBasicParsing -TimeoutSec 5).StatusCode } catch { $status = $_.Exception.Message }",
    "[pscustomobject]@{ Pid = $p.Id; Status = $status; Log = $out } | ConvertTo-Json"
  ].join('\n');
  const app=desktopCandidate(cmd,cwd);
  assert.equal(app?.start,'npm run dev -- --port 3000');
  assert.deepEqual(desktopOutcome(app,{completed:true},{output:'{"Pid":3456,"Status":200,"Log":"PRIVATE"}'}),{status:'process',port:3000});
  for(const output of ['{"Pid":1234,"Status":500}','{"Status":200}','{"Pid":0,"Status":200}','ready'])
    assert.equal(desktopOutcome(app,{completed:true},{output}),undefined);
  for(const x of [cmd.replace(':3000/',':4000/'),cmd.replace(',$cmd)',',$other)'),cmd.replace('npm.cmd','echo npm.cmd'),
    cmd.replace('-PassThru','-WhatIf -PassThru'),cmd.replace(cwd,'$workspace')])assert.equal(desktopCandidate(x,cwd),undefined);
});

test('Desktop WSL previews require a known folder, the literal server and its own response',()=>{
  const dir='/home/demo/atlas';
  assert.equal(workspace('\\\\wsl.localhost\\Ubuntu\\home\\demo\\atlas',true).location,dir);
  assert.equal(workspace('\\\\unrelated\\Ubuntu\\home\\demo\\atlas',true),undefined);
  const launch="wsl -e bash -lc 'cd "+dir+" && nohup python3 -m http.server 8123 --bind 127.0.0.1 > /tmp/server.log 2>&1 & sleep 1 && curl -sS -I --max-time 5 http://127.0.0.1:8123/'";
  const app=desktopCandidate(launch,dir);
  assert.equal(app?.location,dir);
  assert.equal(app?.start,'python -m http.server 8123 --bind 127.0.0.1');
  const check=output=>desktopOutcome(app,{completed:true},{output:'Exit code: 0\nOutput:\n'+output});
  assert.deepEqual(check('HTTP/1.0 200 OK'),{port:8123,status:'ready'});
  for(const s of ['already-running','ready','HTTP/1.1 503','curl: connection refused','Address already in use\nHTTP/1.0 200 OK'])
    assert.equal(check(s),undefined);
  for(const s of [launch.replace(':8123/',':8222/'),launch.replace(dir,'$folder'),launch.replace('nohup','echo nohup'),
     'Write-Output '+launch,launch.replace('curl','echo curl')])assert.equal(desktopCandidate(s,dir),undefined);
});

test('A WSL child with explicit Node startup and a matching local app banner can be recovered',()=>{
  const dir='/home/demo/atlas';
  const launch="Start-Process -WindowStyle Hidden -FilePath wsl.exe -ArgumentList @('-d','Ubuntu','--','bash','-lc','cd "+dir+" && exec node packages/site/server.mjs > /tmp/local.log 2>&1'); "+
    "wsl.exe -d Ubuntu -- bash -lc 'curl -s -w \"%{http_code}\" http://localhost:6102/test; tail -5 /tmp/local.log'";
  const app=desktopCandidate(launch,dir);
  assert.equal(app?.start,'node packages/site/server.mjs');
  assert.deepEqual(desktopOutcome(app,{completed:true},{output:'Example app on http://localhost:6102\n'}),{status:'ready',port:6102});
  assert.equal(desktopOutcome(app,{completed:true},{output:'Example app on http://localhost:6103\n'}),undefined);
  assert.equal(desktopCandidate(launch.replace('exec node','echo exec node'),dir),undefined);
});

test('A conditional WSL preview distinguishes a new launch from an existing listener',()=>{
  const dir='/home/demo/atlas';
  const cmd=[
    "$script = @'","set -euo pipefail","cd "+dir,
    "if curl -sSf -m 2 http://127.0.0.1:6150/index.html >/dev/null 2>&1; then",
    "  echo already_running:6150","else",
    "  nohup python3 -m http.server 6150 --bind 0.0.0.0 > /tmp/asset.log 2>&1 &",
    "  sleep 1","  curl -sSf -m 5 http://127.0.0.1:6150/index.html >/dev/null",
    "  echo started:6150","fi","'@",
    "$argsList = @('-d','Ubuntu','--cd','"+dir+"','--','bash','-lc',$script)",
    "& wsl.exe @argsList"
  ].join('\r\n');
  const app=desktopCandidate(cmd,dir);
  assert.equal(app?.port,'6150');
  assert.deepEqual(desktopOutcome(app,{completed:true},{output:'Exit code: 0\nOutput:\nstarted:6150\n'}),{status:'ready',port:6150});
  assert.equal(desktopOutcome(app,{completed:true},{output:'already_running:6150'}),undefined);
  assert.equal(desktopCandidate(cmd.replace('& wsl.exe','echo wsl.exe'),dir),undefined);
});

test('WSL Vite readiness is distinct from a detached request to launch an HTTP preview',()=>{
  const dir='/home/demo/atlas';
  const launch='wsl --% -d Ubuntu --exec bash -lc "cd '+dir+' && nohup node /home/demo/.nvm/versions/node/v22.0.0/lib/node_modules/npm/bin/npm-cli.js run dev -- --host 0.0.0.0 > '+dir+'/dev.log 2>&1 & sleep 4 && tail -60 '+dir+'/dev.log"';
  const app=desktopCandidate(launch,dir);
  assert.equal(app.start,'npm run dev');
  const event={completed:true,ready:true,port:5173};
  assert.equal(desktopOutcome(app,event,{output:'ready'}),undefined);
  assert.deepEqual(desktopOutcome(app,event,{output:'VITE v6.0.0 ready in 200 ms\nLocal: http://localhost:5173/'}),{status:'ready',port:5173});
  const request="Start-Process -WindowStyle Hidden -FilePath wsl.exe -ArgumentList @('python3','-m','http.server','6158','--directory','"+dir+"/')";
  const preview=desktopCandidate(request,dir);
  assert.equal(preview.location,dir);
  assert.deepEqual(desktopOutcome(preview,{completed:true},{output:''}),{status:'dispatched',port:6158});
  assert.equal(desktopOutcome(preview,{completed:true},{output:'Cannot start process'}),undefined);
  assert.equal(desktopCandidate(request+' -WhatIf',dir),undefined);
});
