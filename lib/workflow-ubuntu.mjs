import {execFile} from 'node:child_process';
import {join} from 'node:path';
import {promisify} from 'node:util';

const run=promisify(execFile);
const ubuntu=/^\\\\(?:wsl\.localhost|wsl\$)\\Ubuntu\\home\\([\w-]{1,64})\\\.codex\\sessions$/i;

// Keep the projection separate from opening the real database so tests can
// exercise the exact queries against a synthetic in-memory SQLite fixture.
export const ubuntuWorkflowProjection=String.raw`
import json, re

link=re.compile(r'\]\(\s*(?:<([^<>\r\n]{1,1500})>|([^()\s]{1,1500}))\s*\)')
local=re.compile(r'(?:[a-zA-Z]:[\\/]|/(?!/))[\w /\\()_.+%-]+')
script=re.compile(r'\.(?:py|[cm]?js|ps1|sh|cmd|bat)\b',re.I)
tool=re.compile(r'^(?:\./|/(?:home|mnt)/)(?:[\w.-]+/)*(?:tools|scripts|bin)/[a-z][\w-]{2,80}$',re.I)
shell=re.compile(r'''^(?:"(?:[a-z]:\\[^"\r\n]+\\)?(?:pwsh|powershell|cmd)\.exe"|(?:/[\w.-]+)*/(?:ba|da|z)?sh|(?:ba|z)?sh|(?:[a-z]:\\[\w.\\-]+\\)?(?:pwsh|powershell|cmd)(?:\.exe)?)(?:\s+-(?:noprofile|nologo|noninteractive))*\s+(?:-command|-[a-z]*c|/c)\s+''',re.I)
runner=re.compile(r'''^(?:uv|py|python(?:3(?:\.\d+)?)?|node(?:js)?|powershell|pwsh|cmd|(?:ba|z)?sh)(?:\.exe)?$''',re.I)

def candidate(value):
    # Avoid shipping large heredocs, diagnostics and search results that only
    # mention a script. The board applies its full classifier to the original.
    if not isinstance(value,str) or len(value)>10000: return False
    body=shell.sub('',value,1).strip(" \r\n\t'\"").lstrip('&').lstrip()
    if re.search(r'[\r\n|<>;$%{}#!*?^]',body): return False
    if not script.search(body):
        return any(tool.fullmatch(token.strip("'\"")) for token in body.split()[:2])
    first=re.split(r'\s+',body,1)[0].strip("'\"")
    return bool(runner.fullmatch(re.split(r'[/\\]',first)[-1]) or script.search(first) or '/' in first or '\\' in first)

def destinations(text):
    found=[]
    size=0
    for m in link.finditer(text):
        path=m[1] or m[2]
        if not local.fullmatch(path): continue
        size+=len(path)+6
        if size>65536: break
        found.append('](<'+path+'>)')
    return '\n'.join(found)

changed="""
SELECT rowid,thread_id,turn_id FROM thread_items
 WHERE (rowid>? OR rowid IN (SELECT value FROM json_each(?)))
 AND item_type IN ('commandExecution','agentMessage')
 AND length(thread_id) BETWEEN 1 AND 160 AND length(turn_id) BETWEEN 1 AND 160
 ORDER BY rowid LIMIT 100000"""
turn="""
SELECT rowid,item_type,created_at_ms,
 CASE WHEN item_type='commandExecution' THEN json_extract(item_json,'$.command')
      WHEN json_extract(item_json,'$.phase')='final_answer'
      THEN substr(json_extract(item_json,'$.text'),1,65536) END,
 json_extract(item_json,'$.cwd'),json_extract(item_json,'$.exitCode'),json_extract(item_json,'$.status')
 FROM thread_items WHERE thread_id=? AND turn_id=?
 AND item_type IN ('commandExecution','agentMessage')
 AND length(item_json)<=1048576 AND json_valid(item_json) ORDER BY rowid"""

def project(db,after,pending):
    fields={col[1] for col in db.execute('PRAGMA table_info(thread_items)')}
    if not {'thread_id','turn_id','item_type','created_at_ms','item_json'}<=fields:
        return None
    # A replaced Ubuntu database can reuse its path with a smaller rowid range.
    if after and db.execute('SELECT coalesce(max(rowid),0) FROM thread_items').fetchone()[0]<after:
        after,pending=0,[]
    # Revisit the whole turn for a late answer or an in-place command update.
    # First changed row per turn is a safe resumption point if the batch fills.
    keys={}
    last=after
    for seq,thread,tid in db.execute(changed,(after,json.dumps(pending))):
        if len(keys)>=4096: break
        last=max(last,seq)
        if all(isinstance(s,str) and re.fullmatch(r'[\w.-]{1,160}',s) for s in (thread,tid)):
            keys.setdefault((thread,tid),seq)
    rows=[]
    waiting=set()
    remaining=8*1024*1024
    for (thread,tid),first in keys.items():
        batch=[]
        for seq,kind,at,value,cwd,code,status in db.execute(turn,(thread,tid)):
            if kind=='commandExecution':
                if status in ('running','pending','inProgress'):
                    waiting.add(seq)
                    continue
                if status not in ('completed','failed','cancelled','canceled'): continue
                if not candidate(value): continue
                if not isinstance(cwd,str) or len(cwd)>512: continue
                if type(code) is not int: code=None
            else:
                # Only link destinations from final answers after a candidate
                # command may leave Ubuntu. Never copy prose, labels or outputs.
                if not batch or not isinstance(value,str): continue
                value=destinations(value)
                if not value: continue
                cwd=code=status=None
            if not isinstance(at,int): continue
            row=dict(rowid=seq,thread_id=thread,turn_id=tid,item_type=kind,
                     created_at_ms=at,value=value,cwd=cwd,exitCode=code,status=status)
            remaining-=len(json.dumps(row,ensure_ascii=True))+2
            if remaining<0:
                if first<=after+1: raise ValueError('oversized turn')
                return dict(last=first-1,waiting=sorted(waiting),rows=rows)
            batch.append(row)
        rows.extend(batch)
    return dict(last=last,waiting=sorted(waiting),rows=rows)
`;

