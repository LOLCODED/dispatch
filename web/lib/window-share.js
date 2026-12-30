import { useSyncExternalStore } from 'react';
import { api } from '@/lib/workspace';

const everyMs = 250, widest = 1600, quality = 0.8;
const shares = new Map(), listeners = new Set();
let kept = [];
const changed = () => { kept = [...shares.keys()]; for (const listener of listeners) listener(); };

export const canShareWindow = () => typeof navigator.mediaDevices?.getDisplayMedia === 'function';
export const useSharedWindows = () => useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, () => kept);

export function stopWindow(id) {
  const share = shares.get(id); if (!share) return;
  shares.delete(id); clearTimeout(share.timer); for (const track of share.stream.getTracks()) track.stop();
  changed();
}

function pictureOf(video, canvas) {
  const scale = Math.min(1, widest / video.videoWidth);
  Object.assign(canvas, { width: Math.round(video.videoWidth * scale), height: Math.round(video.videoHeight * scale) });
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality).split(',')[1];
}

async function send(id) {
  const share = shares.get(id); if (!share) return;
  if (share.video.videoWidth) {
    try { await api(`/api/jobs/${id}/frame`, { picture: pictureOf(share.video, share.canvas) }); }
    catch (error) { if (error.status === 409 || error.status === 404) return stopWindow(id); }
  }
  if (shares.has(id)) share.timer = setTimeout(send, everyMs, id);
}

// The picker is the browser's own, so nothing is seen that was not chosen there. It has to be opened by a press.
export async function shareWindow(runId, asked) {
  let stream;
  try { stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 8 }, audio: false }); }
  catch (error) { if (error.name === 'NotAllowedError' || error.name === 'AbortError') return null; throw new Error('This browser could not open the window picker.'); }
  try {
    const { id } = await api(`/api/runs/${runId}/window`, asked), video = Object.assign(document.createElement('video'), { srcObject: stream, muted: true });
    shares.set(id, { stream, video, canvas: document.createElement('canvas') });
    stream.getVideoTracks()[0].addEventListener('ended', () => { stopWindow(id); void api(`/api/jobs/${id}`, { action: 'stop' }).catch(() => {}); });
    await video.play(); changed(); void send(id);
    return id;
  } catch (error) { for (const track of stream.getTracks()) track.stop(); throw error; }
}
