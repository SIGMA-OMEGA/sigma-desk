import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface OptionDropdownItem<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  swatch?: {
    background: string;
    accent: string;
  };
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
 * Antigravity-style floating pill dropdown with theme-aware surfaces,
 * optional color swatch preview, title + subtitle rows, and right-aligned checkmark.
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

  const renderSwatch = (swatch?: { background: string; accent: string }, size = 14) => {
    if (!swatch) return null;
    return (
      <span
        aria-hidden="true"
        style={{
          width: size,
          height: size,
          borderRadius: 999,
          flexShrink: 0,
          background: `linear-gradient(135deg, ${swatch.background} 55%, ${swatch.accent} 55%)`,
          border: '1px solid var(--border-card)',
          boxShadow: 'inset 0 0 0 1px rgba(255, 255, 255, 0.22)',
        }}
      />
    );
  };

  return (
    <div
      ref={rootRef}
      style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}
    >
      <button
        type="button"
        className="option-dropdown-trigger"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((v) => !v)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 9,
          minWidth: 112,
          padding: '6px 12px 6px 13px',
          borderRadius: 999,
          border: open ? '1px solid var(--border-focus)' : '1px solid var(--border-hairline)',
          background: open ? 'var(--bg-hover)' : 'var(--bg-subtle)',
          color: 'var(--text-primary)',
          fontFamily: 'inherit',
          fontSize: 13,
          fontWeight: 500,
          cursor: 'pointer',
          transition: 'background 0.14s ease, border-color 0.14s ease',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
          {renderSwatch(selected?.swatch, 13)}
          <span>{selected?.label ?? value}</span>
        </span>
        <ChevronDown
          size={14}
          strokeWidth={1.9}
          style={{
            color: 'var(--text-muted)',
            transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform 0.15s ease',
            flexShrink: 0,
          }}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className="option-dropdown-menu"
          style={{
            position: 'absolute',
            top: 'calc(100% + 8px)',
            [align === 'right' ? 'right' : 'left']: 0,
            minWidth: minMenuWidth,
            maxWidth: 320,
            maxHeight: 360,
            overflowY: 'auto',
            padding: 6,
            borderRadius: 14,
            background: 'var(--bg-elevated, var(--bg-canvas))',
            border: '1px solid var(--border-card)',
            boxShadow: 'var(--shadow-popover)',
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
                  background: active ? 'var(--bg-active)' : 'transparent',
                  textAlign: 'left',
                  fontFamily: 'inherit',
                  cursor: 'pointer',
                  transition: 'background 0.12s ease',
                }}
                onMouseEnter={(e) => {
                  if (!active) e.currentTarget.style.background = 'var(--bg-hover)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = active ? 'var(--bg-active)' : 'transparent';
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  {renderSwatch(opt.swatch, 15)}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                    <span
                      style={{
                        fontSize: 13.5,
                        fontWeight: active ? 600 : 500,
                        color: 'var(--text-primary)',
                      }}
                    >
                      {opt.label}
                    </span>
                    {opt.description && (
                      <span
                        style={{
                          fontSize: 12,
                          color: 'var(--text-muted)',
                          lineHeight: 1.4,
                        }}
                      >
                        {opt.description}
                      </span>
                    )}
                  </div>
                </div>
                {active && (
                  <Check
                    size={15}
                    strokeWidth={2.2}
                    style={{ color: 'var(--text-primary)', flexShrink: 0 }}
                  />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
