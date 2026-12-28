import { InputError } from '../engine.mjs';
import { blockedByRules, selfRule, whoami } from './network.mjs';
import { neighbours, openUp } from './opening-up.mjs';
import { lookAround } from './routes.mjs';
import { SetupOffers } from './setup-offer.mjs';

const everyMs = 1000, yes = { open: 'Open it', connect: 'Send the request' }, no = 'No';
const asking = wants => wants === 'run' ? ['read', 'run'] : ['read'], tries = 5;
const blockedFix = `The operator’s Tailscale access rules drop traffic from this device to it, so nothing done on it helps yet. In the Tailscale admin console, under Access controls, the operator adds this to "grants": ${selfRule}. It lets one person’s own devices reach each other on this one port. Only the operator changes it.`;
const wishes = { read: 'read its chats', run: 'read its chats and run chats there' };

export const deviceTool = {
  name: 'dispatch_devices', kind: 'devices', description: 'Connect the operator’s own devices, when they ask for it or when a chat they ask about is on a device that is not connected. look: this device, those connected and what each allows, others found on their private network, and computers there on which dispatch does not answer. connect: ask a found device, or one askedThrough another, to let this one in; the operator approves it there, by number, and this waits for that. open: let other devices find this one; needed on the device that is to be read. You can never approve a request, choose an address or give more access: only the operator does, on screen.',
  inputSchema: { type: 'object', properties: {
    action: { type: 'string', enum: ['look', 'connect', 'open', 'setUp'] },
    device: { type: 'string', maxLength: 100, description: 'connect, setUp: its name from look. Empty for this one in setUp.' },
    what: { type: 'string', maxLength: 60, description: 'setUp: an agent or connection to install or sign in to, such as Codex or GitHub. The operator does it with one click, also for another device.' },
    reason: { type: 'string', maxLength: 300, description: 'setUp: one plain sentence for the operator.' },
    wants: { type: 'string', enum: Object.keys(wishes), description: 'connect: read (default) is enough to ask how its chats are going.' },
  }, required: ['action'], additionalProperties: false },
};
export const deviceBrief = ' Connect devices only with dispatch_devices, never with commands or requests of your own to dispatch. When a device lacks an agent or connection that the work needs, offer setUp instead of telling the operator to go there.';

export class DeviceTool {
  agreed = new WeakSet();
  constructor({ live, devices, waitMs = everyMs }) { Object.assign(this, { live, devices, waitMs, setups: new SetupOffers({ live, devices }) }); }

  async call(run, args, { signal }) {
    if (args.action === 'look') return this.#look();
    if (args.action === 'connect') return this.#connect(run, args, signal);
    if (args.action === 'open') return this.#open(run, signal);
    if (args.action === 'setUp') return this.setups.call(run, args, signal);
    throw new InputError('Choose look, connect, open or setUp.');
  }

