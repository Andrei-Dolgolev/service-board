import {createHash, randomUUID} from 'node:crypto';
import {existsSync, mkdirSync, renameSync, writeFileSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {serviceView} from './history.mjs';

// Produce the official Funes turns format from the same constrained evidence
// as the board. No raw arguments, outputs, messages, manual notes or repo facets.
// https://github.com/huggingface/funes/blob/main/docs/funes-jsonl.md
export function turns(runs,workflows=[]) {
  return serviceView(runs.filter(r=>['ready','process','dispatched','available','script','artifact'].includes(r.status)))
    .concat(workflows)
    .filter(card=>card.uses.some(u=>u.time))
    .map(card=>{
      const text=[card.name,card.family,card.purpose,card.why,card.start,card.artifact,card.location,
        (card.workflow||card.dataset)&&card.tags,...card.evidence.map(e=>e.source)].filter(Boolean).join('\n');
      const revision=createHash('sha256').update(text).digest('hex').slice(0,16);
      return {format:1,session_id:card.id+'-'+revision,turn_uuid:'run',seq:0,
        ts:new Date(card.uses.filter(u=>u.time).at(-1).time).toISOString(),
        role:'assistant',harness:'service-board',
        blocks:[{block_type:'tool_use',tool_name:'local_run',text}]};
    }).sort((a,b)=>a.session_id.localeCompare(b.session_id));
}
export function parseHits(output,docs){
  const valid=new Map(docs.map(doc=>[doc.session_id,doc.session_id.split('-')[0]]));
  const result=new Set();
  for(const line of output.split(/\r?\n/)){
    const match=/^\[[^\]]+\]\s+service-board\s+.*?\s+score=[\d.]+\s+→ get ([a-f0-9]{32}-[a-f0-9]{16}) --from \d+ --to \d+\b/u.exec(line);
    if(match&&valid.has(match[1]))result.add(valid.get(match[1]));
  }
  return [...result];
}
export function recallLocal(dir, runs, query, workflows=[]) {
  if(typeof query!=='string'||!query.trim()||query.length>512||/[\0\r\n]/.test(query))
    return {ids:[],error:'Type a search phrase of up to 512 characters.'};
  const base=resolve(dir,'funes'), memory=join(base,'board'), hf=join(base,'hf');
  const exe=join(base,'bin','funes.exe');
  if(!existsSync(exe))return {ids:[],error:'Funes is unavailable. Run setup-funes.ps1 to prepare local recall.'};
  const docs=turns(runs,workflows);
  if(!docs.length)return {ids:[]};
  const env={FUNES_HOME:memory,HF_HOME:hf,HF_HUB_CACHE:join(hf,'hub'),
    HF_HUB_OFFLINE:'1',HF_HUB_DISABLE_IMPLICIT_TOKEN:'1',DO_NOT_TRACK:'1',FUNES_NO_TELEMETRY:'1'};
  for(const k of ['SystemRoot','TEMP','TMP','PATH','USERPROFILE','LOCALAPPDATA','APPDATA','ProgramFiles'])
    if(process.env[k])env[k]=process.env[k];
  const run=args=>execFileSync(exe,args,{cwd:base,env,encoding:'utf8',windowsHide:true,
    stdio:['ignore','pipe','pipe'],timeout:65000,maxBuffer:4*1024*1024});
  try {
    mkdirSync(memory,{recursive:true});
    const file=join(base,'runs.funes.jsonl'),marker=join(base,'indexed');
    const data=docs.map(d=>JSON.stringify(d)+'\n').join('');
    const digest=createHash('sha256').update(data).digest('hex');
    if(!existsSync(marker)||!existsSync(file)||readFileSync(marker,'utf8')!==digest){
      const temp=file+'.'+randomUUID()+'.tmp';
      writeFileSync(temp,data,{flag:'wx',mode:0o600});
      renameSync(temp,file);
      run(['index','--yes',file]);
      writeFileSync(marker,digest);
    }
    const result=run(['recall','--memory','local','--oneline','-k','30','--candidates','30',
      '--harness','service-board','--',query.trim()]);
    const ids=parseHits(result,docs);
    if(!ids.length && !/no results/i.test(result)) throw Error('Invalid response');
    return {ids};
  }catch{
    return {ids:[],error:'Local Funes recall failed. Check the model cache and local index permissions.'};
  }
}
