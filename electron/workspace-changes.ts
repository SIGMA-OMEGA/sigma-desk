import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { GitChangedFile, TurnChangesRecord } from './types';

const SNAPSHOT_IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'dist-electron',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.cache',
  '.turbo',
  '.vite',
  '.parcel-cache',
  '.pytest_cache',
  '.mypy_cache',
  'coverage',
  '.sigma-media',
]);

const MAX_DEPTH = 14;
const MAX_FILES = 15_000;
const MAX_TEXT_FILE_BYTES = 512 * 1024;
const MAX_SNAPSHOT_TEXT_BYTES = 48 * 1024 * 1024;
const SCAN_DEADLINE_MS = 10_000;
const READ_CONCURRENCY = 24;
const MAX_FILE_DIFF_CHARS = 200_000;
const MAX_TOTAL_DIFF_CHARS = 3_000_000;
const MAX_TOTAL_BACKUP_CHARS = 8_000_000;
const MYERS_MAX_D = 2_400;

export interface TurnFileBackup {
  existed: boolean;
  text?: string;
}

export interface UndoChangesInspection {
  reversibleFiles: Array<{
    path: string;
    action: 'restore' | 'delete' | 'recreate';
    added?: number;
    removed?: number;
  }>;
  unreversibleFiles: string[];
}

export interface UndoRevertResult {
  restoredCount: number;
  deletedCount: number;
  skippedCount: number;
}

interface SnapshotFileEntry {
  size: number;
  mtimeMs: number;
  isBinary: boolean;
  oversized?: boolean;
  sha1?: string;
  text?: string;
}

export interface WorkspaceSnapshot {
  cwd: string;
  capturedAt: number;
  truncated: boolean;
  files: Map<string, SnapshotFileEntry>;
}

interface PersistedTurnChanges extends TurnChangesRecord {
  diffs: Record<string, string>;
  beforeFiles?: Record<string, TurnFileBackup>;
}

interface ActiveTurnState {
  threadId: string;
  cwd: string;
  baselinePromise: Promise<WorkspaceSnapshot | null>;
  startedAt: number;
  assistantAt?: number;
  cancelled?: boolean;
}

type DiffOpKind = 'equal' | 'delete' | 'insert';

interface DiffOp {
  kind: DiffOpKind;
  line: string;
}

export function splitTextLines(text: string): string[] {
  if (!text) return [];
  const normalized = text.endsWith('\r\n')
    ? text.slice(0, -2)
    : text.endsWith('\n')
      ? text.slice(0, -1)
      : text;
  if (!normalized && (text === '\n' || text === '\r\n')) return [''];
  return normalized.split(/\r?\n/);
}

function myersDiffLines(a: string[], b: string[]): DiffOp[] {
  const n = a.length;
  const m = b.length;
  if (n === 0 && m === 0) return [];
  if (n === 0) return b.map((line) => ({ kind: 'insert', line }));
  if (m === 0) return a.map((line) => ({ kind: 'delete', line }));

  const maxD = Math.min(n + m, MYERS_MAX_D);
  const offset = maxD;
  const v = new Int32Array(2 * maxD + 1);
  const trace: Array<{ d: number; slice: Int32Array }> = [];

  for (let d = 0; d <= maxD; d++) {
    trace.push({ d, slice: v.slice(offset - d, offset + d + 1) });
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1];
      } else {
        x = v[offset + k - 1] + 1;
      }
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        // Backtrack shortest edit script
        const ops: DiffOp[] = [];
        let cx = n;
        let cy = m;
        for (let step = d; step > 0; step--) {
          const prev = trace[step].slice; // values before iteration `step` (i.e. after `step - 1`)
          const prevOffset = step;
          const ck = cx - cy;
          let prevK: number;
          if (ck === -step || (ck !== step && prev[prevOffset + ck - 1] < prev[prevOffset + ck + 1])) {
            prevK = ck + 1;
          } else {
            prevK = ck - 1;
          }
          const prevX = prev[prevOffset + prevK];
          const prevY = prevX - prevK;

          while (cx > prevX && cy > prevY) {
            ops.push({ kind: 'equal', line: a[cx - 1] });
            cx--;
            cy--;
          }
          if (cx === prevX) {
            ops.push({ kind: 'insert', line: b[prevY] });
          } else {
            ops.push({ kind: 'delete', line: a[prevX] });
          }
          cx = prevX;
          cy = prevY;
        }
        while (cx > 0 && cy > 0) {
          ops.push({ kind: 'equal', line: a[cx - 1] });
          cx--;
          cy--;
        }
        ops.reverse();
        return ops;
      }
    }
  }

  // Fallback for very large diffs: replace block cleanly without hanging
  const fallback: DiffOp[] = [];
  for (const line of a) fallback.push({ kind: 'delete', line });
  for (const line of b) fallback.push({ kind: 'insert', line });
  return fallback;
}

function shiftUnifiedDiffLines(diff: string, lineOffset: number): string {
  if (!diff || lineOffset <= 0) return diff;
  return diff.replace(/^@@ -(\d+)(,\d+)? \+(\d+)(,\d+)? @@/gm, (_m, o, oc, n, nc) => {
    const nextOld = Number(o) + lineOffset;
    const nextNew = Number(n) + lineOffset;
    return `@@ -${nextOld}${oc ?? ''} +${nextNew}${nc ?? ''} @@`;
  });
}

