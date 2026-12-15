import { execFile, execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { shell } from 'electron';
import { DEFAULT_CLI_PROVIDERS, type AppStore } from './store';
import { PI_CLI_NOT_FOUND, resolvePiLaunchSpec } from './pi-launch';
import { diagnosticReason } from './diagnostics';
import type {
  CatalogLocalDetection,
  CliEngineInfo,
  CliLoginMode,
  CliProtocolKind,
  CliProviderConfig,
} from './types';

export interface CliLoginEventPayload {
  engine: string;
  state: 'starting' | 'waiting_input' | 'verifying' | 'success' | 'error' | 'cancelled';
  authUrl?: string;
  needsCodeInput?: boolean;
  output: string;
  error?: string;
}

export interface CliLaunchSpec {
  command: string;
  prefixArgs: string[];
  envExtra?: Record<string, string>;
  shell?: boolean;
  displayLabel: string;
}

export interface CliCatalogPreset {
  presetId: string;
  defaultName: string;
  protocolKind: CliProtocolKind;
  protocolLabel: string;
  defaultBinary: string;
  fallbackBinaries?: string[];
  defaultArgs: string[];
  loginModes: CliLoginMode[];
  apiKeyEnvVar?: string;
  logoutCommand?: string;
  installCommand: string;
  loginCommand: string;
  configHint: string;
  /** Relative paths under os.homedir() to detect existing local config/app data */
  configDetectPaths?: string[];
  /** Optional fallback executable when ACP is served via a separate adapter binary */
  acpAdapterBinary?: string;
  acpNpxPackage?: string;
}

export const CLI_PROVIDER_CATALOG: Record<string, CliCatalogPreset> = {
  codex: {
    presetId: 'codex',
    defaultName: 'Codex',
    protocolKind: 'codex-app-server',
    protocolLabel: 'Codex App Server (JSON-RPC 2.0)',
    defaultBinary: 'codex',
    defaultArgs: ['app-server'],
    loginModes: ['terminal-oauth', 'api-key'],
    apiKeyEnvVar: 'OPENAI_API_KEY',
    logoutCommand: 'logout',
    installCommand: 'npm install -g @openai/codex@latest',
    loginCommand: 'codex login',
    configHint: '~/.codex/config.toml',
  },
  claude: {
    presetId: 'claude',
    defaultName: 'Claude',
    protocolKind: 'acp',
    protocolLabel: 'ACP · Claude Agent ACP',
    defaultBinary: 'claude',
    defaultArgs: [],
    loginModes: ['terminal-oauth', 'api-key'],
    apiKeyEnvVar: 'ANTHROPIC_API_KEY',
    logoutCommand: 'logout',
    acpAdapterBinary: 'claude-agent-acp',
    acpNpxPackage: '@zed-industries/claude-agent-acp',
    installCommand: 'npm install -g @anthropic-ai/claude-code @zed-industries/claude-agent-acp',
    loginCommand: 'claude login',
    configHint: '~/.claude/settings.json',
  },
  agy: {
    presetId: 'agy',
    defaultName: 'Antigravity',
    protocolKind: 'acp',
    protocolLabel: 'ACP · agy acp',
    defaultBinary: 'agy',
    defaultArgs: ['acp'],
    loginModes: ['in-app-code'],
    installCommand:
      process.platform === 'win32'
        ? 'irm https://antigravity.google/cli/install.ps1 | iex'
        : 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
    loginCommand: 'agy acp --login',
    configHint: '~/.gemini/antigravity-cli/settings.json',
  },
  pi: {
    presetId: 'pi',
    defaultName: 'Pi',
    protocolKind: 'pi-rpc',
    protocolLabel: 'Pi RPC (JSONL stdio)',
    defaultBinary: 'pi',
    defaultArgs: ['--mode', 'rpc'],
    loginModes: ['pi-oauth'],
    installCommand: 'npm install -g @earendil-works/pi-coding-agent',
    loginCommand: 'pi auth login',
    configHint: '~/.pi/agent/',
  },
  cursor: {
    presetId: 'cursor',
    defaultName: 'Cursor',
    protocolKind: 'acp',
    protocolLabel: 'ACP · cursor-agent acp',
    defaultBinary: 'cursor-agent',
    defaultArgs: ['acp'],
    loginModes: ['terminal-oauth', 'api-key'],
    apiKeyEnvVar: 'CURSOR_API_KEY',
    installCommand:
      process.platform === 'win32'
        ? 'irm https://cursor.com/install -useb | iex'
        : 'curl https://cursor.com/install -fsS | bash',
    loginCommand: 'cursor-agent login',
    configHint: '~/.cursor/cli-config.json',
  },
  gemini: {
    presetId: 'gemini',
    defaultName: 'Gemini CLI',
    protocolKind: 'acp',
    protocolLabel: 'ACP · gemini --experimental-acp',
    defaultBinary: 'gemini',
    defaultArgs: ['--experimental-acp'],
    loginModes: ['terminal-oauth', 'api-key'],
    apiKeyEnvVar: 'GEMINI_API_KEY',
    installCommand: 'npm install -g @google/gemini-cli',
    loginCommand: 'gemini',
    configHint: '~/.gemini/settings.json',
  },
  opencode: {
    presetId: 'opencode',
    defaultName: 'OpenCode',
    protocolKind: 'acp',
    protocolLabel: 'ACP · opencode acp',
    defaultBinary: 'opencode',
    defaultArgs: ['acp'],
    loginModes: ['terminal-oauth', 'api-key'],
    apiKeyEnvVar: 'OPENAI_API_KEY',
    installCommand: 'npm install -g opencode-ai',
    loginCommand: 'opencode auth login',
    configHint: '~/.config/opencode/opencode.json',
  },
  qwen: {
    presetId: 'qwen',
    defaultName: 'Qwen Code',
    protocolKind: 'acp',
    protocolLabel: 'ACP · qwen --acp',
    defaultBinary: 'qwen',
    defaultArgs: ['--acp'],
    loginModes: ['terminal-oauth', 'api-key'],
    apiKeyEnvVar: 'DASHSCOPE_API_KEY',
    installCommand: 'npm install -g @qwen-code/qwen-code',
    loginCommand: 'qwen',
    configHint: '~/.qwen/settings.json',
    configDetectPaths: ['.qwen'],
  },
  deepseek: {
    presetId: 'deepseek',
    defaultName: 'DeepSeek',
    protocolKind: 'acp',
    protocolLabel: 'ACP · DeepSeek Harness (dsh)',
    defaultBinary: 'dsh',
    fallbackBinaries: ['deepseek', 'dscode'],
    defaultArgs: ['--profile', 'acp'],
    loginModes: ['api-key', 'terminal-oauth'],
    apiKeyEnvVar: 'DEEPSEEK_API_KEY',
    installCommand: 'npm install -g @deepseek-ai/dsh',
    loginCommand: 'dsh web',
    configHint: '~/.dsh/.credentials.yaml',
  },
  kimi: {
    presetId: 'kimi',
    defaultName: 'Kimi Code',
    protocolKind: 'acp',
    protocolLabel: 'ACP · kimi acp',
    defaultBinary: 'kimi',
    defaultArgs: ['acp'],
    loginModes: ['terminal-oauth', 'api-key'],
    apiKeyEnvVar: 'MOONSHOT_API_KEY',
    installCommand: 'uv tool install kimi-cli',
    loginCommand: 'kimi acp --login',
    configHint: '~/.kimi/config.toml',
    configDetectPaths: ['.kimi'],
  },
  iflow: {
    presetId: 'iflow',
    defaultName: 'iFlow CLI',
    protocolKind: 'acp',
    protocolLabel: 'ACP · iflow --experimental-acp',
    defaultBinary: 'iflow',
    defaultArgs: ['--experimental-acp'],
    loginModes: ['terminal-oauth', 'api-key'],
    apiKeyEnvVar: 'IFLOW_API_KEY',
    installCommand: 'npm install -g @iflow-ai/iflow-cli',
    loginCommand: 'iflow',
    configHint: '~/.iflow/settings.json',
    configDetectPaths: ['.iflow'],
  },
  trae: {
    presetId: 'trae',
    defaultName: 'Trae Agent',
    protocolKind: 'acp',
    protocolLabel: 'ACP · trae-agent acp',
    defaultBinary: 'trae-agent',
    fallbackBinaries: ['trae'],
    defaultArgs: ['acp'],
    loginModes: ['api-key', 'terminal-oauth'],
    apiKeyEnvVar: 'OPENAI_API_KEY',
    installCommand: 'uv tool install trae-agent',
    loginCommand: 'trae-agent',
    configHint: '~/.trae/config.json',
    configDetectPaths: ['.trae'],
  },
  glm: {
    presetId: 'glm',
    defaultName: '智谱 GLM',
    protocolKind: 'acp',
    protocolLabel: 'ACP · glm acp',
    defaultBinary: 'glm',
    fallbackBinaries: ['autoglm'],
    defaultArgs: ['acp'],
    loginModes: ['api-key', 'terminal-oauth'],
    apiKeyEnvVar: 'ZHIPU_API_KEY',
    installCommand: 'npm install -g @zhipu-ai/glm-cli',
    loginCommand: 'glm login',
    configHint: '~/.zhipu/config.json',
    configDetectPaths: ['.zhipu'],
  },
  kiro: {
    presetId: 'kiro',
    defaultName: 'Kiro',
    protocolKind: 'acp',
    protocolLabel: 'ACP · kiro-cli acp',
    defaultBinary: 'kiro-cli',
    defaultArgs: ['acp'],
    loginModes: ['terminal-oauth'],
    installCommand: 'curl -fsSL https://cli.kiro.dev/install | bash',
    loginCommand: 'kiro-cli login',
    configHint: '~/.kiro/settings.json',
  },
  copilot: {
    presetId: 'copilot',
    defaultName: 'GitHub Copilot',
    protocolKind: 'acp',
    protocolLabel: 'ACP · copilot --acp',
    defaultBinary: 'copilot',
    defaultArgs: ['--acp'],
    loginModes: ['terminal-oauth'],
    installCommand: 'npm install -g @github/copilot',
    loginCommand: 'copilot login',
    configHint: '~/.copilot/config.json',
  },
  grok: {
    presetId: 'grok',
    defaultName: 'Grok',
    protocolKind: 'acp',
    protocolLabel: 'ACP · grok --acp',
    defaultBinary: 'grok',
    defaultArgs: ['--acp'],
    loginModes: ['api-key', 'terminal-oauth'],
    apiKeyEnvVar: 'XAI_API_KEY',
    installCommand: 'npm install -g @vibe-kit/grok-cli',
    loginCommand: 'grok',
    configHint: '~/.grok/user-settings.json',
  },
  droid: {
    presetId: 'droid',
    defaultName: 'Factory Droid',
    protocolKind: 'acp',
    protocolLabel: 'ACP · droid acp',
    defaultBinary: 'droid',
    defaultArgs: ['acp'],
    loginModes: ['terminal-oauth', 'api-key'],
    apiKeyEnvVar: 'FACTORY_API_KEY',
    installCommand: 'irm https://app.factory.ai/cli/windows | iex',
    loginCommand: 'droid login',
    configHint: '~/.factory/settings.json',
  },
  amp: {
    presetId: 'amp',
    defaultName: 'Amp',
    protocolKind: 'acp',
    protocolLabel: 'ACP · Amp ACP',
    defaultBinary: 'amp',
    defaultArgs: ['--acp'],
    loginModes: ['terminal-oauth', 'api-key'],
    apiKeyEnvVar: 'AMP_API_KEY',
    acpAdapterBinary: 'amp-acp',
    acpNpxPackage: '@sourcegraph/amp-acp',
    installCommand: 'npm install -g @sourcegraph/amp',
    loginCommand: 'amp login',
    configHint: '~/.config/amp/settings.json',
  },
  auggie: {
    presetId: 'auggie',
    defaultName: 'Auggie CLI',
    protocolKind: 'acp',
    protocolLabel: 'ACP · auggie --acp',
    defaultBinary: 'auggie',
    defaultArgs: ['--acp'],
    loginModes: ['terminal-oauth', 'api-key'],
    apiKeyEnvVar: 'AUGMENT_API_TOKEN',
    installCommand: 'npm install -g @augmentcode/auggie',
    loginCommand: 'auggie login',
    configHint: '~/.augment/settings.json',
  },
  goose: {
    presetId: 'goose',
    defaultName: 'Goose',
    protocolKind: 'acp',
    protocolLabel: 'ACP · goose acp',
    defaultBinary: 'goose',
    defaultArgs: ['acp'],
    loginModes: ['terminal-oauth', 'api-key'],
    apiKeyEnvVar: 'OPENAI_API_KEY',
    installCommand: 'winget install Block.Goose',
    loginCommand: 'goose configure',
    configHint: '~/.config/goose/config.yaml',
  },
  cline: {
    presetId: 'cline',
    defaultName: 'Cline',
    protocolKind: 'acp',
    protocolLabel: 'ACP · cline-acp',
    defaultBinary: 'cline',
    defaultArgs: ['--acp'],
    loginModes: ['terminal-oauth', 'api-key'],
    apiKeyEnvVar: 'ANTHROPIC_API_KEY',
    acpAdapterBinary: 'cline-acp',
    acpNpxPackage: 'cline-acp',
    installCommand: 'npm install -g cline',
    loginCommand: 'cline auth',
    configHint: '~/.cline/config.json',
  },
  vibe: {
    presetId: 'vibe',
    defaultName: 'Mistral Vibe',
    protocolKind: 'acp',
    protocolLabel: 'ACP · vibe-acp',
    defaultBinary: 'vibe-acp',
    defaultArgs: [],
    loginModes: ['api-key', 'terminal-oauth'],
    apiKeyEnvVar: 'MISTRAL_API_KEY',
    installCommand: 'uv tool install mistral-vibe',
    loginCommand: 'vibe --setup',
    configHint: '~/.vibe/config.toml',
  },
  codebuddy: {
    presetId: 'codebuddy',
    defaultName: 'CodeBuddy CLI',
    protocolKind: 'acp',
    protocolLabel: 'ACP · codebuddy --acp',
    defaultBinary: 'codebuddy',
    defaultArgs: ['--acp'],
    loginModes: ['terminal-oauth', 'api-key'],
    apiKeyEnvVar: 'CODEBUDDY_API_KEY',
    installCommand: 'npm install -g @tencent-ai/codebuddy-code',
    loginCommand: 'codebuddy login',
    configHint: '~/.codebuddy/settings.json',
    configDetectPaths: ['.codebuddy'],
  },
  'custom-acp': {
    presetId: 'custom-acp',
    defaultName: '本地 ACP 智能体',
    protocolKind: 'acp',
    protocolLabel: 'ACP · 自定义本地命令',
    defaultBinary: '',
    defaultArgs: ['acp'],
    loginModes: ['api-key', 'terminal-oauth'],
    apiKeyEnvVar: 'API_KEY',
    installCommand: '',
    loginCommand: '',
    configHint: '自定义本地 ACP 命令',
  },
};

export function getConfiguredProviders(store: AppStore): CliProviderConfig[] {
  const list = store.getSettings().cliProviders;
  if (Array.isArray(list) && list.length > 0) return list;
  return DEFAULT_CLI_PROVIDERS;
}

export function findProviderConfig(store: AppStore, engineId?: string): CliProviderConfig {
  const providers = getConfiguredProviders(store);
  const target = engineId?.trim() || store.getSettings().defaultEngine || 'pi';
  const found = providers.find((p) => p.id === target);
  if (found) return found;
  const preset = CLI_PROVIDER_CATALOG[target];
  if (preset) {
    return {
      id: target,
      presetId: preset.presetId,
      displayName: preset.defaultName,
      enabled: true,
      protocol: preset.protocolKind,
      binaryPath: '',
      args: [...preset.defaultArgs],
      builtIn: false,
    };
  }
  return (
    providers.find((p) => p.id === 'pi') ??
    DEFAULT_CLI_PROVIDERS.find((p) => p.id === 'pi')!
  );
}

export function findExecutableInPath(name: string): string | null {
  if (!name) return null;
  try {
    const isWin = process.platform === 'win32';
    const out = execFileSync(isWin ? 'where.exe' : 'which', [name], {
      encoding: 'utf-8',
      windowsHide: true,
      timeout: 3000,
    });
    const lines = out
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (isWin) {
      const preferred =
        lines.find((l) => l.toLowerCase().endsWith('.exe')) ??
        lines.find((l) => l.toLowerCase().endsWith('.cmd')) ??
        lines[0];
      return preferred ?? null;
    }
    return lines[0] ?? null;
  } catch {
    return null;
  }
}

export function resolveCodexLaunchSpec(customBinaryPath?: string): CliLaunchSpec {
  const isWin = process.platform === 'win32';
  const trimmed = customBinaryPath?.trim();
  if (trimmed) {
    if (trimmed.toLowerCase().endsWith('.js') || trimmed.toLowerCase().endsWith('.mjs')) {
      const nodeBin = findExecutableInPath('node') ?? process.execPath;
      const envExtra = nodeBin === process.execPath ? { ELECTRON_RUN_AS_NODE: '1' } : undefined;
      return {
        command: nodeBin,
        prefixArgs: [trimmed],
        envExtra,
        displayLabel: `${nodeBin} ${trimmed}`,
      };
    }
    return {
      command: trimmed,
      prefixArgs: [],
      shell: isWin && /\.(cmd|bat|ps1)$/i.test(trimmed),
      displayLabel: trimmed,
    };
  }

  if (isWin) {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const npmRoot = path.join(appData, 'npm', 'node_modules', '@openai');
    const archDir = process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
    const pkgName = process.arch === 'arm64' ? 'codex-win32-arm64' : 'codex-win32-x64';
    const nativeCandidates = [
      path.join(npmRoot, 'codex', 'node_modules', '@openai', pkgName, 'vendor', archDir, 'bin', 'codex.exe'),
      path.join(npmRoot, pkgName, 'vendor', archDir, 'bin', 'codex.exe'),
      path.join(npmRoot, pkgName, 'vendor', archDir, 'codex', 'codex.exe'),
      path.join(npmRoot, 'codex', 'node_modules', '@openai', pkgName, 'vendor', archDir, 'codex', 'codex.exe'),
    ];
    for (const exe of nativeCandidates) {
      if (fs.existsSync(exe)) {
        return {
          command: exe,
          prefixArgs: [],
          displayLabel: exe,
        };
      }
    }

    const codexJs = path.join(npmRoot, 'codex', 'bin', 'codex.js');
    if (fs.existsSync(codexJs)) {
      const nodeBin = findExecutableInPath('node') ?? process.execPath;
      const envExtra = nodeBin === process.execPath ? { ELECTRON_RUN_AS_NODE: '1' } : undefined;
      return {
        command: nodeBin,
        prefixArgs: [codexJs],
        envExtra,
        displayLabel: codexJs,
      };
    }
  }

  const codexBin = findExecutableInPath('codex');
  if (codexBin) {
    return {
      command: codexBin,
      prefixArgs: [],
      shell: isWin && /\.(cmd|bat)$/i.test(codexBin),
      displayLabel: codexBin,
    };
  }

  return {
    command: isWin ? 'codex.cmd' : 'codex',
    prefixArgs: [],
    shell: isWin,
    displayLabel: 'codex',
  };
}

export function resolveAgyLaunchSpec(customBinaryPath?: string): CliLaunchSpec {
  const isWin = process.platform === 'win32';
  const trimmed = customBinaryPath?.trim();
  if (trimmed) {
    return {
      command: trimmed,
      prefixArgs: [],
      shell: isWin && /\.(cmd|bat|ps1)$/i.test(trimmed),
      displayLabel: trimmed,
    };
  }

  const agyBin = findExecutableInPath('agy');
  if (agyBin) {
    return {
      command: agyBin,
      prefixArgs: [],
      shell: isWin && /\.(cmd|bat)$/i.test(agyBin),
      displayLabel: agyBin,
    };
  }

  const home = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const candidates = isWin
    ? [
        path.join(localAppData, 'agy', 'bin', 'agy.exe'),
        path.join(home, '.antigravity', 'bin', 'agy.exe'),
        path.join(home, '.local', 'bin', 'agy.exe'),
        path.join(localAppData, 'antigravity', 'bin', 'agy.exe'),
        path.join(localAppData, 'Antigravity', 'bin', 'agy.exe'),
        path.join(localAppData, 'antigravity-cli', 'agy.exe'),
        path.join(home, '.gemini', 'antigravity-cli', 'bin', 'agy.exe'),
        path.join(localAppData, 'Programs', 'antigravity', 'bin', 'agy.exe'),
      ]
    : [
        path.join(home, '.local', 'bin', 'agy'),
        path.join(home, '.antigravity', 'bin', 'agy'),
        '/usr/local/bin/agy',
        '/opt/homebrew/bin/agy',
      ];

  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return {
        command: cand,
        prefixArgs: [],
        displayLabel: cand,
      };
    }
  }

  return {
    command: isWin ? 'agy.exe' : 'agy',
    prefixArgs: [],
    displayLabel: 'agy',
  };
}

