// Run from the repository root with node test/recall-fixture.mjs --generate.
// Log entries only. None of the recorded commands are executed.
import {mkdirSync,mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {activity} from '../lib/activity.mjs';
import {snapshot} from '../lib/history.mjs';
import {catalogRefs,datasetCards} from '../lib/datasets.mjs';

async function generate(){
  const temp=mkdtempDisposableSync(join(tmpdir(),'board-recall-'));
  const root=join(temp.path,'sessions');
  mkdirSync(root);
  const history=activity(temp.path);
  const source={label:'Codex',kind:'codex',id:'example',activityStatus:'Connected',root};
  const base='D:\\Practice\\';
  // Spread the targets through the year and use the same filenames elsewhere.
  // Expected filenames and project identities are checked only after retrieval.
  const tasks=[
    [19,'orchard','python refresh.py --output articles.xml','orchard feed','Outputs','articles.xml'],
    [75,'lagoon','python collect.py --output export.csv','lagoon csv','Outputs','export.csv'],
    [101,'museum','python -m http.server 8830','museum','Local services','8830'],
    [136,'wind-farm','python forecast.py --output weekly.tsv','wind weekly','Outputs','weekly.tsv'],
    [201,'canopy','python normalize.py','canopy norm','Scripts','normalize.py'],
    [249,'harbour','python package.py --output digest.html','harbour','Outputs','digest.html'],
    [299,'trail-maps','python render.py --output contour.svg','contour','All matches','contour.svg'],
    [356,'copper','python ingest.py --output samples.jsonl','copper samples','All matches','samples.jsonl'],
    [422,'civic','python -m http.server 8730','civic 873','All matches','8730'],
    [464,'tundra','python summarize.py --output budget.csv','tundra report','Outputs','budget.csv']
  ];
  // A second independent corpus emphasizes old uses, renamed files and
  // client/date clues. Targets below repeat later in the same project.
  const mixed=process.argv.includes('--mixed');
  if(mixed){
    tasks.splice(0,tasks.length,
      [15,'field-journal','python refresh.py --output articles.xml','journal January Claude','Outputs','articles.xml'],
      [39,'harvest-lab','python collect.py --output export.csv','harvest February','Outputs','export.csv'],
      [75,'urban-garden','python -m http.server 8830','garden Claude','Local services','8830'],
      [102,'west-ridge','python forecast.py --output weekly.tsv','April ridge','Outputs','weekly.tsv'],
      [140,'film-review','python normalize.py','film May','Scripts','normalize.py'],
      [169,'lighthouse','python package.py --output digest.html','June digest','Outputs','digest.html'],
      [194,'walking-atlas','python render.py --output contour.svg','atlas July','Outputs','contour.svg'],
      [231,'mineral-survey','python ingest.py --output samples.jsonl','August Claude jsonl','Outputs','samples.jsonl'],
      [263,'community-centre','python -m http.server 8730','centre September','Local services','8730'],
      [295,'polar-expedition','python summarize.py --output budget.csv','travel costs','Outputs','budget.csv']);
  }
  const sources=[source];
  const claude={label:'Claude Code',kind:'claude',id:'second',activityStatus:'Connected',root:join(temp.path,'projects')};
  if(mixed){mkdirSync(claude.root);sources.push(claude);}
  try{
    const topics=['orchard','lagoon','museum','wind','canopy','harbour','trail','copper','civic','tundra'];
    const actions=['python refresh.py --output articles.xml','python collect.py --output export.csv',
      'python -m http.server 8830','python forecast.py --output weekly.tsv','python normalize.py',
      'python package.py --output digest.html','python render.py --output elevation.svg',
      'python ingest.py --output samples.jsonl','python -m http.server 8730','python summarize.py --output budget.csv'];
    for(let i=0;i<500;i++){
      const target=tasks.find(t=>t[0]===i);
      const repeat=mixed&&tasks[i-470];
      const project=target?.[1]??repeat?.[1]??topics[i%10]+'-study-'+String(Math.floor(i/10)%(mixed?7:50)).padStart(2,'0');
      const cmd=target?.[2]??(repeat?repeat[2].replace('contour.svg','elevation.svg'):actions[(Math.floor(i/10)+i)%10]);
      const useClaude=mixed&&!repeat&&i%2===1;
      const id='00000000-0000-4000-8000-'+String(i+1).padStart(12,'0');
      const timestamp=new Date(Date.UTC(2025,0,1,12)+i*86400000).toISOString();
      const port=cmd.match(/http\.server (\d+)/)?.[1];
      const rows=useClaude?[
        {type:'assistant',cwd:base+project,sessionId:id,message:{role:'assistant',content:[{type:'tool_use',id,name:'Bash',input:{command:cmd}}]}},
        {type:'user',cwd:base+project,sessionId:id,message:{role:'user',content:[{type:'tool_result',tool_use_id:id,is_error:false,content:port?'Listening on http://localhost:'+port+'/':'Completed'}]}}
      ]:[
        {type:'session_meta',payload:{id,cwd:base+project,originator:'codex_cli_rs'}},
        {type:'turn_context',payload:{turn_id:'t'+i}},
        {type:'response_item',payload:{type:'function_call',name:'exec_command',call_id:id,arguments:JSON.stringify({cmd})}},
        {type:'response_item',payload:{type:'function_call_output',call_id:id,output:port?'Listening on http://127.0.0.1:'+port+'/':{exit_code:0,output:''}}}
      ];
      writeFileSync(join(useClaude?claude.root:root,id+'.jsonl'),rows.map(r=>JSON.stringify({...r,timestamp})).join('\n')+'\n');
    }
    let scanned=0;
    for(const src of sources)for(let pass=0;pass<8;pass++){
      const batch=await history.scan(src);
      scanned+=batch.scanned;
      assert.equal(batch.skipped,0);
      if(!batch.more)break;
    }
    assert.equal(scanned,500);
    for(const src of sources)src.root='';
    const view=snapshot({read:()=>({projects:[],sources})},history,'','',true);
    // Never inspect a drive or actual file named by these fictional logs.
    view.services.push(...datasetCards(catalogRefs(history),view.services,paths=>
      new Map(paths.map(path=>[path,{size:320,buffer:Buffer.from(path.endsWith('.xml')?
        '<rss version="2.0"><channel><title>Articles</title></channel></rss>':'')}]))));
    const sessions=new Set(view.services.flatMap(p=>p.uses.map(u=>u.ref.split(' · ')[0])));
    assert.equal(sessions.size,500);
    const cases=tasks.map(([i,project,,query,mode,expected])=>({project:base+project,query,mode,expected,
      evidence:mixed?String(i+1).padStart(12,'0')+'.jsonl':''}));
    const repeated=view.services.filter(p=>new Set(p.uses.map(u=>u.ref.split(' · ')[0])).size>1).length;
    if(mixed)assert.ok(repeated>0);
    console.log(repeated+' cards span multiple sessions.');
    mkdirSync('.local',{recursive:true});
    writeFileSync(mixed?'.local/recall-mixed.json':'.local/recall-fixture.json',JSON.stringify({scanned,view,cases}));
    console.log(scanned+' sessions indexed, '+view.services.length+' cards, '+cases.length+' fixed clues.');
  }finally{history.close();temp.remove();}
}
if(process.argv.includes('--generate'))await generate();
