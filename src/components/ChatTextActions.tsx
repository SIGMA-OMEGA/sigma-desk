import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface SelectionDetails {
  text: string;
  topCenterX: number;
  bottomCenterX: number;
  top: number;
  bottom: number;
}

function readSelection(root: HTMLElement): SelectionDetails | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  const text = selection.toString().trim();
  if (!text) return null;
  const nonEmpty = Array.from(range.getClientRects()).filter((item) => item.height > 0 && item.width > 0);
  if (!nonEmpty.length) return null;
  const viewport = root.closest('.chat-timeline, .side-chat-scroll')?.getBoundingClientRect();
  const visible = viewport
    ? nonEmpty.filter((item) => item.bottom >= viewport.top && item.top <= viewport.bottom)
    : nonEmpty;
  if (!visible.length) return null;

  const first = visible[0];
  const last = visible[visible.length - 1];
  const topTolerance = Math.max(first.height * 0.6, 8);
  const bottomTolerance = Math.max(last.height * 0.6, 8);
  const topLine = visible.filter((item) => Math.abs(item.top - first.top) <= topTolerance);
  const bottomLine = visible.filter((item) => Math.abs(item.bottom - last.bottom) <= bottomTolerance);

  const topLeft = Math.min(...topLine.map((item) => item.left));
  const topRight = Math.max(...topLine.map((item) => item.right));
  const bottomLeft = Math.min(...bottomLine.map((item) => item.left));
  const bottomRight = Math.max(...bottomLine.map((item) => item.right));

  return {
    text,
    topCenterX: (topLeft + topRight) / 2,
    bottomCenterX: (bottomLeft + bottomRight) / 2,
    top: Math.min(...topLine.map((item) => item.top)),
    bottom: Math.max(...bottomLine.map((item) => item.bottom)),
  };
}

interface ChatTextActionsProps {
  className?: string;
  children: React.ReactNode;
  onCopy: (text: string) => void;
  onAdd?: (text: string) => void;
  onAsk?: (text: string) => void;
}

export function ChatTextActions({ className, children, onCopy, onAdd, onAsk }: ChatTextActionsProps) {
  const root = useRef<HTMLDivElement>(null);
  const menuElement = useRef<HTMLDivElement>(null);
  const toolbarElement = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<SelectionDetails | null>(null);
  const [menu, setMenu] = useState<{ text?: string; x: number; y: number } | null>(null);

  useEffect(() => {
    let dragging = false;
    const refresh = () => {
      if (!dragging && root.current) setSelected(readSelection(root.current));
    };
    const pointerDown = (event: PointerEvent) => {
      if ((event.target instanceof Node) && (toolbarElement.current?.contains(event.target) || menuElement.current?.contains(event.target))) return;
      setMenu(null);
      if (event.button === 0) {
        dragging = true;
        setSelected(null);
      }
    };
    const pointerUp = () => { dragging = false; refresh(); };
    const dismiss = () => { setSelected(null); setMenu(null); };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss();
    };
    document.addEventListener('selectionchange', refresh);
    window.addEventListener('pointerdown', pointerDown, true);
    window.addEventListener('pointerup', pointerUp);
    window.addEventListener('pointercancel', pointerUp);
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('blur', dismiss);
    window.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('selectionchange', refresh);
      window.removeEventListener('pointerdown', pointerDown, true);
      window.removeEventListener('pointerup', pointerUp);
      window.removeEventListener('pointercancel', pointerUp);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('keydown', escape);
    };
  }, []);

  useLayoutEffect(() => {
    const popup = menu ? menuElement.current : toolbarElement.current;
    if (!popup) return;
    const margin = 8;
    const place = (left: number, top: number) => {
      popup.style.left = `${Math.max(margin, Math.min(left, window.innerWidth - popup.offsetWidth - margin))}px`;
      popup.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - popup.offsetHeight - margin))}px`;
    };
    if (menu) {
      place(menu.x, menu.y);
      popup.querySelector('button')?.focus({ preventScroll: true });
    } else if (selected) {
      const gap = 8;
      const above = selected.top - popup.offsetHeight - gap;
      const placeAbove = above >= margin;
      const anchorCenterX = placeAbove ? selected.topCenterX : selected.bottomCenterX;
      place(anchorCenterX - popup.offsetWidth / 2, placeAbove ? above : selected.bottom + gap);
    }
  }, [menu, selected]);

  const openMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || !(event.target instanceof Element) || event.target.closest('button, input, textarea, select, [contenteditable], img, video, audio')) return;
    event.preventDefault();
    const rect = (event.target as HTMLElement).getBoundingClientRect();
    const keyboard = !event.clientX && !event.clientY;
    setMenu({
      text: readSelection(event.currentTarget)?.text,
      x: keyboard ? rect.left : event.clientX,
      y: keyboard ? rect.bottom : event.clientY,
    });
  };

  const useSelection = (action: (text: string) => void) => {
    if (!selected) return;
    action(selected.text);
    setSelected(null);
    window.getSelection()?.removeAllRanges();
  };

  return (
    <div className={className} ref={root} onContextMenu={openMenu}>
      {children}
      {menu && createPortal(
        <div className="chat-text-menu" role="menu" aria-label="聊天文字操作" ref={menuElement}
          onContextMenu={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (menu.text && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') {
              event.preventDefault();
              onCopy(menu.text);
              setMenu(null);
              return;
            }
            if (!['Escape', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Escape') { setMenu(null); return; }
            const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
            const active = buttons.indexOf(document.activeElement as HTMLButtonElement);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
              : (active + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
            buttons[next]?.focus();
          }}>
          {menu.text && <>
            <button type="button" role="menuitem" onClick={() => {
              setMenu(null);
              const url = new URL('https://www.google.com/search');
              url.searchParams.set('q', menu.text!.slice(0, 2000));
              void window.piDesktop?.openExternalUrl(url.href);
            }}>使用 Google 搜索</button>
            <button type="button" role="menuitem" onClick={() => { onCopy(menu.text!); setMenu(null); }}>
              复制 <kbd>Ctrl+C</kbd>
            </button>
          </>}
          <button type="button" role="menuitem" onClick={() => {
            setMenu(null);
            if (root.current) window.getSelection()?.selectAllChildren(root.current);
          }}>全选</button>
        </div>, document.body,
      )}
      {selected && !menu && (onAdd || onAsk) && createPortal(
        <div className="chat-selection-actions" role="toolbar" aria-label="选中文字" ref={toolbarElement}
          onPointerDown={(event) => event.preventDefault()}>
          {onAdd && <button type="button" onClick={() => useSelection(onAdd)}>添加到对话</button>}
          {onAsk && <button type="button" onClick={() => useSelection(onAsk)}>在侧边聊天中提问</button>}
        </div>, document.body,
      )}
    </div>
  );
}
