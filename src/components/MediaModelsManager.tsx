import React, { useId, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  MediaModelConfig,
  MediaModelKind,
  MediaModelProtocol,
} from '../types/pi';
import {
  MEDIA_PROTOCOL_OPTIONS,
  inferMediaProtocol,
  mediaBaseUrl,
  normalizeReusedMediaBaseUrl,
} from '../../electron/media-provider';

type ChatProviders = Record<string, { name?: string; baseUrl?: string }>;

interface MediaModelsManagerProps {
  kind: MediaModelKind;
  settings: AppSettings;
  chatProviders: ChatProviders;
  onSaveAppSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onNotify: (msg: string) => void;
}

type ModelDraft = Pick<
  MediaModelConfig,
  'id' | 'name' | 'modelId' | 'defaultAspectRatio' | 'defaultResolution' | 'defaultDuration'
> & { protocol?: MediaModelProtocol };

interface ProviderDraft {
  name: string;
  connectionMode: 'reuse' | 'manual';
  reuseChatProviderId: string;
  baseUrl: string;
  apiKey: string;
  protocolOverride?: MediaModelProtocol;
}

interface ProviderGroup {
  id: string;
  name: string;
  connectionMode: 'reuse' | 'manual';
  reuseChatProviderId: string;
  baseUrl: string;
  apiKey: string;
  protocolOverride?: MediaModelProtocol;
  models: MediaModelConfig[];
}

interface CatalogModel {
  id: string;
  name?: string;
}

const ASPECT_OPTIONS = ['1:1', '16:9', '9:16', '4:3', '3:4', '21:9'];
const RESOLUTION_OPTIONS = { image: ['1K', '2K', '4K'], video: ['768P', '1080P', '2K'] };

function formatMediaModelLabel(model: Pick<MediaModelConfig, 'name' | 'modelId'>): string {
  const n = (model.name || '').trim();
  const id = (model.modelId || '').trim();
  if (!n || n === id) return id;
  return `${n} (${id})`;
}

function getProtocolLabel(kind: MediaModelKind, protocol: MediaModelProtocol): string {
  return (
    MEDIA_PROTOCOL_OPTIONS[kind].find((o) => o.value === protocol)?.label || protocol
  );
}

function groupModels(models: MediaModelConfig[]): ProviderGroup[] {
  const groups: ProviderGroup[] = [];
  for (const model of models) {
    const isReuse = Boolean(
      !model.apiKey && (model.reuseProviderId || model.reuseBaseUrlProviderId)
    );
    const reuseChatProviderId = isReuse
      ? model.reuseProviderId || model.reuseBaseUrlProviderId || ''
      : '';
    const name =
      model.providerName ||
      reuseChatProviderId ||
      mediaBaseUrl(model.baseUrl)?.hostname ||
      model.baseUrl;
    const apiKey = model.apiKey || '';
    const group = groups.find((entry) =>
      model.providerId
        ? entry.id === model.providerId
        : !entry.models[0].providerId &&
          entry.name === name &&
          entry.baseUrl === model.baseUrl &&
          entry.apiKey === apiKey &&
          entry.reuseChatProviderId === reuseChatProviderId
    );
    if (group) {
      group.models.push(model);
    } else {
      groups.push({
        id: model.providerId || model.id,
        name,
        connectionMode: isReuse ? 'reuse' : 'manual',
        reuseChatProviderId,
        baseUrl: model.baseUrl,
        apiKey,
        protocolOverride: model.protocolAuto ? undefined : model.protocol,
        models: [model],
      });
    }
  }
  return groups;
}

interface ProviderEditorProps {
  kind: MediaModelKind;
  group?: ProviderGroup;
  currentDefault?: string;
  chatProviders: ChatProviders;
  onSave: (provider: ProviderDraft, models: ModelDraft[], defaultId?: string) => Promise<void>;
  onClose: () => void;
}

