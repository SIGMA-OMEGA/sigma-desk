import type { AssistantStep, PlanChecklistItem, ToolActivity, UIMessage } from './types/pi';
import { nativeSkillInvocation } from './skill-activity';
import { isImageViewTool } from './run-log';

// Matched by the Pi core extension. Do not interpolate untrusted response text.
export const CONTINUE_TEXT = '请从上条回答中断处接着写，只补充剩余内容，不重复前文，不调用工具或再次执行操作。';

export function truncationOf(message: any): UIMessage['truncation'] {
  const reason = message.stopReason ?? message.finish_reason;
  if (reason !== 'length' && reason !== 'max_tokens') return;
  if (lastToolBlockIndex(message.content) !== -1 || message.tool_calls?.length || message.function_call) return 'tool';
  return extractAssistantReply(message.content).trim() ? 'text' : 'empty';
}

export function extractTextFromContent(content: any): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('');
}

export function lastToolBlockIndex(content: unknown): number {
  if (!Array.isArray(content)) return -1;
  for (let i = content.length - 1; i >= 0; i--) {
    if (content[i]?.type === 'toolCall') return i;
  }
  return -1;
}

function isCommentaryBlock(block: any, index: number, lastToolIndex: number): boolean {
  if (block?.type !== 'text') return false;
  if (block.sigmaPhase === 'commentary') return true;
  if (block.sigmaPhase === 'partial_answer' || block.sigmaPhase === 'final_answer') return false;
  return index < lastToolIndex;
}

export function extractAssistantReply(content: any): string {
  if (!Array.isArray(content)) return extractTextFromContent(content);
  const lastToolIndex = lastToolBlockIndex(content);
  return extractTextFromContent(content.filter((block, index) => !isCommentaryBlock(block, index, lastToolIndex)));
}

export function extractThinkingFromContent(content: any): string {
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b && b.type === 'thinking' && typeof b.thinking === 'string')
    .map((b) => b.thinking)
    .join('\n');
}

export function normalizePlanSteps(raw: any): PlanChecklistItem[] {
  if (!Array.isArray(raw)) return [];
  const out: PlanChecklistItem[] = [];
  for (const s of raw) {
    const title = String(s?.title || s?.step || s?.content || '').trim();
    if (!title) continue;
    const rawSt = String(s?.status || 'pending').toLowerCase();
    const status: PlanChecklistItem['status'] =
      rawSt === 'completed' || rawSt === 'done'
        ? 'done'
        : rawSt === 'in_progress' || rawSt === 'inprogress' || rawSt === 'running'
          ? 'in_progress'
          : rawSt === 'failed' || rawSt === 'error'
            ? 'failed'
            : rawSt === 'skipped' || rawSt === 'cancelled'
              ? 'skipped'
              : 'pending';
    out.push({ title, status });
  }
  return out;
}

export function applyToolPlan(
  turn: Pick<UIMessage, 'planSteps' | 'steps'>,
  tool: ToolActivity
): void {
  if (!/^(update_steps|update_plan|todo_write|todowrite|write_todos)$/i.test(tool.name)) return;
  const args = tool.args ?? {};
  const nextPlan = normalizePlanSteps(args.steps || args.plan || args.todos || args.entries);
  if (!nextPlan.length) return;
  const previous = turn.planSteps?.find((step) => step.status === 'in_progress')?.title;
  const active = nextPlan.find((step) => step.status === 'in_progress')?.title;
  turn.planSteps = nextPlan;
  if (tool.name !== 'update_steps' || !active || active === previous) return;

  const steps = [...(turn.steps ?? [])];
  const toolIndex = steps.findIndex((step) => step.toolId === tool.id);
  const insertAt = toolIndex < 0 ? steps.length : toolIndex;
  const preceding = steps.slice(0, insertAt).findLast((step) => step.kind !== 'thought');
  const id = `progress_${tool.id}`;
  if (preceding?.kind === 'commentary' || steps.some((step) => step.id === id)) return;
  const commentary = typeof args.commentary === 'string' ? args.commentary.trim() : '';
  steps.splice(insertAt, 0, { kind: 'commentary', id, text: commentary || active });
  turn.steps = steps;
}

