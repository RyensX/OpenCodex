# OpenCodex

**中文** | [English](../README.md)

OpenCodex 是一个 Codex(ChatGPT)增强插件，它可以让你直接**通过web访问**Codex，
同时还提供许多**增强功能**提高使用体验，让你可以愉快地随时随地AI Coding。

![OpenCodex 功能概览](images/features-zh.png)
<p align="center">
  <a href="https://github.com/RyensX/OpenCodex/releases/latest"><img src="https://img.shields.io/github/v/release/RyensX/OpenCodex?label=Release&amp;color=2563eb" alt="Release"></a>
  <a href="https://github.com/RyensX/OpenCodex/actions/workflows/build-release.yml"><img src="https://img.shields.io/github/actions/workflow/status/RyensX/OpenCodex/build-release.yml?branch=main&amp;label=Build" alt="Build"></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-green" alt="License"></a>
  <a href="https://github.com/RyensX/OpenCodex/releases"><img src="https://img.shields.io/github/downloads/RyensX/OpenCodex/total?label=Downloads&amp;color=10a37f" alt="Downloads"></a>
  <a href="#环境要求"><img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS-475569" alt="Platform"></a>
  <a href="https://qun.qq.com/universal-share/share?ac=1&amp;authKey=QtAZrniyNmB93U%2F%2FoFVgGy8San0LFB5qSoGeTY7ACyPcjIMh2b5xMHxdBYIxCby3&amp;busi_data=eyJncm91cENvZGUiOiIxMTMwMTg1ODk0IiwidG9rZW4iOiJOVE1nYzlhYU5iZ0s3ZE5jMnYzaUNqQ1pwNUZCSFhteVhRL3ZrY0dDZ1JibGRZTGZTS1E0aDhnSkw0b09hSTkyIiwidWluIjoiMjMxODM5NTU3MCJ9&amp;data=ONwUdE3Bjk9sz1uT72L1ZbtmwOFpp07lad5PlE7-CiENWj-i_3WUnDKDmCy372RQAf8w5Pg3a5kY_59VyluoBw&amp;svctype=4&amp;tempid=h5_group_info"><img src="https://img.shields.io/badge/%E8%AE%A8%E8%AE%BA%E7%BE%A4%E7%BB%84-12B7F5?logo=qq&amp;logoColor=white" alt="讨论群组"></a>
</p>

---
天塌了😭刚准备开源，谁知道一觉醒来 ChatGPT App 就对 Codex 做了支持。

但对比官方还是有一些使用场景上的优势：

1. 无需魔法上网。
2. 无需外区Google Play/苹果账号，且支持三方API登录的远程使用
3. 支持 Codex 的完整功能，例如文件树、终端、审查等，便于随时随地 AI Coding。
4. 自由搭配内网穿透/公网，无需经过官方中继服务器，速度快且数据易于保护隐私数据。

---

## 特性

- 通过浏览器访问目标机器上的 Codex，无需客户端，支持手机、平板、电脑等任意设备。
- 多实例支持，支持同时运行很多个不同Codex实例并且登录不同账号。
- 复用本机 Codex 窗口，本机和网页可以同时打开同一个会话。
- 支持本机访问、局域网访问和配合 Tailscale / ZeroTier / VPN 的远程局域网访问。
- 提供桌面启动器，可视化配置监听地址、实例端口和网页访问密码。多个实例可以同时运行，分别管理账号、配置和连接会话。

## 内置增强功能

OpenCodex带有一些增强Codex体验的增强功能，可以看看有没有你想要的。

增强功能会**同时作用**于本地Codex和Web Codex，现在两者可以**同时使用**、**实时同步**。

| 功能 | 何时生效 | 作用 |
| --- | --- | --- |
| 智能调度 | 在模型列表选择 **Auto** 后发送消息 | 根据任务选择模型和推理强度。可自定义任务档位、分类方式，以及是否显示实际调度结果。 |
| Token统计 | 助手回复时 | 在每轮回复下方显示输入和输出 Token 数、缓存命中率及 API 估算费用等信息。 |
| 上下文信息详情 | 将鼠标悬停在输入框旁的上下文图标上或点击该图标时 | 查看上下文占用、各类别用量和缓存统计。 |
| 额度显示优化 | 侧栏显示额度圆环时 | 在圆环中央显示最低剩余额度百分比。 |
| 自动重置 | 每 30 分钟检查运行中的实例 | 在重置卡快要过期时自动使用，防止浪费。 |
| Markdown 显示增强 | 查看助手回复时 | 兼容中文粗体标记、加深粗体笔画。 |
| 项目最近活动排序 | 查看侧栏项目列表时 | 按项目内会话的最近活动时间排列项目，最近使用的项目排在前面。 |
| 项目快捷操作 | 在项目菜单中选择“打开项目文件夹”时 | 桌面端打开项目文件夹，网页端复制项目路径。 |
| 复制兼容 | 通过局域网 HTTP 等非安全环境访问网页版 Codex 时 | 支持将文本复制到剪贴板。 |
| 本地文件链接下载 | 在网页端右键点击聊天中的本地文件链接时 | 可将运行 Codex 的电脑上的文件下载到当前设备。 |
| 界面优化 | Codex界面相关 | 在活动视图旁添加定位当前会话的按钮、联想出现时始终显示 Tab 提示，点击或轻触提示即可采纳联想。 |
| 移动端优化 | 使用移动设备时 | 减少软键盘遮挡，选择会话后自动收起侧栏，长按链接打开右键菜单。 |
| iOS 视口兼容 | 在 iOS 浏览器中使用时 | 适配浏览器可视高度的变化和屏幕底部安全区域。 |
| 子智能体增强 | 查看子智能体列表或详情时 | 在列表中的子智能体名称和详情页标题旁显示上下文用量环，悬停可查看用量详情。 |
| 交互式 UI（实验性） | 主动请求或自动触发时 | 基于官方 Interactive UI 在 Codex 对话中生成交互内容，切换总开关后需刷新网页，触发档位仅对新会话生效。 |

