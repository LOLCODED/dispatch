const most = 4_000_000;

// The longest run of lines both sides share decides what counts as kept.
function middle(before, after) {
  const width = after.length + 1;
  if (before.length * after.length > most) return [...before.map((_, index) => ({ type: 'removed', before: index })), ...after.map((_, index) => ({ type: 'added', now: index }))];
  const best = new Uint16Array((before.length + 1) * width), steps = [];
  for (let i = before.length - 1; i >= 0; i--) for (let j = after.length - 1; j >= 0; j--) best[i * width + j] = before[i] === after[j] ? best[(i + 1) * width + j + 1] + 1 : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
  let i = 0, j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) steps.push({ type: 'same', before: i++, now: j++ });
    else if (i < before.length && (j === after.length || best[(i + 1) * width + j] >= best[i * width + j + 1])) steps.push({ type: 'removed', before: i++ });
    else steps.push({ type: 'added', now: j++ });
  }
  return steps;
}

// Which lines stayed, went and came, as places in both lists.
export function lineChanges(before, after) {
  let start = 0, end = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  const steps = middle(before.slice(start, before.length - end), after.slice(start, after.length - end))
    .map(step => ({ type: step.type, ...(step.before !== undefined && { before: step.before + start }), ...(step.now !== undefined && { now: step.now + start }) }));
  return [...Array.from({ length: start }, (_, index) => ({ type: 'same', before: index, now: index })), ...steps, ...Array.from({ length: end }, (_, index) => ({ type: 'same', before: before.length - end + index, now: after.length - end + index }))];
}

const mostPairs = 250_000;

// Pairs, in order, the lines that went with the ones that came and are most alike.
function alignment(gone, come, alike) {
  if (gone.length * come.length > mostPairs) return gone.map((_, index) => index < come.length ? index : -1);
  const width = come.length + 1, best = new Float64Array((gone.length + 1) * width), score = (i, j) => alike(gone[i].before, come[j].now);
  for (let i = gone.length - 1; i >= 0; i--) for (let j = come.length - 1; j >= 0; j--) best[i * width + j] = Math.max(best[(i + 1) * width + j], best[i * width + j + 1], score(i, j) + best[(i + 1) * width + j + 1]);
  const pairs = gone.map(() => -1);
  for (let i = 0, j = 0; i < gone.length && j < come.length;) {
    if (best[i * width + j] === best[(i + 1) * width + j]) i++;
    else if (best[i * width + j] === best[i * width + j + 1]) j++;
    else pairs[i++] = j++;
  }
  return pairs;
}

function pairBlock(block, alike) {
  const gone = block.filter(step => step.type === 'removed'), come = block.filter(step => step.type === 'added'), result = [];
  let next = 0;
  for (const [index, place] of alignment(gone, come, alike).entries()) {
    if (place < 0) { result.push(gone[index]); continue; }
    result.push(...come.slice(next, place), { type: 'changed', before: gone[index].before, now: come[place].now });
    next = place + 1;
  }
  return [...result, ...come.slice(next)];
}

export function paired(steps, alike = () => 1) {
  const result = [];
  for (let index = 0; index < steps.length;) {
    if (steps[index].type === 'same') { result.push(steps[index++]); continue; }
    const start = index; while (index < steps.length && steps[index].type !== 'same') index++;
    result.push(...pairBlock(steps.slice(start, index), alike));
  }
  return result;
}
