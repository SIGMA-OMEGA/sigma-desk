import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Clock, Folder, MessageCircle } from 'lucide-react';
import type { ThreadItem } from '../types/pi';

function formatUpdatedAt(timestamp: number): string {
  if (!timestamp) return '';
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const datePart =
    d.getFullYear() === now.getFullYear()
      ? `${month}月${day}日`
      : `${d.getFullYear()}年${month}月${day}日`;
  return `更新于 ${datePart}, ${hh}:${mm}`;
}

function getPreviewPosition(anchor: HTMLElement) {
  const row = (anchor.closest('.thread-row') ?? anchor).getBoundingClientRect();
  const maxWidth = Math.min(316, window.innerWidth - 16);
  const right = row.right + 10;
  const rightSpace = window.innerWidth - right - 12;
  const fitsBeside = rightSpace >= Math.min(220, maxWidth);
  const belowSpace = window.innerHeight - row.bottom - 16;
  const aboveSpace = row.top - 16;
  const above = !fitsBeside && belowSpace < 140 && aboveSpace > belowSpace;
  return {
    left: fitsBeside ? right : Math.max(8, Math.min(row.left, window.innerWidth - maxWidth - 8)),
    top: fitsBeside ? row.top - 4 : above ? row.top - 8 : row.bottom + 8,
    maxWidth: fitsBeside ? Math.min(maxWidth, rightSpace) : maxWidth,
    maxHeight: Math.min(220, fitsBeside ? window.innerHeight - 16 : above ? aboveSpace : belowSpace),
    above,
  };
}

const MARQUEE_GAP = 32;
const MARQUEE_SPEED = 42;

export function SidebarThreadTitle({
  thread,
  projectName,
  disabled,
  isStandalone = false,
}: {
  thread: ThreadItem;
  projectName: string;
  disabled: boolean;
  isStandalone?: boolean;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const descriptionId = useId();
  const [preview, setPreview] = useState<{
    shouldScroll: boolean;
    loopDistance: number;
    position: ReturnType<typeof getPreviewPosition>;
  } | null>(null);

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
      const fullWidth = text.scrollWidth;
      const isOverflowing = fullWidth - anchor.clientWidth > 1;
      setPreview({
        shouldScroll: isOverflowing,
        loopDistance: fullWidth + MARQUEE_GAP,
        position: getPreviewPosition(anchor),
      });
    }, 180);
  }

  function queueDismiss() {
    cancelTimer();
    if (preview) timer.current = window.setTimeout(dismiss, 160);
  }

  useEffect(() => cancelTimer, [cancelTimer]);

  useEffect(() => {
    dismiss();
  }, [disabled, thread.title, dismiss]);

  const visible = disabled ? null : preview;

  useLayoutEffect(() => {
    const card = cardRef.current;
    if (card && visible) {
      const { height } = card.getBoundingClientRect();
      const { top, above } = visible.position;
      const preferredTop = above ? top - height : top;
      card.style.top = `${Math.max(8, Math.min(preferredTop, window.innerHeight - height - 8))}px`;
    }
    const text = textRef.current;
    if (text && visible?.shouldScroll) {
      const exactLoop = text.getBoundingClientRect().width + MARQUEE_GAP;
      if (Math.abs(exactLoop - visible.loopDistance) > 0.5) {
        setPreview((prev) => (prev ? { ...prev, loopDistance: exactLoop } : prev));
      }
    }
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

  const isScrolling = Boolean(visible?.shouldScroll);
  const style = isScrolling && visible ? {
    '--thread-title-loop': `${visible.loopDistance}px`,
    '--thread-title-gap': `${MARQUEE_GAP}px`,
    '--thread-title-duration': `${Math.max(2.4, visible.loopDistance / MARQUEE_SPEED)}s`,
  } as CSSProperties : undefined;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`thread-title${isScrolling ? ' is-scrolling' : ''}`}
        style={style}
        aria-describedby={visible ? `${descriptionId}-project ${descriptionId}-time` : undefined}
        onMouseEnter={queuePreview}
        onMouseLeave={queueDismiss}
        onFocus={(event) => { if (event.currentTarget.matches(':focus-visible')) queuePreview(); }}
        onBlur={dismiss}
        onKeyDown={(event) => { if (event.key === 'Escape') dismiss(); }}
        onClick={dismiss}
      >
        <span className="thread-title-track">
          <span ref={textRef} className="thread-title-text">{thread.title}</span>
          {isScrolling && (
            <span className="thread-title-text thread-title-clone" aria-hidden="true">
              {thread.title}
            </span>
          )}
        </span>
      </button>
      {visible && createPortal(
        <div
          ref={cardRef}
          className="thread-title-preview"
          style={{
            left: visible.position.left,
            maxWidth: visible.position.maxWidth,
            maxHeight: visible.position.maxHeight,
          }}
          role="tooltip"
          onMouseEnter={cancelTimer}
          onMouseLeave={queueDismiss}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.stopPropagation()}
        >
          <div className="thread-title-preview-title">{thread.title}</div>
          <div id={`${descriptionId}-project`} className="thread-title-preview-meta">
            {isStandalone ? (
              <MessageCircle size={13.5} strokeWidth={1.7} aria-hidden="true" />
            ) : (
              <Folder size={13.5} strokeWidth={1.7} aria-hidden="true" />
            )}
            <span>{projectName}</span>
          </div>
          <div id={`${descriptionId}-time`} className="thread-title-preview-meta">
            <Clock size={13.5} strokeWidth={1.7} aria-hidden="true" />
            <span>{formatUpdatedAt(thread.updatedAt)}</span>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
