import { useEffect, useState } from 'react';

const seen = new Set(), freshMs = 5000;

// True once for something that has just happened. Coming back to it later does not play it again.
export function useFirstSight(id, at) {
  const [first] = useState(() => !seen.has(id) && Date.now() - Date.parse(at) < freshMs);
  useEffect(() => { seen.add(id); }, [id]);
  return first;
}