function findSnippetLineOffset(
  fileContentCache: Map<string, string | null>,
  cwd: string,
  relPath: string,
  snippet: string
): number {
  if (!cwd || !snippet) return 0;
  let content = fileContentCache.get(relPath);
  if (content === undefined) {
    try {
      const full = path.isAbsolute(relPath) ? relPath : path.resolve(cwd, relPath);
      const stat = fs.statSync(full);
      if (stat.isFile() && stat.size <= MAX_TEXT_FILE_BYTES) {
        content = fs.readFileSync(full, 'utf-8').replace(/\r\n/g, '\n');
      } else {
        content = null;
      }
    } catch {
      content = null;
    }
    fileContentCache.set(relPath, content);
  }
  if (!content) return 0;
  const normalizedSnippet = snippet.replace(/\r\n/g, '\n');
  let idx = content.indexOf(normalizedSnippet);
  if (idx < 0) {
    const firstNonEmpty = normalizedSnippet
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.length >= 6);
    if (firstNonEmpty) {
      idx = content.indexOf(firstNonEmpty);
      if (idx >= 0) {
        const snippetLines = normalizedSnippet.split('\n');
        const firstIdx = snippetLines.findIndex((l) => l.trim() === firstNonEmpty);
        const lineBefore = content.slice(0, idx).split('\n').length - 1;
        return Math.max(0, lineBefore - Math.max(0, firstIdx));
      }
    }
    return 0;
  }
  return content.slice(0, idx).split('\n').length - 1;
}

export function computeUnifiedDiff(
  relPath: string,
  oldText: string | null,
  newText: string | null,
  contextLines = 3
): { added: number; removed: number; diff: string } {
  const oldLines = oldText === null ? [] : splitTextLines(oldText);
  const newLines = newText === null ? [] : splitTextLines(newText);

  if (oldText === null) {
    const added = newLines.length;
    const header = [
      '--- /dev/null',
      `+++ b/${relPath}`,
      added > 0 ? `@@ -0,0 +1,${added} @@` : '@@ -0,0 +0,0 @@',
    ];
    const body = newLines.map((line) => `+${line}`);
    return {
      added,
      removed: 0,
      diff: [...header, ...body].join('\n'),
    };
  }

  if (newText === null) {
    const removed = oldLines.length;
    const header = [
      `--- a/${relPath}`,
      '+++ /dev/null',
      removed > 0 ? `@@ -1,${removed} +0,0 @@` : '@@ -0,0 +0,0 @@',
    ];
    const body = oldLines.map((line) => `-${line}`);
    return {
      added: 0,
      removed,
      diff: [...header, ...body].join('\n'),
    };
  }

  // Trim shared prefix and suffix for O(changed-region) speed
  let prefix = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midOld = oldLines.slice(prefix, oldLines.length - suffix);
  const midNew = newLines.slice(prefix, newLines.length - suffix);
  const midOps = myersDiffLines(midOld, midNew);

  const allOps: DiffOp[] = [];
  for (let i = 0; i < prefix; i++) allOps.push({ kind: 'equal', line: oldLines[i] });
  for (const op of midOps) allOps.push(op);
  for (let i = oldLines.length - suffix; i < oldLines.length; i++) {
    allOps.push({ kind: 'equal', line: oldLines[i] });
  }

  let added = 0;
  let removed = 0;
  const changeIndices: number[] = [];
  for (let i = 0; i < allOps.length; i++) {
    if (allOps[i].kind === 'insert') {
      added++;
      changeIndices.push(i);
    } else if (allOps[i].kind === 'delete') {
      removed++;
      changeIndices.push(i);
    }
  }

  if (changeIndices.length === 0) {
    return { added: 0, removed: 0, diff: '' };
  }

  // Precompute 1-based line numbers before each op
  const oldLineAt = new Int32Array(allOps.length + 1);
  const newLineAt = new Int32Array(allOps.length + 1);
  let ol = 1;
  let nl = 1;
  for (let i = 0; i < allOps.length; i++) {
    oldLineAt[i] = ol;
    newLineAt[i] = nl;
    if (allOps[i].kind === 'equal') {
      ol++;
      nl++;
    } else if (allOps[i].kind === 'delete') {
      ol++;
    } else {
      nl++;
    }
  }
  oldLineAt[allOps.length] = ol;
  newLineAt[allOps.length] = nl;

  // Build merged hunk ranges
  const hunks: Array<{ start: number; end: number }> = [];
  for (const idx of changeIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(allOps.length, idx + contextLines + 1);
    const prev = hunks[hunks.length - 1];
    if (prev && start <= prev.end) {
      prev.end = Math.max(prev.end, end);
    } else {
      hunks.push({ start, end });
    }
  }

  const out: string[] = [`--- a/${relPath}`, `+++ b/${relPath}`];
  for (const hunk of hunks) {
    const oldCount = oldLineAt[hunk.end] - oldLineAt[hunk.start];
    const newCount = newLineAt[hunk.end] - newLineAt[hunk.start];
    const oldStart = oldCount === 0 ? Math.max(0, oldLineAt[hunk.start] - 1) : oldLineAt[hunk.start];
    const newStart = newCount === 0 ? Math.max(0, newLineAt[hunk.start] - 1) : newLineAt[hunk.start];
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (let i = hunk.start; i < hunk.end; i++) {
      const op = allOps[i];
      if (op.kind === 'equal') out.push(` ${op.line}`);
      else if (op.kind === 'delete') out.push(`-${op.line}`);
      else out.push(`+${op.line}`);
    }
  }

  return { added, removed, diff: out.join('\n') };
}

