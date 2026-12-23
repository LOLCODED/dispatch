import { useMemo } from 'react';
import { qrCode } from '../../../src/qr.mjs';

// Always black on white with its quiet border, in dark mode too, because phone cameras need that.
export function Qr({ text, label }) {
  const { path, side } = useMemo(() => {
    const grid = qrCode(text);
    return { side: grid.length + 8, path: grid.flatMap((row, y) => row.map((dark, x) => dark ? `M${x + 4} ${y + 4}h1v1h-1z` : '')).join('') };
  }, [text]);
  return <svg className="qr" role="img" aria-label={label} viewBox={`0 0 ${side} ${side}`} shapeRendering="crispEdges"><path fill="white" d={`M0 0h${side}v${side}H0z`}/><path fill="black" d={path}/></svg>;
}
