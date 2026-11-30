import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { AppStore } from './store';
import type { InstalledPlugin, PluginEnvField, PluginInfo, PluginMcpServerSpec, SavePluginEnvResult } from './types';
import { pluginLibrary } from './plugin-catalog';
import { copyPackageFolder, isPackageSegment, packageEntry } from './package-files';
import { formatSkillMarkdown, parseSkillMarkdown } from './skills-manager';
import { downloadGitHubPackage } from './github-packages';

const MANIFEST = 'sigma-plugin.json';
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function getPiAgentDir(): string {
  return process.env.PI_CODING_AGENT_DIR?.trim() || path.join(os.homedir(), '.pi', 'agent');
}

function readMcpConfig(configPath: string): { mcpServers: Record<string, unknown>; [key: string]: unknown } {
  let doc: { mcpServers?: Record<string, unknown>; [key: string]: unknown };
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Invalid MCP configuration');
    }
    doc = parsed;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { mcpServers: {} };
    throw error;
  }
  if (doc.mcpServers === undefined) return { ...doc, mcpServers: {} };
  if (!doc.mcpServers || typeof doc.mcpServers !== 'object' || Array.isArray(doc.mcpServers)) {
    throw new Error('Invalid MCP server list');
  }
  return { ...doc, mcpServers: doc.mcpServers };
}

function expectedMcpEntry(plugin: InstalledPlugin, spec: PluginMcpServerSpec): Record<string, unknown> | undefined {
  if (spec.transport === 'http' && spec.url) {
    return {
      url: spec.url,
      ...(spec.oauth && (spec.oauth.clientName || spec.oauth.scope) ? {
        oauth: {
          ...(spec.oauth.clientName ? { clientName: spec.oauth.clientName } : {}),
          ...(spec.oauth.scope ? { scope: spec.oauth.scope } : {}),
        },
      } : {}),
    };
  }
  if (!spec.command) throw new Error('Invalid MCP server command');
  const env = { ...spec.env, ...plugin.envValues };
  // Don't launch stdio MCP with missing required credentials.
  if (plugin.envFields?.some((field) => field.required && !env[field.key]?.trim())) return undefined;
  return { command: spec.command, args: spec.args ?? [], ...(Object.keys(env).length ? { env } : {}) };
}

function manifestText(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new Error(`插件清单中的「${label}」缺失或过长`);
  }
  return value.trim();
}

function optionalText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function resourcePaths(value: unknown, key: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 40 || value.some((item) => typeof item !== 'string')) {
    throw new Error(`插件清单中的 ${key} 必须是相对路径列表，最多 40 项`);
  }
  return [...new Set(value)];
}

function parseMcpServerSpec(raw: unknown): PluginMcpServerSpec | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const serverKey = optionalText(obj.serverKey, 64);
  if (!serverKey) return undefined;
  const transport = obj.transport === 'http' ? 'http' : 'stdio';
  if (transport === 'http') {
    const url = optionalText(obj.url, 512);
    if (!url) return undefined;
    let oauth: PluginMcpServerSpec['oauth'];
    if (obj.oauth && typeof obj.oauth === 'object' && !Array.isArray(obj.oauth)) {
      const oauthObj = obj.oauth as Record<string, unknown>;
      const clientName = optionalText(oauthObj.clientName, 128);
      const scope = optionalText(oauthObj.scope, 256);
      if (clientName || scope) {
        oauth = { ...(clientName ? { clientName } : {}), ...(scope ? { scope } : {}) };
      }
    }
    return { serverKey, transport: 'http', url, ...(oauth ? { oauth } : {}) };
  }
  const command = optionalText(obj.command, 256);
  if (!command) return undefined;
  const args = Array.isArray(obj.args)
    ? obj.args.filter((item): item is string => typeof item === 'string')
    : [];
  const env =
    obj.env && typeof obj.env === 'object' && !Array.isArray(obj.env)
      ? Object.fromEntries(
          Object.entries(obj.env as Record<string, unknown>)
            .filter(([, v]) => typeof v === 'string')
            .map(([k, v]) => [k, String(v)])
        )
      : undefined;
  return { serverKey, transport: 'stdio', command, args, env };
}

function parseEnvFields(raw: unknown): PluginEnvField[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const fields: PluginEnvField[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const key = optionalText(obj.key, 80);
    const label = optionalText(obj.label, 80);
    if (!key || !label) continue;
    fields.push({
      key,
      label,
      placeholder: optionalText(obj.placeholder, 200),
      secret: obj.secret === true,
      required: obj.required === true,
    });
  }
  return fields.length ? fields : undefined;
}

