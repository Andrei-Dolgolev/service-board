import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { windowsSchedules, cronSchedules, timerSchedules, codexSchedule, discoverSchedules } from '../lib/schedules.mjs';

const last=1743522000000,next=last+3600000;
const psTask={
  name:'Make charts',path:'\\Reports\\',state:'Ready',last,next,result:0,
  actions:[{exe:'powershell.exe',args:'-NoProfile -File "D:\\Demo App\\plot.ps1" -Query DO_NOT_KEEP'}],
  triggers:[{type:'MSFT_TaskWeeklyTrigger',weeks:2,start:'2026-03-01T14:00:00'}]
};
test('Windows definitions carry verified trigger and result metadata, never arbitrary arguments',()=>{
  const [a,b]=windowsSchedules([psTask,{...psTask,name:'Background sync',state:'Disabled',result:1,
    triggers:[{repeat:'PT15M'}],actions:[{exe:'C:\\Windows\\System32\\wsl.exe',
      args:'-d Ubuntu -u demo --cd /home/demo/app -- /home/demo/app/scripts/sync --key DO_NOT_KEEP'}]}]);
  assert.equal(a.script,'D:\\Demo App\\plot.ps1');
  assert.equal(a.location,'D:\\Demo App');
  assert.equal(a.schedule,'Every 2 weeks at 14:00');
  assert.equal(a.outcome,'Succeeded');
  assert.equal(a.state,'Enabled');
  assert.equal(a.last,last);
  assert.equal(a.next,next);
  assert.equal(b.script,'/home/demo/app/scripts/sync');
  assert.equal(b.state,'Disabled');
  assert.equal(b.schedule,'Every 15m');
  assert.equal(b.next,0);
  assert.equal(b.outcome,'Failed');
  assert.doesNotMatch(JSON.stringify([a,b]),/DO_NOT_KEEP|--key|-Query/);
  assert.equal(a.id,windowsSchedules([{...psTask,state:'Disabled',last:next}])[0].id);
  assert.notEqual(a.id,b.id);
});

test('Windows interruptions, missed runs and in-progress records stay distinct from successful execution',()=>{
  const [interrupted,running]=windowsSchedules([
    {...psTask,name:'Update charts',result:0xC000013A,missed:17,triggers:[{...psTask.triggers[0],weekdays:10}]},
    {...psTask,state:'Running'}
  ]);
  assert.equal(interrupted.schedule,'Every 2 weeks · Mon, Wed at 14:00');
  assert.equal(interrupted.outcome,'Interrupted');
  assert.equal(interrupted.missed,17);
  assert.equal(running.state,'Running');
  assert.equal(running.outcome,'Unknown');
});

test('Only user scripts are considered and system jobs, secrets and expressions stay out',()=>{
  const tasks=windowsSchedules([
    {...psTask,path:'\\Microsoft\\Windows\\'},
    {...psTask,name:'Browser Updater'},
    {...psTask,actions:[{exe:'word.exe'}]},
    {...psTask,name:'https://demo:DO_NOT_KEEP@example.test',last:0,actions:[{exe:'node.exe',args:'https://demo:DO_NOT_KEEP@example.test/a.js'}]},
    {...psTask,result:0x41301,actions:[{exe:'powershell.exe',args:'-Command "Get-Content DO_NOT_KEEP"'}]},
    {...psTask,name:'Other',actions:[{exe:'cmd.exe',args:'/c .\\job.cmd DO_NOT_KEEP',cwd:'C:\\Projects\\Charts'}]}
  ]);
  assert.equal(tasks.length,3);
  assert.equal(tasks[0].script,'');
  assert.equal(tasks[0].outcome,'Unknown');
  assert.equal(tasks[1].script,'');
  assert.equal(tasks[1].outcome,'Unknown');
  assert.equal(tasks[2].script,'C:\\Projects\\Charts\\job.cmd');
  assert.doesNotMatch(JSON.stringify(tasks),/DO_NOT_KEEP|https:|Get-Content/);
});

