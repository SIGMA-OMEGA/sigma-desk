import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Circle,
  CirclePause,
  XCircle,
  ChevronDown,
  ChevronRight,
  Copy,
  Terminal,
  AlertCircle,
  Loader2,
  Wrench,
  Sparkles,
  Volume2,
  Square,
  Undo2,
  FileText,
  FileEdit,
  Pencil,
  Search,
  Image as ImageIcon,
  Video as VideoIcon,
  FolderOpen,
  ExternalLink,
  BookOpen,
} from 'lucide-react';
import { MarkdownContent } from './MarkdownContent';
import { ThoughtText } from './ThoughtText';
import { ImageLightbox } from './ImageLightbox';
import { LiveDotsIcon } from './LiveDotsIcon';
import { useImageContextMenu } from './ImageContextMenu';
import { DeliverableFileCard } from './DeliverableFileCard';
import { dragImage, type LightboxImageItem } from '../image-actions';
import {
  extractViewedImageEntries,
  formatCodexDuration,
  formatCodexGroupSummary,
  formatCodexToolItem,
  groupRunLog,
  isImageViewTool,
  mediaGenerationToolKind,
  runningMediaKind,
  type CodexIconKind,
} from '../run-log';
import { nativeSkillInvocation } from '../skill-activity';
import {
  buildChangedFileStatusMap,
  findChangedCodePath,
  rankDeliverableFilesFromMessage,
  type DeliverableFileItem,
} from '../file-deliverables';
import type { GitChangedFile, PiModel, PlanChecklistItem, ToolActivity, UIMessage } from '../types/pi';

interface MessageItemProps {
  message: UIMessage;
  currentModel?: PiModel | null;
  initialChecklist?: readonly PlanChecklistItem[];
  conversationSteps?: 'default' | 'verbose';
  compacting?: boolean;
  compactionLabel?: string;
  onContinueText?: () => void;
  onCopy: (text: string) => void;
  onBranchToNewChat?: (messageTimestamp: number) => void;
  onUndoToMessage?: () => void;
  changedFilesFooter?: React.ReactNode;
  changedFiles?: GitChangedFile[];
  onOpenChangedCode?: (relativePath: string, line?: number) => void;
  projectPath?: string | null;
  skillNames?: string[];
}

const WEEKDAYS_ZH = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

// Session-level cache for local generated images loaded via Electron IPC
const localImageCache = new Map<
  string,
  { dataUrl: string; mimeType: string; filePath: string; fileName: string } | null
>();

