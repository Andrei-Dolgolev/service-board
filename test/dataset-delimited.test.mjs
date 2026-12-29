import test from 'node:test';
import assert from 'node:assert/strict';
import {appendFileSync,mkdtempDisposableSync,statSync,truncateSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {datasetPath,delimitedSource,inspectFiles} from '../lib/dataset-access.mjs';
import {queryFile} from '../lib/dataset-files.mjs';
import {queryDelimited} from '../lib/dataset-delimited.mjs';
import {datasetRefs,datasetCards,datasetQuery} from '../lib/datasets.mjs';

function fixture(name,run){
  test(name,async t=>{
    const base=[process.cwd(),tmpdir()].find(p=>datasetPath(join(p,'Sample data','values.csv')));
    if(!base)return t.skip('Use a regular project directory outside hidden or system folders.');
    const tmp=mkdtempDisposableSync(join(base,'Sample data '));
    t.after(()=>tmp.remove());
    await run(name=>join(tmp.path,name));
  });
}

fixture('Small streaming pages agree with the in-memory reader, including uneven rows',async file=>{
  const csv=file('scores.csv');
  const bytes=Buffer.from('\ufeffname,name,score\r\n"a, b","one\r\ntwo",22,x\r\n"Say ""hi""",,3,y\r\nCarol\n');
  writeFileSync(csv,bytes);
  for(const options of [{},{sort:'score',desc:true,offset:1},{column:'Column 4',search:'X'},
    {search:'ONE\r\nTWO',column:'name (2)'},{limit:1,offset:9},{sort:'Column 4'}])
    assert.deepEqual(await queryDelimited(csv,'CSV',options),queryFile(bytes,'CSV',options));
  for(const invalid of [{table:'other'},{column:'Column 6'},{sort:'unknown'},{search:'x'.repeat(513)}])
    await assert.rejects(queryDelimited(csv,'CSV',invalid));
  await assert.rejects(queryDelimited(csv,'TSV'),/Invalid/);
  writeFileSync(csv,'x');
  assert.deepEqual((await queryDelimited(csv,'CSV')).columns,['x']);
});

fixture('CSV streaming crosses split multibyte and escaped characters and rejects malformed records',async file=>{
  const csv=file('crossing.csv'),start='id,description\r\n1,"';
  for(const suffix of ['""phrase""','🍀','\r\n']){
    const bytes=Buffer.from(start+'x'.repeat(262143-start.length)+suffix+'end"\r\n2,plain');
    writeFileSync(csv,bytes);
    const options={search:suffix.replaceAll('""','"')+'end'};
    const result=await queryDelimited(csv,'CSV',options);
    assert.deepEqual(result,queryFile(bytes,'CSV',options));
    assert.equal(result.total,1);
    assert.match(result.notice,/shortened/);
  }
  writeFileSync(csv,'field\nvalid\n"damaged value');
  await assert.rejects(queryDelimited(csv,'CSV',{limit:1}),e=>/quoting/.test(e.message)&&!e.message.includes('damaged'));
  writeFileSync(csv,Buffer.from([0x61,0x0a,0xe2,0x82]));
  await assert.rejects(queryDelimited(csv,'CSV'),/UTF/);
  writeFileSync(csv,'x,'.repeat(129));
  await assert.rejects(queryDelimited(csv,'CSV'),/limits/);
});

fixture('Full-file selection retains correct ordering if a late value changes the inferred type',async file=>{
  const csv=file('readings.csv');
  const bytes=Buffer.from('value,label\n-99,first\n-2,second\n'+
    '12,middle\n'.repeat(13000)+'-2,third\n7,latest\ntext,last\n');
  writeFileSync(csv,bytes);
  for(const options of [{sort:'value',limit:2},{sort:'value',desc:true,limit:2,offset:1},
    {sort:'value',search:'i',column:'label',limit:1},{sort:'value',limit:1,offset:12000}])
    assert.deepEqual(await queryDelimited(csv,'CSV',options),queryFile(bytes,'CSV',options));
});

fixture('Search, sorting and pagination cover the entire CSV above 64 MiB and UTF-16 TSV above 8 MiB',async file=>{
  for(const format of ['CSV','TSV']){
    const tsv=format==='TSV',path=file(tsv?'summary.tsv':'summary.csv');
    const encoding=tsv?'utf16le':'utf8',sep=tsv?'\t':',',batches=tsv?5:66;
    writeFileSync(path,'\ufeffid'+sep+'label\r\n',encoding);
    const block=Buffer.from(('12'+sep+'x'.repeat(1024)+'\r\n').repeat(1024),encoding);
    for(let i=0;i<batches;i++)appendFileSync(path,block);
    appendFileSync(path,'2'+sep+'"last\r\nitem"\r\n1'+sep+'final',encoding);
    const before=statSync(path);
    assert.ok(before.size>(tsv?8:64)*1024*1024);
    const meta=inspectFiles([path]).get(path);
    assert.equal(meta.issue,'');
    assert.equal(meta.buffer,undefined);
    assert.match(inspectFiles([path],true).get(path).issue,/8 MiB/);
    const refs=datasetRefs([],[{artifact:path,status:'artifact',time:Date.now()}]);
    const [card]=datasetCards(refs);
    assert.equal(card.dataset.issue,'');
    assert.equal(card.dataset.format,format);
    const result=await datasetQuery(refs,{id:card.id,sort:'id',offset:1,limit:1});
    assert.equal(result.total,batches*1024+2);
    assert.deepEqual(result.rows,[['2','last\r\nitem']]);
    const filtered=await datasetQuery(refs,{id:card.id,column:'label',search:'FINAL'});
    assert.equal(filtered.total,1);
    assert.deepEqual(filtered.rows,[['1','final']]);
    assert.equal(statSync(path).mtimeMs,before.mtimeMs);
  }
});

fixture('Metadata identifies SQLite by header only and enforces separate file limits',async file=>{
  for(const ext of ['db','sqlite','sqlite3']){
    const path=file('sample.'+ext);
    for(const [text,sqlite] of [['short',false],['not actually a database',false],['SQLite format 3\0more',true]]){
      writeFileSync(path,text);
      const info=inspectFiles([path]).get(path);
      assert.equal(info.sqlite,sqlite);
      assert.equal(info.buffer,undefined);
      const refs=datasetRefs([],[{artifact:path,status:'artifact',time:Date.now()}]);
      assert.equal(datasetCards(refs).length,Number(sqlite));
    }
  }
  const csv=file('oversize.csv'),json=file('oversize.json');
  writeFileSync(csv,'a\n1');
  const chunks=delimitedSource(csv,'CSV');
  appendFileSync(csv,'\n2');
  await assert.rejects(async()=>{for await(const _ of chunks())assert.fail();},/changed/);
  truncateSync(csv,128*1024*1024+1);
  writeFileSync(json,'[]');
  truncateSync(json,8*1024*1024+1);
  assert.match(inspectFiles([json]).get(json).issue,/8 MiB/);
  await assert.rejects(queryDelimited(csv,'CSV'),/128 MiB/);
  await assert.rejects(queryDelimited(file('credentials.csv'),'CSV'),/Invalid dataset location/);
});
