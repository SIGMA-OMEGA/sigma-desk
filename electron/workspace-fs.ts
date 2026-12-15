import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { computeUnifiedDiff } from './workspace-changes';
import type { CodeReviewRefs, CodeReviewTarget, GitChangedFile, WorkspaceNode } from './types';

const execFileAsync = promisify(execFile);

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'dist-electron',
  'build',
  '.next',
  '.nuxt',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.cache',
]);

export function listWorkspaceTree(rootPath: string, maxDepth = 3): WorkspaceNode[] {
  if (!fs.existsSync(rootPath)) return [];

  const walk = (dir: string, depth: number): WorkspaceNode[] => {
    if (depth > maxDepth) return [];
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return [];
    }

    const sorted = entries
      .filter((e) => !IGNORED_DIRS.has(e.name))
      .sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
        return a.name.localeCompare(b.name, 'zh-CN');
      })
      .slice(0, 120);

    return sorted.map((entry) => {
      const fullPath = path.join(dir, entry.name);
      const relativePath = path.relative(rootPath, fullPath).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        return {
          name: entry.name,
          path: fullPath,
          relativePath,
          isDirectory: true,
          children: depth < maxDepth ? walk(fullPath, depth + 1) : [],
        };
      }
      return {
        name: entry.name,
        path: fullPath,
        relativePath,
        isDirectory: false,
      };
    });
  };

  return walk(rootPath, 0);
}

function resolveWorkspaceFallbackFile(filePath: string, projectRoot: string): string | null {
  if (!projectRoot || !fs.existsSync(projectRoot)) return null;
  const rootResolved = path.resolve(projectRoot);
  const rootNorm = rootResolved.replace(/\\/g, '/').replace(/\/$/, '');
  const inputNorm = filePath.replace(/\\/g, '/');
  const lowerRoot = rootNorm.toLowerCase();
  const lowerInput = inputNorm.toLowerCase();

  const relPart = lowerInput.startsWith(`${lowerRoot}/`)
    ? inputNorm.slice(rootNorm.length + 1)
    : inputNorm.replace(/^[A-Za-z]:[\\/]/, '').replace(/^\/+/, '');
  const rawSegments = relPart.split('/').filter(Boolean);
  if (rawSegments.length === 0) return null;

  // Strip duplicated project root tail segments (e.g. `ops-nn/splitfmm/src/a.cpp` when root is `...\ops-nn\splitfmm`)
  const rootSegments = rootNorm.split('/').filter(Boolean);
  for (let stripCount = 1; stripCount <= Math.min(2, rootSegments.length, rawSegments.length - 1); stripCount++) {
    const tail = rootSegments.slice(-stripCount).map((s) => s.toLowerCase());
    const head = rawSegments.slice(0, stripCount).map((s) => s.toLowerCase());
    if (tail.every((seg, idx) => seg === head[idx])) {
      const candidate = path.join(rootResolved, ...rawSegments.slice(stripCount));
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        // continue fallback search
      }
    }
  }

  const targetSuffix = `/${rawSegments.join('/').toLowerCase()}`;
  const targetName = rawSegments[rawSegments.length - 1].toLowerCase();
  const stack: Array<{ dir: string; depth: number }> = [{ dir: rootResolved, depth: 0 }];
  let scanned = 0;
  let uniqueByName: string | null = null;
  let multipleByName = false;

  while (stack.length > 0 && scanned < 4000) {
    const { dir, depth } = stack.pop()!;
    if (depth > 10) continue;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      scanned += 1;
      if (scanned >= 4000) break;
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) {
          stack.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
        }
        continue;
      }
      if (!entry.isFile()) continue;
      const fullPath = path.join(dir, entry.name);
      const relLower = `/${path.relative(rootResolved, fullPath).replace(/\\/g, '/').toLowerCase()}`;
      if (rawSegments.length > 1 && relLower.endsWith(targetSuffix)) {
        return fullPath;
      }
      if (entry.name.toLowerCase() === targetName) {
        if (uniqueByName === null) {
          uniqueByName = fullPath;
        } else {
          multipleByName = true;
        }
      }
    }
  }

  if (uniqueByName && !multipleByName) return uniqueByName;
  return null;
}

