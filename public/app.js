import * as THREE from 'three';
import { Sync } from './sync.js';
import { SETUP, UI, COLORS, buildRoom, buildPerson, EYE, SEAT_X, SCREEN_Z, SCREEN_BOTTOM } from './look.js';
import { buildPanel, clock } from './panel.js';
import { buildShelf, buildPeek, about, lengthOf } from './shelf.js';

const $ = s => document.querySelector(s), video = $('#film'), store = localStorage;
let me = null, seat = 0, roster = [], closed = false, stale = false, videos = [], glow = null, glowFor = '', filmFor = '', inRoom = false, session = null;
// Theater on, dim, or screen only. Each person chooses for their own headset.
const PRESENCE = { on: 1, dim: 0.3, off: 0 }, ROOM_MAX = 14, OPEN_MAX = 26;
let roomMode = store.room in PRESENCE ? store.room : 'on';
let size = Number(store.size) || 12; video.volume = store.vol ? Number(store.vol) : 1; video.preservesPitch = false;

// ---- Stage ------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setClearColor(0x000000, 1); renderer.xr.enabled = true; renderer.xr.setReferenceSpaceType('local');
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(75, 1, 0.05, 90);
const room = buildRoom(); scene.add(room.group);
const panel = buildPanel(); panel.mesh.position.set(0, EYE - 0.68, -1.75); panel.mesh.rotation.x = -0.42; scene.add(panel.mesh);
const shelf = buildShelf(); shelf.mesh.position.set(0, EYE - 0.5, -1.8); shelf.mesh.rotation.x = -0.3; scene.add(shelf.mesh);
const peek = buildPeek(); panel.mesh.add(peek.mesh); peek.mesh.position.set(0, 0.5, 0.02);
const people = new Map();

// Where the browser can place the film directly in the headset, the room just leaves a clear window for it.
const windowMat = new THREE.ShaderMaterial({ vertexShader: 'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'void main(){gl_FragColor=vec4(0.);}', blending: THREE.NoBlending });
const screenHole = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), windowMat); scene.add(screenHole);
let film = null, eyes = null;
function eyeScreens() {
  if (eyes) return eyes;
  const tex = new THREE.VideoTexture(video); tex.colorSpace = THREE.SRGBColorSpace; tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false;
  eyes = [0, 1].map(e => { const geo = new THREE.PlaneGeometry(1, 1), m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })); m.layers.set(e + 1); m.userData.uv = geo.attributes.uv.array.slice(); scene.add(m); return m; });
  return eyes;
}
const layout = () => sync.state?.movie?.layout || 'fsbs', aspect = () => sync.state?.movie?.aspect || 16 / 9;
const kind = () => layout() === '2d' ? '2d' : layout().endsWith('sbs') ? 'sbs' : 'ou';
const xrLayout = () => layout().endsWith('sbs') ? 'stereo-left-right' : layout().endsWith('ou') ? 'stereo-top-bottom' : 'mono';
let placed = '';
function placeScreen() {
  const w = size, h = w / aspect(), y = roomMode === 'off' ? EYE + 0.1 : SCREEN_BOTTOM + h / 2 + Math.max(0, (5.9 - h) / 2), key = [w, h, y, layout(), !!film, !!session].join();
  if (key === placed) return; placed = key;
  const native = !!film;
  screenHole.visible = native; screenHole.scale.set(w, h, 1); screenHole.position.set(0, y, SCREEN_Z);
  if (native) { const k = 0.5; film.width = w * k; film.height = h * k; film.transform = new XRRigidTransform({ x: 0, y, z: SCREEN_Z }); }
  else eyeScreens().forEach((m, e) => {
    m.visible = true; m.scale.set(w, h, 1); m.position.set(0, y, SCREEN_Z);
    const uv = m.geometry.attributes.uv, src = m.userData.uv, l = layout();
    for (let i = 0; i < uv.count; i++) uv.setXY(i, l.endsWith('sbs') ? (src[i * 2] + e) / 2 : src[i * 2], l.endsWith('ou') ? (src[i * 2 + 1] + 1 - e) / 2 : src[i * 2 + 1]);
    uv.needsUpdate = true;
  });
  if (native && eyes) eyes.forEach(m => { m.visible = false; });
}

