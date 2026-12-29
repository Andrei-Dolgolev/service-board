# Service Board user guide

[Download for Windows x64](https://github.com/Andrei-Dolgolev/service-board/releases/latest/download/ServiceBoard-Setup-x64.exe) · [Quick start](../README.md#get-started) · [Build from source](development.md)

## Connect an agent

Open **History sources** and choose **Codex**, **Claude Code** or **Antigravity**. Each button connects that agent’s default Windows history folder. The first scan can take several passes. The board checks for new records every minute while open. Press **F5** for an immediate scan.

- **Local services** opens first. Filter by agent or folder, click a day on the calendar, or type part of a command. Codex Desktop and CLI activity can be filtered separately when the session identifies its client.
- **Scripts & files** tracks script runs and output paths. Tool calls, HTTP requests and unconfirmed launches have separate views.
- **Check history coverage** compares available session records with indexed launches. An empty day can indicate a missing or unsupported log.

To connect another folder, use the [CLI](#command-line). Ubuntu on WSL must be running to scan its history. Cloud-only conversations are outside the scope of local discovery.

If **History sources** shows **Waiting for folder**, start a session in the local agent or connect its actual history folder with the command line. If it shows **Catching up**, close the dialog with **Done** and leave the board open. Check that the **All sources** and **All folders** filters are selected.

## Run a service

Click the **running** count beside the title to see verified listeners. Select a service to open its local address or review the worker before stopping or restarting it. A green indicator means a matching listener was found. It does not measure application health.

![Running now with three verified services and controls for a selected local server](images/running.png)

Select **Run** on a stopped service to review the working folder, program and port. If the saved port is busy, supported launchers offer an alternate port for that run. Fixed-port services wait until their ports are free.

<img src="images/run.png" alt="Run confirmation showing the project folder, a replacement port, and the exact Vite command" width="610">

| Launcher | What to expect |
| --- | --- |
| Python | Static previews bind to loopback. Windows scripts with a supported relative entry point and numeric port can also run. A compatible Python installation is required. |
| Node.js | The Windows installer includes Node.js for the board and supported Node launches. Windows supports direct server entry points with a recorded `PORT` value. The application controls its own network binding. |
| Vite | Windows and Ubuntu support direct Vite launches. Ubuntu also supports npm workspaces. Install project dependencies first. |
| Docker Compose | Review the local project and service. Docker Desktop can start on request. Compose may pull or build images, publish ports, start dependencies and write to volumes. |

Only run projects you trust. Service Board builds commands from supported patterns. It never passes an arbitrary transcript line to a shell. Unsupported launches retain their instructions for manual use.

A port alone cannot authorize Stop. The board checks the process or container identity again after confirmation. Ambiguous matches remain read-only. Restarting a worker uses a fresh environment, and another supervisor may relaunch it. Closing Service Board leaves services running.

## Command line

The Windows installer includes `board.cmd`. Open PowerShell and run the commands you need. The command line and desktop app share the same index.

~~~powershell
Set-Location "$env:LOCALAPPDATA\Programs\Service Board"
.\board.cmd status
.\board.cmd add codex
.\board.cmd add claude
.\board.cmd add agy
.\board.cmd find 5173
.\board.cmd find --scripts
.\board.cmd coverage
.\board.cmd open --running
~~~

For a custom source, replace the example folder with your own.

~~~powershell
.\board.cmd add codex --root '\\wsl.localhost\Ubuntu\home\demo\.codex\sessions' --label 'Codex on Ubuntu'
~~~

## Privacy

Service Board works with local files. It does not need an agent account login, cloud database or background web server. The default setup connects no sources and installs no agent hooks.

The local `.local` directory can contain sensitive paths, normalized commands, timestamps, short reasons, source references, search data and launch receipts. Keep it private. Disconnecting a source stops future scans and **keeps previously indexed entries**. Review screenshots and exports before sharing them.

## Optional tools

Word search works immediately. For [Funes](https://github.com/huggingface/funes) semantic search, run `setup-funes.ps1` from the installed application directory. Setup downloads the pinned Windows tool and embedding model. Searches use the local cache.

Some Windows processes use relative paths. The optional `setup-process-tools.ps1` installs a pinned psutil wheel in the board's private directory using the Codex Python runtime. Without it, some matches remain read-only.

## Update or uninstall

To update, close Service Board and run the [latest installer](https://github.com/Andrei-Dolgolev/service-board/releases/latest/download/ServiceBoard-Setup-x64.exe). If Windows reports a locked file, stop any services using the bundled Node runtime and retry. The installer preserves your index.

To uninstall, open **Settings → Apps → Installed apps**, find **Service Board** and select **Uninstall**. Your private index and settings remain in `%LOCALAPPDATA%\Programs\Service Board\.local`. If you want to erase them too, back up anything you need before removing that folder.
