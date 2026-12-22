import { randomUUID } from 'node:crypto';
import { boardView } from './board-state.mjs';
import { desktopBrief } from './briefing.mjs';
import { chatConnections } from './chat-access.mjs';
import { InputError } from './engine.mjs';
import { builtinWidgets, defaultHome, madeId, terminalSize, validHome, widgetSpans } from './widget-layout.mjs';
import { widgetGuide, widgetPage } from './widget-page.mjs';

const limits = { widgets: 40, html: 12_000, title: 60, reads: 6, args: 2000, rows: 40, runs: 50 };
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export const widgetsTool = {
  name: 'dispatch_widgets', kind: 'widgets',
  description: 'Make and arrange the widgets on the operator’s dispatch Home. Call guide before the first save: it lists the data a widget can read and how to write one. save creates or updates a widget, shown to the operator as a preview beside this chat; only they add a new one to Home. arrange sets which widgets Home shows, in order, with sizes; leave a size out to keep it.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['action'], properties: {
    action: { type: 'string', enum: ['guide', 'list', 'save', 'arrange'] },
    id: { type: 'string', maxLength: 64, description: 'The widget to update, or to read with list.' }, title: { type: 'string', maxLength: limits.title }, html: { type: 'string', maxLength: limits.html },
    reads: { type: 'array', maxItems: limits.reads, items: { type: 'object', additionalProperties: false, required: ['source'], properties: { source: { type: 'string' }, args: { type: 'object' } } } },
    home: { type: 'array', maxItems: limits.widgets, items: { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { type: 'string' }, w: { type: 'integer', enum: widgetSpans.w }, h: { type: 'integer', enum: widgetSpans.h } } } },
  } },
};

const chatRow = ({ title, latest, state }) => ({ id: latest.id, title, project: latest.project?.name ?? null, status: latest.status, state, updatedAt: latest.finishedAt ?? latest.startedAt ?? latest.createdAt });
const listed = entries => entries.filter(entry => entry.latest).slice(0, limits.rows).map(chatRow);

function readChats(live) {
  const view = boardView(live.engine.store.state), { decisions } = desktopBrief(view), needs = new Set(decisions.map(entry => entry.key));
  return { needsYou: listed(decisions), inProgress: listed([...view.active, ...view.reviewing, ...view.queued]), readyForReview: listed(view.review.filter(entry => !needs.has(entry.key))) };
}