function findCachedNpxDshBinJs(): string | null {
  const home = os.homedir();
  const isWin = process.platform === 'win32';
  const cacheRoots = isWin
    ? [
        path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'npm-cache', '_npx'),
        path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm-cache', '_npx'),
      ]
    : [path.join(home, '.npm', '_npx')];

  let bestPath: string | null = null;
  let bestMtime = 0;

  for (const root of cacheRoots) {
    if (!fs.existsSync(root)) continue;
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(root);
    } catch {
      continue;
    }
    for (const dir of entries) {
      const candidate = path.join(root, dir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
      try {
        if (fs.existsSync(candidate)) {
          const stat = fs.statSync(candidate);
          if (stat.mtimeMs >= bestMtime) {
            bestMtime = stat.mtimeMs;
            bestPath = candidate;
          }
        }
      } catch {
        // ignore
      }
    }
  }
  return bestPath;
}

export function resolveDshLaunchSpec(customBinaryPath?: string): CliLaunchSpec {
  const isWin = process.platform === 'win32';
  const makeNodeSpec = (jsPath: string): CliLaunchSpec => {
    const nodeBin = findExecutableInPath('node') ?? process.execPath;
    const envExtra = nodeBin === process.execPath ? { ELECTRON_RUN_AS_NODE: '1' } : undefined;
    return {
      command: nodeBin,
      prefixArgs: [jsPath],
      envExtra,
      displayLabel: jsPath,
    };
  };

  const trimmed = customBinaryPath?.trim();
  if (trimmed) {
    if (trimmed.toLowerCase().endsWith('.js') || trimmed.toLowerCase().endsWith('.mjs')) {
      return makeNodeSpec(trimmed);
    }
    return {
      command: trimmed,
      prefixArgs: [],
      shell: isWin && /\.(cmd|bat|ps1)$/i.test(trimmed),
      displayLabel: trimmed,
    };
  }

  // 1. Global npm installation (`npm i -g @deepseek-ai/dsh`)
  if (isWin) {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const globalJs = path.join(appData, 'npm', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
    if (fs.existsSync(globalJs)) {
      return makeNodeSpec(globalJs);
    }
  }

  // 2. Executable on PATH (`dsh`)
  const dshBin = findExecutableInPath('dsh');
  if (dshBin) {
    return {
      command: dshBin,
      prefixArgs: [],
      shell: isWin && /\.(cmd|bat)$/i.test(dshBin),
      displayLabel: dshBin,
    };
  }

  // 3. Cached npx installation (e.g. user ran `npx @deepseek-ai/dsh web`)
  const npxCachedJs = findCachedNpxDshBinJs();
  if (npxCachedJs) {
    return makeNodeSpec(npxCachedJs);
  }

  return {
    command: isWin ? 'dsh.cmd' : 'dsh',
    prefixArgs: [],
    shell: isWin,
    displayLabel: 'dsh',
  };
}

export function resolveGenericAcpLaunchSpec(
  provider: CliProviderConfig,
  store: AppStore
): { spec: CliLaunchSpec; acpArgs: string[] } {
  const isWin = process.platform === 'win32';
  const preset = CLI_PROVIDER_CATALOG[provider.presetId] ?? CLI_PROVIDER_CATALOG['custom-acp'];
  const settings = store.getSettings();
  const apiKeyEnv: Record<string, string> | undefined =
    provider.apiKey?.trim() && preset.apiKeyEnvVar
      ? { [preset.apiKeyEnvVar]: provider.apiKey.trim() }
      : undefined;
  const withEnv = (spec: CliLaunchSpec): CliLaunchSpec =>
    apiKeyEnv ? { ...spec, envExtra: { ...(spec.envExtra ?? {}), ...apiKeyEnv } } : spec;
  const customBin =
    provider.binaryPath?.trim() ||
    (provider.presetId === 'agy' ? settings.agyBinaryPath?.trim() : '') ||
    '';

  if (provider.presetId === 'agy') {
    const spec = withEnv(resolveAgyLaunchSpec(customBin));
    const args =
      provider.args && provider.args.length > 0 ? [...provider.args] : [...preset.defaultArgs];
    return { spec, acpArgs: args };
  }

  if (provider.presetId === 'deepseek') {
    const spec = withEnv(resolveDshLaunchSpec(customBin));
    const args =
      provider.args && provider.args.length > 0 ? [...provider.args] : [...preset.defaultArgs];
    return { spec, acpArgs: args };
  }

  // User supplied an explicit binary path or command
  if (customBin) {
    const args =
      provider.args && provider.args.length > 0 ? [...provider.args] : [...preset.defaultArgs];
    return {
      spec: withEnv({
        command: customBin,
        prefixArgs: [],
        shell: isWin && /\.(cmd|bat|ps1)$/i.test(customBin),
        displayLabel: customBin,
      }),
      acpArgs: args,
    };
  }

  // Adapter-based ACP providers (e.g. Claude Code -> claude-agent-acp or npx -y @zed-industries/claude-agent-acp)
  if (preset.acpAdapterBinary) {
    const adapterBin = findExecutableInPath(preset.acpAdapterBinary);
    if (adapterBin) {
      return {
        spec: withEnv({
          command: adapterBin,
          prefixArgs: [],
          shell: isWin && /\.(cmd|bat)$/i.test(adapterBin),
          displayLabel: adapterBin,
        }),
        acpArgs: provider.args ?? [],
      };
    }
    if (preset.acpNpxPackage) {
      const npxBin = findExecutableInPath('npx') ?? (isWin ? 'npx.cmd' : 'npx');
      return {
        spec: withEnv({
          command: npxBin,
          prefixArgs: ['-y', preset.acpNpxPackage],
          shell: isWin && /\.(cmd|bat)$/i.test(npxBin),
          displayLabel: `npx -y ${preset.acpNpxPackage}`,
        }),
        acpArgs: provider.args ?? [],
      };
    }
  }

  const binName = preset.defaultBinary;
  const found = binName ? findExecutableInPath(binName) : null;
  const resolved = found ?? binName;
  const args =
    provider.args && provider.args.length > 0 ? [...provider.args] : [...preset.defaultArgs];

  return {
    spec: withEnv({
      command: resolved,
      prefixArgs: [],
      shell: isWin && /\.(cmd|bat)$/i.test(resolved),
      displayLabel: resolved || '未配置命令',
    }),
    acpArgs: args,
  };
}

function findExecutableInPathAsync(name: string): Promise<string | null> {
  if (!name) return Promise.resolve(null);
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    execFile(
      isWin ? 'where.exe' : 'which',
      [name],
      {
        encoding: 'utf-8',
        windowsHide: true,
        timeout: 2500,
      },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        const lines = String(stdout)
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (isWin) {
          const preferred =
            lines.find((l) => l.toLowerCase().endsWith('.exe')) ??
            lines.find((l) => l.toLowerCase().endsWith('.cmd')) ??
            lines[0];
          resolve(preferred ?? null);
          return;
        }
        resolve(lines[0] ?? null);
      }
    );
  });
}

