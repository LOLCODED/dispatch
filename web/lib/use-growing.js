import { useEffect, useRef, useState } from 'react';

const step = 40, ahead = '300px';

// How many rows to draw: more each time the end of the list comes near.
export function useGrowing(total) {
  const [limit, setLimit] = useState(step), end = useRef(null);
  useEffect(() => {
    if (!end.current) return;
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) setLimit(limit + step); }, { root: end.current.closest('[data-scroller]'), rootMargin: ahead });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [limit, total]);
  return [limit, end];
}
