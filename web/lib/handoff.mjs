import { providerName } from './providers.mjs';

const slashed = path => String(path ?? '').split('/').at(-1);

// What would stop this chat on the chosen device, each with the way past it.
export function missingThere({ server, execution, remote }) {
  if (!server) return [];
  const found = [], { name, online, providers = [], models = [], repositories = [] } = server, provider = execution?.provider, ready = providers.filter(item => item.ready);
  if (!online) found.push({ kind: 'offline', text: `${name} is off. This starts by itself once it is back.` });
  if (provider && !ready.some(item => item.id === provider)) found.push({ kind: 'provider', stops: true, provider, text: `${providerName(provider)} is not signed in on ${name}.`, ...(ready[0] && { use: { provider: ready[0].id, model: null, effort: null }, label: `Use ${providerName(ready[0].id)} instead` }) });
  else if (execution?.model && models.length && !models.some(item => item.provider === provider && item.model === execution.model)) found.push({ kind: 'model', stops: true, provider, text: `${name} does not have this model.`, use: { provider, model: null, effort: null }, label: `Use its own default` });
  if (remote && !repositories.includes(remote)) found.push({ kind: 'repository', text: `${slashed(remote)} is not on ${name} yet.` });
  return found;
}

const quoted = text => `'${String(text).replaceAll("'", `'\\''`)}'`;
// For a device without dispatch: clones the repository if there is one, then starts the agent with the prompt.
export function pickupCommand({ prompt, execution, remote }) {
  const codex = execution?.provider === 'codex', known = codex || execution?.provider === 'claude', model = known && execution.model ? ` --model ${quoted(execution.model)}` : '';
  return `${remote ? `git clone ${quoted(`https://${remote}`)} && cd ${quoted(slashed(remote))} && ` : ''}${codex ? 'codex' : 'claude'}${model} -- ${quoted(prompt)}`;
}

const texts = { sending: 'On its way', off: 'Waiting until it is back on', working: 'Working', cloning: 'Cloning the repository', asks: 'Needs an answer from you', done: 'Finished', failed: 'Did not work', gone: 'No longer there', open: 'Open', closed: 'Closed' };
export const progressText = ({ status }) => texts[status] ?? 'Sent';
export const isUnderWay = ({ status }) => ['sending', 'working', 'cloning'].includes(status);
