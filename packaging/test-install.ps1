# Only run on a disposable Windows GitHub runner. This checks real Start menu and uninstall behavior.
$ErrorActionPreference='Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted'){throw 'Requires a fresh hosted runner.'}
$setup=Join-Path (Split-Path -Parent $PSScriptRoot) 'release\ServiceBoard-Setup-x64.exe'
$app=Join-Path $env:LOCALAPPDATA 'Programs\Service Board'
$link=Join-Path ([Environment]::GetFolderPath('Programs')) 'Service Board.lnk'
if ((Test-Path -LiteralPath $app) -or (Test-Path -LiteralPath $link)){throw 'Existing install found.'}
function Invoke-Setup([string]$File){
  $p=Start-Process -FilePath $File -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -WindowStyle Hidden -Wait -PassThru
  if ($p.ExitCode){throw "Setup failed ($($p.ExitCode))"}
}
Invoke-Setup $setup
$shortcut=(New-Object -ComObject WScript.Shell).CreateShortcut($link)
if($shortcut.TargetPath -ne (Join-Path $app 'Service Board.exe')){throw 'Wrong Start menu target.'}
& powershell.exe -NoProfile -NonInteractive -File (Join-Path $PSScriptRoot 'smoke.ps1') -App $app
if($LASTEXITCODE){throw 'First launch failed.'}
$marker=Join-Path $app '.local\keep.txt'
Set-Content -LiteralPath $marker -Value 'preserved'
Invoke-Setup $setup
if ((Get-Content -LiteralPath $marker) -ne 'preserved'){throw 'Update lost data.'}
Invoke-Setup (Join-Path $app 'unins000.exe')
foreach($file in $link,(Join-Path $app 'Service Board.exe'),(Join-Path $app 'runtime\node.exe')){
  if(Test-Path -LiteralPath $file){throw "Uninstall left $file"}
}
if ((Get-Content -LiteralPath $marker) -ne 'preserved'){throw 'Uninstall lost data.'}
Write-Host 'Installation, Start menu, update and uninstall passed.'