function readUsage(live) {
  const days = new Map();
  for (const run of live.engine.runs) {
    const day = run.createdAt?.slice(0, 10), { input = 0, output = 0 } = run.usage ?? {};
    if (!day || run.mode !== 'live') continue;
    const total = days.get(day) ?? { day, chats: 0, inputTokens: 0, outputTokens: 0 };
    days.set(day, { day, chats: total.chats + 1, inputTokens: total.inputTokens + (input ?? 0), outputTokens: total.outputTokens + (output ?? 0) });
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(-30);
}

const ownSources = {
  chats: { label: 'Your chats', description: 'Chats that need you, are in progress or are ready for review: { needsYou, inProgress, readyForReview }, each [{ id, title, project, status, updatedAt }].', read: readChats },
  usage: { label: 'Token use by day', description: 'The last 30 active days: [{ day, chats, inputTokens, outputTokens }].', read: readUsage },
};

const toolData = result => {
  const text = Array.isArray(result?.content) ? result.content.filter(item => item.type === 'text').map(item => item.text).join('\n') : result;
  if (result?.isError) throw new InputError(String(text).slice(0, 500), 502);
  if (typeof text !== 'string') return text;
  try { return JSON.parse(text); } catch { return text; }
};

export class Widgets {
  constructor(live) { this.live = live; }
  get items() { return this.live.engine.store.state.widgets ??= []; }
  find(id) {
    const widget = this.items.find(item => item.id === id);
    if (!widget) throw new InputError('Widget not found.', 404);
    return widget;
  }
  get home() { return this.live.settingsRegistry.get('desktop.home'); }

  // A widget reads through the connections its chat already has, never more.
  connectorReads(run) {
    const { live } = this, found = new Map();
    const reachable = [...(run.projectId ? [{ project: run.project }] : []), ...chatConnections(live, run)];
    for (const { project, connector } of reachable) for (const tool of live.connectors?.agentTools(project, { readOnly: true }) ?? []) {
      if (!found.has(tool.name) && (!connector || live.connectors.connectorOfTool(tool.name) === connector)) found.set(tool.name, { tool, projectId: project.id });
    }
    return found;
  }

  reads(requested, run) {
    if (!Array.isArray(requested) || requested.length > limits.reads) throw new InputError(`A widget can read up to ${limits.reads} sources.`);
    const tools = this.connectorReads(run);
    return requested.map(({ source, args }) => {
      if (Object.hasOwn(ownSources, source)) return { source, label: ownSources[source].label };
      const found = tools.get(source);
      if (!found) throw new InputError(`Unknown source ${source}. Call guide to list them.`);
      if (args !== undefined && (!record(args) || JSON.stringify(args).length > limits.args)) throw new InputError(`The args for ${source} are not valid.`);
      const connector = this.live.connectors.connectorOfTool(source)?.name;
      return { source, label: [connector, source.replaceAll('_', ' ')].filter(Boolean).join(': '), args: args ?? {}, projectId: found.projectId };
    });
  }

  guide(run) {
    const own = Object.entries(ownSources).map(([source, { description }]) => ({ source, description }));
    const connected = [...this.connectorReads(run).values()].map(({ tool }) => ({ source: tool.name, description: tool.description, args: tool.inputSchema }));
    return { guide: widgetGuide, sources: [...own, ...connected] };
  }

  save(run, input) {
    const title = input.title?.trim(), existing = input.id ? this.find(input.id) : null;
    if (!title && !existing) throw new InputError('Name the widget.');
    if (typeof input.html !== 'string' && !existing) throw new InputError('Give the widget its html.');
    if (input.html?.length > limits.html) throw new InputError(`Keep the html under ${limits.html} characters.`);
    if (!existing && this.items.length >= limits.widgets) throw new InputError(`dispatch keeps up to ${limits.widgets} widgets. Remove one first.`);
    const now = new Date().toISOString(), widget = existing ?? { id: randomUUID(), createdAt: now, approved: null, runs: [] };
    const reads = input.reads === undefined ? widget.reads ?? [] : this.reads(input.reads, run);
    Object.assign(widget, { title: (title || widget.title).slice(0, limits.title), html: input.html ?? widget.html, reads, updatedAt: now, runs: [...new Set([...widget.runs, run.id])].slice(-limits.runs) });
    if (!existing) this.items.push(widget);
    this.live.engine.store.save();
    return { id: madeId(widget.id), saved: true, onHome: this.onHome(widget), note: this.onHome(widget) ? 'Home shows the new version.' : 'The operator sees a preview beside this chat and adds it to Home there.' };
  }

  onHome(widget) { return this.home.some(item => item.id === madeId(widget.id)); }
  allowed(widget) { return widget.approved === JSON.stringify(widget.reads); }

  arrange(home) {
    const current = this.home, next = home?.map(({ id, w, h }) => {
      const size = current.find(item => item.id === id) ?? defaultHome.find(item => item.id === id) ?? (id === 'terminal' ? terminalSize : { w: 2, h: 1 });
      return { id, w: w ?? size.w, h: h ?? size.h };
    });
    if (!validHome(next)) throw new InputError('List widget ids from list, each once.');
    for (const { id } of next) if (!Object.hasOwn(builtinWidgets, id) && !this.allowed(this.find(id.slice(5)))) throw new InputError(`The operator has not added ${id} yet. They do that from its preview.`);
    return this.live.settingsRegistry.set('desktop.home', next).then(() => ({ home: next }));
  }

  list(id) {
    if (id) return this.find(id);
    return { home: this.home, builtIn: builtinWidgets, made: this.items.map(widget => ({ id: madeId(widget.id), title: widget.title, reads: widget.reads.map(({ source, args }) => ({ source, args })) })) };
  }

  call(run, args) {
    if (args.action === 'guide') return this.guide(run);
    const id = args.id?.replace(/^made:/, '');
    if (args.action === 'list') return this.list(id);
    if (args.action === 'save') return this.save(run, { ...args, id });
    if (args.action === 'arrange') return this.arrange(args.home);
    throw new InputError('Unknown widget action.');
  }

  async add(id) {
    const widget = this.find(id);
    widget.approved = JSON.stringify(widget.reads);
    this.live.engine.store.save();
    if (!this.onHome(widget)) await this.arrange([...this.home, { id: madeId(id), w: 2, h: 1 }]);
    return { id: madeId(id) };
  }

  async delete(id) {
    const widget = this.find(id);
    if (this.onHome(widget)) await this.live.settingsRegistry.set('desktop.home', this.home.filter(item => item.id !== madeId(id)));
    this.live.engine.store.state.widgets = this.items.filter(item => item !== widget);
    this.live.engine.store.save();
    return { deleted: true };
  }

  catalog() {
    return this.items.map(widget => ({ id: madeId(widget.id), title: widget.title, reads: widget.reads.map(({ source, label }) => ({ source, label, own: Object.hasOwn(ownSources, source) })), runs: widget.runs, updatedAt: widget.updatedAt, allowed: this.allowed(widget) }));
  }

  page(id) { return widgetPage(this.find(id)); }

  // The page names a source; the arguments are the saved ones, so its script cannot widen what it reads.
  async read(id, source, { preview = false } = {}) {
    const widget = this.find(id), read = widget.reads.find(item => item.source === source);
    if (!read) throw new InputError('This widget did not ask to read that.', 403);
    if (!preview && !this.allowed(widget)) throw new InputError('Allow what this widget reads first.', 403);
    if (Object.hasOwn(ownSources, source)) return ownSources[source].read(this.live);
    const project = this.live.savedProjects().find(item => item.id === read.projectId);
    if (!project) throw new InputError('The repository this widget reads through is gone.', 409);
    return toolData(await this.live.connectors.callTool(project, source, read.args, { readOnly: true, signal: AbortSignal.timeout(30_000) }));
  }
}

export const frameHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
};

export async function widgetRoute(widgets, req, path, readBody) {
  const match = path.match(/^\/api\/widgets\/([a-f0-9-]{36})\/(read|add|delete)$/);
  if (req.method !== 'POST' || !match) return;
  const [, id, action] = match, input = await readBody(req);
  if (action === 'add') return [201, await widgets.add(id)];
  if (action === 'delete') return [200, await widgets.delete(id)];
  return [200, { data: await widgets.read(id, input.source, { preview: input.preview === true }) ?? null }];
}
