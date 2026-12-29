import { open, lstat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { createZstdDecompress, constants as zstd } from 'node:zlib';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve, isAbsolute } from 'node:path';
import { inventory, assertDirectory, workspace } from './sources.mjs';
import { eventLines } from './events.mjs';
import { recognize } from './launch.mjs';
import { recognizeTask, inlineTask } from './tasks.mjs';
import { agyInventory, agyRows } from './agy.mjs';
import { scanCommands } from './codex-db.mjs';
import { codexOrigins, originLabel } from './origin.mjs';
import { desktopCandidate, desktopOutcome } from './desktop.mjs';
import { usageEvent } from './usage.mjs';
import { localVisit, visitSucceeded } from './visits.mjs';
import { projectPath } from './search.mjs';
import { initWorkflows, transcriptStep, desktopSteps } from './workflow-store.mjs';
import {initDatasetIndex} from './dataset-index.mjs';

const hash = (...v) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0,32);
const MiB=1024*1024;
const rootId=(kind,root)=>hash(kind==='codex'?(/^\\\\/.test(root)?'v7':'v9'):'v5',kind,root);
export const transcriptCursor=(kind,root,relative)=>kind==='codex'&&/\.jsonl\.zst$/i.test(relative)
  ?hash(rootId(kind,root),'zstd-v2',relative):hash(rootId(kind,root),relative);
