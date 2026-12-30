import { InputError } from './engine.mjs';
import { blockedQuestionOf } from '../web/lib/question.mjs';
import { redact } from './redact.mjs';

const limits = { text: 4000, label: 300, options: 12, questions: 5 }, blocked = 'answer';
const cut = (text, length = limits.label) => redact(String(text ?? '')).slice(0, length);
// Cards that act, pictures and plans need the chat around them, so those are only pointed to.
const needsItsChat = ({ command, steer, window, setup, approval, review, source, questions }) => Boolean(command || steer || window || setup || approval || review || source) || !questions?.length || questions.length > limits.questions
  || questions.some(({ shows, details, options }) => shows?.length || details || options?.length > limits.options || options?.some(({ showId }) => showId));
// The labels go back as the answer, so one with something hidden in it cannot be offered elsewhere.
const isPlain = questions => questions.every(({ options = [] }) => options.every(({ label }) => cut(label) === label));
const shown = ({ id, question, options }) => ({ id, question: cut(question, limits.text), ...(options?.length && { options: options.map(({ label, description }) => ({ label, ...(description && { description: cut(description) }) })) }) });

export const endedAsking = run => run.status === 'blocked' && Boolean(run.question) && !run.usageLimit;

// The question a chat waits on, and whether it can be answered without opening that chat.
export function askOf(run) {
  const request = run.interactions?.find(({ status }) => status === 'pending');
  if (!request && !endedAsking(run)) return null;
  const questions = request ? request.questions ?? [] : [{ id: blocked, ...blockedQuestionOf(run.question, run.plan) }], open = request ? needsItsChat(request) : run.plan || needsItsChat({ questions });
  const reason = (request?.command ?? request?.steer ?? request?.window ?? request?.setup)?.reason;
  return { id: request?.id ?? 'ended', at: request?.createdAt ?? run.finishedAt, text: cut((reason ?? questions[0]?.question ?? '').replace(/\s+/g, ' ').trim()), ...(!open && isPlain(questions) && { questions: questions.map(shown) }) };
}

export async function answerAsk(live, id, answers) {
  const run = live.engine.get(id), ask = askOf(run);
  if (!ask?.questions) throw new InputError('Open this chat to answer.', 409);
  if (ask.id !== 'ended') return live.interactions.answer(id, { requestId: ask.id, answers });
  const input = answers?.[blocked];
  if (typeof input !== 'string' || !input.trim() || input.length > limits.text) throw new InputError('Write an answer of up to 4,000 characters.');
  return live.followup(id, { input: input.trim() });
}
