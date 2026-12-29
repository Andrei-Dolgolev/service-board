import test from 'node:test';
import assert from 'node:assert/strict';
import {queryFile,sniffFormat} from '../lib/dataset-files.mjs';

const query=(text,format,options)=>queryFile(Buffer.from(text),format,options);
const rss=`\ufeff<?xml version="1.0"?>
<!-- preview -->
<rss version="2.0"><channel>
  <title>Example collection</title>
  <item>
    <title>Winter &amp; spring</title>
    <description><![CDATA[<p>A <b>new</b> article &amp; &#x1f332;.</p>]]></description>
    <pubDate>Sat, 30 Nov 2024 21:00:00 -0500</pubDate>
    <link>https://example.invalid/?p=1&amp;source=test</link>
    <dc:creator>Example author</dc:creator><guid>article-1</guid>
  </item>
  <item><title>Autumn</title><description>Summary</description>
    <content:encoded>&lt;p&gt;Another article&lt;/p&gt;</content:encoded>
    <pubDate>Sun, 01 Dec 2024 01:00:00 +0000</pubDate>
  </item>
</channel></rss>`;

test('RSS handles CDATA, plain links, entity references and dates in different time zones',()=>{
  assert.equal(sniffFormat(Buffer.from(rss).subarray(0,100),'XML'),'RSS');
  const result=query(rss,'XML',{search:'ArTicle',sort:'published_at',desc:true,limit:1});
  assert.deepEqual(result.tables,['Entries']);
  assert.equal(result.total,2);
  assert.deepEqual(result.columns,['published_at','title','description','link','author','id']);
  assert.equal(result.types[0],'Date');
  assert.deepEqual(result.rows,[['2024-12-01T02:00:00.000Z','Winter & spring','A new article & 🌲.',
    'https://example.invalid/?p=1&source=test','Example author','article-1']]);
  assert.equal(query(rss,'RSS',{sort:'published_at'}).rows[0][2],'Another article');
  assert.equal(query(rss,'RSS',{column:'title',search:'article'}).total,0);
  assert.equal(query(rss,'RSS',{column:'description',search:'article'}).total,2);
});

test('Atom supports namespaced tags, quoted attributes, XHTML and alternate links',()=>{
  const text=`<?xml version="1.0"?><atom:feed xmlns:atom="http://www.w3.org/2005/Atom">
    <atom:entry>
      <atom:link rel="self" href="ignored"/><atom:link href='https://example.invalid/p?a=1&amp;b=2' rel="alternate"/>
      <atom:updated>2025-03-14T06:00:00+02:00</atom:updated>
      <atom:title>News &#38; ideas</atom:title><atom:id>urn:id:1</atom:id>
      <atom:author><atom:name>Example</atom:name></atom:author>
      <atom:content type="xhtml"><div><p title="1 > 0">Try</p><p>again.</p></div></atom:content>
    </atom:entry></atom:feed>`;
  assert.equal(sniffFormat(Buffer.from(text),'XML'),'Atom');
  assert.deepEqual(query(text,'XML').rows,[['2025-03-14T04:00:00.000Z','News & ideas','Try again.',
    'https://example.invalid/p?a=1&b=2','Example','urn:id:1']]);
  assert.equal(query('<feed xmlns="http://www.w3.org/2005/Atom"></feed>','XML').total,0);
  assert.equal(query('<rss><item><description><![CDATA[&lt;p&gt;Plain&lt;/p&gt;]]></description></item></rss>','RSS').rows[0][2],'Plain');
});

test('Unrelated documents, DTDs, damaged feeds and unsupported encodings do not expose contents',()=>{
  assert.equal(sniffFormat(Buffer.from('<html><rss></rss></html>'),'XML'),'XML');
  for(const body of ['<html><title>SAMPLE</title></html>',
    '<!DOCTYPE rss [<!ENTITY x SYSTEM "file:///SAMPLE">]><rss>&x;</rss>',
    '<rss><channel><item><title>SAMPLE</title></rss>','<rss><item><![CDATA[SAMPLE</item></rss>']){
    assert.throws(()=>query(body,'RSS'),e=>!e.message.includes('SAMPLE')&&/RSS/.test(e.message));
  }
  assert.throws(()=>query('<data/>','XML'),/RSS and Atom/);
  assert.throws(()=>queryFile(Buffer.from([0xff,0xff]),'JSON'),/UTF/);
});

