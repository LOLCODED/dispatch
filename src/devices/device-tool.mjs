import { InputError } from '../engine.mjs';
import { sudoFirst, whoami } from './network.mjs';
import { lookAround, share } from './routes.mjs';

const everyMs = 1000, yes = { open: 'Open it', connect: 'Send the request' }, no = 'No';
const wishes = { read: 'read its chats', run: 'read its chats and run chats there' };

export const deviceTool = {
  name: 'dispatch_devices', kind: 'devices', description: 'Connect the operator’s own devices, when they ask for it or when a chat they ask about is on a device that is not connected. look: this device, those connected and what each allows, others found on their private network, and computers there on which dispatch does not answer. connect: ask a found device to let this one in; the operator approves it there, by number, and this waits for that. open: let other devices find this one; needed on the device that is to be read. You can never approve a request, choose an address or give more access: only the operator does, on screen.',
  inputSchema: { type: 'object', properties: {
    action: { type: 'string', enum: ['look', 'connect', 'open'] },
    device: { type: 'string', maxLength: 100, description: 'connect: its name from look.' },
    wants: { type: 'string', enum: Object.keys(wishes), description: 'connect: read (default) is enough to ask how its chats are going.' },
  }, required: ['action'], additionalProperties: false },
};
export const deviceBrief = ' Connect devices only with dispatch_devices, never with commands or requests of your own to dispatch.';

export class DeviceTool {
  agreed = new WeakSet();
  constructor({ live, devices, waitMs = everyMs }) { Object.assign(this, { live, devices, waitMs }); }

  async call(run, args, { signal }) {
    if (args.action === 'look') return this.#look();
    if (args.action === 'connect') return this.#connect(run, args, signal);
    if (args.action === 'open') return this.#open(run, signal);
    throw new InputError('Choose look, connect or open.');
  }

  async #look() {
    const { device, servers, link, send } = this.devices, { nearby, others } = await lookAround(this.devices), { asks } = await link.status(), connected = servers.overview();
    const open = device.reachable && Boolean(await whoami(device.address, { send }));
    return {
      here: { name: device.name, open, ...(device.reachable && !open && { problem: 'It was opened, but its address does not answer now. Use open.' }) },
      connected: connected.map(({ name, online, access }) => ({ name, online, allows: access })),
      found: nearby.filter(({ origin }) => !connected.some(item => item.origin === origin)).map(({ name }) => ({ name })),
      ...(others.length && { withoutAnswer: others, note: 'On these, dispatch is missing, closed or not open to other devices. On that device the operator types “let my other devices reach this one” in a new chat, or uses Settings, Devices.' }),
      ...(asks.length && { waitingForTheOperator: asks.map(({ name }) => `${name} asks to join. The operator reviews it on screen.`) }),
    };
  }

  async #open(run, signal) {
    const { device, network, send, headless } = this.devices;
    if (headless) return { open: true };
    if (device.reachable && await whoami(device.address, { send })) return { open: true, name: device.name };
    await lookAround(this.devices);
    const address = device.reachable ? device.address : network.suggested;
    if (!address) throw new InputError('This device has no private address. Tailscale has to be installed and signed in here first.');
    if (!this.agreed.has(run)) {
      const question = `Let your other devices reach ${device.name}?\n\nIt answers at ${new URL(address).host}, only on your own Tailscale network. This gives nobody access: you still approve each device yourself.`;
      if (!await this.#ask(run, question, yes.open, 'You can turn it off in Settings, Devices.', signal)) return { open: false, note: 'The operator said no.' };
      this.agreed.add(run);
    }
    try { await share(this.devices, { on: true, address }); } catch (error) {
      if (error.status !== 409) throw error;
      return { open: false, problem: error.message, command: sudoFirst(network.command), next: 'Hand the operator this exact command with dispatch_command, then use open again. dispatch listens on that port only once this has worked, so testing the port proves nothing. If it still fails after the command ran, show the operator what the command printed.' };
    }
    return { open: true, name: device.name, next: 'On the other device, the operator asks to connect to this one. The request then shows here, with a number.' };
  }

  async #connect(run, { device: wanted, wants = 'read' }, signal) {
    const { servers, joining } = this.devices, name = String(wanted ?? '').trim().toLowerCase(), { nearby } = await lookAround(this.devices), matching = nearby.filter(item => item.name.toLowerCase() === name);
    if (matching.length !== 1) throw new InputError(matching.length ? 'Two devices have this name. The operator chooses in Settings, Devices, Connect a device.' : 'No device of that name answers. Use look, and give the name it shows.');
    const [{ origin, name: label }] = matching, known = servers.overview().find(item => item.origin === origin);
    if (known && !known.revoked) return { connected: true, allows: known.access, note: `To allow more, the operator opens Settings, Devices on ${label}.` };
    if (joining.status().joining?.state === 'waiting') throw new InputError('This device is already asking to join another one. Finish or cancel that first.', 409);
    if (!await this.#ask(run, `Ask ${label} to let this computer ${wishes[wants]}?\n\n${new URL(origin).host}, on your own Tailscale network. A number then shows here. Approve it on ${label} only if it shows the same one.`, yes.connect, `You decide on ${label} what it may do.`, signal)) return { connected: false, note: 'The operator said no.' };
    await joining.join({ origin, wants: wants === 'run' ? ['read', 'run'] : ['read'] });
    try { return await this.#answered(origin, label, signal); } finally { if (joining.current?.origin === origin) joining.cancel(); }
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
