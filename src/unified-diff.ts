type DiffRowKind = 'meta' | 'hunk' | 'context' | 'add' | 'del';

export interface DiffRow {
  kind: DiffRowKind;
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface InlineDiffSegment {
  text: string;
  changed: boolean;
}

export type SyntaxTokenKind = 'plain' | 'kw' | 'str' | 'num' | 'cmt' | 'fn' | 'tag';

export interface SyntaxToken {
  kind: SyntaxTokenKind;
  text: string;
}

export interface CodexCodeDiffRow {
  kind: 'context' | 'add' | 'del';
  text: string;
  oldLine?: number;
  newLine?: number;
  displayLine?: number;
  segments?: InlineDiffSegment[];
}

export type CodexDiffRow =
  | { kind: 'fold'; count: number; text: string; oldLine?: never; newLine?: never }
  | { kind: 'meta'; text: string; oldLine?: never; newLine?: never }
  | { kind: 'file'; text: string; oldLine?: never; newLine?: never }
  | (CodexCodeDiffRow & { kind: 'context' })
  | (CodexCodeDiffRow & { kind: 'add' })
  | (CodexCodeDiffRow & { kind: 'del' });

export interface CodexDiffBuildOptions {
  showFileHeadings?: boolean;
  untracked?: boolean;
  wordDiff?: boolean;
  ignoreWhitespace?: boolean;
  hideImports?: boolean;
}

export interface CodexSplitCell {
  kind: 'context' | 'add' | 'del' | 'empty';
  lineNumber?: number;
  text: string;
  segments?: InlineDiffSegment[];
  isTarget?: boolean;
}

export type CodexSplitRow =
  | { kind: 'fold' | 'meta' | 'file'; text: string }
  | { kind: 'pair'; left: CodexSplitCell; right: CodexSplitCell };

export function parseUnifiedDiff(diff: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let oldLine = 0;
  let newLine = 0;
  let oldRemaining = 0;
  let newRemaining = 0;

  for (const text of diff.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
    if (header) {
      oldLine = Number(header[1]);
      newLine = Number(header[3]);
      oldRemaining = Number(header[2] ?? 1);
      newRemaining = Number(header[4] ?? 1);
      rows.push({ kind: 'hunk', text });
    } else if (text.startsWith('+') && newRemaining > 0) {
      rows.push({ kind: 'add', text: text.slice(1), newLine: newLine++ });
      newRemaining--;
    } else if (text.startsWith('-') && oldRemaining > 0) {
      rows.push({ kind: 'del', text: text.slice(1), oldLine: oldLine++ });
      oldRemaining--;
    } else if (text.startsWith(' ') && oldRemaining > 0 && newRemaining > 0) {
      rows.push({ kind: 'context', text: text.slice(1), oldLine: oldLine++, newLine: newLine++ });
      oldRemaining--;
      newRemaining--;
    } else {
      if (!text.startsWith('\\')) oldRemaining = newRemaining = 0;
      rows.push({ kind: 'meta', text });
    }
  }
  return rows;
}

/** Splits a combined multi-file unified diff into a map keyed by normalized relative path. */
export function splitUnifiedDiffByFile(diff: string): Map<string, string> {
  const result = new Map<string, string>();
  const normalized = diff.replace(/\r\n/g, '\n').trim();
  if (!normalized) return result;

  const lines = normalized.split('\n');
  const sections: Array<{ path: string; lines: string[] }> = [];
  let current: { path: string; lines: string[] } | null = null;

  const cleanDiffPath = (raw: string): string =>
    raw
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/^[ab]\//, '')
      .replace(/\\/g, '/');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const gitMatch = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (gitMatch) {
      if (current) sections.push(current);
      current = { path: cleanDiffPath(gitMatch[2]), lines: [line] };
      continue;
    }
    if (line.startsWith('--- ') && i + 1 < lines.length && lines[i + 1].startsWith('+++ ')) {
      const oldP = lines[i].slice(4).trim();
      const newP = lines[i + 1].slice(4).trim();
      const filePath = cleanDiffPath(newP === '/dev/null' ? oldP : newP);
      if (current && current.lines.length <= 4 && !current.lines.some((l) => l.startsWith('--- '))) {
        if (filePath) current.path = filePath;
        current.lines.push(line);
      } else {
        if (current) sections.push(current);
        current = { path: filePath, lines: [line] };
      }
      continue;
    }
    if (current) {
      current.lines.push(line);
    }
  }
  if (current) sections.push(current);

