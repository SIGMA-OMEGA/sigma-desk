import type { AssistantStep, ToolActivity, UIMessage } from './types/pi';

export type CodexToolKind = 'command' | 'edit' | 'read' | 'search' | 'image_view' | 'other';
export type CodexIconKind = 'wrench' | 'terminal' | 'edit' | 'search' | 'file' | 'image';

const IMAGE_FILE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|svg)$/i;
const IMAGE_VIEW_TOOL_NAME_RE =
  /^(?:view_image|view_images|image_view|imageview|local_image_view|read_image|inspect_image)$/;
const READ_FILE_TOOL_NAME_RE = /^(?:read|read_file|view_file|cat)$/;

function collectToolImagePaths(tool: ToolActivity): string[] {
  const args = tool.args ?? {};
  const rawPaths: string[] = [];
  for (const key of ['path', 'Path', 'file_path', 'filePath', 'file', 'image_path', 'imagePath']) {
    const v = args[key];
    if (typeof v === 'string' && v.trim()) rawPaths.push(v.trim());
  }
  if (Array.isArray(args.paths)) {
    for (const v of args.paths) {
      if (typeof v === 'string' && v.trim()) rawPaths.push(v.trim());
    }
  }
  return rawPaths;
}

export function isImageViewTool(tool: ToolActivity): boolean {
  const name = (tool.name || '').toLowerCase().replace(/[\s-]+/g, '_');
  if (IMAGE_VIEW_TOOL_NAME_RE.test(name)) return true;
  if (READ_FILE_TOOL_NAME_RE.test(name)) {
    const paths = collectToolImagePaths(tool);
    if (paths.some((p) => IMAGE_FILE_EXT_RE.test(p.replace(/[#?].*$/, '')))) return true;
    if (Array.isArray(tool.images) && tool.images.length > 0) return true;
  }
  return false;
}

export interface ViewedImageEntry {
  key: string;
  filePath?: string;
  fileName: string;
  dataUrl?: string;
  mimeType?: string;
}

export function extractViewedImageEntries(tools: ToolActivity[]): ViewedImageEntry[] {
  const entries: ViewedImageEntry[] = [];
  const seen = new Set<string>();

  const normalizeKey = (rawPath: string) => {
    const clean = rawPath.replace(/\\/g, '/').replace(/\/+/g, '/').trim();
    return /^[A-Za-z]:\//.test(clean) ? clean.toLowerCase() : clean;
  };

  for (const tool of tools) {
    const paths = collectToolImagePaths(tool).filter(
      (p) => IMAGE_FILE_EXT_RE.test(p.replace(/[#?].*$/, '')) || IMAGE_VIEW_TOOL_NAME_RE.test((tool.name || '').toLowerCase().replace(/[\s-]+/g, '_'))
    );
    const embedded = Array.isArray(tool.images) ? tool.images : [];

    if (embedded.length > 0) {
      embedded.forEach((img, idx) => {
        const fp = img.filePath || paths[idx];
        const key = fp ? normalizeKey(fp) : `${tool.id}_img_${idx}`;
        if (seen.has(key)) return;
        seen.add(key);
        entries.push({
          key,
          filePath: fp,
          fileName: img.name || (fp ? baseFileName(fp) : `图像 ${entries.length + 1}`),
          dataUrl: `data:${img.mimeType || 'image/png'};base64,${img.data}`,
          mimeType: img.mimeType || 'image/png',
        });
      });
      continue;
    }

    for (const fp of paths) {
      const key = normalizeKey(fp);
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({
        key,
        filePath: fp,
        fileName: baseFileName(fp),
      });
    }
  }
  return entries;
}

export function compactRunText(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/\n(?:[ \t]*\n)+/g, '\n').trim();
}

export function flushRunCommentary(message: UIMessage): void {
  const trimmed = compactRunText(message.text);
  if (!trimmed) {
    message.text = '';
    return;
  }
  const steps = message.steps ?? [];
  const lastCommentary = [...steps].reverse().find((step) => step.kind === 'commentary');
  if (lastCommentary && compactRunText(lastCommentary.text ?? '') === trimmed) {
    message.text = '';
    return;
  }
  message.steps = [
    ...steps,
    { kind: 'commentary', id: `note_${steps.length}`, text: message.text },
  ];
  message.text = '';
}

/** Some CLI adapters send all streamed prose again at turn end as one text block. */
export function removeRunCommentaryEcho(text: string, steps: AssistantStep[] = []): string {
  const prefix = steps.filter((step) => step.kind === 'commentary' && !step.id.startsWith('progress_'))
    .map((step) => step.text).join('');
  return prefix && text.startsWith(prefix) ? text.slice(prefix.length).trimStart() : text;
}

export function applyCommentaryEvent(
  message: UIMessage,
  event: { itemId: string; delta?: string; content?: string; pendingText?: string }
): void {
  const id = `commentary_${event.itemId}`;
  const steps = [...(message.steps ?? [])];
  const index = steps.findIndex((step) => step.id === id);
  const previousText = index < 0 ? '' : steps[index].text ?? '';
  const step: AssistantStep = {
    kind: 'commentary',
    id,
    text: event.content ?? previousText + (event.delta ?? ''),
    isStreaming: event.content === undefined,
  };
  if (index < 0) steps.push(step);
  else steps[index] = step;
  message.steps = steps;
  if (event.pendingText && message.text.endsWith(event.pendingText)) {
    message.text = message.text.slice(0, -event.pendingText.length);
  }
}

type LogEntry =
  | { kind: 'thought' | 'commentary'; id: string; text: string; isStreaming?: boolean }
  | { kind: 'tools'; id: string; tools: ToolActivity[] }
  | { kind: 'image_views'; id: string; tools: ToolActivity[] }
  | { kind: 'compaction'; id: string };

export function groupRunLog({ steps, thinking, tools = [] }: Pick<UIMessage, 'steps' | 'thinking' | 'tools'>): LogEntry[] {
  const entries: LogEntry[] = [];
  const toolById = new Map(tools.map((tool) => [tool.id, tool]));
  const hasThought = steps?.some((step) => step.kind === 'thought' && step.text?.trim());

  const appendTool = (id: string) => {
    const tool = toolById.get(id);
    if (!tool) return;
    toolById.delete(id);
    const targetKind = isImageViewTool(tool) ? 'image_views' : 'tools';
    const last = entries[entries.length - 1];
    if (last?.kind === targetKind) last.tools.push(tool);
    else entries.push({ kind: targetKind, id: `${targetKind === 'image_views' ? 'images' : 'tools'}_${id}`, tools: [tool] });
  };

  if (!hasThought && thinking?.trim()) {
    entries.push({ kind: 'thought', id: 'fallback_thought', text: compactRunText(thinking) });
  }
  for (const step of steps ?? []) {
    if (step.kind === 'tool') {
      if (step.toolId) appendTool(step.toolId);
    } else if (step.kind === 'compaction') {
      entries.push({ kind: 'compaction', id: step.id });
    } else if (step.text?.trim()) {
      // Public updates are Markdown. Keep paragraph breaks and fenced blocks intact.
      const text = step.kind === 'thought' ? compactRunText(step.text) : step.text.trim();
      entries.push({ kind: step.kind, id: step.id, text, ...(step.isStreaming ? { isStreaming: true } : {}) });
    }
  }
  // Older sessions may only have an unsequenced list of tools.
  for (const id of toolById.keys()) appendTool(id);
  return entries;
}

function operationLabel(tool: ToolActivity): string {
  const name = tool.name.toLowerCase().replace(/[\s-]+/g, '_');
  const args = tool.args ?? {};
  if (/^(web_search|search_web|websearch|read_url_content)$/.test(name)) return '搜索网页';
  if (/^(read|read_file|view_file|view_file_outline|view_code_item|cat)$/.test(name)) return '读取文件';
  if (/^(write|write_file|write_to_file|edit|edit_file|multi_edit|replace|replace_file_content|multi_replace_file_content|patch|apply_patch|filechange)$/.test(name)) return '编辑文件';
  if (/^(grep|grep_search|search|find|find_by_name|find_files|glob|ls|list|list_dir|list_files)$/.test(name)) return '检索文件';
  if (/^(bash|shell|exec|run_command|command|terminal|powershell|cmd|commandexecution)$/.test(name) ||
      typeof args.command === 'string' || typeof args.CommandLine === 'string') return '运行命令';
  if (/^(codemode|code_mode|execute_code|code_execution|run_script|run_workflow)$/.test(name)) return '执行脚本';
  if (/^(update_steps|update_focus|update_plan|todo_write|todowrite|write_todos)$/.test(name)) return '更新任务步骤';
  return '调用工具';
}

export function summarizeRunOperations(tools: ToolActivity[]) {
  const labels = [...new Set(tools.map(operationLabel))];
  let running = 0;
  let failed = 0;
  for (const tool of tools) {
    if (tool.status === 'running') running++;
    if (tool.status === 'error') failed++;
  }
  return { labels, running, failed };
}

function singleLineTrunc(raw: string, maxLen = 78): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}...` : clean;
}

function baseFileName(filePath: string): string {
  const clean = filePath.replace(/\\/g, '/').replace(/\/+$/, '');
  const parts = clean.split('/');
  return parts[parts.length - 1] || clean;
}

function countNonEmptyLines(text: string): number {
  if (!text) return 0;
  return text.replace(/\r\n?/g, '\n').split('\n').length;
}

export function classifyCodexToolKind(tool: ToolActivity): CodexToolKind {
  if (isImageViewTool(tool)) {
    return 'image_view';
  }
  const name = (tool.name || '').toLowerCase().replace(/[\s-]+/g, '_');
  const args = tool.args ?? {};
  if (/^(write|write_file|write_to_file|edit|edit_file|multi_edit|replace|replace_file_content|multi_replace_file_content|patch|apply_patch|filechange)$/.test(name)) {
    return 'edit';
  }
  if (
    /^(bash|shell|exec|run_command|command|terminal|powershell|cmd|commandexecution)$/.test(name) ||
    typeof args.command === 'string' ||
    typeof args.CommandLine === 'string' ||
    typeof args.cmd === 'string'
  ) {
    return 'command';
  }
  if (/^(read|read_file|view_file|view_file_outline|view_code_item|cat)$/.test(name)) {
    return 'read';
  }
  if (/^(grep|grep_search|search|find|find_by_name|find_files|glob|ls|list|list_dir|list_files|web_search|search_web|websearch|read_url_content)$/.test(name)) {
    return 'search';
  }
  return 'other';
}

export function extractCodexCommandText(tool: ToolActivity): string {
  const args = tool.args ?? {};
  const raw =
    (typeof args.command === 'string' && args.command) ||
    (typeof args.CommandLine === 'string' && args.CommandLine) ||
    (typeof args.cmd === 'string' && args.cmd) ||
    '';
  return raw.replace(/\s+/g, ' ').trim();
}

export function extractCodexEditInfo(tool: ToolActivity): {
  fileName: string;
  filePath: string;
  added?: number;
  removed?: number;
} | null {
  const args = tool.args ?? {};
  const rawPath =
    (typeof args.path === 'string' && args.path) ||
    (typeof args.Path === 'string' && args.Path) ||
    (typeof args.file_path === 'string' && args.file_path) ||
    (typeof args.TargetFile === 'string' && args.TargetFile) ||
    (typeof args.file === 'string' && args.file) ||
    '';
  if (!rawPath) return null;

  let added: number | undefined;
  let removed: number | undefined;
  if (typeof args.oldText === 'string' || typeof args.newText === 'string') {
    removed = countNonEmptyLines(String(args.oldText ?? ''));
    added = countNonEmptyLines(String(args.newText ?? ''));
  } else if (typeof args.old_string === 'string' || typeof args.new_string === 'string') {
    removed = countNonEmptyLines(String(args.old_string ?? ''));
    added = countNonEmptyLines(String(args.new_string ?? ''));
  } else if (typeof args.Target === 'string' || typeof args.Replacement === 'string') {
    removed = countNonEmptyLines(String(args.Target ?? ''));
    added = countNonEmptyLines(String(args.Replacement ?? ''));
  } else if (Array.isArray(args.Edits)) {
    let a = 0;
    let r = 0;
    for (const e of args.Edits) {
      if (e && typeof e === 'object') {
        r += countNonEmptyLines(String(e.Target ?? ''));
        a += countNonEmptyLines(String(e.Replacement ?? ''));
      }
    }
    added = a;
    removed = r;
  } else if (typeof args.content === 'string' || typeof args.Content === 'string') {
    added = countNonEmptyLines(String(args.content ?? args.Content ?? ''));
    removed = 0;
  }

  return {
    filePath: rawPath,
    fileName: baseFileName(rawPath),
    added,
    removed,
  };
}

/** Matches Codex Desktop finished duration: "用时 7分钟 28秒" / "用时 28秒" */
export function formatCodexDuration(ms: number): string {
  const totalSec = Math.max(1, Math.round(ms / 1000));
  if (totalSec < 60) return `用时 ${totalSec}秒`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return sec > 0 ? `用时 ${min}分钟 ${sec}秒` : `用时 ${min}分钟`;
}

/** Extracts a concise Codex-style thinking headline if the thought starts with a bold/short title. */
export function extractThoughtHeadline(text: string): string | null {
  const clean = compactRunText(text);
  if (!clean) return null;
  const firstLine = clean.split('\n')[0].trim();
  const boldMatch = firstLine.match(/^\*\*([^*]{2,64})\*\*/);
  if (boldMatch) return boldMatch[1].trim();
  if (firstLine.length <= 56 && !/[。！？.!?]$/.test(firstLine)) {
    return firstLine;
  }
  return null;
}

export interface CodexGroupSummary {
  iconKind: CodexIconKind;
  text: string;
  isRunning: boolean;
}

const WEB_SEARCH_TOOL_NAME_RE = /^(?:web_search|search_web|websearch|read_url_content)$/;

function isWebSearchTool(tool: ToolActivity): boolean {
  return WEB_SEARCH_TOOL_NAME_RE.test((tool.name || '').toLowerCase().replace(/[\s-]+/g, '_'));
}

/** Matches Codex Desktop single-line group headers (Images 1–12 & 14) */
export function formatCodexGroupSummary(tools: ToolActivity[]): CodexGroupSummary {
  const runningTool = [...tools].reverse().find((t) => t.status === 'running');
  if (runningTool) {
    const kind = classifyCodexToolKind(runningTool);
    if (kind === 'edit') {
      return { iconKind: 'edit', text: '正在编辑文件', isRunning: true };
    }
    if (kind === 'command') {
      const cmd = extractCodexCommandText(runningTool);
      if (cmd) {
        return {
          iconKind: 'terminal',
          text: `正在运行 ${singleLineTrunc(cmd, 66)}`,
          isRunning: true,
        };
      }
      return { iconKind: 'wrench', text: '处理中', isRunning: true };
    }
    if (kind === 'search') {
      return {
        iconKind: 'search',
        text: isWebSearchTool(runningTool) ? '正在搜索网页' : '正在搜索',
        isRunning: true,
      };
    }
    if (kind === 'read') {
      return { iconKind: 'file', text: '正在读取文件', isRunning: true };
    }
    return { iconKind: 'wrench', text: '处理中', isRunning: true };
  }

  let hasEdit = false;
  let hasCommand = false;
  let hasRead = false;
  let hasSearch = false;
  let hasWebSearch = false;
  for (const t of tools) {
    const kind = classifyCodexToolKind(t);
    if (kind === 'edit') hasEdit = true;
    else if (kind === 'command') hasCommand = true;
    else if (kind === 'read') hasRead = true;
    else if (kind === 'search') {
      if (isWebSearchTool(t)) hasWebSearch = true;
      else hasSearch = true;
    }
  }

  if (hasEdit && hasCommand) {
    return { iconKind: 'edit', text: '编辑了文件运行了命令', isRunning: false };
  }
  if (hasCommand && hasWebSearch) {
    return { iconKind: 'terminal', text: '运行了命令已搜索网页', isRunning: false };
  }
  if (hasEdit) {
    return { iconKind: 'edit', text: '编辑了文件', isRunning: false };
  }
  if (hasCommand) {
    if (tools.length === 1) {
      const only = tools[0];
      const cmd = extractCodexCommandText(only);
      if (cmd && typeof only.durationMs === 'number' && only.durationMs >= 1000) {
        const secs = Math.max(1, Math.round(only.durationMs / 1000));
        return {
          iconKind: 'terminal',
          text: `已在 ${secs}s 内运行 ${singleLineTrunc(cmd, 66)}`,
          isRunning: false,
        };
      }
    }
    return { iconKind: 'terminal', text: '运行了命令', isRunning: false };
  }
  if (hasRead && (hasSearch || hasWebSearch)) {
    return { iconKind: 'search', text: '检索并读取了文件', isRunning: false };
  }
  if (hasWebSearch && !hasSearch) {
    return { iconKind: 'search', text: '已搜索网页', isRunning: false };
  }
  if (hasRead) {
    return { iconKind: 'file', text: '读取了文件', isRunning: false };
  }
  if (hasSearch || hasWebSearch) {
    return { iconKind: 'search', text: '搜索了文件', isRunning: false };
  }
  return { iconKind: 'wrench', text: '已完成处理', isRunning: false };
}

export function runningMediaKind(message: Pick<UIMessage, 'isStreaming' | 'mediaProgress' | 'tools'>) {
  if (!message.isStreaming) return;
  if (message.mediaProgress) return message.mediaProgress.kind;
  for (const tool of message.tools ?? []) {
    if (tool.status !== 'running') continue;
    const kind = mediaGenerationToolKind(tool);
    if (kind) return kind;
  }
}

export function mediaGenerationToolKind(tool: Pick<ToolActivity, 'name'>): 'image' | 'video' | undefined {
  // Only explicit tool identities can open the media progress UI.
  const name = tool.name.trim().split(/__|[.:/]/).at(-1)?.toLowerCase();
  if (/^(?:sigma_generate_image|generate_image|generateimage|image_gen|image_generation|imagegeneration)$/.test(name ?? '')) return 'image';
  if (/^(?:sigma_generate_video|generate_video|generatevideo|video_gen|video_generation|videogeneration|create_video)$/.test(name ?? '')) return 'video';
}

export interface CodexToolItemDisplay {
  iconKind: CodexIconKind;
  prefix?: string;
  text: string;
  fileName?: string;
  added?: number;
  removed?: number;
  isRunning: boolean;
}

/** Matches Codex Desktop expanded vertical-rail lines (Images 2, 3, 10) */
export function formatCodexToolItem(tool: ToolActivity): CodexToolItemDisplay {
  const kind = classifyCodexToolKind(tool);
  const isRunning = tool.status === 'running';
  const isError = tool.status === 'error';

  if (kind === 'edit') {
    const info = extractCodexEditInfo(tool);
    if (info) {
      return {
        iconKind: 'edit',
        prefix: isRunning ? '正在编辑' : '已编辑',
        text: info.fileName,
        fileName: info.fileName,
        added: info.added,
        removed: info.removed,
        isRunning,
      };
    }
    return {
      iconKind: 'edit',
      text: isRunning ? '正在编辑文件' : '已编辑文件',
      isRunning,
    };
  }

  if (kind === 'command') {
    const cmd = extractCodexCommandText(tool) || tool.name;
    const preview = singleLineTrunc(cmd, 82);
    return {
      iconKind: 'terminal',
      text: isError ? `命令执行失败（${preview}）` : preview,
      isRunning,
    };
  }

  const args = tool.args ?? {};
  const rawPath =
    (typeof args.path === 'string' && args.path) ||
    (typeof args.Path === 'string' && args.Path) ||
    (typeof args.file_path === 'string' && args.file_path) ||
    '';

  if (kind === 'read') {
    return {
      iconKind: 'file',
      prefix: isRunning ? '正在读取' : '已读取',
      text: rawPath ? baseFileName(rawPath) : '文件',
      fileName: rawPath ? baseFileName(rawPath) : undefined,
      isRunning,
    };
  }

  if (kind === 'search') {
    const query =
      (typeof args.query === 'string' && args.query) ||
      (typeof args.pattern === 'string' && args.pattern) ||
      (typeof args.Query === 'string' && args.Query) ||
      '';
    return {
      iconKind: 'search',
      text: query ? `${isRunning ? '正在搜索' : '搜索'} ${singleLineTrunc(query, 64)}` : isRunning ? '正在搜索' : '搜索了文件',
      isRunning,
    };
  }

  return {
    iconKind: 'wrench',
    text: singleLineTrunc(tool.name || '处理中', 64),
    isRunning,
  };
}
