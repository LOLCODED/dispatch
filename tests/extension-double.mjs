import { exampleTracker, issueUrl } from './tracker-double.mjs';

const frame = (markup, script) => `<!doctype html>${markup}<script>
let count = 0;
const pending = new Map();
const call = payload => new Promise((resolve, reject) => {
  const id = String(++count);
  pending.set(id, { resolve, reject });
  parent.postMessage({ dispatch: 'request', id, payload }, '*');
});
window.addEventListener('message', event => {
  if (event.source !== parent || event.data?.dispatch !== 'response') return;
  const request = pending.get(event.data.id);
  if (!request) return;
  pending.delete(event.data.id);
  if (event.data.error) request.reject(new Error(event.data.error));
  else request.resolve(event.data.value);
});
${script}
</script>`;

export function boardDouble() {
  const tracker = exampleTracker();
  const ticket = issueUrl('demo', 701);
  tracker.read = async ref => ({
    ...ref, key: `example:${ref.id}`, title: 'Keep invoice totals stable', description: 'Preserve invoice totals after retry.', acceptance: 'Exercise a change and a nearby regression.',
  });
  let state = 'New';
  tracker.connector.id = 'sample';
  tracker.connector.name = 'Sample tracker';
  // The real tracker double and this one use different hosts, so their routes never overlap.
  const link = ticket.replace('tracker.example', 'board.example');
  tracker.connector.actions.read.hooks['ticket.detect'] = input => input === link ? { sourceUrl: link, id: '701' } : null;
  tracker.connector.actions.read.ui = {
    board: ({ sprint }) => ({ sprint, state }),
    task: (_, { run }) => run?.ticket?.id,
    place: (_, { workspace }) => ({ workspace }),
    media: ({ file, type = 'video/mp4' }) => ({ file, type }),
  };
  tracker.connector.actions.state.ui = { move: ({ destination }) => { state = destination; return state; } };
  tracker.connector.ui = {
    board: { kind: 'workspace', title: 'Sample board', requires: 'read', actions: ['read', 'state'], intake: true,
      html: frame(`
        <label>Sprint <select id="sprint"><option>Current sprint</option><option>Backlog</option><option>Past sprint</option><option>Future sprint</option></select></label>
        <p id="board-state" role="status"></p>
        <article id="card" draggable="true">Sample ticket<button id="send">Send to Dispatch</button></article><div id="drop">Dispatch drop area</div><button id="move">Move ticket</button><button id="apply" hidden>Apply move</button>
        <p id="move-preview"></p><p role="alert" id="error"></p>
      `, `
        const sprint = document.getElementById('sprint'), state = document.getElementById('board-state');
        window.addEventListener('message', event => {
          if (event.source !== parent || event.data?.dispatch !== 'appearance') return;
          document.documentElement.dataset.theme = event.data.theme;
          document.documentElement.dataset.primary = event.data.tokens.primary;
        });
        const update = async () => {
          const next = await call({kind: 'action', action: 'read', operation: 'board', args: {sprint: sprint.value}});
          state.textContent = next.sprint + ' · ' + next.state;
        };
        sprint.onchange = update;
        const send = () => call({kind: 'intake', ticket: ${JSON.stringify(link)}}).catch(error => document.getElementById('error').textContent = error.message);
        document.getElementById('send').onclick = send;
        document.getElementById('card').ondragstart = event => event.dataTransfer.setData('text/plain', 'ticket');
        document.getElementById('drop').ondragover = event => event.preventDefault();
        document.getElementById('drop').ondrop = event => { event.preventDefault(); if (event.dataTransfer.getData('text/plain') === 'ticket') send(); };
        const apply = document.getElementById('apply');
        document.getElementById('move').onclick = () => {
          document.getElementById('move-preview').textContent = 'Move to Active?';
          apply.hidden = false;
        };
        apply.onclick = async () => {
          try {
            await call({kind: 'action', action: 'state', operation: 'move', args: {destination: 'Active'}});
            await update();
          } catch(error) {
            document.getElementById('error').textContent = error.message;
          }
        };
        update();
      `) },
    tile: { kind: 'run', title: 'Sample ticket', icon: 'M4 4h16v16H4z', requires: 'read', actions: ['read'],
      html: frame('<style>body{margin:0;height:100vh}</style><p id="ticket"></p><button id="refer">Mention</button><button id="flood">Mention too much</button><button id="show">Mention a picture</button><button id="read">Read media</button><p role="status" id="answer"></p>', "const answer = text => document.getElementById('answer').textContent = text; const refer = (text, image) => call({kind: 'reference', text, image}).then(() => 'added', error => error.message).then(answer); document.getElementById('refer').onclick = () => refer('Look at ticket 701\\u0000'); document.getElementById('show').onclick = () => { const canvas = document.createElement('canvas'); refer('At the marked spot', canvas.toDataURL('image/png')); }; document.getElementById('read').onclick = async () => { let refused = ''; addEventListener('securitypolicyviolation', event => refused = event.violatedDirective); const {bytes, type, start, size} = await call({kind: 'media', action: 'read', operation: 'media', args: {file: '.git'}, start: 2}); const video = document.createElement('video'); video.onerror = () => setTimeout(() => answer([type, bytes.byteLength === size - 2, start, refused || 'opened'].join(' ')), 50); video.src = URL.createObjectURL(new Blob([bytes], {type})); }; document.getElementById('flood').onclick = () => refer('x'.repeat(2001)); call({kind: 'action', action: 'read', operation: 'task'}).then(id => document.getElementById('ticket').textContent = 'Ticket ' + id);") },
  };
  return tracker.connector;
}
