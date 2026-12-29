// Optional desktop view. Keep the ordinary CLI, exports and search index free
// of extra session identifiers. A source location or neighboring timestamp
// cannot establish a relationship between two conversations.
import {lstat} from 'node:fs/promises';
import {dirname,isAbsolute,join} from 'node:path';
import {transcriptCursor} from './activity.mjs';
import {digest} from './workflow-store.mjs';
import {databasePath,sessionRows} from './codex-db.mjs';
import {assertDirectory} from './sources.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const sqlite=/^thread_history_1\.sqlite · ([a-f0-9]{12}) · (\d+)(?: → \2)?$/;
const transcript=/^(.+\.jsonl(?:\.zst)?) · \d+ → \d+$/i;
const desktop=/^Desktop record (\d+)$/;
const fileRef=/^Session ([a-f0-9]{10})$/;

function filenameId(kind,relative){
  const parts=relative.split('/'),name=parts.at(-1);
  if(kind==='agy')return parts[0];
  if(kind==='claude')return parts.at(-2)==='subagents'?parts.at(-3):name.slice(0,-6);
  // A Codex rollout can carry an extra UUID when archived.
  const plain=name.replace(/\.jsonl(?:\.zst)?$/i,'');
  if(uuid.test(plain))return plain;
  return /^rollout-\d{4}-\d\d-\d\dT[\d-]+-([a-f0-9-]{36})(?:_[a-f0-9-]{36})?$/i.exec(plain)?.[1];
}

