import fs from 'node:fs';

// The transcript follows the active branch, not the model's compacted context.
// An explicit null leaf means an empty branch; undefined means an offline read.
export function transcriptFromSessionEntries(entries: any[], leafId?: string | null): any[] {
  if (leafId === null) return [];

  const byId = new Map<string, any>();
  let lastId: string | undefined;
  for (const entry of entries) {
    if (entry?.type === 'session' || typeof entry?.id !== 'string') continue;
    byId.set(entry.id, entry);
    lastId = entry.id;
  }

  let activeEntries = entries;
  if (leafId !== undefined || lastId !== undefined) {
    const chain: any[] = [];
    const visited = new Set<string>();
    let id = leafId ?? lastId;
    while (id !== undefined && byId.has(id) && !visited.has(id)) {
      visited.add(id);
      const entry = byId.get(id);
      chain.push(entry);
      id = typeof entry.parentId === 'string' ? entry.parentId : undefined;
    }
    activeEntries = chain.reverse();
  }

  return activeEntries.flatMap((entry) => {
    if (entry?.type === 'message' && entry.message) return [entry.message];
    if (entry?.type !== 'compaction') return [];
    // Only a UI marker is needed; the CLI still keeps and uses the original summary.
    const timestamp = Date.parse(entry.timestamp);
    return [{ role: 'compactionSummary', timestamp: Number.isFinite(timestamp) ? timestamp : undefined }];
  });
}

export function readSessionTranscript(sessionFile?: string): any[] | null {
  if (!sessionFile) return null;
  try {
    const entries = fs.readFileSync(sessionFile, 'utf-8').split(/\r?\n/).flatMap((line) => {
      if (!line.trim()) return [];
      try { return [JSON.parse(line)]; }
      catch { return []; } // A partial final line must not hide the last valid entry.
    });
    return transcriptFromSessionEntries(entries);
  } catch {
    return null;
  }
}

export async function readPiSessionTranscript(
  getEntries: () => Promise<any>,
  sessionFile?: string,
): Promise<any[] | null> {
  try {
    const result = await getEntries();
    if (Array.isArray(result?.entries) && (typeof result.leafId === 'string' || result.leafId === null)) {
      return transcriptFromSessionEntries(result.entries, result.leafId);
    }
  } catch { /* Older Pi binaries may not support get_entries. */ }
  // Use the original transcript even on older Pi versions, never get_messages.
  const saved = readSessionTranscript(sessionFile);
  return saved?.length ? saved : null;
}
