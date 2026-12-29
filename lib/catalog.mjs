import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { projectPath, recall } from './search.mjs';

export const fields = {name:150,location:2048,purpose:600,url:2048,start:4096,tags:200,state:12,review:10};
function text(s,n) {
  return typeof s === 'string' ? s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,n) : '';
}

export function clean(raw) {
  const x = Object.fromEntries(Object.entries(fields).map(([k,n])=>[k,text(raw[k],n)]));
  if (!x.name) throw Error('A project needs a name.');
  if (!['using','try','indexed','found','archived'].includes(x.state)) x.state='found';
  if (x.review && (!/^\d{4}-\d\d-\d\d$/.test(x.review) || !Number.isFinite(Date.parse(x.review)) ||
      new Date(x.review).toISOString().slice(0,10)!==x.review)) throw Error('Use YYYY-MM-DD or clear the review date.');
  if (x.url) {
    const url = new URL(x.url);
    if (!['http:','https:'].includes(url.protocol) || url.username || url.password ||
        (url.protocol==='http:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) ||
        /[?#&](?:access_token|auth|token|key|session|code|signature|secret|password|api[_-]?key)=/i.test(decodeURIComponent(x.url)))
      throw Error('Use an HTTPS or localhost link without keys or passwords.');
    x.url=url.href;
  }
  x.evidence = [];
  for (const e of Array.isArray(raw.evidence)?raw.evidence:[]) {
    const source=text(e?.source,100), ref=text(e?.ref,600), clue=text(e?.clue,500);
    if (source && !x.evidence.some(p=>p.source===source && p.ref===ref) && x.evidence.length<100) x.evidence.push({source,ref,clue});
  }
  return x;
}

export function merge(saved, records) {
  const projects = saved.map(p=>({...p,evidence:[...(p.evidence||[])]}));
  const index = new Map(projects.map(p=>[projectPath(p.location),p]));
  let added=0, linked=0, skipped=0;
  for (const raw of records) {
    let candidate;
    try {candidate=clean(raw);} catch {skipped++;continue;}
    const path = projectPath(candidate.location);
    const previous = path ? index.get(path) : projects.find(p=>p.name===candidate.name && !p.location && p.url===candidate.url);
    if (!previous) {
      const row={...candidate,id:randomUUID()};
      projects.push(row);
      if (path) index.set(path,row);
      added++;
      continue;
    }
    // Never change a user's review, name, state, launch steps or link during discovery.
    const before = JSON.stringify(previous);
    if (!previous.edited) for (const k of ['purpose','start','url','tags']) previous[k] ||= candidate[k];
    for (const proof of candidate.evidence) {
      if (previous.evidence.length>=100 || previous.evidence.some(e=>e.source===proof.source &&
          (e.ref===proof.ref || (candidate.state==='found' && e.clue===proof.clue)))) continue;
      previous.evidence.push(proof);
    }
    if (JSON.stringify(previous)!==before) linked++;
  }
  return {projects,added,linked,skipped};
}

export function openCatalog(dir, starter=[]) {
  mkdirSync(dir,{recursive:true,mode:0o700});
  const db=new DatabaseSync(join(dir,'board.sqlite'));
  db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS board (id INTEGER PRIMARY KEY, body TEXT NOT NULL)');
  const read=()=>JSON.parse(db.prepare('SELECT body FROM board WHERE id=1').get().body);
  const statement=db.prepare('INSERT OR IGNORE INTO board VALUES(1,?)');
  if (!db.prepare('SELECT id FROM board WHERE id=1').get())
    statement.run(JSON.stringify({sources:[],projects:merge([],starter).projects}));
  function change(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const state=read(), result=fn(state);
      db.prepare('UPDATE board SET body=? WHERE id=1').run(JSON.stringify(state));
      db.exec('COMMIT');
      return result;
    } catch (e) {db.exec('ROLLBACK');throw e;}
  }
  function save(raw) {
    return change(state=>{
      const existing=raw.id && state.projects.find(p=>p.id===raw.id);
      if (raw.id && !existing) throw Error('Project is no longer available.');
      const item=clean({...existing,...raw,evidence:existing?.evidence||[{source:'Manual',ref:'Added on this device',clue:''}]});
      const key=projectPath(item.location);
      if (key && state.projects.some(p=>p.id!==raw.id && projectPath(p.location)===key))
        throw Error('That workspace already has a card.');
      const entry={...item,id:existing?.id||randomUUID(),edited:true};
      if (existing) Object.assign(existing,entry);
      else state.projects.push(entry);
      return entry;
    });
  }
  function snapshot(query='') {
    const {sources,projects}=read();
    const sorted=projects.sort((a,b)=>a.name.localeCompare(b.name));
    return {sources:sources.map(({cursor,...row})=>row), projects:recall(query,sorted)};
  }
  return {read,change,save,snapshot,close:()=>db.close()};
}
