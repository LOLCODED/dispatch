import { readMessage } from '../../src/agent-message.mjs';

const spoken = text => { const { prose, proofs, remaining, question } = readMessage(text); return Boolean(prose || proofs.length || remaining.length || question); };
export const showsSomething = bundle => bundle.type !== 'message' || spoken(bundle.entry.message);

// Puts each item after the last thing in the chat that came before it. One without a time goes to the end.
export function placeWork(bundles, items) {
  const start = { key: 'start', items: [] }, places = bundles.map(bundle => ({ key: bundle.key, bundle, items: [] }));
  for (const item of items) {
    const index = item.at ? places.findLastIndex(({ bundle }) => String(bundle.at ?? '') <= String(item.at)) : places.length - 1;
    (places[index] ?? start).items.push(item);
  }
  return [start, ...places];
}
