export const protocolVersion = '2026-01-26';
const refused = { code: -32000 }, unknown = { code: -32601, message: 'dispatch does not support this.' };

const names = {
  '--color-background-primary': 'card', '--color-background-secondary': 'secondary', '--color-background-tertiary': 'background', '--color-background-inverse': 'foreground',
  '--color-text-primary': 'foreground', '--color-text-secondary': 'muted-foreground', '--color-text-tertiary': 'muted-foreground', '--color-text-inverse': 'background',
  '--color-text-info': 'active', '--color-text-danger': 'danger', '--color-text-success': 'success', '--color-text-warning': 'attention',
  '--color-border-primary': 'border', '--color-border-secondary': 'border', '--color-border-tertiary': 'border', '--color-ring-primary': 'primary', '--font-mono': 'mono',
};
export const styleVariables = (tokens, font) => ({ ...Object.fromEntries(Object.entries(names).filter(([, token]) => tokens[token]).map(([name, token]) => [name, tokens[token]])), ...(font && { '--font-sans': font }) });

export const messageText = params => [params?.content].flat().filter(part => part?.type === 'text').map(part => String(part.text)).join('\n').trim();
export function webLink(value) { try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : null; } catch { return null; } }

// Answers what a panel may ask. Everything that leaves the panel needs a press in it, and words only land in the message box.
export function answerPanel({ method, params }, { context, pressed, onMessage, onLink, onMode }) {
  if (method === 'ping') return { result: {} };
  if (method === 'ui/initialize') return { result: { protocolVersion, hostInfo: { name: 'dispatch', version: '2' }, hostCapabilities: { openLinks: {}, ...(onMessage && { message: { text: {} } }) }, hostContext: context } };
  if (method === 'ui/request-display-mode') return { result: { mode: onMode(params?.mode) } };
  if (method === 'ui/open-link') {
    const url = webLink(params?.url); if (!url || !pressed) return { error: { ...refused, message: url ? 'A link opens when someone presses it.' : 'Invalid URL' } };
    onLink(url); return { result: {} };
  }
  if (method === 'ui/message') {
    const text = messageText(params); if (!text || !pressed || !onMessage) return { error: { ...refused, message: 'Message sending denied' } };
    onMessage(text); return { result: {} };
  }
  return { error: unknown };
}
