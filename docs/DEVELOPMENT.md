# Sigma Desk 开发说明

## 全局重要事项（每次必读）

- 本地发现、局域网/自建发现、云端目录和手动新增的聊天模型默认同时启用推理思考（`reasoning: true`）与图片输入（`input: ['text', 'image']`），用户可按需关闭。保留已配置模型和 Pi 返回的推理等级，不按硬件、模型名或参数量改写档位。实际推理由模型服务决定。
- 本地与云端共用 Pi 的会话、工具、技能、请求预算和执行状态。不拦截普通请求，不根据问候、文件类型等猜测工具列表，不从旧记录重设工具权限。只有用户明确要求纯文本续写时阻止工具执行。
- 「设置 → 个性化 → 上下文压缩（Pi）→ 增强压缩」默认关闭，所有模型沿用 Pi 原生压缩。开启后仅在 Pi 触发压缩且旧历史需要分段时，用当前会话模型总结。与自动压缩开关、长期记忆互相独立，不将本地历史交给其他模型。
- Pi 可能在确认 prompt 前先压缩长会话。保留原请求和停止入口，不自动重发。上下文容量使用当前会话的 contextUsage，不能用累计用量代替。分段只总结 Pi 选出的旧历史，用当前模型，保留近期原文及原会话文件，全部成功后才由 Pi 追加压缩记录。
- 摘要可能丢失代号、误判完成情况。分段合并后另附有限的历史用户原话（优先较新短消息，最多 2048 字节且不超过单段预算四分之一），不将摘要或用户要求作为已执行凭据。复测时应核对摘要中的代码、路径和更正，以及压缩后回答的 stopReason。
- 压缩提示和字数限制放在摘要请求的系统消息中，用户消息只装历史材料，段号只用于界面。混在一起会让小模型把“总结第几段”误记成用户任务。
- Pi 的「设置 → 配置 → 模型 → 对话模型 → 发现模型」默认只在启动时检查本机回环地址的预设端口和用户补充的端口，可关闭。自动检测不访问局域网、不跟随重定向、不发送已有密钥。只在 `models.json` 中新增本地提供商或补充托管提供商的新模型，不切换默认模型、不自动启动服务。「局域网 / 自建」页签适用于家用独立主机、NAS、内网或公网自建的 OpenAI 兼容服务：仅在用户主动点击「自动扫描局域网」时探测本地私有网段（RFC1918 / CGNAT）及 ARP 邻居的常见推理端口（并自动识别 401/403 需密钥服务），同时也支持手动填写地址获取目录，导入选模保存后作为普通 Pi 提供商使用。
- Sigma Desk 由 Electron 主进程和 React 渲染进程组成。主进程及 CLI 适配器位于 `electron/`，渲染界面位于 `src/`。渲染进程通过 `electron/preload.ts` 暴露的 `window.piDesktop` 访问主进程能力。
- 开发时使用 `npm run dev`。`启动.bat` 优先加载已有的 `dist/` 和 `dist-electron/`。`npm run dist:win` 生成带图标和快捷方式的 Windows x64 安装包。安装版保留外部 CLI 可读的扩展文件，并从用户自己的配置目录读取账户和凭证。应用启用单实例锁与系统托盘（`electron/main.ts`）：点击窗口关闭默认隐藏至系统托盘保持后台桥接与会话运行，单击/双击托盘图标或再次启动应用可恢复窗口，右键托盘菜单可彻底退出。
- 应用内更新仅在 Windows x64 安装版启用，使用 `electron-builder.yml` 配置的公开 GitHub Releases。下载和重启安装分别由用户确认，退出应用时不会自动安装。保持应用 ID 和用户数据目录兼容，以支持覆盖升级。
- 诊断日志只保存程序状态、耗时及预定义错误分类。分享由用户操作，应用在准备 GitHub 反馈时只复制报告并打开公开问题页。
- Windows x64 的 Paraformer-zh 离线语音模型按需安装到 `<userData>/voice-runtime`。模型资产独立发布，安装前由用户确认，验证 SHA-256 后解压；应用升级沿用用户数据目录。
- 对话由 `src/App.tsx` 汇总 CLI 事件和历史会话记录。会话及应用设置保存在 Electron 用户数据目录，渲染层改动应兼容既有记录。Codex 与 Antigravity 写入本地 `.jsonl` 会话时均补齐 `usage.totalTokens` 与 `usage.cost`，且 `electron/pi-rpc.ts` 启动前会自动修复历史跨 CLI 会话中缺失 `usage` 的助手消息，避免切换回 Pi 时报 `reading 'totalTokens'`。
- 运行过程按事件顺序保留公开说明、工具和最终答复。模型静默时可用实际任务步骤作为进展。明确的 PDF 转 Excel 请求可先显示标注为「预计步骤」的提示卡，收到正式计划后替换，预计步骤不写入历史。普通工具命令、文件扩展名和思考文字不触发生图或生视频进度卡。
- Pi CLI 会以 `--no-skills` 启动。由 Sigma Desk 管理并启用的 Skill 通过显式参数传入。
- Windows 首次启动时，Pi 检测与会话共用 CLI 启动解析。手动设置路径优先，其次查找 PATH 和 npm 安装。若找不到全局命令，再查找用户 Pi 数据目录下的 `bin/pi-cli.mjs`，默认是 `~/.pi/agent/bin/pi-cli.mjs`，也支持绝对路径形式的 `PI_CODING_AGENT_DIR`。脚本由 Node 启动，兼容中文和空格路径。
- Codex 的本机登录状态以同一 CLI 的 `codex login status` 为准，沿用 CLI 实际使用的 `CODEX_HOME` 和凭据存储。检测页区分 CLI 已登录、API Key 已配置和服务通过验证。退出由 CLI 处理当前凭据目录。
- Pi 核心扩展与目标步骤卡（`electron/pi-desk-core-extension.mjs`、`electron/desk-bridge.ts`、`src/components/MessageItem.tsx`）：Pi 会话默认加载 `pi-desk-core-extension.mjs`（除非关闭扩展），提供原生 `update_steps` 任务步骤规划工具以及本地认证桥接工具（`sigma_discover_skills`、`sigma_save_skill`、`sigma_set_skill_scope`、`sigma_import_skill`、`sigma_save_rule`、`sigma_memory_read`、`sigma_memory_write`、`sigma_session_search`、`sigma_manage_conversations`、`sigma_save_automation`），工具落盘后通过 `store:changed` 实时刷新界面。聊天步骤卡仅渲染真实结构化目标步骤（`update_steps` / Codex `update_plan` / Claude `TodoWrite` / ACP `plan_update`），不再把底层 Shell 命令流水冒充为目标步骤。
- 自动学习与长期记忆系统（`electron/memory-manager.ts`、`src/components/MemoryPersonalizationPanel.tsx`、`src/components/OptionDropdown.tsx`）：参考 Hermes-Agent（`USER.md` + `MEMORY.md` + 跨会话检索）与 Codex（两阶段记忆提炼与脱敏、工具聊天开关、个性化设置），在 `<userData>/pi-desk/memory/` 维护跨 CLI 唯一真相源并同步生成 `USER.md` / `MEMORY.md` / `memory_summary.md`，统一注入 Pi 与全部外部 CLI，支持一键导入同步 `~/.codex/memories`、`AGENTS.md`、`~/.claude/CLAUDE.md`；「设置 → 个性化」使用浮动卡片下拉（`OptionDropdown`）与标准开关管理记忆与回复风格。
- 对话提问卡（`electron/user-question.ts`、`src/components/ExtensionUIDialog.tsx`）：Pi 与 Codex 在聊天输入框上方逐题显示选项。点选或跳过后直接进入下一题，最后一题自动发回原会话和请求 ID。结束、取消或断连时清理待回答状态。
- 浏览器代理与链接打开方式分别配置。Desk 使用自带扩展连接 Chrome / Edge 现有标签页，或经 Electron CDP 控制右侧内置网页。会话必须选择具体标签页，连接失效时重新选择。第三方 MCP 配置按各自清单处理。
- 外观设置与账户信息（`src/appearance.ts`、`src/components/AppearanceSettingsPanel.tsx`、`src/components/OptionDropdown.tsx`、`src/components/SettingsSidebar.tsx`、`src/components/SettingsView.tsx`）：在「设置 → 应用 → 外观」支持配置对话步骤详情（默认/详细）、主题（跟随系统/浅色/深色）、对比度（默认/高对比度）、字体与字号（12–18px）、7 套全中文浅色预设与 7 套全中文深色预设（对照 Antigravity 预设谱系并按 Quiet UI 低饱和护眼与 AAA 高对比标准精修，下拉菜单带双色预览点，并兼容旧版预设 ID 映射与回退）、背景/前景/强调色自定义（含代码预览）、对话宽度（窄屏/默认/宽屏/铺满）及屏幕阅读器模式；配置落盘至 `settings.appearance` 并实时通过 `--bg-canvas / --bg-elevated / --bg-canvas-alpha0 / --bg-subtle / --bg-hover` 等语义 CSS 变量与 `data-theme / data-contrast / data-screen-reader` 全局生效（含底部输入区渐变与浮层/弹窗/设置卡/扩展面板，杜绝切色后出现白块缺色）。「设置 → 账户」不再提供单独的头像缩写项（由姓名首字自动生成），底部展示当前软件版本号（`app:get-version`）并提供「检查更新」入口。
- 图片上下文防爆满与未配凭证 MCP 防误启（`electron/media-gen.ts`、`electron/pi-rpc.ts`、`electron/plugins-manager.ts`）：生图落盘 `.sigma-media/` 后不再将多 MB 图片 Base64 重复写入 `.jsonl` 助手消息，且 `sanitizeSessionFileForPi` 启动时自动清理既有历史助手消息里的冗余大 Base64；带必填环境变量的 stdio MCP 插件在凭证未填完前不写入 `~/.pi/agent/mcp.json`，并在启动时自动清理失效项，避免误报 `MCP connection closed`。
- 内置技能库按 6 类提供 19 个可编辑技能，使用 `settings.seededBuiltinSkillIds` 记住已预装项。升级只更新已知默认正文或已识别的旧操作章节，保留启用状态、作用域、自定义内容和已删除项。技能查询只检索，Pi 中需要新增、导入或修改设置时按用户的明确指令执行，未明确时可通过对话卡确认具体操作。
- Git 由用户按项目启用，已有和新项目默认停用。右键项目选择「启用 Git」可接入已有仓库，初始化新仓库需在确认窗口点「初始化并启用」。停用只关闭 Sigma Desk 的 Git 集成。更换项目目录后需对新目录重新启用。
- 变更卡的「查看变更」按会话和记录 ID 打开历史 Diff。启用 Git 后可输入 `/review` 选择范围，审查沿用来源代理并在独立只读会话运行。无初始提交的仓库可审查未提交变更。
- 用量统计性能与归并修复（`electron/usage-stats.ts`、`src/components/UsageAnalyticsView.tsx`）：引入按会话文件 `mtime/size` 缓存解析结果及前端即时缓存 + 额度查询解耦消除打开卡顿；修复 `resolveCanonicalMediaAttribution` 漏判 `未记录提供商` 并在汇总阶段自动合并同类未归属图片桶（彻底解决 `MiniMax-H3-Image` 等重复分裂问题）。
- 「插件与技能」支持从左侧功能图标栏（`Blocks` 方块图标）进入独立工作区（左侧为 `ExtensionsSidebar` 自定义导航，包含插件、技能、规则与已安装插件列表），也可在「设置 → 应用 → 插件与技能」中原位管理，不会跳离设置界面。聊天侧栏顶部仅保留「新聊天」，不放置插件入口。
- 插件市场、已安装插件、技能和规则（Rules）数据保存在 Electron 用户数据目录的 `pi-desk` 下。内置插件市场（`electron/plugin-catalog.ts`）按 Google Workspace、Build with Google、开发与云平台、设计与团队协作提供主流生态厂商插件，安装/启停时自动将关联 MCP 服务同步写入 `~/.pi/agent/mcp.json`（并在详情内配置凭证环境变量）。外部插件和 GitHub 技能下载后默认停用。规则（Rules）分为全局规则与项目规则，启用后自动注入 Pi 与各外部 CLI 上下文。
- 远程 MCP 与外部 CLI 登录在后台运行并打开系统浏览器；Pi 订阅 OAuth 登录由 `electron/main.ts` 拉起 `electron/pi-oauth-worker.mjs` 直接加载本机 `@earendil-works/pi-coding-agent` 的 `ModelRuntime.login()`（免弹终端），收到授权地址或设备码后通过 `shell.openExternal` 直接跳转浏览器并在 `PiConfigManager.tsx` 呈现进度、设备码与回调码回填，登录写入 `auth.json` 后自动同步状态并重载活跃会话。外部 CLI 的提供方添加与登录向导（`src/components/AgentProvidersPanel.tsx` 与 `src/index.css`）遵循功能极简与克制美学：无外框水平步骤条、扁平化身份状态头（带原地刷新与连接测试反馈）、复用 `.appearance-segmented` 分段切换官方登录与 API Key，并按未安装 / 未登录 / 已认证动态收敛为单一主按钮与渐进式展开。远程 MCP 状态以 Pi 实际写入的 `mcp-auth.json` 为准，登录完成与重启后均从同一文件读取。Pi 数据目录支持 `PI_CODING_AGENT_DIR`，默认是 `~/.pi/agent`。
- 自定义模型与提供商（`~/.pi/agent/models.json`）：当某个提供商显式配置了非空 `models` 列表时，`electron/pi-rpc.ts` 的 `filterModelsByModelsJson` 会严格按该列表过滤对话下拉框中的模型，避免与 Pi 内置同名提供商目录混杂；`PiConfigManager.tsx` 的模型列表采用统一细线列表容器与单行水平对齐排版（左侧为模型名称/ID 与上下文规格，右侧为无重框的「推理 / 图片」柔和强调色开关、`1px` 细竖线分隔、原地显示耗时的「测试」按钮以及直达一键删除的柔和灰垃圾桶按钮——悬停时再转浅红提示，兼顾高频直达与视觉清爽）。
- 用量费用保留原始币种，切换显示币种时统一折算。官网单价使用设置中的默认 CLI 与其默认模型。Token 与按图计费的媒体用量分开统计。
- 生图和生视频在「设置 → 模型」中按提供商配置，支持复用地址和 Key、自动识别接口及从提示词推断画幅。`@image` / `@video` 直接调用配置的模型。Pi 中要求先问答的任务先进入对话，收齐答案后可通过 `sigma_generate_image` 使用 Desk 生图配置。只有明确支持媒体输出的能力声明或已知生图型号可跳过普通直出路由。外部 CLI 使用各自的工具。
- 用量统计与单价核算（`electron/usage-stats.ts`、`electron/usage-rate-rules.ts`、`electron/usage-pricing.ts`、`src/components/UsageAnalyticsView.tsx`）：自动将历史更名或缺失的提供商归并到当前已配置提供商（消除重复模型行与 `未记录提供商`），并将对话 Token 费用与生图费用合并按**提供商分类**折叠汇总；「更新官网单价」同时支持对话模型的多档阶梯分段计价（`tiers`）与图片模型的按张/分档/按 Token 官网单价查询，并支持在界面上直接编辑对话模型与图片模型的自定义单价。

