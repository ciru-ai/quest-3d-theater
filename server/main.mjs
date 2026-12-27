// Quest 3D Theater: serves the films, keeps every headset on the same frame, and feeds the window on this computer.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Library } from './library.mjs';
import * as settings from './settings.mjs';
import { certificate } from './cert.mjs';
import { findTools } from './tools.mjs';
import { addresses } from './network.mjs';
import { openWindow } from './window.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), { HOME } = settings, WIN = process.platform === 'win32';
const HOSTED = process.env.THEATER_HOSTED === '1';   // started by Theater.exe, which owns the window and reads our output
let set = settings.load(), lib = null, tools = null, port = 0, sent = 0;
const clients = new Map(), desks = new Set();
const tell = line => { if (HOSTED) process.stdout.write(line + '\n'); };

const logFile = path.join(HOME, 'theater.log');
try { if (fs.statSync(logFile).size > 2e6) fs.renameSync(logFile, logFile + '.old'); } catch {}
const logStream = fs.createWriteStream(logFile, { flags: 'a' });
const log = (...a) => {
  const line = `${new Date().toISOString()} ${a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')}`;
  logStream.write(line + '\n'); if (!HOSTED) console.log(line);
};
process.on('uncaughtException', e => log('error', e.stack || String(e)));   // never end the film over one bad request

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const THREE = path.join(ROOT, 'node_modules', 'three'), VENDOR = { 'three.module.js': 'build/three.module.js', 'three.core.js': 'build/three.core.js', 'jsm/geometries/RoundedBoxGeometry.js': 'examples/jsm/geometries/RoundedBoxGeometry.js' };

const inside = (dir, rel) => { const f = path.resolve(dir, '.' + path.sep + rel); return f.startsWith(path.resolve(dir) + path.sep) ? f : null; };
const setup = () => ({ look: set.look, people: set.people });
// A page is sent with the look and the names already in it, so nothing flickers while it opens.
function sendPage(res, file) {
  const s = JSON.stringify(setup()).replace(/</g, '\\u003c');
  res.writeHead(200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-store' }).end(fs.readFileSync(file, 'utf8').replace('<html lang="en">', `<html lang="en" data-look="${set.look}">`).replace('/*setup*/', () => `window.SETUP=${s};`));
}
function sendFile(req, res, file, cache, type) {
  if (!file) { res.writeHead(404).end('Not found'); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404).end('Not found'); return; }
    const head = { 'Content-Type': type || TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Accept-Ranges': 'bytes', 'Cache-Control': cache ? 'private, max-age=3600' : 'no-store' };
    if (!st.size) { res.writeHead(200, { ...head, 'Content-Length': 0 }).end(); return; }
    let start = 0, end = st.size - 1, code = 200;
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), end); }
      else start = Math.max(0, st.size - Number(m[2]));
      if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }).end(); return; }
      code = 206;
      head['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
    }
    head['Content-Length'] = end - start + 1;
    res.writeHead(code, head);
    if (req.method === 'HEAD') { res.end(); return; }
    const rs = fs.createReadStream(file, { start, end, highWaterMark: 1 << 20 });
    if (type === 'video/mp4') rs.on('data', b => { sent += b.length; });
    rs.on('error', () => res.destroy());
    res.on('close', () => rs.destroy());
    rs.pipe(res);
  });
}

// Everything the headsets can ask for. Nothing here changes a file or a setting.
function handle(req, res) {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
  let m;
  if (p === '/') sendPage(res, path.join(ROOT, 'public', 'index.html'));
  else if ((m = /^\/video\/([0-9a-f]{16})$/.exec(p))) sendFile(req, res, lib?.file(m[1]), true, 'video/mp4');
  else if ((m = /^\/still\/([0-9a-f]{16})$/.exec(p))) sendFile(req, res, lib?.picture(m[1], 'still'), true, 'image/jpeg');
  else if ((m = /^\/glow\/([0-9a-f]{16})$/.exec(p))) sendFile(req, res, lib?.picture(m[1], 'glow'), true);
  else if ((m = /^\/sheet\/([0-9a-f]{16})\/(\d+)$/.exec(p))) sendFile(req, res, lib?.picture(m[1], m[2] + '.jpg'), true, 'image/jpeg');
  else if (p.startsWith('/vendor/')) sendFile(req, res, VENDOR[p.slice(8)] && path.join(THREE, VENDOR[p.slice(8)]), true);
  else sendFile(req, res, inside(path.join(ROOT, 'public'), p.slice(1)), false);
}

