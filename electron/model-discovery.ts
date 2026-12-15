// Shared by settings and the main process. Only numeric ports may extend loopback discovery.
export const localCatalogs = [
  { port: 11434, name: 'Ollama', id: 'sigma-local-ollama', route: '/api/tags' },
  { port: 1234, name: 'LM Studio', id: 'sigma-local-lmstudio', route: '/v1/models' },
  { port: 8080, name: 'llama.cpp', id: 'sigma-local-llama', route: '/v1/models' },
  { port: 8000, name: 'vLLM', id: 'sigma-local-vllm', route: '/v1/models' },
  { port: 5001, name: 'KoboldCpp', id: 'sigma-local-koboldcpp', route: '/v1/models' },
  { port: 9997, name: 'Xinference', id: 'sigma-local-xinference', route: '/v1/models' },
  { port: 30000, name: 'SGLang', id: 'sigma-local-sglang', route: '/v1/models' },
];
export const noKeyPlaceholder = 'sigma-local-no-key';
const maxExtraPorts = 16;

export function extraPorts(values: unknown): number[] {
  if (!Array.isArray(values)) return [];
  const ports = new Set<number>();
  for (const port of values) {
    if (!Number.isInteger(port) || port < 1 || port > 65535 || localCatalogs.some(s => s.port === port)) continue;
    ports.add(port);
    if (ports.size === maxExtraPorts) break;
  }
  return [...ports];
}

export function parsePorts(input: string) {
  const values = input.split(/[\s,，;；、]+/).filter(Boolean);
  if (values.some(s => !/^\d{1,5}$/.test(s) || +s < 1 || +s > 65535)) {
    throw new Error('请输入 1 到 65535 之间的端口号，多个端口用逗号分隔。');
  }
  const ports = extraPorts(values.map(Number));
  if (values.some(s => !ports.includes(+s) && !localCatalogs.some(c => c.port === +s))) {
    throw new Error(`最多可补充 ${maxExtraPorts} 个端口。`);
  }
  return ports;
}

export function serverBaseUrl(input: string) {
  const raw = input.trim();
  const invalid = new Error('请填写以 http:// 或 https:// 开头的服务地址，去掉账号、密码和查询参数。');
  if (!/^https?:\/\/[^/]/i.test(raw) || /[\s?#\\]/.test(raw)) throw invalid;
  let url: URL;
  try { url = new URL(raw); } catch { throw invalid; }
  if (url.username || url.password) throw invalid;
  const path = url.pathname.replace(/\/+$/, '').replace(/\/(models|chat\/completions)$/, '');
  return url.origin + (path || '/v1');
}
