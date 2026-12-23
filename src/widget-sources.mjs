import { analytics } from './analytics.mjs';
import { boardView, pullRequestState } from './board-state.mjs';
import { desktopBrief } from './briefing.mjs';
import { InputError } from './engine.mjs';
import { git } from './local-tools.mjs';
import { parseNotes } from './memory.mjs';
import { providerName } from './providers.mjs';
import { timing, workflowKey, workflowSources } from './workflow-definition.mjs';

const limits = { rows: 40, runs: 100, excerpt: 300, repositories: 40, atOnce: 8 };
const agentOf = run => run.execution?.provider ?? run.provider ?? 'codex';
const modelOf = run => run.execution?.model ?? null;
const liveRuns = live => live.engine.runs.filter(run => run.mode === 'live');

function chatRow({ chain, item, title, latest, state, turns }) {
  const { id, project, status, question, summary, branch, createdAt, startedAt, finishedAt, delivery, usage } = latest;
  return {
    id, title: item?.title || chain?.[0].title || title, project: project?.name ?? null, status, state, updatedAt: finishedAt ?? startedAt ?? createdAt, startedAt: startedAt ?? null, turns: turns ?? 1,
    question: question ?? null, excerpt: summary?.slice(0, limits.excerpt) ?? null, branch: branch ?? null, provider: agentOf(latest), model: modelOf(latest),
    pullRequest: delivery?.pr ? { number: delivery.pr.number, url: delivery.pr.url, state: pullRequestState(latest) } : null, tokens: usage ? { input: usage.input ?? 0, output: usage.output ?? 0 } : null,
  };
}
const listed = entries => entries.filter(entry => entry.latest).slice(0, limits.rows).map(chatRow);

function readChats({ live }) {
  const view = boardView(live.engine.store.state), { decisions } = desktopBrief(view), needs = new Set(decisions.map(entry => entry.key));
  return { needsYou: listed(decisions), inProgress: listed([...view.active, ...view.reviewing, ...view.queued]), readyForReview: listed(view.review.filter(entry => !needs.has(entry.key))), waitingOnOthers: listed(view.awaiting), done: listed(view.completed) };
}

const noTokens = { chats: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };
const plus = (total = noTokens, { input, cachedInput, output } = {}) => ({ chats: total.chats + 1, inputTokens: total.inputTokens + (input ?? 0), cachedInputTokens: total.cachedInputTokens + (cachedInput ?? 0), outputTokens: total.outputTokens + (output ?? 0) });
const splits = { providers: agentOf, models: run => modelOf(run) ?? 'default', projects: run => run.project?.name ?? 'None' };

function usageOn(day, runs) {
  const split = keyOf => { const totals = new Map(); for (const run of runs) totals.set(keyOf(run), plus(totals.get(keyOf(run)), run.usage)); return Object.fromEntries(totals); };
  return { day, ...runs.reduce((total, run) => plus(total, run.usage), undefined), ...Object.fromEntries(Object.entries(splits).map(([name, keyOf]) => [name, split(keyOf)])) };
}

function readUsage({ live }, { days = 30 }) {
  const byDay = Map.groupBy(liveRuns(live).filter(run => run.createdAt), run => run.createdAt.slice(0, 10));
  return [...byDay].sort(([a], [b]) => a.localeCompare(b)).slice(-days).map(([day, runs]) => usageOn(day, runs));
}

async function readProviders({ live, remember }) {
  const reports = await remember('providers', 60_000, () => live.providerLimits()), { providers: totals } = analytics(live.engine.runs);
  return [...new Set([...Object.keys(reports), ...Object.keys(totals)])].map(id => {
    const { plan = null, available = false, limited = false, windows = [], source = null, observedAt = null, message = 'No plan usage reported yet.' } = reports[id] ?? {};
    return { id, name: providerName(id), on: Object.hasOwn(reports, id), plan, limits: { available, limited, windows, source, observedAt, message }, totals: totals[id] ?? null };
  });
}

