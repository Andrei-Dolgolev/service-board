import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempDisposableSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {activity} from '../lib/activity.mjs';
import {datasetPath} from '../lib/dataset-access.mjs';
import {catalogRefs} from '../lib/datasets.mjs';
import {sampleFile} from '../lib/dataset-files.mjs';
import {profile,compareProfiles,relatedDatasets} from '../lib/dataset-related.mjs';

const names=['Copper Hills','Oak Valley','Maple Gardens','Clear Springs','West Ridge'];
const col=(column,values)=>profile({samples:[{table:'Items',columns:[column],rows:values.map(v=>[v])}]});
const byName=col('label',names);
const compare=(a,b)=>compareProfiles(a,b).hits;

test('Different headers match on values. Distinct overlap and repeated observations are separate.',()=>{
  const a=col('building',names.concat(names[0],'East Field'));
  const b=col('record',names.map(n=>JSON.stringify({area:{display:n.toUpperCase().replace(' ','   ')}})).concat(JSON.stringify({area:{display:'South Gate'}})));
  const [hit]=compare(a,b);
  assert.equal(hit.left.field,'building');
  assert.equal(hit.right.field,'record.area.display');
  assert.equal(hit.shared,5);
  assert.deepEqual(hit.examples[0],{a:'Copper Hills',b:'COPPER   HILLS',left:2,right:1});
  assert.equal(hit.leftOnly[0].a,'East Field');assert.equal(hit.rightOnly[0].b,'South Gate');
  assert.equal(hit.left.total,6);assert.equal(hit.right.total,6);
  assert.equal(compare(b,a)[0].shared,5);
  assert.equal(compare(byName,col('label',['Other A','Other B','Other C'])).length,0);
});

test('Dates, status labels, short codes, numeric sequences, secrets and one coincidental match are not evidence',()=>{
  for(const [k,v] of [['token',names],['email',names],['status',names],['value',names.map((_,i)=>String(123456+i))],
    ['value',names.map((_,i)=>'2026-01-0'+(i+1))],['value',names.map((_,i)=>'X0'+i)],
    ['value',names.map(n=>n+'@example.com')],['value',names.map(n=>'https://example.test/'+n+'?key=x')]]){
    const sample=col(k,v);assert.deepEqual(compare(sample,sample),[],k);
  }
  assert.equal(compare(byName,col('entry',[names[0],'Unknown place','Window Pane','Mountain Peak'])).length,0);
  assert.equal(compare(byName,col('key',names)).length,0);
});

test('Text files, nested records and feeds can refer to the same items with unrelated schemas',()=>{
  const examples=[
    ['CSV','area\n'+names.join('\n')],['TSV','zone\tqty\n'+names.map(x=>x+'\t1').join('\n')],
    ['JSON',JSON.stringify({extra:[{}],regions:names.map(label=>({metadata:{label}}))})],
    ['JSONL',names.map(x=>JSON.stringify({thing:x})).join('\n')],
    ['XML','<rss version="2.0"><channel>'+names.map(n=>'<item><title>'+n+'</title></item>').join('')+'</channel></rss>'],
    ['XML','<feed xmlns="http://www.w3.org/2005/Atom">'+names.map(n=>'<entry><title>'+n+'</title></entry>').join('')+'</feed>']
  ];
  for(const [type,raw] of examples){
    const p=profile(sampleFile(Buffer.from(raw),type));
    assert.equal(compare(byName,p)[0]?.shared,5,type);
  }
  assert.equal(sampleFile(Buffer.from('label\n'+'abcde\n'.repeat(2500)),'CSV').partial,true);
});

test('The action accepts only an indexed ID and a review flag',async()=>{
  for(const bad of [{},{id:'missing'},{id:'x',sql:'SELECT 1'},{id:'x',path:'x'},{id:'x',includeReview:1},null])
    await assert.rejects(relatedDatasets(new Map([['x',{}]]),bad),/indexed/);
});

