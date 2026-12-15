import type { UserQuestion } from './types';

const RECOMMENDED_LABEL_RE =
  /^(?:[（(【\[]\s*(?:推荐|recommended)\s*[）)】\]]\s*)|(?:\s*[（(【\[]\s*(?:推荐|recommended)\s*[）)】\]])$/i;

const QUESTION_NUMBER_PREFIX_RE =
  /^\s*(?:第\s*\d+\s*题[：:、.\s]*|[（(]\s*\d+\s*[)）]\s*|\d+\s*[)）]\s*|\d+\s*、\s*|\d+[.．]\s+)/;

export function stripQuestionNumberPrefix(raw: string): string {
  const cleaned = raw.trim().replace(QUESTION_NUMBER_PREFIX_RE, '').trim();
  return cleaned || raw.trim();
}

export function normalizeUserQuestions(raw: unknown): UserQuestion[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const questions: UserQuestion[] = [];
  for (const entry of raw) {
    if (typeof entry?.id !== 'string' || typeof entry?.question !== 'string' || !entry.question.trim() || seen.has(entry.id)) continue;
    const rawOptions: UserQuestion['options'] = Array.isArray(entry.options)
      ? entry.options
          .filter((option: any) => typeof option?.label === 'string' && option.label.trim())
          .map((option: any) => {
            const label = option.label.trim();
            const isRec = option.recommended === true || RECOMMENDED_LABEL_RE.test(label);
            return {
              label,
              ...(typeof option.description === 'string' ? { description: option.description } : {}),
              ...(isRec ? { recommended: true } : {}),
            };
          })
      : [];
    const recIdx = rawOptions.findIndex((opt) => opt.recommended);
    const options: UserQuestion['options'] = rawOptions.map((opt, idx) =>
      idx === recIdx ? opt : { label: opt.label, ...(opt.description !== undefined ? { description: opt.description } : {}) }
    );
    if (recIdx > 0) {
      const [recOption] = options.splice(recIdx, 1);
      options.unshift(recOption);
    }
    seen.add(entry.id);
    questions.push({
      id: entry.id,
      header: typeof entry.header === 'string' ? entry.header : undefined,
      question: stripQuestionNumberPrefix(entry.question),
      options,
      allowCustom: entry.isOther === true || !options.length,
      secret: entry.isSecret === true,
    });
  }
  return questions;
}

export function piUserQuestion(title: unknown): UserQuestion[] {
  const prefix = 'SigmaDesk.question:';
  if (typeof title !== 'string' || !title.startsWith(prefix)) return [];
  try {
    const payload = JSON.parse(title.slice(prefix.length));
    if (Array.isArray(payload?.questions)) {
      return normalizeUserQuestions(payload.questions.map((question: unknown, index: number) => ({
        ...(question && typeof question === 'object' ? question : {}),
        id: `q${index + 1}`,
        isOther: true,
      })));
    }
    return normalizeUserQuestions([{ ...payload, id: 'answer', isOther: payload?.isOther !== false }]);
  } catch {
    return [];
  }
}

export function readQuestionAnswers(questions: UserQuestion[], raw: unknown) {
  if (!raw || typeof raw !== 'object') return null;
  const result = Object.create(null) as Record<string, { answers: string[] }>;
  for (const question of questions) {
    const entry = (raw as Record<string, { answers?: unknown }>)[question.id];
    if (!Array.isArray(entry?.answers) || entry.answers.length > 1) return null;
    if (entry.answers.length === 0) {
      result[question.id] = { answers: [] };
      continue;
    }
    const [value] = entry.answers;
    if (typeof value !== 'string' || !value.trim() || value.length > 4000) return null;
    if (!question.allowCustom && !question.options.some((option) => option.label === value)) return null;
    result[question.id] = { answers: [value] };
  }
  return result;
}
