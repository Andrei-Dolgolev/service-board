# Service Board user guide

[Download for Windows x64](https://github.com/Andrei-Dolgolev/service-board/releases/latest/download/ServiceBoard-Setup-x64.exe) · [Quick start](../README.md#get-started) · [Build from source](development.md)

## Connect an agent

Open **History sources** and choose **Codex**, **Claude Code** or **Antigravity**. Each button connects that agent’s default Windows history folder. The first scan can take several passes. The board checks for new records every minute while open. Press **F5** for an immediate scan.

- **Local services** opens first. Filter by agent or folder, click a day on the calendar, or type part of a command. Codex Desktop and CLI activity can be filtered separately when the session identifies its client.
- **Scripts & files** tracks script runs and output paths. Tool calls, HTTP requests and unconfirmed launches have separate views.
- **Check history coverage** compares available session records with indexed launches. An empty day can indicate a missing or unsupported log.

To connect another folder, use the [CLI](#command-line). Ubuntu on WSL must be running to scan its history. Cloud-only conversations are outside the scope of local discovery.

If **History sources** shows **Waiting for folder**, start a session in the local agent or connect its actual history folder with the command line. If it shows **Catching up**, close the dialog with **Done** and leave the board open. Check that the **All sources** and **All folders** filters are selected.

## Which category should I open?

Select **Guide** beside **Library** for this explanation inside the app. A single job can appear in more than one view. For example, a feed collector is a workflow, its XML file belongs in Scripts & files, and a server that displays it belongs in Local services.

| Category | What you’ll find |
| --- | --- |
| **Local services** | Apps, dashboards and servers that were launched or that you added. Check here to see what’s running. |
| **Scripts & files** | Individual script calls and files an agent opened or produced. |
| **Workflows** | Related script steps, linked files and schedules. Find a job here to review and repeat it. |
| **HTTP responses** | Local endpoints that answered an agent’s request. The server may already have been running. |
| **MCP tools** | Calls to connected tools, grouped by tool server. |
| **Launch attempts** | Commands that tried to start a service without enough evidence that it started. |
| **Review due** | Reminders that have reached their review date. These never start a job. |
| **Archive** | Items you set aside. Their history stays local. |
| **Pinned** | Starred items, also available in their original categories. |

![Library guide with all nine views](images/guide.png)

## Find a workflow

Open **Workflows** to look up a report, feed or scheduled job. Search by name, script or linked file. Use **Scheduled** to see timers and **Failed or incomplete** to review problems. **Schedule sources** shows which checks succeeded.

The board infers groups from recorded script runs and the local files referenced in the same agent turn. A linked file may have moved. **One-time** means no matching schedule was found. Regular standalone commands remain in **Scripts & files**.

Scans with connected history also check local Windows tasks, Codex automation definitions and a running Ubuntu user's crontab and systemd timers. Schedules created outside the board stay read-only.

![Newsletter archive with the two recorded scripts and their linked outputs](images/workflows.png)

## Run a workflow

1. Select **Workflows → Ready to run**. A scan recovers direct Python and Node calls, including supported project virtual environments in running Ubuntu on WSL. The card shows the source and date of the recovered steps. **One-time** means there is no known timer, even if a job ran often.
2. Choose **Run now**. Review the ordered steps, interpreter paths, working folder and arguments. Only confirm if you trust the current files and want to repeat their effects. The board stops at the first failed step and records the result on your timeline.
3. Optionally select **Schedule daily** and choose a local time. Windows Task Scheduler can run it while you’re signed in with the board closed. It may catch up after a missed start. **Edit schedule** changes or removes the task. Remove the schedule before changing the connected file.

![Reviewing both commands before running the newsletter workflow](images/workflow-review.png)

Recovery uses successful calls from the latest recorded turn for that workflow, or a nearby group in one session if turn IDs are missing. Repeated identical commands are collapsed. Scans never run commands or enable schedules. A recovered run uses the current files and the displayed arguments. History may omit edits, credentials, environment variables or manual steps. Repeating a run can overwrite files, send requests or incur charges. The board checks entry files against the reviewed versions, including for daily runs. Imported modules and data files can still change. Runs have a 25-minute limit and cannot overlap on one card.

If steps are missing, ambiguous or require unsupported arguments, the card explains why. **Set up run** connects one trusted Windows script that runs the whole job. **Run settings** lets you override a recovered sequence. Your manual connection takes precedence over future scans. Ubuntu must be running when an Ubuntu job starts.

When an older Codex Python installation has disappeared, the board may suggest the current Codex Python. Some older logs supply only absolute paths. If the board infers a working folder from a virtual environment, it flags that choice for review. Check these details before confirming.

The private local index can include supported literal command arguments, working folders, interpreter paths and script fingerprints. Keep it private. The app does not import arbitrary shell strings for execution.

Manually connected scripts run from their own folder with no arguments. JavaScript uses the board’s Node runtime. Python uses the local Codex Python runtime when present, otherwise Python on PATH, with -I -B -X utf8. To display a short result, print one line starting with `SERVICE_BOARD_RESULT ` followed by up to 280 characters of non-sensitive text. Ordinary script output is discarded.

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
.\board.cmd find --workflows
.\board.cmd find --scheduled
.\board.cmd open --workflows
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
