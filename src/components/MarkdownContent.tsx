import React, { useEffect, useMemo, useRef } from 'react';
import { marked } from 'marked';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { dragImage } from '../image-actions';
import { useImageContextMenu } from './ImageContextMenu';
import { mountMermaidDiagrams } from './mermaid-diagrams';

marked.setOptions({
  breaks: true,
  gfm: true,
});

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg)(?:[?#].*)?$/i;

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/\son\w+="[^"]*"/gi, '')
    .replace(/\son\w+='[^']*'/gi, '')
    .replace(/javascript:/gi, '');
}

function normalizeLocalFileHref(rawHref: string): string | null {
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  if (/^file:\/\//i.test(trimmed)) {
    let p = trimmed.replace(/^file:\/+/i, '');
    try {
      p = decodeURIComponent(p);
    } catch {
      // keep raw
    }
    p = p.replace(/[#?].*$/, '').trim();
    if (/^[A-Za-z]:/.test(p)) return p;
    if (p.startsWith('/')) return p.slice(1);
    return p;
  }
  if (/^[A-Za-z]:[\\/]/.test(trimmed)) {
    return trimmed.replace(/[#?].*$/, '').trim();
  }
  return null;
}

function renderLatex(expr: string, displayMode: boolean): string {
  const cleaned = expr.trim();
  if (!cleaned) return '';
  try {
    const html = katex.renderToString(cleaned, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
    });
    return displayMode
      ? `<div class="md-math-block">${html}</div>`
      : `<span class="md-math-inline">${html}</span>`;
  } catch {
    return escapeHtml(expr);
  }
}

function decorateLinks(html: string): string {
  return html.replace(/<a\s+([^>]*?)href="([^"]+)"([^>]*)>([\s\S]*?)<\/a>/gi, (full, pre, href, post, inner) => {
    const localPath = normalizeLocalFileHref(href);
    if (!localPath) return full;
    const isImg = IMAGE_EXT_RE.test(localPath);
    const kindClass = isImg ? 'md-file-link is-image' : 'md-file-link is-file';
    const iconSvg = isImg
      ? '<svg class="md-file-link-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>'
      : '<svg class="md-file-link-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/></svg>';
    return `<a ${pre}href="${href}" class="${kindClass}" data-local-path="${escapeHtml(localPath)}" data-is-image="${isImg ? '1' : '0'}"${post}>${iconSvg}<span>${inner}</span></a>`;
  });
}

function renderMarkdownWithMath(raw: string): string {
  const codePlaceholders: string[] = [];
  const mathPlaceholders: Array<{ html: string; display: boolean }> = [];

  const stashCode = (match: string) => {
    const idx = codePlaceholders.length;
    codePlaceholders.push(match);
    return `@@PICODE${idx}@@`;
  };

  const stashMath = (expr: string, display: boolean) => {
    const rendered = renderLatex(expr, display);
    if (!rendered) return '';
    const idx = mathPlaceholders.length;
    mathPlaceholders.push({ html: rendered, display });
    return display ? `\n\n@@PIMATH${idx}@@\n\n` : `@@PIMATH${idx}@@`;
  };

  // 1. Protect fenced code blocks & inline code spans so math regexes never alter code
  let text = raw.replace(/(^|\n)(```|~~~)[^\n]*\n[\s\S]*?\n\2[ \t]*(?=\n|$)/g, stashCode);
  text = text.replace(/(`+)([\s\S]*?)\1/g, stashCode);

  // 2. Extract display math: $$...$$ and \[...\]
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr: string) => stashMath(expr, true));
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_, expr: string) => stashMath(expr, true));

  // 3. Extract inline math: \(...\) and $...$ (guarding against currency like $100)
  text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_, expr: string) => stashMath(expr, false));
  text = text.replace(
    /(^|[^\\$])\$(?!\s|\$)([^\n$]+?)(?<!\s)(?<!\\)\$(?!\d)/g,
    (full: string, prefix: string, expr: string) => {
      const trimmed = expr.trim();
      if (!trimmed || /^[\d,.\s]+$/.test(trimmed)) return full;
      if (!/[\\^_{}=+\-*/<>|()[\]a-zA-Z\u0370-\u03ff]/.test(trimmed)) return full;
      return `${prefix}${stashMath(trimmed, false)}`;
    }
  );

  // 4. Restore code blocks before Markdown parsing
  text = text.replace(/@@PICODE(\d+)@@/g, (_, i: string) => codePlaceholders[Number(i)] ?? '');

  // 5. Parse Markdown & sanitize & decorate local file/image links
  const renderedMd = decorateLinks(sanitizeHtml(marked.parse(text) as string));

  // 6. Hide broken raw <img src="file://..."> tags (since MessageItem renders them cleanly via IPC data URLs!)
  const cleanedImgs = renderedMd.replace(
    /<img\s+[^>]*src="file:\/\/[^"]*"[^>]*>/gi,
    ''
  );

  // 7. Restore rendered KaTeX math HTML (unwrapping <p> around block formulas)
  return cleanedImgs
    .replace(/<p>\s*@@PIMATH(\d+)@@\s*<\/p>/g, (_, i: string) => {
      const item = mathPlaceholders[Number(i)];
      return item ? item.html : '';
    })
    .replace(/@@PIMATH(\d+)@@/g, (_, i: string) => {
      const item = mathPlaceholders[Number(i)];
      return item ? item.html : '';
    });
}

