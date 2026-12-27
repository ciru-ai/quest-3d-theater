// The Ciru cinema: a starship auditorium. The logo's broken ring frames the screen,
// lime channels run along the hull, and everything goes dark when the film starts.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export const EYE = 1.15, SEAT_X = [-0.56, 0.56, -1.68, 1.68], SCREEN_Z = -9.5, SCREEN_BOTTOM = -1.75;
const LIME = 0xa6f01a;
// One light colour per seat, for the androids and their name tags.
export const COLORS = [LIME, 0x7fe9ff, 0xffb84d, 0xc9a2ff];
// How the remote, the shelf and the lobby are drawn: armor plates with two opposite corners cut, like the plates in the logo.
export const UI = {
  text: 'Grotesk', title: '500', titleFont: 'Grotesk', back: '13,15,12', edge: '#4d5a3a', ink: '#eef3e8', soft: '#a9b3a0', track: '#30362b', mark: '#a6f01a', markOver: '#c8ff5e', onMark: '#10150a', button: '#262b22', over: '#454d3d', on: '#3c5214', empty: '#1a1e17', frame: '#c9d3c0', ray: 0xd8ff86, grip: [0x33382e, 0x4a5342],
  plate: (x, l, t, w, h, c) => { x.beginPath(); x.moveTo(l + c, t); x.lineTo(l + w, t); x.lineTo(l + w, t + h - c); x.lineTo(l + w - c, t + h); x.lineTo(l, t + h); x.lineTo(l, t + c); x.closePath(); },
  seat: '<svg viewBox="0 0 168 150" aria-hidden="true"><path class="shell" d="M30 2H138L166 34V116L148 148H20L2 116V34Z"/><path class="c" d="M103 33A24 24 0 1 0 103 63"/><path class="c" d="M88 48H116"/></svg>',
};
const ROW = 1.2, DROP = 0.36, ROWS = 6, HALF = 11.4, BASE = -2.7, TALL = 11.9, RING_Y = 1.62, RING_R = 8.25;
const seeded = n => () => (n = (n * 16807) % 2147483647) / 2147483647;

// Hull cross-section: a soft arch from floor to floor. a runs 0..PI, right to left.
const arch = (a, grow = 0) => { const p = v => Math.sign(v) * Math.abs(v) ** 0.62; return new THREE.Vector2(p(Math.cos(a)) * (HALF + grow), BASE + p(Math.sin(a)) * (TALL + grow)); };

// Dark plate metal with seams, and a matching map of the few circuit traces that light up.
function plates() {
  const S = 1024, make = () => { const c = document.createElement('canvas'); c.width = c.height = S; return c; }, A = make(), B = make(), a = A.getContext('2d'), b = B.getContext('2d'), r = seeded(4021);
  a.fillStyle = '#6d726c'; a.fillRect(0, 0, S, S); b.fillStyle = '#000'; b.fillRect(0, 0, S, S);
  for (let i = 0; i < 26; i++) { const w = 128 * (1 + Math.floor(r() * 3)), h = 128 * (1 + Math.floor(r() * 2)), x = 128 * Math.floor(r() * 8), y = 128 * Math.floor(r() * 8), l = 84 + r() * 38; a.fillStyle = `rgb(${l},${l + 4},${l - 2})`; a.fillRect(x, y, w, h);
    a.strokeStyle = '#1a1d19'; a.lineWidth = 7; a.beginPath(); a.moveTo(x, y + h); a.lineTo(x, y + 22); a.lineTo(x + 22, y); a.lineTo(x + w, y); a.stroke(); a.strokeStyle = 'rgba(210,220,205,.28)'; a.lineWidth = 2; a.beginPath(); a.moveTo(x + 6, y + h); a.lineTo(x + 6, y + 26); a.lineTo(x + 26, y + 6); a.lineTo(x + w, y + 6); a.stroke(); }
  for (let i = 0; i < 9; i++) { let x = 128 * Math.floor(r() * 8) + 40, y = 128 * Math.floor(r() * 8) + 40; const d = r() < .5 ? 1 : -1, n1 = 60 + r() * 130, n2 = 30 + r() * 50, n3 = 40 + r() * 120;
    b.strokeStyle = '#a6f01a'; b.lineWidth = 5; b.beginPath(); b.moveTo(x, y); b.lineTo(x, y + n1); b.lineTo(x + d * n2, y + n1 + n2); b.lineTo(x + d * n2, y + n1 + n2 + n3); b.stroke(); b.fillStyle = '#d8ff86'; b.beginPath(); b.arc(x, y, 10, 0, 7); b.fill(); }
  return [A, B].map(c => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; });
}

