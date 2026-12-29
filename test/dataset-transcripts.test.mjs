import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempDisposable,writeFile,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {zstdCompressSync} from 'node:zlib';
import {scanTranscript} from '../lib/dataset-transcripts.mjs';

const cwd='D:\\Samples\\Research',timestamp='2025-01-19T13:14:00Z';
const call=(call_id,cmd)=>({type:'response_item',timestamp,payload:{
  type:'function_call',name:'exec_command',call_id,arguments:JSON.stringify({cmd})}});
const result=(call_id,output='Process exited with code 0\nOutput: ignore.csv')=>({
  type:'response_item',payload:{type:'function_call_output',call_id,output}});
async function fixture(dir,rows,compressed=false){
  const relative='sample.jsonl'+(compressed?'.zst':''),full=join(dir,relative);
  const bytes=Buffer.from(rows.map(row=>typeof row==='string'?row:JSON.stringify(row)).join('\r\n'));
  await writeFile(full,compressed?zstdCompressSync(bytes):bytes);
  return {full,relative,...await lstat(full)};
}
async function scan(file,kind='codex'){
  const hits=[];
  await scanTranscript(file,kind,item=>hits.push(item));
  return hits;
}

test('plain and compressed Codex sessions preserve only successful path evidence',async()=>{
  await using tmp=await mkdtempDisposable(join(tmpdir(),'dataset-events-'));
  const rows=[
    {type:'session_meta',payload:{cwd,originator:'codex_desktop'}},
    'malformed row',
    {type:'response_item',payload:{type:'message',role:'user',content:'[user](D:/Samples/user.db)'}},
    call('failed','cat failed.csv'),call('unfinished','cat unfinished.csv'),
    call('ok','#'+'x'.repeat(25000)+'\npython -c "sqlite3.connect(\'store.sqlite\')"'),
    result('failed','Exit code: 1\nOutput: Process exited with code 0'),
    result('ok'),result('ok'),
    {type:'response_item',timestamp,payload:{type:'custom_tool_call',name:'apply_patch',call_id:'edit',
      input:'*** Begin Patch\n*** Update File: rows.csv\n+unrelated.csv\n*** End Patch'}},
    {type:'response_item',payload:{type:'custom_tool_call_output',call_id:'edit',output:'Success. Updated the following files:\nM rows.csv'}},
    {type:'turn_context',payload:{cwd:'/home/test/samples'}},
    {type:'event_msg',timestamp,payload:{type:'exec_command_begin',call_id:'shell',command:['/bin/bash','-lc','jq . rows.json > report.tsv']}},
    {type:'event_msg',payload:{type:'exec_command_end',call_id:'shell',exit_code:0}},
    {type:'response_item',timestamp,payload:{type:'message',role:'assistant',phase:'final_answer',content:[{type:'output_text',text:'[summary](/home/test/samples/final.csv)'}]}},
    {type:'event_msg',payload:{type:'task_complete',last_agent_message:'[summary](/home/test/samples/final.csv)'}}
  ];
  for(const compressed of [false,true]){
    const file=await fixture(tmp.path,rows,compressed);
    assert.deepEqual(await scan(file),[
      {path:cwd+'\\store.sqlite',role:'database'},{path:cwd+'\\rows.csv',role:'edit'},
      {path:'/home/test/samples/rows.json',role:'reference'},{path:'/home/test/samples/report.tsv',role:'output'},
      {path:'/home/test/samples/final.csv',role:'link'}
    ].map(row=>({...row,client:'Codex Desktop',time:Date.parse(timestamp)})));
  }
});

test('shell wrapper and polling results are correlated by ID within one file',async()=>{
  await using tmp=await mkdtempDisposable(join(tmpdir(),'dataset-wrapper-'));
  const file=await fixture(tmp.path,[
    {type:'session_meta',payload:{cwd,originator:'unknown'}},
    {type:'response_item',timestamp,payload:{type:'custom_tool_call',call_id:'wrapper',name:'exec',
      input:'text(await tools.exec_command({cmd:"cat source.tsv",workdir:"D:/Samples/Subset"}))'}},
    {type:'response_item',payload:{type:'custom_tool_call_output',call_id:'wrapper',output:'{"metadata":{"exit_code":0}}'}},
    call('start','cat first.csv'),result('start','Process running with session ID 712'),
    {type:'response_item',payload:{type:'function_call',name:'write_stdin',call_id:'poll',arguments:'{"session_id":712}'}},
    result('poll'),call('other','cat unrelated.db')
  ]);
  assert.deepEqual((await scan(file)).map(row=>row.path),['D:\\Samples\\Subset\\source.tsv',cwd+'\\first.csv']);
  assert.deepEqual(await scan(await fixture(tmp.path,[result('other')])),[]);
});