// Each headset says once what it can play, so nobody has to guess.
let reported = false;
async function report() {
  if (reported || !navigator.mediaCapabilities) return; reported = true; const can = {};
  for (const [name, codecs, width, height] of [['3D h264', 'avc1.640033', 3840, 1080], ['4K h265 8-bit', 'hvc1.1.6.L153.B0', 3840, 2160], ['4K h265 10-bit', 'hvc1.2.4.L153.B0', 3840, 2160], ['4K av1 10-bit', 'av01.0.12M.10', 3840, 2160], ['8K h265 10-bit', 'hvc1.2.4.L183.B0', 7680, 4320]]) {
    const i = await navigator.mediaCapabilities.decodingInfo({ type: 'file', video: { contentType: `video/mp4; codecs="${codecs}"`, width, height, bitrate: 6e7, framerate: 24 } }).catch(() => null);
    can[name] = !i?.supported ? 'no' : i.powerEfficient ? 'hardware' : i.smooth ? 'software' : 'too slow';
  }
  sync.log({ plays: can, hdrScreen: matchMedia('(dynamic-range: high)').matches });
}
// ---- Shared state -----------------------------------------------------------
const sync = new Sync(video, {
  open() { report(); if (inRoom) sync.send({ t: 'sit', who: me.who }); },
  hello(m) { closed = false; resetup(m.setup); lobby(); }, setup(m) { resetup(m.setup); }, bye() { closed = true; lobby(); showPanel(60); },
  library(m) { videos = m.list; lobby(); },
  state(s) {
    const mv = s.movie, look = mv && `${mv.id}?v=${mv.look}`;
    if (mv && filmFor !== mv.id + mv.layout) { filmFor = mv.id + mv.layout; placed = ''; rebuildFilm(); }
    if (mv && look !== glowFor) { if (!glowFor.startsWith(mv.id)) glow = null; glowFor = look; if (mv.sheets) fetch('glow/' + look).then(r => r.ok ? r.arrayBuffer() : null).then(b => { if (b && glowFor === look) glow = new Uint8Array(b); }).catch(() => {}); }
    lobby();
  },
  seat(m) { seat = m.seat; seatView(); },
  roster(m) { roster = m.people; const live = new Set(roster.filter(p => p.seated && p.id !== sync.id).map(p => p.id));
    for (const [id, p] of people) if (!live.has(id)) { scene.remove(p.group); people.delete(id); }
    for (const p of roster) if (live.has(p.id) && people.get(p.id)?.name !== p.name) { const was = people.get(p.id); if (was) scene.remove(was.group); const b = buildPerson(COLORS[p.who] ?? 0xffffff, p.name); b.name = p.name; if (was) Object.assign(b.goal, was.goal); scene.add(b.group); people.set(p.id, b); } lobby(); },
  p(m) { const b = people.get(m.id); if (b) Object.assign(b.goal, { h: m.h, l: m.l, r: m.r }); },
});

