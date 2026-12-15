import { execFile } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { modelImportFields } from './model-import';
import { extraPorts, localCatalogs, noKeyPlaceholder as placeholder } from './model-discovery';

const execFileAsync = promisify(execFile);

type Service = typeof localCatalogs[number];
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

async function readCatalog(url: string): Promise<unknown> {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(1500) });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    return null;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 1024 * 1024) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function chatModels(service: Service, catalog: unknown) {
  if (!isRecord(catalog)) return [];
  const ollama = service.port === 11434;
  const rows = ollama ? catalog.models : catalog.data;
  if (!Array.isArray(rows)) return [];
  const seen = new Set<string>();
  return rows.slice(0, 256).flatMap(row => {
    if (!isRecord(row) || (!ollama && row.object !== 'model' && !(row.object == null && catalog.object === 'list'))) return [];
    const id = ollama ? row.name ?? row.model : row.id;
    if (typeof id !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N}_.:+@/-]{0,199}$/u.test(id) ||
        seen.has(id) || row.remote_host || row.remote_model ||
        /(?:^|[._:/-])(?:cloud|embed(?:ding|dings)?|rerank(?:er)?|whisper|tts|clip|bge|nomic-embed)(?:$|[._:/-])/i.test(id)) return [];
    const output = isRecord(row.architecture) ? row.architecture.output_modalities : null;
    if (Array.isArray(output) && !output.includes('text')) return [];
    seen.add(id);
    return [{ id, name: id, input: ['text', 'image'] as Array<'text' | 'image'>, ...modelImportFields(row) }];
  });
}

export async function discoverLocalModels(agentDir: string, read = readCatalog, ports: number[] = []) {
  const services = localCatalogs.concat(extraPorts(ports).map(port => ({
    port, id: 'sigma-local-port-' + port, name: '端口 ' + port, route: '/v1/models',
  })));
  const results = await Promise.all(services.map(async service => {
    const origin = `http://127.0.0.1:${service.port}`;
    try {
      const models = chatModels(service, await read(origin + service.route));
      return { service, baseUrl: origin + '/v1', models };
    } catch { return null; } // Closed ports, authentication and non-model servers are normal.
  }));
  const found = results.reduce((sum, item) => sum + (item?.models.length ?? 0), 0);
  if (!found) return { found, added: 0 };

  // Read after probing so edits made while waiting for servers are included.
  const configuredFile = path.join(agentDir, 'models.json');
  const file = fs.existsSync(configuredFile) ? fs.realpathSync(configuredFile) : configuredFile;
  const previous = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  const doc = previous === null ? {} : JSON.parse(previous.replace(/^\uFEFF/, ''));
  if (!isRecord(doc) || (doc.providers !== undefined && !isRecord(doc.providers))) {
    throw new Error('models.json 格式无效，未修改已有配置');
  }
  const providers = (doc.providers ??= {}) as Record<string, unknown>;
  let added = 0;
  for (const item of results) {
    if (!item?.models.length) continue;
    const { service, baseUrl, models } = item;
    const current = providers[service.id];
    if (current !== undefined) {
      if (!isRecord(current) || current.baseUrl !== baseUrl || current.apiKey !== placeholder ||
          current.api !== 'openai-completions' || !Array.isArray(current.models)) continue;
      const existing = new Set(current.models.map(m => m?.id));
      const extra = models.filter(m => !existing.has(m.id));
      current.models.push(...extra);
      added += extra.length;
    } else {
      const configured = Object.values(providers).some(p => isRecord(p) && typeof p.baseUrl === 'string' &&
        p.baseUrl.replace('://localhost:', '://127.0.0.1:').replace(/\/(?:v1\/?)?$/, '') === baseUrl.slice(0, -3));
      if (configured) continue;
      providers[service.id] = {
        name: `本地 · ${service.name}`, baseUrl, api: 'openai-completions', apiKey: placeholder,
        compat: { supportsStore: false, supportsDeveloperRole: false, maxTokensField: 'max_tokens' },
        models,
      };
      added += models.length;
    }
  }
  if (added) {
    fs.mkdirSync(agentDir, { recursive: true });
    const temp = file + '.' + randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temp, JSON.stringify(doc, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      if ((fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null) !== previous) {
        throw new Error('模型配置已被修改，请重新检测');
      }
      fs.renameSync(temp, file);
    } finally {
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
  }
  return { found, added };
}

export interface LanDiscoveredService {
  host: string;
  port: number;
  serviceName: string;
  baseUrl: string;
  requiresAuth: boolean;
  models: ReturnType<typeof chatModels>;
}

export interface LanDiscoveryResult {
  services: LanDiscoveredService[];
  scannedHosts: number;
  subnets: string[];
}

const VIRTUAL_IFACE_RE =
  /(?:wsl|hyper-v|vethernet|docker|podman|virtualbox|vbox|vmware|loopback|teredo|isatap|hamachi|npcap|bluetooth)/i;
const LAN_FAST_PORTS = new Set([11434, 1234, 8080, 8000]);

export function isPrivateLanIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, , d] = parts;
  if (d === 0 || d === 255) return false;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function parseArpNeighbors(raw: string): string[] {
  const found = new Set<string>();
  const ipRe = /\b(\d{1,3}(?:\.\d{1,3}){3})\b/g;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || /^(?:interface|接口)\s*:/i.test(trimmed)) continue;
    if (/ff[-:]ff[-:]ff[-:]ff[-:]ff[-:]ff/i.test(trimmed)) continue;
    let match: RegExpExecArray | null;
    while ((match = ipRe.exec(trimmed)) !== null) {
      const ip = match[1];
      if (isPrivateLanIpv4(ip)) found.add(ip);
    }
  }
  return [...found];
}

