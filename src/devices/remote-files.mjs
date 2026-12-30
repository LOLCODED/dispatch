import { InputError } from '../engine.mjs';
import { artifactHeaders } from '../server-routes.mjs';
import { sendGuide } from '../guide-files.mjs';
import { framedPage } from '../framed-page.mjs';

const address = /^\/api\/runs\/([a-f0-9-]+)\/artifacts\/([a-f0-9-]+)$/;

// A picture, video or page of a chat that ran on another device, read from there when someone looks and kept nowhere.
export async function remoteFileRoute({ servers, engine }, req, res, url, path) {
  const [, run, artifact] = req.method === 'GET' && path.match(address) || [];
  if (!run || engine.runs.some(item => item.id === run)) return false;
  const origin = servers.holderOf(run);
  if (!origin) return false;
  const read = from => servers.file({ origin, run, artifact, from }), range = /^bytes=(\d+)-/.exec(req.headers.range ?? ''), start = Number(range?.[1] ?? 0), first = await read(start), bytes = Buffer.from(first.data, 'base64');
  const rest = async function* () { yield bytes; for (let at = start + bytes.length; at < first.size;) { const next = Buffer.from((await read(at)).data, 'base64'); if (!next.length) throw new InputError('That file could not be read.', 502); at += next.length; yield next; } };
  if (first.guide) {
    const parts = []; for await (const part of rest()) parts.push(part);
    await sendGuide(res, url, first, Buffer.concat(parts).toString()); return true;
  }
  if (url.searchParams.has('page') && first.source === 'shown' && first.extension === '.html') {
    const parts = []; for await (const part of rest()) parts.push(part);
    const { headers, body } = framedPage(first, Buffer.concat(parts).toString()); res.writeHead(200, headers); res.end(body); return true;
  }
  const headers = artifactHeaders(first, url.searchParams.has('inline'));
  if (range) { res.writeHead(206, { ...headers, 'Accept-Ranges': 'bytes', 'Content-Length': bytes.length, 'Content-Range': `bytes ${start}-${start + bytes.length - 1}/${first.size}` }); res.end(bytes); return true; }
  res.writeHead(200, { ...headers, 'Accept-Ranges': 'bytes', 'Content-Length': first.size });
  try { for await (const part of rest()) { if (res.destroyed) break; if (!res.write(part)) await new Promise(done => { res.once('drain', done); res.once('close', done); }); } res.end(); } catch { res.destroy(); }
  return true;
}