async function readSnapshotEntry(
  absolutePath: string,
  stat: fs.Stats,
  remainingTextBudget: { bytes: number }
): Promise<SnapshotFileEntry> {
  if (stat.size > MAX_TEXT_FILE_BYTES) {
    return {
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      isBinary: true,
      oversized: true,
    };
  }

  try {
    const buf = await fs.promises.readFile(absolutePath);
    const probe = buf.subarray(0, Math.min(buf.length, 8192));
    const hasNull = probe.includes(0);
    const sha1 = createHash('sha1').update(buf).digest('hex');

    if (hasNull) {
      return {
        size: buf.length,
        mtimeMs: stat.mtimeMs,
        isBinary: true,
        sha1,
      };
    }

    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
      if (remainingTextBudget.bytes >= buf.length) {
        remainingTextBudget.bytes -= buf.length;
        return {
          size: buf.length,
          mtimeMs: stat.mtimeMs,
          isBinary: false,
          sha1,
          text,
        };
      }
      return {
        size: buf.length,
        mtimeMs: stat.mtimeMs,
        isBinary: false,
        sha1,
      };
    } catch {
      return {
        size: buf.length,
        mtimeMs: stat.mtimeMs,
        isBinary: true,
        sha1,
      };
    }
  } catch {
    return {
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      isBinary: true,
    };
  }
}

export async function captureWorkspaceSnapshot(cwd: string): Promise<WorkspaceSnapshot> {
  const startedAt = Date.now();
  const deadline = startedAt + SCAN_DEADLINE_MS;
  const files = new Map<string, SnapshotFileEntry>();
  const pending: Array<{ relPath: string; fullPath: string }> = [];
  let truncated = false;

  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || pending.length >= MAX_FILES || Date.now() > deadline) {
      if (pending.length >= MAX_FILES || Date.now() > deadline) truncated = true;
      return;
    }

    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (pending.length >= MAX_FILES || Date.now() > deadline) {
        truncated = true;
        return;
      }
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (SNAPSHOT_IGNORED_DIRS.has(entry.name)) continue;
        await walk(path.join(dir, entry.name), depth + 1);
      } else if (entry.isFile()) {
        const fullPath = path.join(dir, entry.name);
        const relPath = path.relative(cwd, fullPath).replace(/\\/g, '/');
        pending.push({ relPath, fullPath });
      }
    }
  };

  if (cwd && fs.existsSync(cwd)) {
    await walk(cwd, 0);
  }

  const remainingTextBudget = { bytes: MAX_SNAPSHOT_TEXT_BYTES };
  for (let i = 0; i < pending.length; i += READ_CONCURRENCY) {
    if (Date.now() > deadline) {
      truncated = true;
      break;
    }
    const batch = pending.slice(i, i + READ_CONCURRENCY);
    await Promise.all(
      batch.map(async ({ relPath, fullPath }) => {
        try {
          const stat = await fs.promises.lstat(fullPath);
          if (!stat.isFile()) return;
          const entry = await readSnapshotEntry(fullPath, stat, remainingTextBudget);
          files.set(relPath, entry);
        } catch {
          // ignore transient disappearing file
        }
      })
    );
  }

  return {
    cwd,
    capturedAt: Date.now(),
    truncated,
    files,
  };
}

function capDiffText(diff: string): string {
  if (diff.length <= MAX_FILE_DIFF_CHARS) return diff;
  return `${diff.slice(0, MAX_FILE_DIFF_CHARS)}\n... (Diff 内容过长，已截断)`;
}

export function diffWorkspaceSnapshots(
  baseline: WorkspaceSnapshot,
  current: WorkspaceSnapshot
): {
  files: GitChangedFile[];
  diffs: Record<string, string>;
  beforeFiles: Record<string, TurnFileBackup>;
} {
  const files: GitChangedFile[] = [];
  const diffs: Record<string, string> = {};
  const beforeFiles: Record<string, TurnFileBackup> = Object.create(null);
  let totalDiffChars = 0;
  let totalBackupChars = 0;

  const storeBackup = (relPath: string, backup: TurnFileBackup) => {
    if (!backup.existed) {
      beforeFiles[relPath] = { existed: false };
      return;
    }
    if (typeof backup.text !== 'string') return;
    if (totalBackupChars + backup.text.length > MAX_TOTAL_BACKUP_CHARS) return;
    beforeFiles[relPath] = { existed: true, text: backup.text };
    totalBackupChars += backup.text.length;
  };

  const storeDiff = (relPath: string, diffText: string) => {
    if (!diffText) return;
    const capped = capDiffText(diffText);
    if (totalDiffChars + capped.length <= MAX_TOTAL_DIFF_CHARS) {
      diffs[relPath] = capped;
      totalDiffChars += capped.length;
    } else if (totalDiffChars < MAX_TOTAL_DIFF_CHARS) {
      const remaining = Math.max(0, MAX_TOTAL_DIFF_CHARS - totalDiffChars);
      diffs[relPath] = `${capped.slice(0, remaining)}\n... (本轮 Diff 总大小已达上限，已截断)`;
      totalDiffChars = MAX_TOTAL_DIFF_CHARS;
    }
  };

  const allPaths = new Set<string>([...baseline.files.keys(), ...current.files.keys()]);
  const sortedPaths = [...allPaths].sort((a, b) => a.localeCompare(b));

  for (const relPath of sortedPaths) {
    const before = baseline.files.get(relPath);
    const after = current.files.get(relPath);

    if (!before && after) {
      // Added
      storeBackup(relPath, { existed: false });
      if (!after.isBinary && after.text !== undefined) {
        const res = computeUnifiedDiff(relPath, null, after.text);
        files.push({
          status: 'A',
          path: relPath,
          staged: false,
          added: res.added,
          removed: res.removed,
        });
        storeDiff(relPath, res.diff);
      } else {
        files.push({ status: 'A', path: relPath, staged: false });
        storeDiff(relPath, `--- /dev/null\n+++ b/${relPath}\n(新增二进制或超大文件，暂不支持文本 Diff)`);
      }
      continue;
    }

    if (before && !after) {
      // Deleted
      if (!before.isBinary && before.text !== undefined) {
        storeBackup(relPath, { existed: true, text: before.text });
        const res = computeUnifiedDiff(relPath, before.text, null);
        files.push({
          status: 'D',
          path: relPath,
          staged: false,
          added: res.added,
          removed: res.removed,
        });
        storeDiff(relPath, res.diff);
      } else {
        files.push({ status: 'D', path: relPath, staged: false });
        storeDiff(relPath, `--- a/${relPath}\n+++ /dev/null\n(已删除二进制或超大文件)`);
      }
      continue;
    }

    if (before && after) {
      // Check if unchanged
      if (before.text !== undefined && after.text !== undefined) {
        if (before.text === after.text) continue;
        const res = computeUnifiedDiff(relPath, before.text, after.text);
        if (res.added === 0 && res.removed === 0) continue;
        storeBackup(relPath, { existed: true, text: before.text });
        files.push({
          status: 'M',
          path: relPath,
          staged: false,
          added: res.added,
          removed: res.removed,
        });
        storeDiff(relPath, res.diff);
      } else if (before.sha1 && after.sha1) {
        if (before.sha1 === after.sha1) continue;
        files.push({ status: 'M', path: relPath, staged: false });
        storeDiff(
          relPath,
          `--- a/${relPath}\n+++ b/${relPath}\n(文件内容已变更；二进制或超出快照文本缓存上限，暂不支持文本 Diff)`
        );
      } else {
        if (before.size === after.size && before.mtimeMs === after.mtimeMs) continue;
        files.push({ status: 'M', path: relPath, staged: false });
        storeDiff(
          relPath,
          `--- a/${relPath}\n+++ b/${relPath}\n(大文件已变更，暂不支持文本 Diff)`
        );
      }
    }
  }

  return { files, diffs, beforeFiles };
}

