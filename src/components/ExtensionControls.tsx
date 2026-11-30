import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Plus, Search, X } from 'lucide-react';

/**
 * Lightweight, lag-free fixed modal overlay with independent scroll body and fixed footer.
 * Avoids native <dialog> + backdrop-filter compositor stutters in Electron.
 */
export function ExtensionDialog({
  title,
  description,
  busy,
  onClose,
  footer,
  children,
}: {
  title: string;
  description?: string;
  busy?: boolean;
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const titleId = React.useId();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);

  const modal = (
    <div
      className="ext-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <div
        className="ext-modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="ext-modal-head">
          <div style={{ minWidth: 0 }}>
            <h2 id={titleId}>{title}</h2>
            {description && <p>{description}</p>}
          </div>
          <button
            type="button"
            className="extensions-icon-button"
            title="关闭"
            aria-label="关闭"
            disabled={busy}
            onClick={onClose}
          >
            <X size={17} />
          </button>
        </header>
        <div className="ext-modal-body">{children}</div>
        {footer && <footer className="ext-modal-footer">{footer}</footer>}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}

export function ExtensionSearch({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <div className="extensions-search">
      <Search size={15} aria-hidden="true" />
      <input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {value && (
        <button
          type="button"
          className="extensions-icon-button"
          aria-label="清空搜索"
          onClick={() => onChange('')}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}

export function ExtensionAdd({
  label,
  items,
}: {
  label: string;
  items: { label: string; description?: string; icon: React.ReactNode; action: () => void }[];
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (event.target instanceof Node && !ref.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  return (
    <div
      className="extensions-add"
      ref={ref}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false);
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="extensions-button primary pill"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Plus size={15} strokeWidth={2.1} />
        <span>{label}</span>
        <ChevronDown className="extensions-add-arrow" size={14} />
      </button>
      {open && (
        <div className="extensions-add-popover">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => {
                setOpen(false);
                item.action();
              }}
            >
              <span className="extensions-add-popover-icon">{item.icon}</span>
              <span className="extensions-add-popover-text">
                <strong>{item.label}</strong>
                {item.description && <small>{item.description}</small>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ExtensionEmpty({
  icon,
  title,
  description,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="extensions-empty">
      <div className="extensions-empty-mark">{icon}</div>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {children}
    </div>
  );
}

export function GitHubImportDialog({
  kind,
  onClose,
  onImport,
}: {
  kind: '插件' | '技能';
  onClose: () => void;
  onImport: (url: string) => Promise<void>;
}) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    if (busy || !url.trim()) return;
    setBusy(true);
    setError('');
    try {
      await onImport(url.trim());
    } catch (err) {
      setError(extensionError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ExtensionDialog
      title={`从 GitHub 下载${kind}`}
      busy={busy}
      onClose={onClose}
      description={
        kind === '技能'
          ? '粘贴包含 SKILL.md 的公开 GitHub 仓库、目录或 Raw 文件链接。'
          : '粘贴包含 sigma-plugin.json 的公开 GitHub 仓库或子目录链接。'
      }
      footer={
        <>
          <button className="extensions-button" type="button" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button
            className="extensions-button primary"
            type="button"
            disabled={busy || !url.trim()}
            onClick={() => void submit()}
          >
            {busy ? '下载中…' : '下载并安装'}
          </button>
        </>
      }
    >
      <div className="extensions-form">
        <label>
          GitHub 地址
          <input
            type="url"
            required
            autoFocus
            value={url}
            disabled={busy}
            placeholder="https://github.com/org/repo/tree/main/path"
            onChange={(event) => setUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void submit();
              }
            }}
          />
        </label>
        <small>下载会保留目录中的配套脚本与模板，默认处于停用状态，确认内容后可一键启用。</small>
        {error && (
          <p className="extensions-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </ExtensionDialog>
  );
}

export function extensionError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}
