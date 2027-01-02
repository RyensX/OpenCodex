# 增强功能开发指南

普通增强功能全部用 JavaScript 实现，除非特殊情况下JS实现不行或者不好才能使用Rust。
新增功能时，在 `src/enhancements/<插件目录>/` 内放置所需入口、设置清单和词条即可。构建脚本负责发现插件并按运行环境打包。

## 选择运行位置

| 文件 | 运行位置 | 适合的职责 |
| --- | --- | --- |
| `launcher.mjs` | 启动器主窗口，同一启动器管理的所有实例共享 | 跨实例去重、共享状态、协调持久化 |
| `client.mjs` | 每个被挂载的 Codex 客户端 | 调用官方客户端服务、定时检查、桌面专属行为 |
| `web.mjs` | 每个远程浏览器页面 | 浏览器操作、网页专属交互 |
| `index.mjs` | Codex 客户端和网页分别执行 | 两端通用的展示、消息处理与交互 |

四个入口可任意组合。比如同时提供 `index.mjs` 和 `client.mjs` 时，客户端会创建两个独立对象，网页只创建前者。通用入口复用代码，每个页面独立持有状态。跨实例状态放在启动器入口。

桌面模式关闭主窗口只会隐藏窗口。重新加载启动器页面或重启启动器会清空 JS 内存。单实例 `--headless` 模式在客户端内装配同一套启动器服务，独立进程各自持有状态。启动器服务应通过上下文访问宿主能力，避免依赖启动器页面 DOM。

## 入口与模块职责

**四个标准文件只决定代码在哪个环境加载。插件内部按职责组织代码，保持低耦合、高内聚。**

- **入口负责装配。** 从上下文取出依赖，创建本次挂载需要的模块，把开关变化、渲染、消息、断开与卸载交给相应模块。避免将接口调用、业务判断、缓存和 DOM 操作集中在入口。
- **相关逻辑放在一起。** 让拥有状态的模块负责创建、更新和释放状态。把会因不同原因变化的代码分开，例如官方接口字段变化只影响服务适配，重试间隔变化只影响调度策略。
- **依赖显式传入。** 模块只接收所需的数据或能力。业务模块避免反向导入标准入口，跨环境协作使用框架提供的通信接口。
- **根据复杂度组织文件。** 辅助模块和子目录可以自由命名。简单的生命周期映射可以留在入口，独立的业务规则提取为模块。避免按行数机械划分文件，也避免把全部逻辑搬到单个控制器里。
- **优先复用。** 先查找已有的运行时能力和 `shared/` 模块。只有多个插件确实需要同一能力时，再将其从插件内部提取到共享层。

以自动重置为例，调整去重容量时只需查看启动器入口和去重模块，修改选卡时间窗口时只需查看调度策略与选卡规则。

```text
auto-reset/
├── client.mjs          装配客户端能力，响应启停
├── launcher.mjs        装配共享服务，连接成功计数
├── controller.mjs      协调检查、提交、超时与取消
├── credits.mjs         适配官方接口，筛选及使用卡
├── plan.mjs            管理时间窗口、补查和重试计划
├── deduplication.mjs   管理跨实例占用和成功记录的 LRU
├── manifest.mjs        声明开关
└── i18n.mjs            提供词条和动态说明
```

审查时可用两个问题判断模块边界是否清晰。改变一条业务规则需要修改哪些文件？卸载时，哪个模块负责释放这条规则使用的资源？

## 最小示例

例如为客户端和网页增加一个可开关的页面标记，可以按以下方式组织。

```text
src/enhancements/page-marker/
├── index.mjs
├── view.mjs
├── manifest.mjs
└── i18n.mjs
```

**manifest.mjs** 声明启动器开关。使用稳定的 ID，后续版本继续沿用它来读取已保存的配置。

```js
// 显示在启动器设置列表中，初始关闭。
export default { id: 'pageMarker', icon: 'sparkles', defaultEnabled: false, order: 110 };
```

**i18n.mjs** 导出设置词条。数组顺序为简体中文、英文。

```js
// 键名中的 pageMarker 与清单 ID 一致。
export const messages = {
  'enhancements.pageMarker.title': ['页面标记', 'Page marker'],
  'enhancements.pageMarker.description': ['为页面添加样式标记。', 'Add a styling hook to the page.']
};
```

**index.mjs** 默认导出同步工厂函数，返回管理本次挂载的对象。

```js
import { pageMarker } from './view.mjs';

// 入口只衔接配置和生命周期。
export default function create({ id, settings }) {
  const view = pageMarker(document.documentElement);
  let enabled = settings.enhancements[id];
  return {
    render() {
      view.render(enabled);
    },
    update(next) {
      enabled = next.enhancements[id];
    },
    dispose: view.dispose
  };
}
```

**view.mjs** 管理标记的写入和清理，独立于开关名称及配置结构。