function safeThreadFileName(threadId: string): string {
  return `${threadId.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`;
}

function normalizeRelPathFromTool(rawPath: string, cwd: string): string | null {
  const cleaned = String(rawPath || '').trim().replace(/^["'`]+|["'`]+$/g, '');
  if (!cleaned) return null;
  let rel = cleaned;
  if (cwd && path.isAbsolute(cleaned)) {
    const computed = path.relative(cwd, cleaned);
    if (computed && !computed.startsWith('..') && !path.isAbsolute(computed)) {
      rel = computed;
    } else {
      rel = cleaned;
    }
  }
  rel = rel.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!rel || rel === '.') return null;
  return rel;
}

function countDiffLines(diffText: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) continue;
    if (line.startsWith('+')) added += 1;
    else if (line.startsWith('-')) removed += 1;
  }
  return { added, removed };
}

function parseApplyPatchInput(patchText: string, cwd: string): Array<{
  relPath: string;
  status: string;
  diff: string;
  added: number;
  removed: number;
}> {
  const out: Array<{
    relPath: string;
    status: string;
    diff: string;
    added: number;
    removed: number;
  }> = [];
  const lines = patchText.split(/\r?\n/);
  let curPath: string | null = null;
  let curStatus = 'M';
  let curBody: string[] = [];

  const flush = () => {
    if (!curPath) return;
    const relPath = normalizeRelPathFromTool(curPath, cwd);
    if (relPath) {
      const header =
        curStatus === 'A'
          ? `--- /dev/null\n+++ b/${relPath}\n`
          : curStatus === 'D'
            ? `--- a/${relPath}\n+++ /dev/null\n`
            : `--- a/${relPath}\n+++ b/${relPath}\n`;
      const body = curBody.join('\n');
      const fullDiff = body ? `${header}${body}` : `${header}(已修改)`;
      const counts = countDiffLines(body);
      out.push({ relPath, status: curStatus, diff: fullDiff, ...counts });
    }
    curPath = null;
    curBody = [];
  };

  for (const line of lines) {
    const mUpdate = line.match(/^\*\*\*\s+Update File:\s*(.+)$/);
    const mAdd = line.match(/^\*\*\*\s+Add File:\s*(.+)$/);
    const mDel = line.match(/^\*\*\*\s+Delete File:\s*(.+)$/);
    if (mUpdate) {
      flush();
      curPath = mUpdate[1].trim();
      curStatus = 'M';
    } else if (mAdd) {
      flush();
      curPath = mAdd[1].trim();
      curStatus = 'A';
    } else if (mDel) {
      flush();
      curPath = mDel[1].trim();
      curStatus = 'D';
    } else if (line.startsWith('*** End Patch')) {
      flush();
    } else if (curPath) {
      curBody.push(line);
    }
  }
  flush();
  return out;
}

type SessionMessage = { role: string; content: any; timestamp?: number; toolCallId?: string; isError?: boolean };

interface SessionTurnChanges {
  records: PersistedTurnChanges[];
  assistantTimes: number[];
}

