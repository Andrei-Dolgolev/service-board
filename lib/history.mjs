import { randomUUID } from 'node:crypto';
import { clean } from './catalog.mjs';
import { recall, projectPath } from './search.mjs';
import { workflows } from './workflows.mjs';

export const labels={
  dataset:'Dataset',
  ready:'Reported ready', process:'Process started', attempt:'Unconfirmed launch',
  contact:'HTTP response', tool:'Tool called', manual:'Saved by you',dispatched:'Launch command succeeded',
  artifact:'File activity',script:'Script completed',available:'Launcher returned local URL',workflow:'Workflow'
};
function localDate(ms) {
  if(!ms)return '';
  const time=new Date(ms);
  return new Date(ms-time.getTimezoneOffset()*60000).toISOString().slice(0,16).replace('T',' ');
}
export function serviceView(runs,edits=[],notes=[],query='') {
  const groups=new Map();
  for(const event of runs){
    if (!groups.has(event.identity))groups.set(event.identity,[]);
    groups.get(event.identity).push(event);
  }
  const cards=[];
  for(const [id,records] of groups) {
    records.sort((a,b)=>b.time-a.time);
    const confirmed=records.filter(r=>r.status!=='attempt');
    const events=confirmed.length?confirmed:records;
    const latest=events[0];
    const {family,status,start,port}=latest;
    const location=latest.location||'';
    // A folder alone is never evidence that a specific program was used.
    const manual=notes.find(n=>location && projectPath(n.location)===projectPath(location) &&
        ((port && n.url && n.url.includes(':'+port+'/')) || (start && n.start?.includes(start))));
    const tool=status==='tool';
    const folder=location?.split(/[\\/]/).at(-1);
    const task=status==='artifact'||status==='script';
    const entry=start?.replace(/^(?:PORT=\d+ )?(?:python|node|uv run python) (?:-m )?/, '')
      .split(' --')[0].replace(/^http\.server.*$/,'HTTP preview');
    const title=tool?latest.name.replace(/\b[a-z]/g,s=>s.toUpperCase()):
      task?latest.name:(status==='contact'&&folder?'HTTP · '+folder:manual?.name||
        (family==='PowerShell launcher'?latest.name:
        [latest.name,entry!==latest.name&&family!=='Python preview'?entry:''].filter(Boolean).join(' · ')))+(port?' · '+port:'');
    const url=port && !tool ? (latest.protocol||'http:')+'//127.0.0.1:'+port+'/' : '';
    const purpose=status==='contact'||task?latest.purpose:
      (manual?.purpose ||
        (family==='Static HTTP server'?'Preview the files in '+folder+' over local HTTP.':latest.purpose));
    const reasons=[...new Set(events.map(e=>e.reason).filter(Boolean))];
    const uses=events.map(e=>({time:e.time,at:localDate(e.time),source:e.source,status:e.status,why:e.reason,ref:e.ref,
      location:e.location||'',...(e.connector?{connector:e.connector}:{})}));
    const evidence=[...new Set(uses.map(e=>e.source))].map(source=>{
      const first=uses.find(e=>e.source===source);
      return {source,ref:first.ref,clue:[family,labels[first.status],...reasons].join(' · ').slice(0,600)};
    });
    const tags=[family,...reasons].join(', ').slice(0,200);
    cards.push({id,name:title.slice(0,150),family,purpose,url,location,start,tags,status,artifact:latest.artifact||'',
      state:'found',review:'',port,why:reasons[0]||'',first:uses.at(-1).at,last:uses[0].at,
      recent:latest.time,count:events.length,evidence,uses});
  }
  for(const edit of edits) {
    const current=cards.find(p=>p.id===edit.id);
    if(current) {
      const {evidence,...custom}=edit;
      if(custom.tags!==current.tags) current.customTags=custom.tags;
      Object.assign(current,custom);
    }else if(edit.id.startsWith('manual-')){
      cards.push({...edit,customTags:edit.tags,family:'Manual',status:'manual',port:0,why:'',recent:0,first:'',last:'',count:0,uses:[]});
    }
  }
  return recall(query,cards).sort((a,b)=>b.recent-a.recent||a.name.localeCompare(b.name));
}
export function snapshot(catalog,tracker,query='',client='',includeWorkflows=false) {
  const {projects,sources}=catalog.read();
  const edits=tracker.db.prepare('SELECT data FROM edits').all().map(row=>JSON.parse(row.data));
  const runs=tracker.getRuns();
  const services=serviceView(client?runs.filter(r=>r.source.toLowerCase()===client):runs,edits,projects,query);
  const flows=includeWorkflows?workflows(tracker.db,runs):null;
  if(flows){
    services.push(...recall(query,flows.cards));
    services.sort((a,b)=>b.recent-a.recent||a.name.localeCompare(b.name));
  }
  return {services,...(flows?{scheduleChecks:flows.checks}:{}),sources:sources.filter(s=>['codex','claude','agy'].includes(s.kind))
    .map(({id,label,root,kind,activityStatus,activityChecked,coverage})=>({id,label,root,kind,status:activityStatus||'Pending',checked:activityChecked,coverage}))};
}
export function saveService(catalog,tracker,raw) {
  const existing=raw.id && snapshot(catalog,tracker).services.find(p=>p.id===raw.id);
  if(raw.id&&!existing)throw Error('This service no longer exists.');
  const id=raw.id||'manual-'+randomUUID();
  const data={...clean({...existing,...raw,evidence:existing?.evidence||[{source:'Manual',ref:'Added on this device',clue:''}]}),id};
  tracker.db.prepare('INSERT OR REPLACE INTO edits VALUES(?,?)').run(id,JSON.stringify(data));
  return data;
}
