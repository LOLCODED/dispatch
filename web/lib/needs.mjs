import { clockText, dayText, minutesOf } from './when.mjs';
import { providerName } from './providers.mjs';

const hostOf = origin => new URL(origin).host;
export const placeOf = origin => origin ? `/there/${hostOf(origin)}` : '';
const hrefOf = ({ run, origin }) => !run ? '/workflows' : origin ? `/shared/${run}?on=${hostOf(origin)}` : `/chat/${run}`;
export const idOf = ({ origin = '', profile = '', key }) => [origin, profile, key].join(' ');

// The same list for this device and every connected one that lets this one manage it, newest first.
export function needsOf(kind, { needs, devices }) {
  const { self = {}, servers = [] } = devices ?? {};
  const here = (needs?.[kind] ?? []).map(item => ({ ...item, device: self.name ?? 'This computer', staysOn: self.staysOn }));
  const away = servers.filter(server => server.online).flatMap(server => (server.needs?.[kind] ?? []).map(item => ({ ...item, origin: server.origin, device: server.name, staysOn: server.staysOn })));
  return [...here, ...away].map(item => ({ ...item, id: idOf(item), href: hrefOf(item) })).sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

const words = { retry: 'Try again', repair: 'Fix it', start: 'Start it now', run: 'Run it again' };
export const fixText = ({ fix, use, provider }) => fix === 'switch' ? `Continue with ${providerName(use)}` : fix === 'signIn' ? `Set up ${providerName(provider)}` : words[fix];
export const atOnce = item => Boolean(words[item.fix]) || item.fix === 'switch';
export const doneText = { repair: 'Fixing it', start: 'Started', run: 'Checked again', switch: 'Going on' };
export const failedTitle = count => `${count === 1 ? 'One thing' : `${count} things`} failed while you were away`;

// A chat that failed for the same reason already offers the same button.
export const missingOf = state => { const failed = needsOf('broken', state).filter(({ fix }) => fix === 'signIn'); return needsOf('missing', state).filter(item => item.kind !== 'agent' || !failed.some(({ provider, origin }) => provider === item.what && origin === item.origin)); };
export const askingElsewhere = (state, except) => needsOf('asking', state).filter(({ run, root }) => !except.includes(run) && !except.includes(root));
export const askingTitle = count => `${count} other chats wait for you`;
export const missingTitle = ({ name, device }) => `${name} stopped working on ${device}`;
export const goingTitle = count => `${count === 1 ? 'It is' : `${count} things are`} going again`;

function untilText(until, now) {
  const at = new Date(until), day = dayText(at, now);
  return `Goes on ${day === 'Today' ? '' : `${day.toLowerCase() === 'tomorrow' ? 'tomorrow' : day} `}at ${clockText(minutesOf(at))} at the earliest.`;
}
const reasonOf = ({ why, fix, provider, device }) => fix === 'signIn' ? `${providerName(provider)} is not set up on ${device}.` : why;
export const whyText = (item, now = new Date()) => [reasonOf(item), item.until && untilText(item.until, now)].filter(Boolean).join(' ');
