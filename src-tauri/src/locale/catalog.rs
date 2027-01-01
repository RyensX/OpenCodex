// Rust 界面和诊断使用分层英文 ID，译文集中在对应条目。
pub(super) fn lookup(id: &str) -> Option<[&'static str; 2]> {
    Some(match id {
        "launcher.tray.show" => ["显示主窗口", "Show main window"],
        "launcher.tray.instances" => ["实例管理", "Manage instances"],
        "launcher.tray.start" => ["启动", "Start"],
        "launcher.tray.stop" => ["停止", "Stop"],
        "launcher.tray.disconnect" => ["断开", "Disconnect"],
        "launcher.tray.quit" => ["退出 OpenCodex", "Quit OpenCodex"],
        "launcher.update.notification" => [
            "新版本 v{version} 已发布，可在「设置」的「关于」中查看。",
            "Version v{version} is available. See Settings → About for details.",
        ],
        "attachment.errors.cdpAddressMissing" => [
            "CDP 地址缺失",
            "The CDP address is missing",
        ],
        "attachment.errors.cdpDisabled" => [
            "实例未开启 CDP，请点击开启远程访问并确认重启",
            "Restart the instance from the launcher to enable remote access",
        ],
        "attachment.errors.hostChanged" => [
            "宿主连接已更新",
            "The host connection changed",
        ],
        "attachment.errors.hostDisconnected" => [
            "本机尚未连接",
            "The local Codex instance is not connected",
        ],
        "attachment.errors.instanceNotRunning" => [
            "实例尚未运行，请点击启动实例",
            "Start the instance in the launcher",
        ],
        "attachment.errors.ipcDiscoveryFailed" => [
            "本机 IPC 能力发现失败",
            "Could not detect the desktop IPC interface",
        ],
        "attachment.errors.ipcUnavailable" => [
            "IPC 对象不可用",
            "The IPC interface is unavailable",
        ],
        "attachment.errors.preloadMissing" => [
            "未发现本机 preload",
            "Could not find the desktop preload",
        ],
        "attachment.errors.rendererNotReady" => [
            "本机主世界未就绪",
            "The desktop renderer is not ready",
        ],
        "attachment.errors.windowInUse" => [
            "已有 OpenCodex 持有此窗口，请先断开",
            "This window is already connected to OpenCodex. Disconnect it first.",
        ],
        "attachment.errors.clientNotReady" => [
            "客户端持续未就绪：{detail}",
            "Client still not ready: {detail}",
        ],
        "attachment.status.waitingForClient" => ["等待客户端就绪", "Waiting for client readiness"],
        "attachment.errors.windowMissing" => [
            "实例没有正常窗口",
            "The instance has no available window",
        ],
        "attachment.status.connected" => [
            "已附着本机窗口",
            "Connected to the local window",
        ],
        "attachment.status.connecting" => [
            "正在连接本机实例",
            "Connecting to the local instance",
        ],
        "attachment.status.disconnected" => [
            "未连接",
            "Disconnected",
        ],
        "attachment.status.fixture" => [
            "模拟宿主",
            "Test host",
        ],
        "cdp.errors.closed" => [
            "CDP 已关闭",
            "CDP is closed",
        ],
        "cdp.errors.disconnected" => [
            "CDP 已断开",
            "CDP disconnected",
        ],
        "cdp.errors.requestTimeout" => [
            "CDP 请求超时",
            "The CDP request timed out",
        ],
        "config.errors.instanceRequiresOwnDirectory" => [
            "自定义实例必须使用独立配置目录",
            "A custom instance needs its own configuration directory",
        ],
        "config.errors.invalidClassification" => [
            "分类设置无效",
            "Invalid classification settings",
        ],
        "config.errors.invalidClassificationEffort" => [
            "分类强度无效",
            "Invalid classification reasoning effort",
        ],
        "config.errors.invalidClassifierModel" => [
            "分类模型无效",
            "Invalid classification model",
        ],
        "config.errors.invalidDefaultInstance" => [
            "日常实例配置无效",
            "Invalid default instance configuration",
        ],
        "config.errors.invalidEnhancement" => [
            "增强开关无效",
            "Invalid enhancement setting",
        ],
        "config.errors.invalidInstanceFields" => [
            "实例名称、标识或端口重复/无效",
            "The instance name, ID, or port is invalid or duplicated",
        ],
        "config.errors.invalidInstances" => [
            "实例配置无效",
            "Invalid instance configuration",
        ],
        "config.errors.instancePasswordTooShort" => [
            "实例密码至少需要 6 个字符",
            "The instance password must be at least 6 characters long",
        ],
        "config.errors.invalidPasswordLength" => [
            "访问密码需要 12–256 个字符",
            "The access password must be 12–256 characters long",
        ],
        "config.errors.invalidRoutingTier" => [
            "调度档位无效",
            "Invalid routing tier",
        ],
        "config.errors.noAvailablePort" => [
            "无可用端口",
            "No ports available",
        ],
        "gateway.auth.errors.invalidPassword" => [
            "访问密码不正确",
            "Incorrect access password",
        ],
        "gateway.auth.errors.sessionExpired" => [
            "访问认证已失效",
            "Your web access session expired",
        ],
        "gateway.auth.errors.signInRequired" => [
            "请先认证",
            "Sign in to OpenCodex first",
        ],
        "gateway.auth.errors.tooManyAttempts" => [
            "尝试次数过多，请稍后重试",
            "Too many attempts. Try again later.",
        ],
        "gateway.auth.page.connect" => [
            "连接",
            "Connect",
        ],
        "gateway.auth.page.footnote" => [
            "访问密码可在启动器的实例设置中修改。",
            "Change the access password in the launcher's instance settings.",
        ],
        "gateway.auth.page.password" => [
            "访问密码",
            "Access password",
        ],
        "gateway.auth.page.passwordPrompt" => [
            "请输入访问密码",
            "Enter the access password",
        ],
        "gateway.auth.page.signInFailed" => [
            "认证失败，请重试",
            "Sign-in failed. Try again.",
        ],
        "gateway.auth.page.signingIn" => [
            "正在认证…",
            "Signing in…",
        ],
        "gateway.auth.page.title" => [
            "访问认证",
            "Web access",
        ],
        "gateway.files.errors.absolutePathRequired" => [
            "请输入绝对路径",
            "Enter an absolute path",
        ],
        "gateway.files.errors.downloadExpired" => [
            "下载链接已失效",
            "The download link expired",
        ],
        "gateway.files.errors.hostFileRequired" => [
            "仅支持本机文件下载",
            "Only files on the host computer can be downloaded",
        ],
        "gateway.files.errors.invalidName" => [
            "文件名无效",
            "Invalid file name",
        ],
        "gateway.files.errors.invalidPath" => [
            "路径无效",
            "Invalid path",
        ],
        "gateway.files.errors.notAFile" => [
            "目标不是文件",
            "The target is not a file",
        ],
        "gateway.files.errors.pathRequired" => [
            "缺少宿主路径",
            "The host path is missing",
        ],
        "gateway.files.errors.typeMismatch" => [
            "文件类型不匹配",
            "The file type does not match",
        ],
        "gateway.files.errors.unknownAction" => [
            "未知文件操作",
            "Unknown file action",
        ],
        "gateway.http.errors.invalidSyncRequest" => [
            "同步调用格式无效",
            "Invalid synchronous request format",
        ],
        "gateway.http.errors.originMismatch" => [
            "来源不匹配",
            "Request origin does not match",
        ],
        "gateway.http.errors.unsupportedRequest" => [
            "不支持的请求",
            "Unsupported request",
        ],
        "gateway.resources.errors.dataMissing" => [
            "资源数据缺失",
            "Resource data is missing",
        ],
        "gateway.resources.errors.invalidPath" => [
            "资源路径无效",
            "Invalid resource path",
        ],
        "gateway.resources.errors.readInterrupted" => [
            "资源读取已中断",
            "Reading the resource was interrupted",
        ],
        "gateway.resources.errors.statusMissing" => [
            "资源状态缺失",
            "Resource status is missing",
        ],
        "gateway.sessions.errors.activeConnectionRequired" => [
            "需要活动网页连接",
            "An active web connection is required",
        ],
        "gateway.sessions.errors.clientIdMissing" => [
            "网页身份缺失",
            "The web client ID is missing",
        ],
        "gateway.sessions.errors.clientIdUnavailable" => [
            "网页身份不可用",
            "The web connection ID is unavailable",
        ],
        "gateway.sessions.errors.closed" => [
            "连接已关闭",
            "The connection is closed",
        ],
        "gateway.sessions.errors.identityEnded" => [
            "网页连接身份已结束",
            "The web connection has ended",
        ],
        "gateway.sessions.errors.identityUnavailable" => [
            "网页连接身份不可用",
            "The web connection ID is unavailable",
        ],
        "gateway.sessions.errors.invalidClientId" => [
            "网页身份无效",
            "Invalid web client ID",
        ],
        "gateway.sessions.errors.invalidResumeSequence" => [
            "恢复序号无效",
            "Invalid reconnect sequence",
        ],
        "gateway.sessions.errors.ownerMismatch" => [
            "网页连接归属不匹配",
            "The web connection belongs to a different session",
        ],
        "gateway.sessions.errors.reconnectRequired" => [
            "网页会话需要重建",
            "The web session needs to reconnect",
        ],
        "gateway.startup.failed" => [
            "启动网关失败",
            "Could not start the gateway",
        ],
        "gateway.wait.page.title" => [
            "正在连接",
            "Connecting",
        ],
        "launcher.actions.errors.unknownAction" => [
            "未知操作",
            "Unknown action",
        ],
        "launcher.instances.defaultName" => [
            "默认",
            "Default",
        ],
        "launcher.instances.errors.addressChanged" => [
            "实例地址已变化，请刷新后重试",
            "The instance address changed. Refresh and try again.",
        ],
        "launcher.instances.errors.cannotRemoveDefault" => [
            "本机日常实例需要保留",
            "The default instance must be kept",
        ],
        "launcher.instances.errors.deleteDataFailed" => [
            "删除 {path} 失败：{detail}，实例记录已保留",
            "Could not delete {path}: {detail}. The instance record was kept.",
        ],
        "launcher.instances.errors.idRequired" => [
            "请指定实例",
            "Select an instance",
        ],
        "launcher.instances.errors.notFound" => [
            "实例不存在",
            "Instance not found",
        ],
        "launcher.instances.errors.notRunning" => [
            "实例未运行",
            "The instance is not running",
        ],
        "launcher.instances.errors.quitBeforeDeletingData" => [
            "对应 Codex 仍在运行，请先退出后再删除数据",
            "Quit the running Codex instance before deleting its data",
        ],
        "launcher.instances.errors.restartSeparator" => [
            "；",
            "; ",
        ],
        "launcher.instances.errors.stopBeforeEditing" => [
            "请先停止或断开实例，再编辑配置",
            "Stop or disconnect the instance before editing it",
        ],
        "launcher.instances.errors.stopBeforeRemoving" => [
            "请先停止实例，再移除配置",
            "Stop the instance before removing it",
        ],
        "launcher.instances.errors.unsafeDataDirectory" => [
            "实例数据目录不是预期的独立目录，已取消删除",
            "Deletion was cancelled because the instance data directory is not the expected dedicated directory",
        ],
        "launcher.instances.errors.webServiceStopped" => [
            "请先启动此实例的网页服务",
            "Start the web service for this instance first",
        ],
        "launcher.instances.newName" => [
            "新实例",
            "New instance",
        ],
        "launcher.instances.restart.confirmation" => [
            "需要重启“{name}”才能开启远程访问。\n正在执行的任务可能中断，请先保存工作。\n账号、配置和已保存的会话会保留。",
            "Restart “{name}” to enable remote access.\nSave your work first. Running tasks may be interrupted.\nThe account, settings, and saved chats are kept.",
        ],
        "launcher.instances.restartAndConnect" => [
            "重启并连接",
            "Restart and connect",
        ],
        "launcher.instances.stop.confirmation" => [
            "停止“{name}”会断开该实例的所有连接会话，并关闭对应的本地 Codex。\n正在执行的任务可能中断，未发送内容可能丢失，请先保存。\n账号、配置和已保存的会话会保留。",
            "Stopping “{name}” disconnects its web sessions and closes the local Codex app.\nSave your work first. Running tasks may be interrupted and unsent input may be lost.\nThe account, settings, and saved chats are kept.",
        ],
        "launcher.instances.stop.title" => [
            "停止实例",
            "Stop instance",
        ],
        "launcher.logs.attachmentFailed" => [
            "{name}：{detail}",
            "{name}: {detail}",
        ],
        "launcher.logs.export" => [
            "导出日志",
            "Export logs",
        ],
        "launcher.logs.fileName" => [
            "OpenCodex-运行日志.txt",
            "OpenCodex-logs.txt",
        ],
        "launcher.logs.fileType" => [
            "文本日志",
            "Text logs",
        ],
        "launcher.logs.rulesCopied" => [
            "已将本机全局规则复制到“{name}”",
            "Copied local global rules to “{name}”",
        ],
        "launcher.logs.webServiceStarted" => [
            "{name} 的网页服务已启动",
            "Web service started for {name}",
        ],
        "launcher.logs.webServiceStopped" => [
            "实例 {id} 的网页服务已停止",
            "Web service stopped for instance {id}",
        ],
        "launcher.rules.confirmation.existing" => [
            "目标文件已存在，继续将覆盖该实例现有规则。\n",
            "The rules file already exists. Continuing will replace it.\n",
        ],
        "launcher.rules.confirmation.locations" => [
            "\n\n来源：{source}\n目标：{target}",
            "\n\nSource: {source}\nDestination: {target}",
        ],
        "launcher.rules.confirmation.oneTimeCopy" => [
            "此操作为一次性复制，后续修改不会自动同步。",
            "This is a one-time copy. Later changes will not sync.",
        ],
        "launcher.rules.confirmation.override" => [
            "\n\n该实例存在 AGENTS.override.md，其优先级高于 AGENTS.md，复制后仍会优先使用覆盖规则。",
            "\n\nThis instance has an AGENTS.override.md file. It takes precedence over the copied AGENTS.md.",
        ],
        "launcher.rules.confirmation.target" => [
            "将本机全局规则复制到“{name}”。\n",
            "Copy the local global rules to “{name}”.\n",
        ],
        "launcher.rules.copy" => [
            "复制规则",
            "Copy rules",
        ],
        "launcher.rules.errors.confirmReplace" => [
            "目标规则文件已出现，请重新操作并确认覆盖",
            "The target rules file appeared. Try again and confirm that it can be replaced.",
        ],
        "launcher.rules.errors.customInstancesOnly" => [
            "仅自定义实例支持复用规则",
            "Rules can be copied to custom instances",
        ],
        "launcher.rules.errors.readSource" => [
            "无法读取本机全局规则 {path}：{detail}",
            "Could not read the local global rules at {path}: {detail}",
        ],
        "launcher.rules.errors.stopBeforeCopying" => [
            "请先停止实例，再复用规则",
            "Stop the instance before copying rules",
        ],
        "launcher.rules.replace" => [
            "覆盖并复制",
            "Replace and copy",
        ],
        "launcher.rules.title" => [
            "复用规则",
            "Copy rules",
        ],
        "launcher.sessions.errors.selectionRequired" => [
            "请选择连接",
            "Select a connection",
        ],
        "launcher.settings.errors.unsupportedLanguage" => [
            "不支持的界面语言",
            "Unsupported display language",
        ],
        "launcher.startup.configReadFailed" => [
            "读取配置失败",
            "Could not load the configuration",
        ],
        "launcher.startup.homeMissing" => [
            "无法定位用户目录",
            "Could not locate the home directory",
        ],
        "launcher.startup.tauriFailed" => [
            "启动 Tauri 失败",
            "Could not start Tauri",
        ],
        "process.errors.cdpPortInUse" => [
            "实例 CDP 端口已被占用",
            "The instance CDP port is already in use",
        ],
        "process.errors.codexNotFound" => [
            "未找到本机 Codex",
            "Could not find a local Codex installation",
        ],
        "process.errors.executableMissing" => [
            "可执行文件不存在",
            "Executable not found",
        ],
        "process.errors.instanceAlreadyRunning" => [
            "实例已运行，请先连接或确认重启",
            "The instance is already running. Connect or confirm a restart.",
        ],
        "process.errors.instanceStillRunning" => [
            "实例尚未退出",
            "The instance has not exited",
        ],
        "process.errors.pidStillRunning" => [
            "客户端进程 {pid} 仍在运行。请先保存工作，从客户端菜单或系统托盘选择“退出”，等按钮变为“启动”后重试。",
            "Client process {pid} is still running. Save your work, quit from the app menu or system tray, then click Start.",
        ],
        "process.linux.errors.incompleteSnapshot" => [
            "无法确认 Linux 桌面进程状态，请检查权限或退出升级前的客户端后重试",
            "Cannot determine the Linux desktop process state. Check permissions or quit the previous client after an update and retry.",
        ],
        "process.errors.processChanged" => [
            "实例进程发生变化",
            "The instance process changed",
        ],
        "process.errors.quitFailed" => [
            "实例未能正常退出，请从客户端退出后重试",
            "The instance did not quit. Quit it from the app and try again.",
        ],
        "process.errors.reconfirmProcess" => [
            "实例进程发生变化，请重新确认",
            "The instance process changed. Confirm the action again.",
        ],
        "process.errors.reopenedWithoutCdp" => [
            "客户端已由新进程重新打开，但尚未开启 CDP。请从客户端菜单或系统托盘退出后，再点击启动。",
            "The client reopened in a new process without CDP. Quit it from the app menu or system tray, then click Start.",
        ],
        "process.errors.restartPortInUse" => [
            "CDP 端口已占用，本机保持运行",
            "The CDP port is in use. The local instance is still running.",
        ],
        "process.errors.unsupportedPlatform" => [
            "当前平台不支持本机进程管理",
            "Local process management is unavailable on this platform",
        ],
        "process.windows.errors.argumentsUnavailable" => [
            "无法读取 Codex 启动参数，请以相同用户权限运行启动器和 Codex",
            "Could not read the Codex launch arguments. Run the launcher and Codex as the same user.",
        ],
        "process.windows.errors.candidatePathUnknown" => [
            "无法确认候选进程的完整程序路径，请检查 Windows 权限",
            "Could not read the candidate process's full path. Check Windows permissions.",
        ],
        "process.windows.errors.candidateSessionUnknown" => [
            "无法确认候选进程所属的 Windows 会话",
            "Could not identify the candidate process's Windows session",
        ],
        "process.windows.errors.creationTimeMissing" => [
            "缺少目标进程的创建时间",
            "The target process has no creation timestamp",
        ],
        "process.windows.errors.currentSessionUnknown" => [
            "无法识别当前 Windows 会话",
            "Could not identify the current Windows session",
        ],
        "process.windows.errors.executableNotFound" => [
            "未找到 Codex 桌面程序，请在实例设置中指定可执行文件",
            "Could not find the Codex desktop app. Set its executable in instance settings.",
        ],
        "process.windows.errors.invalidExecutablePath" => [
            "无效的程序路径",
            "Invalid executable path",
        ],
        "process.windows.errors.multipleInstallations" => [
            "检测到多个客户端安装，请在实例设置中指定可执行文件",
            "Multiple client installations found. Set the executable in instance settings.",
        ],
        "process.errors.multipleMatchingProcesses" => [
            "找到多个匹配的 Codex 进程，请在实例设置中指定可执行文件，或先退出多余的实例",
            "Multiple Codex processes match. Set the executable in instance settings or quit the extra instances.",
        ],
        "process.windows.errors.processListFailed" => [
            "无法刷新 Windows 进程列表，请重试",
            "Could not refresh the Windows process list. Try again.",
        ],
        "process.windows.errors.quitClient" => [
            "Windows 无法正常退出客户端（PID {pid}）：{detail}",
            "Windows could not quit the client (PID {pid}): {detail}",
        ],
        "process.windows.errors.readImagePath" => [
            "读取 Windows 进程 {pid} 映像路径失败：{detail}",
            "Could not read the executable path for Windows process {pid}: {detail}",
        ],
        "process.windows.errors.relativePathUnknown" => [
            "无法确认相对路径对应的实例，请检查启动参数",
            "Could not identify the instance for the relative path. Check the launch arguments.",
        ],
        "process.windows.errors.selectInstalledClient" => [
            "请选择桌面安装目录中的 Codex.exe 或 ChatGPT.exe（同目录应有 resources 文件夹）",
            "Select Codex.exe or ChatGPT.exe from the installation directory with its resources folder.",
        ],
        "process.windows.errors.systemDirectoryMissing" => [
            "缺少 Windows 系统目录",
            "The Windows system directory is missing",
        ],
        "process.windows.errors.unrecognizedClient" => [
            "所选路径指向无法识别的桌面程序",
            "The selected path is not a recognized desktop client",
        ],
        "process.windows.errors.verifyInstancePath" => [
            "无法核对实例路径，请检查 Windows 权限：{detail}",
            "Could not verify the instance path. Check Windows permissions: {detail}",
        ],
        _ => return crate::enhancements::token_usage::i18n::lookup(id),
    })
}
