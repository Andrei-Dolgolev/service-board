import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {ubuntuWorkflowProjection,ubuntuWorkflowRows} from '../lib/workflow-ubuntu.mjs';
import {commandText} from '../lib/codex-db.mjs';
import {workflowStep} from '../lib/workflow-step.mjs';

// No real WSL source is accessed by these tests. Use Python's own SQLite
// binding, just as the bridge does in Ubuntu.
const python=(process.platform==='win32'?[
  [join(homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','python','python.exe')],
  ['py.exe','-3']
]:[['python3']])
  .find(([file,...args])=>spawnSync(file,[...args,'-I','-B','-c','import sqlite3'],{windowsHide:true,timeout:5000}).status===0);
const opts={skip:python?false:'Requires Python 3 with SQLite'};
const fixture=ubuntuWorkflowProjection+String.raw`
import sqlite3,sys
db=sqlite3.connect(':memory:')
db.execute('CREATE TABLE thread_items(thread_id,turn_id,item_type,created_at_ms,item_json)')
db.execute('CREATE INDEX by_turn ON thread_items(thread_id,turn_id)')
rows,after,pending=json.load(sys.stdin.buffer)
for thread,tid,kind,payload in rows:
    data=json.dumps(payload) if type(payload) is dict else payload
    db.execute('INSERT INTO thread_items VALUES(?,?,?,123456789,?)',(thread,tid,kind,data))
db.execute('PRAGMA trusted_schema=OFF')
db.execute('PRAGMA query_only=ON')
print(json.dumps(project(db,after,pending)))
`;
function project(rows,after=0,pending=[]){
  const [file,...args]=python;
  return JSON.parse(execFileSync(file,[...args,'-I','-B','-c',fixture],{
    input:JSON.stringify([rows,after,pending]),windowsHide:true,timeout:10000,encoding:'utf8'
  }));
}
const cwd='/home/demo/Project';
const command=(status='completed',extra={})=>['one','turn','commandExecution',
  {cwd,command:"/bin/bash -lc 'python3 collect.py --output feed.xml'",status,exitCode:0,aggregatedOutput:'PRIVATE',...extra}];
const answer=(text)=>['one','turn','agentMessage',{text,phase:'final_answer',cwd:'PRIVATE',status:'PRIVATE'}];

test('Ubuntu workflow bridge rejects unrelated sources and malformed cursors without invoking WSL',async()=>{
  const root=String.raw`\\wsl.localhost\Ubuntu\home\demo\.codex\sessions`;
  for(const path of [null,'relative',root+'/child',root.replace('Ubuntu','Other'),root.replace('demo','..'),
    root.replace('wsl.localhost','fileserver'),root.replace('sessions','projects')]){
    assert.equal(await ubuntuWorkflowRows(path),undefined);
  }
  for(const cursor of [[-1],[0.2],[0,['1']],[0,[0]],[0,'1']])
    assert.equal(await ubuntuWorkflowRows(root,...cursor),undefined);
});

test('Only script commands and local Markdown destinations leave Ubuntu',opts,()=>{
  const rows=[
    ['one','turn','userMessage',{text:'PRIVATE'}],
    command('completed',{command:"/bin/bash -lc 'echo PRIVATE.py'"}),
    command(),
    ['one','turn','agentMessage',{phase:'commentary',text:'[x](/home/demo/PRIVATE.html)'}],
    answer('PRIVATE [PRIVATE](</home/demo/Project/Вести 1.html>) [rss](/home/demo/Project/feed.xml) '+
      '[x](https://PRIVATE.example) [x](//PRIVATE) [x](../PRIVATE) [x](file:///PRIVATE)'),
    ['two','turn','agentMessage',{phase:'final_answer',text:'[x](/home/demo/PRIVATE.html)'}],
    ['one','turn','commandExecution','not json'],
    command('completed',{command:'node PRIVATE.mjs',aggregatedOutput:'a'.repeat(1048576)}),
    ['one','turn','mcpToolCall',{arguments:'PRIVATE'}]
  ];
  const result=project(rows);
  assert.equal(result.last,8);
  assert.deepEqual(result.waiting,[]);
  assert.deepEqual(result.rows.map(r=>r.rowid),[3,5]);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE/);
  const [r,final]=result.rows;
  assert.equal(workflowStep(commandText(r.value),r.cwd).script,cwd+'/collect.py');
  assert.equal(final.value,'](</home/demo/Project/Вести 1.html>)\n](</home/demo/Project/feed.xml>)');
});

test('Late answers and in-place updates revisit only the affected thread and turn',opts,()=>{
  const rows=[command('running'),['two',...command().slice(1)]];
  const before=project(rows);
  assert.deepEqual(before.waiting,[1]);
  assert.deepEqual(before.rows.map(r=>r.rowid),[2]);
  rows[0]=command('failed',{exitCode:1});
  const finished=project(rows,before.last,before.waiting);
  assert.deepEqual(finished.waiting,[]);
  assert.equal(finished.rows[0].status,'failed');
  assert.equal(finished.rows[0].exitCode,1);
  rows.push(answer('[report](/home/demo/Project/report.html)'));
  const late=project(rows,finished.last);
  assert.deepEqual(late.rows.map(r=>r.rowid),[1,3]);
  assert.deepEqual(project(rows,late.last),{last:3,waiting:[],rows:[]});
});

test('Ubuntu turn batches resume at a complete cursor without skipping the next turn',opts,()=>{
  const rows=Array.from({length:4096},(_,n)=>['one','turn-'+n,'agentMessage',{phase:'commentary',text:'noise'}]);
  rows.push(command());
  const before=project(rows);
  assert.equal(before.last,4096);
  assert.deepEqual(before.rows,[]);
  assert.deepEqual(project(rows,before.last).rows.map(r=>r.rowid),[4097]);
});

test('A replacement store and a legacy store cannot silently strand a cursor',opts,()=>{
  assert.deepEqual(project([command()],20,[17]).rows.map(r=>r.rowid),[1]);
  const [file,...args]=python;
  const legacy=ubuntuWorkflowProjection+'\nimport sqlite3\ndb=sqlite3.connect(":memory:")\n'+
    'assert project(db,20,[]) is None\ndb.execute("CREATE TABLE thread_items(thread_id,item_type,item_json)")\n'+
    'assert project(db,20,[]) is None';
  execFileSync(file,[...args,'-I','-B','-c',legacy],{windowsHide:true,timeout:5000});
});
