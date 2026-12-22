import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { logoPng } from './icon.mjs';

const root = resolve(import.meta.dirname, '../..'), output = join(root, 'dist/linux');
const panelPage = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src file:; style-src file: 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Profiles</title><link rel="stylesheet" href="panel.css"><link rel="stylesheet" href="overlay.css"><body><div id="root"></div><script src="panel.js"></script></body></html>
`;
const overlay = `html,body { height:100%; }
body { margin:0; background:rgb(0 0 0 / .38); display:grid; place-items:center; }
#root { width:min(398px, calc(100vw - 28px)); max-height:calc(100vh - 28px); overflow:auto; border-radius:16px; background:var(--card); }
`;
// Quoting per the Desktop Entry specification.
const quoted = value => `"${value.replace(/(["\`$\\])/g, '\\\\$1').replaceAll('%', '%%')}"`;

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.error || result.status !== 0) throw new Error(`${command} failed. ${result.error?.message ?? ''}`);
}

function launcher() {
  const electron = join(root, 'node_modules/electron/dist/electron');
  return ['[Desktop Entry]', 'Type=Application', 'Name=dispatch', 'Comment=Organize work with your coding agents', `Exec=${quoted(electron)} ${quoted(join(root, 'desktop/linux'))}`,
    'Icon=dispatch-desktop', 'Terminal=false', 'Categories=Development;', 'StartupWMClass=dispatch-desktop', ''].join('\n');
}

function build() {
  const target = join(root, '.dispatch-build/target');
  mkdirSync(output, { recursive: true });
  run(process.execPath, [join(root, 'node_modules/electron/install.js')]);
  run('cargo', ['build', '--locked', '--release', '--manifest-path', 'desktop/terminal/Cargo.toml', '--target-dir', target]);
  run(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'profile-panel']);
  copyFileSync(join(target, 'release/dispatch-terminal'), join(output, 'dispatch-terminal'));
  for (const file of ['panel.js', 'panel.css']) copyFileSync(join(root, '.dispatch-build/panel', file), join(output, file));
  writeFileSync(join(output, 'panel.html'), panelPage);
  writeFileSync(join(output, 'overlay.css'), overlay);
  writeFileSync(join(output, 'icon.png'), logoPng(256));
  writeFileSync(join(output, 'tray.png'), logoPng(64));
  writeFileSync(join(output, 'tray-needs-you.png'), logoPng(64, { badge: true }));
  writeFileSync(join(output, 'node-path'), process.execPath);
  writeFileSync(join(output, 'dispatch-desktop.desktop'), launcher());
}

function installLauncher() {
  const share = process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), icons = join(share, 'icons/hicolor/256x256/apps'), applications = join(share, 'applications');
  mkdirSync(icons, { recursive: true }); mkdirSync(applications, { recursive: true });
  copyFileSync(join(output, 'icon.png'), join(icons, 'dispatch-desktop.png'));
  copyFileSync(join(output, 'dispatch-desktop.desktop'), join(applications, 'dispatch-desktop.desktop'));
  console.log(`Added dispatch to your app launcher (${applications}).`);
}

build();
if (process.argv.includes('--launcher')) installLauncher();
