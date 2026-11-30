export type BrowserTarget = 'builtin' | 'chrome-existing' | 'edge-existing';
export const BROWSER_COMPANION_PORT = 18764;

export interface BrowserTabInfo {
  id: string;
  browser: BrowserTarget;
  profile: string;
  title: string;
  url: string;
}

export interface BrowserConnectionInfo {
  id: string;
  browser: 'chrome-existing' | 'edge-existing';
  profile: string;
  online: boolean;
}

export interface BrowserControlState {
  target: BrowserTarget;
  enabled: boolean;
  tabs: BrowserTabInfo[];
  selection?: BrowserTabInfo;
  connections: BrowserConnectionInfo[];
  companionError?: string;
}

export type BrowserAction = 'list' | 'select' | 'navigate' | 'snapshot' | 'click' | 'type' | 'evaluate' | 'screenshot';

export interface BrowserToolInput {
  action: BrowserAction;
  tabId?: string;
  url?: string;
  ref?: string;
  text?: string;
  script?: string;
}

export interface BrowserToolLaunch {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  revoke: () => void;
}

export function safeBrowserUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length > 4096) return null;
  try {
    const url = new URL(value);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return url;
  } catch {
    return null;
  }
  return null;
}
