import { renderToStaticMarkup } from 'react-dom/server';
import assert from 'node:assert/strict';
import { Home } from '@/pages/Home';
import { Workflows } from '@/pages/Workflows';
import { Sessions } from '@/pages/Sessions';
import { WorkspaceProvider } from '@/lib/workspace';
import { receivePreferences } from '@/lib/server-preferences';

globalThis.location = new URL('http://127.0.0.1/director');
const render = (element) => renderToStaticMarkup(<WorkspaceProvider>{element}</WorkspaceProvider>);
for (const layout of ['Director', 'Workspace', 'Overview']) {
  receivePreferences({ values: { 'desktop.layout': layout } });
  const markup = render(<Home />);
  assert.ok(markup.includes('<h1>' + (layout === 'Director' ? 'Home' : layout) + '</h1>'));
  assert.match(markup, /<strong>Dispatch/);
  assert.match(markup, /aria-label="Briefing"/);
  assert.match(markup, /id="tasks"/);
  assert.doesNotMatch(markup, /PR if enabled|<select(?! aria-hidden="true")|>Director<|Worker access/);
  assert.match(markup, /Brief me/);
  assert.match(markup, /Needs you/);
  assert.match(markup, /Request/);
  if (layout === 'Workspace') assert.match(markup, /New session/);
}
assert.match(render(<Workflows />), /Ticket queue/);
assert.match(render(<Sessions />), /New session/);
console.log('Home presets, workflows and sessions rendered.');
