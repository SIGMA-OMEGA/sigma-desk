import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AppStore } from './store';
import type { ManagedSkill, SkillCliScope } from './types';
import { downloadGitHubPackage } from './github-packages';
import { copyPackageFolder, isPackageSegment } from './package-files';

export interface SkillDocument {
  id: string;
  name: string;
  description: string;
  body: string;
  rawContent: string;
  disableModelInvocation: boolean;
  path: string;
  origin: 'managed' | 'linked';
  enabled: boolean;
  cliScope: SkillCliScope;
  targetEngines: string[];
}

export interface DiscoveredExternalSkill {
  name: string;
  description: string;
  path: string;
  sourceLabel: string;
  alreadyImported: boolean;
}

function slugifySkillName(input: string): string {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!cleaned) return `skill-${crypto.randomBytes(3).toString('hex')}`;
  // Agent Skills spec prefers ASCII lowercase/digits/hyphens
  const ascii = cleaned.replace(/[^\x00-\x7F]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '');
  const slug = (ascii || `skill-${crypto.randomBytes(3).toString('hex')}`).slice(0, 64).replace(/-$/, '');
  return isPackageSegment(slug) ? slug : `skill-${slug}`;
}

export function parseSkillMarkdown(raw: string, fallbackName: string): {
  name: string;
  description: string;
  body: string;
  disableModelInvocation: boolean;
} {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    return {
      name: fallbackName,
      description: '',
      body: normalized.trim(),
      disableModelInvocation: false,
    };
  }

  const frontmatter = match[1];
  const body = match[2].trim();
  let name = fallbackName;
  let description = '';
  let disableModelInvocation = false;

  const lines = frontmatter.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].trim();
    let val = kv[2].trim();
    if (val.startsWith('"') && val.endsWith('"')) {
      try { val = JSON.parse(val); } catch { val = val.slice(1, -1); }
    } else if (val.startsWith("'") && val.endsWith("'")) {
      val = val.slice(1, -1).replace(/''/g, "'");
    }
    if (key === 'name' && val) name = val;
    if (key === 'description') {
      if (val === '|' || val === '>') {
        const blockLines: string[] = [];
        while (i + 1 < lines.length && /^\s+/.test(lines[i + 1])) {
          i++;
          blockLines.push(lines[i].trim());
        }
        description = blockLines.join(' ');
      } else {
        description = val;
      }
    }
    if (key === 'disable-model-invocation') {
      disableModelInvocation = val.toLowerCase() === 'true';
    }
  }

  return { name, description, body, disableModelInvocation };
}

export function formatSkillMarkdown(params: {
  name: string;
  description: string;
  body: string;
  disableModelInvocation?: boolean;
  previousRaw?: string;
}): string {
  const safeName = slugifySkillName(params.name);
  const safeDesc = params.description.replace(/\r?\n/g, ' ').trim() || `自定义技能 ${safeName}`;
  const fmLines = [
    '---',
    `name: ${safeName}`,
    `description: ${JSON.stringify(safeDesc)}`,
  ];
  if (params.disableModelInvocation) {
    fmLines.push('disable-model-invocation: true');
  }
  // Keep frontmatter that is outside the form controls when editing imported skills.
  const previous = params.previousRaw?.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1];
  let handled = false;
  for (const line of previous?.split('\n') ?? []) {
    if (/^\S/.test(line)) handled = /^(?:name|description|disable-model-invocation):/.test(line);
    if (!handled) fmLines.push(line);
  }
  fmLines.push('---', '');
  return `${fmLines.join('\n')}\n${params.body.trim()}\n`;
}

function resolveSkillMarkdownFile(skillPath: string): string {
  const stat = fs.existsSync(skillPath) ? fs.statSync(skillPath) : null;
  if (stat?.isDirectory()) {
    return path.join(skillPath, 'SKILL.md');
  }
  return skillPath;
}

