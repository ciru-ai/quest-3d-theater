// The cinema: walls, curtains, stadium seating, and light that follows the film.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export const EYE = 1.15, SEAT_X = [-0.52, 0.52, -1.56, 1.56], SCREEN_Z = -9.5, SCREEN_BOTTOM = -1.75;
const ROW = 1.15, DROP = 0.36, ROWS = 6, HALF = 9.6, TOP = 8.2;
// One colour per seat, for the people and their name tags.
export const COLORS = [0xe08a5b, 0x79b3b0, 0xdcb75f, 0xb497cf];
export const UI = {
  text: 'Instrument', title: '400', titleFont: 'Fraunces', back: '24,14,14', edge: '#55342d', ink: '#f3e9dc', soft: '#cbb9a6', track: '#4a3431', mark: '#ffcf8a', markOver: '#ffe0b0', onMark: '#28130a', button: '#38241f', over: '#5c3a35', on: '#7a3a2a', empty: '#241615', frame: '#e6d6c2', ray: 0xffd9a0, grip: [0x3a2a26, 0x4a3029],
  plate: (x, l, t, w, h, c) => { x.beginPath(); x.roundRect(l, t, w, h, Math.min(h / 2, c)); },
  seat: '<svg viewBox="0 0 190 168" aria-hidden="true"><path d="M34 26Q34 4 58 4H132Q156 4 156 26V120H34Z"/><path class="arm" d="M8 78Q8 62 24 62T40 78V120H150V78Q150 62 166 62T182 78V146Q182 160 168 160H22Q8 160 8 146Z"/></svg>',
};
const noise = (n => () => (n = (n * 16807) % 2147483647) / 2147483647)(71);

