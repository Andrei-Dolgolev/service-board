import {execFile} from 'node:child_process';
import {join,posix} from 'node:path';
import {promisify} from 'node:util';

const run=promisify(execFile);
const unavailable='Ubuntu is unavailable. Start Ubuntu and scan again.';
const invalid='Unsupported Ubuntu command or project path.';
const limit=24*60*1000;
const failed=problem=>({interpreter:'',hash:'',problem});
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const sensitive=/(?:^|[ ._/-])(?:passwords?|passwd|tokens?|credentials?|cookies?|secrets?|private|(?:api|access|auth)[_ -]?key|id_rsa|id_ed25519)(?:$|[ ._/-])/i;

// No shell, PATH search, startup file or interpreter probe from the transcript.
// Only the fixed bridge goes on the WSL command line. Inspections never receive
// the script arguments, and never invoke the interpreter they find.
export const ubuntuReplaySource=String.raw`
import hashlib, json, os, re, signal, stat, subprocess, sys
from pathlib import PurePosixPath as Path

def project(path,home):
    p=Path(path)
    if str(p)!=path or not (path.startswith(home+'/') or re.match(r'^/mnt/[a-z]/',path)):
        raise ValueError()
    for part in p.parts[1:]:
        if part.startswith('.') or part.endswith((' ','.')) or not re.fullmatch(r'[\w .+()-]+',part):
            raise ValueError()
        if part.lower() in ('windows','appdata','system32','program files','programdata','node_modules',
                           'secrets','credentials','config','settings','logs','backups'):
            raise ValueError()
    return p

def parents(path):
    for d in reversed(path.parents):
        if not stat.S_ISDIR(os.lstat(d).st_mode):
            raise ValueError()

def interpreter(runtime,directory,home):
    # Keep a virtual environment's original bin/python as argv[0]. Launching
    # its realpath instead would silently discard the project's environment.
    name=Path(runtime).name
    py=r'python(?:3(?:\.\d{1,2})?)?'
    if not re.fullmatch(py+r'|node(?:js)?',name):
        raise ValueError()
    if runtime==name:
        paths=[Path(d)/name for d in ('/usr/local/bin','/usr/bin')]
    else:
        p=directory/runtime
        if p.parent==Path('/bin'):
            p=Path('/usr/bin')/name
        paths=[p]
    for start in paths:
        p=start
        for _ in range(8):
            system=p.parent in (Path('/usr/bin'),Path('/usr/local/bin'))
            env=p.parent.parent.parent==directory and p.parent.name=='bin' and re.fullmatch(
                r'\.?venv(?:[-_][\w-]+)?',p.parent.parent.name)
            uv=p.parent.parent.parent==Path(home)/'.local/share/uv/python' and p.parent.name=='bin' and re.fullmatch(
                r'cpython-3\.[\w.-]+',p.parent.parent.name)
            if not (system or (env or uv) and name.startswith('python')):
                raise ValueError()
            if not re.fullmatch(py if name.startswith('python') else r'node(?:js)?',p.name):
                raise ValueError()
            try:
                parents(p)
                mode=os.lstat(p).st_mode
            except FileNotFoundError:
                break
            if stat.S_ISLNK(mode):
                p=p.parent/os.readlink(p)
                continue
            if stat.S_ISREG(mode) and os.access(p,os.X_OK):
                return str(start)
            break
    raise FileNotFoundError()

def inspect(step,home):
    result=dict(interpreter='',hash='',problem='')
    try:
        cwd=project(step['directory'],home)
        path=project(step['script'],home)
        if cwd not in path.parents:
            raise ValueError()
        parents(path)
        # Reject hard links and special files before reading anything.
        info=os.lstat(path)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink!=1 or not 0<info.st_size<=8*1024*1024:
            raise ValueError()
        with os.fdopen(os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),'rb') as f:
            if not os.path.samestat(info,os.fstat(f.fileno())):
                raise ValueError()
            data=f.read(info.st_size+1)
            if len(data)!=info.st_size:
                raise ValueError()
        runtime=interpreter(step['runtime'],cwd,home)
        result.update(interpreter=runtime,hash=hashlib.sha256(data).hexdigest())
    except ValueError:
        result['problem']='Unsupported or linked Ubuntu file, folder or interpreter.'
    except OSError:
        result['problem']='The Ubuntu script, folder or interpreter is missing or inaccessible.'
    return result

def execute(step,home,seconds):
    import select,time
    check=inspect(step,home)
    if check['problem'] or check['hash']!=step['hash'] or check['interpreter']!=step['interpreter']:
        return dict(ok=False,message=check['problem'] or 'Ubuntu script or runtime changed. Scan and review again.')
    argv=[check['interpreter'],*step['prefix'],step['target'],*step['args']]
    env={k:os.environ[k] for k in ('HOME','USER','LOGNAME','LANG','TZ','XDG_RUNTIME_DIR','DISPLAY','WAYLAND_DISPLAY') if k in os.environ}
    env['PATH']='/usr/local/bin:/usr/bin:/bin'
    child=subprocess.Popen(argv,cwd=step['directory'],env=env,start_new_session=True,stdin=subprocess.DEVNULL,
                           stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    tail=b''
    end=time.monotonic()+seconds
    try:
        while time.monotonic()<end:
            if not select.select([child.stdout],[],[],0.2)[0]:
                if child.poll() is not None: break
                continue
            data=os.read(child.stdout.fileno(),16384)
            if not data: break
            tail=(tail+data)[-4096:]
        code=child.wait(timeout=max(0,end-time.monotonic()))
    except subprocess.TimeoutExpired:
        try: os.killpg(child.pid,signal.SIGKILL)
        except ProcessLookupError: pass
        child.wait()
        return dict(ok=False,message='Ubuntu workflow timed out.')
    finally:
        child.stdout.close()
    message='Script finished successfully.' if code==0 else 'Ubuntu script exited with code '+str(code)+'.'
    for line in reversed(tail.decode('utf8','replace').splitlines()):
        if line.startswith('SERVICE_BOARD_RESULT '):
            result=line[len('SERVICE_BOARD_RESULT '):].strip()
            if 0<len(result)<=280 and not re.search(r'[\0-\x1f\u202a-\u202e\u2066-\u2069]|https?:|[\\/]|password|secret|token|bearer|auth[_ -]?key|api[_ -]?key|credential|[a-z0-9_-]{40}',result,re.I):
                message=result
            break
    return dict(ok=code==0,message=message)
`;

