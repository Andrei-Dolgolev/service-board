// Separate, read-only pass over the configured history. A tool call contributes
// paths only after a matching successful result in the very same transcript.
import {constants} from 'node:fs';
import {open,lstat} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {createZstdDecompress,constants as zstd} from 'node:zlib';
import {eventLines} from './events.mjs';
import {originLabel} from './origin.mjs';
import {datasetPath} from './dataset-access.mjs';
import {extractEvidence} from './dataset-evidence.mjs';

const MiB=1024*1024;
const maxBytes=4096*MiB;
const string=x=>typeof x==='string'?x:'';
const relevant=/"(?:session_meta|turn_context|function_call|function_call_output|custom_tool_call|custom_tool_call_output|local_shell_call|exec_command_begin|exec_command_end|final_answer|task_complete)"/;
function decode(value){
  if(typeof value==='string'&&/^\s*[{"\[]/.test(value)){
    try{return JSON.parse(value)}catch{/* plain text */}
  }
  return value;
}
// JS tool wrappers sometimes contain the sole copy of a command. Extract a
// single literal call only. Never run JS or resolve expressions or templates.
function unwrap(row){
  const tool=row.payload??row;
  if(tool.type!=='custom_tool_call'||tool.name!=='exec')return row;
  const input=string(tool.input);
  if(input.length>256*1024)return row;
  const calls=[...input.matchAll(/\btools\.(exec_command|write_stdin)\s*\(\s*\{/g)];
  if(calls.length!==1)return row;
  const prefix=input.slice(0,calls[0].index).trim().replace(/^\/\/\s*@exec:.*\n/,'').trim();
  if(!/^(?:(?:let|const|var)\s+[\w$]+\s*=\s*)?(?:(?:text|notify)\(\s*)?\(?\s*await$/.test(prefix))return row;
  const args={},body=input.slice(calls[0].index+calls[0][0].length-1);
  const literal=/(?:^|[,{])\s*["']?(cmd|workdir|session_id)["']?\s*:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\x60(?:[^\x60\\]|\\.)*\x60|\d+)\s*(?=[,}])/g;
  for(const [,name,raw] of body.matchAll(literal)){
    if(Object.hasOwn(args,name))return row;
    if(raw.startsWith('"')||/^\d/.test(raw)){
      try{args[name]=JSON.parse(raw)}catch{return row}
    }else{
      if(raw.includes('$'+'{')||/\\(?![\\'"\x60])/.test(raw))return row;
      args[name]=raw.slice(1,-1).replace(/\\([\\'"\x60])/g,'$1');
    }
  }
  if(/\bworkdir\b["']?\s*:/.test(body)&&!args.workdir)return row;
  return {type:'function_call',name:calls[0][1],arguments:args,call_id:tool.call_id??tool.id,timestamp:row.timestamp};
}
function direct(raw,cwd,role){
  const path=datasetPath(raw,cwd);
  return path?[{path,role}]:[];
}
function failed(item){
  return item?.is_error===true||item?.interrupted===true||!!item?.error||
    /^(?:failed|error|declined|cancelled|canceled|aborted)$/i.test(string(item?.status));
}
function outcome(item){
  const data=decode(item.output);
  if(failed(item)||failed(data))return false;
  const code=item.exit_code??item.exitCode??data?.exit_code??data?.metadata?.exit_code;
  if(code!=null)return code===0||code==='0';
  const header=string(data?.output??data).slice(0,1200);
  const marker=/(?:process exited with code|exit code:|"exit_code":)\s*(-?\d+)\b/i.exec(header);
  if(marker)return Number(marker[1])===0;
  if(/success\. updated the following files/i.test(header))return true;
  return data?.session_id??/Process running with session ID:?\s+([\w.-]+)/i.exec(header)?.[1]??false;
}

function reader(kind,fallback,accept){
  // Keep only classified evidence, never the command, output, or conversation.
  const pending=new Map(),links=new Set();
  let cwd='',client='',estimated=false;
  function remember(id,refs,time){
    if(!id||!refs?.length||!(Number.isSafeInteger(id)||/^[\w.-]{1,160}$/.test(string(id))))return;
    pending.set(id,{refs:refs.slice(0,256),time,estimated});
    if(pending.size>128)pending.delete(pending.keys().next().value);
  }
  function finish(id,success){
    const call=pending.get(id);
    if(!call)return;
    pending.delete(id);
    if(success===true){
      for(const ref of call.refs)accept({...ref,time:call.time,client,...call.estimated&&{estimated:true}});
    }else if(success!==false&&/^[\w.-]{1,160}$/.test(success)){
      pending.set('poll:'+success,call);
    }
  }
  function answer(text,time){
    for(const ref of extractEvidence(text,'','link')){
      if(!links.has(ref.path))accept({...ref,time,client,...estimated&&{estimated:true}});
      if(links.size<1024)links.add(ref.path);
    }
  }
  function codex(row,time){
    if(row.type==='session_meta')client=originLabel(row.payload?.originator);
    if(row.type==='session_meta'||row.type==='turn_context'){
      cwd=string(row.payload?.cwd)||cwd;
      links.clear();
      return;
    }
    const item=row.payload??row;
    if(item.type==='message'&&item.role==='assistant'&&item.phase==='final_answer'&&Array.isArray(item.content)){
      for(const part of item.content)if(part?.type==='output_text')answer(part.text,time);
    }else if(item.type==='agent_message'&&item.phase==='final_answer')answer(item.message,time);
    else if(item.type==='task_complete')answer(item.last_agent_message,time);
    const rawId=item.call_id??item.id;
    const id=Number.isSafeInteger(rawId)?String(rawId):string(rawId);
    if(!/^[\w.-]{1,160}$/.test(id))return;
    if(['function_call_output','custom_tool_call_output','exec_command_end'].includes(item.type)){
      if(pending.has(id))finish(id,outcome(item));
      return;
    }
    if(['custom_tool_call','function_call'].includes(item.type)&&/^(?:functions\.)?apply_patch$/.test(string(item.name))){
      const args=decode(item.arguments);
      remember(id,extractEvidence(item.input??args?.input??args?.patch??args,string(args?.workdir)||string(args?.cwd)||cwd,'patch'),time);
      return;
    }
    for(const event of eventLines(unwrap(row),'codex')){
      if(event.type==='call')remember(id,extractEvidence(event.command,event.cwd||cwd),event.time||time);
      if(event.type==='poll'){
        const call=pending.get('poll:'+event.session);
        if(call){pending.delete('poll:'+event.session);pending.set(id,call)}
      }
    }
  }
  function claude(row,time){
    const parts=row.message?.content;
    if(!Array.isArray(parts)||(row.message.role&&row.message.role!==row.type))return;
    cwd=string(row.cwd)||cwd;
    for(const part of parts){
      if(row.type==='assistant'&&part?.type==='text'&&row.message.stop_reason==='end_turn')answer(part.text,time);
      if(row.type==='assistant'&&part?.type==='tool_use'){
        const input=part.input,base=string(input?.cwd)||string(input?.workdir)||cwd;
        if(['Bash','PowerShell'].includes(part.name))remember(part.id,extractEvidence(input?.command,base),time);
        if(['Read','Write','Edit','MultiEdit'].includes(part.name)){
          const role=part.name==='Read'?'input':part.name==='Write'?'output':'edit';
          remember(part.id,direct(input?.file_path,base,role),time);
        }
      }
      if(row.type==='user'&&part?.type==='tool_result'){
        const detail=parts.length===1?row.toolUseResult:null;
        finish(part.tool_use_id,!failed(part)&&!failed(detail)&&!(detail?.exitCode||detail?.exit_code||detail?.backgroundTaskId));
      }
    }
  }
  function agy(row,time){
    if(row.source!=='MODEL'||!Number.isSafeInteger(row.step_index)||row.step_index<0||row.error)return;
    if(row.type==='PLANNER_RESPONSE'){
      if(row.status!=='DONE'||!Array.isArray(row.tool_calls)||row.tool_calls.length>128)return;
      for(const [i,tool] of row.tool_calls.entries()){
        const args=tool?.args,id=row.step_index+1+i,base=string(decode(args?.Cwd));
        const cmd=string(decode(args?.CommandLine));
        if(tool?.name==='run_command'&&cmd&&!/<truncated[^>]*>/i.test(cmd))remember(id,extractEvidence(cmd,base),time);
        else if(args?.TargetFile||args?.AbsolutePath||args?.Path&&['read_file','write_file','edit_file'].includes(tool.name)){
          const ref=decode(args.TargetFile??args.AbsolutePath??args.Path);
          const role=tool.name==='write_file'?'output':args.TargetFile||tool.name==='edit_file'?'edit':'input';
          remember(id,direct(ref,base,role),time);
        }
      }
    }else if(row.status!=='RUNNING'){
      const exit=/^Command exited with code (-?\d+)\.?\s*$/im.exec(string(row.content));
      finish(row.step_index,row.status==='DONE'&&(!exit||Number(exit[1])===0));
    }
  }
  return line=>{
    if(kind==='codex'&&!relevant.test(line))return;
    let row;
    try{row=JSON.parse(line)}catch{return}
    if(!row||typeof row!=='object')return;
    const stamp=row.timestamp??row.created_at;
    const ms=typeof stamp==='number'?stamp:Date.parse(string(stamp));
    estimated=!(Number.isFinite(ms)&&ms>0&&ms<8640000000000000);
    const time=estimated?fallback:Math.floor(ms);
    if(kind==='codex')codex(row,time);
    if(kind==='claude')claude(row,time);
    if(kind==='agy')agy(row,time);
  };
}

export async function scanTranscript(file,kind,accept){
  const compressed=/\.jsonl\.zst$/i.test(file.relative);
  const same=stat=>stat.isFile()&&stat.dev===file.dev&&stat.ino===file.ino&&
    (compressed?stat.size===file.size&&stat.mtimeMs===file.mtimeMs:stat.size>=file.size);
  if(!same(await lstat(file.full)))throw Error('Transcript changed');
  if(!file.size)return;
  if(file.size>maxBytes)throw Error('Transcript too large');
  const handle=await open(file.full,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
  try{
    if(!same(await handle.stat()))throw Error('Transcript changed');
    const parse=reader(kind,Math.floor(file.mtimeMs),accept);
    const input=handle.createReadStream({start:0,end:file.size-1,highWaterMark:MiB,autoClose:false});
    const stages=compressed?[createZstdDecompress({chunkSize:MiB,params:{[zstd.ZSTD_d_windowLogMax]:27}})]:[];
    await pipeline(input,...stages,async chunks=>{
      // Drop oversized rows until the next newline. Never parse their suffix.
      let tail=Buffer.alloc(0),skip=false,expanded=0;
      for await(const chunk of chunks){
        expanded+=chunk.length;
        if(expanded>maxBytes)throw Error('Expanded transcript too large');
        const buf=tail.length?Buffer.concat([tail,chunk]):chunk;
        let start=0,end;
        while((end=buf.indexOf(10,start))!==-1){
          if(!skip&&end-start<=2*MiB)parse(buf.toString('utf8',start,end));
          skip=false;
          start=end+1;
        }
        if(buf.length-start>2*MiB)skip=true;
        tail=skip?Buffer.alloc(0):buf.subarray(start);
      }
      if(tail.length)parse(tail.toString('utf8'));
    });
    if(!same(await handle.stat()))throw Error('Transcript changed');
  }finally{await handle.close()}
}
