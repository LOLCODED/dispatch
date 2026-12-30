import { redact } from '../redact.mjs';

const marker = /^@item\s+(\S.*)$/, picture = /\.(?:png|jpe?g|gif|webp)$/i;
const limits = { title: 100, note: 120, path: 1000 };
export const pictureTypes = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
export const isItem = line => marker.test(line);

// What a job has just finished, one line each: "@item Deep Signal | covers/deep.jpg | FLAC, 31 MB". The order of the last two is free.
export function itemsIn(lines, most) {
  return lines.map(line => marker.exec(line)?.[1]).filter(Boolean).slice(-most).reverse().map(text => {
    const [title, ...rest] = text.split('|').map(part => part.trim()), path = rest.find(part => picture.test(part) && part.length <= limits.path), note = rest.find(part => part && part !== path);
    return { title: redact(title).slice(0, limits.title), ...(note && { note: redact(note).slice(0, limits.note) }), ...(path && { picture: path }) };
  });
}