// booth: seen from the desktop window at the back, where a row of seats right behind ours would be in the way.
export function buildRoom({ booth = false } = {}) {
  const g = new THREE.Group(), lam = (c, o = {}) => new THREE.MeshLambertMaterial({ color: c, ...o });
  const add = (geo, mat, x, y, z, p = g) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); p.add(m); return m; };
  const M = new THREE.Matrix4(), low = -DROP * ROWS - 0.3, depth = 16;

  const wall = lam(0x3a1b1c), dark = lam(0x100b0c), carpet = lam(0x2a1214), wood = lam(0x4a2a1a);
  add(new THREE.PlaneGeometry(HALF * 2, TOP - low), lam(0x070506), 0, (TOP + low) / 2, SCREEN_Z - 0.6);
  add(new THREE.PlaneGeometry(HALF * 2, depth), dark, 0, TOP, -4).rotation.x = Math.PI / 2;
  add(new THREE.PlaneGeometry(HALF * 2, TOP - low), wall, 0, (TOP + low) / 2, 4).rotation.y = Math.PI;
  for (const s of [-1, 1]) add(new THREE.PlaneGeometry(depth, TOP - low), wall, s * HALF, (TOP + low) / 2, -4).rotation.y = -s * Math.PI / 2;

  // Fluted wall panels between brass sconces.
  const flutes = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.11, 0.11, 5.6, 8, 1, true), lam(0x5a2624), 2 * 5 * 9);
  let i = 0;
  for (const s of [-1, 1]) for (let b = 0; b < 5; b++) for (let f = 0; f < 9; f++) flutes.setMatrixAt(i++, M.makeTranslation(s * (HALF - 0.02), 2.6, 2.4 - b * 2.5 - f * 0.2));
  g.add(flutes);
  const lamp = new THREE.MeshBasicMaterial({ color: 0xffb871 }), brass = lam(0xa8773c);
  const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), r = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,190,120,.75)'); r.addColorStop(.35, 'rgba(255,150,80,.22)'); r.addColorStop(1, 'rgba(255,130,60,0)'); x.fillStyle = r; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
  const halo = new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  for (const s of [-1, 1]) for (let b = 0; b < 5; b++) {
    const z = 3 - b * 2.5 - 0.35, x = s * (HALF - 0.14);
    add(new THREE.CylinderGeometry(0.07, 0.11, 0.5, 14), lamp, x, 2.9, z);
    add(new THREE.CylinderGeometry(0.13, 0.05, 0.12, 14), brass, x, 2.6, z);
    add(new THREE.PlaneGeometry(2.6, 3.8), halo, s * (HALF - 0.16), 3.1, z).rotation.y = -s * Math.PI / 2;
  }

  // Velvet curtains, gathered at each side.
  const drape = new THREE.PlaneGeometry(2.6, TOP - low, 90, 1), dp = drape.attributes.position;
  for (let k = 0; k < dp.count; k++) { const x = dp.getX(k); dp.setZ(k, Math.sin(x * 15) * 0.12 + Math.sin(x * 6.1 + 1) * 0.08); }
  drape.computeVertexNormals();
  const velvet = lam(0x8a1f1f, { side: THREE.DoubleSide });
  for (const s of [-1, 1]) add(drape, velvet, s * (HALF - 1.15), (TOP + low) / 2, SCREEN_Z - 0.1);

  add(new RoundedBoxGeometry(HALF * 2, 1.5, 0.7, 3, 0.12), velvet, 0, TOP - 0.55, SCREEN_Z + 0.15);
  add(new THREE.BoxGeometry(HALF * 2, 0.07, 0.72), brass, 0, TOP - 1.33, SCREEN_Z + 0.16);

  // Stepped floor and rows of seats; ours is the row at z = 0.
  const seats = [], tread = new THREE.BoxGeometry(HALF * 2, 0.4, ROW);
  const aisle = new THREE.MeshBasicMaterial({ color: 0xc07a3a }), step = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.03, 0.02), aisle, (ROWS + 1) * 2);
  let n = 0;
  for (let r = -2; r <= ROWS; r++) {
    const z = -r * ROW, y = -DROP * r;
    add(tread, carpet, 0, y - 0.2, z + 0.1);
    if (r >= 0) for (const s of [-1, 1]) step.setMatrixAt(n++, M.makeTranslation(s * 7.6, y - 0.06, z - ROW / 2 + 0.09));
    if (r >= (booth ? 0 : -1)) for (let c = -6; c < 6; c++) seats.push([(c + 0.5) * 1.04, y, z]);
  }
  add(new THREE.PlaneGeometry(HALF * 2, 4), carpet, 0, low + 0.08, SCREEN_Z + 1.4).rotation.x = -Math.PI / 2;
  g.add(step);
  const red = lam(0x7c1d1e), arm = lam(0x1b1011);
  const part = (geo, mat, x, y, z, rx = 0) => {
    const im = new THREE.InstancedMesh(geo, mat, seats.length), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, 0)), one = new THREE.Vector3(1, 1, 1);
    seats.forEach((p, k) => im.setMatrixAt(k, M.compose(new THREE.Vector3(p[0] + x, p[1] + y, p[2] + z), q, one)));
    if (mat === red) seats.forEach((_, k) => im.setColorAt(k, new THREE.Color().setScalar(0.86 + noise() * 0.14)));
    g.add(im);
  };
  part(new RoundedBoxGeometry(0.8, 0.82, 0.17, 3, 0.07), red, 0, 0.72, 0.36, 0.16);
  part(new RoundedBoxGeometry(0.76, 0.2, 0.6, 3, 0.07), red, 0, 0.42, 0.02, -0.06);
  part(new RoundedBoxGeometry(0.76, 0.34, 0.06, 2, 0.02), arm, 0, 0.5, 0.47, 0.16);
  part(new RoundedBoxGeometry(0.13, 0.08, 0.56, 2, 0.03), wood, 0.52, 0.66, 0.02);
  part(new THREE.BoxGeometry(0.07, 0.62, 0.4), arm, 0.52, 0.31, 0.05);

  // Lights: warm house lights, and a wash from the screen.
  const house = new THREE.HemisphereLight(0xffc998, 0x5a2a20, 1), wash = [new THREE.PointLight(0xffffff, 0, 0, 1.4), new THREE.PointLight(0xffffff, 0, 0, 1.4)];
  wash[0].position.set(-3.4, 1.4, SCREEN_Z + 1.6); wash[1].position.set(3.4, 1.4, SCREEN_Z + 1.6);
  const key = new THREE.DirectionalLight(0xffb27a, 1); key.position.set(5, 7, 5);
  g.add(house, key, ...wash);
  let level = 1, fade = 1;
  const c = new THREE.Color(), lampOn = new THREE.Color(0xffb871), lampOff = new THREE.Color(0x3a1c0c), aisleOn = new THREE.Color(0xc07a3a);
  // presence: 1 is the full theater, 0 is nothing but the screen.
  return { group: g, get presence() { return fade; }, update(dt, want, rgb, pre, presence = 1) {
    fade += Math.sign(presence - fade) * Math.min(Math.abs(presence - fade), dt * 1.8); g.visible = fade > 0.01; if (!g.visible) return;
    level += Math.sign(want - level) * Math.min(Math.abs(want - level), dt * 0.45);
    house.intensity = (0.05 + level * 1.7) * fade; key.intensity = level * 1.5 * fade; halo.opacity = (0.06 + level * 0.94) * fade; lamp.color.lerpColors(lampOff, lampOn, level).multiplyScalar(fade); aisle.color.copy(aisleOn).multiplyScalar((0.35 + level * 0.65) * fade);
    c.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
    for (const w of wash) { w.color.lerp(c, Math.min(1, dt * 6)); w.intensity = 42 * fade; }
  } };
}