export class PluginsManager {
  private readonly dir: string;

  constructor(private readonly store: AppStore) {
    this.dir = path.join(store.getBaseDir(), 'plugins');
    fs.mkdirSync(this.dir, { recursive: true });
  }

  public listCatalog() {
    return pluginLibrary.map((plugin) => plugin.info);
  }

  public installFromLibrary(id: string): InstalledPlugin {
    const entry = pluginLibrary.find((plugin) => plugin.info.id === id);
    if (!entry) throw new Error('该插件已从插件库下架');
    const installed = this.install('library', (root) => {
      const { skills, ...info } = entry.info;
      const skillPaths = skills.map((skill, index) => {
        const relative = `skills/${skill.name}`;
        this.writeSkill(
          root,
          relative,
          skill.name,
          skill.description,
          entry.instructions[index] ?? skill.description
        );
        return relative;
      });
      if (entry.extensionCode && info.extensions[0]) {
        const extensionPath = path.join(root, info.extensions[0]);
        fs.mkdirSync(path.dirname(extensionPath), { recursive: true });
        fs.writeFileSync(extensionPath, entry.extensionCode, 'utf8');
      }
      this.writeManifest(root, info, skillPaths);
    });
    this.syncPluginMcp(installed, installed.enabled);
    return installed;
  }

  public create(input: {
    name: string;
    description: string;
    skillName: string;
    instructions: string;
  }): InstalledPlugin {
    const name = manifestText(input?.name, '名称', 80);
    const description = manifestText(input?.description, '说明', 400);
    const skillName = manifestText(input?.skillName, '技能标识', 64);
    const instructions = manifestText(input?.instructions, '技能指令', 80_000);
    if (!SKILL_NAME.test(skillName) || !isPackageSegment(skillName)) {
      throw new Error('技能标识只支持小写字母、数字和单个连字符');
    }
    return this.install('custom', (root) => {
      const relative = `skills/${skillName}`;
      this.writeSkill(root, relative, skillName, description, instructions);
      this.writeManifest(
        root,
        {
          id: `custom-${crypto.randomBytes(6).toString('hex')}`,
          name,
          description,
          version: '1.0.0',
          category: '自定义',
          extensions: [],
        },
        [relative]
      );
    });
  }

  public importFolder(sourcePath: string): InstalledPlugin {
    return this.install('folder', (root) => copyPackageFolder(path.resolve(sourcePath), root));
  }

  public async importGitHub(url: string): Promise<InstalledPlugin> {
    const temporary = fs.mkdtempSync(path.join(this.dir, '.download-'));
    try {
      await downloadGitHubPackage(url, temporary);
      return this.install('github', (root) => copyPackageFolder(temporary, root), url.trim());
    } finally {
      fs.rmSync(temporary, { recursive: true, force: true });
    }
  }

  public toggle(id: string, enabled: boolean): InstalledPlugin {
    const current = this.find(id);
    if (enabled) this.readManifest(current.path);
    const updated = { ...current, enabled };
    this.store.savePlugins(
      this.store.getPlugins().map((plugin) => (plugin.id === id ? updated : plugin))
    );
    this.syncPluginMcp(updated, enabled);
    return updated;
  }

  public saveEnv(id: string, envValues: Record<string, string>): SavePluginEnvResult {
    const current = this.find(id);
    const cleaned: Record<string, string> = {};
    for (const [k, v] of Object.entries(envValues ?? {})) {
      const key = k.trim();
      const val = String(v ?? '').trim();
      if (key && val) cleaned[key] = val;
    }
    const updated: InstalledPlugin = { ...current, envValues: cleaned };
    this.store.savePlugins(
      this.store.getPlugins().map((plugin) => (plugin.id === id ? updated : plugin))
    );
    const mcpSync = !updated.mcpServer ? 'not-applicable'
      : !updated.enabled ? 'disabled'
      : this.syncPluginMcp(updated, true);
    return { plugin: updated, mcpSync };
  }

