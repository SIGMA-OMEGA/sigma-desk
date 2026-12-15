import React, { useEffect, useId, useRef, useState } from 'react';
import { ShieldAlert, Check, X, MessageCircleQuestion, ChevronLeft, ChevronRight, PencilLine, Mic, Square, Loader2 } from 'lucide-react';
import type { ExtensionUIDialogRequest } from '../types/pi';

interface ExtensionUIDialogProps {
  request: ExtensionUIDialogRequest;
  onRespond: (response: Record<string, any>) => Promise<boolean>;
  questionVoice?: {
    status: 'idle' | 'starting' | 'recording' | 'transcribing';
    disabled: boolean;
    toggle: (draft: string, onText: (text: string) => void, focus: () => void) => void;
  };
}

function localizeDialogOptionLabel(raw: string): string {
  const s = raw.trim();
  if (/[\u4e00-\u9fa5]/.test(s)) return s;
  const lower = s.toLowerCase();
  if (/^(allow\s+once|allow|approve|accept|yes|confirm|ok|permit)$/i.test(lower)) return '允许本次';
  if (/^(allow\s+always|always\s+allow|allow\s+for\s+(this\s+)?session|allow\s+all|yes,?\s*always)$/i.test(lower))
    return '本会话始终允许';
  if (/^(reject\s+once|reject|deny|decline|no|disallow)$/i.test(lower)) return '拒绝本次';
  if (/^(reject\s+always|always\s+reject|always\s+deny|never\s+allow)$/i.test(lower)) return '始终拒绝';
  if (/^(cancel|abort|stop)$/i.test(lower)) return '取消';
  if (/^(continue|proceed)$/i.test(lower)) return '继续执行';
  if (/^skip$/i.test(lower)) return '跳过';
  if (/^retry$/i.test(lower)) return '重试';
  return s;
}

function getOptionButtonVariant(label: string): string {
  if (/^(允许本次|允许|确认|继续执行|重试)$/.test(label)) return 'btn btn-blue';
  if (/始终允许|本会话始终允许|当前工作区始终允许/.test(label)) return 'btn';
  if (/拒绝|始终拒绝/.test(label)) return 'btn btn-danger';
  return 'btn';
}

const RECOMMENDED_PREFIX_RE = /^[（(【\[]\s*(?:推荐|recommended)\s*[）)】\]]\s*/i;
const RECOMMENDED_SUFFIX_RE = /\s*[（(【\[]\s*(?:推荐|recommended)\s*[）)】\]]$/i;
const QUESTION_NUMBER_PREFIX_RE =
  /^\s*(?:第\s*\d+\s*题[：:、.\s]*|[（(]\s*\d+\s*[)）]\s*|\d+\s*[)）]\s*|\d+\s*、\s*|\d+[.．]\s+)/;

function formatQuestionHeadingText(raw: string): string {
  const cleaned = raw.trim().replace(QUESTION_NUMBER_PREFIX_RE, '').trim();
  return cleaned || raw.trim();
}

function formatQuestionOptionDisplay(option: { label: string; recommended?: boolean }): {
  isRecommended: boolean;
  displayLabel: string;
} {
  const raw = option.label.trim();
  const hasMarker = RECOMMENDED_PREFIX_RE.test(raw) || RECOMMENDED_SUFFIX_RE.test(raw);
  const isRecommended = Boolean(option.recommended || hasMarker);
  if (!isRecommended) {
    return { isRecommended: false, displayLabel: raw };
  }
  const cleaned = raw
    .replace(RECOMMENDED_PREFIX_RE, '')
    .replace(RECOMMENDED_SUFFIX_RE, '')
    .trim();
  return {
    isRecommended: true,
    displayLabel: cleaned || raw,
  };
}

