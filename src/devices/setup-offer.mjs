import { InputError } from '../engine.mjs';
import { providerCatalog } from '../providers.mjs';
import { redact } from '../redact.mjs';
import { setupChoices } from '../setup-choices.mjs';

const reasonLimit = 300, checks = 12, checkMs = 2000;
const matches = wanted => ({ id, name }) => [id, name].some(text => text.toLowerCase() === wanted);

const asQuestion = ({ name, device, reason }) => ({ id: 'setup', header: 'Set up', question: `${reason}\n\nSet up ${name} on ${device}?`, options: [{ label: setupChoices.ready, description: `I have set it up on ${device}.` }, { label: setupChoices.decline, description: 'Go on without it.' }] });

// Lets an agent offer to install or sign in to something on a device. The operator does it themselves, from where they are.
export class SetupOffers {
  constructor({ live, devices, waitMs = checkMs }) { Object.assign(this, { live, devices, waitMs }); }

  // What each device can use, so an agent sees what is missing before it sends work there.
  static able({ providers = [], connections = [], tools = [] }) {
    return { agents: providers.map(({ name, ready }) => ({ name, ready })), connections: connections.filter(({ on }) => on).map(({ name, state }) => ({ name, ready: state === 'ready' })), tools };
  }

  async call(run, { device: wanted, what, reason: said }, signal) {
    if (this.live.isAway(run)) throw new InputError('The operator is away. Go on without it and list it as work left.');
    const reason = typeof said === 'string' ? redact(said.replace(/\s+/g, ' ').trim()).slice(0, reasonLimit) : '', target = this.#target(wanted), thing = await this.#thing(target, what);
    if (!reason) throw new InputError('Say in one sentence why it is needed.');
    if (await this.#works(target, thing)) return { ready: true, note: `${thing.name} already works on ${target.name}.` };
    const setup = { ...thing, reason, device: target.name, ...(target.origin && { origin: target.origin }) };
    const { answers } = await this.live.interactions.request(run, { kind: 'setup', source: 'setup', questions: [asQuestion(setup)], setup }, signal), answer = answers.setup.answers[0];
    if (answer === setupChoices.decline) return { ready: false, note: 'The operator does not want this now.' };
    if (answer !== setupChoices.ready) return { ready: false, operator: answer };
    for (let left = checks; left; left--) {
      if (signal.aborted) throw new InputError('Stopped waiting.');
      if (await this.#works(target, thing)) return { ready: true };
      await new Promise(resolve => setTimeout(resolve, this.waitMs));
    }
    return { ready: false, note: `The operator says that it works, but ${target.name} does not report it yet. Look again in a moment.` };
  }

  #target(wanted) {
    const { device, servers } = this.devices, name = String(wanted ?? '').trim().toLowerCase();
    if (!name || name === device.name.toLowerCase()) return { name: device.name };
    const found = servers.overview().filter(item => item.name.toLowerCase() === name);
    if (found.length !== 1) throw new InputError('Give the name of a connected device, as look shows it.');
    const [{ origin, online, access }] = found;
    if (!online) throw new InputError(`${found[0].name} is off or cannot be reached now.`, 409);
    if (!access.includes('manage')) throw new InputError(`${found[0].name} does not let this device manage it. The operator allows that on ${found[0].name} under Settings, Devices.`, 403);
    return { name: found[0].name, origin };
  }
  // The device itself says what it has. This one keeps the same facts about itself.
  async #facts({ origin }) {
    if (origin) return this.devices.servers.overview().find(item => item.origin === origin) ?? {};
    const { details } = this.devices.sync;
    await Promise.all([details.refreshProviders({ now: true }), details.refreshConnections({ now: true })]);
    return details;
  }
  async #thing(target, what) {
    const wanted = String(what ?? '').trim().toLowerCase(), agent = providerCatalog.find(matches(wanted)), connection = !agent && (await this.#facts(target)).connections?.find(matches(wanted));
    if (!agent && !connection) throw new InputError('Name an agent, such as Codex, or a connection of that device, such as GitHub. Anything else is set up with commands there.');
    return agent ? { kind: 'agent', id: agent.id, name: agent.name } : { kind: 'connection', id: connection.id, name: connection.name };
  }
  async #works(target, { kind, id }) {
    const { providers = [], connections = [] } = await this.#facts(target);
    return kind === 'agent' ? providers.some(item => item.id === id && item.ready) : connections.some(item => item.id === id && item.on && item.state === 'ready');
  }
}
