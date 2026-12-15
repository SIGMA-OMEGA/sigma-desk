import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { app } from 'electron';
import { STANDALONE_CONVERSATIONS_PROJECT_ID } from './types';
import type {
  AgentEngine,
  AppSettings,
  AppStoreData,
  AutomationItem,
  CliProviderConfig,
  InstalledPlugin,
  ManagedRule,
  ManagedSkill,
  PermissionMode,
  ProjectItem,
  ThreadItem,
} from './types';

export const DEFAULT_CLI_PROVIDERS: CliProviderConfig[] = [
  {
    id: 'codex',
    presetId: 'codex',
    displayName: 'Codex',
    enabled: true,
    protocol: 'codex-app-server',
    binaryPath: '',
    args: ['app-server'],
    builtIn: false,
  },
  {
    id: 'claude',
    presetId: 'claude',
    displayName: 'Claude',
    enabled: false,
    protocol: 'acp',
    binaryPath: '',
    args: [],
    builtIn: false,
  },
  {
    id: 'agy',
    presetId: 'agy',
    displayName: 'Antigravity',
    enabled: true,
    protocol: 'acp',
    binaryPath: '',
    args: ['acp'],
    builtIn: false,
  },
  {
    id: 'pi',
    presetId: 'pi',
    displayName: 'Pi',
    enabled: true,
    protocol: 'pi-rpc',
    binaryPath: '',
    args: ['--mode', 'rpc'],
    builtIn: true,
  },
];

const DEFAULT_SETTINGS: AppSettings = {
  piBinaryPath: '',
  autoDiscoverLocalModels: true,
  localModelPorts: [],
  codexBinaryPath: '',
  agyBinaryPath: '',
  defaultEngine: 'pi',
  cliProviders: DEFAULT_CLI_PROVIDERS,
  defaultPermissionMode: 'full',
  queuedMessageMode: 'steer',
  sendMessageShortcut: 'enter',
  voice: {
    sttEngine: 'local-paraformer',
    localParaformerDefaultApplied: true,
  },
  appendSystemPrompt: '',
  autoCompaction: true,
  enhancedCompaction: false,
  autoRetry: true,
  agentTeamEnabled: false,
  agentTeamAllowDynamicModels: true,
  agentTeamRoleModels: {},
  disableContextFiles: false,
  disableMcp: false,
  disableExtensions: false,
  userDisplayName: 'Workspace',
  userInitials: 'Σ',
  usageDisplayCurrency: 'CNY',
  usdToCnyRate: 7.25,
};

export class AppStore {
  private readonly baseDir: string;
  private readonly storePath: string;
  private readonly sessionsDir: string;
  private readonly skillsDir: string;
  private readonly standaloneWorkspaceDir: string;
  private data: AppStoreData;
  private memoryPromptProvider?: (projectId?: string) => { text: string; signature: string };

  constructor() {
    this.baseDir = path.join(app.getPath('userData'), 'pi-desk');
    this.storePath = path.join(this.baseDir, 'store.json');
    this.sessionsDir = path.join(this.baseDir, 'sessions');
    this.skillsDir = path.join(this.baseDir, 'skills');
    this.standaloneWorkspaceDir = path.join(this.baseDir, 'conversations-workspace');

    fs.mkdirSync(this.baseDir, { recursive: true });
    fs.mkdirSync(this.sessionsDir, { recursive: true });
    fs.mkdirSync(this.skillsDir, { recursive: true });
    fs.mkdirSync(this.standaloneWorkspaceDir, { recursive: true });

    this.data = this.load();
  }

  public getBaseDir(): string {
    return this.baseDir;
  }

  public getSessionsDir(): string {
    return this.sessionsDir;
  }

  public getSkillsDir(): string {
    return this.skillsDir;
  }

