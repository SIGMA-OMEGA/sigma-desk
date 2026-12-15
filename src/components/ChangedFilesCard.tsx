import React, { useId, useState } from 'react';
import { ArrowUpRight, ChevronDown } from 'lucide-react';
import type { GitChangedFile } from '../types/pi';
import { normalizeLocalFilePath } from '../file-deliverables';
import { useFileContextMenu } from './FileContextMenu';
import { ReviewFileIcon } from './ReviewFileIcon';

export type ReviewChangesSource = 'turn' | 'git';

export function LineCounts({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="changed-file-counts" aria-label={`新增 ${added} 行，删除 ${removed} 行`}>
      <span className="changed-file-added">+{added}</span>
      <span className="changed-file-removed">−{removed}</span>
    </span>
  );
}

export function summarizeLineCounts(files: readonly GitChangedFile[]) {
  return files.reduce(
    (acc, { added, removed }) => {
      if (added !== undefined && removed !== undefined) {
        acc.added += added;
        acc.removed += removed;
        acc.counted++;
      }
      return acc;
    },
    { added: 0, removed: 0, counted: 0 },
  );
}

export function ChangedFilesCard({
  files,
  source = 'turn',
  projectPath,
  onReview,
}: {
  files: GitChangedFile[];
  source?: ReviewChangesSource;
  projectPath?: string | null;
  onReview: (filePath: string | null) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const fileMenu = useFileContextMenu();
  if (!files.length) return null;

  const totals = summarizeLineCounts(files);
  const projectDir = projectPath?.replace(/\\/g, '/').replace(/\/+$/, '');

  const scopeLabel = source === 'turn' ? '本轮修改的文件变更' : '工作区未提交的 Git 变更';
  const titleText =
    totals.counted < files.length ? `${scopeLabel}；部分文件不计入行数` : scopeLabel;

  return (
    <section className="changed-files-bar" aria-label={scopeLabel}>
      <div className="changed-files-header">
        <button
          type="button"
          className="changed-files-toggle"
          aria-expanded={expanded}
          aria-controls={listId}
          title={titleText}
          onClick={() => setExpanded((current) => !current)}
        >
          <span className="changed-files-title">已更改 {files.length} 个文件</span>
          {totals.counted > 0 && <LineCounts added={totals.added} removed={totals.removed} />}
          <ChevronDown size={13} className="changed-files-chevron" aria-hidden="true" />
        </button>
        <button type="button" className="changed-files-review" aria-label="查看变更" onClick={() => onReview(null)}>
          <span>查看变更</span>
          <ArrowUpRight size={13} aria-hidden="true" />
        </button>
      </div>
      <div id={listId} className="changed-files-list" hidden={!expanded}>
        {expanded &&
          files.map((file) => {
            const fullPath = normalizeLocalFilePath(file.path, projectPath) || file.path;
            const root = projectDir && fullPath.replace(/\\/g, '/').startsWith(projectDir + '/') ? projectDir : '';
            const path = file.path.replace(/\\/g, '/');
            const relative = root && path.startsWith(root + '/') ? path.slice(root.length + 1) : path;
            const separator = relative.lastIndexOf('/');
            const name = relative.slice(separator + 1);
            const directory = separator < 0 ? '' : relative.slice(0, separator);
            const isDeleted = file.status === 'D';
            const isAdded = file.status === 'A' || file.status === '??';
            const statusLabel = isAdded ? '新增' : isDeleted ? '删除' : '更新';
            return (
              <button
                key={file.path}
                type="button"
                className={`changed-file-row${isDeleted ? ' is-deleted' : ''}`}
                onClick={() => onReview(file.path)}
                onContextMenu={(e) => {
                  if (!isDeleted && fileMenu) {
                    fileMenu.openFileMenu(e, { filePath: fullPath, fileName: name });
                  }
                }}
                aria-label={`审阅 ${file.path}，${statusLabel}`}
              >
                <span className="changed-file-icon" aria-hidden="true">
                  <ReviewFileIcon filePath={name} />
                </span>
                <span className="changed-file-label">
                  <span className="changed-file-name">{name}</span>
                  {(root || directory) && (
                    <span className="changed-file-dir">
                      <bdi dir="ltr">
                        {root && <span className="changed-file-root">{root}{directory && '/'}</span>}
                        {directory}
                      </bdi>
                    </span>
                  )}
                </span>
                {file.added !== undefined && file.removed !== undefined ? (
                  <LineCounts added={file.added} removed={file.removed} />
                ) : (
                  <span className="changed-file-dir" title="无行数统计">{statusLabel}</span>
                )}
              </button>
            );
          })}
      </div>
    </section>
  );
}
