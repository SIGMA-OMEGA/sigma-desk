import { extractFileName } from './file-deliverables';

export interface DiffReviewComment {
  id: string;
  filePath: string;
  side: 'L' | 'R';
  line: number;
  codeLine: string;
  body: string;
  createdAt: number;
}

/**
 * Formats the location header shown on the right side of a Codex-style inline comment card
 * (e.g. "第 L44 行的本地评论").
 */
export function formatDiffCommentLocation(side: 'L' | 'R', line: number): string {
  return `第 ${side}${line} 行的本地评论`;
}

/**
 * Compact location badge for composer pills and review summaries (e.g. "cart_celebration.py:L44").
 */
export function formatDiffCommentBadge(
  comment: Pick<DiffReviewComment, 'filePath' | 'side' | 'line'>
): string {
  const baseName = extractFileName(comment.filePath) || comment.filePath;
  return `${baseName}:${comment.side}${comment.line}`;
}

/**
 * Serializes pending inline diff comments (plus optional follow-up text) into a structured
 * Markdown prompt block for the assistant.
 */
export function formatDiffCommentsForPrompt(
  comments: readonly DiffReviewComment[],
  extraInstruction?: string
): string {
  const cleanExtra = (extraInstruction || '').trim();
  if (comments.length === 0) return cleanExtra;

  const blocks = comments.map((comment) => {
    const trimmedCode = comment.codeLine.trim();
    const header = `- **${comment.filePath}**（${formatDiffCommentLocation(comment.side, comment.line)}）`;
    const quote = trimmedCode ? `\n  > \`${trimmedCode.replace(/`/g, "'")}\`` : '';
    const commentBody = comment.body
      .trim()
      .split(/\r?\n/)
      .map((line) => `  ${line}`)
      .join('\n');
    return `${header}${quote}\n${commentBody}`;
  });

  const reviewSection = `以下是我在代码差异中标注的本地评论：\n\n${blocks.join('\n\n')}`;
  if (cleanExtra) {
    return `${reviewSection}\n\n${cleanExtra}`;
  }
  return `${reviewSection}\n\n请根据以上代码审阅评论进行修改或回复。`;
}