const CLI_DETECTION_TIMEOUT = '检测超时，请检查 CLI 后重试。';

function runQuickCommandAsync(
  spec: CliLaunchSpec,
  args: string[],
  timeoutMs = 3500
): Promise<{ ok: boolean; stdout: string; stderr: string; error?: string; timedOut?: boolean }> {
  if (!spec.command) {
    return Promise.resolve({ ok: false, stdout: '', stderr: '', error: '未配置可执行命令' });
  }
  return new Promise((resolve) => {
    execFile(
      spec.command,
      [...spec.prefixArgs, ...args],
      {
        encoding: 'utf-8',
        windowsHide: true,
        shell: spec.shell,
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
        env: { ...process.env, ...(spec.envExtra ?? {}) },
      },
      (err, stdout, stderr) => {
        if (err) {
          resolve({
            ok: false,
            stdout: String(stdout || '').trim(),
            stderr: String(stderr || '').trim(),
            error: err.message || String(err),
            timedOut: err.killed,
          });
          return;
        }
        resolve({
          ok: true,
          stdout: String(stdout || '').trim(),
          stderr: String(stderr || '').trim(),
        });
      }
    );
  });
}

function runQuickCommand(
  spec: CliLaunchSpec,
  args: string[],
  timeoutMs = 3500
): { ok: boolean; stdout: string; stderr: string; error?: string } {
  if (!spec.command) {
    return { ok: false, stdout: '', stderr: '', error: '未配置可执行命令' };
  }
  try {
    const out = execFileSync(spec.command, [...spec.prefixArgs, ...args], {
      encoding: 'utf-8',
      windowsHide: true,
      shell: spec.shell,
      timeout: timeoutMs,
      env: { ...process.env, ...(spec.envExtra ?? {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, stdout: String(out || '').trim(), stderr: '' };
  } catch (err: any) {
    return {
      ok: false,
      stdout: String(err?.stdout || '').trim(),
      stderr: String(err?.stderr || '').trim(),
      error: err?.message || String(err),
    };
  }
}

function checkPiAuthStatus(): {
  loggedIn: boolean;
  authState: CliEngineInfo['authState'];
  detail: string;
} {
  const dir = process.env.PI_CODING_AGENT_DIR?.trim() || path.join(os.homedir(), '.pi', 'agent');
  let authKeys = 0;
  let customProviders = 0;
  try {
    const authFile = path.join(dir, 'auth.json');
    if (fs.existsSync(authFile)) {
      const parsed = JSON.parse(fs.readFileSync(authFile, 'utf-8'));
      if (parsed && typeof parsed === 'object') authKeys = Object.keys(parsed).length;
    }
  } catch {
    // ignore
  }
  try {
    const modelsFile = path.join(dir, 'models.json');
    if (fs.existsSync(modelsFile)) {
      const parsed = JSON.parse(fs.readFileSync(modelsFile, 'utf-8'));
      if (parsed?.providers && typeof parsed.providers === 'object') {
        customProviders = Object.keys(parsed.providers).length;
      }
    }
  } catch {
    // ignore
  }
  const total = authKeys + customProviders;
  if (total > 0) {
    const parts: string[] = [];
    if (authKeys > 0) parts.push(`${authKeys} 个凭据`);
    if (customProviders > 0) parts.push(`${customProviders} 个自定义提供商`);
    return {
      loggedIn: true,
      authState: 'authenticated',
      detail: `已认证 · pi (${parts.join(' · ')})`,
    };
  }
  return {
    loggedIn: false,
    authState: 'unauthenticated',
    detail: 'Pi CLI 已安装。未发现已保存的模型凭据，可运行 pi 后输入 /login，或在「配置」中填写 API Key。',
  };
}

async function checkCodexAuthStatusAsync(
  spec: CliLaunchSpec,
  installed: boolean,
  hasSavedApiKey = false,
): Promise<{ loggedIn: boolean; authState: CliEngineInfo['authState']; detail: string }> {
  if (!installed) {
    return {
      loggedIn: false,
      authState: 'not_installed',
      detail: '未安装，点击「一键安装」安装 @openai/codex',
    };
  }
  const statusRes = await runQuickCommandAsync(spec, ['login', 'status'], 3000);
  const output = stripAnsiCodes(`${statusRes.stdout}\n${statusRes.stderr}`);
  if (hasSavedApiKey ||
      (statusRes.ok && /^(?:API key configured\b|Logged in using (?:an )?API key\b)/im.test(output))) {
    return { loggedIn: false, authState: 'unchecked', detail: 'API Key 已配置 · 请求时验证' };
  }
  if (statusRes.ok && /^Logged in using\b/im.test(output)) {
    return {
      loggedIn: true,
      authState: 'authenticated',
      detail: 'CLI 已登录 · 可测试服务连接',
    };
  }
  if (process.env.OPENAI_API_KEY?.trim()) {
    return { loggedIn: false, authState: 'unchecked', detail: 'API Key 已配置 · 请求时验证' };
  }
  if (/^Not logged in\s*$/im.test(output)) {
    return { loggedIn: false, authState: 'unauthenticated', detail: '未登录 · 请在 Codex 中登录' };
  }
  return {
    loggedIn: false,
    authState: 'unchecked',
    detail: '无法确认 Codex 登录状态 · 请检查本机凭据或重新登录',
  };
}

function checkAgyAuthStatus(
  installed: boolean,
  verifiedAt?: number
): {
  loggedIn: boolean;
  authState: CliEngineInfo['authState'];
  detail: string;
} {
  if (!installed) {
    return {
      loggedIn: false,
      authState: 'not_installed',
      detail: '未安装，点击「一键安装」安装官方 agy CLI',
    };
  }
  const home = os.homedir();
  const agyCliDir = path.join(home, '.gemini', 'antigravity-cli');
  const agyRootDir = path.join(home, '.gemini', 'antigravity');
  const credFiles = [
    path.join(agyCliDir, 'credentials.json'),
    path.join(agyCliDir, 'auth.json'),
    path.join(agyCliDir, 'oauth_creds.json'),
    path.join(agyCliDir, 'token.json'),
    path.join(agyRootDir, 'auth.json'),
  ];
  for (const f of credFiles) {
    if (fs.existsSync(f)) {
      try {
        if (fs.statSync(f).size > 4) {
          return {
            loggedIn: true,
            authState: 'authenticated',
            detail: `已认证 · Google Antigravity (${path.basename(f)})`,
          };
        }
      } catch {
        // ignore
      }
    }
  }
  if (verifiedAt && verifiedAt > 0) {
    return {
      loggedIn: true,
      authState: 'authenticated',
      detail: '已认证 · Google Antigravity（已完成本机 agy 授权）',
    };
  }
  return {
    loggedIn: false,
    authState: 'unchecked',
    detail: '已安装 · 未检查登录状态 · 点击「登录账号」并在应用内粘贴 Google 授权码完成登录。',
  };
}

function checkDshAuthStatus(
  installed: boolean,
  hasSavedApiKey: boolean,
  hasEnvKey: boolean,
  verifiedAt?: number
): {
  loggedIn: boolean;
  authState: CliEngineInfo['authState'];
  detail: string;
} {
  if (!installed) {
    return {
      loggedIn: false,
      authState: 'not_installed',
      detail: '未安装 · 可点击「一键安装」安装 @deepseek-ai/dsh',
    };
  }
  if (hasSavedApiKey) {
    return {
      loggedIn: true,
      authState: 'authenticated',
      detail: '已认证 · API Key (DEEPSEEK_API_KEY)',
    };
  }
  if (hasEnvKey) {
    return {
      loggedIn: true,
      authState: 'authenticated',
      detail: '已认证 · 环境变量 DEEPSEEK_API_KEY',
    };
  }
  const dshHome = process.env.DSH_HOME?.trim() || path.join(os.homedir(), '.dsh');
  const credFile = path.join(dshHome, '.credentials.yaml');
  try {
    if (fs.existsSync(credFile) && fs.statSync(credFile).size > 4) {
      return {
        loggedIn: true,
        authState: 'authenticated',
        detail: '已认证 · ~/.dsh/.credentials.yaml（复用 DeepSeek Harness 凭据）',
      };
    }
  } catch {
    // ignore
  }
  if (verifiedAt && verifiedAt > 0) {
    return {
      loggedIn: true,
      authState: 'authenticated',
      detail: '已认证 · DeepSeek Harness',
    };
  }
  return {
    loggedIn: false,
    authState: 'unchecked',
    detail: '已安装 · 可配置 DEEPSEEK_API_KEY 或打开 DeepSeek Harness 网页设置',
  };
}

async function checkSingleProviderAsync(
  provider: CliProviderConfig,
  store: AppStore
): Promise<CliEngineInfo> {
  const settings = store.getSettings();
  const preset = CLI_PROVIDER_CATALOG[provider.presetId] ?? CLI_PROVIDER_CATALOG['custom-acp'];

  if (provider.protocol === 'pi-rpc') {
    const customPath = provider.binaryPath?.trim() || settings.piBinaryPath?.trim() || '';
    const piSpec = resolvePiLaunchSpec(customPath);
    const ver = piSpec.missing
      ? { ok: false, stdout: '', stderr: '', error: PI_CLI_NOT_FOUND, timedOut: false }
      : await runQuickCommandAsync(piSpec, ['--version'], 8000);
    if (ver.timedOut) throw new Error(CLI_DETECTION_TIMEOUT);
    const installed = ver.ok && Boolean(ver.stdout);
    const failure = installed ? undefined : diagnosticReason(ver.stderr || ver.error);
    const detectionFailed = !installed && (Boolean(piSpec.prefixArgs[0]) || failure !== 'missing_command');
    const piAuth = installed ? checkPiAuthStatus() : undefined;
    return {
      engine: provider.id,
      presetId: provider.presetId,
      name: provider.displayName || preset.defaultName,
      protocol: preset.protocolLabel,
      protocolKind: 'pi-rpc',
      enabled: provider.enabled,
      installed,
      version: installed ? ver.stdout.split(/\r?\n/)[0].trim() : null,
      resolvedPath: installed ? piSpec.prefixArgs[0] ?? piSpec.command : null,
      loggedIn: piAuth?.loggedIn ?? false,
      authState: piAuth?.authState ?? (detectionFailed ? 'unchecked' : 'not_installed'),
      authDetail: piAuth?.detail ?? (detectionFailed ? 'Pi CLI 启动失败，请检查 Node.js 版本或查看诊断日志。' : PI_CLI_NOT_FOUND),
      loginModes: preset.loginModes,
      apiKeyEnvVar: preset.apiKeyEnvVar,
      hasSavedApiKey: Boolean(provider.apiKey?.trim()),
      installCommand: preset.installCommand,
      loginCommand: preset.loginCommand,
      configHint: preset.configHint,
      binaryPath: customPath,
      args: provider.args ?? preset.defaultArgs,
      builtIn: Boolean(provider.builtIn),
      error: installed ? undefined : ver.error || '无法检测到 pi CLI',
      detectionFailed: detectionFailed || undefined,
      diagnosticReason: failure === 'unknown' ? 'process_error' : failure,
    };
  }

  if (provider.protocol === 'codex-app-server') {
    const customPath = provider.binaryPath?.trim() || settings.codexBinaryPath?.trim() || '';
    const codexSpec = resolveCodexLaunchSpec(customPath);
    const ver = await runQuickCommandAsync(codexSpec, ['--version'], 3500);
    if (ver.timedOut) throw new Error(CLI_DETECTION_TIMEOUT);
    const installed = ver.ok && Boolean(ver.stdout);
    const failure = installed ? undefined : diagnosticReason(ver.stderr || ver.error);
    const versionStr = installed
      ? ver.stdout
          .split(/\r?\n/)
          .find((l) => /codex/i.test(l) || /\d+\.\d+/.test(l))
          ?.trim() || ver.stdout.split(/\r?\n/)[0]
      : null;
    const hasApiKey = Boolean(provider.apiKey?.trim());
    const auth = await checkCodexAuthStatusAsync(codexSpec, installed, hasApiKey);
    return {
      engine: provider.id,
      presetId: provider.presetId,
      name: provider.displayName || preset.defaultName,
      protocol: preset.protocolLabel,
      protocolKind: 'codex-app-server',
      enabled: provider.enabled,
      installed,
      version: versionStr,
      resolvedPath: installed ? codexSpec.displayLabel : null,
      loggedIn: auth.loggedIn,
      authState: auth.authState,
      authDetail: auth.detail,
      loginModes: preset.loginModes,
      apiKeyEnvVar: preset.apiKeyEnvVar,
      hasSavedApiKey: hasApiKey,
      installCommand: preset.installCommand,
      loginCommand: preset.loginCommand,
      configHint: preset.configHint,
      binaryPath: customPath,
      args: provider.args ?? preset.defaultArgs,
      builtIn: Boolean(provider.builtIn),
      error: installed ? undefined : ver.stderr || ver.error || '未检测到 codex CLI',
      diagnosticReason: failure === 'unknown' ? 'process_error' : failure,
    };
  }

  // Generic ACP provider (Antigravity, Claude, Gemini, OpenCode, Cursor, Kiro, Qwen, Auggie, Goose, Custom ACP, etc.)
  const customBin =
    provider.binaryPath?.trim() ||
    (provider.presetId === 'agy' ? settings.agyBinaryPath?.trim() : '') ||
    '';

  let probeSpec: CliLaunchSpec;
  let binaryExists = false;

  if (provider.presetId === 'agy') {
    probeSpec = resolveAgyLaunchSpec(customBin);
    binaryExists = path.isAbsolute(probeSpec.command)
      ? fs.existsSync(probeSpec.command)
      : Boolean(await findExecutableInPathAsync(probeSpec.command));
  } else if (provider.presetId === 'deepseek') {
    probeSpec = resolveDshLaunchSpec(customBin);
    const dshTarget = probeSpec.prefixArgs[0] || probeSpec.command;
    binaryExists = path.isAbsolute(dshTarget)
      ? fs.existsSync(dshTarget)
      : Boolean(await findExecutableInPathAsync(dshTarget));
  } else {
    const binCandidates = customBin
      ? [customBin]
      : [preset.defaultBinary, ...(preset.fallbackBinaries ?? [])].filter(Boolean);
    probeSpec = { command: binCandidates[0] || '', prefixArgs: [], displayLabel: binCandidates[0] || '' };
    binaryExists = false;

    for (const targetBin of binCandidates) {
      if (path.isAbsolute(targetBin)) {
        if (fs.existsSync(targetBin)) {
          binaryExists = true;
          probeSpec = {
            command: targetBin,
            prefixArgs: [],
            shell: process.platform === 'win32' && /\.(cmd|bat|ps1)$/i.test(targetBin),
            displayLabel: targetBin,
          };
          break;
        }
      } else {
        const found = await findExecutableInPathAsync(targetBin);
        if (found) {
          binaryExists = true;
          probeSpec = {
            command: found,
            prefixArgs: [],
            shell: process.platform === 'win32' && /\.(cmd|bat|ps1)$/i.test(found),
            displayLabel: found,
          };
          break;
        }
      }
    }
  }

  let installed = false;
  let versionStr: string | null = null;
  let errText: string | undefined;

  if (binaryExists && probeSpec.command) {
    const ver = await runQuickCommandAsync(probeSpec, ['--version'], 3000);
    if (ver.timedOut) throw new Error(CLI_DETECTION_TIMEOUT);
    installed = true;
    if (ver.ok && ver.stdout) {
      versionStr = ver.stdout.split(/\r?\n/)[0].slice(0, 48);
    }
  } else if (probeSpec.command) {
    errText = `未在 PATH 中检测到 ${probeSpec.command}`;
  } else {
    errText = '请配置本地 ACP 可执行命令';
  }

  const verifiedTs = settings.cliAuthVerifiedAt?.[provider.id];
  const hasSavedApiKey = Boolean(provider.apiKey?.trim());
  const hasEnvKey = Boolean(preset.apiKeyEnvVar && process.env[preset.apiKeyEnvVar]?.trim());
  const agyAuth =
    provider.presetId === 'agy'
      ? checkAgyAuthStatus(installed, verifiedTs)
      : provider.presetId === 'deepseek'
        ? checkDshAuthStatus(installed, hasSavedApiKey, hasEnvKey, verifiedTs)
        : installed
        ? hasSavedApiKey
          ? {
              loggedIn: true,
              authState: 'authenticated' as const,
              detail: `已认证 · API Key (${preset.apiKeyEnvVar || 'API_KEY'})`,
            }
          : hasEnvKey
            ? {
                loggedIn: true,
                authState: 'authenticated' as const,
                detail: `已认证 · 环境变量 ${preset.apiKeyEnvVar}`,
              }
            : verifiedTs
              ? {
                  loggedIn: true,
                  authState: 'authenticated' as const,
                  detail: `已认证 · ${provider.displayName}`,
                }
              : {
                  loggedIn: false,
                  authState: 'unchecked' as const,
                  detail: `已安装 · 可点击「测试连接」验证 ${provider.displayName} ACP 握手`,
                }
        : {
            loggedIn: false,
            authState: 'not_installed' as const,
            detail: preset.installCommand
              ? `未安装 · 可点击「一键安装」或自定义本地路径`
              : '请填写本地 ACP 可执行路径',
          };

  return {
    engine: provider.id,
    presetId: provider.presetId,
    name: provider.displayName || preset.defaultName,
    protocol: preset.protocolLabel,
    protocolKind: 'acp',
    enabled: provider.enabled,
    installed,
    version: versionStr,
    resolvedPath: installed ? probeSpec.displayLabel : null,
    loggedIn: agyAuth.loggedIn,
    authState: agyAuth.authState,
    authDetail: agyAuth.detail,
    loginModes: preset.loginModes,
    apiKeyEnvVar: preset.apiKeyEnvVar,
    hasSavedApiKey,
    installCommand: preset.installCommand,
    loginCommand: preset.loginCommand,
    configHint: preset.configHint,
    binaryPath: customBin,
    args: provider.args ?? preset.defaultArgs,
    builtIn: Boolean(provider.builtIn),
    error: installed ? undefined : errText,
    diagnosticReason: installed ? undefined : probeSpec.command ? 'missing_command' : 'invalid_config',
  };
}

export async function checkAllCliEngines(
  store: AppStore
): Promise<{ hostname: string; checkedAt: number; engines: CliEngineInfo[] }> {
  const providers = getConfiguredProviders(store);
  const engines = await Promise.all(providers.map(async (provider): Promise<CliEngineInfo> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        checkSingleProviderAsync(provider, store),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(CLI_DETECTION_TIMEOUT)), 12_000);
        }),
      ]);
    } catch (error: unknown) {
      const preset = CLI_PROVIDER_CATALOG[provider.presetId] ?? CLI_PROVIDER_CATALOG['custom-acp'];
      const detail = error instanceof Error && error.message === CLI_DETECTION_TIMEOUT
        ? error.message : '检测失败，请检查本机 CLI 路径后重试。';
      return {
        engine: provider.id,
        presetId: provider.presetId,
        name: provider.displayName || preset.defaultName,
        protocol: preset.protocolLabel,
        protocolKind: preset.protocolKind,
        enabled: provider.enabled,
        installed: false,
        version: null,
        resolvedPath: null,
        loggedIn: false,
        authState: 'unchecked',
        authDetail: detail,
        loginModes: preset.loginModes,
        apiKeyEnvVar: preset.apiKeyEnvVar,
        installCommand: preset.installCommand,
        loginCommand: preset.loginCommand,
        configHint: preset.configHint,
        binaryPath: typeof provider.binaryPath === 'string' ? provider.binaryPath : '',
        args: Array.isArray(provider.args) ? provider.args : preset.defaultArgs,
        builtIn: Boolean(provider.builtIn),
        detectionFailed: true,
        diagnosticReason: diagnosticReason(error),
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }));
  return {
    hostname: os.hostname(),
    checkedAt: Date.now(),
    engines,
  };
}

