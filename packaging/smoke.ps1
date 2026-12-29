# Windows PowerShell 5.1, in a fresh staging directory or on the release runner.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$App)
$ErrorActionPreference='Stop'
$env:PATH="$env:SystemRoot\System32"
$env:SERVICE_BOARD_HOME=$null
$node=Join-Path $App 'runtime\node.exe'
$exe=Join-Path $App 'Service Board.exe'
foreach ($file in 'node.path','.local','node_modules','.git','test') {
  if(Test-Path -LiteralPath (Join-Path $App $file)){throw "Unexpected file in new installation: $file"}
}
if(Get-Command node.exe -ErrorAction SilentlyContinue){throw 'Node is still on PATH.'}
if(!(Test-Path -LiteralPath (Join-Path $App 'runtime\LICENSE.txt'))){throw 'Missing Node notices.'}
# Load the actual desktop binary to test exactly how it calls the catalog, without a desktop session.
$type=[Reflection.Assembly]::LoadFile($exe).GetType('Board',$true)
$flags=[Reflection.BindingFlags]'Static,NonPublic'
if($type.GetField('Node',$flags).GetValue($null) -ne $node){throw 'The app picked the wrong runtime.'}
function Assert-EmptyBoard([string]$Json) {
  $data=$Json | ConvertFrom-Json
  if ($null -eq $data.services -or $null -eq $data.sources -or $data.services.Count -or $data.sources.Count) {
    throw 'Expected an empty local board.'
  }
}
Assert-EmptyBoard ($type.GetMethod('Run',$flags).Invoke($null,@('status --all --json',$null)))
Assert-EmptyBoard ($type.GetMethod('Run',$flags).Invoke($null,@('status --workflows --json',$null)))
$result=& (Join-Path $App 'board.cmd') status --all --json
if($LASTEXITCODE){throw 'Installed command failed.'}
Assert-EmptyBoard ($result -join [Environment]::NewLine)
Write-Host 'Desktop and command line both opened an empty board without system Node.'
