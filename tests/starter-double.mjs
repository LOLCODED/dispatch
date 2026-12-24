import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { git } from '../src/local-tools.mjs';

// A connector that starts small repositories, and one that can make their private remote.
export function starterDouble({ behave = {} } = {}) {
  return {
    id: 'kit', name: 'Starter Kit', suggests: { delivery: 'push' }, starter: { label: 'New sketch', description: 'A small sketch in a folder of its own.', example: 'What should it do?', folder: '~/sketches', actions: ['look'] },
    actions: {
      look: { label: 'Look at sketches', access: 'write', tools: { look: { description: 'Look.', inputSchema: { type: 'object' }, run: async () => ({}) } } },
      share: { label: 'Share sketches', access: 'write', tools: { share: { description: 'Share.', inputSchema: { type: 'object' }, run: async () => ({}) } } },
      start: { label: 'Start sketches', access: 'write', hooks: { 'project.create': async ({ name, idea, folder }) => {
        const path = join(folder, name.toLowerCase().replaceAll(' ', '-'));
        if (existsSync(path)) throw new Error(`There is already a folder named ${basename(path)}. Choose another name.`);
        if (behave.fails) throw new Error(behave.fails);
        if (behave.hangs) await new Promise(() => {});
        mkdirSync(path); writeFileSync(join(path, 'sketch.txt'), name);
        return behave.answer ?? { path, prompt: `Start ${name}. ${idea}`.trim() };
      } } },
    },
  };
}

export function hostDouble({ remote, behave = {} }) {
  const calls = [], names = new Set();
  return { calls, connector: {
    id: 'codehost', name: 'Code Host', settings: { address: { label: 'Address', type: 'string', default: '' }, repository: { label: 'Repository', type: 'string', default: '' } },
    actions: {
      push: { label: 'Push task branches', access: 'write', hooks: { 'delivery.push': async change => { await git(change.workspace, ['push', 'origin', `HEAD:refs/heads/${change.branch}`]); return { remote: 'origin' }; } } },
      make: { label: 'Create private repositories', access: 'write', hooks: { 'repository.create': async (request, ctx) => {
        calls.push({ request, settings: ctx.settings });
        await behave.during?.();
        if (behave.fails) throw new Error(behave.fails);
        if (names.has(request.name)) throw new Error(`There is already a repository called ${request.name} on Code Host.`);
        names.add(request.name);
        // The address is only a name here: what is pushed to it lands in the folder.
        if (behave.address) await git(request.workspace, ['config', `url.${remote}.pushInsteadOf`, behave.address]);
        return { url: behave.address ?? remote, settings: { repository: '' } };
      } } },
    },
  } };
}
