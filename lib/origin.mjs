import {execFile} from 'node:child_process';
import {lstat} from 'node:fs/promises';
import {dirname, isAbsolute, join, resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {promisify} from 'node:util';
import {databasePath} from './codex-db.mjs';
import {assertDirectory} from './sources.mjs';

// Desktop and TUI can both report source="vscode". Only explicit client
// metadata can identify the desktop app. Never display arbitrary originators.
export function originLabel(originator) {
  if (typeof originator !== 'string' || originator.length > 64) return '';
  switch (originator.trim().toLowerCase().replace(/[-_]/g,' ')) {
    case 'codex desktop': return 'Codex Desktop';
    case 'codex cli': case 'codex cli rs': case 'codex tui': case 'codex exec': return 'Codex CLI';
    case 'codex vscode': case 'codex vs code': return 'Codex VS Code';
    default: return '';
  }
}

// Keep the state store optional, and restrict projection to the two small
// metadata fields. No session titles, first messages, or source objects.
const query = hasSource => "SELECT id, substr(originator,1,65)" +
  (hasSource ? ", CASE WHEN source IN ('cli','exec') THEN 'cli' END" : "") +
  " FROM threads WHERE length(id) BETWEEN 1 AND 160 ORDER BY id DESC LIMIT 50000";
const record = (map, [id, origin, source]) => {
  if (typeof id !== 'string' || !/^[\w.-]{1,160}$/.test(id)) return;
  const label=originLabel(origin) || (!origin && source==='cli' ? 'Codex CLI' : '');
  if (label) map.set(id,label);
};

const run = promisify(execFile);
const ubuntu = /^\\\\(?:wsl\.localhost|wsl\$)\\Ubuntu\\home\\([\w-]+)\\\.codex\\sessions$/i;
const bridge = String.raw`
import json, pathlib, sqlite3, sys
home = pathlib.Path('/home') / sys.argv[1]
path = home / '.codex' / 'state_5.sqlite'
if home != pathlib.Path.home() or path.resolve(strict=True) != path or (path.parent / 'sessions').is_symlink():
    raise ValueError('invalid local source')
if any(pathlib.Path(str(path)+suffix).is_symlink() for suffix in ('-wal','-shm','-journal')):
    raise ValueError('linked database file')
db=sqlite3.connect(path.as_uri()+'?mode=ro', uri=True, timeout=1)
db.execute('PRAGMA trusted_schema=OFF')
has_source=any(row[1]=='source' for row in db.execute('PRAGMA table_info(threads)'))
for fields in db.execute(${JSON.stringify(query(true))} if has_source else ${JSON.stringify(query(false))}):
    print(json.dumps(fields,ensure_ascii=True))
db.close()
`;

async function ubuntuOrigins(root) {
  const user=ubuntu.exec(root)?.[1];
  const result=new Map();
  if (!user || process.platform!=='win32') return result;
  // Even stat() against a UNC path could start the distribution. Check first.
  const exe=join(process.env.SystemRoot||'C:\\Windows','System32','wsl.exe');
  const options={windowsHide:true,timeout:6000,maxBuffer:16*1024*1024};
  const running=await run(exe,['--list','--running','--quiet'],{...options,encoding:'utf16le'});
  if(!running.stdout.split(/\r?\n/).some(line=>line.trim()==='Ubuntu'))return result;
  const {stdout}=await run(exe,['-d','Ubuntu','-e','/usr/bin/python3','-I','-c',bridge,user],options);
  for(const line of stdout.split(/\r?\n/))if(line)record(result,JSON.parse(line));
  return result;
}

export async function codexOrigins(root) {
  if(typeof root!=='string' || !isAbsolute(root))return new Map();
  try {
    if(/^[\\/]{2}/.test(root))return await ubuntuOrigins(root);
    const history=databasePath(resolve(root));
    if(!history)return new Map();
    const dir=dirname(history);
    await assertDirectory(dir);
    const session=await lstat(root).catch(e=>{if(e.code!=='ENOENT')throw e;});
    if(session && !session.isDirectory())return new Map();
    const file=join(dir,'state_5.sqlite');
    if(!(await lstat(file)).isFile())return new Map();
    for(const suffix of ['-wal','-shm','-journal']){
      const sidecar=await lstat(file+suffix).catch(e=>{if(e.code!=='ENOENT')throw e;});
      if(sidecar && !sidecar.isFile())return new Map();
    }
    const db=new DatabaseSync(file,{readOnly:true,enableDoubleQuotedStringLiterals:false});
    try {
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=1000');
      const hasSource=db.prepare('PRAGMA table_info(threads)').all().some(column=>column.name==='source');
      const statement=db.prepare(query(hasSource));
      statement.setReturnArrays(true);
      const result=new Map();
      for (const fields of statement.iterate())record(result,fields);
      return result;
    } finally {db.close();}
  } catch {
    // Older, locked or unavailable state stores cannot block session parsing.
    return new Map();
  }
}
