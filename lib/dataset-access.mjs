// Read only explicitly indexed local data files. History is untrusted input.
import fs from 'node:fs';
import {win32,posix} from 'node:path';
import {execFileSync,spawn} from 'node:child_process';
const types={sqlite:'SQLite',sqlite3:'SQLite',db:'SQLite',csv:'CSV',tsv:'TSV',json:'JSON',
  jsonl:'JSONL',ndjson:'JSONL',rss:'RSS',atom:'Atom',xml:'XML'};
const fileLimit=8*1024*1024;
const delimitedLimit=128*1024*1024;
const prefixSize=8192;
const blocked=/(?:^|[\\/._ -])(?:secrets?|credentials?|private|passwords?|cookies?|auth|oauth|sessions?|login|history|tokens?|keychain|keyring|permissions|browser|autofill|vault|id_rsa|id_ed25519|api[_-]?key)(?:$|[\\/._ -])/i;
const hidden=/^(?:node_modules|__pycache__|appdata|windows|system32|programdata|program files(?: \(x86\))?|cache|\.git|\.ssh|\.aws|venv|vendor|backups?|logs?)$/i;
const control=/^(?:package(-lock)?|manifest|tsconfig|settings|config|preferences|composer|eslint|launch|tasks|appsettings|lock|state)(?:[.-].*)?\.json$/i;
export const fileAPI=p=>/^[a-z]:[\\/]/i.test(p)?win32:posix;
export const fileKey=p=>fileAPI(p)===win32?p.toLowerCase():p;
export function fileFormat(p){
  const ext=fileAPI(p).extname(p).slice(1).toLowerCase();
  return Object.hasOwn(types,ext)?types[ext]:undefined;
}
export function datasetPath(raw,base=''){
  if(typeof raw!=='string'||raw.length>640||!fileFormat(raw)||/^[\\/]$|^[\\/]{2}(?!wsl(?:\.localhost|\$)\\Ubuntu\\home\\)/i.test(raw))return '';
  let p=raw;
  if(!/^(?:[a-z]:[\\/]|\/|\\\\)/i.test(p)){
    if(!base||/^[-\\~]/.test(p))return '';
    p=base+fileAPI(base).sep+p;
  }
  p=p.replace(/^\\\\wsl(?:\.localhost|\$)\\Ubuntu\\home\\/i,'/home/').replaceAll('\\','/');
  if(/^\/mnt\/[a-z]\//i.test(p))p=p[5].toUpperCase()+':'+p.slice(6);
  if(p.length>768||blocked.test(p)||!/^(?:[a-z]:\/|\/(?:home\/[^/]+\/|Users\/[^/]+\/|tmp\/))/i.test(p))return '';
  if(process.platform==='win32'&&p.startsWith('/')&&!p.startsWith('/home/'))return '';
  const parts=p.replace(/^[a-z]:\//i,'').split('/').filter(s=>s!==''&&s!=='.');
  if(parts.length<2||control.test(parts.at(-1))||parts.some(s=>!/^[-\p{L}\p{N} _.,+()@&]+$/u.test(s)||
      s.startsWith('.')||/[. ]$|^ /.test(s)||hidden.test(s)||/^(con|nul|prn|aux|com\d|lpt\d)(\.|$)/i.test(s)))return '';
  return fileAPI(p).normalize(p);
}
function statusFor(size,format,read){
  if(!size)return 'Empty file';
  if(!read&&['CSV','TSV'].includes(format))return size>delimitedLimit?'Over 128 MiB delimited file limit':'';
  return format!=='SQLite'&&size>fileLimit?'Over 8 MiB preview limit':'';
}
function regularFile(p){
  const root=fileAPI(p).parse(p).root;
  let component=root;
  for(const name of p.slice(root.length).split(fileAPI(p).sep)){
    component=fileAPI(p).join(component,name);
    if(fs.lstatSync(component).isSymbolicLink())throw Error('Link');
  }
  const stat=fs.lstatSync(p);
  if(!stat.isFile())throw Error('Unavailable');
  return stat;
}
function local(p,read){
  const stat=regularFile(p),format=fileFormat(p);
  const info={size:stat.size,modified:stat.mtimeMs,issue:statusFor(stat.size,format,read)};
  if(format==='SQLite'&&stat.size<16)info.sqlite=false;
  else if(!info.issue&&(read||['SQLite','XML','RSS','Atom'].includes(format))){
    const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
    try{
      const current=fs.fstatSync(fd);
      if(!current.isFile()||current.size!==stat.size||current.ino!==stat.ino)throw Error('Changed');
      const buf=Buffer.alloc(format==='SQLite'?16:read?stat.size:Math.min(prefixSize,stat.size));
      let done=0;
      while(done<buf.length){
        const n=fs.readSync(fd,buf,done,buf.length-done,done);
        if(!n)throw Error('File changed');
        done+=n;
      }
      if(format==='SQLite')info.sqlite=buf.equals(Buffer.from('SQLite format 3\0'));
      else info.buffer=buf;
    }finally{fs.closeSync(fd);}
  }
  return info;
}

// Keep the query in the CLI process. A second (sorted) pass must see the
// same revision. Never send a large file through JSON or copy it to disk.
const unreadable=()=>Error('File changed or unavailable. Scan again and retry.');
function* localChunks(p,size,modified){
  let fd;
  try{
    const stat=regularFile(p);
    fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(fs.constants.O_NONBLOCK||0));
    const verify=()=>{
      const current=fs.fstatSync(fd);
      if(!current.isFile()||current.ino!==stat.ino||current.dev!==stat.dev||
        current.size!==size||current.mtimeMs!==modified)throw unreadable();
    };
    verify();
    for(let offset=0;offset<size;){
      const chunk=Buffer.allocUnsafe(Math.min(size-offset,262144));
      const n=fs.readSync(fd,chunk,0,chunk.length,offset);
      if(!n)throw unreadable();
      offset+=n;
      yield chunk.subarray(0,n);
    }
    verify();
  }catch{throw unreadable();}
  finally{if(fd!==undefined)fs.closeSync(fd);}
}
async function* ubuntuChunks(p,size,modified){
  const child=spawn(wsl,inspectArgs,{windowsHide:true,timeout:30000,stdio:['pipe','pipe','ignore']});
  const success=new Promise(resolve=>{
    child.once('error',()=>resolve(false));
    child.once('close',code=>resolve(code===0));
    child.stdin.once('error',()=>resolve(false));
  });
  try{
    child.stdin.end(JSON.stringify([[p],false,{size,modified}]));
    let received=0;
    for await(const chunk of child.stdout){
      received+=chunk.length;
      if(received>size)throw unreadable();
      yield chunk;
    }
    if(!await success||received!==size)throw unreadable();
  }catch{throw unreadable();}
  finally{if(child.exitCode===null)child.kill();}
}
export function delimitedSource(p,format){
  if(!['CSV','TSV'].includes(format)||fileFormat(p)!==format)throw Error('Invalid delimited file.');
  const {size,modified,issue}=inspectFiles([p]).get(p);
  if(issue)throw Error(issue);
  const chunks=process.platform==='win32'&&p.startsWith('/home/')?ubuntuChunks:localChunks;
  return ()=>chunks(p,size,modified);
}
// No shell, no interpolation of paths. One metadata pass for a whole library.
const inspectUbuntu=String.raw`
import os,sys,stat,json,base64
def check(p):
    try:
        if not p.startswith(os.path.expanduser("~")+"/") or os.path.realpath(p)!=p: return {"issue":"Outside the Ubuntu home folder or linked"}
        s=os.lstat(p)
        if not stat.S_ISREG(s.st_mode): return {"issue":"Not a regular file"}
        info={"size":s.st_size,"modified":int(s.st_mtime*1000)}
        sqlite=p.lower().endswith((".db",".sqlite",".sqlite3"))
        if sqlite or stream or (s.st_size and s.st_size<=8388608 and (read or p.lower().endswith((".xml",".rss",".atom")))):
            with open(os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),"rb") as f:
                if not os.path.samestat(s,os.fstat(f.fileno())): return {"issue":"File changed"}
                if sqlite:
                    info["sqlite"]=os.read(f.fileno(),16)==b"SQLite format 3\0"
                    return info
                if stream:
                    if info!=stream or not p.lower().endswith((".csv",".tsv")): return {"issue":"File changed"}
                    remaining=s.st_size
                    while remaining:
                        chunk=f.read(min(remaining,262144))
                        if not chunk: return {"issue":"File changed"}
                        sys.stdout.buffer.write(chunk)
                        remaining-=len(chunk)
                    if s.st_mtime_ns!=os.fstat(f.fileno()).st_mtime_ns: return {"issue":"File changed"}
                    return info
                data=f.read(s.st_size if read else 8192)
                if read and len(data)!=s.st_size: return {"issue":"File changed"}
                info["data"]=base64.b64encode(data).decode("ascii")
        return info
    except FileNotFoundError: return {"issue":"File not found"}
    except OSError: return {"issue":"File unavailable"}
paths,read,stream=json.load(sys.stdin)
if stream:
    sys.exit(1 if "issue" in check(paths[0]) else 0)
print(json.dumps([check(p) for p in paths]))
`;
const wsl=win32.join(process.env.SystemRoot||'C:\\Windows','System32','wsl.exe');
const inspectArgs=['-d','Ubuntu','--exec','/usr/bin/python3','-I','-S','-B','-c',inspectUbuntu];
function ubuntu(paths,read){
  const opts={windowsHide:true,timeout:6500,stdio:['pipe','pipe','ignore']};
  try{
    const running=execFileSync(wsl,['--list','--running','--quiet'],opts).toString('utf16le');
    if(!running.split(/\r?\n/).some(x=>x.trim()==='Ubuntu'))return paths.map(()=>({issue:'Start Ubuntu and scan again'}));
    const result=[];
    for(let i=0;i<paths.length;i+=400){
      const batch=paths.slice(i,i+400);
      const slice=JSON.parse(execFileSync(wsl,inspectArgs,
        {...opts,input:JSON.stringify([batch,read,null]),maxBuffer:13*1024*1024,encoding:'utf8'}));
      if(slice.length!==batch.length)throw Error();
      for(const row of slice){
        if(row.data){row.buffer=Buffer.from(row.data,'base64');delete row.data;}
        result.push(row);
      }
    }
    return result;
  }catch{return paths.map(()=>({issue:'Ubuntu unavailable. Check Python 3 and scan again.'}));}
}
export function inspectFiles(paths,read=false){
  const info=new Map(),linux=[];
  for(const p of paths){
    if(!p||datasetPath(p)!==p)throw Error('Invalid dataset location.');
    if(process.platform==='win32'&&p.startsWith('/home/')){linux.push(p);continue;}
    try{info.set(p,local(p,read));}
    catch(e){info.set(p,{issue:e.code==='ENOENT'?'File not found':'File unavailable or linked'});}
  }
  if(linux.length)ubuntu(linux,read).forEach((row,i)=>{
    const p=linux[i];row.issue=row.issue||statusFor(row.size,fileFormat(p),read);info.set(p,row);
  });
  return info;
}
