import type { ThreadRuntimeData } from './types/pi';

export function compactionStatus(runtime?: ThreadRuntimeData) {
  const active = runtime?.messages.findLast(m => m.role === 'assistant' && m.isStreaming);
  const usage = runtime?.stats?.contextUsage;
  const latest = runtime?.messages.findLast(m => m.role !== 'compaction');
  const limit = runtime?.currentModel?.contextWindow ?? usage?.contextWindow;
  const overLimit = !runtime?.isStreaming && !runtime?.isCompacting &&
    usage?.tokens != null && limit && limit > 0 && usage.tokens >= limit;
  return {
    continueId: !active && !runtime?.isStreaming && !runtime?.isCompacting && !runtime?.pendingDialogs?.length &&
      latest?.role === 'assistant' && latest.truncation === 'text' && !latest.isError ? latest.id : undefined,
    waiting: runtime?.isStreaming && !runtime.isCompacting && !active,
    inlineId: runtime?.isCompacting ? active?.id : undefined,
    standalone: runtime?.isCompacting && !active,
    warning: overLimit
      ? `当前对话约 ${usage.tokens!.toLocaleString()} 个 token，已达到当前模型的 ${limit.toLocaleString()} 上限。建议新建聊天，或切回上下文更长的模型。`
      : undefined,
  };
}
