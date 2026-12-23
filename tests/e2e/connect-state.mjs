import { accessList, clientDevices, ids, openDevices, running, shed, shedOrigin, waiting } from './devices-state.mjs';

// The same example everywhere: Home PC, with a server called Shed and a work laptop.
const now = Date.now(), minute = 60_000;
export const laptopOrigin = 'https://work-laptop.example.test';
const home = { id: 'p-home', name: 'Home', detail: '42 chats · 3 projects', open: true }, side = { id: 'p-side', name: 'Side projects', detail: '18 chats · 2 projects' }, work = { id: 'p-work', name: 'Work', detail: '96 chats · 7 projects', open: false };
export const server = { ...shed, staysOn: true, account: 'personal', access: ['run', 'manage'], profiles: [home, { ...side, open: false }] };
export const laptop = { ...shed, origin: laptopOrigin, name: 'Work laptop', staysOn: false, account: 'work', access: ['run'], runs: 'worktrees', providers: [{ id: 'claude', name: 'Claude', ready: true }, { id: 'codex', name: 'Codex', ready: true }], profiles: [work] };
export const pcProfiles = [{ id: 'p-pc', name: 'Personal', detail: '6 chats · 1 project' }, { id: 'p-exp', name: 'Experiments', detail: '11 chats' }];
export const pc = { name: 'Home PC', account: 'personal', staysOn: false, reach: 'ready', runs: 'off', suggested: 'https://home-pc.example.ts.net', command: 'tailscale serve --bg http://127.0.0.1:4318', profiles: pcProfiles };
export const pcOn = { ...pc, reach: 'on', address: pc.suggested, runs: 'worktrees' };
export const shedSelf = { name: 'Shed', account: 'personal', staysOn: true, reach: 'on', address: shedOrigin, runs: 'full', profiles: [home, side] };
export const nearby = [{ name: 'Shed', origin: shedOrigin, staysOn: true }, { name: 'Work laptop', origin: laptopOrigin }];
export const onShed = { ...home, current: true, keptOn: shedOrigin, remote: 'p-home', contents: '42 chats, 3 projects, 5 widgets and 2 workflows', openOn: [{ name: 'Home PC', here: true }, { name: 'Work laptop', online: true }, { name: 'My phone', online: false, seen: now - 12 * minute }] };
export const onPc = { ...pcProfiles[0], current: true, keptOn: null, contents: '6 chats, 1 project and 2 widgets', openOn: [{ name: 'Home PC', here: true }, { name: 'Work laptop', online: true }] };
export const whoUsesPc = [{ id: 'd4', kind: 'computer', name: 'Work laptop', access: ['run'], profiles: ['Personal'], seen: now, online: true }, accessList[2]];
export const whoUses = [{ id: 'd1', kind: 'computer', name: 'Home PC', access: ['run', 'manage'], profiles: ['Home', 'Side projects'], seen: now, online: true }, { id: 'd2', kind: 'computer', name: 'Work laptop', access: [], profiles: ['Side projects'], seen: now - 26 * 60 * minute }, accessList[2]];
export const asking = { id: 'ask-pc', kind: 'computer', name: 'Home PC', number: '835', expires: now + 5 * minute };
export const phoneAsking = { ...asking, id: 'ask-phone', kind: 'browser', name: 'My phone', number: '472' };
export const joiningWait = { state: 'waiting', origin: shedOrigin, device: 'Shed', name: 'Home PC', number: '835', expires: now + 5 * minute };
export const joiningDone = { state: 'connected', device: server };

const both = { ...running, project: { name: 'Invoices', ticket: null, title: null } };
export const state = extra => clientDevices({ self: pc, nearby, servers: [server, laptop], chats: [both], profiles: [onShed, ...pcProfiles], ...extra });
export async function openConnect(page, request, devices = {}, more = {}) {
  const opened = await openDevices(page, request, { devices: state(devices), ...more });
  await page.route('/api/devices/manage', route => route.fulfill({ json: devices.self?.name === 'Shed' ? whoUses : whoUsesPc }));
  await page.route('/api/devices/share', route => route.fulfill({ json: {} }));
  return opened;
}
export { ids, waiting };