function folder(t){
  const base=[process.cwd(),tmpdir()].find(p=>datasetPath(join(p,'Sample area','local.csv')));
  if(!base){t.skip('Requires an ordinary local folder');return;}
  const temp=mkdtempDisposableSync(join(base,'Compare '));t.after(()=>temp.remove());return temp.path;
}
test('Read-only CLI compares CSV with SQLite JSONB without automatic review, writes, views or arbitrary queries',async t=>{
  const dir=folder(t);if(!dir)return;
  const csv=join(dir,'map.csv'),path=join(dir,'catalog.db'),other=join(dir,'more.tsv');
  writeFileSync(csv,'label\n'+names.join('\n'));writeFileSync(other,'other\n'+names.join('\n'));
  const db=new DatabaseSync(path);
  db.exec('CREATE TABLE "strange""table"(detail JSONB); CREATE VIEW shadow AS SELECT * FROM "strange""table";');
  for(const code of names)db.prepare('INSERT INTO "strange""table" VALUES(jsonb(?))').run(JSON.stringify({code,token:code+' password'}));
  db.close();
  const history=activity(dir);
  const items=[csv,path,other].map((p,i)=>({path:p,role:i===2?'reference':'output',source:'Example',ref:'r'+i,time:1700000000000}));
  history.db.prepare('INSERT INTO dataset_history (id,data) VALUES (?,?)').run('example',JSON.stringify({items}));
  const refs=catalogRefs(history),id=Array.from(refs.values()).find(x=>x.path===csv).id;
  history.close();
  const before=readFileSync(path),index=readFileSync(join(dir,'activity.sqlite')),files=readdirSync(dir);
  function call(input){
    const child=spawnSync(process.execPath,['--no-warnings',join(import.meta.dirname,'..','board.mjs'),'dataset-related'],{
      input:JSON.stringify(input),encoding:'utf8',env:{...process.env,SERVICE_BOARD_HOME:dir},windowsHide:true,timeout:25000});
    assert.equal(child.status,0,child.stderr);return JSON.parse(child.stdout);
  }
  const result=call({id});
  assert.equal(result.excluded,1);assert.equal(result.checkedCount,1);assert.equal(result.matching,1);
  assert.equal(result.matches[0].hits[0].right.field,'detail.code');
  assert.equal(result.matches[0].hits[0].shared,5);
  assert.doesNotMatch(JSON.stringify(result),/password|shadow|token|catalog\.db|map\.csv/);
  const all=call({id,includeReview:true});
  assert.equal(all.matching,2);assert.equal(all.excluded,0);
  assert.deepEqual(index,readFileSync(join(dir,'activity.sqlite')));
  assert.deepEqual(before,readFileSync(path));assert.deepEqual(files,readdirSync(dir));
  writeFileSync(path+'-wal','busy');
  const pending=await relatedDatasets(refs,{id});
  assert.equal(pending.skipped,1);assert.equal(pending.matching,0);
});

test('Alternatives with identical overlaps still show independent differences and counts',()=>{
  const other=profile({samples:[{
    table:'Books',columns:['author','alias','editor','reviewer'],
    rows:names.map(n=>[n,n,n,n]).concat([['Old Town','Old Town','Highlands',names[0]]])
  }]});
  const hits=compare(byName,other);
  assert.deepEqual(hits.map(h=>h.right.field).sort(),['author','editor','reviewer']);
  assert.deepEqual(hits.flatMap(h=>h.rightOnly.map(v=>v.b)).sort(),['Highlands','Old Town']);
  assert.equal(hits.find(h=>h.right.field==='reviewer').examples[0].right,2);
});

test('A partial sample keeps distinct counts separate from the first hundred examples',()=>{
  const values=Array.from({length:3000},(_,i)=>'Printed volume '+i);
  const a=profile(sampleFile(Buffer.from('edition\n'+values.join('\n')),'CSV'));
  assert.ok(a.partial);
  const hit=compare(a,col('item',values.slice(500)))[0];
  assert.ok(hit.left.clipped);assert.equal(hit.left.rows,2048);
  assert.equal(hit.shared,1548);assert.equal(hit.left.total,2048);
  assert.equal(hit.right.total,2500);
  for(const key of ['examples','leftOnly','rightOnly'])assert.equal(hit[key].length,100);
});

