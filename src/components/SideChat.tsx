import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, ArrowUpRight, Square, X } from 'lucide-react';
import { ChatTextActions } from './ChatTextActions';
import { ExtensionUIDialog } from './ExtensionUIDialog';
import { MessageItem } from './MessageItem';
import type { ThreadRuntimeData } from '../types/pi';

interface SideChatProps {
  quote: string;
  runtime?: ThreadRuntimeData;
  onSend: (question: string) => Promise<void>;
  onAbort: () => void;
  onRespond: (response: Record<string, unknown>) => Promise<boolean>;
  onCopy: (text: string) => void;
  onOpenChat?: () => void;
  onClose: () => void;
}

export function SideChat({ quote, runtime, onSend, onAbort, onRespond, onCopy, onOpenChat, onClose }: SideChatProps) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const followOutput = useRef(true);
  const streaming = Boolean(runtime?.isStreaming);
  const waitingQuestion = runtime?.pendingDialogs[0];

  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    if (followOutput.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [runtime]);

  const send = async () => {
    const question = draft.trim();
    if (!question || sending || streaming) return;
    setSending(true);
    setError('');
    setDraft('');
    try {
      await onSend(question);
    } catch (err) {
      setDraft(question);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
      input.current?.focus();
    }
  };

  return (
    <section className="side-chat-pane" aria-label="侧边聊天">
      <header className="side-chat-header">
        <h2>侧边聊天</h2>
        {onOpenChat && <button className="icon-btn-sm" type="button" onClick={onOpenChat} title="在主区域打开会话" aria-label="在主区域打开会话"><ArrowUpRight size={16} /></button>}
        <button className="icon-btn-sm" type="button" onClick={onClose} title="关闭侧边聊天" aria-label="关闭侧边聊天"><X size={16} /></button>
      </header>
      <div className="side-chat-scroll" ref={scroll} onScroll={(event) => {
        const elm = event.currentTarget;
        followOutput.current = elm.scrollHeight - elm.scrollTop - elm.clientHeight < 56;
      }}>
        {!runtime?.messages.length && <blockquote className="side-chat-quote">{quote}</blockquote>}
        <ChatTextActions onCopy={onCopy} className="side-chat-messages">
          {runtime?.messages.map((message) => <MessageItem key={message.id} message={message} onCopy={onCopy} />)}
        </ChatTextActions>
        {streaming && runtime?.messages.at(-1)?.role === 'user' && <p className="chat-awaiting-reply" role="status">正在等待回复…</p>}
      </div>
      {waitingQuestion && <ExtensionUIDialog request={waitingQuestion} onRespond={onRespond} />}
      {error && <p className="voice-model-error" role="alert">{error}</p>}
      <form className="side-chat-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <textarea ref={input} value={draft} rows={2} disabled={sending || streaming} aria-label="侧边聊天问题"
          placeholder="针对选中的文字提问" onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void send();
          }} />
        {streaming ? <button className="icon-btn-sm" type="button" onClick={onAbort} title="停止" aria-label="停止"><Square size={15} /></button>
          : <button className="icon-btn-sm" type="submit" disabled={sending || !draft.trim()} title="发送" aria-label="发送"><ArrowUp size={17} /></button>}
      </form>
    </section>
  );
}
