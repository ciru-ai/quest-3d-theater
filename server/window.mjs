// When started from the source code: show the desktop window as a Chromium app window and wait until it is closed.
// (The Windows download has its own window, Theater.exe, and does not use this.)
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const { platform, env } = process;
const places = platform === 'win32' ? [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter(Boolean).flatMap(d => ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe'].map(p => path.join(d, p)))
  : platform === 'darwin' ? ['Google Chrome', 'Microsoft Edge', 'Chromium'].map(n => `/Applications/${n}.app/Contents/MacOS/${n}`)
  : (env.PATH || '').split(':').flatMap(d => ['google-chrome-stable', 'google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge'].map(n => path.join(d, n)));

// 'closed' once the person has closed the window, 'none' when there is no browser that can show one.
export function openWindow(url, profile) {
  if (env.THEATER_WINDOW === '0') return Promise.resolve('none');
  const browser = places.find(p => fs.existsSync(p)); if (!browser) return Promise.resolve('none');
  return new Promise(ok => {
    const t = Date.now(), c = spawn(browser, [`--app=${url}`, `--user-data-dir=${profile}`, '--window-size=1280,820', '--no-first-run', '--no-default-browser-check'], { stdio: 'ignore' });
    c.on('error', () => ok('none')); c.on('exit', () => ok(Date.now() - t < 3000 ? 'none' : 'closed'));
  });
}
