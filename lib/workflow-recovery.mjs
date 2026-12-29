// A card may summarize several unrelated attempts. Recover one observed
// sequence, never a new command assembled by combining different sessions.
import {createHash} from 'node:crypto';
import {workflowInvocation} from './workflow-step.mjs';
import {inspectUbuntu,runUbuntu} from './workflow-replay-ubuntu.mjs';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const quote=s=>/^[\p{L}\p{N}_.:/\\+=-]+$/u.test(s)?s:'"'+s+'"';
const key=(r)=>JSON.stringify([r.ref,r.time,r.location,r.client||r.source]);
const windows=s=>/^[a-z]:[\\/]/i.test(s.directory);
const noHistory='No complete command was saved for this run. Scan the original agent history or choose an entry script.';
const partial='This run did not finish every script successfully. Choose another run or a trusted entry script.';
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

// A card can span many agent turns. Keep their boundaries even if two
// sessions wrote interleaved results, or the latest attempt was incomplete.
function sequences(card,index){
  const groups=[],open=new Map();
  for(const u of card.uses){
    if(u.source==='Service Board')continue;
    const r=index.get(key(u));
    const identity=r&&JSON.stringify([r.session,r.turn,u.source,r.location]);
    let group=r?.session&&open.get(identity);
    if(!group||(!r.turn&&group.uses.at(-1).time-u.time>20*60000)){
      group={uses:[],rows:[]};
      groups.push(group);
      if(r?.session)open.set(identity,group);
    }
    group.uses.push(u);
    if(r)group.rows.push(r);
  }
  const knownOutputs=new Set(card.workflow.outputs||[]);
  return groups.map(({uses,rows})=>{
    const {at,source}=uses[0];
    rows.reverse();
    const version={at,source,times:uses.map(u=>u.time),refs:uses.map(u=>u.ref)};
    const scripts=[...new Set(rows.map(r=>r.script))];
    // Restrict answer links to those discovery already attributed to this
    // workflow. A single turn may also have produced unrelated documents.
    const linked=new Set(rows.flatMap(r=>[...(r.outputs||[]),...(r.links||[])]));
    const outputs=groups.length===1?[...knownOutputs]:[...linked].filter(path=>knownOutputs.has(path));
    const files={scripts:!scripts.length&&groups.length===1?card.workflow.scripts:scripts,outputs};
    return {version,files,...sequence(card,rows,uses[0])};
  });
}

export function selectSequence(card,index){
  return sequences(card,index)[0]||issue(noHistory);
}

function sequence(card,selected,latest){
  if(!selected.length)return issue(noHistory);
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
  const provenance=[latest.source,latest.at,
    skipped?skipped+' failed or repeated '+(skipped===1?'call':'calls')+' omitted':'',
    ok.some(s=>s.inferredFolder)?'Working folder inferred from the virtual environment':''].filter(Boolean).join(' · ');
  return {steps,provenance};
}

export function indexSteps(rows){
  const index=new Map();
  for(const s of rows){
    const k=key(s);
    index.set(k,index.has(k)?null:s); // Ambiguous reference. Never pick an arbitrary copy.
  }
  return index;
}

export function historyFiles(cards){
  const files=new Set();
  for(const c of cards)if(c.workflow.kind==='once')for(const use of c.uses){
    const file=use.ref?.split(' · ')[0];
    if(/\.jsonl(?:\.zst)?$/i.test(file))files.add(file);
  }
  return files;
}

// Preserve the fingerprint of previously approved 0.5 schedules. New reviews
// identify a specific recorded turn even when several used identical commands.
const fingerprint=(steps,version)=>hash(version?[version,steps]:steps);

function description(steps,provenance,version){
  const first=steps[0],folders=new Set(steps.map(s=>s.directory));
  if(steps.some(s=>s.substitute))provenance+=' · Using current Codex Python because the recorded version is unavailable';
  const commands=steps.map(s=>(folders.size>1?s.directory+'\n':'')+
    [s.interpreter,...s.prefix,s.target,...s.args].map(quote).join(' '));
  return {recovered:true,steps,provenance,commands,script:first.script,interpreter:first.interpreter,
    directory:first.directory,fingerprint:fingerprint(steps,version),schedule:'',timerEnabled:false,next:''};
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
  const candidates=cards.filter(c=>c.workflow.kind==='once').map(card=>({id:card.id,runs:sequences(card,index)}));
  // Inspection reads scripts and resolves interpreters. Arguments differ by
  // run but do not change the file being inspected. Recheck on every launch.
  const file=s=>JSON.stringify([s.directory,s.script,s.target,s.runtime,s.prefix]);
  const unique=new Map();
  for(const {runs} of candidates)for(const r of runs)for(const step of r.steps||[])unique.set(file(step),step);
  const steps=[...unique.values()];
  const checks=await inspect(steps,inspectLocal,ubuntu);
  const verified=new Map(steps.map((s,i)=>[file(s),checks[i]]));
  function proposal({steps,provenance,version,files,issue:reason}){
    if(!steps)return {version,files,issue:reason};
    const current=steps.map(s=>({...s,...verified.get(file(s))}));
    const bad=current.find(s=>s.problem||!s.interpreter||!s.hash);
    if(bad)return {version,files,issue:bad.problem||changed};
    return {version,files,...description(current,provenance,version)};
  }
  const records=candidates.map(({id,runs})=>{
    const [latest,...older]=runs.map(proposal);
    return [id,JSON.stringify({...(latest||issue(noHistory)),older})];
  });
  db.exec('BEGIN IMMEDIATE');
  try{
    const save=db.prepare('INSERT OR REPLACE INTO workflow_recovery VALUES(?,?)');
    db.exec('DELETE FROM workflow_recovery');
    for(const [id,data] of records)save.run(id,data);
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
}

export function checkSequence(c){
  if(!Array.isArray(c.steps)||!c.steps.length||c.steps.length>24||c.fingerprint!==fingerprint(c.steps,c.version)||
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
