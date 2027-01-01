# OpenCodex

[中文](docs/README_ZN.md) | **English**

OpenCodex is a plugin for Codex (ChatGPT) that lets you **access Codex directly from a web browser**.
It also includes **built-in enhancements** that improve the Codex experience and make it easier to code with AI wherever you are.

![OpenCodex features](docs/images/features-en.png)
<p align="center">
  <a href="https://github.com/RyensX/OpenCodex/releases/latest"><img src="https://img.shields.io/github/v/release/RyensX/OpenCodex?label=Release&amp;color=2563eb" alt="Release"></a>
  <a href="https://github.com/RyensX/OpenCodex/actions/workflows/build-release.yml"><img src="https://img.shields.io/github/actions/workflow/status/RyensX/OpenCodex/build-release.yml?branch=main&amp;label=Build" alt="Build"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-green" alt="License"></a>
  <a href="https://github.com/RyensX/OpenCodex/releases"><img src="https://img.shields.io/github/downloads/RyensX/OpenCodex/total?label=Downloads&amp;color=10a37f" alt="Downloads"></a>
  <a href="#requirements"><img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS-475569" alt="Platform"></a>
</p>

---

Just as I was getting ready to open-source OpenCodex, I woke up to find that the ChatGPT app had added Codex support. 😭

There are still a few reasons to use OpenCodex:

1. You can connect to your instance directly without a proxy.
2. You can use a mobile browser without a foreign Google Play or Apple account. Remote access also works with a desktop instance configured to use a third-party API.
3. You can use the full set of Codex features in your browser, including the file tree, terminal, and code review tools.
4. You can use your own tunnel or public endpoint to connect directly to your machine, bypassing the official relay. This can reduce latency and gives you more control over where your data travels and who can access it.

---

## Features

- Access Codex from a browser on a phone, tablet, or computer without installing a separate client.
- Run several Codex instances at once, each signed in to a different account.
- Reuse an existing desktop window and open the same chat on the desktop and in the browser.
- Connect locally, over a LAN, or remotely through Tailscale, ZeroTier, or a VPN.
- Use the desktop launcher to configure the listen address, ports, and web access passwords. Each instance manages its own account, configuration, and connections.

## Built-in enhancements

Explore the built-in enhancements to see which ones fit your workflow.

Enhancements apply to **both Codex Desktop and Codex in the browser**. You can now **use both at the same time** and **stay in sync in real time**.

| Feature | When it applies | What it does |
| --- | --- | --- |
| Smart routing | When you select **Auto** in the model list and send a message | Chooses a model and reasoning effort for the task. You can configure task tiers, the classification method, and whether to show the actual routing decision. |
| Token usage | When the assistant replies | Shows input and output token counts, the cache hit rate, and estimated API cost below each reply. |
| Context details | When you hover over or click the context indicator beside the input box | Shows context usage, a breakdown by category, and cache statistics. |
| Quota indicator | When the sidebar shows the quota ring | Displays the lowest remaining quota percentage in the center of the ring. |
| Auto reset | Every 30 minutes across running instances | Automatically uses reset credits that are about to expire. |
| Markdown display | When viewing assistant replies | Renders bold markup in Chinese text and makes bold text easier to see. |
| Sort projects by recent activity | When viewing the sidebar project list | Orders projects by their most recent chat activity, with the most recently used project first. |
| Project quick actions | When you choose **Open project folder** from the project menu | Opens the project folder on desktop or copies its path on the web. |
| Clipboard compatibility | When you access Codex over HTTP on a local network or in another insecure browser context | Lets you copy text to the clipboard. |
| Download linked local files | When you right-click a local file link in a chat in the browser | Lets you download the file from the computer running Codex to your current device. |
| Interface improvements | When using the Codex interface | Adds a button beside Activity view to locate the current chat. Whenever Codex suggests a message, the Tab hint stays visible. Click or tap the hint to accept the suggestion. |
| Mobile optimization | When using a mobile device | Reduces overlap from the on-screen keyboard, closes the sidebar after you select a chat, and opens the context menu when you long-press a link. |
| iOS viewport | When using a browser on iOS | Adapts to changes in the visible browser height and respects the bottom safe area. |
| Subagent enhancements | When viewing the subagent list or a subagent’s details | Shows a context usage ring beside each name in the list and beside the title in the detail view. Hover over the ring for a breakdown. |
| Interactive UI (experimental) | On request or when triggered automatically | Uses the official Interactive UI to generate interactive content in Codex chats. Refresh the web page after toggling the main switch. The trigger mode applies only to new chats. |

## Requirements