// ---- One shared clock -------------------------------------------------------
let nextId = 1;
const show = { movie: null, want: false, running: false, pos: 0, at: 0, ver: 1 };
const LEAD = 400;          // ms between "go" and the first frame, so all headsets start together
const GIVE_UP = 15000;     // stop waiting for a headset that can't load

const duration = () => show.movie?.duration || Infinity;
const position = () => Math.min(duration(), show.pos + (show.running ? Math.max(0, Date.now() - show.at) / 1000 : 0));
const seated = () => [...clients.values()].filter(c => c.seated);
const blockers = () => seated().filter(c => !c.ready && Date.now() - c.notReadySince < GIVE_UP);

function publicState() {
  return { t: 'state', movie: show.movie, want: show.want, running: show.running, pos: show.pos, at: show.at, ver: show.ver,
    waiting: show.want && !show.running ? blockers().map(c => c.name) : [] };
}
function broadcast(msg, except) {
  const s = JSON.stringify(msg);
  for (const c of [...clients.values(), ...desks]) if (c.id !== except && c.ws.readyState === 1) c.ws.send(s);
}
const roster = () => broadcast({ t: 'roster', people: [...clients.values()].map(c => ({ id: c.id, who: c.who, name: c.name, seat: c.seat, seated: c.seated })) });

let lastSent = '';
function publish(force) {
  const st = publicState(), s = JSON.stringify(st);
  if (force || s !== lastSent) { lastSent = s; broadcast(st); }
}
function evaluate() {
  if (show.running && position() >= duration() - 0.05) { show.pos = duration(); show.running = show.want = false; }
  const wait = blockers();
  if (show.running && (!show.want || wait.length)) { show.pos = position(); show.running = false; }
  else if (show.want && !show.running && !wait.length && show.movie) { show.at = Date.now() + LEAD; show.running = true; }
  publish();
}
function jump(pos) {
  show.pos = Math.max(0, Math.min(pos, duration() - 1));
  show.running = false;
  show.ver++;
  for (const c of seated()) { c.ready = false; c.notReadySince = Date.now(); }
}
function command(m, who) {
  if (!lib) return;
  if (m.cmd === 'play' && show.movie) { if (position() >= duration() - 1) jump(0); show.want = true; }
  else if (m.cmd === 'pause') show.want = false;
  else if (m.cmd === 'toggle') return command({ cmd: show.want ? 'pause' : 'play' }, who);
  else if (m.cmd === 'seek' && Number.isFinite(m.pos)) jump(m.pos);
  else if (m.cmd === 'skip' && Number.isFinite(m.by)) jump(position() + m.by);
  else if (m.cmd === 'load') {
    if (show.movie?.id === m.id) return;
    lib.prefer(m.id);                       // not ready yet: move it to the front of the line
    if (!lib.file(m.id)) return;
    keepPlace(); open(m.id);
  } else if (m.cmd === 'kind' && show.movie) { lib.setKind(show.movie.id, m.kind); show.movie = lib.view(lib.get(show.movie.id)) || show.movie; }
  else return;
  keepPlace();
  log(who, m.cmd, m.pos ?? m.by ?? m.kind ?? show.movie?.title ?? '', 'at', position().toFixed(1));
  evaluate();
}
setInterval(evaluate, 200);
// Every video remembers where it was stopped.
const keepPlace = () => { if (lib && show.movie) lib.setPos(show.movie.id, position()); };
setInterval(keepPlace, 5000);
function open(id) { show.movie = lib.view(lib.get(id)); lib.last = id; show.want = false; jump(lib.resume(id)); lib.save(); }

// Tell every headset when the shelf changes, at most twice a second.
let shelfTimer = null;
function shelf() {
  shelfTimer ??= setTimeout(() => {
    shelfTimer = null; if (!lib) return;
    const now = show.movie && lib.get(show.movie.id);
    if (now) show.movie = lib.view(now); else if (!show.running) show.movie = null;
    if (!show.movie) { const f = lib.first(); if (f) open(f.id); }
    broadcast({ t: 'library', list: lib.list() }); evaluate(); desk();
  }, 500);
}

