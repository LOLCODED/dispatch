import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/workspace';

const maxSteps = 5000;

async function fetchPages(id, after, until, signal, onPage) {
  for (let page = 0; page < 20 && after < until; page++) {
    const result = await api(`/api/runs/${id}/steps?after=${after}&limit=500`, undefined, signal);
    after = result.next ?? after + result.steps.length;
    onPage(result.steps, after);
    if (!result.steps.length) break;
  }
}

async function catchUp(id, feed, onSteps) {
  for (let before = -1; feed.last < feed.wanted && feed.last !== before;) {
    before = feed.last;
    await fetchPages(id, feed.last, feed.wanted, feed.signal, (page, after) => { feed.last = after; onSteps(page); });
  }
}

// Fetches only the steps appended since the last page, driven by the run stream's stepCount. Steps that arrive during a load are picked up by that same load.
export function useRunSteps(id, stepCount) {
  const [steps, setSteps] = useState([]), [error, setError] = useState(''), current = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    current.current = { last: 0, wanted: 0, loading: false, signal: controller.signal };
    setSteps([]);
    return () => controller.abort();
  }, [id]);
  useEffect(() => {
    const feed = current.current;
    feed.wanted = stepCount;
    if (feed.loading || feed.wanted <= feed.last) return;
    feed.loading = true;
    catchUp(id, feed, page => { if (!feed.signal.aborted) setSteps(shown => [...shown, ...page].slice(-maxSteps)); })
      .then(() => { if (!feed.signal.aborted) setError(''); }, failure => { if (!feed.signal.aborted) setError(failure.message); })
      .finally(() => { feed.loading = false; });
  }, [id, stepCount]);
  return { steps, error };
}

// Earlier runs of a ticket have finished, so their steps load once.
export function useEarlierSteps(runs) {
  const [steps, setSteps] = useState({}), [error, setError] = useState(''), ids = runs.map(run => run.id).join();
  useEffect(() => {
    const controller = new AbortController();
    setSteps({});
    Promise.all(runs.filter(run => run.stepCount).map(async run => {
      const loaded = [];
      await fetchPages(run.id, 0, run.stepCount, controller.signal, page => loaded.push(...page));
      return [run.id, loaded.slice(-maxSteps)];
    })).then(entries => { setSteps(Object.fromEntries(entries)); setError(''); }).catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [ids]);
  return { steps, error };
}
