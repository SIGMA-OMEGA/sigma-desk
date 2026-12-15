export const LIVE_PROGRESS_INSTRUCTIONS = [
  'Use the user’s language for progress and replies unless they request another language.',
  'For work that uses tools, send 1–2 brief user-visible progress sentences before the first tool batch.',
  'For multi-step work, when a native planning tool is available, publish the initial checklist before any operational tools, including preliminary reads. Mark the first step active and later steps pending.',
  'Send another brief update at meaningful phase changes or findings. Group routine tool calls without extra narration.',
  'Use the commentary channel when available, then deliver the outcome in the final reply.',
].join(' ');

type TextPhase = 'commentary' | 'partial_answer' | 'final_answer';
type TextBlock = { type: 'text'; text: string; sigmaPhase?: TextPhase };
type ThoughtBlock = { type: 'thinking'; thinking: string };
type ToolBlock = { type: 'toolCall'; id: string; name: string; arguments: Record<string, unknown> };
type TurnBlock = TextBlock | ThoughtBlock | ToolBlock;

interface ToolMetadata {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

function readPhase(phase: unknown): TextPhase | undefined {
  if (phase === 'commentary' || phase === 'partial_answer' || phase === 'final_answer') return phase;
}

export class ExternalTurnContent {
  private readonly blocks: Array<TextBlock | ThoughtBlock | ToolMetadata> = [];
  private readonly messages = new Map<string, TextBlock>();

  startMessage(id: string, phase: unknown) {
    if (this.messages.has(id)) return;
    const block: TextBlock = { type: 'text', text: '', sigmaPhase: readPhase(phase) };
    this.messages.set(id, block);
    this.blocks.push(block);
  }

  appendText(delta: string, id?: string) {
    let block = id ? this.messages.get(id) : this.blocks.at(-1);
    if (!block || !('type' in block) || block.type !== 'text') {
      block = { type: 'text', text: '' };
      if (id) this.messages.set(id, block);
      this.blocks.push(block);
    }
    block.text += delta;
    return id && block.sigmaPhase === 'commentary'
      ? { type: 'commentary_delta', itemId: id, delta }
      : { type: 'text_delta', delta };
  }

  completeMessage(id: string, text: string, phase: unknown) {
    this.startMessage(id, phase);
    const block = this.messages.get(id)!;
    const streamedText = block.text;
    const streamedAsCommentary = block.sigmaPhase === 'commentary';
    block.sigmaPhase = readPhase(phase) ?? block.sigmaPhase;
    block.text = text || streamedText;
    if (block.sigmaPhase === 'commentary') {
      return {
        type: 'commentary_end',
        itemId: id,
        content: block.text,
        pendingText: streamedAsCommentary ? '' : streamedText,
      };
    }
    const delta = block.text.startsWith(streamedText) ? block.text.slice(streamedText.length) : '';
    if (delta) return { type: 'text_delta', delta };
  }

  appendThinking(delta: string) {
    const last = this.blocks.at(-1);
    if (last && 'type' in last && last.type === 'thinking') last.thinking += delta;
    else this.blocks.push({ type: 'thinking', thinking: delta });
  }

  addTool(tool: ToolMetadata) {
    this.blocks.push(tool);
  }

  toContent(): TurnBlock[] {
    return this.blocks.flatMap((block): TurnBlock[] => {
      if (!('type' in block)) {
        return [{ type: 'toolCall', id: block.id, name: block.name, arguments: block.args }];
      }
      return (block.type === 'text' ? block.text : block.thinking).trim() ? [{ ...block }] : [];
    });
  }
}
