// Independent, deliberately broader than the executable launcher allowlist.
// The same regular expression runs in JS and in the read-only Ubuntu DB helper.
// Only the group number crosses the WSL boundary. Never return command text.
import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {eventLines} from './events.mjs';
import {agyRows} from './agy.mjs';

export const families=['','Package script','Python server','Node server','Web dev server','PowerShell launcher','Containers','Other development server'];
// Require a shell token boundary so imported functions such as serve() in a heredoc do not count as launch attempts.
export const launch=/(?:^|[\n;&]|\s-(?:command|[a-z]*c)\s+)\s*['"]?\s*(?:nohup\s+)?(?:((?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|start|serve|preview)\b)|((?:python[3]?|py)\s+(?:-[3B]\s+)*(?:-m\s+(?:http\.server|uvicorn|flask|streamlit)|[\w./\\-]*server\.py)\b)|(node\s+[\w./\\-]*server\.[cm]?js\b)|((?:npx\s+)?(?:uvicorn|http-server|serve|vite(?![ \t]+(?:build|optimize)\b)|next\s+dev|flask\s+run|streamlit\s+run)(?=$|[\s;&|\x22\x27])(?!(?:[ \t]+)(?:[=(]|--(?:help|version)\b)))|((?:\.[\\/])?(?:[\w.-]+[\\/])*(?:open|run|start|launch)[\w -]{0,40}\.ps1\b)|((?:docker[ -]compose|podman[ -]compose)(?:\s+[-\w./]+){0,5}?\s+up\b)|((?:fastapi\s+(?:dev|run)|deno\s+serve|dotnet\s+run|rails\s+(?:s|server)|php\s+-S|hugo\s+server|(?:python3?|py)\s+manage\.py\s+runserver|ng\s+serve)\b))/i;
export function classify(command){
  if(typeof command!=='string'||/@['"]{1,6}[ \t]*\r?\n/.test(command))return 0;
  const found=launch.exec(command.slice(0,2048));
  return found?found.findIndex((v,i)=>i>0&&v!==undefined):0;
}

// Claude and Antigravity do not have a Codex command table. Look at recorded
// tool calls with a successful outcome, never user messages or output text.
export async function auditTranscript(file,stat,kind,progress){
  if(stat.size>progress.remaining){progress.omitted++;return [];}
  progress.remaining-=stat.size;
  const fh=await open(file.full,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
  const pending=new Map(),commands=[];
  function record(row,line){
    for(const entry of kind==='agy'?agyRows(row):[row]){
      for(const e of eventLines(entry,kind==='agy'?'codex':kind)){
        if(e.type==='call'){
          if(commands.length>=50000){progress.partial=true;return;}
          const call={line,time:e.time,signal:0};
          commands.push(call);
          const family=classify(e.command);
          if(family)pending.set(e.id,{call,family});
          else pending.delete(e.id);
        }else if(e.type==='result'&&pending.has(e.id)){
          const {call,family}=pending.get(e.id);
          if(!e.failed&&(e.completed||e.ready||e.running))call.signal=family;
          if(!e.running)pending.delete(e.id);
        }
      }
    }
  }
  try{
    const first=await fh.stat();
    if(!first.isFile()||first.dev!==stat.dev||first.ino!==stat.ino||first.size!==stat.size||first.mtimeMs!==stat.mtimeMs)throw Error('History changed');
    const buf=Buffer.alloc(256*1024);
    let offset=0,line=0,tail=Buffer.alloc(0),skip=false;
    const consume=bytes=>{
      line++;
      if(!skip&&bytes.length<=1048576){
        if(!bytes.length)return;
        try{record(JSON.parse(bytes.toString('utf8')),line);}catch{progress.partial=true;}
      }else progress.partial=true;
      skip=false;
    };
    while(offset<stat.size){
      const {bytesRead:n}=await fh.read(buf,0,Math.min(buf.length,stat.size-offset),offset);
      if(!n)throw Error('History changed');
      offset+=n;
      const data=Buffer.concat([tail,buf.subarray(0,n)]);
      let start=0,end;
      while((end=data.indexOf(10,start))>=0){
        consume(data.subarray(start,end)); start=end+1;
      }
      if(data.length-start>1048576)skip=true;
      tail=skip?Buffer.alloc(0):data.subarray(start);
    }
    if(tail.length||skip)consume(tail);
    return commands;
  }finally{await fh.close();}
}

export function groupSignals(reports){
  const groups=new Map();
  for(const {sessions,label} of reports)for(const {date,candidate,family,reason} of sessions){
    if(!candidate)continue;
    const key=JSON.stringify([label,date.slice(0,7),family,reason]);
    const g=groups.get(key)||{source:label,month:date.slice(0,7),family,reason,count:0,latest:''};
    if(date>g.latest)g.latest=date;
    g.count++;
    groups.set(key,g);
  }
  return [...groups.values()].sort((a,b)=>b.latest.localeCompare(a.latest)||b.count-a.count);
}
