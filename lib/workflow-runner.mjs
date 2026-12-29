// Manual and recovered launches both require the fingerprint that was
// displayed for review. Only an explicit scheduling action pins a daily plan.
import {createHash,randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {lstatSync,readFileSync,realpathSync} from 'node:fs';
import {homedir} from 'node:os';
import {basename,dirname,join,delimiter,isAbsolute,resolve,normalize} from 'node:path';
import {once} from 'node:events';
import {recover,checkSequence,verifySequence,executeSequence} from './workflow-recovery.mjs';

const timeout=25*60*1000;
const stale=timeout+2*60*1000;
const validId=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id);
const validHash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const validTime=s=>typeof s==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s);
const localDate=t=>{
  if(!t)return '';
  return new Date(t-new Date(t).getTimezoneOffset()*60000).toISOString().slice(0,16).replace('T',' ');
};
const pythonFlags=['-I','-B','-X','utf8'];
const changed='The entry script or interpreter changed. Review the file and set up the run again.';

function localFile(file,script=false,folder=false){
  if(typeof file!=='string'||file.length>1024||!isAbsolute(file)||/^[\\/]{2}|[\x00-\x1f"\u202a-\u202e\u2066-\u2069]/.test(file)||
     (process.platform==='win32'&&(!/^[a-z]:[\\/]/i.test(file)||file.slice(2).includes(':')))||
     file.split(/[\\/]/).some(s=>/[ .]$/.test(s)||/^(?:aux|con|prn|nul|com\d|lpt\d)(?:\.|$)/i.test(s)))
    throw Error('Choose an absolute local file path.');
  file=normalize(file);
  if(script&&!/\.(?:py|[cm]?js)$/i.test(file))throw Error('Choose a Python or JavaScript entry file.');
  const components=[];
  for(let f=file;dirname(f)!==f;f=dirname(f))components.push(f);
  for(const f of components.reverse()){
    const stat=lstatSync(f);
    if(stat.isSymbolicLink()||(f===file&&!folder?!stat.isFile():!stat.isDirectory()))throw Error('Choose a regular file without links.');
    if(script&&f===file&&(stat.nlink!==1||!stat.size||stat.size>8*1024*1024))throw Error('Choose a nonempty, unlinked entry script up to 8 MB.');
  }
  return realpathSync.native(file);
}

function python(){
  const win=process.platform==='win32';
  const candidates=[join(homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','python','python.exe')];
  for(const entry of (process.env.PATH||'').split(delimiter)){
    if(!isAbsolute(entry)||/\\WindowsApps(?:\\|$)/i.test(entry))continue;
    for(const name of win?['python.exe','python3.exe']:['python3','python'])candidates.push(join(entry,name));
  }
  for(const candidate of candidates)try{return localFile(candidate);}catch{}
  throw Error('Python is unavailable. Install Python 3 or choose a JavaScript file.');
}

export function prepareRunner(script){
  const path=localFile(script,true);
  const py=/\.py$/i.test(path);
  const interpreter=py?python():localFile(process.execPath);
  const directory=dirname(path);
  const fingerprint=createHash('sha256').update(JSON.stringify([path,interpreter,directory,py?pythonFlags:[]]))
    .update(readFileSync(path)).digest('hex');
  return {script:path,directory,interpreter,fingerprint,schedule:'',next:'',timerEnabled:false};
}

function verified(config){
  let current;
  try{current=prepareRunner(config.script);}catch{throw Error('The script or interpreter is unavailable. Check the path and set up the run again.');}
  if(current.fingerprint!==config.fingerprint||current.interpreter!==config.interpreter||current.directory!==config.directory)
    throw Error(changed);
  return current;
}

function inspectLocal(s){
  if(process.platform!=='win32')return {problem:'This workflow requires Windows.'};
  try{
    const cwd=localFile(s.directory,false,true);
    if(resolve(cwd,s.target).toLowerCase()!==s.script.toLowerCase())throw Error();
    const path=localFile(s.script,true);
    const py=/\.py$/i.test(path);
    // Versioned WindowsApps paths disappear when the desktop app updates.
    // Only the matching per-user Codex runtime is a substitute, never a
    // different project's Python. The review shows the actual executable.
    const retired=py&&/^[a-z]:\\Program Files\\WindowsApps\\OpenAI\.CodexPrimaryRuntime\.[\w.-]+\\dependencies\\python\\python\.exe$/i.test(normalize(s.runtime));
    let interpreter,substitute=false;
    try{
      interpreter=localFile(isAbsolute(s.runtime)?s.runtime:
        /[\\/]/.test(s.runtime)?resolve(cwd,s.runtime):py?python():process.execPath);
    }catch(error){
      if(!retired)throw error;
      interpreter=localFile(join(homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','python','python.exe'));
      substitute=true;
    }
    if(!(py?/^python(?:3(?:\.\d+)?)?\.exe$/i:/^node\.exe$/i).test(basename(interpreter)))throw Error();
    return {interpreter,hash:createHash('sha256').update(readFileSync(path)).digest('hex'),problem:'',substitute};
  }catch{return {problem:'A recorded Windows script, working folder or interpreter is missing or inaccessible.'};}
}

export async function recoverRunners(db,cards){
  await recover(db,cards,inspectLocal);
}

function proposals(data){
  if(!data)return [];
  // Only the chosen version may be pinned. Never copy other proposals into
  // a saved configuration or allow a timer to follow a later scan.
  const {older=[],...latest}=JSON.parse(data);
  return [latest,...older];
}

function get(db,id,fingerprint,action){
  const saved=db.prepare('SELECT data FROM workflow_runners WHERE id=?').get(id);
  if(saved){
    const config=JSON.parse(saved.data);
    // A one-off run can explicitly choose other reviewed steps. A timer
    // edit, timer trigger or unlink must address the exact saved plan.
    if(action!=='run'||config.fingerprint===fingerprint)return config;
  }
  if(action==='daily'||action==='unlink')return null;
  const row=db.prepare('SELECT data FROM workflow_recovery WHERE id=?').get(id);
  const versions=proposals(row?.data);
  const c=fingerprint?versions.find(v=>v.fingerprint===fingerprint):versions[0];
  return c?.recovered?c:null;
}
const save=(db,id,c)=>db.prepare('INSERT OR REPLACE INTO workflow_runners VALUES(?,?)').run(id,JSON.stringify(c));
function reap(db){
  db.prepare("UPDATE workflow_runs SET finished=?,state='failed',message='Run interrupted. No completion was recorded.' WHERE finished IS NULL AND started<?")
    .run(Date.now(),Date.now()-stale);
}
function checkCurrent(db,id,fingerprint,action){
  const c=get(db,id,fingerprint,action);
  if(!c||!validHash(fingerprint)||c.fingerprint!==fingerprint)throw Error('The selected runner changed. Refresh the board and review it again.');
  return c;
}
function idle(db,id){
  if(db.prepare('SELECT 1 FROM workflow_runs WHERE id=? AND finished IS NULL').get(id))throw Error('A run is already in progress.');
}

// Timers are an OS resource. Recheck their status on Scan, never on a
// read-only status call, and never reconstruct permissions from a task name.
export async function syncTimers(db,exe,list){
  const rows=db.prepare("SELECT id,data FROM workflow_runners WHERE json_extract(data,'$.schedule')<>''").all();
  if(!rows.length)return;
  let timers;
  try{timers=await (list||(await import('./workflow-timer.mjs')).workflowTimers)(exe);}catch{}
  for(const {id,data} of rows){
    const c=JSON.parse(data);
    const task=timers?.find(t=>t.id===id&&t.fingerprint===c.fingerprint);
    c.timerIssue=!timers?'Could not check Windows Task Scheduler.':!task?'Daily task missing or changed. Review the schedule.':
      !task.enabled?'Daily task is disabled in Windows.':'';
    if(timers){
      c.timerEnabled=!!task?.enabled;
      c.next=task?.enabled?task.next||'':'';
      if(validTime(task?.time))c.schedule=task.time;
    }
    db.prepare('UPDATE workflow_runners SET data=? WHERE id=? AND data=?').run(JSON.stringify(c),id,data);
  }
}

function finish(db,token,ok,message){
  db.prepare("UPDATE workflow_runs SET finished=?,state=?,message=? WHERE token=? AND finished IS NULL")
    .run(Date.now(),ok?'completed':'failed',message,token);
}

// Only an explicit, short, single-line result is retained. Never copy stdout
// dumps, tracebacks, commands or environment variables to the local history.
export function resultLine(text){
  const marker='SERVICE_BOARD_RESULT ';
  const line=text.split(/\r?\n/).findLast(s=>s.startsWith(marker))?.slice(marker.length).trim();
  if(!line||line.length>280||/[\0-\x1f\u202a-\u202e\u2066-\u2069]|https?:|[\\/]|password|secret|token|bearer|auth[_ -]?key|api[_ -]?key|credential|[a-z0-9_-]{40}/i.test(line))return '';
  return line;
}

function environment(){
  const env={};
  for(const key of ['SystemRoot','WINDIR','TEMP','TMP','PATH','PATHEXT','USERPROFILE','HOME','LOCALAPPDATA',
    'APPDATA','ProgramFiles','ProgramData','LANG','LC_ALL','TZ'])if(process.env[key])env[key]=process.env[key];
  return env;
}

async function executeLocal({interpreter,directory},args,timeoutMs){
  const child=spawn(interpreter,args,{cwd:directory,stdio:['ignore','pipe','ignore'],env:environment(),shell:false,windowsHide:true});
  let tail='',expired=false;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data',data=>{tail=(tail+data).slice(-4096);});
  const timer=setTimeout(()=>{expired=true;child.kill();},timeoutMs);
  let code;
  try{[code]=await once(child,'close');}catch{throw Error('Could not launch the selected interpreter.');}
  finally{clearTimeout(timer);}
  if(expired)return {ok:false,message:'Run exceeded the 25 minute limit.'};
  return {ok:code===0,message:resultLine(tail)||(code===0?'Script finished successfully.':
    code==null?'The script was interrupted.':'Script exited with code '+code+'.')};
}

async function execute(config){
  if(config.recovered){
    // Validate the entire sequence before the first write, then validate
    // each entry again immediately before use. Never run a shell string.
    await verifySequence(config,inspectLocal);
    return executeSequence(config,async(s,{timeoutMs})=>{
      const current=inspectLocal(s);
      if(current.hash!==s.hash||current.interpreter!==s.interpreter)return {ok:false,message:changed};
      return executeLocal(s,[...s.prefix,s.target,...s.args],timeoutMs);
    },timeout);
  }
  const entry=verified(config);
  return executeLocal(entry,/\.py$/i.test(entry.script)?[...pythonFlags,entry.script]:[entry.script],timeout);
}

export async function work(db,token){
  if(!validHash(token))throw Error('Invalid run identifier.');
  const job=db.prepare("UPDATE workflow_runs SET state='running',message='Running…' WHERE token=? AND state='queued' AND finished IS NULL RETURNING *").get(token);
  if(!job)throw Error('This run has already been claimed or expired.');
  let result;
  try{
    const c=checkCurrent(db,job.id,job.fingerprint,job.trigger);
    if(job.trigger==='daily'&&(!c.schedule||!c.timerEnabled))throw Error('The daily schedule is no longer enabled.');
    result=await execute(c);
  }catch(e){result={ok:false,message:e.message};}
  finish(db,token,result.ok,result.message);
  return result;
}

export async function controlRunner(db,request,{app,stateDir,lookup,timer,background}){
  const {action,id,fingerprint,script,time}=request||{};
  if(!validId(id))throw Error('Select a workflow.');
  const exe=join(app,'Service Board.exe');
  if(action==='configure'&&lookup(id)?.workflow?.kind!=='once')throw Error('Choose an agent workflow. External schedules stay read-only.');
  const token=randomBytes(32).toString('hex');
  let message='';
  // Avoid holding a SQLite write lock across the Ubuntu preflight.
  if(action==='run'||(action==='schedule'&&time)){
    const current=checkCurrent(db,id,fingerprint,action);
    if(current.recovered)await verifySequence(current,inspectLocal);
  }
  db.exec('BEGIN IMMEDIATE');
  try{
    reap(db);
    idle(db,id);
    const c=action==='configure'?get(db,id):checkCurrent(db,id,fingerprint,action);
    if(action==='configure'||action==='unlink'){
      if(c?.schedule)throw Error('Remove the daily schedule before changing this script.');
      if(action==='configure')save(db,id,prepareRunner(script));
      else db.prepare('DELETE FROM workflow_runners WHERE id=?').run(id);
      message=action==='configure'?'Script connected.':'Script unlinked.';
    }else if(action==='schedule'){
      if(time!==''&&!validTime(time))throw Error('Use a 24-hour time such as 09:00.');
      if(time&&!c.recovered)verified(c);
      if(!timer&&resolve(stateDir)!==resolve(app,'.local'))throw Error('Daily schedules require the default local board folder.');
      const set=timer||(await import('./workflow-timer.mjs')).setWorkflowTimer;
      const result=await set({id,fingerprint,exe,time});
      if(c.recovered&&!time)db.prepare('DELETE FROM workflow_runners WHERE id=?').run(id);
      else save(db,id,{...c,schedule:time,timerEnabled:!!time,next:time?result.next||'':'',timerIssue:''});
      message=time?'Scheduled daily at '+time+' local time.':'Daily schedule removed.';
    }else if(action==='run'||action==='daily'){
      if(action==='daily'&&(!c.schedule||!c.timerEnabled))throw Error('This daily schedule is disabled.');
      if(action==='run'&&!c.recovered)verified(c);
      db.prepare("INSERT INTO workflow_runs VALUES(?,?,?,?,?,NULL,'queued','Starting…')").run(token,id,fingerprint,action,Date.now());
    }else throw Error('Unknown workflow action.');
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  if(message)return {ok:true,message};
  if(action==='daily')return work(db,token);
  try{
    if(background)await background(token);
    else{
      const child=spawn(process.execPath,[join(app,'board.mjs'),'workflow-worker',token],
        {cwd:app,env:{...environment(),SERVICE_BOARD_HOME:resolve(stateDir)},detached:true,windowsHide:true,stdio:'ignore'});
      await once(child,'spawn');
      child.unref();
    }
  }catch{
    finish(db,token,false,'Could not start the workflow worker.');
    throw Error('Could not start the workflow worker.');
  }
  return {ok:true,message:'Workflow started.'};
}

function runnerView(c,last){
  let problem='';
  try{
    if(c.recovered)checkSequence(c);else verified(c);
  }catch(e){problem=e.message;}
  const {steps,version,files,...review}=c;
  return {...review,problem:problem||c.timerIssue||'',last:localDate(last?.started),state:last?.state||'',message:last?.message||''};
}

export function addRunnerDetails(db,cards){
  const configs=new Map(db.prepare('SELECT id,data FROM workflow_runners').all().map(row=>[row.id,JSON.parse(row.data)]));
  const recovered=new Map(db.prepare('SELECT id,data FROM workflow_recovery').all().map(row=>[row.id,proposals(row.data)]));
  const jobs=Map.groupBy(db.prepare('SELECT id,started,state,trigger,message,fingerprint FROM workflow_runs ORDER BY started DESC,rowid DESC').all(),j=>j.id);
  for(const card of cards){
    const versions=recovered.get(card.id)||[],proposal=versions[0];
    const c=configs.get(card.id)||(proposal?.recovered?proposal:null),history=jobs.get(card.id)||[];
    if(!c&&proposal?.issue)card.workflow.recoveryIssue=proposal.issue;
    if(!c&&!history.length&&!versions.length)continue;
    const wf=card.workflow;
    const newest=history[0];
    const latest=new Map();
    for(const job of history){
      if(['running','queued'].includes(job.state)){
        job.state=job.started<Date.now()-stale?'failed':'running';
        if(job.state==='failed')job.message='No completion was recorded.';
      }
      if(!latest.has(job.fingerprint))latest.set(job.fingerprint,job);
      if(job.state==='running')wf.busy=true;
      const at=localDate(job.started);
      card.uses.push({at,time:job.started,status:'workflow',source:'Service Board',location:card.location,fingerprint:job.fingerprint,
        why:(job.trigger==='daily'?'Daily':'Manual')+' · '+job.state+' · '+job.message,ref:'Local workflow run'});
      if(job.state==='completed'&&at>wf.lastSuccess)wf.lastSuccess=at;
    }
    if(newest&&newest.started>=card.recent){
      wf.state=newest.state;
      card.uses.sort((a,b)=>b.time-a.time);
      card.last=card.uses[0].at;card.recent=newest.started;card.why=card.uses[0].why;
    }else if(newest)card.uses.sort((a,b)=>b.time-a.time);
    if(newest){
      card.count=card.uses.length;
      card.evidence.push({source:'Service Board',ref:'Local workflow run',clue:newest.state});
    }
    wf.versions=versions.filter(v=>v.version).map(v=>{
      const {at,source,times,refs}=v.version;
      const runner=v.recovered?runnerView(v,latest.get(v.fingerprint)):null;
      return {at,source,times,refs,scripts:v.files?.scripts,outputs:v.files?.outputs,runner,issue:v.issue||runner?.problem||''};
    });
    if(!c)continue;
    wf.runner=runnerView(c,latest.get(c.fingerprint));
    card.tags+=' '+basename(c.script)+' '+(c.schedule?'daily scheduled':'');
    if(c.schedule)wf.schedule='Daily at '+c.schedule+' · Service Board'+(c.timerEnabled?'':' · Inactive');
  }
  return cards.sort((a,b)=>b.recent-a.recent||a.name.localeCompare(b.name));
}