function deriveTurnChangesFromSession(threadId: string, sessionFile: string, cwd: string): SessionTurnChanges {
  const records: PersistedTurnChanges[] = [];
  const assistantTimes: number[] = [];
  const raw = fs.readFileSync(sessionFile, 'utf-8');
  const entries: Array<{ type?: string; id?: string; parentId?: string; message?: SessionMessage }> = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      if (entry && typeof entry === 'object') entries.push(entry);
    } catch {
      // Ignore malformed lines.
    }
  }
  // Pi session trees can contain abandoned branches. Only recover edits from the active path.
  const byId = new Map(entries.filter((entry) => entry.type !== 'session' && entry.id).map((entry) => [entry.id!, entry]));
  let activeEntries = entries;
  if (entries.some((entry) => entry.parentId)) {
    activeEntries = [];
    let leaf = [...byId.values()].at(-1);
    const seen = new Set<string>();
    while (leaf?.id && !seen.has(leaf.id)) {
      activeEntries.push(leaf);
      seen.add(leaf.id);
      leaf = leaf.parentId ? byId.get(leaf.parentId) : undefined;
    }
    activeEntries.reverse();
  }

  const toolResults = new Map<string, { text: string; isError?: boolean }>();
  const turns: SessionMessage[][] = [];
  let currentTurn: SessionMessage[] = [];
  for (const entry of activeEntries) {
    const m = entry.type === 'message' ? entry.message : undefined;
    if (!m) continue;
    if (m.role === 'toolResult' && m.toolCallId) {
      const text = Array.isArray(m.content)
        ? m.content.filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text).join('\n')
        : typeof m.content === 'string' ? m.content : '';
      toolResults.set(String(m.toolCallId), { text, isError: m.isError });
    } else if (m.role === 'user') {
      if (currentTurn.length > 0) turns.push(currentTurn);
      currentTurn = [];
    } else if (m.role === 'assistant') {
      currentTurn.push(m);
    }
  }
  if (currentTurn.length > 0) turns.push(currentTurn);

  const EDIT_TOOL_RE =
    /^(edit|write|edit_file|write_file|create_file|patch|apply_patch|replace|replace_file_content|multi_replace_file_content|str_replace|filechange|file_change|delete_file)$/i;
  const fileContentCache = new Map<string, string | null>();

  for (const turn of turns) {
    const assistantAt = turn.at(-1)?.timestamp;
    if (typeof assistantAt !== 'number' || !Number.isFinite(assistantAt)) continue;
    assistantTimes.push(assistantAt);
    const fileMap = new Map<
      string,
      { status: string; added: number; removed: number; hasCounts: boolean; diffs: string[] }
    >();
    const addFileChange = (
      rawPath: string,
      status: string,
      diffText: string,
      added?: number,
      removed?: number
    ) => {
      const relPath = normalizeRelPathFromTool(rawPath, cwd);
      if (!relPath) return;
      const existing = fileMap.get(relPath) ?? {
        status,
        added: 0,
        removed: 0,
        hasCounts: false,
        diffs: [],
      };
      if (status === 'A' && existing.status === 'M') existing.status = 'A';
      if (status === 'D') existing.status = 'D';
      if (typeof added === 'number' && typeof removed === 'number') {
        existing.added += added;
        existing.removed += removed;
        existing.hasCounts = true;
      }
      if (diffText.trim()) {
        existing.diffs.push(capDiffText(diffText.trim()));
      }
      fileMap.set(relPath, existing);
    };

    for (const msg of turn) {
      if (!Array.isArray(msg.content)) continue;
      for (const block of msg.content) {
        if (!block || block.type !== 'toolCall') continue;
        const toolName = String(block.name || '').trim();
        const args = block.arguments && typeof block.arguments === 'object' ? block.arguments : {};
        const result = toolResults.get(String(block.id || ''));
        if (result?.isError) continue;
        const output = result?.text ?? '';

        if (!EDIT_TOOL_RE.test(toolName)) {
          // Also inspect Codex/shell apply_patch invocations inside bash/exec if present
          const cmd = String(args.command || args.CommandLine || '');
          if (cmd.includes('*** Begin Patch')) {
            for (const item of parseApplyPatchInput(cmd, cwd)) {
              addFileChange(item.relPath, item.status, item.diff, item.added, item.removed);
            }
          }
          continue;
        }

        // 1. Codex fileChange format: { changes: [{ path, kind, diff }] }
        if (Array.isArray(args.changes)) {
          for (const ch of args.changes) {
            const p = String(ch?.path || ch?.file_path || '');
            if (!p) continue;
            const kindStr = String(ch?.kind?.type || ch?.kind || 'update').toLowerCase();
            const st = kindStr.includes('add') || kindStr.includes('create')
              ? 'A'
              : kindStr.includes('del') || kindStr.includes('remove')
                ? 'D'
                : 'M';
            const rawDiff = typeof ch?.diff === 'string' ? ch.diff : output;
            const counts = rawDiff ? countDiffLines(rawDiff) : undefined;
            addFileChange(
              p,
              st,
              rawDiff || `--- a/${p}\n+++ b/${p}\n(已修改)`,
              counts?.added,
              counts?.removed
            );
          }
          continue;
        }

        // 2. apply_patch tool: { input / patch }
        const patchStr =
          typeof args.patch === 'string'
            ? args.patch
            : typeof args.input === 'string' && args.input.includes('*** ')
              ? args.input
              : '';
        if (patchStr && patchStr.includes('*** ')) {
          for (const item of parseApplyPatchInput(patchStr, cwd)) {
            addFileChange(item.relPath, item.status, item.diff, item.added, item.removed);
          }
          continue;
        }

        // 3. Standard edit/write tools (Pi edit/write, Claude edit_file/write_file, Antigravity)
        const targetPath = String(
          args.path || args.file_path || args.Path || args.TargetFile || args.filePath || ''
        ).trim();
        if (!targetPath) continue;

        const isWrite = /^(write|write_file|create_file)$/i.test(toolName);
        const isDelete = /^delete_file$/i.test(toolName);
        if (isDelete) {
          addFileChange(targetPath, 'D', `--- a/${targetPath}\n+++ /dev/null\n(已删除文件)`);
          continue;
        }

        const oldText =
          typeof args.oldText === 'string'
            ? args.oldText
            : typeof args.old_string === 'string'
              ? args.old_string
              : typeof args.old_str === 'string'
                ? args.old_str
                : typeof args.Target === 'string'
                  ? args.Target
                  : typeof args.TargetContent === 'string'
                    ? args.TargetContent
                    : undefined;
        const newText =
          typeof args.newText === 'string'
            ? args.newText
            : typeof args.new_string === 'string'
              ? args.new_string
              : typeof args.new_str === 'string'
                ? args.new_str
                : typeof args.Replacement === 'string'
                  ? args.Replacement
                  : typeof args.ReplacementContent === 'string'
                    ? args.ReplacementContent
                    : typeof args.content === 'string'
                      ? args.content
                      : typeof args.Content === 'string'
                        ? args.Content
                        : undefined;

        const editBatch = Array.isArray(args.edits)
          ? args.edits
          : Array.isArray(args.Edits)
            ? args.Edits
            : Array.isArray(args.ReplacementChunks)
              ? args.ReplacementChunks
              : null;

        const relPath = normalizeRelPathFromTool(targetPath, cwd) ?? targetPath;
        if (oldText !== undefined && newText !== undefined) {
          const res = computeUnifiedDiff(relPath, oldText, newText);
          const offset = findSnippetLineOffset(fileContentCache, cwd, relPath, newText);
          addFileChange(relPath, 'M', shiftUnifiedDiffLines(res.diff, offset), res.added, res.removed);
        } else if (editBatch && editBatch.length > 0) {
          let batchAdded = 0;
          let batchRemoved = 0;
          const batchDiffs: string[] = [];
          for (const item of editBatch) {
            if (!item || typeof item !== 'object') continue;
            const itemOld =
              typeof item.oldText === 'string'
                ? item.oldText
                : typeof item.old_string === 'string'
                  ? item.old_string
                  : typeof item.old_str === 'string'
                    ? item.old_str
                    : typeof item.Target === 'string'
                      ? item.Target
                      : typeof item.TargetContent === 'string'
                        ? item.TargetContent
                        : undefined;
            const itemNew =
              typeof item.newText === 'string'
                ? item.newText
                : typeof item.new_string === 'string'
                  ? item.new_string
                  : typeof item.new_str === 'string'
                    ? item.new_str
                    : typeof item.Replacement === 'string'
                      ? item.Replacement
                      : typeof item.ReplacementContent === 'string'
                        ? item.ReplacementContent
                        : undefined;
            if (itemOld !== undefined && itemNew !== undefined) {
              const res = computeUnifiedDiff(relPath, itemOld, itemNew);
              batchAdded += res.added;
              batchRemoved += res.removed;
              if (res.diff) {
                const offset = findSnippetLineOffset(fileContentCache, cwd, relPath, itemNew);
                batchDiffs.push(shiftUnifiedDiffLines(res.diff, offset));
              }
            }
          }
          if (batchDiffs.length > 0) {
            addFileChange(relPath, 'M', batchDiffs.join('\n\n'), batchAdded, batchRemoved);
          } else if (output && (output.includes('@@') || output.includes('+++'))) {
            const counts = countDiffLines(output);
            addFileChange(relPath, 'M', output, counts.added, counts.removed);
          } else {
            addFileChange(relPath, 'M', `--- a/${relPath}\n+++ b/${relPath}\n(已通过 ${toolName} 修改)`);
          }
        } else if (isWrite && newText !== undefined) {
          const res = computeUnifiedDiff(relPath, null, newText);
          addFileChange(relPath, 'A', res.diff, res.added, res.removed);
        } else if (output && (output.includes('@@') || output.includes('+++'))) {
          const counts = countDiffLines(output);
          addFileChange(relPath, 'M', output, counts.added, counts.removed);
        } else {
          addFileChange(relPath, isWrite ? 'A' : 'M', `--- a/${relPath}\n+++ b/${relPath}\n(已通过 ${toolName} 修改)`);
        }
      }
    }

    if (fileMap.size > 0) {
      const files: GitChangedFile[] = [];
      const diffs: Record<string, string> = Object.create(null);
      for (const [relPath, entry] of fileMap.entries()) {
        files.push({
          status: entry.status,
          path: relPath,
          staged: false,
          ...(entry.hasCounts ? { added: entry.added, removed: entry.removed } : {}),
        });
        diffs[relPath] = entry.diffs.join('\n\n');
      }
      files.sort((a, b) => a.path.localeCompare(b.path));
      records.push({
        id: `session-${assistantAt}`,
        threadId,
        cwd,
        capturedAt: assistantAt,
        assistantAt,
        files,
        diffs,
      });
    }
  }

  return { records, assistantTimes };
}

