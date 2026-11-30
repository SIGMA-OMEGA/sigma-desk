import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';

export interface ImageFileSource {
  filePath?: string;
  dataUrl?: string;
  name?: string;
}

const MAX_IMAGE_SIZE = 30 * 1024 * 1024;
const IMAGE_EXTENSION = /\.(png|jpe?g|webp|gif|bmp|svg|avif|ico)$/i;
const MIME_EXTENSIONS: Record<string, string> = {
  png: '.png',
  jpeg: '.jpg',
  jpg: '.jpg',
  webp: '.webp',
  gif: '.gif',
  bmp: '.bmp',
  'svg+xml': '.svg',
  avif: '.avif',
  'x-icon': '.ico',
  'vnd.microsoft.icon': '.ico',
};

let exportDir: string | undefined;

export function localImagePath(source: ImageFileSource): string | undefined {
  const file = source?.filePath;
  if (typeof file !== 'string' || !path.isAbsolute(file) || !IMAGE_EXTENSION.test(file)) return;
  if (fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return file;
}

export function stageImageFile(source: ImageFileSource): string {
  const local = localImagePath(source);
  const data = typeof source?.dataUrl === 'string'
    ? /^data:image\/([\w.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(source.dataUrl)
    : null;
  const dataExtension = data ? MIME_EXTENSIONS[data[1].toLowerCase()] : undefined;
  let bytes: Buffer;
  let extension: string;
  if (data && dataExtension) {
    if (data[2].length > Math.ceil(MAX_IMAGE_SIZE / 3) * 4) throw new Error('图片超过 30MB 限制');
    bytes = Buffer.from(data[2], 'base64');
    extension = dataExtension;
  } else if (local) {
    if (fs.statSync(local).size > MAX_IMAGE_SIZE) throw new Error('图片超过 30MB 限制');
    bytes = fs.readFileSync(local);
    extension = path.extname(local);
  } else {
    throw new Error('找不到图片文件');
  }
  if (!bytes.length || bytes.length > MAX_IMAGE_SIZE) throw new Error('图片大小无效');

  const originalName = typeof source.name === 'string' ? source.name : local || '';
  const parsedName = path.win32.parse(originalName);
  if (parsedName.ext.toLowerCase() === extension.toLowerCase() ||
    (extension === '.jpg' && parsedName.ext.toLowerCase() === '.jpeg')) {
    extension = parsedName.ext;
  }
  let stem = parsedName.name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().replace(/[. ]+$/, '').slice(0, 72);
  if (!stem || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem)) stem = 'image';
  const fileName = `${stem}${extension}`;
  exportDir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'sigma-desk-images-'));
  const digest = createHash('sha256').update(fileName).update(bytes).digest('hex').slice(0, 20);
  const folder = path.join(exportDir, digest);
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, fileName);
  if (!fs.existsSync(file)) fs.writeFileSync(file, bytes);
  return file;
}
