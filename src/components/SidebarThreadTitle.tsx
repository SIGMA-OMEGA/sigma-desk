import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Folder, Laptop } from 'lucide-react';
import type { ThreadItem } from '../types/pi';

const relativeTime = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' });

function formatUpdatedAt(timestamp: number) {
  const seconds = Math.max(0, (Date.now() - timestamp) / 1000);
  if (seconds < 60) return '刚刚';
  if (seconds < 3600) return relativeTime.format(-Math.floor(seconds / 60), 'minute');
  if (seconds < 86400) return relativeTime.format(-Math.floor(seconds / 3600), 'hour');
  if (seconds < 30 * 86400) return relativeTime.format(-Math.floor(seconds / 86400), 'day');
  return new Date(timestamp).toLocaleDateString('zh-CN');
}

function getPreviewPosition(anchor: HTMLElement) {
  const row = (anchor.closest('.thread-row') ?? anchor).getBoundingClientRect();
  const width = Math.min(380, window.innerWidth - 16);
  const right = row.right + 6;
  const rightSpace = window.innerWidth - right - 8;
  const fitsBeside = rightSpace >= Math.min(240, width);
  const belowSpace = window.innerHeight - row.bottom - 16;
  const aboveSpace = row.top - 16;
  const above = !fitsBeside && belowSpace < 140 && aboveSpace > belowSpace;
  return {
    left: fitsBeside ? right : Math.max(8, Math.min(row.left, window.innerWidth - width - 8)),
    top: fitsBeside ? row.top : above ? row.top - 8 : row.bottom + 8,
    width: fitsBeside ? Math.min(width, rightSpace) : width,
    maxHeight: Math.min(220, fitsBeside ? window.innerHeight - 16 : above ? aboveSpace : belowSpace),
    above,
  };
}

export function SidebarThreadTitle({ thread, projectName, disabled }: {
  thread: ThreadItem;
  projectName: string;
  disabled: boolean;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const descriptionId = useId();
  const [preview, setPreview] = useState<{ distance: number; position: ReturnType<typeof getPreviewPosition> } | null>(null);

  const cancelTimer = useCallback(() => window.clearTimeout(timer.current), []);
  const dismiss = useCallback(() => {
    cancelTimer();
    setPreview(null);
  }, [cancelTimer]);

  function queuePreview() {
    cancelTimer();
    if (disabled || preview) return;
    timer.current = window.setTimeout(() => {
      const anchor = buttonRef.current;
      const text = textRef.current;
      if (!anchor || !text) return;
      const distance = text.scrollWidth - anchor.clientWidth;
      if (distance > 0) setPreview({ distance, position: getPreviewPosition(anchor) });
    }, 400);
  }

  function queueDismiss() {
    cancelTimer();
    if (preview) timer.current = window.setTimeout(dismiss, 200);
  }

  useEffect(() => cancelTimer, [cancelTimer]);

  useEffect(() => {
    dismiss();
  }, [disabled, thread.title, dismiss]);

  const visible = disabled ? null : preview;

  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card || !visible) return;
    const { height } = card.getBoundingClientRect();
    const { top, above } = visible.position;
    const preferredTop = above ? top - height : top;
    card.style.top = `${Math.max(8, Math.min(preferredTop, window.innerHeight - height - 8))}px`;
  }, [visible, projectName]);

  useEffect(() => {
    if (!visible) return;
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && event.target.contains(buttonRef.current)) dismiss();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss();
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', dismiss);
    window.addEventListener('blur', dismiss);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('keydown', onKey);
    };
  }, [visible, dismiss]);

  const style = visible ? {
    '--thread-title-travel': `-${visible.distance}px`,
    '--thread-title-duration': `${Math.max(1.2, visible.distance / 42) + 0.5}s`,
  } as CSSProperties : undefined;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`thread-title${visible ? ' is-scrolling' : ''}`}
        style={style}
        aria-describedby={visible ? `${descriptionId}-time ${descriptionId}-project` : undefined}
        onMouseEnter={queuePreview}
        onMouseLeave={queueDismiss}
        onFocus={(event) => { if (event.currentTarget.matches(':focus-visible')) queuePreview(); }}
        onBlur={dismiss}
        onKeyDown={(event) => { if (event.key === 'Escape') dismiss(); }}
        onClick={dismiss}
      >
        <span ref={textRef} className="thread-title-text">{thread.title}</span>
      </button>
      {visible && createPortal(
        <div
          ref={cardRef}
          className="thread-title-preview"
          style={{ left: visible.position.left, width: visible.position.width, maxHeight: visible.position.maxHeight }}
          role="tooltip"
          onMouseEnter={cancelTimer}
          onMouseLeave={queueDismiss}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.stopPropagation()}
        >
          <div className="thread-title-preview-header">
            <strong>{thread.title}</strong>
            <span id={`${descriptionId}-time`} className="thread-title-preview-time">
              <Laptop size={14} aria-hidden="true" />
              {formatUpdatedAt(thread.updatedAt)}
            </span>
          </div>
          <div id={`${descriptionId}-project`} className="thread-title-preview-project">
            <Folder size={15} aria-hidden="true" />
            <span>{projectName}</span>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