function attach(ws, req) {
  const c = { id: nextId++, ws, who: 0, name: 'Guest', seat: 0, seated: false, ready: false, notReadySince: Date.now(), stats: null, alive: true };
  clients.set(c.id, c); everConnected = true;
  log('connect', c.id, req.headers['user-agent'] || '');
  ws.send(JSON.stringify({ t: 'hello', id: c.id, now: Date.now(), setup: setup() }));
  ws.send(JSON.stringify({ t: 'library', list: lib?.list() || [] }));
  ws.send(JSON.stringify(publicState()));
  roster(); desk();
  ws.on('pong', () => { c.alive = true; });
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'ping') ws.send(JSON.stringify({ t: 'pong', c: m.c, s: Date.now() }));
    else if (m.t === 'p') { if (c.seated) broadcast({ t: 'p', id: c.id, h: m.h, l: m.l, r: m.r }, c.id); }
    else if (m.t === 'ready') {
      if (m.ver !== show.ver) return;
      if (c.ready && !m.ready) c.notReadySince = Date.now();
      c.ready = !!m.ready;
      evaluate();
    } else if (m.t === 'sit') {
      c.who = set.people[m.who] ? m.who : Math.max(0, set.people.findIndex(Boolean)); c.name = set.people[c.who];
      const taken = seated().filter(o => o !== c).map(o => o.seat);
      c.seat = taken.includes(c.who) ? [0, 1, 2, 3].find(s => !taken.includes(s)) ?? 0 : c.who;
      if (!c.seated) c.since = Date.now();
      c.seated = true; c.ready = false; c.notReadySince = Date.now();
      ws.send(JSON.stringify({ t: 'seat', seat: c.seat }));
      log('sit', 'seat', c.seat);
      roster(); evaluate(); desk();
    } else if (m.t === 'stand') {
      if (c.seated) { c.seated = false; show.want = false; log('stand', 'seat', c.seat); roster(); evaluate(); desk(); }
    } else if (m.t === 'cmd') command(m, `seat ${c.seat}`);
    else if (m.t === 'stats') c.stats = m.stats;
    else if (m.t === 'log') log('headset', c.id, String(typeof m.msg === 'string' ? m.msg : JSON.stringify(m.msg)).slice(0, 2000));
  });
  ws.on('error', () => {});
  ws.on('close', () => {
    clients.delete(c.id);
    log('disconnect', c.id);
    roster(); desk();
    // Someone dropped out mid-film: give them a moment to return, then pause for everyone.
    if (c.seated) setTimeout(() => { if (!seated().some(o => o.who === c.who)) { show.want = false; evaluate(); } }, 4000);
  });
}

// ---- The window on this computer --------------------------------------------
// Only reachable from this computer, and only with the key made up fresh at every start.
const KEY = crypto.randomBytes(18).toString('base64url');
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const mine = req => LOCAL.has(req.socket.remoteAddress) && /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '');
const keyed = req => { const k = Buffer.from(new URL(req.url, 'http://x').searchParams.get('k') || ''), want = Buffer.from(KEY); return k.length === want.length && crypto.timingSafeEqual(k, want); };
let fetching = null, trouble = '', where = [], everConnected = false, rate = 0, disk = null;

function deskState() {
  return { t: 'desk', setup: setup(), folder: set.folder, addresses: where, port, os: process.platform, everConnected, fetching, trouble, rate, disk, lost: !!lib?.lost, pos: position(),
    viewers: [...clients.values()].map(c => ({ id: c.id, who: c.who, seat: c.seat, name: c.name, seated: c.seated, ready: c.ready, stats: c.stats })), films: lib?.desk() || [], coming: lib?.coming || [], done: lib ? true : false };
}
let deskTimer = null;
const desk = () => { if (desks.size) deskTimer ??= setTimeout(() => { deskTimer = null; const s = JSON.stringify(deskState()); for (const d of desks) if (d.ws.readyState === 1) d.ws.send(s); }, 60); };
// What closing the window would interrupt, and whether the computer has to stay awake.
let told = '';
function status() {
  const watching = seated().map(c => c.name), job = lib && [...lib.items.values()].find(r => r.state === 'preparing');
  const list = a => a.length < 2 ? a[0] : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);
  const busy = watching.length ? `${list(watching)} ${watching.length > 1 ? 'are' : 'is'} in the theater. Closing it ends the film for everyone.`
    : job ? `${job.title} is ${job.pct}% converted. Closing now stops that, and it starts over next time.` : '';
  const s = `busy ${busy}\nawake ${watching.length || job || fetching ? 1 : 0}`;
  if (s !== told) { told = s; tell(s); }
}
let sentBefore = 0;
setInterval(() => {
  rate = rate * 0.6 + (sent - sentBefore) * 8 / 1e6 * 0.4; if (rate < 0.05) rate = 0; sentBefore = sent;
  try { const d = fs.statfsSync(set.folder); disk = { free: d.bavail * d.bsize, total: d.blocks * d.bsize }; } catch { disk = null; }
  status(); desk();
}, 1000);
const look = async () => { const a = await addresses(); if (a.join() !== where.join()) { where = a; desk(); } };
setInterval(look, 10000);

