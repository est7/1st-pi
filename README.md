# 1st-pi

[est7](https://github.com/est7) 的 [Pi](https://pi.dev) coding agent preset。

这是一个 Pi Package，用来统一打包和分发常用的 **extensions / skills / prompts / themes**。安装后，Pi 会自动加载本仓库资源以及声明的 bundled Pi packages。

> **Security:** Pi packages 拥有完整系统权限。Extensions 可以执行任意代码，skills 可以指示模型执行操作。安装第三方包前请审阅源码。

## 安装

本 preset 要求 Pi `>=1.4.0`。`pi-context-view` 的 `/context` 需要 `>=1.3`。`pi-btw` 0.7 起要求 `>=0.85.1`。`pi-web-access` 0.44 起要求 Node `>=22.19.0`。

macOS 上 `pi-readseek` 0.15 起已将 `libcurl`/`openssl` 随二进制以 `@loader_path/` 自打包，不再需要额外 `brew install` 依赖库。preset 的 readseek adapter 仍会在启动时读取二进制的 Mach-O load commands，沿真实路径递归校验 `@loader_path/` 同级动态库（含间接依赖如 `libssl.3.dylib`）及任意非系统绝对路径动态库：若有缺失，就不注册任何 readseek 工具（包括已持久化的 `overrideTools` 接管），`read`/`edit`/`write` 保持 Pi built-ins，并在 session 开始时给出 warning（若缺失 Homebrew 路径则附带 `brew install` 命令）；补齐后 `/reload` 即恢复（遵循 `READSEEK_BINARY` 覆盖及符号链接）。

`pi-readseek` 0.15 起通过 Pi 内置 MCP 暴露代码导航工具（`mcp__readseek__def`、`mcp__readseek__refs`、`mcp__readseek__search`），需要保持 Pi 内置 MCP 处于启用状态。

### GitHub

```bash
pi install git:github.com/est7/1st-pi
# 或
pi install https://github.com/est7/1st-pi
```

### 本地开发

```bash
pi install /absolute/path/to/1st-pi
# 当前目录
pi install .
```

### npm

```bash
pi install npm:1st-pi
```

仅在当前会话试用，不写入 settings：

```bash
pi -e .
pi -e git:github.com/est7/1st-pi
```

安装为项目级依赖，写入 `.pi/settings.json`：

```bash
pi install -l .
```

## 管理

```bash
pi list
pi config
pi update --extensions
pi remove git:github.com/est7/1st-pi
```

## 目录结构

```text
1st-pi/
├── package.json          # Pi package manifest
├── extensions/           # 本地 UI 与 community package thin adapters
├── skills/               # skills/<name>/SKILL.md
├── prompts/              # Markdown prompt templates
└── themes/               # 从 pi-everforest-tui 同步并校验的 theme resources
```

## 添加自己的资源

- `extensions/*.ts`：自定义工具、命令、事件和 UI
- `skills/<name>/SKILL.md`：可自动发现或通过 `/skill:name` 调用的技能
- `prompts/*.md`：通过 `/文件名` 调用的提示词模板

修改资源后，在 Pi 中运行 `/reload`，或重新执行：

```bash
pi -e .
```

## Everforest themes

本 preset 通过独立 package [`pi-everforest-tui`](https://github.com/est7/pi-everforest-tui) 提供两个 Ghostty Everforest Soft 风格的 Pi TUI theme：

- `everforest-tui-dark`
- `everforest-tui-light`

Preset 默认开启以下 TUI 增强，session 中持久化的个人选择优先于 preset 默认值：

- phase-aware working indicator
- 仅在工作期间出现的 status（idle 不显示，不重复 model）
- 响应式 cockpit footer 与完整 segment 的 extension statuses
- 连续 Everforest 彩虹 editor 边框与具名 session badge

相关命令：

```text
/everforest             # 搜索全部 extension、prompt、skill commands
/everforest-tui         # 打开交互式 TUI 设置
/everforest-theme-lab   # 预览主题语义色、Markdown、diff、syntax 与 thinking states
```

也可直接执行 `/everforest-tui all on|off` 或针对 `indicator`、`status`、`footer`、`rainbow` 单独设置。

可在 `/settings` 中手动选择 theme。要像 Ghostty 一样随终端背景自动切换，在 Pi 的 `settings.json` 中设置：

```json
{
  "theme": "everforest-tui-light/everforest-tui-dark"
}
```

斜杠前是 light theme，斜杠后是 dark theme。

## Custom header

`extensions/custom-header.ts` 使用 `1st-agent` ASCII wordmark 替换 Pi 默认启动 header。需要临时恢复默认 header 时运行：

```text
/builtin-header
```

## Agent Post

Agent Post 扩展已默认启用，已在 Pi 1.9.1 上验证，需要提供 MCP Events 的 `ap`（可通过 `cargo install agent-post --locked` 安装）。
扩展默认从 `PATH` 启动 `ap mcp`，也可以通过 `AP_BIN` 指定可执行文件。如果机器上未安装 `ap`（`ENOENT`），扩展会静默退出，不产生告警；设置 `AGENT_POST_DISABLE=1` 可显式关闭。

扩展接收当前 Pi 会话的 `wake` 事件。空闲时它会发起一轮推理，运行中它会把提示排入这一轮的
steering 队列。`ap read` 负责读取和确认消息。扩展把重放游标保存在 Pi 会话中，恢复会话后
从该游标继续，并查询 `ap status` 以处理已有的未读消息。

在源码目录运行 `npm ci` 后，可以用两个隔离的 Pi 进程复验。

```bash
AP_BIN=/absolute/path/to/ap npm run e2e:agent-post
```

## 内置依赖

| 包 | 功能 |
|---|---|
| [pi-web-access](https://www.npmjs.com/package/pi-web-access) | Web 搜索、URL/GitHub/YouTube 访问、来源检查与可配置 provider routing |
| [pi-everforest-tui](https://www.npmjs.com/package/pi-everforest-tui) | Everforest light/dark themes 与可选 TUI 增强 |
| [pi-autoname](https://www.npmjs.com/package/pi-autoname) | 用模型为会话命名（首轮生成、任务收尾时修正、话题偏移时更新），`/autoname` 手动重命名，终端标题显示运行中动画 |
| [pi-tidy](https://www.npmjs.com/package/pi-tidy) | 工具调用折叠：一次 run 折叠为一行摘要，连续调用分组；展开的 run 中 edit/write diff、失败与后台任务保持可见（默认 run 结束后整轮折叠，用 `/tidy turn` 或 `Ctrl+O` 展开）；`/tidy settings` 调整。升级后请重启 Pi，使后台任务行采用新版渲染 |
| [@juicesharp/rpiv-ask-user-question](https://www.npmjs.com/package/@juicesharp/rpiv-ask-user-question) | 多问题、选项预览和自由输入的结构化提问 UI |
| [@narumitw/pi-goal](https://www.npmjs.com/package/@narumitw/pi-goal) | Session-scoped `/goal` 持续执行与完成/阻塞门禁 |
| [@narumitw/pi-plan-mode](https://www.npmjs.com/package/@narumitw/pi-plan-mode) | Codex 风格 `/plan`：只读探索、结构化提问（`plan_mode_question`）并用 `plan_mode_complete` 提交可执行计划，之后 `/plan implement`。`Ctrl+Shift+S` 切换问卷和自由讨论，默认记住上次选择 |
| [cc-safety-net](https://www.npmjs.com/package/cc-safety-net) | 在工具调用执行前拦截破坏性命令（`git reset --hard`、`git push --force`、危险 `rm -rf`、`curl … \| bash`）与 SSH key、`.env` 等 secret 访问；`/cc-safety-net` 解释拦截原因与规则 |
| [@ff-labs/pi-fff](https://www.npmjs.com/package/@ff-labs/pi-fff) | 本地 Rust 模糊文件/内容搜索与 `@` 自动补全；`find`/`grep` 支持 workspace-relative 约束和 workspace 外的绝对路径 |
| [pi-readseek](https://www.npmjs.com/package/pi-readseek) | Parser-backed code map/search、PDF index/view、MCP 代码导航（`mcp__readseek__def`/`refs`/`search`）、syntax check、hashline edit 与 workspace rename；caption/OCR/object detection 只在显式调用对应工具时使用本地已安装模型，不会自动下载；edit 拒绝过期 anchor |
| [pi-btw](https://www.npmjs.com/package/pi-btw) | `/btw` 开启独立的旁路对话，`/btw:copy` 复制最近一次回复（`--all` 复制整段对话），`/btw:compact` 压缩旁路上下文 |
| [pi-cache-optimizer](https://www.npmjs.com/package/pi-cache-optimizer) | Provider prompt cache 优化（OpenAI-compatible proxy 的 `prompt_cache_key` 兜底、Anthropic TTL 修复等）与 footer 中的 cache 命中统计；`/cache-optimizer doctor` 诊断 |
| [pi-context-view](https://www.npmjs.com/package/pi-context-view) | `/context` 上下文占用地图，`/context injections` 查看 system prompt、tool 定义与其他 extension 注入的内容。Pi Web 以可交互卡片显示两个视图 |
| [@tmustier/pi-session-recap](https://www.npmjs.com/package/@tmustier/pi-session-recap) | 离开终端一段时间或重新打开 session 时，在 editor 上方显示“你离开时发生了什么”的简短 recap；`/recap` 手动生成。会话切换或 `/reload` 后，旧会话待执行的启动回顾自动跳过 |
| [@tintinweb/pi-subagents](https://www.npmjs.com/package/@tintinweb/pi-subagents) | Claude Code 风格 sub-agents |
| [@tintinweb/pi-tasks](https://www.npmjs.com/package/@tintinweb/pi-tasks) | Task tracking 与协作 |
| [@quintinshaw/pi-dynamic-workflows](https://www.npmjs.com/package/@quintinshaw/pi-dynamic-workflows) | 动态 workflows；3.x 的关键词只授权模型选择 workflow、不再强制触发；preset 默认关闭该关键词入口，仍可通过 `/workflows`、已保存 workflow slash command 或显式 `/workflows-trigger on` 启用 |

这些包位于普通 npm `dependencies`，安装 preset 时由 npm 获取，不会塞入 `1st-pi` tarball。`extensions/packages/*.ts` 是只负责调用 dependency extension entrypoint 的 thin adapters；因此依赖可以正常 hoist，同时 Pi manifest 只引用本包内稳定路径。FFF 也会由 npm 在 macOS、Linux 和 Windows 上选择正确的原生 binary。

当前 dependency extension 版本以 `package.json` 与 lockfile 为准；维护时使用 npm `latest` 稳定标签，并运行 `npm run check:outdated` 确认没有落后版本。该检查会指出 `package.json` 范围挡住最新版的依赖（例如 `^0.20.0` 不包含 0.21.0，`npm install` 不会提示），以及 lockfile 落后于范围的依赖。

Themes 是发布所需的静态资源，会从锁定依赖 `pi-everforest-tui` 同步到本包。`init` skill（生成或更新 `AGENTS.md`）原先同步自 `pi-init`，现在是本仓库自己维护的 skill，不再依赖该包；来源与 MIT 授权记录在 `skills/init/NOTICE.md`。`pi-web-access` 从 0.14.0 起不再提供 `librarian` skill，preset 同步移除该过期副本，保留 extension 自身的搜索、抓取与 source-check surface。更新 dependencies 后运行：

```bash
npm run sync:resources
npm run check:resources
```

`prepack` 会执行相同校验，防止静态副本与依赖版本漂移。

`pi-web-access` 0.49.0 仍声明 `linkedom@^0.16.0`，且 `linkedom` 依赖 `htmlparser2@^10.1.0`，会引入带漏洞的旧版 `css-what` / `domutils`。本仓库通过 scoped npm `overrides` 将 `pi-web-access` 下的 `linkedom` 升级到 `^0.18.15`、`htmlparser2` 升级到 `^12.0.0`，使 `npm audit --omit=dev` 保持 0 漏洞。npm 只应用根项目的 `overrides`，因此通过 `pi install` 安装 preset 时，该传递依赖版本由宿主安装树决定。Pi 1.12.0 已自带 `minimatch@11.0.13`，原先针对 Pi 1.9.1 的 `minimatch` override 已移除。

TUI 与 tool ownership（每个工具的确切 owner 以 `scripts/smoke-surface.json` 的 `owners` 为准，smoke 会校验）：

- `pi-everforest-tui`：全局主题、editor chrome、working/status/footer、Command Center 与 Theme Lab
- `@ff-labs/pi-fff`：`find`、`grep` 与 `@` autocomplete（`override` mode）
- `pi-readseek`：`read`、`edit`、`write`、`readSeek_*` 及通过 Pi 内置 MCP 暴露的 `mcp__readseek__def`/`refs`/`search`；preset 移除 `readSeek_grep` 的“优先于 `grep`”提示，默认内容搜索仍由 FFF `grep` 负责
- `pi-tidy`：负责 transcript 内工具调用、消息框、用户 `!` bash 与 thinking 的折叠和边框显示；不注册工具，`bash`/`write`/`read` 的显示通过 `registerToolRenderer` 叠加在实际 owner 之上，不改变执行或存储的消息。它不碰 editor、footer、status、working indicator 或主题，这些仍归 `pi-everforest-tui`。该包 patch Pi 内部组件的 prototype，升级 Pi 后需复验；结构不符时回退到 Pi 原生显示并在 session 开始时提示。只有 `/tidy settings` 会写入 `settings.json` 的 `tidy` 对象。license 为 MIT
- `pi-autoname`：唯一的终端标题 owner（`setTitle`）。首次加载时在 `~/.pi/agent/pi-autoname.json` 生成默认配置；命名默认使用当前 session 的模型，会产生少量额外模型请求，可在该文件中设置 `"enabled": false` 关闭 AI 命名，或 `"titleSpinner": false` 关闭标题动画
- `pi-context-view`：`/context`。view 打开时若还没有任何请求，会发起一次被拦截、不到达 provider 的 silent probe 来捕获请求快照。配置文件为 `<Pi agent 目录>/extensions/pi-context-view.json`（通常是 `~/.pi/agent/extensions/`）：`/context config` 写入带默认值的文件；在 `/context` 里切换图标样式后按 Escape 也会持久化 `iconStyle`
- `@narumitw/pi-plan-mode`：唯一的 plan 工作流 owner，注册 `/plan` 与 `plan_mode_question`、`plan_mode_complete` 两个工具，与 `ask_user_question` 不重名、也不接管它；Plan 激活时在 `tool_call` 阶段拦截编辑类工具和非只读 bash。它的自动工具策略只放行 Pi 原生 `read`/`grep`/`find`/`ls` 与受限的 `bash`/`powershell`，而本 preset 中 `read`/`grep`/`find` 归 readseek 与 FFF，所以 preset 写入 `defaultPlanTools` 默认值（见下方“Preset 默认值”）。写入显式工具列表会让 Plan 走 explicit policy，从而不启用它的 managed draft——draft 需要 Pi 原生 `read`/`write`/`edit`，而这些已被 readseek 接管；即使有人恢复原生工具，preset 写入的默认值仍然是不开 draft，想要 draft 时在 `/plan tools` 里自行选择。设置文件为 `<Pi agent 目录>/pi-plan-mode.json`（只存在旧的 `<Pi agent 目录>/plan-mode.json` 时沿用旧文件，preset 不会新建 canonical 文件把它遮蔽）
- `cc-safety-net`：在 `bash` 等工具执行前通过 `tool_call` 否决破坏性命令和 secret 访问，不注册工具。它不是 sandbox，不隔离进程、文件系统或网络。被拦截的调用会追加一行审计日志到 `~/.cc-safety-net/logs`（可用 `CC_SAFETY_NET_AUDIT_HOME` 改位置）；策略与 rulebook 在 `~/.cc-safety-net/` 与项目 `.safety-net.json`，可用 `npx cc-safety-net gui` 调整 Standard/Strict/Paranoid。它的 OpenCode peer（`@opencode/plugin`、`@opencode-ai/plugin`）是可选的，Pi 下无需安装
- `pi-cache-optimizer`：只用自己的 `pi-cache-stats` status key 在 Everforest footer 中显示 cache 统计，不设置 footer、editor 或 title。统计 shard 与 `pi-cache-optimizer-config.json` 写在 Pi agent 目录；正常运行不修改 `models.json`，只有交互确认后的 `/cache-optimizer fix` 与 `/cache-optimizer rollback` 会改（自动带时间戳备份）。它会在进程内把 `PI_CACHE_RETENTION` 设为 `long`，并对不支持长缓存的 provider 去掉该参数；`/cache-optimizer disable` 关闭当前进程的运行时优化。preset 的 adapter 不会覆盖你在启动 Pi 前显式设置的 `PI_CACHE_RETENTION`（例如 `PI_CACHE_RETENTION=short` 保持 short），未设置时仍是 long
- `@tmustier/pi-session-recap`：不注册工具，只用自己的 widget/status key。会开启终端 focus reporting（DECSET `?1004`），并用当前 provider 的认证调用较便宜的模型（Anthropic 优先 Haiku、GPT 优先 Luna，没有时用当前模型）生成 recap，因此离开终端时会产生少量模型请求。recap 以 `session-recap` custom entry 存入 session，不发送给主模型。可用 `--recap-disable`、`--recap-disable-focus`、`--recap-away-seconds`、`--recap-model` 调整。已知交互问题：Pi 的 fullscreen TUI 自己也会开关 DECSET `?1004`，在 `/settings` 里从 fullscreen 切到 regular 会关掉 focus reporting，而 recap 仍以为它在工作并跳过 idle fallback，于是自动 recap 不再触发（`/reload` 或新 session 会恢复；regular 启动时 recap 是唯一 owner，正常）。要避开就在 regular 下用 `--recap-disable-focus`，让 idle fallback 负责
- Pi built-ins：`bash`、`ls` 的执行及工具展开时的原生渲染
- Pi 内置 MCP：负责 MCP servers、`/mcp` 与 `pi mcp add/list`，读取 `~/.pi/agent/mcp.json` 与 `.pi/mcp.json`。preset 默认在未显式配置时写入 `"autoEnableCodemode": false`，并在 `codemode` 未激活且存在可由 `tool_search` 发现的间接（`codemode`/`deferred`）MCP 工具时自动启用 `tool_search`，使这些 MCP 工具保持可发现、可调用且不弹告警（含运行期通过 `pi.registerMcpServer()` 延迟注册的 server）；显式设置 `"autoEnableCodemode": true`、`--tools +codemode`、`defaultTools: ["-tool_search"]` 或 `--exclude-tools tool_search` 时均保留用户选择。因参数名不被 provider 接受而被 Pi 降级为仅 `codemode` 可调的工具无法由 `tool_search` 声明，需按需显式开启 `autoEnableCodemode: true` 或 `--tools +codemode`。preset 不再捆绑 `pi-mcp-adapter`；原先放在 `.mcp.json` 或 `~/.config/mcp/mcp.json` 的 servers 需要移入上述文件。曾加载 0.3.0 的用户，`settings.json` 的 `extensions` 中可能残留 adapter 写入的 `-builtin:mcp`，需在 `pi config` → Built-in 重新开启 MCP
- Tasks、Subagents、Workflows、Goal、BTW、Context 与 Memory：继续使用各 package 自己的领域 UI；`workflow` tool 只由 `@quintinshaw/pi-dynamic-workflows` 提供

`pi-tool-display` 已移除，因为它会注册同名的 `read/edit/write/find/grep` overrides，与 Readseek/FFF 形成双重 owner。

从旧版 preset 升级时的替换：

| 旧包 | 替换为 | 用户可见变化 |
|---|---|---|
| `@pi-kaush/pi-tool-call-markers` | `pi-tidy` | `/toggle-info`、`PI_TOOL_CALL_MARKERS_COLLAPSE_PARALLEL` 与 `PI_ALWAYS_EXPANDED_TOOL_CALL_MARKERS` 不再生效。改用 `/tidy settings`，或写入 `settings.json`：`{ "tidy": { "groupTools": false } }` 让每次调用单独成框、`{ "tidy": { "alwaysShowTools": ["edit","write","…"] } }` 指定不折叠的工具、`{ "tidy": { "collapseTurns": "off" } }` 关闭整轮折叠、`{ "tidy": { "enabled": false } }` 完全关闭。注意整轮折叠（默认 `afterRun`）也会收起 `alwaysShowTools` 的 diff，可用 `/tidy turn` 或 `Ctrl+O` 展开 |
| `@mrclrchtr/supi-context` | `pi-context-view` | `/supi-context` 改为 `/context`；不再有 `context_report` 工具 |
| `pi-session-name` | `pi-autoname` | 标题由模型生成并会随任务更新；`/autoname` 手动重命名 |
| `pi-init` | 本仓库 `skills/init` | 无变化，`/skill:init` 照常可用 |

若曾单独安装上述旧包，请在 `pi config` 中禁用或 `pi remove`，避免与 preset 重复加载。移除 preset 后可删除 `~/.pi/agent/pi-autoname.json`、`~/.pi/agent/extensions/pi-context-view.json` 与 `settings.json` 中的 `tidy` 对象（如存在）。

### Preset 默认值

以下默认值由 `extensions/packages/preset-defaults.ts` 统一管理：仅在用户未做选择时写入对应 package 自己的全局配置文件（保留同文件的其他字段，格式损坏的文件不动）；全局、项目级或环境变量中的任何显式值都优先，且不会被覆盖。写入后各 package 的命令和诊断（如 `/fff-mode`）都如实反映配置来源。

| 设置 | preset 默认 | 写入位置 | 视为显式选择的来源 |
|---|---|---|---|
| FFF `mode` | `override` | `~/.pi/agent/pi-fff.json` | `--fff-mode`、`PI_FFF_MODE`、`pi-fff.json` 的 `mode` |
| readseek `overrideTools` | `["read","edit","write"]` | `~/.pi/agent/settings.json` 的 `readseek` | 全局或项目 `.pi/settings.json` 中任意 `readseek.overrideTools` 数组（含 `[]`） |
| pi-subagents `workflowsEnabled` | `false` | `~/.pi/agent/subagents.json` | 全局或项目 `subagents.json` 中的 `true`/`false` |
| Workflow `keywordTriggerEnabled` | `false` | workflow 全局 `settings.json` | 全局或项目 workflow 设置中的 `true`/`false` |
| pi-plan-mode `defaultPlanTools` | `read`、`readSeek_tree`/`_grep`、`mcp__readseek__def`/`_refs`/`_search`、`grep`、`find`、`ls`、`bash` | 只写 `<Pi agent 目录>/pi-plan-mode.json` | 该文件中任意 `defaultPlanTools` 数组（含 `[]`） |
| Pi 内置 MCP `autoEnableCodemode` | `false`（搭配 `tool_search` 兜底） | `<Pi agent 目录>/mcp.json` | 全局或受信任项目 `.pi/mcp.json` 中的 `autoEnableCodemode`（`true`/`false`）；`--tools +codemode` 与 `defaultTools` 中的 `+codemode` 也始终保留 |

- readseek：仅当原生二进制的 dylib 齐全时才写入默认值并注册 readseek；否则即使已有 `overrideTools` 设置也不接管，`read/edit/write` 保持 Pi built-ins，并提示 `brew install`，设置文件原样保留。要保留 built-ins，设置 `"readseek": { "overrideTools": [] }`；`grep` 不应加入该数组，它由 FFF 接管
- pi-subagents：关闭其 `SubagentWorkflow`，避免每次启动出现 workflow 冲突 warning（见 [tintinweb/pi-subagents#283](https://github.com/tintinweb/pi-subagents/issues/283)）；设为 `true` 可强制两套 workflow 并存，不推荐
- Workflow 关键词触发关闭不影响 `/workflows` 及已保存 workflow 的 slash commands
- pi-plan-mode：没有这个默认值时，Plan 的自动策略只放行 Pi 原生 `read`/`grep`/`find`/`ls` 与受限 `bash`/`powershell`，而 `read`/`grep`/`find` 已被 readseek/FFF 取代，`/plan` 会拒绝这些检查工具。编辑类工具始终被拦截。会话内用 `/plan tools` 选择的工具优先于该默认值
- pi-plan-mode 只读 `<Pi agent 目录>` 下的设置，没有 project 级覆盖层。preset 只写 `<Pi agent 目录>/pi-plan-mode.json`，且只在它是一个普通文件或还不存在时写；若该路径是符号链接（pi-plan-mode 用 `O_NOFOLLOW` 打开，本来就会忽略它）或只有旧的 `<Pi agent 目录>/plan-mode.json`，preset 一个字节都不写，旧文件继续生效。从旧版 preset 升级时，若普通文件 `pi-plan-mode.json` 的 `defaultPlanTools` 仍包含已下线的 `readSeek_def`/`_refs`/`_search`，preset 会将其就地替换为对应的 `mcp__readseek__*` 名称并保留其余配置与显式自定义（如 `[]`）。managed draft 需要 automatic 工具选择，并且 Pi 原生 `read`/`write`/`edit` 都处于激活状态；preset 写入的是显式工具列表，所以即使恢复了原生工具也不会开 draft，想要 draft 时在 `/plan tools` 里选
- Pi 内置 MCP：未设置 `autoEnableCodemode` 时，preset 写入 `false` 到 `<Pi agent 目录>/mcp.json`（保留已有的 `mcpServers` 及其他字段，格式损坏、非法 UTF-8 或类型非法的文件原样不动），并在存在可声明的间接（`codemode`/`deferred`）MCP 工具且 `codemode` 未激活时自动激活 `tool_search` 兜底（包括运行期延迟注册的 MCP server）。因参数名不被 provider 接受而被 Pi 降级的工具只能经 `codemode` 调用，不会误启 `tool_search`。若希望默认启用 `codemode`，可在 `mcp.json` 显式设 `"autoEnableCodemode": true` 或启动时传 `--tools +codemode`；若想关闭 preset 的 `tool_search` 兜底，可在 `settings.json` 配置 `"defaultTools": ["-tool_search"]`（仅影响 preset 兜底；如需连同 Pi 内置 `deferred` server 的自动启用一并禁用，请在命令行传 `--exclude-tools tool_search`，Pi SDK 不向扩展暴露 CLI `--tools -tool_search` 修饰符）；移除 preset 后可按需删除 `mcp.json` 中的该字段
- 大窗口自动压缩（`extensions/large-context-compaction.ts`，运行期默认，不写入配置文件）：当当前模型 `contextWindow >= 500_000` 且本轮正常结束并完成 `agent_before_settle` 边界提交后的投影上下文使用量达到 `min(300_000, floor(contextWindow * 0.5))` 时，在 `agent_settled`（未中止、空闲、无待发消息）内自动触发并等待 `ctx.compact()` 完成，避免 1M 窗口模型在默认 `reserveTokens = 16384` 下拖到 ~983k 才压缩导致长上下文退化或撞上 provider 1M 上限，同时不打断多轮工具调用、subagent 或后续自动追问；内置防重入与压缩失败 +50k token 退避保护。当 `/goal` 处于活跃续跑或完成报告交接中时，本扩展暂缓主动压缩，避免取消/失败的压缩撤销 Goal 续跑或完成报告凭据导致目标停滞（Goal 完成报告结束、暂停、阻塞或外部会话照常生效）。只要用户在全局或受信任项目 `settings.json` 中显式配置了 `compaction.enabled: false`、`compaction.reserveTokens` 或对应 `<provider>/<id>` 的 `compaction.modelOverrides`（虚拟模型同时检查投影中的实际物理模型），本扩展立即让位（针对其他模型的 `modelOverrides` 不影响当前大窗口模型）
- 修改上述配置后运行 `/reload`

## Preset maintenance skill

添加或移除 community extension 时使用：

```text
/skill:add-extension-to-1st-agent
```

该 SOP 覆盖 license/compatibility/ownership gate、thin adapter、README 同步、hoisted npm 安装、native binary、tarball size 与 clean-room smoke tests。

`npm run smoke` 在隔离的 `PI_CODING_AGENT_DIR` 中通过 Pi SDK 加载 preset，不访问网络、不调用模型，检查：

- 扩展加载无错误且与 `package.json#pi.extensions` 一致；工具无重名 owner
- 工具 prompt guidelines 不出现重复的 `name: name:` 前缀，`readSeek_grep` 不提示优先于 `grep`
- `PERSISTED_PRESET_DEFAULTS` 中每个默认值：全新安装时写入并生效（`read/edit/write` 归 readseek，`grep/find` 归 FFF）；已有显式值（全局、项目级、`PI_FFF_MODE`）时不覆盖、不写全局文件，且显式选择真正生效；同文件其他字段保留；格式损坏的配置文件原样不动
- `pi-tasks` 与 `pi-subagents` 的 RPC 协议版本匹配
- readseek 在临时文件上执行 read → anchored edit → write 与 `mcp__readseek__def` 导航，以及 macOS dylib 检测与 `otool -L` 一致（涵盖直接与间接 `@loader_path/` 同级库、符号链接 `READSEEK_BINARY` 与 Homebrew 路径）
- readseek 部分安装缺少间接 `@loader_path/libssl.3.dylib`、且已持久化 `overrideTools` 时，readseek 不注册任何工具，built-in `read` 仍可用，设置文件不被改写
- TUI 模式下 footer、editor chrome、working indicator 只由 `pi-everforest-tui` 设置，header 只由 `custom-header.ts` 设置，终端标题只由 `pi-autoname` 设置
- 立即执行 `/plan start`（MCP 尚未就绪）并在真实 turn 边界解析后，`read`、`readSeek_tree`、`mcp__readseek__def`、`grep`、只读 `bash` 被放行，`edit` 与 `touch` 被 Plan 自身策略拦截；旧版持久化 `readSeek_def`/`_refs`/`_search` 自动迁移为 `mcp__readseek__*` 并保留无关键；显式 `defaultPlanTools: []`（canonical 或只存在的旧 `plan-mode.json`）照常生效且不被 preset 遮蔽
- 启动 Pi 时显式设置的 `PI_CACHE_RETENTION=short` 不被 cache-optimizer 改成 long；cc-safety-net 的审计日志写在场景自己的临时 HOME，不写调用方的 `CC_SAFETY_NET_AUDIT_HOME`
- cc-safety-net 拦截 `git reset --hard`、`rm -rf ~`、`bash -c 'git push --force …'`，放行 `git status`、`ls`、`rm -rf ./build`
- 带自定义 proxy model 的 `models.json` 在 TUI 启动（cache-optimizer 加载）后逐字节不变
- MCP 默认关闭 `autoEnableCodemode`：配置间接 MCP server（含启动后延迟注册的 `pi.registerMcpServer()`）时自动写入 `autoEnableCodemode: false` 并启用 `tool_search` 兜底（无告警且可通过 `tool_search` 加载并调用工具）；被 Pi 降级的不可声明工具不误启 `tool_search`；显式 `autoEnableCodemode: true`、`--tools +codemode`、`defaultTools: ["-tool_search"]`、项目级覆盖、不可信项目隔离、非法 `type: "sse"` 覆盖及非法 UTF-8/类型配置均按预期保留
- 大窗口模型自动压缩：1M 窗口多轮工具调用超过 300k 时在整轮 `agent_settled`（`aborted=false`）内完成一次压缩且不打断工具循环；`agent_before_settle` 新增 `custom_message` 将投影上下文推过阈值时同样触发；500k 窗口在 249,999 不触发、250,000 触发；400k 模型不触发；取消/失败后按 +50k token 退避不死循环；真实 `/goal` 运行期间无论压缩被取消或放行，续跑均不被中断或重复，目标正常推进至 `complete`；显式 `compaction.enabled: false`、`compaction.reserveTokens` 与匹配的 `compaction.modelOverrides["<provider>/<id>"]`（含虚拟模型省略末条物理响应后的投影回退物理模型）均退出，其他模型的 `modelOverrides` 不影响当前模型
- 工具、命令集合及每个工具的 owner（`owners`）与 `scripts/smoke-surface.json` 快照一致，该快照是 tool ownership 的权威记录；有意变更时用 `npm run smoke -- --update` 更新快照，并在 diff 中审阅

## 发布

```bash
npm login
npm publish
```

发布前建议运行检查并确认包内容：

```bash
npm run check:outdated
npm run smoke
npm pack --dry-run
```

## License

MIT
