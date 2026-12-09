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
  MoreHorizontal,
  GitFork,
  Undo2,
  FileText,
  FileEdit,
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
import { dragImage, type LightboxImageItem } from '../image-actions';
import { groupRunLog, summarizeRunOperations } from '../run-log';
import { nativeSkillInvocation } from '../skill-activity';
import { DeliverableFileCard } from './DeliverableFileCard';
import {
  buildChangedFileStatusMap,
  rankDeliverableFilesFromMessage,
  type DeliverableFileItem,
} from '../file-deliverables';
import type { GitChangedFile, ToolActivity, UIMessage } from '../types/pi';

interface MessageItemProps {
  message: UIMessage;
  conversationSteps?: 'default' | 'verbose';
  compacting?: boolean;
  onCopy: (text: string) => void;
  onBranchToNewChat?: (messageTimestamp: number) => void;
  onUndoToMessage?: () => void;
  changedFilesFooter?: React.ReactNode;
  changedFiles?: GitChangedFile[];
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
  const addIfImage = (raw: string) => {
    const p = normalizeExtractedImagePath(raw);
    if (!p) return;
    if (!/\.(png|jpe?g|webp|gif|bmp)$/i.test(p)) return;
    if (!/^[A-Za-z]:[\\/]/.test(p) && !p.startsWith('/')) return;
    found.add(p);
  };

