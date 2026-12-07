import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, FolderOpen, Globe, Plus, Trash2, X } from 'lucide-react';
import { OptionDropdown, type OptionDropdownItem } from './OptionDropdown';
import type { AppSettings, BrowserHistoryEntry, BrowserSettings } from '../types/pi';
import type { BrowserControlState, BrowserTarget } from '../../electron/browser-protocol';

interface BrowserSettingsPanelProps {
  settings: AppSettings;
  onSaveBrowserSettings: (next: BrowserSettings, toastMessage?: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

const ACTUATION_OPTIONS: Array<OptionDropdownItem<NonNullable<BrowserSettings['actuationMode']>>> = [
  { value: 'review', label: '每次审查', description: '浏览器代理执行任意点击、输入、按键或跳转前均需确认' },
  { value: 'default', label: '默认', description: '访问未授权域名或执行提交、删除等敏感操作前先询问确认' },
  { value: 'auto', label: '自动执行', description: '在允许列表（留空时为所有非禁止域名）内自动浏览与交互；网页脚本仍单独确认' },
  { value: 'disabled', label: '仅手动浏览', description: '关闭浏览器代理操作，仅允许手动在内置浏览器查看网页' },
];

const AGENT_BROWSER_OPTIONS: Array<OptionDropdownItem<BrowserTarget>> = [
  { value: 'builtin', label: '右侧内置浏览器', description: '使用 Desk 内已打开的网页' },
  { value: 'chrome-existing', label: '已打开的 Chrome', description: '通过 Desk 扩展访问你选中的标签页' },
  { value: 'edge-existing', label: '已打开的 Edge', description: '通过 Desk 扩展访问你选中的标签页' },
];

export const BrowserSettingsPanel: React.FC<BrowserSettingsPanelProps> = ({
  settings,
  onSaveBrowserSettings,
  onNotify,
}) => {
  const browser: Required<BrowserSettings> & { agentBrowser: BrowserTarget } = {
    agentBrowser: settings.browser?.agentBrowser === 'chrome-existing' || settings.browser?.agentBrowser === 'edge-existing'
      ? settings.browser.agentBrowser : 'builtin',
    openLinksIn: settings.browser?.openLinksIn ?? 'builtin',
    downloadLocation: settings.browser?.downloadLocation ?? '',
    actuationMode: settings.browser?.actuationMode ?? 'default',
    allowedUrls: Array.isArray(settings.browser?.allowedUrls) ? settings.browser!.allowedUrls! : [],
    deniedUrls: Array.isArray(settings.browser?.deniedUrls) ? settings.browser!.deniedUrls! : [],
  };

  const [defaultDownloadDir, setDefaultDownloadDir] = useState('');
  const [history, setHistory] = useState<BrowserHistoryEntry[]>([]);
  const [editingRules, setEditingRules] = useState(false);
  const [allowInput, setAllowInput] = useState('');
  const [denyInput, setDenyInput] = useState('');
  const [connection, setConnection] = useState<BrowserControlState>();
  const [pairCode, setPairCode] = useState<{ code: string; expiresAt: number }>();
  const [copyStatus, setCopyStatus] = useState(false);
  const pairCodeValid = pairCode && pairCode.expiresAt > Date.now();

  const loadBrowserState = useCallback(async () => {
    try {
      const state = await window.piDesktop?.getBrowserState();
      if (state) {
        setDefaultDownloadDir(state.defaultDownloadDir || '');
        setHistory(Array.isArray(state.history) ? state.history : []);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadBrowserState();
  }, [loadBrowserState]);

  useEffect(() => {
    let active = true;
    const refresh = () => window.piDesktop?.getBrowserControlState?.().then((state) => {
      if (active) setConnection(state);
    }).catch(() => {});
    void refresh();
    const offChanged = window.piDesktop?.onBrowserStateChanged?.(refresh);
    const timer = setInterval(refresh, 4000);
    return () => { active = false; offChanged?.(); clearInterval(timer); };
  }, []);

  const updateBrowser = (patch: Partial<BrowserSettings>, toast?: string) => {
    return onSaveBrowserSettings({ ...browser, ...patch }, toast);
  };

  const handleChangeDownloadDir = async () => {
    const picked = await window.piDesktop?.pickBrowserDownloadDir();
    if (!picked) return;
    await updateBrowser({ downloadLocation: picked }, `已将下载位置更改为 ${picked}`);
  };

  const handleClearHistory = async () => {
    await window.piDesktop?.clearBrowserHistory();
    await loadBrowserState();
    onNotify('已清除内置浏览器历史记录与地址栏建议');
  };

  const addRuleUrl = (kind: 'allow' | 'deny') => {
    const raw = (kind === 'allow' ? allowInput : denyInput).trim();
    if (!raw) return;
    if (kind === 'allow') {
      const next = Array.from(new Set([...browser.allowedUrls, raw]));
      setAllowInput('');
      void updateBrowser({ allowedUrls: next }, `已添加允许域名规则：${raw}`);
    } else {
      const next = Array.from(new Set([...browser.deniedUrls, raw]));
      setDenyInput('');
      void updateBrowser({ deniedUrls: next }, `已添加禁止域名规则：${raw}`);
    }
  };

  const removeRuleUrl = (kind: 'allow' | 'deny', target: string) => {
    if (kind === 'allow') {
      void updateBrowser(
        { allowedUrls: browser.allowedUrls.filter((u) => u !== target) },
        '已移除允许规则'
      );
    } else {
      void updateBrowser(
        { deniedUrls: browser.deniedUrls.filter((u) => u !== target) },
        '已移除禁止规则'
      );
    }
  };

  const effectiveDownloadDir = browser.downloadLocation || defaultDownloadDir || '系统默认下载目录';
  const isEdge = browser.agentBrowser === 'edge-existing';
  const companionBrowserName = isEdge ? 'Edge' : 'Chrome';
  const extensionPage = isEdge ? 'edge://extensions' : 'chrome://extensions';
  const pairedProfiles = connection?.connections.filter((profile) => profile.browser === browser.agentBrowser) ?? [];

  return (
    <>
      <h1 className="codex-settings-h1">浏览器</h1>
      <p className="codex-settings-sub">配置内置浏览器、链接打开方式、下载目录以及浏览器代理访问规则</p>

      {/* Section 1: 内置浏览器 */}
      <div className="codex-settings-section">
        <div className="codex-settings-section-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Globe size={14} color="#2563eb" />
          <span>内置浏览器</span>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">链接打开方式</div>
            <div className="codex-setting-desc">选择在对话中点击网页链接时的默认打开方式</div>
          </div>
          <div className="codex-setting-control">
            <div
              style={{
                display: 'inline-flex',
                padding: 3,
                borderRadius: 999,
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border-card)',
                gap: 2,
              }}
            >
              {(
                [
                  { id: 'external', label: '外部浏览器' },
                  { id: 'builtin', label: '内置浏览器' },
                ] as const
              ).map((opt) => {
                const active = browser.openLinksIn === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      void updateBrowser(
                        { openLinksIn: opt.id },
                        opt.id === 'builtin'
                          ? '已设为优先在 Sigma Desk 内置浏览器中打开链接'
                          : '已设为在系统外部浏览器中打开链接'
                      )
                    }
                    style={{
                      padding: '5px 13px',
                      borderRadius: 999,
                      border: 'none',
                      fontSize: 12.5,
                      fontWeight: active ? 600 : 500,
                      background: active ? 'var(--bg-elevated)' : 'transparent',
                      color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                      boxShadow: active ? '0 1px 3px rgba(15,23,42,0.08)' : 'none',
                      cursor: 'pointer',
                      transition: 'all 0.14s ease',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">下载位置</div>
            <div className="codex-setting-desc">内置浏览器下载的文件将保存到此文件夹</div>
            <div
              style={{
                marginTop: 5,
                fontSize: 12.5,
                color: 'var(--text-primary)',
                fontFamily: 'var(--font-mono)',
                wordBreak: 'break-all',
              }}
            >
              {effectiveDownloadDir}
            </div>
          </div>
          <div className="codex-setting-control">
            <button
              type="button"
              className="btn"
              style={{
                borderRadius: 999,
                padding: '6px 14px',
                fontSize: 12.5,
                background: 'var(--bg-subtle)',
                borderColor: 'var(--border-card)',
              }}
              onClick={() => void handleChangeDownloadDir()}
            >
              更改…
            </button>
          </div>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">浏览历史</div>
            <div className="codex-setting-desc">
              清除内置浏览器中已访问的 URL 记录与地址栏补全建议
              {history.length > 0 ? `（当前已记录 ${history.length} 条）` : '（当前无历史记录）'}
            </div>
          </div>
          <div className="codex-setting-control">
            <button
              type="button"
              className="btn"
              disabled={history.length === 0}
              style={{
                borderRadius: 999,
                padding: '6px 14px',
                fontSize: 12.5,
                background: 'var(--bg-subtle)',
                borderColor: 'var(--border-card)',
                color: history.length > 0 ? 'var(--text-primary)' : 'var(--text-muted)',
              }}
              onClick={() => void handleClearHistory()}
            >
              清除
            </button>
          </div>
        </div>
      </div>

      {/* Section 2: 浏览器子代理 */}
      <div className="codex-settings-section">
        <div className="codex-settings-section-title">浏览器子代理</div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">浏览器代理连接目标</div>
            <div className="codex-setting-desc">
              配置后，在聊天输入框旁选择本次会话要操作的标签页。
            </div>
          </div>
          <div className="codex-setting-control">
            <OptionDropdown
              ariaLabel="浏览器代理连接目标"
              value={browser.agentBrowser}
              options={AGENT_BROWSER_OPTIONS}
              onChange={(agentBrowser) => void updateBrowser({ agentBrowser }, '已更新浏览器代理连接目标')}
            />
          </div>
        </div>

        {browser.agentBrowser !== 'builtin' && (
          <div className="codex-setting-row">
            <section className="codex-setting-meta browser-companion-settings" aria-labelledby="browser-companion-title">
              <h2 id="browser-companion-title" className="codex-setting-title">Desk 浏览器扩展</h2>
              <p className="codex-setting-desc browser-companion-intro">连接已经打开的 {companionBrowserName}，无需新开窗口。</p>

              <ol className="browser-companion-steps">
                <li className="browser-companion-step">
                  <span className="browser-companion-step-number" aria-hidden="true">1</span>
                  <div className="browser-companion-step-body">
                    <div className="browser-companion-step-copy">
                      <h3>安装扩展</h3>
                      <p>在 <code>{extensionPage}</code> 开启开发者模式，然后加载此文件夹。</p>
                    </div>
                    <button type="button" className="btn" onClick={() => void window.piDesktop.showBrowserExtension()
                      .then((error) => { if (error) onNotify(error); })
                      .catch((error) => onNotify(error.message))}>
                      <FolderOpen size={14} aria-hidden="true" />
                      打开扩展文件夹
                    </button>
                  </div>
                </li>
                <li className="browser-companion-step">
                  <span className="browser-companion-step-number" aria-hidden="true">2</span>
                  <div className="browser-companion-step-body">
                    <div className="browser-companion-step-copy">
                      <h3>连接浏览器</h3>
                      <p>点开 {companionBrowserName} 工具栏里的 Desk 扩展，粘贴连接码。</p>
                    </div>
                    <button type="button" className="btn" disabled={Boolean(connection?.companionError)}
                      onClick={() => void window.piDesktop.makeBrowserPairCode().then((value) => {
                        setPairCode(value);
                        setCopyStatus(false);
                      }).catch((error) => onNotify(error.message))}>
                      生成连接码
                    </button>
                    {pairCodeValid && (
                      <div className="browser-companion-code">
                        <div>
                          <div className="browser-companion-code-label">一次性连接码</div>
                          <code>{pairCode.code}</code>
                        </div>
                        <button type="button" className="btn" onClick={() =>
                          void navigator.clipboard.writeText(pairCode.code)
                            .then(() => setCopyStatus(true)).catch(() => onNotify('可选中连接码手动复制'))
                        }>
                          {copyStatus ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                          <span aria-live="polite">{copyStatus ? '已复制' : '复制'}</span>
                        </button>
                      </div>
                    )}
                    {connection?.companionError && (
                      <p className="browser-companion-error" role="status">{connection.companionError}</p>
                    )}
                  </div>
                </li>
              </ol>

              {pairedProfiles.length > 0 && (
                <div className="browser-companion-profiles">
                  <h3>已配对浏览器</h3>
                  <ul>
                    {pairedProfiles.map((profile) => (
                      <li className="browser-companion-profile" key={profile.id}>
                        <div className="browser-companion-profile-meta">
                          <span>{profile.profile}</span>
                          <small data-online={profile.online}>{profile.online ? '已连接' : '离线'}</small>
                        </div>
                        <button type="button" className="btn" onClick={() => void window.piDesktop.revokeBrowserProfile(profile.id)
                          .then(() => window.piDesktop.getBrowserControlState()).then(setConnection).catch((error) => onNotify(error.message))}>
                          解除配对
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          </div>
        )}

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">浏览器代理执行策略</div>
            <div className="codex-setting-desc">
              管理本次会话的网页访问和操作确认。执行任意网页脚本时会单独征求同意。
            </div>
          </div>
          <div className="codex-setting-control">
            <OptionDropdown
              ariaLabel="浏览器代理执行策略"
              value={browser.actuationMode}
              options={ACTUATION_OPTIONS}
              onChange={(v) => void updateBrowser({ actuationMode: v }, '已更新浏览器代理执行策略')}
            />
          </div>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">浏览器操作规则（URL 白名单 / 黑名单）</div>
            <div className="codex-setting-desc">
              配置浏览器代理允许访问或禁止访问的 URL / 域名规则（已配置允许 {browser.allowedUrls.length} 条、禁止 {browser.deniedUrls.length} 条）
            </div>
          </div>
          <div className="codex-setting-control">
            <button
              type="button"
              className="btn"
              style={{
                borderRadius: 999,
                padding: '6px 14px',
                fontSize: 12.5,
                background: 'var(--bg-subtle)',
                borderColor: 'var(--border-card)',
              }}
              onClick={() => setEditingRules((v) => !v)}
            >
              {editingRules ? '收起' : '编辑'}
            </button>
          </div>
        </div>

        {editingRules && (
          <div
            style={{
              borderTop: '1px solid var(--border-hairline)',
              background: 'var(--bg-subtle)',
              padding: '14px 16px',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
              gap: 14,
            }}
          >
            {/* Allowed URLs */}
            <div
              style={{
                background: 'var(--bg-elevated)',
                border: '1px solid var(--border-card)',
                borderRadius: 12,
                padding: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ fontSize: 12.5, fontWeight: 600, color: '#059669' }}>
                允许访问的 URL / 域名（Allowlist）
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="input-field"
                  style={{ flex: 1, fontSize: 12 }}
                  placeholder="例如 localhost:* 或 github.com"
                  value={allowInput}
                  onChange={(e) => setAllowInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') addRuleUrl('allow');
                  }}
                />
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  onClick={() => addRuleUrl('allow')}
                >
                  <Plus size={13} />
                </button>
              </div>
              {browser.allowedUrls.length === 0 ? (
                <div style={{ fontSize: 11.5, color: '#94a3b8' }}>留空表示按当前策略默认放行非禁止站点</div>
              ) : (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {browser.allowedUrls.map((u) => (
                    <span
                      key={u}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '2px 8px',
                        borderRadius: 999,
                        background: '#ecfdf5',
                        color: '#047857',
                        fontSize: 11.5,
                        fontFamily: 'var(--font-mono)',
                      }}
                    >
                      {u}
                      <button
                        type="button"
                        onClick={() => removeRuleUrl('allow', u)}
                        style={{ border: 'none', background: 'none', cursor: 'pointer', padding: 0, display: 'flex' }}
                      >
                        <X size={11} color="#047857" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Denied URLs */}
            <div
              style={{
                background: 'var(--bg-elevated)',
                border: '1px solid var(--border-card)',
                borderRadius: 12,
                padding: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ fontSize: 12.5, fontWeight: 600, color: '#dc2626' }}>
                禁止访问的 URL / 域名（Denylist）
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="input-field"
                  style={{ flex: 1, fontSize: 12 }}
                  placeholder="例如 bank.example.com"
                  value={denyInput}
                  onChange={(e) => setDenyInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') addRuleUrl('deny');
                  }}
                />
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  onClick={() => addRuleUrl('deny')}
                >
                  <Plus size={13} />
                </button>
              </div>
              {browser.deniedUrls.length === 0 ? (
                <div style={{ fontSize: 11.5, color: '#94a3b8' }}>暂无禁止访问的域名规则</div>
              ) : (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {browser.deniedUrls.map((u) => (
                    <span
                      key={u}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '2px 8px',
                        borderRadius: 999,
                        background: '#fef2f2',
                        color: '#b91c1c',
                        fontSize: 11.5,
                        fontFamily: 'var(--font-mono)',
                      }}
                    >
                      {u}
                      <button
                        type="button"
                        onClick={() => removeRuleUrl('deny', u)}
                        style={{ border: 'none', background: 'none', cursor: 'pointer', padding: 0, display: 'flex' }}
                      >
                        <Trash2 size={11} color="#b91c1c" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
};
