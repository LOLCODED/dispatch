import assert from 'node:assert/strict';
import test from 'node:test';
import { DispatchToolCalls } from '../src/tool-calls.mjs';
import { workRows } from '../web/lib/timeline.mjs';

test('the work log lists what the agent did, marks failures and leaves out words and bookkeeping', () => {
  const steps = [{ kind: 'turn.start' }, { kind: 'message', text: 'Looking' }, { kind: 'tool.call', callId: '1', name: 'Bash' }, { kind: 'tool.result', callId: '1', isError: true }, { kind: 'browser.step', tool: 'dispatch_browser_click' }, { kind: 'status', status: 'ready' }];
  assert.deepEqual(workRows(steps).map(step => [step.kind, step.failed === true]), [['tool.call', true], ['browser.step', false]]);
});

test('a chat with your access gets the dispatch browser, a read-only one only when asked', () => {
  const calls = new DispatchToolCalls({ engine: { desktop: true }, browserCall: () => {}, router: { saved: [] } });
  const project = { browser: { enabled: true }, memory: false }, contract = { questions: 'none', readOnlyTools: true };
  const names = (run, options) => calls.tools({ kind: 'answer', project, input: 'Why is the page blank?', ...run }, contract, options).map(tool => tool.name).filter(name => name.startsWith('dispatch_browser'));
  assert.ok(names({ readOnly: false }).length > 0);
  assert.deepEqual(names({ readOnly: true }, { readOnly: true }), []);
  assert.ok(names({ readOnly: true, input: 'Open the browser and look.' }, { readOnly: true }).length > 0);
});
