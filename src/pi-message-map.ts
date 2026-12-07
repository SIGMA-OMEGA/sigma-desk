import type { AssistantStep, PlanChecklistItem, ToolActivity, UIMessage } from './types/pi';
import { nativeSkillInvocation } from './skill-activity';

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
    { output: string; isError: boolean; images: Array<{ data: string; mimeType: string }> }
  >();

  for (const m of rawMessages) {
    if (m?.role === 'toolResult' && m.toolCallId) {
      toolResultByCallId.set(m.toolCallId, {
        output: extractTextFromContent(m.content),
        isError: Boolean(m.isError),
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
      const text = extractTextFromContent(lastToolIndex < 0 ? m.content : m.content.slice(lastToolIndex + 1));
      const thinking = extractThinkingFromContent(m.content);
      const tools: ToolActivity[] = [];
      const toolImages: Array<{ data: string; mimeType: string }> = [];
      const turnSteps: AssistantStep[] = [];
      let turnPlanSteps: PlanChecklistItem[] | undefined;

      if (Array.isArray(m.content)) {
        for (let bIdx = 0; bIdx < m.content.length; bIdx++) {
          const b = m.content[bIdx];
          if (b?.type === 'thinking' && typeof b.thinking === 'string' && b.thinking.trim()) {
            turnSteps.push({ kind: 'thought', id: `hist_th_${i}_${bIdx}`, text: b.thinking });
          } else if (b?.type === 'text' && bIdx < lastToolIndex && typeof b.text === 'string' && b.text.trim()) {
            turnSteps.push({ kind: 'commentary', id: `hist_note_${i}_${bIdx}`, text: b.text });
          } else if (b?.type === 'toolCall') {
            const res = toolResultByCallId.get(b.id);
            const id = b.id || `tc_${i}_${bIdx}`;
            const toolArgs = b.arguments ?? {};
            tools.push({
              id,
              name: b.name || 'tool',
              args: toolArgs,
              status: res ? (res.isError ? 'error' : 'done') : 'done',
              output: res?.output,
            });
            if (
              /^(update_steps|update_plan|todo_write|todowrite|write_todos)$/i.test(
                String(b.name || '')
              ) &&
              toolArgs &&
              typeof toolArgs === 'object'
            ) {
              const parsedSteps = normalizePlanSteps(
                (toolArgs as any).steps ||
                  (toolArgs as any).plan ||
                  (toolArgs as any).todos ||
                  (toolArgs as any).entries
              );
              if (parsedSteps.length > 0) turnPlanSteps = parsedSteps;
            }
            if (res?.images?.length) toolImages.push(...res.images);
            turnSteps.push({ kind: 'tool', id: `hist_st_${id}`, toolId: id });
          }
        }
      }

      const turnDurationMs =
        lastUserTs != null && typeof m.timestamp === 'number' && m.timestamp > lastUserTs
          ? Math.max(1000, m.timestamp - lastUserTs)
          : undefined;

      // Merge consecutive assistant tool-loop turns into one clean Codex timeline turn
      const prev = result[result.length - 1];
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
        mergedSteps.push(...turnSteps);
        prev.thinking = [prev.thinking, thinking].filter(Boolean).join('\n\n');
        prev.tools = [...(prev.tools ?? []), ...tools];
        prev.steps = mergedSteps;
        if (turnPlanSteps && turnPlanSteps.length > 0) {
          prev.planSteps = turnPlanSteps;
        }
        if (toolImages.length > 0) {
          prev.images = [...(prev.images ?? []), ...toolImages];
        }
        prev.timestamp = m.timestamp ?? prev.timestamp;
        if (turnDurationMs != null) prev.durationMs = turnDurationMs;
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
          role: 'assistant',
          text,
          thinking,
          tools,
          steps: turnSteps.length > 0 ? turnSteps : undefined,
          planSteps: turnPlanSteps,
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