const reveal = target => { const [cmd, args] = WIN ? ['explorer.exe', fs.statSync(target).isDirectory() ? [target] : ['/select,', target]] : process.platform === 'darwin' ? ['open', ['-R', target]] : ['xdg-open', [fs.statSync(target).isDirectory() ? target : path.dirname(target)]]; spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', e => log('could not open the folder', String(e))).unref(); };
async function deskAsk(m, answer) {
  if (m.t === 'cmd') return command(m, 'desk');
  if (m.t === 'look' && settings.LOOKS.includes(m.look)) { set = settings.save({ ...set, look: m.look }); broadcast({ t: 'setup', setup: setup() }); desk(); }
  else if (m.t === 'name' && Number.isInteger(m.seat) && m.seat >= 0 && m.seat < settings.SEATS) {
    set = settings.save({ ...set, people: set.people.map((n, i) => i === m.seat ? m.name : n) });
    for (const c of clients.values()) if (c.seated) c.name = set.people[c.who] || c.name;
    broadcast({ t: 'setup', setup: setup() }); roster(); publish(true); desk();
  } else if (m.t === 'folder' && typeof m.folder === 'string') {
    const folder = m.folder.trim().replace(/^"(.*)"$/, '$1');
    if (!path.isAbsolute(folder)) return answer({ t: 'said', about: 'folder', text: 'That is not a full folder path.' });
    try { if (!fs.statSync(folder).isDirectory()) throw 0; } catch { return answer({ t: 'said', about: 'folder', text: 'There is no folder at that path.' }); }
    if (path.resolve(folder) !== path.resolve(set.folder)) { set = settings.save({ ...set, folder }); await openLibrary(); }
    answer({ t: 'said', about: 'folder', text: '' });
  } else if (m.t === 'open') { fs.mkdirSync(set.folder, { recursive: true }); reveal(m.id && lib?.file(m.id) || set.folder); }
  else if (m.t === 'retry') lib?.retry(m.id);
  else if (m.t === 'first') lib?.prefer(m.id);
  else if (m.t === 'drop') { const ok = await lib?.dropOriginal(m.id).catch(e => { log('could not delete', String(e)); return false; }); answer({ t: 'said', about: 'drop', id: m.id, text: ok ? '' : 'It could not be deleted. It may be open in another program.' }); }
  else if (m.t === 'tools') getTools();
}
function attachDesk(ws) {
  const d = { id: 'desk', ws }; desks.add(d);
  ws.send(JSON.stringify(deskState())); ws.send(JSON.stringify(publicState())); roster();
  ws.on('message', raw => { let m; try { m = JSON.parse(raw); } catch { return; } if (m) deskAsk(m, a => ws.readyState === 1 && ws.send(JSON.stringify(a))).catch(e => log('desk', String(e.stack || e))); });
  ws.on('error', () => {}); ws.on('close', () => { desks.delete(d); });
}
let framing = false;
async function handleDesk(req, res) {
  const p = new URL(req.url, 'http://x').pathname; let m;
  if (p === '/desk/') return keyed(req) ? sendPage(res, path.join(ROOT, 'desk', 'index.html')) : res.writeHead(403).end();
  // The picture that is on the theater's screen right now, one at a time so it never gets in the film's way.
  if ((m = /^\/desk\/frame\/([0-9a-f]{16})\/([\d.]+)$/.exec(p))) {
    const r = lib?.get(m[1]); if (framing || r?.state !== 'ready' || !keyed(req)) return res.writeHead(framing ? 503 : 404).end();
    framing = true;
    try { const b = await lib.frame(r, Math.min(Number(m[2]), r.duration - 0.5), 960); res.writeHead(b.length ? 200 : 404, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' }).end(b); } catch { res.writeHead(404).end(); } finally { framing = false; }
    return;
  }
  if ((m = /^\/desk\/strip\/([0-9a-f]{16})\/(\d+)$/.exec(p))) { const b = lib?.pictures?.id === m[1] && lib.pictures.get(Number(m[2])); return b ? res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' }).end(b) : res.writeHead(404).end(); }
  if (p.startsWith('/desk/')) return sendFile(req, res, inside(path.join(ROOT, 'desk'), p.slice(6)), false);
  handle(req, res);
}

// ---- Starting up ------------------------------------------------------------
async function openLibrary() {
  const old = lib; lib = null; show.movie = null; show.want = show.running = false; if (old) { log('changing folder'); await old.stop(); }
  try { fs.mkdirSync(set.folder, { recursive: true }); } catch (e) { log('cannot make the video folder', String(e)); }
  const cache = path.join(HOME, 'cache', crypto.createHash('sha1').update(path.resolve(set.folder)).digest('hex').slice(0, 10));
  lib = new Library({ dir: set.folder, cache, ...tools, disc3d: WIN ? path.join(ROOT, 'bin', 'disc3d.exe') : 'disc3d', log, changed: () => shelf() });
  lib.start(); shelf(); evaluate();
}
let getting = false;
async function getTools() {
  if (getting || lib) return; getting = true; trouble = '';
  try { tools = await findTools(f => { fetching = f; desk(); }, log); fetching = null; await openLibrary(); }
  catch (e) { fetching = null; trouble = e.plain || 'The video converter could not be set up.'; log('tools', String(e.stack || e)); }
  getting = false; desk();
}

// One port for the headsets' plain http (sent on to https), https, and this computer's own window.
where = await addresses();
const secure = https.createServer(certificate(HOME, [...where, os.hostname()].filter(h => /^[\w.-]+$/.test(h))), handle);
secure.requestTimeout = 0;   // a long film takes a while to arrive
const plain = http.createServer((req, res) => {
  if (mine(req)) return void handleDesk(req, res).catch(e => { log('desk', String(e.stack || e)); if (!res.headersSent) res.writeHead(500); res.end(); });
  const host = (req.headers.host || '').replace(/:\d+$/, '');
  if (!/^[\w.-]+$/.test(host)) { res.writeHead(400).end(); return; }
  res.writeHead(302, { Location: `https://${host}:${port}/` }).end();
});
const wss = new WebSocketServer({ server: secure, path: '/sync', maxPayload: 65536 });
// Only our own page may join, not some other website open in a browser on the same network.
wss.on('connection', (ws, req) => { let o = ''; try { o = new URL(req.headers.origin).host; } catch {} if (o !== req.headers.host) return ws.close(); attach(ws, req); }); wss.on('error', () => {});
const deskWs = new WebSocketServer({ noServer: true, maxPayload: 65536 });
plain.on('upgrade', (req, sock, head) => { if (new URL(req.url, 'http://x').pathname !== '/desk/socket' || !mine(req) || !keyed(req)) return sock.destroy(); deskWs.handleUpgrade(req, sock, head, attachDesk); });
setInterval(() => { for (const c of clients.values()) { if (!c.alive) { c.ws.terminate(); continue; } c.alive = false; c.ws.ping(); } }, 5000);

const front = net.createServer(sock => {
  sock.setNoDelay(true);
  sock.on('error', () => {});
  sock.once('data', first => {
    sock.pause();
    sock.unshift(first);
    (first[0] === 0x16 ? secure : plain).emit('connection', sock);
    process.nextTick(() => sock.resume());
  });
});
// Port 80 keeps the address short. When something else has it, the next free one is used.
const tries = [...new Set([set.port, 80, 8080, 8090, 0])];
const listen = () => new Promise(ok => { const next = () => { const p = tries.shift(); front.once('error', e => { log(`port ${p}`, e.code || String(e)); tries.length ? next() : process.exit(1); }); front.listen(p, '0.0.0.0', () => { front.removeAllListeners('error'); front.on('error', e => log('server', String(e))); port = front.address().port; ok(); }); }; next(); });
await listen();
// Written the way browsers write it (no ":80"), because the window compares it with where it is being sent.
const url = new URL(`http://127.0.0.1:${port}/desk/?k=${KEY}`).href;
log(`theater open on port ${port}`);
getTools();

let closing = false;
async function quit() {
  if (closing) return; closing = true; keepPlace(); broadcast({ t: 'bye' }); log('closing');
  if (lib) await lib.stop(); for (const c of [...clients.values(), ...desks]) c.ws.close(); logStream.end(() => process.exit(0)); setTimeout(() => process.exit(0), 1000);
}
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, quit);
if (HOSTED) { tell(`open ${url}`); process.stdin.on('end', quit).on('error', quit).resume(); }
else openWindow(url, path.join(HOME, 'window')).then(how => how === 'closed' ? quit() : log(`Open this on the computer to see the theater's window: ${url}`));
