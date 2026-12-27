// What the owner can change, kept outside the program folder so updates never touch it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const NAME = 'Quest 3D Theater', home = os.homedir();
export const HOME = process.env.THEATER_HOME || (process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), NAME)
  : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support', NAME) : path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'quest-3d-theater'));
export const LOOKS = ['ciru', 'plain'], SEATS = 4;
const file = path.join(HOME, 'settings.json');

// One name per seat; an empty name means the seat is not offered. Two people never share a name.
export function people(list) {
  const out = Array.from({ length: SEATS }, (_, i) => String(list?.[i] ?? '').replace(/[\p{C}]/gu, '').trim().slice(0, 16).trim());
  if (!out.some(Boolean)) out[0] = 'Viewer 1';
  out.forEach((n, i) => { if (n) for (let k = 2; out.indexOf(out[i]) < i; k++) out[i] = `${n.slice(0, 14)} ${k}`; });
  return out;
}
const clean = s => ({
  look: LOOKS.includes(s.look) ? s.look : 'ciru', people: people(s.people ?? ['Viewer 1', 'Viewer 2']),
  folder: typeof s.folder === 'string' && path.isAbsolute(s.folder) ? s.folder : path.join(home, 'Videos', 'Theater'),
  port: Number.isInteger(s.port) && s.port > 0 && s.port < 65536 ? s.port : 80,
});
export function load() {
  fs.mkdirSync(HOME, { recursive: true });
  let s = {}; try { s = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch {}
  return clean(s);
}
export function save(s) { const c = clean(s); fs.writeFileSync(file + '.new', JSON.stringify(c, null, 2) + '\n'); fs.renameSync(file + '.new', file); return c; }
