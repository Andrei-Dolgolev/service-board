// Read scheduler definitions independently from history. Never execute a discovered
// command or infer success/recurrence from the presence of a script.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, open, opendir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, isAbsolute, posix, win32 } from 'node:path';
import { promisify } from 'node:util';
import { assertDirectory } from './sources.mjs';

const windows='Windows Task Scheduler', cron='Ubuntu cron', systemd='Ubuntu systemd', codex='Codex automations';
const sensitive=/password|passwd|secret|credential|bearer|cookie|(?:api|access|private|auth)[_ -]?key|token|authorization|\.env\b|id_rsa|id_ed25519|gh[pousr]_|github_pat_|\bsk-|[a-z0-9]{36,}|[a-f0-9]{24,}/i;
const label=text=>typeof text==='string' && !sensitive.test(text) &&
  /^[\p{L}\p{N}][\p{L}\p{N} ._()\-–—·]{0,129}$/u.test(text)?text.trim():'';
const stamp=n=>Number.isSafeInteger(n)&&n>=946684800000&&n<4102444800000?n:0;
const key=(...parts)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,32);
const paths=file=>file.startsWith('/')?posix:win32;
function local(file,dir=''){
  if(typeof file!=='string'||!file||file.length>500||/^[\\/]{2}|^\\|^~|^-|[. ]$/.test(file)||
     sensitive.test(file)||!/^([a-z]:[\\/])?[\p{L}\p{N}._() \\/-]+$/iu.test(file)||
     file.split(/[\\/]/).some(s=>s==='..'||/^(?:\.ssh|\.aws|\.gnupg)$/i.test(s)))return '';
  if(!/^(?:[a-z]:[\\/]|\/)/i.test(file)){
    if(!dir)return '';
    file=paths(dir).join(dir,file);
  }
  if(file.startsWith('/')&&file.includes('\\'))return '';
  return paths(file).normalize(file);
}
function item(scheduler,identity,name,schedule,script='',location=''){
  return {id:key(scheduler,identity),name:label(name)||label(script.split(/[\\/]/).at(-1))||'Scheduled task',
    scheduler,state:'Unknown',schedule,script,location:location||(script?paths(script).dirname(script):''),
    last:0,next:0,outcome:'Unknown',missed:0};
}

