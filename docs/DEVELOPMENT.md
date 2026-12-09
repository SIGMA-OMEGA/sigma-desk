# Sigma Desk 开发说明

## 全局重要事项（每次必读）

- Sigma Desk 由 Electron 主进程和 React 渲染进程组成。主进程及 CLI 适配器位于 `electron/`，渲染界面位于 `src/`。渲染进程通过 `electron/preload.ts` 暴露的 `window.piDesktop` 访问主进程能力。
- 开发时使用 `npm run dev`。`启动.bat` 优先加载已有的 `dist/` 和 `dist-electron/`。`npm run dist:win` 生成带图标和快捷方式的 Windows x64 安装包。安装版保留外部 CLI 可读的扩展文件，并从用户自己的配置目录读取账户和凭证。应用启用单实例锁与系统托盘（`electron/main.ts`）：点击窗口关闭默认隐藏至系统托盘保持后台桥接与会话运行，单击/双击托盘图标或再次启动应用可恢复窗口，右键托盘菜单可彻底退出。
- 应用内更新仅在 Windows x64 安装版启用，使用 `electron-builder.yml` 配置的公开 GitHub Releases。下载和重启安装分别由用户确认，退出应用时不会自动安装。保持应用 ID 和用户数据目录兼容，以支持覆盖升级。
- Windows x64 的 Paraformer-zh 离线语音模型按需安装到 `<userData>/voice-runtime`。模型资产独立发布，安装前由用户确认，验证 SHA-256 后解压；应用升级沿用用户数据目录。
- 对话由 `src/App.tsx` 汇总 CLI 事件和历史会话记录。会话及应用设置保存在 Electron 用户数据目录，渲染层改动应兼容既有记录。Codex 与 Antigravity 写入本地 `.jsonl` 会话时均补齐 `usage.totalTokens` 与 `usage.cost`，且 `electron/pi-rpc.ts` 启动前会自动修复历史跨 CLI 会话中缺失 `usage` 的助手消息，避免切换回 Pi 时报 `reading 'totalTokens'`。
- Pi CLI 会以 `--no-skills` 启动。由 Sigma Desk 管理并启用的 Skill 通过显式参数传入。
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
- 自定义模型与提供商（`~/.pi/agent/models.json`）：当某个提供商显式配置了非空 `models` 列表时，`electron/pi-rpc.ts` 的 `filterModelsByModelsJson` 会严格按该列表过滤对话下拉框中的模型，避免与 Pi 内置同名提供商目录混杂；`PiConfigManager.tsx` 为每个模型提供「测试」按钮（`pi-config:test-model`），直接验证接口连通性并提示生图等非对话专用接口模型。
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
   - 干净对话流：浅蓝用户气泡、无冗余外框的助手排版；用户消息下方提供「复制消息」与 Antigravity 风格的「撤回到此处」（`MessageItem.tsx` / `App.tsx` / `electron/main.ts` / `electron/workspace-changes.ts`）：点击后弹出轻量确认窗，展示该节点之后可回滚的本地文件改动（基于每轮 `beginTurn` 保存的 `beforeFiles` 快照，支持还原修改/删除并移除新增文件），确认后跨引擎（Pi `fork` / 外部 CLI 截断 `.jsonl` 并重置外部会话 ID）撤回对话、按勾选项还原本地文件，并将原消息文字与图片附件回填到底部输入框自动聚焦；「思考中 / 用时」和「N/M 步骤」分别控制运行日志与任务步骤，有文件变更的回复下方提供审阅卡。
   - 底部 Codex 悬浮输入卡片：附件/粘贴截图、权限模式切换（帮我批准 / 自动信任 / 只读审查）、实时上下文 Token 占用环（点击一键 `/compact`）、模型与思考强度选择器、运行中随时引导（`Steer`）或排队追问（`Follow-up`）。

2. **插件库与自定义技能**
   - 左栏的「插件」打开独立工作区。插件库支持搜索、分类和离线安装，已安装页可查看资源、启停与卸载插件。
   - 技能页支持新建、编辑、本地目录或 Markdown 副本导入、扫描常用技能目录，以及从 GitHub 下载。技能既可以用表单编辑，也可以直接修改 `SKILL.md`。
   - 技能可设为通用或指定 CLI，支持全局开关、项目覆盖（跟随全局、强制启用、强制关闭）和 `/skill:名称` 手动调用。插件技能可复制到「我的技能」独立修改。同名时优先使用当前项目和 CLI 可用的独立技能。

## 源码开发与打包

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

应用内检查使用最新稳定版 Release 的版本号和 `latest.yml`。推送源码到 `main` 后，旧安装版要等新版 Release 发布才会检测到更新。

