#!/usr/bin/env node
import { join, resolve, win32, posix } from 'node:path';
import { homedir } from 'node:os';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openCatalog, merge } from './lib/catalog.mjs';
import { scanSource } from './lib/sources.mjs';
import { projectPath, recall } from './lib/search.mjs';
import { catalogRefs, datasetCards, datasetCounts, datasetQuery, reviewDataset } from './lib/datasets.mjs';
import { scanDatasets, datasetCoverage } from './lib/dataset-index.mjs';
import { activity } from './lib/activity.mjs';
import { snapshot, saveService, labels } from './lib/history.mjs';
import { recallLocal } from './lib/funes.mjs';
import { workflows } from './lib/workflows.mjs';
import { storeSchedules } from './lib/workflow-store.mjs';
import { discoverSchedules } from './lib/schedules.mjs';
import { controlRunner, syncTimers, work, recoverRunners } from './lib/workflow-runner.mjs';
import { historyFiles } from './lib/workflow-recovery.mjs';
import { coverage } from './lib/coverage.mjs';
import { attachSessions } from './lib/session-origin.mjs';

const inventory=process.argv[2]==='inventory';
const [verb='help', ...args] = process.argv.slice(inventory?3:2);
const kind=args[0], cli=fileURLToPath(import.meta.url), app=import.meta.dirname;
const stateDir=process.env.SERVICE_BOARD_HOME || join(app,'.local');
const name={codex:'Codex', claude:'Claude Code', agy:'Antigravity', chatgpt:'ChatGPT files', folder:'Project files'};
const wslPath=/^\\\\(?:wsl\.localhost|wsl\$)\\Ubuntu\\home\\[\w-]+\\(?:\.codex\\sessions|\.claude\\projects|\.gemini\\antigravity(?:-cli|-ide)?\\brain)$/i;
const home=homedir();
const help=[
  'Service Board    Find local services and runs',
  '  board open [--desktop|--cli|--running|--workflows|--datasets|--activity]    Open a specific view',
  '  board find --datasets [WORDS]     Discover local databases, feeds and structured files',
  '  board find --workflows [WORDS]     Discover agent workflows and scheduled scripts',
  '  board find --scheduled             Show scheduler definitions and available run history',
  '  board add codex|claude|agy          Connect local agent tool records',
  '  board add AGENT --root PATH --label LABEL     Connect another local account or WSL root',
  '  board status                        List connected sources and their IDs',
  '  board find WORDS                    Search by tool, purpose or port. Add --year 2026 to limit dates',
  '  board find --path PATH              Restrict to a working folder. Add --exact to skip subfolders',
  '  board find --scripts                Successful scripts and file activity',
  '  board find --agent desktop|cli      Filter by Codex client, or give another source name',
  '  board find --tools|--http|--attempts|--all    Other activity views',
  '  board recall WORDS                  Funes search over local launches, scripts and files',
  '  board lookup WORDS                  Read-only agent search. No scan or raw history',
  '  board mcp                           Serve two read-only tools on standard input and output',
  '  board agent-config [codex|wsl]      Print a local MCP configuration',
  '  board diagnostics [--json]          Inspect command coverage and possible missed launches',
  '  board coverage [--json]             Compare agent records with recovered service history',
  '  board sync                          Recheck connected sources',
  '  board sync --rescan-datasets        Rebuild dataset evidence from connected histories',
  '  board remove ID                     Disconnect a source, keeping its cards',
  '  board inventory status              Inspect the separate legacy workspace list',
  '  board export                        Print the local activity view as JSON',
  '  Use --json with find, status or sync for machine-readable output.',
  '  Cloud ChatGPT projects have no attached local tool log. No repository scan is needed.'
].join('\n');

