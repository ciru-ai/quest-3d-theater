// The window on the computer: a live look into the theater from the booth at the back, with the controls around it.
import * as THREE from 'three';
import { SETUP, COLORS, buildRoom, buildPerson, EYE, SEAT_X, SCREEN_Z, SCREEN_BOTTOM } from '/look.js';
import { clock } from '/panel.js';
import { lengthOf, buildPeek } from '/shelf.js';

const $ = s => document.querySelector(s), KEY = new URLSearchParams(location.search).get('k'), host = window.chrome?.webview;
const text = (el, t) => { if (typeof el === 'string') el = $(el); if (el.textContent !== t) el.textContent = t; };
const list = a => a.length < 2 ? a[0] || '' : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);
const size = b => b >= 1e12 ? (b / 1e12).toFixed(1) + ' TB' : b >= 1e10 ? Math.round(b / 1e9) + ' GB' : b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.round(b / 1e6) + ' MB';
const about = s => s > 5400 ? `about ${(s / 3600).toFixed(1).replace('.0', '')} hours` : s > 90 ? `about ${Math.round(s / 60)} minutes` : s > 50 ? 'about a minute' : 'less than a minute';
const CODEC = { h264: 'H.264', hevc: 'H.265', av1: 'AV1', vp9: 'VP9' }, KIND = { '2d': 'Flat picture', sbs: '3D, side by side', ou: '3D, over-under' };
const kindOf = l => l === '2d' ? '2d' : l?.endsWith('sbs') ? 'sbs' : 'ou';
let S = null, show = { movie: null, want: false, running: false, pos: 0, at: 0, waiting: [] }, ws = null, dragging = null, lastWord = performance.now();
const send = m => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); };
const cmd = o => send({ t: 'cmd', ...o });
const now = () => Math.min(show.movie?.duration || 0, show.pos + (show.running ? Math.max(0, Date.now() - show.at) / 1000 : 0));

// ---- Talking to the theater -------------------------------------------------
function connect() {
  ws = new WebSocket(`ws://${location.host}/desk/socket?k=${KEY}`);
  ws.onclose = () => { setTimeout(connect, 1000); if (performance.now() - lastWord > 4000) $('#gone').hidden = false; };
  ws.onmessage = e => {
    const m = JSON.parse(e.data); lastWord = performance.now(); $('#gone').hidden = true;
    if (m.t === 'desk') { S = m; draw(); } else if (m.t === 'state') { show = m; wake(); deck(); }
    else if (m.t === 'roster') roster(m.people); else if (m.t === 'p') { const b = people.get(m.id); if (b) Object.assign(b.goal, { h: m.h, l: m.l, r: m.r }); }
    else if (m.t === 'setup') { if (m.setup.look !== SETUP.look) location.reload(); }
    else if (m.t === 'said') said(m);
  };
}

