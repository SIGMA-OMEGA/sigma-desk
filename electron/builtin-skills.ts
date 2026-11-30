import { createHash } from 'node:crypto';
import type { SkillsManager } from './skills-manager';
import type { AppStore } from './store';

interface BuiltinSkillTemplate {
  seedId: string;
  name: string;
  category: string;
  description: string;
  disableModelInvocation?: boolean;
  body: string;
}

// Released default bodies eligible for an in-place upgrade. A modified description or body opts out.
const previousSkillContent: Record<string, string> = {
  'sigma-find-skills': '12d538a718ce6a9e1bff8774574a4721b4d41f9841e58a51a7568ffe9d997f1a',
  'sigma-skill-creator': 'a8b688bafbf6d064eb85e477ffbbfdd53f854ccff6865adc245f6a9a3212c8e3',
  'sigma-skill-scope': '7a7ea75dcdfc8cb8124368b67e6ddba15de13b93e56d1edaf9af31397b2eed94',
  'generative-ui': '88f5a3c45968c0e88405aca25746d540c76fb12330651d58990a1987f46fa351',
};
const previousFindSkillWithExtendedGuidance = '0821608e73087e04155df690aac9cc2a8496c2d8af0d5e5b7c77a21f78ade817';

const BUILTIN_META_SKILLS: BuiltinSkillTemplate[] = [
  // ===== 自进化元技能 =====
  {
    seedId: 'sigma-find-skills',
    name: 'sigma-find-skills',
    category: '自进化元技能',
    description:
      '在 Sigma Desk 查找已有技能及插件，核对当前会话是否可用。适用于用户询问有哪些技能、请求找技能或任务确实需要专门的工作流。',
    body: `# Sigma Desk 技能发现指南（Find Skills）

当任务涉及专业工作流、特定格式处理、第三方生态或重复性工程任务时，优先寻找现成技能，避免重复造轮子。

## 1. 标准检索顺序
1. **调用 \`sigma_discover_skills\`（优先）**，依次检查：
   - **Sigma Desk 已安装技能**（注意检查是否存在「已安装但未在当前项目启用」的技能）。
   - **Sigma 内置插件市场**（如 Google Workspace、Data Agent Kit、Swarm、Chrome DevTools、Playwright、Figma、Canva、GitHub 等）。
   - **本机其他代理目录**（\`~/.agents/skills\`、\`~/.claude/skills\`、\`~/.codex/skills\`、\`~/.pi/agent/skills\` 及项目 \`.agents/skills\`）。
2. 若本地和内置市场无命中，且具备联网能力：
   - 将 \`sigma_discover_skills\` 的 \`searchGitHub\` 设为 \`true\` 检索公开开源技能仓库（如 Anthropic skills、skills.sh 生态仓库等）。

## 2. 根据用户意图处理结果
- 「帮我找」「有哪些」「能不能用」属于查询。返回技能名称、来源和本项目状态；已启用且可自动调用的技能可以按任务使用。
- 用户明确要求「打开/启用」「装好/导入」或「做成技能」并指明目标时，分别使用 \`sigma_set_skill_scope\`、\`sigma_import_skill\` 或 \`sigma_save_skill\`。启用前说明拟用范围；导入前检查技能说明与来源。
- 当技能确实是继续当前任务的前提、用户尚未授权操作时，可提出一项具体操作。Pi 的执行工具会用对话选项确认，用户选取消或跳过就结束此次操作。若目标或作用域未定，先用 \`sigma_ask_user\` 确认要操作的对象。
- 插件市场命中时，说明插件名称和安装入口。当前代理缺少 Sigma Desk 管理工具时，给出可用入口。
- 未找到时可提出创建方案，收到明确同意后再调用 \`sigma_save_skill\`。`,
  },
  {
    seedId: 'sigma-skill-creator',
    name: 'sigma-skill-creator',
    category: '自进化元技能',
    description:
      '在用户要求或同意时，将流程封装为 Sigma Desk 技能，编写或更新 SKILL.md 与配套资料。',
    body: `# Sigma Desk 技能制作指南（Skill Creator）

将一套可复用工作流、领域知识或自动化脚本封装成高质量、可维护的 Agent Skill，并直接注册到 Sigma Desk 立即生效。

## 1. 设计原则
1. **单一清晰职责**：一个技能解决一类明确问题。
2. **高辨识度触发描述（\`description\`）**：写清做什么（What）、何时触发（When to use）与何时不要触发（When NOT to use）。
3. **正文精炼、可执行**：输入前提 → 明确步骤 → 边界避坑 → 验收标准；重复脚本放 \`scripts/\`，长文档放 \`references/\`。

## 2. 落盘前必做：作用域判定
调用 \`sigma_save_skill\` 前必须按 \`sigma-skill-scope\` 判定：
- 项目范围：\`global\` vs \`current_project\` vs \`specific_projects\`
- CLI 范围：\`all\` vs \`specific\`（指定 \`targetEngines\`）
- 触发方式：\`auto\` vs \`manual\`（仅 \`/skill:名称\`）

## 3. 保存
用户要求创建或同意后，调用 \`sigma_save_skill\`。保存后说明技能名称、作用域和触发方式。`,
  },
  {
    seedId: 'sigma-skill-scope',
    name: 'sigma-skill-scope',
    category: '自进化元技能',
    description:
      '判断并配置技能的作用域（全局通用 vs 仅指定项目 / 指定 CLI / 仅手动 /skill: 调用）。在新建技能、导入外部技能、整理技能库，或用户询问某个技能应该设为全局还是指定使用时使用。',
    body: `# Sigma Desk 技能作用域裁决规范（Skill Scope Advisor）

按**三维度决策矩阵**判断技能应该「全局使用」还是「指定使用」：

## 维度一：项目范围
- **全局通用（\`scopeMode: "global"\`）**：跨项目可复用的通用能力（代码审查、图表、PDF/Excel、通用调试等）。
- **仅当前/指定项目（\`scopeMode: "current_project"\`）**：强依赖特定仓库目录结构、私有 API、专有业务表或项目部署流程的技能。

## 维度二：代理范围
- **所有 CLI 通用（\`cliScope: "all"\`）**：纯方法论、SOP、通用脚本类技能（默认优先）。
- **指定 CLI 专属（\`cliScope: "specific"\` + \`targetEngines\`）**：强依赖特定 CLI 专有工具或扩展的技能。

## 维度三：触发方式
- **自动触发（\`invocation: "auto"\`）**：高频常规、低风险辅助能力。
- **仅手动指定（\`invocation: "manual"\`）**：高风险发布/修改类操作、极度垂直模板或易与日常聊天混淆的技能。

给出简洁的三维度判定与理由。用户要求应用或确认后，再调用 \`sigma_set_skill_scope\`。`,
  },
  {
    seedId: 'sigma-self-improve',
    name: 'sigma-self-improve',
    category: '自进化元技能',
    description:
      '用中学与工作台自进化：在完成复杂任务、解决棘手问题或收到用户纠正后，将可复用经验沉淀为 Sigma Desk 的长期记忆（USER.md/MEMORY.md）、Rule（规则）、Skill（技能）或插件扩展方案。',
    body: `# Sigma Desk 自进化与经验沉淀（Self-Improve）

参考 Hermes-Agent 与 Codex 的自学习闭环，把有效经验分层沉淀到最合适的载体：

| 经验类型 | 载体 | 工具 |
| :--- | :--- | :--- |
| 个人偏好、沟通习惯、项目环境事实 | **长期记忆（USER.md / MEMORY.md）** | \`sigma_memory_write\` |
| 必须严格遵守的硬性规范与代码约束 | **规则（Rule）** | \`sigma_save_rule\` |
| 可复用的多步工作流、SOP 与工具脚本 | **技能（Skill）** | \`sigma_save_skill\`（配合 \`sigma-skill-scope\`） |
| 需要全新原生工具或 MCP 集成 | **Sigma 插件包** | 参考 \`sigma-plugin\` 编写 \`sigma-plugin.json\` |

原则：敏感密钥绝不写入记忆；用户明确说「记住/做成技能」时直接落盘，否则在任务收尾用 1~2 句话建议沉淀方案。`,
  },

  // ===== 平台与定制 =====
  {
    seedId: 'sigma-desk-guide',
    name: 'sigma-desk-guide',
    category: '平台与定制',
    description:
      'Sigma Desk（及多 CLI：Pi / Codex / Antigravity / Claude）使用、架构、模型、媒体生成、记忆与配置参考指南。当用户询问如何配置或使用 Sigma Desk 功能时触发。',
    body: `# Sigma Desk 平台使用与配置指南

Sigma Desk 是基于 Electron + React + TypeScript 的多 CLI 桌面 AI 工作台。

## 核心模块速查
1. **多 CLI 引擎**：「设置 → 账户」可管理 Pi、Codex、Antigravity、Claude 等 CLI 登录与路径；聊天底部可按会话切换 CLI 与模型。
2. **模型与媒体生成**：「设置 → 模型」管理自定义对话提供商（\`~/.pi/agent/models.json\`）以及独立生图/生视频模型（支持 24 种协议自动识别、自动画幅与 \`@image\` / \`@video\` 指定调用）。
3. **个性化与自动记忆**：「设置 → 个性化」管理 \`USER.md\` / \`MEMORY.md\`、自动学习开关、工具聊天记忆开关、回复语气/排版偏好及 Pi 上下文压缩阈值。
4. **插件、技能与规则**：左侧方块图标进入独立工作区，支持内置插件市场（含 MCP 自动同步）、自定义技能与全局/项目规则（\`@rule:\`）。
5. **使用情况和统计**：「设置 → 使用情况和统计」按提供商分类折叠汇总对话 Token 与生图费用，支持一键拉取官网阶梯/图片单价与行内自定义编辑。`,
  },
  {
    seedId: 'sigma-customizations',
    name: 'sigma-customizations',
    category: '平台与定制',
    description:
      '指导在 Sigma Desk 中创建与组织 Skills、Rules、Plugins、Pi Extensions、MCP 服务及理解加载优先级。',
    body: `# Sigma Desk 定制系统指南（Skills / Rules / Plugins / MCP / Extensions）

## 加载与生效优先级
1. **Rules（规则）**：全局规则 + 当前项目规则，自动注入所有 CLI；标为「仅手动」的规则可通过 \`@rule:名称\` 按需展开。
2. **Skills（技能）**：同名时「我的技能」优先于插件附带技能；按「项目覆盖 > 全局开关」及 \`cliScope\` 过滤后，Pi 通过 \`--skill\` 加载，外部 CLI 通过上下文块注入。
3. **Pi Extensions（原生扩展）**：默认加载 \`pi-desk-core-extension.mjs\`，启用团队模式时加载 \`pi-team-extension.mjs\`，已启用插件自带的扩展入口通过 \`--extension\` 自动加载。
4. **MCP 服务**：插件安装/启停时自动同步到 \`~/.pi/agent/mcp.json\`，远程 OAuth 凭证统一存储在 \`~/.pi/agent/mcp-auth.json\`。

## 选型建议
- 一句话偏好 → **Memory / Rule**
- 多步 SOP 与脚本 → **Skill**
- 外部 SaaS/数据库对接 → **Plugin + MCP**
- 全新本地交互工具 → **Pi Extension**`,
  },
  {
    seedId: 'sigma-plugin',
    name: 'sigma-plugin',
    category: '平台与定制',
    description:
      '创建、打包、校验与管理 Sigma Desk 插件包（sigma-plugin.json、配套 skills/ 与 Pi extensions/）。当用户希望把能力打包为可分享插件时使用。',
    body: `# Sigma Desk 插件开发与打包指南

## 标准目录结构
\`\`\`text
my-plugin/
├── sigma-plugin.json
├── skills/
│   └── my-skill/
│       └── SKILL.md
└── extensions/          # 可选：自包含 Pi Extension (.mjs / .ts)
    └── index.mjs
\`\`\`

## \`sigma-plugin.json\` 清单规范
\`\`\`json
{
  "id": "my-plugin",
  "name": "我的插件",
  "description": "插件核心能力说明",
  "version": "1.0.0",
  "category": "办公效率",
  "skills": ["skills/my-skill"],
  "extensions": ["extensions/index.mjs"]
}
\`\`\`

## 交付步骤
1. 生成目录、\`sigma-plugin.json\` 与 \`SKILL.md\`（目录名须与 frontmatter \`name\` 一致）。
2. 如含扩展脚本，确保使用标准 \`export default function (pi) { pi.registerTool(...); }\` 导出并用 \`node --check\` 验证语法。
3. 引导用户在 Sigma Desk「插件 → 添加 → 导入本地文件夹」或直接从 GitHub 安装。`,
  },
  {
    seedId: 'migrate-agent-settings',
    name: 'migrate-agent-settings',
    category: '平台与定制',
    description:
      '从 Claude Code、Codex、Cursor、Antigravity 或 Gemini CLI 迁移 Skills、Rules、AGENTS.md 和 MCP 配置到 Sigma Desk。',
    body: `# 从其他 AI 代理迁移配置到 Sigma Desk

当用户希望把 Claude Code、Codex、Cursor、Antigravity 或 Gemini CLI 的既有配置迁入 Sigma Desk 时执行以下流程：

1. **清点来源目录**：
   - Skills：\`~/.claude/skills\`、\`~/.codex/skills\`、\`~/.agents/skills\`、\`~/.gemini/antigravity\`、项目 \`.cursor/rules\` / \`.agents/skills\`
   - 规则与指令：\`CLAUDE.md\`、\`AGENTS.md\`、\`.cursorrules\`、\`GEMINI.md\`
   - MCP 配置：\`~/.claude.json\`、\`~/.codex/config.toml\`、\`~/.cursor/mcp.json\`
2. **分类迁移（严禁直接盲目全量覆盖）**：
   - 先用 \`sigma_discover_skills\` 列出本机可导入技能，经用户确认后用 \`sigma_import_skill\` 逐项导入并按 \`sigma-skill-scope\` 分配全局/项目作用域。
   - 将规则类指令提炼后调用 \`sigma_save_rule\` 分别存为全局规则或项目规则。
   - MCP 条目先脱敏检查环境变量与凭证，再合并写入 \`~/.pi/agent/mcp.json\`（或直接启用 Sigma 内置插件市场对应插件）。`,
  },
  {
    seedId: 'migrate-workflows',
    name: 'migrate-workflows',
    category: '平台与定制',
    description:
      '将旧版 workflow Markdown、提示词模板或零散自动化说明迁移并重构为标准 Agent Skill（SKILL.md）。',
    body: `# 将旧版 Workflow 迁移为标准 SKILL.md

1. 读取目标旧 workflow / 提示词文件，识别其核心目标、输入参数、执行步骤与外部依赖。
2. 抽取可复用的确定性命令或脚手架逻辑到 \`scripts/\`，把说明改写为结构清晰的 \`SKILL.md\`（包含精准 \`name\`、\`description\` 触发条件、步骤清单与验证标准）。
3. 调用 \`sigma-skill-scope\` 判定归属（全局 vs 当前项目、自动 vs 仅手动 \`/skill:\` 调用）。
4. 调用 \`sigma_save_skill\` 直接注册到 Sigma Desk，并在确认无误后建议归档旧文件。`,
  },

  // ===== 界面与交互 =====
  {
    seedId: 'generative-ui',
    name: 'generative-ui',
    category: '界面与交互',
    description:
      '为架构、流程、时序和状态生成聊天内 Mermaid 图，为数据分析或教学生成可预览的图表和交互演示。',
    body: `# 富交互可视化与图表输出指南（Generative UI）

当文字不足以直观表达架构、数据趋势、交互原型或教学演示时，优先输出高质量视觉内容：

1. **优先用原生 Mermaid 代码块**（Sigma Desk 对话区直接渲染）：
   - 架构/流程：\`flowchart TD\` / \`flowchart LR\`
   - 时序交互：\`sequenceDiagram\`
   - 状态机：\`stateDiagram-v2\`
   - 实体关系：\`erDiagram\`
   - 注意：含括号/特殊字符的节点标签务必用双引号包裹，例如 \`A["服务 (v2)"]\`。
2. Mermaid 图以静态图显示。提示重要条件、数据单位与时间范围，避免为同一结论叠加重复图表。
3. 交互演示、原型和动态仪表盘使用可独立打开的 HTML（内联 CSS/JS/SVG，无外部 CDN 依赖）。提供可打开的文件路径，并总结关键结论。`,
  },
  {
    seedId: 'mcp-app-development',
    name: 'mcp-app-development',
    category: '界面与交互',
    description:
      '开发、打包、配置与调试 MCP Server 及带交互界面的 MCP App，并接入 Sigma Desk 的 mcp.json 与插件系统。',
    body: `# MCP Server 与 MCP App 开发调试指南

1. **选型**：
   - 本地工具集成优先用 \`stdio\` 传输（TypeScript \`@modelcontextprotocol/sdk\` 或 Python \`fastmcp\`）；
   - 跨团队/云端服务优先用 Streamable HTTP + OAuth。
2. **工具契约设计**：
   - 每个 tool 必须具备清晰的参数 JSON Schema、幂等/只读标注、可控输出长度与明确错误提示。
   - 若返回富交互界面（MCP App / HTML 资源），提供清晰的文本降级摘要以便纯文本 CLI 也能理解结果。
3. **接入 Sigma Desk**：
   - 将配置写入 \`~/.pi/agent/mcp.json\`（或打包为 \`sigma-plugin.json\` 插件），通过「设置 → 配置」或「插件」页验证连接与工具发现。`,
  },
  {
    seedId: 'ui-plugin-navigation',
    name: 'ui-plugin-navigation',
    category: '界面与交互',
    description:
      '帮助用户快速定位 Sigma Desk 各个功能面板（插件库、技能、规则、个性化记忆、模型与媒体配置、用量统计、智能体团队）并指导一键直达。',
    body: `# Sigma Desk 界面面板导航指南

当用户找不到某个设置项或功能入口时，给出准确直观的路径指引：
- **插件 / 技能 / 规则**：点击最左侧功能栏的「方块」图标（或在「设置 → 插件与技能」原位切换）。
- **个性化与长期记忆**：点击左下角「设置 → 个性化」，可开关记忆、管理 \`USER.md\` / \`MEMORY.md\`、点击「立即学习更新」或配置语气与排版。
- **模型、生图与生视频**：「设置 → 模型」，上部管理对话提供商与一键测试，下部管理生图/生视频提供商、默认模型与自动画幅。
- **使用情况和统计**：「设置 → 使用情况和统计」，查看 CLI 剩余额度、按提供商折叠汇总的 Token + 图片费用及「更新官网单价」。
- **智能体团队**：「设置 → 智能体团队」，开启多模型协同（Scout / Planner / Worker / Reviewer）。`,
  },

  // ===== 编排与自动化 =====
  {
    seedId: 'run-workflow',
    name: 'run-workflow',
    category: '编排与自动化',
    description:
      '用 Python 或 Node.js 脚本编排多阶段、并行扇出（fan-out）或流水线式多 Agent 工作流，适合大批量文件处理、多视角审查与聚合分析。',
    body: `# 多 Agent 脚本化工作流编排指南（Run Workflow）

当任务需要同时处理大量独立目标（如批量审计 20+ 文件、多角度并行评审、分阶段提取再聚合）时，不要串行硬跑，按以下模式编排：

1. **并发扇出（Fan-out）**：用 Python \`concurrent.futures\` / \`asyncio\` 或 Pi \`agent_team\` 并行模式（\`tasks\`）同时处理独立切片，控制最大并发（建议 3～5）避免触发限流。
2. **分阶段流水线（Pipeline）**：Stage 1 侦察提取结构化 JSON → Stage 2 并行加工 → Stage 3 汇总校验与去重（可结合 \`agent_team\` 的 \`chain\` 模式）。
3. **幂等与断点续跑**：把每一步中间结果写入项目临时目录（如 \`.sigma-workflow/\`），失败时仅重跑未完成切片。`,
  },
  {
    seedId: 'automation',
    name: 'automation',
    category: '编排与自动化',
    description:
      '交互式设计可复用的后台自动化任务与周期工作流，并调用 sigma_save_automation 直接保存到 Sigma Desk 的「自动化」面板。',
    body: `# Sigma Desk 自动化任务设计指南（Automation）

当用户想要创建可重复运行的自动化工作流（如「每天汇总变更」「每周生成周报」「提交前自动体检」）时：

1. 先明确 4 个要素：**触发目标项目**、**执行步骤与输入源**、**产出物格式与保存路径**、**安全边界**（只读分析还是允许修改文件）。
2. 将指令打磨为自包含、无歧义、可重复执行的 Prompt 模板。
3. 调用 \`sigma_save_automation\` 直接写入 Sigma Desk 的「自动化」工作流列表（自动绑定当前项目），完成后提示用户可在左侧「自动化」面板一键触发或再次编辑。`,
  },
  {
    seedId: 'conversations',
    name: 'conversations',
    category: '编排与自动化',
    description:
      '通过 Sigma Desk 本地能力桥接批量管理与检索本地会话（列出、新建、重命名、置顶、跨会话关键词回忆）。',
    body: `# Sigma Desk 本地会话管理与检索指南（Conversations）

你可以通过以下原生工具直接管理 Sigma Desk 本地会话：
- **\`sigma_manage_conversations\`**：
  - \`action: "list"\`：查看当前项目或全部项目的会话列表（标题、引擎、置顶状态、更新时间）。
  - \`action: "create"\`：按指定标题和 CLI 引擎创建新会话。
  - \`action: "rename"\`：规范化或批量重命名会话标题。
  - \`action: "pin"\`：置顶或取消置顶重要会话。
- **\`sigma_session_search\`**：跨历史会话检索过往技术决策、代码片段或讨论结论。

批量修改多个会话前，先向用户展示计划修改的清单。`,
  },

  // ===== 研究与审查 =====
  {
    seedId: 'sigma-deep-research',
    name: 'sigma-deep-research',
    category: '研究与审查',
    disableModelInvocation: true,
    description: '多来源查证、技术和产品选型、业务调研或文献综述。使用 /skill:sigma-deep-research 手动启动。',
    body: `# 深度研究

1. 明确待回答的问题、范围、时间截点和交付格式。只有关键条件无法推断时才提问。
2. 拆解待证实的关键结论，用当前代理可用的搜索工具或已连接浏览器研究。优先使用官方文档、原始研究、公开数据和直接声明，打开原文并核对日期、定义和适用条件。
3. 对关键结论核对独立来源。记录资料标题、机构、日期、链接和支持的论点。遇到矛盾时找出适用口径或证据差异，并标出仍无法确认的部分。
4. 先回答用户关心的问题，再给证据、适用条件和结论。将链接放在对应结论旁。根据用户要求交付聊天总结或独立文件。
5. 搜索不可用时，说明能查到的材料和缺口。未打开或核实的页面不能当作证据。`,
  },
  {
    seedId: 'sigma-code-review',
    name: 'sigma-code-review',
    category: '研究与审查',
    disableModelInvocation: true,
    description: '只读审查用户选中的代码差异，优先指出可复现缺陷与回归。使用 /skill:sigma-code-review 手动启动。',
    body: `# AI 代码审查

围绕用户选定的 Diff 查找本次变更引入的可执行缺陷、回归、兼容性问题或安全问题。历史快照以提供的差异为准。

- 按严重度排序，每项包含文件路径、Diff 可证实的行号、触发条件、影响和最小修正方向。
- 无法从差异证实的推测单列为待验证项。部分差异缺失或截断时标明覆盖范围。
- 没有发现问题时直接说明。保持只读。`,
  },

  // ===== 群体协作 =====
  {
    seedId: 'swarm-pane',
    name: 'swarm-pane',
    category: '群体协作',
    disableModelInvocation: true,
    description:
      '仅在多智能体群体协作（Swarm）模式中由协调者使用：规划群体总目标、划分独立任务片并维护共享任务板进度。',
    body: `# Sigma Swarm 协调者看板规范（Swarm Coordinator）

当进入多智能体群体协作任务时，作为协调者（Coordinator）遵循以下协作协议：

1. **先立总目标再分片**：用 \`update_steps\` 列出整体阶段，再通过 \`swarm_board\`（若已安装 Swarm 插件）或 \`agent_team\` 为每个子智能体分配**互不重叠的文件/职责边界**。
2. **清晰 Brief**：每个子任务必须写明输入上下文、负责范围、禁止修改区域与「完成定义（Definition of Done）」。
3. **合流验收**：所有子任务回报后，由协调者统一做冲突检查、类型检查与最终构建验证，再向用户汇报完整结果。`,
  },
  {
    seedId: 'swarm-monitor',
    name: 'swarm-monitor',
    category: '群体协作',
    disableModelInvocation: true,
    description:
      '仅在多智能体群体协作（Swarm）模式中用于状态巡检：识别停滞子任务、阻塞依赖并定位可解除阻塞的成员。',
    body: `# Sigma Swarm 状态巡检规范（Swarm Monitor）

在多智能体协作巡检时执行：
1. 读取 \`swarm_board\` 状态与各成员最新回报，区分 \`working\` / \`waiting\` / \`blocked\` / \`done\`。
2. 识别长时间无进展或循环报错的子任务，判断根因（缺少前置产出、权限阻塞、模型限流或目标不明确）。
3. 精准点名唯一能解除阻塞的成员并给出最小化补救建议，避免打扰正常推进的成员。`,
  },
];

