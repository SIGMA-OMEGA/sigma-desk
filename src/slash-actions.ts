export type BuiltinSlashIcon =
  | 'btw'
  | 'goal'
  | 'compact'
  | 'schedule'
  | 'browser'
  | 'plan'
  | 'grill-me'
  | 'teamwork'
  | 'learn'
  | 'boost'
  | 'review';

export interface BuiltinSlashActionDef {
  name: BuiltinSlashIcon;
  description: string;
  immediate?: boolean;
  requiresArg?: boolean;
  gitOnly?: boolean;
}

export const BUILTIN_SLASH_ACTIONS: readonly BuiltinSlashActionDef[] = [
  {
    name: 'btw',
    description: '发起侧边对话，不打断主对话。',
  },
  {
    name: 'goal',
    description: '持续执行，直到指定目标完全达成。',
    requiresArg: true,
  },
  {
    name: 'compact',
    description: '立即压缩当前会话（总结历史内容以释放上下文窗口）。',
    immediate: true,
  },
  {
    name: 'schedule',
    description: '按周期计划或一次性定时执行指令。',
  },
  {
    name: 'browser',
    description: '调用浏览器智能体处理网页任务。',
    requiresArg: true,
  },
  {
    name: 'plan',
    description: '执行任务前先制定详细计划。',
    requiresArg: true,
  },
  {
    name: 'grill-me',
    description: '通过交互式问答对齐方案细节。',
    requiresArg: true,
  },
  {
    name: 'teamwork',
    description: '调用多智能体协作团队自主完成大型项目。',
    requiresArg: true,
  },
  {
    name: 'learn',
    description: '复盘近期的成功经验或修正，沉淀为可复用的技能或规则。',
  },
  {
    name: 'boost',
    description: '调用深度思考与多视角严谨验证模式处理复杂任务。',
    requiresArg: true,
  },
  {
    name: 'review',
    description: '选择 Git 变更范围并发起 AI 代码审查。',
    immediate: true,
    gitOnly: true,
  },
];

export interface ParsedSlashAction {
  kind:
    | 'btw'
    | 'compact'
    | 'review'
    | 'schedule-view'
    | 'prompt';
  command: BuiltinSlashIcon;
  arg: string;
  expandedPrompt?: string;
  enableAgentTeam?: boolean;
}