// Inspect only a known executable's entry point. Do not retain trailing options,
// command strings, environment assignments, credentials or quoted shell code.
const scriptExt=/\.(?:pyw?|[cm]?js|ts|sh|ps1|cmd|bat|vbs|rb|pl|php)$/i;
const runners=/^(?:pythonw?(?:3(?:\.\d+)?)?|py|node(?:js)?|bun|deno|uv|ruby|perl|php|powershell|pwsh|cmd|cscript|wscript|bash|sh|zsh|wsl)$/i;
const binary=s=>s.split(/[\\/]/).at(-1).replace(/\.exe$/i,'').toLowerCase();
function entry(command,dir='',program='',home='',depth=0){
  if(typeof command!=='string'||command.length>8192||depth>3)return '';
  const words=(command.match(/"[^"]*"|'[^']*'|[^\s'"]+/g)||[]).map(w=>/^['"]/.test(w)?w.slice(1,-1):w);
  if(!program){
    if(words[0]==='cd'&&words[2]==='&&'){
      dir=local(words[1],dir);
      words.splice(0,3);
    }
    if(words[0]==='exec'||words[0]==='env'||words[0]==='/usr/bin/env')words.shift();
    while(/^\w+=/.test(words[0]))words.shift();
    program=words.shift()||'';
  }
  const exe=binary(program);
  if(exe==='wsl'){
    dir='';
    while(words.length){
      const option=words[0].toLowerCase();
      if(['--','-e','--exec'].includes(option)){ words.shift();break; }
      if(!['--cd','-d','--distribution','-u','--user'].includes(option))break;
      const value=words.splice(0,2)[1];
      if(option==='--cd')dir=local(value);
      if(['-d','--distribution'].includes(option)&&value!=='Ubuntu')return '';
    }
    return entry(words.map(w=>w.includes(' ')?'"'+w+'"':w).join(' '),dir,'','',depth+1);
  }
  if(/^(?:bash|sh|zsh)$/.test(exe)&&/^-[a-z]*c$/.test(words[0]))
    return entry(words[1],dir,'',home,depth+1);
  if(exe==='uv'&&words[0]==='run')return entry(words.slice(1).join(' '),dir,'',home,depth+1);
  let target=program;
  if(runners.test(exe)){
    if(/^(?:powershell|pwsh)$/.test(exe)){
      const file=words.findIndex(w=>/^-f(?:ile)?$/i.test(w));
      if(file<0||words.slice(0,file).some(w=>/^-+(?:e|c)/i.test(w)&&!/^-(?:executionpolicy|ep)$/i.test(w)))return '';
      words.splice(0,file+1);
    }
    while(/^(?:-3|-I|-u|-B|-NoProfile|\/c|\/d|run|--no-warnings)$/i.test(words[0]))words.shift();
    target=words[0];
    if(!scriptExt.test(target))return '';
  }
  if(home&&target.startsWith('~/'))target=home+target.slice(1);
  if(!scriptExt.test(target)&&!/^\/(?:home|mnt)\/|^\.\//.test(target))return '';
  return local(target,dir);
}

function trigger(t){
  const every=/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(t.repeat);
  if(every){
    const parts=every.slice(1).map((n,i)=>n?Number(n)+['d','h','m','s'][i]:'').filter(Boolean);
    if(parts.length)return 'Every '+parts.join(' ');
  }
  const time=/T(\d\d:\d\d)/.exec(t.start)?.[1];
  const kind=String(t.type).replace(/^MSFT_Task|Trigger$/g,'');
  const n=kind==='Weekly'?t.weeks:kind==='Daily'?t.days:0;
  const frequency=Number(n)>1?'Every '+Number(n)+(kind==='Weekly'?' weeks':' days'):
    ({Time:'Once',Logon:'At sign-in',Boot:'At startup',Daily:'Daily',Weekly:'Weekly',Monthly:'Monthly',
      MonthlyDOW:'Monthly',Idle:'When idle',Event:'On event'})[kind]||'Trigger';
  const weekdays=kind==='Weekly'&&t.weekdays?['Sun','Mon','Tue','Wed','Thu','Fri','Sat']
    .filter((_,i)=>t.weekdays&(1<<i)).join(', '):'';
  return frequency+(weekdays?' · '+weekdays:'')+(time&&['Daily','Weekly','Monthly','MonthlyDOW','Time'].includes(kind)?' at '+time:'');
}
export function windowsSchedules(tasks){
  const items=[];
  for(const t of tasks){
    if(/^\\Microsoft\\/i.test(t.path)||/updater|telemetry|(?:edge|google|chrome|adobe)update|one.?drive|adobeacrobat/i.test(t.name))continue;
    for(const [index,a] of (t.actions||[]).entries()){
      const executable=(a.exe||'').replace(/^"|"$/g,'');
      if(!runners.test(binary(executable))&&!scriptExt.test(executable))continue;
      const cwd=local(a.cwd);
      const script=entry(a.args||'',cwd,executable);
      const active=(t.triggers||[]).filter(tr=>tr.enabled!==false);
      const schedule=active.map(trigger).slice(0,3).join(' · ')||'No enabled trigger';
      const task=item(windows,[t.path,t.name,index],t.name,schedule,script,script?.startsWith('/')?'':cwd);
      task.state=t.state==='Disabled'?'Disabled':t.state==='Running'?'Running':
        ['Ready','Queued'].includes(t.state)?'Enabled':'Unknown';
      task.last=stamp(t.last);
      if(Number.isSafeInteger(t.missed)&&t.missed>0)task.missed=t.missed;
      task.next=task.state==='Disabled'?0:stamp(t.next);
      if(task.last&&task.state!=='Running'&&Number.isInteger(t.result)){
        const code=t.result>>>0;
        if(code===0xc000013a||code===0x41306)task.outcome='Interrupted';
        else if(code<0x41300||code>0x413ff)task.outcome=code===0?'Succeeded':'Failed';
      }
      items.push(task);
    }
  }
  return items;
}

const winQuery=String.raw`
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
function Epoch($v){if ($v -is [DateTime]) {([DateTimeOffset]$v).ToUnixTimeMilliseconds()} else {0}}
$rows = foreach ($task in Get-ScheduledTask) {
  if ($task.TaskPath -like '\Microsoft\*') {continue}
  $actions=@(foreach($a in $task.Actions) {
    if ($a.Execute -match '(?i)(?:^|[\\/])(?:pythonw?[\d.]*|py|node(?:js)?|bun|deno|uv|ruby|perl|php|powershell|pwsh|cmd|cscript|wscript|bash|sh|zsh|wsl)(?:\.exe)?"?$|\.(?:pyw?|[cm]?js|ts|sh|ps1|cmd|bat|vbs|rb|pl|php)"?$'){
      @{exe=$a.Execute;args=$a.Arguments;cwd=$a.WorkingDirectory}
    }
  })
  if(!$actions.Count){continue}
  $info=try {Get-ScheduledTaskInfo -InputObject $task} catch {$null}
  $triggers=@(foreach($tr in $task.Triggers) {
    @{type=$tr.CimClass.CimClassName; repeat=$tr.Repetition.Interval; start=$tr.StartBoundary; weeks=$tr.WeeksInterval;
      days=$tr.DaysInterval; weekdays=$tr.DaysOfWeek; enabled=$tr.Enabled}
  })
  @{name=$task.TaskName;path=$task.TaskPath;state=[string]$task.State;actions=$actions;triggers=$triggers;
    last=(Epoch $info.LastRunTime);next=(Epoch $info.NextRunTime);result=$info.LastTaskResult;missed=$info.NumberOfMissedRuns}
}
ConvertTo-Json -InputObject @($rows) -Depth 5 -Compress
`;

const cronSpec=/^(?:@(?:reboot|yearly|annually|monthly|weekly|daily|midnight|hourly)|(?:(?:[\d*,\/-]|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|mon|tue|wed|thu|fri|sat|sun)+[ \t]+){4}(?:[\d*,\/-]|mon|tue|wed|thu|fri|sat|sun)+)\s+/i;
export function cronSchedules(text,home){
  const items=[],duplicates=new Map();
  for(const raw of text.split(/\r?\n/)){
    const line=raw.trim(),spec=cronSpec.exec(line)?.[0];
    if(!spec||line.length>8192)continue;
    const command=line.slice(spec.length),script=entry(command,local(home),'',local(home));
    const name=script?paths(script).basename(script):'Cron job';
    const schedule=spec.trim().replace(/\s+/g,' ');
    const signature=key(schedule,script||name);
    const index=duplicates.get(signature)||0;
    duplicates.set(signature,index+1);
    const row=item(cron,[signature,index],name,schedule,script);
    row.state='Enabled';
    items.push(row);
  }
  return items;
}

// Only static queries. The user's crontab, service files and timer names never
// become subprocess arguments. An offline user bus still permits local definitions.
const ubuntuQuery=String.raw`
import json, os, re, subprocess
from pathlib import Path
home=Path.home()
out=dict(home=str(home), cron=None, timers={}, online=False, files=False)
def inspect(args):
    return subprocess.run(args,capture_output=True,timeout=3,text=True,errors='replace',env={'LC_ALL':'C','PATH':'/usr/bin:/bin',
        'XDG_RUNTIME_DIR':'/run/user/'+str(os.getuid())})
try:
    cr=inspect(['/usr/bin/crontab','-l'])
    if not cr.returncode: out['cron']=cr.stdout
    elif 'no crontab for' in cr.stderr: out['cron']=''
except (OSError,subprocess.TimeoutExpired): pass
try:
    timers=inspect(['/usr/bin/systemctl','--user','list-timers','--all','--output=json','--no-pager'])
    if not timers.returncode:
        for t in json.loads(timers.stdout):
            name=t.get('unit','')
            if name.endswith('.timer'): out['timers'][name]=dict(last=t.get('last'),next=t.get('next'))
        out['online']=True
except (ValueError,OSError,subprocess.TimeoutExpired): pass
directory=home/'.config/systemd/user'
def settings(file,keys):
    result={}
    if not file.is_symlink() and file.is_file() and file.stat().st_size<=65536:
        for line in file.read_text(errors='replace').splitlines():
            k,sep,v=line.strip().partition('=')
            if sep and k.strip() in keys: result[k.strip()]=v.strip()
    return result
try:
    if directory.resolve()==directory and directory.is_dir():
        out['files']=True
        for file in directory.glob('*.timer'):
            if len(out['timers'])>=512: break
            trigger=settings(file,('OnCalendar','OnUnitActiveSec','OnBootSec','OnActiveSec','Unit'))
            if not trigger: continue
            service=trigger.pop('Unit',file.stem+'.service')
            if re.fullmatch(r'[\w.-]+\.service',service):
                trigger.update(settings(directory/service,('ExecStart','WorkingDirectory')))
            out['timers'].setdefault(file.name,{}).update(trigger)
except OSError: pass
print(json.dumps(out))
`;

export function timerSchedules(timers){
  const items=[];
  for(const [name,t] of Object.entries(timers)){
    if(!name.endsWith('.timer')||/updater?|telemetry|man-db|apt-daily|packagekit|systemd-/i.test(name))continue;
    const dir=local(t.WorkingDirectory),script=entry(t.ExecStart||'',dir);
    const interval=t.OnUnitActiveSec||t.OnBootSec||t.OnActiveSec;
    const schedule=/^[\w*.,:\/ -]{1,80}$/.test(t.OnCalendar||'')&&!sensitive.test(t.OnCalendar)?t.OnCalendar:
      /^[0-9.smhdw ]{1,32}$/.test(interval||'')?(t.OnUnitActiveSec?'Every ':t.OnBootSec?'After boot + ':'After activation + ')+interval:'User timer';
    const timer=item(systemd,name,name.slice(0,-6),schedule,script,dir);
    // list-timers reports timestamps in microseconds, including UINT64_MAX when unset.
    timer.last=stamp(Math.floor(t.last/1000));
    timer.next=stamp(Math.floor(t.next/1000));
    if(timer.next)timer.state='Enabled';
    items.push(timer);
  }
  return items;
}

// Local Codex files: accept simple top-level metadata only. In particular,
// lines inside a multiline prompt must never become names or schedules.
export function codexSchedule(text,folder){
  const fields={};
  let block='';
  for(const line of text.replace(/^\uFEFF/,'').split(/\r?\n/)){
    if(block){
      if(line.trim().endsWith(block)&&!line.trim().endsWith('\\'+block))block='';
      continue;
    }
    if(/^\s*\[/.test(line))break;
    const m=/^\s*([\w-]+)\s*=\s*(.*)$/.exec(line);
    if(!m)continue;
    const [,k,v]=m;
    if(/^("""|''')/.test(v)){
      if(!v.slice(3).trim().endsWith(v.slice(0,3)))block=v.slice(0,3);
      continue;
    }
    if(!['name','rrule','status','cwds'].includes(k))continue;
    try {fields[k]=v.startsWith("'")&&v.endsWith("'")?v.slice(1,-1):JSON.parse(v);} catch {}
  }
  const rule=fields.rrule;
  if(typeof rule!=='string'||rule.length>250||!/(?:^|:|;)FREQ=(MINUTELY|HOURLY|DAILY|WEEKLY|MONTHLY|YEARLY)(?:;|$)/i.test(rule))return;
  const frequency=rule.match(/(?:^|:|;)FREQ=(MINUTELY|HOURLY|DAILY|WEEKLY|MONTHLY|YEARLY)(?:;|$)/i)[1].toLowerCase();
  const interval=rule.match(/;INTERVAL=(\d{1,5})(?:;|$)/i)?.[1];
  const hour=rule.match(/;BYHOUR=(\d\d?)(?:;|$)/i)?.[1];
  const minute=rule.match(/;BYMINUTE=(\d\d?)(?:;|$)/i)?.[1];
  const days=rule.match(/;BYDAY=((?:(?:MO|TU|WE|TH|FR|SA|SU),?)+)(?:;|$)/i)?.[1];
  const base=Number(interval)>1?'Every '+interval+' '+({daily:'day',hourly:'hour',minutely:'minute',weekly:'week',monthly:'month',yearly:'year'})[frequency]+'s':
    frequency[0].toUpperCase()+frequency.slice(1);
  const schedule=base+(days?' '+days:'')+(hour&&minute?' at '+hour.padStart(2,'0')+':'+minute.padStart(2,'0'):'');
  const cwd=Array.isArray(fields.cwds)?local(fields.cwds[0]):'';
  const task=item(codex,folder,label(fields.name)||label(folder)||'Codex automation',schedule,'',cwd);
  task.state=fields.status==='ACTIVE'?'Enabled':fields.status==='PAUSED'?'Paused':fields.status==='DISABLED'?'Disabled':'Unknown';
  return task;
}
async function codexSchedules(root){
  const dir=join(root,'automations');
  if(!isAbsolute(root)||/^[\\/]{2}/.test(root))throw Error('Local directory required');
  try {await assertDirectory(dir);} catch(e){if(e.code==='ENOENT')return result(codex,[],'No local definitions');throw e;}
  const items=[];
  let checked=0,partial=false;
  for await(const entry of await opendir(dir)){
    if(++checked>512){partial=true;break;}
    if(!entry.isDirectory())continue;
    const file=join(dir,entry.name,'automation.toml');
    let handle;
    try{
      const st=await lstat(file);
      if(!st.isFile()||st.size>262144){partial=true;continue;}
      handle=await open(file,'r');
      const now=await handle.stat();
      if(st.ino!==now.ino||st.dev!==now.dev||!now.isFile()){partial=true;continue;}
      const buffer=Buffer.alloc(st.size);
      const {bytesRead}=await handle.read(buffer,0,buffer.length,0);
      const task=codexSchedule(buffer.toString('utf8',0,bytesRead),entry.name);
      if(task)items.push(task);else partial=true;
    }catch(e){if(e.code!=='ENOENT')partial=true;}
    finally{await handle?.close();}
  }
  return result(codex,items,partial?'Some definitions skipped':'Checked');
}

const result=(name,items=[],status='Checked')=>({items,check:{name,status,count:items.length}});
const run=promisify(execFile);
async function query(exe,args,encoding='utf8'){
  const {stdout}=await run(join(process.env.SystemRoot,'System32',exe),args,
    {encoding,timeout:11000,windowsHide:true,maxBuffer:2*1024*1024});
  return stdout.replace(/^\uFEFF/,'');
}
async function windowsTasks(read){
  const output=await read('WindowsPowerShell\\v1.0\\powershell.exe',['-NoProfile','-NonInteractive','-Command',winQuery]);
  return result(windows,windowsSchedules(JSON.parse(output)));
}
async function ubuntuTasks(read){
  const list=await read('wsl.exe',['--list','--running','--quiet'],'utf16le');
  if(!list.split(/\r?\n/).some(s=>s.trim()==='Ubuntu'))
    return [result(cron,[],'Ubuntu not running'),result(systemd,[],'Ubuntu not running')];
  const raw=JSON.parse(await read('wsl.exe',['-d','Ubuntu','--exec','/usr/bin/python3','-I','-B','-c',ubuntuQuery]));
  const tasks=typeof raw.cron==='string'?result(cron,cronSchedules(raw.cron,raw.home)):result(cron,[],'Crontab unavailable');
  const timers=result(systemd,timerSchedules(raw.timers),raw.online?'Checked':raw.files?'Definitions only · user bus offline':'User bus offline');
  return [tasks,timers];
}

export async function discoverSchedules({read=query,platform=process.platform,codexHome=process.env.CODEX_HOME||join(homedir(),'.codex')}={}){
  const unavailable=name=>result(name,[],'Unavailable');
  const parts=await Promise.all([
    codexHome?codexSchedules(codexHome).catch(()=>unavailable(codex)):result(codex,[],'Not connected'),
    ...(platform==='win32'?[
      windowsTasks(read).catch(()=>unavailable(windows)),
      ubuntuTasks(read).catch(()=>[unavailable(cron),unavailable(systemd)])
    ]:[])
  ]);
  return {items:parts.flat().flatMap(r=>r.items),checks:parts.flat().map(r=>r.check)};
}