// booth: seen from the desktop window at the back, where a row of seats right behind ours would be in the way.
export function buildRoom({ booth = false } = {}) {
  const g = new THREE.Group(), M = new THREE.Matrix4(), [plate, trace] = plates();
  const add = (geo, mat, x = 0, y = 0, z = 0, p = g) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); p.add(m); return m; };
  const hull = new THREE.MeshPhongMaterial({ color: 0x646863, map: plate, emissive: 0xffffff, emissiveMap: trace, specular: 0x30352c, shininess: 26, side: THREE.DoubleSide });
  const armor = new THREE.MeshPhongMaterial({ color: 0x30332f, specular: 0x7d827a, shininess: 46 }), black = new THREE.MeshLambertMaterial({ color: 0x0a0c09 });
  const deck = new THREE.MeshPhongMaterial({ color: 0x191c18, specular: 0x20261b, shininess: 18 });
  const line = new THREE.MeshBasicMaterial({ color: LIME }), seatLine = new THREE.MeshBasicMaterial({ color: LIME });
  // Soft light spilling off a channel: brightest at uv.y = .5.
  const spill = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { k: { value: 1 } },
    vertexShader: 'varying vec2 u;void main(){u=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'varying vec2 u;uniform float k;void main(){float d=abs(u.y-.5)*2.;float a=pow(1.-d,3.)*.4*k;gl_FragColor=vec4(vec3(.5,.95,.08)*a,a);}' });

  // ---- Space outside ----
  const r = seeded(99), n = 1700, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const u = r() * 2 - 1, a = r() * 6.2832, s = Math.sqrt(1 - u * u), b = 0.25 + r() ** 5 * .75, w = r(); pos.set([Math.cos(a) * s * 48, u * 48, Math.sin(a) * s * 48], i * 3); col.set([b * (.82 + w * .18), b * .95, b * (1.05 - w * .2)], i * 3); }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const stars = new THREE.Points(sg, new THREE.PointsMaterial({ size: 2.6, sizeAttenuation: false, vertexColors: true, transparent: true })); g.add(stars);
  const planet = add(new THREE.SphereGeometry(13, 64, 48), new THREE.ShaderMaterial({ uniforms: { k: { value: 1 } },
    vertexShader: 'varying vec3 n,p,o;void main(){n=normalize(mat3(modelMatrix)*normal);o=normal;vec4 w=modelMatrix*vec4(position,1.);p=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
    fragmentShader: `varying vec3 n,p,o;uniform float k;float h(vec3 q){return fract(sin(dot(q,vec3(12.9,78.2,37.7)))*43758.5);}
      float s(vec3 q){vec3 i=floor(q),f=fract(q);f=f*f*(3.-2.*f);return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z);}
      void main(){vec3 N=normalize(n),V=normalize(cameraPosition-p),L=normalize(vec3(.55,.5,.62));float d=max(dot(N,L),0.);float c=s(o*vec3(2.,7.,2.)+s(o*5.)*1.6)*.65+s(o*vec3(6.,22.,6.))*.35;
      vec3 b=mix(vec3(.05,.075,.05),vec3(.34,.4,.27),c)*d;float rim=pow(1.-max(dot(N,V),0.),3.5);b+=vec3(.45,.95,.12)*rim*(d*1.1+.04);gl_FragColor=vec4(b*k,1.);}` }), -36, 9, -13);

  // ---- Hull: panels between ribs, with long windows on both sides ----
  const Z0 = -10.6, Z1 = 5.2, bays = 6, len = (Z1 - Z0) / bays;
  const skin = (a0, a1, z0, z1, grow = 0) => { const N = 14, v = [], uv = [], ix = []; let run = 0, prev = null;
    for (let i = 0; i <= N; i++) { const q = arch(a0 + (a1 - a0) * i / N, grow); if (prev) run += q.distanceTo(prev); prev = q; v.push(q.x, q.y, z0, q.x, q.y, z1); uv.push(run / 5, z0 / 5, run / 5, z1 / 5); if (i < N) { const k = i * 2; ix.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); } }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(ix); geo.computeVertexNormals(); return geo; };
  const W0 = 0.17, W1 = 0.86;
  for (const [a, b] of [[0.0005, W0], [W1, Math.PI - W1], [Math.PI - W0, Math.PI - 0.0005]]) add(skin(a, b, Z0, Z1, 0.12), hull);
  const ribShape = new THREE.Shape(); for (let i = 0; i <= 60; i++) { const q = arch(0.0005 + (Math.PI - 0.001) * i / 60, 0.3); i ? ribShape.lineTo(q.x, q.y) : ribShape.moveTo(q.x, q.y); } for (let i = 60; i >= 0; i--) { const q = arch(0.0005 + (Math.PI - 0.001) * i / 60, -0.42); ribShape.lineTo(q.x, q.y); }
  const ribGeo = new THREE.ExtrudeGeometry(ribShape, { depth: 0.42, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 1 });
  const path = new THREE.CatmullRomCurve3([...Array(61)].map((_, i) => { const q = arch(0.02 + (Math.PI - 0.04) * i / 60, -0.485); return new THREE.Vector3(q.x, q.y, 0); }));
  const ribLine = new THREE.TubeGeometry(path, 90, 0.022, 5), ribGlow = (() => { const v = [], uv = [], ix = []; for (let i = 0; i <= 60; i++) { const q = arch(0.02 + (Math.PI - 0.04) * i / 60, -0.5); v.push(q.x, q.y, -0.5, q.x, q.y, 0.5); uv.push(i / 60, 0, i / 60, 1); if (i < 60) { const k = i * 2; ix.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); } } const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(ix); return geo; })();
  const inst = (geo, mat, list) => { const m = new THREE.InstancedMesh(geo, mat, list.length); list.forEach((x, i) => m.setMatrixAt(i, x)); m.frustumCulled = false; g.add(m); return m; };
  const at = [...Array(bays + 1)].map((_, i) => Z0 + i * len);
  inst(ribGeo, armor, at.map(z => M.clone().makeTranslation(0, 0, z - 0.21))); inst(ribLine, line, at.slice(1).map(z => M.clone().makeTranslation(0, 0, z))); inst(ribGlow, spill, at.slice(1).map(z => M.clone().makeTranslation(0, 0, z)));
  // Window sills: one long beam above and below each window.
  for (const s of [-1, 1]) for (const a of [W0, W1]) { const q = arch(a, 0.02); add(new RoundedBoxGeometry(0.34, 0.34, Z1 - Z0, 2, 0.08), armor, q.x * s, q.y, (Z0 + Z1) / 2); }
  const endGeo = (() => { const s = new THREE.Shape(); for (let i = 0; i <= 60; i++) { const q = arch(0.0005 + (Math.PI - 0.001) * i / 60, 0.2); i ? s.lineTo(q.x, q.y) : s.moveTo(q.x, q.y); } const geo = new THREE.ShapeGeometry(s), u = geo.attributes.uv; for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) / 5, u.getY(i) / 5); return geo; })();
  add(endGeo, black, 0, 0, Z0 + 0.05); add(endGeo, hull, 0, 0, Z1 - 0.05);

  // ---- The Ciru ring around the screen: armor plates, an inner light channel, and the C's glowing node ----
  const ring = new THREE.Group(); ring.position.set(0, RING_Y, SCREEN_Z - 0.35); g.add(ring);
  const arc = (r0, r1, a0, a1, depth, z) => { const s = new THREE.Shape(); s.absarc(0, 0, r1, a0, a1, false); s.absarc(0, 0, r0, a1, a0, true); return add(new THREE.ExtrudeGeometry(s, { depth, curveSegments: 48, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.06, bevelSegments: 2 }), armor, 0, 0, z, ring); };
  const cut = 0.022, open = 0.3, breaks = [open, 1.12, 2.02, 2.86, 3.62, 4.4, 5.28, Math.PI * 2 - open];
  for (let i = 0; i < breaks.length - 1; i++) { const a = breaks[i] + cut / 2, b = breaks[i + 1] - cut / 2; arc(RING_R + 0.12, RING_R + 1.05, a, b, 0.34, 0); if (i % 2) arc(RING_R + 0.42, RING_R + 0.78, a + 0.1, b - 0.1, 0.14, 0.38); }
  const span = Math.PI * 2 - open * 2;
  add(new THREE.TorusGeometry(RING_R + 0.03, 0.035, 8, 200, span), line, 0, 0, 0.22, ring).rotation.z = open;
  add(new THREE.TorusGeometry(RING_R + 1.13, 0.016, 6, 200, span), line, 0, 0, 0.1, ring).rotation.z = open;
  const halo = new THREE.RingGeometry(RING_R - 0.9, RING_R + 0.96, 160, 1, open, span), hp = halo.attributes.position, hu = halo.attributes.uv; for (let i = 0; i < hp.count; i++) hu.setXY(i, 0, Math.hypot(hp.getX(i), hp.getY(i)) > RING_R ? 1 : 0); add(halo, spill, 0, 0, 0.46, ring);
  const bar = add(new RoundedBoxGeometry(1.75, 0.5, 0.34, 3, 0.16), armor, RING_R + 0.72, 0, 0.17, ring); add(new THREE.BoxGeometry(1.1, 0.035, 0.02), line, -0.22, 0, 0.18, bar);
  const node = add(new THREE.SphereGeometry(0.11, 20, 14), new THREE.MeshBasicMaterial({ color: 0xe4ffab }), 0.58, 0, 0.17, bar);
  add(new THREE.PlaneGeometry(1.7, 1.7), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: spill.uniforms, vertexShader: spill.vertexShader, fragmentShader: 'varying vec2 u;uniform float k;void main(){float d=length(u-.5)*2.;float a=pow(max(0.,1.-d),2.6)*k;gl_FragColor=vec4(vec3(.6,1.,.15)*a,a);}' }), 0.58, 0, 0.3, bar);

  // ---- The Ciru emblem, floating in front of the dark screen until the film starts ----
  const emblem = add(new THREE.PlaneGeometry(5.27 * 1522 / 1472, 5.27), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, opacity: 0 }), 0, RING_Y + 0.1, SCREEN_Z + 1.5);
  emblem.renderOrder = 3; new THREE.TextureLoader().load(new URL('ciru.png', import.meta.url).href, t => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; emblem.material.map = t; emblem.material.needsUpdate = true; });

  // ---- Decks and pods; ours is the row at z = 0 ----
  const seats = [], edges = [];
  for (let k = -2; k <= ROWS; k++) { const z = -k * ROW, y = -DROP * k; add(new THREE.BoxGeometry(HALF * 2, 0.4, ROW), deck, 0, y - 0.2, z + 0.1); if (k >= 0) for (const s of [-1, 1]) edges.push(M.clone().makeTranslation(s * 8.7, y - 0.03, z - ROW / 2 + 0.09));
    if (k >= (booth ? 0 : -1)) for (let c = -6; c < 6; c++) seats.push([(c + 0.5) * 1.12, y, z]); }
  inst(new THREE.BoxGeometry(2.2, 0.022, 0.02), seatLine, edges);
  add(new THREE.PlaneGeometry(HALF * 2, 5), deck, 0, -DROP * ROWS - 0.36, SCREEN_Z + 1).rotation.x = -Math.PI / 2;
  const cushion = new THREE.MeshLambertMaterial({ color: 0x20241f }), one = new THREE.Vector3(1, 1, 1);
  const part = (geo, mat, x, y, z, rx = 0) => { const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, 0)); return inst(geo, mat, seats.map(p => new THREE.Matrix4().compose(new THREE.Vector3(p[0] + x, p[1] + y, p[2] + z), q, one))); };
  const shell = new THREE.Shape(); [[-.33, -.42], [.33, -.42], [.43, -.2], [.43, .22], [.3, .43], [-.3, .43], [-.43, .22], [-.43, -.2]].forEach((p, i) => i ? shell.lineTo(...p) : shell.moveTo(...p));
  part(new THREE.ExtrudeGeometry(shell, { depth: 0.07, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 2 }), armor, 0, 0.72, 0.38, 0.16);
  part(new RoundedBoxGeometry(0.66, 0.74, 0.15, 3, 0.06), cushion, 0, 0.72, 0.31, 0.16);
  part(new RoundedBoxGeometry(0.74, 0.19, 0.62, 3, 0.06), cushion, 0, 0.42, 0.02, -0.06);
  part(new RoundedBoxGeometry(0.13, 0.09, 0.6, 2, 0.03), armor, 0.56, 0.66, 0.02); part(new THREE.BoxGeometry(0.07, 0.62, 0.42), armor, 0.56, 0.31, 0.05);
  part(new THREE.BoxGeometry(0.012, 0.008, 0.44), seatLine, 0.56, 0.708, 0.0);
  // The C on every seat back, node and all.
  part(new THREE.TorusGeometry(0.075, 0.007, 6, 40, Math.PI * 2 - 1.1).rotateZ(0.55).rotateY(Math.PI).scale(-1, 1, 1), seatLine, 0, 0.8, 0.505, 0.16);
  part(new THREE.SphereGeometry(0.013, 10, 8), seatLine, 0.098, 0.8, 0.505, 0.16); part(new THREE.BoxGeometry(0.07, 0.007, 0.007), seatLine, 0.058, 0.8, 0.505, 0.16);

  // ---- Light ----
  const sky = new THREE.HemisphereLight(0xdfe4e6, 0x23271f, 1), key = new THREE.DirectionalLight(0xf2f5f7, 1), lime = [-1, 1].map(s => { const l = new THREE.PointLight(LIME, 0, 0, 1.6); l.position.set(s * 6.5, 2.2, SCREEN_Z + 2.4); g.add(l); return l; });
  key.position.set(-6, 8, 7); const wash = [-1, 1].map(s => { const l = new THREE.PointLight(0xffffff, 0, 0, 1.4); l.position.set(s * 3.6, 1.4, SCREEN_Z + 1.6); g.add(l); return l; });
  g.add(sky, key);
  let level = 1, show = 1, time = 0, fade = 1; const c = new THREE.Color(), L = new THREE.Color(LIME);
  // presence: 1 is the full theater, 0 is nothing but the screen.
  return { group: g, get presence() { return fade; }, update(dt, want, rgb, pre, presence = 1) {
    fade += Math.sign(presence - fade) * Math.min(Math.abs(presence - fade), dt * 1.8); g.visible = fade > 0.01; if (!g.visible) return;
    time += dt; level += Math.sign(want - level) * Math.min(Math.abs(want - level), dt * 0.4); show += (pre - show) * Math.min(1, dt * 1.6);
    const glow = (0.035 + level * 0.965) * fade, breathe = 1 + Math.sin(time * 1.1) * 0.05 * level;
    sky.intensity = (0.05 + level * 2.6) * fade; key.intensity = level * 2.8 * fade; lime.forEach(l => { l.intensity = level * 9 * breathe * fade; });
    line.color.copy(L).multiplyScalar(glow * breathe); seatLine.color.copy(L).multiplyScalar((0.025 + level * 0.775) * fade); node.material.color.setRGB(.8, 1, .4).multiplyScalar((0.06 + level) * fade); spill.uniforms.k.value = glow * breathe;
    hull.emissiveIntensity = glow * 0.9; stars.material.opacity = (0.25 + level * 0.75) * fade; planet.material.uniforms.k.value = (0.12 + level * 0.88) * fade;
    emblem.material.opacity = show * Math.min(1, fade * 4); emblem.visible = show > 0.01; emblem.position.y = RING_Y + 0.1 + Math.sin(time * 0.7) * 0.05; emblem.rotation.y = Math.sin(time * 0.35) * 0.1;
    c.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace); for (const w of wash) { w.color.lerp(c, Math.min(1, dt * 6)); w.intensity = 46 * fade; }
  } };
}

