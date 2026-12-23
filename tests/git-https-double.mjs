import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { join } from 'node:path';

const backend = join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), 'git-http-backend');
export const canServeGit = existsSync(backend);

function certificate(dir) {
  const key = join(dir, 'key.pem'), cert = join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  return { cert, tls: { key: readFileSync(key), cert: readFileSync(cert) } };
}

function answer(repositories, req, res) {
  const { pathname, search } = new URL(req.url, 'https://127.0.0.1');
  const child = spawn(backend, [], { env: { PATH: process.env.PATH, GIT_PROJECT_ROOT: repositories, GIT_HTTP_EXPORT_ALL: '1', GIT_CONFIG_NOSYSTEM: '1', PATH_INFO: pathname, QUERY_STRING: search.slice(1), REQUEST_METHOD: req.method, CONTENT_TYPE: req.headers['content-type'] ?? '', HTTP_CONTENT_ENCODING: req.headers['content-encoding'] ?? '', GIT_PROTOCOL: req.headers['git-protocol'] ?? '' } });
  const chunks = []; child.stdout.on('data', chunk => chunks.push(chunk)); req.pipe(child.stdin); child.stdin.on('error', () => {});
  child.on('close', () => {
    const all = Buffer.concat(chunks), cut = all.indexOf('\r\n\r\n'), headers = Object.fromEntries(all.subarray(0, cut).toString().split('\r\n').map(line => line.split(/:\s*/, 2)));
    const { Status = '200', ...rest } = headers; res.writeHead(Number.parseInt(Status, 10), rest); res.end(all.subarray(cut + 4));
  });
}

// Real Git over HTTPS on this machine. A client trusts it through GIT_SSL_CAINFO.
export async function gitHost(dir) {
  const repositories = join(dir, 'served'); mkdirSync(repositories, { recursive: true });
  const { cert, tls } = certificate(dir), server = createServer(tls, (req, res) => answer(repositories, req, res));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const host = `127.0.0.1:${server.address().port}`;
  const serve = (name, source) => { execFileSync('git', ['clone', '--quiet', '--bare', source, join(repositories, name)]); return `https://${host}/${name}`; };
  return { host, cert, serve, close: () => { server.closeAllConnections(); server.close(); } };
}