- **To run the launcher**, install Codex Desktop or a version of ChatGPT Desktop that includes Codex on macOS or Windows. The launcher also includes [experimental Linux support](docs/Linux.md) for desktop builds with an Electron-compatible CDP interface.
- **To build from source**, install Node.js, pnpm, Rust, and the Tauri 2 build prerequisites for your platform. The packaged application runs without Node.js or pnpm.

## Getting started

### Desktop launcher

| Download | What you get |
| --- | --- |
| [Releases](https://github.com/RyensX/OpenCodex/releases) | Stable releases |
| [Actions](https://github.com/RyensX/OpenCodex/actions) | Automated test builds. Sign in to GitHub to download artifacts. |

If macOS blocks OpenCodex on first launch, see [Authorizing OpenCodex on macOS](docs/macos-installation.md).

1. Open the launcher and select **Default** to use the account, settings, and chats from your local Codex installation. To use another account, choose **Add instance**. The launcher assigns it separate data directories and ports.
2. Choose **Start** or **Connect** on the instance card. If Codex is already running and needs to restart to enable the Chrome DevTools Protocol (CDP), the launcher asks for confirmation first.
3. Set a web access password in the instance settings. On the card, select **Local** or **LAN**, then choose **Open web page**. On a phone, enter the LAN address shown on the card in your browser.
4. Select the connection count on the card to view or remove connected sessions. Signing out through the web menu ends web access for that session. The desktop Codex account stays signed in.

### Command-line launch

For debugging, you can run the web service from the command line. Configure the instance in the launcher first, enable CDP on the corresponding desktop instance, and make sure its web port is free. After building from source, run this from the repository root:

```bash
./src-tauri/target/release/opencodex --headless --instance default
```

The **Default** instance has the ID `default` and is selected automatically when you omit `--instance`. For a custom instance, use its ID from `instances.json`. The command uses the listen address and port configured in the launcher.

## Remote access

Switch the instance you want to access remotely to **LAN** mode. Set up remote access through Tailscale, ZeroTier, Cloudflare Tunnel, or your organization's VPN, then open the corresponding address in your browser.

Set a separate access password for each instance and use a network whose access you control.

> Direct public internet access is possible and carries security risks. Use a controlled network for remote access.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENCODEX_HOME` | `~/.opencodex` | Data directory shared by the launcher and command-line service. Instance settings are stored in `instances.json`. Each custom instance keeps its user profile in `instances/<id>/profile` and its Codex configuration in `instances/<id>/home`. |

## Development and builds

Install dependencies and start the launcher in development mode.

```bash
pnpm install --frozen-lockfile
pnpm run launcher:dev
```

Run `pnpm run check` and `pnpm test` before packaging. Run each command on its corresponding OS. Paths below are relative to `src-tauri/target/release/`.

| Command | Output |
| --- | --- |
| `pnpm run launcher:pack:mac` | `bundle/macos/OpenCodex.app` |
| `pnpm run launcher:dist:mac` | Ad-hoc signed app in `bundle/macos/` and native DMG in `bundle/dmg/` |
| `pnpm run launcher:pack:win` | Executable at `opencodex.exe` |
| `pnpm run launcher:dist:win` | NSIS installer in `bundle/nsis/` |

For a specific Mac architecture, run `pnpm run launcher:dist:mac:arm64` or `pnpm run launcher:dist:mac:x64`. Use `pnpm run launcher:dist:mac:all` to build both DMGs in sequence. Install the corresponding Rust targets with `rustup target add aarch64-apple-darwin x86_64-apple-darwin`. Each DMG goes to `src-tauri/target/<rust-target>/release/bundle/dmg/`.

The macOS distribution commands skip Finder window customization. The existing `pnpm run pack` and `pnpm run build` commands still produce an app on macOS and an NSIS installer on Windows.

## FAQ

### Why is my chat history empty the first time I open it?

The initial load can take longer over a remote connection. Check that the launcher shows the instance as connected, then refresh the page or reopen the chat.

### Why am I asked for another password?

Enter the OpenCodex web access password for the instance you opened. Once authenticated, the browser uses the Codex account already signed in to that instance. Each instance can use a different Codex account.

### Why won't the page open after startup?

Check the service on the machine running OpenCodex. Replace the example port with the web port shown on the instance card:

```bash
curl http://127.0.0.1:19448/oc/health
```

A response of `{"ready":true}` means the gateway is connected to the instance. If the launcher reports that the port is in use, check whether a command-line service is already running for the same instance. You can also stop the instance and change its web port.

## Acknowledgments

Thanks to the [LinuxDo](https://linux.do/) community for its support.

Some of our UI designs were inspired by [agy-powertools](https://github.com/WhiteBr1ck/agy-powertools).