找不到 `latest.yml` 时检查最新稳定版 Release 的附件，未发布的草稿和预览版不会送达稳定版用户。v0.1.0 需先手动覆盖安装一次。当前安装包沿用未签名的发布方式，同时使用 GitHub 发布源和 `latest.yml` 中的 SHA-512 校验下载完整性。

贡献代码前请运行类型检查和测试。提交问题时请附复现步骤，并对日志中的账户、凭证和本地路径脱敏。项目源代码采用 [MIT 许可证](../LICENSE)，第三方组件的许可见 [第三方声明](../THIRD_PARTY_NOTICES.md)。

## 项目侧栏会话标题

- `src/components/SidebarThreadTitle.tsx` 仅在标题实际溢出且悬停或键盘聚焦约 400ms 后，显示包含完整标题、最近更新时间和项目名的预览卡；标题在原行内横向往返滚动，不移动 CLI 标签或归档按钮。短标题不会弹出预览。
- 预览卡通过 Portal 放到侧栏外，避免被项目列表裁切；退出预览区域、滚动列表或按 Esc 可收起。开启系统「减少动画」时保留预览，不滚动标题。排查时可拖窄侧栏，分别检查长短标题、列表底部的浮层位置和右键菜单。

## 新聊天设置与首条消息

- 输入框中显式选择的 CLI、模型和推理等级，由 `src/App.tsx` 保存在本地 `pi_desk_recent_chat_preferences_v1`，重启可恢复；模型按 CLI、提供商和模型 ID 匹配，推理等级按 CLI 记忆。打开历史会话不会覆盖最近选择。首次使用或上次 CLI 已停用时回退到应用默认 CLI。
- `src/chat-preferences.ts` 根据缓存预览新聊天的模型与推理等级。创建新聊天后，CLI 连接期间先验证模型是否仍可用，再应用模型及其支持的推理等级，完成后才发出首条文本消息；不对历史会话、审查任务或自动化强行套用这组偏好。模型已移除或推理等级不再受支持时使用 CLI 当前可用设置。排查时依次验证「在输入框选模型和推理等级 → 新聊天 → 发送首条消息」，再重启验证；同时切回历史会话确认原设置不被改写。

- `src/App.tsx` 用创建接口返回的会话数据更新侧栏，并在同一次渲染切入已含首条消息的时间线，不等待全量刷新。`src/chat-startup.ts` 只等 CLI 就绪及需要继承的模型和推理等级，随后提交首条消息；命令列表、会话标题等在后台同步，跳过新会话的历史回读和初始统计，首轮结束后正常刷新统计。发送前点停止不会再发出首条消息。已有会话回读不变。
- `src/components/ChatView.tsx` 在没有流式助手消息时显示启动、准备或等待回复的提示，新旧会话都适用。排查时可延迟 CLI 连接、命令列表或首个流式事件：用户消息和等待提示应及时显示；命令列表未返回也能提交请求，收到助手消息后让位给实际运行日志，不出现旧消息或项目推荐卡。工作区变更仍需在发出请求之前保留基线，避免漏记本轮早期文件改动。

- Pi 的完整历史由 `electron/session-transcript.ts` 从当前活动分支读取。`src/pi-message-map.ts` 保留已完成的回答，并把上下文压缩显示为简短状态。排查历史缺失时运行 `node --test scripts/session-transcript.test.mjs scripts/pi-message-map.test.mjs scripts/chat-compaction.test.mjs`。

## 聊天速度统计

- `src/App.tsx` 从发起请求开始计时，在收到首个非空文本、推理或工具参数增量时记首 token；工具启动、完成消息和会话累计用量不能代替增量。回复用时包含等待和工具耗时，从发起请求算到运行结束。
- `src/thread-telemetry.ts` 仅用实际收到的流式增量估算速度：不把首包批量内容算进测速，工具执行前关停当前采样窗口，样本不足显示「—」。收到有效样本后实时显示会话加权均速（含本轮已采到的有效区间），结束时再将本轮样本计入累计值；历史会话文件没记录流式时间，不用消息时间戳或全会话 token 总量反推速度。切换回来仍保留本次应用运行中已采集的该会话数据。
- `src/components/Composer.tsx` 使用「≈」标注估算速度，与提供方统计的输入 / 输出 token 总量分开。可用 `node --test scripts/thread-telemetry.test.mjs` 回归测试批量首包、工具间隔和会话均速。

## 对话提问卡

