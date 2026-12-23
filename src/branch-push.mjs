import { InputError } from './engine.mjs';
import { git } from './local-tools.mjs';
import { changeFacts } from './change-summary.mjs';
import { fetchBase } from './delivery.mjs';
import { redact } from './redact.mjs';

const pushTimeoutMs = 120_000, maxReason = 300;
const succeeds = promise => promise.then(() => true, () => false);
export const isAncestor = (cwd, older, newer, signal) => succeeds(git(cwd, ['merge-base', '--is-ancestor', older, newer], { signal }));

const webAddress = value => typeof value === 'string' && /^https?:\/\/\S+$/.test(value) ? value : null;

export function refusalReason(error) {
  const lines = String(error?.message ?? error).split('\n').map(line => line.trim()).filter(Boolean);
  const said = kind => lines.map(line => line.match(new RegExp(`(?:^|: )${kind}: *(.+)$`))?.[1].replace(/^error: */, '')).filter(line => line && !/failed to push some refs/.test(line));
  const declined = lines.map(line => line.match(/^!.*\((.+)\)$/)?.[1]).filter(Boolean);
  const reasons = [said('remote'), declined, said('(?:fatal|error)'), lines].find(found => found.length);
  return redact(reasons.join(' ')).slice(0, maxReason);
}

// Puts a tested commit on a remote's base branch, always as a fast-forward and only when the owner asked for it.
export class BranchPush {
  constructor(live) { this.live = live; }

  connector(project) {
    const { connectors } = this.live, connector = connectors.deliveryConnector(project);
    return connector && connectors.active(project, connector.id) ? connector : null;
  }

  switchedOff(project) {
    const connector = this.connector(project);
    if (!connector || this.live.connectors.allows(project, connector.id, 'delivery.push')) return null;
    return { projectId: project.id, repository: project.name, connector: connector.id, name: connector.name, action: this.live.registry.hook(connector.id, 'delivery.push').action };
  }

  async remote({ project, root, target }) {
    const connector = this.connector(project), chosen = connector && this.live.connectors.settings(project, connector).remote;
    const remote = chosen || await git(root, ['config', '--get', `branch.${target}.remote`]).catch(() => '') || 'origin';
    if (remote.startsWith('-') || !await succeeds(git(root, ['remote', 'get-url', remote]))) throw new InputError(`${project.name} has no Git remote called ${remote} to push to.`, 409);
    return remote;
  }

  requireSwitch(project) {
    const off = this.switchedOff(project);
    if (off) throw new InputError(`Pushing is turned off for ${off.name} in ${off.repository}.`, 409);
  }

  async head(lane, signal) { return fetchBase(lane, await this.remote(lane), lane.target, signal); }

  async send(run, lane, signal) {
    const connector = this.connector(lane.project);
    if (connector) {
      this.requireSwitch(lane.project);
      const change = { ...changeFacts(run, { base: lane.target }), workspace: lane.workspace, branch: lane.target, baseBranch: lane.target, headSha: lane.head };
      return this.live.connectors.invoke(lane.project, connector.id, 'delivery.push', [change], { signal });
    }
    return git(lane.workspace, ['push', await this.remote(lane), `${lane.head}:refs/heads/${lane.target}`], { signal, timeoutMs: pushTimeoutMs });
  }

  // The remote is read again afterwards, so the outcome never depends on how a connector or Git worded a refusal.
  async push(run, lane, signal) {
    let failure = null;
    const sent = await this.send(run, lane, signal).catch(error => { failure = error; });
    signal?.throwIfAborted();
    const now = await this.head(lane, signal).catch(() => null);
    if (now ? await isAncestor(lane.workspace, lane.head, now, signal) : !failure) return { pushed: true, commitUrl: webAddress(sent?.commitUrl) };
    if (now && now !== lane.baseSha) return { moved: true };
    return { refused: failure ? refusalReason(failure) : 'The remote did not take the commit.' };
  }
}
