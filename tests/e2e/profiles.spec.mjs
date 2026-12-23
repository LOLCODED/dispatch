import { test, expect } from '@playwright/test';
import { build } from 'vite';

test('the bundled profile panel switches by keyboard and edits settings without opening another window', { tag: '@ui' }, async ({page}, info) => {
  const bundle = await build({ mode: 'profile-panel', logLevel: 'error', build: { write: false } });
  const files = [bundle].flat().flatMap(result => result.output);
  await page.setViewportSize({ width: 360, height: 560 });
  await page.setContent('<div id="root"></div>');
  await page.addStyleTag({content: files.find(file => file.fileName === 'panel.css').source});
  await page.evaluate(() => {
    window.panelState = { screen: 'list', dark: true, current: 'work', profiles: [
      { id: 'work', name: 'Work', detail: '12 chats', open: true, manage: true, device: { name: 'Shed', online: true, staysOn: true } }, { id: 'home', name: 'Home', detail: '3 chats' },
    ] };
    window.actions = [];
    window.report = { chats: 12, projects: 2, widgets: 1, workflows: 0, running: ['Fix login'], terminals: [], unsaved: [], stored: { origin: 'https://shed.example.test' } };
    window.webkit = { messageHandlers: { panel: { postMessage: async data => {
      if (data.action === 'resize') return;
      if (data.action === 'report') return window.report;
      window.actions.push(data);
      throw Error('Try another name.');
    } } } };
  });
  await page.addScriptTag({content: files.find(file => file.fileName === 'panel.js').code});
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName('Profiles');
  await expect(page.getByRole('button', {name: /^Work 12 chats/})).toBeFocused();
  await expect(page.getByRole('button', {name: /^Work 12 chats/})).toHaveCSS('box-shadow', 'none');
  await page.screenshot({path: info.outputPath('profiles-dark.png')});
  await page.keyboard.press('ArrowDown');
  await page.screenshot({path: info.outputPath('profiles-moved.png')});
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Try another name.');
  await page.getByRole('button',{name:'Rename Work'}).click();
  await expect(page.getByLabel('Profile name')).toHaveValue('Work');
  await page.getByLabel('Profile name').fill('Projects');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'New profile'}).click();
  await page.getByLabel('Profile name').fill('Local');
  await page.getByRole('button',{name:'Create'}).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('button',{name:'Cancel'}).click();
  await page.getByRole('button',{name:'Delete Work'}).click();
  await expect(page.getByText('Stop “Fix login” first.')).toBeVisible();
  await expect(page.getByRole('button',{name:'Delete profile'})).toBeDisabled();
  await page.getByRole('button',{name:'Cancel'}).click();
  await page.evaluate(() => {
    document.documentElement.classList.remove('dark');
    Object.assign(window.report, { running: [], unsaved: [{ path: '/data/live-workspaces/1', repository: 'orders-api', branch: 'dispatch/fix-login', files: 3, commits: 2 }] });
  });
  await page.getByRole('button',{name:'Delete Work'}).click();
  await expect(page.getByText('3 uncommitted files, 2 commits not pushed')).toBeVisible();
  await expect(page.getByRole('switch',{name:/Also delete what this computer sent/})).not.toBeChecked();
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth',360);
  await page.screenshot({path: info.outputPath('profiles-light.png')});
  await page.getByRole('button',{name:'Delete profile'}).click();
  await expect(page.getByRole('alert')).toBeVisible();
  expect(await page.evaluate(() => window.actions)).toEqual([
    {action:'select', id:'home'}, {action:'rename', id:'work', name:'Projects'}, {action:'local',name:'Local'}, {action:'delete', id:'work', erase:false, permanent:false},
  ]);
  expect(page.context().pages()).toHaveLength(1);
});

test('multiple repository selection keeps choices across folders and waits for review', {tag:'@setup'}, async ({page}) => {
  const paths = [], writes = [];
  await page.route('**/api/folders**', route => {
    const location = new URL(route.request().url());
    if (location.pathname !== '/api/folders') { writes.push(location.pathname); return route.abort(); }
    const path = location.searchParams.get('path') === '/tools' ? '/tools' : '/';
    return route.fulfill({json: {path, parent:'/', cwd:'/', home:'/', folders: path === '/' ?
      [{name:'app',path:'/app'},{name:'tools',path:'/tools'}] : [{name:'cli',path:'/tools/cli'}]}});
  });
  await page.route('**/api/projects/add', route => { writes.push('add'); return route.abort(); });
  await page.route('**/api/projects/inspect', route => {
    paths.push(route.request().postDataJSON().repositoryPath);
    return route.fulfill({ status:400,json:{error:'Check path'} });
  });
  await page.goto('/admin/projects');
  await page.getByRole('button',{name:'Add several repositories'}).click();
  await page.getByLabel('app',{exact:true}).check();
  await page.getByRole('button',{name:'Open tools'}).click();
  await page.getByLabel('cli',{exact:true}).check();
  expect(paths).toEqual([]);
  await page.getByRole('button',{name:'Review folders (2)'}).click();
  await expect(page.getByText('Check path')).toHaveCount(2);
  expect(paths.sort()).toEqual(['/app','/tools/cli']);
  await page.getByRole('button',{name:'Change folders'}).click();
  await expect(page.getByLabel('app',{exact:true})).toBeChecked();
  expect(writes).toEqual([]);
});