export function buildPerson(color, name) {
  const g = new THREE.Group(), skin = new THREE.MeshLambertMaterial({ color });
  const head = new THREE.Group(), hands = [0, 1].map(() => new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 12), skin));
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.115, 28, 20), skin); skull.scale.set(0.92, 1.18, 1); skull.position.z = 0.05;
  head.add(skull);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.124, 28, 18, 0, 6.2832, 0, 1.72), new THREE.MeshLambertMaterial({ color: new THREE.Color(color).multiplyScalar(0.28) })); hair.scale.set(0.95, 1.16, 1); hair.position.set(0, 0.012, 0.062); hair.rotation.x = 0.62; head.add(hair);
  // Cardboard 3D glasses, one red lens and one cyan.
  const frame = new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.062, 0.014, 2, 0.007), new THREE.MeshLambertMaterial({ color: 0xf1e7d6 })); frame.position.set(0, 0.012, -0.072); head.add(frame);
  [[-0.046, 0xe0322b], [0.046, 0x22b8cf]].forEach(([x, k]) => { const l = new THREE.Mesh(new RoundedBoxGeometry(0.07, 0.04, 0.012, 2, 0.006), new THREE.MeshBasicMaterial({ color: k })); l.position.set(x, 0.012, -0.076); head.add(l); });
  for (const s of [-1, 1]) { const t = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.018, 0.13), frame.material); t.position.set(s * 0.1, 0.018, -0.01); head.add(t); }
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.3, 8, 20), skin); body.scale.set(1.15, 1, 0.72);
  g.add(head, body, ...hands);
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 72;
  const x = cv.getContext('2d'); x.font = '500 44px Instrument, sans-serif'; x.textAlign = 'center'; x.fillStyle = '#f3e9dc'; x.fillText(name, 128, 50);
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true })); tag.scale.set(0.28, 0.079, 1); g.add(tag);
  const goal = { h: null, l: null, r: null }, v = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler();
  return { group: g, goal, update(dt, showTag) {
    if (!goal.h) { g.visible = false; return; }
    g.visible = true;
    const k = Math.min(1, dt * 14);
    head.position.lerp(v.fromArray(goal.h), k); head.quaternion.slerp(q.fromArray(goal.h, 3), k);
    e.setFromQuaternion(head.quaternion, 'YXZ');
    body.position.set(head.position.x, head.position.y - 0.47, head.position.z + 0.08); body.rotation.y = e.y * 0.35;
    [goal.l, goal.r].forEach((p, i) => { hands[i].visible = !!p; if (p) hands[i].position.lerp(v.fromArray(p), k); });
    tag.position.set(head.position.x, head.position.y + 0.24, head.position.z); tag.material.opacity += ((showTag ? 0.9 : 0) - tag.material.opacity) * Math.min(1, dt * 3);
  } };
}