  private load(): AppStoreData {
    try {
      if (fs.existsSync(this.storePath)) {
        const raw = fs.readFileSync(this.storePath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<AppStoreData>;
        const rawVoice = parsed.settings?.voice;
        const normalizedEngine: 'local-paraformer' | 'api' =
          rawVoice?.sttEngine === 'api' ? 'api' : 'local-paraformer';
        const upgradedVoice = {
          ...(rawVoice ?? {}),
          sttEngine: normalizedEngine,
          localParaformerDefaultApplied: true,
        };
        return {
          projects: Array.isArray(parsed.projects) ? parsed.projects : [],
          threads: Array.isArray(parsed.threads) ? parsed.threads : [],
          skills: Array.isArray(parsed.skills) ? parsed.skills : [],
          plugins: Array.isArray(parsed.plugins) ? parsed.plugins : [],
          rules: Array.isArray(parsed.rules) ? parsed.rules : [],
          automations: Array.isArray(parsed.automations) ? parsed.automations : [],
          settings: {
            ...DEFAULT_SETTINGS,
            ...(parsed.settings ?? {}),
            voice: upgradedVoice,
            cliProviders:
              Array.isArray(parsed.settings?.cliProviders) && parsed.settings!.cliProviders.length > 0
                ? parsed.settings!.cliProviders
                : DEFAULT_CLI_PROVIDERS.map((p) => ({
                    ...p,
                    binaryPath:
                      p.id === 'pi'
                        ? parsed.settings?.piBinaryPath || ''
                        : p.id === 'codex'
                          ? parsed.settings?.codexBinaryPath || ''
                          : p.id === 'agy'
                            ? parsed.settings?.agyBinaryPath || ''
                            : p.binaryPath || '',
                  })),
            agentTeamRoleModels: {
              ...DEFAULT_SETTINGS.agentTeamRoleModels,
              ...(parsed.settings?.agentTeamRoleModels ?? {}),
            },
          },
        };
      }
    } catch {
      // Fallback to clean store if corrupted
    }
    return {
      projects: [],
      threads: [],
      skills: [],
      plugins: [],
      rules: [],
      automations: [],
      settings: { ...DEFAULT_SETTINGS },
    };
  }

  private save(): void {
    const tmp = `${this.storePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf-8');
    fs.renameSync(tmp, this.storePath);
  }

  public getSnapshot(): AppStoreData {
    return JSON.parse(JSON.stringify(this.data)) as AppStoreData;
  }

  public getSettings(): AppSettings {
    return { ...this.data.settings };
  }

  public updateSettings(patch: Partial<AppSettings>): AppSettings {
    const previous = this.data.settings;
    this.data.settings = {
      ...previous,
      ...patch,
      agentTeamRoleModels:
        patch.agentTeamRoleModels !== undefined
          ? {
              ...(previous.agentTeamRoleModels ?? {}),
              ...patch.agentTeamRoleModels,
            }
          : { ...(previous.agentTeamRoleModels ?? {}) },
    };
    try {
      this.save();
    } catch (error) {
      this.data.settings = previous;
      throw error;
    }
    return this.getSettings();
  }

  // --- Projects ---
  public addProject(folderPath: string, customName?: string): ProjectItem {
    const normalized = path.resolve(folderPath);
    const existing = this.data.projects.find(
      (p) => p.path.toLowerCase() === normalized.toLowerCase()
    );
    if (existing) {
      if (customName?.trim()) {
        existing.name = customName.trim();
      }
      existing.updatedAt = Date.now();
      this.save();
      return { ...existing };
    }
    const now = Date.now();
    const project: ProjectItem = {
      id: `proj_${crypto.randomBytes(6).toString('hex')}`,
      name: customName?.trim() || path.basename(normalized) || normalized,
      path: normalized,
      pinned: false,
      createdAt: now,
      updatedAt: now,
      skillOverrides: {},
    };
    this.data.projects.unshift(project);
    this.save();
    return { ...project };
  }

  public updateProject(
    id: string,
    patch: Partial<Pick<ProjectItem, 'name' | 'path' | 'pinned' | 'skillOverrides' | 'gitEnabled'>>
  ): ProjectItem | null {
    const index = this.data.projects.findIndex((project) => project.id === id);
    if (index < 0) return null;
    const previous = this.data.projects[index];
    const target = { ...previous };
    if (patch.name !== undefined) target.name = patch.name;
    const projectPath = patch.path?.trim() ? path.resolve(patch.path.trim()) : target.path;
    const pathChanged = projectPath !== target.path;
    target.path = projectPath;
    if (pathChanged || patch.gitEnabled !== undefined) target.gitEnabled = !pathChanged && patch.gitEnabled === true;
    if (patch.pinned !== undefined) target.pinned = patch.pinned;
    if (patch.skillOverrides !== undefined) target.skillOverrides = patch.skillOverrides;
    target.updatedAt = Date.now();
    this.data.projects[index] = target;
    try {
      this.save();
    } catch (error) {
      this.data.projects[index] = previous;
      throw error;
    }
    return { ...target };
  }

  public removeProject(id: string): void {
    this.data.projects = this.data.projects.filter((p) => p.id !== id);
    this.data.threads = this.data.threads.filter((t) => t.projectId !== id);
    this.data.automations = this.data.automations.filter((a) => a.projectId !== id);
    this.save();
  }

  public getProject(id: string): ProjectItem | undefined {
    if (id === STANDALONE_CONVERSATIONS_PROJECT_ID) {
      fs.mkdirSync(this.standaloneWorkspaceDir, { recursive: true });
      return {
        id: STANDALONE_CONVERSATIONS_PROJECT_ID,
        name: '对话',
        path: this.standaloneWorkspaceDir,
        pinned: false,
        gitEnabled: false,
        createdAt: 0,
        updatedAt: 0,
        skillOverrides: {},
      };
    }
    return this.data.projects.find((p) => p.id === id);
  }

  // --- Threads ---
  public createThread(
    projectId: string,
    title = '新对话',
    permissionMode?: PermissionMode,
    engine?: AgentEngine,
    codeReview?: true,
  ): ThreadItem {
    const now = Date.now();
    const id = `thr_${crypto.randomBytes(6).toString('hex')}`;
    const sessionFile = path.join(this.sessionsDir, `${id}.jsonl`);
    const thread: ThreadItem = {
      id,
      projectId,
      title,
      sessionFile,
      createdAt: now,
      updatedAt: now,
      permissionMode: codeReview ? 'readonly' : permissionMode ?? this.data.settings.defaultPermissionMode,
      ...(codeReview ? { codeReview } : {}),
      engine: engine ?? this.data.settings.defaultEngine ?? 'pi',
    };
    this.data.threads.unshift(thread);
    const project = this.data.projects.find((p) => p.id === projectId);
    if (project) project.updatedAt = now;
    this.save();
    return { ...thread };
  }

  public updateThread(
    id: string,
    patch: Partial<
      Pick<
        ThreadItem,
        | 'title'
        | 'pinned'
        | 'pinnedAt'
        | 'permissionMode'
        | 'engine'
        | 'externalSessionId'
        | 'lastModelLabel'
        | 'lastThinkingLevel'
        | 'sessionFile'
      >
    >
  ): ThreadItem | null {
    const target = this.data.threads.find((t) => t.id === id);
    if (!target) return null;
    const keys = Object.keys(patch);
    const onlyPinToggle =
      keys.length > 0 && keys.every((k) => k === 'pinned' || k === 'pinnedAt');
    Object.assign(target, patch);
    if (patch.pinned === true) {
      target.pinnedAt = patch.pinnedAt ?? Date.now();
    } else if (patch.pinned === false) {
      delete target.pinnedAt;
    }
    if (!onlyPinToggle) {
      target.updatedAt = Date.now();
    }
    this.save();
    return { ...target };
  }

  public recordThreadActivity(id: string, timestamp = Date.now()): boolean {
    const thread = this.data.threads.find((item) => item.id === id);
    if (!thread) return false;
    const project = this.data.projects.find((item) => item.id === thread.projectId);
    const threadChanged = timestamp > thread.updatedAt;
    const projectChanged = project && timestamp > project.updatedAt;
    if (!threadChanged && !projectChanged) return false;
    if (threadChanged) thread.updatedAt = timestamp;
    if (project && projectChanged) project.updatedAt = timestamp;
    this.save();
    return true;
  }

  public archiveThread(id: string): ThreadItem | null {
    const target = this.data.threads.find((t) => t.id === id);
    if (!target) return null;
    target.archived = true;
    target.archivedAt = Date.now();
    target.pinned = false;
    delete target.pinnedAt;
    this.save();
    return { ...target };
  }

  public unarchiveThread(id: string): ThreadItem | null {
    const target = this.data.threads.find((t) => t.id === id);
    if (!target) return null;
    target.archived = false;
    delete target.archivedAt;
    this.save();
    return { ...target };
  }

  public removeThread(id: string): void {
    this.data.threads = this.data.threads.filter((t) => t.id !== id);
    this.save();
  }

  public getThread(id: string): ThreadItem | undefined {
    return this.data.threads.find((t) => t.id === id);
  }

  // --- Skills ---
  public getSkills(): ManagedSkill[] {
    return this.data.skills.map((s) => ({ ...s }));
  }

  public upsertSkill(skill: ManagedSkill): ManagedSkill {
    const previous = this.data.skills;
    const updated = { ...skill, updatedAt: Date.now() };
    this.data.skills = previous.some((item) => item.id === skill.id)
      ? previous.map((item) => item.id === skill.id ? updated : item)
      : [updated, ...previous];
    try {
      this.save();
    } catch (error) {
      this.data.skills = previous;
      throw error;
    }
    return { ...updated };
  }

  public removeSkill(id: string): ManagedSkill | null {
    const idx = this.data.skills.findIndex((s) => s.id === id);
    if (idx < 0) return null;
    const [removed] = this.data.skills.splice(idx, 1);
    for (const p of this.data.projects) {
      if (p.skillOverrides && id in p.skillOverrides) {
        delete p.skillOverrides[id];
      }
    }
    this.save();
    return removed;
  }

  public getEffectiveSkillsForProject(projectId?: string, engineId?: string): ManagedSkill[] {
    const project = projectId ? this.getProject(projectId) : undefined;
    const overrides = project?.skillOverrides ?? {};
    const pluginSkills = this.data.plugins.filter((plugin) => plugin.enabled).flatMap((plugin) => plugin.skills);
    const loadedNames = new Set<string>();
    return [...this.data.skills, ...pluginSkills].filter((skill) => {
      if (!fs.existsSync(skill.id.startsWith('plugin:') ? path.join(skill.path, 'SKILL.md') : skill.path)) return false;
      const isEnabled = skill.id in overrides ? Boolean(overrides[skill.id]) : skill.enabled;
      if (!isEnabled) return false;
      if (engineId) {
        const scope = skill.cliScope ?? 'all';
        if (scope === 'specific') {
          const targets = Array.isArray(skill.targetEngines) ? skill.targetEngines : [];
          if (!targets.includes(engineId)) return false;
        }
      }
      const name = skill.name.toLowerCase();
      if (loadedNames.has(name)) return false;
      loadedNames.add(name);
      return true;
    });
  }

  public getPlugins(): InstalledPlugin[] {
    return this.data.plugins;
  }

  public savePlugins(plugins: InstalledPlugin[]): void {
    const previous = this.data.plugins;
    this.data.plugins = plugins;
    try {
      this.save();
    } catch (error) {
      this.data.plugins = previous;
      throw error;
    }
  }

  // --- Rules (Antigravity-style Global & Project Rules) ---
  public getRules(): ManagedRule[] {
    return (this.data.rules ?? []).map((r) => ({ ...r }));
  }

  public upsertRule(
    input: Omit<ManagedRule, 'id' | 'updatedAt'> & { id?: string }
  ): ManagedRule {
    const now = Date.now();
    const list = Array.isArray(this.data.rules) ? [...this.data.rules] : [];
    const cleaned: ManagedRule = {
      id: input.id?.trim() || `rule_${crypto.randomBytes(6).toString('hex')}`,
      name: input.name.trim(),
      description: (input.description ?? '').trim(),
      content: input.content,
      scope: input.scope === 'project' ? 'project' : 'global',
      projectId: input.scope === 'project' ? input.projectId : undefined,
      activation:
        input.activation === 'glob' || input.activation === 'manual' ? input.activation : 'always',
      globs: input.activation === 'glob' ? (input.globs ?? '').trim() : undefined,
      enabled: Boolean(input.enabled),
      updatedAt: now,
    };
    const exists = list.some((r) => r.id === cleaned.id);
    this.data.rules = exists
      ? list.map((r) => (r.id === cleaned.id ? cleaned : r))
      : [cleaned, ...list];
    this.save();
    return { ...cleaned };
  }

  public removeRule(id: string): boolean {
    const prevLen = (this.data.rules ?? []).length;
    this.data.rules = (this.data.rules ?? []).filter((r) => r.id !== id);
    if (this.data.rules.length === prevLen) return false;
    this.save();
    return true;
  }

  public getEffectiveRulesForProject(projectId?: string): ManagedRule[] {
    return (this.data.rules ?? []).filter((r) => {
      if (!r.enabled || !r.content.trim()) return false;
      if (r.scope === 'global') return true;
      return Boolean(projectId && r.projectId === projectId);
    });
  }

  public formatRulesPromptForProject(projectId?: string): { text: string; signature: string } {
    const active = this.getEffectiveRulesForProject(projectId).filter(
      (r) => r.activation !== 'manual'
    );
    if (active.length === 0) return { text: '', signature: '' };
    const signature = active
      .map((r) => `${r.id}:${r.updatedAt}:${r.scope}:${r.activation}:${r.globs ?? ''}`)
      .join('|');
    const blocks = active.map((r) => {
      const attrs = [
        `name="${r.name.replace(/"/g, '&quot;')}"`,
        `scope="${r.scope}"`,
        r.activation === 'glob' && r.globs ? `globs="${r.globs.replace(/"/g, '&quot;')}"` : '',
      ]
        .filter(Boolean)
        .join(' ');
      const globHint =
        r.activation === 'glob' && r.globs
          ? `[Apply when working with files matching: ${r.globs}]\n`
          : '';
      return `<rule ${attrs}>\n${globHint}${r.content.trim()}\n</rule>`;
    });
    const text = [
      '<sigma_rules>',
      'Follow these user-defined rules strictly:',
      ...blocks,
      '</sigma_rules>',
    ].join('\n');
    return { text, signature };
  }

  public setMemoryPromptProvider(
    provider: (projectId?: string) => { text: string; signature: string }
  ): void {
    this.memoryPromptProvider = provider;
  }

  public formatMemoryPromptForProject(projectId?: string): { text: string; signature: string } {
    if (!this.memoryPromptProvider) return { text: '', signature: '' };
    try {
      return this.memoryPromptProvider(projectId);
    } catch {
      return { text: '', signature: '' };
    }
  }

  // --- Automations / Workflows ---
  public upsertAutomation(item: Omit<AutomationItem, 'id' | 'createdAt'> & { id?: string }): AutomationItem {
    const now = Date.now();
    if (item.id) {
      const existing = this.data.automations.find((a) => a.id === item.id);
      if (existing) {
        existing.name = item.name;
        existing.description = item.description;
        existing.projectId = item.projectId;
        existing.prompt = item.prompt;
        this.save();
        return { ...existing };
      }
    }
    const created: AutomationItem = {
      id: `auto_${crypto.randomBytes(6).toString('hex')}`,
      name: item.name,
      description: item.description,
      projectId: item.projectId,
      prompt: item.prompt,
      createdAt: now,
    };
    this.data.automations.unshift(created);
    this.save();
    return { ...created };
  }

  public markAutomationRun(id: string): void {
    const existing = this.data.automations.find((a) => a.id === id);
    if (existing) {
      existing.lastRunAt = Date.now();
      this.save();
    }
  }

  public removeAutomation(id: string): void {
    this.data.automations = this.data.automations.filter((a) => a.id !== id);
    this.save();
  }
}
