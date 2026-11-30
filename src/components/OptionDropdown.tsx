import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface OptionDropdownItem<T extends string = string> {
  value: T;
  label: string;
  description?: string;
}

interface OptionDropdownProps<T extends string = string> {
  value: T;
  options: Array<OptionDropdownItem<T>>;
  onChange: (value: T) => void;
  align?: 'left' | 'right';
  minMenuWidth?: number;
  ariaLabel?: string;
}

/**
 * Antigravity-style floating pill dropdown with generous gap, rounded card,
 * title + subtitle rows, and right-aligned checkmark on the active item.
 */
export function OptionDropdown<T extends string = string>({
  value,
  options,
  onChange,
  align = 'right',
  minMenuWidth = 250,
  ariaLabel,
}: OptionDropdownProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const selected = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}
    >
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((v) => !v)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          minWidth: 112,
          padding: '6px 12px 6px 14px',
          borderRadius: 999,
          border: open ? '1px solid #cbd5e1' : '1px solid transparent',
          background: open ? '#e9ecef' : '#f1f3f5',
          color: '#1e293b',
          fontSize: 13,
          fontWeight: 500,
          cursor: 'pointer',
          transition: 'background 0.14s ease, border-color 0.14s ease',
        }}
      >
        <span>{selected?.label ?? value}</span>
        <ChevronDown
          size={14}
          strokeWidth={1.9}
          style={{
            color: '#64748b',
            transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform 0.15s ease',
            flexShrink: 0,
          }}
        />
      </button>

      {open && (
        <div
          role="listbox"
          style={{
            position: 'absolute',
            top: 'calc(100% + 8px)',
            [align === 'right' ? 'right' : 'left']: 0,
            minWidth: minMenuWidth,
            maxWidth: 320,
            padding: 6,
            borderRadius: 14,
            background: '#ffffff',
            border: '1px solid #e5e7eb',
            boxShadow: '0 14px 36px rgba(15, 23, 42, 0.12), 0 2px 8px rgba(15, 23, 42, 0.05)',
            zIndex: 60,
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
          }}
        >
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  setOpen(false);
                  if (opt.value !== value) onChange(opt.value);
                }}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '9px 12px',
                  borderRadius: 10,
                  border: 'none',
                  background: active ? '#f1f3f5' : 'transparent',
                  textAlign: 'left',
                  cursor: 'pointer',
                  transition: 'background 0.12s ease',
                }}
                onMouseEnter={(e) => {
                  if (!active) e.currentTarget.style.background = '#f8fafc';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = active ? '#f1f3f5' : 'transparent';
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                  <span style={{ fontSize: 13.5, fontWeight: active ? 600 : 500, color: '#0f172a' }}>
                    {opt.label}
                  </span>
                  {opt.description && (
                    <span style={{ fontSize: 12, color: '#64748b', lineHeight: 1.4 }}>
                      {opt.description}
                    </span>
                  )}
                </div>
                {active && (
                  <Check size={15} strokeWidth={2.2} style={{ color: '#0f172a', flexShrink: 0 }} />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