// ---- The room ---------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas: $('#room'), antialias: true }), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(46, 1, 0.05, 90);
renderer.setClearColor(0x000000, 1);
const room = buildRoom({ booth: true }); scene.add(room.group);
const picture = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false }), screen = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), picture); scene.add(screen);
const people = new Map(); let bright = 0, shown = '', wanted = 0, asking = false, frameAt = -99, glow = null, glowFor = '', rgb = [0, 0, 0];
function roster(all) {
  const live = new Map(all.filter(p => p.seated).map(p => [p.id, p])); wake();
  for (const [id, b] of people) if (!live.has(id)) { scene.remove(b.group); people.delete(id); }
  for (const p of live.values()) if (!people.has(p.id)) { const b = buildPerson(COLORS[p.who] ?? 0xffffff, ''); b.group.children.filter(c => c.isSprite).forEach(c => b.group.remove(c)); scene.add(b.group); people.set(p.id, b); }
}
// What is on the theater's screen: the film's own picture at this moment, or its poster before it starts.
function setPicture(url, key) {
  asking = true;
  const img = new Image(); img.onerror = () => { asking = false; };
  img.onload = () => { asking = false; shown = key; const t = new THREE.Texture(img); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; picture.map?.dispose(); picture.map = t; picture.needsUpdate = true; wake(); };
  img.src = url;
}
function choosePicture(t) {
  const m = show.movie; if (asking || t - wanted < 1000) return; wanted = t;
  if (!m) { if (picture.map) { picture.map.dispose(); picture.map = null; picture.needsUpdate = true; shown = ''; } return; }
  const at = now(), poster = !show.running && at < 2;
  if (poster || !shown.includes(m.id)) { const k = 'still' + m.id + m.look; if (shown !== k && m.look) setPicture(`/still/${m.id}?v=${m.look}`, k); if (poster || m.look) return; }
  if (shown.startsWith('film' + m.id + m.layout) && Math.abs(at - frameAt) < (show.running ? 6 : 0.4)) return;
  frameAt = at; setPicture(`/desk/frame/${m.id}/${at.toFixed(2)}?k=${KEY}`, 'film' + m.id + m.layout);
}
function lights() {
  const m = show.movie, key = m && m.sheets ? `${m.id}?v=${m.look}` : '';
  if (key !== glowFor) { glowFor = key; glow = null; if (key) fetch('/glow/' + key).then(r => r.ok ? r.arrayBuffer() : null).then(b => { if (b && glowFor === key) glow = new Uint8Array(b); }).catch(() => {}); }
  if (glow && (show.running || now() > 2)) { const i = Math.min(glow.length / 3 - 1, Math.floor(now() * 4)) * 3; for (let k = 0; k < 3; k++) rgb[k] = glow[i + k] || 0; } else rgb.fill(0);
}
const v = new THREE.Vector3(), place = (x, y, z) => { v.set(x, y, z).project(camera); return [(v.x + 1) / 2 * W, (1 - v.y) / 2 * H]; };
let W = 1, H = 1, screenH = 0, screenY = 0;
function resize() {
  const b = $('#booth'); W = b.clientWidth; H = b.clientHeight; renderer.setPixelRatio(Math.min(1.5, devicePixelRatio)); renderer.setSize(W, H, false);
  // The camera looks straight ahead and the picture is shifted instead, so the screen stays a true rectangle. The zoom is whatever
  // fits the screen, the four seats and their names between the top bar and the controls, in any size of window.
  const eye = 2.6, back = 4.7, top = 58, foot = 176, screenTop = (5.02 - eye) / (back - SCREEN_Z), names = (eye - 0.55) / (back - 0.52);
  const zoom = Math.max(60, Math.min((H - top - foot) / (screenTop + names), (W / 2 - 8) / 0.53)), spare = Math.max(0, H - top - foot - zoom * (screenTop + names)) / 2;
  camera.aspect = W / H; camera.fov = 2 * Math.atan(H / 2 / zoom) * 180 / Math.PI; camera.position.set(0, eye, back); camera.rotation.set(0, 0, 0);
  camera.setViewOffset(W, H, 0, H / 2 + zoom * names - (H - foot - spare), W, H); camera.updateMatrixWorld(); layout(); wake();
}
function layout() {
  const a = show.movie?.aspect || 16 / 9, w = 12, h = w / a, y = SCREEN_BOTTOM + h / 2 + Math.max(0, (5.9 - h) / 2); screenH = h; screenY = y; screen.scale.set(w, h, 1); screen.position.set(0, y, SCREEN_Z);
  const [l, t] = place(-w / 2, y + h / 2, SCREEN_Z), [r, b] = place(w / 2, y - h / 2, SCREEN_Z); Object.assign($('#invite').style, { left: l + 'px', top: t + 'px', width: r - l + 'px', height: b - t + 'px' });
  const gap = place(SEAT_X[1], 0.8, 0.5)[0] - place(SEAT_X[0], 0.8, 0.5)[0];
  for (const s of seats) { const [x, y] = place(SEAT_X[s.i], 0.55, 0.52); Object.assign(s.el.style, { left: x + 'px', top: y + 'px' }); s.el.style.setProperty('--w', gap * 0.92 + 'px'); }
}
// Drawn smoothly while something is going on or being looked at, and hardly at all otherwise.
let awake = 0, drawn = 0; const wake = () => { awake = performance.now() + 4000; };
for (const e of ['pointermove', 'keydown', 'focus']) addEventListener(e, wake);
function frame(t) {
  requestAnimationFrame(frame);
  const every = t < awake || people.size ? 33 : 500; if (t - drawn < every - 4) return;
  const dt = Math.min(0.1, (t - drawn) / 1000); drawn = t; choosePicture(t); lights();
  const goal = !picture.map ? 0.001 : $('#invite').hidden ? 1 : 0.3; bright += (goal - bright) * Math.min(1, dt * 4); picture.color.setScalar(bright);
  room.update(dt, show.want ? 0 : 0.85, rgb, 0, 1); for (const p of people.values()) p.update(dt, !show.want);
  renderer.render(scene, camera); if (dragging == null) transport(); if (looking != null) look(looking);
}

