import {
  test as base,
  expect,
  _electron as electron,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import * as path from 'path';

type Fixtures = {
  electronApp: ElectronApplication;
  window: Page;
};

const ROOT = path.resolve(__dirname, '../..');

export const test = base.extend<Fixtures>({
  electronApp: async ({}, use) => {
    const electronApp = await electron.launch({
      args: ['.'],
      cwd: ROOT,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        VITE_DEV_SERVER_URL: 'http://localhost:5173',
      },
    });
    await use(electronApp);
    await electronApp.close();
  },

  window: async ({ electronApp }, use) => {
    const window = await electronApp.firstWindow();
    await window.waitForLoadState('domcontentloaded');
    // 等待 React 根布局就绪
    await window.locator('.app-shell').waitFor({ state: 'visible', timeout: 60_000 });
    await use(window);
  },
});

export { expect };
