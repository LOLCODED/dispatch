import { frameHeaders, widgetRoute } from './widgets.mjs';
import { widgetCommand, widgetRequest } from './widget-layout.mjs';
import { loadShellEnvironment } from './shell-environment.mjs';
import { ticketCatalog, ticketSources } from './ticket-sources.mjs';
// First, so an outdated Node.js stops with its version before any later module can fail obscurely.
import './node-version.mjs';
import { randomBytes } from 'node:crypto';
import { firstLines, plainMessage, closingQuestion } from './agent-message.mjs';
import { verifyEvent, verifyTicketEvent } from './review-events.mjs';
import { workspaceOf } from './workspaces.mjs';
import { ticketOf } from './chat-tickets.mjs';
import { reviewOutcome, linkedBlockers } from './briefing.mjs';
import { chatAction, hasChatActions, matchAction, previewAction } from './chat-actions.mjs';
import { assigned, blockers, reviewExcerpt, briefing, desktopTaskKind, intent } from './director-control.mjs';
import { stagedSchedules } from './schedule-import.mjs';
import { Director } from './director.mjs';
import { Terminals } from './terminals.mjs';
import http from 'node:http';
import { readFileSync, existsSync, mkdirSync, openSync, writeFileSync, closeSync, unlinkSync } from 'node:fs';
import { join, resolve, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { analytics, runInsights } from './analytics.mjs';
import { Tasks } from './tasks.mjs';
import { Board } from './board.mjs';
import { Storage } from './storage.mjs';
import { ConnectorStorage } from './connectors/storage.mjs';
import { connectionStates, setupStep } from './connectors/setup.mjs';
import { providerStates, signOutProvider, withUserPrograms } from './provider-setup.mjs';
import { hostSetup } from './devices/host-setup.mjs';
import { AllChats } from './devices/all-chats.mjs';
import { Steering } from './steering.mjs';
import { Needs } from './needs.mjs';
import { NeedsEverywhere } from './devices/needs-everywhere.mjs';
import { Door, DoorLink, visits } from './devices/door.mjs';
import { openEventStream } from './event-stream.mjs';
import { thereRoute } from './devices/there.mjs';
import { LocalCopies } from './devices/local-copies.mjs';
import { Library, libraryRoute } from './library/library.mjs';
import { activityOf, LocalServices } from './devices/local-services.mjs';
import { contentsOf, removalReport } from './devices/removal.mjs';
import { firstServerProfile, firstStart } from './devices/opening.mjs';
import { aboutPath } from './devices/app-profiles.mjs';
import { ThisDevice } from './devices/this-device.mjs';
import { writePrivate } from './shared-file.mjs';
import { processStarted, sameProcess } from './process-identity.mjs';
import { snapshotAppAssets, root } from './app-assets.mjs';
import { primaryId } from './devices/catalog.mjs';
import { HostRuns } from './devices/host-runs.mjs';
import { remoteFileRoute } from './devices/remote-files.mjs';
import { Joining } from './devices/joining.mjs';
import { MadeThere } from './devices/made-there.mjs';
import { devicesRoute, overview as devicesOverview } from './devices/routes.mjs';
import { Servers } from './devices/servers.mjs';
import { ProfileKeeper } from './sync/keeper.mjs';
import { sharedRoute } from './sync/routes.mjs';
import { SyncService } from './sync/service.mjs';
import { LiveService } from './live.mjs';
import { listFolders } from './folders.mjs';
import { pickFolder } from './folder-picker.mjs';
import { Engine, InputError } from './engine.mjs';
import { labels, maxConcurrency } from './catalog.mjs';
import { evidenceRoute, snapshotTraceViewer } from './server-routes.mjs';
import { ExtensionUI } from './extension-ui.mjs';
import { RunStreams } from './run-stream.mjs';
import { walkthroughAvailable } from './walkthrough.mjs';
import { contextImageLimits } from './context-images.mjs';
import { contextFileLimits } from './context-files.mjs';
import { landable } from './landing.mjs';
import { readyDelivery } from './when-ready.mjs';
import { publishable } from './pull-requests.mjs';
import { failingChecks } from './delivery.mjs';
import { committedMember, deliverable } from './linked-repositories.mjs';
import { changelog } from './changelog.mjs';
import { parseSubject } from './conventional-commit.mjs';
import { completeSetup, setupNeeded } from './onboarding.mjs';
import { Handoffs } from './handoffs.mjs';
import { ChatReader } from './chat-reader.mjs';
import { DeviceTool } from './devices/device-tool.mjs';
import { Updates } from './updates.mjs';
import { DeviceUpdates } from './updates/device-updates.mjs';
import { UpdatesEverywhere } from './updates/everywhere.mjs';
import { Installation } from './updates/installation.mjs';

const appVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const releaseVersion = /^\d+\.\d+\.\d+$/;
const runBodyLimit = 65536 + contextImageLimits.count * Math.ceil(contextImageLimits.bytes / 3) * 4 + contextFileLimits.count * Math.ceil(contextFileLimits.bytes / 3) * 4;
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const json = (res, code, value) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); };
const sendMedia = (res, { bytes, type, start, size }) => { res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'X-Media-Type': type, 'X-Media-Start': start, 'X-Media-Size': size }); res.end(bytes); };
async function body(req, limit = 16384) {
  let text = '';
  for await (const chunk of req) { text += chunk; if (text.length > limit) throw new InputError('Request is too large', 413); }
  try { const value = JSON.parse(text); if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error(); return value; } catch { throw new InputError('Expected a JSON object'); }
}
async function jsonBody(req, limit) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
  return body(req, limit);
}
const cap = (text, length) => typeof text === 'string' ? text.slice(0, length) : undefined;
const requestLength = 1000;
const workerSummary = run => run.commitSubject ? parseSubject(run.commitSubject).description || null : null;
function pendingRequest(run) {
  const request = run.interactions?.find(interaction => interaction.status === 'pending');
  return request && { id: request.id, ...(request.command && { command: { reason: cap(request.command.reason, 500) } }), questions: (request.questions ?? []).slice(0, 3).map(({ id, question, options }) => ({ id, question: cap(question, 2000), options: options?.slice(0, 6) })) };
}
function deliveryView(delivery) {
  if (!delivery?.pr) return null;
  const { pr, ci } = delivery;
  return {
    pushedAt: delivery.pushedAt, submittedAt: delivery.submittedAt ?? null, headSha: delivery.headSha,
    pr: { number: pr.number, url: pr.url, state: pr.state, baseRefName: pr.baseRefName ?? null, reviewDecision: pr.reviewDecision ?? null, mergeable: pr.mergeable ?? null, changesRequestedAt: pr.changesRequestedAt ?? null },
    ci: ci ? { sha: ci.sha, state: ci.state, failing: failingChecks(ci).slice(0, 5).map(check => cap(check.name, 120)) } : null,
  };
}
function landingInput(live, input) {
  if (live.engine.desktop && input.push !== true) throw new InputError('Push to the branch or open a pull request; the desktop app does not land without pushing.', 403);
  return input;
}
const landingHandoff = landing => landing && (landing.landing.push ? 'pushing' : 'landing');
const handoffOf = (run, live) => live.openingPullRequests.has(run.id) ? 'publishing' : run.status === 'ready' ? landingHandoff(live.landings.landingOf(run)) : null;
function pushView(run, live) {
  const project = live.projects.find(item => item.id === run.projectId) ?? run.project;
  const off = repositoriesView(run).map(item => live.landings.pushing.branches.switchedOff(live.projects.find(saved => saved.id === item.projectId) ?? project)).find(Boolean) ?? null;
  return { pushable: true, pushOff: off, whenReady: readyDelivery(project, live.connectorList).delivery, pushProblem: live.landings.pushProblem(run) };
}
function handoffView(run, live) {
  const handingOff = handoffOf(run, live), resultActions = live.resultActions.view(run), pushable = live.engine.desktop && !handingOff && landable(run) && !run.delivery?.pr;
  return { handingOff, ...(pushable && pushView(run, live)), landable: !live.engine.desktop && !handingOff && landable(run), publishable: !handingOff && publishable(run, live.autoDelivery(run)), ...(resultActions.length && { resultActions }) };
}
function runSummary(run, live) {
  return {
    ...(live.engine.desktop && { director: run.director === true, readOnly: run.readOnly, sharedFrom: run.shared?.previous, workspaceId: run.scope?.id, ...ticketOf(live, run), preview: Boolean(run.stepSummary?.browser), hasChecks: Boolean(run.checks?.length || run.artifacts?.length || run.reviews?.length || run.delivery?.pr), worktree: Boolean(run.baseSha && !run.shadow && run.kind !== 'answer'), provider: run.provider, execution: run.execution, nextExecution: run.nextExecution, excerpt: reviewExcerpt(run), reviewOutcome: reviewOutcome(run), linkedBlockers: linkedBlockers(run) }),
    id: run.id, ...(run.workflowKey && { workflow: { key: run.workflowKey, news: run.workflowResult?.news ?? null } }), parked: live.parked.markFor(run), mode: run.mode, kind: run.kind ?? 'change', title: run.title, summary: workerSummary(run), request: cap(run.input, requestLength), status: run.status, projectId: run.projectId, project: { name: run.project?.name },
    ticketId: run.ticketId, taskId: run.taskId, createdAt: run.createdAt, startedAt: run.startedAt, finishedAt: run.finishedAt, previousRunId: run.previousRunId, supersededBy: run.supersededBy,
    resumable: Boolean(run.sessionId), question: cap(run.question && plainMessage(run.question), 2000), plan: run.plan === true, remaining: run.remaining && { items: run.remaining.items.slice(0, 12), resolution: run.remaining.resolution ?? null, asks: closingQuestion(run.summary) }, yours: run.yours && { items: run.yours.items, asks: closingQuestion(run.summary) }, networkAsk: run.networkAsk ?? null, pendingRequest: pendingRequest(run),
    reason: cap(plainMessage(run.events?.findLast(event => event.kind === run.status)?.message), 240) || undefined, insights: runInsights(run), ...handoffView(run, live), worktreeRemovedAt: run.worktreeRemovedAt, delivery: deliveryView(run.delivery),
    repositories: repositoriesView(run), landedRunIds: run.landing?.items.map(item => item.runId), pushes: Boolean(run.landing?.push), landed: run.landed && { pushed: run.landed.pushed === true }, resolvesConflicts: Boolean(run.mergeIn),
  };
}
// The primary when it has a tested commit, then every linked repository with one: what a landing or pull request will touch.
const repositoriesView = run => [...(run.baseBranch && deliverable(run) ? [{ projectId: run.projectId, name: run.project?.name, baseBranch: run.baseBranch, primary: true }] : []), ...(run.linked ?? []).filter(committedMember).map(member => ({ projectId: member.projectId, name: member.name, baseBranch: member.baseBranch, primary: false }))];
const editDraft = ({ projectId, projectIds, title, input, execution }) => ({ projectId, projectIds: projectIds ?? null, title, input, execution: execution && execution !== 'auto' && execution.mode !== 'auto' ? { provider: execution.provider, model: execution.model, effort: execution.effort } : null });
async function editRoute({ tasks, live }, req, kind, id) {
  if (req.method === 'GET') return [200, editDraft(kind === 'tasks' ? tasks.editable(id) : live.editable(id))];
  if (req.method !== 'POST') return;
  const input = await jsonBody(req);
  return [200, editDraft(kind === 'tasks' ? tasks.update(id, input) : await live.edit(id, input))];
}
async function boardRoute(board, req, path) {
  if (req.method !== 'POST') return;
  if (path === '/api/board/folders') return [201, board.createFolder(await jsonBody(req))];
  const folder = path.match(/^\/api\/board\/folders\/([a-f0-9-]+)(\/delete)?$/);
  if (folder) { const input = await jsonBody(req); return [200, folder[2] ? board.deleteFolder(folder[1]) : board.renameFolder(folder[1], input)]; }
  const item = path.match(/^\/api\/board\/items\/([a-f0-9-]+)(?:\/(pause|resume))?$/);
  if (!item) return;
  const input = await jsonBody(req);
  return [200, item[2] ? await board[item[2]](item[1]) : board.update(item[1], input)];
}
async function brainRoute(live, req, path, url) {
  if (req.method === 'GET' && path === '/api/brain') return [200, live.brainCatalog({ projectId: url.searchParams.get('projectId') ?? undefined, kind: url.searchParams.get('kind') ?? undefined, match: url.searchParams.get('match') ?? undefined })];
  if (req.method !== 'POST') return;
  if (path === '/api/brain') return [201, live.addBrainEntry(await jsonBody(req))];
  if (path === '/api/brain/forget') return [200, live.forget(await jsonBody(req))];
  const entry = path.match(/^\/api\/brain\/([A-Za-z0-9:_-]+)(\/delete)?$/);
  if (!entry) return;
  const input = await jsonBody(req);
  return [200, entry[2] ? live.removeBrainEntry(entry[1]) : live.updateBrainEntry(entry[1], input)];
}
async function connectorStorageRoute(kept, req, path) {
  if (req.method === 'GET' && path === '/api/storage/connectors') return [200, kept.sources()];
  const listed = path.match(/^\/api\/storage\/connectors\/([a-z0-9]+)$/);
  if (req.method === 'GET' && listed) return [200, await kept.list(listed[1])];
  if (req.method === 'POST' && path === '/api/storage/connectors/remove') return [200, await kept.remove(await jsonBody(req))];
}
async function storageRoute(storage, kept, req, path) {
  if (path.startsWith('/api/storage/connectors')) return connectorStorageRoute(kept, req, path);
  if (req.method === 'GET' && path === '/api/storage') return [200, await storage.usage()];
  if (req.method === 'GET' && path === '/api/storage/disk') return [200, await storage.disk()];
  if (req.method !== 'POST') return;
  if (path === '/api/storage/purge') return [200, await storage.purge(await jsonBody(req))];
  if (path === '/api/storage/browser-profiles/clear') { await jsonBody(req); return [200, await storage.clearBrowserProfiles()]; }
  const task = path.match(/^\/api\/storage\/tasks\/([a-f0-9-]+)\/delete$/);
  if (task) { await jsonBody(req); return [200, await storage.deleteTask(task[1])]; }
}
async function connectionSetupRoute(live, terminals, req) {
  if (req.method === 'GET') return [200, await connectionStates(live.connectors)];
  if (req.method !== 'POST') throw new InputError('Not found', 404);
  const { id, step } = await jsonBody(req);
  return [201, terminals.connection(setupStep(live.connectors, id, step))];
}
async function connectorPluginRoute(live, req, path) {
  if (req.method === 'GET' && path === '/api/connectors/plugins') { await live.connectorPlugins.loadAll(); return [200, live.connectorPlugins.list()]; }
  if (req.method === 'POST' && path === '/api/connectors/plugins') {
    const input = await jsonBody(req);
    try { return [201, await live.connectorPlugins.add(input.path)]; } catch (error) { throw new InputError(error.message); }
  }
  const plugin = path.match(/^\/api\/connectors\/plugins\/([a-z][a-z0-9]{1,30})\/remove$/);
  if (req.method === 'POST' && plugin) {
    await jsonBody(req);
    const removed = live.connectorPlugins.remove(plugin[1]);
    if (!removed) throw new InputError('No connector with that id was added.', 404);
    return [200, removed];
  }
}
// The animation library adds an empty <style> and fills it through CSSOM. This hash allows only an empty one.
const emptyStyle = "'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='";
export function createServer(engine, { desktop, assetRoot = root, devFraming = false, updates = new Updates({ root, version: appVersion, installed: false }) } = {}) {
  const live = engine.live ?? new LiveService(engine);
  const extensions = new ExtensionUI(live), runStreams = new RunStreams({ clients: live.clients });
  const director = desktop && new Director(engine);
  const staged = desktop && !desktop.origin ? stagedSchedules(engine.dataDir) : null;
  const headless = Boolean(desktop?.origin), thisDevice = desktop && new ThisDevice(engine.dataDir);
  if (headless) thisDevice.update({ reach: 'on', address: new URL(desktop.origin).origin, staysOn: true });
  if (desktop) live.providers.device = live.connectors.device = live.connectorPlugins.device = thisDevice;
  engine.hosted = Boolean(thisDevice?.staysOn);
  const terminals = desktop && new Terminals(engine, desktop.resources);
  const sync = desktop && new SyncService({ engine, live, thisDevice, summaries: () => engine.runs.filter(run => run.mode === 'live').map(run => runSummary(run, live)), ...desktop.sync });
  if (desktop) sync.details.terminals = terminals;
  const devices = desktop && connectDevices({ engine, live, sync, thisDevice, terminals, headless, resources: desktop.resources, options: { ...desktop.sync, updates: desktop.updates, quit: () => desktop.quit?.() } });
  if (desktop) live.chatReader = new ChatReader({ live, terminals, sync, servers: devices.servers, device: thisDevice });
  if (desktop) live.steering = new Steering({ live, reader: live.chatReader, servers: devices.servers });
  if (desktop) live.needs = new Needs({ live, director, lost: sync.details.lost });
  const everywhere = desktop && new NeedsEverywhere({ needs: live.needs, servers: devices.servers, profiles: devices.profiles });
  if (desktop) live.deviceTool = new DeviceTool({ live, devices });
  if (desktop) live.handoffs = new Handoffs({ live, terminals, sync, servers: devices.servers, device: thisDevice });
  const door = devices?.door;
  if (door) door.heard = from => devices.servers.heard(from);
  if (door) door.chats = new AllChats({ kept: () => door.kept(), folder: id => devices.profiles.folder(id), own: () => live.chatReader, device: thisDevice, steer: (profile, id, input) => profile === primaryId ? live.steering.perform(id, input) : devices.profiles.call(profile, '/api/keeper/steer', { id, input }) });
  if (desktop) { live.ownerCommands.connect(terminals); live.parked.ready = true; live.jobs.connect(); }
  if (desktop) live.widgets.connect({ activity: () => director.recent(), checks: () => director.latest(), terminals: () => terminals.list(), devices: () => devicesOverview(devices) });
  if (desktop) director.sharedSlot = (policy, window) => sync.slot(policy, window);
  let wakeTimer, stopped = false;
  function wakeOnEvent() {
    if (stopped || director.busy || engine.stopping || engine.store.state.directorPaused) return;
    clearTimeout(wakeTimer);
    const due = director.events.next();
    if (due === null) return;
    wakeTimer = setTimeout(() => {
      director.tick(new Date(), false, true).catch(error => console.error('Workflow event:', error.message)).finally(wakeOnEvent);
    }, Math.max(100, due - Date.now()));
    wakeTimer.unref();
  }
  const tasks = new Tasks(live), board = new Board(live), storage = new Storage(live), keptByConnectors = new ConnectorStorage(live), appAssets = snapshotAppAssets(assetRoot), traceViewer = snapshotTraceViewer();
  if (desktop) director.checks.forget = id => storage.deleteTask(id);
  const viewRun = run => ({ ...run, ...(run.mode === 'live' ? { insights: runInsights(run), ...handoffView(run, live), repositories: repositoriesView(run), linkOffer: live.router.offerFor(run), walkthroughAvailable: walkthroughAvailable(run), ...(run.usageLimit && { usageRecoveryProviders: live.usageRecoveryProviders(run) }) } : {}) });
  const answer = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Worktree previews are embedded by dispatch on a different loopback port.
    const ancestors = devFraming ? "'self' http://127.0.0.1:* http://localhost:*" : "'self'";
    res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self'; style-src 'self' ${emptyStyle}; img-src 'self' data:; connect-src 'self'; frame-src 'self' http://127.0.0.1:*; frame-ancestors ${ancestors}; base-uri 'none'; form-action 'self'`);
    try {
      // Loopback only. Reject foreign host/origin requests, including DNS rebinding.
      const front = Boolean(door?.receives(req)), authority = `127.0.0.1:${serverPort(res)}`;
      if (![authority, `localhost:${serverPort(res)}`, ...(front ? [req.headers.host] : [])].includes(req.headers.host)) throw new InputError('Untrusted host', 403);
      if (req.headers.origin && !(front ? [door.access.origin.origin] : [`http://${authority}`, `http://localhost:${serverPort(res)}`]).includes(req.headers.origin)) throw new InputError('Untrusted origin', 403);
      if (door?.stopped) throw new InputError(`${thisDevice.name} is stopping.`, 503);
      let url = new URL(req.url, `http://${authority}`), path = url.pathname;
      if (desktop) {
        const inside = path.match(/^\/api\/(host|keeper|door)\/([a-z]+)$/);
        if (inside) {
          // Only a process that can read this service's own token gets here, never a page or another device.
          if (req.method !== 'POST' || front || req.headers.origin || req.headers.authorization !== 'Bearer ' + desktop.token) throw new InputError('Only this device itself can do that.', 403);
          return json(res, 200, await insideRoute(devices, inside[1], inside[2], await jsonBody(req, 8_500_000)));
        }
        if (!front && req.method === 'POST' && path === '/api/desktop/quit' && desktop.quit) {
          // Only the native app presents the token explicitly. A WebView's
          // cached Basic credentials must never be enough to quit the service.
          if (req.headers.origin || req.headers.authorization !== 'Bearer ' + desktop.token) throw new InputError('Native app required.', 403);
          const { confirmed, check } = await jsonBody(req);
          if (check !== true && typeof confirmed !== 'boolean') throw new InputError('Specify whether quitting was confirmed.');
          const running = terminals.list().filter(t => t.status === 'running').length;
          const working = Boolean(engine.active.size || live.pending.size || live.openingPullRequests.size || live.resultActions.working.size || director.busy);
          if (check === true) return json(res, 200, { running, working, chats: engine.active.size, jobs: live.jobs.running.map(item => item.name).slice(0, 20) });
          if (!confirmed && (running || working)) return json(res, 409, { running, working, jobs: live.jobs.running.map(item => item.name).slice(0, 20) });
          res.setHeader('Connection', 'close');
          await desktop.quit();
          return json(res, 200, { quit: true });
        }
        const tickets = path === '/hooks/tickets';
        if (req.method === 'POST' && (tickets ? desktop.ticketSecret : path === '/hooks/reviews' && desktop.secret)) {
          const chunks=[]; let bytes=0;
          for await (const chunk of req) {
            bytes+=Buffer.byteLength(chunk);
            if (bytes>2000000) throw new InputError('Event too large.',413);
            chunks.push(Buffer.from(chunk));
          }
          let accepted;
          if (tickets) {
            const event = verifyTicketEvent(Buffer.concat(chunks), req.headers['x-hub-signature-256'], desktop.ticketSecret);
            const policy = director.workflows.find(w => w.source === 'tickets' && w.workspaceId === event.workspaceId &&
              ['webhook', 'hybrid'].includes(w.trigger));
            accepted = director.events.ticket(event, policy);
          } else {
            const targets = verifyEvent(Buffer.concat(chunks), req.headers['x-hub-signature-256'], desktop.secret);
            const watched = live.pullRequests.watched({ linked: true }).filter(run => director.workflows.some(w => w.trigger !== 'schedule' && w.trigger !== 'manual' && director.watches(w, run)));
            accepted = director.events.receive(req.headers['x-github-delivery'], targets, watched);
          }
          if (accepted.queued) wakeOnEvent();
          return json(res, 202, accepted);
        }
        const visit = front && path.startsWith(visits) ? door.visit(req, res, url) : null;
        if (visit) { req.url = visit.path; url = new URL(visit.path, `http://${authority}`); path = url.pathname; }
        if (visit && path === '/api/needs' && req.method === 'POST') return json(res, 200, await everywhere.here(await jsonBody(req, 65536)));
        if (visit && door.chats.answers(path)) return json(res, 200, req.method === 'GET' ? await door.chats.answer(url) : await door.chats.change(url, await jsonBody(req, 65536)));
        if (!visit && front && path.startsWith('/api/sync/')) return json(res, 200, await door.handle(req, url, jsonBody));
        if (front) {
          if (!visit && !await door.access.authorize(req, res, path)) return;
          if (path === '/api/devices/open' && req.method === 'POST') { const { id } = await jsonBody(req); door.choose(res, id); return json(res, 200, { id }); }
          const shown = visit?.profile ?? door.screenOf(req);
          if (shown !== primaryId) return await door.relay(shown, req, res);
        } else if (req.headers.authorization !== 'Basic '+Buffer.from('desktop:'+desktop.token).toString('base64')) {
          res.writeHead(401,{'WWW-Authenticate':'Basic realm="dispatch"'}); res.end(); return;
        }
        if (await thereRoute(devices.servers, req, res, url)) return;
        if (path === '/api/needs' && req.method === 'POST') return json(res, 200, await everywhere.act(await jsonBody(req, 65536)));
        const away = front || req.headers['x-dispatch-away'] === '1';
        if (away && (path === '/api/desktop/quit' || path === '/api/folders/pick' || /^\/api\/runs\/[a-f0-9-]+\/open$/.test(path))) throw new InputError('Do this on the device itself. Use the folder browser to select a path on it.', 403);
        if (path === '/api/shared' || path.startsWith('/api/shared/')) { const result = await sharedRoute({ sync, live }, req, path, jsonBody); if (result) return json(res, ...result); }
        const shelf = await libraryRoute(devices.library, req, path, jsonBody);
        if (shelf) return json(res, ...shelf);
        const device = await devicesRoute(devices, req, path, jsonBody, runBodyLimit);
        if (device) return json(res, ...device);
        const reply = path.match(/^\/api\/director\/messages\/([a-f0-9-]+)$/);
        if (req.method === 'GET' && reply) {
          const run = engine.get(reply[1]);
          if (run.kind !== 'answer') throw new InputError('Choose a conversation.', 404);
          return json(res, 200, { id: run.id, answer: run.question || firstLines(run.summary ?? '', 4000) });
        }
        if (req.method === 'POST' && path === '/api/director/actions')
          return json(res, 200, await chatAction(live, await jsonBody(req, 2048)));
        if (req.method==='POST' && path==='/api/director/messages') {
          if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
          const input = await body(req, runBodyLimit);
          if (typeof input.input!=='string') throw new InputError('Enter a request.');
          const conversational = input.kind === 'auto', ownerAccess = input.kind !== 'answer' && !input.connectionId;
          if (conversational || input.kind === 'matchAction' || input.kind === 'previewAction') {
            const id=input.projectId==='auto' ? undefined : input.projectId;
            const scope = workspaceOf(live, input.workspaceId);
            const options = { projectId: id, scope, connectionId: input.connectionId };
            const command = widgetCommand(input.input);
            if (input.kind === 'matchAction') return json(res, 200, command ? { matched: false } : matchAction(live, input.input, options));
            if (!command && !input.files?.length && !input.images?.length) {
              const preview = await previewAction(live, input.input, options);
              if (!conversational || preview.matched !== false) return json(res, 200, preview);
            } else if (!command && !conversational) throw new InputError('Remove attachments to preview this action.');
            const named = /\bmy (?:open |assigned )?([a-z][a-z0-9]+) (tickets|work items)[?!.]*$/i.exec(input.input.trim());
            const sourceId = named && ticketSources(live).find(({ connector }) => connector.id === named[1].toLowerCase())?.connector.id;
            const action = intent(sourceId ? input.input.replace(named[0], 'my ' + named[2]) : input.input);
            if (action === 'status') return json(res, 200, briefing(engine, id, scope));
            if (action === 'blockers') return json(res, 200, blockers(engine, id, scope));
            if (action === 'tickets' || action === 'pickup')
              return json(res, 200, await assigned(live, id, undefined, { scope, pickup: action === 'pickup', connectionId: input.connectionId, sourceId }));
            if (action==='pause' || action==='resume') return json(res,200,{confirm:action});
            const widget = command || input.projectId === 'auto' && widgetRequest(input.input, live.savedProjects().map(project => project.name));
            input.kind=action==='clarify' || widget ? 'answer' : action;
          }
          const run=await live.create(input,{director:true, conversational, ownerAccess});
          engine.store.save();
          return json(res,201,{id:run.id,kind:run.kind});
        }
        if (req.method==='GET' && path==='/api/director/search') { const query = url.searchParams.get('q') ?? ''; return json(res,200,[...director.search(query), ...sync.search(query)]); }
        if (req.method === 'GET' && path === '/api/director/history') return json(res, 200, director.history(url.searchParams.get('owner')));
        if (req.method==='POST' && path==='/api/director/scan') {
          await director.checkNow(await jsonBody(req)); return json(res,200,director.recent());
        }
        const widget = await widgetRoute(live.widgets, req, path, jsonBody);
        if (widget) return json(res, ...widget);
        const widgetFrame = req.method === 'GET' && path.match(/^\/api\/widgets\/([a-f0-9-]{36})$/);
        if (widgetFrame) { const page = live.widgets.page(widgetFrame[1]); res.writeHead(200, frameHeaders); res.end(page); return; }
        const shells = path.match(/^\/api\/runs\/([a-f0-9-]+)\/shells$/);
        if (shells && req.method === 'GET') return json(res, 200, terminals.shells(shells[1]));
        if (shells && req.method === 'POST') return json(res, 201, await terminals.startShell(shells[1], await jsonBody(req, 1024)));
        const liveFile = path.match(/^\/api\/runs\/([a-f0-9-]+)\/files\/([a-f0-9-]{36})$/);
        if (liveFile && req.method === 'GET') return json(res, 200, await live.shown.files.view(liveFile[1], liveFile[2]));
        if (liveFile && req.method === 'POST') return json(res, 200, await live.shown.files.act(liveFile[1], liveFile[2], (await jsonBody(req, 1024)).action));
        const job = path.match(/^\/api\/jobs\/([a-f0-9-]{36})$/);
        if (job && req.method === 'GET') return json(res, 200, live.jobs.detail(job[1]));
        if (job && req.method === 'POST') return json(res, 200, await live.jobs.act(job[1], (await jsonBody(req, 1024)).action));
        const jobView = req.method === 'GET' && path.match(/^\/api\/jobs\/([a-f0-9-]{36})\/(page|picture)$/);
        if (jobView?.[2] === 'page') { const page = live.jobs.page(jobView[1]); res.writeHead(200, frameHeaders); res.end(page); return; }
        if (jobView) { const { bytes, type } = await live.jobs.picture(jobView[1], url.searchParams.get('name') ?? ''); res.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" }); res.end(bytes); return; }
        const shared = req.method === 'POST' && path.match(/^\/api\/(runs|jobs)\/([a-f0-9-]{36})\/(window|frame)$/);
        if (shared?.[1] === 'runs' && shared[3] === 'window') return json(res, 201, live.jobs.windows.start(shared[2], await jsonBody(req, 4096)));
        if (shared?.[1] === 'jobs' && shared[3] === 'frame') return json(res, 200, await live.jobs.windows.frame(shared[2], (await jsonBody(req, 6_000_000)).picture));
        const app = req.method === 'POST' && path.match(/^\/api\/jobs\/([a-f0-9-]{36})\/app\/(watch|control|parts)$/);
        if (app?.[2] === 'watch') { const { offered, allowed } = await live.appViews.watch(app[1]); await runStreams.send(res, offered, allowed); return; }
        if (app) return json(res, 200, app[2] === 'parts' ? await live.appViews.parts(app[1]) : await live.appViews.control(app[1], await jsonBody(req)));
        const handoff = req.method === 'POST' && path.match(/^\/api\/handoffs\/([a-f0-9-]{36})$/);
        if (handoff) return json(res, 200, await live.handoffs.act(handoff[1], await jsonBody(req, 65536)));
        const parkedPlan = req.method === 'POST' && path.match(/^\/api\/parked\/([a-f0-9-]+)$/);
        if (parkedPlan) return json(res, 200, await live.parked.act(parkedPlan[1], await jsonBody(req, 4096)));
        const ownerCommand = req.method === 'POST' && path.match(/^\/api\/runs\/([a-f0-9-]+)\/command$/);
        if (ownerCommand) return json(res, 200, await live.ownerCommands.act(ownerCommand[1], await jsonBody(req, 1024)));
        const steer = req.method === 'POST' && path.match(/^\/api\/(runs|conversations)\/([a-f0-9-]{36})(\/steer)?$/);
        if (steer && (steer[1] === 'runs') === Boolean(steer[3])) return json(res, 200, await live.steering[steer[3] ? 'act' : 'perform'](steer[2], await jsonBody(req, 65536)));
        if (path === '/api/terminals/stream' && req.method === 'GET') return terminals.stream((url.searchParams.get('ids') ?? '').split(','), res);
        if (path === '/api/terminals/profiles' && req.method === 'GET') return json(res, 200, await terminals.profiles.list());
        if (path === '/api/terminals/profiles' && req.method === 'POST') return json(res, 200, await terminals.profiles.list(await jsonBody(req)));
        if (req.method === 'GET' && path === '/api/cli-sessions') return json(res, 200, await terminals.earlier.list());
        const conversation = desktop && req.method === 'GET' && path.match(/^\/api\/conversations(?:\/(cli\/)?([\w-]+))?$/);
        if (conversation) return json(res, 200, conversation[2] ? await live.chatReader.told(conversation[1] ? 'cli' : 'chat', conversation[2]) : await live.chatReader.outline((url.searchParams.get('query') ?? '').slice(0, 200)));
        const earlier = path.match(/^\/api\/cli-sessions\/([a-f0-9-]{36})$/);
        if (earlier && req.method === 'GET') return json(res, 200, await terminals.earlier.read(earlier[1]));
        if (earlier && req.method === 'POST') return json(res, 201, await terminals.resume(earlier[1], (await jsonBody(req, 1024)).workspaceId));
        if (req.method==='GET' && path==='/api/providers/setup') { const states = await providerStates(terminals); sync.details.recheck('agent'); return json(res, 200, states); }
        if (req.method === 'POST' && path === '/api/providers/signout') { await signOutProvider(terminals, engine, (await jsonBody(req, 1024)).id); sync.details.recheck('agent'); return json(res, 200, {}); }
        if (req.method==='POST' && path==='/api/providers/install') return json(res,201,terminals.install((await jsonBody(req)).id));
        if (path === '/api/connectors/setup') { const reply = await connectionSetupRoute(live, terminals, req); sync.details.recheck('connection'); return json(res, ...reply); }
        if (req.method==='POST' && path==='/api/terminals') return json(res,201,await terminals.start(await jsonBody(req), { away }));
        const session=path.match(/^\/api\/terminals\/([a-f0-9-]+)$/);
        if (session && req.method==='POST') return json(res,200,terminals.control(session[1],await body(req,100000)));
        if (session && req.method==='GET') return terminals.subscribe(session[1],res);
      }
      const extension = path.match(/^\/api\/extensions\/([a-z][a-z0-9]{1,30})\/([a-zA-Z][a-zA-Z0-9]{0,39})$/);
      if (extension && req.method === 'POST') {
        const input = await jsonBody(req);
        if (input.kind === 'media') { sendMedia(res, await extensions.media(extension[1], extension[2], input)); return; }
        if (input.kind === 'stream') { const { offered, allowed } = await extensions.stream(extension[1], extension[2], input); await runStreams.send(res, offered, allowed); return; }
        return json(res, 200, await extensions.request(extension[1], extension[2], input));
      }
      if (extension && req.method === 'GET') {
        const { view } = extensions.resolve(extension[1], extension[2], Object.fromEntries(url.searchParams));
        res.writeHead(200, frameHeaders);
        res.end(view.html); return;
      }
      if (req.method === 'POST' && path === '/api/queue/hold') return json(res, 200, engine.holdQueue((await jsonBody(req)).seconds));
      if (req.method === 'POST' && path === '/api/queue/release') { await jsonBody(req); return json(res, 200, engine.releaseQueue()); }
      if (req.method === 'GET' && path === '/api/workspace') { await live.connectorPlugins.loadAll(); live.reconcileWorktrees(); if (!desktop) live.pullRequests.watch(); }
      if (req.method === 'GET' && path === '/api/workspace') return json(res, 200, { mode: 'local', ...(desktop && {desktop:true, jobs: live.jobs.list(), needs: { broken: live.needs.broken(), missing: live.needs.missing(), asking: live.needs.asking() }, handoffs: live.handoffs.list(), widgets: live.widgets.catalog(), shared: sync.overview(), devices: await devicesOverview(devices, { away: isAway(req, front) }), webhooks:{reviews:Boolean(desktop.secret),tickets:Boolean(desktop.ticketSecret)}, sessions:terminals.list().filter(item => !item.command), activity:director.recent(), workflowChecks:director.latest(), workflows:engine.store.state.workflows ?? [], paused:Boolean(engine.store.state.directorPaused), parked:live.parked.list(), staged,
        ...(isAway(req, front) && { hosted: true }), ticketSources:ticketCatalog(live), chatActions:hasChatActions(live), modelDefault: live.modelDefault,
        sources:live.registry.withHook('workflow.scan').filter(h=>h.access==='read').map(({connector})=>({
          id:connector.id,name:connector.name,tickets:Boolean(live.registry.hook(connector.id,'ticket.read')),
          projects:live.projects.filter(p=>live.connectors.active(p,connector.id) && live.connectors.allows(p,connector.id,'workflow.scan')).map(p=>p.id)
        }))}), extensions: extensions.catalog(), modelCatalog: live.modelCatalog, autoTiers: live.autoTiers, modelSuggestions: live.modelSuggestions(), providerSettings: live.providers.settings, localEndpoints: live.localEndpoints, localAgent: live.localAgent, connectors: live.connectorList.map(({ id, name, delivers, tickets, suggests }) => ({ id, name, delivers, tickets, suggests })), starters: live.starters.list(), missingRemotes: live.starters.remotes.list(), providerContracts: live.providers.contracts(), preferences: live.settingsRegistry.preferences(), traceViewer: traceViewer.size > 0, accessMode: live.accessMode, toolApprovals: live.toolApprovals, subagents: live.subagents, afk: live.afk, branchNaming: live.branchNaming, homeProjectId: live.homeProject()?.id ?? null, setupNeeded: isAway(req, front) ? Boolean(thisDevice?.staysOn && !thisDevice.setUp) : setupNeeded(engine.store.state) && (!devices || firstStart(devices)), concurrency: engine.concurrency, tasks: tasks.list().map(({ input, ...task }) => ({ ...task, request: cap(input, requestLength) })), labels, projects: live.projects, linkSuggestions: live.router.suggestions(), board: engine.store.state.board, runs: engine.runs.filter(run => run.mode === 'live').map(run => runSummary(run, live)) });
      if (path.startsWith('/api/board/')) { const result = await boardRoute(board, req, path); if (result) { sync?.boardChanged(result[1]); return json(res, ...result); } }
      const browserPath = path.match(/^\/api\/runs\/([a-f0-9-]+)\/browser\/(watch|control)$/);
      if (browserPath && req.method === 'POST') {
        if (browserPath[2] === 'control') return json(res, 200, await live.browserLive.control(browserPath[1], await jsonBody(req)));
        const { offered, allowed } = await live.browserLive.watch(browserPath[1]);
        await runStreams.send(res, offered, allowed); return;
      }
      const respondPath = path.match(/^\/api\/runs\/([a-f0-9-]+)\/respond$/);
      if (respondPath && req.method === 'POST') {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        return json(res, 200, live.interactions.answer(respondPath[1], await body(req, runBodyLimit)));
      }
      if (req.method === 'GET' && path === '/api/state') return json(res, 200, { mode: 'local', extensions: extensions.catalog(), modelCatalog: live.modelCatalog, autoTiers: live.autoTiers, providerSettings: live.providers.settings, accessMode: live.accessMode, toolApprovals: live.toolApprovals, branchNaming: live.branchNaming, homeProjectId: live.homeProject()?.id ?? null, labels, concurrency: engine.concurrency, runs: engine.runs.map(viewRun), projects: live.projects });
      if (req.method === 'GET' && path === '/api/tasks') return json(res, 200, tasks.list());
      if (req.method === 'POST' && path === '/api/tasks') {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        const input = await body(req, runBodyLimit); await live.prepareRepositories(input);
        return json(res, 201, tasks.save(input));
      }
      const networkPath = path.match(/^\/api\/runs\/([a-f0-9-]+)\/network$/);
      if (req.method === 'POST' && networkPath) return json(res, 200, viewRun(await live.settleNetwork(networkPath[1], await jsonBody(req))));
      const resultPath = path.match(/^\/api\/runs\/([a-f0-9-]+)\/result-action$/);
      if (req.method === 'POST' && resultPath) return json(res, 200, viewRun(live.resultActions.act(resultPath[1], await jsonBody(req))));
      const guidePath = path.match(/^\/api\/runs\/([a-f0-9-]+)\/guides\/([a-f0-9-]{36})\/remove$/);
      if (guidePath && req.method === 'POST') return json(res, 200, live.guides.remove(engine.get(guidePath[1]), guidePath[2]));
      const remainingPath = path.match(/^\/api\/runs\/([a-f0-9-]+)\/remaining$/);
      if (req.method === 'POST' && remainingPath) {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        return json(res, 200, viewRun(tasks.settleRemaining(remainingPath[1], await body(req))));
      }
      const taskImage = path.match(/^\/api\/tasks\/([a-f0-9-]+)\/images\/([1-9])$/);
      if (req.method === 'GET' && taskImage) {
        const { mimeType, bytes } = tasks.image(taskImage[1], Number(taskImage[2]));
        res.writeHead(200, { 'Content-Type': mimeType, 'Content-Length': bytes.length, 'Cache-Control': desktop ? 'no-store' : 'private, max-age=3600' });
        res.end(bytes); return;
      }
      const taskStart = path.match(/^\/api\/tasks\/([a-f0-9-]+)\/start$/);
      if (req.method === 'POST' && taskStart) {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        const options = await body(req);
        return json(res, 201, await tasks.start(taskStart[1], { review: Boolean(desktop && options?.review === true) }));
      }
      const editPath = path.match(/^\/api\/(tasks|runs)\/([a-f0-9-]+)\/edit$/);
      if (editPath) { const result = await editRoute({ tasks, live }, req, editPath[1], editPath[2]); if (result) return json(res, ...result); }
      if (req.method === 'GET' && path === '/api/analytics') return json(res, 200, analytics(engine.runs));
      if (req.method === 'GET' && path === '/api/update') return json(res, 200, await updates.fresh());
      if (req.method === 'POST' && path === '/api/update/check') { await jsonBody(req); return json(res, 200, await updates.check()); }
      if (req.method === 'GET' && path === '/api/changelog') return json(res, 200, await changelog(root, { version: appVersion, since: releaseVersion.test(url.searchParams.get('since') ?? '') ? url.searchParams.get('since') : null, all: url.searchParams.get('all') === '1' }));
      if (req.method === 'POST' && path === '/api/runs') {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        const request = await body(req, runBodyLimit);
        if (desktop && request.kind === undefined && desktopTaskKind(request.input) === 'answer') {
          return json(res, 201, await live.create({ ...request, kind: 'answer' }, { director: true }));
        }
        return json(res, 201, await live.create(request));
      }
      if (req.method === 'GET' && path === '/api/provider-limits') return json(res, 200, await live.providerLimits());
      if (req.method === 'GET' && path === '/api/editors') return json(res, 200, live.editors());
      if (req.method === 'GET' && path === '/api/connections') return json(res, 200, await live.connections());
      if (req.method === 'POST' && path === '/api/providers') {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        return json(res, 200, live.setProvider(await body(req)));
      }
      if (req.method === 'POST' && path === '/api/local-endpoints') return json(res, 200, live.setLocalEndpoints(await jsonBody(req)));
      if (req.method === 'POST' && path === '/api/local-agent') return json(res, 200, live.setLocalAgent(await jsonBody(req)));
      if (req.method === 'GET' && path === '/api/connectors') { await live.connectorPlugins.loadAll(); return json(res, 200, live.connectorList); }
      if (req.method === 'POST' && path === '/api/connectors') {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        return json(res, 200, live.setGlobalConnector(await body(req)));
      }
      if (path.startsWith('/api/connectors/plugins')) { const result = await connectorPluginRoute(live, req, path); if (result) return json(res, ...result); }
      if (req.method === 'POST' && path === '/api/setup/complete') { await jsonBody(req); if (isAway(req, front)) thisDevice?.update({ setUp: true }); return json(res, 200, completeSetup(engine.store)); }
      if (req.method === 'GET' && path === '/api/settings') { const repository = url.searchParams.get('repository'); return json(res, 200, live.settingsRegistry.describe(repository ? { repository } : {})); }
      if (req.method === 'POST' && path === '/api/settings') {
        const input = await jsonBody(req, 600000);
        if (input.key === 'director.workflows' && input.previous && JSON.stringify(input.previous) !== JSON.stringify(engine.store.state.workflows ?? []))
          throw new InputError('Workflows changed. Refresh before saving.', 409);
        const saved = await live.settingsRegistry.set(input.key, input.value, input.repository ? { repository: input.repository } : {});
        sync?.schedule(0);
        return json(res, 200, saved);
      }
      if (req.method === 'POST' && path === '/api/access') {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        return json(res, 200, live.setAccess(await body(req)));
      }
      if (req.method === 'POST' && path === '/api/branch-naming') {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        return json(res, 200, live.setBranchNaming(await body(req)));
      }
      if (req.method === 'POST' && path === '/api/concurrency') {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        return json(res, 200, { concurrency: engine.setConcurrency((await body(req)).concurrency) });
      }
      if (req.method === 'POST' && path === '/api/models/refresh') {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        await body(req);
        return json(res, 200, await live.refreshModels());
      }
      if (req.method === 'POST' && path === '/api/models/tiers') return json(res, 200, live.setAutoTiers(await jsonBody(req)));
      if (req.method === 'POST' && path === '/api/models/enabled') return json(res, 200, live.setModelEnabled(await jsonBody(req)));
      const modelPath = path.match(/^\/api\/runs\/([a-f0-9-]+)\/model$/);
      if (req.method === 'POST' && modelPath) return json(res, 200, viewRun(live.switchModel(modelPath[1], await jsonBody(req))));
      const turnPath = path.match(/^\/api\/runs\/([a-f0-9-]+)\/turn$/);
      if (req.method === 'POST' && turnPath) return json(res, 200, viewRun(await live.setTurn(turnPath[1], await jsonBody(req))));
      const usagePath = path.match(/^\/api\/runs\/([a-f0-9-]+)\/usage-recovery$/);
      if (req.method === 'POST' && usagePath) return json(res, 201, viewRun(await live.recoverUsage(usagePath[1], await jsonBody(req))));
      if (req.method === 'GET' && path === '/api/projects') return json(res, 200, live.projects);
      if (req.method === 'GET' && path === '/api/folders') return json(res, 200, await listFolders(url.searchParams.get('path') ?? '~'));
      if (req.method === 'POST' && path === '/api/folders/pick') { const input = await jsonBody(req); return json(res, 200, await pickFolder({ multiple: input?.multiple === true })); }
      if (req.method === 'POST' && path === '/api/routing/preview') return json(res, 200, await live.router.preview(await jsonBody(req)));
      if (req.method === 'POST' && path === '/api/routing/link') return json(res, 200, live.router.link((await jsonBody(req)).ids));
      if (req.method === 'POST' && path === '/api/routing/dismiss') return json(res, 200, live.router.dismiss((await jsonBody(req)).ids));
      if (req.method === 'POST' && path === '/api/projects/inspect') {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        return json(res, 200, await live.inspect((await body(req)).repositoryPath));
      }
      if (req.method === 'POST' && path === '/api/projects/add') {
        const input = await jsonBody(req);
        if (input.confirmed !== true) throw new InputError('Confirm the repository and trusted commands before enabling live execution.');
        const added = await live.repositories.add(input);
        return json(res, added.created ? 201 : 200, added);
      }
      if (req.method === 'POST' && path === '/api/starters') return json(res, 201, await live.starters.create(await jsonBody(req)));
      if (req.method === 'POST' && path === '/api/starters/remote') return json(res, 200, await live.starters.remotes.act(await jsonBody(req)));
      if (req.method === 'POST' && path === '/api/projects/create') {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        return json(res, 201, await live.createRepository(await body(req)));
      }
      const checksPath = path.match(/^\/api\/projects\/([a-f0-9-]+)\/checks$/);
      if (req.method === 'POST' && checksPath) {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        return json(res, 200, live.addRecipeSteps(checksPath[1], await body(req)));
      }
      const instructionPath = path.match(/^\/api\/projects\/([a-f0-9-]+)\/instructions$/);
      if (req.method === 'POST' && instructionPath) {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        return json(res, 200, live.addInstruction(instructionPath[1], await body(req)));
      }
      if (path.startsWith('/api/storage')) { const result = await storageRoute(storage, keptByConnectors, req, path); if (result) return json(res, ...result); }
      if (path.startsWith('/api/brain')) { const result = await brainRoute(live, req, path, url); if (result) return json(res, ...result); }
      const connectorPath = path.match(/^\/api\/projects\/([a-f0-9-]+)\/connectors$/);
      if (req.method === 'POST' && connectorPath) return json(res, 200, live.setConnector(connectorPath[1], await jsonBody(req)));
      const branchesPath = path.match(/^\/api\/projects\/([a-f0-9-]+)\/branches$/);
      if (req.method === 'GET' && branchesPath) return json(res, 200, await live.landings.branches(branchesPath[1], { remote: url.searchParams.get('remote') === '1' }));
      if (req.method === 'POST' && path === '/api/pull-requests') return json(res, 200, { runs: (await live.pullRequests.open(await jsonBody(req))).map(viewRun) });
      if (req.method === 'POST' && path === '/api/landings') return json(res, 201, viewRun(await live.landings.create(landingInput(live, await jsonBody(req)))));
      const memoryPath = path.match(/^\/api\/projects\/([a-f0-9-]+)\/memory$/);
      if (req.method === 'GET' && memoryPath) return json(res, 200, live.projectMemory(memoryPath[1]));
      const projectPath = path.match(/^\/api\/projects(?:\/([a-f0-9-]+))?$/);
      if (req.method === 'POST' && projectPath) {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        return json(res, 200, await live.saveProject(await body(req), projectPath[1]));
      }
      const historyPath = path.match(/^\/api\/runs\/([a-f0-9-]+)\/history$/);
      if (req.method === 'GET' && historyPath) {
        const current = engine.get(historyPath[1]), runs = [], seen = new Set([current.id]);
        let previous = current.previousRunId;
        while (previous && !seen.has(previous)) {
          const run = engine.runs.find(item => item.id === previous);
          if (!run) break;
          await live.steps?.mark(run); runs.push(viewRun(run)); seen.add(previous); previous = run.previousRunId;
        }
        return json(res, 200, runs);
      }
      const livePath = path.match(/^\/api\/runs\/([a-f0-9-]+)\/(diff|followup|interrupt|recipe|events)$/);
      if (livePath && req.method === 'POST' && ['followup', 'interrupt', 'recipe'].includes(livePath[2])) {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        const input = await body(req, runBodyLimit);
        const action = { recipe: 'continueWithRecipe', interrupt: 'interrupt', followup: 'followup' }[livePath[2]];
        return json(res, 201, await live[action](livePath[1], input));
      }
      if (livePath && req.method === 'GET' && livePath[2] === 'diff') return json(res, 200, await live.diff(livePath[1]));
      if (livePath && req.method === 'GET' && livePath[2] === 'events') {
        engine.get(livePath[1]);
        openEventStream(res);
        let previous = '';
        const send = () => { const run = engine.get(livePath[1]), snapshot = JSON.stringify([run, handoffView(run, live)]); if (snapshot !== previous) { previous = snapshot; res.write(`data: ${JSON.stringify(viewRun(run))}\n\n`); } };
        send(); const timer = setInterval(send, 500);
        const close = () => { clearInterval(timer); live.clients.delete(close); res.end(); };
        live.clients.add(close); req.on('close', close); return;
      }
      const offerPath = path.match(/^\/api\/runs\/([a-f0-9-]+)\/offers\/([a-f0-9-]+)(\/undo)?$/);
      if (req.method === 'POST' && offerPath) { const input = await jsonBody(req); return json(res, 200, offerPath[3] ? await live.undoOffer(offerPath[1], offerPath[2]) : await live.answerOffer(offerPath[1], offerPath[2], input)); }
      const worktreePath = path.match(/^\/api\/runs\/([a-f0-9-]+)\/worktree\/remove$/);
      if (req.method === 'POST' && worktreePath) {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        await body(req);
        return json(res, 200, viewRun(await live.removeWorktree(worktreePath[1])));
      }
      const openPath = path.match(/^\/api\/runs\/([a-f0-9-]+)\/open$/);
      if (req.method === 'POST' && openPath) { const input = await jsonBody(req); return json(res, 200, await live.openWorkspace(openPath[1], input.target, input.editor)); }
      const stoppedRunPath = path.match(/^\/api\/runs\/([a-f0-9-]+)\/(accept-preexisting|finish-as-is)$/);
      if (req.method === 'POST' && stoppedRunPath) {
        await jsonBody(req);
        const action = { 'accept-preexisting': 'acceptPreexisting', 'finish-as-is': 'finishAsIs' }[stoppedRunPath[2]];
        return json(res, 201, viewRun(await live[action](stoppedRunPath[1])));
      }
      const deliveryRepair = path.match(/^\/api\/runs\/([a-f0-9-]+)\/delivery\/repair$/);
      if (req.method === 'POST' && deliveryRepair) { const input = await jsonBody(req); return json(res, 201, await live.pullRequests.repair(deliveryRepair[1], input.reason ?? 'ci')); }
      const pullRequest = path.match(/^\/api\/runs\/([a-f0-9-]+)\/delivery\/pull-request$/);
      if (req.method === 'POST' && pullRequest) { const input = await jsonBody(req); return json(res, 200, viewRun(await live.openPullRequest(pullRequest[1], { base: input.base }))); }
      const deliveryRefresh = path.match(/^\/api\/runs\/([a-f0-9-]+)\/delivery\/refresh$/);
      if (req.method === 'POST' && deliveryRefresh) {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        await body(req);
        return json(res, 200, await live.refreshDelivery(deliveryRefresh[1]));
      }
      const startNow = path.match(/^\/api\/runs\/([a-f0-9-]+)\/start$/);
      if (req.method === 'POST' && startNow) {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        await body(req);
        return json(res, 200, engine.startNow(startNow[1]));
      }
      const cancel = path.match(/^\/api\/runs\/([a-f0-9-]+)\/cancel$/);
      if (req.method === 'POST' && cancel) {
        if (!req.headers['content-type']?.startsWith('application/json')) throw new InputError('Use application/json', 415);
        return json(res, 200, engine.cancel(cancel[1]));
      }
      if (devices && await remoteFileRoute(devices, req, res, url, path)) return;
      if (await evidenceRoute({ live, engine, viewRun, traceViewer }, req, res, url, path)) return;
      const clientRoute = (desktop && /^\/(?:director|library|sessions|running|activity|workflows|chats(?:\/all)?|(?:projects|shared)\/[a-f0-9-]+|there\/[a-z0-9.-]+(?::\d+)?\/(?:sessions|(?:chat|runs)\/[a-f0-9-]+))$/.test(path)) || /^\/(?:welcome|setup(?:\/keyboard|\/integrations|\/profiles|\/devices)?|brain|admin(?:\/projects(?:\/(?:new|[a-f0-9-]+))?)?|(?:runs|chat)\/[a-f0-9-]+|extensions\/[a-z][a-z0-9]{1,30}\/[a-zA-Z][a-zA-Z0-9]{0,39})?$/.test(path);
      const clientAsset = /^\/assets\/[a-zA-Z0-9_.-]+\.(?:js|css)$/.test(path);
      if (req.method === 'GET' && (clientRoute || clientAsset)) {
        const name = clientRoute ? 'index.html' : path, content = appAssets.get(name);
        if (!content) throw new InputError(clientRoute ? 'Frontend unavailable. Build and restart dispatch.' : 'Asset not found', clientRoute ? 503 : 404);
        res.writeHead(200, { 'Content-Type': types[extname(name)] }); res.end(content); return;
      }
      json(res, 404, { error: 'Not found' });
    } catch (error) {
      if (res.headersSent) { res.destroy(); return; }
      json(res, error.status ?? 500, { error: error.status ? error.message : 'Unexpected server error. Inspect server logs.', ...(error.question ? { question: error.question } : {}) });
      if (!error.status) console.error(error);
    }
  };
  const server = http.createServer(answer);
  server.once('listening', () => live.resultActions.resume());
  if (desktop) {
    const tick = () => { sync.details.watchSetup(); live.parked.tick().catch(error => console.error('Parked chats:', error.message)); return director.tick().catch(error => console.error('Workflow tick:',error.message)).finally(wakeOnEvent); };
    let timer, stopUpdates;
    const describe = () => { try { saveAbout(devices); } catch (error) { console.error('Profile summary:', error.message); } };
    server.once('listening', () => { timer = setInterval(() => { tick(); describe(); }, 30000); tick(); describe(); sync.start(); devices.servers.start(); stopUpdates = devices.updates.schedule(); openDoor(devices, answer).catch(error => console.error('Front door:', error.message)); });
    const stop = () => { stopped = true; clearInterval(timer); clearTimeout(wakeTimer); };
    server.once('close', stop);
    server.stopDesktop = () => { stop(); stopUpdates?.(); sync.stop(); devices.servers.stop(); devices.joining.stop(); door?.stop(); terminals.close(); live.jobs.close(); void live.appViews.close(); };
    server.devices = devices;
    server.stopProfiles = () => headless ? devices.profiles.close(devices.profiles.list().map(({ id }) => id).filter(id => id !== primaryId)) : null;
  }
  return server;
}
const isAway = (req, front) => front || req.headers['x-dispatch-away'] === '1';