  async #look() {
    const { device, servers, link, send, execute } = this.devices, [{ nearby, others }, { asks }, around] = await Promise.all([lookAround(this.devices), link.status(), neighbours(this.devices)]), connected = servers.overview(), blocked = await blockedByRules(others, execute);
    const open = device.reachable && Boolean(await whoami(device.address, { send })), found = nearby.filter(({ origin }) => !connected.some(item => item.origin === origin)).map(({ name }) => ({ name })), known = [...found, ...connected].map(({ name }) => name);
    const through = around.found.filter(({ name }) => !known.includes(name)).map(({ name, online, viaName }) => ({ name, online, through: viaName }));
    return {
      here: { name: device.name, open, ...(device.reachable && !open && { problem: 'It was opened, but its address does not answer now. Use open.' }) },
      connected: connected.map(({ name, online, access, ...server }) => ({ name, online, allows: access, ...(online && SetupOffers.able(server)) })), found,
      ...(through.length && { askedThrough: through, note: 'These are not open yet. connect also works for them: the request shows on that device by itself, and the operator opens it there with one click.' }),
      ...(others.length && { withoutAnswer: others, withoutAnswerNote: 'On these, dispatch is missing, closed or not open to other devices. Unless they are listed under askedThrough, the operator types “let my other devices reach this one” in a new chat there, or uses Settings, Devices.' }),
      ...(around.older.length && { olderVersion: around.older, olderNote: 'These run a dispatch that cannot pass a request on. Updating them allows it.' }),
      ...(blocked.length && { blockedByTailscale: blocked, fix: blockedFix }),
      ...(asks.length && { waitingForTheOperator: asks.map(({ name }) => `${name} asks to join. The operator reviews it on screen.`) }),
    };
  }

  async #open(run, signal) {
    const { device, network, send, headless } = this.devices;
    if (headless || device.reachable && await whoami(device.address, { send })) return { open: true, name: device.name };
    await lookAround(this.devices);
    const address = device.reachable ? device.address : network.suggested;
    if (address && !this.agreed.has(run)) {
      const question = `Let your other devices reach ${device.name}?\n\nIt answers at ${new URL(address).host}, only on your own Tailscale network. dispatch turns this on in Tailscale. It gives nobody access: you still approve each device yourself.`;
      if (!await this.#ask(run, question, yes.open, 'You can turn it off in Settings, Devices.', signal)) return { open: false, note: 'The operator said no.' };
      this.agreed.add(run);
    }
    const { open, command, problem, link } = await openUp(this.devices);
    if (!open) return { open, problem, command, next: `${link ? 'The operator opens that Tailscale page first and turns HTTPS on. Then hand' : 'Hand'} the operator this exact command with dispatch_command, then use open again. dispatch listens on that port only once this has worked, so testing the port proves nothing. If it still fails after the command ran, show the operator what the command printed.` };
    return { open: true, name: device.name, next: 'On the other device, the operator asks to connect to this one. The request then shows here, with a number.' };
  }

  async #connect(run, { device: wanted, wants = 'read' }, signal) {
    const { servers, joining } = this.devices, name = String(wanted ?? '').trim().toLowerCase(), same = item => item.name.toLowerCase() === name, matching = (await lookAround(this.devices)).nearby.filter(same);
    if (!Object.hasOwn(wishes, wants)) throw new InputError('Choose read or run.');
    if (matching.length > 1) throw new InputError('Two devices have this name. The operator chooses in Settings, Devices, Connect a device.');
    const known = servers.overview().find(item => matching.length ? item.origin === matching[0].origin : same(item));
    if (known && !known.revoked) return { connected: true, allows: known.access, ...(!known.online && { online: false }), note: `To allow more, the operator opens Settings, Devices on ${known.name}.` };
    if (joining.status().joining?.state === 'waiting') throw new InputError('This device is already asking to join another one. Finish or cancel that first.', 409);
    if (!matching.length) return this.#through(run, name, wants, signal);
    const [{ origin, name: label }] = matching;
    if (!await this.#ask(run, `Ask ${label} to let this computer ${wishes[wants]}?\n\n${new URL(origin).host}, on your own Tailscale network. A number then shows here. Approve it on ${label} only if it shows the same one.`, yes.connect, `You decide on ${label} what it may do.`, signal)) return { connected: false, note: 'The operator said no.' };
    return this.#join(origin, label, wants, signal);
  }
  async #join(origin, label, wants, signal) {
    const { joining } = this.devices;
    await joining.join({ origin, wants: asking(wants) });
    try { return await this.#answered(origin, label, signal); } finally { if (joining.current?.origin === origin) joining.cancel(); }
  }

  // A device that is not open yet is asked through one that both are connected to.
  async #through(run, name, wants, signal) {
    const { found, older } = await neighbours(this.devices), matching = found.filter(item => item.name.toLowerCase() === name), [first] = matching;
    if (!first) throw new InputError(`No device of that name answers. Use look, and give the name it shows.${older.length ? ` ${older.join(', ')} could pass a request on after an update of dispatch there.` : ''}`);
    if (matching.some(item => item !== first && item.via === first.via)) throw new InputError(`Two devices on ${first.viaName} have this name. The operator renames one first.`);
    const { via, viaName, name: label, id: to } = matching.find(({ online }) => online) ?? first;
    if (!await this.#ask(run, `Ask ${label} to let this computer ${wishes[wants]}?\n\n${label} is not open to your devices yet. ${viaName} passes the request on. On ${label} you open it first, then approve this computer by its number.`, yes.connect, `You decide on ${label} what it may do.`, signal)) return { connected: false, note: 'The operator said no.' };
    const server = this.devices.servers.remote(this.devices.servers.find(via)), { id, expires } = await server.call('call', { to, wants: asking(wants) }), { state, origin } = await this.#called(server, id, expires, signal);
    if (state !== 'open') return { connected: false, note: state === 'declined' ? `The operator declined on ${label}.` : `Nobody answered on ${label} in time. It has to be on, with dispatch open and up to date.` };
    return await this.#appears(origin, signal) ? this.#join(origin, label, wants, signal) : this.#unseen(label, origin);
  }
  async #called(server, id, expires, signal) {
    for (;;) {
      const withdraw = signal.aborted, call = await server.call('called', { id, ...(withdraw && { withdraw }) }).catch(error => { if (!error.unreachable || withdraw) throw error; return { state: 'waiting' }; });
      if (withdraw) throw new InputError('Stopped waiting for the approval.');
      if (signal.aborted) continue;
      if (call.state !== 'waiting') return call;
      if (expires < Date.now()) return { state: 'expired' };
      await new Promise(resolve => setTimeout(resolve, this.waitMs));
    }
  }
  // Only an address this computer finds on the owner's own network is used, whatever was passed on.
  async #appears(origin, signal) {
    for (let left = tries; left && !signal.aborted; left--) {
      if ((await lookAround(this.devices)).nearby.some(item => item.origin === origin)) return true;
      await new Promise(resolve => setTimeout(resolve, this.waitMs));
    }
    return false;
  }
  async #unseen(label, origin) {
    const [blocked] = await blockedByRules([new URL(origin).hostname], this.devices.execute);
    return { connected: false, note: blocked ? `${label} is open now. ${blockedFix}` : `${label} is open now, but this computer does not find it on its own Tailscale network. Check that both are signed in to the same one, then connect again.` };
  }
  async #answered(origin, label, signal) {
    const { joining, servers } = this.devices;
    while (joining.current?.origin === origin && joining.current.state === 'waiting') {
      if (signal.aborted) throw new InputError('Stopped waiting for the approval.');
      if (joining.current.expires < Date.now()) return { connected: false, note: 'Nobody approved it in time.' };
      await new Promise(resolve => setTimeout(resolve, this.waitMs));
    }
    const state = joining.current?.origin === origin ? joining.current.state : 'cancelled';
    return state === 'connected' ? { connected: true, name: label, allows: servers.overview().find(item => item.origin === origin)?.access ?? [] } : { connected: false, note: `The request was ${state}.` };
  }

  async #ask(run, question, label, description, signal) {
    const { answers } = await this.live.interactions.request(run, { kind: 'question', source: 'tool', questions: [{ id: 'devices', header: 'Devices', question, options: [{ label, description }, { label: no, description: 'Change nothing.' }] }] }, signal);
    return answers?.devices?.answers?.[0] === label;
  }
}
