// File adapters only see a bounded in-memory copy from the dataset resolver.
// They never follow feed links, resolve external entities or evaluate expressions.
import {comparisonFilter} from './dataset-match.mjs';
const MAX_BYTES=8*1024*1024, MAX_RECORDS=50000, MAX_CELLS=500000;
export const MAX_COLUMNS=128,PREVIEW_CHARS=4096;
const large=()=>{throw Error('This file exceeds the preview limits. Try a smaller extract.');};
const invalidFeed=()=>{throw Error('Unable to read this feed. Choose an RSS or Atom file without a DTD.');};
export function textDecoder(bytes,strict){
  const encoding=bytes[0]===255&&bytes[1]===254?'utf-16le':bytes[0]===254&&bytes[1]===255?'utf-16be':'utf-8';
  return new TextDecoder(encoding,{fatal:strict});
}
export function decodeText(decoder,bytes,stream=false){
  try{return decoder.decode(bytes,{stream});}
  catch{throw Error('Could not decode this text file. Use UTF-8 or UTF-16 with a byte order mark.');}
}
const decode=(bytes,strict)=>decodeText(textDecoder(bytes,strict),bytes);

// Inspect only the document root, ignoring XML declarations and leading comments.
// A feed example embedded in an HTML page or an arbitrary XML file is not a feed.
export function sniffFormat(buffer,format){
  if(!['RSS','Atom','XML'].includes(format))return format;
  const text=decode(buffer.subarray(0,8192),false);
  let i=0;
  while(i<text.length){
    while(i<text.length&&/\s/.test(text[i]))i++;
    const end=text.startsWith('<?',i)?'?>':text.startsWith('<!--',i)?'-->':null;
    if(!end)break;
    i=text.indexOf(end,i+2);
    if(i<0)return format;
    i+=end.length;
  }
  const name=/^<([a-z0-9_.:-]+)(?=\s|\/?>)/i.exec(text.slice(i))?.[1].toLowerCase();
  if(name==='rss'||(name==='rdf:rdf'&&/purl\.org\/rss\/1\.0/i.test(text)))return 'RSS';
  if(name?.split(':').at(-1)==='feed')return 'Atom';
  return format;
}

const entities=new Map(Object.entries({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ndash:'–',mdash:'—',
  hellip:'…',lsquo:'‘',rsquo:'’',ldquo:'“',rdquo:'”',copy:'©',bull:'•'}));
function unescapeText(value){
  return value.replace(/&(#x[a-f0-9]{1,6}|#\d{1,7}|[a-z]{2,12});/gi,(full,id)=>{
    if(id[0]!=='#')return entities.get(id)??full;
    const cp=id[1].toLowerCase()==='x'?parseInt(id.slice(2),16):Number(id.slice(1));
    return cp>0&&cp<=0x10ffff&&!(cp>=0xd800&&cp<=0xdfff)?String.fromCodePoint(cp):'�';
  });
}
function plainText(value){
  // WPF displays these strings in plain text cells, never as browser content.
  return unescapeText(value).replace(/<\/?[a-z][^<>]*>/gi,' ').replace(/\s+/g,' ').trim();
}
function feedDate(value){
  if(value.length>128)return value;
  const time=Date.parse(value);
  return Number.isFinite(time)?new Date(time).toISOString():value;
}
const fields=['published_at','title','description','link','author','id'];
const feedKeys=new Set(['title','pubdate','published','updated','dc:date','description','summary',
  'content:encoded','content','link','atom:link','author','dc:creator','id','guid']);

