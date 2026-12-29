import {execFile} from 'node:child_process';
import {win32} from 'node:path';
import {promisify} from 'node:util';

// Task Scheduler receives only a local app path and two hex identifiers.
// The board rechecks the approved recipe before running a scheduled invocation.
const validId=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s);
const validHash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const validTime=s=>typeof s==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s);

function application(exe){
  if(typeof exe!=='string'||exe.length>259||!/^[a-z]:[\\/]/i.test(exe)||
     /[\x00-\x1f<>:"|?*%]|\$\(/.test(exe.slice(2))||
     exe.slice(3).split(/[\\/]/).some(s=>!s||/[ .]$/.test(s))||
     win32.basename(exe).toLowerCase()!=='service board.exe')
    throw Error('A local, absolute Service Board.exe path is required.');
  return win32.normalize(exe);
}

// Fixed PowerShell code. The request travels separately as JSON, never as
// interpolated script, command line text or a shell expression.
const operations=String.raw`
function Read-BoardTimer($task, $exe, $sid) {
  if ($task.Name -cnotmatch '^Service Board - ([a-f0-9]{32})$') {return}
  $id=$Matches[1]
  $def=$task.Definition
  if ($def.RegistrationInfo.Description -cne "Service Board daily workflow v1 $id" -or
      $def.Principal.LogonType -ne 3 -or $def.Principal.RunLevel -ne 0 -or
      $def.Actions.Count -ne 1 -or $def.Triggers.Count -ne 1) {return}
  $owner=$def.Principal.UserId
  if ($owner -ne $sid) {
    try { $owner=[Security.Principal.NTAccount]::new($owner).Translate([Security.Principal.SecurityIdentifier]).Value }
    catch {return}
    if ($owner -ne $sid) {return}
  }
  $action=$def.Actions.Item(1)
  if ($action.Type -ne 0 -or $action.Path -ne $exe -or
      $action.WorkingDirectory -ne [IO.Path]::GetDirectoryName($exe) -or
      $action.Arguments -cnotmatch "^--workflow-run $id ([a-f0-9]{64})\z") {return}
  $hash=$Matches[1]
  $tr=$def.Triggers.Item(1)
  if ($tr.Type -ne 2 -or $tr.DaysInterval -ne 1 -or $tr.EndBoundary -or
      $tr.Repetition.Interval -or ($tr.RandomDelay -and $tr.RandomDelay -ne 'PT0S') -or
      $tr.StartBoundary -cnotmatch '^\d{4}-\d\d-\d\dT(\d\d:\d\d):00(?:\.0+)?$') {return}
  $clock=$Matches[1]
  $enabled=[bool]($task.Enabled -and $tr.Enabled)
  $next=''
  if ($enabled -and $task.NextRunTime -is [DateTime] -and $task.NextRunTime.Year -gt 1900) {
    $next=$task.NextRunTime.ToString('yyyy-MM-dd HH:mm',[Globalization.CultureInfo]::InvariantCulture)
  }
  @{id=$id; fingerprint=$hash; time=$clock; next=$next; enabled=$enabled}
}

function Invoke-BoardTimer($service,$root,$request,$sid) {
  $exe=$request.exe
  $id=$request.id
  $name="Service Board - $id"
  $existing=$false
  foreach ($task in $root.GetTasks(1)) {
    if ($request.mode -eq 'list') {
      Read-BoardTimer $task $exe $sid
    } elseif ($task.Name -eq $name) {
      $record=Read-BoardTimer $task $exe $sid
      if (!$record -or $record.fingerprint -cne $request.previousFingerprint) {throw 'conflict'}
      $existing=$true
      break
    }
  }
  if ($request.mode -eq 'list') {return}
  if ($request.mode -eq 'remove') {
    if ($existing) {$root.DeleteTask($name,0)}
    return
  }
  if ($request.mode -ne 'save') {throw 'invalid'}
  $def=$service.NewTask(0)
  $def.RegistrationInfo.Description="Service Board daily workflow v1 $id"
  $def.Principal.UserId=$sid
  $def.Principal.LogonType=3
  $def.Principal.RunLevel=0
  $settings=$def.Settings
  $settings.StartWhenAvailable=$true
  $settings.Hidden=$true
  $settings.WakeToRun=$false
  $settings.DisallowStartIfOnBatteries=$false
  $settings.StopIfGoingOnBatteries=$false
  $settings.MultipleInstances=2
  $settings.ExecutionTimeLimit='PT30M'
  $action=$def.Actions.Create(0)
  $action.Path=$exe
  $action.WorkingDirectory=[IO.Path]::GetDirectoryName($exe)
  $action.Arguments="--workflow-run $id $($request.fingerprint)"
  $tr=$def.Triggers.Create(2)
  $tr.DaysInterval=1
  $tr.Enabled=$true
  $culture=[Globalization.CultureInfo]::InvariantCulture
  $now=[DateTime]::Now
  $start=$now.Date.Add([TimeSpan]::ParseExact($request.time,'hh\:mm',$culture))
  if ($start -le $now) {$start=$start.AddDays(1)}
  $tr.StartBoundary=$start.ToString('yyyy-MM-ddTHH:mm:ss',$culture)
  # Never upsert. If a new task appeared after the check, creation must fail.
  $flags=if ($existing) {4} else {2}
  $saved=$root.RegisterTaskDefinition($name,$def,$flags,$sid,$null,3,$null)
  Read-BoardTimer $saved $exe $sid
}
`;

const script=operations+String.raw`
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
try {
  $request=ConvertFrom-Json -InputObject $env:SERVICE_BOARD_TIMER_REQUEST
  if ($request.mode -eq 'save' -and ![IO.File]::Exists($request.exe)) {throw 'missing'}
  $service=New-Object -ComObject 'Schedule.Service'
  $service.Connect()
  $root=$service.GetFolder('\')
  $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $result=@{rows=@(Invoke-BoardTimer $service $root $request $sid)}
} catch {
  $result=@{error=$_.Exception.Message}
}
ConvertTo-Json -InputObject $result -Depth 4 -Compress
`;

const run=promisify(execFile);
async function windows(request){
  if(process.platform!=='win32')throw Error('Daily schedules require Windows Task Scheduler.');
  const shell=win32.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  let result;
  try{
    const {stdout}=await run(shell,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
      {windowsHide:true,timeout:15000,maxBuffer:1024*1024,
        env:{...process.env,SERVICE_BOARD_TIMER_REQUEST:JSON.stringify(request)}});
    result=JSON.parse(stdout.replace(/^\uFEFF/,''));
  }catch{throw Error('Could not reach Windows Task Scheduler. Check the service and your permissions.');}
  if(result.error==='conflict')throw Error('This task belongs to another configuration. Refresh the board and check Task Scheduler.');
  if(result.error==='missing')throw Error('Build or install Service Board before scheduling workflows.');
  if(!Array.isArray(result.rows))throw Error('Windows Task Scheduler could not complete the request. Check your permissions.');
  return result.rows;
}

export async function workflowTimers(exe,invoke=windows){
  const rows=await invoke({mode:'list',exe:application(exe)},operations);
  return rows.map(({id,fingerprint,time,next,enabled})=>{
    if(!validId(id)||!validHash(fingerprint)||!validTime(time)||typeof enabled!=='boolean'||
       typeof next!=='string'||(next&&!/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(next)))
      throw Error('Invalid workflow schedule returned by Windows.');
    return {id,fingerprint,time,next:enabled?next:'',enabled};
  });
}

export async function setWorkflowTimer({id,fingerprint,previousFingerprint=fingerprint,exe,time},invoke=windows){
  if(!validId(id)||!validHash(fingerprint)||!validHash(previousFingerprint))throw Error('Invalid workflow identity.');
  if(time!==''&&!validTime(time))throw Error('Choose a local time in 24-hour HH:mm format.');
  const mode=time===''?'remove':'save';
  const rows=await invoke({mode,exe:application(exe),id,fingerprint,previousFingerprint,time},operations);
  if(mode==='remove')return {time:'',next:''};
  const [saved]=rows;
  if(!saved?.enabled||saved.id!==id||saved.fingerprint!==fingerprint||saved.time!==time)
    throw Error('Could not verify the saved schedule. Refresh the board and check Task Scheduler.');
  return {time,next:saved.next||''};
}