// ---- Lobby ------------------------------------------------------------------
function heading(t) { $('#title').textContent = t; $('#title').className = t.length > 34 ? 'longer' : t.length > 17 ? 'long' : ''; }
function lobby() {
  const mv = sync.state?.movie;
  if (closed) { heading('The theater is closed'); $('#line').textContent = 'It opens again when it is started on the computer.'; $('#go').disabled = true; return; }
  heading(mv?.title || (videos.length ? 'Getting ready' : 'No videos yet'));
  $('#still').style.backgroundImage = mv?.look ? `url("still/${mv.id}?v=${mv.look}")` : 'none';
  const at = sync.state?.pos || 0;
  $('#line').textContent = mv ? [mv.year, lengthOf(mv.duration), mv.layout === '2d' ? '2D' : '3D', at > 5 ? `stopped at ${clock(at)}` : ''].filter(Boolean).join(', ') : '';
  strip(mv);
  document.querySelectorAll('.seat').forEach(b => { const who = Number(b.dataset.who); b.setAttribute('aria-pressed', me?.who === who); b.dataset.here = roster.some(p => p.seated && p.who === who); });
  const go = $('#go'); go.disabled = !me || !mv; go.textContent = me ? 'Sit down' : 'Pick your seat';
}
// The row of stills along the bottom. Tiles are kept and updated in place, so scrolling never jumps.
const tiles = new Map();
function strip(mv) {
  const row = $('#strip'), live = new Set(videos.map(m => m.id));
  for (const [id, b] of tiles) if (!live.has(id)) { b.remove(); tiles.delete(id); }
  videos.forEach((m, i) => {
    let b = tiles.get(m.id);
    if (!b) { b = document.createElement('button'); b.innerHTML = '<i><u></u></i><b></b><small></small>'; b.onclick = () => sync.send({ t: 'cmd', cmd: 'load', id: m.id }); tiles.set(m.id, b); }
    const now = m.id === mv?.id, part = m.state === 'preparing' ? m.pct / 100 : m.pos > 5 && m.pos < m.duration * .97 ? m.pos / m.duration : 0;
    b.setAttribute('aria-pressed', now); b.dataset.state = m.state; b.title = m.title;
    b.children[0].style.backgroundImage = m.look ? `url("still/${m.id}?v=${m.look}")` : ''; b.querySelector('u').style.width = part * 100 + '%';
    b.children[1].textContent = m.title; b.children[2].textContent = about(m);
    if (row.children[i] !== b) row.insertBefore(b, row.children[i] || null);
  });
}
// One chair for every name set on the computer. This headset remembers whose it was last time.
const pick = who => { me = { who }; seat = who; store.who = who; lobby(); };
function chairs() {
  $('#seats').replaceChildren(...SETUP.people.flatMap((name, who) => {
    if (!name) return [];
    const b = document.createElement('button'), s = document.createElement('span'); b.className = 'seat'; b.dataset.who = who; b.innerHTML = UI.seat; s.textContent = name; if (name.length > 7) s.className = 'long'; b.append(s); b.onclick = () => pick(who); return [b];
  }));
  if (me && !SETUP.people[me.who]) me = null;
  if (!me && SETUP.people[store.who]) pick(Number(store.who));
}
// Names change on the spot. A new look needs a fresh page, which waits until this headset is out of its seat.
function resetup(s) {
  if (s.look !== SETUP.look) { stale = true; if (!inRoom) location.reload(); return; }
  if (JSON.stringify(s.people) === JSON.stringify(SETUP.people)) return;
  SETUP.people = s.people; chairs(); lobby();
}

$('#go').onclick = async () => {
  const vr = navigator.xr && await Promise.race([navigator.xr.isSessionSupported('immersive-vr'), new Promise(r => setTimeout(r, 1500, false))]).catch(() => false);
  const ask = vr && navigator.xr.requestSession('immersive-vr', { requiredFeatures: ['local'], optionalFeatures: ['layers', 'hand-tracking'] });
  prime();
  try { if (ask) await startXR(await ask); } catch (e) { sync.log('no VR session: ' + e); }
  enter();
};
// The tap on "Sit down" is what lets the browser play sound later.
function prime() { video.play().then(() => { if (!sync.state?.running) video.pause(); }).catch(e => sync.log('prime ' + e)).finally(() => { sync.primed = true; }); }
function enter() {
  inRoom = true; document.body.classList.add('in'); if (!renderer.domElement.isConnected) document.body.prepend(renderer.domElement);
  resize(); seatView(); placeScreen(); renderer.setAnimationLoop(frame); sync.send({ t: 'sit', who: me.who }); showPanel(8);
}
function leave() { inRoom = false; session = null; film = null; placed = ''; sync.extra = null; sync.send({ t: 'stand' }); renderer.setAnimationLoop(null); document.body.classList.remove('in'); video.pause(); shelfOpen = false; drag = null; if (stale) location.reload(); lobby(); }

