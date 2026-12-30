import { orderPanels, panelOf } from './panels.mjs';

export const layoutModes = ['default', 'vibe', 'technical'];

const policies = {
  default: { order: ['chat', 'changes', 'live'], open: ['chat'], lead: 'walkthrough', ratio: 0.56, diff: 'ready', browser: 'take', handBack: true, keepBrowser: false, question: 'chat', activity: true, games: false },
  vibe: { order: ['live', 'chat', 'games', 'changes'], open: ['chat', 'games'], lead: 'walkthrough', ratio: 0.6, diff: 'manual', browser: 'gentle', handBack: false, keepBrowser: true, question: 'bar', activity: false, games: true },
  technical: { order: ['changes', 'chat', 'live'], open: ['chat'], lead: 'diff', ratio: 0.58, diff: 'changes', browser: 'stack', handBack: false, keepBrowser: false, question: 'chat', activity: true, games: false },
};

export const managedTiles = ['changes', 'live'];
export const layoutPolicy = mode => policies[mode] ?? policies.default;

export function relevantViews(policy, { canDiff, hasChanges, checks, driving, browsed }) {
  const relevant = { chat: true, diff: policy.diff === 'manual' ? canDiff : hasChanges, checks, browser: driving || (policy.keepBrowser && browsed), games: policy.games };
  return Object.keys(relevant).filter(view => relevant[view]);
}

export const diffWanted = (policy, status, hasChanges) => hasChanges && (policy.diff === 'changes' || (policy.diff === 'ready' && status === 'ready'));

// Each automation event maps to tile actions, so the run page and the settings preview cannot disagree.
export function layoutReaction(policy, event, { full = null, busy = false } = {}) {
  if (event === 'diff') return policy.diff === 'changes' ? [['focus', 'changes']] : policy.diff === 'ready' ? [['open', 'changes']] : [];
  if (event === 'browse') return policy.browser === 'stack' || (policy.browser === 'gentle' && (full || busy)) ? [['open', 'browser']] : [['full', 'browser']];
  if (event === 'said') return policy.handBack && full === 'browser' ? [['exitFull'], ['show', 'chat']] : [];
  if (event === 'question') return policy.question === 'bar' ? [] : [...(full && full !== 'chat' ? [['exitFull']] : []), ['show', 'chat']];
  if (event === 'browsed') return policy.keepBrowser ? [] : [...(full === 'browser' ? [['exitFull']] : []), ['close', 'browser']];
  return [];
}

export const previewSteps = ['Working', 'Writes code', 'Drives the browser', 'Replies', 'Asks a question', 'Keeps going', 'Ready to review'];
const stepEvents = [[], [], ['browse'], ['said'], ['browsed', 'question'], [], ['diff']];
const technicalDiffStep = 1;

function applyPreview(state, [action, view]) {
  const open = new Set(state.open), tile = panelOf(view);
  if (action === 'focus') return { ...state, order: [tile, ...state.order.filter(item => item !== tile)], open: [...open.add(tile)] };
  if (action === 'open') return { ...state, open: [...open.add(tile)] };
  if (action === 'full') return { ...state, full: view, open: [...open.add(tile)] };
  if (action === 'exitFull') return { ...state, full: null };
  if (action === 'show') return { ...state, full: state.full ? view : null, open: [...open.add(tile)] };
  open.delete(tile);
  return { ...state, open: [...open], full: state.full === view ? null : state.full };
}

// A scripted run for the settings preview: which tiles show, which fills the run area, and whether the answer bar is up.
export function previewLayout(mode, step) {
  const policy = layoutPolicy(mode);
  const ready = step === previewSteps.length - 1;
  let state = { order: policy.order, open: policy.open, full: null };
  for (let index = 0; index <= step; index++) {
    const events = index === technicalDiffStep && policy.diff === 'changes' ? ['diff'] : stepEvents[index];
    for (const event of events) for (const action of layoutReaction(policy, event, { full: state.full })) state = applyPreview(state, action);
  }
  const available = orderPanels(policy.order, relevantViews(policy, { canDiff: true, hasChanges: step >= 1, checks: ready, driving: step === 2 || step === 3, browsed: step >= 2 }));
  if (ready) return { visible: ['changes'], available, ratio: policy.ratio, bar: false, asking: false };
  const visible = state.full && available.includes(panelOf(state.full)) ? [panelOf(state.full)] : state.order.filter(tile => available.includes(tile) && state.open.includes(tile));
  return { visible: visible.length ? visible : ['chat'], available, ratio: policy.ratio, bar: step === 4 && policy.question === 'bar', asking: step === 4 };
}
