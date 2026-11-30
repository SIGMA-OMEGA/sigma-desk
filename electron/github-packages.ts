import fs from 'node:fs/promises';
import path from 'node:path';
import { isPackageSegment, MAX_PACKAGE_BYTES, MAX_PACKAGE_FILES } from './package-files';

interface TreeEntry {
  path: string;
  sha: string;
  type: string;
  mode: string;
  size?: number;
}

export function parseGitHubPackageUrl(input: string) {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error('请输入完整的 GitHub HTTPS 地址');
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password
    || !['github.com', 'raw.githubusercontent.com'].includes(url.hostname)) {
    throw new Error('请使用 GitHub 仓库、目录或 SKILL.md 的 HTTPS 地址');
  }
  const [owner, rawRepo, view, ...rest] = url.pathname.split('/').slice(1).filter(Boolean).map(decodeURIComponent);
  const repo = rawRepo?.replace(/\.git$/i, '');
  if (!/^[\w-]+$/.test(owner || '') || !/^[\w.-]+$/.test(repo || '') || repo === '.' || repo === '..') {
    throw new Error('GitHub 仓库地址无效');
  }
  const isRaw = url.hostname === 'raw.githubusercontent.com';
  const [ref, ...segments] = isRaw ? [view, ...rest] : rest;
  if ((!isRaw && view && !['tree', 'blob'].includes(view)) || ((isRaw || view) && !ref)
    || !segments.every(isPackageSegment)) {
    throw new Error('请粘贴仓库首页、目录链接或 SKILL.md 文件链接');
  }
  if ((isRaw || view === 'blob') && !/^skill\.md$/i.test(segments.pop() ?? '')) {
    throw new Error('请粘贴 SKILL.md 文件链接或其所在目录链接');
  }
  return { owner, repo, ref, segments };
}

export async function downloadGitHubPackage(input: string, destination: string): Promise<void> {
  const { owner, repo, ref, segments } = parseGitHubPackageUrl(input);
  const api = `https://api.github.com/repos/${owner}/${repo}`;
  const signal = AbortSignal.timeout(60_000);
  async function request(url: string, accept: string) {
    const response = await fetch(url, {
      headers: { Accept: accept, 'User-Agent': 'Sigma-Desk' },
      redirect: 'error',
      signal,
    }).catch(() => { throw new Error('连接 GitHub 失败或下载超时，请检查网络后重试'); });
    if (response.status === 404) throw new Error('GitHub 未找到该公开仓库、版本或目录');
    if (response.status === 403 || response.status === 429) throw new Error('GitHub 暂时限制了请求，请稍后重试');
    if (!response.ok) throw new Error(`GitHub 返回 HTTP ${response.status}`);
    return response;
  }
  async function metadata<T>(url: string): Promise<T> {
    return await (await request(url, 'application/vnd.github+json')).json() as T;
  }
  const branch = ref || (await metadata<{ default_branch: string }>(api)).default_branch;
  const commit = await metadata<{ sha: string; commit: { tree: { sha: string } } }>(`${api}/commits/${encodeURIComponent(branch)}`);
  const shaPattern = /^[a-f0-9]{40}$/i;
  let treeSha = commit.commit?.tree?.sha;
  if (!shaPattern.test(commit.sha) || !shaPattern.test(treeSha)) throw new Error('GitHub 未返回有效的提交信息');
  async function tree(sha: string, recursive = false): Promise<TreeEntry[]> {
    const data = await metadata<{ truncated: boolean; tree: TreeEntry[] }>(`${api}/git/trees/${sha}${recursive ? '?recursive=1' : ''}`);
    if (data.truncated || !Array.isArray(data.tree)) throw new Error('目录过大，请选择具体的插件或技能目录');
    return data.tree;
  }
  for (const segment of segments) {
    const entry = (await tree(treeSha)).find((item) => item.path === segment && item.type === 'tree');
    if (!entry || !shaPattern.test(entry.sha)) throw new Error(`GitHub 目录不存在：${segment}`);
    treeSha = entry.sha;
  }
  const entries = (await tree(treeSha, true)).filter((item) => item.type !== 'tree');
  const names = new Set<string>();
  let totalBytes = 0;
  if (!entries.length || entries.length > MAX_PACKAGE_FILES) throw new Error('目录为空或文件过多，请选择具体的插件或技能目录');
  for (const item of entries) {
    const key = item.path.toLowerCase();
    if (item.type !== 'blob' || !['100644', '100755'].includes(item.mode)
      || !item.path.split('/').every(isPackageSegment) || names.has(key) || !Number.isSafeInteger(item.size)) {
      throw new Error(`包内存在无效文件、符号链接或子模块：${item.path}`);
    }
    names.add(key);
    totalBytes += item.size!;
  }
  if (totalBytes > MAX_PACKAGE_BYTES) throw new Error('下载包超过 24 MB，请选择更小的目录');

  const rawRoot = `https://raw.githubusercontent.com/${owner}/${repo}/${commit.sha}`;
  for (let index = 0; index < entries.length; index += 6) {
    const batch = entries.slice(index, index + 6).map(async (item) => {
      const relative = item.path.split('/');
      const url = `${rawRoot}/${[...segments, ...relative].map(encodeURIComponent).join('/')}`;
      const response = await request(url, 'application/octet-stream');
      const content = Buffer.from(await response.arrayBuffer());
      if (content.length !== item.size) throw new Error(`下载文件不完整：${item.path}`);
      const target = path.join(destination, ...relative);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content, { flag: 'wx' });
    });
    const results = await Promise.allSettled(batch);
    const rejected = results.find((result) => result.status === 'rejected');
    if (rejected) throw rejected.reason;
  }
}