## 核心设计特点

1. **Codex 极简浅色工作台**
   - 无边框自定义标题栏（`Ctrl+Shift+S` 折叠侧栏、历史会话前进/后退、简洁菜单与原生窗口控制）。
   - 三栏结构：48px 左侧功能图标栏 + 264px 项目/会话树侧边栏（支持置顶项目、筛选、搜索、多会话展开）+ 纯白圆角对话画布 + 可折叠右侧面板（Git Diff 审阅、项目文件树、Pi 会话分支树、快捷终端）。
   - 左侧功能图标栏与相邻栏之间用一条浅色竖线分隔（`src/index.css` 的 `.icon-rail::after`），不占用布局宽度。
   - `src/components/IconRail.tsx` 的左下角齿轮直接打开「设置 → 账户」。
   - 项目侧栏（`src/components/Sidebar.tsx`）通过「项目」标题右侧的 `+` 打开项目创建/添加窗口，或直接拖入本地文件夹；侧栏底部不重复放置「添加本地项目」按钮。非当前查看的会话在后台运行完成后，行尾时间位显示 Antigravity 风格浅蓝光晕圆点（`completedThreadIds` / `.thread-row-completed`），悬停时让位给操作按钮，切换查看或重新发起运行时自动清除。
   - **Windows 防目录占用与已删除项目灰显**（`electron/process-utils.ts`、`electron/codex-rpc.ts`、`electron/agy-acp.ts`、`electron/pi-rpc.ts`、`electron/pi-desk-core-extension.mjs`、`electron/main.ts`、`src/components/Sidebar.tsx`、`src/components/ChatView.tsx`）：Codex 与 ACP 服务端进程统一以安全中立目录（`getSafeNeutralCwd()`）启动并仅在 JSON-RPC 会话参数传递项目路径，不再持有项目目录 OS 句柄；Pi 核心扩展在每轮 `agent_end` 后立即 `process.chdir(os.homedir())` 释放当前进程句柄、`before_agent_start` 时恢复，且 `PiRpcManager` 在闲置 3.5s、切换会话或主窗口失焦/隐藏/最小化（`blur`/`hide`/`minimize`）时自动调用 `releaseIdleRuntimes` 并通过 `terminateChildProcessTree`（Windows 使用 `taskkill /PID /T /F`）清理子进程树（含 stdio MCP 子进程），保证用户在资源管理器中可随时删除或重命名项目文件夹，不触发「文件夹正在使用」。渲染层通过无句柄的 `project:check-existence`（在项目变化、窗口重新聚焦及低频可见轮询时检查，严禁对项目目录调用 `fs.watch`）实时识别已删除或移动的项目文件夹：侧栏中该项目图标与名称自动灰显并提示路径失效（新建对话置灰禁用，右键支持更改项目目录或移除），其下历史对话保持正常可点击查看（跳过连接 CLI、直接读取本地 `.jsonl` 缓存并在输入区上方显示柔和提示条）。可运行 `node --test scripts/process-folder-lock.test.mjs` 验证目录存在检测与进程树释放后立即可删除。
   - 干净对话流：浅蓝用户气泡、无冗余外框的助手排版；用户消息下方提供「复制消息」与 Antigravity 风格的「撤回到此处」（`MessageItem.tsx` / `App.tsx` / `electron/main.ts` / `electron/workspace-changes.ts`）：点击后弹出轻量确认窗，展示该节点之后可回滚的本地文件改动（基于每轮 `beginTurn` 保存的 `beforeFiles` 快照，支持还原修改/删除并移除新增文件），确认后跨引擎（Pi `fork` / 外部 CLI 截断 `.jsonl` 并重置外部会话 ID）撤回对话、按勾选项还原本地文件，并将原消息文字与图片附件回填到底部输入框自动聚焦；「思考中 / 用时」和「N/M 步骤」分别控制运行日志与任务步骤，有文件变更的回复下方提供审阅卡。
   - 底部 Codex 悬浮输入卡片：附件/粘贴截图、权限模式切换（帮我批准 / 自动信任 / 只读审查）、实时上下文 Token 占用环（点击一键 `/compact`）、模型与思考强度选择器、运行中随时引导（`Steer`）或排队追问（`Follow-up`）。