test('Claude pairs tool uses with successful results and ignores user text and tool output',async()=>{
  await using tmp=await mkdtempDisposable(join(tmpdir(),'dataset-claude-'));
  const use=(id,name,input)=>({type:'tool_use',id,name,input});
  const done=(tool_use_id,is_error=false)=>({type:'tool_result',tool_use_id,is_error,content:'ignore.db'});
  const file=await fixture(tmp.path,[
    {type:'assistant',cwd,message:{role:'assistant',content:[
      use('a','Read',{file_path:'table.tsv'}),use('b','Write',{file_path:'source.jsonl',content:'ignore.csv'}),
      use('c','Edit',{file_path:'data.csv'}),use('d','Bash',{command:'sqlite3 store.db'}),
      use('e','PowerShell',{command:'Get-Content missing.csv'})]}},
    {type:'user',message:{content:[done('c'),done('a'),done('d'),done('e',true),done('b'),{type:'text',text:'other.db'}]}}
  ]);
  assert.deepEqual((await scan(file,'claude')).map(row=>[row.path,row.role,row.time]),[
    ['data.csv','edit'],['table.tsv','input'],['store.db','database'],['source.jsonl','output']
  ].map(([fileName,role])=>[cwd+'\\'+fileName,role,Math.floor(file.mtimeMs)]));
});

test('Antigravity matches successful result positions including compact JSON arguments',async()=>{
  await using tmp=await mkdtempDisposable(join(tmpdir(),'dataset-five-'));
  const base={source:'MODEL',status:'DONE',created_at:timestamp};
  const file=await fixture(tmp.path,[
    {...base,type:'PLANNER_RESPONSE',step_index:1,tool_calls:[
      {name:'other'},{name:'run_command',args:{CommandLine:JSON.stringify('cat rows.tsv'),Cwd:JSON.stringify(cwd)}},
      {name:'view_file',args:{AbsolutePath:cwd+'\\read.json'}},{name:'write_to_file',args:{TargetFile:cwd+'\\data.csv'}},
      {name:'run_command',args:{CommandLine:'cat failed.db',Cwd:cwd}}
    ]},
    {...base,type:'GENERIC',step_index:2},
    {...base,type:'RUN_COMMAND',step_index:3,content:'Command exited with code 0.'},
    {...base,type:'VIEW_FILE',step_index:4},
    {...base,type:'WRITE_TO_FILE',step_index:5},
    {...base,type:'RUN_COMMAND',step_index:6,content:'Command exited with code 1.'}
  ]);
  assert.deepEqual((await scan(file,'agy')).map(row=>row.path),['rows.tsv','read.json','data.csv'].map(f=>cwd+'\\'+f));
});

test('Antigravity Path arguments require a successful file tool, including compact histories',async()=>{
  await using tmp=await mkdtempDisposable(join(tmpdir(),'dataset-path-'));
  const base={source:'MODEL',status:'DONE',created_at:timestamp};
  const file=await fixture(tmp.path,[
    {...base,type:'PLANNER_RESPONSE',step_index:1,tool_calls:[
      {name:'read_file',args:{Path:JSON.stringify(cwd+'\\items.jsonl')}},
      {name:'write_file',args:{Path:cwd+'\\sample.tsv'}},
      {name:'edit_file',args:{Path:cwd+'\\failed.csv'}},
      {name:'delete_file',args:{Path:cwd+'\\removed.tsv'}}
    ]},
    {...base,type:'GENERIC',step_index:2},
    {...base,type:'GENERIC',step_index:3},
    {...base,type:'GENERIC',step_index:4,status:'ERROR'},
    {...base,type:'GENERIC',step_index:5}
  ]);
  assert.deepEqual((await scan(file,'agy')).map(e=>[e.path,e.role]),[[cwd+'\\items.jsonl','input'],[cwd+'\\sample.tsv','output']]);
});

test('oversize rows do not leak tails and changed file identity is rejected',async()=>{
  await using tmp=await mkdtempDisposable(join(tmpdir(),'dataset-bounded-'));
  const file=await fixture(tmp.path,[
    {type:'session_meta',payload:{cwd}},
    ' '.repeat(3*1024*1024)+JSON.stringify(call('skip','cat too-large.db')),result('skip'),
    call('valid','cat kept.csv'),result('valid')
  ],true);
  assert.deepEqual((await scan(file)).map(row=>row.path),[cwd+'\\kept.csv']);
  await assert.rejects(scan({...file,ino:-1}),/changed/);
  await assert.rejects(scan({...file,dev:-1}),/changed/);
  await writeFile(file.full,'not a compressed frame');
  await assert.rejects(scan({...file,...await lstat(file.full)}));
});
