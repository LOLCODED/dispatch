import { app, Menu, nativeImage, Tray } from 'electron';
import { join } from 'node:path';
import { localProfiles } from './profiles.mjs';

export const needsYou = count => count === 1 ? '1 needs you' : `${count} need you`;

export class DesktopTray {
  constructor(host) {
    this.host = host;
    const icon = name => nativeImage.createFromPath(join(host.resources, name));
    this.icons = { idle: icon('tray.png'), waiting: icon('tray-needs-you.png') };
    this.tray = new Tray(this.icons.idle);
    this.tray.on('click', () => host.reveal());
    this.update(0);
  }

  update(count) {
    this.tray.setImage(count > 0 ? this.icons.waiting : this.icons.idle);
    this.tray.setToolTip(count > 0 ? `dispatch · ${needsYou(count)}` : 'dispatch');
    app.setBadgeCount(count);
    const { catalog } = this.host;
    this.tray.setContextMenu(Menu.buildFromTemplate([
      { label: count > 0 ? `Open dispatch · ${needsYou(count)}` : 'Open dispatch', click: () => this.host.reveal() },
      { label: 'New window', click: () => this.host.shortcut('window') },
      { type: 'separator' },
      ...localProfiles(catalog).map(profile => ({ label: profile.name, type: 'radio', checked: profile.id === catalog.current, click: () => this.host.openFromMenu(profile) })),
      { type: 'separator' },
      { label: 'Quit dispatch', click: () => this.host.shortcut('quit') },
    ]));
  }
}
