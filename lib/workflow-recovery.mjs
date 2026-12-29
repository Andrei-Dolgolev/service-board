// A card may summarize several unrelated attempts. Recover one observed
// sequence, never a new command assembled by combining different sessions.
import {createHash} from 'node:crypto';
import {workflowInvocation} from './workflow-step.mjs';
import {inspectUbuntu,runUbuntu} from './workflow-replay-ubuntu.mjs';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const quote=s=>/^[\p{L}\p{N}_.:/\\+=-]+$/u.test(s)?s:'"'+s+'"';
const key=(r)=>JSON.stringify([r.ref,r.time]);
const windows=s=>/^[a-z]:[\\/]/i.test(s.directory);
const noHistory='No complete command was saved for this run. Scan the original agent history or choose an entry script.';
const partial='No single recorded turn finished every script successfully. Choose a script for the whole workflow.';
const invalid='The recorded command uses unsupported options or private data. Choose a trusted entry script.';
const changed='A recorded file or interpreter changed. Scan again and review the current steps.';
const issue=problem=>({issue:problem});

// Use the original token spelling rather than reconstructing flags from file
// names. Revalidate stored argv before inspecting or launching anything.
function literal(s){
  if(!s||!Array.isArray(s.prefix)||!Array.isArray(s.args))return false;
  const words=[s.runtime,...s.prefix,s.target,...s.args];
  if(words.some(w=>typeof w!=='string'||!w||w.includes('"')))return false;
  const parsed=workflowInvocation(words.map(quote).join(' '),s.directory);
  return parsed&&['runtime','directory','script','prefix','args','target'].every(k=>JSON.stringify(s[k])===JSON.stringify(parsed[k]));
}

export function selectSequence(card,index){
  const uses=card.uses.filter(u=>u.source!=='Service Board').toReversed();
  const rows=uses.map(u=>index.get(key(u)));
  if(!rows.length||!rows.at(-1))return issue(noHistory);
  const last=rows.at(-1);
  const selected=[];
  // Without a turn ID, delimit independent calls the same way as discovery.
  for(let i=rows.length-1;i>=0;i--){
    const r=rows[i];
    if(!r||r.session!==last.session||r.turn!==last.turn||
      (!r.turn&&selected.length&&selected[0].time-r.time>20*60000))break;
    selected.unshift(r);
  }
  if(card.workflow.scripts.some(file=>selected.findLast(s=>s.script===file)?.state!=='completed'))return issue(partial);
  const ok=selected.filter(s=>s.state==='completed');
  if(ok.some(s=>!literal(s.invocation)||s.invocation.script!==s.script||s.invocation.directory!==s.location))
    return issue(ok.some(s=>!/\.(?:py|[cm]?js)$/i.test(s.script))?
      'Automatic runs support direct Python and Node commands. Choose a Python or JavaScript entry file.':invalid);
  // Repeated identical commands are usually retries during development.
  // Preserve the last occurrence in actual order, including distinct phases.
  const unique=new Map();
  for(const s of ok){
    const k=hash(s.invocation);
    unique.delete(k);
    unique.set(k,s.invocation);
  }
  const steps=[...unique.values()];
  if(!steps.length||steps.length>24||steps.some(s=>windows(s)!==windows(steps[0])))
    return issue('The sequence is too long or spans multiple systems. Choose one entry script.');
  const skipped=selected.length-steps.length;
  const provenance=[uses.at(-1).source,uses.at(-1).at,
    skipped?skipped+' failed or repeated calls omitted':'',
    ok.some(s=>s.inferredFolder)?'Working folder inferred from the virtual environment':''].filter(Boolean).join(' · ');
  return {steps,provenance};
}

export function indexSteps(rows){
  return new Map(rows.map(s=>[key(s),s]));
}

export function historyFiles(cards){
  const files=new Set();
  for(const c of cards)if(c.workflow.kind==='once')for(const use of c.uses){
    const file=use.ref?.split(' · ')[0];
    if(/\.jsonl(?:\.zst)?$/i.test(file))files.add(file);
  }
  return files;
}

