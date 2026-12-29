import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempDisposableSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {activity} from '../lib/activity.mjs';
import {transcriptStep} from '../lib/workflow-store.mjs';
import {workflowCards} from '../lib/workflows.mjs';
import {datasetPath} from '../lib/dataset-access.mjs';
import {workflowInvocation,workflowStep} from '../lib/workflow-step.mjs';
import {recognizeTask} from '../lib/tasks.mjs';

test('Data-only output discovery does not expand which commands can run',()=>{
  const dir='D:\\Samples\\Research';
  for(const name of ['articles.jsonl','news.ndjson','measurements.sqlite3']){
    const cmd='python gather.py --output '+name;
    assert.deepEqual(workflowStep(cmd,dir,true).outputs,[dir+'\\'+name]);
    assert.equal(workflowInvocation(cmd,dir),undefined);
    assert.equal(recognizeTask('start '+name,dir).artifact,dir+'\\'+name);
  }
  assert.equal(workflowStep('python gather.py --output activity.jsonl',dir,true),undefined);
});
import {datasetRefs,datasetCards,datasetQuery} from '../lib/datasets.mjs';

const time=Date.UTC(2025,9,10,9);
const home='/home/demo/Research';
const feed='<rss version="2.0"><channel><title>Lab updates</title><item><title>New discovery</title>'+
  '<description>Example observations</description></item><item><title>Earlier</title></item></channel></rss>';
function step(n,overrides={}){
  return {state:'completed',source:'Codex Desktop',ref:'agent.jsonl · '+n,time:time+n,
    script:home+'/publish_briefing.py',session:'example',turn:'collect',location:home,outputs:[],...overrides};
}
const inspect=paths=>new Map(paths.map(p=>[p,{size:1234,modified:time,issue:'',
  buffer:Buffer.from(p.endsWith('/feed.xml')?feed:'<settings/>')}]));

test('Successful tool invocations produce separate, grouped database entries without implying authorship',()=>{
  const context={},hits=[],source={label:'Codex CLI',file:'example.jsonl',kind:'codex'};
  for(const [i,args] of ['--database morning/records.sqlite3','--database=evening/records.sqlite3',
    '--db morning/records.sqlite3','--database missing/records.sqlite3'].entries()){
    const command='python collect_weather.py '+args;
    transcriptStep({type:'call',command,time:time+i},source,context,i*2,hits,String(i),home);
    transcriptStep({type:'result',completed:true,failed:i===3},source,context,i*2+1,hits,String(i),home);
  }
  assert.equal(hits.length,4);
  const refs=datasetRefs(hits,[]);
  const cards=datasetCards(refs,[],inspect);
  assert.equal(cards.length,2);
  const [a,b]=cards;
  assert.equal(a.dataset.path,home+'/morning/records.sqlite3');
  assert.equal(b.dataset.path,home+'/evening/records.sqlite3');
  assert.notEqual(a.id,b.id);
  assert.notEqual(a.name,b.name);
  assert.deepEqual(a.uses.map(u=>u.time),[time+2,time]);
  assert.equal(a.dataset.siblings,2);
  assert.equal(a.dataset.group,b.dataset.group);
  assert.equal(a.dataset.format,'SQLite');
  assert.equal(a.dataset.role,'Database argument');
  assert.equal(a.dataset.system,'Ubuntu');
  assert.equal(a.dataset.scripts[0],home+'/collect_weather.py');
  assert.equal(datasetCards(datasetRefs(hits.toReversed(),[]),[],inspect)[0].id,a.id);
});

