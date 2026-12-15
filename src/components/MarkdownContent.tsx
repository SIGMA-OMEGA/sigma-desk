import React, { useEffect, useMemo, useRef } from 'react';
import { marked } from 'marked';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { dragImage } from '../image-actions';
import { useImageContextMenu } from './ImageContextMenu';
import { useFileContextMenu } from './FileContextMenu';
import { mountMermaidDiagrams } from './mermaid-diagrams';
import {
  classifyFileKind,
  lookupFileChangeStatus,
  parseLocalFileLink,
  protectLocalFileMarkdownLinks,
  renderFileKindInlineSvg,
  type FileChangeStatus,
} from '../file-deliverables';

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

function decorateLinks(
  html: string,
  projectPath?: string | null,
  changedFileStatusMap?: Map<string, FileChangeStatus> | null
): string {
  return html.replace(/<a\s+([^>]*?)href="([^"]+)"([^>]*)>([\s\S]*?)<\/a>/gi, (full, pre, href: string, post, inner) => {
    const localPath = parseLocalFileLink(href.replace(/&(amp|quot|#39);/g, (entity) =>
      entity === '&amp;' ? '&' : entity === '&quot;' ? '"' : "'"
    ), projectPath)?.filePath;
    if (!localPath) return full;
    const meta = classifyFileKind(localPath);
    const isImg = IMAGE_EXT_RE.test(localPath);
    const changeStatus = lookupFileChangeStatus(localPath, changedFileStatusMap, projectPath);
    const statusClass = changeStatus ? ` is-${changeStatus}` : '';
    const kindClass = `md-file-link kind-${meta.kind}${isImg ? ' is-image' : ' is-file'}${statusClass}`;
    const iconSvg = renderFileKindInlineSvg(meta.kind);
    // Strip any native title attribute so our Codex dark path tooltip handles hover cleanly
    const cleanPre = String(pre || '').replace(/\s+title="[^"]*"/gi, '');
    const cleanPost = String(post || '').replace(/\s+title="[^"]*"/gi, '');
    return `<a ${cleanPre}href="${href}" class="${kindClass}" data-local-path="${escapeHtml(localPath)}" data-file-kind="${meta.kind}" data-is-image="${isImg ? '1' : '0'}"${changeStatus ? ` data-change-status="${changeStatus}"` : ''}${cleanPost}>${iconSvg}<span class="md-file-link-text">${inner}</span></a>`;
  });
}

export function renderMarkdownWithMath(
  raw: string,
  projectPath?: string | null,
  changedFileStatusMap?: Map<string, FileChangeStatus> | null
): string {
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

  // 4. Protect local file Markdown links with spaces/parentheses before restoring code blocks
  text = protectLocalFileMarkdownLinks(text, projectPath);
  text = text.replace(/@@PICODE(\d+)@@/g, (_, i: string) => codePlaceholders[Number(i)] ?? '');

  // 5. Parse Markdown & sanitize & decorate local file/image links
  const renderedMd = decorateLinks(sanitizeHtml(marked.parse(text) as string), projectPath, changedFileStatusMap);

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
  projectPath?: string | null;
  changedFileStatusMap?: Map<string, FileChangeStatus> | null;
  onOpenChangedCode?: (filePath: string, line?: number) => boolean;
  onOpenLocalImage?: (filePath: string) => void;
  onOpenImageUrl?: (src: string, alt?: string) => void;
}

export const MarkdownContent: React.FC<MarkdownContentProps> = React.memo(
  ({ content, isStreaming, projectPath, changedFileStatusMap, onOpenChangedCode, onOpenLocalImage, onOpenImageUrl }) => {
    const openImageMenu = useImageContextMenu();
    const fileMenu = useFileContextMenu();
    const bodyRef = useRef<HTMLDivElement>(null);
    const hoveredLinkRef = useRef<HTMLAnchorElement | null>(null);

    const html = useMemo(() => {
      if (!content) return '';
      try {
        return renderMarkdownWithMath(content, projectPath, changedFileStatusMap);
      } catch {
        return `<p>${escapeHtml(content)}</p>`;
      }
    }, [content, projectPath, changedFileStatusMap]);

    useEffect(() => {
      if (!isStreaming && bodyRef.current) return mountMermaidDiagrams(bodyRef.current);
    }, [html, isStreaming]);

    useEffect(() => {
      return () => {
        if (hoveredLinkRef.current) {
          fileMenu?.hidePathTooltip(hoveredLinkRef.current);
          hoveredLinkRef.current = null;
        }
      };
    }, [fileMenu]);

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

      const localLink = parseLocalFileLink(rawHref, projectPath);
      if (localLink) {
        const { filePath, line } = localLink;
        fileMenu?.hidePathTooltip(linkEl);
        if (onOpenChangedCode?.(filePath, line)) return;
        if (IMAGE_EXT_RE.test(filePath) && onOpenLocalImage) {
          onOpenLocalImage(filePath);
          return;
        }
        if (fileMenu) {
          fileMenu.openLocalFile(filePath, line);
        } else {
          void window.piDesktop?.openInExplorer(filePath);
        }
        return;
      }

      if (/^https?:\/\//i.test(rawHref)) {
        window.dispatchEvent(new CustomEvent('sigma:open-url', { detail: { url: rawHref } }));
      }
    };

    const handleMouseOver = (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      const linkEl = target?.closest('a.md-file-link[data-local-path]') as HTMLAnchorElement | null;
      if (linkEl === hoveredLinkRef.current) return;
      if (hoveredLinkRef.current) {
        fileMenu?.hidePathTooltip(hoveredLinkRef.current);
        hoveredLinkRef.current = null;
      }
      if (linkEl) {
        const localPath = linkEl.getAttribute('data-local-path');
        if (localPath) {
          hoveredLinkRef.current = linkEl;
          fileMenu?.showPathTooltip(linkEl, localPath);
        }
      }
    };

    const handleMouseOut = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!hoveredLinkRef.current) return;
      const related = e.relatedTarget as HTMLElement | null;
      if (related && hoveredLinkRef.current.contains(related)) return;
      fileMenu?.hidePathTooltip(hoveredLinkRef.current);
      hoveredLinkRef.current = null;
    };

    return (
      <div
        ref={bodyRef}
        className="md-prose"
        onClick={handleClick}
        onMouseOver={handleMouseOver}
        onMouseOut={handleMouseOut}
        onContextMenu={(event) => {
          const target = event.target as HTMLElement | null;
          const fileLinkEl = target?.closest('a.md-file-link[data-local-path]') as HTMLAnchorElement | null;
          if (fileLinkEl && fileMenu) {
            const localLink = parseLocalFileLink(fileLinkEl.getAttribute('href') || '', projectPath);
            if (localLink) {
              fileMenu.openFileMenu(event, localLink);
              return;
            }
          }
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
