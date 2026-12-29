import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {coverage} from '../lib/coverage.mjs';
import {activity} from '../lib/activity.mjs';

function fixture(t) {
  const d=mkdtempDisposableSync(join(tmpdir(),'board-coverage-'));
  const root=join(d.path,'.codex','sessions');
  mkdirSync(root,{recursive:true});
  const tracker=activity(d.path);
  t.after(()=>{tracker.close();d.remove();});
  const source={label:'Codex',kind:'codex',root};
  return {root,tracker,source,catalog:{read:()=>({sources:[source]})}};
}
const local=(month,day)=>new Date(2026,month-1,day,12).getTime();

test('Compare raw dates to customer-visible services, including holes and unindexed compressed files',async t=>{
  const {root,source,catalog,tracker}=fixture(t);
  const db=new DatabaseSync(join(dirname(root),'thread_history_1.sqlite'));
  const id='22222222-3333-4444-5555-666666666666';
  const record=join(root,'rollout-2026-03-01T12-00-00-'+id+'_12345678-4321-4321-4321-123456789abc.jsonl');
  writeFileSync(record,JSON.stringify({type:'session_meta',payload:{id,originator:'Codex Desktop',cwd:'C:\\Studio\\App'},timestamp:local(3,1)})+'\n');
  db.exec('CREATE TABLE thread_items(thread_id,item_id,created_at_ms,item_type,item_json)');
  const put=db.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?)');
  put.run(id,'1',local(3,1),'commandExecution',JSON.stringify({command:'node server.js',status:'completed',cwd:'C:\\Studio\\App',exitCode:0,aggregatedOutput:'Listening on localhost:5147'}));
  put.run(id,'2',local(3,1),'userMessage',JSON.stringify({text:'SECRET WORDS'}));
  put.run(id,'4',local(3,1),'commandExecution',JSON.stringify({command:"@'\npython -m http.server 7777\n'@ | node -",status:'completed',exitCode:0}));
  db.close();
  await tracker.scan(source);
  const late=new DatabaseSync(join(dirname(root),'thread_history_1.sqlite'));
  late.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?)').run(id,'3',local(5,2),'commandExecution',JSON.stringify({command:'npm run dev -- SECRET_WORDS',status:'completed',exitCode:0}));
  late.close();
  writeFileSync(join(root,'rollout-2026-01-03T08-00-00-11111111-2222-3333-4444-555555555555.jsonl.zst'),'test placeholder');
  const before=tracker.db.prepare('SELECT count(*) n FROM positions').get().n;
  const report=await coverage(catalog,tracker);
  const month=m=>report.months.find(row=>row.month===m&&row.source==='All sources');
  assert.equal(report.first,'2026-01-03');
  assert.equal(report.firstService,'2026-03-01');
  assert.equal(report.last,'2026-05-02');
  assert.equal(report.lastService,'2026-03-01');
  assert.equal(month('2026-01').pending,1);
  assert.equal(month('2026-01').compressed,1);
  assert.equal(month('2026-02').records,0);
  assert.ok(month('2026-02').gap);
  assert.equal(month('2026-03').records,1);
  assert.equal(month('2026-03').events,1);
  assert.equal(month('2026-03').pending,0);
  assert.equal(month('2026-03').candidates,0);
  assert.equal(month('2026-05').candidates,1);
  assert.equal(report.sources[0].commands,3);
  assert.doesNotMatch(JSON.stringify(report),/SECRET|5147|node server|npm run|rollout-|22222222/);
  assert.equal(tracker.db.prepare('SELECT count(*) n FROM positions').get().n,before);
});

test('Unavailable sources and corrupt metadata do not suppress independent Claude or Antigravity dates',async t=>{
  const {root,source,tracker}=fixture(t);
  const claude=join(dirname(root),'projects');
  mkdirSync(claude,{recursive:true});
  writeFileSync(join(claude,'one.jsonl'),JSON.stringify({type:'user',timestamp:local(2,7),text:'DO NOT EXPORT'}));
  const agy=join(dirname(root),'brain');
  const logs=join(agy,'12345678-4321-4321-4321-123456789abc','.system_generated','logs');
  mkdirSync(logs,{recursive:true});
  writeFileSync(join(logs,'transcript.jsonl'),JSON.stringify({type:'GENERIC',created_at:local(8,5)}));
  writeFileSync(join(dirname(root),'thread_history_1.sqlite'),'invalid database');
  const sources=[source,{kind:'claude',label:'Claude',root:claude},{kind:'agy',label:'Antigravity',root:agy},
    {kind:'claude',label:'Missing',root:join(claude,'absent')},{kind:'codex',label:'Network',root:'\\\\remote\\other\\.codex\\sessions'}];
  const report=await coverage({read:()=>({sources})},tracker);
  assert.equal(report.first,'2026-02-07');
  assert.equal(report.last,'2026-08-05');
  assert.equal(report.firstService,'');
  assert.equal(report.sources.length,5);
  assert.equal(report.sources[1].records,1);
  assert.notEqual(report.sources[0].status,'Connected');
  assert.notEqual(report.sources[3].status,'Connected');
  assert.notEqual(report.sources[4].status,'Connected');
  assert.doesNotMatch(JSON.stringify(report),/DO NOT|12345678|\\\\remote/);
});