function connectDevices({ engine, live, sync, thisDevice, terminals, headless, resources, options = {} }) {
  const { send } = options, profiles = new LocalServices({ dataDir: engine.dataDir, resources });
  const activity = async () => { const { running, chats, working } = await activityOf(profiles.running()); return { terminals: running, chats, working }; };
  const updates = new DeviceUpdates({ installation: Installation.of(root), device: thisDevice, activity, quit: options.quit, ...options.updates });
  const servers = new Servers({ engine, sync, send, everyMs: options.everyMs }), joining = new Joining({ device: thisDevice, servers, send, everyMs: options.everyMs });
  const runs = new HostRuns({ live, thisDevice, sync, clone: options.clone });
  Object.assign(servers, { runs, made: new MadeThere({ engine, servers }) });
  const keeper = new ProfileKeeper({ db: engine.store.db, records: sync.records, identity: sync.identity, runs, details: sync.details, sync });
  const door = thisDevice.root === engine.dataDir ? new Door({ device: thisDevice, profiles, keeper, send, headless, updates }) : null;
  const copies = new LocalCopies({ live, sync, clone: options.clone }), library = new Library({ live, sync, copies, servers });
  Object.assign(sync, { servers, keeper, library });
  return { engine, live, sync, copies, library, device: thisDevice, profiles, terminals, servers, joining, keeper, door, headless, send, updates, everywhere: new UpdatesEverywhere({ updates, servers }), execute: options.execute, firstPort: options.firstPort, network: { nearby: [], suggested: null }, link: new DoorLink({ device: thisDevice, profiles, door }) };
}