function readRuns({ live }) {
  const { records, providers: _, ...totals } = analytics(live.engine.runs), runs = new Map(liveRuns(live).map(run => [run.id, run]));
  const recent = records.toSorted((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, limits.runs);
  return { ...totals, records: recent.map(record => ({ ...record, provider: agentOf(runs.get(record.id)), model: modelOf(runs.get(record.id)) })) };
}

function readPullRequests({ live }) {
  const found = new Map();
  for (const run of liveRuns(live)) for (const part of [run, ...(run.linked ?? [])]) {
    const { pr, ci } = part.delivery ?? {};
    if (pr) found.set(pr.url ?? `${run.id}:${pr.number}`, { chatId: run.id, title: run.title, project: part.project?.name ?? part.name ?? null, number: pr.number, url: pr.url ?? null, state: pr.state ?? null, needs: pullRequestState(part), review: pr.reviewDecision ?? null, checks: ci?.state ?? null });
  }
  return [...found.values()].reverse().slice(0, limits.rows);
}

export function parseStatus(output) {
  const lines = output.split('\n').filter(Boolean), head = name => lines.find(line => line.startsWith(`# branch.${name} `))?.slice(`# branch.${name} `.length) ?? null;
  const [ahead, behind] = head('ab')?.match(/\d+/g)?.map(Number) ?? [null, null];
  return { branch: head('head'), upstream: head('upstream'), ahead, behind, changedFiles: lines.filter(line => !line.startsWith('#')).length };
}

async function repositoryRow({ name, repositoryPath }) {
  const read = args => git(repositoryPath, ['--no-optional-locks', ...args], { timeoutMs: 5000 });
  try {
    const [status, log] = await Promise.all([read(['status', '--porcelain=v2', '--branch']), read(['log', '-1', '--format=%cI %s']).catch(() => '')]), [at, ...message] = log.trim().split(' ');
    return { name, ...parseStatus(status), lastCommit: at ? { at, message: message.join(' ') } : null, problem: null };
  } catch { return { name, problem: 'Git could not read this repository.' }; }
}

function readRepositories({ live, remember }) {
  return remember('repositories', 30_000, async () => {
    const projects = live.savedProjects().slice(0, limits.repositories), rows = [];
    for (let from = 0; from < projects.length; from += limits.atOnce) rows.push(...await Promise.all(projects.slice(from, from + limits.atOnce).map(repositoryRow)));
    return rows;
  });
}

function readProjects({ live }) {
  const names = new Map(live.savedProjects().map(({ id, name }) => [id, name]));
  return (live.settingsRegistry.get('desktop.workspaces') ?? []).map(({ name, ticket, title, projectIds }) => ({ name, ticket: ticket ?? null, title: title ?? null, repositories: projectIds.map(id => names.get(id)).filter(Boolean) }));
}

function readTasks({ live }) {
  const started = new Set(live.engine.runs.map(run => run.taskId).filter(Boolean)), names = new Map(live.savedProjects().map(({ id, name }) => [id, name]));
  return (live.engine.store.state.tasks ?? []).filter(task => !started.has(task.id)).slice(-limits.rows).map(({ id, title, input, projectId, createdAt }) => ({ id, title: title ?? input?.slice(0, 80) ?? '', project: names.get(projectId) ?? null, createdAt: createdAt ?? null }));
}

function readWorkflows({ live, parts }) {
  const checks = parts.checks?.() ?? {};
  return (live.engine.store.state.workflows ?? []).map(workflow => {
    const last = checks[workflowKey(workflow)];
    return { name: workflow.prompt || workflowSources[workflow.source].label, kind: workflow.source, when: timing(workflow), paused: Boolean(workflow.paused), last: last ? { at: new Date(last.at).toISOString(), message: last.message, needsAttention: Boolean(last.attention), chatId: last.run ?? null } : null };
  });
}

const readActivity = ({ parts }) => (parts.activity?.() ?? []).map(({ at, project, source, message, run }) => ({ at: new Date(at).toISOString(), project, source, message, chatId: run ?? null }));
const readTerminals = ({ parts }) => (parts.terminals?.() ?? []).map(({ name, profile, status, activity, createdAt, result }) => ({ name: name ?? profile, status, activity, createdAt, result: result ?? null }));

async function readDevices({ parts }) {
  const { self, servers = [] } = await parts.devices?.() ?? {};
  const row = ({ name, account, runs, online = true, seen, staysOn, providers }) => ({ name, here: false, online, lastSeen: seen ? new Date(seen).toISOString() : null, account: account ?? null, runsChats: runs, alwaysOn: Boolean(staysOn), agents: (providers ?? []).filter(item => item.ready).map(item => item.name) });
  return [...(self ? [{ ...row(self), here: true }] : []), ...servers.map(row)];
}

function readNotes({ live }) {
  return live.savedProjects().flatMap(({ id, name }) => {
    const notes = [...parseNotes(live.memory?.readNotes(id) ?? '')].flatMap(([section, lines]) => lines.map(text => ({ section, text })));
    return notes.length ? [{ project: name, notes: notes.slice(0, limits.rows) }] : [];
  });
}

const tokenShape = '{ chats, inputTokens, cachedInputTokens, outputTokens }';
const days = { type: 'object', properties: { days: { type: 'integer', minimum: 1, maximum: 365 } } };

// timed: also read every few minutes, because it changes without a chat changing. private: about the device, so only its owner's own chats see it.
export const ownSources = {
  chats: { label: 'Your chats', read: readChats, description: '{ needsYou, inProgress, readyForReview, waitingOnOthers, done }, each [{ id, title, project, status, state, updatedAt, startedAt, turns, question, excerpt, branch, provider, model, pullRequest: { number, url, state }, tokens: { input, output } }].' },
  providers: { label: 'Plan limits and tokens by provider', read: readProviders, timed: true, description: 'Everything on Settings, Usage: [{ id, name, on, plan, limits: { available, limited, windows: [{ label, usedPercent, resetsAt, resetsText }], source, observedAt, message }, totals: { runs, reportedRuns, input, cachedInput, output } }]. A window has resetsAt (a date) or resetsText (ready to show). Totals are for all time.' },
  usage: { label: 'Token use by day', read: readUsage, args: days, description: `The last active days, 30 unless args.days says: [{ day, chats, inputTokens, cachedInputTokens, outputTokens, providers, models, projects }]. The last three split the day by name, each value ${tokenShape}. inputTokens already includes cachedInputTokens.` },
  runs: { label: 'How your chats ran', read: readRuns, description: '{ totalRuns, activeRuns, completedRuns, successRate, averageCompletionMs, averagePhasesMs, tokens, records: the latest 100 [{ id, title, project, provider, model, status, createdAt, finishedAt, elapsedMs, executionMs, queueMs, checkMs, repairs, tokens: { input, cachedInput, output, total } }] }.' },
  pull_requests: { label: 'Your pull requests', read: readPullRequests, timed: true, description: 'Pull requests made from chats, as dispatch last saw them: [{ chatId, title, project, number, url, state, needs, review, checks }]. needs is open, ci, conflicts, changes, merged or closed.' },
  repositories: { label: 'Your repositories', read: readRepositories, timed: true, private: true, description: 'Git state on this device: [{ name, branch, upstream, ahead, behind, changedFiles, lastCommit: { at, message }, problem }].' },
  projects: { label: 'Your projects', read: readProjects, description: '[{ name, ticket, title, repositories }].' },
  tasks: { label: 'Saved tasks', read: readTasks, timed: true, description: 'Tasks not started yet: [{ id, title, project, createdAt }].' },
  workflows: { label: 'Your workflows', read: readWorkflows, timed: true, description: '[{ name, kind, when, paused, last: { at, message, needsAttention, chatId } }].' },
  activity: { label: 'Workflow activity', read: readActivity, timed: true, private: true, description: 'The latest 30 entries: [{ at, project, source, message, chatId }].' },
  devices: { label: 'Your devices', read: readDevices, timed: true, private: true, description: '[{ name, here, online, lastSeen, account, runsChats, alwaysOn, agents }].' },
  terminals: { label: 'Open terminals', read: readTerminals, timed: true, private: true, description: 'Names and states, never their contents: [{ name, status, activity, createdAt, result }].' },
  notes: { label: 'Repository notes', read: readNotes, timed: true, description: 'What dispatch remembers about each repository: [{ project, notes: [{ section, text }] }].' },
};

export const ownSource = source => Object.hasOwn(ownSources, source) ? ownSources[source] : null;

export function ownArgs(source, args = {}) {
  const allowed = ownSources[source].args?.properties ?? {};
  for (const [key, value] of Object.entries(args)) {
    const rule = Object.hasOwn(allowed, key) && allowed[key];
    if (!rule || !Number.isInteger(value) || value < rule.minimum || value > rule.maximum) throw new InputError(`The args for ${source} are not valid.`);
  }
  return args;
}

// Several widgets can read the same slow source at once, and share one answer.
export function memo(now = Date.now) {
  const kept = new Map();
  return (key, forMs, read) => {
    const found = kept.get(key);
    if (found && now() - found.at < forMs) return found.value;
    const value = Promise.resolve().then(read);
    kept.set(key, { at: now(), value });
    value.catch(() => kept.delete(key));
    return value;
  };
}