  public getEnvMcpStatus(id: string): SavePluginEnvResult['mcpSync'] {
    const plugin = this.find(id);
    const spec = plugin.mcpServer;
    if (!spec?.serverKey) return 'not-applicable';
    if (!plugin.enabled) return 'disabled';
    try {
      const entry = expectedMcpEntry(plugin, spec);
      const { mcpServers } = readMcpConfig(path.join(getPiAgentDir(), 'mcp.json'));
      if (!isDeepStrictEqual(entry, mcpServers[spec.serverKey])) return 'failed';
      return entry ? 'synced' : 'missing-required';
    } catch {
      return 'failed';
    }
  }

  public remove(id: string): void {
    const current = this.find(id);
    this.store.savePlugins(this.store.getPlugins().filter((plugin) => plugin.id !== id));
    this.syncPluginMcp(current, false);
    try {
      fs.rmSync(current.path, { recursive: true, force: true });
    } catch (error) {
      console.warn('[plugins] could not remove inactive plugin files', error);
    }
  }

  public reconcileAllMcpEntries(): void {
    for (const plugin of this.store.getPlugins()) {
      if (plugin.mcpServer?.serverKey) {
        this.syncPluginMcp(plugin, plugin.enabled);
      }
    }
  }

  public getFolder(id: string): string {
    return this.find(id).path;
  }

  /** Checks ~/.pi/agent/mcp-auth.json for OAuth tokens saved by `pi mcp login <server>`. */
  public getMcpAuthStatusMap(): Record<string, boolean> {
    const result: Record<string, boolean> = {};
    const authPath = path.join(getPiAgentDir(), 'mcp-auth.json');
    let states: Record<string, { tokens?: Record<string, unknown> }> = {};
    if (fs.existsSync(authPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(authPath, 'utf-8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          states = parsed;
        }
      } catch {
        states = {};
      }
    }

    const normalizeNs = (name: string) =>
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');

    const hasValidToken = (entry: (typeof states)[string] | undefined): boolean => {
      const tokens = entry?.tokens;
      if (!tokens || typeof tokens !== 'object') return false;
      const access = tokens.access_token ?? tokens.accessToken;
      const refresh = tokens.refresh_token ?? tokens.refreshToken;
      return (
        (typeof access === 'string' && access.trim().length > 0) ||
        (typeof refresh === 'string' && refresh.trim().length > 0)
      );
    };

    for (const plugin of this.store.getPlugins()) {
      const spec = plugin.mcpServer;
      if (!spec || spec.transport !== 'http' || !spec.serverKey || !spec.url) continue;
      let normUrl = spec.url;
      try {
        normUrl = String(new URL(spec.url));
      } catch {
        // keep raw url
      }
      const ns = normalizeNs(spec.serverKey);
      // Pi keys credentials by tool namespace and URL. Older Pi versions also used URL alone.
      const currentKey = `mcp__${spec.serverKey.replace(/-/g, '_')}|${normUrl}`;
      const legacyEntry = Object.entries(states).find(([key]) => {
        const separator = key.indexOf('|');
        return separator > 0 &&
          normalizeNs(key.slice(0, separator)) === ns &&
          key.slice(separator + 1) === normUrl;
      })?.[1];
      result[spec.serverKey] = hasValidToken(states[currentKey] ?? states[normUrl] ?? legacyEntry);
    }

    return result;
  }

