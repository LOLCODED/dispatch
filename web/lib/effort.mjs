const names = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultracode: 'Ultracode', ultra: 'Ultra' };
const boosts = {
  ultracode: 'A team of agents plans, builds and checks the work. It uses much more.',
  ultra: 'The most thinking, with agents working side by side. It uses much more.',
};

export const effortName = effort => effort ? names[effort] ?? effort : 'Default';
export const levelsOf = model => (model?.supportedReasoningEfforts ?? []).map(option => option.reasoningEffort);

// Without a named model the CLI uses its own, so it offers the levels its provider has.
export function modelFor(models, choice) {
  if (!choice?.provider) return null;
  if (choice.model) return models.find(model => model.provider === choice.provider && model.model === choice.model) ?? null;
  const [widest] = models.filter(model => model.provider === choice.provider).sort((a, b) => levelsOf(b).length - levelsOf(a).length);
  return widest ? { ...widest, model: null, defaultReasoningEffort: null } : null;
}

export function effortChoices(model, current = null) {
  const levels = levelsOf(model), boost = levels.find(level => boosts[level]), steps = levels.filter(level => !boosts[level]);
  const stale = current && !levels.includes(current) ? [current] : [];
  return {
    stops: [...(model?.defaultReasoningEffort ? [] : [null]), ...stale, ...steps].map(value => ({ value, label: `${effortName(value)}${stale.includes(value) ? ' · unavailable' : ''}` })),
    boost: boost ? { value: boost, label: effortName(boost), note: boosts[boost] } : null,
  };
}
