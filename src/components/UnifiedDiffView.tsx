import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DiffCommentEditor } from './DiffCommentEditor';
import { Pencil, Plus, Send, Trash2, X } from 'lucide-react';
import {
  buildCodexDiffRows,
  buildCodexSplitRows,
  tokenizeDiffSyntax,
  type CodexDiffRow,
  type InlineDiffSegment,
} from '../unified-diff';
import { formatDiffCommentLocation, type DiffReviewComment } from '../diff-comments';
import { workspaceProfile, type WorkspaceProfile } from '../workspace-profile';

const MAX_VISIBLE_ROWS = 1500;

interface ComposingTarget {
  rowKey: string;
  side: 'L' | 'R';
  line: number;
  codeLine: string;
}

function renderSyntaxHighlighted(text: string, filePath?: string): React.ReactNode {
  if (!text) return ' ';
  const tokens = tokenizeDiffSyntax(text, filePath);
  if (tokens.length === 0) return text;
  return tokens.map((tok, i) =>
    tok.kind === 'plain' ? (
      <React.Fragment key={i}>{tok.text}</React.Fragment>
    ) : (
      <span key={i} className={`diff-tok-${tok.kind}`}>
        {tok.text}
      </span>
    )
  );
}

function renderCodeLine(
  text: string,
  segments: InlineDiffSegment[] | undefined,
  kind: 'add' | 'del' | 'context' | 'empty',
  filePath?: string
): React.ReactNode {
  if (!text || kind === 'empty') return ' ';
  if (!segments || segments.length === 0) {
    return renderSyntaxHighlighted(text, filePath);
  }
  const markClass = kind === 'add' ? 'codex-diff-mark-add' : 'codex-diff-mark-del';
  return segments.map((seg, i) =>
    seg.changed ? (
      <mark key={i} className={markClass}>
        {renderSyntaxHighlighted(seg.text, filePath)}
      </mark>
    ) : (
      <React.Fragment key={i}>{renderSyntaxHighlighted(seg.text, filePath)}</React.Fragment>
    )
  );
}

function commentAnchorKey(side: 'L' | 'R', line: number): string {
  return `${side}:${line}`;
}