  for (const sec of sections) {
    if (!sec.path) continue;
    const prev = result.get(sec.path);
    const body = sec.lines.join('\n').trim();
    result.set(sec.path, prev ? `${prev}\n\n${body}` : body);
  }
  return result;
}

const INLINE_TOKEN_RE = /[A-Za-z0-9_]+|[\u4e00-\u9fff]|[^\sA-Za-z0-9_\u4e00-\u9fff]+|\s+/g;

function tokenizeForInlineDiff(line: string): string[] {
  return line.match(INLINE_TOKEN_RE) ?? [];
}

function mergeSegments(segs: InlineDiffSegment[]): InlineDiffSegment[] {
  const out: InlineDiffSegment[] = [];
  for (const seg of segs) {
    if (!seg.text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.changed === seg.changed) {
      prev.text += seg.text;
    } else {
      out.push({ ...seg });
    }
  }
  return out;
}

/**
 * Computes word/CJK-level inline diff segments between a removed line and an added line.
 * Returns null if the two lines are too dissimilar or too long (keeping full-line tint clean).
 */
export function computeInlineDiffSegments(
  oldLine: string,
  newLine: string
): { oldSegments: InlineDiffSegment[]; newSegments: InlineDiffSegment[] } | null {
  if (!oldLine || !newLine || oldLine === newLine) return null;
  if (oldLine.length > 480 || newLine.length > 480) return null;

  const a = tokenizeForInlineDiff(oldLine);
  const b = tokenizeForInlineDiff(newLine);
  if (a.length === 0 || b.length === 0) return null;

  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) prefix++;

  let suffix = 0;
  while (suffix < minLen - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  const oldFlags = new Array<boolean>(a.length).fill(false);
  const newFlags = new Array<boolean>(b.length).fill(false);

  if (midA.length * midB.length <= 18_000 && midA.length > 0 && midB.length > 0) {
    const m = midA.length;
    const n = midB.length;
    const dp = new Uint16Array((m + 1) * (n + 1));
    for (let i = m - 1; i >= 0; i--) {
      const rowOff = i * (n + 1);
      const nextRowOff = (i + 1) * (n + 1);
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[rowOff + j] = dp[nextRowOff + j + 1] + 1;
        } else {
          const down = dp[nextRowOff + j];
          const right = dp[rowOff + j + 1];
          dp[rowOff + j] = down >= right ? down : right;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        i++;
        j++;
      } else if (dp[(i + 1) * (n + 1) + j] >= dp[i * (n + 1) + j + 1]) {
        oldFlags[prefix + i] = true;
        i++;
      } else {
        newFlags[prefix + j] = true;
        j++;
      }
    }
    while (i < m) {
      oldFlags[prefix + i] = true;
      i++;
    }
    while (j < n) {
      newFlags[prefix + j] = true;
      j++;
    }
  } else {
    for (let i = prefix; i < a.length - suffix; i++) oldFlags[i] = true;
    for (let j = prefix; j < b.length - suffix; j++) newFlags[j] = true;
  }

  let sharedChars = 0;
  let totalChars = 0;
  for (let i = 0; i < a.length; i++) {
    const len = a[i].trim().length;
    totalChars += len;
    if (!oldFlags[i]) sharedChars += len;
  }
  for (let j = 0; j < b.length; j++) {
    const len = b[j].trim().length;
    totalChars += len;
    if (!newFlags[j]) sharedChars += len;
  }
  if (totalChars === 0 || sharedChars / totalChars < 0.25) return null;

  const oldSegments = mergeSegments(a.map((text, idx) => ({ text, changed: oldFlags[idx] })));
  const newSegments = mergeSegments(b.map((text, idx) => ({ text, changed: newFlags[idx] })));

  if (!oldSegments.some((s) => s.changed) && !newSegments.some((s) => s.changed)) return null;
  return { oldSegments, newSegments };
}

const IMPORT_LINE_RE =
  /^\s*(?:import\b|from\s+[\w.]+\s+import\b|export\s+(?:type\s+)?\{?[^}]*\}?\s+from\b|#include\b|using\s+[\w.]+;|use\s+[\w:]+;|require\s*\()/;

function isImportStatementLine(text: string): boolean {
  return IMPORT_LINE_RE.test(text);
}