async function detectPresetOnMachine(
  preset: CliCatalogPreset,
  store: AppStore
): Promise<CatalogLocalDetection> {
  const settings = store.getSettings();

  if (preset.presetId === 'pi') {
    const spec = resolvePiLaunchSpec(settings.piBinaryPath);
    const exists = !spec.missing && (path.isAbsolute(spec.command)
      ? fs.existsSync(spec.command)
      : Boolean(await findExecutableInPathAsync(spec.command)));
    if (exists) {
      return {
        presetId: preset.presetId,
        status: 'installed',
        resolvedPath: spec.prefixArgs[0] ?? spec.command,
        detail: '本机已安装',
      };
    }
  } else if (preset.presetId === 'codex') {
    const spec = resolveCodexLaunchSpec(settings.codexBinaryPath);
    const exists = path.isAbsolute(spec.command)
      ? fs.existsSync(spec.command)
      : Boolean(await findExecutableInPathAsync(spec.command));
    if (exists) {
      return {
        presetId: preset.presetId,
        status: 'installed',
        resolvedPath: spec.displayLabel,
        detail: '本机已安装',
      };
    }
  } else if (preset.presetId === 'agy') {
    const spec = resolveAgyLaunchSpec(settings.agyBinaryPath);
    const exists = path.isAbsolute(spec.command)
      ? fs.existsSync(spec.command)
      : Boolean(await findExecutableInPathAsync(spec.command));
    if (exists) {
      return {
        presetId: preset.presetId,
        status: 'installed',
        resolvedPath: spec.displayLabel,
        detail: '本机已安装',
      };
    }
  } else if (preset.presetId === 'deepseek') {
    const spec = resolveDshLaunchSpec();
    const target = spec.prefixArgs[0] || spec.command;
    const exists = path.isAbsolute(target)
      ? fs.existsSync(target)
      : Boolean(await findExecutableInPathAsync(target));
    if (exists) {
      const fromNpx = target.includes('_npx');
      return {
        presetId: preset.presetId,
        status: 'installed',
        resolvedPath: spec.displayLabel,
        detail: fromNpx ? '本机已安装 (npx 缓存)' : '本机已安装',
      };
    }
  } else {
    const binCandidates = [
      preset.defaultBinary,
      ...(preset.fallbackBinaries ?? []),
      ...(preset.acpAdapterBinary ? [preset.acpAdapterBinary] : []),
    ].filter(Boolean);

    for (const bin of binCandidates) {
      const found = await findExecutableInPathAsync(bin);
      if (found) {
        return {
          presetId: preset.presetId,
          status: 'installed',
          resolvedPath: found,
          detail: '本机已安装',
        };
      }
    }
  }

  return { presetId: preset.presetId, status: 'not_found' };
}

