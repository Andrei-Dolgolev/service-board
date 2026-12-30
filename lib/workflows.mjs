import { projectPath } from './search.mjs';
import { digest, transcriptSession } from './workflow-store.mjs';
import { workflowStep, workflowOutput } from './workflow-step.mjs';
import { addRunnerDetails } from './workflow-runner.mjs';

const unique=items=>[...new Set(items.filter(Boolean))];
const leaf=p=>p.split(/[\\/]/).at(-1);
const folder=p=>p.replace(/[\\/][^\\/]+$/,'');
const stem=p=>leaf(p).replace(/\.[^.]+$/,'');
const generated=p=>/[\\/]\.codex[\\/]visualizations[\\/]/i.test(p);
const words=s=>s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w=>w.length>1&&!/^\d+$/.test(w));
const action=/^(?:collect|scrape|crawl|fetch|download|gather|import|extract|parse|convert|transform|analy[sz]e|curate|merge|assemble|render|export|finish|generate|build|create|make|publish|produce|write|refresh|run|update|sync|process|prepare|compile|save)$/;
const subject=s=>words(stem(s)).filter(w=>!action.test(w));
const label=text=>text.replace(/[-_]20\d\d[-_]\d\d[-_]\d\d(?:[-_]to[-_][\d-]+)?$/i,'')
  .replace(/[-_]+/g,' ').replace(/\b\p{L}/gu,c=>c.toUpperCase()).trim();
const feed=file=>/\.(?:rss|atom)$|(?:^|[-_])(?:rss|feed|atom)\.xml$/i.test(leaf(file));
function localDate(ms){
  if(!ms)return '';
  const d=new Date(ms);
  return new Date(ms-d.getTimezoneOffset()*60000).toISOString().slice(0,16).replace('T',' ');
}
function base(id,name,location,purpose,workflow,uses) {
  const family=workflow.kind==='scheduled'?'Scheduled script':'Agent workflow';
  const tags=[family,workflow.scheduler,workflow.state,workflow.schedule,...workflow.scripts.map(leaf),...workflow.outputs.map(leaf)].join(' ');
  const evidence=unique([...uses.map(u=>u.source),workflow.scheduler]).map(source=>({
    source,ref:uses.find(u=>u.source===source)?.ref||'Schedule definition',clue:tags.slice(0,600)}));
  return {id,status:'workflow',name:name.slice(0,150),state:'found',workflow,uses,count:uses.length,
    family,location,purpose,tags,evidence,first:uses.at(-1)?.at||'',last:uses[0]?.at||'',recent:uses[0]?.time||0,
    why:uses[0]?.why||'',start:'',url:'',port:0,review:'',artifact:''};
}

function scheduledCard(t,events=[]){
  const disabled=['Disabled','Paused'].includes(t.state);
  const state=t.state==='Running'?'running':disabled?'disabled':t.outcome==='Failed'?'failed':
    t.outcome==='Interrupted'?'incomplete':t.state==='Enabled'?'scheduled':'unknown';
  const schedule=[t.schedule,t.state].filter(Boolean).join(' · ');
  const outcome=[t.outcome!=='Unknown'?t.outcome:'',t.missed>0?t.missed+' missed runs reported':''].filter(Boolean).join(' · ');
  const workflow={kind:'scheduled',state,scheduler:t.scheduler,schedule,outcome,next:disabled?'':localDate(t.next),
    lastSuccess:t.outcome==='Succeeded'?localDate(t.last):'',scripts:t.script?[t.script]:[],
    outputs:unique(events.flatMap(s=>s.outputs))};
  const uses=t.last?[{time:t.last,at:localDate(t.last),source:t.scheduler,status:'workflow',
    why:outcome||'Last recorded run',ref:t.name,location:t.location}]:[];
  for(const s of events)uses.push({time:s.time,at:localDate(s.time),source:s.source,status:'workflow',
    outputs:s.outputs||[],why:'Agent invocation · '+leaf(s.script)+' · '+label(s.state),ref:s.ref,location:s.location,
    ...(s.connector?{connector:s.connector}:{})});
  uses.sort((a,b)=>b.time-a.time);
  return base(digest('scheduled',t.id),t.name,t.location,t.scheduler,workflow,uses);
}

