import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Monitor, Moon, Sun } from 'lucide-react';
import { OptionDropdown, type OptionDropdownItem } from './OptionDropdown';
import type { AppearanceSettings, AppearanceThemePalette } from '../types/pi';
import {
  DARK_THEME_PRESETS,
  FONT_OPTIONS,
  FONT_SIZE_OPTIONS,
  LIGHT_THEME_PRESETS,
  normalizeAppearance,
  normalizeHexColor,
  resolveEffectiveTheme,
} from '../appearance';

interface AppearanceSettingsPanelProps {
  appearance?: AppearanceSettings;
  onSaveAppearance: (next: AppearanceSettings, toastMessage?: string) => Promise<void>;
}

const FONT_DROPDOWN_OPTIONS: Array<OptionDropdownItem<NonNullable<AppearanceSettings['font']>>> =
  FONT_OPTIONS.map((f) => ({
    value: f.value,
    label: f.label,
    description: f.description,
  }));

const FONT_SIZE_DROPDOWN_OPTIONS: Array<OptionDropdownItem<string>> = FONT_SIZE_OPTIONS.map((sz) => ({
  value: String(sz),
  label: `${sz}px`,
}));

interface ColorPillProps {
  ariaLabel: string;
  value: string;
  fallback: string;
  onChange: (hex: string) => void;
}

