import React, { useId } from 'react';
import type { CliProtocolKind } from '../types/pi';

export interface FrontendCliCatalogItem {
  presetId: string;
  name: string;
  protocolKind: CliProtocolKind;
  defaultArgs: string[];
  defaultBinary: string;
  description: string;
  docsUrl?: string;
  badge?: string;
  group: 'primary' | 'cn' | 'more' | 'registry';
}

export const CLI_FRONTEND_CATALOG: FrontendCliCatalogItem[] = [
  // Primary 8 grid
  {
    presetId: 'codex',
    name: 'Codex',
    protocolKind: 'codex-app-server',
    defaultArgs: ['app-server'],
    defaultBinary: 'codex',
    description: 'OpenAI 官方 Codex CLI，通过 Codex App Server JSON-RPC 驱动',
    docsUrl: 'https://github.com/openai/codex',
    group: 'primary',
  },
  {
    presetId: 'claude',
    name: 'Claude',
    protocolKind: 'acp',
    defaultArgs: [],
    defaultBinary: 'claude',
    description: 'Anthropic Claude Code CLI，通过官方 Claude Agent ACP 接入',
    docsUrl: 'https://docs.anthropic.com/en/docs/claude-code',
    group: 'primary',
  },
  {
    presetId: 'cursor',
    name: 'Cursor',
    protocolKind: 'acp',
    defaultArgs: ['acp'],
    defaultBinary: 'cursor-agent',
    description: 'Cursor Agent CLI，通过标准 ACP 协议在本地工作区运行',
    docsUrl: 'https://cursor.com/cli',
    group: 'primary',
  },
  {
    presetId: 'gemini',
    name: 'Gemini CLI',
    protocolKind: 'acp',
    defaultArgs: ['--experimental-acp'],
    defaultBinary: 'gemini',
    description: 'Google 官方开源 Gemini CLI，原生支持 ACP 模式',
    docsUrl: 'https://github.com/google-gemini/gemini-cli',
    group: 'primary',
  },
  {
    presetId: 'opencode',
    name: 'OpenCode',
    protocolKind: 'acp',
    defaultArgs: ['acp'],
    defaultBinary: 'opencode',
    description: '开源终端 AI 编程智能体 OpenCode，原生支持 opencode acp',
    docsUrl: 'https://opencode.ai',
    group: 'primary',
  },
  {
    presetId: 'agy',
    name: 'Antigravity',
    protocolKind: 'acp',
    defaultArgs: ['acp'],
    defaultBinary: 'agy',
    description: 'Google 官方 Antigravity CLI，通过标准 agy acp 协议接入',
    docsUrl: 'https://antigravity.google/docs',
    group: 'primary',
  },
  {
    presetId: 'pi',
    name: 'Pi',
    protocolKind: 'pi-rpc',
    defaultArgs: ['--mode', 'rpc'],
    defaultBinary: 'pi',
    description: 'Pi Coding Agent，支持多提供商自定义模型、OAuth 与隔离 Skills',
    docsUrl: 'https://pi.dev',
    group: 'primary',
  },

  // Chinese AI Coding CLIs (国产主流 CLI)
  {
    presetId: 'deepseek',
    name: 'DeepSeek',
    protocolKind: 'acp',
    defaultArgs: ['--profile', 'acp'],
    defaultBinary: 'dsh',
    description: 'DeepSeek Harness (dsh) / DeepSeek CLI，支持标准 ACP 与 DEEPSEEK_API_KEY',
    docsUrl: 'https://www.deepseek.com',
    group: 'cn',
  },
  {
    presetId: 'kimi',
    name: 'Kimi Code',
    protocolKind: 'acp',
    defaultArgs: ['acp'],
    defaultBinary: 'kimi',
    description: '月之暗面官方 Kimi Code CLI，原生内置 kimi acp 服务端',
    docsUrl: 'https://www.kimi.com',
    group: 'cn',
  },
  {
    presetId: 'qwen',
    name: 'Qwen Code',
    protocolKind: 'acp',
    defaultArgs: ['--acp'],
    defaultBinary: 'qwen',
    description: '阿里通义千问 Qwen Code CLI，支持标准 --acp 协议与百炼 API Key',
    docsUrl: 'https://github.com/QwenLM/qwen-code',
    group: 'cn',
  },
  {
    presetId: 'codebuddy',
    name: 'CodeBuddy CLI',
    protocolKind: 'acp',
    defaultArgs: ['--acp'],
    defaultBinary: 'codebuddy',
    description: '腾讯 CodeBuddy 官方终端编程智能体，支持 --acp 协议接入',
    docsUrl: 'https://copilot.tencent.com',
    group: 'cn',
  },
  {
    presetId: 'iflow',
    name: 'iFlow CLI',
    protocolKind: 'acp',
    defaultArgs: ['--experimental-acp'],
    defaultBinary: 'iflow',
    description: '阿里心流 iFlow CLI，原生支持 --experimental-acp 模式',
    docsUrl: 'https://platform.iflow.cn',
    group: 'cn',
  },
  {
    presetId: 'trae',
    name: 'Trae Agent',
    protocolKind: 'acp',
    defaultArgs: ['acp'],
    defaultBinary: 'trae-agent',
    description: '字节跳动开源 Trae Agent 终端编程智能体（ACP 协议）',
    docsUrl: 'https://www.trae.ai',
    group: 'cn',
  },
  {
    presetId: 'glm',
    name: '智谱 GLM',
    protocolKind: 'acp',
    defaultArgs: ['acp'],
    defaultBinary: 'glm',
    description: '智谱清言 / BigModel CLI 编程智能体，支持 ZHIPU_API_KEY',
    docsUrl: 'https://open.bigmodel.cn',
    group: 'cn',
  },

  // Expandable "More" providers
  {
    presetId: 'grok',
    name: 'Grok',
    protocolKind: 'acp',
    defaultArgs: ['--acp'],
    defaultBinary: 'grok',
    description: 'xAI Grok CLI 编程智能体',
    group: 'more',
  },
  {
    presetId: 'kiro',
    name: 'Kiro',
    protocolKind: 'acp',
    defaultArgs: ['acp'],
    defaultBinary: 'kiro-cli',
    description: 'AWS Kiro CLI，原生支持 kiro-cli acp 协议',
    docsUrl: 'https://kiro.dev',
    badge: 'Early Access',
    group: 'more',
  },
  {
    presetId: 'copilot',
    name: 'GitHub Copilot',
    protocolKind: 'acp',
    defaultArgs: ['--acp'],
    defaultBinary: 'copilot',
    description: 'GitHub Copilot CLI，原生支持 --acp 协议模式',
    docsUrl: 'https://github.com/features/copilot',
    group: 'more',
  },
  {
    presetId: 'droid',
    name: 'Factory Droid',
    protocolKind: 'acp',
    defaultArgs: ['acp'],
    defaultBinary: 'droid',
    description: 'Factory Droid 终端编程智能体（ACP 协议）',
    docsUrl: 'https://factory.ai',
    group: 'more',
  },

  // ACP Registry list
  {
    presetId: 'amp',
    name: 'Amp',
    protocolKind: 'acp',
    defaultArgs: ['--acp'],
    defaultBinary: 'amp',
    description: 'ACP wrapper for Amp — Sourcegraph frontier coding agent.',
    docsUrl: 'https://ampcode.com',
    group: 'registry',
  },
  {
    presetId: 'auggie',
    name: 'Auggie CLI',
    protocolKind: 'acp',
    defaultArgs: ['--acp'],
    defaultBinary: 'auggie',
    description: "Augment Code's powerful software agent, backed by industry-leading context engine.",
    docsUrl: 'https://augmentcode.com',
    group: 'registry',
  },
  {
    presetId: 'goose',
    name: 'Goose',
    protocolKind: 'acp',
    defaultArgs: ['acp'],
    defaultBinary: 'goose',
    description: "Block's open-source local AI developer agent with native ACP support.",
    docsUrl: 'https://block.github.io/goose',
    group: 'registry',
  },
  {
    presetId: 'cline',
    name: 'Cline',
    protocolKind: 'acp',
    defaultArgs: ['--acp'],
    defaultBinary: 'cline',
    description: 'Autonomous coding agent right in your workspace via ACP bridge.',
    docsUrl: 'https://cline.bot',
    group: 'registry',
  },
  {
    presetId: 'vibe',
    name: 'Mistral Vibe',
    protocolKind: 'acp',
    defaultArgs: [],
    defaultBinary: 'vibe-acp',
    description: 'Mistral AI terminal coding agent speaking native Agent Client Protocol.',
    docsUrl: 'https://mistral.ai',
    group: 'registry',
  },
];