function UserQuestionCard({ request, onRespond, questionVoice }: ExtensionUIDialogProps) {
  const questions = request.questions ?? [];
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState(new Map<string, string | null>());
  const [drafts, setDrafts] = useState(new Map<string, string>());
  const [detailQuestionId, setDetailQuestionId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [retry, setRetry] = useState(false);
  const responseInFlight = useRef(false);
  const cardRef = useRef<HTMLElement>(null);
  const customInputRef = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const question = questions[step];
  const isLast = step === questions.length - 1;
  const voiceBusy = Boolean(questionVoice && questionVoice.status !== 'idle');
  const answerLocked = submitting || voiceBusy;

  useEffect(() => {
    cardRef.current?.focus({ preventScroll: true });
  }, [step]);

  if (!question) return null;
  const draft = drafts.get(question.id) ?? '';
  const showDetails = detailQuestionId === question.id;

  function updateDraft(value: string) {
    setDrafts((previous) => new Map(previous).set(question.id, value));
    setRetry(false);
  }

  async function respond(payload: Record<string, unknown>) {
    if (responseInFlight.current) return;
    responseInFlight.current = true;
    setSubmitting(true);
    if (!(await onRespond({ id: request.id, ...payload }))) {
      responseInFlight.current = false;
      setSubmitting(false);
      setRetry(!payload.cancelled);
    }
  }

  function submit(completedAnswers: Map<string, string | null>) {
    const answers = Object.fromEntries(
      Array.from(completedAnswers, ([id, value]) => [id, { answers: value === null ? [] : [value] }]),
    );
    void respond({ answers });
  }

  function answer(value: string | null, discardDraft = false) {
    if (value === '' || answerLocked || responseInFlight.current) return;
    const next = new Map(answers).set(question.id, value);
    if (discardDraft && drafts.has(question.id)) {
      const nextDrafts = new Map(drafts);
      nextDrafts.delete(question.id);
      setDrafts(nextDrafts);
    }
    setAnswers(next);
    setRetry(false);
    if (isLast) submit(next);
    else setStep(step + 1);
  }

  return (
    <section
      ref={cardRef}
      className="agent-question-card"
      aria-labelledby={headingId}
      aria-busy={submitting}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.target instanceof HTMLInputElement || event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
        if (!/^[1-9]$/.test(event.key)) return;
        const option = question.options[Number(event.key) - 1];
        if (option) {
          event.preventDefault();
          if (!event.repeat) answer(option.label, true);
        }
      }}
    >
      <header className="agent-question-header">
        <span className="agent-question-title"><MessageCircleQuestion size={15} />问答</span>
        <div className="agent-question-nav">
          {questions.length > 1 && (
            <>
              <span className="agent-question-count" aria-live="polite">第 {step + 1} / {questions.length} 题</span>
              <button type="button" aria-label="上一题" disabled={answerLocked || step === 0} onClick={() => setStep(step - 1)}><ChevronLeft size={16} /></button>
              <button type="button" aria-label="下一题" disabled={answerLocked || isLast || !answers.has(question.id)} onClick={() => setStep(step + 1)}><ChevronRight size={16} /></button>
            </>
          )}
          <button type="button" aria-label="取消回答" disabled={submitting} onClick={() => void respond({ cancelled: true })}><X size={16} /></button>
        </div>
      </header>
      <div className="agent-question-body" key={question.id}>
        <div className="agent-question-prompt">
          <h3 id={headingId}>
            {questions.length > 1 && (
              <span className="agent-question-num" aria-hidden="true">
                {step + 1}.
              </span>
            )}
            {formatQuestionHeadingText(question.question)}
          </h3>
          {question.options.some((option) => option.description) && (
            <button
              className="agent-question-details"
              type="button"
              aria-expanded={showDetails}
              onClick={() => setDetailQuestionId(showDetails ? null : question.id)}
            >
              选项说明
            </button>
          )}
        </div>
        {question.options.map((option, index) => {
          const { isRecommended, displayLabel } = formatQuestionOptionDisplay(option);
          return (
            <button
              className={`agent-question-option${isRecommended ? ' is-recommended' : ''}`}
              type="button"
              key={index}
              disabled={answerLocked}
              aria-pressed={answers.get(question.id) === option.label}
              aria-keyshortcuts={index < 9 ? String(index + 1) : undefined}
              title={showDetails ? undefined : option.description}
              onClick={(event) => { if (event.detail <= 1) answer(option.label, true); }}
            >
              {index < 9 && <kbd aria-hidden="true">{index + 1}</kbd>}
              <span>
                {displayLabel}
                {isRecommended && <span className="agent-question-rec">（推荐）</span>}
                {showDetails && option.description && <small>{option.description}</small>}
              </span>
            </button>
          );
        })}
      </div>
      <div className="agent-question-footer">
        {question.allowCustom && (
          <label className="agent-question-custom">
            <PencilLine size={15} aria-hidden="true" />
            <input
              ref={customInputRef}
              aria-label={question.options.length ? '自填答案' : '你的回答'}
              type={question.secret ? 'password' : 'text'}
              autoComplete="off"
              maxLength={4000}
              placeholder={question.options.length ? '填写自己的答案' : '输入你的回答'}
              value={draft}
              disabled={submitting}
              onChange={(event) => updateDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.repeat) {
                  event.preventDefault();
                  answer(draft.trim());
                }
              }}
            />
          </label>
        )}
        <div className="agent-question-actions">
          {questionVoice && question.allowCustom && !question.secret && (
            <button
              type="button"
              className="btn agent-question-mic"
              aria-label={questionVoice.status === 'recording' ? '停止听写' : '语音回答'}
              title={questionVoice.status === 'recording' ? '停止听写' : '语音回答'}
              disabled={submitting || questionVoice.disabled || (voiceBusy && questionVoice.status !== 'recording')}
              onClick={() => questionVoice.toggle(draft, updateDraft, () => customInputRef.current?.focus())}
            >
              {questionVoice.status === 'recording' ? <Square size={13} /> : voiceBusy ? <Loader2 size={14} className="spin" /> : <Mic size={14} />}
            </button>
          )}
          <button type="button" className="btn agent-question-skip" disabled={answerLocked} onClick={() => answer(null, true)}>跳过</button>
          {(question.allowCustom || retry) && (
            <button
              type="button"
              className="btn agent-question-continue"
              disabled={answerLocked || (!draft.trim() && !retry)}
              onClick={() => retry ? submit(answers) : answer(draft.trim())}
            >
              {retry ? '重试' : isLast ? '发送' : '继续'}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

export const ExtensionUIDialog: React.FC<ExtensionUIDialogProps> = ({ request, onRespond, questionVoice }) => {
  const [textVal, setTextVal] = useState(request.prefill ?? '');
  if (request.method === 'question') return <UserQuestionCard request={request} onRespond={onRespond} questionVoice={questionVoice} />;

  return (
    <div
      style={{
        marginBottom: 10,
        background: 'var(--bg-elevated)',
        border: '1px solid var(--border-focus)',
        borderRadius: 13,
        padding: '12px 14px',
        boxShadow: 'var(--shadow-popover)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <ShieldAlert size={16} color="var(--accent-blue)" />
        <span style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--text-primary)' }}>
          {request.title || '需要你的确认'}
        </span>
      </div>

      {request.message && (
        <div
          style={{
            fontSize: 12.6,
            color: 'var(--text-secondary)',
            marginBottom: 10,
            whiteSpace: 'pre-wrap',
            lineHeight: 1.55,
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border-hairline)',
            borderRadius: 8,
            padding: '8px 10px',
            maxHeight: 180,
            overflowY: 'auto',
          }}
        >
          {request.message}
        </div>
      )}

      {request.method === 'confirm' && (
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            className="btn btn-blue"
            onClick={() => onRespond({ id: request.id, confirmed: true })}
          >
            <Check size={14} />
            <span>允许 / 确认</span>
          </button>
          <button
            className="btn"
            onClick={() => onRespond({ id: request.id, confirmed: false })}
          >
            <X size={14} />
            <span>拒绝</span>
          </button>
        </div>
      )}

      {request.method === 'select' && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
          {(request.options ?? []).map((opt) => {
            const label = localizeDialogOptionLabel(opt);
            return (
              <button
                key={opt}
                className={getOptionButtonVariant(label)}
                onClick={() => onRespond({ id: request.id, value: opt })}
              >
                {label}
              </button>
            );
          })}
          <button
            className="btn"
            onClick={() => onRespond({ id: request.id, cancelled: true })}
          >
            取消
          </button>
        </div>
      )}

      {(request.method === 'input' || request.method === 'editor') && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {request.method === 'editor' ? (
            <textarea
              className="textarea-field"
              rows={4}
              value={textVal}
              onChange={(e) => setTextVal(e.target.value)}
            />
          ) : (
            <input
              className="input-field"
              autoFocus
              value={textVal}
              placeholder={request.placeholder || '请输入内容…'}
              onChange={(e) => setTextVal(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  onRespond({ id: request.id, value: textVal });
                }
              }}
            />
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn btn-blue"
              onClick={() => onRespond({ id: request.id, value: textVal })}
            >
              提交
            </button>
            <button
              className="btn"
              onClick={() => onRespond({ id: request.id, cancelled: true })}
            >
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