// ---- Seats: the names are typed right onto them -----------------------------
const seats = [...SEAT_X.keys()].sort((a, b) => SEAT_X[a] - SEAT_X[b]).map(i => {
  const el = document.createElement('div'), box = document.createElement('input'), sub = document.createElement('small'); el.append(box, sub); $('#names').append(el);
  Object.assign(box, { maxLength: 16, value: SETUP.people[i], placeholder: 'Add a name', spellcheck: false, autocomplete: 'off' }); box.setAttribute('aria-label', `Name on seat ${i + 1}`); el.style.setProperty('--seat', '#' + COLORS[i].toString(16).padStart(6, '0'));
  const keep = () => { const was = S?.setup.people[i] ?? SETUP.people[i]; if (box.value.trim() === was) box.value = was; else send({ t: 'name', seat: i, name: box.value }); };
  box.onblur = keep; box.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') box.blur(); if (e.key === 'Escape') { box.value = S?.setup.people[i] ?? ''; box.blur(); } };
  return { i, el, box, sub, drops: [] };
});
function seating() {
  for (const s of seats) {
    if (document.activeElement !== s.box && s.box.value !== S.setup.people[s.i]) s.box.value = S.setup.people[s.i];
    const c = S.viewers.find(c => c.seated && c.seat === s.i), st = c?.stats; let say = '', bad = false;
    if (c) {
      s.drops.push([Date.now(), st?.dropped || 0, st?.frames || 0]); while (s.drops.length > 2 && Date.now() - s.drops[0][0] > 15000) s.drops.shift();
      const lost = (st?.dropped || 0) - s.drops[0][1], seen = (st?.frames || 0) - s.drops[0][2];
      // The browser keeps only a few seconds in reserve even on a fast connection, so what counts is how often the film really ran dry.
      if (st?.stalls > 1 && show.want) { say = 'Wi-Fi is too slow'; bad = true; } else if (!c.ready) say = 'Loading the film'; else if (!show.want) say = 'Ready'; else if (seen > 100 && lost / seen > 0.02) { say = 'Dropping pictures'; bad = true; }
      else say = 'Watching';
      if (c.who !== s.i) say = `${c.name}: ${say.toLowerCase()}`;
    } else { s.drops = []; }
    text(s.sub, say); s.el.className = (c ? 'in ' : '') + (bad ? 'bad' : '');
  }
}

