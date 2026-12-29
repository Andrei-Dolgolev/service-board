// On-demand, read-only audit. Use source files and command records independently
// of the launch parser. Never return command text, content, IDs or file names.
import {auditTranscript,launch,classify,families,groupSignals} from './diagnostics.mjs';
import {workflowCards} from './workflows.mjs';
import {serviceView} from './history.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
import {constants} from 'node:fs';
import {lstat,open,opendir} from 'node:fs/promises';
import {isAbsolute,join,dirname,relative,sep} from 'node:path';
import {assertDirectory,inventory} from './sources.mjs';
import {agyInventory} from './agy.mjs';
import {databasePath} from './codex-db.mjs';
import {transcriptCursor} from './activity.mjs';

const exec=promisify(execFile);
const allowedWSL=/^\\\\(?:wsl\.localhost|wsl\$)\\Ubuntu\\home\\([\w-]+)\\(?:\.codex\\sessions|\.claude\\projects|\.gemini\\antigravity(?:-cli|-ide)?\\brain)$/i;
const uses=new Set(['ready','process','dispatched','available']);
const day=value=>{
  const date=new Date(value);
  if(!Number.isFinite(date.getTime())||date.getFullYear()<2000||date.getFullYear()>2100)return '';
  return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,10);
};
// Older archives sometimes append a second UUID. The first is the session.
const rollout=/^rollout-(\d{4}-\d\d-\d\d)T[\d-]+-([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:_[a-f0-9-]{36})?\.jsonl(?:\.zst)?$/i;
const statOrMissing=file=>lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e;});

// A separate, deliberately limited sanity check. Positive signals include
// failed-to-bind apps whose shell returned success. They are never launches.
// Match an actual program position instead of all mentions of localhost.
const sql="SELECT rowid, thread_id, created_at_ms, CASE WHEN length(item_json)<=1048576 AND json_valid(item_json) "+
  "THEN CASE WHEN json_extract(item_json,'$.status')='completed' AND coalesce(json_extract(item_json,'$.exitCode'),0)=0 "+
  "THEN substr(json_extract(item_json,'$.command'),1,2048) END END "+
  "FROM thread_items WHERE item_type='commandExecution' ORDER BY rowid LIMIT 250001";
const ubuntu=String.raw`
import json,pathlib,re,sqlite3,sys
home=pathlib.Path('/home')/sys.argv[1]
file=home/'.codex'/'thread_history_1.sqlite'
if home!=pathlib.Path.home() or file.resolve()!=file or (file.parent/'sessions').is_symlink(): raise ValueError()
if any(pathlib.Path(str(file)+s).is_symlink() for s in ('-wal','-shm','-journal')): raise ValueError()
if not file.exists():
    print('missing')
    sys.exit(0)
db=sqlite3.connect(file.as_uri()+'?mode=ro',uri=True,timeout=1)
db.execute('PRAGMA trusted_schema=OFF')
pattern=re.compile(sys.argv[3],re.I|re.ASCII)
for seq,thread,at,cmd in db.execute(sys.argv[2]):
    if isinstance(thread,str) and len(thread)<=160 and isinstance(at,(int,float)):
        match=pattern.search(cmd) if isinstance(cmd,str) and not re.search(r"""@['"]{1,6}[ \t]*\r?\n""",cmd) else None
        print(json.dumps([seq,thread,at,match.lastindex if match else 0]))
db.close()
`;