2. **插件库与自定义技能**
   - 左栏的「插件」打开独立工作区。插件库支持搜索、分类和离线安装，已安装页可查看资源、启停与卸载插件。
   - 技能页支持新建、编辑、本地目录或 Markdown 副本导入、扫描常用技能目录，以及从 GitHub 下载。技能既可以用表单编辑，也可以直接修改 `SKILL.md`。
   - 技能可设为通用或指定 CLI，支持全局开关、项目覆盖（跟随全局、强制启用、强制关闭）和 `/skill:名称` 手动调用。插件技能可复制到「我的技能」独立修改。同名时优先使用当前项目和 CLI 可用的独立技能。

## 源码开发与打包

- 新版提示沿用 Windows x64 安装版更新流程。`electron/app-updates.ts` 验证新版本安装包清单后才保存版本并通知 `electron/main.ts`。通过 preload 的 `getUpdateVersion`、`onUpdateVersion` 同步到 `App.tsx`、`IconRail.tsx` 和账户页。左侧栏在设置齿轮正上方单独显示圆形向上箭头，点击打开更新确认，齿轮保持原有功能。稍后下载或安装时保留更新按钮，确认无新版时隐藏。开发版不显示该按钮，测试用 `node --test scripts/app-updates.test.mjs`。
源码开发需要 Node.js 22 或更高版本以及 npm。在仓库根目录运行。

```powershell
npm ci
npm run dev
```

检查代码并生成 Windows 安装包。

```powershell
npm run typecheck
npm test
npm run dist:win
```

`npm run dist:win` 将安装包写入 `release/`。`electron-builder.yml` 定义安装和快捷方式，`assets/` 存放应用图标。打包清单包含构建产物及许可文件，CLI 账户、API Key、会话和本地语音模型由用户各自配置。

### 发布可应用内更新的版本

1. 提升 `package.json` 和 `package-lock.json` 的版本号并构建 Windows 安装包。Windows CI 的构建产物也可用于发布。
2. 在 GitHub Releases 为对应 `v版本号` 建立稳定版草稿，上传**同一次构建**生成的 `Sigma-Desk-*-windows-x64-setup.exe`、其 `.blockmap` 和 `latest.yml`，核对版本后再发布。`npm run dist:win` 只构建文件。GitHub Actions 也只归档构建产物。
3. `electron/app-updates.ts` 串行处理检查、下载和安装，检查安装包名称与版本，下载校验由 `electron-updater` 执行。开发运行跳过启动检查。确认后若仍有对话或媒体任务运行，应先等待任务结束，再从「帮助 → 检查更新」安装。

找不到 `latest.yml` 时检查最新稳定版 Release 的附件，未发布的草稿和预览版不会送达稳定版用户。v0.1.0 需先手动覆盖安装一次。当前安装包沿用未签名的发布方式，同时使用 GitHub 发布源和 `latest.yml` 中的 SHA-512 校验下载完整性。

贡献代码前请运行类型检查和测试。提交问题时请附复现步骤，并对日志中的账户、凭证和本地路径脱敏。项目源代码采用 [MIT 许可证](../LICENSE)，第三方组件的许可见 [第三方声明](../THIRD_PARTY_NOTICES.md)。

## 项目侧栏会话标题

- `src/components/SidebarThreadTitle.tsx` 仅在标题实际溢出且悬停或键盘聚焦约 400ms 后，显示包含完整标题、最近更新时间和项目名的预览卡；标题在原行内横向往返滚动，不移动 CLI 标签或归档按钮。短标题不会弹出预览。
- 预览卡通过 Portal 放到侧栏外，避免被项目列表裁切；退出预览区域、滚动列表或按 Esc 可收起。开启系统「减少动画」时保留预览，不滚动标题。排查时可拖窄侧栏，分别检查长短标题、列表底部的浮层位置和右键菜单。

## 新聊天设置与首条消息