// ---- What is on ---------------------------------------------------------------
const peek = buildPeek(), peekView = peek.mesh.material.map.image; peekView.id = 'peek'; peekView.hidden = true; $('#peek').replaceWith(peekView);
function transport() {
  const m = show.movie, d = m?.duration || 0, t = dragging ?? now(), f = d ? t / d : 0; $('#seek').style.setProperty('--at', f * 100 + '%'); if (dragging == null) $('#seek').value = f * 1000;
  const c = m ? clock(t) : ''; if ($('#clock').dataset.c !== c + show.running + S?.rate) {
    $('#clock').dataset.c = c + show.running + S?.rate; const b = document.createElement('b'), s = document.createElement('small'); b.textContent = c;
    s.textContent = show.running ? `Ends at ${new Date(Date.now() + (d - t) * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${S?.rate >= 1 ? `, sending ${Math.round(S.rate)} Mbps` : ''}` : S?.rate >= 1 ? `Sending ${Math.round(S.rate)} Mbps` : ''; $('#clock').replaceChildren(...(m ? [b, ` of ${clock(d)}`, s] : []));
  }
}
let shape = '';
function deck() {
  const m = show.movie, film = S?.films.find(f => f.id === m?.id); text('#title', m ? m.title : S && !S.done ? 'Opening the theater' : S?.films.length || S?.coming.length ? 'Getting the first film ready' : 'No films yet');
  $('#play').disabled = $('#seek').disabled = !m; $('#play').classList.toggle('on', show.want); $('#play').setAttribute('aria-label', show.want ? 'Pause' : 'Play');
  text('#facts', !m ? '' : show.waiting?.length ? `Waiting for ${list(show.waiting)}` : [m.year, film?.w && `${film.w} × ${film.h}`, CODEC[film?.codec], film?.mbps && `${film.mbps >= 10 ? Math.round(film.mbps) : film.mbps} Mbps`, film?.was && 'made from HDR'].filter(Boolean).join(', '));
  $('#kind').hidden = !m; if (m) text('#kind', KIND[kindOf(m.layout)]);
  const k = (m?.aspect || 0) + ''; if (k !== shape) { shape = k; layout(); }
}
$('#play').onclick = () => cmd({ cmd: 'toggle' });
$('#kind').onclick = () => cmd({ cmd: 'kind', kind: { '2d': 'sbs', sbs: 'ou', ou: '2d' }[kindOf(show.movie.layout)] });
$('#seek').oninput = () => { dragging = $('#seek').value / 1000 * show.movie.duration; transport(); look($('#seek').value / 1000); };
$('#seek').onchange = () => { cmd({ cmd: 'seek', pos: $('#seek').value / 1000 * show.movie.duration }); show.pos = dragging; show.running = false; dragging = null; $('#seek').blur(); wake(); };
let looking = null;
const look = f => { looking = f; const m = show.movie; peekView.hidden = !m; if (!m) return; wake(); const b = $('#seek').getBoundingClientRect(), d = $('#deck').getBoundingClientRect(); peek.draw(m, f * m.duration); peekView.style.left = Math.max(100, Math.min(d.width - 100, b.left - d.left + 7 + f * (b.width - 14))) + 'px'; };
$('#seek').onpointermove = e => { const b = $('#seek').getBoundingClientRect(); look(Math.max(0, Math.min(1, (e.clientX - b.left - 7) / (b.width - 14)))); };
$('#seek').onpointerleave = $('#seek').onblur = () => { looking = null; peekView.hidden = true; };
document.onkeydown = e => {
  if (e.target.matches('input[type=text],input:not([type])') || $('#ask').open || !show.movie || e.ctrlKey || e.altKey || e.metaKey) return;
  const by = { ArrowLeft: -10, ArrowRight: 30 }[e.key]; if (by) { e.preventDefault(); cmd({ cmd: 'skip', by }); }
  if (e.key === ' ' && !e.target.closest('button')) { e.preventDefault(); cmd({ cmd: 'toggle' }); }
};

