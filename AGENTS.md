# AGENTS.md

## 增强功能开发

- 新增、修改或审查增强功能前，先阅读并遵循 [增强功能开发指南](docs/ENHANCEMENTS.md)。
- 普通增强功能全部使用 JavaScript 实现。按需提供 `index.mjs`、`client.mjs`、`web.mjs`、`launcher.mjs`，通过插件目录内的 `manifest.mjs` 和 `i18n.mjs` 声明开关与词条，由构建流程自动发现。
- 四个标准文件只作为运行入口，负责模块装配、依赖注入与生命周期接入。按业务职责组织插件内部模块，保持低耦合、高内聚，避免将全部逻辑集中在入口或单个控制器中。具体准则见[入口与模块职责](docs/ENHANCEMENTS.md#入口与模块职责)。
- 优先复用现有宿主能力。仅在 JS 缺少必要系统能力时扩展通用 Rust 接口，业务策略保留在插件目录中。

## 增强功能兼容性

- 所有增强功能都应优先采用通用、稳定的实现方式，尽量降低 Codex 版本更新带来的影响。优先复用已有的服务接口、数据订阅和语义化标记，避免依赖固定的界面位置、DOM 层级、显示文案、混淆名称或打包文件名。
- 将版本相关的协议、字段和界面差异集中在适配层，按实际可用的能力选择接入方式，让不同版本复用同一套业务逻辑。

## Code Comment Requirements

- 每次写代码时，都必须根据实际逻辑添加适当的中文注释，以提高代码可读性，帮助阅读者快速理清实现思路。

## Commit Requirements

Follow the existing commit style in this repository.

Use Conventional Commit-style messages:

```text
<type>[(scope)]: <summary>
```

Rules:

- Use English commit messages.
- Keep the subject to one concise line.
- Use a lowercase type.
- Include a lowercase scope when the change belongs to a recognizable module or subsystem.
- Omit the scope only for genuinely repository-wide or cross-cutting changes where no single scope is accurate.
- Reuse an established scope instead of introducing a synonym. Common scopes include `compatibility`, `gateway`, `launcher`, `plugin`, `polyfill`, `router`, `test`, `web`, and `web-shell`.
- Use `compatibility` for the runtime compatibility kernel, diagnostics service, and diagnostics interface.
- Do not end the subject with a period.
- Keep each commit focused on one logical change.

Common types used in this repo:

- `feat`: user-facing feature or new capability.
- `fix`: bug fix or behavior correction.
- `chore`: tooling, dependencies, build setup, or maintenance.
- `doc`: documentation-only changes.

Examples from the existing history:

```text
feat: load gateway password from config
fix(compatibility): clarify runtime contribution titles
fix(polyfill): collapse sidebar on new chat
fix(terminal): restore web terminal sessions
chore: switch package manager to pnpm
doc: update README
```
