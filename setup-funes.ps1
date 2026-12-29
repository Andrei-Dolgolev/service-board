# Prepare the official Windows x64 release and its local embedding model for this board only.
# Release notes and asset names https://github.com/huggingface/funes/blob/main/docs/installation.md
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$version = '1.15.0'
$asset = 'funes-x86_64-windows.exe'
$digest = '4efc727b87d6d71e6d606a442a8d2b7d6d3312d997e5ac4e63e5861aca1b5c88'
$base = "https://huggingface.co/buckets/huggingface/funes/resolve/v$version"
$curl = Join-Path $env:SystemRoot 'System32\curl.exe'
$curlOptions = @('-q', '--fail', '--silent', '--show-error', '--location', '--proto', '=https',
                 '--proto-redir', '=https', '--connect-timeout', '20', '--max-time', '240', '--retry', '2')
if (($env:PROCESSOR_ARCHITECTURE -ne 'AMD64') -and ($env:PROCESSOR_ARCHITEW6432 -ne 'AMD64')) {
    throw 'This pinned Funes binary is for x64 Windows only.'
}
$bin = $PSScriptRoot
foreach ($directory in @('.local', 'funes', 'bin')) {
    $bin = Join-Path $bin $directory
    if (-not (Test-Path -LiteralPath $bin)) {
        New-Item -Path $bin -ItemType Directory | Out-Null
    }
    $item = Get-Item -LiteralPath $bin -Force
    if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Expected an ordinary local directory at $bin."
    }
}
$binary = Join-Path $bin 'funes.exe'
$stage = Join-Path $bin ([Guid]::NewGuid().ToString('N') + '.part')
$oldTracking = $env:DO_NOT_TRACK
try {
    $env:DO_NOT_TRACK = '1'
    if (-not (Test-Path -LiteralPath $binary)) {
        $tag = & $curl @curlOptions "$base/VERSION"
        if ($LASTEXITCODE -ne 0 -or $tag -cne $version) { throw 'Funes version marker mismatch.' }
        $manifest = & $curl @curlOptions "$base/SHA256SUMS"
        $lines = @($manifest | Where-Object { $_ -cmatch '\s+funes-x86_64-windows\.exe$' })
        if ($LASTEXITCODE -ne 0 -or $lines.Count -ne 1 -or $lines[0] -cnotmatch "^$digest\s+") {
            throw 'Funes release checksum does not match the pinned Windows release.'
        }
        & $curl @curlOptions --output $stage "$base/$asset"
        if ($LASTEXITCODE -ne 0) { throw 'Funes download failed.' }
        if ((Get-FileHash -LiteralPath $stage -Algorithm SHA256).Hash -ne $digest) {
            throw 'Downloaded binary did not match the pinned SHA-256 digest.'
        }
        [IO.File]::Move($stage, $binary)
    }
    if (((Get-Item -LiteralPath $binary -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Get-FileHash -LiteralPath $binary -Algorithm SHA256).Hash -ne $digest) {
        throw 'An unexpected file already exists at the board Funes path. It was left unchanged.'
    }
    Write-Output "Verified Funes $version at $binary"
} finally {
    $env:DO_NOT_TRACK = $oldTracking
    if (Test-Path -LiteralPath $stage -PathType Leaf) { Remove-Item -LiteralPath $stage }
}

# Index only a disposable synthetic turn. The board shares the public model cache
# with this test, never its memory. No account configuration or tokens are passed.
$funesDir = (Get-Item -LiteralPath $bin -Force).Parent.FullName
$hf = Join-Path $funesDir 'hf'
$cache = Join-Path $hf 'hub'
foreach ($directory in @($hf, $cache)) {
    if (-not (Test-Path -LiteralPath $directory)) {
        New-Item -Path $directory -ItemType Directory | Out-Null
    }
    $item = Get-Item -LiteralPath $directory -Force
    if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Expected an ordinary model cache directory at $directory."
    }
}

