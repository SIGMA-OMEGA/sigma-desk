import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Hand, ShieldAlert } from 'lucide-react';
import type { PermissionMode } from '../types/pi';

interface ApprovalModePickerProps {
  value: PermissionMode;
  onChange: (mode: PermissionMode) => void;
  disabled?: boolean;
  /** 'composer' opens upward as a pill; 'settings' opens downward as a sleek bordered button */
  variant?: 'composer' | 'settings';
}

const ShieldTerminalIcon: React.FC<{ size?: number; color?: string }> = ({
  size = 18,
  color = 'currentColor',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke={color}
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M12 3l7.5 3.2v5.3c0 4.8-3.2 8.9-7.5 10.2-4.3-1.3-7.5-5.4-7.5-10.2V6.2L12 3z" />
    <path d="M9.2 10.4l2 1.6-2 1.6" />
    <path d="M12.8 13.6h2.4" />
  </svg>
);

export const APPROVAL_OPTIONS: Array<{
  value: PermissionMode;
  label: string;
  desc: string;
  danger?: boolean;
}> = [
  {
    value: 'readonly',
    label: '请求批准',
    desc: '编辑文件或执行命令时询问（只读审查）',
  },
  {
    value: 'full',
    label: '帮我批准',
    desc: '仅对检测到的风险操作请求批准',
  },
  {
    value: 'approve',
    label: '完全访问权限',
    desc: '不受限地访问网络和本机任意文件',
    danger: true,
  },
];

export const ApprovalModePicker: React.FC<ApprovalModePickerProps> = ({
  value,
  onChange,
  disabled = false,
  variant = 'settings',
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, []);

  const current = APPROVAL_OPTIONS.find((o) => o.value === value) ?? APPROVAL_OPTIONS[1];

  const renderIcon = (mode: PermissionMode, size = 18) => {
    if (mode === 'readonly') return <Hand size={size} strokeWidth={1.7} />;
    if (mode === 'approve') return <ShieldAlert size={size} strokeWidth={1.75} />;
    return <ShieldTerminalIcon size={size} />;
  };

  return (
    <div className="approval-picker-root" ref={rootRef}>
      {variant === 'composer' ? (
        <button
          type="button"
          className={`composer-pill-btn ${current.danger ? 'approval-danger-text' : ''}`}
          disabled={disabled}
          onClick={() => setOpen((v) => !v)}
          title={`切换 Pi 操作批准模式（当前：${current.label}）`}
          aria-label={`批准模式：${current.label}`}
          aria-expanded={open}
        >
          {renderIcon(current.value, 15)}
          <span>{current.label}</span>
        </button>
      ) : (
        <button
          type="button"
          className={`codex-approval-trigger ${open ? 'open' : ''} ${current.danger ? 'danger' : ''}`}
          disabled={disabled}
          onClick={() => setOpen((v) => !v)}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            {renderIcon(current.value, 15)}
            <span>{current.label}</span>
          </span>
          <ChevronDown size={14} strokeWidth={1.8} style={{ opacity: 0.65 }} />
        </button>
      )}

      {open && (
        <div
          className={`codex-approval-popover ${variant === 'composer' ? 'upward' : 'downward'}`}
        >
          <div className="codex-approval-list">
            {APPROVAL_OPTIONS.map((opt) => {
              const selected = opt.value === value;
              return (
                <button
                  type="button"
                  key={opt.value}
                  className={`codex-approval-option ${selected ? 'selected' : ''} ${opt.danger ? 'danger' : ''}`}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                >
                  <span className="codex-approval-option-icon">
                    {renderIcon(opt.value, 15)}
                  </span>
                  <span className="codex-approval-option-text">
                    <span className="codex-approval-option-title">{opt.label}</span>
                    <span className="codex-approval-option-desc">{opt.desc}</span>
                  </span>
                  <span className="codex-approval-option-check">
                    {selected && <Check size={14} strokeWidth={2} />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
