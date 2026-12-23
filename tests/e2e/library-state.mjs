// A profile kept on a server called Shed, with 240 repositories, seen from a computer that has a few of them.
const names = 'billing web invoices-api design-notes mail-queue price-list audit-log status-page'.split(' ');
const item = (name, index, fields) => ({ id: `repo-${index}`, name, icon: null, remote: `example.com/team/${name}`, git: true, project: null, folder: null, on: { server: { unpushed: 0, waiting: false } }, usedAt: 1000 - index, delivery: 'pull-request', branch: 'main', commands: [], trackRemote: true, job: null, needs: null, ...fields });
const here = (name, fields) => ({ project: `p-${name}`, folder: `~/code/${name}`, on: { server: { unpushed: 0 }, d1: { unpushed: 0 } }, ...fields });
const does = [{ label: 'Read charts', access: 'read' }, { label: 'Send charts', access: 'write' }];
const plugin = (name, index, fields) => ({ id: `plugin-${index}`, kind: 'plugin', name, icon: null, description: 'Draws charts from your data and adds them to a chat.', does, remote: `example.com/team/${name.toLowerCase()}`, git: true, on: { server: { broken: false } }, here: false, folder: null, version: null, usedAt: 990 - index, job: null, needs: null, ...fields });
export const plugins = [plugin('Charts', 1, { here: true, version: 'a1b2c3d', on: { server: { broken: false }, d1: { broken: false } }, needs: { kind: 'update' } }), plugin('Calendar', 2), plugin('Ticket board', 3, { here: true, folder: '~/code/board', on: { server: { broken: false }, d1: { broken: false } } })];
const many = Array.from({ length: 232 }, (_, index) => item(`service-${index}`, index + 8));
export const library = {
  home: { id: 'server', name: 'Shed', here: false, open: true, manages: true }, host: { name: 'Forge', permitted: true, label: 'Create a private repository' },
  devices: [{ id: 'server', name: 'Shed', here: false, home: true, online: true }, { id: 'd1', name: 'This computer', here: true, home: false, online: true }, { id: 'd2', name: 'Home PC', here: false, home: false, online: false }],
  items: [...names.map((name, index) => item(name, index, {
    1: here(name, { on: { server: { unpushed: 0 }, d1: { unpushed: 0 }, d2: { unpushed: 0 } } }), 2: here(name, { on: { server: { unpushed: 0 }, d1: { unpushed: 3 } }, needs: { kind: 'push', count: 3 } }),
    3: here(name, { remote: null, on: { d1: { unpushed: 0 } }, needs: { kind: 'home' } }), 4: here(name, { needs: { kind: 'commands', key: 'k', lines: ['npm ci', 'npm test'] } }),
  }[index])), ...many],
};

const offer = (name, more) => ({ host: 'forge', remote: `example.com/team/${name}`, place: { host: 'example.com', path: `team/${name}.git`, ssh: false }, name: `team/${name}`, private: true, updatedAt: 1, ...more });
export const offered = {
  hosts: [{ id: 'forge', name: 'Forge', icon: null, problem: null }, { id: 'hub', name: 'Hub', icon: null, problem: null }],
  items: [offer('mobile-app'), offer('landing-page', { host: 'hub', private: false }), offer('data-import'), offer('billing'), offer('label-printer'), offer('style-guide', { host: 'hub', private: false }), offer('release-notes'), offer('load-tests'), offer('sms-gateway'), offer('old-shop'), offer('shop-theme')],
};

export async function serveLibrary(page, { data = library, calls = [] } = {}) {
  const state = structuredClone(data);
  await page.route('/api/library/offered', route => route.fulfill({ json: offered }));
  await page.route('/api/library', async route => {
    const input = route.request().method() === 'POST' ? route.request().postDataJSON() : null, entry = state.items.find(({ id }) => id === input?.id);
    if (input) calls.push(['/api/library', input]);
    if (input?.action === 'add' && input.kind !== 'plugin') state.items.unshift({ ...item(input.address.split('/').at(-1).replace('.git', ''), 0, { on: {}, address: input.address, usedAt: 5000 }), id: 'new', job: { to: 'server', state: 'cloning', step: 'Downloading', percent: 40, problem: null } });
    if (input?.action === 'update') Object.assign(entry, { needs: null, folder: null, version: 'd4e5f6a' });
    if (input?.action === 'bring') entry.job = { to: 'd1', state: 'cloning', step: 'Downloading', percent: 62, problem: null };
    if (input?.action === 'push') Object.assign(entry, { needs: null, on: { ...entry.on, d1: { unpushed: 0 } } });
    if (input?.action === 'remove') { entry.project = null; delete entry.on.d1; }
    if (input?.action === 'change' && input.key === 'whenReady') entry.delivery = input.value;
    if (input?.action === 'commands') entry.needs = null;
    return route.fulfill({ json: state });
  });
}
