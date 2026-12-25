import { canSwitchProfiles } from '@/lib/shell.mjs';
import { navigate } from '@/lib/workspace';

// The desktop app sends its own notifications.
export const usesBrowserNotices = () => !canSwitchProfiles();
export const noticesAllowed = () => typeof Notification !== 'undefined' && Notification.permission === 'granted';

export function showNotice({ title = 'dispatch needs you', body, tag, href }) {
  if (!usesBrowserNotices() || !noticesAllowed()) return false;
  try {
    const notice = new Notification(title, { body, tag });
    notice.onclick = () => { window.focus(); if (href) navigate(href); notice.close(); };
    return true;
  } catch { return false; } // Chrome on Android has Notification but refuses to construct one.
}

export async function allowNotices() {
  if (!window.isSecureContext) return 'Browsers only allow notifications over https or on localhost. Open dispatch that way, then turn them on.';
  if (typeof Notification === 'undefined') return 'This browser has no notifications. The tab still shows what needs you.';
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return 'This browser blocks notifications from dispatch. Allow them in its site settings, then try again.';
  if (permission !== 'granted') return 'Notifications stay off until you allow them in this browser.';
  return showNotice({ title: 'Notifications are on', body: 'dispatch tells you here when a chat needs you.', tag: 'notices-on' }) ? '' : 'This browser cannot show notifications from a page. The tab still shows what needs you.';
}
