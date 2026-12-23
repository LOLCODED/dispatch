import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const escape = value => String(value).replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);
const styles = `:root{color-scheme:light dark;--bg:#f1f2eb;--fg:#202718;--muted:#596252;--line:#c8cbbc;--accent:#628600;--danger:#a3271c}
  @media(prefers-color-scheme:dark){:root{--bg:#171918;--fg:#eeefe9;--muted:#afb4ac;--line:#41453e;--accent:#d3f66b;--danger:#ff9d92}}
  *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;display:grid;min-height:100dvh;place-items:center}
  main{width:min(26rem,100%);padding:24px}header{display:flex;align-items:center;font-size:21px;font-weight:750;letter-spacing:-1px;margin-bottom:40px}
  svg{width:31px;margin-right:9px}header span{color:var(--accent)}h1{font-size:26px;line-height:1.2;letter-spacing:-.9px;margin:0}p{margin:8px 0 22px;color:var(--muted);font-size:14px}
  label{display:block;font-size:14px;font-weight:550}input,button{width:100%;min-height:44px;padding:10px 12px;border-radius:9px;border:1px solid var(--line);background:transparent;color:inherit;font:inherit}
  input{margin:6px 0 16px;font-size:16px}input:focus{outline:none;border-color:var(--muted)}button{background:#d3f66b;color:#202718;border:none;font-weight:650;cursor:pointer}
  button.quiet{background:transparent;color:inherit;border:1px solid var(--line);font-weight:550}button:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
  details{margin-top:28px;border-top:1px solid var(--line);padding-top:16px}summary{cursor:pointer;font-size:14px;color:var(--muted);margin-bottom:14px}
  .number{font-size:64px;font-weight:700;letter-spacing:6px;line-height:1.1;margin:10px 0 6px;color:var(--fg);font-variant-numeric:tabular-nums}[role=alert]{color:var(--danger)}small{display:block;margin-top:14px;color:var(--muted);font-size:13px}`;

const nameField = value => `<label>Name of this device<input name="name" required maxlength="60" autocomplete="off" placeholder="My phone" value="${escape(value ?? '')}"></label>`;

const codeFields = (name, hint) => `<form method="post" action="/pair" id="with-code">${nameField(name)}<label>Code<input name="code" type="password" autocomplete="one-time-code" required maxlength="64" spellcheck="false"></label>
  <button class="quiet">Connect with a code</button><small>${hint}</small></form>`;
const codeForm = (name, open) => `<details${open ? ' open' : ''}><summary>Use a code or link instead</summary>${codeFields(name, 'Get one under Settings, Devices, Add a device on a device you already use.')}</details>`;

const firstDevice = ({ problem, name }) => `<h1>Connect your first device</h1>
  <p>Nothing is connected to this server yet, so nobody could approve you. Get a one-time code in its own terminal, with its <strong>pair</strong> command.</p>
  ${problem ? `<p role="alert">${escape(problem)}</p>` : ''}${codeFields(name, 'This gives the device full access: chats, repositories, settings and terminals.')}`;

const askForm = ({ problem, name, code, unattended }) => unattended ? firstDevice({ problem, name }) : `<h1>Open this device</h1>
  <p>This is a private dispatch. Approve this device on one you already use, and you are in.</p>
  ${problem ? `<p role="alert">${escape(problem)}</p>` : ''}
  <form method="post" action="/pair/ask">${nameField(name)}<button>Ask to join</button><small>Joining here gives this device full access: chats, repositories, settings and terminals.</small></form>
  ${codeForm(name, code)}`;

const waiting = ({ number, name }) => `<h1>Approve ${escape(name)}</h1>
  <p>On a device you already use, dispatch now shows a request with this number. Approve it there only if the numbers match.</p>
  <p class="number" aria-label="Matching number">${escape(number)}</p>
  <p role="status">Waiting. This page opens by itself.</p>
  <form method="post" action="/pair/cancel"><button class="quiet">Cancel</button></form>`;

// The part of a link after # never reaches a server log, so a one-time link carries its code there. A link one of the
// owner's computers got for itself is already approved, so it needs no click.
const fillFromLink = `const link=new URLSearchParams(location.hash.slice(1)),code=link.get('code');if(code){history.replaceState(null,'',location.pathname+location.search);const form=document.getElementById('with-code'),more=form.closest('details');
  if(more)more.open=true;form.elements.code.value=code;if(link.get('name'))form.elements.name.value=link.get('name');form.action+=location.search;if(link.get('open'))form.requestSubmit();else form.elements.name.focus()}`;

export function pairPage(res, { number, problem, name, code = false, cookies = [], unattended = false } = {}) {
  const nonce = randomBytes(16).toString('base64'), logo = readFileSync(new URL('../../docs/assets/dispatch-logo.svg', import.meta.url), 'utf8');
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  res.writeHead(problem ? 403 : 200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
    // Keep Origin on the same-site form submission for the server's write check.
    'Referrer-Policy': 'same-origin',
  });
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  ${number ? '<meta http-equiv="refresh" content="3;url=/pair">' : ''}<title>${number ? 'Waiting for approval' : 'Open this device'} · dispatch</title><style>${styles}</style>
  <main><header>${logo}dispatch<span>.</span></header>${number ? waiting({ number, name }) : askForm({ problem, name, code, unattended })}</main>
  ${number ? '' : `<script nonce="${nonce}">${fillFromLink}</script>`}</html>`);
}
