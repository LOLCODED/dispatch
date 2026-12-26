import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { InputError } from '../engine.mjs';
import { runProcess } from '../process.mjs';
import { assetsFor } from './releases.mjs';

const extractMs = 5 * 60_000, stalledMs = 60_000;

async function fetchFile({ url, sha256, size }, file, { send, signal, onBytes }) {
  const hash = createHash('sha256'), stalled = new AbortController();
  let read = 0, timer;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => stalled.abort(new Error('stalled')), stalledMs); };
  const count = new Transform({ transform(chunk, _, done) {
    read += chunk.length; hash.update(chunk); alive(); onBytes(chunk.length);
    done(read > size ? new Error('too large') : null, chunk);
  } });
  alive();
  try {
    const response = await send(url, { signal: AbortSignal.any([stalled.signal, ...(signal ? [signal] : [])]) });
    if (!response.ok) throw new Error(`status ${response.status}`);
    await pipeline(Readable.fromWeb(response.body), count, createWriteStream(file, { mode: 0o600 }));
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new InputError('The download stopped. Check your network, then try again.', 502);
  } finally { clearTimeout(timer); }
  if (read !== size || hash.digest('hex') !== sha256) throw new InputError('The download was damaged, so it was not used. Try again.', 502);
}

// Unpacked beside its place and moved there whole, so a folder that exists is always complete.
async function place(asset, folder, options, finish = () => {}) {
  if (existsSync(folder)) return options.onBytes(asset.size);
  const part = `${folder}.part`, archive = `${folder}.tar.gz`;
  mkdirSync(dirname(folder), { recursive: true, mode: 0o700 });
  rmSync(part, { recursive: true, force: true });
  try {
    await fetchFile(asset, archive, options);
    mkdirSync(part, { mode: 0o700 });
    const { exitCode } = await runProcess('tar', ['-xzf', archive, '-C', part, '--strip-components=1', '--no-same-owner'], { cwd: dirname(folder), signal: options.signal, timeoutMs: extractMs });
    if (exitCode !== 0) throw new InputError('The new version could not be unpacked. Check that there is free space on this device.', 409);
    finish(part);
    renameSync(part, folder);
  } finally { rmSync(archive, { force: true }); rmSync(part, { recursive: true, force: true }); }
}

export async function downloadRelease(installation, release, { kind = installation.kind, send = fetch, signal, onProgress = () => {} } = {}) {
  const located = Object.entries(assetsFor(release, { kind })).map(([name, asset]) => [name, { ...asset, url: asset.url ?? `${release.feed}/${asset.file}` }]), assets = Object.fromEntries(located);
  const total = located.reduce((sum, [, { size }]) => sum + size, 0);
  let read = 0;
  const options = { send, signal, onBytes: bytes => { read += bytes; onProgress(Math.min(99, Math.floor(100 * read / total))); } }, runtime = name => installation.path('runtime', `${name}-${assets[name].version}`);
  await place(assets.node, runtime('node'), options);
  if (assets.electron) await place(assets.electron, runtime('electron'), options);
  await place(assets.app, installation.version(release.build), options, folder => {
    const { build, version, channel, commit, date, news } = release;
    writeFileSync(join(folder, 'release.json'), JSON.stringify({ build, version, channel, commit, date, news, node: assets.node.version, electron: assets.electron?.version ?? null }));
    symlinkSync(join('../../runtime', `node-${assets.node.version}`, 'bin/node'), join(folder, 'node'));
    if (!assets.electron) return;
    symlinkSync(join('../../runtime', `electron-${assets.electron.version}`, 'electron'), join(folder, 'electron'));
    writeFileSync(join(folder, 'dist/linux/node-path'), join(runtime('node'), 'bin/node'));
  });
}