function formatCodexTimestamp(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const day = WEEKDAYS_ZH[d.getDay()];
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${day}${hh}:${mm}`;
}

function stripMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' 代码块已略过 ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[#>*_~\-\[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Matches reference screenshots 6 & 7: "用时 15m 56s" / "用时 12s" */
function formatCompactDuration(ms: number): string {
  const totalSec = Math.max(1, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return sec > 0 ? `${min}m ${sec}s` : `${min}m`;
}

function normalizeExtractedImagePath(raw: string): string {
  let cleaned = raw.trim().replace(/^["'`(<]+|[>"'`),;。，！？]+$/g, '');
  if (/^file:\/\//i.test(cleaned)) {
    cleaned = cleaned.replace(/^file:\/+/i, '');
    try {
      cleaned = decodeURIComponent(cleaned);
    } catch {
      // ignore
    }
    if (!/^[A-Za-z]:/.test(cleaned) && cleaned.startsWith('/')) {
      cleaned = cleaned.slice(1);
    }
  }
  return cleaned.replace(/[#?].*$/, '').trim();
}

function imagePathKey(raw: string): string {
  const path = normalizeExtractedImagePath(raw);
  return /^[A-Za-z]:[\\/]/.test(path) ? path.replace(/\\/g, '/').toLowerCase() : path;
}

function extractLocalImagePathsFromMessage(message: UIMessage): string[] {
  const found = new Set<string>();
  const addIfImage = (raw: string, requireGeneratedMediaDir = false) => {
    const p = normalizeExtractedImagePath(raw);
    if (!p) return;
    if (!/\.(png|jpe?g|webp|gif|bmp)$/i.test(p)) return;
    if (!/^[A-Za-z]:[\\/]/.test(p) && !p.startsWith('/')) return;
    if (requireGeneratedMediaDir && !/[\\/]\.sigma-media[\\/]/i.test(p)) return;
    found.add(p);
  };

  const scanGeneratedPaths = (txt?: string, requireGeneratedMediaDir = false) => {
    if (!txt) return;
    const fileUrlRe = /file:\/\/\/[^\s"'<>)]+\.(?:png|jpe?g|webp|gif|bmp)/gi;
    let m: RegExpExecArray | null;
    while ((m = fileUrlRe.exec(txt)) !== null) {
      addIfImage(m[0], requireGeneratedMediaDir);
    }
    const winPathRe = /[A-Za-z]:[\\/][^\n\r"'<>|*?\t]+?\.(?:png|jpe?g|webp|gif|bmp)/gi;
    while ((m = winPathRe.exec(txt)) !== null) {
      addIfImage(m[0], requireGeneratedMediaDir);
    }
  };

  // In assistant prose: ONLY auto-preview explicit Markdown image embeds `![alt](path)`
  // or generated images saved inside `.sigma-media/`. Plain clickable links `[label](photo.jpg)`
  // stay clean inline links (opening Lightbox on click) instead of dumping an unwanted bottom gallery.
  const text = message.text || '';
  if (text) {
    const mdImageEmbedRe = /!\[[^\]]*\]\(([^)\s]+(?:\s[^)]*)?)\)/g;
    let m: RegExpExecArray | null;
    while ((m = mdImageEmbedRe.exec(text)) !== null) {
      addIfImage(m[1], false);
    }
    scanGeneratedPaths(text, true);
  }

  for (const t of message.tools ?? []) {
    // Inspected/viewed images are rendered inline via CodexImageViewGroup ("已查看 N 张图像")
    // rather than duplicated in the bottom generated-image gallery.
    if (isImageViewTool(t)) continue;
    const isGenTool = mediaGenerationToolKind(t) === 'image';
    scanGeneratedPaths(t.output, !isGenTool);
    if (isGenTool) {
      const a = t.args ?? {};
      for (const key of ['path', 'file_path', 'output_path', 'output', 'save_path', 'destination']) {
        if (typeof a[key] === 'string') addIfImage(a[key], false);
      }
    }
  }

  return Array.from(found);
}

function extractLocalVideoPathsFromMessage(message: UIMessage): Array<{ filePath: string; fileName: string }> {
  const seen = new Set<string>();
  const out: Array<{ filePath: string; fileName: string }> = [];
  const addPath = (raw?: string, explicitName?: string) => {
    if (!raw) return;
    const cleaned = normalizeExtractedImagePath(raw);
    if (!cleaned || !/\.(mp4|webm|mov|m4v)$/i.test(cleaned)) return;
    if (!/^[A-Za-z]:[\\/]/.test(cleaned) && !cleaned.startsWith('/')) return;
    const key = imagePathKey(cleaned);
    if (seen.has(key)) return;
    seen.add(key);
    const fileName = explicitName || cleaned.split(/[\\/]/).pop() || 'video.mp4';
    out.push({ filePath: cleaned, fileName });
  };

  for (const v of message.videos ?? []) {
    addPath(v.filePath, v.fileName);
  }
  const scanText = (txt?: string) => {
    if (!txt) return;
    const winPathRe = /[A-Za-z]:[\\/][^\n\r"'<>|*?\t`]+?\.(?:mp4|webm|mov|m4v)/gi;
    let m: RegExpExecArray | null;
    while ((m = winPathRe.exec(txt)) !== null) {
      addPath(m[0]);
    }
    const posixPathRe = /\/[^\n\r"'<>|*?\t`\s]+?\.(?:mp4|webm|mov|m4v)/gi;
    while ((m = posixPathRe.exec(txt)) !== null) {
      addPath(m[0]);
    }
  };
  scanText(message.text);
  for (const t of message.tools ?? []) {
    scanText(t.output);
  }
  return out;
}

function summarizeToolRow(tool: ToolActivity): {
  icon: React.ReactNode;
  label: string;
} {
  const nameLower = (tool.name || '').toLowerCase();
  const a = tool.args ?? {};
  const running = tool.status === 'running';

  const statusIcon = running ? (
    <Loader2 size={13} className="spin" style={{ color: '#2563eb', flexShrink: 0 }} />
  ) : null;

  const shortenPath = (p: string) => {
    const clean = p.replace(/\\/g, '/');
    const parts = clean.split('/');
    return parts[parts.length - 1] || clean;
  };

  const singleLine = (s: string, max = 72) => {
    const one = s.replace(/\s+/g, ' ').trim();
    return one.length > max ? `${one.slice(0, max)}…` : one;
  };

  if (/^(update_steps|update_plan|todo_write|todowrite|write_todos)$/i.test(nameLower)) {
    const rawList = a.steps || a.plan || a.todos || a.entries;
    const count = Array.isArray(rawList) ? rawList.length : 0;
    return {
      icon: statusIcon ?? <CheckCircle2 size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: count > 0 ? `${running ? '正在规划任务步骤' : '已更新任务步骤'}（${count} 项）` : running ? '正在规划任务步骤' : '已更新任务步骤',
    };
  }

  if (nameLower === 'sigma_discover_skills') {
    const q = typeof a.query === 'string' && a.query.trim() ? ` · ${singleLine(a.query, 32)}` : '';
    return {
      icon: statusIcon ?? <Search size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: `${running ? '正在检索技能' : '检索了可用技能'}${q}`,
    };
  }

  if (nameLower === 'sigma_save_skill') {
    const n = typeof a.name === 'string' && a.name.trim() ? ` · ${a.name.trim()}` : '';
    return {
      icon: statusIcon ?? <Sparkles size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: `${running ? '正在保存技能' : '保存了技能'}${n}`,
    };
  }

  if (nameLower === 'sigma_set_skill_scope') {
    const n = typeof a.skillIdOrName === 'string' && a.skillIdOrName.trim() ? ` · ${a.skillIdOrName.trim()}` : '';
    return {
      icon: statusIcon ?? <Sparkles size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: `${running ? '正在配置技能作用域' : '更新了技能作用域'}${n}`,
    };
  }

  if (nameLower === 'sigma_import_skill') {
    return {
      icon: statusIcon ?? <Sparkles size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: running ? '正在导入技能…' : '导入了外部技能',
    };
  }

  if (nameLower === 'sigma_save_rule') {
    const n = typeof a.name === 'string' && a.name.trim() ? ` · ${a.name.trim()}` : '';
    return {
      icon: statusIcon ?? <Sparkles size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: `${running ? '正在保存规则' : '保存了规则'}${n}`,
    };
  }

  if (nameLower === 'sigma_memory_read') {
    return {
      icon: statusIcon ?? <Search size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: running ? '正在检索长期记忆…' : '检索了长期记忆',
    };
  }

  if (nameLower === 'sigma_memory_write') {
    return {
      icon: statusIcon ?? <Sparkles size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: running ? '正在更新长期记忆…' : '更新了长期记忆',
    };
  }

  if (nameLower === 'sigma_session_search') {
    const q = typeof a.query === 'string' && a.query.trim() ? ` · ${singleLine(a.query, 30)}` : '';
    return {
      icon: statusIcon ?? <Search size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: `${running ? '正在检索历史对话' : '检索了历史对话'}${q}`,
    };
  }

  if (nameLower === 'sigma_manage_conversations') {
    return {
      icon: statusIcon ?? <Sparkles size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: running ? '正在管理本地会话…' : '更新了本地会话',
    };
  }

  if (nameLower === 'sigma_save_automation') {
    const n = typeof a.name === 'string' && a.name.trim() ? ` · ${a.name.trim()}` : '';
    return {
      icon: statusIcon ?? <Sparkles size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: `${running ? '正在保存自动化' : '保存了自动化'}${n}`,
    };
  }

  if (
    /^(bash|shell|exec|run_command|command|terminal|powershell|cmd)$/i.test(nameLower) ||
    typeof a.command === 'string' ||
    typeof a.CommandLine === 'string'
  ) {
    const cmd = String(a.command || a.CommandLine || '').trim();
    const verb = running
      ? '正在运行命令'
      : cmd ? `已运行 ${singleLine(cmd, 66)}` : '运行了命令';
    return {
      icon: statusIcon ?? <Terminal size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: verb,
    };
  }

  if (/^(read|read_file|view_file|cat)$/i.test(nameLower)) {
    const fp = String(a.path || a.file_path || a.Path || '');
    return {
      icon: statusIcon ?? <FileText size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: fp
        ? `${running ? '正在读取' : '读取了'} ${shortenPath(fp)}`
        : running
          ? '正在读取文件'
          : '读取了文件',
    };
  }

  if (/^(write|write_file|edit|edit_file|replace|patch|apply_patch)$/i.test(nameLower)) {
    const fp = String(a.path || a.file_path || a.Path || '');
    return {
      icon: statusIcon ?? <FileEdit size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: fp
        ? `${running ? '正在编辑' : '编辑了'} ${shortenPath(fp)}`
        : running
          ? '正在写入文件'
          : '编辑了文件',
    };
  }

  if (/^(grep|search|find|glob|search_web|web_search|ls|list)$/i.test(nameLower)) {
    const q = String(a.pattern || a.query || a.path || '');
    return {
      icon: statusIcon ?? <Search size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: q
        ? `${running ? '正在搜索' : '搜索了'} ${singleLine(q, 54)}`
        : running
          ? '正在检索'
          : '执行了检索',
    };
  }

  const mediaKind = mediaGenerationToolKind(tool);
  if (mediaKind === 'video') {
    return {
      icon: statusIcon ?? <VideoIcon size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: running ? '正在生成视频…' : '生成了视频',
    };
  }

  if (mediaKind === 'image') {
    return {
      icon: statusIcon ?? <ImageIcon size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: running ? '正在生成图片…' : '生成了图片',
    };
  }

  const preview =
    typeof a.path === 'string'
      ? shortenPath(a.path)
      : typeof a.file_path === 'string'
        ? shortenPath(a.file_path)
        : typeof a.prompt === 'string'
          ? singleLine(a.prompt, 48)
          : '';
  return {
    icon: statusIcon ?? <Wrench size={13} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
    label: preview
      ? `${running ? '正在调用' : '调用了'} ${tool.name} · ${preview}`
      : `${running ? '正在调用' : '调用了'} ${tool.name}`,
  };
}

/** Compact borderless inline tool row matching Reference Image 6 */
const CompactToolRow: React.FC<{ tool: ToolActivity }> = ({ tool }) => {
  const [expanded, setExpanded] = useState(false);
  const { icon, label } = summarizeToolRow(tool);
  const hasDetails =
    (tool.args && Object.keys(tool.args).length > 0) || Boolean(tool.output?.trim());

  return (
    <div className="steps-tool-item">
      <button
        type="button"
        className="steps-tool-row"
        onClick={() => setExpanded((v) => !v)}
        disabled={!hasDetails}
        aria-expanded={hasDetails ? expanded : undefined}
        style={{ cursor: hasDetails ? 'pointer' : 'default' }}
        title={hasDetails ? '点击展开/收起工具调用详情' : undefined}
      >
        {icon}
        <span className="steps-tool-row-text">{label}</span>
        {tool.durationMs != null && tool.durationMs > 0 && (
          <span className="steps-tool-row-dur">
            {tool.durationMs >= 1000
              ? `${(tool.durationMs / 1000).toFixed(1)}s`
              : `${tool.durationMs}ms`}
          </span>
        )}
        {hasDetails && (expanded ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />)}
      </button>

      {expanded && hasDetails && (
        <div className="steps-tool-detail">
          {tool.args && Object.keys(tool.args).length > 0 && (
            <div style={{ color: '#64748b', marginBottom: tool.output ? 6 : 0 }}>
              {JSON.stringify(tool.args, null, 2)}
            </div>
          )}
          {tool.output && (
            <div
              style={
                tool.args && Object.keys(tool.args).length > 0
                  ? { borderTop: '1px dashed #e2e8f0', paddingTop: 6 }
                  : undefined
              }
            >
              {tool.output.length > 3500
                ? `${tool.output.slice(0, 3500)}\n…(已截断)`
                : tool.output}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const UI_META_TOOL_RE = /^(update_steps|update_focus|update_plan|todo_write|todowrite|write_todos)$/i;
const CODEMODE_WRAPPER_RE = /^code_?mode$/i;

function isUiMetaTool(tool: ToolActivity): boolean {
  return UI_META_TOOL_RE.test(String(tool.name || '').trim());
}

function isCodemodeWrapperTool(tool: ToolActivity): boolean {
  return CODEMODE_WRAPPER_RE.test(String(tool.name || '').trim());
}

const StepsActiveDotsIcon: React.FC = () => (
  <LiveDotsIcon size={15} className="steps-active-dots" />
);

const CodexTerminalGlyph: React.FC<{ size: number; running: boolean }> = ({ size, running }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true"
    className={running ? 'codex-act-icon terminal-running' : 'codex-act-icon'}>
    <rect x="1.5" y="1.75" width="13" height="12.5" rx="2.8" stroke="currentColor" strokeWidth="1.25" />
    <path className="terminal-prompt" d="M4.75 6.2L7.1 8.15L4.75 10.1" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    <path className="terminal-cursor" d="M8.55 10.1H11.25" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
);

const CodexCompactionGlyph: React.FC<{ size?: number }> = ({ size = 14.5 }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true" className="codex-act-icon">
    <path d="M3.2 5.4V11.8C3.2 13.1 4.2 14.1 5.5 14.1H7.6" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    <circle cx="3.2" cy="4.2" r="1.2" fill="currentColor" />
    <path d="M14.8 12.6V6.2C14.8 4.9 13.8 3.9 12.5 3.9H10.4" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    <circle cx="14.8" cy="13.8" r="1.2" fill="currentColor" />
    <path d="M6.8 7.1H11.2M6.8 9.2H11.2M6.8 11.3H9.6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
);

const CodexImageGalleryGlyph: React.FC<{ size?: number }> = ({ size = 14.5 }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true" className="codex-act-icon">
    <rect x="2" y="4.2" width="10.2" height="9.2" rx="2" stroke="currentColor" strokeWidth="1.3" />
    <circle cx="5.2" cy="7.4" r="1.05" fill="currentColor" />
    <path d="M2.6 11.9L5.5 9.1L7.8 11.1L9.6 9.5L11.7 11.8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M5.6 4.2V3.5C5.6 2.55 6.35 1.8 7.3 1.8H14.2C15.15 1.8 15.9 2.55 15.9 3.5V9.9C15.9 10.85 15.15 11.6 14.2 11.6H12.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
);

const CodexActivityIcon: React.FC<{ kind: CodexIconKind; size?: number; running: boolean }> = ({ kind, size = 14, running }) => {
  switch (kind) {
    case 'terminal':
      return <CodexTerminalGlyph size={size} running={running} />;
    case 'image':
      return <CodexImageGalleryGlyph size={size + 0.5} />;
    case 'edit':
      return <Pencil size={size - 0.5} strokeWidth={1.7} className="codex-act-icon" aria-hidden="true" />;
    case 'search':
      return <Search size={size - 0.5} strokeWidth={1.7} className="codex-act-icon" aria-hidden="true" />;
    case 'file':
      return <FileText size={size - 0.5} strokeWidth={1.7} className="codex-act-icon" aria-hidden="true" />;
    default:
      return <Wrench size={size - 0.5} strokeWidth={1.7} className="codex-act-icon" aria-hidden="true" />;
  }
};

const CodexToolItemRow: React.FC<{ tool: ToolActivity; live: boolean }> = ({ tool, live }) => {
  const [expanded, setExpanded] = useState(false);
  const display = formatCodexToolItem(tool);
  const hasDetails = Boolean(
    (tool.args && Object.keys(tool.args).length > 0) ||
      (tool.output && tool.output.trim().length > 0)
  );

  return (
    <div className="steps-tool-item">
      <button
        type="button"
        className="codex-rail-row"
        onClick={() => hasDetails && setExpanded((v) => !v)}
        disabled={!hasDetails}
        aria-expanded={hasDetails ? expanded : undefined}
        style={{ cursor: hasDetails ? 'pointer' : 'default' }}
      >
        <CodexActivityIcon kind={display.iconKind} size={13.5} running={live && display.isRunning} />
        <span className={`codex-rail-text${live && display.isRunning ? ' codex-shimmer-text' : ''}`}>
          {display.prefix && <span className="codex-rail-prefix">{display.prefix} </span>}
          {display.fileName ? (
            <span className="codex-item-filename">{display.fileName}</span>
          ) : (
            display.text
          )}
          {display.added != null && (
            <span className="codex-diff-add">+{display.added}</span>
          )}
          {display.removed != null && (
            <span className="codex-diff-del">-{display.removed}</span>
          )}
        </span>
      </button>

      {expanded && hasDetails && (
        <div className="steps-tool-detail">
          {tool.args && Object.keys(tool.args).length > 0 && (
            <div style={{ color: 'var(--text-secondary)', marginBottom: tool.output ? 6 : 0 }}>
              {JSON.stringify(tool.args, null, 2)}
            </div>
          )}
          {tool.output && (
            <div
              style={
                tool.args && Object.keys(tool.args).length > 0
                  ? { borderTop: '1px dashed var(--border-card)', paddingTop: 6 }
                  : undefined
              }
            >
              {tool.output.length > 3500
                ? `${tool.output.slice(0, 3500)}\n…(已截断)`
                : tool.output}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

function resolveViewedImagePath(rawPath: string, projectPath?: string | null): string {
  const cleaned = normalizeExtractedImagePath(rawPath);
  if (!cleaned) return '';
  if (/^[A-Za-z]:[\\/]/.test(cleaned) || cleaned.startsWith('/')) return cleaned;
  if (projectPath) {
    const isWin = /^[A-Za-z]:[\\/]/.test(projectPath) || projectPath.includes('\\');
    const sep = isWin ? '\\' : '/';
    const base = projectPath.replace(/[\\/]+$/, '');
    const rel = cleaned.replace(/^\.[\\/]/, '').replace(/[\\/]+/g, sep);
    return `${base}${sep}${rel}`;
  }
  return cleaned;
}

/** Codex-style "已查看 N 张图像" expandable horizontal thumbnail strip (Images 5–11) */
const CodexImageViewGroup: React.FC<{
  tools: ToolActivity[];
  autoOpen: boolean;
  projectPath?: string | null;
  onOpenLightbox: (images: LightboxImageItem[], initialIndex: number) => void;
}> = ({ tools, autoOpen, projectPath, onOpenLightbox }) => {
  const openImageMenu = useImageContextMenu();
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const entries = useMemo(() => extractViewedImageEntries(tools), [tools]);
  const isRunning = tools.some((t) => t.status === 'running');
  const [resolvedMap, setResolvedMap] = useState<
    Record<string, { dataUrl: string; mimeType: string; filePath: string; fileName: string }>
  >({});

  useEffect(() => {
    let cancelled = false;
    const missing = entries.filter((e) => !e.dataUrl && e.filePath);
    if (missing.length === 0) return;

    (async () => {
      const updates: Record<string, { dataUrl: string; mimeType: string; filePath: string; fileName: string }> = {};
      for (const entry of missing) {
        const fullPath = resolveViewedImagePath(entry.filePath!, projectPath);
        if (!fullPath) continue;
        if (localImageCache.has(fullPath)) {
          const cached = localImageCache.get(fullPath);
          if (cached) updates[entry.key] = cached;
          continue;
        }
        try {
          const res = await window.piDesktop?.readLocalImage?.(fullPath);
          if (res?.ok && res.dataUrl && res.filePath) {
            const item = {
              dataUrl: res.dataUrl,
              mimeType: res.mimeType || 'image/png',
              filePath: res.filePath,
              fileName: res.fileName || entry.fileName,
            };
            localImageCache.set(fullPath, item);
            updates[entry.key] = item;
          } else {
            localImageCache.set(fullPath, null);
          }
        } catch {
          localImageCache.set(fullPath, null);
        }
      }
      if (!cancelled && Object.keys(updates).length > 0) {
        setResolvedMap((prev) => ({ ...prev, ...updates }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [entries, projectPath]);

  const lightboxItems = useMemo<LightboxImageItem[]>(() => {
    const out: LightboxImageItem[] = [];
    for (const entry of entries) {
      if (entry.dataUrl) {
        out.push({
          src: entry.dataUrl,
          mimeType: entry.mimeType || 'image/png',
          alt: entry.fileName,
          filePath: entry.filePath ? resolveViewedImagePath(entry.filePath, projectPath) : undefined,
        });
      } else {
        const resolved = resolvedMap[entry.key];
        if (resolved) {
          out.push({
            src: resolved.dataUrl,
            mimeType: resolved.mimeType,
            alt: resolved.fileName,
            filePath: resolved.filePath,
          });
        }
      }
    }
    return out;
  }, [entries, resolvedMap, projectPath]);

  const expanded = userExpanded ?? autoOpen;
  const count = entries.length || tools.length;
  const label = isRunning ? '正在查看图像'
    : tools.every((tool) => tool.status === 'error') ? '查看图像失败'
      : `已查看 ${count} 张图像`;
  const hasPreviewable = lightboxItems.length > 0;

  return (
    <div className={`codex-image-views-group${expanded ? ' is-open' : ''}`}>
      <button
        type="button"
        className="codex-image-views-summary"
        onClick={() => hasPreviewable && setUserExpanded(!expanded)}
        disabled={!hasPreviewable}
        aria-expanded={hasPreviewable ? expanded : undefined}
        style={{ cursor: hasPreviewable ? 'pointer' : 'default' }}
      >
        <CodexImageGalleryGlyph size={14.5} />
        <span className={`steps-operation-label${isRunning ? ' codex-shimmer-text' : ''}`}>
          {label}
        </span>
        {hasPreviewable &&
          (expanded ? (
            <ChevronDown size={13.5} className="codex-image-views-chevron is-open" aria-hidden="true" />
          ) : (
            <ChevronRight size={13.5} className="codex-image-views-chevron" aria-hidden="true" />
          ))}
      </button>

      {expanded && hasPreviewable && (
        <div className="codex-image-views-rail">
          <div className="codex-image-views-strip" role="list" aria-label={label}>
            {lightboxItems.map((img, idx) => (
              <button
                key={`${img.filePath || img.alt || idx}_${idx}`}
                type="button"
                className="codex-image-view-thumb"
                title={img.filePath || img.alt || '点击查看大图'}
                onClick={() => onOpenLightbox(lightboxItems, idx)}
                onContextMenu={(event) => openImageMenu?.(event, img)}
              >
                <img
                  src={img.src}
                  alt={img.alt || `已查看图像 ${idx + 1}`}
                  draggable
                  onDragStart={(event) => dragImage(event, img)}
                />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

function RunOperationGroup({
  tools,
  live,
  defaultOpen = false,
  isCurrent = false,
}: {
  tools: ToolActivity[];
  live: boolean;
  defaultOpen?: boolean;
  isCurrent?: boolean;
}) {
  const summary = formatCodexGroupSummary(tools);
  const [lastActive, setLastActive] = useState<typeof summary | null>(null);
  const { iconKind, isRunning, text } = summary;
  useEffect(() => {
    if (!isCurrent) return;
    if (isRunning) {
      setLastActive({ iconKind, isRunning, text });
      return;
    }
    const timer = window.setTimeout(() => setLastActive(null), 450);
    return () => window.clearTimeout(timer);
  }, [iconKind, isCurrent, isRunning, text]);
  const display = isCurrent && !isRunning && lastActive ? lastActive : summary;

  return (
    <details className="steps-operation-group" open={defaultOpen || undefined}>
      <summary className="steps-operation-summary">
        <CodexActivityIcon kind={display.iconKind} size={15} running={live && isRunning} />
        <span
          className={`steps-operation-label${live && isRunning ? ' codex-shimmer-text' : ''}`}
          title={display.text}
        >
          {display.text}
        </span>
        <ChevronRight size={13.5} strokeWidth={1.75} className="steps-operation-chevron" aria-hidden="true" />
      </summary>
      <div className="steps-operation-items">
        {tools.map((tool) => (
          <CodexToolItemRow key={tool.id} tool={tool} live={live} />
        ))}
      </div>
    </details>
  );
}

function isLocalModel(model?: PiModel | null) {
  if (!model?.baseUrl) return model?.provider?.startsWith('sigma-local-') ?? false;
  try {
    const { hostname } = new URL(model.baseUrl);
    return hostname === 'localhost' || hostname === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(hostname);
  } catch {
    return false;
  }
}

export function LiveThinkingStatus({ startedAt, delayMs = 320, waitingFor }: {
  startedAt?: number;
  delayMs?: number;
  waitingFor?: PiModel | null;
}) {
  const [visible, setVisible] = useState(() => startedAt != null && Date.now() - startedAt >= delayMs);
  useEffect(() => {
    const elapsed = startedAt == null ? 0 : Date.now() - startedAt;
    const timer = window.setTimeout(() => setVisible(true), Math.max(0, delayMs - elapsed));
    return () => window.clearTimeout(timer);
  }, [startedAt, delayMs]);
  return visible ? (
    <div className="codex-live-thinking-row" role="status">
      <span className="codex-shimmer-text">{isLocalModel(waitingFor) ? '等待模型响应' : '正在思考'}</span>
    </div>
  ) : null;
}

function RunThought({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const collapsible = text.includes('\n') || text.length > 100;
  return (
    <div className="steps-thought-entry">
      <div className={`steps-thought-block${collapsible && !expanded ? ' is-preview' : ''}`}>
        <ThoughtText text={text} />
      </div>
      {collapsible && (
        <button type="button" className="steps-thought-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起' : '展开思考'}
        </button>
      )}
    </div>
  );
}

/** Animated dotted-grid media generation progress placeholder (Antigravity-style live dot matrix) */
const ImageGeneratingPlaceholder: React.FC<{
  kind?: 'image' | 'video';
  externalPercent?: number;
  statusText?: string;
}> = ({ kind = 'image', externalPercent, statusText }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const progressLabel = typeof externalPercent === 'number' && Number.isFinite(externalPercent)
    ? `${Math.max(0, Math.min(100, Math.round(externalPercent)))}%`
    : '生成中';

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 232;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const spacing = 10.5;
    const pad = 11;
    const cols = Math.floor((size - pad * 2) / spacing) + 1;
    const rows = Math.floor((size - pad * 2) / spacing) + 1;
    const offsetX = (size - (cols - 1) * spacing) / 2;
    const offsetY = (size - (rows - 1) * spacing) / 2;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    const startTs = performance.now();

    const renderFrame = (now: number) => {
      const t = reducedMotion ? 1.2 : (now - startTs) / 1000;
      ctx.clearRect(0, 0, size, size);

      // Two gently orbiting luminous wave centers for organic Antigravity-like dot motion
      const c1x = size * (0.52 + 0.23 * Math.cos(t * 0.85));
      const c1y = size * (0.52 + 0.21 * Math.sin(t * 0.7));
      const c2x = size * (0.48 + 0.25 * Math.sin(t * 0.62 + 1.4));
      const c2y = size * (0.56 + 0.22 * Math.cos(t * 0.78 + 0.8));

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const bx = offsetX + c * spacing;
          const by = offsetY + r * spacing;

          // Soft vignette mask (brighter in center/lower-right, airy fade near top-left & edges)
          const nx = (bx - size * 0.54) / (size * 0.52);
          const ny = (by - size * 0.55) / (size * 0.52);
          const distCenter = Math.sqrt(nx * nx + ny * ny);
          const vignette = Math.max(0.06, Math.min(1, 1.18 - distCenter * 0.86));

          // Multi-wave interference + travelling radial ripples
          const d1 = Math.hypot(bx - c1x, by - c1y);
          const d2 = Math.hypot(bx - c2x, by - c2y);
          const blob1 = Math.exp(-(d1 * d1) / (2 * 64 * 64));
          const blob2 = Math.exp(-(d2 * d2) / (2 * 56 * 56));
          const ripple = 0.5 + 0.5 * Math.sin(d1 * 0.085 - t * 3.1 + (c + r) * 0.14);
          const shimmer = 0.5 + 0.5 * Math.sin(t * 2.2 + c * 0.52 - r * 0.38);

          const energy = Math.min(1, blob1 * 0.85 + blob2 * 0.65 + ripple * 0.34 + shimmer * 0.2);

          // Subtle harmonic drift so dots gently breathe and swim in formation
          const driftX = reducedMotion ? 0 : Math.sin(t * 1.9 + r * 0.45 + c * 0.25) * (0.55 + energy * 0.85);
          const driftY = reducedMotion ? 0 : Math.cos(t * 1.7 + c * 0.45 - r * 0.25) * (0.55 + energy * 0.85);

          const radius = (0.72 + energy * 1.18) * (0.62 + 0.38 * vignette);
          const alpha = Math.min(0.88, (0.14 + energy * 0.62) * vignette);

          // Blend from cool slate toward soft Antigravity blue on wave crests
          const blueMix = Math.max(0, (energy - 0.58) / 0.42);
          const red = Math.round(148 - blueMix * 88);
          const green = Math.round(163 - blueMix * 33);
          const blue = Math.round(184 + blueMix * 56);

          ctx.fillStyle = `rgba(${red}, ${green}, ${blue}, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(bx + driftX, by + driftY, radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: 'fit-content' }}>
      <div
        className="msg-image-gen-placeholder"
        aria-label={kind === 'video' ? '正在生成视频' : '正在生成图片'}
      >
        <canvas ref={canvasRef} className="msg-image-gen-canvas" aria-hidden="true" />
        <div className="msg-image-gen-badge">{progressLabel}</div>
      </div>
      {statusText && (
        <div style={{ fontSize: 12, color: '#6b7280', display: 'flex', alignItems: 'center', gap: 5 }}>
          {kind === 'video' ? <VideoIcon size={12.5} color="#7c3aed" /> : <ImageIcon size={12.5} color="#2563eb" />}
          <span>{statusText}</span>
        </div>
      )}
    </div>
  );
};

/** Antigravity-style live task checklist ring + rounded card matching Reference Image 1 */
const StepsProgressRing: React.FC<{ done: number; total: number; spinning?: boolean }> = ({
  done,
  total,
  spinning,
}) => {
  const r = 5.5;
  const c = 2 * Math.PI * r;
  const pct = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  const offset = c * (1 - pct);
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      className={spinning ? 'steps-ring-spin' : undefined}
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r={r} fill="none" stroke="#d5dbe5" strokeWidth="1.7" />
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        stroke="#1e293b"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={spinning && done === 0 ? c * 0.72 : offset}
        transform="rotate(-90 8 8)"
      />
    </svg>
  );
};

function useRunDisclosure(expandByDefault: boolean) {
  const [override, setOverride] = useState<{ phase: boolean; expanded: boolean }>();
  useEffect(() => setOverride(undefined), [expandByDefault]);
  const expanded = override?.phase === expandByDefault ? override.expanded : expandByDefault;
  return [expanded, () => setOverride({ phase: expandByDefault, expanded: !expanded })] as const;
}

export function CompactionNotice({ pending = false, label }: { pending?: boolean; label?: string }) {
  return (
    <div className={`chat-compaction-notice${pending ? ' is-pending' : ''}`} role="status">
      <CodexCompactionGlyph size={14.5} />
      <span className={pending ? 'codex-shimmer-text' : undefined}>
        {pending ? label || '正在压缩上下文 · 可能需要几分钟' : '上下文已自动压缩'}
      </span>
    </div>
  );
}

export function RunChecklist({
  items,
  isStreaming,
  following,
  preview,
}: {
  items: readonly PlanChecklistItem[];
  isStreaming: boolean;
  following?: boolean;
  preview?: boolean;
}) {
  return (
    <div className={`steps-checklist-card${following ? ' is-following' : ''}`}>
      {preview && <div className="steps-checklist-status">预计步骤</div>}
      {items.map((item, idx) => {
        const status = item.status === 'in_progress' && !isStreaming ? 'interrupted' : item.status;
        return (
          <div key={`${idx}-${item.title}`} className={`steps-checklist-row is-${status}`}>
            {status === 'done' ? (
              <CheckCircle2 size={15} strokeWidth={1.75} className="steps-checklist-ico done" />
            ) : status === 'in_progress' ? (
              <StepsActiveDotsIcon />
            ) : status === 'interrupted' ? (
              <CirclePause size={15} strokeWidth={1.75} className="steps-checklist-ico" aria-hidden="true" />
            ) : status === 'failed' ? (
              <XCircle size={15} strokeWidth={1.75} className="steps-checklist-ico failed" />
            ) : (
              <Circle size={15} strokeWidth={1.6} className="steps-checklist-ico pending" />
            )}
            <span className="steps-checklist-title">{item.title}</span>
            {status === 'interrupted' && <span className="steps-checklist-status">未完成</span>}
          </div>
        );
      })}
    </div>
  );
}

export const MessageItem: React.FC<MessageItemProps> = ({
  message,
  currentModel,
  initialChecklist,
  conversationSteps = 'default',
  compacting = false,
  compactionLabel,
  onContinueText,
  onCopy,
  onBranchToNewChat,
  onUndoToMessage,
  changedFilesFooter,
  changedFiles,
  onOpenChangedCode,
  projectPath,
  skillNames = [],
}) => {
  const openImageMenu = useImageContextMenu();
  const isStreaming = Boolean(message.isStreaming);
  const checklistPreview = isStreaming && !message.planSteps?.length ? initialChecklist : undefined;
  const hasWorkStarted = checklistPreview && message.tools?.some(
    (tool) => !isUiMetaTool(tool) && tool.name !== 'sigma_ask_user'
  );
  const checklistItems = checklistPreview
    ? hasWorkStarted
      ? checklistPreview.map((item, index) => index === 0 ? { ...item, status: 'in_progress' as const } : item)
      : checklistPreview
    : message.planSteps ?? [];
  const hasSteps = Boolean(
    message.thinking?.trim() ||
      message.tools?.length ||
      message.steps?.length
  );
  const lacksFinalAnswer =
    message.role === 'assistant' && !isStreaming && !message.text?.trim() && hasSteps;
  const [stepsExpanded, toggleSteps] = useRunDisclosure(
    conversationSteps === 'verbose' || lacksFinalAnswer
  );
  const [checklistExpanded, toggleChecklist] = useRunDisclosure(isStreaming);
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [previewImgIndex, setPreviewImgIndex] = useState<number | null>(null);
  const [selectedGallerySrc, setSelectedGallerySrc] = useState<string | null>(null);
  const [adhocLightbox, setAdhocLightbox] = useState<{
    images: LightboxImageItem[];
    initialIndex: number;
  } | null>(null);
  const [resolvedLocalImgs, setResolvedLocalImgs] = useState<
    Array<{ dataUrl: string; mimeType: string; filePath: string; fileName: string }>
  >([]);
  const [verifiedDeliverables, setVerifiedDeliverables] = useState<DeliverableFileItem[]>([]);
  const [liveMs, setLiveMs] = useState<number>(message.durationMs ?? 0);

  const changedFileStatusMap = useMemo(
    () => buildChangedFileStatusMap(changedFiles, projectPath),
    [changedFiles, projectPath]
  );
  const openChangedCode = onOpenChangedCode && changedFiles?.length
    ? (filePath: string, line?: number) => {
        const relativePath = findChangedCodePath(filePath, changedFiles, projectPath);
        if (!relativePath) return false;
        onOpenChangedCode(relativePath, line);
        return true;
      }
    : undefined;

  const candidateDeliverables = useMemo(() => {
    if (message.role !== 'assistant' || isStreaming) return [];
    return rankDeliverableFilesFromMessage(message, changedFiles, projectPath);
  }, [message.role, isStreaming, message.text, message.tools, changedFiles, projectPath]);

  useEffect(() => {
    if (candidateDeliverables.length === 0) {
      setVerifiedDeliverables([]);
      return;
    }
    let cancelled = false;
    const paths = candidateDeliverables.map((d) => d.filePath);
    if (!window.piDesktop?.checkFilesExist) {
      setVerifiedDeliverables(candidateDeliverables.slice(0, 1));
      return;
    }
    void window.piDesktop
      .checkFilesExist(paths)
      .then((existMap: Record<string, boolean>) => {
        if (cancelled) return;
        const primary = candidateDeliverables.find((item) => Boolean(existMap?.[item.filePath]));
        setVerifiedDeliverables(primary ? [primary] : []);
      })
      .catch(() => {
        if (!cancelled) setVerifiedDeliverables(candidateDeliverables.slice(0, 1));
      });
    return () => {
      cancelled = true;
    };
  }, [candidateDeliverables]);

  const detectedImagePaths = useMemo(() => {
    if (message.role !== 'assistant') return [];
    return extractLocalImagePathsFromMessage(message);
  }, [message.role, message.text, message.tools]);

  useEffect(() => {
    if (message.role !== 'assistant' || detectedImagePaths.length === 0) {
      setResolvedLocalImgs([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const list: Array<{ dataUrl: string; mimeType: string; filePath: string; fileName: string }> =
        [];
      for (const p of detectedImagePaths) {
        if (localImageCache.has(p)) {
          const cached = localImageCache.get(p);
          if (cached) list.push(cached);
          continue;
        }
        try {
          const res = await window.piDesktop?.readLocalImage?.(p);
          if (res?.ok && res.dataUrl && res.filePath) {
            const entry = {
              dataUrl: res.dataUrl,
              mimeType: res.mimeType || 'image/png',
              filePath: res.filePath,
              fileName: res.fileName || p.split(/[\\/]/).pop() || 'image.png',
            };
            localImageCache.set(p, entry);
            list.push(entry);
          } else {
            localImageCache.set(p, null);
          }
        } catch {
          localImageCache.set(p, null);
        }
      }
      if (!cancelled) setResolvedLocalImgs(list);
    })();
    return () => {
      cancelled = true;
    };
  }, [message.role, detectedImagePaths]);

  const { assistantGalleryImages, galleryIndexByPath } = useMemo(() => {
    const images: LightboxImageItem[] = [];
    const indexByContent = new Map<string, number>();
    const indexByPath = new Map<string, number>();
    if (message.role !== 'assistant') {
      return { assistantGalleryImages: images, galleryIndexByPath: indexByPath };
    }

    const addImage = (image: LightboxImageItem) => {
      // IPC files and embedded results are both Base64 data URLs.
      const content = image.src.slice(image.src.indexOf(',') + 1).replace(/\s+|=+$/g, '');
      const existingIndex = indexByContent.get(content);
      const index = existingIndex ?? images.length;
      if (image.filePath) indexByPath.set(imagePathKey(image.filePath), index);

      if (existingIndex === undefined) {
        indexByContent.set(content, index);
        images.push(image);
      } else if (image.filePath && !images[index].filePath) {
        images[index] = { ...images[index], filePath: image.filePath, alt: image.alt };
      }
    };

    (message.images ?? []).forEach((image, index) => {
      addImage({
        src: `data:${image.mimeType};base64,${image.data}`,
        mimeType: image.mimeType,
        alt: image.name || `生成的图像 ${index + 1}`,
        filePath: image.filePath,
      });
    });
    for (const image of resolvedLocalImgs) {
      addImage({
        src: image.dataUrl,
        mimeType: image.mimeType,
        alt: image.fileName,
        filePath: image.filePath,
      });
    }

    return { assistantGalleryImages: images, galleryIndexByPath: indexByPath };
  }, [message.role, message.images, resolvedLocalImgs]);

  useEffect(() => {
    return () => {
      if (speaking && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [speaking]);

  useEffect(() => {
    if (!message.isStreaming) {
      if (message.durationMs != null) setLiveMs(message.durationMs);
      return;
    }
    const start = message.timestamp;
    const timer = setInterval(() => {
      setLiveMs(Date.now() - start);
    }, 500);
    return () => clearInterval(timer);
  }, [message.isStreaming, message.timestamp, message.durationMs]);

  const handleCopy = () => {
    onCopy(message.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const handleToggleSpeak = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const plain = stripMarkdownForSpeech(message.text);
    if (!plain) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(plain);
    utter.lang = /[\u4e00-\u9fa5]/.test(plain) ? 'zh-CN' : 'en-US';
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utter);
  };

  if (message.role === 'user') {
    const lightboxImages: LightboxImageItem[] = (message.images ?? []).map((img, idx) => ({
      src: `data:${img.mimeType};base64,${img.data}`,
      mimeType: img.mimeType,
      alt: img.name || `attachment-${idx + 1}`,
      filePath: img.filePath,
    }));
    return (
      <div className="msg-user-row">
        {lightboxImages.length > 0 && (
          <div className="msg-user-images">
            {lightboxImages.map((img, i) => (
              <button
                key={i}
                type="button"
                className="msg-user-thumb-btn"
                onClick={() => setPreviewImgIndex(i)}
                title="点击查看大图"
                onContextMenu={(event) => openImageMenu?.(event, img)}
              >
                <img className="msg-user-thumb" src={img.src} alt={img.alt} draggable onDragStart={(event) => dragImage(event, img)} />
              </button>
            ))}
          </div>
        )}

        <div className="msg-user-bubble">{(() => {
          const invocation = nativeSkillInvocation(message.text);
          if (invocation) return [`/skill:${invocation[1]}`, invocation[3]].filter(Boolean).join(' ');
          if (message.text.startsWith('AI 代码审查 · ') && message.text.includes('<sigma_review_input')) {
            return message.text.split('\n', 1)[0];
          }
          return message.text;
        })()}</div>
        <div className="msg-user-actions">
          {message.timestamp > 0 && (
            <span className="msg-user-time">{formatCodexTimestamp(message.timestamp)}</span>
          )}
          <button
            type="button"
            className="msg-user-action-btn"
            onClick={handleCopy}
            aria-label="复制消息"
          >
            {copied ? (
              <Check size={14} color="#16a34a" />
            ) : (
              <Copy size={14} strokeWidth={1.75} />
            )}
            <span className="msg-user-tooltip">{copied ? '已复制' : '复制消息'}</span>
          </button>
          {onUndoToMessage && (
            <button
              type="button"
              className="msg-user-action-btn"
              onClick={onUndoToMessage}
              aria-label="撤回到此处"
            >
              <Undo2 size={14} strokeWidth={1.75} />
              <span className="msg-user-tooltip">撤回到此处</span>
            </button>
          )}
        </div>

        {previewImgIndex !== null && lightboxImages.length > 0 && (
          <ImageLightbox
            images={lightboxImages}
            initialIndex={previewImgIndex}
            onClose={() => setPreviewImgIndex(null)}
          />
        )}
      </div>
    );
  }

  if (message.role === 'bash') {
    return (
      <div className="tool-card" style={{ width: '100%' }}>
        <div className="tool-card-header" style={{ cursor: 'default' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Terminal size={13} />
            <span>$ {message.bashCommand}</span>
          </div>
          <span
            style={{
              fontSize: 11,
              color: message.bashExitCode === 0 ? '#16a34a' : '#dc2626',
            }}
          >
            exit {message.bashExitCode ?? 0}
          </span>
        </div>
        {message.text && <div className="tool-card-body">{message.text}</div>}
      </div>
    );
  }

  if (message.role === 'compaction') return <CompactionNotice />;

  // ============ Assistant Turn ============
  const mediaKind = runningMediaKind(message);
  const assistantVideos = useMemo(
    () => extractLocalVideoPathsFromMessage(message),
    [message.videos, message.text, message.tools]
  );

  const checklistDoneCount = checklistItems.filter((s) => s.status === 'done').length;
  const checklistHasActive = checklistItems.some((s) => s.status === 'in_progress');
  const showChecklistCard = checklistItems.length > 0 && checklistExpanded;

  const selectedGalleryIndex = Math.max(
    0,
    assistantGalleryImages.findIndex((image) => image.src === selectedGallerySrc)
  );
  const selectedGalleryImage = assistantGalleryImages[selectedGalleryIndex];

  const handleOpenLocalImageLink = async (rawPath: string) => {
    const existingIdx = galleryIndexByPath.get(imagePathKey(rawPath));
    if (existingIdx !== undefined) {
      setPreviewImgIndex(existingIdx);
      return;
    }
    const res = await window.piDesktop?.readLocalImage?.(rawPath);
    if (res?.ok && res.dataUrl) {
      setAdhocLightbox({
        images: [
          {
            src: res.dataUrl,
            mimeType: res.mimeType,
            alt: res.fileName,
            filePath: res.filePath,
          },
        ],
        initialIndex: 0,
      });
    } else {
      void window.piDesktop?.openInExplorer(normalizeExtractedImagePath(rawPath));
    }
  };

  // Match Codex Desktop finished header: "用时 7分钟 28秒 >"
  const disclosureLabel = (() => {
    if (message.durationMs && message.durationMs > 0) {
      return formatCodexDuration(message.durationMs);
    }
    return '查看运行过程';
  })();

  const logEntries = groupRunLog(message);
  const hasConcreteTools = logEntries.some(
    (entry) =>
      entry.kind === 'tools' &&
      entry.tools.some((t) => !isUiMetaTool(t) && !isCodemodeWrapperTool(t))
  );
  const shouldShowTool = (t: ToolActivity) =>
    !isUiMetaTool(t) && (!hasConcreteTools || !isCodemodeWrapperTool(t));
  const verboseMode = conversationSteps === 'verbose';
  const rawVisibleEntries = isStreaming
    ? verboseMode
      ? logEntries
      : logEntries.filter((entry) => entry.kind !== 'thought')
    : stepsExpanded
      ? verboseMode
        ? logEntries
        : logEntries.filter((entry) => entry.kind !== 'thought')
      : [];
  const visibleEntries: typeof logEntries = [];
  for (const entry of rawVisibleEntries) {
    if (entry.kind === 'tools') {
      const filteredTools = entry.tools.filter(shouldShowTool);
      if (filteredTools.length === 0) continue;
      const prev = visibleEntries[visibleEntries.length - 1];
      if (prev?.kind === 'tools') {
        prev.tools = [...prev.tools, ...filteredTools];
      } else {
        visibleEntries.push({ ...entry, tools: [...filteredTools] });
      }
    } else if (entry.kind === 'image_views') {
      const filteredTools = entry.tools.filter(shouldShowTool);
      if (filteredTools.length === 0) continue;
      const prev = visibleEntries[visibleEntries.length - 1];
      if (prev?.kind === 'image_views') {
        prev.tools = [...prev.tools, ...filteredTools];
      } else {
        visibleEntries.push({ ...entry, tools: [...filteredTools] });
      }
    } else {
      visibleEntries.push(entry);
    }
  }
  const hasActiveVisibleTool = visibleEntries.some(
    (entry) =>
      (entry.kind === 'tools' || entry.kind === 'image_views') &&
      entry.tools.some((t) => t.status === 'running')
  );
  const latestActivity = visibleEntries.findLast((entry) => entry.kind !== 'thought');
  const inOpening = !latestActivity;
  const afterCommentary = latestActivity?.kind === 'commentary' && !latestActivity.isStreaming;
  const afterTools = latestActivity?.kind === 'tools' || latestActivity?.kind === 'image_views';
  const showLiveStatus = isStreaming && !compacting && !mediaKind && !hasActiveVisibleTool &&
    !message.text.trim() && (inOpening || afterCommentary || afterTools);
  const liveStatusKey = latestActivity
    ? latestActivity.kind === 'tools' || latestActivity.kind === 'image_views'
      ? `${latestActivity.id}_${latestActivity.tools.length}`
      : latestActivity.id
    : 'opening';
  const liveStatusDelayMs = inOpening ? undefined : afterTools ? 650 : 850;
  const showTimeline = visibleEntries.length > 0 || showLiveStatus || (isStreaming && Boolean(message.text));
  const showCompletedDisclosure = !isStreaming && (hasSteps || Boolean(message.durationMs));
  const canToggleDisclosure = !isStreaming && hasSteps;
  const disclosureExpanded = canToggleDisclosure && stepsExpanded;
  const compactions = message.steps?.filter((step) => step.kind === 'compaction') ?? [];
  const placeChecklistBelowTimeline = isStreaming || compacting || compactions.length > 0;

  const checklistCard = showChecklistCard ? (
    <RunChecklist
      items={checklistItems}
      isStreaming={isStreaming}
      following={placeChecklistBelowTimeline}
      preview={Boolean(checklistPreview)}
    />
  ) : null;

  return (
    <div className="msg-assistant-block">
      {skillNames.length > 0 && (
        <div className="msg-skill-usage" aria-label="本轮已加载技能">
          <BookOpen size={13} aria-hidden="true" />
          <span>已加载技能</span>
          {skillNames.map((name) => <code key={name}>{name}</code>)}
        </div>
      )}
      {(showCompletedDisclosure || checklistItems.length > 0) && (
        <div className="steps-header-bar">
          {showCompletedDisclosure && (
            <button
              type="button"
              className={`steps-disclosure-btn${disclosureExpanded ? ' is-expanded' : ''}`}
              onClick={toggleSteps}
              disabled={!canToggleDisclosure}
              aria-expanded={canToggleDisclosure ? disclosureExpanded : undefined}
              title={canToggleDisclosure ? '展开/收起运行过程' : undefined}
              style={{ cursor: canToggleDisclosure ? 'pointer' : 'default' }}
            >
              <span>{disclosureLabel}</span>
              {canToggleDisclosure &&
                (disclosureExpanded ? (
                  <ChevronDown size={13.5} strokeWidth={1.8} />
                ) : (
                  <ChevronRight size={13.5} strokeWidth={1.8} />
                ))}
            </button>
          )}

          {checklistItems.length > 0 && (
            <button
              type="button"
              className="steps-checklist-pill"
              onClick={toggleChecklist}
              aria-expanded={showChecklistCard}
              title="展开/收起工作步骤列表"
            >
              <StepsProgressRing
                done={checklistDoneCount}
                total={checklistItems.length}
                spinning={isStreaming && checklistHasActive}
              />
              <span>
                {checklistDoneCount}/{checklistItems.length} 步骤
              </span>
            </button>
          )}
        </div>
      )}

      {!placeChecklistBelowTimeline && checklistCard}

      {showTimeline && (
        <div className="steps-timeline">
          {visibleEntries.map((entry) => {
            if (entry.kind === 'tools') {
              return (
                <RunOperationGroup
                  key={entry.id}
                  tools={entry.tools}
                  live={isStreaming && !compacting}
                  defaultOpen={verboseMode}
                  isCurrent={isStreaming && !compacting && !message.text.trim() && entry.id === latestActivity?.id}
                />
              );
            }
            if (entry.kind === 'image_views') {
              const isLatestEntry = entry.id === latestActivity?.id && !message.text.trim() && !compacting;
              return (
                <CodexImageViewGroup
                  key={entry.id}
                  tools={entry.tools}
                  autoOpen={verboseMode || (isStreaming && isLatestEntry)}
                  projectPath={projectPath}
                  onOpenLightbox={(images, initialIndex) =>
                    setAdhocLightbox({ images, initialIndex })
                  }
                />
              );
            }
            if (entry.kind === 'thought') return <RunThought key={entry.id} text={entry.text} />;
            if (entry.kind === 'compaction') return <CompactionNotice key={entry.id} />;
            return (
              <div key={entry.id} className="steps-commentary">
                <MarkdownContent
                  content={entry.text}
                  isStreaming={entry.isStreaming}
                  projectPath={projectPath}
                  changedFileStatusMap={changedFileStatusMap}
                  onOpenChangedCode={openChangedCode}
                  onOpenLocalImage={handleOpenLocalImageLink}
                  onOpenImageUrl={(src, alt) =>
                    setAdhocLightbox({ images: [{ src, alt }], initialIndex: 0 })
                  }
                />
              </div>
            );
          })}
          {showLiveStatus && (
            <LiveThinkingStatus
              key={liveStatusKey}
              waitingFor={inOpening && !message.thinking && !logEntries.length ? currentModel : undefined}
              startedAt={inOpening ? message.timestamp : undefined}
              delayMs={liveStatusDelayMs}
            />
          )}
          {isStreaming && message.text && (
            <div className="steps-commentary">
              <MarkdownContent
                isStreaming
                content={message.text}
                projectPath={projectPath}
                changedFileStatusMap={changedFileStatusMap}
                onOpenChangedCode={openChangedCode}
                onOpenLocalImage={handleOpenLocalImageLink}
                onOpenImageUrl={(src, alt) =>
                  setAdhocLightbox({ images: [{ src, alt }], initialIndex: 0 })
                }
              />
            </div>
          )}
        </div>
      )}

      {compacting && <CompactionNotice pending label={compactionLabel} />}

      {placeChecklistBelowTimeline && checklistCard}

      {message.isError && message.errorMessage && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '9px 12px',
            borderRadius: 10,
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#991b1b',
            fontSize: 13,
            width: '100%',
          }}
        >
          <AlertCircle size={15} style={{ flexShrink: 0 }} />
          <span>{message.errorMessage}</span>
        </div>
      )}

      {!isStreaming && message.text ? (
        <MarkdownContent
          isStreaming={false}
          content={message.text}
          projectPath={projectPath}
          changedFileStatusMap={changedFileStatusMap}
          onOpenChangedCode={openChangedCode}
          onOpenLocalImage={handleOpenLocalImageLink}
          onOpenImageUrl={(src, alt) =>
            setAdhocLightbox({ images: [{ src, alt }], initialIndex: 0 })
          }
        />
      ) : null}

      {!isStreaming && message.truncation && !message.isError && (
        <div className="reply-truncation" role="status">
          <span>{message.truncation === 'tool'
            ? '工具调用输出被截断，请先核对执行记录，避免重复操作。'
            : message.truncation === 'empty'
              ? '已达到输出上限，未生成正文。请缩短输入或切换模型。'
              : '回答已达到长度上限，内容可能不完整。'}</span>
          {message.truncation === 'text' && onContinueText && (
            <button type="button" className="btn" onClick={onContinueText}>继续生成</button>
          )}
        </div>
      )}

      {!isStreaming && verifiedDeliverables.length > 0 && (
        <div className="deliverable-files-stack" role="list" aria-label="输出文件">
          {verifiedDeliverables.map((item) => (
            <DeliverableFileCard key={item.filePath} item={item} />
          ))}
        </div>
      )}

      {/* Soft dotted-grid media generation progress placeholder */}
      {mediaKind &&
        assistantGalleryImages.length === 0 &&
        assistantVideos.length === 0 && (
          <ImageGeneratingPlaceholder
            kind={mediaKind}
            externalPercent={message.mediaProgress?.percent}
            statusText={message.mediaProgress?.message}
          />
        )}

      {selectedGalleryImage && (
        <div className="msg-generated-images">
          <button
            type="button"
            className="msg-generated-image-card"
            onClick={() => setPreviewImgIndex(selectedGalleryIndex)}
            title="点击查看完整大图"
            onContextMenu={(event) => openImageMenu?.(event, selectedGalleryImage)}
          >
            <img
              src={selectedGalleryImage.src}
              alt={selectedGalleryImage.alt || '生成的图像'}
              onDragStart={(event) => dragImage(event, selectedGalleryImage)}
              draggable
            />
          </button>
          {assistantGalleryImages.length > 1 && (
            <div className="msg-generated-thumbnails" role="group" aria-label="图片缩略图">
              {assistantGalleryImages.map((image, index) => (
                <button
                  key={index}
                  type="button"
                  className="msg-generated-thumbnail"
                  aria-label={`预览第 ${index + 1} 张图片`}
                  aria-pressed={index === selectedGalleryIndex}
                  title={image.alt}
                  onClick={() => setSelectedGallerySrc(image.src)}
                  onContextMenu={(event) => openImageMenu?.(event, image)}
                >
                  <img src={image.src} alt="" draggable onDragStart={(event) => dragImage(event, image)} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {assistantVideos.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 8, maxWidth: 560, width: '100%' }}>
          {assistantVideos.map((vid) => (
            <div
              key={vid.filePath}
              style={{
                borderRadius: 12,
                overflow: 'hidden',
                border: '1px solid var(--border-card)',
                background: 'var(--bg-elevated)',
                boxShadow: 'var(--shadow-canvas)',
              }}
            >
              <video
                src={`sigma-media://local?path=${encodeURIComponent(vid.filePath)}`}
                controls
                playsInline
                preload="metadata"
                style={{ width: '100%', maxHeight: 400, display: 'block', background: '#0f172a' }}
              />
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '7px 10px',
                  fontSize: 12,
                  color: 'var(--text-secondary)',
                  background: 'var(--bg-subtle)',
                  borderTop: '1px solid var(--border-hairline)',
                }}
              >
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={vid.filePath}
                >
                  <VideoIcon size={13} color="#7c3aed" style={{ flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{vid.fileName}</span>
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '3px 8px', fontSize: 11.5, height: 24 }}
                    onClick={() => void window.piDesktop?.openInExplorer(vid.filePath)}
                  >
                    <FolderOpen size={11.5} />
                    <span>定位文件</span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '3px 8px', fontSize: 11.5, height: 24 }}
                    onClick={() => void window.piDesktop?.openExternalUrl(vid.filePath)}
                  >
                    <ExternalLink size={11.5} />
                    <span>外部播放</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {!message.isStreaming && changedFilesFooter && (
        <div className="msg-assistant-review">{changedFilesFooter}</div>
      )}

      {!message.isStreaming && (message.text || assistantGalleryImages.length > 0 || assistantVideos.length > 0) && (
        <div className="msg-actions-row">
          <button type="button" className="msg-action-btn" onClick={handleCopy} title="复制内容" aria-label="复制内容">
            {copied ? <Check size={14} color="#16a34a" /> : <Copy size={14} strokeWidth={1.8} />}
          </button>

          {onBranchToNewChat && (
            <button
              type="button"
              className="msg-action-btn"
              onClick={() => onBranchToNewChat(message.timestamp)}
              title="分支到新聊天"
              aria-label="分支到新聊天"
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M14.5 20V4.5" />
                <path d="M10.5 8.5L14.5 4.5L18.5 8.5" />
                <path d="M14.5 17C14.5 13.5 12.2 11.5 8.5 11.5H4.5" />
                <path d="M8 8L4.5 11.5L8 15" />
              </svg>
            </button>
          )}

          <button
            type="button"
            className={`msg-action-btn ${speaking ? 'active' : ''}`}
            onClick={handleToggleSpeak}
            title={speaking ? '停止朗读' : '朗读回复'}
            aria-label={speaking ? '停止朗读' : '朗读回复'}
          >
            {speaking ? (
              <Square size={12} fill="currentColor" />
            ) : (
              <Volume2 size={15} strokeWidth={1.8} />
            )}
          </button>

          <span className="msg-action-timestamp">{formatCodexTimestamp(message.timestamp)}</span>
        </div>
      )}

      {previewImgIndex !== null && assistantGalleryImages.length > 0 && (
        <ImageLightbox
          images={assistantGalleryImages}
          initialIndex={previewImgIndex}
          onClose={() => setPreviewImgIndex(null)}
        />
      )}

      {adhocLightbox && (
        <ImageLightbox
          images={adhocLightbox.images}
          initialIndex={adhocLightbox.initialIndex}
          onClose={() => setAdhocLightbox(null)}
        />
      )}
    </div>
  );
};
