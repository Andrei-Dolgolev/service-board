import {createHash} from 'node:crypto';
import {lstat} from 'node:fs/promises';
import {dirname,isAbsolute,resolve} from 'node:path';
import {assertDirectory,inventory} from './sources.mjs';
import {agyInventory} from './agy.mjs';
import {databasePath,datasetRecords} from './codex-db.mjs';
import {codexOrigins} from './origin.mjs';
import {datasetPath,fileFormat,fileKey,inspectFiles} from './dataset-access.mjs';
import {sniffFormat} from './dataset-files.mjs';
import {extractEvidence} from './dataset-evidence.mjs';
import {scanTranscript} from './dataset-transcripts.mjs';

// This cursor is independent of service discovery and workflow replay.
// Each source is replaced atomically. No commands, diffs or messages on disk.
const version=3;
const hash=s=>createHash('sha256').update(s).digest('hex').slice(0,24);
const wsl=/^\\\\(?:wsl\.localhost|wsl\$)\\Ubuntu\\home\\[\w-]+\\(?:\.codex\\sessions|\.claude\\projects|\.gemini\\antigravity(?:-cli|-ide)?\\brain)$/i;
export function initDatasetIndex(db){
  db.exec('CREATE TABLE IF NOT EXISTS dataset_history(id TEXT PRIMARY KEY, data TEXT NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS dataset_reviews(id TEXT PRIMARY KEY)');
}
const empty=()=>({scanned:0,skipped:0,events:0,candidates:0,missing:0,excluded:0});
function read(db,id){
  return db.prepare('SELECT data FROM dataset_history WHERE id=?').get(id)?.data;
}
export function indexedEvidence(db){
  return db.prepare('SELECT data FROM dataset_history').all().flatMap(r=>JSON.parse(r.data).items);
}
export function datasetCoverage(db,rows,cards){
  const sources=rows.filter(s=>['codex','claude','agy'].includes(s.kind)).map(({id,label})=>{
    const data=read(db,id);
    return {id,label,...empty(),status:'Not checked',...data&&JSON.parse(data).stats};
  });
  const review=cards.filter(c=>c.dataset.needsReview).length;
  return {sources,discovered:cards.length-review,review,unavailable:cards.filter(c=>c.dataset.issue).length,
    groups:new Set(cards.filter(c=>c.dataset.siblings>1).map(c=>c.dataset.group)).size};
}
function collect(items=[]){
  const kept=new Map();
  function add({path,role,time,ref,client,estimated,origin}){
    if(!Number.isSafeInteger(time)||time<=0||!path||datasetPath(path)!==path)return;
    const fmt=fileFormat(path);
    // Unqualified JSON references include settings and dependency metadata.
    // Keep explicit outputs and direct JSON Lines operations for review.
    if(fmt==='JSON'&&role!=='output')return;
    if(fmt==='JSONL'&&!['input','output','edit'].includes(role))return;
    if(!fmt)return;
    if(fmt==='XML'&&role==='reference')return;
    // Keep the latest evidence per local day and session. A Desktop row
    // number identifies an event, while a thread identifies the session.
    const date=new Date(time);
    const day=estimated?'undated':Math.floor((time-date.getTimezoneOffset()*60000)/86400000);
    const key=[fileKey(path),role,client,day,origin||ref].join('\0');
    if((kept.get(key)?.time||0)<time)kept.set(key,{path,role,time,ref,client,...(origin?{origin}:{}),
      estimated:!!estimated,inferred:fmt==='JSON'||fmt==='JSONL'});
  }
  for(const item of items)add(item);
  return {add,values:()=>[...kept.values()]};
}
export async function desktopEvidence(root,previous){
  const file=databasePath(root);
  if(!file)return;
  await assertDirectory(dirname(file));
  const stat=await lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e;});
  if(!stat)return;
  if(!stat.isFile())throw Error('Invalid database');
  for(const suffix of ['-wal','-shm','-journal']){
    const side=await lstat(file+suffix).catch(e=>{if(e.code!=='ENOENT')throw e;});
    if(side&&!side.isFile())throw Error('Invalid sidecar');
  }
  const id=String(stat.ino)+'/'+stat.birthtimeMs;
  // Rebuild just the old Desktop projection once. Earlier cursors combined
  // different conversations that accessed the same dataset on one day.
  const before=previous?.id===id&&previous.bySession?previous:{after:0,pending:[]};
  const found=collect(before.items),origins=await codexOrigins(root),pending=[];
  let after=before.after;
  for await(const [seq,thread,type,time,item] of datasetRecords(file,before.after,before.pending)){
    after=Math.max(after,seq);
    if(['inProgress','running','pending','generating'].includes(item.status)){
      pending.push(seq);continue;
    }
    const kind=type==='fileChange'?'patch':type==='agentMessage'?'link':'command';
    if(kind!=='link'&&item.status!=='completed'||kind==='command'&&item.exitCode!==0)continue;
    for(const entry of extractEvidence(item.command,item.cwd,kind)){
      found.add({...entry,time,client:origins.get(thread),ref:'Desktop record '+seq,
        origin:typeof thread==='string'&&thread?hash(thread):undefined});
    }
  }
  return {id,after,pending,items:found.values(),bySession:true};
}