function MediaProviderEditor({
  kind,
  group,
  currentDefault,
  chatProviders,
  onSave,
  onClose,
}: ProviderEditorProps) {
  const fieldId = useId();
  const existingProviderIds = Object.keys(chatProviders);
  const defaultReuseId = existingProviderIds.find((id) =>
    Boolean(mediaBaseUrl(chatProviders[id]?.baseUrl ?? ''))
  ) || existingProviderIds[0] || '';

  const [provider, setProvider] = useState<ProviderDraft>(() => {
    if (group) {
      return {
        name: group.name,
        connectionMode: group.connectionMode,
        reuseChatProviderId: group.reuseChatProviderId,
        baseUrl: group.baseUrl,
        apiKey: group.apiKey,
        protocolOverride: group.protocolOverride,
      };
    }
    const startReuse = existingProviderIds.length > 0 && Boolean(defaultReuseId);
    return {
      name: startReuse ? chatProviders[defaultReuseId]?.name || defaultReuseId : '',
      connectionMode: startReuse ? 'reuse' : 'manual',
      reuseChatProviderId: startReuse ? defaultReuseId : '',
      baseUrl: '',
      apiKey: '',
      protocolOverride: undefined,
    };
  });

  const [revealKey, setRevealKey] = useState(false);
  const [models, setModels] = useState<ModelDraft[]>(() =>
    (group?.models ?? []).map((model) => ({
      id: model.id,
      name: model.name === model.modelId ? '' : model.name,
      modelId: model.modelId,
      protocol: model.protocolAuto ? undefined : model.protocol,
      defaultAspectRatio: model.defaultAspectRatio,
      defaultResolution: model.defaultResolution,
      defaultDuration: model.defaultDuration,
    }))
  );
  const [defaultId, setDefaultId] = useState(currentDefault);
  const [form, setForm] = useState<ModelDraft | null>(null);
  const [catalog, setCatalog] = useState<CatalogModel[] | null>(null);
  const [catalogSource, setCatalogSource] = useState<'minimax'>();
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogError, setCatalogError] = useState('');
  const [fetching, setFetching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const catalogRequest = useRef(0);

  const isReuseMode = provider.connectionMode === 'reuse';
  const reusedChat = provider.reuseChatProviderId
    ? chatProviders[provider.reuseChatProviderId]
    : undefined;
  const effectiveBaseUrl = isReuseMode
    ? normalizeReusedMediaBaseUrl(reusedChat?.baseUrl ?? '')
    : provider.baseUrl;

  const sampleModelId = form?.modelId || models[0]?.modelId || '';
  const inferredProviderProtocol = inferMediaProtocol(kind, effectiveBaseUrl, sampleModelId);
  const activeProviderProtocol = provider.protocolOverride ?? inferredProviderProtocol;

  const closeCatalog = () => {
    catalogRequest.current += 1;
    setCatalog(null);
    setCatalogSource(undefined);
    setCatalogError('');
    setFetching(false);
  };

  const updateProvider = (patch: Partial<ProviderDraft>) => {
    setProvider((previous) => ({ ...previous, ...patch }));
    setError('');
    if (
      patch.connectionMode !== undefined ||
      patch.reuseChatProviderId !== undefined ||
      patch.baseUrl !== undefined ||
      patch.apiKey !== undefined
    ) {
      closeCatalog();
    }
  };

  const getConnection = () => {
    const baseUrl = effectiveBaseUrl.trim();
    const url = mediaBaseUrl(baseUrl);
    if (isReuseMode) {
      if (!provider.reuseChatProviderId || !existingProviderIds.includes(provider.reuseChatProviderId)) {
        throw new Error('请选择一个要复用的对话提供商');
      }
      if (!url) {
        throw new Error('所选对话提供商未配置有效的 Base URL，请改用手动配置');
      }
      return {
        ...provider,
        name:
          provider.name.trim() ||
          chatProviders[provider.reuseChatProviderId]?.name ||
          provider.reuseChatProviderId,
        baseUrl,
        apiKey: '',
      };
    }

    if (!url) throw new Error('请输入有效的 HTTP 或 HTTPS Base URL');
    if (!provider.apiKey.trim()) throw new Error('请填写 API Key');
    return {
      ...provider,
      name: provider.name.trim() || url.hostname,
      baseUrl,
      apiKey: provider.apiKey.trim(),
      reuseChatProviderId: '',
    };
  };

  const fetchCatalog = async () => {
    const request = ++catalogRequest.current;
    setCatalog([]);
    setCatalogSource(undefined);
    setCatalogSearch('');
    setCatalogError('');
    setFetching(true);
    try {
      const conn = getConnection();
      const result = await window.piDesktop.fetchProviderModels({
        baseUrl: conn.baseUrl,
        apiKey: conn.apiKey || undefined,
        reuseProviderId: conn.connectionMode === 'reuse' ? conn.reuseChatProviderId : undefined,
        reuseBaseUrlProviderId:
          conn.connectionMode === 'reuse' ? conn.reuseChatProviderId : undefined,
        mediaKind: kind,
      });
      if (request !== catalogRequest.current) return;
      if (!result.ok) throw new Error(result.error || '获取模型列表失败');
      setCatalogSource(result.source);
      setCatalog(result.models);
    } catch (err) {
      if (request === catalogRequest.current) {
        setCatalogError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (request === catalogRequest.current) setFetching(false);
    }
  };

  const addCatalogModel = (item: CatalogModel) => {
    const alias = item.name && item.name !== item.id ? item.name : '';
    setModels((previous) =>
      previous.some((model) => model.modelId === item.id)
        ? previous
        : [...previous, { id: crypto.randomUUID(), modelId: item.id, name: alias }]
    );
    setError('');
  };

  const openModelForm = (model?: ModelDraft) => {
    setError('');
    if (model) {
      setForm({
        ...model,
        name: model.name === model.modelId ? '' : model.name,
      });
    } else {
      setForm({ id: crypto.randomUUID(), name: '', modelId: '' });
    }
  };

  const applyModel = () => {
    if (!form) return;
    const modelId = form.modelId.trim();
    if (!modelId) {
      setError('请填写模型 ID');
      return;
    }
    if (models.some((model) => model.id !== form.id && model.modelId === modelId)) {
      setError('此提供商已添加该模型 ID');
      return;
    }
    if (
      form.defaultDuration !== undefined &&
      (!Number.isInteger(form.defaultDuration) || form.defaultDuration < 1)
    ) {
      setError('默认时长应为正整数');
      return;
    }
    const cleanAlias = form.name.trim();
    const updated: ModelDraft = {
      ...form,
      modelId,
      name: cleanAlias && cleanAlias !== modelId ? cleanAlias : '',
    };
    setModels((previous) =>
      previous.some((model) => model.id === updated.id)
        ? previous.map((model) => (model.id === updated.id ? updated : model))
        : [...previous, updated]
    );
    setForm(null);
    setError('');
  };

  const save = async () => {
    setError('');
    if (models.length === 0 && !group) {
      setError('请先获取或手动添加一个模型');
      return;
    }
    setSaving(true);
    try {
      await onSave(models.length ? getConnection() : provider, models, defaultId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const search = catalogSearch.trim().toLowerCase();
  const listedModels = catalog?.filter(
    (item) =>
      item.id.toLowerCase().includes(search) || item.name?.toLowerCase().includes(search)
  );
  const selectedIds = new Set(models.map((model) => model.modelId));
  const isEditingExistingModel = Boolean(form && models.some((model) => model.id === form.id));

  const renderModelFormCard = (editingExisting: boolean) => {
    if (!form) return null;
    const modelInferred = inferMediaProtocol(kind, effectiveBaseUrl, form.modelId);
    return (
      <div className="pi-manual-model-drawer media-model-form">
        <div className="pi-models-section-head">
          <strong>{editingExisting ? '编辑模型' : '手动添加模型'}</strong>
          <button
            type="button"
            className="icon-btn-sm"
            onClick={() => {
              setForm(null);
              setError('');
            }}
            title="取消"
          >
            <X size={13.5} />
          </button>
        </div>
        <div className="pi-form-grid">
          <label className="pi-field-label">
            模型 ID *
            <input
              className="input-field"
              autoFocus
              placeholder={
                kind === 'image' ? '如 MiniMax-H3-Image / gpt-image-1' : '如 MiniMax-H3 / sora-2'
              }
              value={form.modelId}
              onChange={(e) => setForm({ ...form, modelId: e.target.value })}
            />
          </label>
          <label className="pi-field-label">
            显示别名（可选）
            <input
              className="input-field"
              placeholder="留空则直接显示模型 ID"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
        </div>

        <details className="media-model-advanced">
          <summary>高级选项（单独覆盖协议、画幅、清晰度）</summary>
          <div className="pi-form-grid">
            <label className="pi-field-label" style={{ gridColumn: '1 / -1' }}>
              单独指定接口协议（默认跟随上方提供商协议）
              <select
                className="input-field"
                value={form.protocol ?? ''}
                onChange={(e) =>
                  setForm({
                    ...form,
                    protocol: (e.target.value || undefined) as MediaModelProtocol | undefined,
                  })
                }
              >
                <option value="">
                  跟随提供商 / 自动识别（当前：
                  {getProtocolLabel(kind, provider.protocolOverride ?? modelInferred)}）
                </option>
                {MEDIA_PROTOCOL_OPTIONS[kind].map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="pi-field-label">
              默认画幅比例
              <select
                className="input-field"
                value={form.defaultAspectRatio ?? ''}
                onChange={(e) =>
                  setForm({ ...form, defaultAspectRatio: e.target.value || undefined })
                }
              >
                <option value="">自动</option>
                {Array.from(
                  new Set([
                    ...ASPECT_OPTIONS,
                    ...(form.defaultAspectRatio ? [form.defaultAspectRatio] : []),
                  ])
                ).map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <label className="pi-field-label">
              默认清晰度
              <select
                className="input-field"
                value={form.defaultResolution ?? ''}
                onChange={(e) =>
                  setForm({ ...form, defaultResolution: e.target.value || undefined })
                }
              >
                <option value="">自动</option>
                {Array.from(
                  new Set([
                    ...RESOLUTION_OPTIONS[kind],
                    ...(form.defaultResolution ? [form.defaultResolution] : []),
                  ])
                ).map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            {kind === 'video' && (
              <label className="pi-field-label">
                默认时长（秒）
                <input
                  className="input-field"
                  type="number"
                  min={1}
                  placeholder="自动"
                  value={form.defaultDuration ?? ''}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      defaultDuration: e.target.value ? Number(e.target.value) : undefined,
                    })
                  }
                />
              </label>
            )}
          </div>
        </details>

        {error && (
          <div className="pi-remote-models-error" role="alert">
            {error}
          </div>
        )}
        <div className="media-config-actions media-model-footer">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setForm(null);
              setError('');
            }}
          >
            取消
          </button>
          <button type="button" className="btn btn-blue" onClick={applyModel}>
            {editingExisting ? '应用修改' : '添加到列表'}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="pi-acc-body">
      <fieldset className="pi-acc-inner-card media-provider-fields" disabled={saving}>
        <div className="pi-hform">
          <div className="pi-hform-row">
            <label htmlFor={fieldId + '-name'} className="pi-hform-label">
              提供商名称
            </label>
            <input
              id={fieldId + '-name'}
              className="input-field"
              placeholder="留空时自动使用提供商名或域名"
              value={provider.name}
              onChange={(e) => updateProvider({ name: e.target.value })}
            />
          </div>

          {/* Unified Single Connection Mode Switch: Reuse existing chat provider vs Manual */}
          <div className="pi-hform-row">
            <span className="pi-hform-label">连接方式</span>
            <div className="pi-hform-field">
              <div className="media-config-actions media-key-source">
                {existingProviderIds.length > 0 && (
                  <button
                    type="button"
                    aria-pressed={isReuseMode}
                    className={'btn ' + (isReuseMode ? 'btn-blue' : '')}
                    onClick={() => {
                      const pickId = provider.reuseChatProviderId || defaultReuseId;
                      updateProvider({
                        connectionMode: 'reuse',
                        reuseChatProviderId: pickId,
                        name:
                          provider.name.trim() ||
                          chatProviders[pickId]?.name ||
                          pickId ||
                          '',
                      });
                    }}
                  >
                    复用已有对话提供商
                  </button>
                )}
                <button
                  type="button"
                  aria-pressed={!isReuseMode}
                  className={'btn ' + (!isReuseMode ? 'btn-blue' : '')}
                  onClick={() =>
                    updateProvider({
                      connectionMode: 'manual',
                      baseUrl: provider.baseUrl || effectiveBaseUrl,
                    })
                  }
                >
                  手动填写地址与 Key
                </button>
              </div>
            </div>
          </div>

          {isReuseMode ? (
            <div className="pi-hform-row">
              <label htmlFor={fieldId + '-reuse'} className="pi-hform-label">
                选择提供商
              </label>
              <div className="pi-hform-field">
                <select
                  id={fieldId + '-reuse'}
                  className="input-field"
                  value={provider.reuseChatProviderId}
                  onChange={(e) => {
                    const id = e.target.value;
                    const prevChatName =
                      chatProviders[provider.reuseChatProviderId]?.name ||
                      provider.reuseChatProviderId;
                    const shouldAutoName =
                      !provider.name.trim() || provider.name.trim() === prevChatName;
                    updateProvider({
                      reuseChatProviderId: id,
                      ...(shouldAutoName && id
                        ? { name: chatProviders[id]?.name || id }
                        : {}),
                    });
                  }}
                >
                  <option value="">请选择一个已配置的对话提供商</option>
                  {provider.reuseChatProviderId &&
                    !existingProviderIds.includes(provider.reuseChatProviderId) && (
                      <option disabled value={provider.reuseChatProviderId}>
                        {provider.reuseChatProviderId}（已移除）
                      </option>
                    )}
                  {existingProviderIds.map((id) => (
                    <option key={id} value={id}>
                      {chatProviders[id].name || id}
                    </option>
                  ))}
                </select>
                {provider.reuseChatProviderId && (
                  <div className="pi-hform-hint">
                    已同时复用「{chatProviders[provider.reuseChatProviderId]?.name || provider.reuseChatProviderId}」的 Base URL（
                    <code>{effectiveBaseUrl || '未配置'}</code>）与 API Key
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="pi-hform-row">
                <label htmlFor={fieldId + '-url'} className="pi-hform-label">
                  Base URL
                </label>
                <input
                  id={fieldId + '-url'}
                  className="input-field"
                  type="url"
                  placeholder={
                    kind === 'image'
                      ? 'https://api.minimax.cn/v1 或 https://api.openai.com/v1'
                      : 'https://api.minimax.cn 或 https://api.openai.com/v1'
                  }
                  value={provider.baseUrl}
                  onChange={(e) => updateProvider({ baseUrl: e.target.value })}
                />
              </div>
              <div className="pi-hform-row">
                <label htmlFor={fieldId + '-key'} className="pi-hform-label">
                  API Key
                </label>
                <div className="pi-key-input-row">
                  <input
                    id={fieldId + '-key'}
                    className="input-field"
                    type={revealKey ? 'text' : 'password'}
                    placeholder="填写 API Key 或环境变量，如 $API_KEY"
                    autoComplete="off"
                    value={provider.apiKey}
                    onChange={(e) => updateProvider({ apiKey: e.target.value })}
                  />
                  <button
                    type="button"
                    className="icon-btn-sm"
                    title={revealKey ? '隐藏 API Key' : '显示 API Key'}
                    onClick={() => setRevealKey(!revealKey)}
                  >
                    {revealKey ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
            </>
          )}

          {/* Always-visible Protocol Selector with Smart Auto-Selection */}
          <div className="pi-hform-row">
            <label htmlFor={fieldId + '-protocol'} className="pi-hform-label">
              接口协议
            </label>
            <div className="pi-hform-field">
              <select
                id={fieldId + '-protocol'}
                className="input-field"
                value={provider.protocolOverride ?? ''}
                onChange={(e) =>
                  updateProvider({
                    protocolOverride: (e.target.value || undefined) as
                      | MediaModelProtocol
                      | undefined,
                  })
                }
              >
                <option value="">
                  自动识别（当前：{getProtocolLabel(kind, inferredProviderProtocol)}）
                </option>
                {MEDIA_PROTOCOL_OPTIONS[kind].map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <div className="pi-hform-hint">
                {provider.protocolOverride
                  ? `已手动指定：${
                      MEDIA_PROTOCOL_OPTIONS[kind].find(
                        (o) => o.value === activeProviderProtocol
                      )?.endpointHint || activeProviderProtocol
                    }`
                  : `根据地址与模型 ID 自动匹配：${
                      MEDIA_PROTOCOL_OPTIONS[kind].find(
                        (o) => o.value === inferredProviderProtocol
                      )?.endpointHint || inferredProviderProtocol
                    }`}
              </div>
            </div>
          </div>
        </div>

        <div className="pi-acc-models-section">
          <div className="pi-models-section-head">
            <strong>模型列表（{models.length}）</strong>
            <div className="media-config-actions">
              <button
                type="button"
                className="btn"
                disabled={fetching || Boolean(form)}
                onClick={() => void fetchCatalog()}
              >
                <RefreshCw size={13} className={fetching ? 'spin' : ''} />
                {fetching ? '获取中…' : '获取模型列表'}
              </button>
              <button
                type="button"
                className="btn"
                disabled={Boolean(form)}
                onClick={() => openModelForm()}
              >
                <Plus size={13} />
                手动添加
              </button>
            </div>
          </div>

          {catalog && (
            <div className="pi-remote-models-box">
              <div className="pi-remote-models-head">
                <strong>
                  {catalogSource === 'minimax' ? 'MiniMax 媒体模型' : '远程模型列表'}
                </strong>
                <button
                  type="button"
                  className="icon-btn-sm"
                  title="关闭模型目录"
                  onClick={closeCatalog}
                >
                  <X size={14} />
                </button>
              </div>
              {fetching ? (
                <div className="pi-remote-models-status">正在获取模型…</div>
              ) : catalogError ? (
                <div className="pi-remote-models-status pi-remote-models-error" role="alert">
                  {catalogError}。也可以手动添加模型。
                </div>
              ) : (
                <>
                  <label className="pi-remote-models-search">
                    <Search size={13} />
                    <input
                      aria-label="搜索远程模型"
                      placeholder="搜索模型名称或 ID"
                      value={catalogSearch}
                      onChange={(e) => setCatalogSearch(e.target.value)}
                    />
                  </label>
                  <div className="pi-hform-hint">
                    {catalogSource === 'minimax'
                      ? '本应用内置的 MiniMax 媒体型号目录。可用性以账号和实际接口返回为准。'
                      : '列表由提供商返回，请选择支持' +
                        (kind === 'image' ? '生图' : '生视频') +
                        '的模型。'}
                  </div>
                  <div className="pi-remote-models-list">
                    {listedModels?.map((item) => (
                      <div className="pi-remote-model-row" key={item.id}>
                        <div className="media-model-copy">
                          <strong>{item.name && item.name !== item.id ? item.name : item.id}</strong>
                          {item.name && item.name !== item.id && <code>{item.id}</code>}
                        </div>
                        <button
                          type="button"
                          className="btn"
                          disabled={selectedIds.has(item.id) || Boolean(form)}
                          onClick={() => addCatalogModel(item)}
                        >
                          {selectedIds.has(item.id) ? '已添加' : '添加'}
                        </button>
                      </div>
                    ))}
                    {!listedModels?.length && (
                      <div className="pi-remote-models-status">没有匹配的模型</div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* Add new model drawer (only shown above list when adding a brand new model) */}
          {form && !isEditingExistingModel && renderModelFormCard(false)}

          {models.length ? (
            <div className="media-config-model-list">
              {models.map((model) => {
                // In-place editing: replace this row with the edit card so there is no duplicate row underneath
                if (form && form.id === model.id) {
                  return <React.Fragment key={model.id}>{renderModelFormCard(true)}</React.Fragment>;
                }
                const hasDistinctAlias = Boolean(model.name && model.name !== model.modelId);
                return (
                  <div className="pi-added-model-row" key={model.id}>
                    <div className="media-model-copy">
                      <strong>{hasDistinctAlias ? model.name : model.modelId}</strong>
                      {hasDistinctAlias && <code>{model.modelId}</code>}
                      <div className="pi-model-meta-row">
                        {model.id === defaultId && (
                          <span className="pi-cap-toggle active">
                            <Check size={11} />
                            默认模型
                          </span>
                        )}
                        {model.protocol && (
                          <span>
                            {MEDIA_PROTOCOL_OPTIONS[kind]
                              .find((o) => o.value === model.protocol)
                              ?.label.split('（')[0]}
                          </span>
                        )}
                        {model.defaultAspectRatio && <span>{model.defaultAspectRatio}</span>}
                        {model.defaultResolution && <span>{model.defaultResolution}</span>}
                        {model.defaultDuration && <span>{model.defaultDuration} 秒</span>}
                      </div>
                    </div>
                    <div className="media-config-actions">
                      {model.id !== defaultId && (
                        <button
                          type="button"
                          className="icon-btn-sm"
                          disabled={Boolean(form)}
                          title="设为默认模型"
                          onClick={() => setDefaultId(model.id)}
                        >
                          <Star size={14} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon-btn-sm"
                        disabled={Boolean(form)}
                        title="编辑模型"
                        onClick={() => openModelForm(model)}
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn-sm"
                        disabled={Boolean(form)}
                        title="移除模型"
                        onClick={() =>
                          setModels((previous) =>
                            previous.filter((entry) => entry.id !== model.id)
                          )
                        }
                      >
                        <Trash2 size={14} color="#dc2626" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            !form && (
              <div className="pi-empty-card">
                可点击「获取模型列表」挑选模型，或点击「手动添加」输入模型 ID。
              </div>
            )
          )}
        </div>

        {!form && error && (
          <div className="pi-remote-models-error" role="alert">
            {error}
          </div>
        )}
        <div className="media-config-actions media-provider-footer">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-blue"
            disabled={Boolean(form) || saving}
            onClick={() => void save()}
          >
            <Save size={14} />
            {saving ? '保存中…' : '保存配置'}
          </button>
        </div>
      </fieldset>
    </div>
  );
}

export function MediaModelsManager({
  kind,
  settings,
  chatProviders,
  onSaveAppSettings,
  onNotify,
}: MediaModelsManagerProps) {
  const [activeProvider, setActiveProvider] = useState<string>();
  const allModels = settings.mediaModels ?? [];
  const models = allModels.filter((model) => model.kind === kind);
  const groups = groupModels(models);
  const savedDefault =
    kind === 'image' ? settings.defaultImageModelId : settings.defaultVideoModelId;
  const currentDefault = models.find((model) => model.id === savedDefault)?.id ?? models[0]?.id;
  const currentDefaultModel = models.find((model) => model.id === currentDefault);
  const autoDetectEnabled = settings.autoDetectMediaIntent !== false;
  const kindLabel = kind === 'image' ? '生图' : '生视频';
  const command = kind === 'image' ? '@image' : '@video';

  const handleChangeGlobalDefault = async (modelId: string) => {
    await onSaveAppSettings(
      kind === 'image' ? { defaultImageModelId: modelId } : { defaultVideoModelId: modelId }
    );
    const chosen = models.find((m) => m.id === modelId);
    onNotify(`已将默认${kindLabel}模型切换为「${chosen ? formatMediaModelLabel(chosen) : modelId}」`);
  };

  const handleToggleAutoDetect = async () => {
    const next = !autoDetectEnabled;
    await onSaveAppSettings({ autoDetectMediaIntent: next });
    onNotify(
      next
        ? '已开启：聊天中直接说“画图/生视频”时自动调用默认模型'
        : '已关闭自动识别：仅在输入 @image / @video 时调用媒体模型'
    );
  };

  const saveProvider = async (
    group: ProviderGroup | undefined,
    provider: ProviderDraft,
    drafts: ModelDraft[],
    defaultId?: string
  ) => {
    const providerId = group?.id ?? crypto.randomUUID();
    const isReuse = provider.connectionMode === 'reuse';
    const entries: MediaModelConfig[] = drafts.map((model) => {
      const explicitProto = model.protocol ?? provider.protocolOverride;
      return {
        ...model,
        name: model.name.trim() || model.modelId,
        providerId,
        providerName: provider.name,
        baseUrl: provider.baseUrl,
        apiKey: isReuse ? undefined : provider.apiKey || undefined,
        reuseProviderId: isReuse ? provider.reuseChatProviderId || undefined : undefined,
        reuseBaseUrlProviderId: isReuse ? provider.reuseChatProviderId || undefined : undefined,
        kind,
        protocol: explicitProto ?? inferMediaProtocol(kind, provider.baseUrl, model.modelId),
        protocolAuto: !explicitProto,
        updatedAt: Date.now(),
      };
    });

    const previousIds = new Set(group?.models.map((model) => model.id));
    const updated = new Map(entries.map((model) => [model.id, model]));
    const nextModels = allModels.flatMap((model) => {
      if (!previousIds.has(model.id)) return [model];
      const replacement = updated.get(model.id);
      return replacement ? [replacement] : [];
    });
    nextModels.push(...entries.filter((model) => !previousIds.has(model.id)));
    const nextKindModels = nextModels.filter((model) => model.kind === kind);
    const nextDefault =
      nextKindModels.find((model) => model.id === defaultId)?.id ?? nextKindModels[0]?.id;
    await onSaveAppSettings({
      mediaModels: nextModels,
      ...(kind === 'image'
        ? { defaultImageModelId: nextDefault }
        : { defaultVideoModelId: nextDefault }),
    });
    setActiveProvider(undefined);
    onNotify('已保存' + kindLabel + '配置');
  };

  const renderEditor = (group?: ProviderGroup) => (
    <MediaProviderEditor
      key={group?.id ?? 'new'}
      kind={kind}
      group={group}
      currentDefault={currentDefault}
      chatProviders={chatProviders}
      onSave={(provider, drafts, defaultId) => saveProvider(group, provider, drafts, defaultId)}
      onClose={() => setActiveProvider(undefined)}
    />
  );

  return (
    <div className="pi-config-panel">
      <div className="pi-config-panel-head">
        <div>
          <div className="pi-config-panel-title">{kindLabel}提供商</div>
          <div className="pi-config-panel-desc">
            支持添加多个不同厂商的{kindLabel}模型；在聊天中直接说需求会自动调用默认模型，输入{' '}
            <code>{command}</code> 可随时自由切换。
          </div>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setActiveProvider('new')}>
          <Plus size={14} />
          新增提供商
        </button>
      </div>

      {/* Default Model & Auto-Invoke Bar */}
      {models.length > 0 && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            padding: '12px 14px',
            borderRadius: 12,
            background: '#f8fafc',
            border: '1px solid #e5e7eb',
            marginBottom: 14,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
              <Sparkles size={14.5} color="#2563eb" />
              <span style={{ fontWeight: 600, fontSize: 13, color: '#111827' }}>
                默认{kindLabel}模型
              </span>
              <span style={{ fontSize: 12, color: '#6b7280' }}>
                （未指定具体模型时默认使用）
              </span>
            </div>

            {models.length === 1 ? (
              <span
                style={{
                  fontSize: 12.5,
                  fontWeight: 600,
                  color: '#1d4ed8',
                  background: '#eff6ff',
                  border: '1px solid #bfdbfe',
                  borderRadius: 8,
                  padding: '4px 10px',
                }}
              >
                {currentDefaultModel ? formatMediaModelLabel(currentDefaultModel) : ''}
              </span>
            ) : (
              <select
                className="input-field"
                style={{ width: 'auto', minWidth: 210, height: 32, padding: '0 10px', fontSize: 12.8 }}
                value={currentDefault ?? ''}
                onChange={(e) => void handleChangeGlobalDefault(e.target.value)}
                aria-label={`选择默认${kindLabel}模型`}
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {formatMediaModelLabel(m)}
                    {m.providerName ? ` · ${m.providerName}` : ''}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              paddingTop: 8,
              borderTop: '1px solid #e5e7eb',
            }}
          >
            <div style={{ fontSize: 12, color: '#4b5563', lineHeight: 1.45 }}>
              <strong style={{ color: '#111827', fontWeight: 500 }}>
                聊天直接说「画图 / 生视频」自动触发默认模型
              </strong>
              <span style={{ color: '#6b7280', marginLeft: 6 }}>
                无需每次输入 <code>{command}</code>，需要换模型时再输入 <code>{command}</code> 切换
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoDetectEnabled}
              aria-label="聊天直接说画图或生视频自动触发默认模型"
              className={`switch ${autoDetectEnabled ? 'on' : ''}`}
              onClick={() => void handleToggleAutoDetect()}
            >
              <span className="switch-thumb" />
            </button>
          </div>
        </div>
      )}

      <div className="pi-acc-list">
        {activeProvider === 'new' && (
          <section className="pi-acc-item expanded is-new">
            <div className="pi-acc-header">
              <span className="pi-acc-name">新增{kindLabel}提供商</span>
            </div>
            {renderEditor()}
          </section>
        )}
        {groups.map((group) => {
          const expanded = activeProvider === group.id;
          return (
            <section key={group.id} className={'pi-acc-item' + (expanded ? ' expanded' : '')}>
              <button
                type="button"
                aria-expanded={expanded}
                className="pi-acc-header media-provider-toggle"
                onClick={() => setActiveProvider(expanded ? undefined : group.id)}
              >
                <span className="pi-acc-header-left">
                  <span className="pi-acc-name">{group.name}</span>
                  <span className="pi-acc-badge">{group.models.length} 模型</span>
                  <span className="pi-acc-host">
                    {group.connectionMode === 'reuse' && group.reuseChatProviderId
                      ? `复用 ${chatProviders[group.reuseChatProviderId]?.name || group.reuseChatProviderId}`
                      : group.baseUrl}
                  </span>
                </span>
                <ChevronDown size={15} aria-hidden="true" />
              </button>
              {expanded && renderEditor(group)}
            </section>
          );
        })}
        {!groups.length && activeProvider !== 'new' && (
          <div className="pi-empty-card">
            尚未配置{kindLabel}提供商。点击右上角「新增提供商」即可复用已有对话提供商或手动添加。
          </div>
        )}
      </div>
    </div>
  );
}
