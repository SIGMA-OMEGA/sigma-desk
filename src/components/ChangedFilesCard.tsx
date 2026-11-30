import React, { useId, useState } from 'react';
import { ChevronDown, ChevronRight, FileCode2, Files } from 'lucide-react';
import type { GitChangedFile } from '../types/pi';

export type ReviewChangesSource = 'turn' | 'git';

function LineCounts({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="changed-file-counts" aria-label={`新增 ${added} 行，删除 ${removed} 行`}>
      <span className="changed-file-added">+{added}</span>
      <span className="changed-file-removed">−{removed}</span>
    </span>
  );
}

export function ChangedFilesCard({
  files,
  source = 'turn',
  onReview,
}: {
  files: GitChangedFile[];
  source?: ReviewChangesSource;
  onReview: (filePath: string | null) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  if (!files.length) return null;

  const totals = files.reduce(
    (acc, { added, removed }) => {
      if (added !== undefined && removed !== undefined) {
        acc.added += added;
        acc.removed += removed;
        acc.counted += 1;
      }
      return acc;
    },
    { added: 0, removed: 0, counted: 0 }
  );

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
          <span>{files.length} 个变更文件</span>
          {totals.counted > 0 && <LineCounts added={totals.added} removed={totals.removed} />}
          {expanded ? (
            <ChevronDown size={14} aria-hidden="true" />
          ) : (
            <ChevronRight size={14} aria-hidden="true" />
          )}
        </button>
        <button type="button" className="changed-files-review" onClick={() => onReview(null)}>
          <Files size={14} aria-hidden="true" />
          <span>查看变更</span>
        </button>
      </div>
      <div id={listId} className="changed-files-list" hidden={!expanded}>
        {expanded &&
          files.map((file) => {
            const separator = file.path.lastIndexOf('/');
            const name = file.path.slice(separator + 1);
            const directory = separator >= 0 ? file.path.slice(0, separator) : '';
            const isDeleted = file.status === 'D';
            const isAdded = file.status === 'A' || file.status === '??';
            return (
              <button
                key={file.path}
                type="button"
                className={`changed-file-row${isDeleted ? ' is-deleted' : ''}`}
                onClick={() => onReview(file.path)}
                aria-label={`审阅 ${file.path}`}
                title={file.path}
              >
                <FileCode2
                  size={14}
                  className={`changed-file-icon${isAdded ? ' is-added' : isDeleted ? ' is-deleted' : ''}`}
                  aria-hidden="true"
                />
                <span className="changed-file-label">
                  <span className="changed-file-name">{name}</span>
                  {directory && <span className="changed-file-dir">{directory}</span>}
                </span>
                {file.added !== undefined && file.removed !== undefined ? (
                  <LineCounts added={file.added} removed={file.removed} />
                ) : (
                  <span className="changed-file-dir" title="无行数统计">
                    —
                  </span>
                )}
              </button>
            );
          })}
      </div>
    </section>
  );
}
