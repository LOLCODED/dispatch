import { defaultHome, validHome } from './widget-layout.mjs';
// Personal settings for this dispatch install, shared by the server (which stores them) and the browser (which caches
// them under its old localStorage names so a page never flashes the wrong theme while it loads).

const enumOf = (values, cache, description) => ({ type: 'enum', values, default: values[0], cache, description });
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const shortJson = value => JSON.stringify(value).length <= 4000;

const sessionId = id => typeof id === 'string' && /^[a-f0-9-]{1,64}$/.test(id);
const uniqueIds = ids => Array.isArray(ids) && ids.every(sessionId) && new Set(ids).size === ids.length;
const ratio = n => Number.isInteger(n) && n >= 25 && n <= 75;
const tabName = name => typeof name === 'string' && name.trim() && name.length <= 80;
export function validSessionLayout(layout) {
  if (!record(layout)) return false;
  const ids = new Set();
  if (layout.groups !== undefined) {
    function visit(tree, depth = 0) {
      if (sessionId(tree) && !ids.has(tree)) { ids.add(tree); return true; }
      return depth < 64 && record(tree) && typeof tree.vertical === 'boolean' && ratio(tree.ratio) &&
        visit(tree.a, depth + 1) && visit(tree.b, depth + 1);
    }
    if (!Array.isArray(layout.groups) || !layout.groups.every(g => record(g) && !ids.has(g.focus) &&
      visit(g.tree) && ids.has(g.focus) && (g.name === undefined || tabName(g.name)))) return false;
    if (ids.size ? !layout.groups.some(g => g.focus === layout.current) : layout.current != null) return false;
  } else {
    // Older desktops stored the visible pair separately from the tab strip.
    if (!uniqueIds(layout.tabs) || !uniqueIds(layout.panes) || layout.panes.length > 2 ||
        !layout.panes.every(id => layout.tabs.includes(id)) || ![0, 1].includes(layout.focus) ||
        typeof layout.vertical !== 'boolean' || (layout.ratio !== undefined && !ratio(layout.ratio))) return false;
    for (const id of layout.tabs) ids.add(id);
  }
  return record(layout.names ?? {}) && Object.entries(layout.names ?? {}).every(([id, name]) => ids.has(id) && tabName(name)) &&
    record(layout.views ?? {}) && Object.entries(layout.views ?? {}).every(([id, panel]) =>
      sessionId(id) && ['chat','terminal','diff','browser','files','checks'].includes(panel)) &&
    Array.isArray(layout.terminals ?? []) && (layout.terminals ?? []).every(t => record(t) && ids.has(t.id) &&
      typeof t.profile === 'string' && typeof t.name === 'string' && (!t.sessionId || sessionId(t.sessionId)) && (!t.projectId || sessionId(t.projectId)) && (!t.runId || sessionId(t.runId)));
}

