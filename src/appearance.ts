import type { AppearanceSettings, AppearanceThemePalette, TelemetryDisplayMode } from './types/pi';

export interface ThemePresetDef {
  id: string;
  label: string;
  description: string;
  background: string;
  foreground: string;
  accent: string;
}

export interface FontOptionDef {
  value: NonNullable<AppearanceSettings['font']>;
  label: string;
  description: string;
  family: string;
}

/**
 * Antigravity-inspired light theme lineup, localized in Simplified Chinese
 * and refined for Quiet UI low-chroma backgrounds and AAA text contrast.
 */
export const LIGHT_THEME_PRESETS: ThemePresetDef[] = [
  {
    id: 'default-light',
    label: '默认浅白',
    description: '纯净浅白画布与克制蓝强调，通透利落',
    background: '#FFFFFF',
    foreground: '#1A1D24',
    accent: '#2563EB',
  },
  {
    id: 'legacy-light',
    label: '柔和云灰',
    description: '微灰柔光纸面，有效降低纯白刺眼感',
    background: '#F7F8FA',
    foreground: '#1E2430',
    accent: '#2563EB',
  },
  {
    id: 'catppuccin-light',
    label: '拿铁柔蓝',
    description: '清透冷灰蓝调与柔和靛蓝强调，安静专注',
    background: '#F4F6FA',
    foreground: '#232838',
    accent: '#4F46E5',
  },
  {
    id: 'everforest-light',
    label: '森系晨雾',
    description: '清雅淡雾绿底与静谧松绿强调，久看不累',
    background: '#F6F9F6',
    foreground: '#1E2A24',
    accent: '#15803D',
  },
  {
    id: 'gruvbox-light',
    label: '暖纸琥珀',
    description: '温润米白纸感与克制暖棕强调，适合长文阅读',
    background: '#FAF7F2',
    foreground: '#292420',
    accent: '#B45309',
  },
  {
    id: 'one-light',
    label: '素雅晴空',
    description: '明净瓷白底色与清朗天空蓝，层次分明',
    background: '#F8FAFC',
    foreground: '#1B2230',
    accent: '#0284C7',
  },
  {
    id: 'solarized-light',
    label: '晴沙浅海',
    description: '柔和浅米沙色与深海青蓝，护眼且字迹清晰',
    background: '#FBF8F1',
    foreground: '#24343D',
    accent: '#0E7490',
  },
];

/**
 * Matching dark theme lineup, localized in Simplified Chinese
 * and tuned for calm low-glare luminance and crisp legibility.
 */
export const DARK_THEME_PRESETS: ThemePresetDef[] = [
  {
    id: 'default-dark',
    label: '石墨深灰',
    description: '克制中性石墨深灰，低眩光、文字清晰',
    background: '#18191D',
    foreground: '#ECEEF2',
    accent: '#3B82F6',
  },
  {
    id: 'legacy-dark',
    label: '深空暗蓝',
    description: '沉静深蓝夜色画布，代码层次利落',
    background: '#121826',
    foreground: '#E6ECF5',
    accent: '#60A5FA',
  },
  {
    id: 'catppuccin-dark',
    label: '摩卡夜幕',
    description: '柔和暖靛暗夜底色与清透蓝紫强调',
    background: '#1B1D2B',
    foreground: '#E8ECF8',
    accent: '#818CF8',
  },
  {
    id: 'everforest-dark',
    label: '幽林暗苔',
    description: '低对比深松绿底与温润青绿强调，夜间护眼',
    background: '#1B2220',
    foreground: '#E5EDE8',
    accent: '#34D399',
  },
  {
    id: 'gruvbox-dark',
    label: '暖炭琥珀',
    description: '温润暖炭黑底与柔和琥珀金强调',
    background: '#1E1B18',
    foreground: '#EFECE6',
    accent: '#D97706',
  },
  {
    id: 'one-dark',
    label: '深邃极黑',
    description: '深邃炭黑画布与高清晰度冷白正文',
    background: '#111317',
    foreground: '#F1F3F6',
    accent: '#3B82F6',
  },
  {
    id: 'solarized-dark',
    label: '深海青墨',
    description: '静谧深海青墨底与清亮湖蓝强调',
    background: '#102026',
    foreground: '#E4EFF2',
    accent: '#22A8C4',
  },
];