export async function scanLocalCliCatalog(
  store: AppStore
): Promise<Record<string, CatalogLocalDetection>> {
  const presets = Object.values(CLI_PROVIDER_CATALOG).filter(
    (p) => p.presetId !== 'custom-acp'
  );
  const results = await Promise.all(presets.map((p) => detectPresetOnMachine(p, store)));
  const map: Record<string, CatalogLocalDetection> = {};
  for (const r of results) {
    map[r.presetId] = r;
  }
  return map;
}

export function launchInteractiveTerminalCommand(
  title: string,
  commandLine: string,
  envExtra?: Record<string, string>
): void {
  if (process.platform === 'win32') {
    const envLines = Object.entries(envExtra ?? {}).map(
      ([k, v]) => `set "${k}=${v.replace(/%/g, '%%')}"`
    );
    const safeFile = `pi-desk-cli-${Date.now()}.cmd`;
    const scriptPath = path.join(os.tmpdir(), safeFile);
    const scriptContent = [
      '@echo off',
      'chcp 65001 >nul',
      `title ${title}`,
      ...envLines,
      `echo [Pi Desk] ${title}`,
      'echo.',
      commandLine,
      'echo.',
      'echo [Pi Desk] 操作已结束，按任意键关闭此窗口，返回应用后将自动刷新状态...',
      'pause >nul',
      '',
    ].join('\r\n');
    fs.writeFileSync(scriptPath, scriptContent, 'utf-8');

    const child = spawn('cmd.exe', ['/d', '/c', `start "${title}" "${scriptPath}"`], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
      windowsVerbatimArguments: true,
    });
    child.unref();
    return;
  }

  if (process.platform === 'darwin') {
    const escaped = commandLine.replace(/"/g, '\\"');
    const child = spawn(
      'osascript',
      ['-e', `tell application "Terminal" to do script "${escaped}"`],
      { detached: true, stdio: 'ignore' }
    );
    child.unref();
    return;
  }

  const child = spawn(
    'x-terminal-emulator',
    ['-e', 'bash', '-lc', `${commandLine}; read -p "Press enter..."`],
    { detached: true, stdio: 'ignore' }
  );
  child.unref();
}

