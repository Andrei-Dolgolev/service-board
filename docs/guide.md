# Service Board user guide

[Download for Windows x64](https://github.com/Andrei-Dolgolev/service-board/releases/latest/download/ServiceBoard-Setup-x64.exe) · [Quick start](../README.md#get-started) · [Build from source](development.md)

## Install on Windows

Service Board requires 64-bit Windows 10 (build 18362) or later and .NET Framework 4.8 or later. The installer includes Node.js and installs the app for your Windows account.

1. [Download ServiceBoard-Setup-x64.exe](https://github.com/Andrei-Dolgolev/service-board/releases/latest/download/ServiceBoard-Setup-x64.exe). The installer is unsigned, so Windows may show **Unknown publisher**. The [release notes](https://github.com/Andrei-Dolgolev/service-board/releases/latest) include the SHA-256 checksum.
2. Open the installer and select **Install**. To upgrade, close Service Board first. [Update or uninstall](#update-or-uninstall).

## Connect an agent

On the welcome screen, connect **Codex**, **Claude Code** or **Antigravity**. For additional connections, open **History sources**. Each button connects that agent’s default Windows history folder. The first scan can take several passes. When it finishes, the summary links to populated categories, even when the only results are datasets. The board checks for new records every minute while open.

- **Local services** opens first. Filter by agent or folder, click a day on the calendar, or type part of a command. Codex Desktop and CLI activity can be filtered separately when the session identifies its client.
- **Scripts & files** tracks script runs and output paths. Tool calls, HTTP requests and unconfirmed launches have separate views.
- **Discovery diagnostics** compares available session records with indexed launches. An empty day can indicate a missing or unsupported log.

![First launch with agent connections and a folder picker](images/onboarding.png)

For Ubuntu on WSL, start Ubuntu first. Select **Choose folder** to connect an agent’s history in Ubuntu or a custom location on Windows. You can also [connect a folder from the command line](#command-line).

If the board looks empty, open **History sources** and check the status of the agent you connected.

- **Catching up** means there are more records to scan. Select **Close** and leave Service Board open.
- **Waiting for folder** or **No readable transcripts** means the board could not find usable local history. Start a session in the local agent or use **Choose folder** to select its history folder. Cloud-only conversations do not appear.
- **Connected** means the board can read the folder. Check **All sources** and **All folders**, clear any search or date filter and try **All activity**. A session can contain files or scripts without a service launch.

Press **F5** to scan again. [Check which sessions were found](#discovery-diagnostics).

## Search the library

Use **Ctrl+F** and type a dashboard name, file, command or port. Starting from the unfiltered Local services view, you see **All matches** as you type. Each result includes a clue about what matched. Select a category to narrow the list. In a scoped library view, press **Enter** to broaden your search. Activity keeps its own scope. Clear the query to return to the previous category. For optional local search by meaning, use **Search by meaning** (Funes) or **Shift+Enter**.

![A single search finds an RSS file and the workflow that produced it](images/search.png)

## Which category should I open?

Select **Guide** beside **Library** for this explanation inside the app. A single job can appear in more than one view. For example, a feed collector is a workflow, its XML file belongs in Scripts & files, and a server that displays it belongs in Local services.

| Category | What you’ll find |
| --- | --- |
| **Local services** | Apps, dashboards and servers that were launched or that you added. Check here to see what’s running. |
| **Scripts & files** | Individual script calls and files an agent opened or produced. |
| **Workflows** | Related script steps, linked files and schedules. Find a job here to review and repeat it. |
| **Datasets** | Read-only tables, feeds and structured files found in agent activity. |
| **All activity** | See what each agent worked on by day across the library. |
| **HTTP responses** | Local endpoints that answered an agent’s request. The server may already have been running. |
| **MCP tools** | Calls to connected tools, grouped by tool server. |
| **Launch attempts** | Commands that tried to start a service without enough evidence that it started. |
| **Review due** | Reminders that have reached their review date. These never start a job. |
| **Archive** | Items you set aside. Their history stays local. |
| **Pinned** | Starred items, also available in their original categories. |

![Library guide with the daily activity view](images/guide.png)

## Rediscover earlier work

Choose **Rediscover** above **History sources**. **Outputs** shows files agents created, edited or named as targets across the library. Results start with the latest activity. A target records an intended path. **File found** means the dataset was available at the last scan. Neither establishes that a particular command wrote the current file.

- Type a project, filename, month, year or agent. Use **All files** for inputs, mentions and linked datasets. You can also browse **Scripts**, **Workflows** or **Local services**.
- Repeated paths share one entry. Different folders stay separate. A month search shows matching years separately. Add a year or agent to find an older occurrence. A source link opens the recorded evidence when available.
- Choose **View dataset** to inspect the file card. **Workflow** opens the linked steps when the link is unambiguous. Viewing an item never runs it.
- Use **Back to Rediscover** or **Alt+Left** to return to the same search, category, order and position.

In **All activity → By project**, choose **Recently active** to put the last project you touched at the top of each month. **Most events** ranks projects by volume. The green bars always show relative event counts.

![Recorded outputs with project, source, date and links to details](images/rediscover.png)

## Discovery diagnostics

Open **Discovery diagnostics** at the bottom of the window. Filter by source and year to compare dated commands, indexed service events, pending transcripts and possible missing launches. The all-years view also counts workflows, scripts and files, and unconfirmed launches. Use **Scan** to catch up with pending records. Check **History sources** if a folder is missing or unreadable.

Each unmatched group shows a launcher family, history source, most recent date, count and reason. Use the date in **All activity** and inspect **Launch attempts**. These are clues. For example, a development command may have exited without a server ever starting. The diagnostic report includes neither command bodies nor transcript paths.

The independent command check samples recognizable launches in completed Codex command database records and inspects up to 96 MiB of Claude Code or Antigravity transcripts per source. It uses a maximum of 250,000 Codex database rows per source. Codex transcript-only history still contributes to session and service counts. Unsupported syntax, missing logs and earlier snapshots can leave gaps even with zero unmatched signals. One command is not equivalent to one launch.

![Discovery diagnostics shows pending files and a possible missing launch by month](images/diagnostics.png)

## Connect a coding agent

Use **History sources → Agent access**. Choose your client and copy the generated configuration. It includes local paths, so keep it private.

- **Codex on Windows**. Add the generated section once to your user `config.toml` and restart Codex.
- **Claude Code**. Save the generated JSON as `board-mcp.json` in a private folder and start a session there with `claude --mcp-config board-mcp.json`. Choose the Ubuntu option when running Claude in WSL with the standard Windows drive mounts.

![Agent access with a fictional installation path. Use the configuration generated on your own PC.](images/agent-access.png)

Try asking *Did we ever build an RSS feed? Which scripts produced it?* The local MCP process uses standard input and output and exits with the client. No network listener or background service is installed. Remove the configuration to disconnect. The optional [Service Board skill](../skills/service-board/SKILL.md) helps clients use the two tools. The MCP connection works without the skill.

**What is shared.** `search_board` searches names, output filenames, script filenames, file formats and recorded ports. All terms must match. It returns up to ten results. `get_item` returns details for a recent result in that process. The index is read-only. The tools do not scan folders, open datasets or transcripts, return launch commands, or start and schedule work. Names, file basenames, dates and outcomes may be sensitive and can reach your chosen agent provider. Only connect trusted clients. Records can be stale. Review the current files in the desktop app before taking action.

The installed `board.cmd` supports `lookup WORDS` for a read-only search, `diagnostics --json` for a coverage check, `agent-config codex`, `agent-config claude`, `agent-config wsl` and `mcp` for a stdio connection. Configuration points at the board that generated it. Regenerate after moving the app.

## See what agents worked on

Open **All activity** and look under **Contribution activity**. **By project** groups work across days and agent sessions within each month. The newest two active months appear first. Choose **Show more activity** to go further back.

1. Expand a project to see what the agents launched, ran, opened or mentioned. The bars compare event counts within that month. Select **Show more projects** to reveal the rest.
2. Expand an action for individual records. Click a date or a calendar square to focus on that day. Choose **All events** for the exact sequence across projects. Search reveals matching items inside collapsed groups.
3. Choose **Session** to follow the same conversation across dates and categories. **Open in Codex** uses a verified local thread ID. For an available JSON Lines transcript, **View transcript** opens the original file in Notepad. **Show in folder** can also locate compressed files.
4. Choose **View service** or **View workflow** to open the current item. Use **Back to…** or **Alt+Left** to restore the previous date, filters, open groups and position.

**How projects are grouped.** Service Board uses the working folders found in history. A repository is optional. Common subfolders such as `scripts`, `reports` and `data` are grouped with their parent when the parent is also recorded. Hover over the project for its path. Unrelated paths with the same name stay separate.

**What the counts mean.** One workflow can leave several events. A mention is evidence that a file appeared in history. It does not establish that the agent changed it. Undated items remain in their regular categories. Pins and reminders add no events.

**When a session is missing.** A transcript can be identified even when its conversation ID cannot be verified. In that case, **Transcript** shows records from that file. **History** shows linked records without an available original ID. **Source** shows only the individual evidence. The board never joins conversations by timestamp or folder alone.

![Contribution activity grouped by project, with per-project counts](images/activity.png)

![Recorded events and links in an original session](images/session.png)

## Explore datasets

Open **Datasets** and search for a filename, folder or script. Choose a format to narrow the results. Repeated trials with the same filename in sibling folders appear together. Each opens separately.

**Discovered** includes files with direct evidence, such as a database argument, an edit or a saved output. **Needs review** includes files mentioned in a completed command or linked in a final answer. You can explore either kind right away. **Confirm file** moves a file into Discovered, and **Undo confirmation** reverses that choice. Confirmation only changes a local label.

Choose **Dataset coverage** to check connected histories, inspect skipped sources or show unavailable files. **Rescan datasets** rereads history without running any workflows. Dataset discovery starts when you connect a history folder. Upgrades check connected histories automatically. The first pass can take several minutes. Later scans reuse unchanged sessions.

The agent list keeps supported agents visible even when the current view has zero matches. Select an empty source to see its scan status. Claude needs retained project transcripts. The input history alone cannot verify which tools succeeded. Antigravity needs readable JSONL tool transcripts. Binary conversation archives are skipped.

![Discovered datasets and files that need review](images/datasets.png)

![Dataset coverage by source, with missed paths and a rescan button](images/dataset-coverage.png)

Choose **Last modified** to put recently changed files first. Choose **Agent activity** to see files recently used or mentioned. Both dates appear in the detail panel. A read-only check can add a mention without changing the file. The calendar follows dated agent references. The scanner keeps earlier days and can combine repeated references of the same kind on one day. Undated references stay out of the calendar.

Select **Explore data**. The SQLite table menu counts all rows in the background, including empty tables. You can change tables while it counts. A slow or unreadable count may show **Unavailable**. Filtered results have their own total above the grid. Search across all fields or select one first. Click a column heading to sort, then click again to reverse the order. **Clear** removes the filter.

Select a JSON object or array to see it indented below the grid. **Show original** switches back to the original text. **Copy original** preserves its spelling and precision. SQLite JSONB is converted to JSON text for display. Older Ubuntu SQLite versions can display declared binary JSON fields using the bundled reader, but searches there cover text only. Very large, malformed or incomplete values may appear as plain text or a shortened preview.

![Read-only data explorer showing searchable fields, table selection and paging](images/explorer.png)

- **Discovery** follows connected histories, including compressed Codex sessions, local Codex desktop records, Claude Code tool results and readable Antigravity transcripts. It looks for SQLite, CSV, TSV and feed paths independently of whether a workflow can be replayed. Explicit JSON outputs and direct JSON Lines file operations can appear in Needs review. Casual mentions of JSON files are ignored. The board does not search the whole drive. Dynamic filenames, missing history, unsupported formats and oversized records can be missed.
- **Freshness** is shown as the file modification time. The activity calendar shows agent activity. Open **View workflow** when a linked workflow is available to review a refresh. Browsing a feed reads the saved XML without making a network request.
- **Privacy** keeps file paths, evidence labels and scan progress on this PC. Discovery checks metadata, SQLite headers and a short prefix of possible feeds. The dataset index does not store raw commands, chat messages or table rows. Queries open the local file on demand. The explorer accepts field filters and sort choices and does not run free-form SQL.
- **Limits** allow CSV and TSV files up to 128 MiB with up to 128 columns. Search and sorting cover the whole file. For unusually deep sorted pages, narrow the search. Feeds, JSON and JSON Lines have an 8 MiB limit, with up to 50,000 records and 500,000 cells. JSON Lines includes NDJSON. Long values can be shortened for display. SQLite supports ordinary tables, up to 256 tables and 128 columns. Virtual tables and views are excluded. Queries can time out. Close writers with active journals before querying. Ubuntu files require a running Ubuntu instance on WSL with Python 3.

## Find related datasets

If you find a feed and wonder whether you already saved its articles, open **Datasets**, select the feed and choose **Find related**. Service Board looks for shared text in other discovered and confirmed files, even when their column names differ. Choose **Include files needing review** to add unconfirmed files for this comparison only.

1. Choose a suggested file under **Compare with**. Check **Matching fields** to see why it appeared. For a feed and an archive, try a link or a headline.
2. Select **In both samples** or either of the single-file tabs. The totals count distinct values in the samples. A headline listed twice counts once, with two rows beside it.
3. Select a count to see the sampled rows for that value. Case and repeated spaces are normalized for ordinary text. The check uses the specific field, including nested JSON keys. **Text search** switches to ordinary substring search.
4. Choose **Check field** to look for a value missing from the other sample. A successful check reports matches or a confirmed absence for that field. If the check times out or cannot read the field, the result stays unknown. Close Explorer to return to the comparison.

![Comparing sample headlines from an RSS feed with an SQLite archive](images/related-datasets.png)

Select **articles.xml sample only** to see two headlines that appear in the feed sample but not in the archive sample. Open the matching rows to check the original records.

![Two headlines found only in the feed sample](images/related-only.png)

In **Datasets → Activity**, choose **Find related** beside **Explore current data**. Close the comparison to return to the same day.

![Find related beside Explore current data on the Activity tab](images/dataset-activity.png)

Use the suggestions as leads. Two different articles can share a headline, and a value absent from one sample can still occur elsewhere in the file. The matcher looks for at least three distinctive values, ignoring case and repeated spaces in ordinary text. It skips common labels, dates, numeric-only identifiers and many sensitive fields. It can miss real connections.

**Scope and privacy.** Comparisons run locally when requested. The board keeps samples in memory, leaves the files separate and makes no new data available to connected agents. Close the dialog to cancel. The board checks up to 320 other files within a time budget. It samples up to 2,048 rows per table, up to 16 ordinary SQLite tables or four JSON collections per file. CSV, TSV, JSON, JSON Lines, RSS and Atom files must be at most 8 MiB for comparison. Size and processing limits can shorten a sample. A full SQLite field check reads at most 100,000 values and 8 MiB of encoded field data. Oversized JSON and unsupported binary fields may prevent verification. The dialog shows up to 12 related files, four field pairs per file and 100 examples per tab.

## Find a workflow

Open **Workflows** to look up a report, feed or scheduled job. Search by name, script or linked file. Use **Scheduled** to see timers and **Failed or incomplete** to review problems. **Schedule sources** shows which checks succeeded.

The board infers groups from recorded script runs and the local files referenced in the same agent turn. A linked file may have moved. **On demand** means no matching schedule was found. Regular standalone commands remain in **Scripts & files**.

Scans with connected history also check local Windows tasks, Codex automation definitions and a running Ubuntu user's crontab and systemd timers. Schedules created outside the board stay read-only.

![Newsletter archive with the two recorded scripts and their linked outputs](images/workflows.png)

## Run a workflow

1. Select **Workflows → Ready to run**. A scan recovers direct Python and Node calls, including supported project virtual environments in running Ubuntu on WSL. The card shows the source and date of the recovered steps. **On demand** means there is no known timer, even if a job ran often.
2. Use **Version to run** to choose a recorded attempt. Pick a day to select the matching steps. If there are no verified steps for that day, choose a different version explicitly. Select **Review 2 steps** (or **Review script** for a connected file) to check the system, working folder, commands and arguments. Confirm with **Run 2 steps**. Only confirm if you trust the current files and want to repeat their effects. The board stops at the first failed step and records the result on your timeline.
3. Optionally select **Schedule daily** and choose a local time. Windows Task Scheduler can run it while you’re signed in with the board closed. It may catch up after a missed start. **Edit schedule** changes or removes the task. Remove the schedule before changing the connected file.

![Reviewing both commands before running the newsletter workflow](images/workflow-review.png)

Each recovered version groups successful calls from one recorded turn, or nearby calls in a single session if turn IDs are missing. Searching by a file or argument narrows the results to matching versions. A version restores the commands and arguments. It uses the files on disk today. Choosing another version for a one-off run leaves your saved script and daily schedule unchanged. Repeated identical commands are collapsed. Scans never run commands or enable schedules. A recovered run uses the current files and the displayed arguments. History may omit edits, credentials, environment variables or manual steps. Repeating a run can overwrite files, send requests or incur charges. The board checks entry files against the reviewed versions, including for daily runs. Imported modules and data files can still change. Runs have a 25-minute limit and cannot overlap on one card.

If steps are missing, ambiguous or require unsupported arguments, the card explains why. **Set up run** connects one trusted Windows script that runs the whole job. **Run settings** lets you override a recovered sequence. Your manual connection takes precedence over future scans. Ubuntu must be running when an Ubuntu job starts.

When an older Codex Python installation has disappeared, the board may suggest the current Codex Python. Some older logs supply only absolute paths. If the board infers a working folder from a virtual environment, it flags that choice for review. Check these details before confirming.

The private local index can include supported literal command arguments, working folders, interpreter paths and script fingerprints. Keep it private. The app does not import arbitrary shell strings for execution.

Manually connected scripts run from their own folder with no arguments. JavaScript uses the board’s Node runtime. Python uses the local Codex Python runtime when present, otherwise Python on PATH, with -I -B -X utf8. To display a short result, print one line starting with `SERVICE_BOARD_RESULT ` followed by up to 280 characters of non-sensitive text. Ordinary script output is discarded.

## Run a service

Open **Local services** to [browse dashboards and servers by date](images/overview.png). Select a service and check its folder. If it is running, choose **Open link** to open it in your browser.

Click the **running** count beside the title to see verified listeners within the current search, folder, agent and date. Both the current port and the recorded port are searchable. The calendar folds away in **Running now** and **Ready to run**. Use **Pick date** or the arrow to change dates. Select a service to open its local address or review the worker before stopping or restarting it. A green indicator means a matching listener was found. It does not measure application health.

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
.\board.cmd find --datasets
.\board.cmd open --datasets
.\board.cmd open --activity
.\board.cmd status --all --sessions --json
.\board.cmd sync --rescan-datasets
.\board.cmd find --scheduled
.\board.cmd open --workflows
.\board.cmd diagnostics --json
.\board.cmd lookup feed
.\board.cmd open --running
~~~

For a custom source, replace the example folder with your own.

~~~powershell
.\board.cmd add codex --root '\\wsl.localhost\Ubuntu\home\demo\.codex\sessions' --label 'Codex on Ubuntu'
~~~

## Privacy

Service Board works with local files. It does not need an agent account login, cloud database or background web server. The default setup connects no sources and installs no agent hooks. After you connect a folder, the board checks saved sessions, files they reference and local task schedules. Scanning does not run recorded commands. If you enable [agent access](#connect-a-coding-agent), your client can send search results to its AI provider. Keep the generated configuration private and out of shared repositories.

The local `.local` directory can contain sensitive paths, normalized commands, timestamps, short reasons, source references, session IDs, transcript paths, search data and launch receipts. Keep it private. Disconnecting a source stops future scans and **keeps previously indexed entries**. Review screenshots and exports before sharing them.

## Optional tools

Word search works immediately. For [Funes](https://github.com/huggingface/funes) semantic search, run `setup-funes.ps1` from the installed application directory. Setup downloads the pinned Windows tool and embedding model. Searches use the local cache.

Some Windows processes use relative paths. The optional `setup-process-tools.ps1` installs a pinned psutil wheel in the board's private directory using the Codex Python runtime. Without it, some matches remain read-only.

## Update or uninstall

To update, close Service Board and run the [latest installer](https://github.com/Andrei-Dolgolev/service-board/releases/latest/download/ServiceBoard-Setup-x64.exe). If Windows reports a locked file, stop any services using the bundled Node runtime and retry. The installer preserves your index.

To uninstall, open **Settings → Apps → Installed apps**, find **Service Board** and select **Uninstall**. Your private index and settings remain in `%LOCALAPPDATA%\Programs\Service Board\.local`. If you want to erase them too, back up anything you need before removing that folder.