function safeRelative(kind,file){
  if(typeof file!=='string'||file.length>2048||/[\x00-\x1f\\:*?"<>|\u202a-\u202e\u2066-\u2069]/.test(file)||
    file.split('/').some(s=>!s||/[. ]$/.test(s)))return false;
  if(kind==='agy')return uuid.test(file.split('/')[0])&&
    /^[\da-f-]+\/\.system_generated\/logs\/transcript(?:_full)?\.jsonl$/i.test(file);
  if(kind==='claude')return /^(?:[^/]+\/)?(?:[\da-f-]{36}\/subagents\/)?[^/]+\.jsonl$/i.test(file);
  return /^(?:(?:\d{4}|\d\d)\/){0,3}[^/]+\.jsonl(?:\.zst)?$/i.test(file);
}

// Every match is scoped to its exact connected history root. If two folders
// have the same legacy connector label we cannot know which recorded a use.
function keyFor(source,id){
  return digest('session-v1',source.kind,source.root,id);
}

function transcriptOrigin(source,relative,position){
  const {kind,root}=source;
  if(!safeRelative(kind,relative))return;
  const row=position.get(transcriptCursor(kind,root,relative));
  if(!row||row.conflict)return;
  const candidate=filenameId(kind,relative);
  let known=uuid.test(row.id)?row.id:uuid.test(candidate)?candidate:'';
  const thread=kind==='codex'&&row.thread;
  // A fork can carry a parent's header. A conflicting origin still proves
  // the exact source file, but cannot link to another conversation or DB.
  if(known&&thread&&digest(known)!==thread||uuid.test(candidate)&&candidate!==known)known='';
  const identity=known?digest(known):digest('file',relative.replace(/\.jsonl\.zst$/i,'.jsonl'));
  return {sessionKind:kind,sessionKey:keyFor(source,identity),sessionFile:join(root,relative),
    ...(known?{sessionId:known}:{})};
}

async function resolveDesktop(db,source,requests,checkWSL){
  // Read only previously unseen references, in one query per source. Reopening
  // a board already synced requires no access to the agent's database or WSL.
  const cached=db.prepare('SELECT data FROM session_threads WHERE id=?');
  const save=db.prepare('INSERT OR IGNORE INTO session_threads VALUES(?,?)');
  const databaseId=requests.some(r=>!r.hash)?
    db.prepare("SELECT json_extract(data,'$.desktop.id') id FROM dataset_history WHERE id=?").get(source.id)?.id:null;
  const missing=new Map();
  for(const request of requests){
    const {use,seq,hash}=request;
    if(!hash&&!databaseId)continue;
    request.cacheKey=digest(source.root,seq,hash||databaseId,use.time);
    const stored=cached.get(request.cacheKey);
    if(stored)Object.assign(use,JSON.parse(stored.data));
    else{
      if(!missing.has(seq))missing.set(seq,[]);
      missing.get(seq).push(request);
    }
  }
  if(!missing.size)return;
  const file=databasePath(source.root);
  if(!file)return;
  checkWSL(source.root);
  await assertDirectory(dirname(file));
  const stat=await lstat(file);
  if(!stat.isFile())return;
  for(const suffix of ['-wal','-shm','-journal']){
    const link=await lstat(file+suffix).catch(e=>{if(e.code!=='ENOENT')throw e;});
    if(link&&!link.isFile())return;
  }
  const sameDb=databaseId===String(stat.ino)+'/'+stat.birthtimeMs;
  const resolved=new Map();
  for await(const [seq,thread,,at] of sessionRows(file,[...missing.keys()])){
    if(typeof thread!=='string'||!thread||thread.length>160)continue;
    const hash=digest(thread);
    for(const {use,hash:prefix,cacheKey} of missing.get(seq)||[]){
      // Calls carry a thread digest. Older dataset references instead pin
      // their database, row and recorded timestamp. Never join by date alone.
      if(prefix?!hash.startsWith(prefix):!sameDb||use.time!==at)continue;
      const link={sessionKind:'codex',sessionKey:keyFor(source,hash),...(uuid.test(thread)?{sessionId:thread}:{})};
      Object.assign(use,link);
      resolved.set(cacheKey,JSON.stringify(link));
    }
  }
  if(!resolved.size)return;
  db.exec('BEGIN IMMEDIATE');
  try{
    for(const [id,value] of resolved)save.run(id,value);
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
}

// A disconnected history DB may never have gone through the new lookup.
// The old board kept the full opaque thread digest on matched commands.
// Reuse only an exact indexed match. Never promote a short display prefix.
function recoverKeys(db,source,requests){
  const pending=requests.filter(r=>r.hash&&!r.use.sessionKey);
  if(!pending.length)return;
  const byRef=Map.groupBy(pending,r=>r.use.ref);
  const records=db.prepare("SELECT data FROM runs WHERE json_extract(data,'$.thread') IS NOT NULL "+
    "UNION ALL SELECT data FROM workflow_steps WHERE json_extract(data,'$.desktop')=1");
  for(const {data} of records.iterate()){
    const row=JSON.parse(data);
    if((row.connector||row.source)!==source.label||!byRef.has(row.ref))continue;
    const thread=row.thread||row.session;
    if(!/^[a-f0-9]{32}$/.test(thread))continue;
    for(const request of byRef.get(row.ref))if(thread.startsWith(request.hash)&&request.use.time===row.time){
      request.use.sessionKind='codex';
      request.use.sessionKey=keyFor(source,thread);
    }
  }
}

export async function attachSessions(db,view,checkWSL){
  db.exec('CREATE TABLE IF NOT EXISTS session_threads(id TEXT PRIMARY KEY,data TEXT NOT NULL)');
  const position=db.prepare("SELECT json_extract(data,'$.sessionId') id,json_type(data,'$.sessionId')='null' conflict,"+
    "coalesce(json_extract(data,'$.workflowSession'),json_extract(data,'$.threadClient')) thread FROM positions WHERE id=?");
  const byLabel=Map.groupBy(view.sources,s=>s.label);
  const uses=Map.groupBy(view.services.flatMap(p=>p.uses),u=>u.connector||u.source);
  for(const [label,sources] of byLabel){
    if(sources.length!==1||!uses.has(label))continue;
    const source=sources[0];
    if(!['codex','claude','agy'].includes(source.kind)||typeof source.root!=='string'||!isAbsolute(source.root))continue;
    const paths=new Map();
    const records=db.prepare("SELECT f.key,json_extract(f.value,'$.relative') file FROM dataset_history d,"+
      "json_each(d.data,'$.files') f WHERE d.id=? AND json_extract(f.value,'$.relative') IS NOT NULL");
    for(const {key,file} of records.iterate(source.id)){
      const short=key.slice(0,10);
      paths.set(short,paths.has(short)?null:file);
    }
    const files=new Map(),requests=[];
    for(const use of uses.get(label)){
      const ref=use.ref||'';
      const desktopRef=source.kind==='codex'&&sqlite.exec(ref);
      const seq=desktopRef?.[2]||(source.kind==='codex'&&use.status==='dataset'&&desktop.exec(ref)?.[1]);
      if(seq&&Number.isSafeInteger(+seq)){
        requests.push({use,seq:+seq,hash:desktopRef?.[1]||''});
        continue;
      }
      const relative=transcript.exec(ref)?.[1]||(use.status==='dataset'&&paths.get(fileRef.exec(ref)?.[1]));
      if(!relative)continue;
      if(!files.has(relative))files.set(relative,transcriptOrigin(source,relative,position));
      Object.assign(use,files.get(relative));
    }
    if(requests.length){
      try{await resolveDesktop(db,source,requests,checkWSL);}
      catch{/* A missing or locked source must not hide the rest of the board. */}
      recoverKeys(db,source,requests);
    }
    const byKey=new Map();
    for(const link of files.values())if(link?.sessionId)
      byKey.set(link.sessionKey,byKey.has(link.sessionKey)?null:link);
    for(const {use} of requests)if(use.sessionKey&&byKey.has(use.sessionKey))
      Object.assign(use,byKey.get(use.sessionKey));
  }
}