interface ActiveLoginSession {
  engine: string;
  proc: ChildProcessWithoutNullStreams;
  output: string;
  authUrl?: string;
  openedBrowser: boolean;
  cancelled: boolean;
}

const activeLoginSessions = new Map<string, ActiveLoginSession>();

export function cancelCliLoginSession(
  engineId: string,
  emit?: (payload: CliLoginEventPayload) => void
): boolean {
  const existing = activeLoginSessions.get(engineId);
  if (!existing) return false;
  existing.cancelled = true;
  activeLoginSessions.delete(engineId);
  try {
    existing.proc.kill();
  } catch {
    // ignore
  }
  emit?.({
    engine: engineId,
    state: 'cancelled',
    authUrl: existing.authUrl,
    output: existing.output,
  });
  return true;
}

export function submitCliLoginCode(
  engineId: string,
  code: string,
  emit: (payload: CliLoginEventPayload) => void
): { ok: boolean; error?: string } {
  const session = activeLoginSessions.get(engineId);
  const trimmed = String(code || '').trim();
  if (!trimmed) {
    return { ok: false, error: '请先粘贴浏览器返回的授权代码' };
  }
  if (!session || session.proc.exitCode !== null || !session.proc.stdin.writable) {
    return {
      ok: false,
      error: '当前登录会话已过期或已关闭，请重新点击「登录账号」获取新的授权页面与代码',
    };
  }
  emit({
    engine: engineId,
    state: 'verifying',
    authUrl: session.authUrl,
    output: `${session.output}\n正在提交授权代码并完成验证…`,
  });
  session.proc.stdin.write(`${trimmed}\n`, 'utf-8');
  return { ok: true };
}