```js
export function pageMarker(root) {
  // 同一模块负责创建和清除标记。
  const attribute = 'data-oc-page-marker';
  return {
    render(enabled) {
      root.toggleAttribute(attribute, enabled);
    },
    dispose() {
      root.removeAttribute(attribute);
    }
  };
}
```

保存后运行 `pnpm run build:web` 重新发现入口和设置。使用 `pnpm run dev` 会先构建再启动。Rust 编译时嵌入构建产物，已运行的旧二进制需要重新构建并启动才能使用新的插件列表。

## 发现与配置规则

- [发现模块](../scripts/enhancements.mjs) 只扫描 `src/enhancements/` 下的直接子目录，跳过 `shared/`。每个插件至少提供一个标准入口。业务辅助文件自由命名，由入口按需导入。
- `manifest.mjs` 可选。省略时仍装配入口，启动器不生成开关。清单由 Node 在构建时读取，应仅导出数据。默认导出对象支持下表字段。
- 只需网页补丁时，具名导出 `webPatches` 数组并省略默认导出，启动器不生成开关。每项包含匹配规则 `pattern` 和替换模板 `replacement`，由网关在返回网页脚本前应用。参考 [Dot 清单](../src/enhancements/dot-typing/manifest.mjs)。
- `i18n.mjs` 的 `messages` 自动合并到启动器词典。提供开关时请提供 `enhancements.<id>.title` 和 `enhancements.<id>.description`。动态说明可额外导出 `describe(config, t)` 返回字符串，参见 [自动重置词条](../src/enhancements/auto-reset/i18n.mjs)。插件内部的页面文案可复用 [createI18n](../src/i18n.mjs)。
- 同一目录的各入口共享 ID。不同插件保持 ID 唯一。各环境按 `order` 升序、同序按 ID 排列。开关控制业务是否生效，工厂会在装配时执行，插件负责响应启停。
- 构建通过 esbuild 虚拟模块生成入口、设置与词条清单。宿主使用生成的 `dist/enhancement-defaults.json` 初始化开关、补齐旧配置并校验布尔值。已有用户选择优先。普通插件无需编辑公共注册文件、启动器列表或 Rust 配置代码。

| 清单字段 | 默认值 | 说明 |
| --- | --- | --- |
| `id` | 目录名转小驼峰，如 `page-marker` 对应 `pageMarker` | 配置键、词条命名空间和服务调用标识 |
| `icon` | `sparkles` | 取自 [启动器图标](../launcher/icons.js) |
| `defaultEnabled` | `false` | 新配置和旧配置缺失此项时的默认值 |
| `order` | `1000` | 装配及开关排序 |
| `webPatches` | `[]` | 网页脚本补丁，具名导出优先 |

## 入口契约

每个入口默认导出 `create(context)`，上下文都提供 `id`。业务初始化放在工厂里，避免模块顶层启动任务或绑定事件。

### 平台能力与装配顺序

公共框架通过自动发现加载入口。平台专属代码由对应入口导入，避免从公共框架直接引用某个插件的内部文件。

1. 当前环境先创建 `client.mjs` 或 `web.mjs` 实例。入口对象可通过 `provides` 提供具名能力，框架将这些能力注入本次挂载的公共入口上下文。能力名称应保持唯一。
2. `index.mjs` 按需读取上下文能力。例如 [Token 客户端入口](../src/enhancements/token-usage/client.mjs) 和 [Token 网页入口](../src/enhancements/token-usage/web.mjs) 分别提供 `readTokenUsage`，用量统计和上下文详情共用此接口。
3. 客户端公共功能就绪后调用可选的 `attach(common)`，参数为同一插件 ID 的公共实例。需要包装宿主方法时，在此阶段安装，在 `dispose()` 中恢复。参考 [智能调度客户端入口](../src/enhancements/smart-routing/client.mjs)。
4. 现有桌面宿主协议需要回调时，客户端入口通过 `host` 提供方法。框架在挂载完成后将其接到当前窗口的宿主接口。参考 [最近项目客户端入口](../src/enhancements/recent-projects/client.mjs)。

### 客户端与网页公共入口

`index.mjs` 和 `web.mjs` 通过 [公共运行时](../src/enhancements/runtime.mjs) 管理。初始配置来自 `context.settings`，后续通过 `update(next)` 更新。实现 `update` 和 `dispose`，按需提供以下钩子。

| 钩子 | 时机 |
| --- | --- |
| `start()` | DOM 就绪后 |
| `render()` | 初次渲染、设置更新或统一调度的下一帧 |
| `observe(value)` | 收到过滤后的消息 |
| `outgoing(value)` | 发出请求前观察消息 |
| `expose(name, value)` | 适配宿主暴露的接口，返回处理后的值 |
| `localHostCall(path, args)` | 网页端在等待远程宿主前同步处理设备能力；返回 `{ result }` 表示接管，不返回则沿用原调用 |

