import {win32} from 'node:path';
import {workspace} from './sources.mjs';
import {recognize} from './launch.mjs';

// Desktop frequently restarts a local app inside a multi-statement PowerShell
// command. Read a small subset of literal launch statements and require
// separate result evidence. Never evaluate script text, variables or paths.
const number = s => /^[1-9]\d{0,4}$/.test(s) && +s<=65535 ? +s : 0;
const unsafe = /(?:password|passwd|secret|credential|(?:api|access|private|auth)[_ -]?key|token|bearer|authorization|\.env\b|\b(?:fixtures?|tests?|smoke|scratch|probe|sandbox|temp|tmp)\b|[a-z0-9]{48,})/i;
const localURL = /^https?:\/\/(?:localhost|127\.0\.0\.1):(\d{1,5})\/?[ \t]*\r?$/im;
const bindFailure = /EADDRINUSE|address already in use|failed to bind|error while attempting to bind|cannot start a process/i;

function statements(code) {
  // Skip quoted examples, comments, strings and conditional branches.
  // A line inside a function definition does not establish invocation.
  const lines=[];
  let start=0,quote='',depth=0;
  if (/(?:<#|#>|\x60\r?\n)/.test(code))return [];
  for(let i=0;i<code.length;i++){
    const ch=code[i];
    if(quote){
      if(ch==='\x60'&&quote==='"'){i++;continue;}
      if(ch===quote){
        if(code[i+1]===quote)i++;
        else quote='';
      }
    }else if(ch==='@'&&/^@['"][ \t]*\r?\n/.test(code.slice(i))){
      // PowerShell here-strings often embed a later UI check. Ignore the
      // whole literal, even if it includes apparent launch statements.
      const end=code.indexOf('\n'+code[i+1]+'@',i+2);
      if(end<0)return [];
      i=end+2;
    }else if(ch==="'"||ch==='"')quote=ch;
    else if(ch==='#'){
      const end=code.indexOf('\n',i);
      if(!depth)lines.push(code.slice(start,i).trim());
      if(end<0)return lines;
      start=end+1;i=end;
    }else if(ch==='{')depth++;
    else if(ch==='}'){if(--depth<0)return [];}
    else if(!depth&&(ch===';'||ch==='\n')){
      lines.push(code.slice(start,i).trim());start=i+1;
    }
  }
  if(quote||depth)return [];
  lines.push(code.slice(start).trim());
  return lines.filter(Boolean);
}

function unquote(s){
  if(/^'[^']+'$/.test(s)||/^"[^"$\x60]+"$/.test(s))return s.slice(1,-1);
  return /^[\w./\\:-]+$/.test(s)?s:'';
}

function literal(expr, known){
  if(/^\$\w+$/.test(expr))return known.get(expr.toLowerCase())||'';
  return expr;
}
function folder(expr,cwd,known){
  if(!expr)return cwd;
  const text=literal(expr,known);
  if(!text)return '';
  if(/^\(Get-Location\)\.Path$|^\$PWD\.Path$/i.test(text))return cwd;
  const part=unquote(/^\(Resolve-Path\s+(?:-LiteralPath\s+)?(.+)\)\.Path$/i.exec(text)?.[1]||text);
  if(!part||unsafe.test(part)||/^[\\/]|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(part))return '';
  return workspace(win32.resolve(cwd,part),true)?.location||'';
}
function endpoint(code,port){
  const n=number(port);
  if(n)return n;
  const observed=new Set(Array.from(code.matchAll(/Get-NetTCPConnection\b[^;\r\n]*?-LocalPort\s+(\d{1,5})\b/ig),m=>number(m[1])));
  return observed.size===1?[...observed][0]:0;
}
function nodeProcess(line,cwd,vars,code){
  const invocation=/^(?:\$\w+\s*=\s*)?\(?Start-Process\s+(?:-WindowStyle\s+Hidden\s+)?-FilePath\s+(.+?)\s+-ArgumentList\s+(.+)$/i.exec(line);
  if(!invocation||/-(?:WhatIf|DryRun|Help|Verb)\b|\|\s*(?:Write-Output|echo)\b/i.test(line))return;
  const binary=literal(invocation[1],vars);
  if(!/^\(Get-Command node(?:\.exe)?(?: -ErrorAction Stop)?\)\.Source$/i.test(binary) &&
      !/^node(?:\.exe)?$/i.test(win32.basename(unquote(binary))))return;
  const args=/^(?:@\(\s*)?(['"])([\w./\\-]{1,160}\.[cm]?js)\1(?=[,\s)])/i.exec(invocation[2]);
  if(!args||/(?:^|[\\/])\.\.(?:[\\/]|$)|^\//.test(args[2]))return;
  const wd=/-WorkingDirectory\s+(\(Get-Location\)\.Path|\$\w+(?:\.Path)?|'[^']+'|"[^"]+"|[\w.\\/-]+)(?=\s|$|\))/i.exec(line)?.[1];
  if(!wd&&/-WorkingDirectory/i.test(line))return;
  const dir=folder(wd,cwd,vars);
  if(!dir)return;
  const script=args[2].replaceAll('\\','/').replace(/^\.\//,'');
  const service=recognize('node '+script,dir);
  if(!service)return;
  const explicit=/['"]--port['"]\s*,\s*['"]?(\d{1,5})\b/i.exec(invocation[2])?.[1];
  const port=endpoint(code,explicit);
  const probe=!!port&&new RegExp('\\b(?:Invoke-(?:WebRequest|RestMethod)|curl(?:\\.exe)?)\\b[^;\\r\\n]*?https?://(?:127\\.0\\.0\\.1|localhost):'+port+'\\b','i').test(code);
  return {...service,port,desktop:'process',probe,passThru:/-PassThru\b/i.test(line)};
}

// Some older Desktop launches pass a literal npm command to a child
// PowerShell. Recognize only the fixed shape with an explicit working folder,
// a post-launch loopback check and a JSON PID/status result.
function npmChild(line,cwd,vars,later){
  const child=/^(\$\w+)\s*=\s*Start-Process\s+-FilePath\s+['"](?:powershell|pwsh)(?:\.exe)?['"]\s+-ArgumentList\s+@\(\s*'-NoProfile',\s*(?:'-ExecutionPolicy',\s*'Bypass',\s*)?'-Command',\s*(\$\w+)\)\s+-WindowStyle\s+Hidden\s+-PassThru$/i.exec(line);
  if(!child)return;
  const inner=vars.get(child[2].toLowerCase());
  const shape=/^"Set-Location\s+-LiteralPath\s+'([^'$\x60]+)';\s*(npm(?:\.cmd)? run (?:dev|start|serve|preview) -- --host (?:127\.0\.0\.1|localhost) --port (\d+))(?:\s+\*>\s*'\$\w+')?"$/i.exec(inner);
  if(!shape||win32.normalize(shape[1]).toLowerCase()!==win32.normalize(cwd).toLowerCase())return;
  const service=recognize(shape[2],cwd);
  if(!service)return;
  const probe=/^try\s*\{\s*(\$\w+)\s*=\s*\(Invoke-WebRequest -Uri ['"]http:\/\/(?:127\.0\.0\.1|localhost):(\d+)\/?['"](?: -UseBasicParsing)?(?: -TimeoutSec \d+)?\)\.StatusCode\s*\}\s*catch\s*\{\s*\1\s*=\s*\$_\.Exception\.Message\s*\}$/i;
  const report=/^\[pscustomobject\]@\{\s*Pid\s*=\s*(\$\w+)\.Id;\s*Status\s*=\s*(\$\w+)(?:;\s*Log\s*=\s*\$\w+)?\s*\}\s*\|\s*ConvertTo-Json$/i;
  const check=probe.exec(later.at(-2)),output=report.exec(later.at(-1));
  if(check&&output&&check[2]===shape[3]&&check[1]===output[2]&&child[1]===output[1]&&
     later.slice(0,-2).every(s=>/^Start-Sleep -Seconds \d+$/i.test(s)))
    return {...service,desktop:'npm'};
}

// Bash here-string passed by name to wsl.exe. Backreferences require the
// preflight, server, second request and success marker to use the same port.
const conditionalPreview=new RegExp(String.raw`^\$(\w+) = @'
set -euo pipefail
cd (/home/[\w./-]+)
if curl -sSf -m \d+ http://127\.0\.0\.1:(\d+)/[\w./-]+ >/dev/null 2>&1; then
 +echo already_running:\3
else
 +nohup python3 -m http\.server \3 --bind (?:0\.0\.0\.0|127\.0\.0\.1) > /tmp/[\w.-]+\.log 2>&1 &
 +sleep \d+
 +curl -sSf -m \d+ http://127\.0\.0\.1:\3/[\w./-]+ >/dev/null
 +echo started:\3
fi
'@
\$(\w+) = @\('-d','Ubuntu','--cd','/home/[\w./-]+','--','bash','-lc',\$\1\)
& wsl\.exe @\4$`,'i');

// A Desktop thread may invoke a Linux preview from Windows. Only extract
// literal supported entry points, never retain the outer shell or its
// environment. A client request by itself is not a launch.
function linuxPreview(command){
  if(!/http\.server|server\.[cm]?js|npm-cli\.js/.test(command)||
     /(?:-WhatIf|-DryRun|\b(?:secret|token|password|credential|bearer)\b)/i.test(command))return;
  const here=conditionalPreview.exec(command.trim().replaceAll('\r',''));
  if(here){
    const service=recognize('python3 -m http.server '+here[3],here[2]);
    if(service)return {...service,desktop:'linux-marker'};
    return;
  }
  const direct=/^Start-Process -WindowStyle Hidden -FilePath wsl\.exe -ArgumentList @\('python3','-m','http\.server','(\d+)','--directory','(\/home\/[\w./-]+)'\)$/i.exec(command.trim());
  if(direct){
    const service=recognize('python3 -m http.server '+direct[1],direct[2]);
    if(service)return {...service,desktop:'linux-detached'};
    return;
  }
  const lines=statements(command);
  const child=/^Start-Process -WindowStyle Hidden -FilePath wsl\.exe -ArgumentList @\('-d','Ubuntu','--','bash','-lc','([^']+)'\)$/i;
  const index=lines.findIndex(line=>child.test(line));
  if(index>=0){
    if(lines.filter(s=>child.test(s)).length!==1)return;
    const body=child.exec(lines[index])[1];
    const start=/^cd (\/home\/[\w./-]+) && (?:set \+u; source ~\/\.nvm\/nvm\.sh; set -u; nvm use [\d.]+ >\/dev\/null; )?exec node ([\w./-]+server\.[cm]?js) > \/tmp\/[\w.-]+\.log 2>&1$/.exec(body);
    if(!start)return;
    const service=recognize('node '+start[2],start[1]);
    const check=lines.slice(index+1).find(s=>/^wsl\.exe -d Ubuntu -- bash -lc '[^']+'$/i.test(s));
    const probe=check&&/(?:^|; |')curl -s [^;]*?http:\/\/(?:localhost|127\.0\.0\.1):(\d+)\//.exec(check);
    const port=number(probe?.[1]);
    if(service&&port)return {...service,port,desktop:'linux-node'};
    return;
  }
  const shell=/^(?:wsl(?:\.exe)? (?:--% )?(?:-d Ubuntu )?(?:(?:--exec|-e|--) )?)?bash -lc (['"])(.+)\1$/s.exec(command.trim());
  if(!shell||shell[2].includes(shell[1]))return;
  const body=shell[2];
  const cd=/^(?:export PATH=[\w$:/.-]+ && )?cd (\/home\/[\w./-]+) && (.+)$/s.exec(body);
  if(!cd)return;
  const npm=/^nohup node \/home\/[\w-]+\/\.nvm\/versions\/node\/v[\d.]+\/lib\/node_modules\/npm\/bin\/npm-cli\.js run dev -- --host (?:127\.0\.0\.1|0\.0\.0\.0) > (\/home\/[\w./-]+\.log) 2>&1 & sleep \d+ && /.exec(cd[2]);
  if(npm&&cd[2].endsWith(' '+npm[1])&&/\btail -\d+ /.test(cd[2])){
    const service=recognize('npm run dev',cd[1]);
    if(service)return {...service,desktop:'linux-vite'};
    return;
  }
  const http=/^(?:if curl [^;]+; then echo [\w:-]+; else )?nohup python3 -m http\.server (\d+) --bind (?:127\.0\.0\.1|0\.0\.0\.0)\s*>\s*\/tmp\/[\w.-]+\.log 2>&1 & (.+)$/.exec(cd[2]);
  if(!http||!number(http[1]))return;
  const probe=/(?:; |&& )curl [^;]*?http:\/\/(?:localhost|127\.0\.0\.1):(\d+)\//.exec(http[2]);
  if(probe?.[1]!==http[1])return;
  const conditional=cd[2].startsWith('if ');
  if(conditional&&!/&& echo (?:server:)?started \|\| /.test(http[2]))return;
  const service=recognize('python3 -m http.server '+http[1],cd[1]);
  if(service)return {...service,desktop:conditional?'linux-conditional':'linux-http'};
}

export function desktopCandidate(command,cwd) {
  if(typeof command==='string'&&command.length<=8192&&/^\/home\//.test(cwd))
    return linuxPreview(command);
  if(!/^[a-z]:\\/i.test(cwd)||typeof command!=='string'||command.length>8192 ||
     !/Start-(?:Job|Process)|(?:open|start|run|launch)[\w -]*\.ps1|server\.py/i.test(command))return;
  const lines=statements(command);
  const plain=lines.join('\n');
  if(lines.some(l=>/^(?:return\b|exit\b|(?:Write-Output|echo|Write-Host)\s+["']?(?:http:\/\/|OK\b|ready\b|running\b))/i.test(l)))return;
  const vars=new Map(), candidates=[];
  for(const [index,line] of lines.entries()){
    const set=/^(\$\w{1,48})\s*=\s*(.{1,512})$/.exec(line);
    if(set)vars.set(set[1].toLowerCase(),set[2]);
    // The recorded process directory would be ambiguous after these commands.
    if(/^(?:cd|Set-Location|Push-Location|Pop-Location)\s/i.test(line))return;
    if(unsafe.test(line)&&!/^(\$\w+\s*=\s*)?Start-Job\s+-ScriptBlock\b/i.test(line))continue;
    const script=/^(?:&\s+|(?:pwsh|powershell)(?:\.exe)?\s+(?:-NoProfile\s+)?-File\s+)(['"]?)((?:\.?[\\/])?(?:[\w.-]+[\\/])*(?:open|start|launch|run)[-_ ]?(?:dashboard|server|app|web|feed|preview|ui)\.ps1)\1((?:\s+[^|;&<>\r\n]+)?)$/i.exec(line);
    if(script && !/^(?:[\\/])|(?:^|[\\/])\.\.[\\/]/.test(script[2]) &&
       !/-(?:whatif|help|dryrun|test|check|stop)\b/i.test(script[3])){
      const file=script[2].replaceAll('\\','/').replace(/^\.\//,'');
      if(file.includes(' ')&&!script[1])continue;
      const path='.\\'+file.replaceAll('/','\\');
      const name=win32.basename(cwd)+' · '+win32.basename(file,'.ps1').replace(/[-_]/g,' ');
      candidates.push({name,location:cwd,family:'PowerShell launcher',desktop:'launcher',port:0,
        start:'& '+(path.includes(' ')?"'"+path+"'":path)+(/\s-NoBrowser\b/i.test(script[3])?' -NoBrowser':''),
        purpose:'Open the local application through its PowerShell launcher.'});
      continue;
    }
    const npm=npmChild(line,cwd,vars,lines.slice(index+1));
    if(npm){candidates.push(npm);continue;}
    const node=nodeProcess(line,cwd,vars,plain);
    if(node){candidates.push(node);continue;}
    const python=/^(?:py(?: -3)?|python3?)(?: -B)? ([\w./\\-]*server\.py) --port (\d{1,5})$/i.exec(line);
    if(python){
      const service=recognize('python '+python[1]+' --port '+python[2],cwd);
      if(service)candidates.push({...service,desktop:'python'});
    }
    const job=/^(?:\$\w+\s*=\s*)?Start-Job\s+-ScriptBlock\s*\{([^{}]+)\}\s*-ArgumentList\s+(\$\w+|\(Get-Location\)\.Path|'[^']+'|"[^"]+")$/i.exec(line);
    if(job){
      const port=/\$env:PORT\s*=\s*['"]?(\d{1,5})['"]?(?=[;\s]|$)/i.exec(job[1])?.[1];
      const entry=/(?:^|[;\n])\s*node\s+([\w./\\-]+\.[cm]?js)\s*;?\s*$/i.exec(job[1])?.[1];
      const dir=folder(job[2],cwd,vars);
      if(!dir||!entry||unsafe.test(entry)||!number(port)||!plain.includes('127.0.0.1:'+port)||
         !/Invoke-(?:RestMethod|WebRequest)\b/i.test(plain))continue;
      const service=recognize('PORT='+port+' node '+entry,dir);
      if(service)candidates.push({...service,desktop:'job'});
    }
  }
  // An aggregate exit code cannot resolve several independent starts.
  if(candidates.length===1)return candidates[0];
}

export function desktopOutcome(run, event, result){
  const raw=result?.output??result?.aggregated_output;
  const output=typeof raw==='string'?raw.slice(0,8192):'';
  if(bindFailure.test(output)||result?.is_error || ['declined','cancelled','canceled'].includes(result?.status)||
     /(?:\b(?:ready|listening|running|healthy|success|ok)["']?\s*[:=]\s*(?:false|0)\b|\bnot (?:running|ready|listening|healthy)|\bwhat if:)/i.test(output))return;
  if(run.desktop==='python'){
    const banner=/^[\w .-]{1,60}:\s*https?:\/\/(?:localhost|127\.0\.0\.1):(\d{1,5})\/?\s*$/im.exec(output);
    const served=/^127\.0\.0\.1 - - \[[^\]]+\] "(?:GET|HEAD|POST) \S+ HTTP\/[\d.]+" [1-5]\d\d\b/m.test(output);
    // Both the app's own startup banner AND its subsequent access log
    // establish past service even when the process later exited with an error.
    if(banner&&+banner[1]===+run.port&&served&&banner.index<output.search(/^127\.0\.0\.1 - - /m))
      return {status:'ready',port:+run.port};
    return;
  }
  if(!event.completed||event.failed)return;
  if(run.desktop.startsWith('linux-')){
    if(/failed to connect|connection refused|already-running|already in use|(?:^|\s)failed\b/i.test(output))return;
    const port=+run.port;
    if(run.desktop==='linux-marker'&&new RegExp('^started:'+port+'\\s*$','m').test(output))return {status:'ready',port};
    if(run.desktop==='linux-detached'&&!/error|not found|cannot|denied/i.test(output))return {status:'dispatched',port};
    if(run.desktop==='linux-conditional'&&/^(?:server:)?started\s*$/m.test(output))return {status:'ready',port};
    if(run.desktop==='linux-http'&&/^HTTP\/[\d.]+ 2\d\d\b/m.test(output))return {status:'ready',port};
    if(run.desktop==='linux-node'){
      const banner=/^[\w .-]{1,60} on http:\/\/(?:localhost|127\.0\.0\.1):(\d+)\/?\s*$/im.exec(output);
      if(number(banner?.[1])===port)return {status:'ready',port};
    }
    if(run.desktop==='linux-vite'&&event.ready&&event.port&&/\bVITE v[\d.]+\s+ready in \d+ ms/i.test(output))
      return {status:'ready',port:event.port};
    return;
  }
  if(run.desktop==='npm'){
    let response;
    try {response=JSON.parse(output);}catch{return;}
    if(Number.isInteger(response?.Pid)&&response.Pid>0&&response.Status===200)
      return {status:'process',port:+run.port};
    return;
  }
  if(run.desktop==='launcher'){
    const port=number(localURL.exec(output)?.[1]);
    if(port)return {status:'available',port};
  }
  if(run.desktop==='job' && /"ok"\s*:\s*true/i.test(output))return {status:'ready',port:+run.port};
  if(run.desktop==='process'){
    if(/(?:Start-Process\s*:|cannot find path|access is denied|failed to start|not running|not ready|unexpected process)/i.test(output))return;
    const pid=run.passThru && /(?:^\s*[1-9]\d{1,7}\s*$|\bpid\b["']?\s*[:= ]\s*\d+)/im.test(output);
    const ok=/\b(?:ready|listening|started|healthy|running)\b|"ok"\s*:\s*true|(?:\bstatus(?:code)?[\s:=]+|HTTP\/[\d.]+\s+)200\b|\d+\s+True\s+True\b/i.test(output)||
      run.probe&&/(?:^\s*200\s*$|\btrue\b)/im.test(output)||
      /\bLocalPort\s+OwningProcess\b/i.test(output)&&/127\.0\.0\.1\s+\d+\s+\d+/.test(output);
    if(pid||ok)return {status:pid?'process':'dispatched',port:+run.port||0};
  }
}
