# Linux 桌面端接入（实验性）

启动器通过当前用户的 `/proc` 识别 ChatGPT 或 Codex 桌面主进程。启动器会查找以下安装位置，也可以在实例设置中指定实际可执行文件。请指定实际二进制文件的绝对路径，不要选择启动脚本或 CLI。文件名须为 `ChatGPT` 或 `Codex`，同目录下须有 `resources/app.asar`。

- `/usr/lib/chatgpt/ChatGPT`
- `/usr/lib/codex/Codex`
- `/opt/ChatGPT/ChatGPT`
- `/opt/Codex/Codex`

多个默认实例同时运行时，请指定可执行文件或退出多余实例。升级后如果旧进程仍在运行，请先保存工作并退出旧进程，再重新连接。

## 在 Debian 13 上构建

准备 Rust、Node.js、pnpm 和 [Tauri Linux 构建依赖](https://v2.tauri.app/start/prerequisites/#linux)。在仓库根目录执行以下命令。使用 pnpm 11 时，如果提示构建脚本需要审批，可运行 `pnpm approve-builds` 并仅选择项目锁定的 esbuild。

```sh
pnpm install --frozen-lockfile
node scripts/build.mjs
cargo build --locked --manifest-path src-tauri/Cargo.toml
./src-tauri/target/debug/opencodex
```

## 连接默认实例

1. 在运行桌面端的同一用户和图形会话中打开启动器，选择默认实例，先使用本地模式并设置网页访问密码。
2. 点击启动或连接。如果桌面端没有调试端口，保存工作后再确认重启。启动器只向回环地址绑定 CDP。不要把调试端口转发给其他设备。
3. 通过启动器提供的网页地址登录。确认能看到原有会话，再让桌面端打开一个公开测试页，核对网页控制是否工作。不同桌面版本的 CDP 目标、IPC 和浏览器工具可能不同。进程识别成功并不代表所有能力都可用。
4. 远程访问时，通过受控的 VPN 或 SSH 隧道访问带密码的网页端。不要直接暴露到公网。

启动器的 `--headless` 模式仍需要已经启用 CDP 的桌面实例。使用 GNOME 时，如果关闭窗口后看不到托盘图标，重新运行启动器可显示现有窗口。

## 验证

构建网页资源后运行以下命令。最后一项需要已运行的默认桌面实例，仅检查进程，不会重启应用。

```sh
node --test test/*.test.mjs
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo test --locked --manifest-path src-tauri/Cargo.toml detects_running_desktop -- --ignored --nocapture
```
