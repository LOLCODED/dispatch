// What a finished change offers first. "suggested" follows the repository's connectors until its owner picks one of the other two.
export const readyDeliveries = ['pull-request', 'push'];
export const readyChoices = ['suggested', ...readyDeliveries];

export function readyDelivery(project, connectors = []) {
  if (readyDeliveries.includes(project?.whenReady)) return { delivery: project.whenReady, suggestedBy: null };
  const connector = connectors.find(item => project?.connectors?.[item.id]?.enabled === true && readyDeliveries.includes(item.suggests?.delivery));
  return { delivery: connector?.suggests.delivery ?? 'pull-request', suggestedBy: connector?.name ?? null };
}