- `electron/pi-desk-core-extension.mjs` 注册 `sigma_ask_user`，通过 Pi 的 `ctx.ui.select` 发出题目。`question` 和 `options` 继续支持单题，独立问题可用 `questions` 在同一请求传入，后续依赖回答的问题另发请求。`electron/pi-rpc.ts` 回传单题答案或按题序排列的题目与答案。关闭 Pi 扩展后该工具不可用。
- `electron/codex-rpc.ts` 为对话 app-server 启用 `default_mode_request_user_input`，支持单次请求中的多题、选项说明和协议允许的自填项。`src/App.tsx` 按会话和请求 ID 排队，`ExtensionUIDialog.tsx` 每次显示一题，默认折叠选项说明，支持返回修改、数字键点选、自填回车和发送失败后重试。跳过以空答案列表回传，Pi 单题报告 `skipped: true`、批量请求中该题的 `answer` 为 `null`。关闭卡片仍取消整个请求。
- 题目和选项过长时中间区域滚动，底栏保持可见。问答麦克风复用 `Composer.tsx` 的语音设置与录音流程，转写结果写入当前题的自填栏，停录后可编辑再发送。问答关闭时停止为该题录音。ACP 的权限确认继续使用原有界面。

## 浏览器代理连接

- 构建后，Chrome / Edge 扩展位于 `dist-electron/browser-extension/`（含 `icons/` 下的 16/32/48/128 PNG 图标）。「设置 → 应用 → 浏览器」选择对应浏览器并打开目录。在 `chrome://extensions` 或 `edge://extensions` 开启开发人员模式并加载目录，然后在扩展图标中填入 Desk 的一次性连接码。配对凭证随浏览器配置保存，Desk 解除配对后会通过签名校验 `401` 通知扩展自动清除凭证（扩展长轮询断连会快速退避重连，并以 30 秒 alarm 作为唤醒兜底）。桥接只监听 `127.0.0.1:18764`，端口冲突会在设置中显示。外部网页主框架及同源 iframe 使用扩展的隔离世界接口；当前活跃标签优先用 `captureVisibleTab` 截图（免挂调试器），后台标签截图和经确认的脚本使用扩展的 debugger 接口；`navigate` 会等待页面加载完成并在 `/result` 中同步回传最新标签列表。
- 聊天输入框旁的地球按钮可绑定具体标签页（活跃标签置顶并带「当前」标记，超过 5 个时支持搜索），通过 `browser:state-changed` 实时同步状态，新聊天填写首条消息前也能选定。内置模式先在右侧打开网页，由 `RightPanel.tsx` 登记 Electron `<webview>`，触发聚焦时自动展开右侧面板；`electron/browser-control.ts` 按当前 URL 缓存 CDP 隔离世界 `executionContextId` 并运行快照、滚动、等待与控件操作。关闭内置面板会销毁其网页，重新打开后需重新绑定。
- `sigma_browser` 由 Pi 核心扩展直接注册，支持 `list / select / navigate / snapshot / click / type(submit) / press / scroll / wait / evaluate / screenshot`。Codex 和支持 MCP 的 ACP 客户端通过应用自带的 `browser-tool-mcp.cjs` 接入同一服务。第三方插件不随浏览器目标改写。普通点击、输入使用快照引用（含元素值、`checked`、`disabled`、`<select>` 选项及页面滚动位置），页面变化后要重新取快照。支持主框架、开放式 Shadow DOM 及同源 iframe；脚本始终单独确认，只读会话支持查看、滚动、等待和截图；确认请求通过聊天内非阻塞 `ExtensionUIDialog` 卡片呈现并支持随请求中止自动收起。URL 规则支持 `localhost:*`、`host:port`、纯域名与完整路径前缀，访问策略分「每次审查 / 默认 / 自动执行 / 仅手动浏览」四档。可运行 `node --test scripts/browser-control.test.mjs` 回归测试伴生认证、规则匹配与策略执行。

## 聊天运行日志与变更审阅

- `src/components/ChatTextActions.tsx` 在聊天时间线处理文字选择和右键菜单。选区可复制、搜索或作为引用加入当前草稿。`src/components/SideChat.tsx` 在右侧显示独立问答，首次发送才创建只读独立对话并复用当前智能体。取消侧边草稿时，主对话草稿保持可用。图片仍由原有图片菜单处理。

- 步骤动画跟随该条助手消息的 `isStreaming`。中止、结束或重新打开历史会话后，仍标记为 `in_progress` 的步骤显示静态暂停图标和「未完成」。原始步骤状态与已完成计数继续保留。

