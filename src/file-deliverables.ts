import type { GitChangedFile, UIMessage } from './types/pi';

export type FileVisualKind =
  | 'excel'
  | 'powerpoint'
  | 'word'
  | 'pdf'
  | 'archive'
  | 'image'
  | 'video'
  | 'audio'
  | 'markdown'
  | 'data'
  | 'code'
  | 'text'
  | 'generic';

export type FileChangeStatus = 'added' | 'modified' | 'deleted';

export interface FileKindMeta {
  kind: FileVisualKind;
  label: string;
  color: string;
  deliverableCard: boolean;
  previewableInPanel: boolean;
}

export interface DeliverableFileItem {
  filePath: string;
  fileName: string;
  kind: FileVisualKind;
  typeLabel: string;
  color: string;
  changeStatus?: FileChangeStatus;
}

const DELIVERABLE_EXT_RE =
  /\.(?:xlsx?|xlsm|xlsb|ods|csv|pptx?|pptm|odp|key|docx?|rtf|odt|pdf|zip|rar|7z|tar\.gz|tgz)$/i;

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|svg|ico)$/i;
const VIDEO_EXT_RE = /\.(?:mp4|webm|mov|m4v|mkv|avi)$/i;
const AUDIO_EXT_RE = /\.(?:mp3|wav|m4a|ogg|flac|aac)$/i;
const EXCEL_EXT_RE = /\.(?:xlsx?|xlsm|xlsb|ods|csv)$/i;
const PPT_EXT_RE = /\.(?:pptx?|pptm|odp|key)$/i;
const WORD_EXT_RE = /\.(?:docx?|rtf|odt)$/i;
const PDF_EXT_RE = /\.pdf$/i;
const ARCHIVE_EXT_RE = /\.(?:zip|rar|7z|tar\.gz|tgz|gz|tar)$/i;
const MARKDOWN_EXT_RE = /\.(?:md|mdx)$/i;
const DATA_EXT_RE = /\.(?:json|ya?ml|toml|xml|sql|graphql)$/i;
const CODE_EXT_RE =
  /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|c|h|cc|cpp|cxx|hh|hpp|hxx|cu|cuh|inl|cmake|cs|css|scss|less|html?|vue|svelte|sh|bash|zsh|ps1|bat|cmd|rb|php|swift)$/i;
const TEXT_EXT_RE = /\.(?:txt|log|ini|env|conf|cfg|gitignore|editorconfig)$/i;