## 环境要求

- 运行桌面启动器：本机已安装 Codex Desktop 或包含 Codex 的 ChatGPT Desktop，支持 macOS 和 Windows。另提供 [Linux 实验性支持](Linux.md)，需要桌面端提供兼容的 CDP 接口。
- 从源码开发：需要 Node.js、pnpm、Rust 及 Tauri 2 的平台构建环境。使用打包好的应用无需安装 Node.js 或 pnpm。

## 如何使用

### 桌面启动器

| 下载渠道| 说明 |
| --- | --- |
| [Release](https://github.com/RyensX/OpenCodex/releases) | 稳定正式版 |
| [Actions](https://github.com/RyensX/OpenCodex/actions)| 自动构建测试版（下载 Artifacts 需要登录 GitHub） |

如果 macOS 在首次启动时阻止打开 OpenCodex，请参阅 [macOS 首次启动授权指南](macos-installation.zh.md)。

1. 打开启动器，选择 **Default** 复用本机账号、配置和会话。想使用另一个账号时，点击“添加实例”，启动器会为它分配独立的数据目录和端口。
2. 在实例卡片中点击“启动”或“连接”。如果本机 Codex 已运行且需要重启以开启 CDP 调试，启动器会先请求确认。
3. 在实例设置中配置网页访问密码，选择“本地”或“局域网”，点击“打开网页”。手机访问时，直接在浏览器输入卡片显示的局域网地址。
4. 点击实例卡片的“连接会话”可以查看并移除连接。网页菜单中的“退出认证”只退出该实例的网页访问会话，本机 Codex 账号保持登录。

### 命令行启动

如果只是临时调试，也可以通过命令行启动网页服务。先用启动器配置实例，确保对应 Codex 桌面实例已开启 CDP，并释放该实例的网页端口。源码构建后，在仓库根目录运行：

```bash
./src-tauri/target/release/opencodex --headless --instance default
```

本机实例 **Default** 的 ID 是 `default`。省略 `--instance` 时会自动选择它。自定义实例使用配置文件 `instances.json` 中的实例 ID，监听地址和端口沿用启动器配置。

## 远程访问

在需要远程访问的实例上切换局域网模式，
然后可以使用 Tailscale、ZeroTier、Cloudflare Tunnel 或企业自建 VPN等方式建立虚拟局域网，
这时候就可以用地址访问。

建议为每个实例设置独立的访问密码，优先通过受控网络访问。
> 公网也可以，但是不建议这么做，不安全。

## 常用环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `OPENCODEX_HOME` | `~/.opencodex` | 启动器和命令行共用的数据目录。`instances.json` 保存实例配置，自定义实例的用户数据和 Codex 配置分别存放在 `instances/<id>/profile` 和 `instances/<id>/home`。 |

## 调试&构建

安装依赖并启动本地调试。

```bash
pnpm install --frozen-lockfile
pnpm run launcher:dev
```

打包前可执行 `pnpm run check` 和 `pnpm test`。请在对应系统上运行以下命令，产物路径相对于 `src-tauri/target/release/`。

| 命令 | 产物 |
| --- | --- |
| `pnpm run launcher:pack:mac` | `bundle/macos/OpenCodex.app` |
| `pnpm run launcher:dist:mac` | 临时签名的应用和当前架构的 DMG，安装包位于 `bundle/dmg/` |
| `pnpm run launcher:pack:win` | 可执行文件 `opencodex.exe` |
| `pnpm run launcher:dist:win` | `bundle/nsis/` 下的 NSIS 安装包 |

在 Mac 上可用 `pnpm run launcher:dist:mac:arm64` 或 `pnpm run launcher:dist:mac:x64` 指定架构。执行 `pnpm run launcher:dist:mac:all` 会依次生成两份独立的 DMG。可用 `rustup target add aarch64-apple-darwin x86_64-apple-darwin` 安装对应的 Rust 编译目标。安装包分别位于 `src-tauri/target/<rust-target>/release/bundle/dmg/`。

macOS 的 dist 命令会跳过 Finder 窗口布局设置。原有的 `pnpm run pack` 和 `pnpm run build` 在 macOS 上仍生成应用，在 Windows 上仍生成 NSIS 安装包。

## 常见问题

### 第一次打开会话历史为空

第一次加载可能较慢，也会受到远程局域网网速影响。确认启动器显示实例已连接，再刷新或重新进入会话。

### 为什么又要输入密码？

网页认证使用当前实例的 OpenCodex 访问密码。通过认证后，网页操作的是该实例已登录的 Codex；不同实例可以使用不同的 Codex 账号。

### 启动后打不开页面

可以先确认服务是否正常。将下面的端口替换为实例卡片显示的网页端口：

```bash
curl http://127.0.0.1:19448/oc/health
```

返回 `{"ready":true}` 表示网关已接入实例。若启动器提示端口被占用，检查是否已为同一实例启动命令行服务，或在实例停止时为它修改网页端口。

## 鸣谢

[LinuxDo](https://linux.do/) 感谢社区支持

[agy-powertools](https://github.com/WhiteBr1ck/agy-powertools) 参考一些优秀的UI设计
