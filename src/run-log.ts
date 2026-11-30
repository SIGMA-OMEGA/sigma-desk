import type { AssistantStep, ToolActivity, UIMessage } from './types/pi';

export function compactRunText(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/\n(?:[ \t]*\n)+/g, '\n').trim();
}

export function flushRunCommentary(message: UIMessage): void {
  if (!message.text.trim()) return;
  const steps = message.steps ?? [];
  message.steps = [
    ...steps,
    { kind: 'commentary', id: `note_${steps.length}`, text: message.text },
  ];
  message.text = '';
}

/** Some CLI adapters send all streamed prose again at turn end as one text block. */
export function removeRunCommentaryEcho(text: string, steps: AssistantStep[] = []): string {
  const prefix = steps.filter((step) => step.kind === 'commentary').map((step) => step.text).join('');
  return prefix && text.startsWith(prefix) ? text.slice(prefix.length).trimStart() : text;
}

type LogEntry =
  | { kind: 'thought' | 'commentary'; id: string; text: string }
  | { kind: 'tools'; id: string; tools: ToolActivity[] };

export function groupRunLog({ steps, thinking, tools = [] }: Pick<UIMessage, 'steps' | 'thinking' | 'tools'>): LogEntry[] {
  const entries: LogEntry[] = [];
  const toolById = new Map(tools.map((tool) => [tool.id, tool]));
  const hasThought = steps?.some((step) => step.kind === 'thought' && step.text?.trim());

  const appendTool = (id: string) => {
    const tool = toolById.get(id);
    if (!tool) return;
    toolById.delete(id);
    const last = entries[entries.length - 1];
    if (last?.kind === 'tools') last.tools.push(tool);
    else entries.push({ kind: 'tools', id: `tools_${id}`, tools: [tool] });
  };

  if (!hasThought && thinking?.trim()) {
    entries.push({ kind: 'thought', id: 'fallback_thought', text: compactRunText(thinking) });
  }
  for (const step of steps ?? []) {
    if (step.kind === 'tool') {
      if (step.toolId) appendTool(step.toolId);
    } else if (step.text?.trim()) {
      entries.push({ kind: step.kind, id: step.id, text: compactRunText(step.text) });
    }
  }
  // Older sessions may only have an unsequenced list of tools.
  for (const id of toolById.keys()) appendTool(id);
  return entries;
}

function operationLabel(tool: ToolActivity): string {
  const name = tool.name.toLowerCase().replace(/[\s-]+/g, '_');
  const args = tool.args ?? {};
  if (/^(web_search|search_web|websearch)$/.test(name)) return '搜索网页';
  if (/^(read|read_file|view_file|cat)$/.test(name)) return '读取文件';
  if (/^(write|write_file|edit|edit_file|replace|patch|apply_patch|filechange)$/.test(name)) return '编辑文件';
  if (/^(grep|search|find|glob|ls|list)$/.test(name)) return '检索文件';
  if (/^(bash|shell|exec|run_command|command|terminal|powershell|cmd|commandexecution)$/.test(name) ||
      typeof args.command === 'string' || typeof args.CommandLine === 'string') return '运行命令';
  if (/^(update_steps|update_plan|todo_write|todowrite|write_todos)$/.test(name)) return '更新任务步骤';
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
