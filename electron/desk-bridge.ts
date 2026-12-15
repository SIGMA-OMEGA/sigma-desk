import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { BrowserControl } from './browser-control';
import type { BrowserToolLaunch } from './browser-protocol';
import { runMediaGeneration } from './media-gen';
import { pluginLibrary } from './plugin-catalog';
import type { MemoryManager } from './memory-manager';
import type { SkillsManager } from './skills-manager';
import type { AppStore } from './store';
import type { ManagedSkill, MemoryKind, SkillCliScope } from './types';

export interface DeskBridgeInfo {
  url: string;
  token: string;
}

interface BridgeRequestContext {
  threadId?: string;
  projectId?: string;
  projectPath?: string;
  engineId?: string;
}

type ScopeMode = 'global' | 'current_project' | 'specific_projects' | 'disabled';

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    const LIMIT = 2 * 1024 * 1024;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > LIMIT) {
        reject(new Error('请求体过大（超过 2MB 限制）'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf-8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(new Error('无效的 JSON 请求体'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function writeExtraSkillFiles(skillDir: string, files: Record<string, string>): string[] {
  const written: string[] = [];
  const root = path.resolve(skillDir);
  for (const [relRaw, content] of Object.entries(files)) {
    if (typeof content !== 'string') continue;
    const rel = String(relRaw || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
    if (!rel || rel.includes('..') || path.isAbsolute(rel)) continue;
    if (rel.toLowerCase() === 'skill.md') continue;
    const target = path.resolve(root, rel);
    if (!target.startsWith(`${root}${path.sep}`)) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, 'utf-8');
    written.push(rel);
  }
  return written;
}

function summarizeSkillScope(store: AppStore, skill: ManagedSkill, currentProjectId?: string) {
  const projects = store.getSnapshot().projects;
  const enabledProjectIds: string[] = [];
  const disabledProjectIds: string[] = [];
  for (const p of projects) {
    const ov = p.skillOverrides ?? {};
    if (skill.id in ov) {
      if (ov[skill.id]) enabledProjectIds.push(p.id);
      else disabledProjectIds.push(p.id);
    }
  }
  const projectScope = skill.enabled
    ? disabledProjectIds.length > 0
      ? 'global_with_exclusions'
      : 'global'
    : enabledProjectIds.length > 0
      ? 'specific_projects'
      : 'disabled';
  const curProject = currentProjectId ? store.getProject(currentProjectId) : undefined;
  const effectiveInCurrentProject = curProject
    ? skill.id in (curProject.skillOverrides ?? {})
      ? Boolean(curProject.skillOverrides?.[skill.id])
      : skill.enabled
    : skill.enabled;

  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    enabledGlobally: skill.enabled,
    projectScope,
    enabledProjectIds,
    effectiveInCurrentProject,
    cliScope: skill.cliScope === 'specific' ? 'specific' : 'all',
    targetEngines: Array.isArray(skill.targetEngines) ? skill.targetEngines : [],
    invocation: skill.disableModelInvocation ? 'manual' : 'auto',
    path: skill.path,
  };
}

function applyScopeMode(
  store: AppStore,
  skillsManager: SkillsManager,
  skill: ManagedSkill,
  opts: {
    scopeMode?: ScopeMode;
    projectIds?: string[];
    cliScope?: SkillCliScope;
    targetEngines?: string[];
    invocation?: 'auto' | 'manual';
    currentProjectId?: string;
  }
): ManagedSkill {
  const projects = store.getSnapshot().projects;
  let updatedSkill = skill;

  // 1. Update CLI scope & invocation mode if requested
  const patch: Record<string, any> = {};
  if (opts.cliScope === 'all' || opts.cliScope === 'specific') {
    patch.cliScope = opts.cliScope;
    patch.targetEngines =
      opts.cliScope === 'specific' && Array.isArray(opts.targetEngines)
        ? opts.targetEngines.map((e) => String(e || '').trim()).filter(Boolean)
        : [];
  }
  if (opts.invocation === 'auto' || opts.invocation === 'manual') {
    patch.disableModelInvocation = opts.invocation === 'manual';
  }

  // 2. Apply project/global scope mode
  const mode = opts.scopeMode;
  if (mode === 'global') {
    patch.enabled = true;
    for (const p of projects) {
      if (p.skillOverrides && skill.id in p.skillOverrides) {
        const nextOv = { ...p.skillOverrides };
        delete nextOv[skill.id];
        store.updateProject(p.id, { skillOverrides: nextOv });
      }
    }
  } else if (mode === 'disabled') {
    patch.enabled = false;
    for (const p of projects) {
      if (p.skillOverrides && skill.id in p.skillOverrides) {
        const nextOv = { ...p.skillOverrides };
        delete nextOv[skill.id];
        store.updateProject(p.id, { skillOverrides: nextOv });
      }
    }
  } else if (mode === 'current_project' || mode === 'specific_projects') {
    const targetIds = new Set<string>(
      mode === 'current_project'
        ? opts.currentProjectId
          ? [opts.currentProjectId]
          : []
        : Array.isArray(opts.projectIds)
          ? opts.projectIds.map((x) => String(x || '').trim()).filter(Boolean)
          : []
    );
    if (targetIds.size === 0 && opts.currentProjectId) {
      targetIds.add(opts.currentProjectId);
    }
    patch.enabled = false;
    for (const p of projects) {
      const nextOv = { ...(p.skillOverrides ?? {}) };
      if (targetIds.has(p.id)) {
        nextOv[skill.id] = true;
      } else if (skill.id in nextOv) {
        delete nextOv[skill.id];
      }
      store.updateProject(p.id, { skillOverrides: nextOv });
    }
  }

  if (Object.keys(patch).length > 0) {
    updatedSkill = skillsManager.updateSkill(skill.id, patch) ?? skill;
  }
  return updatedSkill;
}

async function searchGitHubSkills(query: string): Promise<Array<{ name: string; fullName: string; description: string; url: string; stars: number }>> {
  const cleaned = query.trim();
  if (!cleaned) return [];
  const q = encodeURIComponent(`${cleaned} SKILL.md OR "agent skill"`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch(
      `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=8`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Sigma-Desk-Skill-Finder',
        },
        signal: controller.signal,
      }
    );
    if (!resp.ok) return [];
    const data = (await resp.json()) as any;
    const items = Array.isArray(data?.items) ? data.items : [];
    return items.slice(0, 8).map((item: any) => ({
      name: String(item.name || ''),
      fullName: String(item.full_name || ''),
      description: String(item.description || ''),
      url: String(item.html_url || ''),
      stars: Number(item.stargazers_count) || 0,
    }));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export class DeskBridgeServer {
  private server: http.Server | null = null;
  private info: DeskBridgeInfo | null = null;
  private readonly browserTokens = new Map<string, string>();

  constructor(
    private readonly store: AppStore,
    private readonly skillsManager: SkillsManager,
    private readonly memoryManager: MemoryManager,
    private readonly onStoreChanged: (reason: string) => void,
    private readonly browserControl?: BrowserControl,
  ) {}

  public browserTool(threadId: string): BrowserToolLaunch | undefined {
    const thread = this.store.getThread(threadId);
    if (!this.info || !this.browserControl || !thread || thread.codeReview) return undefined;
    const token = crypto.randomBytes(24).toString('hex');
    this.browserTokens.set(token, threadId);
    return {
      name: 'sigma_desk_browser', command: process.execPath,
      args: [path.join(__dirname, 'browser-tool-mcp.cjs')],
      env: { SIGMA_BROWSER_URL: this.info.url, SIGMA_BROWSER_TOKEN: token, ELECTRON_RUN_AS_NODE: '1' },
      revoke: () => { this.browserTokens.delete(token); },
    };
  }

  public async start(): Promise<DeskBridgeInfo> {
    if (this.info) return this.info;
    const token = crypto.randomBytes(24).toString('hex');

    const server = http.createServer(async (req, res) => {
      try {
        const auth = String(req.headers.authorization || '');
        const pathname = (req.url || '').split('?')[0];
        const browserThreadId = pathname === '/api/browser/tool' && auth.startsWith('Bearer ')
          ? this.browserTokens.get(auth.slice(7)) : undefined;
        if (auth !== `Bearer ${token}` && !browserThreadId) {
          sendJson(res, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
          return;
        }

        const body = await readJsonBody(req);
        const ctx: BridgeRequestContext =
          body._ctx && typeof body._ctx === 'object' ? body._ctx : {};

        if (pathname === '/api/compaction/policy') {
          sendJson(res, 200, { ok: true, enhancedCompaction: this.store.getSettings().enhancedCompaction === true });
          return;
        }

        if (pathname === '/api/browser/tool') {
          const threadId = browserThreadId ?? ctx.threadId;
          const thread = typeof threadId === 'string' ? this.store.getThread(threadId) : undefined;
          if (!thread || (browserThreadId ? this.browserTokens.get(auth.slice(7)) !== browserThreadId : thread.projectId !== ctx.projectId) ||
            !this.browserControl || !body.input || typeof body.input !== 'object') {
            sendJson(res, 403, { ok: false, error: '当前会话无浏览器连接。' });
            return;
          }
          const controller = new AbortController();
          res.once('close', () => { if (!res.writableFinished) controller.abort(); });
          const value = await this.browserControl.run(thread.id, body.input, controller.signal);
          if (!res.destroyed) sendJson(res, 200, { ok: true, value });
          return;
        }

        if (pathname === '/api/media/generate-image') {
          const thread = typeof ctx.threadId === 'string' ? this.store.getThread(ctx.threadId) : undefined;
          if (!thread || thread.projectId !== ctx.projectId || thread.permissionMode === 'readonly') {
            sendJson(res, 403, { ok: false, error: '仅当前可写会话可以生成图片。' });
            return;
          }
          const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
          if (!prompt || prompt.length > 12000) {
            sendJson(res, 400, { ok: false, error: '请输入有效的生图提示词。' });
            return;
          }
          const settings = this.store.getSettings();
          if (settings.autoDetectMediaIntent === false) {
            sendJson(res, 403, { ok: false, error: '已关闭自动调用生图模型。请在聊天中使用 @image。' });
            return;
          }
          const model = typeof body.model === 'string' ? body.model.trim().toLowerCase() : '';
          const matches = model ? (settings.mediaModels ?? []).filter((item) => item.kind === 'image' &&
            [item.id, item.modelId, item.name].some((value) => value.toLowerCase() === model)) : [];
          if (model && matches.length !== 1) {
            sendJson(res, 400, { ok: false, error: matches.length
              ? `有多个生图配置使用「${body.model}」，请在设置中选择默认模型。`
              : `找不到生图模型「${body.model}」，请使用已配置的生图模型。` });
            return;
          }
          const controller = new AbortController();
          res.once('close', () => { if (!res.writableFinished) controller.abort(); });
          const result = await runMediaGeneration(this.store, {
            threadId: thread.id, kind: 'image', modelConfigId: matches[0]?.id, prompt,
          }, () => {}, { inAgentTurn: true, signal: controller.signal });
          if (!res.destroyed) {
            const assets = result.assets.map(({ filePath, fileName, mimeType }) => ({ filePath, fileName, mimeType }));
            sendJson(res, 200, { ...result, assets });
          }
          return;
        }

        if (pathname === '/api/skills/discover') {
          const query = String(body.query || '').trim().toLowerCase();
          const includeExternal = body.includeExternal !== false;
          const doGitHub = Boolean(body.searchGitHub);

          const allSkills = this.skillsManager.listSkills();
          const matchesQuery = (text: string) =>
            !query ||
            query
              .split(/\s+/)
              .filter(Boolean)
              .some((tok) => text.toLowerCase().includes(tok));

          const managedSkills = allSkills
            .filter((s) => matchesQuery(`${s.name} ${s.description}`))
            .map((s) => summarizeSkillScope(this.store, s, ctx.projectId));

          const installedPlugins = new Set(
            this.store.getPlugins().map((p) => p.id.toLowerCase())
          );
          const catalogPlugins = pluginLibrary
            .map((entry) => entry.info)
            .filter((info) =>
              matchesQuery(
                `${info.id} ${info.name} ${info.description} ${info.category} ${info.skills.map((s) => `${s.name} ${s.description}`).join(' ')}`
              )
            )
            .slice(0, 12)
            .map((info) => ({
              id: info.id,
              name: info.name,
              category: info.category,
              description: info.description,
              installed: installedPlugins.has(info.id.toLowerCase()),
              skills: info.skills,
            }));

          const externalSkills = includeExternal
            ? this.skillsManager
                .scanExternalSkills(ctx.projectPath || undefined)
                .filter((s) => matchesQuery(`${s.name} ${s.description} ${s.sourceLabel}`))
                .slice(0, 20)
            : [];

          const githubRepos = doGitHub && query ? await searchGitHubSkills(String(body.query || '')) : [];

          const activeProject = ctx.projectId ? this.store.getProject(ctx.projectId) : undefined;
          sendJson(res, 200, {
            ok: true,
            activeProject: activeProject
              ? { id: activeProject.id, name: activeProject.name, path: activeProject.path }
              : null,
            managedSkills,
            catalogPlugins,
            externalSkills,
            githubRepos,
          });
          return;
        }

        if (pathname === '/api/skills/save') {
          const name = String(body.name || '').trim();
          const description = String(body.description || '').trim();
          const mdBody = String(body.body || '').trim();
          if (!name || !description || !mdBody) {
            sendJson(res, 400, { ok: false, error: 'name、description 与 body 均不能为空' });
            return;
          }
          const overwrite = body.overwrite !== false;
          const existing = this.skillsManager
            .listSkills()
            .find((s) => s.name.toLowerCase() === name.toLowerCase());

          let saved: ManagedSkill;
          let action: 'created' | 'updated';
          if (existing && overwrite) {
            const updated = this.skillsManager.updateSkill(existing.id, {
              name,
              description,
              body: mdBody,
            });
            if (!updated) throw new Error(`更新技能失败: ${name}`);
            saved = updated;
            action = 'updated';
          } else {
            saved = this.skillsManager.createSkill({
              name,
              description,
              body: mdBody,
              enabled: true,
            });
            action = 'created';
          }

          let extraFilesWritten: string[] = [];
          if (body.files && typeof body.files === 'object' && !Array.isArray(body.files)) {
            extraFilesWritten = writeExtraSkillFiles(saved.path, body.files);
          }

          saved = applyScopeMode(this.store, this.skillsManager, saved, {
            scopeMode: body.scopeMode as ScopeMode | undefined,
            projectIds: Array.isArray(body.projectIds) ? body.projectIds : undefined,
            cliScope: body.cliScope as SkillCliScope | undefined,
            targetEngines: Array.isArray(body.targetEngines) ? body.targetEngines : undefined,
            invocation: body.invocation as 'auto' | 'manual' | undefined,
            currentProjectId: ctx.projectId,
          });

          this.onStoreChanged(`skill:${action}:${saved.name}`);
          sendJson(res, 200, {
            ok: true,
            action,
            extraFilesWritten,
            skill: summarizeSkillScope(this.store, saved, ctx.projectId),
          });
          return;
        }

        if (pathname === '/api/skills/scope') {
          const ref = String(body.skillIdOrName || '').trim();
          if (!ref) {
            sendJson(res, 400, { ok: false, error: '缺少 skillIdOrName' });
            return;
          }
          const found = this.skillsManager
            .listSkills()
            .find((s) => s.id === ref || s.name.toLowerCase() === ref.toLowerCase());
          if (!found) {
            sendJson(res, 404, { ok: false, error: `未找到技能: ${ref}` });
            return;
          }
          const updated = applyScopeMode(this.store, this.skillsManager, found, {
            scopeMode: body.scopeMode as ScopeMode | undefined,
            projectIds: Array.isArray(body.projectIds) ? body.projectIds : undefined,
            cliScope: body.cliScope as SkillCliScope | undefined,
            targetEngines: Array.isArray(body.targetEngines) ? body.targetEngines : undefined,
            invocation: body.invocation as 'auto' | 'manual' | undefined,
            currentProjectId: ctx.projectId,
          });
          this.onStoreChanged(`skill:scope:${updated.name}`);
          sendJson(res, 200, {
            ok: true,
            skill: summarizeSkillScope(this.store, updated, ctx.projectId),
          });
          return;
        }

        if (pathname === '/api/skills/import') {
          const source = String(body.source || '').trim();
          if (!source) {
            sendJson(res, 400, { ok: false, error: '缺少 source（本地路径或 GitHub URL）' });
            return;
          }
          let imported: ManagedSkill;
          if (/^https?:\/\//i.test(source)) {
            imported = await this.skillsManager.importFromGitHub(source);
          } else {
            imported = this.skillsManager.importFromPath(source, 'copy');
          }
          imported = applyScopeMode(this.store, this.skillsManager, imported, {
            scopeMode: (body.scopeMode as ScopeMode | undefined) ?? 'current_project',
            cliScope: (body.cliScope as SkillCliScope | undefined) ?? 'all',
            targetEngines: Array.isArray(body.targetEngines) ? body.targetEngines : undefined,
            invocation: (body.invocation as 'auto' | 'manual' | undefined) ?? 'auto',
            currentProjectId: ctx.projectId,
          });
          this.onStoreChanged(`skill:import:${imported.name}`);
          sendJson(res, 200, {
            ok: true,
            skill: summarizeSkillScope(this.store, imported, ctx.projectId),
          });
          return;
        }

        if (pathname === '/api/rules/save') {
          const name = String(body.name || '').trim();
          const content = String(body.content || '').trim();
          if (!name || !content) {
            sendJson(res, 400, { ok: false, error: '规则 name 与 content 不能为空' });
            return;
          }
          const scope = body.scope === 'project' ? 'project' : 'global';
          const existing = this.store
            .getRules()
            .find(
              (r) =>
                r.name.toLowerCase() === name.toLowerCase() &&
                r.scope === scope &&
                (scope === 'global' || r.projectId === ctx.projectId)
            );
          const saved = this.store.upsertRule({
            id: existing?.id,
            name,
            description: String(body.description || existing?.description || '').trim(),
            content,
            scope,
            projectId: scope === 'project' ? ctx.projectId : undefined,
            activation:
              body.activation === 'glob' || body.activation === 'manual' ? body.activation : 'always',
            globs: typeof body.globs === 'string' ? body.globs : existing?.globs,
            enabled: body.enabled !== false,
          });
          this.onStoreChanged(`rule:save:${saved.name}`);
          sendJson(res, 200, {
            ok: true,
            action: existing ? 'updated' : 'created',
            rule: saved,
          });
          return;
        }

        if (pathname === '/api/memory/read') {
          const query = String(body.query || '').trim();
          const snap = this.memoryManager.getSnapshot();
          const items = query
            ? this.memoryManager.searchMemories(query, ctx.projectId, Number(body.limit) || 20)
            : snap.items.slice(0, Number(body.limit) || 30);
          sendJson(res, 200, {
            ok: true,
            summary: snap.summary,
            totalCount: snap.items.length,
            items,
          });
          return;
        }

        if (pathname === '/api/memory/write') {
          const content = String(body.content || '').trim();
          if (!content) {
            sendJson(res, 400, { ok: false, error: '记忆 content 不能为空' });
            return;
          }
          const kind: MemoryKind =
            body.kind === 'user' || body.kind === 'project' ? body.kind : 'memory';
          const result = this.memoryManager.upsertMemory({
            id: typeof body.id === 'string' ? body.id : undefined,
            kind,
            content,
            projectId: kind === 'project' ? String(body.projectId || ctx.projectId || '') : undefined,
            tags: Array.isArray(body.tags) ? body.tags : undefined,
            source: 'auto',
          });
          this.onStoreChanged(`memory:write:${result.item.id}`);
          sendJson(res, 200, {
            ok: true,
            deduplicated: result.deduplicated,
            item: result.item,
          });
          return;
        }

        if (pathname === '/api/memory/delete') {
          const id = String(body.id || '').trim();
          if (!id) {
            sendJson(res, 400, { ok: false, error: '缺少记忆 id' });
            return;
          }
          const ok = this.memoryManager.removeMemory(id);
          if (ok) this.onStoreChanged(`memory:delete:${id}`);
          sendJson(res, 200, { ok });
          return;
        }

        if (pathname === '/api/memory/search-sessions') {
          const query = String(body.query || '').trim();
          const scopeAll = body.allProjects === true;
          const hits = this.memoryManager.searchPastSessions(
            query,
            scopeAll ? undefined : ctx.projectId || undefined,
            Number(body.limit) || 8
          );
          sendJson(res, 200, { ok: true, hits });
          return;
        }

        if (pathname === '/api/conversations/manage') {
          const action = String(body.action || 'list').trim();
          const snap = this.store.getSnapshot();
          if (action === 'list') {
            const targetProj = body.projectId || (body.allProjects ? '' : ctx.projectId || '');
            const threads = snap.threads
              .filter((t) => !targetProj || t.projectId === targetProj)
              .slice(0, Number(body.limit) || 30)
              .map((t) => ({
                id: t.id,
                title: t.title,
                projectId: t.projectId,
                engine: t.engine || 'pi',
                pinned: Boolean(t.pinned),
                updatedAt: t.updatedAt,
              }));
            sendJson(res, 200, { ok: true, threads });
            return;
          }
          if (action === 'create') {
            const pid = String(body.projectId || ctx.projectId || snap.projects[0]?.id || '');
            if (!pid) {
              sendJson(res, 400, { ok: false, error: '未找到目标项目' });
              return;
            }
            const created = this.store.createThread(
              pid,
              String(body.title || '新对话').trim(),
              undefined,
              typeof body.engine === 'string' ? body.engine : undefined
            );
            this.onStoreChanged(`thread:create:${created.id}`);
            sendJson(res, 200, { ok: true, thread: created });
            return;
          }
          if (action === 'rename') {
            const tid = String(body.threadId || '').trim();
            const title = String(body.title || '').trim();
            if (!tid || !title) {
              sendJson(res, 400, { ok: false, error: '缺少 threadId 或 title' });
              return;
            }
            const updated = this.store.updateThread(tid, { title });
            if (updated) this.onStoreChanged(`thread:rename:${tid}`);
            sendJson(res, 200, { ok: Boolean(updated), thread: updated });
            return;
          }
          if (action === 'pin') {
            const tid = String(body.threadId || '').trim();
            const updated = this.store.updateThread(tid, { pinned: body.pinned !== false });
            if (updated) this.onStoreChanged(`thread:pin:${tid}`);
            sendJson(res, 200, { ok: Boolean(updated), thread: updated });
            return;
          }
          sendJson(res, 400, { ok: false, error: `不支持的会话操作: ${action}` });
          return;
        }

        if (pathname === '/api/automations/save') {
          const name = String(body.name || '').trim();
          const prompt = String(body.prompt || '').trim();
          const projectId = String(body.projectId || ctx.projectId || this.store.getSnapshot().projects[0]?.id || '');
          if (!name || !prompt || !projectId) {
            sendJson(res, 400, { ok: false, error: 'name、prompt 与 projectId 不能为空' });
            return;
          }
          const saved = this.store.upsertAutomation({
            id: typeof body.id === 'string' ? body.id : undefined,
            name,
            description: String(body.description || '').trim(),
            projectId,
            prompt,
          });
          this.onStoreChanged(`automation:save:${saved.id}`);
          sendJson(res, 200, { ok: true, automation: saved });
          return;
        }

        sendJson(res, 404, { ok: false, error: `Unknown bridge endpoint: ${pathname}` });
      } catch (err: any) {
        if (!res.destroyed) sendJson(res, 500, { ok: false, error: err?.message || String(err) });
      }
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });

    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    this.server = server;
    this.info = {
      url: `http://127.0.0.1:${port}`,
      token,
    };
    return this.info;
  }

  public getInfo(): DeskBridgeInfo | null {
    return this.info;
  }

  public stop(): void {
    this.browserTokens.clear();
    try {
      this.server?.close();
    } catch {
      // ignore
    }
    this.server = null;
    this.info = null;
  }
}
