# Service Board

**Find the dashboard your coding agent started last week. Run the workflow that made today’s report.**

Service Board searches local history from Codex, Claude Code and Antigravity on Windows. You can reopen a service, find a file or repeat a job without digging through old chats.

[![Download Service Board for Windows x64](docs/images/download-windows.svg)](https://github.com/Andrei-Dolgolev/service-board/releases/latest/download/ServiceBoard-Setup-x64.exe)

[Release notes and checksum](https://github.com/Andrei-Dolgolev/service-board/releases/latest) · [User guide](docs/guide.md) · [Build from source](docs/development.md)

## Get started

1. **Install.** Open [ServiceBoard-Setup-x64.exe](https://github.com/Andrei-Dolgolev/service-board/releases/latest/download/ServiceBoard-Setup-x64.exe) and choose **Install**. Node.js is included. No terminal or build step required.
2. **Connect your history.** Open Service Board from the Start menu. Select **History sources** at the bottom left, choose your agent and select **Done**.
3. **Find your work.** Open **Local services** for an app or **Workflows** for a job. Type a name, filter by folder or pick a day on the calendar.

*The screenshots use fictional projects. Your board starts empty, and you choose which local history folders it scans.*

## Find a dashboard

Forgot the name or port? Pick the day you last used it. Select a result to see its folder, launch command and status. Choose **Open link** if it’s running, or **Run** to review the command and start it.

![A metrics dashboard selected in Local services, with its folder, launch command and running status](docs/images/overview.png)

Click the **running** count to see what’s still open. You can stop or restart a verified process, even if an agent started it. If another project is using the same port, supported services let you choose a different one.

## Run a workflow again

Suppose your agent built an RSS feed. You remember `articles.xml`, but you’ve forgotten which scripts created it. Search for the file in **Workflows** to see the scripts, linked files and last recorded run together.

![The Newsletter archive workflow links articles.xml to gather.py and publish.py, with Run now and Schedule daily available](docs/images/workflows.png)

1. Select **Ready to run** in the **All workflows** menu to see jobs you can repeat.
2. Choose **Run now** to check the folder, commands and arguments in order. Confirm only if you trust the current files. A scan never starts a job.
3. For a recurring job, choose **Schedule daily** and pick a time. Windows can run it while you’re signed in, even with Service Board closed. Use **Edit schedule** to change or remove it.

![The review window shows the two Python commands that collect articles and publish the XML feed](docs/images/workflow-review.png)

Service Board can recover supported Python and Node.js commands from successful runs on Windows and Ubuntu on WSL. If the record is incomplete, the card explains why and offers **Set up run** for a trusted entry script. [How recovery and scheduling work](docs/guide.md#run-a-workflow)

## Where should I look?

| I want to find… | Open |
| --- | --- |
| An app or server I can reopen | **Local services** |
| A report, feed or scheduled job | **Workflows** |
| An individual command or output file | **Scripts & files** |

Select **Guide** beside **Library** for [all nine categories](docs/guide.md#which-category-should-i-open).

**Nothing showing up?** The first scan can take several passes. Leave Service Board open or press **F5**. [Check your history sources](docs/guide.md#connect-an-agent) if a folder is missing. Cloud-only chats have no local logs to scan.

## Before you run anything

- **Privacy.** Your index stays on your PC. It can contain paths and command arguments. Disconnecting a source keeps earlier entries. [Data and removal](docs/guide.md#privacy)
- **Trust.** Scripts run with your permissions and can overwrite files, send requests or incur charges. Projects may need their own dependencies, Python, Docker Desktop or a running Ubuntu instance.
- **Windows x64.** Requires .NET Framework 4.8 or later. The installer is unsigned, so Windows may show an unknown publisher warning. Close Service Board before upgrading.