- `src/components/MessageItem.tsx`：运行中默认展开日志外层，显示过程说明和独立折叠的操作摘要；点摘要查看单项工具，再点该项查看参数、输出。长思考默认仅预览一行，可单独展开；「思考中 / 用时」控制日志外层，回复结束后自动收起。「N/M 步骤」独立控制任务步骤卡的展开/收起；运行中且日志展开时，步骤卡跟随显示在实时运行日志下方（随进度向下移动，不被顶出视口），折叠日志或运行结束后步骤卡回到顶部位于日志与正文之上。
- 命令行标红表示该次工具调用未成功，不等于整轮运行失败。点开该项看输出；例如 `rg` 没有匹配时返回 1，若它是同一批命令的最后一条，工具可能将整次调用标红，即使前一条搜索已正常完成。
- `src/run-log.ts` 仅将时间线上连续的工具合为一组，用原有文字作为分隔，不生成额外说明。`src/App.tsx` 区分思考与工具前的过程说明，回读时保留历史记录已有的块顺序；旧记录若已合并各段文字，不推测原来的穿插顺序。可运行 `node --test scripts/run-log.test.mjs` 验证分组和旧记录回退。
- `src/components/ThoughtText.tsx` 对过程文字使用 Markdown 行内分词，只渲染加粗，不执行 HTML。日志中多余空行由 `compactRunText` 收紧，字重、行高和条目间距由 `src/index.css` 的 `.steps-*` 样式设置，不修改正文 Markdown 或工具输出。
- `src/turn-reviews.ts` 按助手回复时间将审阅记录与消息关联（避免回读后消息 ID 变化），`ChatView.tsx` 将 `ChangedFilesCard.tsx` 挂在对应回复下，即便下一轮还在运行也保留旧卡片。无轮次记录时 Git 项目仍可显示当前工作区变更。`RightPanel.tsx` 按记录 ID 打开对应整轮或单文件 Diff，Git 工作区是独立来源。
- 助手回复下的审阅卡由 `MessageItem.tsx` 的 `.msg-assistant-review` 承载，在 `src/index.css` 中用 `align-self: stretch` 撑满对话正文列。标题行的文件统计、空白和边缘均可展开或收起，右侧「查看变更」按钮打开差异面板。`.changed-files-toggle::after` 负责覆盖整行，查看按钮在其上方。卡片过窄时，检查外层的 `align-items`。
- `electron/workspace-changes.ts` 提供回合级快照与差异引擎。`electron/main.ts` 在发送 `prompt` 前或 `agent_start` 时读取工作区基线，记录 `message_end` 的助手回复时间，结束后对比工作区并将该轮文件和 Diff 持久化到 `<userData>/pi-desk/turn-changes/`。纯问答不会清掉旧记录，删除会话或项目时清理快照。
- `Composer.tsx` 在 Git 项目提供 `/review`，`App.tsx` 用本地对话选项选择未提交变更、基准分支、具体提交或可用的会话历史快照。`/review` 后可附审查重点。历史范围优先使用「查看变更」选定的记录，否则取同一会话最近记录。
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

## 聊天交付文件

自 0.1.6 起，回复结束后由 src/file-deliverables.ts 从最终回复和本轮文件变更中筛选一份主产出，确认本地文件存在再显示。DeliverableFileCard.tsx 用统一细边框、文件类型图标、文件名和「打开」菜单展示结果。类型保留在副标题，变更颜色用于正文链接。完整路径、打开方式和另存为沿用 FileContextMenu.tsx，文件操作由 Electron 主进程执行。可运行 node --test scripts/file-deliverables.test.mjs 回归路径、类型和主文件选择。

## 聊天内图片预览

- `src/components/MessageItem.tsx` 合并工具返回的图片和从回复、工具输出中识别的本地图片。本地文件由 `electron/main.ts` 的 `media:read-local-image` 读取。
- 生图缓存、用户指定的保存路径和工具内嵌图片可能指向同一份内容。图库按 Base64 图片内容去重，保留可打开的本地路径，并让同一图片的其他路径也能打开对应预览。
- `src/index.css` 控制对话内的主图和缩略图布局。单图直接预览，多图点选右侧缩略图切换主图。点主图进入 `src/components/ImageLightbox.tsx`，可放大和在同组内翻看。
- `src/components/ImageContextMenu.tsx` 提供图像右键操作。`src/index.css` 中的 `.image-context-menu` 控制菜单尺寸，常规宽度为 162px，每项最小高度为 28px。新标签页由 `src/components/RightPanel.tsx` 显示，添加到聊天写入当前会话的输入附件，复制和下载复用 `src/image-actions.ts`。
- 左键拖出聊天图片时，`electron/main.ts` 调用 Electron 原生文件拖拽。由 `electron/image-files.ts` 将图片保存成保留格式的临时文件。资源管理器优先定位原文件，内嵌图片可定位到临时文件。
