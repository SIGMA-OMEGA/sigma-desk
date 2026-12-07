import React, { useCallback, useEffect, useRef, useState } from 'react';

interface OverlayScrollbarProps {
  scrollRef: React.RefObject<HTMLElement | null>;
  contentKey?: string | number | null;
}

const TRACK_PADDING = 6;
const MIN_THUMB_HEIGHT = 32;

/**
 * Antigravity / macOS-inspired overlay scrollbar:
 * - Hidden when pointer is outside the scroll container (e.g. inside the composer)
 * - Appears as a thin pill when hovering the output area or actively scrolling
 * - Smoothly thickens and darkens when hovered or dragged
 */
export const OverlayScrollbar: React.FC<OverlayScrollbarProps> = ({
  scrollRef,
  contentKey,
}) => {
  const thumbRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<number | undefined>(undefined);
  const metricsRef = useRef({ thumbHeight: 0, maxThumbTravel: 0, maxScroll: 0 });
  const [scrollable, setScrollable] = useState(false);
  const [isScrolling, setIsScrolling] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const syncMetrics = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    const maxScroll = scrollHeight - clientHeight;
    if (maxScroll <= 1 || clientHeight <= 0) {
      metricsRef.current = { thumbHeight: 0, maxThumbTravel: 0, maxScroll: 0 };
      setScrollable(false);
      return;
    }

    const trackHeight = Math.max(0, clientHeight - TRACK_PADDING * 2);
    const thumbHeight = Math.max(
      MIN_THUMB_HEIGHT,
      Math.min(trackHeight, (clientHeight / scrollHeight) * trackHeight)
    );
    const maxThumbTravel = Math.max(0, trackHeight - thumbHeight);
    const thumbTop = TRACK_PADDING + (scrollTop / maxScroll) * maxThumbTravel;

    metricsRef.current = { thumbHeight, maxThumbTravel, maxScroll };
    setScrollable(true);

    const thumb = thumbRef.current;
    if (thumb) {
      thumb.style.height = `${thumbHeight}px`;
      thumb.style.transform = `translate3d(0, ${thumbTop}px, 0)`;
    }
  }, [scrollRef]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    let rafId = 0;
    const scheduleSync = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        syncMetrics();
      });
    };

    const onScroll = () => {
      scheduleSync();
      setIsScrolling(true);
      if (hideTimerRef.current !== undefined) {
        window.clearTimeout(hideTimerRef.current);
      }
      hideTimerRef.current = window.setTimeout(() => {
        setIsScrolling(false);
      }, 900);
    };

    syncMetrics();
    el.addEventListener('scroll', onScroll, { passive: true });

    const ro = new ResizeObserver(() => scheduleSync());
    ro.observe(el);
    if (el.firstElementChild) {
      ro.observe(el.firstElementChild);
    }

    return () => {
      el.removeEventListener('scroll', onScroll);
      ro.disconnect();
      if (rafId) window.cancelAnimationFrame(rafId);
      if (hideTimerRef.current !== undefined) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, [scrollRef, contentKey, syncMetrics]);

  // Re-sync right after scrollable switches from false to true so thumbRef receives dimensions
  useEffect(() => {
    if (scrollable) {
      syncMetrics();
    }
  }, [scrollable, syncMetrics]);

  const handleThumbMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const el = scrollRef.current;
    if (!el) return;

    syncMetrics();
    const startY = e.clientY;
    const startScrollTop = el.scrollTop;
    const { maxThumbTravel, maxScroll } = metricsRef.current;
    if (maxThumbTravel <= 0 || maxScroll <= 0) return;

    setIsDragging(true);
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';

    const onMove = (ev: MouseEvent) => {
      const deltaY = ev.clientY - startY;
      el.scrollTop = startScrollTop + (deltaY / maxThumbTravel) * maxScroll;
    };

    const onUp = () => {
      setIsDragging(false);
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleTrackMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === thumbRef.current) return;
    e.preventDefault();
    const el = scrollRef.current;
    const track = trackRef.current;
    if (!el || !track) return;

    syncMetrics();
    const rect = track.getBoundingClientRect();
    const { thumbHeight, maxThumbTravel, maxScroll } = metricsRef.current;
    if (maxThumbTravel <= 0 || maxScroll <= 0) return;

    const clickY = e.clientY - rect.top - TRACK_PADDING - thumbHeight / 2;
    const ratio = Math.max(0, Math.min(1, clickY / maxThumbTravel));
    el.scrollTo({ top: ratio * maxScroll, behavior: 'smooth' });
  };

  if (!scrollable) return null;

  return (
    <div
      ref={trackRef}
      className={`overlay-scrollbar-track ${isScrolling ? 'is-scrolling' : ''} ${
        isDragging ? 'is-dragging' : ''
      }`}
      onMouseDown={handleTrackMouseDown}
      aria-hidden="true"
    >
      <div
        ref={thumbRef}
        className="overlay-scrollbar-thumb"
        onMouseDown={handleThumbMouseDown}
      />
    </div>
  );
};