`localHostCall` 保留本地设备操作的所有权，失败结果应直接交还调用方，不能再把待复制等私人内容转发到桌面设备。它本身不会跨 RPC 消息任务保留浏览器用户激活；Safari 等要求点击授权的操作还需在原始界面调用处同步接入。必要的网页脚本适配由插件 `webPatches` 声明，保留原有接收者作为关闭增强时的回退。

`context.schedule()` 合并同帧渲染。按需使用 `send`、`sidebar`、`readTokenUsage` 等能力，网页入口额外提供 `downloadFile` 和 `transmit`。智能调度管线专用的 `prepareSubmission`、`incoming` 等方法负责选路与消息顺序，普通插件通过观察钩子接入。参考 [网页文件下载](../src/enhancements/local-file-download/web.mjs)。

### 网页订阅客户端事件

网页入口调用 `context.subscribeClient(context.id, params, listener)`，在退出当前视图或卸载时调用返回的取消函数。客户端入口对象实现 `subscribeWeb(params, notify)`，用 `notify(event)` 推送事件，返回清理函数以移除监听和取消重试。

例如 [Dot 网页适配](../src/enhancements/dot-typing/adapter.mjs) 在直连订阅尚未建立时借用[桌面订阅](../src/enhancements/dot-typing/subscription.mjs)。客户端按账号、用户和房间过滤输入状态，消息缓存未就绪时通过心跳调度器重试。网页直连恢复或退出房间时释放桌面订阅。

### 客户端入口

[客户端运行时](../src/enhancements/client.mjs) 提供 `settings`、`objects`、`owner`、`send`、`scheduler`、`launcher` 和 `report(中文, 英文)`。挂载完成后调用 `update(settings)`，配置变化时再次调用，卸载时调用 `dispose()`。

- 周期任务使用 `scheduler.setInterval(callback, 毫秒, { immediate: true })`。一次性任务使用 `scheduler.setTimeout(callback, 毫秒)`。用 `scheduler.nextDue(id)` 查询计划时间，用 `scheduler.clear(id)` 注销。调度器由约 2 秒一次的客户端心跳驱动，适用于后台低频任务。
- 用 `await launcher.invoke(method, payload)` 获取同插件启动器服务的返回值，或用 `launcher.notify(method, payload)` 发送无需回执的消息。参数与返回值使用 JSON 可表示的数据。桌面端请求等待回执的期限为 5 秒。
- 每个挂载对象管理自己的任务与订阅。重复更新配置时复用已有任务，关闭或卸载时释放资源，并确保旧异步回调不会继续提交操作。

### 启动器入口

[启动器运行时](../src/enhancements/launcher.mjs) 每个插件创建一个服务对象。共享状态保存在工厂闭包里。通过 `context.increment(id)` 累加持久化计数，当前值可从启动器快照的 `config.counters[id]` 获取。

- `methods` 声明客户端可调用的函数，参数为 `(payload, owner)`。宿主提供的 `owner` 标识当前挂载，客户端重连后会变化。
- `disconnect(owner)` 清理该挂载的临时状态。`dispose()` 释放服务资源。
- `update(settings)` 接收初始化后的设置快照。启动器轮询可能多次交付相同配置，更新应保持幂等。

标准开关由清单生成。需要扩展设置时，`launcher.mjs` 返回的服务对象可提供 `mountSettings(context)`。普通扩展可使用 `row`、`label`、`toggle` 添加附属控件，参考 [Token 价格设置](../src/enhancements/token-usage/settings.mjs)。独立面板声明 `customPanel: true`，自行提供 `feature-<id>` 开关，参考 [智能调度设置](../src/enhancements/smart-routing/settings.mjs)。

设置面板可返回 `show()`、`render(snapshot, editing)` 和 `input(field, group, key, settings)`。输入处理函数只处理自己的字段，写入草稿后返回 `true`，由公共保存队列提交。使用 `import.meta.headless` 在构建时排除仅限窗口的设置界面，保留命令行模式所需的共享服务。

可对照自动重置的[客户端入口](../src/enhancements/auto-reset/client.mjs)与[启动器入口](../src/enhancements/auto-reset/launcher.mjs)，查看[检查控制器](../src/enhancements/auto-reset/controller.mjs)如何调用[共享去重服务](../src/enhancements/auto-reset/deduplication.mjs)。

## 开发与验证

1. 默认用 JS 完成业务，优先复用现有服务、订阅、消息通道、计数和调度能力。只有 JS 环境缺少必要的系统能力时才扩展 Rust，优先提供通用宿主接口，把策略保留在插件目录。
2. 将版本相关差异集中在适配模块。优先使用语义标记和能力发现，避免依赖固定 DOM 层级、显示文案、混淆符号或打包文件名。
3. 运行 `pnpm run build:web`、`pnpm run check` 和现有测试。直接使用 esbuild 打包依赖虚拟入口的源码时，传入 `plugins: [enhancementPlugin]`，与正式构建保持一致。
4. 检查插件只进入预期环境，确认旧配置保留、语言切换、重复启停和断开重连正常。跨实例功能需同时核对共享状态与实例私有状态。