export class WorkspaceChangesTracker {
  private readonly cacheDir: string;
  private readonly activeTurns = new Map<string, ActiveTurnState>();
  private readonly finishingTurns = new Set<ActiveTurnState>();
  private readonly persistedCache = new Map<string, PersistedTurnChanges[]>();
  private readonly derivedCache = new Map<string, { sessionFile: string; mtimeMs: number; size: number; data: SessionTurnChanges }>();

  constructor(
    baseDir: string,
    private readonly resolveThreadContext?: (
      threadId: string
    ) => { sessionFile: string; cwd: string } | null
  ) {
    this.cacheDir = path.join(baseDir, 'turn-changes');
  }

  hasActiveTurn(threadId: string): boolean {
    return this.activeTurns.has(threadId);
  }

  async beginTurn(threadId: string, cwd: string): Promise<void> {
    if (!threadId || !cwd || !fs.existsSync(cwd) || this.activeTurns.has(threadId)) return;
    const startedAt = Date.now();
    const baselinePromise = captureWorkspaceSnapshot(cwd).catch(() => null);
    this.activeTurns.set(threadId, { threadId, cwd, startedAt, baselinePromise });
    await baselinePromise;
  }

  noteAssistant(threadId: string, timestamp: unknown): void {
    const active = this.activeTurns.get(threadId);
    if (active && typeof timestamp === 'number' && Number.isFinite(timestamp)) active.assistantAt = timestamp;
  }

  cancelTurn(threadId: string): void {
    this.activeTurns.delete(threadId);
  }

