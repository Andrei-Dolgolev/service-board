import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempDisposableSync,mkdirSync,writeFileSync,lstatSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {zstdCompressSync} from 'node:zlib';
import {openCatalog} from '../lib/catalog.mjs';
import {activity,transcriptCursor} from '../lib/activity.mjs';
import {snapshot} from '../lib/history.mjs';
import {digest} from '../lib/workflow-store.mjs';
import {attachSessions} from '../lib/session-origin.mjs';

const first='00000000-0000-4000-8000-000000000001',second='00000000-0000-4000-8000-000000000002';
const cwd='C:/Dev/Library',timestamp='2025-03-22T11:00:00Z',time=Date.parse(timestamp);
const ready='Listening on http://127.0.0.1:8100/';
function fixture(t){
  const tmp=mkdtempDisposableSync(join(tmpdir(),'board-sessions-'));
  const catalog=openCatalog(tmp.path),tracker=activity(tmp.path);
  function source(kind,label=kind){
    const root=kind==='codex'?join(tmp.path,'.codex','sessions'):join(tmp.path,label);
    mkdirSync(root,{recursive:true});
    const src={id:label,kind,label,root};
    catalog.change(state=>state.sources.push(src));
    return src;
  }
  function put(src,file,rows){
    const path=join(src.root,file);
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,rows.map(row=>JSON.stringify({timestamp,...row})+'\n').join(''));
    return path;
  }
  t.after(()=>{tracker.close();catalog.close();tmp.remove();});
  const view=()=>snapshot(catalog,tracker,'','',true);
  return {source,put,tracker,db:tracker.db,view,home:tmp.path};
}
const codex=(id,cmd)=>[
  {type:'session_meta',payload:{id,cwd,originator:'Codex CLI',instructions:'HIDDEN-CONTENT'}},
  {type:'function_call',name:'exec_command',call_id:id,arguments:{cmd,workdir:cwd}},
  {type:'function_call_output',call_id:id,exit_code:0,status:'completed',output:ready}
];
const all=v=>v.services.flatMap(p=>p.uses);

test('Two Codex launches in the same folder and minute retain their own origin, including older rollout names',async t=>{
  const f=fixture(t),s=f.source('codex','Work');
  f.put(s,'other.jsonl',codex(first,'node server.js'));
  const file='2025/03/22/rollout-2025-03-22T11-00-00-'+second+'_'+first+'.jsonl';
  f.put(s,file,codex(second,'node server.js'));
  await f.tracker.scan(s);
  // A pre-upgrade cursor has the normal metadata hash but no UUID field.
  f.db.prepare("UPDATE positions SET data=json_remove(data,'$.sessionId') WHERE id=?")
    .run(transcriptCursor(s.kind,s.root,file));
  const view=f.view();
  assert.equal(all(view).length,2);
  assert.ok(all(view).every(u=>!u.sessionKey));
  await attachSessions(f.db,view,()=>{});
  assert.deepEqual(new Set(all(view).map(u=>u.sessionId)),new Set([first,second]));
  assert.equal(new Set(all(view).map(u=>u.sessionKey)).size,2);
  for(const u of all(view)){
    assert.equal(u.sessionKind,'codex');
    assert.match(u.sessionKey,/^[a-f0-9]{32}$/);
    assert.equal(u.sessionFile,join(s.root,u.sessionId===first?'other.jsonl':file));
  }
  assert.doesNotMatch(JSON.stringify(view),/HIDDEN-CONTENT/);
  const duplicate=f.view();duplicate.sources.push({...s,root:join(s.root,'other')});
  await attachSessions(f.db,duplicate,()=>{});
  assert.ok(all(duplicate).every(u=>!u.sessionKey));
});

