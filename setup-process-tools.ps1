$ErrorActionPreference = 'Stop'
$python = Join-Path $HOME '.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe'
$target = Join-Path $PSScriptRoot '.local\process-tools'
if (-not (Test-Path -LiteralPath $python)) {throw "Missing Codex Python 3.12 at $python"}
# Public CPython stable-ABI Windows x64 wheel. Do not install into the user's Python.
$requirements = Join-Path $PSScriptRoot 'process-tools.txt'
    & $python -I -B -m pip --isolated --disable-pip-version-check install --index-url https://pypi.org/simple --target $target --upgrade --only-binary=:all: --no-deps --require-hashes --no-compile -r $requirements
if ($LASTEXITCODE -ne 0) {throw 'Working folder helper installation failed.'}