  async finishTurn(threadId: string): Promise<TurnChangesRecord | null> {
    const active = this.activeTurns.get(threadId);
    if (!active) return null;
    this.activeTurns.delete(threadId);
    this.finishingTurns.add(active);
    const finishedAt = Date.now();
    try {
      const baseline = await active.baselinePromise;
      if (!baseline || active.cancelled) return null;
      const current = await captureWorkspaceSnapshot(active.cwd).catch(() => null);
      if (!current || active.cancelled) return null;
      const { files, diffs, beforeFiles } = diffWorkspaceSnapshots(baseline, current);
      if (files.length === 0) return null;
      const record: PersistedTurnChanges = {
        id: randomUUID(),
        threadId,
        cwd: active.cwd,
        startedAt: active.startedAt,
        assistantAt: active.assistantAt,
        capturedAt: finishedAt,
        files,
        diffs,
        beforeFiles,
      };
      const records = [...this.loadPersistedRecords(threadId), record];
      this.persistedCache.set(threadId, records);
      this.saveToDisk(threadId, records);
      return this.toSummary(record);
    } finally {
      this.finishingTurns.delete(active);
    }
  }

  listTurnChanges(threadId: string): TurnChangesRecord[] {
    return this.loadRecords(threadId).map((record) => this.toSummary(record));
  }

  private async collectRecordsSince(
    threadId: string,
    sinceTimestamp: number
  ): Promise<{ cwd: string; records: PersistedTurnChanges[] }> {
    const records = this.loadRecords(threadId).filter((record) => {
      const anchor = record.assistantAt ?? record.capturedAt;
      return anchor >= sinceTimestamp || record.capturedAt >= sinceTimestamp;
    });
    let cwd = records[0]?.cwd || this.resolveThreadContext?.(threadId)?.cwd || '';

    const active = this.activeTurns.get(threadId);
    if (active && active.startedAt >= sinceTimestamp - 5000) {
      cwd = cwd || active.cwd;
      try {
        const baseline = await active.baselinePromise;
        if (baseline && fs.existsSync(active.cwd)) {
          const current = await captureWorkspaceSnapshot(active.cwd).catch(() => null);
          if (current) {
            const { files, diffs, beforeFiles } = diffWorkspaceSnapshots(baseline, current);
            if (files.length > 0) {
              records.push({
                id: 'active-turn',
                threadId,
                cwd: active.cwd,
                startedAt: active.startedAt,
                capturedAt: Date.now(),
                files,
                diffs,
                beforeFiles,
              });
            }
          }
        }
      } catch {
        // ignore live snapshot errors
      }
    }

    records.sort((a, b) => a.capturedAt - b.capturedAt);
    return { cwd, records };
  }

  private buildUndoPlan(records: PersistedTurnChanges[]): {
    backups: Map<string, TurnFileBackup>;
    unreversible: Set<string>;
  } {
    const backups = new Map<string, TurnFileBackup>();
    const unreversible = new Set<string>();
    // Walk newest -> oldest so the earliest pre-turn state wins for each path.
    for (let i = records.length - 1; i >= 0; i--) {
      const rec = records[i];
      for (const file of rec.files) {
        const relPath = file.path;
        const backup = rec.beforeFiles && Object.hasOwn(rec.beforeFiles, relPath)
          ? rec.beforeFiles[relPath]
          : undefined;
        if (backup) {
          backups.set(relPath, backup);
          unreversible.delete(relPath);
        } else {
          backups.delete(relPath);
          unreversible.add(relPath);
        }
      }
    }
    return { backups, unreversible };
  }

  async inspectUndoChanges(threadId: string, sinceTimestamp: number): Promise<UndoChangesInspection> {
    const { cwd, records } = await this.collectRecordsSince(threadId, sinceTimestamp);
    const { backups, unreversible } = this.buildUndoPlan(records);
    const rootResolved = cwd ? path.resolve(cwd) : '';
    const reversibleFiles = [...backups.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([relPath, backup]) => {
        if (!backup.existed) {
          return { path: relPath, action: 'delete' as const };
        }
        const targetText = typeof backup.text === 'string' ? backup.text : '';
        if (rootResolved) {
          const absPath = path.resolve(rootResolved, relPath);
          const relCheck = path.relative(rootResolved, absPath);
          if (relCheck && !relCheck.startsWith('..') && !path.isAbsolute(relCheck)) {
            if (!fs.existsSync(absPath)) {
              const lineCount = splitTextLines(targetText).length;
              return {
                path: relPath,
                action: 'recreate' as const,
                added: lineCount,
                removed: 0,
              };
            }
            try {
              const currentText = fs.readFileSync(absPath, 'utf-8');
              const diffRes = computeUnifiedDiff(relPath, currentText, targetText);
              return {
                path: relPath,
                action: 'restore' as const,
                added: diffRes.added,
                removed: diffRes.removed,
              };
            } catch {
              // fall through to generic restore
            }
          }
        }
        return { path: relPath, action: 'restore' as const };
      });
    const unreversibleFiles = [...unreversible].sort((a, b) => a.localeCompare(b));
    return { reversibleFiles, unreversibleFiles };
  }

