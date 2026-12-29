# Service Board

**Find the dashboard your agent started last week, the script that built it and the session where it happened.**

Service Board is a Windows app that searches local history from Codex, Claude Code and Antigravity. Open a service, repeat a workflow or explore a dataset without digging through old chats.

[![Download Service Board for Windows x64](docs/images/download-windows.svg)](https://github.com/Andrei-Dolgolev/service-board/releases/latest/download/ServiceBoard-Setup-x64.exe)

[Version 0.8.0 and SHA-256](https://github.com/Andrei-Dolgolev/service-board/releases/tag/v0.8.0) · [User guide](docs/guide.md) · [Build from source](docs/development.md)

## Get started

1. **Install.** Download [ServiceBoard-Setup-x64.exe](https://github.com/Andrei-Dolgolev/service-board/releases/download/v0.8.0/ServiceBoard-Setup-x64.exe) and choose **Install**. Node.js is included. You don’t need a terminal or administrator account.
2. **Connect your history.** Choose **Connect Codex**, **Connect Claude Code** or **Connect Antigravity**. For Ubuntu on WSL or a custom history location, use **Choose folder**.
3. **Find your work.** Open **All activity** to browse by project. If you remember a name, file or port, type it in the search bar and press **Enter**.

**Upgrading?** Close Service Board and run the installer. Your local index stays on your PC. The installer is unsigned, so Windows may show an unknown publisher warning.

## All activity

Which project produced that RSS feed? Open **All activity** and expand a project. Each month groups services, scripts, workflows and datasets by working folder, even when several agents worked on them over different days.

![Contribution calendar above a monthly project list. Expanding Demo/newsletter reveals the newsletter workflow and articles.xml.](docs/images/activity.png)

- **Remember the day?** Pick a square on the calendar. Choose **All events** to see the sequence across projects.
- **Need the original session?** Select **Session** beside an event. You can reopen a verified Codex thread or view an available local transcript.
- **Want to open a result?** Choose **View service** or **View workflow**. Press **Alt+Left** to return to the same date, filters and scroll position.

![A session links the two newsletter scripts to their RSS output and offers Open in Codex](docs/images/session.png)

*These screenshots use fictional projects. Your board starts empty. You choose which local histories to scan.* [How grouping and session links work](docs/guide.md#see-what-agents-worked-on)

## Find a dashboard

Forgot the name or port? Pick the day you last used it. Select a result to see its folder, launch command and status. Choose **Open link** if it’s running, or **Run** to review the command and start it.

![A metrics dashboard selected in Local services, with its folder, launch command and running status](docs/images/overview.png)

Click the **running** count to see what’s still open in your current search or folder. You can search by the live port or the original one. You can stop or restart a verified process, even if an agent started it. If another project is using the same port, supported services let you choose a different one.

## Run a workflow again

Suppose your agent built an RSS feed. You remember `articles.xml`, but you’ve forgotten which scripts created it. Type the filename in **Local services**. When the only matches are in other categories, the board shows them automatically. Select the workflow to see the steps that created the file.

![The Newsletter archive workflow links articles.xml to gather.py and publish.py, with a choice of dated versions](docs/images/workflows.png)

1. Select **Ready to run** in the **All workflows** menu to see jobs you can repeat.
2. Choose a date under **Version to run**. Click **Review 2 steps** to check the commands, arguments and folder. **Run 2 steps** uses the files on disk today. A scan never starts a job.
3. For a recurring job, choose **Schedule daily** and pick a time. Windows can run it while you’re signed in, even with Service Board closed. The schedule keeps its approved steps when another version is found. Use **Edit schedule** to change or remove it.

![The review window shows the two Python commands that collect articles and publish the XML feed](docs/images/workflow-review.png)

Service Board can recover supported Python and Node.js commands from successful runs on Windows and Ubuntu on WSL. If the record is incomplete, the card explains why and offers **Set up run** for a trusted entry script. [How recovery and scheduling work](docs/guide.md#run-a-workflow)

## Explore your data

Open **Datasets** to find a database, feed or export an agent used. **Needs review** shows files the agent mentioned or linked. Select **Explore data** on either list to filter and sort records directly from the local file. Queries are read-only. The SQLite table menu shows row counts. Select a JSON cell to inspect the formatted value.

Missing a file? **Dataset coverage** shows which histories were scanned. You can rescan old sessions without running any workflows. CSV and TSV files up to 128 MiB are supported.

![Searchable records in the Service Board data explorer](docs/images/explorer.png)

Supports SQLite, RSS, Atom, CSV, TSV, JSON and JSON Lines. [How discovery works and what the preview limits are](docs/guide.md#explore-datasets)

## Where should I look?

| I want to find… | Open |
| --- | --- |
| What my agents worked on that day | **All activity** |
| An app or server I can reopen | **Local services** |
| A report, feed or scheduled job | **Workflows** |
| Records inside a database, feed or structured file | **Datasets** |
| An individual command or output file | **Scripts & files** |

Select **Guide** beside **Library** for [all categories](docs/guide.md#which-category-should-i-open).

**Nothing showing up?** The first scan can take several passes. Leave Service Board open or press **F5**. [Check your history sources](docs/guide.md#connect-an-agent) if a folder is missing. Cloud-only chats have no local logs to scan.

## Before you run anything

- **Privacy.** Your index stays on your PC. It can contain paths and command arguments. Disconnecting a source keeps earlier entries. [Data and removal](docs/guide.md#privacy)
- **Trust.** Scripts run with your permissions and can overwrite files, send requests or incur charges. Projects may need their own dependencies, Python, Docker Desktop or a running Ubuntu instance.
- **Windows x64.** Requires .NET Framework 4.8 or later.
