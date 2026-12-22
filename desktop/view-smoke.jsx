import { renderToStaticMarkup } from 'react-dom/server';
import assert from 'node:assert/strict';
import { Home } from '@/pages/Home';
import { Workflows } from '@/pages/Workflows';
import { Sessions } from '@/pages/Sessions';
import { WorkspaceProvider } from '@/lib/workspace';
import { PreferencesProvider } from '@/lib/preferences';
import { receivePreferences } from '@/lib/server-preferences';

globalThis.location = new URL('http://127.0.0.1/director');
const render = (element) => renderToStaticMarkup(<PreferencesProvider><WorkspaceProvider>{element}</WorkspaceProvider></PreferencesProvider>);
for (const layout of ['Director', 'Workspace', 'Overview']) {
  receivePreferences({ values: { 'desktop.layout': layout } });
  const markup = render(<Home />);
  assert.match(markup, /What’s next/);
  assert.match(markup, /aria-label="Briefing"/);
  assert.match(markup, /View all work/);
  assert.doesNotMatch(markup, /id="tasks"|Home layout|Customize|Recent conversation|PR if enabled|<select(?! aria-hidden="true")|>Director<|Worker access/);
  assert.match(markup, /Request/);
}
globalThis.location.hash = '#tasks';
assert.match(render(<Home />), /id="tasks"/);
assert.match(render(<Workflows />), /Ticket queue/);
assert.match(render(<Sessions />), /New tab/);
console.log('Adaptive Home, Workflows and CLI rendered.');