test('Local feed links, explicit outputs and recorded artifacts retain distinct evidence',()=>{
  const linked=home+'/newsletter/feed.xml',csv=home+'/results.csv',data=home+'/prices.json';
  const stages=[step(1,{links:[linked,home+'/layout.xml']}),step(2,{outputs:[data],links:[data],source:'Codex',client:'Codex Desktop'})];
  const refs=datasetRefs(stages,[{status:'artifact',time,source:'Claude Code',artifact:csv}]);
  const flows=workflowCards(stages);
  const cards=datasetCards(refs,flows,inspect);
  assert.equal(cards.length,3);
  const rss=cards.find(c=>c.dataset.format==='RSS');
  assert.equal(rss.dataset.workflowId,flows[0].id);
  assert.equal(rss.dataset.role,'Linked in the same turn');
  assert.equal(rss.dataset.needsReview,true);
  assert.equal(rss.dataset.path,linked);
  assert.equal(rss.dataset.size,1234);
  assert.ok(rss.dataset.modified);
  assert.equal(cards.find(c=>c.artifact===csv).dataset.role,'File activity');
  const output=cards.find(c=>c.artifact===data);
  assert.equal(output.dataset.role,'Output target');
  assert.equal(output.uses[0].source,'Codex Desktop');
  assert.equal(output.count,1);
  assert.doesNotMatch(JSON.stringify(cards),/New discovery|Example observations/);
  const ambiguous=datasetCards(refs,[...flows,{...flows[0],id:'other'}],inspect);
  assert.equal(ambiguous.find(c=>c.artifact===linked).dataset.workflowId,'');
});

test('Separate experiments with identical file and trial names keep distinct headers',()=>{
  const paths=['alpha','beta'].flatMap(project=>['morning','evening'].map(dir=>home+'/'+project+'/'+dir+'/results.db'));
  const cards=datasetCards(datasetRefs([step(1,{outputs:paths})],[]),[],inspect);
  assert.equal(new Set(cards.map(c=>c.dataset.group)).size,2);
  assert.ok(cards.every(c=>c.dataset.siblings===2&&!c.dataset.needsReview));
});

test('Only eligible local paths from confirmed events enter the dataset catalog',()=>{
  const bad=['../outside.csv','.hidden/archive.db','secrets.json','settings.json','package-lock.json','token.csv',
    'C:\\Users\\Demo\\AppData\\data.db','D:\\Studio\\AUX.db','\\\\server\\files\\sample.csv',
    'https://example.invalid/export.json','notes.md','stats.constructor','bad\0file.csv','report.json?name=detail',null,42];
  for(const file of bad)assert.equal(datasetPath(file,home),'');
  const refs=datasetRefs([step(1,{outputs:bad,invocation:{args:['--expectations','ignored.json','--token=abc.csv']}}),
    step(2,{state:'failed',outputs:['failure.tsv'],links:['failed.xml']}),
    step(3,{state:'incomplete',links:['unfinished.json']}),
    step(4,{time:0,links:['undated.json']})],[{status:'attempt',artifact:home+'/unverified.csv',time}]);
  assert.equal(refs.size,0);
  assert.equal(datasetPath('/mnt/d/lab/metrics.db'),'D:\\lab\\metrics.db');
  assert.equal(datasetPath('\\\\wsl.localhost\\Ubuntu\\home\\demo\\lab\\records.jsonl'),'/home/demo/lab/records.jsonl');
  const aliases=datasetRefs([step(5,{outputs:['D:\\Lab\\METRICS.db','/mnt/d/lab/metrics.db']})],[]);
  assert.equal(aliases.size,1);
});

test('Structured query requests cannot supply file paths, SQL, invalid ranges or a mismatched catalog entry',async()=>{
  const refs=datasetRefs([step(1,{outputs:['values.csv']})],[]);
  const [id]=refs.keys();
  for(const options of [{path:'values.csv'},{sql:'SELECT 1'},{column:7},{desc:'false'},{limit:101},{offset:-1},
      {offset:0.1},{search:'a\0b'},{search:'x'.repeat(513)}]){
    await assert.rejects(datasetQuery(refs,{id,...options}),/structured|field|sort|page/);
  }
  await assert.rejects(datasetQuery(refs,{id:'unknown'}),/indexed/);
  await assert.rejects(datasetQuery(new Map([[id,{path:home+'/another.csv'}]]),{id}),/indexed/);
});

