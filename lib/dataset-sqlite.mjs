// Finite query vocabulary: browse one ordinary table, filter by literal text,
// sort by one of its visible fields and fetch a page. No SQL crosses the API.
import {execFile} from 'node:child_process';
import {lstatSync} from 'node:fs';
import {dirname,isAbsolute,join,normalize} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {promisify} from 'node:util';

import {comparisonFilter} from './dataset-match.mjs';

const run=promisify(execFile);
const worker=fileURLToPath(import.meta.url);
const errors={
  file:'Choose an existing, unlinked local SQLite file.',
  busy:'This database is changing or has an active journal. Try again after its writer closes.',
  table:'Choose an available SQLite table. Views and virtual tables cannot be queried here.',
  empty:'No ordinary SQLite tables are available.',
  column:'Choose a visible column in this table.',
  wide:'This database exceeds the preview limits for tables or columns.',
  unavailable:'Start Ubuntu and try the query again.',
  timeout:'This query exceeded the preview budget. Try a smaller table or a simpler filter.',
  check:'This field exceeds the verification limit or uses unsupported binary data. Its matches are unknown.',
  invalid:'Cannot read this SQLite database. Check its format and whether it is encrypted or locked.'
};
function fail(code){throw Error(errors[code]);}
function queryOptions(input){
  if(!input||typeof input!=='object'||Array.isArray(input)||'sql' in input||'where' in input)
    throw Error('Use table, search and sort controls for SQLite queries.');
  const {table='',search='',column='',sort='',desc=false,offset=0,limit=50}=input;
  if(![table,search,column,sort].every(s=>typeof s==='string'&&s.length<=256&&!s.includes('\0'))||
     typeof desc!=='boolean'||!Number.isSafeInteger(offset)||offset<0||
     !Number.isSafeInteger(limit)||limit<1)throw Error('Invalid SQLite filter or page.');
  const result={table,search,column,sort,desc,offset,limit:Math.min(limit,100)};
  if(input.probe){
    if(!column||!Number.isInteger(input.probe)||input.probe<1||input.probe>100000)fail('check');
    result.probe=input.probe;
    result.sampleOnly=input.sampleOnly===true;
  }
  if(input.selection){
    const {rows,stamp}=input.selection;
    if(typeof stamp!=='string'||!Array.isArray(rows)||rows.length>100000||
       !rows.every(i=>Number.isInteger(i)&&i>=1&&i<=100000))fail('check');
    result.selection={rows,stamp};
  }
  return result;
}

function checkFile(file){
  for(let dir=dirname(file);dir!==dirname(dir);dir=dirname(dir))
    if(!lstatSync(dir).isDirectory())fail('file');
  const info=lstatSync(file,{bigint:true});
  if(!info.isFile()||info.nlink!==1n||!info.size)fail('file');
  for(const suffix of ['-wal','-journal']){
    const log=lstatSync(file+suffix,{throwIfNoEntry:false});
    if(log&&(!log.isFile()||log.size))fail('busy');
  }
  return [info.dev,info.ino,info.size,info.mtimeNs,info.ctimeNs].join(':');
}

const quote=name=>'"'+name.replaceAll('"','""')+'"';
const field=name=>'d.'+quote(name);
const allowed=name=>name&&name.length<=256&&!/[\x00-\x1f\x7f]/.test(name);
const setup='PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY; PRAGMA hard_heap_limit=100663296;';

