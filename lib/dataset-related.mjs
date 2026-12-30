// Compare values in memory only. Do not equate matches with rows or entities.
import {datasetPath,fileFormat,fileKey,inspectFiles} from './dataset-access.mjs';
import {sampleFile} from './dataset-files.mjs';
import {sampleSQLite} from './dataset-sqlite.mjs';

import {useful,candidate} from './dataset-match.mjs';

export function profile({samples,partial=false}){
  const fields=[];
  let budget=320000,units=0;
  for(const sample of samples){
    const {table,columns,rows}=sample;
    if(!useful(table)||rows.length<3)continue;
    const groups=new Map(),pending=[];
    let completed=0;
    function add(column,keys,value){
      const path=[column,...keys].join('.'),depth=keys.length;
      if(--budget<0){partial=true;return;}
      if(typeof value==='string'&&!depth&&value.length<=32768&&/^\s*\{/.test(value)){
        try{value=JSON.parse(value);}catch{return;}
      }
      if(value&&typeof value==='object'&&!Array.isArray(value)&&depth<2){
        const entries=Object.entries(value);
        if(entries.length>40)partial=true;
        for(const [k,v] of entries.slice(0,40)){
          if(useful(k))add(column,[...keys,k],v);
        }
        return;
      }
      const item=candidate(value,path);
      if(item)pending.push({column,keys,item,path});
    }
    function commit({column,keys,item,path}){
      const key=JSON.stringify([column,...keys]);
      if(!groups.has(key)){
        if(groups.size>=96){partial=true;return;}
        groups.set(key,{table,column,keys,field:path,rows:rows.length,clipped:!!sample.clipped,values:new Map(),count:0});
      }
      const group=groups.get(key),v=group.values.get(item.key);
      if(v)v.count++;
      else group.values.set(item.key,{text:item.display,count:1});
      group.count++;
    }
    const kept=columns.map(c=>useful(c));
    for(const row of rows){
      if(budget<=0){partial=true;break;}
      pending.length=0;
      for(let i=0;i<row.length&&budget>=0;i++)if(kept[i])add(columns[i],[],row[i]);
      if(budget<0)break;
      for(const value of pending)commit(value);
      completed++;
    }
    for(const group of groups.values()){
      const n=group.values.size;
      group.rows=completed;
      if(completed<rows.length)group.clipped=true;
      if(n<3||n<Math.min(15,group.count*.04))continue;
      if(units+n>72000||fields.length>=240){partial=true;continue;}
      units+=n;fields.push(group);
    }
  }
  return {fields,partial};
}

const label=f=>({table:f.table,column:f.column,keys:f.keys,field:f.field,total:f.values.size,rows:f.rows,clipped:f.clipped});
function detail({a,b,shared}){
  const examples=[],leftOnly=[],rightOnly=[];
  for(const [key,x] of a.values){
    const y=b.values.get(key);
    if(y){
      if(examples.length<100)examples.push({a:x.text,b:y.text,left:x.count,right:y.count});
    }else if(leftOnly.length<100)leftOnly.push({a:x.text,left:x.count});
  }
  for(const [key,y] of b.values)if(!a.values.has(key)&&rightOnly.length<100)rightOnly.push({b:y.text,right:y.count});
  return {left:label(a),right:label(b),shared,examples,leftOnly,rightOnly};
}

export function compareProfiles(left,right){
  const choices=[];
  for(const a of left.fields)for(const b of right.fields){
    const [small,large]=a.values.size<=b.values.size?[a.values,b.values]:[b.values,a.values];
    let shared=0,distinctive=0;
    for(const key of small.keys())if(large.has(key)){
      shared++;
      if(key.length>=5||key.length===4&&!/\d/.test(key))distinctive++;
    }
    // A series of short codes such as A01, A02... can recur across unrelated
    // experiments. Require supporting evidence beyond these code collisions.
    if(distinctive<3||distinctive<shared*.35)continue;
    if(shared<3)continue;
    const coverage=shared/small.size;
    if(coverage<.01||shared<5&&coverage<.2||shared<8&&coverage<.05)continue;
    // A generic ID on its own often collides with short labels elsewhere.
    if(coverage<.1&&a.field!==b.field&&[a.field,b.field].some(f=>/^id$/i.test(f)))continue;
    const rank=Math.log2(1+shared)*(1+coverage)+shared/large.size;
    choices.push({a,b,shared,rank});
  }
  choices.sort((x,y)=>y.rank-x.rank||y.shared-x.shared);
  const hits=[],seen=new Set(),ids=new Map(),sets=new Map();
  function fieldId(f){
    if(ids.has(f))return ids.get(f);
    // Compare the entire sampled distribution, including one-sided values.
    const key=JSON.stringify([...f.values].map(([k,v])=>[k,v.count]).sort(([a],[b])=>a<b?-1:a>b?1:0));
    if(!sets.has(key))sets.set(key,sets.size);
    ids.set(f,sets.get(key));
    return ids.get(f);
  }
  for(const c of choices){
    // Avoid returning aliases of the same sampled column twice.
    const signature=fieldId(c.a)+'-'+fieldId(c.b);
    if(seen.has(signature))continue;
    seen.add(signature);hits.push(detail(c));
    if(hits.length===4)break;
  }
  return {rank:choices[0]?.rank||0,hits};
}

// Resolve all locations from the existing board catalog. Even a direct CLI
// request can neither select a raw path nor set a user-provided SQL clause.
export async function scanProfiles(items,consume,{milliseconds=40000}={}){
  const paths=items.map(i=>i.path);
  if(paths.some(p=>!p||datasetPath(p)!==p))throw Error('Invalid indexed dataset.');
  const start=Date.now(),meta=inspectFiles(paths);
  const files=[],databases=[];
  const stats={checkedCount:0,skipped:0,partial:0,limited:0};
  function accept(item,sample){
    const p=profile(sample);
    if(p.partial)stats.partial++;
    consume(item,p);stats.checkedCount++;
  }
  for(const item of items){
    const info=meta.get(item.path);
    if(!info||info.issue||info.sqlite===false){stats.skipped++;continue;}
    if(fileFormat(item.path)==='SQLite')databases.push(item);
    else if(info.size<=8*1024*1024)files.push(item);
    else stats.skipped++;
  }
  function expired(){return Date.now()-start>milliseconds;}
  async function nextDatabase(){
    while(databases.length&&!expired()){
      const item=databases.shift();
      let sample;
      try{sample=await sampleSQLite(item.path);}catch{stats.skipped++;continue;}
      accept(item,sample);
    }
  }
  const workers=[nextDatabase(),nextDatabase()];
  for(let i=0;i<files.length&&!expired();){
    let size=0;
    const batch=[];
    while(i<files.length&&batch.length<32){
      const f=files[i],n=meta.get(f.path).size;
      if(batch.length&&size+n>5*1024*1024)break;
      size+=n;batch.push(f);i++;
    }
    const data=inspectFiles(batch.map(f=>f.path),true);
    for(const f of batch){
      let sample;
      try{
        const {buffer,issue}=data.get(f.path);
        if(issue||!buffer){stats.skipped++;continue;}
        sample=sampleFile(buffer,fileFormat(f.path));
      }catch{stats.skipped++;continue;}
      accept(f,sample);
    }
    await new Promise(resolve=>setImmediate(resolve));
  }
  await Promise.all(workers);
  stats.limited=items.length-stats.checkedCount-stats.skipped;
  return stats;
}

export async function relatedDatasets(refs,input){
  if(!input||typeof input!=='object'||Array.isArray(input)||
    Object.keys(input).some(k=>!['id','includeReview'].includes(k))||
    ('includeReview' in input&&typeof input.includeReview!=='boolean')||
    typeof input.id!=='string'||!refs.has(input.id))throw Error('Select an indexed dataset.');
  const selected=refs.get(input.id);
  let anchor;
  await scanProfiles([selected],(_,p)=>{anchor=p;});
  if(!anchor)throw Error('Cannot sample this file. Check access and close any active database writer. Text files must be 8 MiB or smaller.');
  const matches=[],pool=[];
  let excluded=0;
  for(const item of refs.values()){
    if(fileKey(item.path)===fileKey(selected.path))continue;
    if(!item.direct&&!item.confirmed&&!input.includeReview){excluded++;continue;}
    pool.push(item);
  }
  const result={fields:anchor.fields.length,anchorPartial:anchor.partial,excluded,matching:0,matches};
  if(!anchor.fields.length)return {...result,checkedCount:0,partial:0,skipped:0,limited:0};
  const scan=await scanProfiles(pool.slice(0,320),(item,other)=>{
    const comparison=compareProfiles(anchor,other);
    if(!comparison.hits.length)return;
    result.matching++;
    matches.push({id:item.id,partial:other.partial,...comparison});
    matches.sort((a,b)=>b.rank-a.rank||a.id.localeCompare(b.id));
    if(matches.length>12)matches.pop();
  });
  scan.limited+=Math.max(0,pool.length-320);
  return {...result,...scan};
}
