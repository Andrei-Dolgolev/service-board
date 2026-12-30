import {createHash} from 'node:crypto';
import {datasetPath,fileAPI,fileKey,fileFormat,inspectFiles} from './dataset-access.mjs';
import {comparisonFilter,checkedResult} from './dataset-match.mjs';
import {queryFile,sniffFormat} from './dataset-files.mjs';
import {queryDelimited} from './dataset-delimited.mjs';
import {indexedEvidence} from './dataset-index.mjs';

const unique=a=>[...new Set(a)];
const leaf=p=>fileAPI(p).basename(p);
const folder=p=>fileAPI(p).dirname(p);
const title=name=>name.replace(/[-_]+/g,' ').replace(/^\p{L}/u,c=>c.toUpperCase());
const toDate=time=>{
  const d=new Date(time);
  return Number.isNaN(+d)?'':new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,16).replace('T',' ');
};
const idFor=file=>createHash('sha256').update('dataset\0'+fileKey(file)).digest('hex').slice(0,32);
function label(e){
  const script=e.script?' · '+leaf(e.script):'';
  return e.role+script;
}
// Maintain a separate evidence graph, not a second copy of the user's records.
// A file passed to --database is evidence of use, not proof of authorship.
const descriptions={database:'Database argument',input:'Input argument',output:'Output target',
  reference:'Mentioned in a completed command',edit:'Created or edited file',link:'Linked in a final answer'};