test('Comparison links open the counted rows. Full checks are explicit and use the exact field.',async t=>{
  const dir=folder(t);if(!dir)return;
  const {datasetQuery,datasetRefs}=await import('../lib/datasets.mjs');
  const csv=join(dir,'latest.csv'),dbFile=join(dir,'archive.sqlite'),json=join(dir,'archive.json');
  const labels=['Alpha Town','ALPHA   TOWN','Alpha Township','Cedar Ridge','Maple Court',...Array.from({length:2043},(_,i)=>'Oak Creek '+i),'Winter launch'];
  writeFileSync(csv,'label,sequence\n'+labels.map((n,i)=>n+','+(i+1)).join('\n'));
  const rows=labels.map((n,i)=>({detail:{'a.b':n,a:{b:'Unrelated'},other:'Alpha Town'},sequence:i+1}));
  writeFileSync(json,JSON.stringify(rows));
  const db=new DatabaseSync(dbFile);
  db.exec('CREATE TABLE store(detail JSONB, sequence INTEGER, _board_position TEXT); BEGIN');
  const insert=db.prepare('INSERT INTO store VALUES (jsonb(?),?,?)');
  for(const row of rows)insert.run(JSON.stringify(row.detail),row.sequence,'hidden');
  db.exec('COMMIT');db.close();
  const refs=datasetRefs([],[],[csv,json,dbFile].map((path,i)=>({path,ref:'case'+i,role:'output',time:1700000000000})));
  const [a,b,c]=[...refs.keys()];
  const comparison=await relatedDatasets(refs,{id:a});
  assert.equal(comparison.matches.length,2);
  for(const id of [a,b,c]){
    const pair=comparison.matches.find(r=>r.id===(id===a?b:id)).hits[0];
    const side=id===a?pair.left:pair.right;
    assert.deepEqual(side.keys,id===a?[]:['a.b']);
    const query={id,table:side.table,column:side.column,search:'Alpha Town',
      match:{keys:side.keys,rows:side.rows,expected:2}};
    const sample=await datasetQuery(refs,query);
    assert.deepEqual(sample.rows.map(r=>r[1]),['1','2']);
    const sorted=await datasetQuery(refs,{...query,limit:1,sort:'sequence',desc:true});
    assert.equal(sorted.rows[0][1],'2');
    assert.equal((await datasetQuery(refs,{...query,offset:1,limit:1})).rows[0][1],'2');
    const verify=search=>datasetQuery(refs,{...query,search,match:{keys:side.keys,rows:0,expected:0}});
    assert.equal((await verify('Winter launch')).rows[0][1],'2049');
    assert.equal((await verify('Absent label')).total,0);
    await assert.rejects(datasetQuery(refs,{...query,match:{...query.match,expected:1}}),/sample has changed/);
    await assert.rejects(datasetQuery(refs,{...query,match:{...query.match,sql:'SELECT'}}),/comparison/);
  }
  assert.deepEqual((await datasetQuery(refs,{id:a,column:'label',search:'Alpha Town'})).rows.map(r=>r[1]),['1','3']);
});

test('The profile budget cannot split a row or overstate the sample window',()=>{
  const columns=Array.from({length:128},(_,i)=>'field'+i);
  const rows=Array.from({length:2048},(_,i)=>['Hill '+i%100,...Array(127).fill('{"v":"abc"}')]);
  const data=profile({samples:[{columns,rows,table:'Records'}]});
  const first=data.fields[0];
  assert.ok(data.partial&&first.clipped);
  assert.equal(first.rows,Math.floor(320000/255));
  assert.equal(first.values.get('hill 0').count,Math.ceil(first.rows/100));
});

test('WITHOUT ROWID keeps the same row across index choices. A skipped blob cannot prove absence.',async t=>{
  const dir=folder(t);if(!dir)return;
  const {querySQLite,sampleSQLite}=await import('../lib/dataset-sqlite.mjs');
  const path=join(dir,'regions.db'),db=new DatabaseSync(path);
  db.exec('CREATE TABLE store(id INTEGER PRIMARY KEY, detail JSONB, value TEXT, filler TEXT) WITHOUT ROWID; CREATE INDEX ordered ON store(value)');
  for(const [i,name] of ['West Town','East Town','South Town','North Town'].entries()){
    db.prepare('INSERT INTO store VALUES (?,jsonb(?),?,?)').run(i+1,JSON.stringify({name,padding:'A'.repeat(i?15:135000)}),name,'xyz'.repeat(140));
  }
  db.close();
  assert.equal((await sampleSQLite(path)).samples[0].rows[0][2],'West Town');
  for(const rows of [4,0]){
    const result=await querySQLite(path,{table:'store',column:'value',search:'West Town',match:{rows,expected:rows?1:0,keys:[]}});
    assert.equal(result.rows[0][2],'West Town');
    assert.equal(result.rows[0][0],'1');
  }
  await assert.rejects(querySQLite(path,{table:'store',column:'detail',search:'West Town',match:{rows:0,expected:0,keys:['name']}}),/unknown/);
});
