import { sentWork } from '../../src/chat-projects.mjs';
import { desktopBrief } from '../../src/briefing.mjs';
import { workflowKey } from '../../src/workflow-definition.mjs';
import { boardView } from './board.mjs';
import { needsOf } from './needs.mjs';

export const defaultVolume = 60;

export const trayLimit = 5;

export const clampVolume = value => Number.isFinite(Number(value)) && String(value).trim() !== '' ? Math.min(100, Math.max(0, Math.round(Number(value)))) : defaultVolume;

const runKey = entry => `${entry.state}:${entry.key}:${entry.latest.id}`;

const askKey = entry => 'decision:' + entry.key + ':' + entry.latest.id;

const sentKey = ({ id, progress }) => `decision:device-${id}:${progress?.run?.question?.id ?? progress?.phase ?? 'failed'}`;

const chatName = entry => entry.item?.title ?? entry.title ?? entry.latest.title;

const waitingOf = asks => ({ titles: new Map(asks.map(({ key, title }) => [key, title])), links: new Map(asks.map(({ key, href }) => [key, href])) });

// News from a workflow is announced once. It does not wait for an answer, so it is not counted.
function workflowNews({ workflows = [], workflowChecks = {} }) {
  return workflows.flatMap(w => {
    const check = workflowChecks[workflowKey(w)], tells = check?.told && (w.notify === 'always' || w.notify !== 'never' && check.attention === 2);
    return tells ? [{ key: `decision:workflow-${check.id}`, title: check.message, href: check.run ? `/chat/${check.run}` : '/workflows' }] : [];
  });
}

// A failed chat of this device is counted as waiting already. Anything else that broke is only told about, once.
const failures = state => needsOf('broken', state).filter(item => item.origin || item.kind !== 'chat').map(item => ({ key: `decision:broken-${item.id}`, title: `${item.title} failed`, href: '/' }));

export function attentionOf({ runs = [], board = {}, desktop, devices, ...rest }) {
  if (desktop) {
    const { decisions } = desktopBrief(boardView({ runs, board }));
    const waiting = [...decisions.map(entry => ({ key: askKey(entry), title: chatName(entry), href: `/chat/${entry.latest.id}` })),
      ...sentWork(devices?.chats).asking.map(chat => ({ key: sentKey(chat), title: chat.title, href: `/shared/${chat.chat ?? chat.id}` }))];
    const announced = [...waiting, ...workflowNews(rest), ...failures({ devices, ...rest })];
    return { count: waiting.length, decisions: waiting.length, asks: new Set(announced.map(({ key }) => key)), ...waitingOf(announced) };
  }
  const { decision, review } = boardView({ runs, board });
  const waiting = decision.filter(entry => entry.state === 'decision').map(entry => ({ key: runKey(entry), title: chatName(entry), href: `/runs/${entry.latest.id}` }));
  return { count: decision.length + review.length, decisions: decision.length, asks: new Set([...waiting.map(({ key }) => key), ...review.map(runKey)]), ...waitingOf(waiting) };
}

export function trayOf({ runs = [], board = {} }) {
  const view = boardView({ runs, board });
  return [['decision', 'Needs you'], ['review', 'Ready for review'], ['active', 'Running']]
    .map(([state, label]) => ({ state, label, total: view[state].length, entries: view[state].slice(0, trayLimit) }))
    .filter(section => section.total > 0);
}

export function attentionTitle(base, { count, decisions, titles }) {
  if (count <= 0) return base;
  if (decisions <= 0) return `${count} to review · dispatch`;
  const [name] = titles.values();
  return `${decisions === 1 ? `${name ?? 'A task'} needs you` : `${decisions} need you`} · dispatch`;
}

export function newAskKind(before, now) {
  if (before === null) return null;
  const fresh = [...now].filter(ask => !before.has(ask));
  if (fresh.some(ask => ask.startsWith('decision:'))) return 'decision';
  return fresh.length > 0 ? 'review' : null;
}

export function newAskTitle(before, now, titles = new Map()) {
  const fresh = before === null ? [] : [...now].filter(ask => !before.has(ask) && titles.has(ask));
  if (fresh.length < 2) return titles.get(fresh[0]) ?? '';
  return `${titles.get(fresh[0])} and ${fresh.length - 1} more`;
}

export function newNotice(before, now, { titles, links }) {
  const fresh = before === null ? [] : [...now].filter(ask => !before.has(ask) && titles.has(ask));
  if (!fresh.length) return null;
  return { body: newAskTitle(before, now, titles).slice(0, 200), tag: fresh[0], href: fresh.length === 1 ? links.get(fresh[0]) : '/' };
}

export const hasNewAsk = (before, now) => newAskKind(before, now) !== null;

export function attentionIcon(base, decisions, flashed = false) {
  if (decisions <= 0) return base;
  const label = decisions > 9 ? '9+' : String(decisions), size = label.length > 1 ? 27 : 34, [ground, ink] = flashed ? ['#fff', '#e5484d'] : ['#e5484d', '#fff'];
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'><rect x='1' y='1' width='38' height='38' rx='10' fill='${ground}'/><text x='20' y='20' dy='.36em' text-anchor='middle' font-family='sans-serif' font-weight='700' font-size='${size}' fill='${ink}'>${label}</text></svg>`)}`;
}
