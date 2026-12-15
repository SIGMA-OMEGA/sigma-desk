import React from 'react';
import { Braces, Database, FileText, Settings2, SquareTerminal } from 'lucide-react';
import { classifyFileKind } from '../file-deliverables';
import { FileTypeGlyph } from './FileContextMenu';

const languageBadges = new Map([
  ['ts', 'TS'], ['mts', 'TS'], ['cts', 'TS'],
  ['js', 'JS'], ['mjs', 'JS'], ['cjs', 'JS'],
  ['c', 'C'], ['h', 'H'], ['cc', 'C++'], ['cpp', 'C++'], ['cxx', 'C++'], ['hpp', 'C++'],
  ['cs', 'C#'], ['go', 'Go'], ['rs', 'RS'], ['java', 'J'],
]);

export function ReviewFileIcon({ filePath }: { filePath: string }) {
  const ext = filePath.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase() ?? '';
  if (ext === 'tsx' || ext === 'jsx') {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="codex-file-lang-icon is-react">
        <circle cx="12" cy="12" r="2" fill="currentColor" />
        {[0, 60, 120].map(angle => (
          <ellipse key={angle} cx="12" cy="12" rx="11" ry="4.3" stroke="currentColor" strokeWidth="1.35"
            transform={`rotate(${angle} 12 12)`} />
        ))}
      </svg>
    );
  }
  if (['css', 'scss', 'sass', 'less'].includes(ext)) {
    return <Braces size={16} strokeWidth={2} className="codex-file-lang-icon is-css" aria-hidden="true" />;
  }
  if (ext === 'py' || ext === 'pyw' || ext === 'pyi') {
    return (
      <svg width="16" height="16" viewBox="2 2 20 20" fill="none" aria-hidden="true" className="codex-file-lang-icon">
        <path
          d="M11.9 2.5C7.9 2.5 8.15 4.2 8.15 4.2L8.16 6H12.05V6.6H6.6C6.6 6.6 4 6.3 4 10.45C4 14.6 6.27 14.45 6.27 14.45H7.62V12.55C7.62 12.55 7.55 10.28 9.85 10.28H13.7C13.7 10.28 15.85 10.31 15.85 8.2V4.7C15.85 4.7 16.18 2.5 11.9 2.5ZM9.78 3.77C10.17 3.77 10.48 4.08 10.48 4.47C10.48 4.86 10.17 5.17 9.78 5.17C9.39 5.17 9.08 4.86 9.08 4.47C9.08 4.08 9.39 3.77 9.78 3.77Z"
          fill="#3776ab"
        />
        <path
          d="M12.1 21.5C16.1 21.5 15.85 19.8 15.85 19.8L15.84 18H11.95V17.4H17.4C17.4 17.4 20 17.7 20 13.55C20 9.4 17.73 9.55 17.73 9.55H16.38V11.45C16.38 11.45 16.45 13.72 14.15 13.72H10.3C10.3 13.72 8.15 13.69 8.15 15.8V19.3C8.15 19.3 7.82 21.5 12.1 21.5ZM14.22 20.23C13.83 20.23 13.52 19.92 13.52 19.53C13.52 19.14 13.83 18.83 14.22 18.83C14.61 18.83 14.92 19.14 14.92 19.53C14.92 19.92 14.61 20.23 14.22 20.23Z"
          fill="#eab308"
        />
      </svg>
    );
  }
  if (ext === 'md' || ext === 'mdx' || ext === 'markdown') {
    return (
      <svg width="16" height="16" viewBox="2 2 20 20" fill="none" aria-hidden="true" className="codex-file-lang-icon">
        <path
          d="M3.2 16.6V7.4H5.6L8.4 11.4L11.2 7.4H13.6V16.6H11.3V10.9L8.4 14.8L5.5 10.9V16.6H3.2Z"
          fill="#16a34a"
        />
        <path
          d="M17.8 7.5V14.3M15.3 12.1L17.8 14.8L20.3 12.1"
          stroke="#16a34a"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  const badge = languageBadges.get(ext);
  if (badge) {
    return <span className="codex-file-lang-badge" data-lang={badge} aria-hidden="true">{badge}</span>;
  }
  if (['json', 'jsonc', 'json5'].includes(ext)) {
    return <span className="codex-file-lang-badge is-json" aria-hidden="true">{'{}'}</span>;
  }
  if (['html', 'htm', 'xml'].includes(ext)) {
    return <span className="codex-file-lang-badge is-html" aria-hidden="true">&lt;&gt;</span>;
  }
  if (['sh', 'bash', 'zsh', 'ps1', 'bat', 'cmd'].includes(ext)) {
    return <SquareTerminal size={15} className="codex-file-lang-icon is-shell" aria-hidden="true" />;
  }
  if (['yaml', 'yml', 'toml', 'ini', 'env'].includes(ext)) {
    return <Settings2 size={15} className="codex-file-lang-icon is-config" aria-hidden="true" />;
  }
  if (ext === 'sql') {
    return <Database size={15} className="codex-file-lang-icon is-sql" aria-hidden="true" />;
  }
  const meta = classifyFileKind(filePath);
  if (meta.deliverableCard || meta.kind === 'image') {
    return <FileTypeGlyph kind={meta.kind} size={16} />;
  }
  return <FileText size={15} strokeWidth={1.75} className="codex-file-lang-icon is-muted" aria-hidden="true" />;
}