// A server's profiles all run from the start, so their workflows keep their times. On a computer, the app starts them.
async function openDoor({ door, profiles, headless }, answer) {
  if (!door) return;
  door.listen = port => new Promise((resolve, reject) => {
    const listener = http.createServer(answer).once('error', reject).listen(port, '127.0.0.1', () => resolve());
    door.unlisten = () => { door.unlisten = null; listener.closeAllConnections(); listener.close(); };
  });
  await door.start();
  if (headless) await Promise.all(profiles.list().filter(({ id }) => id !== primaryId).map(({ id }) => profiles.ensure(id)));
}

async function insideRoute(devices, area, action, input) {
  if (area === 'host' && action === 'version') return { build: devices.updates.release?.build ?? null };
  if (area === 'host' && action === 'setup') return hostSetup(devices, input);
  if (area === 'host' && action === 'devices') return devices.link.call('manage', input);
  if (area === 'keeper' && action === 'report') return removalReport(devices);
  if (area === 'keeper' && action === 'need') return devices.live.needs.act(input);
  if (area === 'keeper' && action === 'steer') return devices.live.steering.perform(input.id, input.input ?? {});
  if (area === 'keeper') return devices.keeper.perform(input.device ?? {}, action, input.data ?? {});
  if (area === 'door' && devices.door) return devices.door.control(action, input);
  throw new InputError('Not found', 404);
}

