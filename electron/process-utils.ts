import fs from 'node:fs';
import os from 'node:os';
import { spawn, type ChildProcess } from 'node:child_process';

/**
 * Returns a neutral working directory outside any user project folder so long-lived
 * RPC/ACP server processes never hold a Windows directory lock on a project folder.
 */
export function getSafeNeutralCwd(): string {
  try {
    const home = os.homedir();
    if (home && fs.existsSync(home)) return home;
  } catch {
    // fallback below
  }
  try {
    const tmp = os.tmpdir();
    if (tmp && fs.existsSync(tmp)) return tmp;
  } catch {
    // fallback below
  }
  return process.cwd();
}

/**
 * Cleanly terminates a spawned child process and, on Windows, its entire process tree
 * (including stdio MCP servers or shell wrappers) so no descendant keeps a directory handle open.
 */
export async function terminateChildProcessTree(
  proc: ChildProcess,
  gracefulMs = 600
): Promise<void> {
  if (proc.exitCode !== null) return;

  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(graceTimer);
      clearTimeout(hardTimer);
      resolve();
    };

    proc.once('exit', done);
    proc.once('close', done);

    const forceKillTree = () => {
      if (proc.exitCode !== null) {
        done();
        return;
      }
      if (process.platform === 'win32' && typeof proc.pid === 'number' && proc.pid > 0) {
        const fallbackKill = () => {
          if (proc.exitCode === null) {
            try {
              proc.kill('SIGKILL');
            } catch {
              // ignore
            }
          }
        };
        try {
          const killer = spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore',
          });
          killer.once('exit', () => {
            if (proc.exitCode !== null) done();
            else fallbackKill();
          });
          killer.once('error', fallbackKill);
        } catch {
          fallbackKill();
        }
      } else {
        try {
          proc.kill('SIGTERM');
        } catch {
          // ignore
        }
        setTimeout(() => {
          if (proc.exitCode === null) {
            try {
              proc.kill('SIGKILL');
            } catch {
              // ignore
            }
          }
        }, 400);
      }
    };

    const graceTimer = setTimeout(forceKillTree, gracefulMs);
    const hardTimer = setTimeout(done, gracefulMs + 1800);

    try {
      proc.stdin?.end();
    } catch {
      // ignore
    }
    if (process.platform !== 'win32') {
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
  });
}

/**
 * Handle-free directory existence check (never opens a directory watcher handle on Windows).
 */
export function checkDirectoriesExist(entries: Array<{ id: string; path: string }>): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  for (const { id, path: dirPath } of entries) {
    if (!id || !dirPath) continue;
    try {
      result[id] = fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory();
    } catch {
      result[id] = false;
    }
  }
  return result;
}