  const scanText = (txt?: string) => {
    if (!txt) return;
    const mdLinkRe = /!?\[[^\]]*\]\(([^)\s]+(?:\s[^)]*)?)\)/g;
    let m: RegExpExecArray | null;
    while ((m = mdLinkRe.exec(txt)) !== null) {
      addIfImage(m[1]);
    }
    const fileUrlRe = /file:\/\/\/[^\s"'<>)]+\.(?:png|jpe?g|webp|gif|bmp)/gi;
    while ((m = fileUrlRe.exec(txt)) !== null) {
      addIfImage(m[0]);
    }
    const winPathRe = /[A-Za-z]:[\\/][^\n\r"'<>|*?\t]+?\.(?:png|jpe?g|webp|gif|bmp)/gi;
    while ((m = winPathRe.exec(txt)) !== null) {
      addIfImage(m[0]);
    }
  };

  scanText(message.text);
  for (const t of message.tools ?? []) {
    scanText(t.output);
    const a = t.args ?? {};
    for (const key of ['path', 'file_path', 'output_path', 'output', 'save_path', 'destination']) {
      if (typeof a[key] === 'string') addIfImage(a[key]);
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

function isVideoGenerationTool(tool?: ToolActivity): boolean {
  if (!tool) return false;
  return /(generate_video|video_gen|create_video|生视频)/i.test(tool.name || '');
}

function isImageGenerationTool(tool?: ToolActivity): boolean {
  if (!tool) return false;
  if (
    /(image|imagen|draw|dall|flux|poster|banner|paint|render_img|create_img|生图|画图|绘图|海报|贺报)/i.test(
      tool.name
    )
  ) {
    return true;
  }
  const argStr = JSON.stringify(tool.args ?? {});
  if (
    /(image[-_]?gen|generate[-_]?image|imagen|dall-e|image_generation|PIL\.Image|ImageDraw|Image\.new|matplotlib|savefig|生图|画图|绘图)/i.test(
      argStr
    )
  ) {
    return true;
  }
  if (
    /\.(png|jpe?g|webp)/i.test(argStr) &&
    /(save|output|write|render|generate|create|export|生成|绘制|保存)/i.test(argStr)
  ) {
    return true;
  }
  return false;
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

  if (isVideoGenerationTool(tool)) {
    return {
      icon: statusIcon ?? <VideoIcon size={13.5} strokeWidth={1.75} style={{ flexShrink: 0 }} />,
      label: running ? '正在生成视频…' : '生成了视频',
    };
  }

  if (isImageGenerationTool(tool)) {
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

function RunOperationGroup({ tools }: { tools: ToolActivity[] }) {
  const { labels, running } = summarizeRunOperations(tools);
  const label = labels.join(' · ');
  return (
    <details className="steps-operation-group">
      <summary className="steps-operation-summary">
        {running > 0 ? <Loader2 size={12.5} className="spin" aria-hidden="true" /> : null}
        <span className="steps-operation-label" title={label}>{label}</span>
        {tools.length > 1 && <span className="steps-operation-meta">{tools.length} 项</span>}
        {running > 0 && <span className="steps-operation-meta">进行中</span>}
        <ChevronRight size={13} className="steps-operation-chevron" aria-hidden="true" />
      </summary>
      <div className="steps-operation-items">
        {tools.map((tool) => <CompactToolRow key={tool.id} tool={tool} />)}
      </div>
    </details>
  );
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
  const [pct, setPct] = useState(8);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      setPct((p) => (p >= 94 ? 94 : p + Math.max(1, Math.round((95 - p) * 0.13))));
    }, 550);
    return () => window.clearInterval(id);
  }, []);

  const displayPct =
    typeof externalPercent === 'number' && externalPercent > 0
      ? Math.max(pct, Math.min(99, Math.round(externalPercent)))
      : pct;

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
        <div className="msg-image-gen-badge">{displayPct}%</div>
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

export function CompactionNotice({ pending = false }: { pending?: boolean }) {
  return (
    <div className="chat-compaction-notice" role="status">
      <span>
        {pending && <Loader2 className="spin" size={13} aria-hidden="true" />}
        {pending ? '正在压缩上下文…' : '上下文已压缩'}
      </span>
    </div>
  );
}

export const MessageItem: React.FC<MessageItemProps> = ({
  message,
  conversationSteps = 'default',
  compacting = false,
  onCopy,
  onBranchToNewChat,
  onUndoToMessage,
  changedFilesFooter,
  changedFiles,
  projectPath,
  skillNames = [],
}) => {
  const openImageMenu = useImageContextMenu();
  const isStreaming = Boolean(message.isStreaming);
  const checklistItems = message.planSteps ?? [];
  const hasSteps = Boolean(
    message.thinking?.trim() ||
      message.tools?.length ||
      message.steps?.some((step) => step.kind !== 'compaction')
  );
  const lacksFinalAnswer =
    message.role === 'assistant' && !isStreaming && !message.text?.trim() && hasSteps;
  const [stepsExpanded, toggleSteps] = useRunDisclosure(
    conversationSteps === 'verbose' || lacksFinalAnswer
  );
  const [checklistExpanded, setChecklistExpanded] = useState(true);
  const toggleChecklist = () => setChecklistExpanded((v) => !v);
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [previewImgIndex, setPreviewImgIndex] = useState<number | null>(null);
  const [selectedGallerySrc, setSelectedGallerySrc] = useState<string | null>(null);
  const [adhocLightboxImg, setAdhocLightboxImg] = useState<LightboxImageItem | null>(null);
  const [resolvedLocalImgs, setResolvedLocalImgs] = useState<
    Array<{ dataUrl: string; mimeType: string; filePath: string; fileName: string }>
  >([]);
  const [verifiedDeliverables, setVerifiedDeliverables] = useState<DeliverableFileItem[]>([]);
  const [liveMs, setLiveMs] = useState<number>(message.durationMs ?? 0);
  const moreRef = useRef<HTMLDivElement>(null);

  const changedFileStatusMap = useMemo(
    () => buildChangedFileStatusMap(changedFiles, projectPath),
    [changedFiles, projectPath]
  );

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
    if (!moreOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, [moreOpen]);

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
  const isGeneratingVideo = Boolean(
    message.isStreaming &&
      (message.mediaProgress?.kind === 'video' ||
        message.tools?.some((t) => t.status === 'running' && isVideoGenerationTool(t)))
  );
  const isGeneratingImage = Boolean(
    message.isStreaming &&
      !isGeneratingVideo &&
      (message.mediaProgress?.kind === 'image' ||
        message.tools?.some((t) => t.status === 'running' && isImageGenerationTool(t)) ||
        (message.tools?.some((t) => t.status === 'running') &&
          /(正在生成图片|生成.*图片|生成.*海报|生成.*贺报|image-generator|generate_image)/i.test(
            message.thinking || ''
          )))
  );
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
      setAdhocLightboxImg({
        src: res.dataUrl,
        mimeType: res.mimeType,
        alt: res.fileName,
        filePath: res.filePath,
      });
    } else {
      void window.piDesktop?.openInExplorer(normalizeExtractedImagePath(rawPath));
    }
  };

  // Match reference Images 6 & 7: ultra-clean "用时 15m 56s >" / "思考中 · 4s"
  const disclosureLabel = (() => {
    if (message.isStreaming) {
      return `思考中 · ${formatCompactDuration(liveMs)}`;
    }
    if (message.durationMs && message.durationMs > 0) {
      return `用时 ${formatCompactDuration(message.durationMs)}`;
    }
    return '查看思考过程';
  })();

  const logEntries = groupRunLog(message);
  const hasConcreteTools = logEntries.some(
    (entry) =>
      entry.kind === 'tools' &&
      entry.tools.some((t) => !isUiMetaTool(t) && !isCodemodeWrapperTool(t))
  );
  const shouldShowTool = (t: ToolActivity) =>
    !isUiMetaTool(t) && (!hasConcreteTools || !isCodemodeWrapperTool(t));
  const hasCollapsibleDetails = logEntries.some(
    (entry) =>
      entry.kind === 'thought' ||
      (entry.kind === 'tools' && entry.tools.some(shouldShowTool))
  );
  const rawVisibleEntries = isStreaming
    ? stepsExpanded
      ? logEntries
      : logEntries.filter((entry) => entry.kind !== 'thought' && entry.kind !== 'tools')
    : stepsExpanded
      ? logEntries
      : [];
  const visibleEntries: typeof logEntries = [];
  for (const entry of rawVisibleEntries) {
    if (entry.kind !== 'tools') {
      visibleEntries.push(entry);
    } else {
      const filteredTools = entry.tools.filter(shouldShowTool);
      if (filteredTools.length === 0) continue;
      const prev = visibleEntries[visibleEntries.length - 1];
      if (prev?.kind === 'tools') {
        prev.tools = [...prev.tools, ...filteredTools];
      } else {
        visibleEntries.push({ ...entry, tools: [...filteredTools] });
      }
    }
  }
  const showTimeline = visibleEntries.length > 0;
  const canToggleDisclosure = isStreaming ? hasCollapsibleDetails : hasSteps;
  const disclosureExpanded = canToggleDisclosure && stepsExpanded;
  const showDisclosure = hasSteps || isStreaming || Boolean(message.durationMs);
  const compactions = message.steps?.filter((step) => step.kind === 'compaction') ?? [];
  const placeChecklistBelowTimeline = isStreaming || compacting || compactions.length > 0;

  const checklistCard = showChecklistCard ? (
    <div className={`steps-checklist-card ${placeChecklistBelowTimeline ? 'is-following' : ''}`}>
      {checklistItems.map((item, idx) => {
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
      {(showDisclosure || checklistItems.length > 0) && (
        <div className="steps-header-bar">
          {showDisclosure && (
            <button
              type="button"
              className="steps-disclosure-btn"
              onClick={toggleSteps}
              disabled={!canToggleDisclosure}
              aria-expanded={canToggleDisclosure ? disclosureExpanded : undefined}
              title={
                canToggleDisclosure
                  ? isStreaming
                    ? '展开/收起工具调用与思考过程'
                    : '展开/收起运行日志'
                  : undefined
              }
              style={{ cursor: canToggleDisclosure ? 'pointer' : 'default' }}
            >
              {isStreaming && <span className="thread-status-dot" />}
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
            if (entry.kind === 'tools') return <RunOperationGroup key={entry.id} tools={entry.tools} />;
            if (entry.kind === 'thought') return <RunThought key={entry.id} text={entry.text} />;
            if (entry.kind === 'compaction') return <CompactionNotice key={entry.id} />;
            return (
              <div key={entry.id} className="steps-commentary">
                <MarkdownContent
                  projectPath={projectPath}
                  changedFileStatusMap={changedFileStatusMap}
                  content={entry.text}
                  onOpenLocalImage={handleOpenLocalImageLink}
                  onOpenImageUrl={(src, alt) => setAdhocLightboxImg({ src, alt })}
                />
              </div>
            );
          })}
        </div>
      )}

      {!showTimeline && compactions.map((step) => <CompactionNotice key={step.id} />)}
      {compacting && <CompactionNotice pending />}

      {isStreaming && message.text ? (
        <div className="steps-commentary">
          <MarkdownContent
            projectPath={projectPath}
            changedFileStatusMap={changedFileStatusMap}
            isStreaming={true}
            content={message.text}
            onOpenLocalImage={handleOpenLocalImageLink}
            onOpenImageUrl={(src, alt) => setAdhocLightboxImg({ src, alt })}
          />
        </div>
      ) : null}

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
          projectPath={projectPath}
          changedFileStatusMap={changedFileStatusMap}
          isStreaming={false}
          content={message.text}
          onOpenLocalImage={handleOpenLocalImageLink}
          onOpenImageUrl={(src, alt) => setAdhocLightboxImg({ src, alt })}
        />
      ) : null}

      {!isStreaming && verifiedDeliverables.length > 0 && (
        <div className="deliverable-files-stack" role="list" aria-label="输出文件">
          {verifiedDeliverables.map((item) => (
            <DeliverableFileCard key={item.filePath} item={item} />
          ))}
        </div>
      )}

      {/* Soft dotted-grid media generation progress placeholder */}
      {(isGeneratingImage || isGeneratingVideo) &&
        assistantGalleryImages.length === 0 &&
        assistantVideos.length === 0 && (
          <ImageGeneratingPlaceholder
            kind={isGeneratingVideo ? 'video' : 'image'}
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
          <button className="msg-action-btn" onClick={handleCopy} title="复制内容">
            {copied ? <Check size={14} color="#16a34a" /> : <Copy size={14} strokeWidth={1.8} />}
          </button>

          <button
            className={`msg-action-btn ${speaking ? 'active' : ''}`}
            onClick={handleToggleSpeak}
            title={speaking ? '停止朗读' : '朗读回复'}
          >
            {speaking ? (
              <Square size={12} fill="currentColor" />
            ) : (
              <Volume2 size={15} strokeWidth={1.8} />
            )}
          </button>

          <div className="msg-more-wrap" ref={moreRef}>
            <button
              className={`msg-action-btn ${moreOpen ? 'active' : ''}`}
              onClick={() => setMoreOpen((v) => !v)}
              title="更多操作"
            >
              <MoreHorizontal size={15} strokeWidth={1.9} />
            </button>

            {moreOpen && (
              <div className="codex-branch-pill-menu">
                <button
                  type="button"
                  className="codex-branch-pill-btn"
                  onClick={() => {
                    setMoreOpen(false);
                    onBranchToNewChat?.(message.timestamp);
                  }}
                >
                  <GitFork size={14} strokeWidth={1.85} style={{ transform: 'rotate(90deg)' }} />
                  <span>分支到新聊天</span>
                </button>
              </div>
            )}
          </div>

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

      {adhocLightboxImg && (
        <ImageLightbox
          images={[adhocLightboxImg]}
          initialIndex={0}
          onClose={() => setAdhocLightboxImg(null)}
        />
      )}
    </div>
  );
};