// Small forward-only reader for RSS/Atom. Only retain recognized direct entry
// fields. Nested tags inside rich text are flattened and never interpreted.
function feed(text,format){
  const rows=[],stack=[];
  let i=0,root='',entry=null,depth=0,field='',chunks=[],tokens=0;
  const append=s=>{if(field)chunks.push(s);};
  function open(name,attrs){
    if(stack.length>=64)large();
    stack.push(name);
    const local=name.split(':').at(-1);
    if(stack.length===1){
      if(root||(format==='RSS'?name!=='rss'&&name!=='rdf:rdf':local!=='feed'))invalidFeed();
      root=name;
    }else if(!entry&&(format==='RSS'?local==='item':local==='entry')){
      entry=Object.create(null);depth=stack.length;
    }else if(entry&&stack.length===depth+1){
      const key=name.startsWith('atom:')?local:name;
      if(!feedKeys.has(key))return;
      field=key;chunks=[];
      if(key==='link'||key==='atom:link'){
        const attributes=Object.create(null);
        for(const m of attrs.matchAll(/\s(href|rel)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi))
          attributes[m[1].toLowerCase()]=unescapeText(m[2]??m[3]);
        if(attributes.href&&(!attributes.rel||attributes.rel==='alternate'))entry.link??=attributes.href;
      }
    }else append(' ');
  }
  function close(name){
    if(stack.at(-1)!==name)invalidFeed();
    if(field&&stack.length===depth+1){
      const value=chunks.join('').trim();
      if(value)entry[field]??=value;
      field='';chunks=[];
    }else if(entry&&stack.length===depth){
      const e=entry;
      if(rows.length>=MAX_RECORDS)large();
      rows.push([feedDate(e.published||e.pubdate||e['dc:date']||e.updated||''),plainText(e.title||''),
        plainText(e['content:encoded']||e.content||e.description||e.summary||''),
        e.link||e['atom:link']||'',plainText(e['dc:creator']||e.author||''),e.id||e.guid||'']);
      entry=null;
    }else append(' ');
    stack.pop();
  }
  while(i<text.length){
    if(++tokens>500000)large();
    if(text[i]!=='<'){
      let end=text.indexOf('<',i);
      if(end<0)end=text.length;
      const segment=text.slice(i,end);
      if(!stack.length&&segment.trim())invalidFeed();
      if(field)append(unescapeText(segment));
      i=end;
      continue;
    }
    const cdata=text.startsWith('<![CDATA[',i);
    const endTag=cdata?']]>':text.startsWith('<!--',i)?'-->':text.startsWith('<?',i)?'?>':'';
    if(endTag){
      const start=i+(cdata?9:endTag==='-->'?4:2);
      const end=text.indexOf(endTag,start);
      if(end<0)invalidFeed();
      if(cdata)append(text.slice(start,end));
      i=end+endTag.length;
      continue;
    }
    if(text[i+1]==='!')invalidFeed();
    let end=i+1,quote='';
    for(;end<text.length;end++){
      const ch=text[end];
      if(end-i>65536)large();
      if(quote){if(ch===quote)quote='';}
      else if(ch==='"'||ch==="'")quote=ch;
      else if(ch==='>')break;
      else if(ch==='<')invalidFeed();
    }
    if(end===text.length)invalidFeed();
    const tag=text.slice(i+1,end).trimEnd();
    const match=/^(\/?)([a-z_:][a-z0-9_.:-]*)(?=\s|\/|$)/i.exec(tag);
    if(!match)invalidFeed();
    const name=match[2].toLowerCase();
    if(match[1])close(name);
    else{
      open(name,tag.slice(match[0].length));
      if(tag.endsWith('/'))close(name);
    }
    i=end+1;
  }
  if(!root||stack.length)invalidFeed();
  return {columns:fields.slice(),rows};
}

export function names(labels){
  const used=new Set();
  return labels.map((s,i)=>{
    const base=s.trim().replace(/[\x00-\x1f]/g,' ')||'Column '+(i+1);
    if(base.length>256)large();
    let name=base,n=1;
    while(used.has(name))name=base+' ('+(++n)+')';
    used.add(name);
    return name;
  });
}

// Read one record at a time so CR/LF inside quoted values remains part of a cell.
export function* delimitedRows(text,sep){
  const bad=()=>{throw Error('Invalid quoting in this delimited file.');};
  const boundary=sep===','?/[,"\r\n]/g:/[\t"\r\n]/g;
  let i=0;
  while(i<text.length){
    if(text[i]==='\r'||text[i]==='\n'){i++;continue;}
    const row=[];
    for(;;){
      if(row.length>=MAX_COLUMNS)large();
      if(text[i]==='"'){
        const start=++i;
        for(;;){
          i=text.indexOf('"',i);
          if(i<0)bad();
          if(text[i+1]!=='"')break;
          i+=2;
        }
        row.push(text.slice(start,i).replaceAll('""','"'));
        i++;
        while(text[i]===' '||(text[i]==='\t'&&sep!=='\t'))i++;
      }else{
        const start=i;
        boundary.lastIndex=i;
        i=boundary.test(text)?boundary.lastIndex-1:text.length;
        if(text[i]==='"')bad();
        row.push(text.slice(start,i));
      }
      if(text[i]===sep){i++;continue;}
      if(i<text.length&&text[i]!=='\r'&&text[i]!=='\n')bad();
      break;
    }
    yield row;
  }
}
function delimited(text,sep){
  const rows=[];
  let width=0,cells=0,header;
  for(const row of delimitedRows(text,sep)){
    cells+=row.length;
    if(cells>MAX_CELLS)large();
    width=Math.max(width,row.length);
    if(!header)header=row;
    else{
      if(rows.length>=MAX_RECORDS)large();
      rows.push(row);
    }
  }
  if(!header)throw Error('This file has no header row.');
  if(rows.length*width>MAX_CELLS)large();
  while(header.length<width)header.push('');
  for(const row of rows)while(row.length<width)row.push('');
  return {columns:names(header),rows};
}

