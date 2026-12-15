function tokenCount(value: unknown): number | undefined {
  if (typeof value !== 'number' && typeof value !== 'string') return;
  const count = Number(value);
  return Number.isSafeInteger(count) && count > 0 ? count : undefined;
}

// Local catalogues and remote provider lists use the same Pi model fields.
// Leave unknown limits unset so Pi can apply its defaults.
export function modelImportFields(item: Record<string, unknown>) {
  const meta = item.meta as { n_ctx?: unknown } | undefined;
  const provider = item.top_provider as { context_length?: unknown; max_completion_tokens?: unknown } | undefined;
  const contextWindow = tokenCount(meta?.n_ctx ?? item.context_length ?? item.context_window ??
    item.contextWindow ?? item.max_model_len ?? item.inputTokenLimit ?? provider?.context_length);
  const maxTokens = tokenCount(item.max_output_tokens ?? item.max_completion_tokens ??
    item.max_tokens ?? item.maxTokens ?? item.outputTokenLimit ?? provider?.max_completion_tokens);
  return {
    reasoning: true,
    ...(contextWindow ? { contextWindow } : {}),
    ...(maxTokens ? { maxTokens } : {}),
  };
}
