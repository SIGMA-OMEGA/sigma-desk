import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Square } from 'lucide-react';
import { encodeBlobToWav16kBase64 } from '../voice-encoding';

// Only one comment may capture audio at a time, including across files.
let recordingOwner: symbol | undefined;

export function DiffCommentEditor({ initialBody, onCancel, onSubmit }: {
  initialBody?: string;
  onCancel: () => void;
  onSubmit: (body: string) => void;
}) {
  const [body, setBody] = useState(initialBody ?? '');
  const [status, setStatus] = useState<'idle' | 'waiting' | 'recording'>('idle');
  const [error, setError] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const owner = useRef(Symbol());
  const trimmed = body.trim();
  const canSubmit = Boolean(trimmed) && status === 'idle';

  useEffect(() => {
    const id = owner.current;
    return () => {
      if (recordingOwner === id) recordingOwner = undefined;
      if (recorder.current) {
        recorder.current.onstop = null;
        recorder.current.stream.getTracks().forEach(track => track.stop());
      }
    };
  }, []);

  const toggleMic = async () => {
    if (recorder.current?.state === 'recording') {
      setStatus('waiting');
      recorder.current.stop();
      return;
    }
    if (recordingOwner) {
      setError('请先结束另一条评论的语音输入');
      return;
    }
    const id = owner.current;
    recordingOwner = id;
    setError('');
    setStatus('waiting');
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (recordingOwner !== id) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const capture = new MediaRecorder(stream);
      recorder.current = capture;
      const chunks: Blob[] = [];
      capture.ondataavailable = event => chunks.push(event.data);
      capture.onstop = async () => {
        capture.stream.getTracks().forEach(track => track.stop());
        recorder.current = null;
        setStatus('waiting');
        try {
          const audio = await encodeBlobToWav16kBase64(new Blob(chunks, { type: capture.mimeType }));
          if (recordingOwner !== id) return;
          const result = await window.piDesktop.transcribeAudio({
            audioBase64: audio.base64, mimeType: audio.mimeType,
          });
          if (recordingOwner !== id) return;
          const text = result.text?.trim();
          if (!result.ok || !text) setError(result.error || '没有识别到语音，请重试');
          else setBody(current => current + text);
          input.current?.focus();
        } catch {
          setError('转写失败，请检查语音设置');
        } finally {
          if (recordingOwner === id) recordingOwner = undefined;
          setStatus('idle');
        }
      };
      capture.start();
      setStatus('recording');
    } catch {
      stream?.getTracks().forEach(track => track.stop());
      if (recordingOwner === id) recordingOwner = undefined;
      setError('无法录音，请检查麦克风权限');
      setStatus('idle');
    }
  };

  const micLabel = status === 'recording' ? '停止录音并转写' : '语音输入评论';
  return (
    <>
      <textarea
        autoFocus
        ref={input}
        className="codex-diff-comment-textarea"
        value={body}
        rows={2}
        onChange={event => setBody(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            if (canSubmit) onSubmit(trimmed);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
        placeholder="添加一条评论..."
      />
      {error && <span role="alert">{error}</span>}
      <div className="codex-diff-comment-actions">
        <button type="button" className="icon-btn-sm" disabled={status === 'waiting'}
          aria-label={micLabel} title={micLabel} onClick={toggleMic}>
          {status === 'waiting' ? <Loader2 size={15} className="spin" /> :
            status === 'recording' ? <Square size={13} fill="currentColor" /> : <Mic size={15} />}
        </button>
        <span className="codex-diff-comment-sep" aria-hidden="true" />
        <button type="button" className="codex-diff-comment-cancel" onClick={onCancel}>取消</button>
        <button type="button" className="codex-diff-comment-submit" disabled={!canSubmit}
          onClick={() => onSubmit(trimmed)}>{initialBody === undefined ? '评论' : '保存'}</button>
      </div>
    </>
  );
}
