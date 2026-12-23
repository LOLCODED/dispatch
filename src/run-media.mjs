import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { InputError } from './engine.mjs';

export const mediaChunk = 4_000_000;
const mediaType = /^(video\/(mp4|webm)|audio\/(mpeg|mp4|ogg|wav|webm)|image\/(png|jpeg|webp|gif))$/;
const inside = (root, path) => { const rel = relative(root, path); return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel); };
const position = value => Number.isSafeInteger(value) && value >= 0;

// A connector may keep a run's media in a folder of its own. The file must still be inside the folder it names.
async function realFile(workspace, { file, root: folder = workspace }) {
  if (!workspace) throw new InputError('This chat has no files any more.', 404);
  try {
    const root = await realpath(folder), path = await realpath(resolve(root, file));
    if (inside(root, path)) return path;
  } catch { /* Missing and outside answer alike, so a page learns nothing about other folders. */ }
  throw new InputError('That file is not in this chat’s folder.', 404);
}

export async function readMedia(workspace, offered, { start = 0, end } = {}) {
  if (typeof offered?.file !== 'string' || offered.root !== undefined && !(typeof offered.root === 'string' && isAbsolute(offered.root)) || !mediaType.test(offered.type ?? '')) throw new InputError('The connector did not offer a picture, sound or video.', 502);
  if (!position(start) || end !== undefined && (!position(end) || end <= start)) throw new InputError('Ask for a valid part of the file.');
  const handle = await open(await realFile(workspace, offered), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new InputError('That file is not in this chat’s folder.', 404);
    if (start > stat.size) throw new InputError('Ask for a valid part of the file.', 416);
    const length = Math.min(end ?? stat.size, stat.size, start + mediaChunk) - start, { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, start);
    return { bytes: buffer.subarray(0, bytesRead), type: offered.type, start, size: stat.size };
  } finally { await handle.close(); }
}
