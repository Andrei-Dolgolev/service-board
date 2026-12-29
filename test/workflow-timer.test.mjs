import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {setWorkflowTimer,workflowTimers} from '../lib/workflow-timer.mjs';

const exe="C:\\Users\\Demo\\Local apps\\Sam's reports\\Service Board.exe";
const id='af'.repeat(16),fingerprint='be'.repeat(32),time='09:05',next='2026-03-19 09:05';
const request={id,fingerprint,exe,time};
const row={id,fingerprint,time,next,enabled:true};

test('Timer inputs must be a local executable, hex identifiers and exact 24-hour time',async()=>{
  let dispatched=0;
  const unexpected=async()=>{dispatched++;return [];};
  for(const path of ['Service Board.exe','\\\\share\\Service Board.exe','C:\\..\\Service Board.exe',
    'C:\\%APPDATA%\\Service Board.exe','C:\\x:ads\\Service Board.exe','C:\\tools\\run.exe',
    'C:\\$(Danger)\\Service Board.exe','C:\\foo.\\Service Board.exe']){
    await assert.rejects(workflowTimers(path,unexpected),/absolute/);
    await assert.rejects(setWorkflowTimer({...request,exe:path},unexpected),/absolute/);
  }
  for(const time of ['1:00','00:60','24:00',null,undefined,'12:00:00','09:00\n',new String('12:00')])
    await assert.rejects(setWorkflowTimer({...request,time},unexpected),/HH:mm/);
  for(const invalid of [{id:id+' '},{id:id.toUpperCase()},{id:[id]},{fingerprint:id},
    {previousFingerprint:'not-hex'},{fingerprint:fingerprint+' && echo'}])
    await assert.rejects(setWorkflowTimer({...request,...invalid},unexpected),/identity/);
  assert.equal(dispatched,0);
});

test('The schedule broker keeps data out of its script, validates responses and supports explicit replacement',async()=>{
  const calls=[];
  const invoke=async(input,script)=>{
    assert.ok(!script.includes(input.exe));
    calls.push(input);
    if(input.mode==='remove')return [];
    if(input.mode==='list')return [{...row,enabled:false,ignored:'hidden'}];
    return [{...row,time:input.time}];
  };
  assert.deepEqual(await workflowTimers(exe,invoke),[{...row,enabled:false,next:''}]);
  assert.deepEqual(await setWorkflowTimer(request,invoke),{time,next});
  assert.deepEqual(calls.at(-1),{...request,previousFingerprint:fingerprint,mode:'save'});
  const previousFingerprint='d'.repeat(64);
  for(const time of ['00:00','23:59']){
    await setWorkflowTimer({...request,time,previousFingerprint},invoke);
    assert.equal(calls.at(-1).previousFingerprint,previousFingerprint);
  }
  assert.deepEqual(await setWorkflowTimer({...request,time:''},invoke),{time:'',next:''});
  assert.equal(calls.at(-1).mode,'remove');
  for(const mismatch of [{id:'0'.repeat(32)},{fingerprint:previousFingerprint},{enabled:false},{time:'23:59'}])
    await assert.rejects(setWorkflowTimer(request,async()=>[{...row,...mismatch}]),/verify/);
  await assert.rejects(workflowTimers(exe,async()=>[{...row,time:'91:55'}]),/Invalid/);
});

