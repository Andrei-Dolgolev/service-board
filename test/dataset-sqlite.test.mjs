import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempDisposableSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {execFileSync,spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {querySQLite,sqliteCounts} from '../lib/dataset-sqlite.mjs';

const schema=`
  PRAGMA journal_mode=WAL;
  CREATE TABLE "Daily ""Report" (
    id INTEGER PRIMARY KEY AUTOINCREMENT, "product name" TEXT, cost REAL, payload BLOB,
    "quote""field" TEXT, calculated TEXT GENERATED ALWAYS AS (upper("product name")) VIRTUAL
  );
  INSERT INTO "Daily ""Report"("product name",cost,payload,"quote""field")
    VALUES ('Alpha%',8, X'007f','one'), ('beta',10, NULL,'100%'),('Éclair',4.5,X'FF','two');
  CREATE VIEW dashboard AS SELECT 1;
  CREATE TABLE A_EmptyTable(item TEXT);
  CREATE TABLE LongValues(item TEXT);
  INSERT INTO LongValues VALUES (replace(hex(zeroblob(450)), '0','q')||'tail');
  CREATE TABLE Structured("value@col" JSON, plain TEXT, binary JSONB, packed JSONB, other BLOB);
  INSERT INTO Structured VALUES ('{"id":9223372036854775807,"text":"' || hex(zeroblob(1024)) || '"}',
    '[{"v":"' || hex(zeroblob(1024)) || '"}]', X'FF',NULL,X'FF');
`;
const table='Daily "Report';
async function exercise(file,packed=''){
  const counts=await sqliteCounts(file);
  assert.deepEqual(counts,{tables:['A_EmptyTable',table,'LongValues','Structured'],counts:[0,3,1,1]});
  const first=await querySQLite(file,{table:'',column:'',sort:'',offset:0,limit:50});
  assert.deepEqual(first.tables,counts.tables);
  assert.equal(first.counts,undefined);
  assert.equal(first.table,table);
  assert.deepEqual(first.columns,['id','product name','cost','payload','quote"field']);
  assert.deepEqual(first.types,['INTEGER','TEXT','REAL','BLOB','TEXT']);
  assert.equal(first.total,3);
  assert.deepEqual(first.rows[0],['1','Alpha%','8.0','[BLOB]','one']);
  const matches=await querySQLite(file,{search:'%',sort:'cost',desc:true,limit:1});
  assert.equal(matches.total,2);
  assert.equal(matches.rows.length,1);
  assert.equal(matches.rows[0][1],'beta');
  const second=await querySQLite(file,{search:'%',sort:'cost',desc:true,offset:1,limit:1});
  assert.equal(second.rows[0][1],'Alpha%');
  const specific=await querySQLite(file,{column:'quote"field',search:'%'});
  assert.equal(specific.total,1);
  assert.equal(specific.rows[0][1],'beta');
  const unicode=await querySQLite(file,{search:'éCLAIR'});
  assert.equal(unicode.rows[0][1],'Éclair');
  const long=await querySQLite(file,{table:'LongValues',search:'tail',limit:500});
  assert.equal(long.limit,100);
  assert.ok(long.notice);
  assert.ok(long.rows[0][0].endsWith('…'));
  const empty=await querySQLite(file,{table:'A_EmptyTable'});
  assert.equal(empty.table,'A_EmptyTable');
  assert.equal(empty.total,0);
  const json=await querySQLite(file,{table:'Structured',search:'9223372036854775807'});
  if(json.notice)assert.match(json.notice,/cannot filter binary JSON/);
  assert.equal(json.rows[0][0],'{"id":9223372036854775807,"text":"'+'0'.repeat(2048)+'"}');
  assert.equal(json.rows[0][1],'[{"v":"'+'0'.repeat(2048)+'"}]');
  assert.equal(json.rows[0][2],'[BLOB]');
  assert.equal(json.rows[0][3],packed);
  assert.equal(json.rows[0][4],'[BLOB]');
  if(packed){
    const filtered=await querySQLite(file,{table:'Structured',column:'packed',search:'sample key'});
    if(filtered.notice){
      assert.match(filtered.notice,/cannot filter binary JSON/);
      assert.equal(filtered.total,0);
    }else assert.equal(filtered.total,1);
  }
  assert.equal((await querySQLite(file,{search:"' OR 1=1 --"})).total,0);
  await assert.rejects(querySQLite(file,{table:'dashboard'}),/available SQLite table/);
  await assert.rejects(querySQLite(file,{sort:'cost; DELETE FROM A_EmptyTable'}),/visible column/);
}

function fixture(t,sql=schema){
  const folder=mkdtempDisposableSync(join(tmpdir(),'Board SQL '));
  t.after(()=>folder.remove());
  const file=join(folder.path,'query #1 %.sqlite');
  const db=new DatabaseSync(file);
  try{db.exec(sql);}finally{db.close();}
  return file;
}

test('SQLite preview uses schema, literal search, numeric sort and paging without writes or WAL sidecars',async t=>{
  const file=fixture(t);
  const bytes=readFileSync(file);
  await exercise(file);
  assert.deepEqual(readFileSync(file),bytes);
  assert.deepEqual(readdirSync(join(file,'..')),['query #1 %.sqlite']);
  for(const request of [{sql:'UPDATE A_EmptyTable SET item=NULL'},{table:'sqlite_sequence'},
    {table:'A_EmptyTable; DROP TABLE LongValues'},{column:'calculated'},{column:'missing'},
    {search:'x'.repeat(257)},{offset:-1},{limit:0},{sort:'\0'}])
    await assert.rejects(querySQLite(file,request));
  const missing=file+'.missing.sqlite';
  await assert.rejects(querySQLite(missing),/existing/);
  assert.deepEqual(readdirSync(join(file,'..')),['query #1 %.sqlite']);
});

test('SQLite preview opens the first table if all tables are empty',async t=>{
  const file=fixture(t,'CREATE TABLE Zulu(id INTEGER); CREATE TABLE Alpha(title TEXT);');
  const result=await querySQLite(file);
  assert.equal(result.table,'Alpha');
  assert.deepEqual(result.columns,['title']);
  assert.equal(result.total,0);
});

test('SQLite preview refuses active journals, invalid files and view-only databases',async t=>{
  for(const suffix of ['-journal','-wal']){
    const file=fixture(t);
    writeFileSync(file+suffix,'pending journal');
    await assert.rejects(querySQLite(file),/active journal/);
    await assert.rejects(sqliteCounts(file),/active journal/);
  }
  await assert.rejects(querySQLite(fixture(t,'CREATE VIEW demo AS SELECT 1')),/No ordinary/);
  const corrupt=fixture(t);
  writeFileSync(corrupt,'not a database');
  await assert.rejects(querySQLite(corrupt),/Cannot read/);
});

test('SQLite preview excludes FTS virtual and shadow tables and supports unusual identifiers', async t=>{
  const file=fixture(t,`
    CREATE VIRTUAL TABLE fulltext USING fts5(body);
    CREATE TABLE "odd"";--" ("id" INTEGER, "sample""string" TEXT);
    INSERT INTO "odd"";--" VALUES(9223372036854775807,'A');
  `);
  const result=await querySQLite(file,{column:'sample"string',search:'a'});
  assert.deepEqual(result.tables,['odd";--']);
  assert.deepEqual(result.rows,[['9223372036854775807','A']]);
  assert.deepEqual(await sqliteCounts(file),{tables:['odd";--'],counts:[1]});
});

test('SQLite JSONB is searchable, retaining exact integers while ordinary blobs stay hidden',async t=>{
  const file=fixture(t,`
    CREATE TABLE example (data JSONB, flexible BLOB, other BLOB, flag JSONB);
    INSERT INTO example VALUES(jsonb('{"nested":{"id":9223372036854775807}}'),
      jsonb('["Alpha","Beta"]'),X'00',jsonb('true'));
    INSERT INTO example VALUES(X'FF',X'00',X'CAFE',NULL);
  `);
  const first=await querySQLite(file,{column:'data',search:'nested'});
  assert.deepEqual(first.rows,[['{"nested":{"id":9223372036854775807}}','["Alpha","Beta"]','[BLOB]','true']]);
  assert.equal((await querySQLite(file,{search:'beta'})).total,1);
  assert.deepEqual((await querySQLite(file,{offset:1})).rows,[['[BLOB]','[BLOB]','[BLOB]','']]);
  assert.deepEqual(await sqliteCounts(file),{tables:['example'],counts:[2]});
});

test('SQLite limits JSON per cell and per page, without clipping small valid data',async t=>{
  const file=fixture(t,`
    CREATE TABLE example (data JSON);
    INSERT INTO example VALUES('["' || hex(zeroblob(75000)) || '"]');
    WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<12)
      INSERT INTO example SELECT '["' || hex(zeroblob(50000)) || '"]' FROM seq;
    INSERT INTO example VALUES('[1,2]');
  `);
  const page=await querySQLite(file);
  assert.ok(page.notice);
  assert.equal(page.rows[0][0].length,512);
  assert.equal(page.rows[1][0].length,100004);
  assert.equal(page.rows.at(-2)[0].length,512);
  assert.equal(page.rows.at(-1)[0],'[1,2]');
  assert.equal((await querySQLite(file,{offset:12,limit:1})).rows[0][0].length,100004);
});

test('Running Ubuntu previews the same disposable database inside the default home directory',
  {skip:process.env.SERVICE_BOARD_WSL_REPLAY_TEST==='1'?false:'Optional Windows + running Ubuntu integration'},async t=>{
    const exe=join(process.env.SystemRoot,'System32','wsl.exe');
    const active=execFileSync(exe,['--list','--running','--quiet'],{encoding:'utf16le',windowsHide:true,timeout:6000});
    if(!active.split(/\r?\n/).some(s=>s.trim()==='Ubuntu'))return t.skip('Ubuntu is stopped');
    // Keep ownership and cleanup of the temporary directory in one process.
    const packed='{"sample key":9223372036854775807,"nested":["'+'x'.repeat(1024)+'"]}';
    const mem=new DatabaseSync(':memory:');
    let hex;
    try{hex=mem.prepare('SELECT hex(jsonb(?)) AS data').get(packed).data;}finally{mem.close();}
    const setup=`
import sqlite3,sys,tempfile
from pathlib import Path
with tempfile.TemporaryDirectory(dir=Path.home(),prefix='Board SQL ') as root:
    file=Path(root)/'sample #1 %.sqlite3'
    db=sqlite3.connect(file)
    db.executescript(${JSON.stringify(schema)})
    db.execute("UPDATE Structured SET packed=X'${hex}'")
    db.commit()
    db.close()
    print(file,flush=True)
    sys.stdin.buffer.read()
    assert [file]==list(Path(root).iterdir())
`;
    const child=spawn(exe,['-d','Ubuntu','--cd','/','--exec','/usr/bin/python3','-I','-S','-B','-c',setup],{windowsHide:true});
    const closed=once(child,'close');
    t.after(async()=>{child.stdin.end();assert.equal((await closed)[0],0);});
    const lines=createInterface({input:child.stdout});
    const file=await Promise.race([once(lines,'line').then(([s])=>s),closed.then(()=>{throw Error('Ubuntu fixture failed');})]);
    await exercise(file,packed);
    for(const rows of [3,0]){
      const exact=await querySQLite(file,{table,column:'product name',search:'ÉCLAIR',match:{keys:[],rows,expected:rows?1:0}});
      assert.equal(exact.total,1);
      assert.equal(exact.rows[0][1],'Éclair');
    }
  });