test('CSV supports quoting, newlines, duplicate fields and uneven rows. TSV accepts UTF-16 BOM.',()=>{
  const text='\ufeffname,name,,count\r\n"River, valley","line 1\r\nline 2",x,11\r\n"Say ""hi""",,y,2\r\nSam\n';
  const page=query(text,'CSV',{sort:'count',offset:1,limit:2});
  assert.deepEqual(page.columns,['name','name (2)','Column 3','count']);
  assert.deepEqual(page.types,['Text','Text','Text','Number']);
  assert.equal(page.total,3);
  assert.deepEqual(page.rows,[['River, valley','line 1\r\nline 2','x','11'],['Sam','','','']]);
  assert.equal(query(text,'CSV',{sort:'count',limit:1}).rows[0][0],'Say "hi"');
  assert.deepEqual(queryFile(Buffer.from('\ufeffa\tb\nc\td','utf16le'),'TSV').rows,[['c','d']]);
  assert.deepEqual(query('id,n\n','CSV').columns,['id','n']);
  assert.throws(()=>query('a,b\n"unterminated,x','CSV'),/quoting/);
});

test('JSON arrays, scalar records, large identifiers, JSONL and selectable child collections',()=>{
  const input='{"first":[{"id":1234567890123456789,"ok":true}],"second":[{"name":"Sample","meta":{"x":1}}]}';
  const a=query(input,'JSON',{table:'',column:'',sort:''});
  assert.deepEqual(a.tables,['first','second']);
  assert.equal(a.table,'first');
  assert.deepEqual(a.rows,[['1234567890123456789','true']]);
  assert.deepEqual(query(input,'JSON',{table:'second'}).rows,[['Sample','{"x":1}']]);
  const mixed='{"Root fields":[{"id":2}],"created":"2025-01-30"}';
  assert.deepEqual(query(mixed,'JSON').tables,['Root fields','Root fields (2)']);
  assert.deepEqual(query(mixed,'JSON',{table:'Root fields (2)'}).rows,[['2025-01-30']]);
  assert.deepEqual(query('{"price":2.5,"id":"001"}','JSON').types,['Number','Text']);
  assert.deepEqual(query('["demo",false,4,null]','JSON').rows,[['demo'],['false'],['4'],['']]);
  const lines='{"__proto__":"alpha"}\n{"name":"Beta"}\n\n{"name":"Gamma","other":null}';
  assert.deepEqual(query(lines,'JSONL',{search:'ALPHA'}).rows,[['alpha','','']]);
  assert.deepEqual(query(lines,'JSONL',{column:'name',search:'a'}).rows,[['','Beta',''],['','Gamma','']]);
  assert.equal(query('[]','JSON').total,0);
});

test('Nested JSON stays complete with precise integer tokens within the inspector budget',()=>{
  const object='{"id":1234567890123456789,"value":"'+'z'.repeat(8000)+'"}';
  for(const format of ['JSON','JSONL'])
    assert.equal(query('{"details":'+object+'}',format).rows[0][0],object);
  assert.equal(query('id,details\n1,"'+object.replaceAll('"','""')+'"','CSV').rows[0][1],object);
  assert.equal(query('1234567890123456789','JSON').rows[0][0],'1234567890123456789');
});

test('Bounds, literal search, invalid selections, paging and error redaction',()=>{
  const rows=JSON.stringify(Array.from({length:105},(_,i)=>({id:i,name:i===8?'[item]':'item'})));
  assert.equal(query(rows,'JSON',{limit:1000}).rows.length,100);
  assert.equal(query(rows,'JSON',{limit:50,offset:100}).rows.length,5);
  assert.equal(query(rows,'JSON',{search:'[item]'}).total,1);
  assert.equal(query(rows,'JSON',{search:'%'}).total,0);
  const clipped=query(JSON.stringify([{name:'x'.repeat(5000)+'last'}]),'JSON',{search:'last'});
  assert.equal(clipped.total,1);
  assert.ok(clipped.notice&&clipped.rows[0][0].length<=4096);
  for(const request of [{column:'unknown'},{sort:'unknown'},{table:'unknown'},{search:'s'.repeat(600)}])
    assert.throws(()=>query(rows,'JSON',request));
  for(const format of ['JSON','JSONL'])
    assert.throws(()=>query('{"SAMPLE":invalid}',format),e=>!e.message.includes('SAMPLE'));
  assert.throws(()=>query('['.repeat(65)+']'.repeat(65),'JSON'),/limits/);
  assert.throws(()=>queryFile(Buffer.alloc(8*1024*1024+1),'CSV'),/limits/);
  assert.throws(()=>query('field,'.repeat(129),'CSV'),/limits/);
  assert.throws(()=>query('a\n'+'1\n'.repeat(50001),'CSV'),/limits/);
});