// Run the actual decision and task-construction functions against objects in
// memory. The production COM service and its folder are never opened in tests.
test('Windows task lifecycle checks user, launch action, trigger and revision before touching a job',
  {skip:process.platform!=='win32'},async()=>{
    let logic;
    await workflowTimers(exe,async(_,script)=>{logic=script;return [];});
    const mock=String.raw`
$sid='S-1-5-21-1234'
$service=[PSCustomObject]@{}
$root=[PSCustomObject]@{Saved=$null;Writes=0;Flags=0}
$service | Add-Member ScriptMethod NewTask {
  $actions=[PSCustomObject]@{Count=0;First=$null}
  $triggers=[PSCustomObject]@{Count=0;First=$null}
  foreach ($items in $actions,$triggers) {
    $items | Add-Member ScriptMethod Item {param($n) if ($n -ne 1) {throw 'index'}; $this.First}
    $items | Add-Member ScriptMethod Create {
      param($kind)
      $this.Count++
      $this.First=[PSCustomObject]@{Type=$kind;Path='';WorkingDirectory='';Arguments='';DaysInterval=0;Enabled=$false;StartBoundary=''}
      $this.First
    }
  }
  [PSCustomObject]@{RegistrationInfo=@{};Principal=@{};Settings=@{};Actions=$actions;Triggers=$triggers}
}
$root | Add-Member ScriptMethod GetTasks {param($flags) if ($flags -ne 1) {throw 'hidden tasks'}; $this.Saved}
$root | Add-Member ScriptMethod RegisterTaskDefinition {
  param($name,$def,$flags,$user,$password,$logon,$sddl)
  if ($user -ne $sid -or $password -or $logon -ne 3) {throw 'user'}
  $this.Writes++; $this.Flags=$flags
  $this.Saved=[PSCustomObject]@{Name=$name;Enabled=$true;Definition=$def;NextRunTime=[DateTime]::new(2026,3,19,9,5,0)}
  $this.Saved
}
$root | Add-Member ScriptMethod DeleteTask {
  param($name,$flags)
  if ($this.Saved.Name -cne $name -or $flags -ne 0) {throw 'delete'}
  $this.Writes++; $this.Saved=$null
}
$inputTask=ConvertFrom-Json -InputObject $env:MOCK_TIMER
$result=Invoke-BoardTimer $service $root $inputTask $sid
$task=$root.Saved
$def=$task.Definition
$settings=$def.Settings
if ($root.Flags -ne 2 -or $root.Writes -ne 1 -or $task.Name -ne "Service Board - $($inputTask.id)" -or
    !$settings.Hidden -or !$settings.StartWhenAvailable -or $settings.MultipleInstances -ne 2 -or
    $settings.WakeToRun -or $settings.DisallowStartIfOnBatteries -or $settings.StopIfGoingOnBatteries -or
    $settings.ExecutionTimeLimit -ne 'PT30M' -or
    $def.Actions.First.Arguments -cne "--workflow-run $($inputTask.id) $($inputTask.fingerprint)") {throw 'settings'}
$inputTask.mode='list'
$listed=Invoke-BoardTimer $service $root $inputTask $sid
if (!$listed.enabled -or $listed.id -cne $inputTask.id -or $listed.time -cne $inputTask.time) {throw 'list'}
$task.Enabled=$false
$disabled=Invoke-BoardTimer $service $root $inputTask $sid
if ($disabled.enabled -or $disabled.next) {throw 'disabled'}
$task.Enabled=$true
function Expect-TimerConflict {
  foreach ($mode in 'remove','save') {
    $inputTask.mode=$mode
    try { Invoke-BoardTimer $service $root $inputTask $sid; throw 'expected a rejection' }
    catch {if ($_.Exception.Message -ne 'conflict') {throw}}
    if ($root.Writes -ne 1) {throw 'unexpected write'}
  }
}
$def.Principal.RunLevel=1; Expect-TimerConflict; $def.Principal.RunLevel=0
$def.Principal.LogonType=5; Expect-TimerConflict; $def.Principal.LogonType=3
$def.Actions.Count=2; Expect-TimerConflict; $def.Actions.Count=1
$def.Triggers.First.DaysInterval=7; Expect-TimerConflict; $def.Triggers.First.DaysInterval=1
$def.Actions.First.Path='C:\elsewhere\Service Board.exe'; Expect-TimerConflict; $def.Actions.First.Path=$inputTask.exe
$old=$def.Actions.First.Arguments; $def.Actions.First.Arguments+=' extra'; Expect-TimerConflict; $def.Actions.First.Arguments=$old
$inputTask.previousFingerprint='a'*64; Expect-TimerConflict
$inputTask.previousFingerprint=$inputTask.fingerprint
$inputTask.mode='save'; $inputTask.fingerprint='a'*64; $inputTask.time='22:09'
$revised=Invoke-BoardTimer $service $root $inputTask $sid
if ($root.Flags -ne 4 -or $root.Writes -ne 2 -or $revised.time -ne '22:09') {throw 'update'}
$inputTask.mode='remove'; $inputTask.previousFingerprint=$inputTask.fingerprint
Invoke-BoardTimer $service $root $inputTask $sid
Invoke-BoardTimer $service $root $inputTask $sid
if ($root.Saved -or $root.Writes -ne 3) {throw 'removal'}
ConvertTo-Json -InputObject $result -Compress
`;
    const code="$ErrorActionPreference='Stop'\n"+logic+mock;
    const shell=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
    const output=execFileSync(shell,['-NoProfile','-NonInteractive','-OutputFormat','Text','-EncodedCommand',Buffer.from(code,'utf16le').toString('base64')],
      {windowsHide:true,stdio:'pipe',timeout:15000,encoding:'utf8',env:{...process.env,
        MOCK_TIMER:JSON.stringify({...request,previousFingerprint:fingerprint,mode:'save'})}});
    assert.deepEqual(JSON.parse(output),row);
  });
