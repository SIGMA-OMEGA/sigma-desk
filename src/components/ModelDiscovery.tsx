import React, { useState } from 'react';
import { ChevronRight, Laptop, Network, Plus, Radar, RefreshCw } from 'lucide-react';
import { extraPorts, localCatalogs, parsePorts, serverBaseUrl } from '../../electron/model-discovery';
import type { AppSettings } from '../types/pi';

type ServerCatalog = Awaited<ReturnType<NonNullable<Window['piDesktop']>['fetchProviderModels']>>;
type LanScanResult = Awaited<ReturnType<NonNullable<Window['piDesktop']>['discoverLanModels']>>;
type LanService = LanScanResult['services'][number];

interface Props {
  settings: AppSettings;
  existingBaseUrls?: string[];
  onSave: (patch: Partial<AppSettings>, message?: string) => Promise<void>;
  onScan: (ports: number[]) => Promise<string>;
  onConnect: (baseUrl: string, key: string, models: ServerCatalog['models']) => void;
}

export function ModelDiscovery({
  settings,
  existingBaseUrls = [],
  onSave,
  onScan,
  onConnect,
}: Props) {
  const [mode, setMode] = useState<'local' | 'lan'>('local');
  const saved = extraPorts(settings.localModelPorts).join(', ');
  const [ports, setPorts] = useState(saved);
  const [portsListOpen, setPortsListOpen] = useState(false);
  const [address, setAddress] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [lanScanning, setLanScanning] = useState(false);
  const [lanResult, setLanResult] = useState<LanScanResult | null>(null);
  const [feedback, setFeedback] = useState<{ error?: boolean; text: string }>();
  const automatic = settings.autoDiscoverLocalModels !== false;

  const isConfigured = (url: string) => {
    const clean = url.trim().replace(/\/+$/, '').toLowerCase();
    return existingBaseUrls.some((item) => item.trim().replace(/\/+$/, '').toLowerCase() === clean);
  };

  const handleScanLan = async () => {
    if (lanScanning || busy) return;
    setLanScanning(true);
    setFeedback(undefined);
    try {
      const res = await window.piDesktop?.discoverLanModels();
      if (!res) throw new Error('当前环境不支持局域网扫描，请在下方手动填写地址。');
      setLanResult(res);
      if (res.services.length === 0) {
        setFeedback({
          text:
            res.subnets.length > 0
              ? `已扫描 ${res.subnets.join('、')}（共 ${res.scannedHosts} 台主机），暂未发现开放的模型服务；请确认目标电脑已开启局域网监听（如 0.0.0.0），或直接手动填写地址。`
              : '未检测到可用局域网段，请在下方手动填写服务地址。',
        });
      } else {
        setFeedback({
          text: `在局域网发现 ${res.services.length} 个模型服务，点击即可直接导入下方列表。`,
        });
      }
    } catch (error) {
      setFeedback({
        error: true,
        text: error instanceof Error ? error.message : '局域网扫描失败，请手动填写地址连接。',
      });
    } finally {
      setLanScanning(false);
    }
  };

  const handleImportLanService = (svc: LanService) => {
    setFeedback(undefined);
    if (svc.requiresAuth) {
      setAddress(svc.baseUrl);
      setFeedback({ text: `已填入 ${svc.baseUrl}，请补充 API Key 后点击「连接」。` });
      return;
    }
    try {
      const mapped: ServerCatalog['models'] = svc.models.map((m) => ({
        id: m.id,
        name: m.name || m.id,
        reasoning: m.reasoning ?? true,
        input: m.input && m.input.length > 0 ? m.input : ['text', 'image'],
        contextWindow: m.contextWindow,
        maxTokens: m.maxTokens,
      }));
      onConnect(svc.baseUrl, '', mapped);
    } catch (error) {
      setFeedback({
        error: true,
        text: error instanceof Error ? error.message : '导入失败，请先完成当前编辑。',
      });
    }
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || lanScanning) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      if (mode === 'lan') {
        const form = event.currentTarget;
        const baseUrl = serverBaseUrl(address);
        const result = await window.piDesktop
          ?.fetchProviderModels({
            baseUrl,
            apiKey: key.trim(),
            api: 'openai-completions',
            serverDiscovery: true,
          })
          .catch(() => undefined);
        if (!form.isConnected) return;
        if (!result?.ok || !result.models.length) {
          throw new Error(result?.error || '无法获取模型，请检查网络、地址和密钥。');
        }
        onConnect(baseUrl, key.trim(), result.models);
      } else {
        const parsed = parsePorts(ports);
        const text = await onScan(parsed);
        setPorts(parsed.join(', '));
        setFeedback({ text });
      }
    } catch (error) {
      setFeedback({
        error: true,
        text: error instanceof Error ? error.message : '检测失败，请检查服务地址和端口。',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form id="model-discovery" className="model-discovery" onSubmit={submit} aria-label="发现模型">
      <div className="discovery-head">
        <div className="discovery-tabs" role="tablist" aria-label="模型来源">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'local'}
            disabled={busy || lanScanning}
            className={`discovery-tab${mode === 'local' ? ' active' : ''}`}
            onClick={() => {
              setMode('local');
              setFeedback(undefined);
            }}
          >
            <Laptop size={13.5} aria-hidden="true" />
            <span>本机服务</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'lan'}
            disabled={busy || lanScanning}
            className={`discovery-tab${mode === 'lan' ? ' active' : ''}`}
            onClick={() => {
              setMode('lan');
              setFeedback(undefined);
            }}
          >
            <Network size={13.5} aria-hidden="true" />
            <span>局域网 / 自建</span>
          </button>
        </div>

        {mode === 'local' ? (
          <button
            type="button"
            className="discovery-auto"
            role="switch"
            aria-checked={automatic}
            disabled={busy}
            onClick={() => onSave({ autoDiscoverLocalModels: !automatic })}
          >
            <span>启动时自动检测</span>
            <span className={automatic ? 'switch on' : 'switch'}>
              <span className="switch-thumb" />
            </span>
          </button>
        ) : (
          <button
            type="button"
            className="btn discovery-lan-scan-btn"
            disabled={busy || lanScanning}
            onClick={() => void handleScanLan()}
          >
            <Radar size={13.5} className={lanScanning ? 'spin' : ''} aria-hidden="true" />
            <span>{lanScanning ? '扫描局域网中…' : '自动扫描局域网'}</span>
          </button>
        )}
      </div>

      {mode === 'local' ? (
        <>
          <div className="discovery-local-meta">
            <p className="discovery-note">
              检测当前电脑运行的本地推理服务，并将发现的模型同步至下方列表。
            </p>
            <button
              type="button"
              className="discovery-ports-toggle"
              aria-expanded={portsListOpen}
              onClick={() => setPortsListOpen((v) => !v)}
            >
              <ChevronRight
                size={13}
                className={portsListOpen ? 'is-open' : ''}
                aria-hidden="true"
              />
              <span>默认 {localCatalogs.length} 个端口</span>
            </button>
          </div>

          {portsListOpen && (
            <div className="discovery-port-chips" role="list" aria-label="默认检测端口">
              {localCatalogs.map(({ port, name }) => (
                <span key={port} role="listitem" className="discovery-port-chip">
                  <span>{name}</span>
                  <code>{port}</code>
                </span>
              ))}
            </div>
          )}

          <div className="discovery-action-row">
            <label className="discovery-inline-field">
              <span>额外端口</span>
              <input
                className="input-field"
                value={ports}
                placeholder="可选，如 9000, 18080"
                disabled={busy}
                onChange={(e) => {
                  setPorts(e.target.value);
                  setFeedback(undefined);
                }}
              />
            </label>
            <button className="btn" type="submit" disabled={busy}>
              <RefreshCw size={13} className={busy ? 'spin' : ''} aria-hidden="true" />
              <span>{busy ? '检测中…' : ports !== saved ? '保存并检测' : '重新检测'}</span>
            </button>
          </div>
        </>
      ) : (
        <>
          {lanResult && lanResult.services.length > 0 && (
            <div className="discovery-lan-list" role="list" aria-label="局域网发现的服务">
              {lanResult.services.map((svc) => {
                const alreadyAdded = isConfigured(svc.baseUrl);
                return (
                  <div
                    key={`${svc.host}:${svc.port}`}
                    role="listitem"
                    className="discovery-lan-item"
                  >
                    <div className="discovery-lan-info">
                      <span className="discovery-lan-title">
                        {svc.serviceName} · <code>{svc.host}:{svc.port}</code>
                      </span>
                      <span className="discovery-lan-sub">
                        {svc.requiresAuth
                          ? '需要 API Key 验证'
                          : `${svc.models.length} 个模型：${svc.models
                              .slice(0, 3)
                              .map((m) => m.id)
                              .join('、')}${svc.models.length > 3 ? ' 等' : ''}`}
                      </span>
                    </div>
                    {alreadyAdded ? (
                      <span className="discovery-lan-added">已在列表中</span>
                    ) : (
                      <button
                        type="button"
                        className="btn discovery-lan-add-btn"
                        disabled={busy || lanScanning}
                        onClick={() => handleImportLanService(svc)}
                      >
                        <Plus size={12.5} aria-hidden="true" />
                        <span>{svc.requiresAuth ? '填入地址' : '导入'}</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="discovery-manual-grid">
            <label className="discovery-stack-field is-url">
              <span>手动连接地址</span>
              <input
                className="input-field"
                placeholder="http://192.168.1.20:11434/v1 或 https://..."
                value={address}
                autoComplete="off"
                disabled={busy || lanScanning}
                onChange={(e) => {
                  setAddress(e.target.value);
                  setFeedback(undefined);
                }}
              />
            </label>
            <label className="discovery-stack-field is-key">
              <span>API Key（可选）</span>
              <input
                className="input-field"
                type="password"
                autoComplete="off"
                value={key}
                disabled={busy || lanScanning}
                placeholder="无需认证可留空"
                onChange={(e) => {
                  setKey(e.target.value);
                  setFeedback(undefined);
                }}
              />
            </label>
            <button
              className="btn discovery-connect-btn"
              type="submit"
              disabled={busy || lanScanning || !address.trim()}
            >
              <RefreshCw size={13} className={busy ? 'spin' : ''} aria-hidden="true" />
              <span>{busy ? '连接中…' : '连接并获取'}</span>
            </button>
          </div>
          <p className="discovery-note">
            适用于家用独立主机、NAS、内网或公网自建的 OpenAI 兼容服务；同局域网可点右上角自动扫描，跨网段或域名地址直接填写即可。
          </p>
        </>
      )}

      {feedback && (
        <p className="discovery-feedback" role={feedback.error ? 'alert' : 'status'}>
          {feedback.text}
        </p>
      )}
    </form>
  );
}