async function readArpTable(): Promise<string> {
  try {
    const { stdout } = await execFileAsync('arp', ['-a'], {
      timeout: 1500,
      windowsHide: true,
      maxBuffer: 512 * 1024,
    });
    return stdout || '';
  } catch {
    return '';
  }
}

function probeTcpPort(host: string, port: number, timeoutMs = 220): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    const socket = net.createConnection({ host, port });
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

async function readLanCatalog(url: string): Promise<{ status: number; data: unknown }> {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(1500) });
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel().catch(() => {});
    return { status: response.status, data: null };
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    return { status: response.status, data: null };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 1024 * 1024) {
      await reader.cancel();
      return { status: 413, data: null };
    }
    chunks.push(value);
  }
  try {
    return { status: response.status, data: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch {
    return { status: response.status, data: null };
  }
}

async function runPool<T>(items: readonly T[], concurrency: number, worker: (item: T) => Promise<void>) {
  let cursor = 0;
  const count = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: count }, async () => {
      for (;;) {
        const idx = cursor++;
        if (idx >= items.length) break;
        await worker(items[idx]);
      }
    })
  );
}

export interface DiscoverLanOptions {
  interfaces?: NodeJS.Dict<os.NetworkInterfaceInfo[]>;
  arpOutput?: string;
  probePort?: (host: string, port: number) => Promise<boolean>;
  readCatalog?: (url: string) => Promise<{ status: number; data: unknown }>;
}

export async function discoverLanModels(
  ports: number[] = [],
  options: DiscoverLanOptions = {}
): Promise<LanDiscoveryResult> {
  const ifaces = options.interfaces ?? os.networkInterfaces();
  const selfIps = new Set<string>();
  const physicalSubnets: string[] = [];
  const fallbackSubnets: string[] = [];

  for (const [name, entries] of Object.entries(ifaces)) {
    for (const entry of entries ?? []) {
      if (entry.internal || entry.family !== 'IPv4' || !isPrivateLanIpv4(entry.address)) continue;
      selfIps.add(entry.address);
      const prefix = entry.address.split('.').slice(0, 3).join('.');
      if (VIRTUAL_IFACE_RE.test(name)) {
        if (!fallbackSubnets.includes(prefix)) fallbackSubnets.push(prefix);
      } else if (!physicalSubnets.includes(prefix)) {
        physicalSubnets.push(prefix);
      }
    }
  }

  const activeSubnets = (physicalSubnets.length > 0 ? physicalSubnets : fallbackSubnets).slice(0, 2);
  const arpRaw = options.arpOutput !== undefined ? options.arpOutput : await readArpTable();
  const arpHosts = parseArpNeighbors(arpRaw).filter((ip) => !selfIps.has(ip));
  const arpSet = new Set(arpHosts);

  const customExtra = extraPorts(ports);
  const allServices: Service[] = localCatalogs.concat(
    customExtra.map((port) => ({
      port,
      id: 'sigma-lan-port-' + port,
      name: '端口 ' + port,
      route: '/v1/models',
    }))
  );
  const fastServices = allServices.filter(
    (svc) => LAN_FAST_PORTS.has(svc.port) || customExtra.includes(svc.port)
  );

  const hosts = new Set<string>(arpHosts);
  const probes: Array<{ host: string; service: Service }> = [];
  for (const host of arpHosts) {
    for (const service of allServices) {
      probes.push({ host, service });
    }
  }
  for (const prefix of activeSubnets) {
    for (let octet = 1; octet <= 254; octet++) {
      const host = `${prefix}.${octet}`;
      if (selfIps.has(host) || arpSet.has(host)) continue;
      hosts.add(host);
      for (const service of fastServices) {
        probes.push({ host, service });
      }
    }
  }

  const probe = options.probePort ?? probeTcpPort;
  const read = options.readCatalog ?? readLanCatalog;
  const openHits: Array<{ host: string; service: Service }> = [];

  await runPool(probes, 96, async (item) => {
    try {
      if (await probe(item.host, item.service.port)) {
        openHits.push(item);
      }
    } catch {
      // ignore unreachable probe
    }
  });

  const discovered: LanDiscoveredService[] = [];
  const seenKeys = new Set<string>();

  await runPool(openHits, 16, async ({ host, service }) => {
    const key = `${host}:${service.port}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    const origin = `http://${host}:${service.port}`;
    try {
      const res = await read(origin + service.route);
      if (res.status === 401 || res.status === 403) {
        discovered.push({
          host,
          port: service.port,
          serviceName: service.name,
          baseUrl: `${origin}/v1`,
          requiresAuth: true,
          models: [],
        });
        return;
      }
      const models = chatModels(service, res.data);
      if (models.length > 0) {
        discovered.push({
          host,
          port: service.port,
          serviceName: service.name,
          baseUrl: `${origin}/v1`,
          requiresAuth: false,
          models,
        });
      }
    } catch {
      // non-model HTTP service on that port
    }
  });

  discovered.sort((a, b) => {
    if (a.requiresAuth !== b.requiresAuth) return a.requiresAuth ? 1 : -1;
    return `${a.host}:${a.port}`.localeCompare(`${b.host}:${b.port}`);
  });

  return {
    services: discovered,
    scannedHosts: hosts.size,
    subnets: activeSubnets.map((p) => `${p}.0/24`),
  };
}