// A rollout can be compressed after indexing. Keep its actual filename in
// the reference and the same logical file in the per-call deduplication key.
const transcriptKey=src=>src.kind==='codex'?src.file.replace(/\.jsonl\.zst$/i,'.jsonl'):src.file;
const matchRow = /"(?:function_call|function_call_output|custom_tool_call|custom_tool_call_output|turn_context|session_meta|local_shell_call|exec_command_begin|exec_command_end|mcp_tool_call_begin|mcp_tool_call_end|tool_use|tool_result)"/;
const literal = /(?:^|[,{])\s*["']?(cmd|workdir|justification|session_id)["']?\s*:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\x60(?:[^\x60\\]|\\.)*\x60|\d+)\s*(?=[,}])/g;

// Codex also stores a single shell tool invocation wrapped in a JS tool call.
// Decode literals only. Never evaluate code, interpolate variables or run a command.
export function unwrap(row) {
  const part=row.payload;
  if (part?.type!=='custom_tool_call'||part.name!=='exec'||typeof part.input!=='string') return row;
  const js=part.input.trim();
  if (js.length>20000) return row;
  const calls=[...js.matchAll(/\btools\.(exec_command|write_stdin)\s*\(\s*\{/g)];
  if (calls.length!==1) return row;
  const call=calls[0];
  const prefix=js.slice(0,call.index).replace(/^\/\/\s*@exec:.*\n/,'').trim();
  if (!/^(?:(?:let|const|var)\s+[\w$]+\s*=\s*)?(?:(?:text|notify)\(\s*)?\(?\s*await$/.test(prefix)) return row;
  const obj=js.slice(call.index+call[0].length-1);
  const fields={};
  for (const [,name,raw] of obj.matchAll(literal)) {
    if (name in fields || raw.includes('$'+'{')) return row;
    try {
      if (/^["\d]/.test(raw)) fields[name]=JSON.parse(raw);
      else {
        const s=raw.slice(1,-1);
        if(/\\(?![\\'"\x60])/.test(s)) return row;
        fields[name]=s.replace(/\\([\\'"\x60])/g,'$1');
      }
    } catch {return row;}
  }
  if(/\bworkdir\s*:/.test(obj)&&!fields.workdir) return row;
  return {...row,payload:{type:'function_call',name:call[1],arguments:fields,call_id:part.call_id}};
}

export function accept(line, pos, src, context, hits) {
  if(src.kind!=='agy' && !matchRow.test(line))return;
  let row;
  try {row=JSON.parse(line);} catch {return;}
  if(src.kind==='agy'){
    for (const mapped of agyRows(row)) consume(mapped,pos,src,context,hits);
    return;
  }
  // Only an explicit conversation UUID is session metadata. In particular,
  // exec_command session_id is a temporary process handle.
  const sessionId=src.kind==='claude'?row?.sessionId:row?.type==='session_meta'?row.payload?.id:null;
  if(typeof sessionId==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(sessionId))
    context.sessionId=context.sessionId===undefined||context.sessionId===sessionId?sessionId:null;
  if(src.kind==='codex'&&row?.type==='session_meta'){
    context.client=originLabel(row.payload?.originator)||src.origins?.get(row.payload?.id)||'';
    if(src.flows&&typeof row.payload?.id==='string')context.workflowSession=hash(row.payload.id);
    if(context.client&&typeof row.payload?.id==='string')context.threadClient=hash(row.payload.id);
  }
  if(src.flows&&row?.type==='turn_context')context.workflowTurn=row.payload?.turn_id?hash(row.payload.turn_id):'';
  const before=hits.length;
  consume(row,pos,src,context,hits);
  if(context.client)for(let i=before;i<hits.length;i++)hits[i].client=context.client;
}

function consume(row,pos,src,context,hits) {
  for (const e of usageEvent(row,src.kind)) {
    const call=hash(e.id);
    if (e.type==='mcp'){
      const {server,tool,time}=e;
      context.pending=context.pending.filter(v=>v.call!==call).slice(-19);
      const location=workspace(src.kind==='claude'?row.cwd:context.cwd)?.location||'';
      context.pending.push({server,tool,time,line:pos,call,location});
    }else if(e.type==='mcpResult'){
      const service=context.pending.find(v=>v.call===call&&v.server);
      if(!service)continue;
      context.pending=context.pending.filter(v=>v!==service);
      if(!e.failed){
        const {server,tool,time}=service;
        hits.push({key:hash(src.kind,transcriptKey(src),call),identity:hash('mcp',server),status:'tool',family:'MCP service',
          name:server.replace(/^codex_apps__/,'').replaceAll('_',' '), start:'',location:service.location||'',port:0,time:time||e.time,
          purpose:'Agent tool calls to '+server,reason:tool.replaceAll('_',' '),source:src.label,
          ref:src.file+' · '+service.line+' → '+pos});
      }
    }
  }
  if(src.kind==='codex')row=unwrap(row);
  for(const e of eventLines(row,src.kind==='agy'?'codex':src.kind)){
    if(e.type==='cwd'){context.cwd=workspace(e.cwd,true)?.location||'';continue;}
    const call=hash(e.id);
    if(src.flows)transcriptStep(e,src,context,pos,hits,call,e.cwd||context.cwd);
    if(e.type==='call') {
      if(e.command.length>8192)continue;
      const cwd=workspace(e.cwd||context.cwd,true)?.location||'';
      const visit=localVisit(e.command);
      const launch=visit ? {...visit,visit:true,location:cwd||'',start:'',name:'Local HTTP endpoint',family:'HTTP request'} :
        recognize(e.command,cwd) || desktopCandidate(e.command,cwd) || recognizeTask(e.command,cwd) || inlineTask(e.command,cwd);
      if(!launch || (!visit && !workspace(launch.location,true)))continue;
      const item={...launch,reason:e.reason, time:e.time, line:pos, call};
      if(!item.category && !item.detached && /^(?:Python|Node) server$/.test(item.family))
        item.script=recognizeTask(e.command,cwd);
      context.pending=context.pending.filter(v=>v.call!==call).slice(-19);
      context.pending.push(item);
    }
    if(e.type==='poll') {
      const match=context.pending.find(v=>v.session===hash(e.session));
      if(match)match.poll=call;
    }
    if(e.type!=='result')continue;
    const run=context.pending.find(v=>v.call===call||v.poll===call);
    if(!run||run.server)continue;
    const key=hash(src.kind,src.kind==='agy'?src.file.split('/')[0]:transcriptKey(src),run.call);
    if(run.visit){
      context.pending=context.pending.filter(v=>v!==run);
      const part=row.payload||row.message?.content?.find?.(c=>c.tool_use_id===e.id)||row;
      const meta=row.message?.content?.length===1?row.toolUseResult:null;
      if(!e.failed && visitSucceeded({...meta,...part,failOnHttpError:run.failOnHttpError})){
        const {port,protocol,name,location,start,family,purpose,reason}=run;
        hits.push({key,identity:hash('visit',projectPath(location),protocol,port),name,location,start,family,purpose,
           protocol,port,reason,time:run.time||e.time,status:'contact',source:src.label,ref:src.file+' · '+run.line+' → '+pos});
      }
      continue;
    }
    if(run.desktop){
      context.pending=context.pending.filter(v=>v!==run);
      const outcome=desktopOutcome(run,e,row.payload||row);
      if(!outcome){
        // Earlier recognizers accepted bare "OK" or a negative status.
        // Revoke only weak process claims for this same recorded command.
        if(run.desktop==='process')hits.push({key,fail:true});
        continue;
      }
      const {port,status}=outcome;
      const {name,location,start,family,purpose,reason}=run;
      hits.push({key,identity:hash(projectPath(location),start,port),name,location,start,family,purpose,
        reason,port,time:run.time||e.time,status,source:src.label,ref:src.file+' · '+run.line+' → '+pos});
      continue;
    }
    if(e.failed) {
      // Shutdown after a confirmed launch does not erase its past activity.
      hits.push({key,fail:true});
      context.pending=context.pending.filter(v=>v!==run);
      continue;
    }
    if(e.session)run.session=hash(e.session);
    if(!e.ready && e.completed && !run.live && run.script)Object.assign(run,run.script);
    if(run.category==='script'&&run.start && e.ready && e.port){
      run.family='Local server';
      run.purpose='Run a local script that reported a listening port.';
      run.category='';
    }
    const task=!!run.category;
    if(task && !e.completed && !e.running){
      context.pending=context.pending.filter(v=>v!==run);
      continue;
    }
    if(task && e.running)continue;
    const status=task?run.category:e.ready?'ready':e.running?'process':run.detached&&e.completed?'dispatched':'attempt';
    if(run.ready || (run.live && status==='attempt')) continue;
    run.ready=e.ready;
    run.live=e.running;
    const time=run.time||e.time;
    const port=task?0:Number(e.port||run.port)||0;
    const {name,location,start,family,purpose,reason}=run;
    const identity=task?hash(status,projectPath(location),start||name,projectPath(run.artifact)):
      hash(projectPath(location), start, port);
    hits.push({key,identity,name,location,start,family,purpose,reason,port,time,status,
      ...(run.artifact?{artifact:run.artifact}:{}),
      source:src.label,ref:src.file+' · '+run.line+' → '+pos});
    if(e.ready||!e.running) context.pending=context.pending.filter(v=>v!==run);
  }
}

// Bounded, append-aware JSONL reader. Track only a file position, sanitized
// launcher metadata and opaque matching keys between calls. Large rows are skipped.
async function readBatch(file,stat,before,src,budget) {
  const id=String(stat.ino)+'/'+stat.birthtimeMs;
  const compressed=src.kind==='codex'&&/\.jsonl\.zst$/i.test(file.relative);
  const append=!compressed && before && before.id===id && before.size<=stat.size &&
    (before.size<stat.size||before.modified===stat.mtimeMs);
  const c=append?before:{offset:0,line:0,pending:[],cwd:''};
  Object.assign(c,{size:stat.size,modified:stat.mtimeMs,id});
  const handle=await open(file.full,'r');
  const hits=[];
  let bytes=0,tail=Buffer.alloc(0);
  try{
    const check=await handle.stat();
    if(check.ino!==stat.ino||check.dev!==stat.dev||!check.isFile())throw Error('File changed');
    function consumeChunk(chunk) {
      const input=tail.length?Buffer.concat([tail,chunk]):chunk;
      let from=0,end;
      while((end=input.indexOf(10,from))>=0){
        c.line++;
        if(!c.skip && end-from<=MiB) {
          if(end>from)accept(input.toString('utf8',from,end),c.line,src,c,hits);
        }
        c.skip=false;
        from=end+1;
      }
      if(input.length-from>MiB)c.skip=true;
      tail=c.skip?Buffer.alloc(0):Buffer.from(input.subarray(from));
    }
    if(compressed){
      // Codex stores each closed session as a single Zstd frame. A compressed
      // offset inside a frame cannot be resumed. Stream each archive once,
      // and only commit its cursor after successful completion. No plaintext
      // file or full-session buffer is ever created.
      try{
        if(!stat.size||stat.size>1024*MiB)throw Error('Archive size limit');
        let expanded=0;
        const input=handle.createReadStream({start:0,end:stat.size-1,highWaterMark:MiB,autoClose:false});
        const decoder=createZstdDecompress({chunkSize:MiB,params:{[zstd.ZSTD_d_windowLogMax]:27}});
        await pipeline(input,decoder,async chunks=>{
          for await(const chunk of chunks){
            expanded+=chunk.length;
            if(expanded>2048*MiB)throw Error('Expanded archive size limit');
            consumeChunk(chunk);
          }
        });
        const finished=await handle.stat();
        if(finished.size!==stat.size||finished.mtimeMs!==stat.mtimeMs)throw Error('Archive changed');
        bytes=c.offset=stat.size;
      }catch{
        return {cursor:{id,size:stat.size,modified:stat.mtimeMs,offset:stat.size,issue:'Unreadable compressed history'},hits:[],bytes:stat.size};
      }
    }else{
      const buf=Buffer.alloc(MiB);
      while(c.offset<stat.size && bytes<budget) {
        const {bytesRead:n}=await handle.read(buf,0,Math.min(MiB,stat.size-c.offset),c.offset);
        if(!n)break;
        consumeChunk(buf.subarray(0,n));
        bytes+=n;c.offset+=n;
      }
    }
    if(tail.length) {
      if(c.offset===stat.size && tail.at(-1)===125){
        try {
          const line=tail.toString('utf8');
          JSON.parse(line);
          accept(line,++c.line,src,c,hits);
        } catch {if(!compressed)c.offset-=tail.length;}
      } else if(!compressed)c.offset-=tail.length;
    }
    return {cursor:c,hits,bytes};
  }finally{await handle.close();}
}

export function activity(dir) {
  const db=new DatabaseSync(join(dir,'activity.sqlite'));
  db.exec('PRAGMA busy_timeout=10000; CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, level INTEGER, data TEXT); CREATE TABLE IF NOT EXISTS positions(id TEXT PRIMARY KEY, data TEXT); CREATE TABLE IF NOT EXISTS edits(id TEXT PRIMARY KEY, data TEXT)');
  const put=db.prepare("INSERT INTO runs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET level=excluded.level,data=excluded.data WHERE runs.level<=excluded.level");
  const drop=db.prepare('DELETE FROM runs WHERE id=? AND level<3');
  const position=db.prepare('SELECT data FROM positions WHERE id=?');
  const store=db.prepare('INSERT OR REPLACE INTO positions VALUES(?,?)');
  initWorkflows(db);
  initDatasetIndex(db);
  const flow=db.prepare('INSERT OR REPLACE INTO workflow_steps VALUES(?,?)');
  const levels={ready:3,available:3,process:2,dispatched:2,attempt:1,tool:3,contact:3,script:3,artifact:3};
  function getRuns(){
    const all=db.prepare('SELECT data FROM runs ORDER BY id').all().map(row=>JSON.parse(row.data));
    const clients=new Map(db.prepare("SELECT json_extract(data,'$.threadClient') thread, json_extract(data,'$.client') client FROM positions WHERE json_extract(data,'$.threadClient') IS NOT NULL").all().map(r=>[r.thread,r.client]));
    for (const r of all)if(r.thread&&!r.client && clients.has(r.thread))r.client=clients.get(r.thread);
    // Some releases kept the JS wrapper in JSONL and its individual shell
    // executions in SQLite. Match one-to-one, only in the same thread.
    const copies=new Map();
    const group=(r,t)=>JSON.stringify([r.source,t,r.identity]);
    for(const r of all)if(r.thread){
      const k=group(r,r.thread);
      if(!copies.has(k))copies.set(k,[]);
      copies.get(k).push(r);
    }
    const skip=new Set();
    for(const r of all){
      if(r.thread||r.status==='tool')continue;
      const id=/([\da-f-]{36})(?:_[\da-f-]{36})?\.jsonl(?:\.zst)? · /i.exec(r.ref)?.[1];
      const list=id&&copies.get(group(r,hash(id)));
      const i=list?.findIndex(c=>Math.abs(c.time-r.time)<10000);
      if(i>=0){
        const [copy]=list.splice(i,1);
        const [keep,discard]=levels[copy.status]>levels[r.status]?[copy,r]:[r,copy];
        keep.reason||=discard.reason;
        keep.client||=discard.client;
        skip.add(discard);
      }
    }
    return all.filter(r=>!skip.has(r)).map(r=>r.client?{...r,connector:r.source,source:r.client}:r);
  }
  function saveBatch(id,prev,hits,cursor){
    db.exec('BEGIN IMMEDIATE');
    try {
      if(position.get(id)?.data===prev){
        for(const hit of hits){
          if(hit.flow)flow.run(hit.key,JSON.stringify(hit));
          else if(hit.fail)drop.run(hit.key);
          else put.run(hit.key,levels[hit.status],JSON.stringify(hit));
        }
        store.run(id,JSON.stringify(cursor));
      }
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  async function scan(row,limit=96*MiB,revisit=new Set()) {
    const {root,kind,label}=row;
    if(!['codex','claude','agy'].includes(kind))return {status:'No session logs'};
    if(!isAbsolute(root)||(/^[/\\]{2}/.test(root)&&!/^\\\\(?:wsl\.localhost|wsl\$)\\Ubuntu\\home\\[\w-]+\\(?:\.codex\\sessions|\.claude\\projects|\.gemini\\antigravity(?:-cli|-ide)?\\brain)$/i.test(root)))
      throw Error('Invalid source directory');
    const rootKey=rootId(kind,root);
    let database, dbIssue='';
    const origins=kind==='codex'?await codexOrigins(root):null;
    if(kind==='codex'){
      const id=hash(rootKey,'commandExecution-v4'), prev=position.get(id)?.data;
      const hits=[];
      try{
        database=await scanCommands(root,prev&&JSON.parse(prev),(thread,seq,call,result)=>{
          // desktopSteps owns the SQLite workflow projection on both platforms.
          const src={kind,label,file:'thread_history_1.sqlite · '+hash(thread).slice(0,12)};
          const context={pending:[],cwd:''};
          consume(call,seq,src,context,hits);
          if(!context.pending.length)return;
          const n=hits.length;
          consume(result,seq,src,context,hits);
          for(let i=n;i<hits.length;i++){
            hits[i].thread=hash(thread);
            hits[i].client=origins.get(thread);
          }
        },(thread,id,seq,time,artifact)=>{
          const parts=artifact.split(/[\\/]/), leaf=parts.pop();
          hits.push({key:hash('image',thread,id),identity:hash('image',artifact),time,artifact,
            family:'Generated image',name:'Generated image · '+leaf.slice(0,12),location:artifact.slice(0,-leaf.length-1),
            status:'artifact',port:0,start:'',reason:'',purpose:'A completed Codex image generation recorded this local file.',
            source:label,thread:hash(thread),client:origins.get(thread),ref:'thread_history_1.sqlite · '+hash(thread).slice(0,12)+' · '+seq});
        });
        if(database)saveBatch(id,prev,hits,database);
      }catch(e){dbIssue='Codex database unavailable ('+(e.code||'check permissions')+')';}
      try{await desktopSteps(db,row,origins);}
      catch(e){dbIssue='Workflow records unavailable ('+(e.code||'check permissions')+')';}
    }
    const progress={left:12000,skipped:0};
    let groups=[];
    try{
      await assertDirectory(resolve(root));
      groups=kind==='agy'?await agyInventory(root,progress):await inventory(root,kind,progress,true);
    }catch(e){if(!database||e.code!=='ENOENT')throw e;}
    let bytes=0,scanned=0,more=false;
    // Older MCP records only have a session reference. Revisit just those files
    // once to recover the working directory at each call, never the last cwd.
    const remap=new Set(db.prepare("SELECT DISTINCT json_extract(data,'$.ref') ref FROM runs WHERE json_extract(data,'$.status')='tool' AND json_extract(data,'$.source')=? AND json_extract(data,'$.location')=''").all(label).map(r=>r.ref.split(' · ')[0]));
    for(let i=0;i<groups.length;i+=16){
      if(bytes>=limit||scanned>=120){more=true;break;}
      const infos=await Promise.all(groups.slice(i,i+16).map(async g=>{
        const file=g.files[0];
        const stat=await lstat(file.full).catch(()=>null);
        if(!stat?.isFile())return;
        const id=transcriptCursor(kind,root,file.relative);
        const prev=position.get(id)?.data;
        let before=prev&&JSON.parse(prev);
        if (before && ((!before.hasCallPaths && remap.has(file.relative))||
          (kind!=='codex'&&!before.hasWorkflows)||
          (before.invocationVersion!==3&&revisit.has(file.relative))))before=null;
        if(before && before.offset===stat.size && before.modified===stat.mtimeMs && before.id===String(stat.ino)+'/'+stat.birthtimeMs){
          if(before.issue)progress.skipped++;
          return;
        }
        return {file,stat,id,before,prev};
      }));
      for(const info of infos) {
        if(!info)continue;
        if(bytes>=limit){more=true;break;}
        const {file,stat,id,before,prev}=info;
        let batch;
        try {
          batch=await readBatch(file,stat,before,{kind,label,file:file.relative,origins,flows:true}, Math.min(128*MiB,limit-bytes));
        }catch(e){if(e.code==='ENOENT'){progress.skipped++;continue;}throw e;}
        bytes+=batch.bytes;scanned++;
        if(batch.cursor.issue)progress.skipped++;
        if(batch.cursor.offset<stat.size-1024)more=true;
        saveBatch(id,prev,batch.hits,{...batch.cursor,hasCallPaths:true,hasWorkflows:true,invocationVersion:3});
      }
    }
    const compressed=groups.filter(g=>/\.jsonl\.zst$/i.test(g.files[0].relative)).length;
    const coverage=[groups.length+' transcript file'+(groups.length===1?'':'s'),compressed?compressed+' compressed':'',progress.skipped?progress.skipped+' skipped':'',
      database?database.commands+' commands in '+database.threads.length+' database threads':'',dbIssue].filter(Boolean).join(' · ');
    return {scanned,bytes,skipped:progress.skipped,more,coverage,
      status:more?'Catching up':dbIssue?'Partial':!database&&!groups.length?'No readable transcripts':'Connected'};
  }
  return {scan,getRuns,db,close:()=>db.close()};
}
