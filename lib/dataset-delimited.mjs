// Filter the full file in the query process. Keep only the requested page or
// a bounded set of sort keys and row numbers. Nothing goes into the index.
import {delimitedSource} from './dataset-access.mjs';
import {compareValues,decodeText,delimitedRows,fieldType,filePreview,fileRequest,names,textDecoder,
  MAX_COLUMNS,PREVIEW_CHARS,structuredCell} from './dataset-files.mjs';

const maxRecord=8*1024*1024;
const tooLong=()=>{throw Error('A delimited record exceeds 8,388,608 characters.');};
// Avoid keeping an entire decoded block alive for one small substring.
const copy=value=>Buffer.from(value,'utf16le').toString('utf16le');

// Delimit blocks at a complete record. An escaped pair toggles the quote
// state twice, even if split across buffers. delimitedRows checks the syntax.
async function scan(chunks,separator,visit){
  let decoder,first,quoted=false,carry='',number=0;
  function consume(text){
    for(const row of delimitedRows(text,separator))visit(row,number++);
  }
  for await(let bytes of chunks()){
    if(!decoder){
      if(first)bytes=Buffer.concat([first,bytes]);
      if(bytes.length<2){first=bytes;continue;}
      decoder=textDecoder(bytes,true);
    }
    const text=decodeText(decoder,bytes,true);
    let cut=0;
    if(!quoted&&!text.includes('"')){
      cut=1+Math.max(text.lastIndexOf('\n'),text.lastIndexOf('\r'));
      if(cut&&carry.length+cut>maxRecord){
        if(carry.length+text.search(/[\r\n]/)>maxRecord)tooLong();
      }
    }else{
      const marker=/["\r\n]/g;
      while(marker.test(text)){
        const i=marker.lastIndex-1;
        if(text[i]==='"')quoted=!quoted;
        else if(!quoted){
          if(!cut&&carry.length+i>maxRecord)tooLong();
          cut=i+1;
        }
      }
    }
    if(cut){
      consume(carry+text.slice(0,cut));
      carry=text.slice(cut);
    }else carry+=text;
    if(carry.length>maxRecord)tooLong();
  }
  if(decoder)consume(carry+decodeText(decoder));
  else if(first)consume(decodeText(textDecoder(first,true),first));
  if(!number)throw Error('This file has no header row.');
}

// Type inference sees every record. A late value can change a numeric/date
// column to text, so retain the best candidates under both possible orders.
function sortedPage(count,desc){
  const maxKeys=1000000,maxChars=32*1024*1024;
  let keys=[],chars=0;
  function top(type){
    const compare=compareValues(type,desc);
    return keys.sort((a,b)=>compare(a.value,b.value)||a.number-b.number).slice(0,count);
  }
  function keep(number,value,type){
    keys.push({number,value});
    chars+=value.length;
    if(keys.length<Math.min(maxKeys,4*count+8192)&&chars<maxChars)return;
    const best=top('Text');
    keys=type==='Number'||type==='Date'?[...new Set([...best,...top(type)])]:best;
    chars=0;
    for(const key of keys){
      key.value=copy(key.value);
      chars+=key.value.length;
    }
    if(keys.length>maxKeys*0.75||chars>maxChars*0.75)
      throw Error('Too many sort keys for this page. Narrow the search or choose a shorter field.');
  }
  return {keep,select:(type,offset)=>top(type).slice(offset).map(k=>k.number)};
}

export async function queryDelimited(path,format,options={}){
  const {search,column,table,sort,desc,offset,limit}=fileRequest(options);
  if(table&&table!=='Records')throw Error('Select an available table.');
  const chunks=delimitedSource(path,format),separator=format==='TSV'?'\t':',';
  const needle=search.toLowerCase(),matches=value=>value.toLowerCase().includes(needle);
  const page=[],types=[],sorting=sort?sortedPage(offset+limit,desc):null;
  let columns,field,order,width=0,total=0;
  // Defer final clipping until we know the page dimensions. Retain one
  // extra character so the common preview code can mark shortened values.
  let remaining=768*1024;
  const preview=row=>row.map(cell=>{
    if(cell.length>PREVIEW_CHARS&&structuredCell(cell,remaining)){remaining-=cell.length;return copy(cell);}
    return copy(cell.slice(0,PREVIEW_CHARS+1));
  });
  await scan(chunks,separator,(row,number)=>{
    width=Math.max(width,row.length);
    if(!number){
      // Ragged rows can add unnamed fields after the header.
      columns=names(row.concat(Array(MAX_COLUMNS-row.length).fill('')));
      field=columns.indexOf(column);
      order=columns.indexOf(sort);
      if(column&&field<0||sort&&order<0)throw Error('Select an available field.');
      return;
    }
    for(let i=0;i<row.length;i++)types[i]=fieldType(types[i],row[i]);
    if(needle&&!(field<0?row.some(matches):matches(row[field]||'')))return;
    if(sorting)sorting.keep(number,row[order]||'',types[order]);
    else if(total>=offset&&page.length<limit)page.push(preview(row));
    total++;
  });
  if(field>=width||order>=width)throw Error('Select an available field.');
  columns.length=width;
  for(let i=0;i<width;i++)types[i]||='Text';
  if(sorting&&total>offset){
    const selected=sorting.select(types[order],offset);
    const positions=new Map(selected.map((number,i)=>[number,i]));
    await scan(chunks,separator,(row,number)=>{
      if(!positions.has(number))return;
      page[positions.get(number)]=preview(row);
      positions.delete(number);
    });
    if(positions.size)throw Error('File changed or unavailable. Scan again and retry.');
  }
  for(const row of page)while(row.length<width)row.push('');
  return filePreview(page,{tables:['Records'],table:'Records',columns,types,total,offset,limit});
}
