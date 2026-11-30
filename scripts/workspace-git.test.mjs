import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../electron/workspace-fs.ts', import.meta.url))],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
});
const { enableWorkspaceGit, getGitStatus, getGitFileDiff, getGitReviewChanges, getGitReviewRefs } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

function makeDirectory(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'sigma-workspace-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

function git(cwd, ...args) {
  execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd, stdio: 'pipe' });
}

test('scopes a nested project and compares combined staged and unstaged changes to HEAD', async (t) => {
  const cwd = makeDirectory(t);
  git(cwd, 'init', '-q');
  const project = join(cwd, '项目');
  mkdirSync(project);
  const file = '文件 [1].txt';
  writeFileSync(join(project, file), 'old\nkeep\n');
  writeFileSync(join(cwd, 'outside.txt'), 'old\n');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-qm', 'initial');
  writeFileSync(join(project, file), 'staged\nkeep\n');
  git(cwd, 'add', '.');
  writeFileSync(join(project, file), 'staged\nkeep\nnew\n');
  writeFileSync(join(cwd, 'outside.txt'), 'new\n');
  writeFileSync(join(project, '未跟踪.txt'), 'first\r\nsecond\n');
  writeFileSync(join(project, 'binary.bin'), Buffer.from([0, 1, 2]));

  const state = await getGitStatus(project);
  assert.equal(state.isGitRepo, true);
  assert.equal(state.files.length, 3);
  const files = new Map(state.files.map((entry) => [entry.path, entry]));
  assert.deepEqual(files.get(file), { path: file, status: 'M', staged: true, added: 2, removed: 1 });
  assert.deepEqual(files.get('未跟踪.txt'), { path: '未跟踪.txt', status: '??', staged: false, added: 2, removed: 0 });
  assert.equal(files.get('binary.bin').added, undefined);
  const diff = await getGitFileDiff(project, file);
  assert.match(diff, /-old\r?\n\+staged/);
  assert.match(diff, /\+new/);
  assert.doesNotMatch(await getGitFileDiff(project), /outside\.txt/);
  assert.equal(await getGitFileDiff(project, '未跟踪.txt'), '+ first\n+ second');

  const review = await getGitReviewChanges(project, { kind: 'worktree' });
  assert.deepEqual(review.paths, [file, 'binary.bin', '未跟踪.txt']);
  assert.match(await review.readDiff(file), /暂存变更[\s\S]*\+staged[\s\S]*未暂存变更[\s\S]*\+new/);
  assert.match(await review.readDiff('未跟踪.txt'), /@@ -0,0 \+1,2 @@\r?\n\+first/);
  assert.equal(await review.readDiff('binary.bin'), '');
});

test('supports a Git repository without commits and leaves a non-repo empty', async (t) => {
  const cwd = makeDirectory(t);
  assert.equal((await getGitStatus(cwd)).isGitRepo, false);
  git(cwd, 'init', '-q');
  writeFileSync(join(cwd, 'first.txt'), 'first\n');
  git(cwd, 'add', '.');
  const state = await getGitStatus(cwd);
  assert.equal(state.isGitRepo, true);
  assert.deepEqual(state.files, [{ path: 'first.txt', status: 'A', staged: true, added: 1, removed: 0 }]);
  assert.match(await getGitFileDiff(cwd, 'first.txt'), /\+first/);
  assert.deepEqual(await getGitReviewRefs(cwd), { branches: [], commits: [], hasHead: false });
  const review = await getGitReviewChanges(cwd, { kind: 'worktree' });
  assert.match(await review.readDiff('first.txt'), /\+first/);
});

test('initializes only after confirmation and reuses existing Git worktrees', async (t) => {
  const cwd = makeDirectory(t);
  writeFileSync(join(cwd, 'existing.txt'), 'Keep this file.');
  let prompts = 0;
  assert.equal(await enableWorkspaceGit(cwd, async () => { prompts += 1; return false; }), false);
  assert.equal(existsSync(join(cwd, '.git')), false);
  assert.equal(await enableWorkspaceGit(cwd, async () => { prompts += 1; return true; }), true);
  assert.equal((await getGitStatus(cwd)).branch, 'main');
  assert.equal((await getGitReviewRefs(cwd)).hasHead, false);
  assert.equal(await enableWorkspaceGit(cwd, async () => { throw new Error('unexpected confirmation'); }), true);
  assert.equal(prompts, 2);
  assert.equal(existsSync(join(cwd, 'existing.txt')), true);
});

test('stores Git opt-in per project and resets it when the directory changes', async (t) => {
  const cwd = makeDirectory(t);
  const { outputFiles: storeFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../electron/store.ts', import.meta.url))],
    write: false,
    bundle: true,
    platform: 'node',
    format: 'esm',
    plugins: [{
      name: 'isolated-electron-store',
      setup(builder) {
        builder.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: `export const app = { getPath: () => ${JSON.stringify(cwd)} };` }));
      },
    }],
  });
  const { AppStore } = await import(`data:text/javascript;base64,${Buffer.from(storeFiles[0].contents).toString('base64')}`);
  const store = new AppStore();
  const first = store.addProject(join(cwd, 'first'));
  const other = store.addProject(join(cwd, 'other'));
  assert.equal(Boolean(first.gitEnabled), false);
  store.updateProject(first.id, { gitEnabled: true });
  assert.equal(new AppStore().getProject(first.id).gitEnabled, true);
  assert.equal(Boolean(store.getProject(other.id).gitEnabled), false);
  store.updateProject(first.id, { gitEnabled: false });
  assert.equal(new AppStore().getProject(first.id).gitEnabled, false);
  store.updateProject(first.id, { gitEnabled: true });
  store.updateProject(first.id, { path: join(cwd, 'replacement') });
  assert.equal(new AppStore().getProject(first.id).gitEnabled, false);
});

test('reviews the merge-base range or exactly one commit', async (t) => {
  const cwd = makeDirectory(t);
  const file = join(cwd, 'text.txt');
  git(cwd, 'init', '-q', '-b', 'main');
  writeFileSync(file, 'initial\n');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-qm', 'initial');
  git(cwd, 'switch', '-c', 'feature');
  writeFileSync(file, 'initial\nbranch-only\n');
  git(cwd, 'commit', '-qam', 'feature change');
  writeFileSync(file, 'initial\nbranch-only\nworktree-only\n');

  const refs = await getGitReviewRefs(cwd);
  assert.equal(refs.hasHead, true);
  assert.deepEqual(refs.branches, ['refs/heads/main']);
  assert.equal(refs.commits[0].subject, 'feature change');
  const comparison = await getGitReviewChanges(cwd, { kind: 'base', ref: 'main' });
  assert.match(await comparison.readDiff('text.txt'), /\+branch-only/);
  assert.doesNotMatch(await comparison.readDiff('text.txt'), /worktree-only/);
  const commit = await getGitReviewChanges(cwd, { kind: 'commit', ref: refs.commits[1].id });
  assert.match(await commit.readDiff('text.txt'), /\+initial/);
  assert.doesNotMatch(await commit.readDiff('text.txt'), /branch-only/);
  await assert.rejects(getGitReviewChanges(cwd, { kind: 'commit', ref: '--help' }), /找不到 Git 引用/);
});