// Reuse existing normalized records for older JSONL, compressed and Ubuntu
// histories. Never promote inline text snippets into invented file paths.
function stepsFromRuns(runs) {
  const steps=[];
  for(const r of runs){
    if(!['script','artifact'].includes(r.status)||!r.start||!r.time)continue;
    const step=workflowStep(r.start,r.location);
    if(!step)continue;
    const output=workflowOutput(r.artifact,r.location);
    if(output)step.outputs=unique([...step.outputs,output]);
    const kind=/^Claude/i.test(r.source)?'claude':/^Antigravity/i.test(r.source)?'agy':'codex';
    steps.push({...step,session:r.thread||transcriptSession(r.ref||'',kind),
      source:r.source,connector:r.connector,ref:r.ref,time:r.time,state:'completed'});
  }
  return steps;
}

function combineSteps(records,runs){
  const byScript=new Map(),steps=[];
  // The legacy index sometimes substituted the script's parent for a missing
  // cwd. A richer observation of that same call supersedes the fallback.
  const observed=new Set(records.map(s=>JSON.stringify([s.ref,s.time,projectPath(s.script)])));
  // Each projection can contain the same execution. Match one-to-one within
  // the same session and project, never collapse retries from one projection.
  for(const [tier,rows] of [records.filter(s=>s.desktop),records.filter(s=>!s.desktop),stepsFromRuns(runs)].entries()){
    for(const step of rows){
      if(tier===2&&observed.has(JSON.stringify([step.ref,step.time,projectPath(step.script)])))continue;
      const source=step.client||step.source;
      const key=JSON.stringify([step.session||source,projectPath(step.location),projectPath(step.script)]);
      const copies=byScript.get(key)||[];
      const match=copies.find(c=>!c.tiers.has(tier)&&Math.abs(c.step.time-step.time)<10000);
      if(match){
        match.tiers.add(tier);
        match.step.outputs=unique([...match.step.outputs,...step.outputs]);
        continue;
      }
      const row={...step,source,connector:step.connector||(step.client?step.source:undefined),outputs:[...step.outputs]};
      copies.push({step:row,tiers:new Set([tier])});
      byScript.set(key,copies);
      steps.push(row);
    }
  }
  return steps.sort((a,b)=>a.time-b.time);
}

function outputName(path){
  const file=stem(path);
  return /^(index|main|report|read|analysis|protocol|plugins|feed|results?|data|output|rss|preview)$/i.test(file)?leaf(folder(path)):file;
}
function titleFor(scripts,outputs){
  const first=outputs.find(feed)||outputs.find(p=>/\.html?$/i.test(p))||outputs[0];
  const clean=first&&outputName(first);
  if(clean&&!/^[\da-f-]{24,}$/i.test(clean)&&!/^\d{4}-\d{2}-\d{2}T/.test(clean))
    return label(clean)+(outputs.some(feed)?' · RSS feed':'');
  const names=scripts.map(p=>label(stem(p)));
  return names.length===1?names[0]:names[0]+' → '+names.at(-1);
}
function agentCard(id,steps) {
  const scripts=unique(steps.map(s=>s.script));
  const outputs=unique(steps.flatMap(s=>s.outputs)).sort((a,b)=>Number(/\.html?$/i.test(b))-Number(/\.html?$/i.test(a)));
  const last=steps.at(-1),location=steps.findLast(s=>!generated(s.location))?.location||last.location;
  const latest=new Map(steps.map(s=>[s.script,s.state]));
  const state=last.state==='failed'?'failed':[...latest.values()].every(s=>s==='completed')?'completed':'incomplete';
  const successful=steps.findLast(s=>s.state==='completed');
  const uses=steps.toReversed().map(s=>({time:s.time,at:localDate(s.time),source:s.source,location:s.location,
    status:'workflow',outputs:s.outputs||[],why:leaf(s.script)+' · '+label(s.state),ref:s.ref,...(s.connector?{connector:s.connector}:{})}));
  const outcome=steps.length===1?'':steps.filter(s=>s.state==='completed').length+' of '+steps.length+' script calls succeeded';
  const purpose=outputs.some(feed)?(outputs.some(f=>/\.html?$/i.test(f))?'Prepare a feed and a browsable archive.':'Prepare a feed.'):
    scripts.map(p=>label(stem(p))).join(' → ').slice(0,300);
  const workflow={kind:'once',state,scheduler:'',schedule:'No matching schedule found',next:'',
    lastSuccess:localDate(successful?.time),outcome,scripts,outputs};
  return base(id,titleFor(scripts,outputs),location,purpose,workflow,uses);
}