export function datasetRefs(steps,runs,records=[]){
  const refs=new Map();
  function add(row,raw,role){
    const p=datasetPath(raw,row.invocation?.directory||row.location);
    if(!p||!Number.isSafeInteger(row.time)||row.time<=0||!toDate(row.time))return;
    const id=idFor(p);
    if(!refs.has(id))refs.set(id,{path:p,id,events:new Map()});
    const item=refs.get(id),events=item.events;
    if(row.inferred)item.structured=true;
    if(!row.inferred&&role!=='Linked in the same turn'&&!['reference','link'].includes(row.role))item.direct=true;
    const key=JSON.stringify([row.time,row.ref,row.source]);
    if(!events.has(key))events.set(key,{time:row.time,estimated:!!row.estimated,ref:row.ref||'',source:row.client||row.source||'Agent',
      connector:row.connector||(row.client?row.source:undefined),role,script:row.script||''});
  }
  for(const s of steps){
    if(s.state!=='completed')continue;
    for(const f of s.outputs||[])add(s,f,'Output target');
    const args=s.invocation?.args||[];
    for(let i=0;i<args.length;i++){
      const arg=args[i];
      if(typeof arg!=='string')continue;
      const pair=/^(--?[\w-]+)=(.+)$/.exec(arg);
      const flag=pair?pair[1]:/^--?[\w-]+$/.test(args[i-1])?args[i-1]:'';
      if(flag&&!/^(?:-o|--(?:db|database|data|result|output|out|dest|source|input|csv|json|xml|rss|export|save|report)(?:[-_](?:path|file))?)$/i.test(flag))continue;
      const value=pair?pair[2]:arg;
      if(value.startsWith('-'))continue;
      add(s,value,/^--(?:database|db)$/i.test(flag)?'Database argument':
        /^(-o|--(?:out|dest|export|save|result|report))/i.test(flag)?'Output target':
        /^--(?:input|source)/i.test(flag)?'Input argument':'Script argument');
    }
    for(const f of s.links||[])add(s,f,'Linked in the same turn');
  }
  for(const r of runs)if(r.artifact&&r.status==='artifact')add(r,r.artifact,
    r.family==='Opened file'?'Opened file':r.family==='Script output target'?'Output target':'File activity');
  for(const record of records)if(Object.hasOwn(descriptions,record.role))
    add(record,record.path,descriptions[record.role]);
  return refs;
}
export function catalogRefs(history,runs=history.getRuns()){
  const steps=history.db.prepare('SELECT data FROM workflow_steps').all().map(row=>JSON.parse(row.data));
  const refs=datasetRefs(steps,runs,indexedEvidence(history.db));
  for(const {id} of history.db.prepare('SELECT id FROM dataset_reviews').all()){
    const item=refs.get(id);
    if(item)item.confirmed=true;
  }
  return refs;
}
export function reviewDataset(history,input){
  if(typeof input?.confirmed!=='boolean'||Object.keys(input).some(k=>!['confirmed','id'].includes(k))||
    !catalogRefs(history).has(input.id))throw Error('Choose a dataset from the board to review.');
  history.db.prepare(input.confirmed?'INSERT OR IGNORE INTO dataset_reviews VALUES(?)':
    'DELETE FROM dataset_reviews WHERE id=?').run(input.id);
}
function formatFor(path,info){
  const ext=fileFormat(path);
  return ['XML','RSS','Atom'].includes(ext)&&info.buffer?sniffFormat(info.buffer,'XML'):ext;
}
export function datasetCards(refs,workflows=[],inspect=inspectFiles){
  const items=[...refs.values()];
  const metadata=inspect(items.map(c=>c.path));
  const links=new Map();
  for(const flow of workflows){
    for(const f of flow.workflow?.outputs||[]){
      const p=datasetPath(f,flow.location);
      if(!p)continue;
      const key=fileKey(p);
      if(!links.has(key))links.set(key,[]);
      links.get(key).push(flow);
    }
  }
  const cards=[];
  for(const item of items){
    const {id,path}=item;
    const meta=metadata.get(path);
    if(meta.sqlite===false)continue;
    const format=formatFor(path,meta);
    // Generic XML could be settings or application state, not a feed.
    if(format==='XML'&&(!meta.issue||!/(feed|rss|atom)/i.test(leaf(path))))continue;
    const location=folder(path),source=path.startsWith('/home/')?'Ubuntu':'Windows';
    const events=[...item.events.values()].sort((a,b)=>Number(a.estimated)-Number(b.estimated)||b.time-a.time);
    const uses=events.map(e=>({time:e.estimated?0:e.time,at:e.estimated?'':toDate(e.time),
      ref:e.ref,source:e.source,status:'dataset',why:label(e)+(e.estimated?' · Date not recorded':''),location,
      ...(e.connector?{connector:e.connector}:{})}));
    const scripts=unique(events.map(e=>e.script).filter(Boolean));
    const related=links.get(fileKey(path))||[];
    const flow=related.length===1?related[0]:null;
    const base=leaf(path),stem=base.slice(0,base.lastIndexOf('.'));
    const feed=format==='RSS'||format==='Atom';
    const name=feed&&flow?flow.name.replace(/\s*·\s*RSS feed$/i,''):
      /^(?:feed|rss|data|results?|records?|export|output|index|main)$/i.test(stem)?title(leaf(location)):title(stem);
    const role=unique(events.map(e=>e.role)).join(' · ');
    const dataset={path,format,role,system:source,size:meta.size||0,modified:meta.modified?toDate(meta.modified):'',
      needsReview:!item.direct&&!item.confirmed,confirmed:!!item.confirmed,
      reason:item.confirmed?'You confirmed this file from agent history.':
        item.direct?'Recorded file activity or an explicit argument.':
        item.structured?'An agent used this structured file. Check whether it contains records you want to explore.':
        'The file was mentioned or linked. Its use as a dataset is unverified.',
      issue:meta.issue||'',scripts,workflowId:flow?.id||'',workflowName:flow?.name||'',group:'',siblings:1};
    const purpose=feed?'Browse saved entries in this local feed.':format==='SQLite'?'Browse tables and filter records in this database.':'Preview records, filter fields and sort the results.';
    cards.push({id,status:'dataset',name:name||base,location,artifact:path,port:0,state:'found',start:'',url:'',
      family:format,purpose,dataset,uses,why:role,first:uses.findLast(u=>u.at)?.at||'',last:uses[0].at,recent:uses[0].time,count:uses.length,
      tags:[role,format,source,flow?.name,...scripts.map(leaf)].filter(Boolean).join(' · '),
      evidence:unique(events.map(e=>e.source)).map(source=>({source,ref:events.find(e=>e.source===source).ref,clue:role}))});
  }
  // Sibling folders often contain independent trials of one tool. Preserve
  // separate IDs and never combine tables or silently select a newer file.
  const groups=Map.groupBy(cards,c=>fileKey(folder(c.location))+'\n'+(fileAPI(c.location).sep==='/'?leaf(c.dataset.path):leaf(c.dataset.path).toLowerCase()));
  const labels=new Map();
  const heading=group=>group[0].family+'  ·  '+leaf(group[0].artifact)+'  ('+group.length+')';
  for(const group of groups.values()){
    const label=heading(group);
    if(group.length>1)labels.set(label,(labels.get(label)||0)+1);
  }
  for(const group of groups.values()){
    const label=heading(group);
    const suffix=labels.get(label)>1?'  ·  '+folder(group[0].location):'';
    for(const c of group){
      const d=c.dataset;
      d.siblings=group.length;
      d.group=group.length>1?label+suffix:d.format;
      if(group.length>1)c.name=title(leaf(c.location))+' · '+leaf(d.path);
    }
  }
  return cards.sort((a,b)=>b.recent-a.recent);
}
function request(input){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['id','table','search','column','sort','desc','offset','limit','match'].includes(k)))
    throw Error('Expected a dataset ID and structured filters.');
  const result={};
  for(const k of ['table','search','column','sort']){
    if(input[k]==null)continue;
    if(typeof input[k]!=='string'||input[k].length>512||input[k].includes('\0'))throw Error('Use shorter field names and search terms.');
    if(input[k])result[k]=input[k];
  }
  if(input.desc!=null&&typeof input.desc!=='boolean')throw Error('Invalid sort direction.');
  result.desc=!!input.desc;
  result.offset=input.offset??0;result.limit=input.limit??50;
  if(!Number.isSafeInteger(result.offset)||result.offset<0||result.offset>2147483647||
      !Number.isSafeInteger(result.limit)||result.limit<1||result.limit>100)throw Error('Use a valid page of up to 100 records.');
  if(input.match!=null){result.match=input.match;comparisonFilter(result);}
  return result;
}
function indexed(refs,input){
  const c=refs.get(input?.id);
  if(!c||input.id!==idFor(c.path))throw Error('Select an indexed dataset and try again.');
  return c;
}
export async function datasetCounts(refs,input){
  const c=indexed(refs,input);
  if(Object.keys(input).some(k=>k!=='id')||fileFormat(c.path)!=='SQLite')
    throw Error('Select a SQLite dataset to count rows.');
  const info=inspectFiles([c.path]).get(c.path);
  if(info.issue)throw Error(info.issue);
  const {sqliteCounts}=await import('./dataset-sqlite.mjs');
  return sqliteCounts(c.path);
}
export async function datasetQuery(refs,input){
  const options=request(input);
  const c=indexed(refs,input);
  const type=fileFormat(c.path);
  if(!options.match&&['CSV','TSV'].includes(type))return queryDelimited(c.path,type,options);
  const info=inspectFiles([c.path],type!=='SQLite').get(c.path);
  if(info.issue)throw Error(info.issue);
  const format=formatFor(c.path,info);
  if(format==='SQLite'){
    const {querySQLite}=await import('./dataset-sqlite.mjs');
    return checkedResult(await querySQLite(c.path,options),options);
  }
  if(format==='XML')throw Error('Only RSS and Atom feeds can be explored as XML.');
  return checkedResult(queryFile(info.buffer,format,options),options);
}