  async revertChangesSince(
    threadId: string,
    sinceTimestamp: number,
    revertFiles: boolean
  ): Promise<UndoRevertResult> {
    const { cwd, records } = await this.collectRecordsSince(threadId, sinceTimestamp);
    const { backups, unreversible } = this.buildUndoPlan(records);
    this.activeTurns.delete(threadId);
    for (const active of this.finishingTurns) {
      if (active.threadId === threadId) active.cancelled = true;
    }

    let restoredCount = 0;
    let deletedCount = 0;
    let skippedCount = revertFiles ? unreversible.size : 0;

    if (revertFiles && cwd && fs.existsSync(cwd)) {
      const rootResolved = path.resolve(cwd);
      const isInsideRoot = (candidate: string) => {
        const rel = path.relative(rootResolved, candidate);
        return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
      };

      for (const [relPath, backup] of backups.entries()) {
        const absPath = path.resolve(rootResolved, relPath);
        if (!isInsideRoot(absPath)) {
          skippedCount++;
          continue;
        }
        try {
          if (!backup.existed) {
            if (fs.existsSync(absPath)) {
              fs.rmSync(absPath, { force: true });
            }
            deletedCount++;
          } else if (typeof backup.text === 'string') {
            fs.mkdirSync(path.dirname(absPath), { recursive: true });
            fs.writeFileSync(absPath, backup.text, 'utf-8');
            restoredCount++;
          } else {
            skippedCount++;
          }
        } catch {
          skippedCount++;
        }
      }
    }

    const remaining = this.loadPersistedRecords(threadId).filter((record) => {
      const anchor = record.assistantAt ?? record.capturedAt;
      return anchor < sinceTimestamp && record.capturedAt < sinceTimestamp;
    });
    this.persistedCache.set(threadId, remaining);
    this.derivedCache.delete(threadId);
    if (remaining.length === 0) {
      try {
        fs.rmSync(path.join(this.cacheDir, safeThreadFileName(threadId)), { force: true });
      } catch {
        // ignore
      }
    } else {
      this.saveToDisk(threadId, remaining);
    }

    return { restoredCount, deletedCount, skippedCount };
  }

  getTurnDiff(threadId: string, filePath?: string, recordId?: string): string {
    const records = this.loadRecords(threadId);
    const record = recordId ? records.find((item) => item.id === recordId) : records.at(-1);
    if (!record) return '';
    if (filePath) return Object.hasOwn(record.diffs, filePath) ? record.diffs[filePath] : '';
    return record.files.map((file) => record.diffs[file.path]).filter(Boolean).join('\n\n');
  }

  clearThread(threadId: string): void {
    this.activeTurns.delete(threadId);
    for (const active of this.finishingTurns) {
      if (active.threadId === threadId) active.cancelled = true;
    }
    this.persistedCache.delete(threadId);
    this.derivedCache.delete(threadId);
    try {
      fs.rmSync(path.join(this.cacheDir, safeThreadFileName(threadId)), { force: true });
    } catch {
      // ignore
    }
  }

  private toSummary(record: PersistedTurnChanges): TurnChangesRecord {
    const { id, threadId, cwd, capturedAt, startedAt, assistantAt, files } = record;
    return { id, threadId, cwd, capturedAt, startedAt, assistantAt, files };
  }

  private loadPersistedRecords(threadId: string): PersistedTurnChanges[] {
    const cached = this.persistedCache.get(threadId);
    if (cached) return cached;
    try {
      const file = path.join(this.cacheDir, safeThreadFileName(threadId));
      const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
      const candidates: Array<Partial<PersistedTurnChanges>> = Array.isArray(parsed?.records)
        ? parsed.records : [{ ...parsed, id: 'legacy' }];
      const records = candidates.filter((item): item is PersistedTurnChanges =>
        item?.threadId === threadId && typeof item.id === 'string' &&
        Number.isFinite(item.capturedAt) && Array.isArray(item.files) && item.files.length > 0 &&
        item.diffs !== null && typeof item.diffs === 'object'
      );
      this.persistedCache.set(threadId, records);
      return records;
    } catch {
      return [];
    }
  }

  private deriveFromSession(threadId: string): SessionTurnChanges | undefined {
    const ctx = this.resolveThreadContext?.(threadId);
    if (!ctx?.sessionFile) return;
    try {
      const stat = fs.statSync(ctx.sessionFile);
      if (stat.size === 0 || stat.size > 40 * 1024 * 1024) return;
      const cached = this.derivedCache.get(threadId);
      if (cached && cached.sessionFile === ctx.sessionFile && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
        return cached.data;
      }
      const data = deriveTurnChangesFromSession(threadId, ctx.sessionFile, ctx.cwd);
      this.derivedCache.set(threadId, { sessionFile: ctx.sessionFile, mtimeMs: stat.mtimeMs, size: stat.size, data });
      return data;
    } catch {
      return;
    }
  }

  private loadRecords(threadId: string): PersistedTurnChanges[] {
    const derived = this.deriveFromSession(threadId);
    const byAssistant = new Map(derived?.records.map((record) => [record.assistantAt!, record]));
    const unlinked: PersistedTurnChanges[] = [];
    for (const record of this.loadPersistedRecords(threadId)) {
      let assistantAt = record.assistantAt;
      if (assistantAt === undefined && derived) {
        for (const timestamp of derived.assistantTimes) {
          if (timestamp <= record.capturedAt && timestamp >= (record.startedAt ?? 0) &&
              (assistantAt === undefined || timestamp >= assistantAt)) assistantAt = timestamp;
        }
      }
      if (assistantAt === undefined) unlinked.push(record);
      else byAssistant.set(assistantAt, { ...record, assistantAt });
    }
    return [...byAssistant.values(), ...unlinked].sort((a, b) => a.capturedAt - b.capturedAt);
  }

  private saveToDisk(threadId: string, records: PersistedTurnChanges[]): void {
    const file = path.join(this.cacheDir, safeThreadFileName(threadId));
    const tempFile = file + '.tmp';
    try {
      fs.mkdirSync(this.cacheDir, { recursive: true });
      fs.writeFileSync(tempFile, JSON.stringify({ records }), 'utf-8');
      fs.renameSync(tempFile, file);
    } catch {
      try { fs.rmSync(tempFile, { force: true }); } catch { /* ignore cleanup error */ }
    }
  }
}
