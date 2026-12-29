# Service Board

**Find the local app your coding agent ran last week.** Search by port, folder, command or date, see which process is still listening, and reopen it from a native Windows app.

[Install](#install) · [Connect an agent](#connect-an-agent) · [Run a service](#run-a-service) · [Privacy](#privacy) · [Development](#development)

![Service Board showing an activity calendar, a timeline of local servers, and the details of a dashboard on port 5173](docs/images/overview.png)

*The screenshots use fictional projects and generated activity. A new installation starts empty.*

## Install

You need **Windows x64**, **[Node.js 24 or newer](https://nodejs.org/en/download) for x64** and the **.NET Framework 4.8** compiler. The app builds locally with the Windows compiler. It has no npm dependencies.

1. Choose **Code → Download ZIP** on GitHub and extract the archive.
2. Double-click **Start Service Board.cmd** in the extracted folder.
3. Next time, open **Service Board** from the Windows Start menu.

Prefer a terminal? Run `node cli.mjs` from the extracted folder. The first launch installs the app under `%LOCALAPPDATA%\Programs\Service Board`. You can close the terminal after the window opens.

## Connect an agent

Open **History sources** and choose **Codex**, **Claude Code** or **Antigravity**. Each button connects that agent’s default Windows history folder. The first scan can take several passes. The board checks for new records every minute while open. Press **F5** for an immediate scan.

- **Local services** opens first. Filter by agent or folder, click a day on the calendar, or type part of a command. Codex Desktop and CLI activity can be filtered separately when the session identifies its client.
- **Scripts & files** tracks script runs and output paths. Tool calls, HTTP requests and unconfirmed launches have separate views.
- **Check history coverage** compares available session records with indexed launches. An empty day can indicate a missing or unsupported log.

To connect another folder, use the [CLI](#command-line). Ubuntu on WSL must be running to scan its history. Cloud-only conversations are outside the scope of local discovery.

## Run a service

Click the **running** count beside the title to see verified listeners. Select a service to open its local address or review the worker before stopping or restarting it. A green indicator means a matching listener was found. It does not measure application health.

![Running now with three verified services and controls for a selected local server](docs/images/running.png)

Select **Run** on a stopped service to review the working folder, program and port. If the saved port is busy, supported launchers offer an alternate port for that run. Fixed-port services wait until their ports are free.

<img src="docs/images/run.png" alt="Run confirmation showing the project folder, a replacement port, and the exact Vite command" width="610">

| Launcher | What to expect |
| --- | --- |
| Python | Static previews bind to loopback. Windows scripts with a supported relative entry point and numeric port can also run. A compatible Python installation is required. |
| Node.js | Windows supports direct server entry points with a recorded `PORT` value. The application controls its own network binding. |
| Vite | Windows and Ubuntu support direct Vite launches. Ubuntu also supports npm workspaces. Install project dependencies first. |
| Docker Compose | Review the local project and service. Docker Desktop can start on request. Compose may pull or build images, publish ports, start dependencies and write to volumes. |

Only run projects you trust. Service Board builds commands from supported patterns. It never passes an arbitrary transcript line to a shell. Unsupported launches retain their instructions for manual use.

A port alone cannot authorize Stop. The board checks the process or container identity again after confirmation. Ambiguous matches remain read-only. Restarting a worker uses a fresh environment, and another supervisor may relaunch it. Closing Service Board leaves services running.

## Command line

From the extracted folder, use the same local catalog as the installed app.

~~~powershell
node cli.mjs status
node cli.mjs add codex
node cli.mjs add claude
node cli.mjs add agy
node cli.mjs find 5173
node cli.mjs find --scripts
node cli.mjs coverage
node cli.mjs open --running
~~~

For a custom source, replace the example folder with your own.

~~~powershell
node cli.mjs add codex --root '\\wsl.localhost\Ubuntu\home\demo\.codex\sessions' --label 'Codex on Ubuntu'
~~~

To install a global command, run `npm install --global .` in the extracted folder. Then use `service-board` in place of `node cli.mjs`. Run `service-board help` for more options.

## Privacy

Service Board works with local files. It does not need an agent account login, cloud database or background web server. The default setup connects no sources and installs no agent hooks.

The local `.local` directory can contain sensitive paths, normalized commands, timestamps, short reasons, source references, search data and launch receipts. Keep it private. Disconnecting a source stops future scans and **keeps previously indexed entries**. Review screenshots and exports before sharing them.

<details>
<summary>Optional local search and process checks</summary>

Word search works immediately. For [Funes](https://github.com/huggingface/funes) semantic search, run `setup-funes.ps1` from the installed application directory. Setup downloads the pinned Windows tool and embedding model. Searches use the local cache.

Some Windows processes use relative paths. The optional `setup-process-tools.ps1` installs a pinned psutil wheel in the board's private directory using the Codex Python runtime. Without it, some matches remain read-only.

</details>

<details>
<summary>Update or uninstall</summary>

Close the app and run `node cli.mjs install` from a new copy of the source to update the installed files. The installer preserves `.local`.

To uninstall, remove the Start menu shortcut and the installation folder. Back up `.local` first if you want to keep your history. If you installed the optional global command, run `npm uninstall --global local-service-board`.

</details>

## Development

The Node.js CLI reads local agent records and stores activity in SQLite. The Windows UI is built with C# and WPF. Ubuntu support uses WSL and Python 3.

~~~powershell
npm test
npm run build
npm run test:windows
.\test-ui.cmd --screenshots
~~~

The development build uses its own `.local` folder. Native UI tests and screenshots use synthetic data. Runtime tests start temporary loopback services. To run the Ubuntu fixtures from the repository root in WSL, use `python3 -I -B test/ubuntu-apps.py` and `python3 -I -B test/ubuntu-lifecycle.py`.

[MIT license](LICENSE)
