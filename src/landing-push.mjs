import { git } from './local-tools.mjs';
import { BranchPush, isAncestor } from './branch-push.mjs';
import { homePath } from './folders.mjs';
import { changedPaths, checkoutConflicts, checkoutOf, lanes, listed, moveTarget, restore, short } from './landing-lanes.mjs';
import { memberRecipe } from './linked-repositories.mjs';

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
function stayedBehind(error) {
  const files = String(error.message).split('\n').filter(line => line.startsWith('\t')).map(line => line.trim());
  return files.length ? `the push also adds ${listed(files)}, which you have there and Git does not track` : 'Git could not move it forward';
}
const laneOwner = (landings, task, { lane }) => lane ? landings.memberOf(task, lane) : task;

// A push is a landing on the remote's branch: it starts from what the remote holds, and the owner's own checkout only follows once the remote has taken the commit.
export class LandingPush {
  constructor(landings) { this.landings = landings; this.live = landings.live; this.engine = landings.engine; this.branches = new BranchPush(landings.live); }

  allowed(run) {
    for (const lane of lanes(run)) this.branches.requireSwitch(lane.project);
    return Promise.all(lanes(run).map(lane => this.branches.remote(lane)));
  }

  async fromRemote(run, signal) {
    for (const lane of lanes(run)) {
      const sha = await this.branches.head(lane, signal), owner = lane.lane ?? run;
      await restore(lane.workspace, sha, signal);
      Object.assign(owner, { baseSha: sha, setupComplete: false });
    }
    this.engine.store.save();
  }

  async deliver(run, signal) {
    if (await this.send(run, signal) !== 'moved') return;
    this.engine.transition(run, 'landing', `${run.landing.target ?? 'A branch'} moved on the remote. Bringing that in and checking the combined result again.`);
    await this.fromRemote(run, signal);
    if (!await this.landings.combine(run, signal) || !await this.landings.check(run, signal)) return;
    if (await this.send(run, signal) === 'moved') this.engine.transition(run, 'blocked', `${run.landing.target ?? 'A branch'} moved on the remote again, so this result was not pushed. Push again to bring the newest commits in.`);
  }

  async send(run, signal) {
    const all = await this.landings.combined(run, signal), pushed = [];
    for (const lane of all.filter(lane => lane.head !== lane.baseSha)) {
      this.engine.transition(run, 'landing', `Pushing ${lane.label} from ${short(lane.baseSha)} to ${short(lane.head)}.`);
      const result = await this.branches.push(run, lane, signal);
      if (result.moved) return 'moved';
      if (result.refused) { this.engine.transition(run, 'blocked', this.refusal(lane, result.refused, pushed)); return 'refused'; }
      lane.commitUrl = result.commitUrl;
      pushed.push(`${lane.label} at ${short(lane.head)}`);
    }
    this.landings.record(run, all);
    await this.finish(run, all);
    return 'pushed';
  }

  refusal(lane, reason, pushed) {
    return `${lane.label} was not pushed: ${reason.replace(/[.\s]+$/, '')}. ${pushed.length ? `Already pushed: ${pushed.join(', ')}.` : 'Nothing was pushed.'} If the branch only takes pull requests, open one instead.`;
  }

  async finish(run, all) {
    const notes = [];
    for (const lane of all) {
      const reason = await this.follow(lane).catch(stayedBehind);
      if (reason) notes.push({ repository: lane.project.name, path: homePath(await checkoutOf(lane.root, lane.target) ?? lane.root), reason });
    }
    const linked = all.filter(lane => lane.lane).map(({ lane, target, head }) => ({ projectId: lane.projectId, name: lane.name, target, commit: head }));
    const shown = run.headSha ?? linked[0]?.commit, commitUrl = all.find(lane => lane.head === shown)?.commitUrl ?? null;
    for (const item of run.landing.items) {
      const task = this.engine.get(item.runId);
      item.status = 'landed';
      task.landed = { runId: run.id, target: run.landing.target, commit: run.headSha, at: run.landing.landedAt, pushed: true, commitUrl, ...(linked.length && { linked }), notes };
      await this.settle(task, all).catch(error => this.live.log(run, 'landing', `${item.ticketId} kept its own commits: ${error.message.split('\n')[0]}`));
    }
    await this.landings.removeLanes(run);
    this.engine.transition(run, 'ready', [`Pushed ${plural(run.landing.items.length, 'task')} to ${all.map(lane => `${lane.label} at ${short(lane.head)}`).join(', ')}.`, ...notes.map(({ repository, reason }) => `Your checkout of ${repository} was left as it is: ${reason}.`)].join(' '));
  }

  // The remote already has the work, so a checkout that cannot simply move forward is left alone and explained.
  async follow({ root, target, head }) {
    const local = await git(root, ['rev-parse', '--verify', `refs/heads/${target}^{commit}`]);
    if (local === head || await isAncestor(root, head, local)) return null;
    if (!await isAncestor(root, local, head)) return `${target} has commits you have not pushed`;
    const touched = new Set(await changedPaths(root, [local, head])), { files } = await checkoutConflicts(root, target, touched);
    if (files.length) return `it has uncommitted changes to ${listed(files)}`;
    return moveTarget({ root, target, head, baseSha: local, touched }).then(() => null, stayedBehind);
  }

  // The chat goes on from what was pushed: its branch moves there unless someone edited the worktree by hand.
  async settle(task, all) {
    for (const lane of all) {
      const owner = laneOwner(this.landings, task, lane);
      if (!owner || await git(owner.workspace, ['branch', '--show-current']) !== owner.branch || await git(owner.workspace, ['status', '--porcelain'])) continue;
      if (await git(owner.workspace, ['rev-parse', 'HEAD']) !== owner.headSha) continue;
      const sameTree = await git(owner.workspace, ['rev-parse', `${lane.head}^{tree}`]) === await git(owner.workspace, ['rev-parse', 'HEAD^{tree}']);
      await git(owner.workspace, ['reset', '--hard', lane.head]);
      Object.assign(owner, { pushedBase: lane.head, setupComplete: Boolean(owner.setupComplete) && sameTree });
    }
  }
}

// A follow-up after a push is a new change on top of the pushed commit, not a rework of the one that is already on the branch.
export function continuePushed(live, run, previous) {
  if (previous.pushedBase) Object.assign(run, { baseSha: previous.pushedBase, protectedDigest: live.protectedRecipe(run), scriptsAtBase: live.packageScripts(run) !== null, commitSubject: null, baseChecks: {} });
  for (const member of (run.linked ?? []).filter(item => item.pushedBase)) {
    Object.assign(member, { baseSha: member.pushedBase, headSha: null, changedPaths: [], protectedDigest: memberRecipe(member) });
    delete member.pushedBase;
  }
}
