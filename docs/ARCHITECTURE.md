# 目录与文件职责

以下按当前实现列出主要源码、页面、构建与测试目录。每个文件右侧说明其职责。

### Rust 服务与桌面入口

```text
src-tauri/src/
├── main.rs                  桌面装配、运行模式选择与退出清理
├── commands.rs              Tauri 命令入口、参数接收与日志导出
├── headless.rs              命令行网关启动与关闭
├── app/
│   ├── mod.rs               应用共享状态、运行实例集合与日志
│   ├── actions.rs           串行操作协调、命令分发与系统动作
│   ├── instances.rs         实例连接、启动、停止与数据移除
│   ├── settings.rs          配置操作与网关重启、设置同步
│   ├── status.rs            进程、连接、版本与运行日志快照
│   ├── rules.rs             实例规则复制、确认与原子替换
│   └── tests.rs             多实例端口、认证、连接与运行时间测试
├── config.rs                配置模型、迁移、验证、保存与失败回滚
├── network.rs               访问地址格式化
├── error.rs                 公共字符串错误类型与转换
├── gateway/
│   ├── mod.rs               单实例网关装配、启停与设置广播
│   ├── http.rs              HTTP 路由、认证入口与资源响应
│   ├── connections.rs       网页身份、连接注册、认证查询与释放
│   ├── websocket.rs         WebSocket 消息调度、心跳与请求回复
│   ├── files.rs             文件上传、宿主路径解析与下载票据
│   ├── bootstrap.rs         浏览器运行时与 preload 脚本装配
│   ├── background.rs        宿主事件转发与过期资源清理
│   └── tests.rs             网关认证、文件、缓存及消息传输测试
├── attachment/
│   ├── mod.rs               宿主附着、续约、重连、卸载与资源读取
│   └── discovery.rs         上下文、IPC、preload 发现与桥接安装
├── cdp.rs                   CDP 连接、请求关联、上下文与脚本事件
├── process.rs               进程发现、实例匹配、版本查询与启停
├── process/
│   └── windows.rs           Windows 进程发现、路径识别与关闭实现
├── auth.rs                  密码认证、认证会话与登录次数管理
├── assets.rs                静态资源缓存、附着代次与缓存策略
└── encoding.rs              HTTP 压缩、表示校验与缓存协商
```

### 浏览器桥接与增强功能