function stripAnsiCodes(text: string): string {
  return text.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, '');
}

function extractCliLoginUrl(text: string): string | undefined {
  const clean = stripAnsiCodes(text);
  const match = clean.match(/https?:\/\/[^\s"'<>()[\]]+/i);
  if (!match) return undefined;
  return match[0].replace(/[.,;:!?]+$/, '');
}

function spawnHeadlessCliLogin(opts: {
  engineId: string;
  displayName: string;
  command: string;
  args: string[];
  shell?: boolean;
  envExtra?: Record<string, string>;
  needsCodeInput: boolean;
  cliAutoOpensBrowser: boolean;
  store: AppStore;
  emitLoginEvent?: (payload: CliLoginEventPayload) => void;
  verifyLogin?: () => Promise<boolean>;
}): { started: boolean; mode: 'in-app'; needsCodeInput: boolean } {
  const {
    engineId,
    displayName,
    command,
    args,
    shell: useShell,
    envExtra,
    needsCodeInput,
    cliAutoOpensBrowser,
    store,
    emitLoginEvent,
    verifyLogin,
  } = opts;

  cancelCliLoginSession(engineId);
  const proc = spawn(command, args, {
    shell: useShell,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...(envExtra ?? {}) },
  });

  const session: ActiveLoginSession = {
    engine: engineId,
    proc,
    output: '',
    openedBrowser: false,
    cancelled: false,
  };
  activeLoginSessions.set(engineId, session);

  emitLoginEvent?.({
    engine: engineId,
    state: 'starting',
    needsCodeInput,
    output: `正在打开浏览器启动 ${displayName} 授权登录…`,
  });

  const handleChunk = (chunk: Buffer) => {
    const text = stripAnsiCodes(chunk.toString('utf-8'));
    session.output += text;
    const foundUrl = extractCliLoginUrl(session.output);
    if (foundUrl && !session.authUrl) {
      session.authUrl = foundUrl;
    }
    const shouldOpenBrowser =
      Boolean(session.authUrl) &&
      !session.openedBrowser &&
      (!cliAutoOpensBrowser ||
        /(could not open|failed to open|open this url|open in your browser|visit\s+http)/i.test(
          session.output
        ));
    if (shouldOpenBrowser && session.authUrl) {
      session.openedBrowser = true;
      void shell.openExternal(session.authUrl).catch(() => {});
    }
    emitLoginEvent?.({
      engine: engineId,
      state: 'waiting_input',
      authUrl: session.authUrl,
      needsCodeInput,
      output: session.output.trim(),
    });
  };

  proc.stdout.on('data', handleChunk);
  proc.stderr.on('data', handleChunk);

  proc.on('error', (err) => {
    if (activeLoginSessions.get(engineId) === session) {
      activeLoginSessions.delete(engineId);
    }
    if (!session.cancelled) {
      emitLoginEvent?.({
        engine: engineId,
        state: 'error',
        authUrl: session.authUrl,
        needsCodeInput,
        output: session.output.trim(),
        error: err.message,
      });
    }
  });

  proc.on('close', async (code) => {
    if (activeLoginSessions.get(engineId) !== session || session.cancelled) return;
    const verified = code === 0 && (!verifyLogin || await verifyLogin().catch(() => false));
    if (activeLoginSessions.get(engineId) !== session || session.cancelled) return;
    activeLoginSessions.delete(engineId);
    if (verified) {
      const curVerified = store.getSettings().cliAuthVerifiedAt ?? {};
      store.updateSettings({
        cliAuthVerifiedAt: { ...curVerified, [engineId]: Date.now() },
      });
      emitLoginEvent?.({
        engine: engineId,
        state: 'success',
        authUrl: session.authUrl,
        needsCodeInput,
        output: session.output.trim() || `${displayName} 账号登录认证成功！`,
      });
    } else {
      const error = code === 0 ? '授权流程已结束，Codex CLI 仍未确认登录。请重新登录后再试。' : session.output
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .at(-1) || `登录进程退出 (code=${code ?? 'null'})`;
      emitLoginEvent?.({
        engine: engineId,
        state: 'error',
        authUrl: session.authUrl,
        needsCodeInput,
        output: session.output.trim(),
        error,
      });
    }
  });

  return { started: true, mode: 'in-app', needsCodeInput };
}

export function launchCliEngineLogin(
  engineId: string,
  store: AppStore,
  emitLoginEvent?: (payload: CliLoginEventPayload) => void
): { started: boolean; mode: 'in-app' | 'terminal'; needsCodeInput?: boolean } {
  const provider = findProviderConfig(store, engineId);
  const preset = CLI_PROVIDER_CATALOG[provider.presetId] ?? CLI_PROVIDER_CATALOG['custom-acp'];
  const settings = store.getSettings();

  // Antigravity (`agy acp --login`): headless spawn, Electron opens browser, user pastes code in-app
  if (provider.presetId === 'agy') {
    const spec = resolveAgyLaunchSpec(provider.binaryPath || settings.agyBinaryPath);
    return spawnHeadlessCliLogin({
      engineId,
      displayName: provider.displayName || 'Google Antigravity',
      command: spec.command,
      args: [...spec.prefixArgs, 'acp', '--login'],
      shell: spec.shell,
      envExtra: spec.envExtra,
      needsCodeInput: true,
      cliAutoOpensBrowser: false,
      store,
      emitLoginEvent,
    });
  }

  // Codex (`codex login`): headless spawn (no cmd popup), Codex natively opens browser & listens on local OAuth callback
  if (provider.protocol === 'codex-app-server') {
    const spec = resolveCodexLaunchSpec(provider.binaryPath || settings.codexBinaryPath);
    return spawnHeadlessCliLogin({
      engineId,
      displayName: provider.displayName || 'Codex',
      command: spec.command,
      args: [...spec.prefixArgs, 'login'],
      shell: spec.shell,
      envExtra: spec.envExtra,
      needsCodeInput: false,
      cliAutoOpensBrowser: true,
      store,
      emitLoginEvent,
      verifyLogin: async () => (await checkCodexAuthStatusAsync(spec, true)).loggedIn,
    });
  }

  // DeepSeek (`dsh web`): headless spawn, captures local web settings URL and opens browser directly
  if (provider.presetId === 'deepseek') {
    const spec = resolveDshLaunchSpec(provider.binaryPath);
    return spawnHeadlessCliLogin({
      engineId,
      displayName: provider.displayName || 'DeepSeek',
      command: spec.command,
      args: [...spec.prefixArgs, 'web'],
      shell: spec.shell,
      envExtra: spec.envExtra,
      needsCodeInput: false,
      cliAutoOpensBrowser: false,
      store,
      emitLoginEvent,
    });
  }

  // Claude / Cursor / other CLIs: parse login command and run headlessly without popping up a terminal window
  const loginCmd = (preset.loginCommand || '').trim();
  const customBin = (provider.binaryPath || '').trim();
  if (!loginCmd && !customBin) {
    throw new Error('该自定义 ACP 提供方未配置登录命令，请直接点击「测试连接」验证');
  }
  const parts = loginCmd ? loginCmd.split(/\s+/).filter(Boolean) : [customBin];
  const rawBin = customBin || parts[0];
  const loginArgs = customBin && loginCmd ? parts.slice(1) : parts.slice(1);
  const resolvedBin = findExecutableInPath(rawBin) ?? rawBin;
  const isWin = process.platform === 'win32';
  const cliAutoOpensBrowser = provider.presetId === 'claude';

  return spawnHeadlessCliLogin({
    engineId,
    displayName: provider.displayName || preset.defaultName,
    command: resolvedBin,
    args: loginArgs,
    shell: isWin && /\.(cmd|bat|ps1)$/i.test(resolvedBin),
    needsCodeInput: false,
    cliAutoOpensBrowser,
    store,
    emitLoginEvent,
  });
}

export function saveCliEngineApiKey(
  engineId: string,
  apiKey: string,
  store: AppStore
): { ok: boolean } {
  const trimmed = String(apiKey || '').trim();
  const providers = getConfiguredProviders(store).map((p) =>
    p.id === engineId ? { ...p, apiKey: trimmed || undefined } : p
  );
  const verified = { ...(store.getSettings().cliAuthVerifiedAt ?? {}) };
  if (trimmed) {
    verified[engineId] = Date.now();
  } else {
    delete verified[engineId];
  }
  store.updateSettings({ cliProviders: providers, cliAuthVerifiedAt: verified });
  return { ok: true };
}

export async function logoutCliEngine(
  engineId: string,
  store: AppStore
): Promise<{ ok: boolean; message?: string }> {
  cancelCliLoginSession(engineId);
  const provider = findProviderConfig(store, engineId);
  const settings = store.getSettings();

  if (provider.protocol === 'codex-app-server') {
    const spec = resolveCodexLaunchSpec(provider.binaryPath || settings.codexBinaryPath);
    const result = await runQuickCommandAsync(spec, ['logout'], 4000);
    if (!result.ok) return { ok: false, message: 'Codex CLI 未确认退出，请检查 CLI 后重试。' };
  }

  // Clear saved API key & verified timestamp
  const providers = getConfiguredProviders(store).map((p) =>
    p.id === engineId ? { ...p, apiKey: undefined } : p
  );
  const verified = { ...(settings.cliAuthVerifiedAt ?? {}) };
  delete verified[engineId];
  store.updateSettings({ cliProviders: providers, cliAuthVerifiedAt: verified });

  // Provider-specific native CLI logout (async so Electron main never freezes)
  if (provider.protocol === 'codex-app-server') {
    return { ok: true, message: '已退出 Codex 账户登录' };
  }

  if (provider.presetId === 'agy') {
    // Best-effort ACP logout via `agy acp` (advertises auth.logout capability)
    const spec = resolveAgyLaunchSpec(provider.binaryPath || settings.agyBinaryPath);
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          proc.kill();
        } catch {
          // ignore
        }
        resolve();
      };
      const proc = spawn(spec.command, [...spec.prefixArgs, 'acp'], {
        shell: spec.shell,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
        env: { ...process.env, ...(spec.envExtra ?? {}) },
      });
      const timer = setTimeout(done, 4000);
      let buf = '';
      proc.stdout.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf-8');
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const l of lines) {
          try {
            const msg = JSON.parse(l.trim());
            if (msg.id === 1) {
              proc.stdin.write(
                `${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'logout', params: {} })}\n`
              );
            } else if (msg.id === 2) {
              done();
              return;
            }
          } catch {
            // ignore
          }
        }
      });
      proc.on('error', done);
      proc.on('exit', done);
      try {
        proc.stdin.write(
          `${JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'pi-desk', version: '0.1.0' } },
          })}\n`
        );
      } catch {
        done();
      }
    });
    return { ok: true, message: '已退出 Antigravity 账户登录' };
  }

  const preset = CLI_PROVIDER_CATALOG[provider.presetId];
  if (preset?.logoutCommand && preset.defaultBinary) {
    const found = await findExecutableInPathAsync(preset.defaultBinary);
    if (found) {
      await runQuickCommandAsync(
        {
          command: found,
          prefixArgs: [],
          shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(found),
          displayLabel: found,
        },
        preset.logoutCommand.split(/\s+/),
        4000
      );
    }
  }

  return { ok: true, message: `已退出 ${provider.displayName} 登录状态` };
}