export const CliProviderIcon: React.FC<{ presetId: string; size?: number }> = ({
  presetId,
  size = 18,
}) => {
  const uid = useId().replace(/:/g, '');
  switch (presetId) {
    // Official OpenAI Blossom Mark
    case 'codex':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" style={{ color: '#111827' }} aria-hidden="true">
          <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
        </svg>
      );

    // Official Anthropic Claude Spark Mark
    case 'claude':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="#D97757" aria-hidden="true">
          <path d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z" />
        </svg>
      );

    // Official Google Antigravity Arch Mark (Blue-dominant arch with Google Red/Yellow/Green luminous glow)
    case 'agy': {
      const clipId = `agy-clip-${uid}`;
      const baseId = `agy-base-${uid}`;
      const redId = `agy-red-${uid}`;
      const yellowId = `agy-yellow-${uid}`;
      const greenId = `agy-green-${uid}`;
      const archPath =
        'M19.9 19.65c1.12.82 2.48-.34 1.66-1.6C18.62 13.5 16.58 7.5 14.35 3.6c-.98-1.7-3.72-1.7-4.7 0C7.42 7.5 5.38 13.5 2.44 18.05c-.82 1.26.54 2.42 1.66 1.6 2.66-1.94 4.86-4.55 7.9-4.55s5.24 2.61 7.9 4.55z';
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <defs>
            <clipPath id={clipId}>
              <path d={archPath} />
            </clipPath>
            <linearGradient id={baseId} x1="4" y1="3" x2="20" y2="21" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#3B82F6" />
              <stop offset="55%" stopColor="#2563EB" />
              <stop offset="100%" stopColor="#38BDF8" />
            </linearGradient>
            <radialGradient id={redId} cx="0.16" cy="0.82" r="0.46">
              <stop offset="0%" stopColor="#EA4335" stopOpacity="0.98" />
              <stop offset="55%" stopColor="#EA4335" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#EA4335" stopOpacity="0" />
            </radialGradient>
            <radialGradient id={yellowId} cx="0.34" cy="0.88" r="0.44">
              <stop offset="0%" stopColor="#FBBC04" stopOpacity="0.96" />
              <stop offset="55%" stopColor="#FBBC04" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#FBBC04" stopOpacity="0" />
            </radialGradient>
            <radialGradient id={greenId} cx="0.62" cy="0.78" r="0.46">
              <stop offset="0%" stopColor="#34A853" stopOpacity="0.9" />
              <stop offset="55%" stopColor="#34A853" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#34A853" stopOpacity="0" />
            </radialGradient>
          </defs>
          <g clipPath={`url(#${clipId})`}>
            <rect x="0" y="0" width="24" height="24" fill={`url(#${baseId})`} />
            <rect x="0" y="0" width="24" height="24" fill={`url(#${greenId})`} />
            <rect x="0" y="0" width="24" height="24" fill={`url(#${yellowId})`} />
            <rect x="0" y="0" width="24" height="24" fill={`url(#${redId})`} />
          </g>
        </svg>
      );
    }

    // Official Pi CLI Pixel Block Mark
    case 'pi':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" style={{ color: '#111827' }} aria-hidden="true">
          <path d="M3 4h11v4H7v4h7v4H7v4H3V4zm11 8h4v8h-4v-8zm4-4h3v4h-3V8z" />
        </svg>
      );

    // Official Cursor Isometric Cube Mark
    case 'cursor':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 2L20.66 7v10L12 22l-8.66-5V7L12 2z" fill="#111111" />
          <path d="M12 2l8.66 5L12 12 3.34 7 12 2z" fill="#3F3F46" />
          <path d="M20.66 7v10L12 22V12l8.66-5z" fill="#27272A" />
          <path d="M12 6.8l5.1 5.2-5.1 5.2V6.8z" fill="#FFFFFF" />
        </svg>
      );

    // Official Google Gemini Sparkle Mark
    case 'gemini': {
      const gemGradId = `gemini-grad-${uid}`;
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id={gemGradId} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#1C7ED6" />
              <stop offset="48%" stopColor="#7950F2" />
              <stop offset="100%" stopColor="#E64980" />
            </linearGradient>
          </defs>
          <path
            d="M12 1.5C12.2 7.5 16.5 11.8 22.5 12c-6 .2-10.3 4.5-10.5 10.5-.2-6-4.5-10.3-10.5-10.5 6-.2 10.3-4.5 10.5-10.5z"
            fill={`url(#${gemGradId})`}
          />
        </svg>
      );
    }

    // Official OpenCode Frame Mark
    case 'opencode':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M4 3h16v18H4V3zm4 4v10h8V7H8z"
            fill="#18181B"
          />
          <rect x="10" y="10" width="4" height="5" fill="#71717A" />
        </svg>
      );

    // Official Qwen Emblem Mark
    case 'qwen':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 2.2l4.2 2.4 4.8.6-1.8 4.5 1.8 4.5-4.8.6L12 21.8l-4.2-2.4-4.8-.6 1.8-4.5-1.8-4.5 4.8-.6L12 2.2z"
            fill="#615CED"
          />
          <path
            d="M12 6.8l3.6 2.1v6.2L12 17.2l-3.6-2.1V8.9L12 6.8z"
            fill="#FFFFFF"
          />
          <circle cx="12" cy="12" r="2.1" fill="#615CED" />
        </svg>
      );

    // Official AWS Kiro Ghost Mark
    case 'kiro':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="2.5" y="2.5" width="19" height="19" rx="5.5" fill="#9046FF" />
          <path
            d="M7.8 17.4c0-4.9 1.8-8.8 4.4-8.8 2.7 0 4.2 3.4 4.2 8.8-1.3-.9-2.5-1.3-4.2-1.3s-3 .4-4.4 1.3z"
            fill="#FFFFFF"
          />
          <ellipse cx="10.8" cy="12.2" rx="0.9" ry="1.35" fill="#9046FF" />
          <ellipse cx="13.5" cy="12.2" rx="0.9" ry="1.35" fill="#9046FF" />
        </svg>
      );

    // Official xAI Grok Slash-Orbital Mark
    case 'grok':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M18.3 4.2L9.4 16.3a4.6 4.6 0 1 1 5.6-6.9l1.9-1.9a7.3 7.3 0 1 0 1.7 8.4l-2.6-.7a4.6 4.6 0 0 1-3.9 2.3l8.6-11.8-2.4-1.5z"
            fill="#111827"
          />
        </svg>
      );

    // Official GitHub Copilot Mark
    case 'copilot':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="#1F2328" aria-hidden="true">
          <path d="M12 3.5c-3.9 0-6.8 1.5-7.8 4.4-.5.4-1.2 1.2-1.2 2.4v3.4c0 1 .7 1.9 1.7 2.2 1.7.6 4.3 1.6 7.3 1.6s5.6-1 7.3-1.6c1-.3 1.7-1.2 1.7-2.2v-3.4c0-1.2-.7-2-1.2-2.4-1-2.9-3.9-4.4-7.8-4.4zm-4.2 6.8h8.4c1.3 0 2.3 1 2.3 2.2v1.6c0 .7-.5 1.3-1.2 1.5-1.5.4-3.4.9-5.3.9s-3.8-.5-5.3-.9c-.7-.2-1.2-.8-1.2-1.5v-1.6c0-1.2 1-2.2 2.3-2.2zm1.8 1.7a1.1 1.1 0 100 2.2 1.1 1.1 0 000-2.2zm4.8 0a1.1 1.1 0 100 2.2 1.1 1.1 0 000-2.2z" />
        </svg>
      );

    // Official Sourcegraph Amp Mark
    case 'amp':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 3L4.5 20h3.3l1.6-3.8h5.2l1.6 3.8h3.3L12 3zm0 5.4l1.7 4.4h-3.4L12 8.4z"
            fill="#F34E3F"
          />
        </svg>
      );

    // Official Augment Code / Auggie Mark
    case 'auggie':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M4.5 9V5.5A1 1 0 015.5 4.5H9M15 4.5h3.5a1 1 0 011 1V9M19.5 15v3.5a1 1 0 01-1 1H15M9 19.5H5.5a1 1 0 01-1-1V15"
            stroke="#18181B"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="9.5" cy="12" r="1.4" fill="#18181B" />
          <circle cx="14.5" cy="12" r="1.4" fill="#18181B" />
        </svg>
      );

    // Block Goose Mark
    case 'goose':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 3a9 9 0 100 18 9 9 0 000-18zm-2.5 7.5a1.2 1.2 0 110 2.4 1.2 1.2 0 010-2.4zm5 0a1.2 1.2 0 110 2.4 1.2 1.2 0 010-2.4zm-5.4 4.8c1.1 1 4.7 1 5.8 0"
            stroke="#111827"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
      );

    // Mistral Vibe Mark
    case 'vibe':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="4" width="3.6" height="3.6" fill="#FFD800" />
          <rect x="17.4" y="4" width="3.6" height="3.6" fill="#FFD800" />
          <rect x="3" y="7.6" width="7.2" height="3.6" fill="#FFAF00" />
          <rect x="13.8" y="7.6" width="7.2" height="3.6" fill="#FFAF00" />
          <rect x="3" y="11.2" width="18" height="3.6" fill="#FF8205" />
          <rect x="3" y="14.8" width="3.6" height="5.2" fill="#FA500F" />
          <rect x="10.2" y="14.8" width="3.6" height="5.2" fill="#FA500F" />
          <rect x="17.4" y="14.8" width="3.6" height="5.2" fill="#FA500F" />
        </svg>
      );

    // Cline Mark
    case 'cline':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="4" y="5" width="16" height="14" rx="4" stroke="#18181B" strokeWidth="1.9" />
          <circle cx="9.5" cy="12" r="1.6" fill="#18181B" />
          <circle cx="14.5" cy="12" r="1.6" fill="#18181B" />
          <path d="M12 2.5V5" stroke="#18181B" strokeWidth="1.9" strokeLinecap="round" />
        </svg>
      );

    // Factory Droid Mark
    case 'droid':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <polygon points="12,2.5 20.5,7.2 20.5,16.8 12,21.5 3.5,16.8 3.5,7.2" stroke="#18181B" strokeWidth="1.9" fill="none" />
          <circle cx="12" cy="12" r="3" fill="#EA580C" />
        </svg>
      );

    // Official DeepSeek Whale Mark (#4D6BFE)
    case 'deepseek':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            fill="#4D6BFE"
            d="M23.748 4.482c-.254-.124-.364.113-.512.234-.051.039-.094.09-.137.136-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.156-.708-.311-.955-.65-.172-.241-.219-.51-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.093.172.187.129.323-.082.28-.18.552-.266.833-.055.179-.137.217-.329.14a5.526 5.526 0 0 1-1.736-1.18c-.857-.828-1.631-1.742-2.597-2.458a11.365 11.365 0 0 0-.689-.471c-.985-.957.13-1.743.388-1.836.27-.098.093-.432-.779-.428-.872.004-1.67.295-2.687.684a3.055 3.055 0 0 1-.465.137 9.597 9.597 0 0 0-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 0 0 1.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 0 1 1.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 0 1 .415-.287.302.302 0 0 1 .2.288.306.306 0 0 1-.31.307.303.303 0 0 1-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 0 1-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 0 1 0-.322c.084-.399.278-.528.552-.758.261-.22.518-.184.798-.254.191.009.39.079.59.16.485.202.668.623.668 1.172 0 .549-.183.97-.668 1.172z"
          />
        </svg>
      );

    // Official Kimi Moonshot Mark
    case 'kimi':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="2.5" y="2.5" width="19" height="19" rx="5.5" fill="#111827" />
          <path
            d="M8.2 7.2v9.6M15.8 7.2l-5.6 4.8 5.8 4.8"
            stroke="#FFFFFF"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="16.4" cy="7.3" r="1.45" fill="#38BDF8" />
        </svg>
      );

    // Official iFlow Mark
    case 'iflow':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="2.5" y="2.5" width="19" height="19" rx="5.5" fill="#4F46E5" />
          <path
            d="M7 15.2c1.6-3.4 3.4-5.4 5.2-5.4 1.8 0 2.5 2.4 4.8-1"
            stroke="#FFFFFF"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <circle cx="8" cy="8.5" r="1.4" fill="#A5B4FC" />
        </svg>
      );

    // Official Trae Mark
    case 'trae':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="2.5" y="2.5" width="19" height="19" rx="5.5" fill="#0F172A" />
          <path
            d="M6.8 8.4h10.4M12 8.4v8.2"
            stroke="#34D399"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <circle cx="16.5" cy="15.5" r="1.5" fill="#34D399" />
        </svg>
      );

    // Official Zhipu GLM Mark
    case 'glm':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="2.5" y="2.5" width="19" height="19" rx="5.5" fill="#2563EB" />
          <path
            d="M7.5 8h9l-9 8h9"
            stroke="#FFFFFF"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    // CodeBuddy Mark
    case 'codebuddy':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="5" fill="#2563EB" />
          <path d="M9 9.5L6.5 12 9 14.5M15 9.5L17.5 12 15 14.5M13 8.5l-2 7" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    default:
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3.5" y="4.5" width="17" height="15" rx="3.5" stroke="#4B5563" strokeWidth="1.7" />
          <path d="M7.5 10l2.5 2-2.5 2M12.5 14h4" stroke="#4B5563" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
  }
};
