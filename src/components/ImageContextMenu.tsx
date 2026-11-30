import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { copyImage, downloadImage, imageAttachment, imageFileSource, type LightboxImageItem } from '../image-actions';
import type { AttachmentItem } from '../types/pi';

type OpenImageMenu = (event: React.MouseEvent, image: LightboxImageItem, onLeavePreview?: () => void) => void;
const ImageMenuContext = createContext<OpenImageMenu | null>(null);

export function useImageContextMenu() {
  return useContext(ImageMenuContext);
}

interface ImageContextMenuProps {
  children: React.ReactNode;
  onOpenTab: (image: LightboxImageItem) => void;
  onAddToChat: (attachment: AttachmentItem) => void;
  onNotify: (message: string) => void;
}

interface MenuRequest {
  x: number;
  y: number;
  anchor: HTMLElement;
  image: LightboxImageItem;
  onLeavePreview?: () => void;
}

export function ImageContextMenu({ children, onOpenTab, onAddToChat, onNotify }: ImageContextMenuProps) {
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const openMenu = React.useCallback<OpenImageMenu>((event, image, onLeavePreview) => {
    event.preventDefault();
    event.stopPropagation();
    const anchor = event.currentTarget as HTMLElement;
    const { left, bottom } = anchor.getBoundingClientRect();
    const fromKeyboard = !event.clientX && !event.clientY;
    setMenu({
      x: fromKeyboard ? left : event.clientX,
      y: fromKeyboard ? bottom : event.clientY,
      anchor,
      image,
      onLeavePreview,
    });
  }, []);

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const popup = menuRef.current;
    const margin = 8;
    popup.style.left = `${Math.max(margin, Math.min(menu.x, window.innerWidth - popup.offsetWidth - margin))}px`;
    popup.style.top = `${Math.max(margin, Math.min(menu.y, window.innerHeight - popup.offsetHeight - margin))}px`;
    popup.querySelector('button')?.focus({ preventScroll: true });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const dismiss = () => setMenu(null);
    const onOutside = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) dismiss();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      dismiss();
      menu.anchor.focus({ preventScroll: true });
    };
    window.addEventListener('pointerdown', onOutside, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', dismiss);
    window.addEventListener('blur', dismiss);
    return () => {
      window.removeEventListener('pointerdown', onOutside, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('blur', dismiss);
    };
  }, [menu]);

  const actions = menu ? [
    { label: '在新标签页中打开图像', run: () => {
      onOpenTab(menu.image);
      menu.onLeavePreview?.();
    } },
    { label: '添加到聊天', run: async () => {
      onAddToChat(await imageAttachment(menu.image));
      menu.onLeavePreview?.();
      onNotify('已添加到聊天输入框');
    } },
    { label: '复制图像', run: async () => {
      await copyImage(menu.image);
      onNotify('已复制图像');
    } },
    { label: '在资源管理器中打开', run: async () => {
      const source = imageFileSource(menu.image);
      if (!source.filePath && !source.dataUrl) {
        const image = await imageAttachment(menu.image);
        source.dataUrl = `data:${image.mimeType};base64,${image.base64}`;
      }
      const opened = await window.piDesktop?.showImageInFolder(source);
      if (!opened) throw new Error('找不到图片文件');
    } },
    { label: '下载副本', run: () => downloadImage(menu.image) },
  ] : [];

  return (
    <ImageMenuContext.Provider value={openMenu}>
      {children}
      {menu && createPortal(
        <div
          ref={menuRef}
          className="image-context-menu"
          role="menu"
          aria-label="图像操作"
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            const keys = ['ArrowUp', 'ArrowDown', 'Home', 'End'];
            if (!keys.includes(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            const items = Array.from(event.currentTarget.querySelectorAll('button'));
            const current = items.indexOf(document.activeElement as HTMLButtonElement);
            const first = event.key === 'Home' ? 0 : items.length - 1;
            const step = event.key === 'ArrowUp' ? -1 : 1;
            const next = event.key.startsWith('Arrow') ? (current + step + items.length) % items.length : first;
            items[next]?.focus();
          }}
        >
          {actions.map(({ label, run }) => (
            <button key={label} type="button" role="menuitem" onClick={async () => {
              setMenu(null);
              menu.anchor.focus({ preventScroll: true });
              try {
                await run();
              } catch {
                onNotify(`${label}失败`);
              }
            }}>
              {label}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </ImageMenuContext.Provider>
  );
}