const LEGACY_LIGHT_PRESET_MAP: Record<string, string> = {
  'codex-light': 'default-light',
  'paper-warm': 'gruvbox-light',
  'slate-cool': 'one-light',
  'mint-quiet': 'everforest-light',
};

const LEGACY_DARK_PRESET_MAP: Record<string, string> = {
  'graphite-dark': 'default-dark',
  'midnight-blue': 'legacy-dark',
  'oled-pure': 'one-dark',
  'warm-charcoal': 'gruvbox-dark',
};

export const FONT_OPTIONS: FontOptionDef[] = [
  {
    value: 'system',
    label: '系统默认',
    description: '跟随系统原生无衬线字体（Inter / 微软雅黑 / 苹方）',
    family: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Microsoft YaHei UI', 'PingFang SC', sans-serif",
  },
  {
    value: 'inter',
    label: 'Inter 现代无衬线',
    description: '清晰均衡的界面与数字排版',
    family: "'Inter', 'Segoe UI', 'PingFang SC', 'Microsoft YaHei UI', sans-serif",
  },
  {
    value: 'serif',
    label: '衬线阅读体',
    description: '适合长文阅读与深度写作',
    family: "'Georgia', 'Noto Serif SC', 'Songti SC', 'SimSun', serif",
  },
  {
    value: 'mono',
    label: '等宽开发体',
    description: '统一等宽字形，适合代码与日志审查',
    family: "'Cascadia Code', 'JetBrains Mono', 'Consolas', 'Microsoft YaHei UI', monospace",
  },
];

export const FONT_SIZE_OPTIONS = [12, 13, 14, 15, 16, 17, 18] as const;

export interface NormalizedAppearance {
  conversationSteps: 'default' | 'verbose';
  telemetryEnabled: boolean;
  telemetryMode: TelemetryDisplayMode;
  theme: 'system' | 'light' | 'dark';
  contrast: 'default' | 'strong';
  font: NonNullable<AppearanceSettings['font']>;
  fontSize: number;
  lightTheme: AppearanceThemePalette;
  darkTheme: AppearanceThemePalette;
  conversationWidth: 'narrow' | 'default' | 'wide' | 'fill';
  screenReaderMode: boolean;
}

export function normalizeHexColor(raw: string | undefined, fallback: string): string {
  const clean = (raw ?? '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `#${clean.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const expanded = clean
      .split('')
      .map((c) => `${c}${c}`)
      .join('');
    return `#${expanded.toUpperCase()}`;
  }
  return fallback.toUpperCase();
}

