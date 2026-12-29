// Retain normalized paths, outcomes and approved literal invocation fields.
// The private catalog has independent cursors so upgrades need not replay every
// compressed session or invalidate the service index.
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { lstat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { commandText, databasePath } from './codex-db.mjs';
import { assertDirectory } from './sources.mjs';
import { projectPath } from './search.mjs';
import { workflowStep, workflowOutput, workflowInvocation, extraDataTarget } from './workflow-step.mjs';

export const digest=(...args)=>createHash('sha256').update(JSON.stringify(args)).digest('hex').slice(0,32);
export function initWorkflows(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS workflow_steps(id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS workflow_meta(id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS workflow_runners(id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS workflow_recovery(id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS workflow_runs(
      token TEXT PRIMARY KEY, id TEXT NOT NULL, fingerprint TEXT NOT NULL, trigger TEXT NOT NULL,
      started INTEGER NOT NULL, finished INTEGER, state TEXT NOT NULL, message TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS workflow_busy ON workflow_runs(id) WHERE finished IS NULL;
    CREATE INDEX IF NOT EXISTS workflow_latest ON workflow_runs(id,started)`);
}

export function storeSchedules(db,report) {
  db.prepare("INSERT OR REPLACE INTO workflow_meta VALUES('schedules',?)").run(JSON.stringify(report));
}

// Only Markdown destinations under the invocation's own project or script
// directory qualify. A link is a reference, never proof that a file was written.
export function localLinks(text,steps) {
  if(typeof text!=='string'||text.length>65536)return [];
  const dirs=new Set(steps.flatMap(s=>[projectPath(s.location),projectPath(s.script).replace(/\/[^/]+$/,'')]).filter(Boolean));
  const outputs=new Set();
  for(const match of text.matchAll(/\]\(\s*(?:<([^<>\r\n]{1,1500})>|([^()\s]{1,1500}))\s*\)/g)){
    let dest=match[1]||match[2];
    if(!/^(?:[a-z]:[\\/]|\/(?!\/))/i.test(dest))continue;
    try {dest=decodeURIComponent(dest.split('#')[0]);}catch{continue;}
    const file=workflowOutput(dest)||extraDataTarget(dest);
    if(file&&[...dirs].some(dir=>projectPath(file).startsWith(dir+'/')))outputs.add(file);
    if(outputs.size>=24)break;
  }
  return [...outputs];
}

// Recognize just a literal change of directory. Never evaluate a shell prefix.
// Older Antigravity logs can omit cwd while supplying *only* absolute paths.
// A virtual environment anchored in the script project provides an explicit,
// reviewable fallback. Do not resolve relative arguments against a guess.
function recordedStep(command,cwd,kind){
  if(typeof command!=='string')return;
  const move=/^cd\s+(?:'([^']+)'|"([^"]+)"|(\/[\w./-]+))\s+&&\s+([^&\r\n]+)$/.exec(command);
  if(move){
    cwd=move[1]||move[2]||move[3];
    if(!cwd.startsWith('/'))return;
    command=move[4];
  }
  const env=!cwd&&kind==='agy'&&/^(\/home\/[\w.-]+\/[\w./-]+?)\/\.venv(?:-[\w-]+)?\/bin\/python3?\s+\//.exec(command);
  if(env)cwd=env[1];
  const step=workflowStep(command,cwd,true);
  if(!step)return;
  const invocation=workflowInvocation(command,cwd);
  if(env&&(!invocation||invocation.args.some(s=>!s.startsWith('/')&&s!=='--out'&&s!=='--output')))return;
  return {...step,invocation,...(env?{inferredFolder:true}:{})};
}

// Capture script outcomes alongside the existing streaming JSONL reader.
// Each pending record is bounded. Unsupported commands never retain arguments.
export function transcriptStep(e,src,context,pos,hits,call,cwd) {
  const pending=context.workflowPending||=[];
  if(e.type==='call'){
    const step=recordedStep(e.command,cwd,src.kind);
    if(step)context.workflowPending=[...pending.filter(p=>p.call!==call).slice(-19),
      {...step,call,line:pos,time:e.time,turn:context.workflowTurn||''}];
    return;
  }
  if(e.type==='poll'){
    const p=pending.find(p=>p.session===digest(e.session));
    if(p)p.poll=call;
    return;
  }
  if(e.type!=='result')return;
  const p=pending.find(p=>p.call===call||p.poll===call);
  if(!p)return;
  if(e.running&&e.session)p.session=digest(e.session);
  if(!e.running||e.ready)context.workflowPending=pending.filter(i=>i!==p);
  if(e.ready||e.running||!p.time&&!e.time)return;
  const session=context.workflowSession||context.threadClient||transcriptSession(src.file,src.kind);
  const ref=src.file+' · '+p.line+' → '+pos;
  hits.push({flow:true,key:digest(session,p.call),session,turn:p.turn,script:p.script,
    location:p.location,outputs:p.outputs,time:p.time||e.time,source:src.label,ref,
    invocation:e.completed&&!e.failed?p.invocation:undefined,
    inferredFolder:p.inferredFolder,
    state:e.failed?'failed':e.completed?'completed':'incomplete'});
}

export function transcriptSession(ref,kind){
  const file=ref.split(' · ')[0].replace(/\.zst$/i,'');
  const id=kind==='codex'&&/([\da-f-]{36})(?:_[\da-f-]{36})?\.jsonl$/i.exec(file)?.[1];
  return id?digest(id):digest(kind,file);
}

// Desktop stores shell calls outside the JSONL stream, with reliable turn IDs.
// Read the projection locally. Never open a live WSL database from Windows.
function localRows(file,after,pending) {
  const input=new DatabaseSync(file,{readOnly:true,enableDoubleQuotedStringLiterals:false});
  const output=[];
  let last=after;
  try{
    input.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=2000; BEGIN');
    if(!input.prepare("PRAGMA table_info(thread_items)").all().some(c=>c.name==='turn_id'))return;
    if(after&&input.prepare('SELECT coalesce(max(rowid),0) last FROM thread_items').get().last<after){
      after=last=0;
      pending=[];
    }
    const changed=input.prepare(`SELECT rowid,thread_id,turn_id FROM thread_items
      WHERE (rowid>? OR rowid IN (SELECT value FROM json_each(?)))
      AND item_type IN ('commandExecution','agentMessage')
      ORDER BY rowid`);
    const keys=new Map();
    for(const r of changed.iterate(after,JSON.stringify(pending))){
      last=Math.max(last,r.rowid);
      if(r.thread_id&&r.turn_id)keys.set(digest(r.thread_id,r.turn_id),r);
    }
    if(!keys.size&&last===after)return;
    // Group changed turns per thread. Revisit the whole turn when its final
    // answer arrives later than the commands (including across app restarts).
    const threads=Map.groupBy(keys.values(),r=>r.thread_id);
    const rows=input.prepare(`SELECT rowid,turn_id,item_type,created_at_ms,
      CASE WHEN item_type='commandExecution' THEN json_extract(item_json,'$.command')
        WHEN json_extract(item_json,'$.phase')='final_answer' THEN substr(json_extract(item_json,'$.text'),1,65536) END value,
      json_extract(item_json,'$.cwd') cwd,json_extract(item_json,'$.exitCode') exitCode,
      json_extract(item_json,'$.status') status
      FROM thread_items WHERE thread_id=? AND turn_id IN (SELECT value FROM json_each(?))
      AND item_type IN ('commandExecution','agentMessage') AND length(item_json)<=1048576
      AND json_valid(item_json) ORDER BY rowid`);
    for(const [thread,turns] of threads){
      for(const r of rows.iterate(thread,JSON.stringify(turns.map(t=>t.turn_id)))){
        if(r.item_type==='commandExecution'||r.value?.includes(']('))output.push({...r,thread_id:thread});
      }
    }
    return {rows:output,last};
  }finally{input.close();}
}

export async function desktopSteps(db,row,origins) {
  const file=databasePath(row.root);
  if(!file)return;
  const wsl=/^\\\\/.test(file);
  let stat;
  if(!wsl){
    stat=await lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e;});
    if(!stat?.isFile())return;
    await assertDirectory(dirname(file));
    for(const suffix of ['-wal','-shm']){
      const sidecar=await lstat(file+suffix).catch(e=>{if(e.code!=='ENOENT')throw e;});
      if(sidecar&&!sidecar.isFile())throw Error('Invalid database sidecar');
    }
  }
  const sourceKey=digest('desktop-workflows-v1',file,stat?.ino,stat?.birthtimeMs);
  const cursorKey=digest(sourceKey,'literal-runs-v5');
  const old=db.prepare('SELECT data FROM workflow_meta WHERE id=?').get(cursorKey)?.data;
  const {after=0,pending=[]}=JSON.parse(old||'{}');
  const projection=wsl?await (await import('./workflow-ubuntu.mjs')).ubuntuWorkflowRows(row.root,after,pending):
    localRows(file,after,pending);
  if(!projection)return;
  const {last,rows}=projection;
  const batches=new Map(),waiting=new Set(projection.waiting||[]);
  for(const r of rows){
    const thread=r.thread_id,turn=digest(thread,r.turn_id);
    if(r.item_type==='agentMessage'){
      const batch=batches.get(turn);
      if(batch&&r.value)batch.links=localLinks(r.value,batch.steps);
      continue;
    }
    if(['running','pending','inProgress'].includes(r.status)){waiting.add(r.rowid);continue;}
    if(!['completed','failed','cancelled','canceled'].includes(r.status))continue;
    const command=commandText(r.value);
    const step=recordedStep(command,r.cwd,'codex');
    if(!step||!Number.isSafeInteger(r.created_at_ms)||r.created_at_ms<=0||r.created_at_ms>8640000000000000)continue;
    const state=r.status==='failed'||(Number.isInteger(r.exitCode)&&r.exitCode!==0)?'failed':
      r.status==='completed'&&r.exitCode===0?'completed':'incomplete';
    const session=digest(thread);
    const data={...step,session,turn,state,time:r.created_at_ms,desktop:true,
      invocation:state==='completed'?step.invocation:undefined,
      key:digest(sourceKey,thread,r.rowid),source:origins?.get(thread)||row.label,connector:row.label,
      ref:'thread_history_1.sqlite · '+session.slice(0,12)+' · '+r.rowid};
    if(!batches.has(turn))batches.set(turn,{steps:[],links:[]});
    batches.get(turn).steps.push(data);
  }
  db.exec('BEGIN IMMEDIATE');
  try{
    if(db.prepare('SELECT data FROM workflow_meta WHERE id=?').get(cursorKey)?.data===old){
      const save=db.prepare('INSERT OR REPLACE INTO workflow_steps VALUES(?,?)');
      for(const {steps,links} of batches.values()){
        for(const s of steps){
          const root=projectPath(s.location)+'/';
          const scriptFolder=projectPath(s.script).replace(/[^/]+$/,'');
          const related=links.filter(link=>projectPath(link).startsWith(root)||projectPath(link).startsWith(scriptFolder));
          save.run(s.key,JSON.stringify({...s,links:related}));
        }
      }
      db.prepare('INSERT OR REPLACE INTO workflow_meta VALUES(?,?)').run(cursorKey,JSON.stringify({after:last,pending:[...waiting]}));
    }
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
}