function normalizeSkillTargets(
  cliScope?: SkillCliScope,
  targetEngines?: string[]
): { cliScope: SkillCliScope; targetEngines: string[] } {
  const scope: SkillCliScope = cliScope === 'specific' ? 'specific' : 'all';
  const cleaned = Array.isArray(targetEngines)
    ? Array.from(new Set(targetEngines.map((x) => String(x || '').trim()).filter(Boolean)))
    : [];
  return { cliScope: scope, targetEngines: cleaned };
}

export function getSkillSlashCommandsForEngine(
  store: AppStore,
  projectId: string | undefined,
  engineId: string
): Array<{ name: string; description?: string; source: 'skill' }> {
  const effective = store.getEffectiveSkillsForProject(projectId, engineId);
  return effective.map((skill) => ({
    name: `skill:${skill.name}`,
    description: `${skill.cliScope === 'specific' ? '[专属] ' : '[通用] '}${skill.description || skill.name}`,
    source: 'skill' as const,
  }));
}

/**
 * Builds transparent skill context injection for external CLIs (Codex App Server & ACP CLIs):
 * 1. Explicit `/skill:<name>` invocation in userMessage always inlines that skill's full SKILL.md body.
 * 2. Auto-enabled skills publish descriptions and paths. The agent reads the full file when a task matches.
 */
export function buildExternalCliSkillInjection(params: {
  store: AppStore;
  projectId: string;
  engineId: string;
  userMessage: string;
  lastInjectedSignature: string;
  codeReview?: true;
}): {
  promptText: string;
  nextSignature: string;
  enabledSkillCount: number;
  invokedSkill?: string;
} {
  if (params.codeReview) {
    return { promptText: params.userMessage, nextSignature: '', enabledSkillCount: 0 };
  }
  const effective = params.store.getEffectiveSkillsForProject(params.projectId, params.engineId);
  const enabledSkillCount = effective.length;
  const rulesInfo = params.store.formatRulesPromptForProject(params.projectId);
  const memoryInfo = params.store.formatMemoryPromptForProject(params.projectId);
  const userMessage = params.userMessage;

  if (effective.length === 0 && !rulesInfo.text && !memoryInfo.text) {
    return {
      promptText: userMessage,
      nextSignature: '',
      enabledSkillCount: 0,
    };
  }

  const readSkillBody = (skill: ManagedSkill): { mdFile: string; body: string } => {
    const mdFile = resolveSkillMarkdownFile(skill.path);
    try {
      const raw = fs.existsSync(mdFile) ? fs.readFileSync(mdFile, 'utf-8') : '';
      const parsed = parseSkillMarkdown(raw, skill.name);
      return { mdFile, body: parsed.body || raw.trim() };
    } catch {
      return { mdFile, body: '' };
    }
  };

  // 1. Check explicit `/skill:<name>` triggers in this message
  const invokedBlocks: string[] = [];
  let invokedSkill: string | undefined;
  const token = /^\s*\/skill:([a-zA-Z0-9._-]+)(?=\s|$)/.exec(userMessage)?.[1].toLowerCase();
  if (token) {
    const matched = effective.find((s) => s.name.toLowerCase() === token);
    if (matched) {
      const { mdFile, body } = readSkillBody(matched);
      if (body) {
        invokedSkill = matched.name;
        invokedBlocks.push(
          `<invoked_skill name="${matched.name}" path="${mdFile}">\n${body}\n</invoked_skill>`
        );
      }
    }
  }

  // 2. Auto-enabled skills & rules index (injected once per session or whenever skills/rules change)
  const autoSkills = effective.filter((s) => !s.disableModelInvocation);
  const currentSignature = [
    autoSkills
      .map((s) => `${s.id}:${s.updatedAt}:${s.cliScope ?? 'all'}:${(s.targetEngines ?? []).join(',')}`)
      .join('|'),
    rulesInfo.signature ? `rules:${rulesInfo.signature}` : '',
    memoryInfo.signature ? `mem:${memoryInfo.signature}` : '',
  ]
    .filter(Boolean)
    .join('||');

  let autoBlock = '';
  if ((autoSkills.length > 0 || rulesInfo.text || memoryInfo.text) && currentSignature !== params.lastInjectedSignature) {
    const sections: string[] = [];
    if (memoryInfo.text) {
      sections.push(memoryInfo.text);
    }
    if (rulesInfo.text) {
      sections.push(rulesInfo.text);
    }
    if (autoSkills.length > 0) {
      const entries = autoSkills.map((s) => JSON.stringify({
        name: s.name,
        description: s.description,
        path: resolveSkillMarkdownFile(s.path),
      }));

      sections.push(
        [
          '<pi_desk_enabled_skills>',
          'Read the referenced skill file with a file-reading tool and follow it when the task matches its description. Keep skill discovery read-only; only enable, import or save a skill when the user requests or confirms that action. Use a question card if available when the task requires a skill change and authorization is unclear.',
          ...entries,
          '</pi_desk_enabled_skills>',
        ].join('\n')
      );
    }
    autoBlock = sections.join('\n\n');
  }

  const prefixParts = [autoBlock, ...invokedBlocks].filter(Boolean);
  const promptText =
    prefixParts.length > 0 ? `${prefixParts.join('\n\n')}\n\n${userMessage}` : userMessage;

  return {
    promptText,
    nextSignature: currentSignature,
    enabledSkillCount,
    invokedSkill,
  };
}