// ---- Headset ----------------------------------------------------------------
let baseSpace = null, seatSpace = null, binding = null;
async function startXR(s) {
  session = s;
  s.addEventListener('end', leave);
  // Taking a headset off pauses for everyone; opening the system menu does not.
  s.addEventListener('visibilitychange', () => { sync.log('headset ' + s.visibilityState); if (s.visibilityState === 'hidden') sync.send({ t: 'cmd', cmd: 'pause' }); });
  await renderer.xr.setSession(s);
  baseSpace = renderer.xr.getReferenceSpace();
  // 72 Hz shows each 24 fps film frame exactly three times, so motion stays even.
  if (s.supportedFrameRates && [...s.supportedFrameRates].includes(72)) await s.updateTargetFrameRate(72).catch(() => {});
  seatView(); rebuildFilm();
  sync.extra = { native: !!film };
  sync.log({ vr: true, native: !!film, features: s.enabledFeatures, hz: s.frameRate, rates: s.supportedFrameRates && [...s.supportedFrameRates], half: film && [film.width, film.height] });
}
function rebuildFilm() {
  if (!session || !seatSpace) return;
  film = null;
  try {
    if (typeof XRMediaBinding !== 'undefined' && !(renderer.xr.getBaseLayer() instanceof XRWebGLLayer)) {
      binding ??= new XRMediaBinding(session);
      film = binding.createQuadLayer(video, { space: seatSpace, layout: xrLayout(), transform: new XRRigidTransform({ x: 0, y: 1, z: SCREEN_Z }), width: 1, height: 1 });
      try { film.quality = 'graphics-optimized'; } catch {}
      session.updateRenderState({ layers: [film, renderer.xr.getBaseLayer()] });
    }
  } catch (e) { film = null; sync.log('film layer failed: ' + e); }
  if (!film && !(renderer.xr.getBaseLayer() instanceof XRWebGLLayer)) session.updateRenderState({ layers: [renderer.xr.getBaseLayer()] });
  placed = ''; placeScreen();
}
function seatView() {
  const x = SEAT_X[seat] ?? 0;
  if (session && baseSpace) {
    seatSpace = baseSpace.getOffsetReferenceSpace(new XRRigidTransform({ x: -x, y: -EYE, z: 0 }));
    renderer.xr.setReferenceSpace(seatSpace);
    if (film) film.space = seatSpace;
  } else { camera.position.set(x, EYE, 0); camera.rotation.set(0.02, 0, 0); }
  panel.mesh.position.x = shelf.mesh.position.x = x;
}

// ---- Remote -----------------------------------------------------------------
const rays = [0, 1].map(i => { const c = renderer.xr.getController(i); scene.add(c);
  const line = new THREE.Mesh(new THREE.CylinderGeometry(0.0015, 0.0015, 1, 6).rotateX(Math.PI / 2).translate(0, 0, -0.5), new THREE.MeshBasicMaterial({ color: UI.ray, transparent: true, opacity: .7, depthTest: false })); line.renderOrder = 11; line.visible = false; c.add(line);
  c.addEventListener('connected', e => { c.userData.src = e.data; }); c.addEventListener('disconnected', () => { c.userData.src = null; });
  const grip = renderer.xr.getControllerGrip(i); scene.add(grip); const g = new THREE.Mesh(new THREE.CapsuleGeometry(0.017, 0.1, 6, 14).rotateX(Math.PI / 2), new THREE.MeshLambertMaterial({ color: UI.grip[0], emissive: UI.grip[1] })); grip.add(g);
  c.userData.line = line; c.userData.body = g; return c; });