// Keep JSON values intact for the desktop formatter, without parsing and
// re-serializing numbers. Bound both an individual cell and the entire page.
const jsonChars=128*1024,extraChars=768*1024;
const declaredJSON=type=>/^JSONB?$/i.test(type.trim());
const structured=s=>/^\s*[\[{]/.test(s);
function boundedRows(rows,types){
  let remaining=extraChars;
  return Array.from(rows,row=>row.map((value,i)=>{
    if(value.length>513){
      if(value.length>remaining||value.length>jsonChars||!(declaredJSON(types[i])||structured(value)))
        return value.slice(0,1026);
      remaining-=value.length;
    }
    return value;
  }));
}

// Use SQLite's own strict JSONB validator. The legacy one-argument form
// accepts some text blobs. Only declared JSON fields may contain binary
// scalars, as arbitrary one-byte blobs can also represent a JSON scalar.
function displaySQL(c,declared,binary){
  const blob=binary?"CASE WHEN length("+c+")>"+jsonChars+" THEN NULL WHEN json_valid("+c+",8) THEN "+
    (declared?'json('+c+')':"CASE WHEN json_type("+c+") IN ('array','object') THEN json("+c+") END")+" END":'NULL';
  return "CASE WHEN typeof("+c+")='blob' THEN "+blob+" ELSE CAST("+c+" AS TEXT) END";
}
const projectSQL=(c,value)=>"substr(coalesce("+value+",CASE WHEN typeof("+c+")='blob' THEN '[BLOB]' ELSE '' END),1,"+(jsonChars+1)+")";
// Only short text, identifiers and bounded JSON objects are candidates.
// A sample is a fixed worker operation. Callers cannot supply a projection.
function sampleSQL(c,binary){
  const text='CAST('+c+' AS TEXT)';
  const json=binary?'WHEN typeof('+c+")='blob' AND length("+c+")<=32768 THEN CASE WHEN json_valid("+c+",8) THEN json("+c+") END ":'';
  return 'CASE '+json+"WHEN typeof("+c+") IN ('text','integer') AND length(CAST("+c+" AS BLOB))<=32768 THEN CASE WHEN length("+text+")<=192 OR substr(ltrim("+text+"),1,1)='{' THEN "+text+" END END";
}
export async function sampleSQLite(file){
  const out=await workerQuery(file,{sample:true});
  if(out.error)fail(out.error);
  return out;
}

const countBudget=18000;

// Run in a short-lived process. The SQLite heap limit is process-wide. The
// immutable URI prevents read-only SQLite from creating WAL/SHM sidecars.
async function local(file,q){
  const {DatabaseSync}=await import('node:sqlite');
  const before=checkFile(file);
  const db=new DatabaseSync(pathToFileURL(file).href+'?mode=ro&immutable=1',{
    readOnly:true,allowExtension:false,enableDoubleQuotedStringLiterals:false
  });
  try{
    db.exec(setup);
    db.function('board_fold',{directOnly:true},s=>s?.toLowerCase()??null);
    const tables=[],withoutRowid=new Set();
    // WITHOUT ROWID can still use a covering secondary index with NOT INDEXED.
    // Order the sample, one-column probe and selected ordinals identically.
    function scanOrder(table,fields){
      if(!withoutRowid.has(table))return '';
      const pk=fields.filter(c=>c.pk).sort((a,b)=>a.pk-b.pk);
      if(!pk.length)fail('check');
      return ' ORDER BY '+pk.map(c=>field(c.name)).join(',');
    }
    for(const entry of db.prepare('PRAGMA main.table_list').iterate()){
      if(entry.wr)withoutRowid.add(entry.name);
      if(entry.type==='table'&&!/^sqlite_/i.test(entry.name)&&allowed(entry.name))tables.push(entry.name);
      if(tables.length>256)fail('wide');
    }
    tables.sort();
    if(!tables.length)fail('empty');
    if(q?.sample===true){
      const samples=[];
      let bytes=5*1024*1024,cells=220000,partial=tables.length>16;
      let binary=false;
      try{db.prepare('SELECT json_valid(NULL,8)').get();binary=true;}catch{}
      for(const table of tables.slice(0,16)){
        if(bytes<=0||cells<=0){partial=true;break;}
        const fields=db.prepare('PRAGMA main.table_xinfo('+quote(table)+')').all().filter(c=>!c.hidden);
        if(!fields.length||fields.length>128||fields.some(c=>!allowed(c.name))){partial=true;continue;}
        const columns=fields.map(c=>c.name),rows=[];
        const initial=bytes;
        const projection=fields.map(c=>sampleSQL(field(c.name),binary)).join(',');
        const q=db.prepare('SELECT '+projection+' FROM main.'+quote(table)+' d NOT INDEXED'+scanOrder(table,fields)+' LIMIT 2049');
        q.setReturnArrays(true);
        let clipped=false;
        for(const row of q.iterate()){
          if(rows.length>=2048||cells<columns.length){clipped=partial=true;break;}
          const size=Buffer.byteLength(JSON.stringify(row))+1;
          if(size>bytes||initial-bytes+size>3*1024*1024){clipped=partial=true;break;}
          bytes-=size;cells-=columns.length;rows.push(row);
        }
        samples.push({table,columns,rows,clipped});
      }
      if(before!==checkFile(file))fail('busy');
      return {samples,partial};
    }
    if(q===null){
      // Emit each completed count before trying a potentially slow table.
      // The parent can still use earlier answers if it stops this worker.
      const end=Date.now()+countBudget;
      console.log(JSON.stringify({tables}));
      for(const name of tables){
        if(Date.now()>end)break;
        let n=null;
        try{n=db.prepare('SELECT count(*) n FROM main.'+quote(name)).get().n;}
        catch{/* Leave unavailable counts unknown, never label them zero. */}
        if(before!==checkFile(file))fail('busy');
        console.log(JSON.stringify(n));
      }
      return;
    }
    // Keep empty tables selectable, but show useful rows on first open.
    const table=q.table||tables.find(name=>db.prepare('SELECT 1 FROM main.'+quote(name)+' LIMIT 1').get())||tables[0];
    if(!tables.includes(table))fail('table');
    const fields=db.prepare('PRAGMA main.table_xinfo('+quote(table)+')').all().filter(c=>!c.hidden);
    const columns=fields.map(c=>c.name),types=fields.map(c=>(c.type||'ANY').slice(0,64));
    if(!columns.length||columns.length>128||!columns.every(allowed))fail('wide');
    if([q.column,q.sort].some(c=>c&&!columns.includes(c)))fail('column');
    const limit=Math.min(q.limit,Math.floor(1200/columns.length));
    let binary=false;
    try{db.prepare('SELECT json_valid(NULL,8)').get();binary=true;}catch{/* Older SQLite. */}
    const display=columns.map((name,i)=>displaySQL(field(name),declaredJSON(types[i]),binary));
    // Only the chosen field crosses the worker boundary. Both platforms use
    // the same JS matcher and the same table scan order as the initial sample.
    if(q.probe){
      const c=field(q.column),raw=q.sampleOnly?sampleSQL(c,binary):display[columns.indexOf(q.column)];
      const sql='SELECT '+raw+',typeof('+c+")='blob' FROM main."+quote(table)+' d NOT INDEXED'+scanOrder(table,fields)+' LIMIT ?';
      const stmt=db.prepare(sql);stmt.setReturnArrays(true);
      const values=[];
      let bytes=8*1024*1024;
      for(const [v,blob] of stmt.iterate(q.probe+Number(!q.sampleOnly))){
        if(!q.sampleOnly&&blob&&v==null)fail('check');
        if(values.length===q.probe||(bytes-=Buffer.byteLength(JSON.stringify(v))+1)<0)fail('check');
        values.push(v);
      }
      if(before!==checkFile(file))fail('busy');
      return {values,stamp:before};
    }
    const filters=q.search?(q.column?[display[columns.indexOf(q.column)]]:display):[];
    const values=filters.map(()=>q.search.toLowerCase());
    const tests=filters.map(c=>'instr(board_fold('+c+'),?)');
    let from=' FROM main.'+quote(table)+' d'+(tests.length?' WHERE '+tests.join(' OR '):'');
    if(q.selection){
      if(before!==q.selection.stamp)fail('busy');
      let alias='_board_position';
      while(columns.some(n=>n.toLowerCase()===alias))alias+='_';
      const selected=new Set(q.selection.rows);
      db.function('board_selected',{directOnly:true},i=>Number(selected.has(i)));
      const ordering=scanOrder(table,fields);
      from=' FROM (SELECT *, row_number() OVER ('+ordering+') AS '+alias+' FROM main.'+quote(table)+
        ' d NOT INDEXED'+ordering+' LIMIT ?) d WHERE board_selected(d.'+alias+')';
      values.splice(0,values.length,q.selection.rows.at(-1)??0);
    }
    const order=q.sort?' ORDER BY '+field(q.sort)+' COLLATE NOCASE'+(q.desc?' DESC':' ASC'):'';
    const projection=columns.map((name,i)=>projectSQL(field(name),display[i]));
    const total=db.prepare('SELECT count(*) n'+from).get(...values).n;
    const statement=db.prepare('SELECT '+projection.join(',')+from+order+' LIMIT ? OFFSET ?');
    statement.setReturnArrays(true);
    const rows=boundedRows(statement.iterate(...values,limit,q.offset),types);
    if(before!==checkFile(file))fail('busy');
    return {tables,table,columns,types,rows,total,offset:q.offset,limit};
  }finally{db.close();}
}

if(process.argv[1]===worker&&process.argv[2]==='--sqlite-preview'){
  let json='';
  for await(const chunk of process.stdin.setEncoding('utf8'))json+=chunk;
  try{
    const {file,request}=JSON.parse(json);
    const result=await local(file,request===null?null:request?.sample===true?{sample:true}:queryOptions(request));
    if(result)console.log(JSON.stringify(result));
  }catch(e){
    const error=Object.keys(errors).find(k=>errors[k]===e.message);
    console.log(JSON.stringify({error:error||(e.code==='ENOENT'?'file':'invalid')}));
  }
}

// SQLite locks and Linux file identity should be checked inside Ubuntu. Mirror
// the same constrained operations there. The bridge and interpreter are fixed;
// only a file path and validated structured filters are sent on stdin.
const bridge=String.raw`
import base64, json, os, pwd, re, signal, sqlite3, stat, sys, time
from pathlib import Path

def fail(code):
    print(json.dumps(dict(error=code)))
    raise SystemExit

def check_file(path):
    home=Path(pwd.getpwuid(os.geteuid()).pw_dir)
    if os.geteuid()==0 or home not in path.parents or path.resolve(strict=True)!=path:
        fail('file')
    info=path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_nlink!=1 or not info.st_size:
        fail('file')
    for suffix in ('-wal','-journal'):
        try:
            log=Path(str(path)+suffix).lstat()
            if not stat.S_ISREG(log.st_mode) or log.st_size: fail('busy')
        except FileNotFoundError: pass
    return info.st_dev,info.st_ino,info.st_size,info.st_mtime_ns,info.st_ctime_ns

def quote(name): return '"'+name.replace('"','""')+'"'
def field(name): return 'd.'+quote(name)
def allowed(name): return name and len(name)<=256 and not re.search(r'[\x00-\x1f\x7f]',name)

sample_sql=${JSON.stringify(sampleSQL('@field@',true))}
sample_old=${JSON.stringify(sampleSQL('@field@',false))}

def explore(db,q):
    db.executescript('${setup}')
    db.create_function('board_fold',1,lambda text: text.lower() if text else text)
    tables,without_rowid=[],set()
    def scan_order(table,fields):
        if table not in without_rowid: return ''
        pk=sorted([f for f in fields if f[5]],key=lambda f:f[5])
        if not pk: fail('check')
        return ' ORDER BY '+','.join(field(f[1]) for f in pk)
    for _,name,kind,_,wr,_ in db.execute('PRAGMA main.table_list'):
        if wr: without_rowid.add(name)
        if kind=='table' and not name.lower().startswith('sqlite_') and allowed(name): tables.append(name)
        if len(tables)>256: fail('wide')
    tables.sort()
    if not tables: fail('empty')
    if q and q.get('sample') is True:
        samples=[]
        left,cells,partial=5*1024*1024,220000,len(tables)>16
        try:
            db.execute('SELECT json_valid(NULL,8)').fetchone()
            binary=True
        except sqlite3.Error: binary=False
        for table in tables[:16]:
            if left<=0 or cells<=0:
                partial=True
                break
            fields=[f for f in db.execute('PRAGMA main.table_xinfo('+quote(table)+')') if not f[6]]
            cols=[f[1] for f in fields]
            if not cols or len(cols)>128 or not all(allowed(c) for c in cols):
                partial=True
                continue
            expr=sample_sql if binary else sample_old
            projection=','.join(expr.replace('@field@',field(c)) for c in cols)
            rows,clipped,initial=[],False,left
            for row in db.execute('SELECT '+projection+' FROM main.'+quote(table)+' d NOT INDEXED'+scan_order(table,fields)+' LIMIT 2049'):
                size=len(json.dumps(row,ensure_ascii=False).encode('utf-8'))+1
                if len(rows)>=2048 or cells<len(cols) or size>left or initial-left+size>3*1024*1024:
                    clipped=partial=True
                    break
                rows.append(row)
                cells-=len(cols)
                left-=size
            samples.append(dict(table=table,columns=cols,rows=rows,clipped=clipped))
        return dict(samples=samples,partial=partial)
    if q is None:
        end=time.monotonic()+${countBudget/1000}
        print(json.dumps(dict(tables=tables)),flush=True)
        for name in tables:
            if time.monotonic()>end: break
            try: n=db.execute('SELECT count(*) FROM main.'+quote(name)).fetchone()[0]
            except sqlite3.Error: n=None
            if before!=check_file(path): fail('busy')
            print(json.dumps(n),flush=True)
        return
    table=q['table'] or next((name for name in tables
        if db.execute('SELECT 1 FROM main.'+quote(name)+' LIMIT 1').fetchone()),tables[0])
    if table not in tables: fail('table')
    fields=[r for r in db.execute('PRAGMA main.table_xinfo('+quote(table)+')') if not r[6]]
    columns=[r[1] for r in fields]
    types=[(r[2] or 'ANY')[:64] for r in fields]
    if not columns or len(columns)>128 or not all(map(allowed,columns)): fail('wide')
    if any(c and c not in columns for c in (q['column'],q['sort'])): fail('column')
    limit=min(q['limit'],1200//len(columns))
    try:
        db.execute('SELECT json_valid(NULL,8)').fetchone()
        binary=True
    except sqlite3.Error: binary=False
    # Share the projection with the local worker. Only quoted column names
    # replace the fixed placeholder, never query text from a caller.
    expressions=${JSON.stringify([displaySQL('@col',false,false),displaySQL('@col',false,true),displaySQL('@col',true,true)])}
    display=[expressions[0 if not binary else 2 if t.strip().upper() in ('JSON','JSONB') else 1].replace('@col',field(name))
             for name,t in zip(columns,types)]
    if q.get('probe'):
        c=field(q['column'])
        sample=q.get('sampleOnly')
        expr=(sample_sql if binary else sample_old).replace('@field@',c) if sample else display[columns.index(q['column'])]
        values=[]
        left=8*1024*1024
        for v,blob in db.execute('SELECT '+expr+',typeof('+c+")='blob' FROM main."+quote(table)+' d NOT INDEXED'+scan_order(table,fields)+' LIMIT ?',(q['probe']+int(not sample),)):
            if not sample and blob and v is None: fail('check')
            left-=len(json.dumps(v,ensure_ascii=False).encode('utf-8'))+1
            if len(values)==q['probe'] or left<0: fail('check')
            values.append(v)
        return dict(values=values,stamp=str(before))
    filters=([display[columns.index(q['column'])]] if q['column'] else display) if q['search'] else []
    values=[q['search'].lower()]*len(filters)
    tests=['instr(board_fold('+c+'),?)' for c in filters]
    source=' FROM main.'+quote(table)+' d'+(' WHERE '+' OR '.join(tests) if tests else '')
    if q.get('selection'):
        if str(before)!=q['selection']['stamp']: fail('busy')
        alias='_board_position'
        while alias in [c.lower() for c in columns]: alias+='_'
        selected=set(q['selection']['rows'])
        db.create_function('board_selected',1,lambda i: int(i in selected))
        ordering=scan_order(table,fields)
        source=' FROM (SELECT *, row_number() OVER ('+ordering+') AS '+alias+' FROM main.'+quote(table)+' d NOT INDEXED'+ordering+' LIMIT ?) d WHERE board_selected(d.'+alias+')'
        values=[max(selected,default=0)]
    order=' ORDER BY '+field(q['sort'])+' COLLATE NOCASE'+(' DESC' if q['desc'] else ' ASC') if q['sort'] else ''
    projection=["substr(coalesce("+value+",CASE WHEN typeof("+field(name)+")='blob' THEN '[BLOB]' ELSE '' END),1,${jsonChars+1})"
                for name,value in zip(columns,display)]
    # Older Ubuntu SQLite cannot decode JSONB. Forward only bounded values
    # from declared JSON columns on the selected page, never ordinary blobs.
    fallback=[i for i,t in enumerate(types) if not binary and t.strip().upper() in ('JSON','JSONB')]
    for i in fallback:
        c=field(columns[i])
        projection[i]="CASE WHEN typeof("+c+")='blob' AND length("+c+")<=${jsonChars} THEN "+c+" ELSE "+projection[i]+" END"
    total=db.execute('SELECT count(*)'+source,values).fetchone()[0]
    rows=[]
    remaining=${extraChars}
    legacy=bool(fallback and q['search'])
    for row in db.execute('SELECT '+','.join(projection)+source+order+' LIMIT ? OFFSET ?',values+[limit,q['offset']]):
        kept=[]
        for value,t in zip(row,types):
            if isinstance(value,bytes):
                legacy=True
                if len(value)>remaining: kept.append('[BLOB]')
                else:
                    remaining-=len(value)
                    kept.append(dict(jsonb=base64.b64encode(value).decode('ascii')))
                continue
            if len(value)>513:
                if len(value)>min(remaining,${jsonChars}) or not (t.strip().upper() in ('JSON','JSONB') or value.lstrip().startswith(('[','{'))):
                    value=value[:514]
                else: remaining-=len(value)
            kept.append(value)
        rows.append(kept)
    return dict(tables=tables,table=table,columns=columns,types=types,rows=rows,total=total,offset=q['offset'],limit=limit,legacy=legacy)

try:
    payload=json.load(sys.stdin.buffer)
    signal.alarm(20 if payload['request'] is None else 10)
    path=Path(payload['file'])
    before=check_file(path)
    db=sqlite3.connect(path.as_uri()+'?mode=ro&immutable=1',uri=True,timeout=0)
    try: result=explore(db,payload['request'])
    finally: db.close()
    if before!=check_file(path): fail('busy')
    if result is not None: sys.stdout.buffer.write(json.dumps(result,ensure_ascii=False).encode('utf-8'))
except OSError: fail('file')
except (ValueError,RuntimeError,sqlite3.Error): fail('invalid')
`;

function decodeCounts(output,timedOut){
  // Ignore any incomplete last frame when the worker hit its time budget.
  const lines=output.split('\n').slice(0,-1).filter(s=>s.trim());
  if(!lines.length)fail(timedOut?'timeout':'invalid');
  const header=JSON.parse(lines.shift());
  if(header.error)fail(header.error);
  const tables=header.tables,counts=tables.map(()=>null);
  for(const [i,line] of lines.entries()){
    const n=JSON.parse(line);
    if(n?.error)fail(n.error);
    if(Number.isSafeInteger(n)&&n>=0)counts[i]=n;
  }
  return {tables,counts};
}

async function workerQuery(file,q){
  if(typeof file!=='string'||file.length>4096||/[\x00-\x1f]/.test(file)||file.split(/[\\/]/).includes('..'))fail('file');
  let exe=process.execPath,args=['--no-warnings',worker,'--sqlite-preview'];
  const wsl=process.platform==='win32'&&file.startsWith('/home/');
  if(wsl){
    exe=join(process.env.SystemRoot,'System32','wsl.exe');
    try{
      const list=await run(exe,['--list','--running','--quiet'],{encoding:'utf16le',windowsHide:true,timeout:6000});
      if(!list.stdout.split(/\r?\n/).some(s=>s.trim()==='Ubuntu'))fail('unavailable');
    }catch{fail('unavailable');}
    args=['-d','Ubuntu','--cd','/','--exec','/usr/bin/python3','-I','-S','-B','-c',bridge];
  }else{
    if(!isAbsolute(file)||/^[\\/]{2}/.test(file)||process.platform==='win32'&&(
      !/^[a-z]:[\\/]/i.test(file)||file.slice(2).includes(':')||
      file.split(/[\\/]/).some(s=>/[ .]$/.test(s)||/^(?:aux|con|prn|nul|com\d|lpt\d)(?:\.|$)/i.test(s))))fail('file');
    file=normalize(file);
  }
  let output,timedOut=false;
  try{
    const task=run(exe,args,{timeout:q===null?22000:12000,maxBuffer:16*1024*1024,windowsHide:true});
    task.child.stdin.on('error',()=>{});
    task.child.stdin.end(JSON.stringify({file,request:q}));
    output=(await task).stdout;
  }catch(e){
    timedOut=e.killed||e.code===142;
    if(q!==null||!timedOut||!e.stdout)fail(timedOut?'timeout':wsl?'unavailable':'invalid');
    output=e.stdout;
  }
  try{
    if(q===null)return decodeCounts(output,timedOut);
    return JSON.parse(output);
  }catch(e){if(e instanceof SyntaxError)fail('invalid');throw e;}
}

// Separate from page requests so large counts never block opening a table.
export async function sqliteCounts(file){
  return workerQuery(file,null);
}

function completeJSON(value,type){
  if(value.length>jsonChars||!(declaredJSON(type)||structured(value)))return false;
  try{JSON.parse(value);return true;}catch{return false;}
}

// Decode with the bundled SQLite in memory. Ubuntu retains ownership of
// the database and all file checks. Invalid payloads remain masked.
async function decodeLegacyJSONB(result){
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(':memory:',{allowExtension:false});
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    const decode=db.prepare('SELECT CASE WHEN json_valid($payload,8) THEN json($payload) END AS value');
    let remaining=extraChars;
    for(const row of result.rows){
      for(const [i,cell] of row.entries()){
        if(typeof cell==='string'){
          if(cell.length>513)remaining-=cell.length;
          continue;
        }
        row[i]='[BLOB]';
        if(!declaredJSON(result.types[i])||typeof cell?.jsonb!=='string')continue;
        const bytes=Buffer.from(cell.jsonb,'base64');
        if(!bytes.length||bytes.length>jsonChars)continue;
        try{
          const value=decode.get({$payload:bytes}).value;
          if(value&&value.length<=jsonChars&&value.length<=remaining){
            row[i]=value;remaining-=value.length;
          }
        }catch{/* Leave malformed values hidden. */}
      }
    }
  }finally{db.close();}
}

export async function querySQLite(file,request={}){
  const q=queryOptions(request);
  const matches=comparisonFilter(request);
  if(matches){
    const {rows}=request.match;
    const field=await workerQuery(file,{...q,probe:rows||100000,sampleOnly:!!rows});
    if(field.error)fail(field.error);
    q.selection={stamp:field.stamp,rows:[]};
    field.values.forEach((v,i)=>{if(matches(v))q.selection.rows.push(i+1);});
    q.search='';
  }
  const result=await workerQuery(file,q);
  if(result.error)fail(result.error);
  if(result.legacy){
    await decodeLegacyJSONB(result);
    result.notice='Ubuntu SQLite cannot filter binary JSON values. Search covers text in this table.';
  }
  delete result.legacy;
  let clipped=false;
  for(const row of result.rows){
    for(let i=0;i<row.length;i++){
      if(row[i].length<=512||completeJSON(row[i],result.types[i]))continue;
      const chars=Array.from(row[i].slice(0,1026));
      if(chars.length>512){
        row[i]=chars.slice(0,511).join('')+'…';
        clipped=true;
      }
    }
  }
  if(clipped)result.notice=[result.notice,'Long values are shortened in this preview. Search includes full text values.'].filter(Boolean).join(' ');
  return result;
}
