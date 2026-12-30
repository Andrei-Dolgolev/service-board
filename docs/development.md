# Building Service Board

For everyday use, [download the installer](https://github.com/Andrei-Dolgolev/service-board/releases/latest/download/ServiceBoard-Setup-x64.exe). It includes the compiled desktop app and a private copy of Node.js.

## Run a development copy

Use Windows x64 with [Node.js 24 or newer](https://nodejs.org/en/download) for x64 and the .NET Framework 4.8 compiler. The CLI uses Node.js and SQLite. The Windows UI uses C# and WPF. No npm dependencies are required.

From a source checkout, run these commands in PowerShell.

~~~powershell
npm run build
& '.\Service Board.exe'
~~~

This build keeps its data in `.local` beside the executable. Use `.\board.cmd status` to inspect that copy. The `Start Service Board.cmd` launcher and `node cli.mjs` instead target the per-user installation. Use the installer to update an installer-managed copy.

To install a global command from source, run `npm install --global .` in the checkout. Use `service-board help` to list options and `npm uninstall --global local-service-board` to remove it.

## Test

~~~powershell
npm test
npm run test:windows
.\test-ui.cmd --screenshots
~~~

The native UI tests and screenshots use synthetic data. Runtime tests start temporary loopback services. To run the Ubuntu fixtures from the repository root in WSL, use `python3 -I -B test/ubuntu-apps.py` and `python3 -I -B test/ubuntu-lifecycle.py`.

## Build the Windows installer

~~~powershell
.\packaging\build.ps1
~~~

The script downloads pinned Node.js and portable Inno Setup distributions and checks their SHA-256 hashes. It uses the .NET Framework compiler, stages only the runtime files and license notices, and writes `release\ServiceBoard-Setup-x64.exe`. The app uses its private runtime without changing the system PATH.

[Windows installer workflow](../.github/workflows/windows.yml) tests the generated installer on a fresh Windows runner. It checks the Start menu shortcut, desktop and CLI startup without Node on PATH, update, uninstall and retention of local data. Only a version tag matching `package.json` publishes a release. The asset name is stable so the README button follows the latest release.

## Test retrieval across sessions

Run `npm run test:recall` in a Windows checkout with Node.js 24 or newer. This command builds two independent sets of 500 fictional session logs, indexes them with the standard scanner and exercises the native search and Rediscover controls. It uses synthetic file metadata and runs no recorded commands. It writes the results to `.local/retrieval.json` and `.local/retrieval-mixed.json`.

Each set has ten fixed clues. A pass requires the intended project and file, service or script in the first five results, opening the expected card within 30 seconds. The mixed set also checks the session reference. It includes Codex CLI and Claude Code activity in repeated folders. A set fails if fewer than eight tasks pass.

This measures lookup after indexing. The harness knows which of the five candidates to select. Separately measure human recognition, keyboard use and screen-reader behavior with people using the app.
