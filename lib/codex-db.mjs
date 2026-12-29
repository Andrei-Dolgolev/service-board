import { DatabaseSync } from 'node:sqlite';
import { lstat } from 'node:fs/promises';
import { resolve, join, basename, dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { assertDirectory } from './sources.mjs';
import { createHash } from 'node:crypto';

// Only command executions and generated file paths are relevant to this index.
const sql = "SELECT rowid,thread_id,item_id,created_at_ms,CASE item_type WHEN 'commandExecution' THEN item_json " +
  "ELSE json_object('image',json_extract(item_json,'$.savedPath'),'status',json_extract(item_json,'$.status')) END FROM thread_items " +
  "WHERE (rowid>? OR rowid IN (SELECT value FROM json_each(?))) AND ((item_type='commandExecution' AND length(item_json)<=1048576) " +
  "OR (item_type='imageGeneration' AND json_valid(item_json))) ORDER BY rowid";
const filename = 'thread_history_1.sqlite';
export function databasePath(root) {
  if (basename(root) !== 'sessions') return;
  const dir = dirname(root);
  if (basename(dir) !== '.codex' && (!process.env.CODEX_HOME || resolve(process.env.CODEX_HOME) !== dir)) return;
  return join(dir, filename);
}

// WSL locks and the WAL must be handled by Ubuntu SQLite, not Windows
// across a file share. Python receives only a fixed read-only query and cursor.
const bridge = String.raw`
import json, pathlib, sqlite3, sys
user, after, pending, sql = json.load(sys.stdin)
home = pathlib.Path('/home') / user
path = home / '.codex' / 'thread_history_1.sqlite'
if path.resolve(strict=True) != path or home != pathlib.Path.home():
    raise ValueError('invalid local source')
db=sqlite3.connect(path.as_uri()+'?mode=ro', uri=True)
db.execute('PRAGMA trusted_schema=OFF')
for seq,thread,key,at,data in db.execute(sql,(after,pending)):
    try: item=json.loads(data)
    except ValueError: continue
    if not isinstance(item,dict): continue
    item={k:item.get(k) for k in ['command','cwd','exitCode','status','startedAtMs','aggregatedOutput','image']}
    item['aggregatedOutput']=(item.get('aggregatedOutput') or '')[:8192]
    print(json.dumps([seq,thread,key,at,item],ensure_ascii=True))
db.close()
`;

async function* records(file, after, pending, projection=sql) {
  const match = /^\\\\(?:wsl\.localhost|wsl\$)\\Ubuntu\\home\\([\w-]+)\\\.codex\\thread_history_1\.sqlite$/i.exec(file);
  if (match) {
    const child = spawn(join(process.env.SystemRoot,'System32','wsl.exe'),
      ['-d','Ubuntu','-e','/usr/bin/python3','-I','-c',bridge], {
        windowsHide:true,stdio:['pipe','pipe','ignore'],timeout:75000
      });
    const done = once(child,'close').catch(()=>[-1]);
    child.stdin.on('error',()=>{});
    child.stdin.end(JSON.stringify([match[1],after,pending,projection]));
    try {
      for await (const line of createInterface({input:child.stdout,crlfDelay:Infinity})) yield JSON.parse(line);
      if ((await done)[0] !== 0) throw Error('Ubuntu command history unavailable');
    } finally { if (child.exitCode === null) child.kill(); }
    return;
  }
  const db = new DatabaseSync(file,{readOnly:true,enableDoubleQuotedStringLiterals:false});
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=2000');
    const query=db.prepare(projection);
    query.setReturnArrays(true);
    for (const [seq,thread,key,at,data] of query.iterate(after,pending)) {
      let item;
      try { item=JSON.parse(data); } catch { continue; }
      yield [seq,thread,key,at,item];
    }
  } finally { db.close(); }
}

// A fixed second projection for dataset discovery. Never return diffs, tool
// output or conversation history. The caller extracts paths and drops text.
const datasetSQL=`SELECT rowid,thread_id,item_type,created_at_ms,
  json_object('status',json_extract(item_json,'$.status'),
              'exitCode',json_extract(item_json,'$.exitCode'),
              'cwd',json_extract(item_json,'$.cwd'),
              'command',CASE item_type
    WHEN 'commandExecution' THEN substr(json_extract(item_json,'$.command'),1,262145)
    WHEN 'agentMessage' THEN CASE WHEN json_extract(item_json,'$.phase')='final_answer'
      THEN substr(json_extract(item_json,'$.text'),1,65536) END
    WHEN 'fileChange' THEN (SELECT group_concat('*** Update File: '||json_extract(j.value,'$.path'),char(10))
      FROM json_each(item_json,'$.changes') AS j WHERE j.type='object'
      AND lower(coalesce(json_extract(j.value,'$.kind.type'),json_extract(j.value,'$.kind'))) IN ('add','update','create','modify')
      AND instr(json_extract(j.value,'$.path'),char(10))=0 AND instr(json_extract(j.value,'$.path'),char(13))=0)
    END)
  FROM thread_items WHERE (rowid>? OR rowid IN (SELECT value FROM json_each(?)))
    AND item_type IN ('commandExecution','fileChange','agentMessage') AND json_valid(item_json) ORDER BY rowid`;
