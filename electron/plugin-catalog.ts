import type { PluginCatalogItem } from './types';

interface LibraryPlugin {
  info: PluginCatalogItem;
  instructions: string[];
  extensionCode?: string;
}

export const pluginLibrary: LibraryPlugin[] = [
  // ===== Google Workspace =====
  {
    info: {
      id: 'google-docs',
      name: 'Google Docs',
      vendor: 'Google',
      version: '1.0.0',
      category: 'Google Workspace',
      description: '读取、起草与编辑 Google 文档，支持结构化整理与协作批注。',
      docsUrl: 'https://developers.google.com/workspace/docs/api',
      authHint: '需连接 Google Workspace OAuth 凭证后启用',
      authGuide: {
        kind: 'web-token',
        buttonLabel: '前往 Google Cloud 获取凭证',
        actionUrl: 'https://console.cloud.google.com/apis/credentials',
        summary: '前往 Google Cloud 凭证页下载桌面应用 OAuth JSON 文件，并在下方填入文件路径（首次调用自动跳浏览器授权）。',
        steps: [
          '点击上方按钮打开 Google Cloud 凭证页面，下载桌面端 OAuth JSON 文件',
          '将本地 JSON 文件路径粘贴到下方并保存即可',
        ],
      },
      mcpServer: {
        serverKey: 'google-docs',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-gdrive'],
      },
      envFields: [
        {
          key: 'GDRIVE_CREDENTIALS_PATH',
          label: 'Google OAuth 凭证 JSON 路径',
          placeholder: 'C:\\Users\\...\\gcp-oauth.keys.json',
        },
      ],
      skills: [
        {
          name: 'google-docs',
          description: '通过 Google Docs MCP 检索、阅读、起草与修订 Google 文档。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '优先使用已连接的 `google-docs` MCP 工具读取目标文档内容与标题层级。修改长文档前先向用户确认结构大纲与修改范围；保留原有标题层级和引用链接，不擅自删除未提及的段落。',
    ],
  },
  {
    info: {
      id: 'google-sheets',
      name: 'Google Sheets',
      vendor: 'Google',
      version: '1.0.0',
      category: 'Google Workspace',
      description: '读取、写入与格式化 Google 表格，支持公式核对与汇总分析。',
      docsUrl: 'https://developers.google.com/workspace/sheets/api',
      authHint: '需连接 Google OAuth 或服务账号凭证',
      authGuide: {
        kind: 'web-token',
        buttonLabel: '前往 Google Cloud 获取凭证',
        actionUrl: 'https://console.cloud.google.com/apis/credentials',
        summary: '前往 Google Cloud 凭证页下载 OAuth JSON 文件，将本地文件路径填入下方保存即可。',
      },
      mcpServer: {
        serverKey: 'google-sheets',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', 'mcp-google-sheets@latest'],
      },
      envFields: [
        {
          key: 'CREDENTIALS_PATH',
          label: 'Google 凭证文件路径',
          placeholder: 'C:\\Users\\...\\credentials.json',
        },
      ],
      skills: [
        {
          name: 'google-sheets',
          description: '读取、筛选、核对公式并更新 Google Sheets 工作表数据。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '操作 Google Sheets 前先读取工作表列表、表头与示例行，确认单位、日期格式及公式列。批量写入前明确提示目标范围，避免覆盖已有公式或汇总行。',
    ],
  },
  {
    info: {
      id: 'google-slides',
      name: 'Google Slides',
      vendor: 'Google',
      version: '1.0.0',
      category: 'Google Workspace',
      description: '读取、编辑与导出 Google 幻灯片，快速整理演示文稿结构。',
      docsUrl: 'https://developers.google.com/workspace/slides/api',
      authHint: '需连接 Google Workspace OAuth 凭证',
      authGuide: {
        kind: 'web-token',
        buttonLabel: '前往 Google Cloud 获取凭证',
        actionUrl: 'https://console.cloud.google.com/apis/credentials',
        summary: '前往 Google Cloud 凭证页下载 OAuth JSON 文件，将本地文件路径填入下方保存即可。',
      },
      mcpServer: {
        serverKey: 'google-slides',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-gdrive'],
      },
      envFields: [
        {
          key: 'GDRIVE_CREDENTIALS_PATH',
          label: 'Google OAuth 凭证 JSON 路径',
          placeholder: 'C:\\Users\\...\\gcp-oauth.keys.json',
        },
      ],
      skills: [
        {
          name: 'google-slides',
          description: '审查与整理 Google Slides 演示文稿页面内容与演讲备注。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '读取 Google Slides 演示文稿时先梳理总页数、每页主标题与核心要点。优化页面时保持单页信息精炼，同步维护演讲者备注。',
    ],
  },
  {
    info: {
      id: 'google-drive',
      name: 'Google Drive',
      vendor: 'Google',
      version: '1.0.0',
      category: 'Google Workspace',
      description: '搜索、读取、上传与整理 Google 云端硬盘中的文档与资料。',
      docsUrl: 'https://developers.google.com/workspace/drive/api',
      authHint: '需连接 Google OAuth 凭证文件',
      authGuide: {
        kind: 'web-token',
        buttonLabel: '前往 Google Cloud 获取凭证',
        actionUrl: 'https://console.cloud.google.com/apis/credentials',
        summary: '前往 Google Cloud 凭证页下载 OAuth JSON 文件，将本地文件路径填入下方保存即可。',
      },
      mcpServer: {
        serverKey: 'google-drive',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-gdrive'],
      },
      envFields: [
        {
          key: 'GDRIVE_CREDENTIALS_PATH',
          label: 'Google OAuth 凭证 JSON 路径',
          placeholder: 'C:\\Users\\...\\gcp-oauth.keys.json',
        },
      ],
      skills: [
        {
          name: 'google-drive',
          description: '在 Google Drive 中按关键词、类型与修改时间检索和汇总文件。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '通过 `google-drive` MCP 检索文件时优先结合文件名、MIME 类型和修改时间缩小范围。对共享权限变更、删除或移动操作先向用户确认目标文件 ID 与路径。',
    ],
  },
  {
    info: {
      id: 'google-calendar',
      name: 'Google Calendar',
      vendor: 'Google',
      version: '1.0.0',
      category: 'Google Workspace',
      description: '查看空闲时段、安排会议日程并管理 Google 日历提醒。',
      docsUrl: 'https://developers.google.com/workspace/calendar/api',
      authHint: '需连接 Google Calendar OAuth 凭证',
      authGuide: {
        kind: 'web-token',
        buttonLabel: '前往 Google Cloud 获取凭证',
        actionUrl: 'https://console.cloud.google.com/apis/credentials',
        summary: '前往 Google Cloud 凭证页下载 OAuth JSON 文件，将本地文件路径填入下方保存即可。',
      },
      mcpServer: {
        serverKey: 'google-calendar',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@cocal/google-calendar-mcp'],
      },
      envFields: [
        {
          key: 'GOOGLE_OAUTH_CREDENTIALS',
          label: 'Google OAuth 凭证 JSON 路径',
          placeholder: 'C:\\Users\\...\\gcp-oauth.keys.json',
        },
      ],
      skills: [
        {
          name: 'google-calendar',
          description: '查询日程冲突、规划会议时间并创建或调整 Google Calendar 事件。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '安排日程前先查询目标日期区间的现有事件与时区，检查是否存在时间冲突。创建或修改带参会人的邀请前，先向用户核对标题、起止时间、时区与参会人列表。',
    ],
  },
  {
    info: {
      id: 'gmail',
      name: 'Gmail',
      vendor: 'Google',
      version: '1.0.0',
      category: 'Google Workspace',
      description: '检索、阅读、归纳往来邮件并起草 Gmail 回复草稿。',
      docsUrl: 'https://developers.google.com/workspace/gmail/api',
      authHint: '支持导入 Google OAuth JSON 后一键在浏览器授权 Gmail',
      authGuide: {
        kind: 'cli-browser',
        cliLoginId: 'gmail-oauth',
        buttonLabel: '在浏览器中授权 Gmail',
        actionUrl: 'https://console.cloud.google.com/apis/credentials',
        fallbackUrlLabel: '前往 Google Cloud 下载凭证',
        summary: 'Google 要求 Gmail 接口使用你自己的 Google Cloud OAuth 桌面应用 JSON。点击按钮将自动让你选择下载的 JSON 文件（若已配置过会自动复用），并直接跳转浏览器完成 Gmail 授权。',
        steps: [
          '首次使用：点「前往 Google Cloud 下载凭证」，启用 Gmail API 并下载桌面应用 OAuth JSON 文件',
          '点「在浏览器中授权 Gmail」选中该 JSON 文件，软件会自动归档并弹出浏览器完成登录授权',
        ],
      },
      mcpServer: {
        serverKey: 'gmail',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@gongrzhe/server-gmail-autoauth-mcp'],
      },
      skills: [
        {
          name: 'gmail',
          description: '检索 Gmail 邮件线程、提炼关键待办并生成高质量回复草稿。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '检索 Gmail 时优先使用发件人、主题与日期过滤条件。默认仅创建草稿或展示拟发送内容，未经用户明确确认不要直接发送正式邮件或删除邮件。',
    ],
  },

  // ===== Build with Google =====
  {
    info: {
      id: 'chrome-devtools',
      name: 'Chrome DevTools',
      vendor: 'Google',
      version: '1.0.0',
      category: 'Build with Google',
      description: '官方 Chrome DevTools MCP，支持页面自动化、控制台/网络抓包与性能诊断。',
      docsUrl: 'https://github.com/ChromeDevTools/chrome-devtools-mcp',
      authHint: '无需 API Key',
      mcpServer: {
        serverKey: 'chrome-devtools',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', 'chrome-devtools-mcp@latest'],
      },
      skills: [
        {
          name: 'chrome-devtools',
          description: '使用 Chrome DevTools MCP 调试前端页面、查看 Console/Network 报错与性能轨迹。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '调试前端页面或复现 UI 问题时，优先使用 `chrome-devtools` MCP 打开目标页面，同时检查 Console 日志、Network 失败请求与 DOM 渲染状态，基于真实运行证据定位根因。',
    ],
  },
  {
    info: {
      id: 'gemini-api',
      name: 'Gemini API',
      vendor: 'Google',
      version: '1.0.0',
      category: 'Build with Google',
      description: '接入 Google Gemini 多模态生成、结构化输出、Live API 与批处理工作流。',
      docsUrl: 'https://ai.google.dev/gemini-api/docs',
      authHint: '前往 Google AI Studio 获取密钥后粘贴保存',
      authGuide: {
        kind: 'web-token',
        buttonLabel: '前往 Google AI Studio 获取密钥',
        actionUrl: 'https://aistudio.google.com/apikey',
        summary: '点击打开 Google AI Studio，一键创建 API Key 后复制粘贴到下方即可。',
        steps: [
          '点击上方按钮打开 Google AI Studio 密钥页并登录 Google 账号',
          '点击「Create API key」生成密钥并复制，粘贴到下方保存即可',
        ],
      },
      mcpServer: {
        serverKey: 'gemini-api',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@google/gemini-api-mcp'],
      },
      envFields: [
        {
          key: 'GEMINI_API_KEY',
          label: 'Gemini API Key',
          placeholder: 'AIza...',
          secret: true,
          required: true,
        },
      ],
      skills: [
        {
          name: 'gemini-api',
          description: '按最新 Google GenAI SDK (`@google/genai` / `google-genai`) 编写与调试 Gemini API 应用。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '编写 Gemini API 代码时统一使用新版官方 SDK（Python 使用 `google-genai`，JS/TS 使用 `@google/genai`），从环境变量 `GEMINI_API_KEY` 读取密钥，不硬编码敏感信息，并优先选用结构化输出与流式接口。',
    ],
  },
  {
    info: {
      id: 'firebase',
      name: 'Firebase',
      vendor: 'Google',
      version: '1.0.0',
      category: 'Build with Google',
      description: '官方 Firebase MCP，管理 Firestore、Authentication、Hosting 与安全规则部署。',
      docsUrl: 'https://firebase.google.com/docs/cli/mcp-server',
      authHint: '支持一键在浏览器中登录 Firebase 账号',
      authGuide: {
        kind: 'cli-browser',
        cliLoginId: 'firebase',
        buttonLabel: '在浏览器中登录 Firebase',
        summary: '点击按钮自动打开浏览器登录你的 Google / Firebase 账号，无需手动输入命令。',
      },
      mcpServer: {
        serverKey: 'firebase',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', 'firebase-tools@latest', 'experimental:mcp'],
      },
      skills: [
        {
          name: 'firebase',
          description: '通过 Firebase MCP 检查项目配置、Firestore 数据结构与安全规则。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '修改 Firestore 安全规则、索引或执行生产环境部署前，先核对当前激活的 Firebase project ID，并在本地模拟器或 dry-run 中验证改动。',
    ],
  },
  {
    info: {
      id: 'android-cli',
      name: 'Android Dev',
      vendor: 'Google',
      version: '1.0.0',
      category: 'Build with Google',
      description: '面向 Android / Kotlin / Gradle 与 ADB 设备的构建调试与排错能力包。',
      docsUrl: 'https://developer.android.com/studio/command-line',
      authHint: '复用本机 Android SDK / ADB 环境',
      skills: [
        {
          name: 'android-dev',
          description: '使用 Gradle、ADB、Logcat 与 Jetpack Compose 最佳实践开发与排查 Android 应用。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '排查 Android 编译或运行时问题时，先核对 `build.gradle.kts` / `libs.versions.toml` 依赖版本与 Kotlin/AGP 兼容性；真机或模拟器异常优先结合 `adb logcat` 精准过滤报错堆栈。',
    ],
  },

  // ===== 开发与云平台 =====
  {
    info: {
      id: 'github',
      name: 'GitHub',
      vendor: 'GitHub',
      version: '1.0.0',
      category: '开发与云平台',
      description: '官方 GitHub MCP，管理仓库、Issue、Pull Request、代码检索与 Actions 状态。',
      docsUrl: 'https://github.com/github/github-mcp-server',
      authHint: '支持一键跳转 GitHub 浏览器登录，或前往预设权限页生成令牌',
      authGuide: {
        kind: 'github-browser',
        buttonLabel: '一键跳转 GitHub 登录',
        actionUrl: 'https://github.com/settings/tokens/new?description=Sigma+Desk&scopes=repo,read:org,workflow',
        fallbackUrlLabel: '前往预设权限页生成令牌',
        summary: '点击按钮自动检测或拉起浏览器完成 GitHub 授权并回填令牌；若本机未装 GitHub CLI，将直接打开已自动勾好权限的 GitHub 令牌页，只需拉到底部点生成并粘贴即可。',
        steps: [
          '点击「一键跳转 GitHub 登录」完成网页授权（若打开令牌页，直接拉到底部点绿色 Generate token）',
          '授权成功会自动保存；若是手动生成的令牌，复制粘贴到下方点保存即可',
        ],
      },
      mcpServer: {
        serverKey: 'github',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-github'],
      },
      envFields: [
        {
          key: 'GITHUB_PERSONAL_ACCESS_TOKEN',
          label: 'GitHub Personal Access Token',
          placeholder: 'ghp_... 或 github_pat_...',
          secret: true,
          required: true,
        },
      ],
      skills: [
        {
          name: 'github',
          description: '通过 GitHub MCP 查询 PR Diff、审阅代码、检索 Issue 与跟踪 CI 工作流。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '优先使用 `github` MCP 查询目标仓库的 PR、Commit、Issue 与 Review 评论。提交评论、合并 PR 或关闭 Issue 等写操作前先向用户确认内容。',
    ],
  },
  {
    info: {
      id: 'playwright',
      name: 'Playwright',
      vendor: 'Microsoft',
      version: '1.0.0',
      category: '开发与云平台',
      description: 'Microsoft 官方 Playwright MCP，支持跨浏览器端到端测试、交互操作与页面截图。',
      docsUrl: 'https://github.com/microsoft/playwright-mcp',
      authHint: '无需 API Key',
      mcpServer: {
        serverKey: 'playwright',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@playwright/mcp@latest'],
      },
      skills: [
        {
          name: 'playwright',
          description: '通过 Playwright MCP 进行网页端到端验证、UI 交互回归与页面快照检查。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '使用 `playwright` MCP 进行页面交互验证时，先读取页面可访问性快照确认真实控件定位，再按用户流程逐步执行点击、输入与断言，保留关键异常截图与控制台报错。',
    ],
  },
  {
    info: {
      id: 'context7',
      name: 'Context7',
      vendor: 'Upstash',
      version: '1.0.0',
      category: '开发与云平台',
      description: '实时拉取 React、Next.js、Electron、Python 等开源库最新版本官方文档与代码示例。',
      docsUrl: 'https://github.com/upstash/context7',
      authHint: '无需 API Key，开箱即用',
      mcpServer: {
        serverKey: 'context7',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@upstash/context7-mcp@latest'],
      },
      skills: [
        {
          name: 'context7-docs',
          description: '编码前先查询框架与 SDK 的最新官方文档，避免使用过时 API。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '当涉及第三方框架或 SDK 的 API 用法、升级迁移或报错排查时，优先调用 `context7` MCP 检索对应版本的官方文档与示例代码，不依赖陈旧记忆猜测参数签名。',
    ],
  },
  {
    info: {
      id: 'cloudflare',
      name: 'Cloudflare',
      vendor: 'Cloudflare',
      version: '1.0.0',
      category: '开发与云平台',
      description: '官方 Cloudflare 远程 MCP，管理 Workers、KV、R2 对象存储、D1 与站点部署。',
      docsUrl: 'https://developers.cloudflare.com/agents/model-context-protocol/',
      authHint: '支持在浏览器中一键 OAuth 授权登录',
      authGuide: {
        kind: 'mcp-oauth',
        buttonLabel: '在浏览器中授权登录',
        summary: '点击按钮后自动打开 Cloudflare 授权页，确认登录即可直接连接，无需手动配置 Token。',
      },
      mcpServer: {
        serverKey: 'cloudflare',
        transport: 'http',
        url: 'https://docs.mcp.cloudflare.com/mcp',
      },
      skills: [
        {
          name: 'cloudflare',
          description: '查阅 Cloudflare Workers/Pages/R2/D1 文档并辅助构建与排查边缘服务。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '构建或排查 Cloudflare Workers、Pages、R2、D1 与 KV 时，先通过 `cloudflare` MCP 核对最新 `wrangler.toml` 配置与运行时限制，变更生产路由或环境变量前先确认。',
    ],
  },
  {
    info: {
      id: 'postgresql',
      name: 'PostgreSQL',
      vendor: 'MCP Official',
      version: '1.0.0',
      category: '开发与云平台',
      description: '连接 PostgreSQL 数据库，查看表结构、执行只读分析查询与排查慢 SQL。',
      docsUrl: 'https://github.com/modelcontextprotocol/servers',
      authHint: '需配置数据库连接串 POSTGRES_CONNECTION_STRING',
      mcpServer: {
        serverKey: 'postgresql',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-postgres'],
      },
      envFields: [
        {
          key: 'POSTGRES_CONNECTION_STRING',
          label: 'PostgreSQL 连接串',
          placeholder: 'postgresql://user:password@localhost:5432/dbname',
          secret: true,
          required: true,
        },
      ],
      skills: [
        {
          name: 'postgresql',
          description: '检查 PostgreSQL 表结构、索引并编写安全的分析型 SQL 查询。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '查询数据库前先检查表结构、主键、索引与数据量级，大表查询必须加 `LIMIT` 或分区过滤条件。绝不在未经用户明确确认的情况下执行破坏性变更。',
    ],
  },

  // ===== 设计与团队协作 =====
  {
    info: {
      id: 'figma',
      name: 'Figma',
      vendor: 'Figma',
      version: '1.0.0',
      category: '设计与团队协作',
      description: '官方 Figma 远程 MCP，读取设计稿节点、组件规范与 Design Tokens 直接转前端代码。',
      docsUrl: 'https://help.figma.com/hc/en-us/articles/32132100833559',
      authHint: '支持在浏览器中一键 OAuth 授权登录',
      authGuide: {
        kind: 'mcp-oauth',
        buttonLabel: '在浏览器中授权登录',
        summary: '点击按钮后自动打开 Figma 官方授权页，登录并同意授权即可直接使用，无需填写 Token。',
      },
      mcpServer: {
        serverKey: 'figma',
        transport: 'http',
        url: 'https://mcp.figma.com/mcp',
        oauth: {
          clientName: 'Claude Code',
        },
      },
      skills: [
        {
          name: 'figma-to-code',
          description: '从 Figma 链接读取设计结构、色值、字号与间距并高保真还原为前端组件。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '根据 Figma 设计稿实现界面时，先通过 `figma` MCP 提取选中节点的层级、字号、圆角、间距和颜色 token，复用项目现有样式变量，避免硬编码随意估算像素。',
    ],
  },
  {
    info: {
      id: 'notion',
      name: 'Notion',
      vendor: 'Notion',
      version: '1.0.0',
      category: '设计与团队协作',
      description: '官方 Notion 远程 MCP，检索、阅读、归纳和更新团队知识库页面与数据库。',
      docsUrl: 'https://developers.notion.com/docs/mcp',
      authHint: '支持在浏览器中一键 OAuth 授权登录',
      authGuide: {
        kind: 'mcp-oauth',
        buttonLabel: '在浏览器中授权登录',
        summary: '点击按钮后自动打开 Notion 官方授权页，选择要共享的工作区与页面即可完成连接。',
      },
      mcpServer: {
        serverKey: 'notion',
        transport: 'http',
        url: 'https://mcp.notion.com/mcp',
      },
      skills: [
        {
          name: 'notion',
          description: '通过 Notion MCP 搜索知识库、提炼项目文档并同步更新页面与数据库记录。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '在 Notion 中查找信息时先用关键词搜索页面与数据库，回答问题时注明来源页面标题。创建或覆盖重要知识库页面前先向用户展示拟写入的大纲。',
    ],
  },
  {
    info: {
      id: 'linear',
      name: 'Linear',
      vendor: 'Linear',
      version: '1.0.0',
      category: '设计与团队协作',
      description: '官方 Linear 远程 MCP，检索、创建与跟踪研发 Issue、Cycle 进度与项目路线图。',
      docsUrl: 'https://linear.app/docs/mcp',
      authHint: '支持在浏览器中一键 OAuth 授权登录',
      authGuide: {
        kind: 'mcp-oauth',
        buttonLabel: '在浏览器中授权登录',
        summary: '点击按钮后自动打开 Linear 官方授权页，点同意即可直接连接，无需配置 Token。',
      },
      mcpServer: {
        serverKey: 'linear',
        transport: 'http',
        url: 'https://mcp.linear.app/mcp',
      },
      skills: [
        {
          name: 'linear',
          description: '结合 Linear Issue 上下文开展研发实现、状态同步与需求拆解。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '处理 Linear 需求或缺陷单时，先读取完整 Issue 描述、评论与关联子任务。修改状态、指派负责人或新建工单前先确认所属 Team 与优先级。',
    ],
  },
  {
    info: {
      id: 'canva',
      name: 'Canva',
      vendor: 'Canva',
      version: '1.0.0',
      category: '设计与团队协作',
      description: '官方 Canva 远程 MCP，浏览、创建、调整尺寸与品牌审阅 Canva 视觉设计稿。',
      docsUrl: 'https://www.canva.dev/docs/connect/canva-mcp-server/',
      authHint: '支持在浏览器中一键 OAuth 授权登录',
      authGuide: {
        kind: 'mcp-oauth',
        buttonLabel: '在浏览器中授权登录',
        summary: '点击按钮后自动打开 Canva 官方授权页，确认登录即可直接调用设计工具。',
      },
      mcpServer: {
        serverKey: 'canva',
        transport: 'http',
        url: 'https://mcp.canva.com/mcp',
      },
      skills: [
        {
          name: 'canva',
          description: '借助 Canva MCP 检索品牌模板、生成海报/演示稿并导出可用素材。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '使用 `canva` MCP 制作或检索视觉物料时，先确认目标尺寸、文案与品牌主色，优先基于已有品牌模板迭代并核对导出格式。',
    ],
  },
  {
    info: {
      id: 'atlassian',
      name: 'Atlassian (Jira & Confluence)',
      vendor: 'Atlassian',
      version: '1.0.0',
      category: '设计与团队协作',
      description: '官方 Atlassian 远程 MCP，打通 Jira 工单跟踪与 Confluence 团队知识文档。',
      docsUrl: 'https://www.atlassian.com/platform/remote-mcp-server',
      authHint: '支持在浏览器中一键 OAuth 授权登录',
      authGuide: {
        kind: 'mcp-oauth',
        buttonLabel: '在浏览器中授权登录',
        summary: '点击按钮后自动打开 Atlassian 授权页，选择你的 Jira / Confluence 站点即可直接连接。',
      },
      mcpServer: {
        serverKey: 'atlassian',
        transport: 'http',
        url: 'https://mcp.atlassian.com/v1/mcp',
      },
      skills: [
        {
          name: 'atlassian',
          description: '关联 Jira 工单、Confluence 需求文档与代码改动进行一体化协同。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '查询 Jira 或 Confluence 时优先使用精确的 Issue Key、Space 名称或关键词；更新工单状态或发布 Confluence 页面前先向用户确认草稿内容。',
    ],
  },
  {
    info: {
      id: 'slack',
      name: 'Slack',
      vendor: 'Slack',
      version: '1.0.0',
      category: '设计与团队协作',
      description: '连接 Slack 工作区，检索频道讨论、总结关键进展并起草团队同步消息。',
      docsUrl: 'https://github.com/modelcontextprotocol/servers',
      authHint: '前往 Slack 应用页获取 Bot Token 后粘贴保存',
      authGuide: {
        kind: 'web-token',
        buttonLabel: '前往 Slack 应用页获取令牌',
        actionUrl: 'https://api.slack.com/apps',
        summary: '在 Slack 网页端安装应用到工作区，复制以 xoxb- 开头的 Bot Token 填入下方即可。',
        steps: [
          '点击上方按钮打开 Slack Apps 页面并选择你的工作区应用',
          '在 OAuth & Permissions 复制 Bot User OAuth Token（xoxb-...）填入下方保存',
        ],
      },
      mcpServer: {
        serverKey: 'slack',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-slack'],
      },
      envFields: [
        {
          key: 'SLACK_BOT_TOKEN',
          label: 'Slack Bot Token',
          placeholder: 'xoxb-...',
          secret: true,
          required: true,
        },
        {
          key: 'SLACK_TEAM_ID',
          label: 'Slack Team ID',
          placeholder: 'T01234567',
        },
      ],
      skills: [
        {
          name: 'slack',
          description: '检索 Slack 频道上下文、提炼决策要点并起草团队汇报消息。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '检索 Slack 讨论时按频道与时间范围汇总结论与待办。向公开频道发送消息前务必先向用户展示完整文案并获得明确同意。',
    ],
  },

  // ===== Google Cloud Data Agent Kit =====
  {
    info: {
      id: 'data-agent-kit-plugin',
      name: 'Data Agent Kit',
      vendor: 'Google Cloud',
      version: '1.0.0',
      category: 'Build with Google',
      description:
        'Google Cloud 数据工程与数据库全栈套件：集成 BigQuery、Cloud Storage (GCS)、Cloud SQL、AlloyDB、Spanner、Firestore、Bigtable 与 Spark 分析技能与 MCP 连接。',
      docsUrl: 'https://googleapis.github.io/genai-toolbox/',
      authHint: '支持一键在浏览器登录 Google Cloud，并填写 GCP Project ID',
      authGuide: {
        kind: 'cli-browser',
        cliLoginId: 'gcloud-adc',
        buttonLabel: '在浏览器中登录 Google Cloud',
        actionUrl: 'https://console.cloud.google.com/',
        fallbackUrlLabel: '打开控制台查看 Project ID',
        summary: '先点击按钮在浏览器完成 Google Cloud 账号登录，再在下方填入 GCP Project ID 并保存。',
      },
      mcpServer: {
        serverKey: 'data-agent-kit',
        transport: 'stdio',
        command: 'toolbox',
        args: ['--prebuilt', 'bigquery', '--stdio'],
        env: {
          BIGQUERY_PROJECT: '',
          GCP_REGION: 'us-central1',
        },
      },
      envFields: [
        {
          key: 'BIGQUERY_PROJECT',
          label: 'GCP Project ID（在 Google Cloud Console 项目选择器查看）',
          placeholder: '例如 my-gcp-project-id',
          required: true,
        },
        {
          key: 'GCP_REGION',
          label: 'GCP Region（可选，如 us-central1 / asia-east1）',
          placeholder: 'us-central1',
        },
      ],
      skills: [
        {
          name: 'dak-bigquery-analytics',
          description: '通过 Data Agent Kit MCP 探索 BigQuery 数据集/表结构、编写只读分析 SQL、优化分区聚类与排查性能瓶颈。',
        },
        {
          name: 'dak-gcs-storage',
          description: '管理与审查 Google Cloud Storage (GCS) 存储桶对象、生命周期与安全配置。',
        },
        {
          name: 'dak-data-safety',
          description: '数据防误删守则：执行任何 DROP / TRUNCATE / 全表 DELETE / 生产桶删除前必须先获得用户明确确认。',
        },
      ],
      extensions: [],
    },
    instructions: [
      '优先使用只读工具探查数据集、Schema、分区和成本估算；撰写 BigQuery SQL 时避免 SELECT *，尽量过滤分区列并限制返回行数。',
      '操作 Cloud Storage 时优先遵循最小权限、统一存储桶级访问（UBLA）和阻止公开访问；上传/覆盖生产路径前确认目标路径。',
      '【防误删铁律】任何会导致不可逆数据丢失的 SQL（DROP / TRUNCATE / 无 WHERE DELETE）或云资源删除操作，执行前必须明确告知影响范围并获得用户显式批准。',
    ],
  },

  // ===== Sigma Swarm 多智能体群体协作 =====
  {
    info: {
      id: 'swarm',
      name: 'Swarm 群体协作',
      vendor: 'Sigma Desk',
      version: '1.0.0',
      category: '开发与云平台',
      description:
        '多智能体群体协作扩展与共享任务板（Swarm Board）：支持协调者制定目标、发布分片任务、记录各 Worker 状态与留言汇报，并配合多模型智能体团队并行推进大型任务。',
      authHint: '内置原生 Pi 扩展与协作技能，安装启用即可使用，无需额外凭证',
      skills: [
        {
          name: 'swarm-coordinator',
          description: '使用 swarm_board 共享任务板与 agent_team 多模型子智能体协调大型并行工程任务。',
        },
      ],
      extensions: ['extensions/swarm-board.mjs'],
    },
    instructions: [
      '面对多模块并行开发、大型重构或跨视角审查时，先用 `swarm_board`（action="init"）设立总目标与任务分片，写清每个成员负责的文件边界和完成定义，再结合 `agent_team` 并行执行并在看板上更新各分片状态（pending/working/blocked/done）与总结留言。',
    ],
    extensionCode: `import fs from 'node:fs';
import path from 'node:path';

function getBoardPath(cwd) {
  const dir = path.join(cwd || process.cwd(), '.sigma-swarm');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'board.json');
}

function loadBoard(cwd) {
  const fp = getBoardPath(cwd);
  try {
    if (fs.existsSync(fp)) return JSON.parse(fs.readFileSync(fp, 'utf8'));
  } catch {}
  return { title: '', goal: '', members: {}, posts: [], updatedAt: Date.now() };
}

function saveBoard(cwd, board) {
  board.updatedAt = Date.now();
  fs.writeFileSync(getBoardPath(cwd), JSON.stringify(board, null, 2), 'utf8');
  return board;
}

export default function sigmaSwarmExtension(pi) {
  pi.registerTool({
    name: 'swarm_board',
    label: 'Swarm 共享任务板',
    description: 'Manage the shared Swarm coordination board (.sigma-swarm/board.json): init goal, register/update worker status, post progress messages, or inspect current board status.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['init', 'status', 'assign', 'update', 'post', 'clear'] },
        title: { type: 'string' },
        goal: { type: 'string' },
        member: { type: 'string' },
        role: { type: 'string' },
        status: { type: 'string', enum: ['pending', 'working', 'waiting', 'blocked', 'done'] },
        summary: { type: 'string' },
        message: { type: 'string' },
      },
      required: ['action'],
    },
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const cwd = ctx?.cwd || process.cwd();
      const action = String(params?.action || 'status');
      if (action === 'clear') {
        const clean = saveBoard(cwd, { title: '', goal: '', members: {}, posts: [] });
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true, board: clean }, null, 2) }] };
      }
      const board = loadBoard(cwd);
      if (action === 'init') {
        if (params.title) board.title = String(params.title);
        if (params.goal) board.goal = String(params.goal);
        saveBoard(cwd, board);
      } else if (action === 'assign' || action === 'update') {
        const name = String(params.member || 'worker').trim();
        board.members[name] = {
          ...(board.members[name] || {}),
          role: params.role || board.members[name]?.role || 'worker',
          status: params.status || (action === 'assign' ? 'pending' : 'working'),
          summary: params.summary ?? board.members[name]?.summary ?? '',
          updatedAt: Date.now(),
        };
        saveBoard(cwd, board);
      } else if (action === 'post') {
        board.posts = Array.isArray(board.posts) ? board.posts : [];
        board.posts.push({
          from: String(params.member || 'coordinator'),
          message: String(params.message || ''),
          at: Date.now(),
        });
        if (board.posts.length > 60) board.posts = board.posts.slice(-60);
        saveBoard(cwd, board);
      }
      return { content: [{ type: 'text', text: JSON.stringify(board, null, 2) }] };
    },
  });
}
`,
  },
];
