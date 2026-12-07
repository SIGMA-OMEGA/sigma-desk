import type { AgentEngine, AppSettings, PiModel } from './types/pi';

export interface ChatPreference {
  model?: Pick<PiModel, 'provider' | 'id'>;
  thinkingLevel?: string;
}

export interface RecentChatPreferences {
  engine?: AgentEngine;
  byEngine: Record<AgentEngine, ChatPreference>;
}

export function preferredChatEngine(recent: RecentChatPreferences, settings?: AppSettings): AgentEngine {
  const providers = settings?.cliProviders;
  if (!providers?.length) return recent.engine === 'pi' ? recent.engine : settings?.defaultEngine ?? 'pi';
  const enabled = providers.filter((provider) => provider.enabled);
  return [recent.engine, settings?.defaultEngine].find((id) => enabled.some((provider) => provider.id === id))
    ?? enabled[0]?.id ?? settings?.defaultEngine ?? 'pi';
}

export function sameChatModel(a?: ChatPreference['model'] | null, b?: ChatPreference['model'] | null): boolean {
  return Boolean(a && b && a.provider === b.provider && a.id === b.id);
}

export function matchingChatModel(models: PiModel[], model?: ChatPreference['model']): PiModel | undefined {
  return model && models.find((entry) => sameChatModel(entry, model));
}

export function draftThinkingLevels(
  model: PiModel | null, cachedModel: PiModel | null, levels: string[], preference?: ChatPreference,
): string[] {
  if (model?.supportedEfforts?.length) return model.supportedEfforts;
  if (!model || sameChatModel(cachedModel, model)) return levels;
  if (model.reasoning === false) return ['off'];
  const choices = model.reasoning && levels.length <= 1 ? ['off', 'minimal', 'low', 'medium', 'high'] : levels;
  const lastLevel = sameChatModel(model, preference?.model) ? preference?.thinkingLevel : undefined;
  return lastLevel && !choices.includes(lastLevel) ? [...choices, lastLevel] : choices;
}

interface ChatState {
  model?: PiModel;
  thinkingLevel?: string;
}

export async function applyChatPreference(
  preference: ChatPreference,
  models: PiModel[],
  initialState: ChatState | null | undefined,
  initialLevels: string[] | undefined,
  command: (payload: Record<string, unknown>) => Promise<(ChatState & { levels?: string[] }) | null | undefined>,
) {
  let state = initialState;
  let levels = initialLevels;
  const preferredModel = matchingChatModel(models, preference.model);
  if (preferredModel && !sameChatModel(state?.model, preferredModel)) {
    await command({ type: 'set_model', provider: preferredModel.provider, modelId: preferredModel.id });
    [state, levels] = await Promise.all([
      command({ type: 'get_state' }),
      command({ type: 'get_available_thinking_levels' })
        .then((res) => Array.isArray(res?.levels) ? res.levels : undefined).catch(() => undefined),
    ]);
  }
  const level = preference.thinkingLevel;
  const activeModel = matchingChatModel(models, state?.model) ?? state?.model;
  const supported = activeModel?.supportedEfforts?.length ? activeModel.supportedEfforts : levels;
  if (level && level !== state?.thinkingLevel && (
    supported?.length ? supported.includes(level) : level === 'off' || activeModel?.reasoning
  )) {
    await command({ type: 'set_thinking_level', level });
    state = await command({ type: 'get_state' });
  }
  return { state, levels };
}
