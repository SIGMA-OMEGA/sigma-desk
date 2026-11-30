import type { ManagedSkill, ToolActivity } from './types/pi';

function normalizePath(value: string) {
  return value.replaceAll('\\', '/').replace(/\/{2,}/g, '/').toLowerCase();
}

function markdownPath(path: string) {
  const normalized = normalizePath(path).replace(/\/$/, '');
  return normalized.endsWith('.md') ? normalized : `${normalized}/skill.md`;
}

export function nativeSkillInvocation(text: string) {
  return text.match(/^<skill name="([a-z0-9._-]+)" location="([^"]+)">\r?\n[\s\S]*?\r?\n<\/skill>(?:\r?\n\r?\n([\s\S]*))?$/i);
}

export function observedSkills(
  invokedSkill: string | undefined,
  tools: ToolActivity[],
  catalog: ManagedSkill[],
): string[] {
  const names = new Set<string>();
  if (invokedSkill) names.add(invokedSkill);
  for (const skill of catalog) {
    const path = markdownPath(skill.path);
    if (tools.some((tool) => {
      if (tool.status !== 'done' || !tool.output) return false;
      const args = tool.args ?? {};
      if (/^(?:read|read_file|read_text_file)$/i.test(tool.name)) {
        const file = args.path ?? args.file_path ?? args.filePath;
        return typeof file === 'string' && normalizePath(file) === path;
      }
      if (!/^(?:bash|shell|exec_command|terminal)$/i.test(tool.name) || typeof args.command !== 'string') return false;
      return /\b(?:get-content|gc|cat|type|sed|head)\b/i.test(args.command) &&
        normalizePath(args.command).includes(path) &&
        tool.output.split(/\r?\n/).slice(0, 24).some((line) =>
          line.match(/^\s*name:\s*["']?([a-z0-9._-]+)["']?\s*$/i)?.[1]?.toLowerCase() === skill.name.toLowerCase());
    })) names.add(skill.name);
  }
  return [...names];
}
