# Service Board

**Find and reopen a dashboard your coding agent started, even if you’ve forgotten its name.**

Service Board searches local sessions from **Codex**, **Claude Code** and **Antigravity** on Windows. See the project folder, the command that started a service and whether it is still running. You can also trace a report back to its scripts.

[![Download Service Board for Windows x64](docs/images/download-windows.svg)](https://github.com/Andrei-Dolgolev/service-board/releases/latest/download/ServiceBoard-Setup-x64.exe)

The installer is unsigned, so Windows may show **Unknown publisher**. [Release notes and SHA-256](https://github.com/Andrei-Dolgolev/service-board/releases/latest)

[Get started](#get-started) · [System requirements](docs/guide.md#install-on-windows) · [User guide](docs/guide.md)

**Where is that chart of weekly signups?** Search for `signups` to find **Metrics dashboard** by its description. Check that it is **Running**, then select **Open link**.

![Searching for signups finds the running Metrics dashboard. Selecting Open link opens its weekly signups chart in the browser.](docs/images/find-dashboard.gif)

*This 8-second demo uses only synthetic data. [View a still image](docs/images/signups.png).*

## Get started

1. Open [ServiceBoard-Setup-x64.exe](https://github.com/Andrei-Dolgolev/service-board/releases/latest/download/ServiceBoard-Setup-x64.exe) and select **Install**. Node.js is included. You do not need a terminal or administrator rights.
2. Select **Connect Codex**, **Connect Claude Code** or **Connect Antigravity**. This scans the agent’s local history folder. No sign-in is required. Cloud-only chats do not appear.
3. In **Local services**, clear any filters. Press **Ctrl+F** and type a word you remember. Under **All matches**, select a service and check its **Working folder**.
4. If the service is **Running**, select **Open link**. For a stopped service, select **Run** if available. Review the command and only run code you trust.

**No results?** Clear the search and check **History sources**. If it says **Catching up**, select **Close** and leave Service Board open. [Check your history folder or connect Ubuntu](docs/guide.md#connect-an-agent).

## Rediscover past work

- **Find a report or feed.** Select [Rediscover](docs/guide.md#rediscover-earlier-work) above **History sources**. Browse **Outputs** by month. For a feed marked **File found**, choose **View dataset**, then **Explore data**.
- **Find a session by date.** In [All activity](docs/guide.md#see-what-agents-worked-on), choose a day on the calendar. Expand a project to see what each agent did.
- **Refresh a feed.** Look for a **Workflow** link beside the file in **Rediscover**. Review the recorded steps before you [run or schedule the workflow](docs/guide.md#run-a-workflow). You can also [compare a feed with its archive](docs/guide.md#find-related-datasets).

## Privacy

Service Board checks the histories you connect, the files they mention and local task schedules. **Scanning never runs your scripts.**

The search index stays on your PC and can include file paths and commands. Uninstalling the app leaves the index in place. [How to remove it](docs/guide.md#update-or-uninstall).

[Optional agent access](docs/guide.md#connect-a-coding-agent) lets a new Codex or Claude Code session search the board. Your agent may send filenames, dates and other results to its provider.

[Service controls](docs/guide.md#run-a-service) · [Build from source](docs/development.md) · [Report an issue](https://github.com/Andrei-Dolgolev/service-board/issues) · [MIT license](LICENSE)
