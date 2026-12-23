// A connector may declare its own mark as SVG path data on a 24 × 24 view box; it is filled with currentColor.
const known = new Map();

export function connectorIcon(path, fallback) {
  if (!path) return fallback;
  if (!known.has(path)) known.set(path, function ConnectorIcon({ size, ...props }) { return <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" {...props}><path d={path}/></svg>; });
  return known.get(path);
}