function Invoke-FunesSetupCheck {
    param([string] $Arguments, [switch] $Offline)
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $binary
    $info.Arguments = $Arguments
    $info.WorkingDirectory = $scratch.FullName
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.StandardOutputEncoding = [Text.Encoding]::UTF8
    $info.EnvironmentVariables.Clear()
    $vars = @{
        SystemRoot = $env:SystemRoot
        PATH = (Join-Path $env:SystemRoot 'System32')
        USERPROFILE = $scratch.FullName
        HOME = $scratch.FullName
        APPDATA = $scratch.FullName
        LOCALAPPDATA = $scratch.FullName
        TEMP = $scratch.FullName
        TMP = $scratch.FullName
        FUNES_HOME = (Join-Path $scratch.FullName 'state')
        HF_HOME = $hf
        HF_HUB_CACHE = $cache
        DO_NOT_TRACK = '1'
        FUNES_NO_TELEMETRY = '1'
        HF_HUB_DISABLE_TELEMETRY = '1'
        HF_HUB_DISABLE_IMPLICIT_TOKEN = '1'
    }
    if ($Offline) { $vars.HF_HUB_OFFLINE = '1' }
    foreach ($key in $vars.Keys) { $info.EnvironmentVariables[$key] = $vars[$key] }
    $child = [Diagnostics.Process]::Start($info)
    try {
        $child.StandardInput.Close()
        $output = $child.StandardOutput.ReadToEndAsync()
        $diagnostic = $child.StandardError.ReadToEndAsync()
        if (-not $child.WaitForExit(300000)) {
            $child.Kill()
            $child.WaitForExit()
            throw 'Funes setup timed out while preparing the public model cache.'
        }
        if ($child.ExitCode -ne 0) {
            $detail = ($diagnostic.Result -replace 'https?://\S+\?\S+', '[download URL]').Trim()
            throw "Funes setup check failed with exit code $($child.ExitCode). $detail"
        }
        return $output.Result.Trim()
    } finally { $child.Dispose() }
}

$scratchName = 'setup-' + [Guid]::NewGuid().ToString('N').Substring(0, 16)
$scratch = New-Item -Path (Join-Path $funesDir $scratchName) -ItemType Directory
try {
    if ((Invoke-FunesSetupCheck '--version' -Offline) -cne "funes $version") {
        throw 'Funes reported an unexpected version.'
    }
    Write-Output 'Preparing the public BAAI/bge-small-en-v1.5 embedding model. The first run downloads about 134 MB.'
    $fixture = '{"format":1,"session_id":"board-setup","turn_uuid":"run","seq":0,"ts":"2026-01-01T00:00:00Z","role":"assistant","harness":"service-board","blocks":[{"block_type":"tool_use","tool_name":"local_run","text":"A local document search finds saved research articles."}]}'
    [IO.File]::WriteAllText((Join-Path $scratch.FullName 'sample.funes.jsonl'), $fixture + [Environment]::NewLine)
    $indexed = Invoke-FunesSetupCheck 'index --yes sample.funes.jsonl'
    if ($indexed -notmatch '\bembedded=1\b') { throw 'Funes did not embed the synthetic test record.' }
    $hits = Invoke-FunesSetupCheck 'recall --memory local --oneline -k 1 --candidates 1 --harness service-board -- "saved articles"' -Offline
    if ($hits -notmatch '\bget board-setup --from 0\b') { throw 'Offline recall did not find the synthetic test record.' }
    Write-Output 'Verified local indexing and offline recall. The board is ready for search.'
} finally {
    $target = Get-Item -LiteralPath $scratch.FullName -Force
    if ($target.Name -cne $scratchName -or $target.Parent.FullName -cne $funesDir -or
        ($target.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Temporary directory changed during setup. Automatic cleanup stopped.'
    }
    Remove-Item -LiteralPath $target.FullName -Recurse -Force
}
