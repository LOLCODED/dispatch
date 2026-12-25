import { SkeletonLines } from '@/components/ui/skeleton';
import { useEffect, useState } from 'react';
import { highlight, languageFor } from '@/lib/highlight.mjs';

export function useFileText(src, gone) {
  const [text, setText] = useState(null);
  useEffect(() => { const stop = new AbortController(); fetch(src, { signal: stop.signal }).then(response => response.ok ? response.text() : gone).then(setText, () => { if (!stop.signal.aborted) setText(gone); }); return () => stop.abort(); }, [src]);
  return text;
}

export function CodeLines({ src, artifact }) {
  const text = useFileText(src, 'This code is no longer kept.'), language = languageFor(artifact.name);
  if (text === null) return <SkeletonLines className="file-loading" label="Opening the file" lines={10}/>;
  return <pre className="shown-code" tabIndex={0} aria-label={artifact.name}>{text?.split('\n').map((line, index) => <span key={index}><i aria-hidden="true">{(artifact.first ?? 1) + index}</i><code>{highlight(line, language).map((token, part) => token.type ? <span className={`syntax-${token.type}`} key={part}>{token.text}</span> : token.text)}</code></span>)}</pre>;
}