// Adjacent stages may use generic names (e.g. build-report after run-evaluation).
// Don't attach unrelated named jobs just because an agent ran them together.
const general=/^(?:index|main|data|report|output|results?|feed|rss|preview|publish|html?|json|xml|csv|pdf|final|v\d+)$/i;
const topicOf=script=>subject(script).filter(w=>!general.test(w));
function turnGroups(steps) {
  const groups=new Map();
  for(const step of steps){
    const inSession=generated(step.script);
    const dir=projectPath(folder(step.script));
    const topics=topicOf(step.script);
    let group=JSON.stringify([dir,inSession?subject(step.script)[0]||stem(step.script):topics[0]||'']);
    if(!inSession){
      for(const [key,prior] of [...groups].reverse()){
        if(projectPath(folder(prior[0].script))!==dir)continue;
        const terms=prior.flatMap(s=>topicOf(s.script));
        if(!topics.length||!terms.length||topics.some(t=>terms.includes(t))){group=key;break;}
      }
    }
    if(!groups.has(group))groups.set(group,[]);
    groups.get(group).push(step);
  }
  for(const link of unique(steps.flatMap(s=>s.links||[]))){
    const options=[...groups.values()].map(group=>{
      // The project name and release number are shared by unrelated files.
      const parent=projectPath(folder(link))===projectPath(group[0].location)?'':leaf(folder(link));
      const tokens=words(stem(link)+' '+parent);
      return {group,score:unique(group.flatMap(s=>topicOf(s.script))).filter(w=>tokens.includes(w)).length};
    });
    options.sort((a,b)=>b.score-a.score);
    if(options.length>1&&options[0].score===options[1].score)continue;
    if(!options[0].score&&(!general.test(stem(link))||/\.md$/i.test(link)))continue;
    const target=options[0].group.findLast(s=>s.state==='completed');
    if(target)target.outputs=unique([...target.outputs,link]);
  }
  return groups.values();
}

export function workflowCards(records,runs=[],schedules=[]) {
  const steps=combineSteps(records,runs);
  const batches=new Map(), groups=new Map();
  for(const s of steps){
    const key=digest(s.session,s.turn,s.source,projectPath(s.location));
    let turns=batches.get(key);
    if(!turns)batches.set(key,turns=[]);
    if(!turns.length||(!s.turn&&s.time-turns.at(-1).at(-1).time>20*60000))turns.push([]);
    turns.at(-1).push(s);
  }
  for(const turns of batches.values())for(const batch of turns)for(const group of turnGroups(batch)){
    const first=group[0], viz=generated(first.script);
    const scripts=unique(group.map(s=>projectPath(s.script)));
    const linked=group.some(s=>s.outputs.length);
    const chain=scripts.length>1&&scripts.some(p=>words(stem(p)).some(w=>action.test(w)));
    // Leave routine, already visible single-script runs in Scripts & files.
    if(!viz&&!chain&&!linked)continue;
    const key=viz?[projectPath(folder(first.script)),subject(first.script)[0]||stem(first.script)]:scripts.sort();
    // A generated script's own directory is unique to that agent session.
    // Helper agents may execute it from there instead of the original project.
    const id=digest('workflow',viz?'generated':projectPath(first.location),key);
    if(!groups.has(id))groups.set(id,[]);
    groups.get(id).push(...group);
  }
  const tasks=new Set(schedules.map(t=>projectPath(t.script)).filter(Boolean));
  const cards=schedules.map(t=>scheduledCard(t,t.script?steps.filter(s=>projectPath(s.script)===projectPath(t.script)):[]));
  for(const [id,list] of groups){
    if(list.every(s=>tasks.has(projectPath(s.script))))continue;
    const card=agentCard(id,list.sort((a,b)=>a.time-b.time));
    const scheduled=card.workflow.scripts.filter(s=>tasks.has(projectPath(s)));
    if(scheduled.length)card.workflow.schedule='Separately scheduled steps · '+scheduled.map(leaf).join(', ');
    cards.push(card);
  }
  // Identical script names in sibling experiments should be distinguishable.
  for(const matches of Map.groupBy(cards.filter(c=>c.workflow.kind==='once'),c=>c.name).values()){
    if(matches.length<2)continue;
    for(const card of matches){
      const dir=leaf(folder(card.workflow.scripts[0]));
      if(dir&&!/^[\da-f-]{24,}$/i.test(dir))card.name=(label(dir)+' · '+card.name).slice(0,150);
    }
  }
  return cards.sort((a,b)=>b.recent-a.recent||a.name.localeCompare(b.name));
}

export function workflows(db,runs){
  const report=JSON.parse(db.prepare("SELECT data FROM workflow_meta WHERE id='schedules'").get()?.data||'{}');
  const rows=db.prepare('SELECT data FROM workflow_steps').all().map(row=>JSON.parse(row.data));
  return {cards:addRunnerDetails(db,workflowCards(rows,runs,report.items)),checks:report.checks||[]};
}
