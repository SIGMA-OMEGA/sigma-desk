import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

type TooltipPlacement = 'right' | 'bottom' | 'left' | 'top';

interface CodexTooltipProps {
  label: string;
  shortcut?: string;
  placement?: TooltipPlacement;
  delayMs?: number;
  disabled?: boolean;
  children: React.ReactElement<any>;
}

interface TooltipCoords {
  top: number;
  left: number;
}

export const CodexTooltip: React.FC<CodexTooltipProps> = ({
  label,
  shortcut,
  placement = 'right',
  delayMs = 100,
  disabled = false,
  children,
}) => {
  const triggerRef = useRef<HTMLElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const [coords, setCoords] = useState<TooltipCoords | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== undefined) {
      window.clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
  }, []);

  const hide = useCallback(() => {
    clearTimer();
    setCoords(null);
  }, [clearTimer]);

  const computeCoords = useCallback(
    (el: HTMLElement): TooltipCoords => {
      const rect = el.getBoundingClientRect();
      const gap = 8;
      if (placement === 'right') {
        return { left: rect.right + gap, top: rect.top + rect.height / 2 };
      }
      if (placement === 'left') {
        return { left: rect.left - gap, top: rect.top + rect.height / 2 };
      }
      if (placement === 'top') {
        return { left: rect.left + rect.width / 2, top: rect.top - gap };
      }
      return { left: rect.left + rect.width / 2, top: rect.bottom + gap };
    },
    [placement]
  );

  const show = useCallback(
    (el: HTMLElement | null) => {
      if (disabled || !el || !label) return;
      clearTimer();
      timerRef.current = window.setTimeout(() => {
        if (!el.isConnected) return;
        setCoords(computeCoords(el));
      }, delayMs);
    },
    [clearTimer, computeCoords, delayMs, disabled, label]
  );

  useEffect(() => clearTimer, [clearTimer]);

  useEffect(() => {
    if (!coords) return;
    const onDismiss = () => hide();
    window.addEventListener('scroll', onDismiss, true);
    window.addEventListener('resize', onDismiss);
    window.addEventListener('blur', onDismiss);
    return () => {
      window.removeEventListener('scroll', onDismiss, true);
      window.removeEventListener('resize', onDismiss);
      window.removeEventListener('blur', onDismiss);
    };
  }, [coords, hide]);

  // Clamp inside viewport so tooltips near screen edges are never clipped
  useLayoutEffect(() => {
    const tip = tooltipRef.current;
    if (!tip || !coords) return;
    const rect = tip.getBoundingClientRect();
    const pad = 8;
    let dx = 0;
    let dy = 0;
    if (rect.right > window.innerWidth - pad) {
      dx = window.innerWidth - pad - rect.right;
    } else if (rect.left < pad) {
      dx = pad - rect.left;
    }
    if (rect.bottom > window.innerHeight - pad) {
      dy = window.innerHeight - pad - rect.bottom;
    } else if (rect.top < pad) {
      dy = pad - rect.top;
    }
    if (dx !== 0) tip.style.left = `${coords.left + dx}px`;
    if (dy !== 0) tip.style.top = `${coords.top + dy}px`;
  }, [coords, label, shortcut]);

  const childProps = children.props as Record<string, any>;
  const cloned = React.cloneElement(children, {
    ref: (node: HTMLElement | null) => {
      triggerRef.current = node;
      const origRef = (children as any).ref;
      if (typeof origRef === 'function') origRef(node);
      else if (origRef && typeof origRef === 'object') origRef.current = node;
    },
    title: undefined,
    'aria-label': childProps['aria-label'] || label,
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
      childProps.onMouseEnter?.(e);
      show(e.currentTarget);
    },
    onMouseLeave: (e: React.MouseEvent<HTMLElement>) => {
      childProps.onMouseLeave?.(e);
      hide();
    },
    onMouseDown: (e: React.MouseEvent<HTMLElement>) => {
      childProps.onMouseDown?.(e);
      hide();
    },
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      childProps.onFocus?.(e);
      if (e.currentTarget.matches(':focus-visible')) {
        show(e.currentTarget);
      }
    },
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      childProps.onBlur?.(e);
      hide();
    },
  });

  return (
    <>
      {cloned}
      {coords &&
        !disabled &&
        createPortal(
          <div
            ref={tooltipRef}
            className={`codex-tooltip placement-${placement}`}
            style={{ top: coords.top, left: coords.left }}
            role="tooltip"
          >
            <span>{label}</span>
            {shortcut && <kbd className="codex-tooltip-kbd">{shortcut}</kbd>}
          </div>,
          document.body
        )}
    </>
  );
};
