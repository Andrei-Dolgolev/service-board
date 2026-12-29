import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,readFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {activity} from '../lib/activity.mjs';
import {readLibrary,findItems} from '../lib/agent.mjs';
import {handler,config} from '../lib/mcp.mjs';

const root=join(import.meta.dirname,'..');
function fixture(t){
  const tmp=mkdtempDisposableSync(join(tmpdir(),'example-agent-'));
  t.after(()=>tmp.remove());
  const dir=tmp.path;
  const {db,close}=activity(dir);
  const scripts=['gather.mjs','publish.mjs'];
  const location='C:/private-folder/Daily Bulletin';
  for(const [i,name] of scripts.entries()){
    const step={session:'demo',turn:'same',ref:'SECRET_REF'+i,time:1731000000000+i*10000,source:'Codex',location,
      script:location+'/'+name,outputs:i?[location+'/feed.xml']:[],state:'completed',invocation:{args:['--option','PRIVATE_VALUE']}};
    db.prepare('INSERT INTO workflow_steps VALUES(?,?)').run(name,JSON.stringify(step));
  }
  db.prepare('INSERT INTO runs VALUES(?,?,?)').run('demo',3,JSON.stringify({name:'Preview',identity:'demo',
    time:1731000000000,location,reason:'HIDDEN_REASON',status:'ready',family:'Preview',source:'Claude Code',start:'node server.js --private HIDDEN',port:8933,ref:'SECRET_REF'}));
  close();
  return dir;
}
const call=(run,name,args)=>run({id:1,jsonrpc:'2.0',method:'tools/call',params:{name,arguments:args}});
const body=response=>JSON.parse(response.result.content[0].text);

test('An agent recovers an unnamed workflow from output evidence without paths, transcripts or command arguments',t=>{
  const dir=fixture(t),path=join(dir,'activity.sqlite'),before=readFileSync(path);
  const run=handler(()=>readLibrary(dir));
  const result=body(call(run,'search_board',{type:'workflow',query:'RSS'}));
  assert.equal(result.total,1);
  assert.match(result.items[0].title,/Daily Bulletin/i);
  const {id}=result.items[0];
  const info=body(call(run,'get_item',{id}));
  assert.deepEqual(info.scripts,['gather.mjs','publish.mjs']);
  assert.deepEqual(info.outputs,['feed.xml']);
  assert.equal(info.lastOutcome,'completed');
  assert.equal(body(call(run,'search_board',{query:'feed.xml',type:'workflow'})).items[0].id,id);
  const service=body(call(run,'search_board',{query:'8933'}));
  assert.equal(service.total,1);
  const details=body(call(run,'get_item',{id:service.items[0].id}));
  assert.equal(details.recordedPort,8933);
  assert.doesNotMatch(JSON.stringify({info,service,details}),/HIDDEN|SECRET|private|PRIVATE|[A-Z]:[\\/]|node server/i);
  assert.equal(call(handler(()=>readLibrary(dir)),'get_item',{id}).result.isError,true);
  assert.deepEqual(readFileSync(path),before);
});

test('Queries cannot select SQL, paths, modifications or unbounded results',()=>{
  let reads=0;
  const run=handler(()=>{reads++;return [];});
  for(const name of ['run','sync','query','schedule','open','read_file'])
    assert.equal(call(run,name,{}).error.code,-32602);
  for(const args of [{query:'x',path:'x'},{query:'x',action:'run'}])assert.ok(call(run,'search_board',args).error);
  for(const args of [{},{query:' '},{query:'a'.repeat(161)},{query:'a',limit:11},{query:'a',limit:0},{query:'*'},{query:'a',type:'chat'}])
    assert.equal(call(run,'search_board',args).result.isError,true);
  assert.equal(reads,0);
  assert.equal(findItems(Array.from({length:16},(_,i)=>({terms:'test',summary:{title:'test '+i}})),{query:'test'}).items.length,5);
});

test('Fresh stdio MCP session advertises only two read-only tools and leaves an empty index untouched',t=>{
  const dir=mkdtempDisposableSync(join(tmpdir(),'empty-agent-'));t.after(()=>dir.remove());
  const cli=join(root,'board.mjs');
  const req=(id,method,params)=>JSON.stringify({id,method,params,jsonrpc:'2.0'});
  const input=['not json','x'.repeat(70000),req(1,'initialize',{protocolVersion:'2025-06-18'}),req(undefined,'notifications/initialized'),
    req(2,'tools/list'),req(3,'tools/call',{name:'search_board',arguments:{query:'weekly'}}),req(4,'ping')].join('\n')+'\n';
  const reply=spawnSync(process.execPath,['--no-warnings',cli,'mcp'],{input,encoding:'utf8',env:{...process.env,SERVICE_BOARD_HOME:dir.path},timeout:12000});
  assert.equal(reply.status,0,reply.stderr);
  const data=reply.stdout.trim().split('\n').map(s=>JSON.parse(s));
  assert.equal(data.length,6);
  assert.equal(data[0].error.code,-32700);assert.equal(data[1].error.code,-32700);
  assert.equal(data[2].result.protocolVersion,'2025-06-18');
  assert.deepEqual(data[3].result.tools.map(t=>t.name),['search_board','get_item']);
  assert.ok(data[3].result.tools.every(t=>t.annotations.readOnlyHint&&!t.annotations.openWorldHint));
  assert.equal(body(data[4]).total,0);
  assert.deepEqual(readdirSync(dir.path),[]);
  assert.equal(JSON.parse(config(cli,'claude')).mcpServers.service_board.args[1],cli);
  assert.match(config(cli,'codex'),/mcp_servers.service_board/);
  assert.equal(JSON.parse(config(cli,'wsl','C:\\Program Files\\node.exe')).mcpServers.service_board.command,'/mnt/c/Program Files/node.exe');
});