export function resolveEffectiveTheme(
  theme: AppearanceSettings['theme'] | undefined
): 'light' | 'dark' {
  if (theme === 'dark') return 'dark';
  if (theme === 'light') return 'light';
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

function normalizePalette(
  raw: AppearanceThemePalette | undefined,
  presets: ThemePresetDef[],
  legacyMap: Record<string, string>
): AppearanceThemePalette {
  const fallback = presets[0];
  const rawId = raw?.preset?.trim();
  if (!rawId) {
    return {
      preset: fallback.id,
      background: normalizeHexColor(raw?.background, fallback.background),
      foreground: normalizeHexColor(raw?.foreground, fallback.foreground),
      accent: normalizeHexColor(raw?.accent, fallback.accent),
    };
  }
  if (rawId === 'custom') {
    return {
      preset: 'custom',
      background: normalizeHexColor(raw?.background, fallback.background),
      foreground: normalizeHexColor(raw?.foreground, fallback.foreground),
      accent: normalizeHexColor(raw?.accent, fallback.accent),
    };
  }
  const mappedId = legacyMap[rawId] ?? rawId;
  const matched = presets.find((p) => p.id === mappedId);
  if (matched) {
    return {
      preset: matched.id,
      background: matched.background,
      foreground: matched.foreground,
      accent: matched.accent,
    };
  }
  return {
    preset: fallback.id,
    background: fallback.background,
    foreground: fallback.foreground,
    accent: fallback.accent,
  };
}

export function normalizeAppearance(raw?: AppearanceSettings): NormalizedAppearance {
  const rawFontSize = Number(raw?.fontSize);
  const clampedFontSize = Number.isFinite(rawFontSize)
    ? Math.min(18, Math.max(12, Math.round(rawFontSize)))
    : 14;

  const fontValid = FONT_OPTIONS.some((f) => f.value === raw?.font);

  return {
    conversationSteps: raw?.conversationSteps === 'verbose' ? 'verbose' : 'default',
    telemetryEnabled: raw?.telemetryEnabled !== false,
    telemetryMode: raw?.telemetryMode === 'compact' ? 'compact' : 'bar',
    theme: raw?.theme === 'light' || raw?.theme === 'dark' ? raw.theme : 'system',
    contrast: raw?.contrast === 'strong' ? 'strong' : 'default',
    font: fontValid && raw?.font ? raw.font : 'system',
    fontSize: clampedFontSize,
    lightTheme: normalizePalette(raw?.lightTheme, LIGHT_THEME_PRESETS, LEGACY_LIGHT_PRESET_MAP),
    darkTheme: normalizePalette(raw?.darkTheme, DARK_THEME_PRESETS, LEGACY_DARK_PRESET_MAP),
    conversationWidth:
      raw?.conversationWidth === 'narrow' ||
      raw?.conversationWidth === 'wide' ||
      raw?.conversationWidth === 'fill'
        ? raw.conversationWidth
        : 'default',
    screenReaderMode: Boolean(raw?.screenReaderMode),
  };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = normalizeHexColor(hex, '#FFFFFF').slice(1);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function mixHex(a: string, b: string, weightB: number): string {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  const t = Math.min(1, Math.max(0, weightB));
  const r = Math.round(r1 * (1 - t) + r2 * t);
  const g = Math.round(g1 * (1 - t) + g2 * t);
  const bl = Math.round(b1 * (1 - t) + b2 * t);
  return `#${[r, g, bl].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function rgbaFromHex(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const CHAT_WIDTH_MAP: Record<NormalizedAppearance['conversationWidth'], string> = {
  narrow: '680px',
  default: '780px',
  wide: '980px',
  fill: '100%',
};

export function applyAppearanceToDocument(raw?: AppearanceSettings): void {
  if (typeof document === 'undefined') return;
  const cfg = normalizeAppearance(raw);
  const effectiveMode = resolveEffectiveTheme(cfg.theme);
  const isDark = effectiveMode === 'dark';
  const palette = isDark ? cfg.darkTheme : cfg.lightTheme;
  const strong = cfg.contrast === 'strong';

  const root = document.documentElement;
  root.setAttribute('data-theme', effectiveMode);
  root.setAttribute('data-contrast', cfg.contrast);
  root.setAttribute('data-screen-reader', cfg.screenReaderMode ? 'true' : 'false');

  const fontDef = FONT_OPTIONS.find((f) => f.value === cfg.font) ?? FONT_OPTIONS[0];
  root.style.setProperty('--font-sans', fontDef.family);
  root.style.setProperty('--app-font-size', `${cfg.fontSize}px`);
  root.style.setProperty('--chat-max-width', CHAT_WIDTH_MAP[cfg.conversationWidth]);

  const bgCanvas = palette.background;
  const textPrimary = palette.foreground;
  const accent = palette.accent;
  const isDefaultCodexLight =
    !isDark &&
    !strong &&
    palette.background === '#FFFFFF' &&
    palette.foreground === '#1A1D24' &&
    palette.accent === '#2563EB';

  if (isDefaultCodexLight) {
    root.style.setProperty('--bg-shell', '#f6f7f9');
    root.style.setProperty('--bg-rail', '#f6f7f9');
    root.style.setProperty('--bg-sidebar', '#f6f7f9');
    root.style.setProperty('--bg-canvas', '#ffffff');
    root.style.setProperty('--bg-elevated', '#ffffff');
    root.style.setProperty('--bg-canvas-alpha0', 'rgba(255, 255, 255, 0)');
    root.style.setProperty('--bg-hover', '#eceef2');
    root.style.setProperty('--bg-active', '#e6e8ee');
    root.style.setProperty('--bg-subtle', '#f4f5f7');
    root.style.setProperty('--bg-user-bubble', '#eaf2fe');
    root.style.setProperty('--border-hairline', '#e8eaef');
    root.style.setProperty('--border-card', '#e5e7ec');
    root.style.setProperty('--border-focus', '#b9c7e0');
    root.style.setProperty('--text-primary', '#1a1d24');
    root.style.setProperty('--text-secondary', '#5c6370');
    root.style.setProperty('--text-muted', '#8b92a1');
    root.style.setProperty('--text-faint', '#aeb5c2');
    root.style.setProperty('--accent-blue', '#2563eb');
    root.style.setProperty('--accent-blue-hover', '#1d4ed8');
    root.style.setProperty('--accent-blue-soft', '#eff6ff');
    root.style.setProperty('--shadow-canvas', '0 1px 3px rgba(15, 23, 42, 0.03)');
    root.style.setProperty('--shadow-composer', '0 2px 12px rgba(15, 23, 42, 0.045)');
    root.style.setProperty('--shadow-popover', '0 10px 30px rgba(15, 23, 42, 0.11)');
    return;
  }

  const mixTarget = isDark ? '#FFFFFF' : textPrimary;
  const bgShell = isDark
    ? mixHex(bgCanvas, '#000000', 0.24)
    : mixHex(bgCanvas, mixTarget, 0.04);
  const bgElevated = isDark
    ? mixHex(bgCanvas, '#FFFFFF', 0.05)
    : mixHex(bgCanvas, '#FFFFFF', 0.56);
  const bgSubtle = isDark
    ? mixHex(bgCanvas, '#FFFFFF', 0.06)
    : mixHex(bgCanvas, mixTarget, 0.045);
  const bgHover = isDark
    ? mixHex(bgCanvas, '#FFFFFF', 0.095)
    : mixHex(bgCanvas, mixTarget, 0.072);
  const bgActive = isDark
    ? mixHex(bgCanvas, '#FFFFFF', 0.14)
    : mixHex(bgCanvas, mixTarget, 0.105);
  const bgUserBubble = isDark
    ? mixHex(bgCanvas, accent, 0.22)
    : mixHex(bgCanvas, accent, 0.11);

  const borderHairline = isDark
    ? rgbaFromHex('#FFFFFF', strong ? 0.22 : 0.095)
    : rgbaFromHex(textPrimary, strong ? 0.2 : 0.085);
  const borderCard = isDark
    ? rgbaFromHex('#FFFFFF', strong ? 0.3 : 0.14)
    : rgbaFromHex(textPrimary, strong ? 0.28 : 0.115);
  const borderFocus = rgbaFromHex(accent, 0.5);

  const textSecondary = mixHex(textPrimary, bgCanvas, strong ? 0.16 : 0.28);
  const textMuted = mixHex(textPrimary, bgCanvas, strong ? 0.3 : 0.46);
  const textFaint = mixHex(textPrimary, bgCanvas, strong ? 0.44 : 0.6);
  const accentHover = isDark ? mixHex(accent, '#FFFFFF', 0.12) : mixHex(accent, '#000000', 0.14);
  const accentSoft = rgbaFromHex(accent, isDark ? 0.16 : 0.1);

  root.style.setProperty('--bg-shell', bgShell);
  root.style.setProperty('--bg-rail', bgShell);
  root.style.setProperty('--bg-sidebar', bgShell);
  root.style.setProperty('--bg-canvas', bgCanvas);
  root.style.setProperty('--bg-elevated', bgElevated);
  root.style.setProperty('--bg-canvas-alpha0', rgbaFromHex(bgCanvas, 0));
  root.style.setProperty('--bg-subtle', bgSubtle);
  root.style.setProperty('--bg-hover', bgHover);
  root.style.setProperty('--bg-active', bgActive);
  root.style.setProperty('--bg-user-bubble', bgUserBubble);
  root.style.setProperty('--border-hairline', borderHairline);
  root.style.setProperty('--border-card', borderCard);
  root.style.setProperty('--border-focus', borderFocus);
  root.style.setProperty('--text-primary', textPrimary);
  root.style.setProperty('--text-secondary', textSecondary);
  root.style.setProperty('--text-muted', textMuted);
  root.style.setProperty('--text-faint', textFaint);
  root.style.setProperty('--accent-blue', accent);
  root.style.setProperty('--accent-blue-hover', accentHover);
  root.style.setProperty('--accent-blue-soft', accentSoft);
  root.style.setProperty(
    '--shadow-canvas',
    isDark ? '0 1px 4px rgba(0, 0, 0, 0.32)' : '0 1px 3px rgba(15, 23, 42, 0.035)'
  );
  root.style.setProperty(
    '--shadow-composer',
    isDark ? '0 4px 18px rgba(0, 0, 0, 0.32)' : '0 2px 12px rgba(15, 23, 42, 0.045)'
  );
  root.style.setProperty(
    '--shadow-popover',
    isDark ? '0 14px 36px rgba(0, 0, 0, 0.48)' : '0 10px 30px rgba(15, 23, 42, 0.11)'
  );
}