const bridge=ubuntuWorkflowProjection+String.raw`
import pathlib, sqlite3, sys
user,after,pending=json.load(sys.stdin)
home=pathlib.Path('/home')/user
path=home/'.codex'/'thread_history_1.sqlite'
if home!=pathlib.Path.home() or path.resolve(strict=True)!=path or not path.is_file():
    raise ValueError('invalid local source')
if (path.parent/'sessions').is_symlink() or any(
        pathlib.Path(str(path)+suffix).is_symlink() for suffix in ('-wal','-shm','-journal')):
    raise ValueError('linked database file')
db=sqlite3.connect(path.as_uri()+'?mode=ro',uri=True,timeout=1)
try:
    db.execute('PRAGMA trusted_schema=OFF')
    db.execute('PRAGMA query_only=ON')
    db.execute('BEGIN')
    result=project(db,after,pending)
finally:
    db.close()
print(json.dumps(result,ensure_ascii=True))
`;

export async function ubuntuWorkflowRows(root,after=0,pending=[]) {
  const user=typeof root==='string'&&ubuntu.exec(root)?.[1];
  if(!user||process.platform!=='win32'||!Number.isSafeInteger(after)||after<0||
    !Array.isArray(pending)||pending.length>100000||!pending.every(n=>Number.isSafeInteger(n)&&n>0))return;
  const exe=join(process.env.SystemRoot||'C:\\Windows','System32','wsl.exe');
  try{
    // Statting the UNC root would start a stopped distribution.
    const list=await run(exe,['--list','--running','--quiet'],{windowsHide:true,timeout:6000,encoding:'utf16le'});
    if(!list.stdout.split(/\r?\n/).some(line=>line.trim()==='Ubuntu'))return;
    const read=run(exe,['-d','Ubuntu','-e','/usr/bin/python3','-I','-B','-c',bridge],
      {windowsHide:true,timeout:30000,maxBuffer:12*1024*1024});
    read.child.stdin.on('error',()=>{});
    read.child.stdin.end(JSON.stringify([user,after,pending]));
    return JSON.parse((await read).stdout)??undefined;
  }catch{
    // Optional source, including legacy schemas without turn IDs. Never
    // advance the caller's cursor if the projection is incomplete.
    return;
  }
}
