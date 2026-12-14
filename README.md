# OpenCodex

[中文](docs/README_ZN.md) | **English**

OpenCodex is an enhancement plugin for Codex (ChatGPT) that allows you to access and operate Codex on a target machine directly through a web browser—whether from your phone, tablet, or another computer. It also offers a variety of additional plugins, enabling a seamless and enjoyable AI-powered coding experience, anytime and anywhere.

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
- Use OpenCodex on mobile with a layout optimized for smaller screens.

## Requirements

- **To run the launcher**, install Codex Desktop or a version of ChatGPT Desktop that includes Codex on macOS or Windows.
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

## Built-in enhancements

You can enable the built-in enhancements you want to use in Codex.

You can enable these features individually in the launcher.

| Feature | When it applies | What it does |
| --- | --- | --- |
| Smart routing | When you select **Auto** in the model list and send a message | Chooses a model and reasoning effort for the task. You can configure task tiers, the classification method, and whether to show the actual routing decision. |
| Token usage | When Codex reports usage | Shows input and output token counts, the cache hit rate, and estimated API cost below each reply. |
| Context details | When you hover over or click the context indicator beside the input box | Shows context usage, a breakdown by category, and cache statistics. |
| Quota indicator | When the sidebar shows the quota ring | Displays the lowest remaining quota percentage in the center of the ring. |
| Auto reset | Every 30 minutes across running instances | Uses one available credit per check, earliest expiry first. The cutoff is 5 minutes after the next scheduled check. Retries and extra checks use the same cutoff. |
| Markdown display | When viewing assistant replies | Renders bold markup in Chinese text and makes bold text easier to see. |
| Sort projects by recent activity | When viewing the sidebar project list | Orders projects by their most recent chat activity, with the most recently used project first. |
| Download linked local files | When you right-click a local file link in a chat in the browser | Lets you download the file from the computer running Codex to your current device. |
| Interface improvements | When viewing the sidebar or a next-message suggestion | Adds a button beside Activity view to locate the current chat. Whenever Codex suggests a message, the Tab hint stays visible. Click or tap the hint to accept the suggestion. |
| Mobile optimization | When using a mobile device | Reduces overlap from the on-screen keyboard, closes the sidebar after you select a chat, and opens the context menu when you long-press a link. |
| iOS viewport support | When using a browser on iOS | Adapts to changes in the visible browser height and respects the bottom safe area. |

## Development and builds

Start the launcher in development mode:

```bash
pnpm install --frozen-lockfile
pnpm run dev
```

Run checks and tests, then package the app for the current platform:

```bash
pnpm run check
pnpm test
pnpm run pack
```

The macOS app is written to `src-tauri/target/release/bundle/macos/OpenCodex.app`. The Windows installer is written to `src-tauri/target/release/bundle/nsis/`.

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

## Community links

[LinuxDo](https://linux.do/)