test('Claude and Antigravity preserve separate original sources and cannot turn an unsafe ref into a file',async t=>{
  const f=fixture(t),s=f.source('claude','Claude Code'),a=f.source('agy','Antigravity CLI');
  f.put(s,'demo/transcript.jsonl',[
    {type:'assistant',cwd,sessionId:first,message:{role:'assistant',content:[{type:'tool_use',id:'a',name:'Bash',input:{command:'node server.js'}}]}},
    {type:'user',cwd,sessionId:first,message:{role:'user',content:[{type:'tool_result',tool_use_id:'a',content:ready}]}}
  ]);
  f.put(a,first+'/.system_generated/logs/transcript.jsonl',[
    {source:'MODEL',step_index:1,created_at:timestamp,type:'PLANNER_RESPONSE',status:'DONE',tool_calls:[{name:'run_command',args:{CommandLine:'node server.js',Cwd:cwd}}]},
    {source:'MODEL',step_index:2,created_at:timestamp,type:'RUN_COMMAND',status:'DONE',content:'Command output:\n'+ready}
  ]);
  await f.tracker.scan(s);await f.tracker.scan(a);
  const view=f.view();
  assert.equal(all(view).length,2);
  const bogus=['../escape.jsonl · 1 → 2','archive.jsonl · 1 → 2','SessionStart'].map(ref=>({source:s.label,ref}));
  view.services.push({uses:bogus});
  await attachSessions(f.db,view,()=>{});
  const good=all(view).filter(u=>u.sessionKey);
  assert.equal(good.length,2);
  assert.ok(good.every(u=>u.sessionId===first));
  assert.equal(new Set(good.map(u=>u.sessionKey)).size,2);
  assert.deepEqual(new Set(good.map(u=>u.sessionKind)),new Set(['claude','agy']));
  assert.ok(bogus.every(u=>!u.sessionFile&&!u.sessionKey));
});

test('Desktop history and workflow references resolve by thread with no message bodies, and cache across reopen',async t=>{
  const f=fixture(t),s=f.source('codex','Desktop');
  const file=join(s.root,'..','thread_history_1.sqlite'),db=new DatabaseSync(file);
  db.exec('CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,item_id TEXT,created_at_ms INTEGER,item_type TEXT,item_json TEXT)');
  for(const [id,command] of [[first,'node server.js'],[second,'python gather.py --output reports.csv']])
    db.prepare("INSERT INTO thread_items VALUES(?,?,?,?, 'commandExecution',?)").run(
      id,'turn',id,time,JSON.stringify({command,cwd,exitCode:0,status:'completed',aggregatedOutput:ready+'\nPRIVATE-OUTPUT'}));
  db.close();
  await f.tracker.scan(s);
  const stat=lstatSync(file);
  f.db.prepare('INSERT INTO dataset_history VALUES(?,?)').run(s.id,JSON.stringify({desktop:{id:stat.ino+'/'+stat.birthtimeMs}}));
  const offline=f.view();
  await attachSessions(f.db,offline,()=>{throw Error('offline');});
  assert.ok(all(offline).every(u=>u.sessionKey&&!u.sessionFile&&!u.sessionId));
  const view=f.view();
  assert.ok(all(view).some(u=>u.status==='ready'));
  assert.ok(all(view).some(u=>u.status==='workflow'));
  const dataset={source:s.label,time,ref:'Desktop record 2',status:'dataset'};
  const stale={...dataset,time:time-2};
  const conflict={...dataset,ref:'thread_history_1.sqlite · '+digest(first).slice(0,12)+' · 2'};
  view.services.push({uses:[dataset,stale,conflict]});
  await attachSessions(f.db,view,()=>{});
  assert.equal(dataset.sessionId,second);
  assert.equal(stale.sessionKey,undefined);
  assert.equal(conflict.sessionKey,undefined);
  assert.equal(offline.services.find(p=>p.workflow).uses[0].sessionKey,dataset.sessionKey);
  for(const u of all(view).filter(u=>u.status!=='dataset')){
    assert.equal(u.sessionId,u.status==='ready'?first:second);
    if(u.status==='workflow')assert.equal(u.sessionKey,dataset.sessionKey);
  }
  const warm=f.view();
  let requests=0;
  await attachSessions(f.db,warm,()=>{requests++;});
  assert.equal(requests,0);
  assert.ok(all(warm).every(u=>u.sessionKey));
  assert.doesNotMatch(JSON.stringify(f.db.prepare('SELECT * FROM session_threads').all()),/PRIVATE-OUTPUT|gather\.py|reports\.csv/);
});

