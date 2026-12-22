const limits = { names: 60, name: 120, problems: 12, problem: 400 };
const text = (value, length) => String(value ?? '').trim().slice(0, length);
const names = values => [...new Set((values ?? []).map(value => text(value, limits.name)).filter(Boolean))].slice(0, limits.names);
const problemText = value => typeof value === 'string' ? value
  : [value?.plugin ?? value?.name ?? value?.server ?? value?.source, value?.message ?? value?.error ?? value?.type].filter(Boolean).join(': ') || JSON.stringify(value);

export function claudeEnvironment(event) {
  return {
    plugins: (event.plugins ?? []).filter(plugin => plugin.path !== 'builtin').map(plugin => plugin.name),
    servers: (event.mcp_servers ?? []).filter(server => server.name !== 'dispatch').map(({ name, status }) => ({ name, status })),
    problems: [...(event.plugin_errors ?? []), ...(event.mcp_server_errors ?? [])].map(problemText),
  };
}

export function codexServer({ name, status, error }) {
  return { servers: [{ name, status }], problems: error ? [problemText({ name, error })] : [] };
}

function mergedServers(previous, next) {
  const servers = new Map(previous.map(server => [server.name, server]));
  for (const { name, status } of next ?? []) servers.set(text(name, limits.name), { name: text(name, limits.name), status: text(status, 40) });
  return [...servers.values()].slice(0, limits.names);
}

// What the CLI reported loading and what it was refused, so a missing plugin is visible in the chat instead of only in the agent's answer.
export function recordEnvironment(run, update, redact = value => value) {
  const previous = run.agentEnvironment ?? { plugins: [], servers: [], problems: [], refused: [] };
  run.agentEnvironment = {
    ...previous, ...(update.access && { access: update.access }), ...(update.plugins && { plugins: names(update.plugins) }), servers: mergedServers(previous.servers, update.servers),
    problems: [...new Set([...previous.problems, ...(update.problems ?? []).map(problem => text(redact(problem), limits.problem))])].slice(0, limits.problems),
    refused: names([...previous.refused, ...(update.refused ?? [])]),
  };
}