const idList = value => Array.isArray(value) && value.length <= 500 && value.every(item => typeof item === 'string' && item.length <= 1000);
const homeWidgets = ['terminal','decision','active','review','completed','automation'];
const homeLayouts = ['Director','Workspace','Overview'];
export const preferenceSpecs = {
  'desktop.scope': { type: 'string', default: '', cache: 'desk.scope', description: 'Selected desktop workspace ID, or empty for all.', valid: id => id === '' || sessionId(id) },
  'desktop.sessions': {
    type: 'json', default: {}, cache: 'desk.layouts', description: 'Open tabs, panes and terminal launch locations by workspace.',
    valid: value => record(value) && JSON.stringify(value).length <= 128000 &&
      Object.entries(value).every(([key, layout]) => (key === 'all' || sessionId(key)) && validSessionLayout(layout)),
  },
  'desktop.workspaces': {
    type: 'json', default: [], cache: 'dispatch-workspaces', description: 'Projects: named groups of connected repository IDs, as [{ id, name, projectIds, ticket }]. No IDs means every repository; ticket files chats that mention it.',
    valid: groups => Array.isArray(groups) && groups.length <= 40 && new Set(groups.map(g => g?.id)).size === groups.length &&
      groups.every(g => record(g) && typeof g.id === 'string' && /^[a-f0-9-]{1,64}$/.test(g.id) &&
        typeof g.name === 'string' && g.name.trim() && g.name.length <= 60 &&
        Array.isArray(g.projectIds) && g.projectIds.length <= 100 &&
        (g.ticket === undefined || typeof g.ticket === 'string' && g.ticket.trim() && g.ticket.length <= 80) &&
        (g.title === undefined || typeof g.title === 'string' && g.title.length <= 200) &&
        g.projectIds.every(id => typeof id === 'string' && /^[a-f0-9-]{1,64}$/.test(id)) &&
        new Set(g.projectIds).size === g.projectIds.length),
  },
  'desktop.projectOrder': { type: 'json', default: [], cache: 'dispatch-project-order', description: 'Project IDs in sidebar order; repo:<id> stands for a repository outside every project.', valid: idList },
  'desktop.dismissedOffers': { type: 'json', default: [], cache: 'dispatch-dismissed-offers', description: 'Suggestions and reminders you closed: projects by ticket or repositories, and connections a device lacks.', valid: idList },
  'desktop.groupTickets': enumOf(['ask', 'always', 'never'], 'dispatch-group-tickets', 'When two open chats mention one ticket: suggest a group, group them, or do nothing.'),
  'desktop.groupRepositories': enumOf(['ask', 'always', 'never'], 'dispatch-group-repositories', 'When a chat changes several repositories: suggest a project, make one, or do nothing.'),
  'desktop.offerLater': enumOf(['ask', 'never'], 'dispatch-offer-later', 'When work would better wait: offer to park the chat until a set time, or only when you ask for it.'),
  'desktop.groupRefusals': { type: 'json', default: {}, cache: 'dispatch-group-refusals', description: 'Suggestions declined in a row, by kind. Two in a row stop that kind.', valid: value => record(value) && Object.entries(value).every(([kind, count]) => ['ticket', 'repositories'].includes(kind) && Number.isInteger(count) && count >= 0) },
  'desktop.delivery': {type:'json',default:{},cache:'dispatch-desktop-delivery',description:'Remembered dispatch delivery choices per project id, local or pr.', valid:value=>record(value) && shortJson(value) && Object.entries(value).every(([id,v])=>/^[a-f0-9-]{1,64}$/.test(id) && ['local','pr'].includes(v))},
  'desktop.home': { type: 'json', default: defaultHome, cache: 'dispatch-home', description: 'Widgets on Home, in order, as [{ id, w, h }]. w is 2, 3, 4 or 6 of 6 columns, h is 1 or 2 rows.', valid: validHome },
  'desktop.layout': enumOf(homeLayouts, 'dispatch-desktop-layout', 'Desktop home preset.'),
  'desktop.panels': {type:'json',default:{},cache:'dispatch-desktop-panels',description:'Visible widgets in each desktop layout, in display order.',valid: value => record(value) && Object.entries(value).every(([name,items])=>homeLayouts.includes(name) && Array.isArray(items) && items.length===new Set(items).size && items.every(key=>homeWidgets.includes(key)))},
  'desktop.heights': {type:'json',default:{},cache:'dispatch-desktop-heights',description:'Preferred desktop widget heights in pixels.',valid:value=>record(value) && Object.entries(value).every(([key,size])=>homeWidgets.includes(key) && Number.isInteger(size) && size>=140 && size<=3000)},
  'appearance.theme': enumOf(['system', 'dark', 'light'], 'dispatch-theme', 'Colour theme: follow the system, dark or light.'),
  'appearance.motion': enumOf(['system', 'reduce', 'full'], 'dispatch-motion', 'Animation: follow the system, reduce or full.'),
  'runs.layout': enumOf(['default', 'vibe', 'technical'], 'dispatch-run-layout', 'How a run page arranges its tiles.'),
  'runs.tileFocus': enumOf(['hover', 'click'], 'dispatch-tile-focus', 'A tile takes focus when the mouse moves over it, or on click.'),
  'runs.tileStroke': enumOf(['on', 'off'], 'dispatch-tile-stroke', 'Outline the focused tile.'),
  'home.list': enumOf(['reveal', 'open'], 'dispatch-home-list', 'Show tasks under the composer on scroll, or always.'),
  'composer.afterDispatch': enumOf(['open', 'stay'], 'dispatch-after-dispatch', 'Open the run after dispatching, or stay on the composer.'),
  'composer.model': { type: 'json', default: null, cache: 'dispatch-execution', description: 'The model the composer starts with on this computer, which is the one picked last: { provider, model, effort }, or null for Auto.', valid: value => value === null || value === 'auto' || (record(value) && typeof value.provider === 'string' && shortJson(value)) },
  'composer.deviceModels': { type: 'json', default: {}, cache: 'dispatch-device-models', description: 'The model picked last for new chats on each connected device, by its address: { provider, model, effort }, or null for its own default.', valid: value => record(value) && shortJson(value) && Object.values(value).every(choice => choice === null || record(choice) && typeof choice.provider === 'string') },
  editor: { type: 'string', default: '', cache: 'dispatch-editor', description: 'Editor command used to open worktrees; empty uses the first one found.', valid: value => typeof value === 'string' && value.length <= 200 },
  'attention.sound': enumOf(['off', 'on'], 'dispatch-attention-sound', 'Play a sound when a task needs you.'),
  'attention.notify': enumOf(['off', 'on'], 'dispatch-attention-notify', 'Show a browser notification when something needs you and dispatch is not in front. Each browser also has to allow it once, in Settings.'),
  'attention.volume': { type: 'integer', default: 60, cache: 'dispatch-attention-volume', description: 'Sound volume, 0 to 100.', valid: value => Number.isInteger(value) && value >= 0 && value <= 100 },
  alerts: { type: 'json', default: {}, cache: 'dispatch-alerts', description: 'Banners to show: { usage, review, storage, folders, update } as true or false.', valid: value => record(value) && Object.values(value).every(item => typeof item === 'boolean') },
  keybinds: { type: 'json', default: {}, cache: 'dispatch-keybinds', description: 'Keyboard shortcuts by action, e.g. { "fullScreen": "Alt+F" }.', valid: value => record(value) && Object.values(value).every(item => typeof item === 'string' && item.length <= 40) && shortJson(value) },
};