/**
 * Expands explicit `@rule:<name>` mentions in any user prompt (works for all CLIs,
 * including rules marked as `manual` / 仅参考).
 */
export function expandMentionedRules(
  store: AppStore,
  projectId: string | undefined,
  userMessage: string
): string {
  if (!userMessage || !userMessage.includes('@rule:')) return userMessage;
  const allRules = store.getRules().filter((r) => {
    if (!r.content.trim()) return false;
    if (r.scope === 'global') return true;
    return !projectId || r.projectId === projectId;
  });
  if (allRules.length === 0) return userMessage;

  const matches = Array.from(userMessage.matchAll(/@rule:([^\s@]+)/g));
  if (matches.length === 0) return userMessage;

  const addedIds = new Set<string>();
  const blocks: string[] = [];
  for (const m of matches) {
    const token = (m[1] || '').trim().toLowerCase();
    if (!token) continue;
    const found = allRules.find(
      (r) =>
        r.name.toLowerCase() === token ||
        r.name.replace(/\s+/g, '-').toLowerCase() === token
    );
    if (found && !addedIds.has(found.id)) {
      addedIds.add(found.id);
      blocks.push(
        `<mentioned_rule name="${found.name.replace(/"/g, '&quot;')}" scope="${found.scope}">\n${found.content.trim()}\n</mentioned_rule>`
      );
    }
  }
  if (blocks.length === 0) return userMessage;
  return `${blocks.join('\n\n')}\n\n${userMessage}`;
}

export class SkillsManager {
  constructor(private readonly store: AppStore) {}

  public listSkills(): ManagedSkill[] {
    return this.store.getSkills();
  }

  public readSkill(skillId: string): SkillDocument | null {
    const skill = this.store.getSkills().find((s) => s.id === skillId);
    if (!skill) return null;
    const mdFile = resolveSkillMarkdownFile(skill.path);
    const rawContent = fs.existsSync(mdFile) ? fs.readFileSync(mdFile, 'utf-8') : '';
    const parsed = parseSkillMarkdown(rawContent, skill.name);
    return {
      id: skill.id,
      name: parsed.name || skill.name,
      description: parsed.description || skill.description,
      body: parsed.body,
      rawContent,
      disableModelInvocation: parsed.disableModelInvocation,
      path: skill.path,
      origin: skill.origin,
      enabled: skill.enabled,
      cliScope: skill.cliScope === 'specific' ? 'specific' : 'all',
      targetEngines: Array.isArray(skill.targetEngines) ? [...skill.targetEngines] : [],
    };
  }