function parseJSON(text,budget={remaining:MAX_CELLS*2}){
  // Bound both deeply nested cells and very long arrays of tiny values before
  // allocating the parsed tree. Never propagate JSON.parse excerpts to the UI.
  let quoted=false,depth=0;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted&&c==='\\'){i++;continue;}
    if(c==='"')quoted=!quoted;
    if(quoted)continue;
    if(c==='{'||c==='['){if(++depth>64)large();}
    if(c===']'||c==='}')depth--;
    if((c===','||c===':')&&--budget.remaining<0)large();
  }
  try{
    return JSON.parse(text,(_key,value,context)=>typeof value==='number'&&
      (!Number.isFinite(value)||Number.isInteger(value)&&!Number.isSafeInteger(value))?JSON.rawJSON(context.source):value);
  }catch{throw Error('Invalid JSON. Check the file format and record boundaries.');}
}
function records(source){
  if(source.length>MAX_RECORDS)large();
  const keys=new Set();
  const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&!JSON.isRawJSON(value);
  for(const value of source){
    if(object(value))for(const k of Object.keys(value)){
      keys.add(k);
      if(keys.size>MAX_COLUMNS)large();
    }
    else keys.add('value');
  }
  if(keys.size>MAX_COLUMNS||keys.size*source.length>MAX_CELLS)large();
  const fields=[...keys];
  const rows=source.map(record=>fields.map(k=>{
    const v=object(record)?Object.hasOwn(record,k)?record[k]:null:k==='value'?record:null;
    return v==null?'':typeof v==='object'?JSON.stringify(v):String(v);
  }));
  return {columns:names(fields),rows};
}
function jsonRows(text,lines,selected){
  if(lines){
    const rows=[],budget={remaining:MAX_CELLS*2};
    for(const m of text.matchAll(/[^\r\n]+/g)){
      if(!m[0].trim())continue;
      if(rows.length>=MAX_RECORDS)large();
      rows.push(parseJSON(m[0],budget));
    }
    return records(rows);
  }
  const doc=parseJSON(text);
  if(Array.isArray(doc))return records(doc);
  if(doc===null||typeof doc!=='object'||JSON.isRawJSON(doc))return records([doc]);
  const keys=Object.keys(doc);
  const arrays=keys.filter(k=>Array.isArray(doc[k]));
  if(!arrays.length)return records([doc]);
  // Keep the remaining root fields inspectable even when some properties are lists.
  const rest=keys.filter(k=>!Array.isArray(doc[k]));
  if(arrays.length+Number(rest.length>0)>MAX_COLUMNS)large();
  const tables=names(rest.length?[...arrays,'Root fields']:arrays);
  const index=selected?tables.indexOf(selected):0;
  if(index<0)throw Error('Select an available table.');
  if(index<arrays.length)return {...records(doc[arrays[index]]),tables};
  if(rest.length>MAX_COLUMNS)large();
  return {...records([Object.fromEntries(rest.map(k=>[k,doc[k]]))]),tables};
}

export function fieldType(kind,value){
  if(!value||kind==='Text')return kind;
  const type=value.length>128?'Text':/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)?'Number':
    /^(?:true|false)$/i.test(value)?'Boolean':
    /^\d{4}-\d\d-\d\d(?:[T ].*)?$/.test(value)&&Number.isFinite(Date.parse(value))?'Date':'Text';
  return kind&&kind!==type?'Text':type;
}
function typeOf(values,index){
  let kind;
  for(const row of values){
    kind=fieldType(kind,row[index]);
    if(kind==='Text')break;
  }
  return kind||'Text';
}