async function project(row,before,force){
  const {root,kind,label}=row;
  const previouslyVisible=new Set(before.items?.map(i=>fileKey(i.path)));
  if(!isAbsolute(root)||(/^[/\\]{2}/.test(root)&&!wsl.test(root)))throw Error('Invalid source directory');
  const stats=empty(),progress={left:12000,skipped:0},files={};
  let desktop=before.desktop,groups=[];
  if(kind==='codex'){
    try{
      const data=await desktopEvidence(root,force?undefined:desktop);
      if(data){desktop=data;stats.scanned++;}
      else if(desktop)stats.skipped++;
    }catch{stats.skipped++;}
  }
  try{
    await assertDirectory(resolve(root));
    groups=kind==='agy'?await agyInventory(root,progress):await inventory(root,kind,progress,true);
  }catch{
    if(!desktop)throw Error('Unavailable');
    stats.skipped++;Object.assign(files,before.files);
  }
  stats.skipped+=progress.skipped;
  // A transient read failure must not discard the last good evidence.
  if(progress.skipped)Object.assign(files,before.files);
  // Limit traffic across the Ubuntu file bridge, including on warm scans.
  for(let i=0;i<groups.length;i+=6){
    await Promise.all(groups.slice(i,i+6).map(async group=>{
      const file=group.files[0],key=hash(file.relative),old=before.files?.[key];
      try{
        const stat=await lstat(file.full);
        if(!stat.isFile())throw Error('Not a transcript');
        const stamp=[stat.ino,stat.size,stat.mtimeMs].join('/');
        if(!force&&old?.stamp===stamp)files[key]=old;
        else{
          const found=collect();
          await scanTranscript({...file,dev:stat.dev,ino:stat.ino,size:stat.size,mtimeMs:stat.mtimeMs},kind,
            e=>found.add({...e,ref:'Session '+key.slice(0,10)}));
          files[key]={stamp,items:found.values()};
        }
        // Backfill the origin from the verified inventory even when the
        // transcript itself did not change. No second pass over its content.
        if(files[key].items.length)files[key].relative=file.relative;
        stats.scanned++;
      }catch{stats.skipped++;if(old)files[key]=old;}
    }));
  }
  const merged=collect(desktop?.items);
  for(const file of Object.values(files))for(const item of file.items)merged.add(item);
  const items=merged.values(),paths=new Map(items.map(e=>[fileKey(e.path),e.path]));
  stats.events=items.length;
  stats.candidates=paths.size;
  const meta=inspectFiles([...paths.values()]);
  const keep=new Set();
  for(const [key,path] of paths){
    const info=meta.get(path);
    if(info.sqlite===false||fileFormat(path)==='XML'&&info.buffer&&sniffFormat(info.buffer,'XML')==='XML'){
      stats.excluded++;continue;
    }
    if(info.issue&&!info.size){
      stats.missing++;
      if(!previouslyVisible.has(key))continue;
    }
    keep.add(key);
  }
  stats.status=stats.skipped?(stats.scanned?'Incomplete':'Unavailable'):'Connected';
  return {version,desktop,files,stats,items:items.filter(i=>keep.has(fileKey(i.path))).map(e=>({...e,source:label}))};
}

export async function scanDatasets(db,row,check,force=false,isCurrent=()=>true){
  const raw=read(db,row.id),prev=raw?JSON.parse(raw):{};
  let next;
  try{
    check(row.root);
    next=await project(row,prev,force||prev.version!==version);
    if(next.stats.status==='Unavailable'&&prev.items?.length)next={...prev,stats:{...prev.stats,status:'Unavailable'}};
  }catch{
    next={...prev,items:prev.items||[],stats:{...empty(),...prev.stats,status:'Unavailable'}};
  }
  if(!isCurrent())return;
  const encoded=JSON.stringify(next);
  if(encoded===raw)return;
  if(raw)db.prepare('UPDATE dataset_history SET data=? WHERE id=? AND data=?').run(encoded,row.id,raw);
  else db.prepare('INSERT OR IGNORE INTO dataset_history VALUES(?,?)').run(row.id,encoded);
}
