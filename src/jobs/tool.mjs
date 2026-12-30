export const limits = { name: 100, command: 8000, group: 100, open: 50, kept: 200, log: 12_000, shownLog: 60_000 };

export const isOpen = job => job?.state === 'waiting' || job?.state === 'running';

export const jobTool = {
  name: 'dispatch_job', kind: 'job', description: 'Run a long command in the background so it goes on after this turn and after dispatch closes: a big copy, a backup, a long build. The operator sees it live, with its log and a Stop button, so never start one with nohup, & or a service instead. start gives back its id; wait for another job with after; jobs started for one purpose share a group. Print "@progress 21/24" from the command whenever a count is known. read: how one is doing and the end of its log. list: every job. stop: end one. watch: follow another chat, or one of its jobs, on this device or a connected one, until it ends there; take ref and the id of its job from dispatch_chats. It runs nothing, needs no command, and can be waited for like any job, so never write a command that looks at another device. Short commands you wait for do not belong here. A job does not survive a restart of this computer. To go on once it ends, offer dispatch_later with after.',
  inputSchema: { type: 'object', properties: {
    action: { type: 'string', enum: ['start', 'watch', 'list', 'read', 'stop'] },
    name: { type: 'string', maxLength: limits.name, description: 'What it does, in a few plain words.' },
    command: { type: 'string', maxLength: limits.command, description: 'Runs with /bin/sh in the working directory, with no input and never with a secret in it. Ends with a non-zero code when it fails.' },
    cwd: { type: 'string', maxLength: 1000 },
    after: { type: 'string', maxLength: 36, description: 'Id of the job it waits for. It starts only if that one worked.' },
    url: { type: 'string', maxLength: 300, description: 'For an app or server: the address it serves on this computer, e.g. http://localhost:5173. The operator uses it live beside the chat, so do not send them the address.' },
    group: { type: 'string', maxLength: limits.group, description: 'Same words for jobs that belong together, e.g. Run the tests in 6 repositories.' },
    id: { type: 'string', maxLength: 36 },
    ref: { type: 'string', maxLength: 300, description: 'For watch: the chat.' },
    job: { type: 'string', maxLength: 36, description: 'For watch: only this job of that chat.' },
  }, required: ['action'], additionalProperties: false },
};

export const jobBrief = ' Work that takes longer than this turn, or must go on when dispatch is closed, goes in dispatch_job. A command you put in the background yourself ends with this turn. An app you start for the operator to see is a dispatch_job with its url.';
