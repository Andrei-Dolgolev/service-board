# Build one per-user Windows installer. No system Node or global compiler install needed.
[CmdletBinding()]
param([string]$Cache, [string]$Output)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$pkg=Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json
if ($pkg.version -notmatch '^\d+\.\d+\.\d+$'){throw 'Expected a numeric release version.'}
$work=Join-Path ([IO.Path]::GetTempPath()) ('Service Board '+[Guid]::NewGuid().ToString('N'))
if (!$Cache) { $Cache=Join-Path $work 'tools' }
if (!$Output) { $Output=Join-Path $root 'release' }
$cache=[IO.Directory]::CreateDirectory($Cache).FullName
$output=[IO.Directory]::CreateDirectory($Output).FullName
$ProgressPreference='SilentlyContinue'
function Get-VerifiedTool([string]$Url,[string]$Sha) {
  $path=Join-Path $cache ($Url.Split('/')[-1])
  if (!(Test-Path -LiteralPath $path) -or (Get-FileHash -LiteralPath $path).Hash -ne $Sha) {
    Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $path -TimeoutSec 180
  }
  if ((Get-FileHash -LiteralPath $path).Hash -ne $Sha) { throw "Checksum mismatch for $Url" }
  return $path
}
$nodeZip=Get-VerifiedTool 'https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip' '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
$setup=Get-VerifiedTool 'https://github.com/jrsoftware/issrc/releases/download/is-7_1_1/innosetup-7.1.1-x64.exe' '8a5a6711c3766a6e5fb74f280ba0e3551e719ce94538d901fdbd1f8f9920b3f0'
$compilerDir=Join-Path $cache 'Inno Setup 7.1.1'
$compiler=Join-Path $compilerDir 'ISCC.exe'
if (!(Test-Path -LiteralPath $compiler)) {
  $process=Start-Process -FilePath $setup -ArgumentList "/PORTABLE=1 /CURRENTUSER /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /DIR=`"$compilerDir`"" -WindowStyle Hidden -Wait -PassThru
  if ($process.ExitCode -ne 0) {throw "Compiler setup failed ($($process.ExitCode))"}
}
if (!(Test-Path -LiteralPath $compiler)){throw 'Portable compiler not found'}
$stage=Join-Path $work 'app'
$runtime=[IO.Directory]::CreateDirectory((Join-Path $stage 'runtime')).FullName
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead($nodeZip)
try {
  foreach ($name in 'node.exe','LICENSE') {
    $out=if ($name -eq 'LICENSE') {'LICENSE.txt'} else {$name}
    $entry=$zip.GetEntry("node-v24.24.0-win-x64/$name")
    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,(Join-Path $runtime $out))
  }
} finally { $zip.Dispose() }

& (Join-Path $runtime 'node.exe') (Join-Path $PSScriptRoot 'stage.mjs')
if ($LASTEXITCODE) {throw 'Failed to build Service Board.'}
& $compiler /Qp "/DVersion=$($pkg.version)" "/DStage=$stage" "/O$output" (Join-Path $PSScriptRoot 'setup.iss')
if ($LASTEXITCODE) {throw 'Installer compilation failed.'}
$exe=Join-Path $output 'ServiceBoard-Setup-x64.exe'
Get-FileHash -LiteralPath $exe | Format-List
Write-Host "Staged application: $stage"