export function datasetRecords(file,after,pending){
  return records(file,after,JSON.stringify(pending),datasetSQL);
}
// Resolve a small list of exact historical row references through the same
// read-only local/Ubuntu bridge. No item payload or message text is selected.
export function sessionRows(file,ids){
  return records(file,0,JSON.stringify(ids),
    "SELECT rowid,thread_id,NULL,created_at_ms,'{}' FROM thread_items WHERE ?=0 AND rowid IN (SELECT value FROM json_each(?))");
}
export function commandText(raw) {
  if (typeof raw !== 'string' || raw.length>10000) return '';
  // The execution projection serializes the shell argv into a display line.
  const wrapper = /^(?:"(?:[a-z]:\\[^"\r\n]+\\)?(?:pwsh|powershell|cmd)\.exe"|(?:\/[\w.-]+)*\/(?:ba|da|z)?sh|(?:ba|z)?sh|(?:[a-z]:\\[\w.\\-]+\\)?(?:pwsh|powershell|cmd)(?:\.exe)?)(?:\s+-(?:noprofile|nologo|noninteractive))*\s+(?:-command|-[a-z]*c|\/c)\s+/i.exec(raw);
  if (!wrapper) return raw;
  const s = raw.slice(wrapper[0].length).trim();
  // Codex serializes one argument as adjacent single- and double-quoted
  // spans. A literal apostrophe can switch the outer quote mid-command.
  // Read only those spans, with no interpolation or shell execution.
  if (!/^['"]/.test(s)) return s;
  let value='', i=0;
  while(i<s.length){
    const quote=s[i++];
    if(quote!=="'" && quote!=='"')return s;
    while(i<s.length && s[i]!==quote){
      if(quote==='"' && s[i]==='\\' && /["\\$\x60]/.test(s[i+1])) i++;
      value+=s[i++];
    }
    if(i===s.length)return s;
    i++;
  }
  return value;
}

export async function scanCommands(root, before, consume, onImage) {
  const file=databasePath(root);
  if (!file) return;
  const stat=await lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e;});
  if (!stat) return;
  await assertDirectory(dirname(file));
  if (!stat.isFile()) throw Error('Invalid Codex database');
  const id=String(stat.ino)+'/'+stat.birthtimeMs;
  const state=before?.id===id?before:{id,after:0,threads:[],commands:0};
  const threads=new Set(state.threads);
  const pending=[];
  let after=state.after, count=0;
  for await (const [seq,thread,key,at,item] of records(file,state.after,JSON.stringify(state.pending||[]))) {
    after=Math.max(after,seq);
    if (!item || !/^[\w.-]{1,160}$/.test(key) || !/^[\w.-]{1,160}$/.test(thread)) continue;
    if (!['completed','failed','cancelled','canceled','declined'].includes(item.status)) {
      if (['inProgress','running','pending','generating'].includes(item.status))pending.push(seq);
      continue;
    }
    const timestamp=Number(item.startedAtMs || at);
    if(item.image){
      // Only a completed image in the fixed Codex output tree is eligible.
      const path=typeof item.image==='string'?item.image.replace(/^\\\\\?\\/,''):'';
      if(item.status==='completed' && /^(?:[a-z]:[\\/]Users[\\/]|\/home\/|\/Users\/)[\w .-]+[\\/]\.codex[\\/]generated_images[\\/][a-f0-9-]{36}[\\/](?:(?:[a-z]{4}-)?[a-f0-9-]{36}|ig_[a-f0-9]{32,80})\.(?:png|webp|jpe?g)$/i.test(path))
        onImage?.(thread,key,seq,timestamp,path);
      continue;
    }
    const command=commandText(item.command);
    if(!command || command.length>8192)continue;
    consume(thread,seq,
      {type:'function_call',name:'exec_command',timestamp,call_id:key,arguments:{cmd:command,workdir:item.cwd}},
      {type:'function_call_output',timestamp,call_id:key,status:item.status,exit_code:item.exitCode,
        output:typeof item.aggregatedOutput==='string'?item.aggregatedOutput.slice(0,8192):''});
    threads.add(createHash('sha256').update(thread).digest('hex').slice(0,20));
    count++;
  }
  // An in-progress record can finish in place. Revisit it on the next pass.
  return {id,after,pending,threads:[...threads],commands:state.commands+count};
}