export function fileRequest(request){
  const {search='',column='',table='',sort='',desc=false}=request;
  if(![search,column,table,sort].every(s=>typeof s==='string'&&s.length<=512))
    throw Error('Invalid query. Use shorter search terms and known field names.');
  const offset=Number.isSafeInteger(request.offset)?Math.max(0,request.offset):0;
  const limit=Number.isSafeInteger(request.limit)?Math.max(1,Math.min(100,request.limit)):50;
  return {search,column,table,sort,desc,offset,limit};
}
export function compareValues(type,desc){
  const direction=desc===true?-1:1;
  const compare=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'}).compare;
  return (x,y)=>{
    if(!x||!y)return x?-1:y?1:0;
    const diff=type==='Number'?Number(x)-Number(y):type==='Date'?Date.parse(x)-Date.parse(y):0;
    return direction*(diff||compare(x,y));
  };
}
// Reuse the Explorer parsers and size limits. No page truncation before matching.
export function sampleFile(buffer,format){
  if(!(buffer instanceof Uint8Array)||buffer.byteLength>MAX_BYTES)large();
  const text=decode(buffer,true);
  format=sniffFormat(buffer,format);
  let page;
  if(format==='RSS'||format==='Atom')page={...feed(text,format),tables:['Entries']};
  else if(format==='CSV'||format==='TSV')page=delimited(text,format==='CSV'?',':'\t');
  else if(format==='JSON'||format==='JSONL')page=jsonRows(text,format==='JSONL','');
  else throw Error('Unsupported file format.');
  const tables=page.tables||['Records'],samples=[];
  let partial=tables.length>4;
  for(const [i,table] of tables.slice(0,4).entries()){
    const current=i?jsonRows(text,false,table):page;
    const clipped=current.rows.length>2048;
    samples.push({table,columns:current.columns,rows:current.rows.slice(0,2048),clipped});
    if(clipped)partial=true;
  }
  return {samples,partial};
}
export function queryFile(buffer,format,request={}){
  if(!(buffer instanceof Uint8Array)||buffer.byteLength>MAX_BYTES)large();
  const {search,column,table,sort,desc,offset,limit}=fileRequest(request);
  const text=decode(buffer,true);
  format=sniffFormat(buffer,format);
  let result;
  switch(format){
    case 'RSS':case 'Atom':result={...feed(text,format),tables:['Entries']};break;
    case 'CSV': case 'TSV':result=delimited(text,format==='CSV'?',':'\t');break;
    case 'JSON':case 'JSONL':result=jsonRows(text,format==='JSONL',table);break;
    case 'XML':throw Error('Only RSS and Atom feeds can be queried as XML.');
    default:throw Error('Unsupported file format.');
  }
  const {columns,rows,tables=['Records']}=result;
  if(table&&!tables.includes(table))throw Error('Select an available table.');
  const field=columns.indexOf(column),order=columns.indexOf(sort);
  if(column&&field<0||sort&&order<0)throw Error('Select an available field.');
  const types=columns.map((_,i)=>typeOf(rows,i));
  const needle=search.toLowerCase(),matches=value=>value.toLowerCase().includes(needle);
  const exact=comparisonFilter(request);
  const filtered=exact?rows.filter((row,i)=>(!request.match.rows||i<request.match.rows)&&exact(row[field])):
    needle?rows.filter(row=>field<0?row.some(matches):matches(row[field])):rows;
  if(order>=0){
    const compare=compareValues(types[order],desc);
    filtered.sort((a,b)=>compare(a[order],b[order]));
  }
  const page=filtered.slice(offset,offset+limit);
  return filePreview(page,{tables,table:table||tables[0],columns,types,total:filtered.length,offset,limit});
}
// Preserve complete structured cells for the JSON inspector, even when the
// text preview of a wide table would cut them in the middle of a token.
export function structuredCell(value,available){
  if(value.length>Math.min(128*1024,available)||!/^\s*[\[{]/.test(value))return false;
  try{JSON.parse(value);return true;}catch{return false;}
}
export function filePreview(page,metadata){
  const {columns}=metadata;
  const maxLength=Math.min(PREVIEW_CHARS,Math.floor(1500000/Math.max(1,page.length*columns.length)));
  let clipped=false,remaining=768*1024;
  const preview=page.map(row=>row.map(cell=>{
    if(cell.length<=maxLength)return cell;
    if(structuredCell(cell,remaining)){remaining-=cell.length;return cell;}
    clipped=true;
    return cell.slice(0,maxLength-1).toWellFormed()+'…';
  }));
  return {...metadata,rows:preview,
    ...(clipped?{notice:'Long values are shortened in this preview. Search uses the full text.'}:{})};
}
