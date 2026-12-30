# Service Board

**Find the dashboard, feed, or script your coding agent built, even if you’ve forgotten its name.**

Service Board is a Windows app that searches the local history of Codex, Claude Code, and Antigravity. Browse past work by project or output, reopen a service, compare datasets, or ask a new agent to find a workflow.

[![Download Service Board for Windows x64](docs/images/download-windows.svg)](https://github.com/Andrei-Dolgolev/service-board/releases/latest/download/ServiceBoard-Setup-x64.exe)

[Version 0.11.0 and SHA-256](https://github.com/Andrei-Dolgolev/service-board/releases/tag/v0.11.0) · [User guide](docs/guide.md) · [Build from source](docs/development.md)

## Get started

1. Download [ServiceBoard-Setup-x64.exe for Windows x64](https://github.com/Andrei-Dolgolev/service-board/releases/download/v0.11.0/ServiceBoard-Setup-x64.exe), open it and choose **Install**. The installer includes Node.js. You don’t need a terminal or administrator account.
2. Connect **Codex**, **Claude Code**, or **Antigravity**. For Ubuntu on WSL or a different history location, use **Choose folder**.
3. Open **Rediscover** to browse earlier work, or search for a word, filename, or port. The first scan can take several passes.

**Upgrading?** Close Service Board and run the installer. Your local index stays on your PC. Windows may show an unknown publisher warning because the installer is unsigned.

## Rediscover past work

**What did we build for the newsletter?** Choose **Rediscover** above **History sources**. Start in **Outputs** and browse by month, or type a clue like `newsletter`. You can also search by agent, project or date.

![Rediscover shows recorded outputs by month. The articles.xml result links to its dataset, workflow and source.](docs/images/rediscover.png)

For `articles.xml`, choose **View dataset** and then **Explore data** to read the feed. Choose **Workflow** to see the recorded steps or **Source** to check the session reference. **Back to Rediscover** returns you to the same spot. Browsing never runs a script.

An **Output target** is a path the agent planned to write. **File found** means the board saw the dataset on disk at the last scan. Switch to **All files** to include inputs and mentions. [More about Rediscover](docs/guide.md#rediscover-earlier-work)

## Search across the library

**Remember just the filename?** From **Local services** with no filters, press **Ctrl+F** and type `articles.xml`. **All matches** brings the file, the workflow and the dataset together. Select **Workflows** to narrow the results or clear the search to go back.

![Searching for articles.xml finds three matches. The selected Newsletter archive workflow shows two recorded scripts and their outputs.](docs/images/search.png)

*All screenshots use fictional projects. Your board starts empty. You choose which local histories to scan.*

## Related datasets

**Which articles in my feed are missing from the archive?** Start with the feed. Service Board suggests other files that share values with it, even when their column names differ.

1. Open **Datasets**, select a file and choose **Find related**. In the **Activity** view, it’s beside **Explore current data**.
2. Choose a suggested file and check **Matching fields**. Here, the feed’s `Title` matches the database’s `headline`.
3. Choose **In both samples** or a single sample. Select a row count to open the corresponding sample rows. **Check field** checks an individual value against the full field.

![Related datasets compares RSS titles with SQLite headlines. Seven titles appear in both samples, two only in the feed and three only in the archive.](docs/images/related-datasets.png)

In this example, **articles.xml sample only** gives you two headlines to check before you rerun the import. An incomplete check leaves the answer unknown.

<details>
<summary>See the two headlines and where to find the button in Activity</summary>

![The two headlines found only in the feed sample, each with a link to the original row.](docs/images/related-only.png)

![A selected RSS file in Datasets activity with Find related beside Explore current data.](docs/images/dataset-activity.png)

</details>

Comparisons run locally when requested. They use samples, so a missing value may still be elsewhere in the file. The board leaves both files unchanged and keeps the samples in memory. Other files marked **Needs review** are excluded unless you include them for this comparison. [How matching works and what it can miss](docs/guide.md#find-related-datasets)

Use **Explore data** to search and sort SQLite, RSS, Atom, CSV, TSV, JSON and JSON Lines records. You can also inspect table counts and formatted JSON. [File discovery and preview limits](docs/guide.md#explore-datasets)

## Ask a new agent

> Did we ever build an RSS feed? Which scripts produced it, and when did they last run?

Give Codex or Claude Code read-only access to the board through the Model Context Protocol (MCP). A fresh session can find the workflow even if a different agent built it.

1. Open **History sources → Agent access**. Choose your client and select **Copy configuration**.
2. Apply the configuration for your client.
   - For **Codex on Windows**, add the generated section to your user `config.toml` and restart Codex.
   - For **Claude Code on Windows or Ubuntu**, save the JSON as `board-mcp.json` in a private folder and run `claude --mcp-config board-mcp.json` there.
3. Start a new conversation and ask about something you remember. A filename or a word like “feed” is enough to start a search.

![Agent access shows a sample Codex configuration and explains what a connected agent can see.](docs/images/agent-access.png)

Use the configuration from **your board**. It contains local paths. The two tools, `search_board` and `get_item`, can return names, dates, filenames, ports, and recorded outcomes to your agent provider. They cannot read chats or file contents, run jobs, or change schedules. [Setup and privacy](docs/guide.md#connect-a-coding-agent) · [Optional agent skill](skills/service-board/SKILL.md)

## All activity

Expand a project to see what happened across days and agent sessions. Sort each month by **Recently active** or **Most events**. Select a day on the calendar to see what happened across projects.

![A monthly project timeline with the newsletter scripts, workflow and RSS output expanded under one project.](docs/images/activity.png)

Choose **Session** beside an event to see its origin. After opening a service or workflow, press **Alt+Left** to return to the same date, filters, and scroll position. [Activity and session links](docs/guide.md#see-what-agents-worked-on)

## Find a dashboard

Select a service to see its folder, recorded command, and current status. Choose **Open link** if it’s running, or **Run** to review the command. If the port is busy, supported services let you choose another one.

![Local services shows a running metrics dashboard with its address, folder and controls.](docs/images/overview.png)

Click the **running** count to find active servers. You can stop or restart a verified process, even if an agent started it. [Service controls](docs/guide.md#run-a-service)

## Run a workflow again

In **Workflows**, choose **Ready to run** from the **All workflows** menu. Select a recorded version, review its commands, and run it once or choose **Schedule daily**. Windows can run scheduled jobs while you’re signed in, even with Service Board closed.

![The newsletter workflow connects the scripts to their outputs and lets you choose a version to run.](docs/images/workflows.png)

A scan never starts a job. Running a workflow uses the files on disk today, with your permissions. Check the commands and dependencies before approving them. [Recovery and scheduling](docs/guide.md#run-a-workflow)

## Discovery diagnostics

Missing a service? Open **Discovery diagnostics** at the bottom of the window. Filter by agent and year to see which months have local records, which files are pending, and which commands may have started a service the board missed.

![Discovery diagnostics compares sessions and service events by month and shows a possible missed launch.](docs/images/diagnostics.png)

Use **Scan** to catch up on pending files. An unmatched command is a clue. It may have failed to start a server. Cloud-only chats have no local logs to scan. [What the checks cover](docs/guide.md#discovery-diagnostics)

---

Windows x64 · .NET Framework 4.8 or later · [Local storage and removal](docs/guide.md#privacy) · [MIT license](LICENSE)
