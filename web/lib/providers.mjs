export const providers = [
  { id: 'codex', name: 'Codex', setup: 'Uses the installed Codex CLI and its existing login. Sign in with codex login, then check connections.' },
  { id: 'claude', name: 'Claude Code', setup: 'Uses the installed Claude Code CLI and its existing login. It can ask first, or review its own steps with Auto.' },
  { id: 'cursor', name: 'Cursor', setup: 'Uses the installed Cursor CLI (cursor-agent) and its existing login. It cannot ask first: with Auto it stays in its own sandbox. dispatch tools and questions are not available yet.' },
  { id: 'opencode', name: 'OpenCode', setup: 'Uses the installed OpenCode CLI with the models and logins you set up in it, hosted or local. It has no sandbox, so dispatch runs it only with Full access.' },
  { id: 'pi', name: 'pi', setup: 'Uses the installed pi CLI with the models and logins you set up in it, hosted or local. It has no sandbox, so dispatch runs it only with Full access.' },
  { id: 'local-models', name: 'Local models', setup: 'Runs models you host yourself (Ollama, LM Studio, llama.cpp, vLLM) on this machine or another, driven by an agent CLI you choose. Nothing is sent to a hosted service.' },
];

export const providerName = id => providers.find(provider => provider.id === id)?.name ?? 'Agent';

const capital = word => word.charAt(0).toUpperCase() + word.slice(1);
// "claude-fable-5-2" reads as "Fable 5.2"; the catalog's own name wins where it lists the model.
export function modelName(model, provider, models = []) {
  const listed = models.find(item => item.model === model && item.provider === provider);
  if (listed?.displayName) return listed.displayName;
  const claude = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(model ?? '');
  if (claude) return `${capital(claude[1])} ${claude.slice(2).filter(Boolean).join('.')}`;
  return /^[a-z]+$/.test(model ?? '') ? capital(model) : model ?? '';
}

export const modelKey = model => model ? `${model.provider ?? 'codex'}:${model.model}` : '';

export function providerConnected(provider, catalog, settings) {
  return settings?.[provider.id] === true && Boolean(catalog?.allModels?.some(model => model.provider === provider.id));
}

export function canAddProvider(catalog, settings) {
  return providers.some(provider => !providerConnected(provider, catalog, settings));
}

export const agentName = run => providerName(run?.execution?.provider ?? run?.provider ?? 'codex');
