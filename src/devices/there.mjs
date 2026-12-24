import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { InputError } from '../engine.mjs';

const address = /^\/there\/([a-z0-9.-]+(?::\d+)?)(\/api\/.+)$/, asks = ['accept', 'content-type', 'range'];
const answers = ['content-type', 'content-disposition', 'content-range', 'accept-ranges', 'content-length', 'content-security-policy', 'x-media-type', 'x-media-start', 'x-media-size'];
// A page from another device never runs as part of this app.
const activeType = /html|xml|svg/, sealed = 'sandbox allow-scripts allow-pointer-lock allow-downloads';

function answerHeaders(response) {
  const headers = Object.fromEntries(answers.filter(name => response.headers.has(name)).map(name => [name, response.headers.get(name)]));
  if (response.headers.has('content-encoding')) delete headers['content-length'];
  if (activeType.test(headers['content-type'] ?? '')) headers['content-security-policy'] = [headers['content-security-policy'], sealed].filter(Boolean);
  return headers;
}

// Passes what the page of a chat asks for to the device that has the chat, and its answer back as it arrives.
export async function thereRoute(servers, req, res, url) {
  const [, host, path] = url.pathname.match(address) ?? [];
  if (!host) return false;
  const server = servers.list().find(item => new URL(item.origin).host === host);
  if (!server) throw new InputError('Choose one of your devices.', 404);
  const stop = new AbortController();
  res.once('close', () => stop.abort());
  const headers = Object.fromEntries(asks.filter(name => req.headers[name]).map(name => [name, req.headers[name]]));
  const response = await servers.remote(server).visit(path + url.search, { method: req.method, headers, signal: stop.signal, ...(req.method === 'POST' && { body: Readable.toWeb(req), duplex: 'half' }) });
  res.writeHead(response.status, answerHeaders(response));
  if (req.method === 'POST' && response.ok) servers.schedule(0);
  if (!response.body) { res.end(); return true; }
  await pipeline(Readable.fromWeb(response.body), res).catch(() => {});
  return true;
}