function saveAbout(devices) {
  const about = contentsOf(devices), text = JSON.stringify(about);
  if (devices.about === text) return;
  writePrivate(aboutPath(devices.engine.dataDir), about);
  devices.about = text;
}
function serverPort(res) { return res.socket.localPort; }

const held = new Set(), lockText = () => [process.pid, processStarted(process.pid)].filter(Boolean).join('\n');
// One local process owns each store. Crash recovery removes a stale PID lock, including a PID that a restarted container gave to another process.
export function acquireLock(directory) {
  mkdirSync(directory, { recursive: true });
  const path = join(directory, 'server.lock');
  if (existsSync(path)) {
    const [owner, started] = readFileSync(path, 'utf8').split('\n'), pid = Number(owner);
    if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('Invalid server.lock; inspect it before removing it.');
    if (held.has(path) || pid !== process.pid && sameProcess(pid, started)) throw new Error(`dispatch data directory is in use by PID ${pid}`);
    unlinkSync(path);
  }
  const fd = openSync(path, 'wx', 0o600); writeFileSync(fd, lockText()); closeSync(fd);
  held.add(path);
  return () => { held.delete(path); if (existsSync(path) && readFileSync(path, 'utf8') === lockText()) unlinkSync(path); };
}
export async function startServer({ dataDir = resolve(process.env.DISPATCH_DATA_DIR ?? join(root, '.dispatch')),
  resources = process.env.DISPATCH_DESKTOP, port = Number(process.env.PORT ?? 4317), origin } = {}) {
  const desktop = resources && { resources, token: randomBytes(32).toString('hex'), origin };
  if (desktop) {
    process.umask(0o077);
    const path=join(dataDir,'reviews.secret');
    if (existsSync(path)) desktop.secret=readFileSync(path,'utf8').trim();
    const ticketPath = join(dataDir, 'tickets.secret');
    if (existsSync(ticketPath)) desktop.ticketSecret = readFileSync(ticketPath, 'utf8').trim();
  }
  const concurrency = Number(process.env.DISPATCH_CONCURRENCY ?? (desktop ? 3 : 1));
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > maxConcurrency) throw new Error(`DISPATCH_CONCURRENCY must be 1–${maxConcurrency}`);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid PORT');
  process.env.PATH = withUserPrograms(process.env.PATH);
  const unlock = acquireLock(dataDir);
  if (origin) firstServerProfile(dataDir);
  let engine;
  try { engine = new Engine({ dataDir, concurrency, desktop:Boolean(desktop) }); } catch (error) { unlock(); throw error; }
  const updates = new Updates({ root, version: appVersion });
  const server = createServer(engine, { desktop, devFraming: process.env.DISPATCH_DEV_FRAMING === '1', updates });
  const stopChecking = updates.schedule();
  void loadShellEnvironment();
  for (const failure of await engine.live.loadConnectors()) console.error(`dispatch: connector ${failure.path} did not load: ${failure.error}`);
  server.on('error', error => { unlock(); console.error(error); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => { if (desktop) writeFileSync(join(dataDir,'desktop.json'),JSON.stringify({pid:process.pid,started:processStarted(process.pid),port:server.address().port,token:desktop.token,origin}),{mode:0o600}); console.log(`dispatch: http://127.0.0.1:${server.address().port}`); engine.pump(); });
  let stopping;
  const stop = () => stopping ??= shutdown();
  async function shutdown() {
    stopChecking();
    server.stopDesktop?.();
    await server.stopProfiles?.();
    server.close();
    await engine.shutdown();
    if (desktop) {
      unlinkSync(join(dataDir, 'desktop.json'));
      // WebKit can hold a socket open while the app waits for us to exit.
      // Let the quit response flush, then close any remaining viewers.
      setTimeout(() => server.closeAllConnections(), 500).unref();
    }
    unlock();
  }
  if (desktop) desktop.quit = stop;
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await startServer();