export function launchCliEngineInstall(engineId: string, store: AppStore): { started: boolean } {
  const provider = findProviderConfig(store, engineId);
  const preset = CLI_PROVIDER_CATALOG[provider.presetId] ?? CLI_PROVIDER_CATALOG['custom-acp'];
  if (!preset.installCommand) {
    throw new Error('该提供方为自定义本地命令，无需自动安装');
  }
  const cmd =
    process.platform === 'win32' && preset.installCommand.startsWith('irm ')
      ? `powershell -NoProfile -ExecutionPolicy Bypass -Command "${preset.installCommand}"`
      : preset.installCommand;
  launchInteractiveTerminalCommand(`Install ${provider.displayName}`, cmd);
  return { started: true };
}

// --- Shared Pi-compatible JSONL Session Persistence ---

export function readLocalSessionMessages(sessionFile: string): any[] {
  if (!sessionFile || !fs.existsSync(sessionFile)) return [];
  try {
    const rawLines = fs
      .readFileSync(sessionFile, 'utf-8')
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0);
    const messages: any[] = [];
    for (const line of rawLines) {
      try {
        const entry = JSON.parse(line);
        if (entry?.type === 'message' && entry.message) {
          messages.push(entry.message);
        } else if (entry?.type === 'compaction' && typeof entry.summary === 'string') {
          messages.push({
            role: 'compactionSummary',
            summary: entry.summary,
            timestamp: entry.timestamp ? Date.parse(entry.timestamp) || Date.now() : Date.now(),
          });
        }
      } catch {
        // ignore malformed line
      }
    }
    return messages;
  } catch {
    return [];
  }
}

export function appendLocalSessionMessage(
  sessionFile: string,
  cwd: string,
  message: Record<string, any>
): void {
  try {
    fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
    const lines: string[] = [];
    let parentId: string | null = null;

    if (!fs.existsSync(sessionFile)) {
      lines.push(
        JSON.stringify({
          type: 'session',
          version: 3,
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          cwd,
        })
      );
    } else {
      const existing = fs
        .readFileSync(sessionFile, 'utf-8')
        .split(/\r?\n/)
        .filter((l) => l.trim().length > 0);
      for (let i = existing.length - 1; i >= 0; i--) {
        try {
          const parsed = JSON.parse(existing[i]);
          if (parsed && typeof parsed.id === 'string') {
            parentId = parsed.id;
            break;
          }
        } catch {
          // ignore
        }
      }
    }

    const entry = {
      type: 'message',
      id: crypto.randomBytes(6).toString('hex'),
      ...(parentId ? { parentId } : {}),
      timestamp: new Date().toISOString(),
      message,
    };
    lines.push(JSON.stringify(entry));
    fs.appendFileSync(sessionFile, `${lines.join('\n')}\n`, 'utf-8');
  } catch {
    // ignore persistence errors
  }
}