function normalizeWhitespaceForCompare(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Builds Codex-style unified diff rows with exact "N 行未修改" fold bars,
 * single-column line numbers, optional word-level inline diff, whitespace & import filters.
 */
export function buildCodexDiffRows(
  text: string,
  options: CodexDiffBuildOptions = {}
): CodexDiffRow[] {
  const {
    showFileHeadings = false,
    untracked = false,
    wordDiff = true,
    ignoreWhitespace = false,
    hideImports = false,
  } = options;

  const parsed = parseUnifiedDiff(text);
  if (untracked && parsed.every((row) => row.kind === 'meta' && row.text.startsWith('+ '))) {
    const addedRows = parsed.map<CodexDiffRow>((row, index) => ({
      kind: 'add',
      text: row.text.slice(2),
      newLine: index + 1,
      displayLine: index + 1,
    }));
    return hideImports ? collapseImportRows(addedRows) : addedRows;
  }

  const out: CodexDiffRow[] = [];
  let prevHunkEndNew = 0;
  let seenHunkInFile = false;

  for (let index = 0; index < parsed.length; index++) {
    const row = parsed[index];
    if (row.kind === 'meta') {
      if (row.text.startsWith('+++ ')) {
        seenHunkInFile = false;
        prevHunkEndNew = 0;
        const p = row.text === '+++ /dev/null' ? parsed[index - 1]?.text.slice(4) : row.text.slice(4);
        if (showFileHeadings && p) {
          out.push({ kind: 'file', text: p.replace(/^[ab]\//, '') });
        }
        continue;
      }
      if (!row.text || /^(?:diff --git |index |--- |\\ No newline)/.test(row.text)) {
        continue;
      }
      out.push({ kind: 'meta', text: row.text });
      continue;
    }

    if (row.kind === 'hunk') {
      const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row.text);
      const oldStart = m ? Number(m[1]) : 1;
      const newStart = m ? Number(m[3]) : 1;
      const newCount = m ? Number(m[4] ?? 1) : 1;
      const effectiveStart = newCount > 0 ? newStart : oldStart;

      if (!seenHunkInFile) {
        seenHunkInFile = true;
        const skippedBefore = effectiveStart - 1;
        if (skippedBefore > 0) {
          out.push({
            kind: 'fold',
            count: skippedBefore,
            text: `${skippedBefore} 行未修改`,
          });
        }
      } else {
        const skippedBetween = effectiveStart - prevHunkEndNew - 1;
        if (skippedBetween > 0) {
          out.push({
            kind: 'fold',
            count: skippedBetween,
            text: `${skippedBetween} 行未修改`,
          });
        } else {
          out.push({
            kind: 'fold',
            count: 0,
            text: `第 ${effectiveStart} 行附近`,
          });
        }
      }
      prevHunkEndNew = effectiveStart - 1;
      continue;
    }

    if (row.kind === 'context') {
      const displayLine = row.newLine ?? row.oldLine;
      if (displayLine != null) prevHunkEndNew = Math.max(prevHunkEndNew, displayLine);
      out.push({
        kind: 'context',
        text: row.text,
        oldLine: row.oldLine,
        newLine: row.newLine,
        displayLine,
      });
    } else if (row.kind === 'add') {
      if (row.newLine != null) prevHunkEndNew = Math.max(prevHunkEndNew, row.newLine);
      out.push({
        kind: 'add',
        text: row.text,
        newLine: row.newLine,
        displayLine: row.newLine,
      });
    } else if (row.kind === 'del') {
      out.push({
        kind: 'del',
        text: row.text,
        oldLine: row.oldLine,
        displayLine: row.oldLine,
      });
    }
  }

  // Pair adjacent del-blocks with immediately following add-blocks
  const processed: CodexDiffRow[] = [];
  let i = 0;
  while (i < out.length) {
    if (out[i].kind !== 'del') {
      if (ignoreWhitespace && out[i].kind === 'add' && !out[i].text.trim()) {
        // Hide pure blank-line additions when ignoreWhitespace is enabled
        i++;
        continue;
      }
      processed.push(out[i]);
      i++;
      continue;
    }

    const delStart = i;
    while (i < out.length && out[i].kind === 'del') i++;
    const delEnd = i;
    const addStart = i;
    while (i < out.length && out[i].kind === 'add') i++;
    const addEnd = i;

    const dels = out.slice(delStart, delEnd) as Array<Extract<CodexDiffRow, { kind: 'del' }>>;
    const adds = out.slice(addStart, addEnd) as Array<Extract<CodexDiffRow, { kind: 'add' }>>;

    if (ignoreWhitespace) {
      // Collapse paired lines that differ only by whitespace into neutral context rows
      if (dels.length === adds.length && dels.every((d, k) => normalizeWhitespaceForCompare(d.text) === normalizeWhitespaceForCompare(adds[k].text))) {
        for (let k = 0; k < adds.length; k++) {
          processed.push({
            kind: 'context',
            text: adds[k].text,
            oldLine: dels[k].oldLine,
            newLine: adds[k].newLine,
            displayLine: adds[k].newLine,
          });
        }
        continue;
      }
    }

    const pairCount = Math.min(dels.length, adds.length);
    if (wordDiff && pairCount > 0 && pairCount <= 40) {
      for (let k = 0; k < pairCount; k++) {
        const inline = computeInlineDiffSegments(dels[k].text, adds[k].text);
        if (inline) {
          dels[k] = { ...dels[k], segments: inline.oldSegments };
          adds[k] = { ...adds[k], segments: inline.newSegments };
        }
      }
    }

    for (const d of dels) {
      if (ignoreWhitespace && !d.text.trim()) continue;
      processed.push(d);
    }
    for (const a of adds) {
      if (ignoreWhitespace && !a.text.trim()) continue;
      processed.push(a);
    }
  }

  return hideImports ? collapseImportRows(processed) : processed;
}

function collapseImportRows(rows: CodexDiffRow[]): CodexDiffRow[] {
  const out: CodexDiffRow[] = [];
  let hiddenImports = 0;
  const flushHidden = () => {
    if (hiddenImports > 0) {
      out.push({
        kind: 'fold',
        count: hiddenImports,
        text: `已隐藏 ${hiddenImports} 行导入内容`,
      });
      hiddenImports = 0;
    }
  };

  for (const row of rows) {
    if (
      (row.kind === 'context' || row.kind === 'add' || row.kind === 'del') &&
      isImportStatementLine(row.text)
    ) {
      hiddenImports++;
    } else {
      flushHidden();
      out.push(row);
    }
  }
  flushHidden();
  return out;
}

/** Converts Codex unified diff rows into side-by-side split diff rows (Old left / New right). */
export function buildCodexSplitRows(
  rows: CodexDiffRow[],
  targetLine?: number,
  deleted?: boolean
): CodexSplitRow[] {
  const out: CodexSplitRow[] = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i];
    if (row.kind === 'fold' || row.kind === 'meta' || row.kind === 'file') {
      out.push({ kind: row.kind, text: row.text });
      i++;
      continue;
    }
    if (row.kind === 'context') {
      const isTarget =
        targetLine !== undefined && (deleted ? row.oldLine : row.newLine) === targetLine;
      out.push({
        kind: 'pair',
        left: { kind: 'context', lineNumber: row.oldLine, text: row.text, isTarget },
        right: { kind: 'context', lineNumber: row.newLine, text: row.text, isTarget },
      });
      i++;
      continue;
    }
    if (row.kind === 'del') {
      const dels: Array<Extract<CodexDiffRow, { kind: 'del' }>> = [];
      while (i < rows.length && rows[i].kind === 'del') {
        dels.push(rows[i] as Extract<CodexDiffRow, { kind: 'del' }>);
        i++;
      }
      const adds: Array<Extract<CodexDiffRow, { kind: 'add' }>> = [];
      while (i < rows.length && rows[i].kind === 'add') {
        adds.push(rows[i] as Extract<CodexDiffRow, { kind: 'add' }>);
        i++;
      }
      const maxLen = Math.max(dels.length, adds.length);
      for (let k = 0; k < maxLen; k++) {
        const d = dels[k];
        const a = adds[k];
        out.push({
          kind: 'pair',
          left: d
            ? {
                kind: 'del',
                lineNumber: d.oldLine,
                text: d.text,
                segments: d.segments,
                isTarget: targetLine !== undefined && deleted && d.oldLine === targetLine,
              }
            : { kind: 'empty', text: '' },
          right: a
            ? {
                kind: 'add',
                lineNumber: a.newLine,
                text: a.text,
                segments: a.segments,
                isTarget: targetLine !== undefined && !deleted && a.newLine === targetLine,
              }
            : { kind: 'empty', text: '' },
        });
      }
      continue;
    }
    if (row.kind === 'add') {
      out.push({
        kind: 'pair',
        left: { kind: 'empty', text: '' },
        right: {
          kind: 'add',
          lineNumber: row.newLine,
          text: row.text,
          segments: row.segments,
          isTarget: targetLine !== undefined && !deleted && row.newLine === targetLine,
        },
      });
      i++;
      continue;
    }
    i++;
  }
  return out;
}

/** Builds a portable `git apply` shell command wrapping a unified diff patch. */
export function buildGitApplyCommand(patchText: string): string {
  const clean = patchText.replace(/\r\n/g, '\n').trim();
  if (!clean) return '';
  let delimiter = 'EOF_SIGMA_PATCH';
  while (clean.includes(delimiter)) {
    delimiter += '_X';
  }
  return `git apply <<'${delimiter}'\n${clean}\n${delimiter}`;
}

const CODE_KEYWORDS = new Set([
  'def', 'class', 'return', 'import', 'from', 'as', 'if', 'elif', 'else', 'for', 'while',
  'in', 'not', 'and', 'or', 'is', 'None', 'True', 'False', 'try', 'except', 'finally',
  'with', 'yield', 'lambda', 'pass', 'break', 'continue', 'raise', 'async', 'await', 'global', 'nonlocal',
  'function', 'const', 'let', 'var', 'export', 'default', 'interface', 'type', 'enum',
  'extends', 'implements', 'new', 'this', 'super', 'typeof', 'instanceof', 'void',
  'null', 'undefined', 'true', 'false', 'switch', 'case', 'throw', 'catch', 'of', 'readonly', 'private', 'public', 'protected',
  'func', 'struct', 'package', 'fn', 'pub', 'mut', 'impl', 'match', 'use', 'mod', 'static', 'int', 'float', 'bool', 'string',
]);

type SyntaxLang = 'code' | 'markdown' | 'json' | 'plain';

function detectSyntaxLang(filePath?: string): SyntaxLang {
  if (!filePath) return 'code';
  const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'md' || ext === 'mdx') return 'markdown';
  if (ext === 'json') return 'json';
  if (ext === 'txt' || ext === 'log' || ext === 'csv') return 'plain';
  return 'code';
}