- 本机目录由 `electron/model-discovery.ts` 统一定义。`electron/local-models.ts` 并行读取 Ollama 11434 的 `/api/tags` 与 LM Studio 1234、llama.cpp 8080、vLLM 8000、[KoboldCpp](https://github.com/LostRuins/koboldcpp.net/blob/main/src/content/docs/docs/api/connect-apps.mdoc) 5001、[Xinference](https://inference.readthedocs.io/en/v4.2.0/user_guide/client_api.html) 9997、[SGLang](https://github.com/sgl-project/sglang/blob/main/docs/docs/get-started/install.mdx) 30000 的 `/v1/models`。`settings.localModelPorts` 可补充最多 16 个 OpenAI 兼容端口，主进程只接受 1–65535 的整数并去重。每个请求限时 1.5 秒、上限 1 MiB。停止服务、移除端口都不会删除已有模型。要永久删除托管项，先关闭自动检测或移除额外端口。服务应已启动且模型可见，回环地址本身不保证代理的上游也在本机。
- `src/components/ModelDiscovery.tsx` 在提供商标题处展开（顶部模型分类切换条通过 `.pi-model-category-tabs-wrap` 在 820px 内容列内居中），拆分为「本机服务」与「局域网 / 自建」两栏。本机额外端口须点击「保存并检测」。「局域网 / 自建」栏支持点击「自动扫描局域网」（`pi:discover-lan-models` → `electron/local-models.ts` 的 `discoverLanModels`，仅限手动触发、仅探测私有内网 IPv4，跳过本机 IP 与公网地址，发现后可一键导入或为需鉴权服务填入地址），并保留手动地址 + 可选 API Key 表单（`pi-config:fetch-provider-models` 的 `serverDiscovery` 模式只请求指定目录，不跟随重定向；只填主机时补 `/v1`，网关自带路径时保留前缀）。`PiConfigManager.tsx` 复用提供商草稿和选模流程，无密钥时沿用 Pi 占位值。401/403 核对 Key 与权限，其他错误先核对网络、服务监听地址（如是否监听 `0.0.0.0`）、证书、路径和模型列表接口。已有提供商在原条目刷新，启动不扫描局域网。
- `electron/pi-rpc.ts` 的 `scanLocalModels` 在启动和首次打开 Pi 会话时共用一次检测。若先打开 Desk 再安装 Pi，返回窗口时重试。后启动的服务可用 `PiConfigManager.tsx` 的「重新检测」。若发现模型，`App.tsx` 同步新聊天的模型缓存。手动检测新增模型后只释放空闲的 Pi 进程。排查时核对 `PI_CODING_AGENT_DIR`、`pi --list-models` 和本地服务实际上下文，运行 `node --test scripts/local-models.test.mjs`。模型、运行时和用户配置不提交仓库。
- 输入框中显式选择的 CLI、模型和推理等级，由 `src/App.tsx` 保存在本地 `pi_desk_recent_chat_preferences_v1`，重启可恢复；模型按 CLI、提供商和模型 ID 匹配，推理等级按 CLI 记忆。打开历史会话不会覆盖最近选择。首次使用或上次 CLI 已停用时回退到应用默认 CLI。
- `src/chat-preferences.ts` 根据缓存预览新聊天的模型与推理等级。创建新聊天后，CLI 连接期间先验证模型是否仍可用，再应用模型及其支持的推理等级，完成后才发出首条文本消息；不对历史会话、审查任务或自动化强行套用这组偏好。模型已移除或推理等级不再受支持时使用 CLI 当前可用设置。排查时依次验证「在输入框选模型和推理等级 → 新聊天 → 发送首条消息」，再重启验证；同时切回历史会话确认原设置不被改写。

- `src/App.tsx` 用创建接口返回的会话数据更新侧栏，并在同一次渲染切入已含首条消息的时间线，不等待全量刷新。`src/chat-startup.ts` 只等 CLI 就绪及需要继承的模型和推理等级，随后提交首条消息；命令列表、会话标题等在后台同步，跳过新会话的历史回读和初始统计，首轮结束后正常刷新统计。发送前点停止不会再发出首条消息。已有会话回读不变。
- `src/components/ChatView.tsx` 在没有流式助手消息时显示启动、准备或等待回复的提示，新旧会话都适用。排查时可延迟 CLI 连接、命令列表或首个流式事件：用户消息和等待提示应及时显示；命令列表未返回也能提交请求，收到助手消息后让位给实际运行日志，不出现旧消息或项目推荐卡。工作区变更仍需在发出请求之前保留基线，避免漏记本轮早期文件改动。

- `electron/cli-engines.ts` 对每个提供方分别执行检测并限制等待时间。异常或超时以该项「检测失败」返回，其他 CLI 的检测结果仍可显示。`src/cli-detection.ts` 给设置页的检测请求设定等待上限，失败后可点击重新检测。跨电脑排查时可先在本机终端检查 CLI 版本，再检查应用中的自定义可执行路径。运行 `node --test scripts/cli-detection.test.mjs` 可验证单项失败、超时与未安装的区别。
- `electron/pi-launch.ts` 统一提供 Pi 的版本检测、RPC 会话和 npm 安装包登录模块路径。新版安装包须使用 `package.json` 的 `bin.pi`，例如 `dist/bundle/cli.js`。看到「Pi CLI 启动失败」时，先检查本机 Node.js 版本。验证干净启动时，使用新目录作为 `--user-data-dir` 和 `PI_CODING_AGENT_DIR`，保留实际安装的 Pi CLI，并从测试进程的 PATH 移除 npm 用户目录，验证 Pi 仍可识别并完成 RPC 握手。
- Pi 可执行版本、模型配置和聊天选用的引擎是独立状态。设置页按可执行版本计入「已安装」。没有已保存凭据时显示「已安装 · 待配置模型」，引导在 Pi 运行 `/login` 或在配置页填写 API Key。若当前聊天选用未安装的 Codex，可在输入框切到 Pi，并在账户页调整新聊天的默认 CLI。排查时以同一 Windows 用户下的 `pi --version` 和 `pi --list-models` 分别核对版本与可用模型。
- `electron/cli-engines.ts` 在 Codex 授权进程退出后再次核对 CLI 状态。`electron/codex-rpc.ts` 的「测试连接」读取 `account/read` 判断是否需要认证，ChatGPT 登录再读取服务侧额度。API Key 在模型请求时验证。回归覆盖另一个配置目录留有旧凭据、退出码为零但没有有效登录、已配置但未验证的 Key，以及服务返回 401。

## 诊断日志

- 「设置 → 数据与隐私 → 诊断日志」支持查看、运行 CLI 检测、复制或导出 TXT，以及打开 GitHub 反馈。GitHub 入口由用户确认，报告留在剪贴板，由用户检查后决定是否提交。
- `electron/diagnostics.ts` 将最近 7 天且最多 250 条结构化事件保存在 `<userData>/pi-desk/diagnostics.json`，以原子替换写入。报告仅包含应用与系统版本、CLI 版本、已知提供方类型、操作状态、错误分类和耗时。
- `electron/main.ts` 记录 CLI 检测、测试和会话连接失败，以及离线模型安装。`electron/app-updates.ts` 记录应用更新检查、下载及启动安装的结果。在出现检测卡住的设备上，可从日志页运行 CLI 检测，再分享报告供排查。

## 聊天速度统计

- 「设置 → 应用 → 外观 → 对话」提供单行 **会话统计** 三段切换（`关闭` / `仪表` / `摘要条`，对应 `appearance.telemetryEnabled` 与 `appearance.telemetryMode`，默认开启为 **`摘要条`**）。
- **摘要条模式（默认）**：沿用输入框下方单行摘要条，点击同样可展开完整的会话统计详情浮卡。
- **仪表模式**：`SessionTelemetryWidget.tsx` 在输入区右侧工具栏（上下文环左侧）呈现紧凑速度计（尚无本次运行测速样本时仅显示简洁速度计图标，有测速数据时绿色高亮显示 `≈N tok/s`；容器窄于 540px 自动折叠为纯图标），不再在输入框下方占用整行文字条，并通过 `.composer-container.is-compact-bottom` 让整个输入框更贴底。点击仪表打开精简详情浮卡（展示轮次/工具、当前模型、累计 Token、参考费用、平均/峰值速度、≥2 轮样本时的「近期吞吐与缓存」折线图、缓存命中，以及默认折叠的「更多统计」明细）。选择「关闭」时隐藏统计并保持输入框贴底。
- `Composer.tsx` 与 `src/index.css` 用 `.composer-inner` 的实际宽度适配工具栏。模型名可省略，保留悬停全名和固定尺寸的操作按钮。316–455px 时批准模式显示为带标签的图标，315px 及以下工具栏分两行。720px 及以下隐藏全空的计时占位，有测速数据时另起一行。排查时要拖动审阅面板改变聊天列宽，不能只检查窗口宽度。
- `src/App.tsx` 从发起请求开始计时，在收到首个非空文本、推理或工具参数增量时记首 token；工具启动、完成消息和会话累计用量不能代替增量。回复用时包含等待和工具耗时，从发起请求算到运行结束。
- `src/thread-telemetry.ts` 仅用实际收到的流式增量估算速度：不把首包批量内容算进测速，工具执行前关停当前采样窗口，样本不足显示「—」。收到有效样本后实时显示会话加权均速与峰值速度（含本轮已采到的有效区间），结束时将本轮样本记入累计值及最多 16 轮的近期历史（`history`，附带当时缓存命中率）；历史会话文件没记录流式时间，不用消息时间戳或全会话 token 总量反推速度。切换回来仍保留本次应用运行中已采集的该会话数据。
- 统计展示统一使用「≈」标注估算速度，与提供方统计的输入 / 输出 token 总量分开。可用 `node --test scripts/thread-telemetry.test.mjs` 回归测试批量首包、工具间隔、峰值速度与近期历史。

## 对话提问卡

- `electron/pi-desk-core-extension.mjs` 注册 `sigma_ask_user`，通过 Pi 的 `ctx.ui.select` 发出题目。`question` 和 `options` 继续支持单题，独立问题可用 `questions` 在同一请求传入，后续依赖回答的问题另发请求；每个选项支持 `recommended: true`（系统提示词也会引导模型将唯一推荐项置顶并标记，且不在题干内手写 `1)` 等序号）。`electron/user-question.ts` 会剥离题干自带的 `3)` / `（2）` / `1. ` 等题号前缀（保护 `4.15` 这类日期数字），识别 `recommended: true` 或选项文案中的 `（推荐）/(Recommended)` 并自动将唯一推荐项置顶，同时保持原始 `label` 供协议回传校验；`ExtensionUIDialog.tsx` 在多题卡片中统一以 GPT 风格 `1.`、`2.`、`3.` 编号（单题不加编号），使用带细边框圆角方框数字键帽并在推荐项文案末尾统一追加 `（推荐）`（去重原有前后缀）。此外 `pi-desk-core-extension.mjs` 要求多步任务在**首个实际操作之前调用 `update_steps`**（第 1 步 `in_progress`）并仅在开场与每阶段切换时输出 1–2 句简短播报，同阶段内的中间工具调用保持静默，避免流程卡延迟出现与过程文字冗余。`electron/pi-rpc.ts` 回传单题答案或按题序排列的题目与答案。关闭 Pi 扩展后该工具不可用。
- `electron/codex-rpc.ts` 为对话 app-server 启用 `default_mode_request_user_input`，支持单次请求中的多题、选项说明和协议允许的自填项。`src/App.tsx` 按会话和请求 ID 排队，`ExtensionUIDialog.tsx` 每次显示一题，默认折叠选项说明，支持返回修改、数字键点选、自填回车和发送失败后重试。跳过以空答案列表回传，Pi 单题报告 `skipped: true`、批量请求中该题的 `answer` 为 `null`。关闭卡片仍取消整个请求。
- 题目和选项过长时中间区域滚动，底栏保持可见。问答麦克风复用 `Composer.tsx` 的语音设置与录音流程，转写结果写入当前题的自填栏，停录后可编辑再发送。问答关闭时停止为该题录音。ACP 的权限确认继续使用原有界面。

## 浏览器代理连接

- 构建后，Chrome / Edge 扩展位于 `dist-electron/browser-extension/`（含 `icons/` 下的 16/32/48/128 PNG 图标）。「设置 → 应用 → 浏览器」选择对应浏览器并打开目录。在 `chrome://extensions` 或 `edge://extensions` 开启开发人员模式并加载目录，然后在扩展图标中填入 Desk 的一次性连接码。配对凭证随浏览器配置保存，Desk 解除配对后会通过签名校验 `401` 通知扩展自动清除凭证（扩展长轮询断连会快速退避重连，并以 30 秒 alarm 作为唤醒兜底）。桥接只监听 `127.0.0.1:18764`，端口冲突会在设置中显示。外部网页主框架及同源 iframe 使用扩展的隔离世界接口；当前活跃标签优先用 `captureVisibleTab` 截图（免挂调试器），后台标签截图和经确认的脚本使用扩展的 debugger 接口；`navigate` 会等待页面加载完成并在 `/result` 中同步回传最新标签列表。
- 聊天输入框左下角移除常驻地球图标，统一收敛进 **`+`（添加上下文）** 菜单（`Composer.tsx`、`BrowserTargetPicker.tsx`、`src/slash-actions.ts`）：支持按 Antigravity 风格依次选择「文件 / 文件夹 / `@` 提及 / `/` 操作 / 浏览器」；其中「浏览器」在菜单内切换至标签页绑定面板（活跃标签置顶并带「当前」标记，超过 5 个时支持搜索，通过 `browser:state-changed` 实时同步状态，新聊天填写首条消息前也能选定），已绑定标签页会在输入框上方附件区显示可点击切换或一键解除的胶囊标签。
- **`/` 操作与已启用技能**（`src/slash-actions.ts`、`Composer.tsx`、`App.tsx`、`SideChat.tsx`）：输入 `/` 或点击 `+ → 操作` 弹出宽幅单行滚动列表（支持键盘 `↑/↓/Tab/Enter/Esc`），内置 11 项快捷操作并自动合并当前引擎/项目已启用的全部 `managedSkills` 与 RPC 命令（含来源标注）：`/btw`（发起不打断主对话的右侧边聊天，支持直接带问题发送）、`/goal`（持续自主推进直到目标达成）、`/compact`（立即压缩上下文）、`/schedule`（无参直达自动化页，带参数交由 `sigma_save_automation` 创建定时计划）、`/browser`（调用 `sigma_browser` 处理网页任务）、`/plan`（先调研规划待确认再实施）、`/grill-me`（调用 `sigma_ask_user` 交互式访谈对齐方案）、`/teamwork`（自动开启智能体团队协作并按多角色分工）、`/learn`（复盘沉淀为技能/规则/记忆）、`/boost`（深度思考与多视角严谨验证）及 Git 项目的 `/review`。
- **`@` 提及与历史会话搜索**（`Composer.tsx`、`src/slash-actions.ts`、`App.tsx`）：输入 `@` 或点击 `+ → 提及` 分组展示「浏览（规则 / 会话）」「插件」「媒体生成（`@image` / `@video`）」，选择「会话」进入 `@会话:` 实时检索历史会话，发送时自动附带会话标题与 `threadId` 供 `sigma_session_search` 检索。可运行 `node --test scripts/slash-actions.test.mjs` 验证全部内置斜杠命令与 `@会话` 引用解析。内置模式先在右侧打开网页，由 `RightPanel.tsx` 登记 Electron `<webview>`，触发聚焦时自动展开右侧面板；`electron/browser-control.ts` 按当前 URL 缓存 CDP 隔离世界 `executionContextId` 并运行快照、滚动、等待与控件操作。关闭内置面板会销毁其网页，重新打开后需重新绑定。
- `sigma_browser` 由 Pi 核心扩展直接注册，支持 `list / select / navigate / snapshot / click / type(submit) / press / scroll / wait / evaluate / screenshot`。Codex 和支持 MCP 的 ACP 客户端通过应用自带的 `browser-tool-mcp.cjs` 接入同一服务。第三方插件不随浏览器目标改写。普通点击、输入使用快照引用（含元素值、`checked`、`disabled`、`<select>` 选项及页面滚动位置），页面变化后要重新取快照。支持主框架、开放式 Shadow DOM 及同源 iframe；脚本始终单独确认，只读会话支持查看、滚动、等待和截图；确认请求通过聊天内非阻塞 `ExtensionUIDialog` 卡片呈现并支持随请求中止自动收起。URL 规则支持 `localhost:*`、`host:port`、纯域名与完整路径前缀，访问策略分「每次审查 / 默认 / 自动执行 / 仅手动浏览」四档。可运行 `node --test scripts/browser-control.test.mjs` 回归测试伴生认证、规则匹配与策略执行。

## 聊天运行日志与变更审阅

- **压缩模式选择**。应用设置 `enhancedCompaction` 默认为 false。旧版只针对云端的选项不自动扩大到所有模型。SettingsView 只写应用设置，扩展在 session_before_compact 时通过已认证的 `/api/compaction/policy` 读取，关闭、超时、模型切换或不可用均由 Pi 处理。没有额外的请求前压缩或输出额度调整。更改在下一次压缩生效，不重写既有摘要。
- **模型导入与推理**。`electron/model-import.ts` 统一解析两种目录的推理默认值、上下文和输出上限，不按本机配置限制其他用户。`electron/local-models.ts` 负责本机发现，`src/components/PiConfigManager.tsx` 负责云端批量、单个和手动导入。新模型默认 reasoning=true，重新扫描不覆盖用户配置。App、Composer 和 chat-preferences 使用相同的档位逻辑，不在切换时写入指定推理等级。测试见 scripts/local-models.test.mjs 和 scripts/chat-preferences.test.mjs。
- **历史与工具**。由 Pi 恢复会话，不从历史增删工具。旧会话如保留早期版本记录的空工具列表，可新建会话对照。排查文件问题时核对实际工具结果，离线隔离配置中 find、grep 需要提供 fd、rg。模型生成操作说明不等于工具执行成功。

- **续写**。`src/pi-message-map.ts` 识别截断，`src/compaction-status.ts` 只允许最近一轮截断的纯文本手动续写。CONTINUE_TEXT 通过普通 Pi 消息发送，不注入额外历史或改写请求载荷。核心扩展仅在这轮阻止执行工具。回归用 `node --test scripts/pi-message-map.test.mjs scripts/pi-compaction.test.mjs scripts/chat-compaction.test.mjs`。

- 运行终端图标由 `MessageItem.tsx` 的 `CodexTerminalGlyph` 渲染。摘要和展开明细只有在回复仍在运行、未压缩且对应命令处于 running 时启用 `.terminal-running`。摘要短暂保留旧文案时仍按真实状态停动画。`src/index.css` 仅移动提示符和调节光标透明度，系统偏好减少动态效果时静止。
- 聊天变更卡 `ChangedFilesCard.tsx` 和右侧审阅 `RightPanel.tsx` 共用 `ReviewFileIcon.tsx`。TSX/JSX 用 React 图标，CSS 系列用花括号，其他类型由扩展名和 `FileTypeGlyph` 处理。聊天卡宽度不超过 540px 时省略项目根目录，不超过 365px 时相对目录另起一行。审阅点击仍传原始 `file.path`，右键菜单使用解析后的完整路径。
- 右侧面板拖拽调宽（`src/right-panel-resize.ts`、`src/App.tsx`、`src/components/RightPanel.tsx`）按主画布容器动态计算分屏上限（`containerWidth - 340px`，解除旧 `44vw / 620px` 硬限），拖过分屏极限后进入按剩余左栏比例计算的阻尼停顿区间（桌面约 176px，最少 110px、最多 180px，且需持续拉过 160ms 防快速甩动误触，超 16px 后显示「继续向左拖铺满」提示），继续刻意左拉后吸附铺满为全屏视图（并保留拖拽前的分屏宽度）；铺满态右上角提供「退出全屏视图」胶囊按钮，且支持从左缘向右拖过 72px 阻尼恢复分屏。回归用 `node --test scripts/right-panel-resize.test.mjs`。
- `UnifiedDiffView.tsx` 按行和 L/R 侧分别展开多个评论框。每个 `DiffCommentEditor.tsx` 独立维护正文，支持换行、Ctrl/Cmd+Enter 提交、Esc 取消。草稿仅在当前差异视图挂载期间保留，切换文件、差异内容或统一/分栏模式会重置。评论麦克风互斥，停止后复用 `src/voice-encoding.ts` 和 `transcribeAudio`，仅追加到原评论，不自动提交。回归时同时打开两行、同一行左右两侧，分别输入后单独提交或取消并检查其余草稿。
- 本地评论署名与「设置 → 账户 → 姓名」共用 `src/workspace-profile.ts`，空姓名回退到 Workspace。由 `App.tsx` 经 `RightPanel.tsx` 把当前资料传给 `UnifiedDiffView.tsx`。新建、已保存和编辑状态共用标题，改名后同步更新，姓名不写入发给助手的评论正文。统一与拆分视图均按可见差异区域限制评论宽度，卡片内容区不超过 260px 时姓名与行号分行。检查长姓名、关闭换行和横向滚动时的遮挡，可用 `node --test scripts/chat-compaction.test.mjs` 回归两种视图的署名。
- `src/components/ChatTextActions.tsx` 在聊天时间线处理文字选择和右键菜单。划词快捷浮条（`.chat-selection-actions`）采用 Codex 风格圆角胶囊样式（`border-radius: 999px`、内部按钮贴边悬停且以 1px 细竖线分隔），基于选区首行（或翻转下方时末行）全部客户端矩形联合中点水平居中对齐在选中文字上方（并自动避让视口边界）。选区可复制、搜索、添加到当前对话草稿或在右侧边聊天提问。`src/components/SideChat.tsx` 在右侧显示独立问答，首次发送才创建只读独立对话并复用当前智能体。取消侧边草稿时，主对话草稿保持可用。图片仍由原有图片菜单处理。

- 步骤动画跟随该条助手消息的 `isStreaming`。中止、结束或重新打开历史会话后，仍标记为 `in_progress` 的步骤显示静态暂停图标和「未完成」。原始步骤状态与已完成计数继续保留。

- `src/components/MessageItem.tsx` 与 `src/run-log.ts` 负责运行中的对话和工具分组。
  - **步骤卡出现时机**。如果第一份 `update_steps` 到达时第 1 步已为 `done`，检查会话里读取、命令与计划的先后顺序。Pi、Codex 与 ACP 的进度提示要求多步骤任务在首次操作之前提交计划。明确的 PDF 转 Excel 请求由 `src/task-checklist.ts` 构建预计步骤，`ChatView.tsx` 从发送后就显示，首个实际工具开始后点亮第一项。收到正式计划时由 `MessageItem.tsx` 用真实步骤和进度替换，停止或完成后清除预计步骤。
  - **开场与阶段说明**。Codex 与 ACP 每轮携带进度偏好，`electron/external-turn-content.ts` 按事件顺序保存内容，Codex 的 `agentMessage.phase` 声明为 `commentary` 时单独流式显示。ACP 和旧模型按工具前后划分普通文字。Pi 的 `update_steps` 可以携带 `commentary`。若切换步骤时模型没有发公开说明，`src/pi-message-map.ts` 在直播和历史中显示真实步骤标题。要诊断全文仅在最后出现，先检查供给方是否只有思考块和工具调用，再检查是否已有 `update_steps` 或公开文字。
  - **运行状态**。开场等待约 320 ms 后，本机回环地址的模型（缺少地址时按 `sigma-local-` 提供商前缀识别）显示「等待模型响应」，其他模型显示「正在思考」。收到推理内容后沿用通用状态；阶段说明结束后约 850 ms 显示思考提示；工具组结束后先在约 450 ms 内保留运行摘要吸收连续工具间的极短空档，若模型继续思考超过约 650 ms 则在操作摘要下方柔和淡入「正在思考」，后续工具启动后「正在思考」立即消失并与先前操作归并回同一个操作组（如 `运行了命令`、`运行了命令已搜索网页`、`编辑了文件运行了命令`）。主聊天和侧边聊天共用 `MessageItem.tsx` 的 `LiveThinkingStatus`，仅区分显示文案。操作摘要行静置态保持柔和浅灰且隐藏右箭头，悬停时文字转为高对比深色并淡入右箭头；默认折叠，展开后在细竖线内查看操作。阶段变化、回答或结束时立即切换。首屏等待与助手消息使用同一状态组件。
  - **已查看图像横向缩略图条**（`CodexImageViewGroup`、`src/run-log.ts`、`electron/codex-rpc.ts`）：连续的看图工具调用（`view_image` / Codex `imageView` / `read` 本地图像文件）自动归并为独立 `image_views` 组，显示 `正在查看图像` / `已查看 N 张图像` 与左侧细竖线承载的横向圆角缩略图条（点击打开同组联播灯箱，右键支持图像菜单）；流式期间最新看图组自动展开，进入后续命令或阶段后旧看图组自动折叠；被模型查看的原图仅展示在看图条内，不再重复堆入底部生图画廊。
  - **结束收起**。运行中步骤卡默认展开。回复结束后，说明、工具与轮内压缩提示默认收进「用时」，步骤列表收进「N/M 步骤」。两处都可以独立展开。正文、交付和变更卡直接显示。
- `electron/pi-rpc.ts` 在 compaction_start 后将普通 prompt 和手动 compact 的等待上限临时调整到至少 30 分钟，每段进度重设计时，compaction_end 后恢复原时限。其他 RPC 不变。`src/App.tsx` 切换模型时刷新统计，接收 sigma-compaction 进度。`src/compaction-status.ts` 控制主对话和侧边聊天压缩提示位置，压缩时隐藏等待状态。
- `electron/pi-desk-core-extension.mjs` 注册 session_before_compact，`electron/pi-history-compaction.mjs` 使用上次摘要、历史和分割轮次前缀。按目标窗口的 60% 作为 UTF-8 字节预算，扣除自定义说明，保守估算而非精确计数。优先整轮，其次整行，超长单行按 Unicode 码点切。每段串行调用当前模型，再分层归并，沿用 Pi 的 firstKeptEntryId，details.segments 是初始段数。失败、中断、截断或无法缩小时取消，不写部分摘要。窗口不足 2048、未启用扩展或接口不兼容时沿用 Pi。单段和未开启增强压缩的会话一律沿用 Pi。若近期保留部分本身过大仍可能超限。开发与构建均需复制扩展及其相邻模块。回归运行 `node --test scripts/pi-compaction.test.mjs scripts/pi-history-compaction.test.mjs`。
- 命令行标红表示该次工具调用未成功，不等于整轮运行失败。点开该项看输出；例如 `rg` 没有匹配时返回 1，若它是同一批命令的最后一条，工具可能将整次调用标红，即使前一条搜索已正常完成。
- `src/pi-message-map.ts` 从历史记录还原过程与最终答复。旧记录如果只保存一段合并文本，就沿用已有块顺序。公开说明保留 Markdown 段落，详细模式中的思考条目才由 `ThoughtText.tsx` 和 `compactRunText` 压缩显示。可运行 `node --test scripts/pi-message-map.test.mjs scripts/chat-compaction.test.mjs scripts/run-log.test.mjs` 回归阶段文字、工具分组和媒体状态。
- `src/turn-reviews.ts` 按助手回复时间将审阅记录与消息关联（避免回读后消息 ID 变化），`ChatView.tsx` 将 `ChangedFilesCard.tsx` 挂在对应回复下，即便下一轮还在运行也保留旧卡片。无轮次记录时 Git 项目仍可显示当前工作区变更。`RightPanel.tsx` 与 `src/unified-diff.ts` / `src/components/UnifiedDiffView.tsx` 采用 **Codex 风格变更审阅抽屉**：顶部为胶囊式轮次/来源切换器（`上一轮 ⌄ +N -M`，可一键切换历史轮次与 Git 工作区）、组合操作胶囊（`•••` 完整差异菜单：刷新、自动换行、统一/拆分双栏视图切换、折叠/展开全部差异、词级差异、隐藏空白字符、隐藏导入内容、复制 `git apply` 命令及项目 Git 开关；`FileSearch` 弹出支持键盘检索的「跳转到文件」浮层）与右侧「显示/隐藏文件」圆形切换按钮（点击在右侧展开内嵌「筛选文件... + 已更改的文件」分栏，点击直达并高亮对应文件）。下方按文件渲染可折叠手风琴列表（配 Python / Markdown / TS / JS / JSON / CSS / HTML 及 Office 彩色图标、文件名、`+N -M` 统计、评论计数徽标、打开文件预览按钮与右键完整菜单），展开后直接在行内渲染 Codex 风格 Diff（默认开启软换行、`N 行未修改` 折叠条、单列行号槽、3px 红绿左缘边条、中英文词级行内高亮与浅深主题轻量语法高亮）；**Diff 行内本地评论**（`src/diff-comments.ts`）：在统一视图与拆分视图中悬停代码行或通过键盘聚焦时，在行号右侧、紧贴分隔线处显示 `+` 按钮。由 `src/index.css` 的 `--diff-comment-size` 同步控制按钮和行号右侧留白，`--diff-divider` 统一设置 2px 白色分隔线（深色主题为半透明白色）。检查长代码换行时按钮是否对齐首行。点击加号后在对应代码行下方展开带有头像、`第 L/R 行本地评论` 位置标记与「取消 / 评论」胶囊的输入框（支持 `Ctrl/Cmd+Enter` 提交与 `Esc` 取消），已保存的本地评论支持就地「编辑」「删除」「发给助手」以及汇总同步到 `Composer.tsx` 输入框上方胶囊条随下一条消息一并发送。审阅抽屉文件行与变更审阅卡本身均不弹出深色路径提示浮窗（保留右键菜单与文件名/目录展示）。可运行 `node --test scripts/unified-diff.test.mjs scripts/diff-comments.test.mjs` 验证多文件拆解、未修改行统计、词级高亮、拆分视图、导入/空白过滤、语法分词与 Diff 本地评论格式化。
- `electron/workspace-changes.ts` 从会话 `.jsonl` 重建历史工具变更时，除单段 `oldText/newText` 外同时支持数组式 `edits / Edits / ReplacementChunks`，并对照磁盘当前文件自动锚定各编辑片段的真实行号偏移，避免历史多段 `edit` 记录退化为无差异行的 `(已通过 edit 修改)` 或重复从第 1 行起算。
- 助手回复下的审阅卡由 `MessageItem.tsx` 的 `.msg-assistant-review` 承载，在 `src/index.css` 中用 `align-self: stretch` 撑满对话正文列。标题行的文件统计、空白和边缘均可展开或收起，右侧「查看变更」按钮打开差异面板。`.changed-files-toggle::after` 负责覆盖整行，查看按钮在其上方。卡片过窄时，检查外层的 `align-items`。
- Codex 风格输出文件交付卡片、彩色文件链接与右键菜单（`src/file-deliverables.ts`、`src/components/DeliverableFileCard.tsx`、`src/components/FileContextMenu.tsx`、`src/components/MarkdownContent.tsx`、`src/components/ChangedFilesCard.tsx`、`electron/main.ts`）：助手消息正文中的本地文件链接（含空格与括号路径如 `新建文件夹 (7)` 及相对工作区路径）采用 Codex 风格纯文字排版与克制统一配色（普通文本/代码/压缩包/图像图标随链接使用 `currentColor` 克制蓝，Excel/PPT/PDF 保留专属识别色，悬停无底色矩形块、仅文字底部显示 1.1px 细腻点状虚线），并结合本轮变更状态区分「新增（绿） / 已更新（琥珀） / 已删除（红）」；普通图片 Markdown 链接（`[说明](xxx.jpg)`）仅作为内联可点击链接并在点击时按需打开灯箱，不自动堆入回复底部的生成图大图画廊（仅显式 `![alt](path)` 图片语法、生图工具输出及 `.sigma-media/` 生成图会自动展示底部画廊）；正文下方的交付卡片由 `rankDeliverableFilesFromMessage` 过滤 Office 锁文件（`~$...`）及临时/副本文件，优先保留最终回复中提及且本轮新建/更新的文件，并校验磁盘存在性后严格只渲染 1 张核心主产出文件卡片（含类型图标、文件名、类型副标题与右侧 `打开` 下拉按钮，使用主题细边框；生成或更新状态仅用于文件筛选和变更视图），避免同类副表或中间文件刷屏。鼠标悬停在行内文件链接与交付卡片上时，通过 Portal 显示紧凑圆润深炭灰完整路径气泡（变更审阅卡片与右侧变更抽屉文件行不弹该路径气泡）；右键点击（或点击卡片右侧 `打开 ⌄`）弹出 Codex 风格文件菜单，提供「打开文件（文本/代码在右侧预览、办公/二进制用默认应用）」「在默认应用中打开」「打开方式 ›（默认应用 / 文件资源管理器 / VS Code / 选择其他应用…）」「另存为...」「复制路径」「复制文件内容（文本复制正文、图片复制位图、Windows 二进制文件复制可粘贴文件对象）」「在资源管理器中打开」。可运行 `node --test scripts/file-deliverables.test.mjs` 验证类型识别、含空格括号路径提取、单主产出精选与变更状态关联。
- `electron/workspace-changes.ts` 提供回合级快照与差异引擎。`electron/main.ts` 在发送 `prompt` 前或 `agent_start` 时读取工作区基线，记录 `message_end` 的助手回复时间，结束后对比工作区并将该轮文件和 Diff 持久化到 `<userData>/pi-desk/turn-changes/`。纯问答不会清掉旧记录，删除会话或项目时清理快照。
- `Composer.tsx` 在 Git 项目提供 `/review`，`App.tsx` 用本地对话选项选择未提交变更、基准分支、具体提交或可用的会话历史快照。`/review` 后可附审查重点。历史范围优先使用「查看变更」选定的记录，否则取同一会话最近记录。
- 聊天正文和 Markdown 表格里的源码链接由 `src/file-deliverables.ts` 解析。支持项目相对路径、绝对路径、WSL/Git Bash 路径、文件 URI，以及 `:49`、`:49:3`、`#L49-L52` 和 `#L49C5-L52C10` 等行号写法。链接若与该回复的变更记录匹配，`ChatView.tsx` 传入对应记录 ID、文件和目标行打开 Diff（带目标行时由 `UnifiedDiffView` 居中定位目标行）。没有相关变更时调用 `electron/workspace-fs.ts` 的 `readWorkspaceFilePreview` 打开当前源码，并在路径缺失项目前缀重复或表格仅写纯文件名时自动在工作区目录内按后缀和唯一文件名兜底定位。Diff 里的「查看当前源码」用同一行号打开当前工作区文件。文件找不到、目标行不在 Diff 或超出预览范围时会提示相应原因。
- `src/unified-diff.ts` 依据统一 Diff 的区块起止行解析旧行号、新行号及增删类型。`UnifiedDiffView.tsx` 将新增行标绿、删除行标红，同时保留 `+` 和 `−` 标记。若目标行在较长差异的后半段，预览以目标附近的行开始。变更卡和右侧面板使用同一行数统计。
- 变更面板把多文件选择收进顶部「N 个文件」，把刷新与 Git 开关收进「变更选项」。单文件在标题下直接显示代码，全部文件视图在 Diff 内按文件标题分段。`UnifiedDiffView.tsx` 隐藏标准文件头，以简短分隔条显示后续区块。Git 未跟踪文件的 `+ ` 文本也可以预览新增行及其行号。可打开的源码链接使用主题链接色，变更卡与代码差异用红绿标记增删行数。
- Git 开关在左侧项目右键菜单和右侧「变更」面板。`electron/store.ts` 保存 `ProjectItem.gitEnabled`。`electron/main.ts` 按项目 ID 检查状态、Diff 和 AI 审查请求，并在用户确认后调用 `electron/workspace-fs.ts` 初始化本地仓库。停用后按轮次保存的文件差异仍可查看。
- `electron/workspace-fs.ts` 收集 Git 审查范围。未提交范围含暂存、未暂存和未跟踪的一般文本文件。分支使用共同祖先到当前提交的差异，单个提交使用第一父提交作比较，首次提交使用空树。`electron/code-review.ts` 组装差异和缺失清单，最多传入 60,000 个 Diff 字符。审查会话标记为 `codeReview` 并锁定只读。Pi 审查禁用项目上下文、MCP 与扩展。Codex 和 ACP 使用对应的只读配置。
- Mermaid 由 `src/components/MarkdownContent.tsx` 识别，在回复结束后通过 `mermaid-diagrams.ts` 按需加载并以静态 SVG 图像显示，点击「查看图表源码」可读原代码。格式错误或无法渲染时显示原始代码。交互式图表可作为独立 HTML 文件打开。
- 旧版单快照兼容读取；其余旧轮次从会话 `.jsonl` 的编辑工具记录尽量重建，跳过明确失败的调用，同轮优先使用实际快照。没有留下快照或可用的工具记录（例如有些 Shell 修改）时，不能恢复原 Diff。可运行 `node --test scripts/workspace-changes.test.mjs scripts/turn-reviews.test.mjs` 验证多轮持久化、恢复及回复关联。
- `src/App.tsx` 为已启用 Git 的项目刷新 Git 状态，并丢弃过期或其他项目的返回。`electron/workspace-fs.ts` 使用 NUL 分隔的 Git 输出保留含空格、中文等字符的路径。已跟踪文件比较 `HEAD` 与工作树以计算行数。未跟踪的小型 UTF-8 文本额外统计，二进制及其他无法统计的文件显示路径。可运行 `node --test scripts/workspace-git.test.mjs` 验证启用、初始化、状态和 Diff。

## 插件、技能与规则实现

- 技能列表的「适用范围 / 分类」下拉框在 `src/components/SkillsView.tsx` 中独立成组，由 `src/components/extensions.css` 统一控制为左对齐、组内间距 8px；宽度不足时整组优先换行，不用 `space-between` 撑开控件。
- `src/components/ExtensionsSidebar.tsx` 提供独立工作区左侧的「自定义（插件 / 技能 / 规则 / 已安装插件）」导航栏；`src/components/PluginBrandIcons.tsx` 提供各主流生态插件的离线官方品牌 SVG 图标；`src/components/PluginsView.tsx` 管理厂商生态插件市场（一键安装、MCP 同步与凭证配置）、已安装插件开关/详情与本地或 GitHub 安装；`SkillsView.tsx` 管理自定义技能（顶部统一控制卡整合「启用状态 / 触发方式 / 适用代理 / 按项目覆盖」，标识与多行适用场景分离排版）、GitHub 下载、本机扫描导入与插件附带技能；`RulesView.tsx` 管理 Antigravity 风格的全局与项目规则；对话框 `Composer.tsx` 输入 `@` 可弹出 Rules 与已安装插件联想菜单，并通过 `electron/skills-manager.ts` 的 `expandMentionedRules` 在发送时展开 `@rule:` 正文；`UsageAnalyticsView.tsx` 与 `electron/usage-stats.ts` 展示 CLI 剩余额度窗口（Codex 实时 `account/rateLimits/read` 及本地会话快照回退）。
- `electron/plugin-catalog.ts` 提供主流厂商生态插件清单（Google Workspace、Chrome DevTools、Gemini API、Firebase、GitHub、Playwright、Context7、Cloudflare、PostgreSQL、Figma、Notion、Linear、Canva、Atlassian、Slack 等），并为需鉴权的插件提供面向普通用户的 `authGuide` 浏览器登录引导：`PluginsView.tsx` 顶部优先展示「账号连接与浏览器登录」卡片（远程 OAuth MCP 插件一键调用 `pi mcp login` 跳转浏览器；GitHub 通过 `plugins:browser-login` 优先自动复用本机 `gh` 登录态或拉起 `gh auth login --web` 网页设备码授权，未安装 `gh` 时直达已预设权限的 GitHub 令牌页；Gmail 支持自动复用或通过文件选择器导入 Google OAuth JSON 到 `~/.gmail-mcp/gcp-oauth.keys.json` 后直接唤起 `@gongrzhe/server-gmail-autoauth-mcp auth` 浏览器授权；Firebase / Google Cloud 支持一键拉起 CLI 浏览器登录；API Key 类提供一键直达官方获取页并将原始环境变量框折叠到高级区域）。`electron/plugins-manager.ts` 校验包清单、在 `pi-desk/plugins` 保存副本，并在安装/启停/配置凭证/卸载时同步管理 `~/.pi/agent/mcp.json` 中的对应 MCP 条目。规则保存在 `store.json` 的 `rules` 字段中，由 `electron/pi-rpc.ts` 与 `electron/skills-manager.ts` 自动注入所有 CLI。
- 插件详情的「连接凭证与环境变量」在 `src/components/PluginsView.tsx` 就地显示保存中、已保存、未保存更改和重试反馈。重新打开详情时根据已落盘的 `envValues` 恢复绿色「已保存」，并通过 `plugins:env-mcp-status` 只读核对当前 `mcp.json` 是否匹配；无需重存旧凭证，配置不匹配时可重试同步。`plugins:save-env` 分开返回凭证落盘及 `mcp.json` 同步结果；同步成功不代表已连接或凭证有效。同步失败时保留已保存的凭证，修复 `mcp.json` 格式或写入权限后可重试；不会覆盖格式错误的配置文件。可运行 `node --test scripts/plugin-env.test.mjs` 验证保存、同步及失败后重试。
- 授权完成后重启却提示重新登录时，检查 `electron/plugins-manager.ts` 读取的 OAuth 键是否与 Pi 一致。当前 Pi 使用 `mcp__<server>|<URL>`，旧版可能仅使用 URL。主进程只在找到保存的凭证时发送授权成功状态。插件详情图标和文本样式在 `src/components/extensions.css`，详情摘要的文本样式仅匹配描述区域。
- `electron/github-packages.ts` 从公开 GitHub 仓库读取所选目录，以一次解析出的提交为准，保留目录内的脚本、模板和参考资料。支持仓库根地址、`tree` 目录链接及技能的 `blob` 或 Raw `SKILL.md` 链接。遇到目录过大或含子模块、链接时，需要选择可独立下载的具体目录。每个包最多 300 个文件、24 MB。GitHub 请求可能受网络、访问权限或频率限制。
- `electron/store.ts` 按插件开关、技能全局开关、当前项目覆盖和 CLI 范围计算有效技能。Pi 通过 `--skill` 加载技能，并用 `--extension` 加载启用插件的原生入口。其他 CLI 由 `electron/skills-manager.ts` 提供自动技能索引，匹配时读取 `SKILL.md`，在消息开头输入 `/skill:名称` 会加载手动指定的技能正文。`src/skill-activity.ts` 根据成功的显式加载及工具读取记录展示「已加载技能」，未被日志记录的读取无法显示。
- 深度研究输入 `/skill:sigma-deep-research` 后附上研究问题，使用当前代理可用的搜索工具或已绑定的浏览器查证来源。`/skill:sigma-code-review` 适合在任意对话审阅用户提供的差异。Git 项目的 `/review` 使用独立只读会话。
- `electron/pi-desk-core-extension.mjs` 的技能写入工具复用 `SigmaDesk.question` 对话选项。当用户的请求未覆盖此次操作时显示目标和作用域，选择取消、跳过或关闭均不会执行。`node --test scripts/skill-activation.test.mjs` 可回归确认和技能加载识别。
- Pi 扩展入口未出现时，检查插件是否已启用、全局「禁用扩展」开关和会话权限。「交付检查」安装后能在 Pi 的命令列表中找到 `/sigma-delivery` 和 `/skill:sigma-delivery-review`，其他 CLI 可使用随包安装的技能。[Pi 扩展文档](https://docs.pi.dev/latest/extensions)

### 编写可导入的插件包

在插件文件夹根目录保存 `sigma-plugin.json`，相对路径使用 `/`。`skills` 中每项指向含 `SKILL.md` 的目录，目录名与 `name` 一致。`extensions` 指向自包含的 Pi JavaScript 或 TypeScript 入口，也可引用包内文件。导入会复制文件，依赖安装由作者预先处理。

```json
{
  "id": "monthly-report",
  "name": "月度报表助手",
  "description": "核对月报口径并生成可复制的汇总。",
  "version": "1.0.0",
  "category": "办公效率",
  "skills": ["skills/monthly-report"],
  "extensions": []
}
```

## 离线语音模型

- 设置页和聊天麦克风通过 `voice:install-local` 进入同一安装确认。`electron/voice-runtime-installer.ts` 从固定的 GitHub Release 资产下载，或校验用户选中的本地安装包，在临时目录验证大小和 SHA-256 后解压，再放入用户数据目录。取消或失败时可以重试。
- `electron/voice.ts` 支持 `PI_VOICE_RUNTIME_DIR`、用户数据目录及旧版 `vendor/voice-runtime`。语音子进程可使用应用自带的 Electron Node 运行模式。开发环境如果找到 `release/` 下的模型包，确认框会优先提供本地安装。
- 具备项目的 `vendor/voice-runtime` 文件后，运行 `node scripts/package-voice-runtime.mjs` 准备 `release/sigma-desk-paraformer-zh-win-x64-v1.tar.gz` 和 `electron/voice-runtime-release.json`。首次发布时把这份压缩包作为 `voice-paraformer-zh-v1` 的独立 Release 附件上传，保留应用安装版为最新稳定版。更新模型内容时同时升级资产名及安装器中的发布标签，保留老版本资产供已安装客户端使用。

## 生图和生视频模型

- `src/components/MediaModelsManager.tsx` 按提供商编辑 Base URL 和 Key，在同一卡片中获取、搜索、手动添加模型并保存配置。地址和 Key 都支持单独填写或复用对话提供商。拉取目录和生成时，主进程按提供商 ID 从 `models.json` 读取复用的地址及 Key。复用的提供商移除或改名后，需重新选择来源。
- MiniMax 官方 API 地址的通用模型目录可能只列出对话模型。媒体页通过 `electron/media-provider.ts` 中的应用内置型号提供生图和视频列表。其他地址仍使用提供商的远程目录，也可手动填写模型 ID。
- `electron/media-gen.ts` 调用时按实际 Base URL 和模型 ID 选择协议。常见厂商的自动配置无需选择协议，自定义地址或已有特殊配置可在模型的「高级选项」覆盖。旧记录保留明确选定的协议、模型 ID 和生成参数。
- 在聊天中输入 `@image` / `@video` 选择模型和生成参数。生成结果写入项目 `.sigma-media/` 和会话记录，视频在消息内通过 `sigma-media://` 播放。
- 问答后成图由 `electron/pi-desk-core-extension.mjs` 的 `sigma_generate_image` 通过 `electron/desk-bridge.ts` 调用既有媒体生成器。请求绑定当前可写会话，通常选默认生图模型。工具结果保存图片路径与计量数据，避免向 CLI 会话并行追加一轮或嵌入 Base64。关闭自动识别或发现模型配置错误时提示原因。DeepSeek 官方接口下的 `deepseek-flash` 等对话模型不能设为实际出图目标。

## 使用情况与官网单价

- `electron/usage-stats.ts` 按提供商和模型 ID 核算 Token。模型主表合并相同 ID，下钻保留不同提供商的单价和用量。模型 Token 榜单只展示有 Token 用量的记录。
- `electron/media-gen.ts` 在成功出图后记录实际计量字段。`electron/usage-rate-rules.ts` 按百炼 3.0 系列的输入和输出张数及输出档位估算费用，也按 MiniMax H3 Image 的文本输入、图像输入和图像输出 Token 分开计费。图片费用在「按图片统计」展示，按官网标准价估算。旧会话只在成功摘要、输出附件和对应输入消息一致时补录张数，缺少提供商或计量值的记录标记待核算。[百炼图像 API](https://help.aliyun.com/zh/model-studio/qwen-image-generation-and-editing-api-reference) [MiniMax 定价](https://platform.minimax.cn/docs/pricing/overview)
- 「更新官网单价」由 `electron/usage-pricing.ts` 根据已配置的 Base URL 识别厂商和地区。`electron/usage-pricing-cli.ts` 按默认 CLI 启动临时查询，Pi 和 ACP 接收应用读取的官网资料，Codex 使用官网搜索。结果校验官方来源后关联 API 主机保存。DeepSeek 中国官方直连可按记录时间区分高峰和空闲，2026 与 2027 节假日表来自国务院通知。[DeepSeek 定价](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/) [2026 节假日](https://www.beijing.gov.cn/cs/gncs/zcwj/202603/t20260327_4568275.html) [2027 节假日](https://chinajob.mohrss.gov.cn/h5/c/2026-11-09/635850.shtml)
- 编辑单价时切换币种会换算已填单价，空输入无法保存。旧版误存的全零覆盖会回退到可用的原费用，新版显式零费率仍可使用。更新失败时检查默认 CLI 登录、官网连接和提供商的 Base URL。
- `src/components/UsageAnalyticsView.tsx` 中承接卡片的分组标题（CLI 剩余额度、用量总览、按提供商与模型统计、按项目统计）使用 `.usage-section-title-flat` 去除冗余底线；「用量总览」（`.usage-overview-grid`）采用四张独立纯白圆角卡片（`13px` 圆角、`12px` 间距与细线描边），「CLI 剩余额度与配额窗口」卡片支持长按（约 `160ms`）或抓握右上角隐式手柄拖拽调整顺序，自定义顺序持久化在 `localStorage`（`pi_desk_usage_quota_order_v1`）。

## 聊天内图片预览

- 媒体进度卡只响应本轮的 `mediaProgress` 或正在执行的明确生图／生视频工具，判定入口在 `src/run-log.ts` 的 `runningMediaKind`。仅收到进度事件时显示其百分比，其他实际生成任务显示「生成中」。普通命令转存 PNG 和查看原图不会显示媒体进度卡。

- `src/components/MessageItem.tsx` 合并工具返回的图片和从回复、工具输出中识别的本地图片。本地文件由 `electron/main.ts` 的 `media:read-local-image` 读取。
- 生图缓存、用户指定的保存路径和工具内嵌图片可能指向同一份内容。图库按 Base64 图片内容去重，保留可打开的本地路径，并让同一图片的其他路径也能打开对应预览。
- `src/index.css` 控制对话内的主图和缩略图布局。单图直接预览，多图点选右侧缩略图切换主图。点主图进入 `src/components/ImageLightbox.tsx`，可放大和在同组内翻看。
- `src/components/ImageContextMenu.tsx` 提供图像右键操作。`src/index.css` 中的 `.image-context-menu` 控制菜单尺寸，常规宽度为 162px，每项最小高度为 28px。新标签页由 `src/components/RightPanel.tsx` 显示，添加到聊天写入当前会话的输入附件，复制和下载复用 `src/image-actions.ts`。
- 左键拖出聊天图片时，`electron/main.ts` 调用 Electron 原生文件拖拽。由 `electron/image-files.ts` 将图片保存成保留格式的临时文件。资源管理器优先定位原文件，内嵌图片可定位到临时文件。