function description(steps,provenance){
  const first=steps[0],folders=new Set(steps.map(s=>s.directory));
  if(steps.some(s=>s.substitute))provenance+=' · Using current Codex Python because the recorded version is unavailable';
  const commands=steps.map(s=>(folders.size>1?s.directory+'\n':'')+
    [s.interpreter,...s.prefix,s.target,...s.args].map(quote).join(' '));
  return {recovered:true,steps,provenance,commands,script:first.script,interpreter:first.interpreter,
    directory:first.directory,fingerprint:hash(steps),schedule:'',timerEnabled:false,next:''};
}

async function inspect(steps,inspectLocal,ubuntu){
  const other=steps.filter(s=>!windows(s));
  const checked=other.length?await ubuntu(other):[];
  let i=0;
  return steps.map(s=>windows(s)?inspectLocal(s):checked[i++]);
}

// Refreshes are proposals, stored separately from manual configurations and
// explicitly approved schedules. Scanning never enables or updates a timer.
export async function recover(db,cards,inspectLocal,ubuntu=inspectUbuntu){
  const index=indexSteps(db.prepare('SELECT data FROM workflow_steps').all().map(row=>JSON.parse(row.data)));
  const candidates=cards.filter(c=>c.workflow.kind==='once').map(card=>({id:card.id,...selectSequence(card,index)}));
  const steps=candidates.flatMap(c=>c.steps||[]);
  const checks=await inspect(steps,inspectLocal,ubuntu);
  const records=[];
  let i=0;
  for(const candidate of candidates){
    let data=issue(candidate.issue);
    if(candidate.steps){
      const verified=candidate.steps.map(s=>({...s,...checks[i++]}));
      const bad=verified.find(s=>s.problem||!s.interpreter||!s.hash);
      data=bad?issue(bad.problem||changed):description(verified,candidate.provenance);
    }
    records.push([candidate.id,JSON.stringify(data)]);
  }
  db.exec('BEGIN IMMEDIATE');
  try{
    const save=db.prepare('INSERT OR REPLACE INTO workflow_recovery VALUES(?,?)');
    db.exec('DELETE FROM workflow_recovery');
    for(const [id,data] of records)save.run(id,data);
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
}

export function checkSequence(c){
  if(!Array.isArray(c.steps)||!c.steps.length||c.steps.length>24||c.fingerprint!==hash(c.steps)||
     !c.steps.every(literal))throw Error('The saved steps are invalid. Scan and review again.');
  const expected=description(c.steps,'');
  if(c.directory!==expected.directory||c.interpreter!==expected.interpreter||c.script!==expected.script||
     JSON.stringify(c.commands)!==JSON.stringify(expected.commands))
    throw Error('The displayed commands do not match the saved steps. Scan and review again.');
}

export async function verifySequence(c,inspectLocal,ubuntu=inspectUbuntu){
  checkSequence(c);
  const results=await inspect(c.steps,inspectLocal,ubuntu);
  for(const [i,s] of c.steps.entries()){
    const r=results[i];
    if(r?.problem)throw Error(r.problem);
    if(!r||s.hash!==r.hash||s.interpreter!==r.interpreter)throw Error(changed);
  }
}

export async function executeSequence(c,local,limit,remote=runUbuntu){
  checkSequence(c);
  const end=Date.now()+limit;
  let last;
  for(const [i,s] of c.steps.entries()){
    const timeoutMs=end-Date.now();
    if(timeoutMs<=0)return {ok:false,message:'Workflow exceeded its time limit.'};
    last=await (windows(s)?local:remote)(s,{timeoutMs});
    if(!last.ok)return {ok:false,message:'Step '+(i+1)+' of '+c.steps.length+' failed. '+last.message};
  }
  return c.steps.length===1?last:{ok:true,message:'Completed all '+c.steps.length+' recovered steps.'};
}