const CODE_TOKEN_RE =
  /(#.*$|\/\/.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b(?=\s*\()|\b[A-Za-z_][A-Za-z0-9_]*\b)/gm;
const MD_TOKEN_RE = /(`[^`]+`|\*\*[^*]+\*\*|^#{1,6}\s+.*$)/gm;

/** Lightweight zero-dependency syntax tokenizer for diff code lines (Codex style). */
export function tokenizeDiffSyntax(text: string, filePath?: string): SyntaxToken[] {
  if (!text) return [];
  const lang = detectSyntaxLang(filePath);
  if (lang === 'plain') return [{ kind: 'plain', text }];

  const regex = lang === 'markdown' ? MD_TOKEN_RE : CODE_TOKEN_RE;
  regex.lastIndex = 0;

  const tokens: SyntaxToken[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'plain', text: text.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    let kind: SyntaxTokenKind = 'plain';

    if (lang === 'markdown') {
      if (raw.startsWith('`')) kind = 'fn';
      else if (raw.startsWith('#')) kind = 'kw';
      else kind = 'tag';
    } else if (raw.startsWith('#') || raw.startsWith('//')) {
      kind = 'cmt';
    } else if (raw.startsWith('"') || raw.startsWith("'") || raw.startsWith('`')) {
      kind = 'str';
    } else if (/^\d/.test(raw)) {
      kind = 'num';
    } else if (CODE_KEYWORDS.has(raw)) {
      kind = 'kw';
    } else {
      const nextChar = text.slice(match.index + raw.length).trimStart()[0];
      if (nextChar === '(') kind = 'fn';
      else kind = 'plain';
    }

    tokens.push({ kind, text: raw });
    lastIndex = match.index + raw.length;
    if (match.index === regex.lastIndex) regex.lastIndex++;
  }

  if (lastIndex < text.length) {
    tokens.push({ kind: 'plain', text: text.slice(lastIndex) });
  }

  return tokens;
}