  /** Syncs a plugin's declared MCP server into ~/.pi/agent/mcp.json without disturbing user entries. */
  private syncPluginMcp(
    plugin: InstalledPlugin,
    active: boolean
  ): Exclude<SavePluginEnvResult['mcpSync'], 'disabled'> {
    const spec = plugin.mcpServer;
    if (!spec?.serverKey) return 'not-applicable';
    try {
      const dir = getPiAgentDir();
      const mcpPath = path.join(dir, 'mcp.json');
      const doc = readMcpConfig(mcpPath);
      const entry = active ? expectedMcpEntry(plugin, spec) : undefined;
      if (entry) doc.mcpServers[spec.serverKey] = entry;
      else delete doc.mcpServers[spec.serverKey];

      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(mcpPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf-8');
      return active && !entry ? 'missing-required' : 'synced';
    } catch (error) {
      // JSON parse failures can include credential material in the error message.
      const code = (error as NodeJS.ErrnoException).code ?? 'invalid-config';
      console.warn('[plugins] failed to sync mcp.json for plugin', plugin.id, code);
      return 'failed';
    }
  }

  private find(id: string): InstalledPlugin {
    const plugin = this.store.getPlugins().find((item) => item.id === id);
    if (!plugin || path.dirname(plugin.path) !== this.dir) throw new Error('找不到已安装的插件');
    return plugin;
  }

  private install(
    source: InstalledPlugin['source'],
    populate: (root: string) => void,
    sourceUrl?: string
  ): InstalledPlugin {
    const root = fs.mkdtempSync(path.join(this.dir, 'package-'));
    try {
      populate(root);
      const { info, skills } = this.readManifest(root);
      if (source !== 'library' && pluginLibrary.some((plugin) => plugin.info.id === info.id)) {
        throw new Error('该标识已由内置插件库使用，请为外部插件选择其他标识');
      }
      if (this.store.getPlugins().some((item) => item.id === info.id)) {
        throw new Error(`「${info.name}」已安装`);
      }
      const installed: InstalledPlugin = {
        ...info,
        path: root,
        skills,
        source,
        sourceUrl,
        enabled: source === 'library' || source === 'custom',
      };
      this.store.savePlugins([installed, ...this.store.getPlugins()]);
      return installed;
    } catch (error) {
      fs.rmSync(root, { recursive: true, force: true });
      throw error;
    }
  }

  private readManifest(root: string) {
    let manifest: Record<string, unknown>;
    try {
      manifest = JSON.parse(
        fs.readFileSync(packageEntry(root, MANIFEST), 'utf8').replace(/^\uFEFF/, '')
      );
      if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
        throw new Error('无效格式');
      }
    } catch {
      throw new Error('无法读取插件清单，请选择含有效 sigma-plugin.json 的目录');
    }
    const id = manifestText(manifest.id, '标识', 64);
    if (!SKILL_NAME.test(id)) throw new Error('插件标识只支持小写字母、数字和单个连字符');
    const extensions = resourcePaths(manifest.extensions, 'extensions');
    const skillPaths = resourcePaths(manifest.skills, 'skills');
    const mcpServer = parseMcpServerSpec(manifest.mcpServer);
    if (!extensions.length && !skillPaths.length && !mcpServer) {
      throw new Error('插件需要包含至少一项技能、MCP 服务或 Pi 扩展');
    }
    for (const relative of extensions) {
      if (
        !/\.(?:[cm]?js|[cm]?ts)$/i.test(relative) ||
        !fs.statSync(packageEntry(root, relative)).isFile()
      ) {
        throw new Error(`Pi 扩展需要单独的 JavaScript 或 TypeScript 入口文件：${relative}`);
      }
    }
    const info: PluginInfo = {
      id,
      extensions,
      name: manifestText(manifest.name, '名称', 80),
      description: manifestText(manifest.description, '说明', 400),
      version: manifestText(manifest.version, '版本', 40),
      category:
        typeof manifest.category === 'string' && manifest.category.trim()
          ? manifest.category.trim().slice(0, 32)
          : '其他',
      vendor: optionalText(manifest.vendor, 48),
      docsUrl: optionalText(manifest.docsUrl, 512),
      authHint: optionalText(manifest.authHint, 200),
      mcpServer,
      envFields: parseEnvFields(manifest.envFields),
    };
    const names = new Set<string>();
    const skills = skillPaths.map((relative) => {
      const fullPath = packageEntry(root, `${relative}/SKILL.md`);
      const { name, description, disableModelInvocation } = parseSkillMarkdown(
        fs.readFileSync(fullPath, 'utf8'),
        ''
      );
      if (
        !SKILL_NAME.test(name) ||
        name.length > 64 ||
        !description ||
        path.basename(path.dirname(fullPath)) !== name ||
        names.has(name)
      ) {
        throw new Error(`技能需要唯一标识、描述，且标识须与目录同名：${relative}`);
      }
      names.add(name);
      return {
        id: `plugin:${id}:${name}`,
        name,
        description,
        path: path.dirname(fullPath),
        origin: 'managed' as const,
        enabled: true,
        disableModelInvocation,
        updatedAt: fs.statSync(fullPath).mtimeMs,
      };
    });
    return { info, skills };
  }

  private writeManifest(root: string, info: PluginInfo, skills: string[]): void {
    fs.writeFileSync(
      path.join(root, MANIFEST),
      `${JSON.stringify({ ...info, skills }, null, 2)}\n`,
      'utf8'
    );
  }

  private writeSkill(
    root: string,
    relative: string,
    name: string,
    description: string,
    body: string
  ): void {
    const folder = path.join(root, relative);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(
      path.join(folder, 'SKILL.md'),
      formatSkillMarkdown({ name, description, body }),
      'utf8'
    );
  }
}
