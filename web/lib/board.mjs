import { blockedQuestionOf, answerOptions, remainingOptions, remainingQuestion } from './question.mjs';
import { openNetworkAsk, networkQuestion } from '../../src/network-ask.mjs';
import { openRemaining, openYours } from '../../src/remaining.mjs';
import { retryInput } from '../../src/retry-input.mjs';
import { isBack, pullRequestState } from '../../src/board-state.mjs';
export * from '../../src/board-state.mjs';


function requestAsk(request) {
  if (request.command) return { kind: 'open', text: request.command.reason };
  const card = request.steer ?? request.window ?? request.setup;
  if (card) return { kind: 'open', text: card.reason };
  if (request.questions?.length !== 1) return { kind: 'open', text: 'The agent has several questions.' };
  const [question] = request.questions;
  return { kind: 'request', requestId: request.id, questionId: question.id, text: question.question, options: answerOptions(question.options).map(option => ({ label: option.text, value: option.label, recommended: option.recommended })) };
}

function blockedAsk(text, plan) {
  const parsed = blockedQuestionOf(text, plan);
  return { kind: 'followup', text: parsed.question.split('\n').find(line => line.trim()) ?? parsed.question, options: answerOptions(parsed.options).map(option => ({ label: option.text, value: option.text, recommended: option.recommended })) };
}

const pullRequestAsks = {
  closed: pr => [`Pull request #${pr.number} was closed without merging.`],
  conflicts: pr => [`Pull request #${pr.number} conflicts with ${pr.baseRefName ?? 'its base branch'}.`, 'Resolve conflicts', 'conflicts'],
  changes: pr => [`Changes were requested on pull request #${pr.number}.`, 'Address review', 'review'],
  ci: (pr, ci) => [`CI failed on pull request #${pr.number}${ci.failing?.length ? `: ${ci.failing.join(', ')}` : ''}.`, 'Fix CI', 'ci'],
};

function pullRequestAsk({ pr, ci }, state) {
  const [text, label, reason] = pullRequestAsks[state](pr, ci);
  return { kind: 'delivery', text, url: pr.url, options: label ? [{ label, value: reason, reason, recommended: true }] : [], markDone: true };
}

// What the Needs decision row asks, and which answers send without opening the task.
export function askOf(latest) {
  if (isBack(latest)) return { kind: 'open', text: { due: 'It is time for this.', missed: 'This did not run when it should have.', stuck: 'This could not start by itself.' }[latest.parked.state] };
  if (latest.pendingRequest) return requestAsk(latest.pendingRequest);
  if (openNetworkAsk(latest)) { const asked = networkQuestion(latest.networkAsk); return { kind: 'followup', text: asked.question, options: answerOptions(asked.options).map(option => ({ label: option.text, value: option.text, action: option.action, recommended: option.recommended })) }; }
  if (latest.status === 'blocked' && latest.question) return blockedAsk(latest.question, latest.plan);
  const asks = openRemaining(latest) && latest.remaining.asks || openYours(latest) && latest.yours.asks;
  if (asks) return { kind: 'followup', text: asks, options: [], markDone: true };
  if (openRemaining(latest)) return { kind: 'followup', text: remainingQuestion, options: answerOptions(remainingOptions).map(option => ({ label: option.text, value: option.value, action: option.action, recommended: option.recommended, quiet: option.quiet })) };
  const pullRequest = pullRequestState(latest);
  if (pullRequestAsks[pullRequest]) return pullRequestAsk(latest.delivery, pullRequest);
  if (latest.pushProblem) return { kind: 'open', text: latest.pushProblem.message };
  if (openYours(latest)) return { kind: 'followup', yours: true, text: latest.yours.items[0], options: [], markDone: true };
  const options = latest.resumable ? [{ label: 'Retry', value: retryInput, recommended: true }] : [];
  return { kind: 'followup', text: latest.reason ?? '', options, markDone: true };
}

export const recommendedFirst = options => options.some(option => option.recommended) ? options : options.map((option, index) => ({ ...option, recommended: index === 0 }));
