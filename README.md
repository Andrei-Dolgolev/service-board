# Service Board

**Find the local app your coding agent ran last week.** Search local services from Codex, Claude Code and Antigravity by folder, port or date. See what's still running and reopen a project without hunting through old chats.

[![Download Service Board for Windows x64](docs/images/download-windows.svg)](https://github.com/Andrei-Dolgolev/service-board/releases/latest/download/ServiceBoard-Setup-x64.exe)

[Release notes and checksum](https://github.com/Andrei-Dolgolev/service-board/releases/latest) · [User guide](docs/guide.md) · [Build from source](docs/development.md)

## Get started

1. **Install.** Run [ServiceBoard-Setup-x64.exe](https://github.com/Andrei-Dolgolev/service-board/releases/latest/download/ServiceBoard-Setup-x64.exe) and choose **Install**. Node.js is included. No terminal or build step required. Open **Service Board** from the Start menu.
2. **Connect an agent.** Select **History sources** at the bottom left, choose **Codex**, **Claude Code** or **Antigravity**, then select **Done**.
3. **Find your service.** In **Local services**, search for a folder or port like `5173`. Select a result. Choose **Open link** if it's running, or **Run** to review the command and start it.

![Searching for a dashboard on port 5173 in the service timeline, with the working folder and launch details alongside](docs/images/overview.png)

*The examples use fictional projects. Your board starts empty. You choose which local history folders it scans.*

## What can I do with it?

- **Forgot which project used a port?** Filter by folder or pick a day on the calendar. Different projects can share a port in the history. If it's busy now, supported services offer another port.
- **Left a server running?** Click the **running** count. You can stop or restart a verified process, even if an agent started it. Uncertain matches stay read-only.
- **Looking for a script or file?** Open **Scripts & files** to find recorded commands and outputs.

![Running services with an Open link action and controls for a verified local server](docs/images/running.png)

## Nothing showing up?

Open **History sources**. If the status says **Catching up**, select **Done** and leave the board open. It checks every minute. Press **F5** to scan now, or **Check history coverage** to see which months have records. Cloud-only chats have no local logs to scan.

## Before you run a project

Only run code you trust. Service Board includes its own Node.js runtime. Individual projects may still need dependencies, Python, Docker Desktop or Ubuntu on WSL. [See supported launchers](docs/guide.md#run-a-service).

**Privacy.** Your index stays on your PC. No account login is required. Disconnecting a source keeps earlier entries. [Data, updates and removal](docs/guide.md#privacy)

**Windows x64.** Requires .NET Framework 4.8 or later. The installer is unsigned, so Windows may show an unknown publisher warning.

[Command line](docs/guide.md#command-line) · [Optional Funes search](docs/guide.md#optional-tools) · [MIT license](LICENSE)