export function parseBuiltinSlashCommand(rawText: string): ParsedSlashAction | null {
  const trimmed = rawText.trim();
  const match = trimmed.match(/^\/(btw|goal|compact|schedule|browser|plan|grill-me|teamwork|learn|boost|review)(?:\s+([\s\S]*))?$/i);
  if (!match) return null;

  const command = match[1].toLowerCase() as BuiltinSlashIcon;
  const arg = (match[2] ?? '').trim();

  if (command === 'btw') {
    return { kind: 'btw', command, arg };
  }
  if (command === 'compact') {
    return { kind: 'compact', command, arg };
  }
  if (command === 'review') {
    return { kind: 'review', command, arg };
  }
  if (command === 'schedule' && !arg) {
    return { kind: 'schedule-view', command, arg: '' };
  }

  switch (command) {
    case 'goal':
      return {
        kind: 'prompt',
        command,
        arg,
        expandedPrompt: arg
          ? `[目标模式 /goal] 请先用步骤规划拆解目标，然后持续自主推进、分步执行并自我排查修复，直到以下目标完全达成并经过充分验证后再汇报最终结果：\n\n${arg}`
          : `[目标模式 /goal] 请围绕当前对话的既定目标持续推进并完成全部验证，直到目标完全达成。`,
      };
    case 'schedule':
      return {
        kind: 'prompt',
        command,
        arg,
        expandedPrompt: `[定时与周期计划 /schedule] 请根据以下需求解析执行频率（Cron 或一次性定时）和任务内容，并在确认清晰后使用自动化工具（sigma_save_automation）保存或给出完整配置方案：\n\n${arg}`,
      };
    case 'browser':
      return {
        kind: 'prompt',
        command,
        arg,
        expandedPrompt: arg
          ? `[浏览器任务 /browser] 请优先使用浏览器代理工具（sigma_browser）查看或操作已绑定标签页/内置网页，完成以下网页任务：\n\n${arg}`
          : `[浏览器任务 /browser] 请先列出当前可用的浏览器标签页并确认需要操作的页面。`,
      };
    case 'plan':
      return {
        kind: 'prompt',
        command,
        arg,
        expandedPrompt: arg
          ? `[先规划后执行 /plan] 请先充分调研上下文与相关文件，给出一份清晰、可执行的分步方案（包含关键边界与风险），暂不直接修改文件或执行变更，待我确认后再动手：\n\n${arg}`
          : `[先规划后执行 /plan] 请先针对当前任务整理一份清晰的分步执行计划，待我确认后再实施。`,
      };
    case 'grill-me':
      return {
        kind: 'prompt',
        command,
        arg,
        expandedPrompt: arg
          ? `[方案访谈对齐 /grill-me] 请先不要直接实施，而是通过交互式问答（优先使用 sigma_ask_user，每次 1–2 个高价值问题并给出推荐选项）逐项和我对齐核心需求、边界条件与设计取舍，确认达成一致后再进入执行：\n\n${arg}`
          : `[方案访谈对齐 /grill-me] 请通过交互式问答（优先使用 sigma_ask_user）逐项帮我梳理当前方案的关键设计决策，待对齐后再执行。`,
      };
    case 'teamwork':
      return {
        kind: 'prompt',
        command,
        arg,
        enableAgentTeam: true,
        expandedPrompt: arg
          ? `[多智能体团队协作 /teamwork] 请以多智能体协作方式拆分并推进以下大型任务（合理分工调研、规划、实现与验证），汇总各环节产出并做最终一致性校验：\n\n${arg}`
          : `[多智能体团队协作 /teamwork] 请以多智能体协作方式拆解当前复杂任务并协同完成。`,
      };
    case 'learn':
      return {
        kind: 'prompt',
        command,
        arg,
        expandedPrompt: arg
          ? `[复盘沉淀 /learn] 请结合近期对话中的成功经验、排查结论或用户修正，针对以下主题提炼为可复用的技能（sigma_save_skill）、规则（sigma_save_rule）或长期记忆（sigma_memory_write），先简述拟沉淀内容并在合适时落盘：\n\n${arg}`
          : `[复盘沉淀 /learn] 请复盘本次对话中近期解决的关键问题、配置经验或用户纠偏，提炼出值得长期复用的技能（sigma_save_skill）、规则（sigma_save_rule）或长期记忆（sigma_memory_write），先向我简要确认再落盘。`,
      };
    case 'boost':
      return {
        kind: 'prompt',
        command,
        arg,
        expandedPrompt: arg
          ? `[深度编排与严谨验证 /boost] 请启用深度思考与多视角审视模式处理以下复杂任务：先系统拆解问题并评估备选方案及边界风险，实施后从功能、边界与回归多角度进行严谨验证再交付结论：\n\n${arg}`
          : `[深度编排与严谨验证 /boost] 请对当前复杂任务进行深度剖析、多视角方案比选与严谨验证。`,
      };
  }
}

export function resolveThreadMentionsInPrompt(
  text: string,
  threads: ReadonlyArray<{ id: string; title: string }>
): string {
  if (!text.includes('@会话:')) return text;
  const refs: string[] = [];
  const seen = new Set<string>();
  const re = /@会话:([^\s\n]+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const slug = match[1].trim();
    if (!slug) continue;
    const found = threads.find(
      (t) =>
        t.id === slug ||
        t.title.replace(/\s+/g, '-') === slug ||
        t.title === slug
    );
    if (found && !seen.has(found.id)) {
      seen.add(found.id);
      refs.push(`- 历史会话「${found.title}」（threadId: ${found.id}）`);
    }
  }
  if (refs.length === 0) return text;
  return `${text}\n\n[引用的历史会话上下文，可使用 sigma_session_search 检索相关记录]\n${refs.join('\n')}`;
}