export function extractImagesFromContent(content: any): Array<{ data: string; mimeType: string }> {
  if (!Array.isArray(content)) return [];
  return content
    .filter((b) => b && b.type === 'image' && typeof b.data === 'string')
    .map((b) => ({ data: b.data, mimeType: b.mimeType || 'image/png' }));
}

/**
 * Rebuilds the chat timeline from persisted Pi session messages (local JSONL cache
 * or `get_transcript`). Consecutive assistant tool-loop entries are merged into one
 * visual turn, mirroring the live streaming timeline.
 *
 * IMPORTANT: an empty trailing assistant entry (`stopReason: 'error' | 'aborted'`,
 * `content: []`) must never erase the answer text / error state of the turn it is
 * merged into, otherwise reopening a finished chat loses its output.
 */
export function mapPiAgentMessagesToUI(rawMessages: any[]): UIMessage[] {
  const result: UIMessage[] = [];
  const toolResultByCallId = new Map<
    string,
    { output: string; isError: boolean; durationMs?: number; images: Array<{ data: string; mimeType: string }> }
  >();

  for (const m of rawMessages) {
    if (m?.role === 'toolResult' && m.toolCallId) {
      toolResultByCallId.set(m.toolCallId, {
        output: extractTextFromContent(m.content),
        isError: Boolean(m.isError),
        durationMs: typeof m.sigmaDurationMs === 'number' ? m.sigmaDurationMs : undefined,
        images: extractImagesFromContent(m.content),
      });
    }
  }

  let lastUserTs: number | null = null;
  let lastAssistantStopReason: string | undefined;

  for (let i = 0; i < rawMessages.length; i++) {
    const m = rawMessages[i];
    if (!m || m.role === 'system' || m.role === 'toolResult') continue;

    if (m.role === 'user') {
      const ts = m.timestamp ?? Date.now();
      const text = extractTextFromContent(m.content);
      lastUserTs = typeof m.timestamp === 'number' ? m.timestamp : null;
      result.push({
        id: `hist_u_${i}_${m.timestamp ?? i}`,
        role: 'user',
        text,
        invokedSkill: m.sigmaInvokedSkill ?? nativeSkillInvocation(text)?.[1],
        images: extractImagesFromContent(m.content),
        timestamp: ts,
      });
    } else if (m.role === 'assistant') {
      lastAssistantStopReason = m.stopReason;
      const lastToolIndex = lastToolBlockIndex(m.content);
      const text = extractAssistantReply(m.content);
      const thinking = extractThinkingFromContent(m.content);
      const tools: ToolActivity[] = [];
      const toolImages: Array<{ data: string; mimeType: string }> = [];
      const prev = result.at(-1);
      const run: { steps: AssistantStep[]; planSteps?: PlanChecklistItem[] } = {
        steps: [],
        planSteps: prev?.role === 'assistant' ? prev.planSteps : undefined,
      };

      if (Array.isArray(m.content)) {
        for (let bIdx = 0; bIdx < m.content.length; bIdx++) {
          const b = m.content[bIdx];
          if (b?.type === 'thinking' && typeof b.thinking === 'string' && b.thinking.trim()) {
            run.steps.push({ kind: 'thought', id: `hist_th_${i}_${bIdx}`, text: b.thinking });
          } else if (isCommentaryBlock(b, bIdx, lastToolIndex) && typeof b.text === 'string' && b.text.trim()) {
            run.steps.push({ kind: 'commentary', id: `hist_note_${i}_${bIdx}`, text: b.text });
          } else if (b?.type === 'toolCall') {
            const res = toolResultByCallId.get(b.id);
            const id = b.id || `tc_${i}_${bIdx}`;
            const toolArgs = b.arguments ?? {};
            const tool: ToolActivity = {
              id,
              name: b.name || 'tool',
              args: toolArgs,
              status: res ? (res.isError ? 'error' : 'done') : 'done',
              output: res?.output,
              durationMs: res?.durationMs,
              images: res?.images?.length ? res.images : undefined,
            };
            tools.push(tool);
            applyToolPlan(run, tool);
            if (res?.images?.length && !isImageViewTool(tool)) toolImages.push(...res.images);
            run.steps.push({ kind: 'tool', id: `hist_st_${id}`, toolId: id });
          }
        }
      }

      const turnDurationMs =
        lastUserTs != null && typeof m.timestamp === 'number' && m.timestamp > lastUserTs
          ? Math.max(1000, m.timestamp - lastUserTs)
          : undefined;

      // Merge consecutive assistant tool-loop turns into one clean Codex timeline turn
      if (prev?.role === 'assistant' && (prev.tools?.length || prev.steps?.some((step) => step.kind === 'compaction'))) {
        const mergedSteps = [...(prev.steps ?? [])];
        if (text.trim()) {
          // A later non-empty answer demotes the previous answer to run commentary.
          if (prev.text.trim()) {
            mergedSteps.push({
              kind: 'commentary',
              id: `hist_mid_${i}`,
              text: prev.text.trim(),
            });
          }
          prev.text = text;
        }
        // Empty tails (error / aborted with content: []) keep the existing answer text.
        mergedSteps.push(...run.steps);
        prev.thinking = [prev.thinking, thinking].filter(Boolean).join('\n\n');
        prev.tools = [...(prev.tools ?? []), ...tools];
        prev.steps = mergedSteps;
        prev.planSteps = run.planSteps;
        if (toolImages.length > 0) {
          prev.images = [...(prev.images ?? []), ...toolImages];
        }
        prev.timestamp = m.timestamp ?? prev.timestamp;
        if (turnDurationMs != null) prev.durationMs = turnDurationMs;
        prev.truncation = truncationOf(m);
        if (m.stopReason === 'error') {
          prev.isError = true;
          prev.errorMessage = m.errorMessage;
        } else if (m.stopReason !== 'aborted') {
          prev.isError = false;
          prev.errorMessage = undefined;
        }
        if (Array.isArray(m.content) && m.content.length > 0) {
          prev.modelLabel = m.responseModel || m.model || prev.modelLabel;
        }
      } else {
        result.push({
          id: `hist_a_${i}_${m.timestamp ?? i}`,
          truncation: truncationOf(m),
          role: 'assistant',
          text,
          thinking,
          tools,
          steps: run.steps.length > 0 ? run.steps : undefined,
          planSteps: run.planSteps,
          images: toolImages.length > 0 ? toolImages : undefined,
          timestamp: m.timestamp ?? Date.now(),
          durationMs: turnDurationMs,
          isError: m.stopReason === 'error',
          errorMessage: m.errorMessage,
          modelLabel: m.responseModel || m.model,
        });
      }
    } else if (m.role === 'bashExecution') {
      result.push({
        id: `hist_b_${i}_${m.timestamp ?? i}`,
        role: 'bash',
        text: m.output ?? '',
        bashCommand: m.command ?? '',
        bashExitCode: m.exitCode,
        timestamp: m.timestamp ?? Date.now(),
      });
    } else if (m.role === 'compactionSummary') {
      const id = `hist_c_${i}_${m.timestamp ?? i}`;
      const prev = result.at(-1);
      // JSONL compactions don't carry the live reason. A tool loop or an error followed
      // by an assistant retry can continue across this boundary without splitting the card.
      let continuesAfterError = false;
      if (prev?.role === 'assistant' && lastAssistantStopReason === 'error') {
        for (let j = i + 1; j < rawMessages.length; j++) {
          const role = rawMessages[j]?.role;
          if (role !== 'assistant' && role !== 'user' && role !== 'bashExecution') continue;
          continuesAfterError = role === 'assistant';
          break;
        }
      }
      if (prev?.role === 'assistant' && (lastAssistantStopReason === 'toolUse' || continuesAfterError)) {
        prev.steps = [...(prev.steps ?? []), { kind: 'compaction', id }];
      } else {
        result.push({ id, role: 'compaction', text: '', timestamp: m.timestamp ?? Date.now() });
      }
    }
  }
  return result;
}