// ---- The films in the folder --------------------------------------------------
const rows = new Map(), button = (t, f) => { const b = document.createElement('button'); b.className = 'word'; b.textContent = t; b.onclick = f; return b; };
function films() {
  const ul = $('#list'), waiting = S.films.filter(f => f.state === 'waiting'), all = [...S.coming.map((c, i) => ({ id: 'c' + i, ...c, coming: true })), ...S.films], live = new Set(all.map(f => f.id));
  for (const [id, r] of rows) if (!live.has(id)) { r.li.remove(); rows.delete(id); }
  all.forEach((f, i) => {
    let r = rows.get(f.id);
    if (!r) {
      const li = document.createElement('li'), b = document.createElement('button'), more = document.createElement('div'); b.className = 'film'; b.innerHTML = '<i><u></u></i><span><b></b><small></small></span>'; more.className = 'more'; li.append(b, more);
      r = { li, b, more, key: '' }; rows.set(f.id, r); b.onclick = () => { if (r.f.coming || ['failed', 'preparing'].includes(r.f.state)) return; cmd({ cmd: 'load', id: r.f.id }); };
    }
    r.f = f; const on = f.id === show.movie?.id, left = f.original, key = JSON.stringify([f.title, f.state, f.note, f.look, on, f.size, f.pct, f.pos, f.seeking, left, waiting.length, f.layout, f.duration]);
    if (ul.children[i] !== r.li) ul.insertBefore(r.li, ul.children[i] || null);
    if (key === r.key) return; r.key = key;
    r.li.className = (f.coming || f.state !== 'ready' ? 'off ' : '') + (f.state === 'failed' ? 'bad' : ''); r.b.setAttribute('aria-pressed', on); r.b.setAttribute('aria-disabled', !!f.coming || ['failed', 'preparing'].includes(f.state)); r.b.title = f.title;
    r.b.querySelector('i').style.backgroundImage = f.look ? `url("/still/${f.id}?v=${f.look}")` : ''; r.b.querySelector('u').style.width = f.state === 'ready' && f.pos > 5 && f.pos < f.duration * 0.97 ? f.pos / f.duration * 100 + '%' : 0;
    text(r.b.querySelector('b'), f.title);
    text(r.b.querySelector('small'), f.coming ? `Still being copied, ${size(f.size)} so far` : f.state === 'failed' ? f.note : f.state === 'preparing' ? `Getting ready, ${f.pct}%` : f.state === 'waiting' ? `Waiting its turn, ${size(f.size)}` : `${on ? 'On the screen, ' : ''}${f.layout === '2d' ? on ? 'flat' : 'Flat' : '3D'}, ${lengthOf(f.duration)}${on ? '' : `, ${size(f.size)}`}`);
    r.more.replaceChildren(...(f.state === 'failed' ? [button('Try again', () => send({ t: 'retry', id: f.id }))] : f.state === 'waiting' && waiting.length > 1 && waiting.some(w => w.id !== f.id) ? [button('Do this one first', () => send({ t: 'first', id: f.id }))]
      : left ? [left.folder ? 'The original disc folder is still here' : `Original still here, ${size(left.size)}`, ...(left.folder ? [] : [button('Delete it', () => dropOriginal(r.f))])] : f.seeking ? ['Making its seek pictures'] : []));
  });
  let none = ul.querySelector('.none'); if (!all.length && S.done && !none) { none = document.createElement('li'); none.className = 'none'; ul.append(none); } else if (all.length) none?.remove();
  if (none) text(none, 'Put a film in the folder and it shows up here by itself. MP4, MKV and most other video files work, and so do 3D Blu-ray images that are not encrypted.');
  text('#space', S.disk ? `${size(S.disk.free)} free` : ''); $('#space').title = S.disk ? 'Free space on the drive that holds the films' : '';
  text('#folder', S.lost ? `The folder cannot be opened: ${S.folder}` : `\u200e${S.folder}\u200e`); $('#folder').title = S.folder; $('#folder').className = S.lost ? 'wrong' : '';
}
$('#openfolder').onclick = () => send({ t: 'open' });
$('#changefolder').onclick = async () => { if (host) return host.postMessage('folder'); const to = await ask({ title: 'Use another folder', say: 'The films in it are listed here, and converted films are saved there too.', yes: 'Use this folder', value: S.folder }); if (to) send({ t: 'folder', folder: to }); };
// Can the headsets get through Windows Firewall? Asked until the first one has.
let walled = false; const probe = () => { if (host && !S?.everConnected) host.postMessage('reachable'); }; setInterval(probe, 4000); probe();
$('#letin').onclick = () => host.postMessage('let in');
host?.addEventListener('message', e => { if (typeof e.data !== 'string') return; if (e.data.startsWith('reachable ')) { walled = e.data === 'reachable no'; if (S) draw(); } if (e.data.startsWith('folder ')) send({ t: 'folder', folder: e.data.slice(7) }); });
async function dropOriginal(f) { if (await ask({ title: 'Delete the original?', say: `${f.original.name} (${size(f.original.size)}) is deleted for good. The converted film stays in the folder and plays exactly as it does now, with stereo sound. Keep the original if you also want to play it somewhere else, such as on a TV.`, yes: 'Delete the original' })) send({ t: 'drop', id: f.id }); }