test('Desktop CLI discovers and queries only indexed files using a disposable local home',t=>{
  // The Windows temp directory is typically under AppData, intentionally off limits.
  const base=[process.cwd(),tmpdir()].find(dir=>datasetPath(join(dir,'Sample data','records.db')));
  if(!base)return t.skip('Use a regular project directory outside hidden or system folders.');
  const tmp=mkdtempDisposableSync(join(base,'Sample data '));
  t.after(()=>tmp.remove());
  const dir=tmp.path,state=join(dir,'index'),dbPaths=[];
  mkdirSync(state);
  for(const name of ['north','south']){
    mkdirSync(join(dir,name));
    const file=join(dir,name,'records.sqlite3');
    dbPaths.push(file);
    const db=new DatabaseSync(file);
    try{
      db.exec('CREATE TABLE results (station TEXT, total INTEGER)');
      db.prepare('INSERT INTO results VALUES (?,?)').run(name,12);
    }finally{db.close();}
  }
  const xml=join(dir,'feed.xml');
  writeFileSync(xml,feed);
  writeFileSync(join(dir,'empty.csv'),'');
  const unlisted=join(dir,'unlisted.json');
  writeFileSync(unlisted,'[{"name":"unlisted record"}]');
  const history=activity(state);
  try{
    const add=history.db.prepare('INSERT INTO workflow_steps VALUES(?,?)');
    for(const [i,name] of ['north','south'].entries()){
      const script=join(dir,'collect_readings.py');
      add.run(name,JSON.stringify(step(i,{location:dir,script,invocation:{
        script,directory:dir,args:['--database',join(name,'records.sqlite3')]}})));
    }
    add.run('publish',JSON.stringify(step(3,{location:dir,script:join(dir,'publish_digest.py'),
      turn:'publish',links:[xml,join(dir,'empty.csv'),join(dir,'missing.csv')]})));
  }finally{history.close();}
  const env={SERVICE_BOARD_HOME:state,USERPROFILE:dir,HOME:dir,SystemRoot:process.env.SystemRoot,NODE_NO_WARNINGS:'1'};
  function cli(args,request,expectError=false){
    const p=spawnSync(process.execPath,[join(import.meta.dirname,'..','board.mjs'),...args],{
      env,input:request?JSON.stringify(request):'',encoding:'utf8',timeout:20000,windowsHide:true});
    assert.ifError(p.error);
    if(expectError){
      assert.equal(p.status,1);
      assert.equal(p.stdout,'');
      assert.doesNotMatch(p.stderr,/unlisted record/);
      return p.stderr;
    }
    assert.equal(p.status,0,p.stderr);
    return JSON.parse(p.stdout);
  }
  const status=()=>cli(['status','--datasets','--json']).services;
  const query=(args,fail)=>cli(['dataset-query'],args,fail);
  const cards=status();
  assert.equal(cards.length,5);
  assert.ok(cards.every(c=>c.status==='dataset'));
  assert.doesNotMatch(JSON.stringify(cards),/New discovery|unlisted/);
  assert.equal(cli(['status','--json']).services.length,0);
  const unavailable=cards.filter(c=>c.dataset.issue);
  assert.equal(unavailable.length,2);
  for(const c of unavailable)assert.equal(query({id:c.id},true).trim(),c.dataset.issue);
  for(const [i,file] of dbPaths.entries()){
    const card=cards.find(c=>c.dataset.path===file);
    assert.deepEqual(cli(['dataset-counts'],{id:card.id}),{tables:['results'],counts:[1]});
    assert.match(cli(['dataset-counts'],{id:card.id,sql:'SELECT 1'},true),/SQLite/);
    assert.equal(card.dataset.siblings,2);
    const result=query({id:card.id,table:'results',sort:'total',desc:true,limit:10});
    assert.deepEqual(result.rows,[[i?'south':'north','12']]);
  }
  const rss=cards.find(c=>c.dataset.format==='RSS');
  assert.ok(rss.dataset.workflowId);
  assert.match(cli(['dataset-counts'],{id:rss.id},true),/SQLite/);
  assert.match(cli(['dataset-counts'],{id:unlisted},true),/indexed/);
  assert.match(query({id:unlisted},true),/indexed/);
  assert.match(query({id:rss.id,path:unlisted},true),/structured/);
  const before=readFileSync(xml);
  const result=query({id:rss.id,column:'title',search:'DISCOVERY'});
  assert.equal(result.total,1);
  assert.equal(result.rows[0][result.columns.indexOf('title')],'New discovery');
  assert.deepEqual(readFileSync(xml),before);
  // A new query checks the file again, without caching records in the index.
  writeFileSync(xml,feed.replace('New discovery','Recent item'));
  assert.equal(query({id:rss.id,search:'discovery'}).total,0);
  assert.equal(status().find(c=>c.dataset.path===xml).id,rss.id);
});