// The other viewer, as a Ciru android: silver face, graphite shell, light in the ear and visor.
export function buildPerson(color, name) {
  const g = new THREE.Group(), face = new THREE.MeshPhongMaterial({ color: 0x9da39b, specular: 0x8b9484, shininess: 40 }), shell = new THREE.MeshPhongMaterial({ color: 0x20231d, specular: 0x7a8570, shininess: 50 }), lit = new THREE.MeshBasicMaterial({ color });
  const head = new THREE.Group(), put = (geo, mat, x, y, z, p = head) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); p.add(m); return m; };
  const skull = put(new THREE.SphereGeometry(0.105, 32, 24), face, 0, 0, 0.045); skull.scale.set(0.88, 1.2, 1);
  const helm = put(new THREE.SphereGeometry(0.118, 32, 20, 0, 6.2832, 0, 1.75), shell, 0, 0.012, 0.062); helm.scale.set(0.93, 1.16, 1.04); helm.rotation.x = 0.55;
  put(new RoundedBoxGeometry(0.175, 0.05, 0.05, 3, 0.02), shell, 0, 0.012, -0.045); put(new RoundedBoxGeometry(0.15, 0.011, 0.012, 2, 0.005), lit, 0, 0.012, -0.068);
  for (const s of [-1, 1]) { const ear = new THREE.Group(); ear.position.set(s * 0.1, 0.0, 0.055); ear.rotation.y = s * Math.PI / 2; head.add(ear); put(new THREE.CylinderGeometry(0.04, 0.045, 0.024, 28).rotateX(Math.PI / 2), shell, 0, 0, 0, ear); put(new THREE.TorusGeometry(0.024, 0.0035, 8, 32), lit, 0, 0, 0.014, ear); put(new THREE.SphereGeometry(0.007, 12, 8), lit, 0, 0, 0.014, ear); }
  const body = new THREE.Group(); put(new THREE.LatheGeometry([[0, -.34], [.12, -.34], [.14, -.2], [.165, -.02], [.195, .1], [.19, .17], [.15, .215], [.07, .25], [0, .255]].map(p => new THREE.Vector2(...p)), 36), shell, 0, 0, 0, body).scale.z = 0.6;
  for (const s of [-1, 1]) { put(new THREE.SphereGeometry(0.066, 22, 16), shell, s * 0.2, 0.135, 0, body); const upper = put(new THREE.CapsuleGeometry(0.043, 0.2, 6, 16), shell, s * 0.222, -0.03, -0.02, body); upper.rotation.set(-0.35, 0, s * 0.08); }
  put(new RoundedBoxGeometry(0.17, 0.12, 0.03, 3, 0.012), face, 0, 0.1, -0.106, body).rotation.x = -0.12; put(new THREE.TorusGeometry(0.026, 0.0035, 8, 32, 5.2).rotateZ(0.54), lit, 0, 0.1, -0.124, body); put(new THREE.CylinderGeometry(0.045, 0.055, 0.14, 18), face, 0, 0.31, 0, body); put(new THREE.TorusGeometry(0.075, 0.006, 8, 36).rotateX(Math.PI / 2 + 0.25), lit, 0, 0.27, -0.005, body);
  const hands = [0, 1].map(() => { const h = new THREE.Group(); put(new THREE.SphereGeometry(0.043, 18, 14), face, 0, 0, 0, h); put(new THREE.TorusGeometry(0.043, 0.005, 8, 24), lit, 0, 0, 0.012, h); g.add(h); return h; });
  g.add(head, body);
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 72; const x = cv.getContext('2d'); x.font = '500 44px Grotesk, sans-serif'; x.textAlign = 'center'; x.fillStyle = '#eef3e8'; x.fillText(name, 128, 50);
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false })); tag.scale.set(0.28, 0.079, 1); g.add(tag);
  const goal = { h: null, l: null, r: null }, v = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler(), full = new THREE.Color(color); let bright = 1;
  return { group: g, goal, update(dt, lights) {
    if (!goal.h) { g.visible = false; return; }
    g.visible = true; const k = Math.min(1, dt * 14);
    head.position.lerp(v.fromArray(goal.h), k); head.quaternion.slerp(q.fromArray(goal.h, 3), k); e.setFromQuaternion(head.quaternion, 'YXZ');
    body.position.set(head.position.x, head.position.y - 0.47, head.position.z + 0.08); body.rotation.y = e.y * 0.35;
    [goal.l, goal.r].forEach((p, i) => { hands[i].visible = !!p; if (p) hands[i].position.lerp(v.fromArray(p), k); });
    bright += ((lights ? 1 : 0.16) - bright) * Math.min(1, dt * 1.5); lit.color.copy(full).multiplyScalar(bright);
    tag.position.set(head.position.x, head.position.y + 0.24, head.position.z); tag.material.opacity += ((lights ? 0.9 : 0) - tag.material.opacity) * Math.min(1, dt * 3);
  } };
}