export function readWorkspaceFilePreview(
  filePath: string,
  maxBytes = 120_000,
  projectRoot?: string
): {
  content: string;
  truncated: boolean;
  size: number;
  resolvedPath?: string;
} {
  let targetPath = filePath;
  let stat: fs.Stats;
  try {
    stat = fs.statSync(targetPath);
  } catch (err) {
    const fallback = projectRoot ? resolveWorkspaceFallbackFile(filePath, projectRoot) : null;
    if (!fallback) throw err;
    targetPath = fallback;
    stat = fs.statSync(targetPath);
  }
  if (!stat.isFile()) throw new Error('无法预览非文件路径');
  const fd = fs.openSync(targetPath, 'r');
  try {
    const len = Math.min(stat.size, maxBytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, 0);
    return {
      content: buf.toString('utf-8'),
      truncated: stat.size > maxBytes,
      size: stat.size,
      resolvedPath: targetPath,
    };
  } finally {
    fs.closeSync(fd);
  }
}

async function runGit(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['--no-optional-locks', '--literal-pathspecs', ...args], {
    cwd,
    windowsHide: true,
    env: { ...process.env, LC_ALL: 'C' },
    timeout: 5000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout;
}

const diffOptions = ['--no-renames', '--relative', '--no-ext-diff', '--no-textconv'];

async function emptyTree(cwd: string): Promise<string> {
  const format = await runGit(cwd, 'rev-parse', '--show-object-format');
  return createHash(format.trim() === 'sha256' ? 'sha256' : 'sha1').update('tree 0\0').digest('hex');
}

async function resolveDiffBase(cwd: string): Promise<{ base: string; branch: string }> {
  try {
    const branch = (await runGit(cwd, 'rev-parse', '--abbrev-ref', 'HEAD')).trim();
    return { base: 'HEAD', branch };
  } catch {
    // An unborn branch still has a working tree and index; compare against Git's empty tree.
    const [branch, base] = await Promise.all([
      runGit(cwd, 'symbolic-ref', '--short', 'HEAD'),
      emptyTree(cwd),
    ]);
    return { base, branch: branch.trim() };
  }
}

async function readUntrackedText(cwd: string, filePath: string, maxBytes: number): Promise<string | undefined> {
  const absolute = path.resolve(cwd, filePath);
  const relative = path.relative(cwd, absolute);
  if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`)) return;
  try {
    const stat = await fs.promises.lstat(absolute);
    if (!stat.isFile() || stat.size > maxBytes) return;
    const handle = await fs.promises.open(absolute, 'r');
    try {
      const buffer = Buffer.alloc(stat.size + 1);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
        if (!bytesRead) break;
        length += bytesRead;
      }
      const content = buffer.subarray(0, length);
      if (length > stat.size || content.includes(0)) return;
      return new TextDecoder('utf-8', { fatal: true }).decode(content);
    } finally {
      await handle.close();
    }
  } catch {
    return undefined;
  }
}

function textLines(text: string): string[] {
  if (!text) return [];
  return (text.endsWith('\n') ? text.slice(0, -1) : text).split(/\r?\n/);
}

export async function getGitStatus(cwd: string): Promise<{
  isGitRepo: boolean;
  branch: string;
  files: GitChangedFile[];
}> {
  try {
    const { base, branch } = await resolveDiffBase(cwd);
    const [prefixOut, statusOut, statsOut] = await Promise.all([
      runGit(cwd, 'rev-parse', '--show-prefix'),
      runGit(cwd, 'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--', '.'),
      runGit(cwd, 'diff', base, '--numstat', '-z', ...diffOptions, '--', '.').catch(() => ''),
    ]);
    // Porcelain v1 paths are repo-relative; --relative makes numstat paths project-relative.
    const prefix = prefixOut.replace(/\r?\n$/, '');
    const stats = new Map<string, { added: number; removed: number }>();
    for (const entry of statsOut.split('\0')) {
      const match = /^(\d+)\t(\d+)\t([\s\S]+)$/.exec(entry);
      if (match) stats.set(match[3], { added: Number(match[1]), removed: Number(match[2]) });
    }
    const files: GitChangedFile[] = [];
    for (const entry of statusOut.split('\0')) {
      const repoPath = entry.slice(3);
      if (!repoPath || !repoPath.startsWith(prefix)) continue;
      const indexStatus = entry[0];
      const workStatus = entry[1];
      const filePath = repoPath.slice(prefix.length);
      files.push({
        status: indexStatus === '?' ? '??' : workStatus !== ' ' ? workStatus : indexStatus,
        path: filePath,
        staged: indexStatus !== ' ' && indexStatus !== '?',
        ...stats.get(filePath),
      });
    }
    const untracked = files.filter((file) => file.status === '??');
    // Bound filesystem concurrency and per-file reads. Unknown/binary counts stay unset.
    for (let i = 0; i < untracked.length; i += 16) {
      await Promise.all(untracked.slice(i, i + 16).map(async (file) => {
        const content = await readUntrackedText(cwd, file.path, 256 * 1024);
        if (content === undefined) return;
        file.added = textLines(content).length;
        file.removed = 0;
      }));
    }
    return { isGitRepo: true, branch, files };
  } catch {
    return { isGitRepo: false, branch: '', files: [] };
  }
}

export async function getGitFileDiff(cwd: string, filePath?: string): Promise<string> {
  try {
    const { base } = await resolveDiffBase(cwd);
    const diff = await runGit(cwd, '-c', 'core.quotePath=false', 'diff', base, '--no-color', ...diffOptions, '--', filePath ?? '.');
    if (diff.trim() || !filePath) return diff;
    const untracked = await runGit(cwd, 'ls-files', '-z', '--others', '--exclude-standard', '--', filePath);
    if (!untracked.split('\0').includes(filePath)) return '';
    const content = await readUntrackedText(cwd, filePath, 256 * 1024);
    return content === undefined ? '' : textLines(content).map((line) => `+ ${line}`).join('\n');
  } catch {
    return '';
  }
}

async function assertGitWorktree(cwd: string): Promise<void> {
  const result = await runGit(cwd, 'rev-parse', '--is-inside-work-tree').catch(() => '');
  if (result.trim() !== 'true') throw new Error('此项目需要 Git 工作树才能使用 /review。');
}

export async function enableWorkspaceGit(cwd: string, confirmInitialization: () => Promise<boolean>): Promise<boolean> {
  const directory = await fs.promises.stat(cwd).catch(() => null);
  if (!directory?.isDirectory()) throw new Error('找不到项目目录。');
  try {
    if ((await runGit(cwd, 'rev-parse', '--is-inside-work-tree')).trim() === 'true') return true;
    throw new Error('请选择包含项目文件的 Git 工作目录。');
  } catch (error) {
    const failure = error as { code?: string; stderr?: string };
    if (failure.code === 'ENOENT') throw new Error('找不到 Git，请先安装 Git 并将它加入 PATH。');
    if (!/not a git repository/i.test(failure.stderr ?? '')) throw error;
  }

  if (!await confirmInitialization()) return false;
  await runGit(cwd, 'init', '--initial-branch=main');
  await assertGitWorktree(cwd);
  return true;
}

export async function getGitReviewRefs(cwd: string): Promise<CodeReviewRefs> {
  await assertGitWorktree(cwd);
  const head = await runGit(cwd, 'rev-parse', '--verify', 'HEAD').catch(() => '');
  if (!head) return { branches: [], commits: [], hasHead: false };
  const [branch, branches, commits] = await Promise.all([
    runGit(cwd, 'symbolic-ref', '-q', 'HEAD').catch(() => ''),
    runGit(cwd, 'for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'),
    runGit(cwd, 'log', '-6', '--format=%h%x09%s', 'HEAD'),
  ]);
  return {
    hasHead: true,
    branches: branches.trim().split(/\r?\n/).filter((ref) => ref && ref !== branch.trim() && !ref.endsWith('/HEAD')),
    commits: commits.trim().split(/\r?\n/).filter(Boolean).map((entry) => {
      const [id, ...subject] = entry.split('\t');
      return { id, subject: subject.join('\t') };
    }),
  };
}

async function resolveCommit(cwd: string, ref: string): Promise<string> {
  if (typeof ref !== 'string' || !ref.trim() || ref.length > 250) throw new Error('请输入要审查的 Git 分支或提交。');
  return runGit(cwd, 'rev-parse', '--verify', '--end-of-options', `${ref.trim()}^{commit}`)
    .then((value) => value.trim(), () => { throw new Error(`找不到 Git 引用 ${ref.trim()}。`); });
}

export async function getGitReviewChanges(cwd: string, target: Exclude<CodeReviewTarget, { kind: 'turn' }>) {
  await assertGitWorktree(cwd);
  const list = async (...revisions: string[]) => (await runGit(cwd, 'diff', ...revisions, '--name-only', '-z', ...diffOptions, '--', '.')).split('\0').filter(Boolean);
  const read = (file: string, ...revisions: string[]) => runGit(cwd, 'diff', ...revisions, '--no-color', ...diffOptions, '--', file).catch(() => '');
  if (target.kind === 'worktree') {
    const { base } = await resolveDiffBase(cwd);
    const head = base === 'HEAD' ? await resolveCommit(cwd, base) : base;
    const [staged, unstaged, others] = await Promise.all([
      list('--cached', head),
      list(),
      runGit(cwd, 'ls-files', '-z', '--others', '--exclude-standard', '--', '.'),
    ]);
    const stagedPaths = new Set(staged);
    const unstagedPaths = new Set(unstaged);
    const untracked = new Set(others.split('\0').filter(Boolean));
    return {
      scope: '未提交变更',
      paths: Array.from(new Set([...stagedPaths, ...unstagedPaths, ...untracked])),
      async readDiff(file: string) {
        const [indexDiff, workingDiff, untrackedText] = await Promise.all([
          stagedPaths.has(file) ? read(file, '--cached', head) : '',
          unstagedPaths.has(file) ? read(file) : '',
          untracked.has(file) ? readUntrackedText(cwd, file, 256 * 1024) : undefined,
        ]);
        const otherDiff = untrackedText === undefined ? '' : computeUnifiedDiff(file, null, untrackedText).diff;
        return [
          indexDiff && `暂存变更\n${indexDiff}`,
          workingDiff && `未暂存变更\n${workingDiff}`,
          otherDiff && `未跟踪文件\n${otherDiff}`,
        ].filter(Boolean).join('\n');
      },
    };
  }

  let scope: string;
  let revisions: string[];
  if (target.kind === 'base') {
    const [head, branch] = await Promise.all([resolveCommit(cwd, 'HEAD'), resolveCommit(cwd, target.ref)]);
    const ancestor = await runGit(cwd, 'merge-base', head, branch).catch(() => '');
    if (!ancestor.trim()) throw new Error('当前提交与所选基准没有共同历史。');
    revisions = [ancestor.trim(), head];
    scope = `相对于 ${target.ref.replace(/^refs\/(?:heads|remotes)\//, '')} 的变更`;
  } else {
    const commit = await resolveCommit(cwd, target.ref);
    const parents = await runGit(cwd, 'rev-list', '--parents', '-n', '1', commit);
    const firstParent = parents.trim().split(/\s+/)[1];
    revisions = [firstParent ?? await emptyTree(cwd), commit];
    scope = `提交 ${commit.slice(0, 12)}`;
  }
  return {
    scope,
    paths: await list(...revisions),
    readDiff: (file: string) => read(file, ...revisions),
  };
}
