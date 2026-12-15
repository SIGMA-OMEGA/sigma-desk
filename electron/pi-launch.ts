import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

interface PiLaunchSpec {
  command: string;
  prefixArgs: string[];
  envExtra?: Record<string, string>;
  shell?: boolean;
  displayLabel: string;
  indexPath?: string;
  missing?: true;
}

const PI_PACKAGES = ['@earendil-works/pi-coding-agent', '@mariozechner/pi-coding-agent'];
export const PI_CLI_NOT_FOUND = '未检测到 Pi CLI';

function isFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch {
    return false;
  }
}

function absoluteDirectories(directories: (string | undefined)[]): string[] {
  const paths = directories.map((dir) => dir?.trim().replace(/^"(.*)"$/, '$1') ?? '');
  return [...new Set(paths.filter((dir) => path.isAbsolute(dir)))];
}

function windowsPathDirectories(): string[] {
  return absoluteDirectories((process.env.PATH ?? '').split(path.delimiter));
}

function windowsPiDirectories(): string[] {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return absoluteDirectories([
    ...windowsPathDirectories(),
    process.env.npm_config_prefix,
    path.join(appData, 'npm'),
  ]);
}

function findOnUnix(name: string): string | null {
  try {
    return execFileSync('which', [name], { encoding: 'utf8', timeout: 3000 })
      .split(/\r?\n/, 1)[0].trim() || null;
  } catch {
    return null;
  }
}

function nodeLaunch(entry: string, binDirectory?: string, indexPath?: string): PiLaunchSpec {
  const nodeDirs = process.platform === 'win32' ? absoluteDirectories([
    binDirectory,
    ...windowsPathDirectories(),
    process.env.NVM_SYMLINK,
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'nodejs'),
  ]) : [];
  const nodeBin = process.platform === 'win32'
    ? nodeDirs.map((dir) => path.join(dir, 'node.exe')).find(isFile)
    : findOnUnix('node');
  const command = nodeBin ?? process.execPath;
  return {
    command,
    prefixArgs: [entry],
    envExtra: nodeBin ? undefined : { ELECTRON_RUN_AS_NODE: '1' },
    displayLabel: entry,
    indexPath,
  };
}

function readPiPackage(directory: string): { entry: string; indexPath?: string } | undefined {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
    if (!PI_PACKAGES.includes(manifest?.name)) return;
    const bin = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin?.pi;
    if (typeof bin !== 'string' || !/\.(?:js|mjs|cjs)$/i.test(bin)) return;
    const entry = path.resolve(directory, bin);
    const relative = path.relative(directory, entry);
    if (path.isAbsolute(relative) || relative.startsWith(`..${path.sep}`) || !isFile(entry)) return;
    const indexPath = path.join(directory, 'dist', 'index.js');
    return { entry, indexPath: isFile(indexPath) ? indexPath : undefined };
  } catch {
    return;
  }
}

function installedPiIn(binDirectory: string): PiLaunchSpec | undefined {
  const roots = [path.join(binDirectory, 'node_modules')];
  if (process.platform !== 'win32') {
    roots.push(path.join(binDirectory, '..', 'node_modules'), path.join(binDirectory, '..', 'lib', 'node_modules'));
  }
  for (const root of roots) {
    for (const name of PI_PACKAGES) {
      const found = readPiPackage(path.join(root, name));
      if (found) return nodeLaunch(found.entry, binDirectory, found.indexPath);
    }
  }
}

function executableLaunch(command: string, shell = false): PiLaunchSpec {
  return { command, prefixArgs: [], shell, displayLabel: command };
}

function installedPiInAgentDirectory(): PiLaunchSpec | undefined {
  const agentDirectory = process.env.PI_CODING_AGENT_DIR?.trim() || path.join(os.homedir(), '.pi', 'agent');
  if (!path.isAbsolute(agentDirectory)) return;
  const binDirectory = path.join(agentDirectory, 'bin');
  const entry = path.join(binDirectory, 'pi-cli.mjs');
  if (isFile(entry)) return nodeLaunch(entry, binDirectory);
}

export function resolvePiLaunchSpec(customBinaryPath?: string): PiLaunchSpec {
  const isWin = process.platform === 'win32';
  const custom = customBinaryPath?.trim();
  if (custom) {
    if (/\.(?:js|mjs|cjs)$/i.test(custom)) {
      const entryDirectory = path.dirname(path.resolve(custom));
      const indexPath = [entryDirectory, path.dirname(entryDirectory)]
        .map((dir) => path.join(dir, 'index.js')).find(isFile);
      return nodeLaunch(custom, entryDirectory, indexPath);
    }
    const wrapper = /\.(?:cmd|bat|ps1)$/i.test(custom);
    if (isWin && wrapper && /^pi\./i.test(path.basename(custom)) && path.isAbsolute(custom) && isFile(custom)) {
      const installed = installedPiIn(path.dirname(custom));
      if (installed) return installed;
    }
    return executableLaunch(custom, isWin && wrapper);
  }

  if (isWin) {
    // Explorer may inherit PATH from before npm was installed. Search standard
    // npm locations too, then use the package's real entry point without cmd.exe.
    for (const dir of windowsPiDirectories()) {
      const exe = path.join(dir, 'pi.exe');
      if (isFile(exe)) return executableLaunch(exe);
      const installed = installedPiIn(dir);
      if (installed) return installed;
      const wrapper = [path.join(dir, 'pi.cmd'), path.join(dir, 'pi.bat')].find(isFile);
      if (wrapper) return executableLaunch(wrapper, true);
    }
    return installedPiInAgentDirectory() ?? { ...executableLaunch('pi.cmd'), missing: true };
  }

  const piBin = findOnUnix('pi');
  return piBin ? installedPiIn(path.dirname(piBin)) ?? executableLaunch(piBin) : installedPiInAgentDirectory() ?? executableLaunch('pi');
}

export function resolvePiPackageIndexPath(customBinaryPath?: string): {
  nodeBin: string;
  indexPath: string;
  envExtra?: Record<string, string>;
} | null {
  const spec = resolvePiLaunchSpec(customBinaryPath);
  if (!spec.indexPath) return null;
  return { nodeBin: spec.command, indexPath: spec.indexPath, envExtra: spec.envExtra };
}