export function classifyFileKind(filePath: string): FileKindMeta {
  const clean = filePath.replace(/[#?].*$/, '').trim();
  if (EXCEL_EXT_RE.test(clean)) {
    const isCsv = /\.csv$/i.test(clean);
    return {
      kind: 'excel',
      label: isCsv ? 'Excel / CSV' : 'Excel',
      color: '#16a34a',
      deliverableCard: true,
      previewableInPanel: isCsv,
    };
  }
  if (PPT_EXT_RE.test(clean)) {
    return {
      kind: 'powerpoint',
      label: 'PowerPoint',
      color: '#e1412b',
      deliverableCard: true,
      previewableInPanel: false,
    };
  }
  if (WORD_EXT_RE.test(clean)) {
    return {
      kind: 'word',
      label: 'Word',
      color: '#2563eb',
      deliverableCard: true,
      previewableInPanel: false,
    };
  }
  if (PDF_EXT_RE.test(clean)) {
    return {
      kind: 'pdf',
      label: 'PDF',
      color: '#dc2626',
      deliverableCard: true,
      previewableInPanel: false,
    };
  }
  if (ARCHIVE_EXT_RE.test(clean)) {
    return {
      kind: 'archive',
      label: '压缩包',
      color: '#0284c7',
      deliverableCard: true,
      previewableInPanel: false,
    };
  }
  if (IMAGE_EXT_RE.test(clean)) {
    return {
      kind: 'image',
      label: '图像',
      color: '#0284c7',
      deliverableCard: false,
      previewableInPanel: true,
    };
  }
  if (VIDEO_EXT_RE.test(clean)) {
    return {
      kind: 'video',
      label: '视频',
      color: '#7c3aed',
      deliverableCard: false,
      previewableInPanel: false,
    };
  }
  if (AUDIO_EXT_RE.test(clean)) {
    return {
      kind: 'audio',
      label: '音频',
      color: '#9333ea',
      deliverableCard: false,
      previewableInPanel: false,
    };
  }
  if (MARKDOWN_EXT_RE.test(clean)) {
    return {
      kind: 'markdown',
      label: 'Markdown',
      color: '#0f766e',
      deliverableCard: false,
      previewableInPanel: true,
    };
  }
  if (DATA_EXT_RE.test(clean)) {
    return {
      kind: 'data',
      label: '数据文件',
      color: '#d97706',
      deliverableCard: false,
      previewableInPanel: true,
    };
  }
  if (CODE_EXT_RE.test(clean)) {
    return {
      kind: 'code',
      label: '代码文件',
      color: '#4f46e5',
      deliverableCard: false,
      previewableInPanel: true,
    };
  }
  if (TEXT_EXT_RE.test(clean)) {
    return {
      kind: 'text',
      label: '文本文件',
      color: '#64748b',
      deliverableCard: false,
      previewableInPanel: true,
    };
  }
  return {
    kind: 'generic',
    label: '文件',
    color: '#0969da',
    deliverableCard: false,
    previewableInPanel: false,
  };
}

export function isDeliverableFilePath(filePath: string): boolean {
  return DELIVERABLE_EXT_RE.test(filePath.replace(/[#?].*$/, '').trim());
}

function joinPathForDisplay(baseDir: string, relativePath: string): string {
  const isWin = /^[A-Za-z]:[\\/]/.test(baseDir) || baseDir.includes('\\');
  const sep = isWin ? '\\' : '/';
  const cleanBase = baseDir.replace(/[\\/]+$/, '');
  const cleanRel = relativePath
    .replace(/^\.[\\/]/, '')
    .replace(/[\\/]+/g, sep);
  return `${cleanBase}${sep}${cleanRel}`;
}

/** Resolves a local file link while retaining optional source line references. */
export function parseLocalFileLink(rawHref: string, projectPath?: string | null): { filePath: string; line?: number } | null {
  const trimmed = rawHref.trim().replace(/^["'`(<]+|[>"'`),;。，！？]+$/g, '');
  if (!trimmed || trimmed.startsWith('#')) return null;
  const fileUrl = /^file:\/\//i.test(trimmed);
  const hrefPath = trimmed.split(/[?#]/, 1)[0];
  const fragment = trimmed.match(/#(?:L|line=)?([1-9]\d*)(?:C\d+)?(?:-L?[1-9]\d*(?:C\d+)?)?$/i);
  let filePath = fileUrl ? hrefPath.replace(/^file:\/\/(?:localhost(?=\/))?/i, '') : hrefPath;
  try {
    filePath = decodeURIComponent(filePath);
  } catch {
    // Literal '%' in a Windows path is valid.
  }

  const suffix = filePath.match(/:([1-9]\d*)(?::[1-9]\d*|-[1-9]\d*)?$/);
  if (suffix) filePath = filePath.slice(0, suffix.index);
  const requestedLine = Number(fragment?.[1] ?? suffix?.[1]);
  const line = Number.isSafeInteger(requestedLine) && requestedLine > 0 ? requestedLine : undefined;
  if (/^\/[A-Za-z]:[\\/]/.test(filePath)) filePath = filePath.slice(1);

  const wslMatch = filePath.match(/^\/mnt\/([a-zA-Z])\/(.+)$/);
  if (wslMatch) {
    filePath = `${wslMatch[1].toUpperCase()}:\\${wslMatch[2].replace(/\//g, '\\')}`;
  } else if (projectPath && /^[A-Za-z]:[\\/]/.test(projectPath)) {
    const gitBashMatch = filePath.match(/^\/([a-zA-Z])\/(.+)$/);
    if (gitBashMatch) {
      filePath = `${gitBashMatch[1].toUpperCase()}:\\${gitBashMatch[2].replace(/\//g, '\\')}`;
    }
  }

  if (/^[A-Za-z]:[\\/]/.test(filePath)) {
    if (/[:*?"<>|\u0000-\u001f]/.test(filePath.slice(2))) return null;
    return { filePath: filePath.replace(/\//g, '\\'), line };
  }
  if (/[:<>"|\u0000-\u001f]/.test(filePath)) return null;
  if (fileUrl ? /^\/[^/]/.test(filePath) : /^\/[^/]+\/.+/.test(filePath)) return { filePath, line };
  if (fileUrl || !projectPath || /^[\\/]/.test(filePath) || !/\.[A-Za-z0-9]{1,16}$/.test(filePath)
      || filePath.split(/[\\/]/).includes('..')) return null;
  return { filePath: joinPathForDisplay(projectPath, filePath), line };
}

export function normalizeLocalFilePath(rawHref: string, projectPath?: string | null): string | null {
  return parseLocalFileLink(rawHref, projectPath)?.filePath ?? null;
}

export function filePathKey(rawPath: string): string {
  const clean = rawPath.replace(/[#?].*$/, '').trim().replace(/\\/g, '/').replace(/\/+/g, '/');
  return /^[A-Za-z]:\//.test(clean) ? clean.toLowerCase() : clean;
}

export function findChangedCodePath(
  filePath: string,
  files: readonly GitChangedFile[],
  projectPath?: string | null,
): string | undefined {
  if (classifyFileKind(filePath).kind !== 'code') return undefined;
  const key = filePathKey(filePath);
  return files.find((file) => {
    const resolved = normalizeLocalFilePath(file.path, projectPath);
    return resolved && filePathKey(resolved) === key;
  })?.path;
}

export function extractFileName(filePath: string): string {
  const clean = filePath.replace(/[#?].*$/, '').trim();
  const parts = clean.split(/[\\/]/);
  return parts[parts.length - 1] || clean;
}

export function mapGitStatusToChangeStatus(status?: string): FileChangeStatus {
  const s = (status || '').trim().toUpperCase();
  if (s === 'D') return 'deleted';
  if (s === 'A' || s === '??') return 'added';
  return 'modified';
}

export function buildChangedFileStatusMap(
  changedFiles?: GitChangedFile[] | null,
  projectPath?: string | null
): Map<string, FileChangeStatus> {
  const map = new Map<string, FileChangeStatus>();
  if (!changedFiles || changedFiles.length === 0) return map;
  for (const file of changedFiles) {
    const status = mapGitStatusToChangeStatus(file.status);
    const relKey = filePathKey(file.path);
    map.set(relKey, status);
    if (projectPath) {
      const fullPath = /^[A-Za-z]:[\\/]/.test(file.path) || file.path.startsWith('/')
        ? file.path
        : joinPathForDisplay(projectPath, file.path);
      map.set(filePathKey(fullPath), status);
    }
  }
  return map;
}

export function lookupFileChangeStatus(
  localPath: string,
  statusMap?: Map<string, FileChangeStatus> | null,
  projectPath?: string | null
): FileChangeStatus | undefined {
  if (!statusMap || statusMap.size === 0) return undefined;
  const fullKey = filePathKey(localPath);
  const direct = statusMap.get(fullKey);
  if (direct) return direct;
  if (projectPath) {
    const baseKey = filePathKey(projectPath).replace(/\/$/, '') + '/';
    if (fullKey.startsWith(baseKey)) {
      const rel = fullKey.slice(baseKey.length);
      return statusMap.get(rel);
    }
  }
  return undefined;
}

export function extractMarkdownLinkHrefs(text: string): string[] {
  const hrefs: string[] = [];
  let i = 0;
  const len = text.length;
  while (i < len) {
    if (text[i] === '[' && (i === 0 || text[i - 1] !== '!')) {
      const closeBracket = text.indexOf(']', i + 1);
      if (closeBracket === -1 || text[closeBracket + 1] !== '(') {
        i += 1;
        continue;
      }
      let j = closeBracket + 2;
      // Angle-bracketed destination: [label](<...>)
      if (text[j] === '<') {
        const closeAngle = text.indexOf('>', j + 1);
        if (closeAngle !== -1 && text[closeAngle + 1] === ')') {
          hrefs.push(text.slice(j + 1, closeAngle).trim());
          i = closeAngle + 2;
          continue;
        }
      }
      // Balanced parentheses destination: [label](C:\foo (1)\bar (2)\file.zip)
      let depth = 1;
      const start = j;
      while (j < len && text[j] !== '\n' && text[j] !== '\r') {
        if (text[j] === '(') depth += 1;
        else if (text[j] === ')') {
          depth -= 1;
          if (depth === 0) {
            hrefs.push(text.slice(start, j).trim());
            i = j + 1;
            break;
          }
        }
        j += 1;
      }
      if (depth !== 0) {
        i = closeBracket + 1;
      }
      continue;
    }
    i += 1;
  }
  return hrefs;
}

/**
 * Wraps local file link targets containing spaces (like Windows paths `C:\新建文件夹 (7)\a.xlsx`)
 * in CommonMark `<...>` syntax so `marked` parses them reliably as `<a>` elements.
 */
export function protectLocalFileMarkdownLinks(raw: string, projectPath?: string | null): string {
  let out = '';
  let i = 0;
  const len = raw.length;
  while (i < len) {
    if (raw[i] === '[' && (i === 0 || raw[i - 1] !== '!')) {
      const closeBracket = raw.indexOf(']', i + 1);
      if (closeBracket !== -1 && raw[closeBracket + 1] === '(') {
        const label = raw.slice(i, closeBracket + 1);
        let j = closeBracket + 2;
        if (raw[j] === '<') {
          out += raw[i];
          i += 1;
          continue;
        }
        let depth = 1;
        const start = j;
        while (j < len && raw[j] !== '\n' && raw[j] !== '\r') {
          if (raw[j] === '(') depth += 1;
          else if (raw[j] === ')') {
            depth -= 1;
            if (depth === 0) break;
          }
          j += 1;
        }
        if (depth === 0) {
          const dest = raw.slice(start, j).trim();
          if (/\s/.test(dest) && !/[<>]/.test(dest) && parseLocalFileLink(dest, projectPath)) {
            out += `${label}(<${dest}>)`;
            i = j + 1;
            continue;
          }
        }
      }
    }
    out += raw[i];
    i += 1;
  }
  return out;
}

const TEMP_OR_AUX_FILENAME_RE =
  /(?:^|[_\-\s(（])(?:tmp|temp|backup|bak|old|draft|raw|intermediate|copy|副本|草稿|中间|备份|临时)(?:$|[_\-\s.)）])/i;
const IGNORED_DELIVERABLE_PATH_RE =
  /(?:^|[\\/])(?:~\$[^\\/]+|\.(?:git|sigma-media|codex)|__pycache__)(?:[\\/]|$)/i;

function isIgnoredDeliverablePath(filePath: string): boolean {
  const clean = filePath.replace(/[#?].*$/, '').trim();
  const name = extractFileName(clean);
  if (!name || name.startsWith('~$') || /\.tmp$/i.test(name)) return true;
  return IGNORED_DELIVERABLE_PATH_RE.test(clean);
}

function deliverableFormatScore(filePath: string): number {
  const clean = filePath.replace(/[#?].*$/, '').trim();
  if (/\.csv$/i.test(clean)) return 6;
  if (EXCEL_EXT_RE.test(clean) || PPT_EXT_RE.test(clean) || WORD_EXT_RE.test(clean)) return 16;
  if (PDF_EXT_RE.test(clean)) return 11;
  if (ARCHIVE_EXT_RE.test(clean)) return 9;
  return 4;
}

interface RankedDeliverableCandidate {
  item: DeliverableFileItem;
  linkedInText: boolean;
  mentionedInText: boolean;
  fromChangedFiles: boolean;
  mentionOrder: number;
  textIndex: number;
}

/**
 * Ranks all candidate deliverable files referenced in the assistant reply or turn changes,
 * ordered from highest-priority primary deliverable to lowest-priority secondary/source files.
 */
export function rankDeliverableFilesFromMessage(
  message: Pick<UIMessage, 'text' | 'tools'>,
  changedFiles?: GitChangedFile[] | null,
  projectPath?: string | null
): DeliverableFileItem[] {
  const statusMap = buildChangedFileStatusMap(changedFiles, projectPath);
  const byKey = new Map<string, RankedDeliverableCandidate>();
  let orderSeq = 0;

  const upsertCandidate = (
    raw: string,
    opts: {
      explicitStatus?: FileChangeStatus;
      linkedInText?: boolean;
      mentionedInText?: boolean;
      fromChangedFiles?: boolean;
      textIndex?: number;
    }
  ) => {
    const localPath = normalizeLocalFilePath(raw, projectPath);
    if (!localPath) return;
    if (!isDeliverableFilePath(localPath) || isIgnoredDeliverablePath(localPath)) return;
    const key = filePathKey(localPath);
    const changeStatus = opts.explicitStatus ?? lookupFileChangeStatus(localPath, statusMap, projectPath);
    if (changeStatus === 'deleted') return;

    const existing = byKey.get(key);
    if (existing) {
      if (opts.linkedInText) existing.linkedInText = true;
      if (opts.mentionedInText) existing.mentionedInText = true;
      if (opts.fromChangedFiles) existing.fromChangedFiles = true;
      if (changeStatus && !existing.item.changeStatus) {
        existing.item.changeStatus = changeStatus;
      }
      if (typeof opts.textIndex === 'number' && opts.textIndex >= 0 && opts.textIndex < existing.textIndex) {
        existing.textIndex = opts.textIndex;
      }
      return;
    }

    const meta = classifyFileKind(localPath);
    byKey.set(key, {
      item: {
        filePath: localPath,
        fileName: extractFileName(localPath),
        kind: meta.kind,
        typeLabel: meta.label,
        color: meta.color,
        changeStatus,
      },
      linkedInText: Boolean(opts.linkedInText),
      mentionedInText: Boolean(opts.mentionedInText),
      fromChangedFiles: Boolean(opts.fromChangedFiles),
      mentionOrder: orderSeq++,
      textIndex: typeof opts.textIndex === 'number' && opts.textIndex >= 0 ? opts.textIndex : Number.MAX_SAFE_INTEGER,
    });
  };

  const text = message.text || '';
  if (text) {
    // 1. Markdown links [label](href) — supports spaces & balanced parentheses like 新建文件夹 (7)
    for (const href of extractMarkdownLinkHrefs(text)) {
      const idx = text.indexOf(href);
      upsertCandidate(href, { linkedInText: true, mentionedInText: true, textIndex: idx });
    }
    // 2. Explicit file:// URLs
    const fileUrlRe =
      /file:\/\/\/[^\s"'<>)]+\.(?:xlsx?|xlsm|xlsb|ods|csv|pptx?|pptm|odp|key|docx?|rtf|odt|pdf|zip|rar|7z|tar\.gz|tgz)/gi;
    let m: RegExpExecArray | null;
    while ((m = fileUrlRe.exec(text)) !== null) {
      upsertCandidate(m[0], { linkedInText: true, mentionedInText: true, textIndex: m.index });
    }
    // 3. Bare Windows absolute paths to deliverable files (avoid matching "e:/" inside "file:///")
    const winPathRe =
      /(?<![A-Za-z0-9_])[A-Za-z]:[\\/][^\n\r"'<>|*?\t`]+?\.(?:xlsx?|xlsm|xlsb|ods|csv|pptx?|pptm|odp|key|docx?|rtf|odt|pdf|zip|rar|7z|tar\.gz|tgz)/gi;
    while ((m = winPathRe.exec(text)) !== null) {
      upsertCandidate(m[0], { mentionedInText: true, textIndex: m.index });
    }
  }

  // 4. Turn changed files that are deliverables (e.g. newly generated Excel/PPT/Word/PDF/ZIP in workspace)
  if (changedFiles && projectPath) {
    for (const f of changedFiles) {
      const changeStatus = mapGitStatusToChangeStatus(f.status);
      if (changeStatus === 'deleted') continue;
      if (!isDeliverableFilePath(f.path)) continue;
      const fullPath = /^[A-Za-z]:[\\/]/.test(f.path) || f.path.startsWith('/')
        ? f.path
        : joinPathForDisplay(projectPath, f.path);
      const fname = extractFileName(fullPath);
      const nameIdx = text && fname ? text.indexOf(fname) : -1;
      upsertCandidate(fullPath, {
        explicitStatus: changeStatus,
        fromChangedFiles: true,
        mentionedInText: nameIdx >= 0,
        textIndex: nameIdx,
      });
    }
  }

  const all = Array.from(byKey.values());
  if (all.length === 0) return [];

  // Narrow pool:
  // 1) If the final answer mentions at least one file that was created/modified this turn,
  //    exclude unmodified source files (e.g. input PDFs) and unmentioned workspace side-files.
  // 2) Else if the final answer explicitly mentions deliverable file(s), prefer those over unmentioned files.
  // 3) Else fall back to changed workspace deliverables.
  const mentionedAndChanged = all.filter(
    (c) => c.mentionedInText && (c.item.changeStatus === 'added' || c.item.changeStatus === 'modified')
  );
  const mentionedAny = all.filter((c) => c.mentionedInText);
  const pool =
    mentionedAndChanged.length > 0
      ? mentionedAndChanged
      : mentionedAny.length > 0
        ? mentionedAny
        : all;

  const scoreCandidate = (c: RankedDeliverableCandidate): number => {
    let score = deliverableFormatScore(c.item.filePath);
    if (c.linkedInText) score += 30;
    else if (c.mentionedInText) score += 20;
    if (c.item.changeStatus === 'added') score += 35;
    else if (c.item.changeStatus === 'modified') score += 22;
    const stem = c.item.fileName.replace(/\.[^.]+$/, '');
    if (TEMP_OR_AUX_FILENAME_RE.test(stem)) score -= 30;
    return score;
  };

  pool.sort((a, b) => {
    const diff = scoreCandidate(b) - scoreCandidate(a);
    if (diff !== 0) return diff;
    if (a.textIndex !== b.textIndex) return a.textIndex - b.textIndex;
    return a.mentionOrder - b.mentionOrder;
  });

  return pool.map((c) => c.item);
}

/**
 * Selects the single primary deliverable file card the user most likely wants to open/download
 * (matching Codex Desktop's clean single-card deliverable presentation).
 */
export function extractDeliverableFilesFromMessage(
  message: Pick<UIMessage, 'text' | 'tools'>,
  changedFiles?: GitChangedFile[] | null,
  projectPath?: string | null
): DeliverableFileItem[] {
  const ranked = rankDeliverableFilesFromMessage(message, changedFiles, projectPath);
  return ranked.length > 0 ? [ranked[0]] : [];
}

/**
 * Returns crisp, small colored inline SVG icon matching Codex Desktop file link badges.
 */
export function renderFileKindInlineSvg(kind: FileVisualKind): string {
  switch (kind) {
    case 'excel':
      // Crisp Excel green grid-X icon
      return '<svg class="md-file-link-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#16a34a" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 3v18"/><path d="M3 10h18"/><path d="M3 15h18"/><path d="M13 13l4 4"/><path d="M17 13l-4 4"/></svg>';
    case 'powerpoint':
      // Crisp PowerPoint red-orange pie/slide-P icon
      return '<svg class="md-file-link-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#e1412b" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 3v9h9"/><path d="M8.5 15V9.5h2.2a1.6 1.6 0 0 1 0 3.2H8.5"/></svg>';
    case 'pdf':
      return '<svg class="md-file-link-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#dc2626" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M9 15h6"/><path d="M9 11h3"/></svg>';
    case 'archive':
      return '<svg class="md-file-link-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/></svg>';
    case 'image':
      return '<svg class="md-file-link-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>';
    case 'video':
      return '<svg class="md-file-link-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="15" height="14" rx="2"/><path d="m22 8-5 4 5 4V8Z"/></svg>';
    case 'word':
    case 'markdown':
      return '<svg class="md-file-link-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>';
    case 'data':
      return '<svg class="md-file-link-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M10 13l-2 2 2 2"/><path d="M14 13l2 2-2 2"/></svg>';
    case 'code':
      return '<svg class="md-file-link-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>';
    default:
      return '<svg class="md-file-link-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
  }
}