const caster = new THREE.Raycaster(), mouse = new THREE.Vector2(9, 9), MOUSE = { userData: {} };
let over = null, panelUntil = 0, shelfOpen = false, drag = null;   // drag: whoever is holding the seek bar, and where
const showPanel = s => { panelUntil = Math.max(panelUntil, performance.now() + s * 1000); };
const visible = () => performance.now() < panelUntil || !sync.state?.want || !!drag;
const face = () => shelfOpen ? shelf : panel, plane = new THREE.Plane(), spot = new THREE.Vector3();
function openShelf(o) { shelfOpen = o; if (o) shelf.show(sync.state?.movie?.id); panelUntil = 0; showPanel(o ? 20 : 6); }
function aim() {
  over = null; const up = panel.mesh.visible || shelf.mesh.visible;
  for (const c of session ? rays : [MOUSE]) {
    const u = c.userData, line = u.line; u.over = null; u.on = false; if (line) line.visible = false;
    if (session && !u.src) continue;
    if (session) { caster.ray.origin.setFromMatrixPosition(c.matrixWorld); caster.ray.direction.set(0, 0, -1).transformDirection(c.matrixWorld); } else caster.setFromCamera(mouse, camera);
    if (drag?.by === c) {   // keep hold of the bar even when the hand drifts off it
      panel.mesh.getWorldDirection(plane.normal); plane.setFromNormalAndCoplanarPoint(plane.normal, panel.mesh.getWorldPosition(spot));
      if (caster.ray.intersectPlane(plane, spot)) { if (line) { line.visible = true; line.scale.z = spot.distanceTo(caster.ray.origin); } drag.f = panel.along(panel.mesh.worldToLocal(spot).x); }
      over = u.over = { id: 'bar', f: drag.f }; continue;
    }
    const h = up && caster.intersectObject(face().mesh, false)[0]; if (!h) continue;
    if (line) { line.visible = true; line.scale.z = h.distance; } showPanel(4); u.on = true; u.over = face().hit(h.uv) || null; if (u.over) over = u.over;
  }
}
// Squeezing on the bar takes hold of it; letting go jumps there. Everything else is a simple tap.
let tookBar = false;
function squeeze(c) { aim(); tookBar = c.userData.over?.id === 'bar'; if (tookBar) drag = { by: c, f: c.userData.over.f }; }
function release(c) { if (drag?.by !== c) return; const f = drag.f; drag = null; const d = sync.state?.movie?.duration; if (d) cmd({ cmd: 'seek', pos: f * d }); }
function tap(c) {
  if (tookBar) return; const b = c.userData.over;
  if (!panel.mesh.visible && !shelf.mesh.visible) return showPanel(6);
  if (b) press(b); else if (c.userData.on) return;   // a near miss does nothing; tapping away from the remote puts it away
  else if (shelfOpen) openShelf(false); else if (sync.state?.want) panelUntil = 0;
}
for (const c of rays) { c.addEventListener('selectstart', () => squeeze(c)); c.addEventListener('select', () => tap(c)); c.addEventListener('selectend', () => release(c)); c.addEventListener('disconnected', () => { if (drag?.by === c) drag = null; }); }
const cmd = o => { sync.send({ t: 'cmd', ...o }); showPanel(4); };
// The ring holds a 14 m screen. Growing past that leaves the theater and keeps going.
function setSize(d) {
  if (roomMode !== 'off' && size + d > ROOM_MAX) setRoom('off');
  size = Math.min(roomMode === 'off' ? OPEN_MAX : ROOM_MAX, Math.max(5, size + d)); store.size = size; placeScreen();
}
function setRoom(m) { roomMode = store.room = m; if (m !== 'off') size = store.size = Math.min(size, ROOM_MAX); placeScreen(); showPanel(4); }
const setVol = d => { video.volume = Math.min(1, Math.max(0, Math.round((video.volume + d) * 20) / 20)); store.vol = video.volume; };
function press(b) {
  if (b.id === 'toggle') cmd({ cmd: 'toggle' }); else if (b.id === 'back') cmd({ cmd: 'skip', by: -10 }); else if (b.id === 'fwd') cmd({ cmd: 'skip', by: 30 });
  else if (b.id === 'shelf') openShelf(true); else if (b.id === 'close') openShelf(false); else if (b.id === 'next') shelf.turn(1); else if (b.id === 'prev') shelf.turn(-1);
  else if (b.id === 'pick') { if (b.m.state === 'failed') return; cmd({ cmd: 'load', id: b.m.id }); if (b.m.state === 'ready') openShelf(false); }
  else if (b.id === 'kind') cmd({ cmd: 'kind', kind: { '2d': 'sbs', sbs: 'ou', ou: '2d' }[kind()] });
  else if (b.id === 'bigger') setSize(size >= ROOM_MAX ? 1.5 : .75); else if (b.id === 'smaller') setSize(size > ROOM_MAX ? -1.5 : -.75); else if (b.id.startsWith('room-')) setRoom(b.id.slice(5)); else if (b.id === 'louder') setVol(.05); else if (b.id === 'quieter') setVol(-.05);
}
// A or X plays and pauses; B or Y steps through theater on, dim, screen only; the thumbstick skips (sideways) and resizes the screen (up and down).
const held = new Map();
function buttons(dt) {
  for (const c of rays) {
    const g = c.userData.src?.gamepad; if (!g || c.userData.src.hand) continue;
    const id = c.userData.src.handedness, a = g.buttons[4]?.pressed, b = g.buttons[5]?.pressed, sx = g.axes[2] || 0, sy = g.axes[3] || 0;
    const side = Math.abs(sx) > .75 ? Math.sign(sx) : 0, was = held.get(id) || {};
    if (a && !was.a) cmd({ cmd: 'toggle' });
    if (b && !was.b) setRoom({ on: 'dim', dim: 'off', off: 'on' }[roomMode]);
    if (side && !was.side) cmd({ cmd: 'skip', by: side > 0 ? 30 : -10 });
    if (Math.abs(sy) > .5 && !side) setSize(-sy * dt * 5);
    held.set(id, { a, b, side });
  }
}
addEventListener('mousemove', e => mouse.set(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2));
const onStage = e => inRoom && !session && e.target === renderer.domElement;
addEventListener('mousedown', e => { if (onStage(e)) squeeze(MOUSE); });
addEventListener('mouseup', () => { if (inRoom && !session) release(MOUSE); });
addEventListener('click', e => { if (onStage(e)) { aim(); tap(MOUSE); } });
addEventListener('keydown', e => { if (!inRoom) return; if (e.key === 't') setRoom({ on: 'dim', dim: 'off', off: 'on' }[roomMode]); if (e.key === ' ') cmd({ cmd: 'toggle' }); if (e.key === 'ArrowRight') cmd({ cmd: 'skip', by: 30 }); if (e.key === 'ArrowLeft') cmd({ cmd: 'skip', by: -10 }); });
function resize() { if (renderer.xr.isPresenting) return; renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
addEventListener('resize', resize);
camera.layers.enable(1);

// ---- Every frame ------------------------------------------------------------
let last = 0, poseAt = 0, slow = 0, count = 0, tally = 0; const v = new THREE.Vector3(), q = new THREE.Quaternion(), rgb = [0, 0, 0];
const r3 = n => Math.round(n * 1000) / 1000;
function frame(t) {
  const dt = Math.min(.1, (t - last) / 1000 || 0); if (t - last > 21) slow++; count++; last = t;
  if (t - tally > 5000) { if (sync.extra) { sync.extra.fps = Math.round(count / ((t - tally) / 1000)); sync.extra.slow = slow; } tally = t; slow = count = 0; }
  const s = sync.state;
  if (glow) { const i = Math.min(glow.length / 3 - 1, Math.floor(video.currentTime * 4)) * 3; for (let k = 0; k < 3; k++) rgb[k] = glow[i + k] || 0; }
  const fresh = !s?.want && (s?.pos || 0) < 2; if (fresh) rgb.fill(0);
  room.update(dt, s?.want || roomMode === 'dim' ? 0 : 0.85, rgb, fresh ? 1 : 0, PRESENCE[roomMode]); placeScreen();
  const up = visible(); if (!up) shelfOpen = false;
  panel.mesh.visible = up && !shelfOpen; shelf.mesh.visible = up && shelfOpen; aim();
  for (const c of rays) c.userData.body.visible = up;   // nothing in front of the film while it plays
  if (session) buttons(dt);
  if (panel.mesh.visible && s) panel.draw({ want: s.want, time: s.running ? sync.target() : s.pos, dur: s.movie?.duration || 0, over, vol: video.volume, size, room: roomMode, kind: kind(), drag: drag?.f, title: s.movie?.title, note: closed ? 'The theater was closed on the computer' : s.waiting?.length ? `Waiting for ${s.waiting.join(' and ')}` : '' });
  if (shelf.mesh.visible) shelf.draw({ list: videos, now: s?.movie?.id, over });
  const at = drag ? drag.f : over?.id === 'bar' ? over.f : null; peek.mesh.visible = panel.mesh.visible && at != null && !!s?.movie;
  if (peek.mesh.visible) { peek.mesh.position.x = Math.max(-.47, Math.min(.47, panel.barX(at))); peek.draw(s.movie, at * s.movie.duration); }
  for (const p of people.values()) { p.update(dt, !s?.want && roomMode === 'on'); if (!room.group.visible) p.group.visible = false; }
  if (t - poseAt > 50) {
    poseAt = t; const cam = session ? renderer.xr.getCamera() : camera; cam.getWorldPosition(v); cam.getWorldQuaternion(q);
    const hand = c => { if (!session || !c.userData.src) return 0; const p = new THREE.Vector3().setFromMatrixPosition(c.matrixWorld); return p.toArray().map(r3); };
    sync.send({ t: 'p', h: [...v.toArray(), ...q.toArray()].map(r3), l: hand(rays[0]), r: hand(rays[1]) });
  }
  renderer.render(scene, camera);
}
chairs(); lobby();
for (const f of new Set([UI.text, UI.titleFont])) document.fonts.load(`500 42px ${f}`);
window.theater = { panel, shelf, peek, get drag() { return drag; }, camera, renderer, sync, video, people, get size() { return size; } };