async function auditDatabase(root,user,wsl,consume) {
  const file=databasePath(root);
  if(!file)return false;
  if(user){
    const {stdout}=await exec(wsl,['-d','Ubuntu','-e','/usr/bin/python3','-I','-c',ubuntu,user,sql,launch.source],
      {windowsHide:true,timeout:30000,maxBuffer:40*1024*1024});
    if(stdout.trim()==='missing')return false;
    for(const line of stdout.split(/\r?\n/))if(line)consume(...JSON.parse(line));
    return true;
  }
  await assertDirectory(dirname(file));
  for(const name of [file,file+'-wal',file+'-shm',file+'-journal']){
    const stat=await statOrMissing(name);
    if(!stat&&name===file)return false;
    if(stat&&!stat.isFile())throw Error('Unsupported database file');
  }
  const db=new DatabaseSync(file,{readOnly:true,enableDoubleQuotedStringLiterals:false});
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=1000');
    const q=db.prepare(sql);
    q.setReturnArrays(true);
    for(const [row,id,ms,cmd] of q.iterate())consume(row,id,ms,classify(cmd));
    return true;
  }finally{db.close();}
}

// This inventory intentionally does not reuse the Codex scanner's extension
// filter. A recognized archive can be present without having a scan cursor.
async function rollouts(root,progress) {
  const files=[];
  async function visit(dir,depth) {
    for await(const entry of await opendir(dir)){
      if(--progress.left<0){progress.skipped++;break;}
      const full=join(dir,entry.name);
      if(entry.isDirectory()&&depth<3&&/^(?:\d{4}|\d\d)$/.test(entry.name)){
        if((await lstat(full)).isDirectory())await visit(full,depth+1).catch(()=>progress.skipped++);
      }else if(entry.isFile()&&/\.jsonl(?:\.zst)?$/i.test(entry.name)){
        files.push({full,name:entry.name,relative:relative(root,full).split(sep).join('/')});
      }else if(entry.isSymbolicLink()||/^rollout-.*\.jsonl\./i.test(entry.name))progress.skipped++;
    }
  }
  await visit(root,0);
  return files;
}
async function headerDate(file,stat) {
  if(file.name.endsWith('.zst'))return '';
  const handle=await open(file.full,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
  try {
    const current=await handle.stat();
    if(!current.isFile()||current.ino!==stat.ino||current.dev!==stat.dev)return '';
    const buffer=Buffer.alloc(Math.min(stat.size,128*1024));
    const {bytesRead}=await handle.read(buffer);
    for(const line of buffer.toString('utf8',0,bytesRead).split('\n',128)){
      try {
        const row=JSON.parse(line);
        const date=day(row.timestamp??row.created_at);
        if(date)return date;
      }catch{}
    }
    return '';
  }finally{await handle.close();}
}

async function inspect(source,lookup,runs) {
  const events=runs.filter(r=>uses.has(r.status));
  const {root,kind,label}=source;
  const result={label,status:'Connected',notes:[],sessions:[],events};
  const notes=result.notes;
  const partial=note=>{notes.push(note);result.status='Partial';};
  if(!root||!isAbsolute(root))return {...result,status:'Invalid folder'};
  const wsl=join(process.env.SystemRoot||'C:\\Windows','System32','wsl.exe');
  const user=allowedWSL.exec(root)?.[1];
  if(/^[\\/]{2}/.test(root)){
    if(!user||process.platform!=='win32')return {...result,status:'Unsupported path'};
    try{
      const {stdout}=await exec(wsl,['--list','--running','--quiet'],{windowsHide:true,encoding:'utf16le',timeout:6000});
      if(!stdout.split(/\r?\n/).some(s=>s.trim()==='Ubuntu'))return {...result,status:'Ubuntu stopped'};
    }catch{return {...result,status:'Ubuntu unavailable'};}
  }
  const progress={left:12000,skipped:0,remaining:96*1024*1024,omitted:0};
  const byLine=new Map();
  for(const r of runs){
    const ref=(r.ref||'').split(' → ')[0];
    if(uses.has(r.status)||!byLine.has(ref))byLine.set(ref,r.status);
  }
  function evidence(key,date,signal,indexed,matched,pending=false) {
    if(!date)return;
    const candidate=!!signal&&!matched;
    const reason=pending?'Pending scan':indexed==='attempt'?'Unconfirmed launch':indexed?'Indexed in another category':'No matching service';
    result.sessions.push({key,date,command:true,candidate,...(candidate?{family:families[signal]||'Other launcher',reason}:{})});
  }
  let files=[],unknown=0,folderError='';
  try{
    await assertDirectory(root);
    files=kind==='codex'?await rollouts(root,progress):
      (kind==='agy'?await agyInventory(root,progress):await inventory(root,kind,progress,true)).map(g=>g.files[0]);
  }catch(e){folderError=e.code==='ENOENT'?'Missing folder':'Unreadable folder';}
  for(let i=0;i<files.length;i+=16){
    await Promise.all(files.slice(i,i+16).map(async file=>{
      try{
        const stat=await lstat(file.full);
        if(!stat.isFile()||!stat.size){progress.skipped++;return;}
        const match=kind==='codex'&&rollout.exec(file.name);
        const date=match?day(match[1]+'T12:00:00'):await headerDate(file,stat);
        const key=match?match[2]:file.relative;
        const cursor=lookup.get(transcriptCursor(kind,root,file.relative));
        const pending=!cursor||cursor.offset!==stat.size||cursor.modified!==stat.mtimeMs||
          cursor.id!==String(stat.ino)+'/'+stat.birthtimeMs||!!cursor.issue;
        if(!date)unknown++;
        result.sessions.push({date,key,pending,compressed:file.name.endsWith('.zst')});
        if(kind!=='codex'){
          try{
            for(const cmd of await auditTranscript(file,stat,kind,progress)){
              const status=byLine.get(file.relative+' · '+cmd.line);
              evidence(key,day(cmd.time)||date,cmd.signal,status,uses.has(status),pending);
            }
          }catch{progress.omitted++;}
        }
      }catch{progress.skipped++;}
    }));
  }
  result.omitted=progress.skipped+progress.omitted;
  notes.push(files.length+(files.length===1?' transcript':' transcripts'));
  if(progress.skipped)partial(progress.skipped+' skipped');
  if(progress.omitted)partial(progress.omitted+' transcripts outside the command audit (96 MiB limit or read error)');
  if(progress.partial)partial('Some transcript rows could not be checked');
  if(unknown)partial(unknown+' undated');
  const seen=new Map(),times=new Map();
  for(const event of runs){
    const ref=event.ref||'';
    const row=/^thread_history_1\.sqlite · \w+ · (\d+)/.exec(ref)?.[1];
    if(row&&(uses.has(event.status)||!seen.has(+row)))seen.set(+row,event.status);
    if(!uses.has(event.status))continue;
    const id=rollout.exec(ref.split(' · ')[0].split('/').at(-1))?.[2];
    if(id){if(!times.has(id))times.set(id,[]);times.get(id).push(event.time);}
  }
  let commands=0,hasDatabase=false;
  if(kind==='codex'){
    try{
      hasDatabase=await auditDatabase(root,user,wsl,(seq,key,time,signal)=>{
        if(++commands>250000){partial('Command limit reached');return;}
        const date=day(time);
        if(!date||typeof key!=='string'||key.length>160)return;
        const status=seen.get(seq);
        evidence(key,date,signal,status,uses.has(status)||times.get(key)?.some(t=>Math.abs(t-time)<10000));
      });
      if(!hasDatabase)notes.push('No local command database');
      else notes.push(commands.toLocaleString('en-US')+' database commands');
    }catch{partial('Command database unavailable');}
  }
  if(folderError) {
    if(hasDatabase)partial(folderError);
    else result.status=folderError;
  }else if(!result.sessions.length&&result.status==='Connected')result.status='No readable sessions';
  return result;
}

function totals(sessions,events) {
  const ids=new Set(),services=new Set();
  let first='',last='',firstService='',lastService='',commands=0,compressed=0,candidates=0,pending=0;
  for(const {date,key,command,candidate,pending:unread,compressed:zst} of sessions){
    ids.add(key);
    if(date&&(!first||date<first))first=date;
    if(date>last)last=date;
    if(command)commands++;
    if(candidate)candidates++;
    if(unread)pending++;
    if(zst)compressed++;
  }
  for(const {date,identity} of events){
    services.add(identity);
    if(date&&(!firstService||date<firstService))firstService=date;
    if(date>lastService)lastService=date;
  }
  return {first,last,firstService,lastService,records:ids.size,commands,compressed,pending,candidates,
    services:services.size,events:events.length};
}
function issues(row){
  const flags=[];
  if(row.pending)flags.push(row.pending+' pending');
  if(row.candidates)flags.push(row.candidates+(row.candidates===1?' unmatched signal':' unmatched signals'));
  if(!row.records)flags.push(row.events?'Indexed history only':'No dated sessions');
  else if(!row.events&&!flags.length)flags.push('No service uses indexed');
  return flags.join(' · ');
}

// Counts use a distinct raw session ID, even when both JSONL and SQLite
// describe it. A single thread can have activity in several months.
export async function coverage(catalog,tracker){
  const configured=catalog.read().sources.filter(s=>['codex','claude','agy'].includes(s.kind));
  const positions=tracker.db.prepare("SELECT json_extract(data,'$.offset') AS offset,json_extract(data,'$.modified') AS modified,"+
    "json_extract(data,'$.id') AS id,json_extract(data,'$.issue') AS issue FROM positions WHERE id=?");
  const history=tracker.getRuns().map(r=>({...r,date:day(r.time)}));
  const reports=await Promise.all(configured.map(source=>inspect(source,positions,
    history.filter(r=>(r.connector||r.source)===source.label))));
  const sources=reports.map(({label,status,notes,sessions,events,omitted=0})=>{
    const row=totals(sessions,events);
    if(row.compressed)notes.push(row.compressed+' compressed');
    if(row.pending)notes.push(row.pending+' pending');
    if(row.candidates)notes.push(row.candidates+(row.candidates===1?' unmatched signal':' unmatched signals'));
    return {label,status,omitted,note:notes.join(' · '),...row};
  });
  const sessions=reports.flatMap(({sessions},index)=>sessions.map(r=>({...r,key:index+'/'+r.key})));
  const events=history.filter(r=>uses.has(r.status));
  const total=totals(sessions,events);
  const months=[];
  const now=day(Date.now());
  const start=[total.first,total.firstService].filter(Boolean).sort()[0]||now;
  const end=[total.last,total.lastService,now].sort().at(-1).slice(0,7);
  for(const report of [{label:'All sources',sessions,events},...reports]){
    const raw=Object.groupBy(report.sessions,r=>r.date.slice(0,7));
    const indexed=Object.groupBy(report.events,r=>r.date.slice(0,7));
    for(let year=+start.slice(0,4);year<=+end.slice(0,4);year++){
      for(let m=1;m<=12;m++){
        const month=year+'-'+String(m).padStart(2,'0');
        if(month>end)break;
        const row=totals(raw[month]||[],indexed[month]||[]);
        months.push({...row,month,source:report.label,gap:issues(row)});
      }
    }
  }
  const summary=total.records.toLocaleString('en-US')+' sessions · '+total.services+' services · '+total.events+
    ' indexed uses · '+total.pending+' pending · '+total.candidates+(total.candidates===1?' unmatched launch signal':' unmatched launch signals');
  const steps=tracker.db.prepare('SELECT data FROM workflow_steps').all().map(row=>JSON.parse(row.data));
  const schedules=JSON.parse(tracker.db.prepare("SELECT data FROM workflow_meta WHERE id='schedules'").get()?.data||'{}');
  const cards=serviceView(history);
  const library={services:total.services,workflows:workflowCards(steps,history,schedules.items).length,
    scripts:cards.filter(c=>['artifact','script'].includes(c.status)).length,attempts:cards.filter(c=>c.status==='attempt').length};
  return {...total,summary,sources,months,library,signals:groupSignals(reports)};
}
