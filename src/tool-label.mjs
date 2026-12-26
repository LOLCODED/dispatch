export function toolLabel(name) {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? [];
  return tool ? `${tool} from ${server.replace(/^plugin_/, 'plugin ').replaceAll('_', ' ')}` : name;
}