export function UnifiedDiffView({
  text,
  filePath,
  line,
  deleted,
  showFileHeadings = false,
  untracked = false,
  wordWrap = true,
  viewMode = 'unified',
  wordDiff = true,
  ignoreWhitespace = false,
  hideImports = false,
  commentAuthor = workspaceProfile(),
  comments = [],
  onAddComment,
  onUpdateComment,
  onDeleteComment,
  onSendComment,
}: {
  text: string;
  filePath?: string;
  line?: number;
  deleted?: boolean;
  showFileHeadings?: boolean;
  untracked?: boolean;
  wordWrap?: boolean;
  viewMode?: 'unified' | 'split';
  wordDiff?: boolean;
  ignoreWhitespace?: boolean;
  hideImports?: boolean;
  commentAuthor?: WorkspaceProfile;
  comments?: DiffReviewComment[];
  onAddComment?: (draft: Omit<DiffReviewComment, 'id' | 'createdAt'>) => void;
  onUpdateComment?: (commentId: string, body: string) => void;
  onDeleteComment?: (commentId: string) => void;
  onSendComment?: (comment: DiffReviewComment) => void;
}) {
  const rows = useMemo<CodexDiffRow[]>(
    () =>
      buildCodexDiffRows(text, {
        showFileHeadings,
        untracked,
        wordDiff,
        ignoreWhitespace,
        hideImports,
      }),
    [text, showFileHeadings, untracked, wordDiff, ignoreWhitespace, hideImports]
  );

  const splitRows = useMemo(
    () => (viewMode === 'split' ? buildCodexSplitRows(rows, line, deleted) : []),
    [viewMode, rows, line, deleted]
  );

  const target =
    line === undefined
      ? -1
      : rows.findIndex(
          (row) =>
            (row.kind === 'add' || row.kind === 'del' || row.kind === 'context') &&
            (deleted ? row.oldLine : row.newLine) === line
        );
  const start = target < MAX_VISIBLE_ROWS ? 0 : Math.max(0, target - 100);
  const visible = rows.slice(start, start + MAX_VISIBLE_ROWS);
  const visibleSplit = splitRows.slice(0, MAX_VISIBLE_ROWS);
  const targetRef = useRef<HTMLDivElement>(null);

  const canComment = Boolean(onAddComment && filePath);
  const [drafts, setDrafts] = useState<Record<string, ComposingTarget>>({});
  const [editing, setEditing] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setDrafts({});
    setEditing(new Set());
  }, [filePath, text, viewMode]);

  useEffect(() => {
    if (target < 0) return;
    const frame = window.requestAnimationFrame(() => {
      targetRef.current?.scrollIntoView({ block: 'center', inline: 'nearest' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [target, line, text, viewMode]);

  const commentsByAnchor = useMemo(() => {
    const map = new Map<string, DiffReviewComment[]>();
    for (const c of comments) {
      const key = commentAnchorKey(c.side, c.line);
      const list = map.get(key);
      if (list) list.push(c);
      else map.set(key, [c]);
    }
    return map;
  }, [comments]);

  const closeComposer = (rowKey: string) => {
    setDrafts(prev => {
      const next = { ...prev };
      delete next[rowKey];
      return next;
    });
  };

  const openComposer = (rowKey: string, side: 'L' | 'R', line: number, codeLine: string) => {
    if (!canComment) return;
    if (drafts[rowKey]) return closeComposer(rowKey);
    setDrafts(prev => ({ ...prev, [rowKey]: { rowKey, side, line, codeLine } }));
  };

  const finishEditing = (id: string) => {
    setEditing(prev => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const renderCommentHeader = ({ side, line }: Pick<ComposingTarget, 'side' | 'line'>) => (
    <div className="codex-diff-comment-header">
      <span className="codex-diff-comment-avatar" aria-hidden="true">{commentAuthor.userInitials}</span>
      <span className="codex-diff-comment-name" title={commentAuthor.userDisplayName}>
        {commentAuthor.userDisplayName}
      </span>
      <span className="codex-diff-comment-loc">{formatDiffCommentLocation(side, line)}</span>
    </div>
  );

  const renderSavedCommentCard = (comment: DiffReviewComment) => {
    const isEditing = editing.has(comment.id);
    return (
      <div key={comment.id} className="codex-diff-comment-card is-saved">
        {renderCommentHeader(comment)}

        {isEditing ? (
          <DiffCommentEditor
            initialBody={comment.body}
            onCancel={() => finishEditing(comment.id)}
            onSubmit={body => {
              onUpdateComment?.(comment.id, body);
              finishEditing(comment.id);
            }}
          />
        ) : (
          <>
            <div className="codex-diff-comment-body">{comment.body}</div>
            <div className="codex-diff-comment-saved-footer">
              {onUpdateComment && (
                <button
                  type="button"
                  className="codex-diff-comment-mini-btn"
                  onClick={() => setEditing(prev => new Set(prev).add(comment.id))}
                >
                  <Pencil size={12} aria-hidden="true" />
                  <span>编辑</span>
                </button>
              )}
              {onDeleteComment && (
                <button
                  type="button"
                  className="codex-diff-comment-mini-btn is-danger"
                  onClick={() => onDeleteComment(comment.id)}
                >
                  <Trash2 size={12} aria-hidden="true" />
                  <span>删除</span>
                </button>
              )}
              {onSendComment && (
                <button
                  type="button"
                  className="codex-diff-comment-mini-btn is-send"
                  onClick={() => onSendComment(comment)}
                >
                  <Send size={11.5} aria-hidden="true" />
                  <span>发给助手</span>
                </button>
              )}
            </div>
          </>
        )}
      </div>
    );
  };

  const renderComposeCard = (draft: ComposingTarget) => (
    <div key={draft.rowKey} className="codex-diff-comment-card is-composing">
      {renderCommentHeader(draft)}
      <DiffCommentEditor
        onCancel={() => closeComposer(draft.rowKey)}
        onSubmit={body => {
          if (!filePath || !onAddComment) return;
          const { side, line, codeLine } = draft;
          onAddComment({ filePath, side, line, codeLine, body });
          closeComposer(draft.rowKey);
        }}
      />
    </div>
  );

  const wrapClass = wordWrap ? ' is-wrap' : ' is-nowrap';

  return (
    <>
      {line !== undefined && target < 0 && (
        <p className="diff-preview-limit">第 {line} 行未出现在差异中。</p>
      )}
      <div
        className={`codex-diff-scroll${wrapClass}${viewMode === 'split' ? ' is-split' : ''}${canComment ? ' can-comment' : ''}`}
        role="region"
        aria-label="代码差异"
        tabIndex={0}
      >
        {viewMode === 'unified' ? (
          <>
            {start > 0 && <p className="diff-preview-limit">已省略前 {start} 条差异记录。</p>}
            <div className="codex-diff-table">
              {visible.map((row, index) => {
                const absIndex = start + index;
                const focused = absIndex === target;
                if (row.kind === 'fold') {
                  return (
                    <div key={absIndex} className="codex-diff-fold-row">
                      <span>{row.text}</span>
                    </div>
                  );
                }
                if (row.kind === 'file') {
                  return (
                    <div key={absIndex} className="codex-diff-file-row">
                      <span>{row.text}</span>
                    </div>
                  );
                }
                if (row.kind === 'meta') {
                  return (
                    <div key={absIndex} className="codex-diff-meta-row">
                      <span>{row.text}</span>
                    </div>
                  );
                }

                const side: 'L' | 'R' = row.kind === 'del' ? 'L' : 'R';
                const lineNum = row.kind === 'del' ? (row.oldLine ?? row.displayLine) : (row.newLine ?? row.displayLine);
                const rowKey = `u:${absIndex}:${side}:${lineNum ?? 'x'}`;
                const anchorComments =
                  lineNum !== undefined ? commentsByAnchor.get(commentAnchorKey(side, lineNum)) ?? [] : [];
                const isComposingHere = Boolean(drafts[rowKey]);
                const hasInlineActivity = isComposingHere || anchorComments.length > 0;

                return (
                  <React.Fragment key={absIndex}>
                    <div
                      ref={focused ? targetRef : undefined}
                      className={`codex-diff-row is-${row.kind}${focused ? ' is-target' : ''}${
                        hasInlineActivity ? ' is-comment-active' : ''
                      }`}
                    >
                      <span
                        className="codex-diff-ln"
                        aria-label={
                          row.displayLine === undefined
                            ? undefined
                            : row.kind === 'del'
                              ? `删除行 ${row.displayLine}`
                              : `第 ${row.displayLine} 行`
                        }
                      >
                        <span className="codex-diff-ln-num">{row.displayLine ?? ''}</span>
                        {canComment && lineNum !== undefined && (
                          <button
                            type="button"
                            className={`codex-diff-add-comment-btn${isComposingHere ? ' is-active' : ''}`}
                            title={isComposingHere ? '取消评论' : `在第 ${side}${lineNum} 行添加本地评论`}
                            aria-label={isComposingHere ? '取消评论' : `在第 ${side}${lineNum} 行添加本地评论`}
                            onClick={(e) => {
                              e.stopPropagation();
                              openComposer(rowKey, side, lineNum, row.text);
                            }}
                          >
                            {isComposingHere ? (
                              <X size={11.5} strokeWidth={2.5} aria-hidden="true" />
                            ) : (
                              <Plus size={16} strokeWidth={2.2} aria-hidden="true" />
                            )}
                          </button>
                        )}
                      </span>
                      <code className="codex-diff-code">
                        {renderCodeLine(row.text, row.segments, row.kind, filePath)}
                      </code>
                    </div>
                    {hasInlineActivity && (
                      <div className="codex-diff-comment-row">
                        <span className="codex-diff-comment-gutter" aria-hidden="true" />
                        <div className="codex-diff-comment-stack">
                          {anchorComments.map((c) => renderSavedCommentCard(c))}
                          {isComposingHere && renderComposeCard(drafts[rowKey])}
                        </div>
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
            </div>
            {start + visible.length < rows.length && (
              <p className="diff-preview-limit">
                后续还有 {rows.length - start - visible.length} 条差异记录。
              </p>
            )}
            {rows.length === 0 && <p className="changes-empty">当前没有可显示的代码行。</p>}
          </>
        ) : (
          <>
            <div className="codex-diff-split-table">
              {visibleSplit.map((row, index) => {
                if (row.kind !== 'pair') {
                  const rowCls =
                    row.kind === 'fold'
                      ? 'codex-diff-fold-row'
                      : row.kind === 'file'
                        ? 'codex-diff-file-row'
                        : 'codex-diff-meta-row';
                  return (
                    <div key={index} className={rowCls}>
                      <span>{row.text}</span>
                    </div>
                  );
                }

                const focused = Boolean(row.left.isTarget || row.right.isTarget);
                const leftLine = row.left.lineNumber;
                const rightLine = row.right.lineNumber;
                const leftRowKey = `s:${index}:L:${leftLine ?? 'x'}`;
                const rightRowKey = `s:${index}:R:${rightLine ?? 'x'}`;
                const leftComments =
                  leftLine !== undefined ? commentsByAnchor.get(commentAnchorKey('L', leftLine)) ?? [] : [];
                const rightComments =
                  rightLine !== undefined ? commentsByAnchor.get(commentAnchorKey('R', rightLine)) ?? [] : [];
                const isComposingLeft = Boolean(drafts[leftRowKey]);
                const isComposingRight = Boolean(drafts[rightRowKey]);
                const leftActive = isComposingLeft || leftComments.length > 0;
                const rightActive = isComposingRight || rightComments.length > 0;
                const splitComments = [...leftComments, ...rightComments];
                const splitHasActivity = leftActive || rightActive;

                return (
                  <React.Fragment key={index}>
                    <div
                      ref={focused ? targetRef : undefined}
                      className="codex-diff-split-row"
                    >
                      <div
                        className={`codex-diff-split-side is-${row.left.kind}${row.left.isTarget ? ' is-target' : ''}${
                          leftActive ? ' is-comment-active' : ''
                        }`}
                      >
                        <span className="codex-diff-ln">
                          <span className="codex-diff-ln-num">{row.left.lineNumber ?? ''}</span>
                          {canComment && leftLine !== undefined && (
                            <button
                              type="button"
                              className={`codex-diff-add-comment-btn${isComposingLeft ? ' is-active' : ''}`}
                              title={isComposingLeft ? '取消评论' : `在第 L${leftLine} 行添加本地评论`}
                              aria-label={isComposingLeft ? '取消评论' : `在第 L${leftLine} 行添加本地评论`}
                              onClick={(e) => {
                                e.stopPropagation();
                                openComposer(leftRowKey, 'L', leftLine, row.left.text);
                              }}
                            >
                              {isComposingLeft ? (
                                <X size={11} strokeWidth={2.5} aria-hidden="true" />
                              ) : (
                                <Plus size={16} strokeWidth={2.2} aria-hidden="true" />
                              )}
                            </button>
                          )}
                        </span>
                        <code className="codex-diff-code">
                          {renderCodeLine(row.left.text, row.left.segments, row.left.kind, filePath)}
                        </code>
                      </div>
                      <div
                        className={`codex-diff-split-side is-${row.right.kind}${row.right.isTarget ? ' is-target' : ''}${
                          rightActive ? ' is-comment-active' : ''
                        }`}
                      >
                        <span className="codex-diff-ln">
                          <span className="codex-diff-ln-num">{row.right.lineNumber ?? ''}</span>
                          {canComment && rightLine !== undefined && (
                            <button
                              type="button"
                              className={`codex-diff-add-comment-btn${isComposingRight ? ' is-active' : ''}`}
                              title={isComposingRight ? '取消评论' : `在第 R${rightLine} 行添加本地评论`}
                              aria-label={isComposingRight ? '取消评论' : `在第 R${rightLine} 行添加本地评论`}
                              onClick={(e) => {
                                e.stopPropagation();
                                openComposer(rightRowKey, 'R', rightLine, row.right.text);
                              }}
                            >
                              {isComposingRight ? (
                                <X size={11} strokeWidth={2.5} aria-hidden="true" />
                              ) : (
                                <Plus size={16} strokeWidth={2.2} aria-hidden="true" />
                              )}
                            </button>
                          )}
                        </span>
                        <code className="codex-diff-code">
                          {renderCodeLine(row.right.text, row.right.segments, row.right.kind, filePath)}
                        </code>
                      </div>
                    </div>
                    {splitHasActivity && (
                      <div className="codex-diff-comment-row is-split">
                        <div className="codex-diff-comment-stack">
                          {splitComments.map((c) => renderSavedCommentCard(c))}
                          {isComposingLeft && renderComposeCard(drafts[leftRowKey])}
                          {isComposingRight && renderComposeCard(drafts[rightRowKey])}
                        </div>
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
            </div>
            {splitRows.length === 0 && <p className="changes-empty">当前没有可显示的代码行。</p>}
          </>
        )}
      </div>
    </>
  );
}