/**
 * Seeds Sigma Desk's built-in categorized skills once per seedId.
 * Backfills metadata and updates known default bodies without changing user settings or recreating deletions.
 */
export function ensureBuiltinMetaSkills(store: AppStore, skillsManager: SkillsManager): void {
  const settings = store.getSettings();
  const seeded = new Set<string>(
    Array.isArray(settings.seededBuiltinSkillIds) ? settings.seededBuiltinSkillIds : []
  );
  const existingSkills = skillsManager.listSkills();
  const existingByName = new Map(existingSkills.map((s) => [s.name.toLowerCase(), s]));
  let mutated = false;

  for (const tpl of BUILTIN_META_SKILLS) {
    const existing = existingByName.get(tpl.name.toLowerCase());
    // Backfill category on previously seeded built-in skills that didn't have one yet
    if (existing && !existing.category && tpl.category) {
      try {
        skillsManager.updateSkill(existing.id, { category: tpl.category });
      } catch {
        // ignore
      }
    }
    if (seeded.has(tpl.seedId)) {
      if (existing?.origin === 'managed' && !existing.sourceUrl && previousSkillContent[tpl.seedId]) {
        try {
          const doc = skillsManager.readSkill(existing.id);
          const digest = doc && createHash('sha256').update(`${doc.description}\n${doc.body}`).digest('hex');
          if (digest === previousSkillContent[tpl.seedId]) {
            skillsManager.updateSkill(existing.id, { description: tpl.description, body: tpl.body });
          } else if (doc && tpl.seedId === 'sigma-find-skills' && digest === previousFindSkillWithExtendedGuidance) {
            const searchInstructions = doc.body.slice(0, doc.body.indexOf('## 2.'));
            const actionInstructions = tpl.body.slice(tpl.body.indexOf('## 2.'));
            skillsManager.updateSkill(existing.id, { body: searchInstructions + actionInstructions });
          }
        } catch (err) {
          console.warn(`[builtin-skills] failed to update ${tpl.name}:`, err);
        }
      }
      continue;
    }
    if (!existing) {
      try {
        const created = skillsManager.createSkill({
          name: tpl.name,
          category: tpl.category,
          description: tpl.description,
          body: tpl.body,
          enabled: true,
          disableModelInvocation: Boolean(tpl.disableModelInvocation),
          cliScope: 'all',
          targetEngines: [],
        });
        existingByName.set(created.name.toLowerCase(), created);
      } catch (err) {
        console.warn(`[builtin-skills] failed to seed ${tpl.name}:`, err);
        continue;
      }
    }
    seeded.add(tpl.seedId);
    mutated = true;
  }

  if (mutated) {
    store.updateSettings({
      seededBuiltinSkillIds: Array.from(seeded),
    });
  }
}
