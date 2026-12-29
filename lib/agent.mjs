// A deliberately separate entry point. No sync, external files, runner checks,
// session paths, raw evidence, arguments or arbitrary SQL cross this boundary.
import {DatabaseSync} from 'node:sqlite';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {readRuns} from './activity.mjs';
import {serviceView} from './history.mjs';
import {workflowCards} from './workflows.mjs';
import {catalogRefs,datasetCards} from './datasets.mjs';
import {digest} from './workflow-store.mjs';

export const types=['all','workflow','service','dataset','script','file'];
const norm=s=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const safe=s=>typeof s==='string' && !/[\p{C}\/\\<>=@?#]|:\/|--\w|(?:password|bearer|token|secret|api[_-]?key)\b|[\da-z_-]{40}/iu.test(s)?s.trim().slice(0,110):'';
const leaf=file=>safe(file?.split(/[\\/]/).at(-1));
const files=paths=>[...new Set((paths||[]).map(leaf).filter(Boolean))].slice(0,8);
const agent=s=>/^Codex\b/i.test(s)?'Codex':/^Claude\b/i.test(s)?'Claude Code':/^Antigravity\b/i.test(s)?'Antigravity':
  s==='Service Board'||s==='Task Scheduler'?s:'Other';
const statuses=new Set(['ready','process','dispatched','opened','available','script','artifact']);
const date=s=>/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(s)?s:null;

function project(p){
  const w=p.workflow,d=p.dataset;
  const type=w?'workflow':d?'dataset':p.status==='artifact'?'file':p.status==='script'?'script':'service';
  const id=digest(type,p.id).slice(0,16);
  // Service display names can append a launch instruction after a separator.
  const title=safe(type==='service'?p.name.split(' · ')[0]:p.name)||leaf(p.artifact)||safe(p.family)||type;
  const summary={id,type,title,lastActivity:date(p.last)};
  const details={agents:[...new Set(p.uses.map(u=>agent(u.source)))],events:p.uses.length};
  if(w){
    details.scripts=files(w.scripts);
    details.outputs=files(w.outputs);
    details.lastOutcome=['failed','completed','incomplete','running'].includes(w.state)?w.state:'unknown';
    details.scheduleRecorded=w.kind==='scheduled'||!!w.timed;
    details.reviewIn='Workflows';
  }
  if(d){details.format=safe(d.format);details.needsReview=!!d.needsReview;}
  if(p.artifact)details.file=leaf(p.artifact);
  if(type==='service'&&Number.isInteger(p.port)&&p.port>0&&p.port<=65535)details.recordedPort=p.port;
  return {summary,details,terms:norm([title,type,...details.scripts||[],...details.outputs||[],details.format,details.file,details.recordedPort].join(' '))};
}

export function readLibrary(dir){
  const file=join(dir,'activity.sqlite');
  if(!existsSync(file))return [];
  const db=new DatabaseSync(file,{readOnly:true,enableDoubleQuotedStringLiterals:false});
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA busy_timeout=2000; BEGIN');
    const rows=table=>db.prepare('SELECT data FROM '+table).all().map(row=>JSON.parse(row.data));
    const runs=readRuns(db);
    const cards=serviceView(runs.filter(r=>statuses.has(r.status)),rows('edits')).filter(c=>c.state!=='archived'&&statuses.has(c.status));
    const schedules=JSON.parse(db.prepare("SELECT data FROM workflow_meta WHERE id='schedules'").get()?.data||'{}');
    const flows=workflowCards(rows('workflow_steps'),runs,schedules.items);
    const recent=new Map(db.prepare('SELECT id,started,state FROM workflow_runs ORDER BY started,rowid').all().map(r=>[r.id,r]));
    const timers=new Set(db.prepare("SELECT id FROM workflow_runners WHERE json_extract(data,'$.schedule')<>''").all().map(r=>r.id));
    for(const f of flows){
      const job=recent.get(f.id);
      if(job&&job.started>=f.recent){
        f.recent=job.started;
        f.last=new Date(job.started-new Date(job.started).getTimezoneOffset()*60000).toISOString().slice(0,16).replace('T',' ');
        f.workflow.state=job.state;
      }
      f.workflow.timed=timers.has(f.id);
    }
    // A reference does not imply the dataset still exists. Do not stat or open it.
    const data=datasetCards(catalogRefs({db},runs),flows,paths=>new Map(paths.map(p=>[p,{issue:'Unchecked'}])));
    return [...flows,...cards,...data].map(project);
  }finally{db.close();}
}

export function findItems(library,{query,type='all',limit=5}){
  if(typeof query!=='string'||query.length>160||!types.includes(type)||!Number.isInteger(limit)||limit<1||limit>10)
    throw Error('Invalid search options');
  const words=[...new Set(norm(query).split(' ').filter(Boolean))];
  if(!words.length||words.length>16)throw Error('Use 1 to 16 search terms');
  const matches=[];
  for(const item of library){
    if(type!=='all'&&type!==item.summary.type)continue;
    const tokens=item.terms.split(' '),title=norm(item.summary.title).split(' ');
    const hit=w=>tokens.includes(w)||(w.length>=3&&!/^\d+$/.test(w)&&tokens.some(t=>t.startsWith(w)));
    if(!words.every(hit))continue;
    const score=words.filter(w=>title.includes(w)).length*3+words.filter(w=>tokens.includes(w)).length;
    matches.push({item,score});
  }
  matches.sort((a,b)=>b.score-a.score||(b.item.summary.lastActivity||'').localeCompare(a.item.summary.lastActivity||''));
  return {total:matches.length,items:matches.slice(0,limit).map(m=>m.item.summary)};
}
