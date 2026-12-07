import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Globe, Check, RefreshCw } from 'lucide-react';
import type { BrowserControlState, BrowserTabInfo } from '../../electron/browser-protocol';

export function BrowserTargetPicker({ threadId, draftTarget, onDraftTarget }: {
  threadId?: string;
  draftTarget?: BrowserTabInfo | null;
  onDraftTarget?: (tab: BrowserTabInfo | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<BrowserControlState>();
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const selected = threadId ? state?.selection : draftTarget;

  useEffect(() => {
    let current = true;
    const load = () => window.piDesktop?.getBrowserControlState?.(threadId).then((value) => {
      if (current) setState(value);
    }).catch((err) => { if (current) setError(err.message); });
    void load();
    const offChanged = window.piDesktop?.onBrowserStateChanged?.(load);
    const timer = open ? setInterval(load, 5000) : undefined;
    return () => {
      current = false;
      offChanged?.();
      clearInterval(timer);
    };
  }, [open, threadId]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const onOutside = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onOutside);
    return () => document.removeEventListener('pointerdown', onOutside);
  }, [open]);

  const filteredTabs = useMemo(() => {
    const tabs = state?.tabs ?? [];
    const needle = query.trim().toLowerCase();
    if (!needle) return tabs;
    return tabs.filter((tab) =>
      tab.title.toLowerCase().includes(needle) ||
      tab.url.toLowerCase().includes(needle) ||
      tab.profile.toLowerCase().includes(needle),
    );
  }, [state?.tabs, query]);

  async function select(tab: BrowserTabInfo | null) {
    if (!threadId) {
      onDraftTarget?.(tab);
      setOpen(false);
      return;
    }
    try {
      const next = await window.piDesktop.selectBrowserTarget(threadId, tab?.id ?? null, tab?.url);
      setState(next);
      setError('');
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="browser-target-picker" ref={ref} onKeyDown={(event) => {
      if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); }
    }}>
      <button
        type="button"
        className={'icon-btn-sm' + (selected ? ' browser-target-bound' : '')}
        title={selected?.title || '选择浏览器标签页'}
        aria-label="选择浏览器标签页"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Globe size={16} />
      </button>
      {open && (
        <section className="popover-card browser-target-menu" aria-label="浏览器标签页">
          <div className="browser-target-menu-heading">
            <strong>浏览器标签页</strong>
            <button type="button" className="icon-btn-sm" aria-label="刷新标签页" onClick={() =>
              void window.piDesktop.getBrowserControlState(threadId).then(setState).catch((err) => setError(err.message))
            }><RefreshCw size={14} /></button>
          </div>
          {error && <p role="status">{error}</p>}
          {state?.enabled === false ? <p>浏览器代理已关闭。</p> : state?.tabs.length ? (
            <>
              {state.tabs.length > 5 && (
                <input
                  type="search"
                  className="input-field browser-target-search"
                  placeholder="搜索标签标题或网址…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              )}
              <div className="browser-target-list">
                {filteredTabs.length ? filteredTabs.map((tab) => (
                  <button type="button" key={tab.id} onClick={() => void select(tab)} title={tab.url}>
                    <span>
                      <strong>
                        {tab.active && <span className="browser-target-active-badge">当前</span>}
                        {tab.title || new URL(tab.url).hostname}
                      </strong>
                      <small>{tab.profile} · {tab.url}</small>
                    </span>
                    {tab.id === selected?.id && <Check size={15} aria-label="已绑定" />}
                  </button>
                )) : <p>没有匹配的标签页。</p>}
              </div>
            </>
          ) : (
            <p>{!state ? '正在读取标签页…' : state.target === 'builtin'
              ? '先在右侧内置浏览器打开网页。'
              : '先打开浏览器，并在「设置 → 应用 → 浏览器」完成扩展配对。'}</p>
          )}
          {selected && <button type="button" className="btn" onClick={() => void select(null)}>解除此会话的绑定</button>}
        </section>
      )}
    </div>
  );
}
