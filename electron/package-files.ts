import fs from 'node:fs';
import path from 'node:path';

export const MAX_PACKAGE_FILES = 300;
export const MAX_PACKAGE_BYTES = 24 * 1024 * 1024;

export function isPackageSegment(name: string): boolean {
  return Boolean(name) && !/[<>:"/\\|?*\x00-\x1f]/.test(name) && !/[. ]$/.test(name)
    && !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)
    && !/^\.git$|^node_modules$/i.test(name);
}

export function packageEntry(root: string, relative: string): string {
  const parts = relative.split('/');
  if (fs.lstatSync(root).isSymbolicLink() || !parts.every(isPackageSegment)) throw new Error(`包内路径无效：${relative}`);
  let current = root;
  for (const part of parts) {
    current = path.join(current, part);
    if (fs.lstatSync(current).isSymbolicLink()) throw new Error(`包内路径包含链接：${relative}`);
  }
  return current;
}

export function copyPackageFolder(source: string, destination: string): void {
  const relative = path.relative(fs.realpathSync(source), path.resolve(destination));
  if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`)) {
    throw new Error('请在应用存储目录之外选择要导入的文件夹');
  }
  let files = 0;
  let bytes = 0;
  function copy(from: string, to: string) {
    const stat = fs.lstatSync(from);
    if (stat.isSymbolicLink()) throw new Error(`无法复制链接：${path.basename(from)}`);
    if (stat.isDirectory()) {
      fs.mkdirSync(to, { recursive: true });
      const used = new Set<string>();
      for (const name of fs.readdirSync(from)) {
        if (/^\.git$|^node_modules$/i.test(name)) continue;
        const key = name.toLowerCase();
        if (!isPackageSegment(name) || used.has(key)) throw new Error(`包内文件名无效或重复：${name}`);
        used.add(key);
        copy(path.join(from, name), path.join(to, name));
      }
    } else {
      bytes += stat.size;
      if (!stat.isFile() || ++files > MAX_PACKAGE_FILES || bytes > MAX_PACKAGE_BYTES) {
        throw new Error('包内文件过多、体积过大，或包含不支持的文件类型');
      }
      fs.copyFileSync(from, to);
    }
  }
  copy(source, destination);
}