test('A cached dataset reference is mapped only to its exact source, never to the folder or date',async t=>{
  const f=fixture(t),s=f.source('codex'),file='2025/03/22/example.jsonl';
  f.put(s,file,codex(first,'node server.js'));
  await f.tracker.scan(s);
  const key=createHash('sha256').update(file).digest('hex').slice(0,24);
  f.db.prepare('INSERT INTO dataset_history VALUES(?,?)').run(s.id,JSON.stringify({files:{[key]:{relative:file}}}));
  const view=f.view(),original=all(view)[0];
  const dataset={source:'Codex CLI',connector:s.label,time,ref:'Session '+key.slice(0,10),status:'dataset'};
  const other={...dataset,ref:'Session 0000000000'};
  view.services.push({uses:[dataset,other]});
  await attachSessions(f.db,view,()=>{});
  assert.equal(dataset.sessionId,first);
  assert.equal(dataset.sessionKey,original.sessionKey);
  assert.equal(other.sessionKey,undefined);
});

test('A conflicting session ID only links to the original file, never to the apparent parent',async t=>{
  const f=fixture(t),s=f.source('codex','Codex');
  f.put(s,'other.jsonl',codex(first,'node server.js'));
  const file='rollout-2025-03-22T11-00-00-'+second+'.jsonl';
  f.put(s,file,codex(first,'node server.js'));
  await f.tracker.scan(s);
  const view=f.view();
  await attachSessions(f.db,view,()=>{});
  const fork=all(view).find(u=>u.sessionFile===join(s.root,file));
  assert.ok(fork.sessionKey);
  assert.equal(fork.sessionId,undefined);
  assert.equal(new Set(all(view).map(u=>u.sessionKey)).size,2);
});

test('A combined transcript with conflicting conversation headers remains unattributed',async t=>{
  const f=fixture(t),s=f.source('codex','Codex');
  f.put(s,'multiple.jsonl',[...codex(first,'node server.js'),...codex(second,'node server.js')]);
  await f.tracker.scan(s);
  const view=f.view();
  await attachSessions(f.db,view,()=>{});
  assert.equal(all(view).length,2);
  assert.ok(all(view).every(u=>!u.sessionKey&&!u.sessionFile&&!u.sessionId));
});

test('Only an explicit desktop projection exposes IDs and paths for a compressed MCP session',async t=>{
  const f=fixture(t),s=f.source('codex','Codex');
  const file=join(s.root,'sample.jsonl.zst');
  const rows=[codex(first,'')[0],
    {type:'function_call',name:'mcp__demo__list',call_id:'1',arguments:{query:'PRIVATE-ARGS'}},
    {type:'function_call_output',call_id:'1',output:'PRIVATE-OUTPUT'}
  ];
  writeFileSync(file,zstdCompressSync(Buffer.from(rows.map(row=>JSON.stringify({timestamp,...row})+'\n').join(''))));
  await f.tracker.scan(s);
  const read=(...flags)=>JSON.parse(execFileSync(process.execPath,['--no-warnings',
    fileURLToPath(new URL('../board.mjs',import.meta.url)),'status','--all','--json',...flags],
    {env:{...process.env,SERVICE_BOARD_HOME:f.home},windowsHide:true,encoding:'utf8'}));
  const uses=all(read('--sessions'));
  assert.equal(uses.length,1);
  assert.equal(uses[0].status,'tool');
  assert.equal(uses[0].sessionFile,file);
  assert.equal(uses[0].sessionId,first);
  assert.doesNotMatch(JSON.stringify(uses),/PRIVATE-|HIDDEN-/);
  assert.doesNotMatch(JSON.stringify(read()),/sessionId|sessionKey|sessionFile|sessionKind/);
});