  public createSkill(input: {
    name: string;
    description: string;
    body: string;
    category?: string;
    disableModelInvocation?: boolean;
    enabled?: boolean;
    cliScope?: SkillCliScope;
    targetEngines?: string[];
  }): ManagedSkill {
    const slug = slugifySkillName(input.name);
    let dirName = slug;
    let skillDir = path.join(this.store.getSkillsDir(), dirName);
    let suffix = 2;
    while (fs.existsSync(skillDir)) {
      dirName = `${slug}-${suffix++}`;
      skillDir = path.join(this.store.getSkillsDir(), dirName);
    }

    fs.mkdirSync(skillDir, { recursive: true });
    const content = formatSkillMarkdown({
      name: dirName,
      description: input.description,
      body: input.body,
      disableModelInvocation: input.disableModelInvocation,
    });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), content, 'utf-8');

    const normalizedScope = normalizeSkillTargets(input.cliScope, input.targetEngines);

    const skill: ManagedSkill = {
      id: `skill_${crypto.randomBytes(6).toString('hex')}`,
      name: dirName,
      description: input.description.trim() || `自定义技能 ${dirName}`,
      category: input.category?.trim() || undefined,
      path: skillDir,
      origin: 'managed',
      enabled: input.enabled ?? true,
      disableModelInvocation: input.disableModelInvocation ?? false,
      cliScope: normalizedScope.cliScope,
      targetEngines: normalizedScope.targetEngines,
      updatedAt: Date.now(),
    };
    return this.store.upsertSkill(skill);
  }

  public updateSkill(
    skillId: string,
    input: {
      name?: string;
      description?: string;
      category?: string;
      body?: string;
      rawContent?: string;
      disableModelInvocation?: boolean;
      enabled?: boolean;
      cliScope?: SkillCliScope;
      targetEngines?: string[];
    }
  ): ManagedSkill | null {
    const existing = this.store.getSkills().find((s) => s.id === skillId);
    if (!existing) return null;

    const mdFile = resolveSkillMarkdownFile(existing.path);
    let nextName = existing.name;
    let nextDesc = existing.description;
    let nextDisable = existing.disableModelInvocation ?? false;

    if (input.rawContent !== undefined) {
      fs.mkdirSync(path.dirname(mdFile), { recursive: true });
      fs.writeFileSync(mdFile, input.rawContent, 'utf-8');
      const parsed = parseSkillMarkdown(input.rawContent, existing.name);
      nextName = parsed.name || existing.name;
      nextDesc = parsed.description || existing.description;
      nextDisable = parsed.disableModelInvocation;
    } else if (
      input.name !== undefined ||
      input.description !== undefined ||
      input.body !== undefined ||
      input.disableModelInvocation !== undefined
    ) {
      const currentDoc = this.readSkill(skillId);
      nextName = slugifySkillName(input.name ?? currentDoc?.name ?? existing.name);
      nextDesc = (input.description ?? currentDoc?.description ?? existing.description).trim();
      nextDisable = input.disableModelInvocation ?? currentDoc?.disableModelInvocation ?? false;
      const body = input.body ?? currentDoc?.body ?? '';
      const formatted = formatSkillMarkdown({
        name: nextName,
        description: nextDesc,
        body,
        disableModelInvocation: nextDisable,
        previousRaw: currentDoc?.rawContent,
      });
      fs.mkdirSync(path.dirname(mdFile), { recursive: true });
      fs.writeFileSync(mdFile, formatted, 'utf-8');
    }

    const nextScope = normalizeSkillTargets(
      input.cliScope !== undefined ? input.cliScope : existing.cliScope,
      input.targetEngines !== undefined ? input.targetEngines : existing.targetEngines
    );

    return this.store.upsertSkill({
      ...existing,
      name: nextName,
      description: nextDesc,
      category: input.category !== undefined ? input.category.trim() || undefined : existing.category,
      disableModelInvocation: nextDisable,
      enabled: input.enabled ?? existing.enabled,
      cliScope: nextScope.cliScope,
      targetEngines: nextScope.targetEngines,
      updatedAt: Date.now(),
    });
  }

  public toggleSkill(skillId: string, enabled: boolean): ManagedSkill | null {
    const existing = this.store.getSkills().find((s) => s.id === skillId);
    if (!existing) return null;
    return this.store.upsertSkill({ ...existing, enabled, updatedAt: Date.now() });
  }

  public deleteSkill(skillId: string, deleteFiles = true): boolean {
    const removed = this.store.removeSkill(skillId);
    if (!removed) return false;
    if (deleteFiles && removed.origin === 'managed' && fs.existsSync(removed.path)) {
      try {
        fs.rmSync(removed.path, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors
      }
    }
    return true;
  }

  public importFromPath(sourcePath: string, mode: 'copy' | 'link' = 'copy', options: {
    sourceUrl?: string;
    enabled?: boolean;
    singleFile?: boolean;
  } = {}): ManagedSkill {
    const resolved = path.resolve(sourcePath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`路径不存在: ${resolved}`);
    }

    const stat = fs.statSync(resolved);
    if (options.singleFile && !stat.isFile()) throw new Error('请选择单个 Markdown 文件');
    let mdFile = resolved;
    let folderToCopy: string | null = null;
    let fallbackName = path.basename(resolved, path.extname(resolved));

    if (stat.isDirectory()) {
      const candidate = path.join(resolved, 'SKILL.md');
      if (!fs.existsSync(candidate)) {
        throw new Error('所选目录中未找到 SKILL.md 文件');
      }
      mdFile = candidate;
      folderToCopy = resolved;
      fallbackName = path.basename(resolved);
    } else if (!options.singleFile && path.basename(resolved).toLowerCase() === 'skill.md') {
      folderToCopy = path.dirname(resolved);
      fallbackName = path.basename(folderToCopy);
    }

    const raw = fs.readFileSync(mdFile, 'utf-8');
    const parsed = parseSkillMarkdown(raw, fallbackName);
    const slug = slugifySkillName(parsed.name || fallbackName);

    let finalPath = resolved;
    let origin: 'managed' | 'linked' = 'linked';

    if (mode === 'copy') {
      origin = 'managed';
      let dirName = slug;
      let targetDir = path.join(this.store.getSkillsDir(), dirName);
      let suffix = 2;
      while (fs.existsSync(targetDir)) {
        dirName = `${slug}-${suffix++}`;
        targetDir = path.join(this.store.getSkillsDir(), dirName);
      }
      try {
        if (folderToCopy) {
          if (options.sourceUrl) copyPackageFolder(folderToCopy, targetDir);
          else fs.cpSync(folderToCopy, targetDir, { recursive: true });
        } else {
          fs.mkdirSync(targetDir, { recursive: true });
          fs.writeFileSync(path.join(targetDir, 'SKILL.md'), raw, 'utf-8');
        }
      } catch (error) {
        fs.rmSync(targetDir, { recursive: true, force: true });
        throw error;
      }
      finalPath = targetDir;
    } else if (folderToCopy && stat.isFile()) {
      finalPath = folderToCopy;
    }

    const skill: ManagedSkill = {
      id: `skill_${crypto.randomBytes(6).toString('hex')}`,
      name: parsed.name || slug,
      description: parsed.description || `Imported skill from ${path.basename(resolved)}`,
      path: finalPath,
      origin,
      enabled: options.enabled ?? !options.sourceUrl,
      sourceUrl: options.sourceUrl,
      disableModelInvocation: parsed.disableModelInvocation,
      cliScope: 'all',
      targetEngines: [],
      updatedAt: Date.now(),
    };
    try {
      return this.store.upsertSkill(skill);
    } catch (error) {
      if (origin === 'managed') fs.rmSync(finalPath, { recursive: true, force: true });
      throw error;
    }
  }

  public async importFromGitHub(url: string): Promise<ManagedSkill> {
    const sourceUrl = url.trim();
    const temporary = fs.mkdtempSync(path.join(this.store.getBaseDir(), '.skill-download-'));
    try {
      await downloadGitHubPackage(sourceUrl, temporary);
      const markdown = path.join(temporary, 'SKILL.md');
      if (!fs.existsSync(markdown)) throw new Error('此目录没有 SKILL.md，请选择具体的技能目录');
      const parsed = parseSkillMarkdown(fs.readFileSync(markdown, 'utf8'), '');
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(parsed.name) || parsed.name.length > 64 || !parsed.description) {
        throw new Error('下载的 SKILL.md 缺少有效的名称或描述');
      }
      if (this.store.getSkills().some((skill) => skill.name.toLowerCase() === parsed.name)) {
        throw new Error(`技能「${parsed.name}」已安装，请在技能页查看`);
      }
      return this.importFromPath(temporary, 'copy', { sourceUrl });
    } finally {
      fs.rmSync(temporary, { recursive: true, force: true });
    }
  }

  /**
   * Optional manual discovery helper: scans standard directories WITHOUT enabling or importing automatically.
   * The user explicitly chooses which skills (if any) to import into Pi Desk's own registry.
   */
  public scanExternalSkills(projectPath?: string): DiscoveredExternalSkill[] {
    const home = os.homedir();
    const candidates: Array<{ dir: string; label: string }> = [
      { dir: path.join(home, '.pi', 'agent', 'skills'), label: '~/.pi/agent/skills' },
      { dir: path.join(home, '.agents', 'skills'), label: '~/.agents/skills' },
      { dir: path.join(home, '.codex', 'skills'), label: '~/.codex/skills' },
      { dir: path.join(home, '.claude', 'skills'), label: '~/.claude/skills' },
    ];
    if (projectPath) {
      candidates.push(
        { dir: path.join(projectPath, '.pi', 'skills'), label: '项目 .pi/skills' },
        { dir: path.join(projectPath, '.agents', 'skills'), label: '项目 .agents/skills' }
      );
    }

    const existingPaths = new Set(
      this.store.getSkills().map((s) => path.resolve(s.path).toLowerCase())
    );
    const existingNames = new Set(this.store.getSkills().map((s) => s.name.toLowerCase()));
    const results: DiscoveredExternalSkill[] = [];
    const seen = new Set<string>();

    const walk = (dir: string, label: string, depth: number) => {
      if (depth > 3 || !fs.existsSync(dir)) return;
      let entries: fs.Dirent[] = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }

      const skillMd = entries.find((e) => e.isFile() && e.name.toLowerCase() === 'skill.md');
      if (skillMd) {
        const key = path.resolve(dir).toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          try {
            const raw = fs.readFileSync(path.join(dir, skillMd.name), 'utf-8');
            const parsed = parseSkillMarkdown(raw, path.basename(dir));
            results.push({
              name: parsed.name || path.basename(dir),
              description: parsed.description || '无描述',
              path: path.resolve(dir),
              sourceLabel: label,
              alreadyImported:
                existingPaths.has(key) || existingNames.has((parsed.name || '').toLowerCase()),
            });
          } catch {
            // Skip unreadable skill
          }
        }
        return;
      }

      for (const entry of entries) {
        if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules') {
          walk(path.join(dir, entry.name), label, depth + 1);
        }
      }
    };

    for (const c of candidates) {
      walk(c.dir, c.label, 0);
    }
    return results;
  }
}
