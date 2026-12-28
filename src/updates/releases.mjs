import { createPublicKey, verify } from 'node:crypto';
import { InputError } from '../engine.mjs';
import { releaseFeed, releaseKey } from './release-key.mjs';

export const channels = ['stable', 'preview'];
const timeoutMs = 20_000, largestManifest = 500_000;
export const feedOf = channel => `${releaseFeed}/${channel === 'preview' ? 'download/preview' : 'latest/download'}`;

export const platformKey = ({ platform, arch } = process) => `${platform}-${arch}`;
export const publicKeyFrom = text => createPublicKey({ key: Buffer.from(text, 'base64'), format: 'der', type: 'spki' });

const safeName = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}$/, digest = /^[a-f0-9]{64}$/;
function readAsset(asset) {
  if (!asset || !digest.test(asset.sha256) || !Number.isSafeInteger(asset.size) || asset.size < 1 || !safeName.test(asset.version ?? '0')) throw new Error('asset');
  if (asset.url ? !asset.url.startsWith('https://nodejs.org/dist/') : !safeName.test(asset.file ?? '')) throw new Error('asset');
  return asset;
}

// Nothing in a manifest is used before its signature matches, so a download can come from anywhere without being trusted.
export function readSigned(bytes, signature, key = releaseKey) {
  if (!key) throw new InputError('This version of dispatch cannot check downloads.', 409);
  if (!verify(null, bytes, publicKeyFrom(key), Buffer.from(String(signature).trim(), 'base64'))) throw new InputError('The new version is not signed by dispatch, so it was not used.', 409);
  return JSON.parse(bytes);
}
export function readManifest(bytes, signature, key) {
  const manifest = readSigned(bytes, signature, key);
  if (!Number.isSafeInteger(manifest.build) || manifest.build < 1 || !channels.includes(manifest.channel) || typeof manifest.version !== 'string') throw new InputError('The new version could not be read.', 502);
  return manifest;
}

export function assetsFor(manifest, { kind, platform = platformKey() }) {
  const found = manifest.platforms?.[platform];
  if (!found) throw new InputError('There is no download for this kind of computer yet.', 409);
  try { return Object.fromEntries(['app', 'node', ...(kind === 'app' && !platform.startsWith('darwin-') ? ['electron'] : [])].map(name => [name, readAsset(found[name])])); } catch { throw new InputError('The new version could not be read.', 502); }
}

async function read(url, send) {
  const response = await send(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'cache-control': 'no-cache' } });
  if (response.status === 404) return null;
  if (!response.ok) throw new InputError(`Could not look for a new version (${response.status}).`, 502);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > largestManifest) throw new InputError('The new version could not be read.', 502);
  return bytes;
}

// Null while a channel has no release yet.
export async function latestRelease(channel, { send = fetch, feed = feedOf(channel), key } = {}) {
  let signed;
  try { signed = await read(`${feed}/release.json`, send); } catch (error) { throw error.status ? error : new InputError('Could not look for a new version. Check your network.', 502); }
  if (!signed) return null;
  const { manifest, signature } = JSON.parse(signed), release = readManifest(Buffer.from(manifest, 'base64'), signature, key);
  if (release.channel !== channel) throw new InputError('The new version could not be read.', 502);
  return { ...release, feed };
}

// A preview is known by its number, a finished release by its version.
export const releaseName = ({ channel, version, build }) => channel === 'preview' ? `Preview ${build}` : version.replace(/\.0$/, '');
export const newsSince = (release, build) => (release.news ?? []).filter(item => item.build > build).map(({ title }) => title);