export function validPreference(key, value) {
  const spec = preferenceSpecs[key];
  if (!spec) return false;
  return spec.type === 'enum' ? spec.values.includes(value) : spec.valid(value);
}

export const preferenceValue = (stored, key) => stored && Object.hasOwn(stored, key) && validPreference(key, stored[key]) ? stored[key] : preferenceSpecs[key].default;

// The cache keeps the string forms the browser always used, so older cached values still read.
export const cacheText = (key, value) => preferenceSpecs[key].type === 'json' ? JSON.stringify(value) : String(value);
export function fromCache(key, text) {
  if (text === null || text === undefined) return undefined;
  const spec = preferenceSpecs[key];
  let value = text;
  if (spec.type === 'json') { try { value = JSON.parse(text); } catch { return undefined; } }
  if (spec.type === 'integer') value = Number(text);
  return validPreference(key, value) ? value : undefined;
}

// What a browser keeps for itself — drafts, dismissed banners, last-used choices, tile positions — and the page's own event and class names.
// None is a setting; anything else the web code stores must be a preference above (tests/settings.test.mjs).
export const browserStateKeys = ['dispatch-draft', 'dispatch-opened', 'dispatch-text-attachments', 'dispatch-followup-', 'dispatch-chat-shells-', 'dispatch-question-', 'dispatch-game', 'dispatch-game-best-', 'dispatch-tiles', 'dispatch-tiles-', 'dispatch-board-folder', 'dispatch-select-collapsed', 'dispatch-seen-version', 'dispatch-update-told', 'dispatch-land-strategy', 'dispatch-pr-base-', 'dispatch-usage-alert-dismissed', 'dispatch-review-alert-dismissed-until', 'dispatch-storage-alert-dismissed-until', 'dispatch-disk-alert-dismissed-until', 'dispatch-folder-alert-dismissed-until', 'dispatch-update-alert-dismissed-until', 'dispatch-browser-dismissed-', 'dispatch-full-screen-key'];
export const browserEvents = ['dispatch-new-chat', 'dispatch-refresh', 'dispatch-flight', 'dispatch-profile', 'dispatch-open-project', 'dispatch-open-starter', 'dispatch-compose', 'dispatch-leave-frame'];
