import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { activityOf, LocalServices, quitServices } from '../devices/local-services.mjs';
import { programOf, sameProcess } from '../process-identity.mjs';
import { existingSandboxRule, removeLauncher, removeSandboxRule } from './linux-app.mjs';
import { removeApp } from './mac-app.mjs';

const mac = process.platform === 'darwin', quitMs = 8000, stepMs = 100;
const read = path => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };

export function openedApp(data) {
  const app = read(join(data, 'app.json'));
  // A Mac does not record when it started, so its name says that the number was not handed to another program since.
  return app && sameProcess(app.pid, app.started) && (app.started || programOf(app.pid).includes('Dispatch')) ? app.pid : null;
}

async function closeApp(data) {
  const pid = openedApp(data);
  if (!pid) return;
  process.kill(pid, 'SIGTERM');
  for (const end = Date.now() + quitMs; openedApp(data) && Date.now() < end;) await delay(stepMs);
  if (openedApp(data)) throw new Error('dispatch is still open. Quit it, then run this again. Nothing was removed.');
}

// The desktop's own trash, so a wrong yes can be taken back.
export function moveToTrash(folder, { now = new Date() } = {}) {
  const trash = mac ? join(homedir(), '.Trash') : join(process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'Trash'), files = mac ? trash : join(trash, 'files');
  const name = `${basename(folder)} ${now.toISOString().replaceAll(':', '.')}`;
  mkdirSync(files, { recursive: true, mode: 0o700 });
  if (!mac) {
    mkdirSync(join(trash, 'info'), { recursive: true, mode: 0o700 });
    writeFileSync(join(trash, 'info', `${name}.trashinfo`), `[Trash Info]\nPath=${folder.split('/').map(encodeURIComponent).join('/')}\nDeletionDate=${now.toISOString().slice(0, 19)}\n`, { flag: 'wx' });
  }
  try { renameSync(folder, join(files, name)); } catch (error) {
    if (!mac) rmSync(join(trash, 'info', `${name}.trashinfo`), { force: true });
    throw error;
  }
}

function discardData(data, say) {
  try { moveToTrash(data); say('Your chats and data are in the trash.'); } catch (error) { say(`Your data could not be moved to the trash (${error.message}). It is still in ${data}.`); }
}

// Removes the app. What a person made with it stays unless they say so themselves.
export async function uninstall(installation, { data, ask, yes = false, say = console.log }) {
  const services = new LocalServices({ dataDir: data }).running(), busy = services.length ? await activityOf(services) : {};
  if (busy.running || busy.working) say('dispatch is working or has open terminals. Removing it stops them.');
  if (!yes && !await ask('Remove dispatch from this computer?')) { say('Nothing was removed.'); return false; }
  await closeApp(data);
  if (await quitServices(services, () => true) !== 'stopped') throw new Error('dispatch did not stop. Quit it, then run this again. Nothing was removed.');
  if (mac) removeApp(); else removeLauncher(installation.path('current'));
  const rule = !mac && existingSandboxRule(installation.base);
  rmSync(installation.base, { recursive: true, force: true });
  say('dispatch is removed.');
  if (rule && await ask(`Also remove its sandbox rule, ${rule}? This needs your password.`) && !removeSandboxRule()) say(`The rule is still there: ${rule}`);
  if (!existsSync(data)) return true;
  if (await ask(`Also move your chats and data to the trash? This includes work in its worktrees that is not pushed.\n${data}`)) discardData(data, say);
  else say(`Your chats and data are kept in ${data}. Installing dispatch again brings them back.`);
  return true;
}
