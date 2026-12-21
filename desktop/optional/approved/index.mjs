// The only write targets the verified PR and supplies an expected head.
// No admin flag, direct branch push, or approval on the operator's behalf.
export default function approved({ runProcess, localEnvironment }) {
  async function merge({ url, head, branch, base, workspace }, ctx) {
    if (
      !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/.test(url) ||
      !/^[a-f0-9]{40}$/.test(head) ||
      !branch ||
      !base ||
      branch === base
    )
      throw new Error('Unverified PR target.');
    async function gh(args) {
      const result = await runProcess('gh', args, {
        cwd: workspace,
        inheritEnv: false,
        env: localEnvironment({ GH_PROMPT_DISABLED: '1' }),
        signal: ctx.signal,
        timeoutMs: 25000,
        maxOutput: 100000,
      });
      if (result.exitCode !== 0) throw new Error('Check the PR in GitHub before retrying.');
      return result.output;
    }
    const info = JSON.parse(
      await gh([
        'pr',
        'view',
        url,
        '--json',
        'url,state,isDraft,headRefOid,headRefName,baseRefName,reviewDecision,mergeStateStatus,statusCheckRollup',
      ]),
    );
    if (
      info.url !== url ||
      info.isDraft !== false ||
      info.state !== 'OPEN' ||
      info.headRefOid !== head ||
      info.headRefName !== branch ||
      info.baseRefName !== base ||
      info.reviewDecision !== 'APPROVED' ||
      info.mergeStateStatus !== 'CLEAN' ||
      !info.statusCheckRollup?.length ||
      !info.statusCheckRollup.every(
        (check) => check.state === 'SUCCESS' || (check.status === 'COMPLETED' && check.conclusion === 'SUCCESS'),
      )
    )
      return false;
    await gh(['pr', 'merge', url, '--rebase', '--match-head-commit', head]);
    return true;
  }
  return {
    id: 'approved',
    name: 'Approved PRs',
    description:
      'Legacy GitHub completion hook. Desktop workflows do not call this hook. Requires matching checks, explicit approval and a clean PR.',
    actions: {
      merge: { label: 'Rebase and merge approved PRs', access: 'write', hooks: { 'workflow.merge': merge } },
    },
  };
}
