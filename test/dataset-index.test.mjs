import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {mkdtempDisposableSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {activity} from '../lib/activity.mjs';
import {scanDatasets,datasetCoverage,indexedEvidence} from '../lib/dataset-index.mjs';
import {datasetPath} from '../lib/dataset-access.mjs';
import {catalogRefs,datasetCards,datasetQuery,reviewDataset} from '../lib/datasets.mjs';

function fixture(t){
  const base=[process.cwd(),tmpdir()].find(dir=>datasetPath(join(dir,'Sample data','records.db')));
  if(!base){t.skip('Requires an ordinary local project folder');return;}
  const tmp=mkdtempDisposableSync(join(base,'Research '));
  const dir=tmp.path,root=join(dir,'.codex','sessions');
  mkdirSync(root,{recursive:true});
  const history=activity(dir);
  const db=new DatabaseSync(join(dir,'.codex','thread_history_1.sqlite'));
  t.after(()=>{db.close();history.close();tmp.remove();});
  db.exec('CREATE TABLE thread_items (thread_id TEXT, created_at_ms INTEGER, item_type TEXT, item_json TEXT)');
  const add=(type,data)=>db.prepare("INSERT INTO thread_items VALUES('abc',?,?,?)").run(
    Date.now(),type,JSON.stringify({status:'completed',cwd:dir,...data}));
  const row={root,id:'source',kind:'codex',label:'Example'};
  const scan=(force=false)=>scanDatasets(history.db,row,()=>{},force);
  const cards=()=>datasetCards(catalogRefs(history));
  return {dir,root,history,db,add,scan,cards,row};
}

test('Discovery is independent of runnable workflows, validates files and remembers review by path',async t=>{
  const f=fixture(t);
  if(!f)return;
  const {dir,add,history,scan,cards,row}=f;
  const link=join(dir,'linked export.csv');
  writeFileSync(link,'sensor,total\nnorth,150\nsouth,300');
  writeFileSync(join(dir,'observations.tsv'),'a\tb\none\t2\n');
  writeFileSync(join(dir,'broken.db'),'invalid database');
  const db=new DatabaseSync(join(dir,'sample.sqlite3'));
  db.exec('CREATE TABLE measures(value INTEGER); INSERT INTO measures VALUES(8)');
  db.close();
  const text='[Export]('+link.replaceAll('\\','/').replaceAll(' ','%20')+')';
  add('agentMessage',{phase:'final_answer',text});
  add('commandExecution',{command:'python -c "sqlite3.connect(\'sample.sqlite3\')"',exitCode:0,
    aggregatedOutput:'sensitive payload'.repeat(70000)});
  add('fileChange',{changes:[{kind:{type:'add'},path:'observations.tsv',diff:'private diff'},
    {kind:{type:'update'},path:'broken.db'},{kind:{type:'delete'},path:'deleted.csv'}]});
  add('commandExecution',{command:'echo absent.csv',exitCode:0});
  add('commandExecution',{command:'echo failed.csv',exitCode:1});
  await scan();
  assert.equal(cards().length,3);
  assert.equal(history.db.prepare('SELECT count(*) n FROM workflow_steps').get().n,0);
  const status=datasetCoverage(history.db,[row],cards());
  assert.equal(status.review,1);
  assert.equal(status.sources[0].excluded,1);
  assert.equal(status.sources[0].missing,1);
  assert.doesNotMatch(history.db.prepare('SELECT data FROM dataset_history').get().data,
    /sensitive payload|private diff|sqlite3\.connect|deleted\.csv|failed\.csv|north,150/);
  const csv=cards().find(c=>c.dataset.path===link);
  assert.equal(csv.dataset.needsReview,true);
  assert.deepEqual((await datasetQuery(catalogRefs(history),{id:csv.id,search:'south'})).rows,[['south','300']]);
  assert.deepEqual((await datasetQuery(catalogRefs(history),{id:cards().find(c=>c.family==='SQLite').id})).rows,[['8']]);
  assert.throws(()=>reviewDataset(history,{confirmed:true,id:'unlisted'}));
  assert.throws(()=>reviewDataset(history,{confirmed:true,id:csv.id,path:link}));
  reviewDataset(history,{confirmed:true,id:csv.id});
  await scan(true);
  assert.equal(cards().find(c=>c.id===csv.id).dataset.needsReview,false);
  reviewDataset(history,{confirmed:false,id:csv.id});
  assert.equal(cards().find(c=>c.id===csv.id).dataset.needsReview,true);
});

test('Direct agent JSON outputs and JSON Lines usage are reviewable without collecting unrelated settings',async t=>{
  const f=fixture(t);
  if(!f)return;
  const {dir,history,scan,cards,add}=f;
  for(const name of ['observations.json','series.jsonl','other.json','config.json'])
    writeFileSync(join(dir,name),'{"count":21}');
  add('commandExecution',{command:'exporter --output observations.json --input series.jsonl other.json',exitCode:0});
  add('commandExecution',{command:'exporter --output config.json',exitCode:0});
  await scan();
  assert.equal(cards().length,2);
  for(const card of cards()){
    assert.ok(card.dataset.needsReview);
    assert.equal((await datasetQuery(catalogRefs(history),{id:card.id})).total,1);
  }
});

test('A later mention does not erase older days or supply a date to undated records',async t=>{
  const f=fixture(t);
  if(!f)return;
  const {root,dir,add,db,scan,cards}=f;
  writeFileSync(join(dir,'weekly.csv'),'total\n1');
  for(const time of [Date.UTC(2025,9,25),Date.UTC(2025,11,29),Date.UTC(2025,11,29)+5]){
    const row=add('commandExecution',{command:'cat weekly.csv',exitCode:0});
    db.prepare('UPDATE thread_items SET created_at_ms=? WHERE rowid=?').run(time,row.lastInsertRowid);
  }
  writeFileSync(join(root,'undated.jsonl'),JSON.stringify({
    type:'response_item',payload:{type:'message',role:'assistant',phase:'final_answer',
      content:[{type:'output_text',text:'[Report](<'+join(dir,'weekly.csv').replaceAll('\\','/')+'>)'}]}})+'\n');
  await scan();
  const card=cards()[0];
  assert.equal(card.uses.length,3);
  assert.ok(card.first.startsWith('2025-10')&&card.last.startsWith('2025-12'));
  assert.equal(card.uses.at(-1).at,'');
  assert.match(card.uses.at(-1).why,/Date not recorded/);
});

test('Desktop evidence retains separate sessions on the same day and compacts repeated reads within each',async t=>{
  const f=fixture(t);
  if(!f)return;
  const {dir,db,add,scan,cards}=f;
  writeFileSync(join(dir,'weekly.csv'),'total\n1');
  for(const [i,id] of ['alpha','beta','alpha'].entries()){
    const row=add('commandExecution',{command:'cat weekly.csv',exitCode:0});
    db.prepare('UPDATE thread_items SET created_at_ms=?,thread_id=? WHERE rowid=?')
      .run(Date.UTC(2025,9,25)+i,id,row.lastInsertRowid);
    await scan();
  }
  assert.deepEqual(cards()[0].uses.map(u=>u.ref),['Desktop record 3','Desktop record 2']);
  await scan(true);
  assert.deepEqual(cards()[0].uses.map(u=>u.ref),['Desktop record 3','Desktop record 2']);
});

test('Pending records, changed transcripts and temporarily missing sources do not reset other history',async t=>{
  const f=fixture(t);
  if(!f)return;
  const {dir,root,db,add,history,scan,cards,row}=f;
  const entry={command:'analyze --input sales.csv',exitCode:0,status:'inProgress'};
  writeFileSync(join(dir,'sales.csv'),'total\n2');
  add('commandExecution',entry);
  await scan();
  assert.equal(indexedEvidence(history.db).length,0);
  db.prepare("UPDATE thread_items SET item_json=json_set(item_json,'$.status','completed')").run();
  await scan();
  assert.equal(cards().length,1);
  await scan();
  assert.equal(cards()[0].count,1);
  const extra=join(dir,'other.tsv');
  const append=()=>writeFileSync(join(root,'record.jsonl'),JSON.stringify({
    type:'response_item',payload:{type:'message',role:'assistant',phase:'final_answer',
      content:[{type:'output_text',text:'[Report](<'+extra.replaceAll('\\','/')+'>)'}]}})+'\n');
  append();
  await scan();
  assert.equal(cards().length,1);
  writeFileSync(extra,'total\n4');
  await scan();
  assert.equal(cards().length,2);
  await scanDatasets(history.db,row,()=>{throw Error('offline')},true);
  assert.equal(cards().length,2);
  assert.equal(datasetCoverage(history.db,[row],cards()).sources[0].status,'Unavailable');
  await scan();
  assert.equal(datasetCoverage(history.db,[row],cards()).sources[0].status,'Connected');
  db.exec('ALTER TABLE thread_items RENAME TO inaccessible');
  await scan(true);
  assert.equal(cards().length,2);
  assert.equal(datasetCoverage(history.db,[row],cards()).sources[0].status,'Incomplete');
});