const ColorPillInput: React.FC<ColorPillProps> = ({ ariaLabel, value, fallback, onChange }) => {
  const [draft, setDraft] = useState(value.replace(/^#/, '').toUpperCase());

  useEffect(() => {
    setDraft(value.replace(/^#/, '').toUpperCase());
  }, [value]);

  const commit = (raw: string) => {
    const normalized = normalizeHexColor(raw, fallback);
    setDraft(normalized.slice(1));
    if (normalized !== value) onChange(normalized);
  };

  return (
    <div className="appearance-color-pill">
      <label className="appearance-color-swatch" title={`选择${ariaLabel}`}>
        <span style={{ background: value }} />
        <input
          type="color"
          aria-label={ariaLabel}
          value={value}
          onChange={(e) => {
            const next = e.target.value.toUpperCase();
            setDraft(next.slice(1));
            onChange(next);
          }}
        />
      </label>
      <span className="appearance-color-hash">#</span>
      <input
        type="text"
        className="appearance-color-hex"
        aria-label={`${ariaLabel} 十六进制色值`}
        maxLength={6}
        value={draft}
        onChange={(e) => {
          const clean = e.target.value.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
          setDraft(clean);
          if (clean.length === 6) onChange(`#${clean}`);
        }}
        onBlur={() => commit(draft)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit(draft);
        }}
      />
    </div>
  );
};

export const AppearanceSettingsPanel: React.FC<AppearanceSettingsPanelProps> = ({
  appearance,
  onSaveAppearance,
}) => {
  const cfg = normalizeAppearance(appearance);
  const effectiveMode = resolveEffectiveTheme(cfg.theme);
  const isDark = effectiveMode === 'dark';
  const presets = isDark ? DARK_THEME_PRESETS : LIGHT_THEME_PRESETS;
  const activePalette = isDark ? cfg.darkTheme : cfg.lightTheme;

  const [codePreviewOpen, setCodePreviewOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(true);

  const presetOptions: Array<OptionDropdownItem<string>> = [
    ...presets.map((p) => ({
      value: p.id,
      label: p.label,
      description: p.description,
      swatch: { background: p.background, accent: p.accent },
    })),
    ...(activePalette.preset === 'custom'
      ? [
          {
            value: 'custom',
            label: '自定义配色',
            description: '当前使用自定义颜色组合',
            swatch: { background: activePalette.background, accent: activePalette.accent },
          },
        ]
      : []),
  ];

  const update = (patch: Partial<AppearanceSettings>, toast?: string) => {
    void onSaveAppearance({ ...cfg, ...patch }, toast);
  };

  const updatePalette = (patch: Partial<AppearanceThemePalette>) => {
    const nextPalette: AppearanceThemePalette = { ...activePalette, ...patch };
    if (isDark) update({ darkTheme: nextPalette });
    else update({ lightTheme: nextPalette });
  };

  const handleSelectPreset = (presetId: string) => {
    const found = presets.find((p) => p.id === presetId);
    if (!found) return;
    updatePalette({
      preset: found.id,
      background: found.background,
      foreground: found.foreground,
      accent: found.accent,
    });
  };

  return (
    <>
      <h1 className="codex-settings-h1">外观</h1>
      <p className="codex-settings-sub">配置应用的视觉主题、字体排版、配色方案与对话布局偏好</p>

      {/* 对话 */}
      <div className="codex-settings-section">
        <div className="codex-settings-section-title">对话</div>
        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">对话步骤</div>
            <div className="codex-setting-desc">选择对话执行过程中展示的运行日志详细程度</div>
          </div>
          <div className="codex-setting-control">
            <div className="appearance-segmented" role="group" aria-label="对话步骤">
              {(
                [
                  { id: 'default', label: '默认' },
                  { id: 'verbose', label: '详细' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={cfg.conversationSteps === opt.id ? 'active' : ''}
                  onClick={() => update({ conversationSteps: opt.id })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">会话统计</div>
            <div className="codex-setting-desc">选择聊天输入区吞吐速度、缓存命中与 Token 用量的展示方式</div>
          </div>
          <div className="codex-setting-control">
            <div className="appearance-segmented" role="group" aria-label="会话统计">
              {(
                [
                  { id: 'off', label: '关闭' },
                  { id: 'compact', label: '仪表' },
                  { id: 'bar', label: '摘要条' },
                ] as const
              ).map((opt) => {
                const active = opt.id === 'off'
                  ? !cfg.telemetryEnabled
                  : cfg.telemetryEnabled && cfg.telemetryMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={active ? 'active' : ''}
                    onClick={() =>
                      opt.id === 'off'
                        ? update({ telemetryEnabled: false })
                        : update({ telemetryEnabled: true, telemetryMode: opt.id })
                    }
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* 外观 */}
      <div className="codex-settings-section">
        <div className="codex-settings-section-title">外观</div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">主题</div>
          </div>
          <div className="codex-setting-control">
            <div className="appearance-segmented icon-only" role="group" aria-label="主题">
              {(
                [
                  { id: 'system', label: '跟随系统', icon: Monitor },
                  { id: 'light', label: '浅色主题', icon: Sun },
                  { id: 'dark', label: '深色主题', icon: Moon },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    title={opt.label}
                    aria-label={opt.label}
                    className={cfg.theme === opt.id ? 'active' : ''}
                    onClick={() => update({ theme: opt.id })}
                  >
                    <Icon size={15} strokeWidth={1.8} />
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">对比度</div>
          </div>
          <div className="codex-setting-control">
            <div className="appearance-segmented" role="group" aria-label="对比度">
              {(
                [
                  { id: 'default', label: '默认' },
                  { id: 'strong', label: '高对比度' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={cfg.contrast === opt.id ? 'active' : ''}
                  onClick={() => update({ contrast: opt.id })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">字体</div>
          </div>
          <div className="codex-setting-control">
            <OptionDropdown
              ariaLabel="字体"
              value={cfg.font}
              options={FONT_DROPDOWN_OPTIONS}
              onChange={(font) => update({ font })}
            />
          </div>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">字号</div>
          </div>
          <div className="codex-setting-control">
            <OptionDropdown
              ariaLabel="字号"
              value={String(cfg.fontSize)}
              options={FONT_SIZE_DROPDOWN_OPTIONS}
              onChange={(val) => update({ fontSize: Number(val) || 14 })}
            />
          </div>
        </div>
      </div>

      {/* 浅色 / 深色主题自定义配色 */}
      <div className="codex-settings-section">
        <div className="codex-settings-section-title">{isDark ? '深色主题' : '浅色主题'}</div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">预设</div>
          </div>
          <div className="codex-setting-control">
            <OptionDropdown
              ariaLabel="主题预设"
              value={activePalette.preset}
              options={presetOptions}
              onChange={handleSelectPreset}
            />
          </div>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">背景色</div>
          </div>
          <div className="codex-setting-control">
            <ColorPillInput
              ariaLabel="背景色"
              value={activePalette.background}
              fallback={presets[0].background}
              onChange={(background) => updatePalette({ preset: 'custom', background })}
            />
          </div>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">前景色</div>
          </div>
          <div className="codex-setting-control">
            <ColorPillInput
              ariaLabel="前景色"
              value={activePalette.foreground}
              fallback={presets[0].foreground}
              onChange={(foreground) => updatePalette({ preset: 'custom', foreground })}
            />
          </div>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">强调色</div>
          </div>
          <div className="codex-setting-control">
            <ColorPillInput
              ariaLabel="强调色"
              value={activePalette.accent}
              fallback={presets[0].accent}
              onChange={(accent) => updatePalette({ preset: 'custom', accent })}
            />
          </div>
        </div>

        <div className="codex-setting-row appearance-preview-row">
          <button
            type="button"
            className="appearance-collapse-trigger"
            onClick={() => setCodePreviewOpen((v) => !v)}
          >
            <span>代码预览</span>
            {codePreviewOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        </div>

        {codePreviewOpen && (
          <div
            className="appearance-code-preview"
            style={{
              background: activePalette.background,
              color: activePalette.foreground,
              borderColor: 'var(--border-card)',
            }}
          >
            <div className="appearance-code-preview-head">
              <span style={{ color: activePalette.accent, fontWeight: 600 }}>Sigma Desk</span>
              <span style={{ opacity: 0.65, fontSize: 11.5 }}>
                {cfg.fontSize}px · {isDark ? '深色' : '浅色'}
              </span>
            </div>
            <pre className="appearance-code-preview-pre">
              <code>
                <span style={{ color: activePalette.accent }}>export async function</span>{' '}
                <span>runTask</span>(name: <span style={{ color: activePalette.accent }}>string</span>) {'{\n'}
                {'  '}console.log(<span style={{ opacity: 0.8 }}>&apos;你好，Sigma Desk&apos;</span>, name);{'\n'}
                {'}'}
              </code>
            </pre>
          </div>
        )}
      </div>

      {/* 高级设置 */}
      <div style={{ marginTop: 18 }}>
        <button
          type="button"
          className="appearance-advanced-toggle"
          onClick={() => setAdvancedOpen((v) => !v)}
        >
          <span>高级设置</span>
          {advancedOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>

        {advancedOpen && (
          <>
            <div className="codex-settings-section" style={{ marginTop: 12 }}>
              <div className="codex-settings-section-title">对话布局</div>
              <div className="codex-setting-row">
                <div className="codex-setting-meta">
                  <div className="codex-setting-title">对话宽度</div>
                  <div className="codex-setting-desc">设置对话面板的最大显示宽度</div>
                </div>
                <div className="codex-setting-control">
                  <div className="appearance-segmented" role="group" aria-label="对话宽度">
                    {(
                      [
                        { id: 'narrow', label: '窄屏' },
                        { id: 'default', label: '默认' },
                        { id: 'wide', label: '宽屏' },
                        { id: 'fill', label: '铺满' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={cfg.conversationWidth === opt.id ? 'active' : ''}
                        onClick={() => update({ conversationWidth: opt.id })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="codex-settings-section">
              <div className="codex-settings-section-title">无障碍</div>
              <div className="codex-setting-row">
                <div className="codex-setting-meta">
                  <div className="codex-setting-title">屏幕阅读器模式</div>
                  <div className="codex-setting-desc">优化界面焦点轮廓、减少动画并增强读屏输出体验</div>
                </div>
                <div className="codex-setting-control">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={cfg.screenReaderMode}
                    aria-label="屏幕阅读器模式"
                    className={`switch ${cfg.screenReaderMode ? 'on' : ''}`}
                    onClick={() => update({ screenReaderMode: !cfg.screenReaderMode })}
                  >
                    <span className="switch-thumb" />
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
};