// ---- What is being converted ------------------------------------------------
let labFor = '', madeFor = -1;
function lab() {
  const f = S.films.find(f => f.state === 'preparing'), j = f?.job, strip = $('#strip'), get = S.fetching; const was = $('#lab').hidden; $('#lab').hidden = !f && !get && !S.trouble; if (was !== $('#lab').hidden) requestAnimationFrame(resize);
  strip.hidden = !!S.trouble; strip.classList.toggle('plainbar', !!get); document.title = f ? `${f.pct}% ${f.title}` : 'Quest 3D Theater';
  if (S.trouble) { text('#labtitle', S.trouble); text('#labsay', ''); text('#pct', ''); if (!$('#labnext button')) $('#labnext').replaceChildren(button('Try again', () => send({ t: 'tools' }))); return; }
  if (get) { const p = get.got / get.total; text('#labtitle', get.unpacking ? 'Unpacking the video converter' : 'Fetching the video converter'); text('#labsay', `This happens once. ${Math.round(get.got / 1e6)} of ${Math.round(get.total / 1e6)} MB of ffmpeg, a free program that makes films playable in the headsets.`); text('#pct', Math.floor(p * 100) + '%'); strip.style.setProperty('--f', p); text('#labnext', ''); return; }
  if (!f) return;
  const p = j && f.duration ? Math.min(1, j.out / f.duration) : 0; text('#labtitle', `Getting ${f.title} ready`); text('#pct', `${f.pct}%`); strip.style.setProperty('--at', p * 100 + '%'); strip.setAttribute('aria-valuenow', f.pct);
  text('#labsay', !j ? 'Looking at the file' : [j.eyes ? 'Both eyes from the 3D Blu-ray' : f.hdr ? 'HDR, matched to the headset’s screen' : j.with === 'copy' ? 'The picture stays exactly as it is' : 'Made playable in the headset', j.with === 'copy' ? '' : j.with === 'libx264' ? 'on the processor' : 'on the graphics card'].filter(Boolean).join(', ') + '. ' + [j.left != null && j.out > 0 && `${about(j.left)} left`.replace(/^./, c => c.toUpperCase()), j.speed && `${j.speed >= 10 ? Math.round(j.speed) : j.speed.toFixed(1)}× film speed`, j.bytes > 1e6 && `${size(j.bytes)} so far`].filter(Boolean).join(', ') + (j.speed ? '.' : ''));
  if (labFor !== f.id + j?.with) { labFor = f.id + j?.with; madeFor = 0; strip.replaceChildren(...Array.from({ length: 16 }, () => document.createElement('i'))); }
  for (; j && madeFor < j.strip; madeFor++) strip.children[madeFor].style.backgroundImage = `url("/desk/strip/${f.id}/${madeFor}?${labFor}")`;
  const next = S.films.filter(w => w.state === 'waiting').map(w => w.title); text('#labnext', next.length ? `Then ${next.length > 3 ? `${next.slice(0, 3).join(', ')} and ${next.length - 3} more` : list(next)}` : '');
}

// ---- All of it --------------------------------------------------------------
function draw() {
  const inRoom = S.viewers.some(c => c.seated), waiting = S.viewers.filter(c => !c.seated).length, at = S.addresses[0] ? S.addresses[0] + (S.port === 80 ? '' : ':' + S.port) : '';
  const invite = S.done && !inRoom && !show.want; if ($('#invite').hidden === invite) wake(); $('#invite').hidden = !invite; $('#door').hidden = invite || !at; text('#address', at); text('#bigaddress', at || 'No network found');
  text('#first', waiting ? (waiting > 1 ? `${waiting} headsets are here, picking their seats.` : 'A headset is here, picking its seat.') : S.everConnected ? '' : (host ? 'The first time, Windows asks whether to allow access: choose Allow. Then the headset' : 'The first time, the headset') + ' warns that the page is not private, because this computer made its own certificate. Choose Advanced, then Proceed.');
  $('#walled').hidden = !walled || S.everConnected; $('#first').hidden = !$('#walled').hidden;
  document.querySelectorAll('#looks button').forEach(b => { const on = b.dataset.lookIs === S.setup.look; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; });
  seating(); deck(); films(); lab();
}
document.querySelectorAll('#looks button').forEach(b => { b.onclick = () => send({ t: 'look', look: b.dataset.lookIs }); b.onkeydown = e => { if (/^Arrow/.test(e.key)) { e.stopPropagation(); e.preventDefault(); const o = b.nextElementSibling || b.previousElementSibling; o.focus(); o.click(); } }; });
function ask({ title, say, yes, value }) {
  const d = $('#ask'), box = d.querySelector('input'); d.querySelector('h2').textContent = title; d.querySelector('p').textContent = say; d.querySelector('.main').textContent = yes; d.querySelector('.wrong').textContent = ''; d.querySelector('label').hidden = value == null; box.value = value || ''; d.returnValue = ''; d.showModal(); if (value != null) box.select();
  // Enter confirms a typed path, but a deletion always takes a click on the button that says so.
  d.querySelector('form').onsubmit = e => { if (value == null && e.submitter?.value === 'yes' && document.activeElement !== e.submitter) e.preventDefault(); };
  return new Promise(ok => { d.onclose = () => ok(d.returnValue === 'yes' ? value != null ? box.value : true : null); });
}
async function said(m) { if (!m.text) return; await ask({ title: m.about === 'folder' ? 'That folder did not work' : 'Not deleted', say: m.text, yes: 'All right' }); }
new ResizeObserver(resize).observe($('#booth')); resize(); connect(); requestAnimationFrame(frame);
window.booth = { camera, people, room, get S() { return S; }, get show() { return show; } };
