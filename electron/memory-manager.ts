import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AppStore } from './store';
import type { MemoryItem, MemoryKind, MemorySettings, MemorySnapshot } from './types';

interface MemoryStoreFile {
  items: MemoryItem[];
  lastLearnedAt?: number;
  learnedSessionMarkers?: Record<string, number>;
}

const DEFAULT_MEMORY_SETTINGS: Required<MemorySettings> = {
  enabled: true,
  autoLearn: true,
  allowToolChatMemory: true,
  autoSkillSuggestion: true,
  referenceWritingStyle: false,
  toneStyle: 'default',
  structureStyle: 'default',
  emojiStyle: 'default',
  visualAnswer: 'default',
};

const MAX_MEMORY_PROMPT_CHARS = 4800;

/**
 * Scrubs sensitive credentials, API keys, bearer tokens, and private keys
 * before persisting any memory entry (inspired by Codex Phase-1 privacy scrubbing).
 */
export function scrubMemorySecrets(raw: string): string {
  return raw
    .replace(/(sk-[a-zA-Z0-9_-]{16,})/g, '[已脱敏密钥]')
    .replace(/(ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,})/g, '[已脱敏 Token]')
    .replace(/(AIza[0-9A-Za-z_-]{25,})/g, '[已脱敏密钥]')
    .replace(/(Bearer\s+[A-Za-z0-9._-]{18,})/gi, 'Bearer [已脱敏]')
    .replace(/((?:api[_-]?key|secret|password|token)\s*[:=]\s*["']?)[^\s"']{12,}/gi, '$1[已脱敏]')
    .trim();
}

export function normalizeMemorySettings(raw?: MemorySettings): Required<MemorySettings> {
  return {
    enabled: raw?.enabled !== false,
    autoLearn: raw?.autoLearn !== false,
    allowToolChatMemory: raw?.allowToolChatMemory !== false,
    autoSkillSuggestion: raw?.autoSkillSuggestion !== false,
    referenceWritingStyle: Boolean(raw?.referenceWritingStyle),
    toneStyle: raw?.toneStyle ?? DEFAULT_MEMORY_SETTINGS.toneStyle,
    structureStyle: raw?.structureStyle ?? DEFAULT_MEMORY_SETTINGS.structureStyle,
    emojiStyle: raw?.emojiStyle ?? DEFAULT_MEMORY_SETTINGS.emojiStyle,
    visualAnswer: raw?.visualAnswer ?? DEFAULT_MEMORY_SETTINGS.visualAnswer,
  };
}

function normalizeTextForDedup(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s，。！？、,.!?:;；：'"`()（）[\]【】\-_/\\]+/g, '')
    .trim();
}

function extractTextFromSessionContent(content: any): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n');
}

function stripInjectedSystemBlocks(text: string): string {
  return text
    .replace(/<pi_desk_enabled_skills>[\s\S]*?<\/pi_desk_enabled_skills>/g, '')
    .replace(/<sigma_rules>[\s\S]*?<\/sigma_rules>/g, '')
    .replace(/<sigma_personalization_and_memory>[\s\S]*?<\/sigma_personalization_and_memory>/g, '')
    .replace(/<invoked_skill[\s\S]*?<\/invoked_skill>/g, '')
    .replace(/<mentioned_rule[\s\S]*?<\/mentioned_rule>/g, '')
    .trim();
}

/**
 * Deterministic Phase-1 candidate extractor (Codex Phase 1 + Hermes heuristic):
 * Pulls lasting user preferences, rules, identity facts, and project conventions from user turns
 * without leaking secrets or static AGENTS.md / injected blocks.
 */
function extractCandidateMemoriesFromText(
  rawText: string,
  projectId?: string
): Array<{ kind: MemoryKind; content: string; tags: string[]; projectId?: string }> {
  const cleaned = stripInjectedSystemBlocks(rawText);
  if (!cleaned || cleaned.length < 6) return [];

  const results: Array<{ kind: MemoryKind; content: string; tags: string[]; projectId?: string }> = [];
  const sentences = cleaned
    .split(/[\r\n]+|(?<=[。！？；;])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6 && s.length <= 240);

  const userPrefPatterns = [
    /^(?:请)?(?:以后|后续|今后|默认|始终|每次|记住|帮我记住)[\s，,:：]*(.{4,180})/,
    /^(?:我(?:习惯|喜欢|偏好|希望|要求|通常|一般|平时))(.{4,160})/,
    /^(?:不要|别再|请勿|禁止)(?:在回复里|每次|自动|再)?(.{4,160})/,
  ];
  const projectFactPatterns = [
    /(?:这个项目|本项目|当前仓库|我们项目)(?:使用|采用|约定|要求|部署在|运行在|目录在)(.{4,160})/,
    /(?:默认端口|构建命令|启动命令|测试命令|代码规范)(?:是|为|[:：])(.{3,140})/,
  ];

  for (const s of sentences) {
    if (s.startsWith('http://') || s.startsWith('https://') || s.startsWith('```')) continue;
    // Skip transient commands or questions
    if (/[?？]$/.test(s) && !/(?:记住|以后|偏好)/.test(s)) continue;

    let matched = false;
    for (const re of projectFactPatterns) {
      if (re.test(s)) {
        results.push({
          kind: projectId ? 'project' : 'memory',
          content: scrubMemorySecrets(s),
          tags: ['自动学习', '项目经验'],
          projectId: projectId || undefined,
        });
        matched = true;
        break;
      }
    }
    if (matched) continue;

    for (const re of userPrefPatterns) {
      if (re.test(s)) {
        results.push({
          kind: 'user',
          content: scrubMemorySecrets(s),
          tags: ['自动学习', '用户偏好'],
        });
        break;
      }
    }
  }
  return results;
}

export class MemoryManager {
  private readonly memoryDir: string;
  private readonly storeFile: string;
  private readonly userMdPath: string;
  private readonly memoryMdPath: string;
  private readonly summaryMdPath: string;
  private data: MemoryStoreFile;

  constructor(private readonly store: AppStore) {
    this.memoryDir = path.join(store.getBaseDir(), 'memory');
    this.storeFile = path.join(this.memoryDir, 'memory-store.json');
    this.userMdPath = path.join(this.memoryDir, 'USER.md');
    this.memoryMdPath = path.join(this.memoryDir, 'MEMORY.md');
    this.summaryMdPath = path.join(this.memoryDir, 'memory_summary.md');

    fs.mkdirSync(this.memoryDir, { recursive: true });
    this.data = this.load();
    this.syncMarkdownFiles();
  }

  public getMemoryDir(): string {
    return this.memoryDir;
  }

  private load(): MemoryStoreFile {
    try {
      if (fs.existsSync(this.storeFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.storeFile, 'utf-8')) as Partial<MemoryStoreFile>;
        return {
          items: Array.isArray(parsed.items) ? parsed.items : [],
          lastLearnedAt: typeof parsed.lastLearnedAt === 'number' ? parsed.lastLearnedAt : undefined,
          learnedSessionMarkers:
            parsed.learnedSessionMarkers && typeof parsed.learnedSessionMarkers === 'object'
              ? parsed.learnedSessionMarkers
              : {},
        };
      }
    } catch {
      // fallback to clean memory store
    }
    return { items: [], learnedSessionMarkers: {} };
  }

  private save(): void {
    fs.mkdirSync(this.memoryDir, { recursive: true });
    const tmp = `${this.storeFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf-8');
    fs.renameSync(tmp, this.storeFile);
    this.syncMarkdownFiles();
  }

  private syncMarkdownFiles(): void {
    const userItems = this.data.items.filter((i) => i.kind === 'user');
    const memoryItems = this.data.items.filter((i) => i.kind !== 'user');
    const projectsById = new Map(this.store.getSnapshot().projects.map((p) => [p.id, p.name]));

    const userMd = [
      '# USER.md — 用户画像与偏好（Sigma Desk 自动维护）',
      '',
      ...(userItems.length > 0
        ? userItems.map((i) => `- ${i.content}`)
        : ['_暂无记录的个人偏好，随着对话自动学习或手动添加后会更新于此。_']),
      '',
    ].join('\n');

    const memoryMd = [
      '# MEMORY.md — 长期记忆与项目经验（Sigma Desk 自动维护）',
      '',
      ...(memoryItems.length > 0
        ? memoryItems.map((i) => {
            const projLabel = i.projectId ? `[${projectsById.get(i.projectId) ?? i.projectId}] ` : '';
            return `- ${projLabel}${i.content}`;
          })
        : ['_暂无记录的长期经验，完成复杂任务后会自动提炼并沉淀于此。_']),
      '',
    ].join('\n');

    const summaryLines: string[] = [];
    if (userItems.length > 0) {
      summaryLines.push('## 用户偏好与沟通习惯');
      for (const item of userItems.slice(0, 20)) summaryLines.push(`- ${item.content}`);
    }
    if (memoryItems.length > 0) {
      summaryLines.push('## 长期事实与项目经验');
      for (const item of memoryItems.slice(0, 30)) {
        const projLabel = item.projectId ? `[${projectsById.get(item.projectId) ?? item.projectId}] ` : '';
        summaryLines.push(`- ${projLabel}${item.content}`);
      }
    }
    const summaryMd =
      summaryLines.length > 0
        ? summaryLines.join('\n').slice(0, MAX_MEMORY_PROMPT_CHARS)
        : '当前尚未生成记忆摘要。开启「启用记忆」与「自动学习」后，Sigma Desk 会从你的日常对话中沉淀偏好与经验。';

    try {
      fs.writeFileSync(this.userMdPath, userMd, 'utf-8');
      fs.writeFileSync(this.memoryMdPath, memoryMd, 'utf-8');
      fs.writeFileSync(this.summaryMdPath, `${summaryMd}\n`, 'utf-8');
    } catch {
      // ignore non-fatal markdown mirror write error
    }
  }

  public getSnapshot(): MemorySnapshot {
    const summary = fs.existsSync(this.summaryMdPath)
      ? fs.readFileSync(this.summaryMdPath, 'utf-8').trim()
      : '';
    return {
      items: this.data.items.map((i) => ({ ...i })),
      summary,
      memoryDir: this.memoryDir,
      lastLearnedAt: this.data.lastLearnedAt,
    };
  }

  public upsertMemory(input: {
    id?: string;
    kind: MemoryKind;
    content: string;
    projectId?: string;
    tags?: string[];
    source?: 'auto' | 'manual' | 'tool';
  }): { item: MemoryItem; deduplicated: boolean } {
    const cleaned = scrubMemorySecrets(input.content);
    if (!cleaned) {
      throw new Error('记忆内容不能为空');
    }
    const now = Date.now();
    const kind: MemoryKind =
      input.kind === 'user' || input.kind === 'project' ? input.kind : 'memory';
    const projectId = kind === 'project' ? input.projectId || undefined : undefined;
    const tags = Array.isArray(input.tags)
      ? Array.from(new Set(input.tags.map((t) => String(t || '').trim()).filter(Boolean)))
      : [];

    if (input.id) {
      const existing = this.data.items.find((i) => i.id === input.id);
      if (existing) {
        existing.kind = kind;
        existing.content = cleaned;
        existing.projectId = projectId;
        existing.tags = tags;
        existing.updatedAt = now;
        this.save();
        return { item: { ...existing }, deduplicated: false };
      }
    }

    const norm = normalizeTextForDedup(cleaned);
    const dup = this.data.items.find(
      (i) =>
        i.kind === kind &&
        (i.projectId ?? '') === (projectId ?? '') &&
        (normalizeTextForDedup(i.content) === norm ||
          (norm.length >= 10 &&
            (normalizeTextForDedup(i.content).includes(norm) ||
              norm.includes(normalizeTextForDedup(i.content)))))
    );
    if (dup) {
      if (cleaned.length > dup.content.length) {
        dup.content = cleaned;
      }
      dup.tags = Array.from(new Set([...(dup.tags ?? []), ...tags]));
      dup.updatedAt = now;
      this.save();
      return { item: { ...dup }, deduplicated: true };
    }

    const created: MemoryItem = {
      id: `mem_${crypto.randomBytes(6).toString('hex')}`,
      kind,
      content: cleaned,
      projectId,
      tags,
      source: input.source ?? 'manual',
      createdAt: now,
      updatedAt: now,
    };
    this.data.items.unshift(created);
    // Keep bounded curated memory (max 180 entries, Hermes-style bounded memory)
    if (this.data.items.length > 180) {
      this.data.items = this.data.items.slice(0, 180);
    }
    this.save();
    return { item: { ...created }, deduplicated: false };
  }

  public removeMemory(id: string): boolean {
    const before = this.data.items.length;
    this.data.items = this.data.items.filter((i) => i.id !== id);
    if (this.data.items.length === before) return false;
    this.save();
    return true;
  }

  public clearAllMemories(): void {
    this.data.items = [];
    this.data.learnedSessionMarkers = {};
    this.data.lastLearnedAt = undefined;
    this.save();
  }

  public searchMemories(query: string, projectId?: string, limit = 15): MemoryItem[] {
    const q = query.trim().toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    const candidates = this.data.items.filter(
      (i) => i.kind !== 'project' || !projectId || i.projectId === projectId
    );
    if (tokens.length === 0) return candidates.slice(0, limit).map((i) => ({ ...i }));
    return candidates
      .filter((i) => {
        const hay = `${i.content} ${(i.tags ?? []).join(' ')} ${i.kind}`.toLowerCase();
        return tokens.some((tok) => hay.includes(tok));
      })
      .slice(0, limit)
      .map((i) => ({ ...i }));
  }

  /**
   * Hermes-style cross-session search across Sigma Desk local .jsonl threads.
   */
  public searchPastSessions(
    query: string,
    projectId?: string,
    limit = 8
  ): Array<{
    threadId: string;
    title: string;
    projectName: string;
    updatedAt: number;
    snippet: string;
  }> {
    const cleaned = query.trim().toLowerCase();
    if (!cleaned) return [];
    const tokens = cleaned.split(/\s+/).filter(Boolean);
    const snapshot = this.store.getSnapshot();
    const projectsById = new Map(snapshot.projects.map((p) => [p.id, p.name]));
    const threads = [...snapshot.threads]
      .filter((t) => !projectId || t.projectId === projectId)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 60);

    const hits: Array<{
      threadId: string;
      title: string;
      projectName: string;
      updatedAt: number;
      snippet: string;
      score: number;
    }> = [];

    for (const thread of threads) {
      if (!thread.sessionFile || !fs.existsSync(thread.sessionFile)) continue;
      let raw = '';
      try {
        const st = fs.statSync(thread.sessionFile);
        if (st.size > 16 * 1024 * 1024) continue;
        raw = fs.readFileSync(thread.sessionFile, 'utf-8');
      } catch {
        continue;
      }
      const lines = raw.split(/\r?\n/);
      let bestSnippet = '';
      let score = 0;
      for (const line of lines) {
        if (!line.trim()) continue;
        // Fast string pre-filter before JSON.parse
        const lowerLine = line.toLowerCase();
        if (!tokens.some((tok) => lowerLine.includes(tok))) continue;
        try {
          const entry = JSON.parse(line);
          if (entry?.type !== 'message' || !entry.message) continue;
          const text = stripInjectedSystemBlocks(extractTextFromSessionContent(entry.message.content));
          if (!text) continue;
          const lowerText = text.toLowerCase();
          let matched = 0;
          let firstPos = -1;
          for (const tok of tokens) {
            const idx = lowerText.indexOf(tok);
            if (idx >= 0) {
              matched += 1;
              if (firstPos < 0 || idx < firstPos) firstPos = idx;
            }
          }
          if (matched > 0) {
            score += matched;
            if (!bestSnippet && firstPos >= 0) {
              const start = Math.max(0, firstPos - 80);
              const end = Math.min(text.length, firstPos + 220);
              bestSnippet = text.slice(start, end).replace(/\s+/g, ' ').trim();
            }
          }
        } catch {
          // ignore malformed line
        }
      }
      if (score > 0 && bestSnippet) {
        hits.push({
          threadId: thread.id,
          title: thread.title,
          projectName: projectsById.get(thread.projectId) ?? thread.projectId,
          updatedAt: thread.updatedAt,
          snippet: bestSnippet,
          score,
        });
      }
    }

    return hits
      .sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt)
      .slice(0, limit)
      .map(({ score: _s, ...rest }) => rest);
  }

  /**
   * Codex-style background/manual learning pass over recent sessions:
   * Scans new/updated session rollouts, respects `allowToolChatMemory`,
   * scrubs secrets, extracts lasting user preferences & project facts, and updates USER.md / MEMORY.md.
   */
  public learnFromRecentSessions(options?: {
    forceRescan?: boolean;
    maxThreads?: number;
  }): { scannedThreads: number; addedCount: number; updatedCount: number; totalMemories: number } {
    const settings = normalizeMemorySettings(this.store.getSettings().memory);
    const snapshot = this.store.getSnapshot();
    const markers = this.data.learnedSessionMarkers ?? {};
    const threads = [...snapshot.threads]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, options?.maxThreads ?? 24);

    let scannedThreads = 0;
    let addedCount = 0;
    let updatedCount = 0;

    for (const thread of threads) {
      if (!thread.sessionFile || !fs.existsSync(thread.sessionFile)) continue;
      let stat: fs.Stats;
      try {
        stat = fs.statSync(thread.sessionFile);
      } catch {
        continue;
      }
      const prevMtime = markers[thread.id] ?? 0;
      if (!options?.forceRescan && prevMtime >= stat.mtimeMs) continue;

      let raw = '';
      try {
        raw = fs.readFileSync(thread.sessionFile, 'utf-8');
      } catch {
        continue;
      }
      scannedThreads += 1;

      const lines = raw.split(/\r?\n/);
      let usedToolOrSearch = false;
      const userTexts: string[] = [];

      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const entry = JSON.parse(line);
          if (entry?.type !== 'message' || !entry.message) continue;
          const msg = entry.message;
          if (msg.role === 'assistant' && Array.isArray(msg.content)) {
            if (
              msg.content.some(
                (b: any) =>
                  b?.type === 'toolCall' &&
                  /(mcp|web_search|search_web|fetch|browser)/i.test(String(b.name || ''))
              )
            ) {
              usedToolOrSearch = true;
            }
          } else if (msg.role === 'user') {
            const text = extractTextFromSessionContent(msg.content);
            if (text) userTexts.push(text);
          }
        } catch {
          // ignore malformed line
        }
      }

      markers[thread.id] = stat.mtimeMs;
      if (usedToolOrSearch && !settings.allowToolChatMemory) {
        continue;
      }

      for (const txt of userTexts) {
        const candidates = extractCandidateMemoriesFromText(txt, thread.projectId);
        for (const cand of candidates) {
          const res = this.upsertMemory({
            kind: cand.kind,
            content: cand.content,
            projectId: cand.projectId,
            tags: cand.tags,
            source: usedToolOrSearch ? 'tool' : 'auto',
          });
          if (res.deduplicated) updatedCount += 1;
          else addedCount += 1;
        }
      }
    }

    this.data.learnedSessionMarkers = markers;
    this.data.lastLearnedAt = Date.now();
    this.save();

    return {
      scannedThreads,
      addedCount,
      updatedCount,
      totalMemories: this.data.items.length,
    };
  }

  /**
   * Imports bullet-point memories & lasting instructions from external CLI memory files
   * (Codex ~/.codex/memories/MEMORY.md & AGENTS.md, Claude ~/.claude/CLAUDE.md, Pi ~/.pi/agent/AGENTS.md)
   * into Sigma Desk's single unified memory store so switching CLIs never loses context.
   */
  public importExternalCliMemories(): {
    scannedFiles: string[];
    addedCount: number;
    updatedCount: number;
    totalMemories: number;
  } {
    const home = os.homedir();
    const codexHome = process.env.CODEX_HOME?.trim() || path.join(home, '.codex');
    const piHome = process.env.PI_CODING_AGENT_DIR?.trim() || path.join(home, '.pi', 'agent');
    const sources: Array<{ filePath: string; label: string; kind: MemoryKind }> = [
      { filePath: path.join(codexHome, 'memories', 'MEMORY.md'), label: 'Codex MEMORY.md', kind: 'memory' },
      { filePath: path.join(codexHome, 'memories', 'memory_summary.md'), label: 'Codex 记忆摘要', kind: 'memory' },
      { filePath: path.join(codexHome, 'AGENTS.md'), label: 'Codex AGENTS.md', kind: 'user' },
      { filePath: path.join(home, '.claude', 'CLAUDE.md'), label: 'Claude CLAUDE.md', kind: 'user' },
      { filePath: path.join(piHome, 'AGENTS.md'), label: 'Pi AGENTS.md', kind: 'user' },
    ];

    const scannedFiles: string[] = [];
    let addedCount = 0;
    let updatedCount = 0;

    for (const src of sources) {
      if (!fs.existsSync(src.filePath)) continue;
      let raw = '';
      try {
        raw = fs.readFileSync(src.filePath, 'utf-8');
      } catch {
        continue;
      }
      scannedFiles.push(src.label);
      const lines = raw.split(/\r?\n/);
      for (const line of lines) {
        const m = line.match(/^\s*(?:[-*]|\d+\.)\s+(.{6,240})$/);
        if (!m) continue;
        const text = m[1].replace(/\*\*([^*]+)\*\*/g, '$1').trim();
        if (!text || text.startsWith('_暂无') || text.startsWith('<!--')) continue;
        const res = this.upsertMemory({
          kind: src.kind,
          content: text,
          tags: ['跨CLI同步', src.label],
          source: 'auto',
        });
        if (res.deduplicated) updatedCount += 1;
        else addedCount += 1;
      }
    }

    return {
      scannedFiles,
      addedCount,
      updatedCount,
      totalMemories: this.data.items.length,
    };
  }

  /**
   * Builds bounded personalization + memory prompt block for injection into Pi and all external CLIs.
   */
  public formatPromptBlock(projectId?: string): { text: string; signature: string } {
    const memSettings = normalizeMemorySettings(this.store.getSettings().memory);
    const styleLines: string[] = [];

    if (memSettings.toneStyle === 'concise') styleLines.push('回复风格：尽量简明直接，减少寒暄与冗余铺垫。');
    else if (memSettings.toneStyle === 'professional') styleLines.push('回复风格：专业严谨、条理清晰、结论先行。');
    else if (memSettings.toneStyle === 'friendly') styleLines.push('回复风格：自然亲切、易于理解。');
    else if (memSettings.toneStyle === 'candid') styleLines.push('回复风格：直率客观，优先指出问题根因与潜在风险。');

    if (memSettings.structureStyle === 'structured') styleLines.push('排版偏好：多用清晰的标题层级、要点列表和表格。');
    else if (memSettings.structureStyle === 'narrative') styleLines.push('排版偏好：优先用连贯简洁的自然段说明，减少零碎列表。');

    if (memSettings.emojiStyle === 'less') styleLines.push('表情符号：尽量少用或不使用 Emoji。');
    else if (memSettings.emojiStyle === 'more') styleLines.push('表情符号：可适度使用 Emoji 增强视觉提示。');

    if (memSettings.visualAnswer === 'rich') styleLines.push('可视化偏好：遇到架构、流程或数据对比时，优先配 Mermaid 图表、表格或交互式 HTML 展示。');
    else if (memSettings.visualAnswer === 'minimal') styleLines.push('可视化偏好：保持纯文本与精简代码为主，除非明确要求否则少画图。');

    if (memSettings.referenceWritingStyle) {
      styleLines.push('写作风格：注意贴合用户在历史对话和当前项目文档中的表达风格与术语习惯。');
    }

    const memoryLines: string[] = [];
    if (memSettings.enabled) {
      const userItems = this.data.items.filter((i) => i.kind === 'user').slice(0, 18);
      const globalItems = this.data.items.filter((i) => i.kind === 'memory').slice(0, 18);
      const projectItems = projectId
        ? this.data.items.filter((i) => i.kind === 'project' && i.projectId === projectId).slice(0, 15)
        : [];

      if (userItems.length > 0) {
        memoryLines.push('### 用户偏好（USER.md）');
        for (const item of userItems) memoryLines.push(`- ${item.content}`);
      }
      if (projectItems.length > 0) {
        memoryLines.push('### 当前项目记忆');
        for (const item of projectItems) memoryLines.push(`- ${item.content}`);
      }
      if (globalItems.length > 0) {
        memoryLines.push('### 长期记忆（MEMORY.md）');
        for (const item of globalItems) memoryLines.push(`- ${item.content}`);
      }
    }

    const autoLearnHint =
      memSettings.enabled && memSettings.autoLearn
        ? '当用户明确表达长期偏好、纠偏要求或你总结出值得跨会话保留的项目/环境经验时，可主动调用 `sigma_memory_write` 沉淀（不要保存密钥/密码/临时一次性上下文）；需要回忆过往对话时可调用 `sigma_session_search` 或 `sigma_memory_read`。'
        : '';

    if (styleLines.length === 0 && memoryLines.length === 0 && !autoLearnHint) {
      return { text: '', signature: '' };
    }

    const body = [
      styleLines.length > 0 ? `## 个性化回复偏好\n${styleLines.map((l) => `- ${l}`).join('\n')}` : '',
      memoryLines.length > 0 ? memoryLines.join('\n') : '',
      autoLearnHint ? `## 自动学习与记忆更新\n${autoLearnHint}` : '',
    ]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, MAX_MEMORY_PROMPT_CHARS);

    const text = `<sigma_personalization_and_memory>\n${body}\n</sigma_personalization_and_memory>`;
    const signature = crypto.createHash('sha1').update(text).digest('hex').slice(0, 12);
    return { text, signature };
  }
}