interface MarkdownContentProps {
  content: string;
  isStreaming?: boolean;
  onOpenLocalImage?: (filePath: string) => void;
  onOpenImageUrl?: (src: string, alt?: string) => void;
}

export const MarkdownContent: React.FC<MarkdownContentProps> = React.memo(
  ({ content, isStreaming, onOpenLocalImage, onOpenImageUrl }) => {
    const openImageMenu = useImageContextMenu();
    const bodyRef = useRef<HTMLDivElement>(null);
    const html = useMemo(() => {
      if (!content) return '';
      try {
        return renderMarkdownWithMath(content);
      } catch {
        return `<p>${escapeHtml(content)}</p>`;
      }
    }, [content]);
    useEffect(() => {
      if (!isStreaming && bodyRef.current) return mountMermaidDiagrams(bodyRef.current);
    }, [html, isStreaming]);

    const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      // Clicking any inline markdown <img> opens lightbox
      const imgEl = target.closest('img') as HTMLImageElement | null;
      if (imgEl && imgEl.src && !imgEl.closest('.md-mermaid')) {
        e.preventDefault();
        e.stopPropagation();
        if (onOpenImageUrl) {
          onOpenImageUrl(imgEl.src, imgEl.alt || undefined);
        }
        return;
      }

      // Clicking any link intercepts navigation safely inside Electron
      const linkEl = target.closest('a') as HTMLAnchorElement | null;
      if (!linkEl) return;
      const rawHref = linkEl.getAttribute('href') || '';
      if (!rawHref) return;

      e.preventDefault();
      e.stopPropagation();

      const localPath = linkEl.getAttribute('data-local-path') || normalizeLocalFileHref(rawHref);
      if (localPath) {
        if (IMAGE_EXT_RE.test(localPath) && onOpenLocalImage) {
          onOpenLocalImage(localPath);
          return;
        }
        void window.piDesktop?.openInExplorer(localPath);
        return;
      }

      if (/^https?:\/\//i.test(rawHref)) {
        window.dispatchEvent(new CustomEvent('sigma:open-url', { detail: { url: rawHref } }));
      }
    };

    return (
      <div
        ref={bodyRef}
        className="md-prose"
        onClick={handleClick}
        onContextMenu={(event) => {
          if (event.target instanceof HTMLImageElement && !event.target.closest('.md-mermaid')) {
            const { src, alt } = event.target;
            openImageMenu?.(event, { src, alt });
          }
        }}
        onDragStart={(event) => {
          if (event.target instanceof HTMLImageElement && !event.target.closest('.md-mermaid')) {
            const { src, alt } = event.target;
            dragImage(event, { src, alt });
          }
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }
);

MarkdownContent.displayName = 'MarkdownContent';