四个标准入口负责装配、依赖注入和生命周期接入。业务模块按职责组织，详见[入口与模块职责](ENHANCEMENTS.md#入口与模块职责)。开关和国际化约定见[增强功能开发指南](ENHANCEMENTS.md)。普通增强功能使用 JavaScript 实现，由构建脚本自动发现。

```text
src/
├── browser/
│   ├── main.mjs             浏览器运行时装配与卸载
│   ├── session.mjs          WebSocket、请求关联与发送队列
│   ├── websocket-codec.mjs  网页消息压缩与限量解压
│   ├── ports.mjs            MessagePort 注册、顺序传输与释放
│   ├── app-host/
│   │   ├── connection.mjs   网页与桌面 RPC 会话连接及恢复
│   │   └── bindings.mjs     订阅注册、重建与释放
│   ├── ipc.mjs              Electron IPC 事件接口模拟
│   ├── messages.mjs         窗口动作、增强消息与同步 IPC 适配
│   ├── windows.mjs          浏览器文件选择、下载和窗口交互
│   ├── download-details.mjs 下载弹窗文件信息展示与大小、时间格式化
│   ├── recovery.mjs         路由恢复、断线提示与重连检查
│   ├── auth-menu.mjs        浏览器认证菜单
│   ├── compatibility.mjs    浏览器环境兼容适配
│   └── enhancements.mjs     增强运行时的兼容导出入口
├── bridge/
│   ├── graph.mjs            对象图编解码与端口引用转换
│   ├── app-version.js       只读提取官方运行时的应用版本
│   ├── renderer.mjs         本机隔离世界 IPC 桥接与网页资源隔离
│   ├── rpc.mjs              主世界 RPC 发现、会话与引用生命周期
│   ├── services.mjs         每个网页的窗口服务适配与插件事件订阅
│   └── entries/
│       ├── renderer.mjs     renderer 与编解码器的注入构建入口
│       └── rpc.mjs          主世界 RPC 桥的注入构建入口
└── enhancements/
    ├── runtime.mjs          公共入口、生命周期、消息分发与渲染调度
    ├── client.mjs           客户端插件装配与心跳调度
    ├── launcher.mjs         启动器共享服务装配与方法分发
    ├── web.mjs              网页专属插件装配
    ├── auto-reset/
    │   ├── client.mjs       客户端启停与依赖装配
    │   ├── launcher.mjs     启动器共享服务装配
    │   ├── controller.mjs   检查轮次、提交与取消
    │   ├── credits.mjs      重置卡服务适配
    │   ├── plan.mjs         调度、补查与重试
    │   └── deduplication.mjs  跨实例占用和成功记录
    ├── dot-typing/
    │   ├── client.mjs       桌面订阅入口
    │   ├── web.mjs          网页适配挂载与卸载
    │   ├── subscription.mjs 桌面消息缓存查找、补订与事件过滤
    │   ├── adapter.mjs      网页直连与桌面订阅切换
    │   └── manifest.mjs     Dot 房间订阅入口的网页补丁
    ├── release-tag/         公共版本提示与客户端、网页打开方式
    ├── local.mjs            本机消息接口发现、拦截与卸载恢复
    ├── shared/
    │   ├── link-press.mjs   移动端长按与下载菜单共享的事件标记
    │   ├── token-format.mjs  用量与上下文展示共用的计数格式
    │   ├── viewport-events.mjs  视口事件订阅与释放
    │   └── messages.mjs     循环引用及 RPC 包装消息的对象遍历
    ├── smart-routing/
    │   ├── index.mjs        智能调度管线与视图装配
    │   ├── client.mjs       桌面管理器与公共管线对接
    │   ├── managers.mjs     管理器能力发现与提交代理恢复
    │   ├── web.mjs          网页委托客户端选路
    │   ├── launcher.mjs     调度设置入口
    │   ├── settings.mjs     面板交互与提示词编辑
    │   ├── settings-models.mjs  模型目录和强度选项
    │   ├── pipeline.mjs     提交去重与协议处理顺序
    │   ├── selection.mjs    模型目录、选路和回退策略
    │   ├── turns.mjs        请求、客户端消息与轮次关联
    │   ├── logic.mjs        Auto 状态、任务分档与模型选路
    │   ├── classifier.mjs   模型分类请求、临时会话与超时处理
    │   ├── submissions.mjs  提交参数解析、改写与管理器代理
    │   ├── view.mjs         Auto 菜单协调与轮次调度标签
    │   └── model-menu.mjs   官方模型菜单的 Auto 选项适配
    ├── recent-projects/
    │   ├── index.mjs        项目排序装配与生命周期
    │   ├── client.mjs       提供桌面侧栏能力与项目顺序订阅
    │   ├── connection.mjs   目录订阅与启动快照补读
    │   ├── ordering.mjs     实时项目、聊天与排序偏好维护
    │   ├── snapshots.mjs    启动快照排序与传输结构适配
    │   ├── ranking.mjs      实时与快照评分函数、稳定排序
    │   └── paths.mjs        项目根路径匹配
    ├── local-file-download/
    │   ├── web.mjs          网页下载入口装配
    │   ├── integration.mjs  菜单接入与卸载
    │   ├── capture.mjs      触发事件和文件绑定
    │   ├── paths.mjs        聊天文件引用定位、主机判断与路径解析
    │   └── menu.mjs         原菜单项、子菜单和下载项的网页展示
    ├── token-usage/
    │   ├── index.mjs        Token 统计装配
    │   ├── client.mjs       桌面端查询和回执接入
    │   ├── web.mjs          网页用量查询
    │   ├── launcher.mjs     价格刷新设置入口
    │   ├── controller.mjs   查询协调、缓存和重试
    │   ├── badge.mjs        标签和浮层数据呈现
    │   └── logic.mjs        用量提取与缓存命中率计算
    ├── mobile-optimization/
    │   ├── web.mjs          网页移动端优化开关与生命周期
    │   ├── composer.mjs     提交按钮与编辑器识别
    │   ├── keyboard.mjs     移动端键盘交互适配
    │   ├── sidebar.mjs      选择会话后收起侧栏
    │   └── links.mjs        触屏长按链接打开右键菜单
    └── ios-viewport/
        ├── web.mjs          网页视口监听与生命周期
        └── viewport.mjs     iOS 动态视口与安全区域样式
```

### 启动器、页面与工程支持

```text
launcher/
├── index.html               启动器页面与弹窗结构
├── style.css                启动器样式与主题
├── app.js                   页面装配、导航、主题与窗口拖动
├── api.js                   Tauri 调用、操作确认与失败刷新
├── state.js                 后端快照、操作版本、计时与轮询
├── settings.js              设置面板、编辑草稿与自动保存队列
├── instances.js             实例卡片、筛选、弹窗与连接列表
├── logs.js                  日志展示与导出
├── dom.js                   共用元素、按钮与时长格式化
├── icons.js                 图标构造与页面图标装配
└── brand.png                品牌图片

gateway/pages/
├── login.html               网页访问认证页面
├── login.js                 认证表单提交
└── wait.html                宿主连接等待页面

scripts/
├── build.mjs                浏览器、本机增强与桥接脚本构建
├── enhancements.mjs         扫描插件入口、清单与词条，生成虚拟模块
├── check.mjs                JavaScript 语法检查
├── package.mjs              Tauri 发布构建与源码路径映射
└── version.mjs              从 Cargo 清单读取应用版本

test/
├── *.test.mjs               桥接、增强、浏览器会话与启动器状态测试
└── fixtures/                测试页面、配置、模块加载及平台替身
```

## 运行时边界

- `launcher/`：Tauri WebView 中运行的启动管理器 HTML/CSS/JavaScript。
- `src-tauri/src/config.rs`：实例配置、独立目录、Argon2 访问密码和原子保存。
- `process.rs`：本机主进程发现、按用户数据目录匹配、启动与确认后的重启。
- `main.rs`、`commands.rs`、`app/`：桌面装配、Tauri 管理命令、串行操作、按实例 ID 管理的并行网关及退出清理。
- `gateway/`：Rust Axum HTTP/WebSocket、认证会话、同步 IPC、上传下载和下载票据。
- `cdp.rs`：原生 WebSocket CDP 客户端、请求关联、上下文与脚本事件。
- `attachment/`：能力发现、preload 重放、本机窗口注入、租约续期与重连。
- `src/bridge/`、`src/browser/`、`src/enhancements/`：本机渲染器和远程浏览器内执行的 JS，继续复用已验证的对象图、RPC 隔离和增强逻辑。

Electron 启动入口与 Node 网关已移除。发布包内没有 Node 可执行文件或 sidecar；JavaScript 由本机 Electron 渲染器、用户浏览器及 Tauri 系统 WebView 执行。

## 实例模型

日常实例固定使用本机默认数据域。自定义实例使用 UUID、独立 profile/home 和端口，配置验证拒绝重复端口及共享目录。每个实例分别保存 CDP 端口与网页端口。Rust 以实例 ID 为键维护网关、启动时间和连接状态；启动、停止、修改端口只作用于目标实例。

每次网关启动产生新的内存认证会话表，Cookie 名包含实例 ID，避免同主机不同端口共享 Cookie 名导致互相覆盖。每个浏览器标签页仍有独立 UUID、MessagePort 表与 RPC Session。退出认证仅撤销所属实例的访问会话。全局密码或监听地址修改会重启所有正在运行的网关。

## 传输顺序

MessagePort 控制协议有顺序要求，创建引用的 push 必须早于引用它的 pull。端口帧与 send/postMessage 初始化消息按接收顺序提交 CDP；invoke 可并发等待，期间继续接收 UI 回调。连续 100 帧顺序回归覆盖此约束。

数据编码保留循环引用、共享引用、二进制缓冲区和端口身份。主世界为每个网页建立独立官方 RPC Session，窗口动作回到对应网页，本机 App View 注册保持原样。

### 插件事件订阅

网页插件通过现有 MessagePort 和 RPC 会话订阅客户端事件。`openCodexEvents` 按插件 ID 分发请求，桥接层管理回调引用。网关断开时旧回调立即失效，握手完成后重新注册仍在使用的订阅，避免重放的旧事件触发界面更新。

### WebSocket 消息压缩

支持 gzip 压缩和解压的浏览器在可恢复连接的握手请求中附带 `codec=gzip1`，收到网关首条 `session` 文本消息中的同名确认后启用双向压缩

- 旧网关、旧网页和带 `?oc_plain=1` 的页面继续使用 JSON 文本
- 每条二进制消息独立压缩一份 UTF-8 JSON，不跨消息共享字典
- 仅对 1 KiB 到 32 MiB 的消息尝试压缩，压缩失败或体积未减小时发送原文，双方在解压时限制输出最多 32 MiB
- 浏览器按连接分别排队编码和解码，网关在写出时编码，重放队列保留原始消息
- 没有前序积压的小消息直接发送。网页主动关闭时，若握手已完成且连接可写，按序将尚未提交的消息以原文交给 WebSocket，再关闭连接。异常断线只在重连握手后按确认序号补发
- 解压或解析压缩消息失败时不确认该消息，浏览器在本地解码失败或收到网关关闭码 `1007` 后以文本模式重连，从最后确认的位置恢复

## 生命周期

本机窗口注入每 2 秒续约，8 秒失联自动撤销。网页关闭释放端口、RPC 引用和下载票据；断开实例关闭对应 HTTP/WS 并清理注入。退出启动器保留本机进程。启动新实例使用独立目录；重启已有实例必须经过桌面原生确认，并在操作前再次验证进程身份。

## 官方依赖

不读取本机 app.asar，不修改本机 Fuse、签名或安装文件。IPC 对象按接口能力发现，preload 通过运行时 CommonJS 包装发现，RPC 按接口能力和 exports/imports 引用结构定位。

普通 IPC 名称及参数继续透明传输。preload 导入环境、RPC 内部布局、窗口单例服务、官方 DOM 和增强数据结构变化仍需维护对应适配层。

## 模块职责

### 启动与应用服务

- `main.rs` 负责桌面装配、运行模式选择与退出处理；`headless.rs` 保留命令行启动流程。
- `commands.rs` 保持既有 Tauri 命令名称和参数形状，将操作交给 `app`。
- `app/actions.rs` 保持全局串行操作锁并分发请求；`instances.rs` 管理实例生命周期和数据移除；`rules.rs` 管理规则复制；`settings.rs` 协调配置保存与网关更新。
- `app/status.rs` 负责现有状态快照，保持诊断收集时机、进程查询及锁范围。
- `config.rs` 集中编辑、保存、移除和持久化失败回滚；`error.rs` 提供公共字符串错误类型；`network.rs` 提供既有访问地址格式化。

### 网关与宿主接入

- `gateway/mod.rs` 装配服务和后台任务；`http.rs` 处理认证、路由与资源响应；`files.rs` 处理宿主文件及下载票据；`bootstrap.rs` 装配浏览器启动脚本。
- `connections.rs` 管理网页身份、连接注册与释放；`websocket.rs` 保持控制帧串行提交、invoke 并发等待；`background.rs` 负责宿主事件转发与过期清理。
- `attachment/mod.rs` 维护附着、续约、重连和卸载；`discovery.rs` 完成上下文、IPC、preload 发现与桥接安装。
- `src/bridge/entries/` 是正式注入构建入口；`scripts/build.mjs` 生成 `dist/renderer.js`、`dist/rpc.js`。Rust 嵌入构建结果，不再通过源码字符串替换导出语法。
- `rpc.mjs` 管理会话和引用生命周期；`services.mjs` 管理每个网页的窗口服务适配。

### 浏览器与启动器

- `src/browser/main.mjs` 负责装配；`session.mjs` 管理 WebSocket、发送队列与等待请求；`ports.mjs` 管理端口身份和顺序；`ipc.mjs` 提供 Electron 事件接口；`messages.mjs` 负责窗口消息、增强和同步 IPC 适配。
- `smart-routing/pipeline.mjs` 协调提交去重和协议处理；`selection.mjs` 管理模型目录与回退选路；`turns.mjs` 关联轮次；`view.mjs` 管理菜单和标签；功能入口继续供本机与网页复用。
- `recent-projects/ranking.mjs` 集中两种数据来源的评分函数与稳定排序；实时状态与快照转换仍由各自适配模块维护。
- `launcher/app.js` 装配页面；`state.js` 管理快照、操作版本和轮询；`api.js` 管理命令调用与确认；`settings.js` 管理草稿和保存队列；`instances.js`、`logs.js` 管理对应视图。

### 本次结构调整保留的行为

本次保留配置版本、公开 JSON、错误提示与 HTTP 状态码、确认往返、锁顺序、超时和释放顺序。全局 `host` 的保存与重启判断、实例 `lan` 的监听选择、命令行地址展示各自沿用现有逻辑。实时排序与启动快照的时间处理、项目归属和排序模式差异也保持原样。上述行为统一属于后续功能调整。

## 网页文件链接下载

增强开关 `localFileDownload` 默认启用，旧配置载入时补齐。仅网页入口注册此增强，本机增强入口保持原菜单。功能针对聊天轮次中的 `data-file-reference` 元素，通过当前 React 宿主属性选取已提交的组件上下文，读取独立的路径、项目目录与主机标识，避免把行号拼入文件路径。

网页暴露 `electronBridge` 时适配 `showContextMenu`：匹配本次文件右键事件后，在浏览器中展示原有序列化菜单项并追加“下载文件”。原选项 ID 返回官方组件继续处理；下载项复用现有文件下载弹窗和 `/oc/files/download`、`/oc/download/{ticket}` 接口。目录、远程主机和其他链接保持原处理方式。关闭增强或断开连接会关闭菜单并撤销相关事件与桥接适配。

## 实例版本标签

macOS 继续读取安装应用的 `CFBundleShortVersionString`。Windows 在附着宿主时通过公开桥接 `electronBridge.getSentryInitOptions().appVersion` 获取应用版本，按 EXE 路径和文件修改时间保存在启动器内存缓存中。断开实例后继续显示该安装文件已确认的版本；启动器重新启动后，尚未读取到真实版本的 Windows 客户端显示“版本未知”。EXE 产品版本和 MSIX 安装包版本均不再作为 Windows 应用版本展示。

下载票据接口同时返回宿主文件的规范路径、字节大小和毫秒级修改时间。下载弹窗展示这三项信息，修改时间使用浏览器本地时区；底部主题色“下载”按钮触发浏览器原生下载。