test('Cron ignores comments and environment, resolves user scripts and preserves distinct schedules',()=>{
  const rows=cronSchedules([
    '# 0 6 * * * /home/demo/skipped.py',
    'API_KEY=DO_NOT_KEEP',
    '*/10 * * * MON-FRI cd /home/demo/app && python3 -u build.py --mode DO_NOT_KEEP >> /tmp/out',
    '@hourly /usr/bin/node "/home/demo/report charts.mjs" --token DO_NOT_KEEP',
    '@daily /usr/bin/node "/home/demo/report charts.mjs" --token DO_NOT_KEEP',
    '0 7 * * 1 curl https://demo:DO_NOT_KEEP@example.test/private',
  ].join('\n'),'/home/demo');
  assert.equal(rows.length,4);
  assert.equal(rows[0].script,'/home/demo/app/build.py');
  assert.equal(rows[0].schedule,'*/10 * * * MON-FRI');
  assert.equal(rows[1].script,'/home/demo/report charts.mjs');
  assert.notEqual(rows[1].id,rows[2].id);
  assert.equal(rows[3].script,'');
  assert.equal(rows[3].last,0);
  assert.equal(rows[3].outcome,'Unknown');
  assert.doesNotMatch(JSON.stringify(rows),/DO_NOT_KEEP|API_KEY|https:|skipped/);
});

test('Timer timestamps are microseconds and a trigger does not imply a successful service',()=>{
  const [a,b]=timerSchedules({
    'rollup.timer':{OnCalendar:'daily',WorkingDirectory:'/home/demo/reports',ExecStart:'/usr/bin/python3 rollup.py DO_NOT_KEEP',last:last*1000,next:next*1000},
    'backup.timer':{OnUnitActiveSec:'12h',next:18446744073709551615},
    'systemd-tmpfiles-clean.timer':{}
  });
  assert.equal(a.script,'/home/demo/reports/rollup.py');
  assert.equal(a.last,last);
  assert.equal(a.next,next);
  assert.equal(a.outcome,'Unknown');
  assert.equal(b.state,'Unknown');
  assert.equal(b.next,0);
  assert.equal(b.schedule,'Every 12h');
  assert.doesNotMatch(JSON.stringify(a),/DO_NOT_KEEP/);
});

test('Codex metadata is isolated from prompts and edit times do not become run times',async t=>{
  const root=await mkdtemp(join(tmpdir(),'board-schedules-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'automations','chart');
  await mkdir(dir,{recursive:true});
  const source=[
    'name = "Morning charts"',
    'prompt = """',
    'name = "DO_NOT_KEEP"',
    'rrule = "FREQ=DAILY"',
    '"""',
    'rrule = "RRULE:FREQ=WEEKLY;BYDAY=MO,TU;BYHOUR=9;BYMINUTE=0"',
    'cwds = ["/home/demo/reports"]',
    'updated_at = 1743522000000',
    'status = "PAUSED"'
  ].join('\n');
  await writeFile(join(dir,'automation.toml'),source);
  const {items,checks}=await discoverSchedules({platform:'linux',codexHome:root});
  assert.equal(checks[0].count,1);
  assert.equal(items[0].name,'Morning charts');
  assert.equal(items[0].location,'/home/demo/reports');
  assert.equal(items[0].schedule,'Weekly MO,TU at 09:00');
  assert.equal(items[0].state,'Paused');
  assert.equal(items[0].last,0);
  assert.doesNotMatch(JSON.stringify(items),/DO_NOT_KEEP|prompt/);
  assert.equal(codexSchedule('prompt = """\nrrule = "FREQ=DAILY"\n"""','ignored'),undefined);
});

test('Unavailable Windows metadata does not start a stopped distro or lose other checks',async()=>{
  const calls=[];
  const {checks,items}=await discoverSchedules({platform:'win32',codexHome:null,read:async(exe,args)=>{
    if(exe==='wsl.exe'){calls.push(args);return 'Ubuntu-Other\r\n';}
    throw Error('DO_NOT_KEEP');
  }});
  assert.deepEqual(calls,[['--list','--running','--quiet']]);
  assert.equal(checks.length,4);
  assert.equal(checks.filter(c=>c.status==='Ubuntu not running').length,2);
  assert.doesNotMatch(JSON.stringify(checks),/DO_NOT_KEEP/);
  assert.equal(items.length,0);
});

test('Ubuntu discovery reports offline timers separately from a checked empty crontab',async()=>{
  const {checks,items}=await discoverSchedules({platform:'win32',codexHome:null,read:async(exe,args)=>{
    if(exe!=='wsl.exe')return JSON.stringify([psTask]);
    if(args[0]==='--list')return 'Ubuntu\r\n';
    assert.deepEqual(args.slice(0,7),['-d','Ubuntu','--exec','/usr/bin/python3','-I','-B','-c']);
    return JSON.stringify({home:'/home/demo',cron:'',online:false,files:true,timers:{'offline.timer':{OnCalendar:'daily'}}});
  }});
  assert.equal(items.length,2);
  assert.equal(items[1].state,'Unknown');
  assert.equal(checks[2].status,'Checked');
  assert.match(checks[3].status,/offline/);
});
