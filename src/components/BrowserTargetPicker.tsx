import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, Check, Globe, RefreshCw } from 'lucide-react';
import type { BrowserControlState, BrowserTabInfo } from '../../electron/browser-protocol';

export function useBrowserTargetState({
  threadId,
  draftTarget,
  onDraftTarget,
  polling = false,
}: {
  threadId?: string;
  draftTarget?: BrowserTabInfo | null;
  onDraftTarget?: (tab: BrowserTabInfo | null) => void;
  polling?: boolean;
}) {
  const [state, setState] = useState<BrowserControlState>();
  const [error, setError] = useState('');
  const selected = threadId ? state?.selection ?? null : draftTarget ?? null;

  const refresh = useCallback(() => {
    return window.piDesktop
      ?.getBrowserControlState?.(threadId)
      .then((value) => {
        setState(value);
        setError('');
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : String(err));
      });
  }, [threadId]);

  useEffect(() => {
    let active = true;
    const load = () => {
      void window.piDesktop
        ?.getBrowserControlState?.(threadId)
        .then((value) => {
          if (active) {
            setState(value);
            setError('');
          }
        })
        .catch((err) => {
          if (active) setError(err instanceof Error ? err.message : String(err));
        });
    };
    load();
    const offChanged = window.piDesktop?.onBrowserStateChanged?.(load);
    const timer = polling ? window.setInterval(load, 5000) : undefined;
    return () => {
      active = false;
      offChanged?.();
      if (timer != null) window.clearInterval(timer);
    };
  }, [polling, threadId]);

  const select = useCallback(
    async (tab: BrowserTabInfo | null) => {
      if (!threadId) {
        onDraftTarget?.(tab);
        return true;
      }
      try {
        const next = await window.piDesktop.selectBrowserTarget(threadId, tab?.id ?? null, tab?.url);
        setState(next);
        setError('');
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return false;
      }
    },
    [threadId, onDraftTarget]
  );

  return { state, selected, error, refresh, select };
}

export function BrowserTargetPanel({
  state,
  selected,
  error,
  onRefresh,
  onSelect,
  onBack,
  onClose,
}: {
  state?: BrowserControlState;
  selected: BrowserTabInfo | null;
  error?: string;
  onRefresh: () => void;
  onSelect: (tab: BrowserTabInfo | null) => Promise<boolean> | void;
  onBack?: () => void;
  onClose?: () => void;
}) {
  const [query, setQuery] = useState('');

  const filteredTabs = useMemo(() => {
    const tabs = state?.tabs ?? [];
    const needle = query.trim().toLowerCase();
    if (!needle) return tabs;
    return tabs.filter(
      (tab) =>
        tab.title.toLowerCase().includes(needle) ||
        tab.url.toLowerCase().includes(needle) ||
        tab.profile.toLowerCase().includes(needle)
    );
  }, [state?.tabs, query]);

  const handleChoose = async (tab: BrowserTabInfo | null) => {
    const ok = await onSelect(tab);
    if (ok !== false) onClose?.();
  };

  return (
    <section
      className="popover-card browser-target-menu"
      aria-label="浏览器标签页"
      data-composer-menu-anchor="add-context"
    >
      <div className="browser-target-menu-heading">
        <div className="browser-target-heading-left">
          {onBack && (
            <button
              type="button"
              className="icon-btn-sm"
              aria-label="返回添加上下文"
              title="返回"
              onClick={onBack}
            >
              <ChevronLeft size={14} />
            </button>
          )}
          <strong>浏览器标签页</strong>
        </div>
        <button
          type="button"
          className="icon-btn-sm"
          aria-label="刷新标签页"
          title="刷新标签页"
          onClick={onRefresh}
        >
          <RefreshCw size={13.5} />
        </button>
      </div>
      {error && <p role="status">{error}</p>}
      {state?.enabled === false ? (
        <p>浏览器代理已关闭，可在「设置 → 应用 → 浏览器」启用。</p>
      ) : state?.tabs.length ? (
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
            {filteredTabs.length ? (
              filteredTabs.map((tab) => (
                <button
                  type="button"
                  key={tab.id}
                  onClick={() => void handleChoose(tab)}
                  title={tab.url}
                >
                  <span>
                    <strong>
                      {tab.active && <span className="browser-target-active-badge">当前</span>}
                      {tab.title || new URL(tab.url).hostname}
                    </strong>
                    <small>
                      {tab.profile} · {tab.url}
                    </small>
                  </span>
                  {tab.id === selected?.id && <Check size={15} aria-label="已绑定" />}
                </button>
              ))
            ) : (
              <p>没有匹配的标签页。</p>
            )}
          </div>
        </>
      ) : (
        <p>
          {!state
            ? '正在读取标签页…'
            : state.target === 'builtin'
              ? '先在右侧内置浏览器打开网页。'
              : '先打开浏览器，并在「设置 → 应用 → 浏览器」完成扩展配对。'}
        </p>
      )}
      {selected && (
        <button
          type="button"
          className="btn browser-target-unbind-btn"
          onClick={() => void handleChoose(null)}
        >
          解除此会话的绑定
        </button>
      )}
    </section>
  );
}

export function BrowserTargetPicker({
  threadId,
  draftTarget,
  onDraftTarget,
}: {
  threadId?: string;
  draftTarget?: BrowserTabInfo | null;
  onDraftTarget?: (tab: BrowserTabInfo | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { state, selected, error, refresh, select } = useBrowserTargetState({
    threadId,
    draftTarget,
    onDraftTarget,
    polling: open,
  });

  useEffect(() => {
    if (!open) return;
    const onOutside = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onOutside);
    return () => document.removeEventListener('pointerdown', onOutside);
  }, [open]);

  return (
    <div
      className="browser-target-picker"
      ref={ref}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          setOpen(false);
        }
      }}
    >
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
        <BrowserTargetPanel
          state={state}
          selected={selected}
          error={error}
          onRefresh={() => void refresh()}
          onSelect={select}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
