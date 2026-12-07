import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
const release: { asset: string; size: number; sha256: string } = require('./voice-runtime-release.json');

export type VoiceModelProgress =
  | { phase: 'download'; percent: number }
  | { phase: 'install' | 'complete' | 'idle' };

export const voiceRuntimeRelease = {
  ...release,
  url: `https://github.com/SIGMA-OMEGA/sigma-desk/releases/download/voice-paraformer-zh-v1/${release.asset}`,
};

export async function installVoiceRuntime(
  userData: string,
  report: (progress: VoiceModelProgress) => void,
  fetchAsset: (url: string, options: { signal: AbortSignal }) => Promise<Response>,
  localArchive?: string,
): Promise<void> {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('此离线模型安装包适用于 Windows x64。');
  const destination = path.join(userData, 'voice-runtime');
  const working = await mkdtemp(path.join(userData, '.voice-install-'));
  const archive = path.join(working, release.asset);
  const unpacked = path.join(working, 'runtime');
  const hash = createHash('sha256');
  let received = 0;
  try {
    const stream = await (async () => {
      if (localArchive) {
        if ((await stat(localArchive)).size !== release.size) throw new Error('模型安装包大小不正确。');
        return createReadStream(localArchive);
      }
      const response = await fetchAsset(voiceRuntimeRelease.url, { signal: AbortSignal.timeout(15 * 60_000) });
      if (!response.ok || !response.body) {
        throw new Error(response.status === 404 ? 'GitHub 上的模型安装包还未发布。你可以选择本地安装包。' : `无法下载模型安装包（HTTP ${response.status}）。`);
      }
      return Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]);
    })();
    let lastPercent = -1;
    await pipeline(stream, async function* (chunks: AsyncIterable<Buffer>) {
      for await (const chunk of chunks) {
        received += chunk.length;
        if (received > release.size) throw new Error('模型安装包大小不正确。');
        hash.update(chunk);
        const percent = Math.floor(received * 100 / release.size);
        if (percent !== lastPercent) {
          lastPercent = percent;
          report({ phase: 'download', percent });
        }
        yield chunk;
      }
    }, createWriteStream(archive, { flags: 'wx' }));
    if (received !== release.size || hash.digest('hex') !== release.sha256) throw new Error('模型安装包校验失败，请重新下载安装包。');

    report({ phase: 'install' });
    await mkdir(unpacked);
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    await promisify(execFile)(tar, ['-xzf', archive, '-C', unpacked], { timeout: 120_000, windowsHide: true });
    for (const file of ['models/model.int8.onnx', 'models/tokens.txt', 'node_modules/sherpa-onnx-win-x64/sherpa-onnx.node']) {
      if (!(await stat(path.join(unpacked, file))).isFile()) throw new Error('安装包缺少离线识别所需的文件。');
    }
    await rename(unpacked, destination).catch((error: NodeJS.ErrnoException) => {
      if (['ENOTEMPTY', 'EEXIST', 'EPERM'].includes(error.code ?? '')) {
        throw new Error('模型目录已有文件或无法写入，请检查目录权限后重试。');
      }
      throw error;
    });
  } finally {
    await rm(working, { recursive: true, force: true }).catch(() => {});
  }
}