function opt(k) {
  const pos=args.indexOf('--'+k);
  if (pos<0) return '';
  if (!args[pos+1] || args[pos+1].startsWith('--')) throw Error('Missing --'+k+' value.');
  return args[pos+1];
}
function defaults(k) {
  if (k==='codex') return join(process.env.CODEX_HOME||join(home,'.codex'),'sessions');
  if (k==='claude') return join(process.env.CLAUDE_CONFIG_DIR||join(home,'.claude'),'projects');
  if (k==='agy') return join(home,'.gemini','antigravity-cli','brain');
  if (k==='chatgpt') return join(home,'Documents','ChatGPT');
  throw Error('Specify --root for a folder.');
}
function checkWSL(root) {
  if (!/^\\\\/.test(root)) return;
  if (!wslPath.test(root))
    throw Error('Only local paths or Ubuntu agent folders are supported.');
  const wsl=join(process.env.SystemRoot||'C:\\Windows','System32','wsl.exe');
  const running=execFileSync(wsl,['--list','--running','--quiet'],{windowsHide:true,timeout:6000,stdio:['ignore','pipe','ignore']})
    .toString('utf16le').split(/\r?\n/).some(line=>line.trim()==='Ubuntu');
  if(!running) throw Error('Ubuntu is stopped');
}
function report(source) {
  return [source.id,source.label,source.status||'Not checked',source.root,source.coverage].filter(Boolean).join('  ·  ');
}
function output(db) {
  const query=args.filter(arg=>arg!=='--json').join(' ');
  const view=db.snapshot(verb==='find'?query:'');
  if (args.includes('--json')) return console.log(JSON.stringify(view));
  if (verb==='find') {
    for(const p of view.projects) console.log([p.name,p.purpose,p.url,p.location,p.start,p.matchReason].filter(Boolean).join('\n    '));
  } else {
    console.log(view.projects.length+' projects, '+view.sources.length+' sources');
    for (const src of view.sources) console.log(report(src));
  }
}
async function scan(db,row) {
  let res, status;
  try {
    checkWSL(row.root);
    res=await scanSource(row);
    status='Connected';
  } catch(e) {
    status=e.code==='ENOENT' ? 'Waiting for folder' : e.message==='Ubuntu is stopped' ? 'Ubuntu stopped' :
      ['EACCES','EPERM'].includes(e.code) ? 'Access denied' : 'Unavailable ('+(e.code||'check folder')+')';
  }
  db.change(state=>{
    const current=state.sources.find(s=>s.id===row.id);
    // A disconnect or a newer scan wins while the scanner is reading disk.
    if(!current || current.checked!==row.checked) return;
    current.checked=new Date().toISOString();
    current.status=status;
    if (!res) return;
    const result=merge(state.projects,res.items.map(p=>({...p,state:'found'})));
    state.projects=result.projects;
    Object.assign(current,{cursor:res.cursor, scanned:res.scanned, skipped:res.skipped+result.skipped,
      added:result.added, linked:result.linked, status:res.more?'Catching up':'Connected'});
  });
}
async function sync(db, filter=null) {
  const sources=db.read().sources.filter(row=>!filter||row.id===filter);
  await Promise.all(sources.map(row=>scan(db,row)));
}
async function stdin(){
  const parts=[];
  let total=0;
  for await (const part of process.stdin) {
    if((total+=part.length)>1024*1024) throw Error('Input too long.');
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8').replace(/^\uFEFF/,''));
}
async function recordHook(db) {
  if (!['claude','codex'].includes(kind)) return;
  const {cwd,hook_event_name}=await stdin();
  if (hook_event_name!=='SessionStart' || typeof cwd!=='string' || cwd.length>512 ||
      !/^(?:[a-z]:[\\/]|\/(?:home|Users|work|srv|opt|projects|mnt)\/)/i.test(cwd) ||
      /[\x00-\x1f<>|&$%]|(?:^|[\\/])\.|(?:^|[\\/])(?:node_modules|AppData|Windows|ProgramData)(?:[\\/]|$)/i.test(cwd) ||
      !projectPath(cwd) || projectPath(cwd)===projectPath(home)) return;
  const leaf=(win32.isAbsolute(cwd)&&!posix.isAbsolute(cwd)?win32:posix).basename(cwd);
  db.change(state=>{
    const row=state.sources.find(s=>s.kind===kind && projectPath(s.root)===projectPath(defaults(kind)));
    if (!row) return;
    const item={name:leaf,location:cwd,state:'found',tags:'workspace',
      evidence:[{source:row.label,ref:'SessionStart',clue:'Session working directory'}]};
    state.projects=merge(state.projects,[item]).projects;
  });
}
async function run(db,history) {
  if(!inventory&&verb==='dataset-review'){
    reviewDataset(history,await stdin());
    return console.log(JSON.stringify({ok:true}));
  }
  if(!inventory&&verb==='dataset-counts'){
    const request=await stdin();
    return console.log(JSON.stringify(await datasetCounts(catalogRefs(history),request)));
  }
  if(!inventory&&verb==='dataset-query'){
    const request=await stdin();
    return console.log(JSON.stringify(await datasetQuery(catalogRefs(history),request)));
  }
  if(!inventory&&['workflow','workflow-worker','workflow-daily'].includes(verb)){
    if(verb==='workflow-worker'){
      const result=await work(history.db,args[0]);
      if(!result.ok)process.exitCode=1;
      return;
    }
    const request=verb==='workflow-daily'?{action:'daily',id:args[0],fingerprint:args[1]}:await stdin();
    if(verb==='workflow'&&!['configure','run','schedule','unlink'].includes(request?.action))throw Error('Choose a workflow action.');
    const result=await controlRunner(history.db,request,{app,stateDir,
      lookup:id=>workflows(history.db,history.getRuns()).cards.find(card=>card.id===id)});
    if(!result.ok)process.exitCode=1;
    return console.log(JSON.stringify(result));
  }
  if(!inventory && ['coverage','diagnostics'].includes(verb)){
    const report=await coverage(db,history);
    if(args.includes('--json'))return console.log(JSON.stringify(report));
    console.log(report.summary);
    console.log(report.commands+' dated commands checked · '+report.library.workflows+' workflows · '+report.library.scripts+' scripts and files');
    for(const g of report.signals)console.log([g.latest,g.source,g.family+' × '+g.count,g.reason].join(' · '));
    for(const row of report.sources)console.log([row.label,row.status,row.first,row.last,row.note].filter(Boolean).join(' · '));
    for(const row of report.months.filter(r=>r.source==='All sources'))
      console.log([row.month,row.records+' sessions',row.services+' services',row.events+' events',row.gap].filter(Boolean).join(' · '));
    return;
  }
  if(!inventory && verb==='recall'){
    const terms=args.filter(arg=>arg!=='--json');
    const query=terms.length?terms.join(' '):(await stdin()).query;
    const runs=history.getRuns();
    const flows=workflows(history.db,runs).cards;
    const result=recallLocal(stateDir,runs,query,flows.concat(datasetCards(catalogRefs(history,runs),flows)));
    if(!terms.length||args.includes('--json'))return console.log(JSON.stringify(result));
    if(result.error)throw Error(result.error);
    const cards=new Map(snapshot(db,history,'','',true).services.map(c=>[c.id,c]));
    for (const id of result.ids) {
      const card=cards.get(id);
      if(card&&card.state!=='archived')console.log([card.name,card.location,card.last].join('  ·  '));
    }
    return;
  }
  if (verb==='hook') return recordHook(db);
  if (verb==='add') {
    if(!inventory&&!['codex','claude','agy'].includes(kind))throw Error('Use add codex, add claude or add agy. A folder alone cannot prove that a service ran.');
    if (!Object.hasOwn(name,kind)) throw Error('Choose codex, claude, chatgpt or folder.');
    // The desktop sends editable folder names via stdin, never as command text.
    const fromUI=!inventory&&args[1]==='--input';
    const input=fromUI?await stdin():null;
    if(fromUI&&(!input||typeof input.root!=='string'||input.root.length>1024||
      /[\x00-\x1f"<>|*?]/.test(input.root)||
      input.root&&(!/^(?:[a-z]:[\\/]|\\\\)/i.test(input.root)||/(?:^|[\\/])\.{1,2}(?:[\\/]|$)/.test(input.root))))
      throw Error('Choose an absolute Windows or Ubuntu history folder.');
    const root=resolve((fromUI?input.root:opt('root'))||defaults(kind));
    if(fromUI&&input.root&&(win32.parse(root).root===root||projectPath(root)===projectPath(home)))
      throw Error('Choose the history folder itself.');
    const suffix=fromUI&&input.root?(wslPath.test(root)?' · Ubuntu':' · Custom'):'';
    const label=(opt('label')||name[kind]+suffix).trim().slice(0,80);
    if (!label || /[\x00-\x1f]/.test(label)) throw Error('Use a short source label.');
    if (/^\\\\/.test(root) && !wslPath.test(root))
      throw Error('Choose a local directory.');
    const id=db.change(state=>{
      const exists=state.sources.find(s=>s.kind===kind && projectPath(s.root)===projectPath(root));
      if (exists) return exists.id;
      const id=randomUUID().slice(0,12);
      state.sources.push({id,root,label,kind});
      return id;
    });
    if(inventory)await sync(db,id);
    else await checkActivity(db,history,id);
    if(fromUI)return console.log(JSON.stringify({id}));
  } else if (verb==='remove') {
    db.change(state=>{
      if(!state.sources.some(s=>s.id===kind)) throw Error('Supply a source ID from board status.');
      state.sources=state.sources.filter(s=>s.id!==kind);
    });
  } else if (verb==='hooks') {
    if (!inventory && kind==='install') throw Error('A session start cannot prove a service ran. Use board add codex or board add claude.');
    const agent=args[1];
    if (!['install','status','remove'].includes(kind) || !['claude','codex'].includes(agent)) throw Error('Use board hooks install|status|remove codex|claude.');
    if(kind==='install' && !db.read().sources.some(s=>s.kind===agent && projectPath(s.root)===projectPath(defaults(agent))))
      throw Error('Connect the default local agent first with board add '+agent+'.');
    const {manageHook}=await import('./lib/hooks.mjs');
    const outcome=manageHook({kind:agent,action:kind,cli,home,env:process.env});
    if(outcome.message.startsWith('No changes.')) process.exitCode=1;
    return console.log(outcome.message);
  } else if (verb==='save') {
    return console.log(JSON.stringify(inventory?db.save(await stdin()):saveService(db,history,await stdin())));
  } else if (verb==='export') {
    if (!inventory) return console.log(JSON.stringify(snapshot(db,history),null,2));
    return console.log(JSON.stringify({format:'service-board.v1',services:db.snapshot().projects},null,2));
  } else if (verb==='import') {
    if (!inventory) throw Error('Use board inventory import for older workspace backups.');
    const data=JSON.parse(readFileSync(kind,'utf8').replace(/^\uFEFF/,''));
    if(data.format!=='service-board.v1'||!Array.isArray(data.services))
      throw Error('Choose a board backup.');
    db.change(state=>{state.projects=merge(state.projects,data.services).projects;});
  } else if (['sync','find'].includes(verb)) {
    if(inventory)await sync(db);
    else if(verb==='sync'&&args.includes('--rescan-datasets'))await checkDatasets(db,history,undefined,true);
    else await checkActivity(db,history);
  } else if(verb!=='status') throw Error(help);
  if(inventory)return output(db);
  const year=verb==='find'?opt('year'):'';
  if(year&&!/^\d{4}$/.test(year))throw Error('Use a four-digit year.');
  const path=verb==='find'?opt('path'):'';
  const target=path?projectPath(path)||projectPath(resolve(path)):'';
  const views={'--attempts':['attempt'],'--tools':['tool'],'--http':['contact'],'--scripts':['artifact','script'],
    '--workflows':['workflow'],'--scheduled':['workflow'],'--datasets':['dataset']};
  const mode=Object.keys(views).find(k=>args.includes(k));
  const agent=opt('agent').trim().toLowerCase();
  const client=['desktop','cli'].includes(agent)?'codex '+agent:agent;
  const query=verb==='find'?args.filter((arg,i)=>!['--json','--year','--agent','--all',...Object.keys(views),'--path','--exact'].includes(arg)&&!['--year','--path','--agent'].includes(args[i-1])).join(' '):'';
  const view=snapshot(db,history,query,client,args.includes('--all')||mode==='--workflows'||mode==='--scheduled');
  if(args.includes('--all')||mode==='--datasets'){
    const runs=history.getRuns();
    const flows=args.includes('--all')&&!query?view.services.filter(p=>p.workflow):workflows(history.db,runs).cards;
    const cards=datasetCards(catalogRefs(history,runs),flows);
    view.datasetCoverage=datasetCoverage(history.db,db.read().sources,cards);
    view.services.push(...recall(query,cards));
    view.services.sort((a,b)=>b.recent-a.recent);
  }
  if(mode==='--scheduled')view.services=view.services.filter(p=>p.workflow?.kind==='scheduled'||p.workflow?.runner?.schedule);
  if(!args.includes('--all')){
    const statuses=views[mode]||['ready','process','dispatched','manual','available'];
    view.services=view.services.filter(p=>statuses.includes(p.status)&&p.state!=='archived');
  }
  if(year||target||client){
      for (const service of view.services){
        service.uses=service.uses.filter(u=>{
          if(client&&u.source.toLowerCase()!==client)return false;
          const here=projectPath(u.location);
          return (!year||u.at.startsWith(year+'-'))&&(!target||target===here||(!args.includes('--exact')&&here.startsWith(target+'/')));
        });
        service.count=service.uses.length;
        if(service.count){
          service.first=service.uses.at(-1).at;
          service.last=service.uses[0].at;
          service.recent=service.uses[0].time;
          service.why=service.uses[0].why;
          service.location=service.uses[0].location;
          service.status=service.uses[0].status;
          service.evidence=service.evidence.filter(e=>service.uses.some(u=>u.source===e.source));
        }
      }
      view.services=view.services.filter(p=>p.count).sort((a,b)=>b.recent-a.recent);
  }
  if(args.includes('--sessions')&&args.includes('--json')&&['status','sync'].includes(verb))
    await attachSessions(history.db,view,checkWSL);
  if(args.includes('--json'))return console.log(JSON.stringify(view));
  if(verb==='find'){
    for (const p of view.services)console.log([p.name+'  ·  '+labels[p.status]+'  ·  '+(p.last||'Undated'),p.purpose,p.why,p.start,p.artifact,p.location,p.url,
      p.workflow?.schedule,p.workflow?.state,p.workflow?.outcome,p.workflow?.next&&'Next '+p.workflow.next,
      p.workflow?.runner?.script,p.workflow?.runner?.message,p.workflow?.runner?.problem,
      ...(p.workflow?.scripts||[]),...(p.workflow?.outputs||[])].filter(Boolean).join('\n    '));
  }else{
    const active=view.services;
    console.log(active.length+(mode||args.includes('--all')?' entries, ':' local services, ')+active.reduce((count,p)=>count+p.count,0)+' events, '+view.sources.length+' agent sources');
    for(const row of view.sources)console.log(report(row));
  }
}
async function checkDatasets(db,history,id,force=false){
  const rows=db.read().sources.filter(row=>['codex','claude','agy'].includes(row.kind)&&(!id||id===row.id));
  await Promise.all(rows.map(row=>scanDatasets(history.db,row,checkWSL,force,
    ()=>db.read().sources.some(s=>s.id===row.id&&s.root===row.root))));
}
async function checkActivity(db,history,id){
  const rows=db.read().sources.filter(row=>['codex','claude','agy'].includes(row.kind)&&(!id||id===row.id));
  const scheduleScan=(args.includes('--workflows')||args.includes('--scheduled')||
    (verb==='sync'&&args.includes('--all')&&rows.length))?discoverSchedules():null;
  const revisit=historyFiles(workflows(history.db,history.getRuns()).cards);
  await Promise.all(rows.map(async row=>{
    let status,coverage='';
    try {
      checkWSL(row.root);
      ({status,coverage}=await history.scan(row,undefined,revisit));
    }catch(error) {
      status=error.code==='ENOENT'?'Waiting for folder':error.message==='Ubuntu is stopped'?'Ubuntu stopped':
        ['EACCES','EPERM'].includes(error.code)?'Access denied':'Unavailable ('+(error.code||'check folder')+')';
    }
    db.change(state=>{
      const current=state.sources.find(s=>s.id===row.id);
      if(current){current.activityStatus=status;current.coverage=coverage;current.activityChecked=new Date().toISOString();}
    });
  }));
  if(scheduleScan){
    storeSchedules(history.db,await scheduleScan);
    await syncTimers(history.db,join(app,'Service Board.exe'));
  }
  if(scheduleScan||verb==='sync')await recoverRunners(history.db,workflows(history.db,history.getRuns()).cards);
  if(verb!=='find'||args.includes('--datasets')||args.includes('--all'))await checkDatasets(db,history,id);
}
try {
  if (['help','--help','-h'].includes(verb)) console.log(help);
  else if (!inventory && verb==='dataset-related'){
    const {DatabaseSync}=await import('node:sqlite');
    const {readRuns}=await import('./lib/activity.mjs');
    const {relatedDatasets}=await import('./lib/dataset-related.mjs');
    const input=await stdin();
    const db=new DatabaseSync(join(stateDir,'activity.sqlite'),{readOnly:true});
    let refs;
    try{
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA busy_timeout=2000; BEGIN');
      refs=catalogRefs({db},readRuns(db));
    }finally{db.close();}
    console.log(JSON.stringify(await relatedDatasets(refs,input)));
  }
  else if (!inventory && ['mcp','lookup','agent-config'].includes(verb)) {
    const {agentCommand}=await import('./lib/mcp.mjs');
    await agentCommand(verb,args,cli,stateDir);
  } else if (verb==='open') {
    const child=spawn(join(app,'Service Board.exe'),args.filter(a=>['--desktop','--cli','--running','--workflows','--datasets','--activity'].includes(a)),{cwd:app,detached:true,stdio:'ignore'});
    child.on('error',()=>{console.error('Build the Windows app with build.cmd first.');process.exitCode=1;});
    child.unref();
  } else {
    const db=openCatalog(stateDir);
    const history=inventory?null:activity(stateDir);
    try { await run(db,history); } finally {history?.close();db.close();}
  }
} catch (error) {
  if (verb!=='hook') {console.error(error.message);process.exitCode=1;}
}
