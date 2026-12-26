const kept = new Set(['pre', 'code', 'table']), freshBlocks = 2;

const wordsOf = value => value.split(/(\s+)/).filter(Boolean).map(part => /^\s/.test(part) ? { type: 'text', value: part }
  : { type: 'element', tagName: 'span', properties: { className: ['word'] }, children: [{ type: 'text', value: part }] });

function wrap(node) {
  if (!node.children || kept.has(node.tagName)) return;
  node.children = node.children.flatMap(child => { if (child.type === 'text') return wordsOf(child.value); wrap(child); return [child]; });
}

// Gives each word of the text being written its own element, so a new one can fade in. Only the end still changes, so the rest stays plain.
export const rehypeWords = () => tree => { for (const block of tree.children.filter(child => child.type === 'element').slice(-freshBlocks)) wrap(block); };

export const wholeWords = (shown, target) => shown.length < target.length && !/\s/.test(target[shown.length]) ? shown.slice(0, Math.max(0, shown.search(/\S+$/))) : shown;