const bridge=ubuntuReplaySource+String.raw`
import pwd
home=pwd.getpwuid(os.geteuid()).pw_dir
if not re.fullmatch(r'/home/[\w-]+',home) or os.geteuid()==0:
    raise ValueError()
request=json.load(sys.stdin.buffer)
if 'inspect' in request:
    result=[inspect(step,home) for step in request['inspect']]
else:
    result=execute(request['step'],home,request['timeoutMs']/1000)
print(json.dumps(result,ensure_ascii=True))
`;

function typed(input){
  if(!input||typeof input!=='object')return;
  const {directory,script,target=script,runtime,prefix=[],args=[]}=input;
  const literal=s=>typeof s==='string'&&s.length>0&&s.length<=1024&&!/[\0-\x1f\u202a-\u202e\u2066-\u2069]/.test(s);
  if(![directory,script,target,runtime].every(literal)||!directory.startsWith('/')||sensitive.test(script)||
     !script.startsWith(directory+'/')||target.startsWith('-')||target.split('/').includes('..')||
     posix.resolve(directory,target)!==script||runtime.split('/').includes('..')||
     !Array.isArray(args)||args.length>96||!args.every(literal)||!Array.isArray(prefix)||prefix.length>10||!prefix.every(literal))return;
  const py=/^python(?:3(?:\.\d{1,2})?)?$/.test(posix.basename(runtime));
  if(py?(!script.endsWith('.py')||prefix.some(s=>!/^-[BIuEO]+$/.test(s))):
        (!/^node(?:js)?$/.test(posix.basename(runtime))||!/\.[cm]?js$/.test(script)||prefix.some(s=>!/^--(?:no-warnings|enable-source-maps)$/.test(s))))return;
  return {directory,script,target,runtime,prefix,args};
}

async function exchange(request){
  if(process.platform!=='win32')throw Error(unavailable);
  const exe=join(process.env.SystemRoot,'System32','wsl.exe');
  const list=await run(exe,['--list','--running','--quiet'],{encoding:'utf16le',windowsHide:true,timeout:6000});
  if(!list.stdout.split(/\r?\n/).some(s=>s.trim()==='Ubuntu'))throw Error(unavailable);
  const task=run(exe,['-d','Ubuntu','--cd','/','--exec','/usr/bin/python3','-I','-B','-c',bridge],
    {windowsHide:true,timeout:request.timeoutMs?request.timeoutMs+10000:18000,maxBuffer:2*1024*1024});
  task.child.stdin.on('error',()=>{});
  task.child.stdin.end(JSON.stringify(request));
  return JSON.parse((await task).stdout);
}

export async function inspectUbuntu(steps,send=exchange){
  const results=steps.map(()=>failed(invalid)),indices=[],inspect=[];
  for(const [i,input] of steps.entries()){
    const s=typed(input);
    if(!s)continue;
    indices.push(i);
    inspect.push({directory:s.directory,script:s.script,runtime:s.runtime});
  }
  if(!inspect.length)return results;
  let rows;
  try{rows=await send({inspect});}catch{}
  for(const [j,i] of indices.entries()){
    const r=rows?.[j];
    results[i]=r?.problem?failed(r.problem):digest(r?.hash)&&r?.interpreter?.startsWith('/')?
      {hash:r.hash,interpreter:r.interpreter,problem:''}:failed(unavailable);
  }
  return results;
}

export async function runUbuntu(input,{timeoutMs=limit,send=exchange}={}){
  const s=typed(input);
  if(!s||!digest(input.hash)||typeof input.interpreter!=='string'||!input.interpreter.startsWith('/')||
    !Number.isSafeInteger(timeoutMs)||timeoutMs<=0)return {ok:false,message:invalid};
  try{
    const step={...s,interpreter:input.interpreter,hash:input.hash};
    const r=await send({step,timeoutMs:Math.min(timeoutMs,limit)});
    if(typeof r?.ok==='boolean'&&typeof r.message==='string')return r;
  }catch{}
  return {ok:false,message:'Could not run the script in Ubuntu. Check Ubuntu and the project folder.'};
}
