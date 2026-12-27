// The shelf: every video in the folder, picked from inside the theater. And the little picture that follows the seek bar.
import * as THREE from 'three';
import { clock } from './panel.js';
import { UI } from './look.js';
const W = 1500, H = 830, COLS = 4, PER = 8, CW = 330, CH = 186, GAP = 20, TOP = 130, ROW = 315, font = (w, px) => `${w} ${px}px ${UI.text}, sans-serif`;
export const lengthOf = s => { const m = Math.round(s / 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : m ? `${m} min` : `${Math.round(s)} s`; };
export const about = m => m.state === 'preparing' ? `Getting ready, ${m.pct}%` : m.state === 'waiting' ? 'Next in line' : m.state === 'failed' ? m.note : [m.layout === '2d' ? '2D' : '3D', lengthOf(m.duration)].join(', ');
const surface = (w, h, metres) => {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(metres, metres * h / w), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false })); mesh.visible = false;
  return { x: cv.getContext('2d'), tex, mesh };
};
const cover = (x, img, l, t, w, h) => { const k = Math.max(w / img.width, h / img.height), sw = w / k, sh = h / k; x.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, l, t, w, h); };

export function buildShelf() {
  const { x, tex, mesh } = surface(W, H, 1.5); mesh.renderOrder = 10; x.imageSmoothingQuality = 'high';
  const stills = new Map(); let page = 0, pages = 1, list = [], key = '', loaded = 0;
  const still = m => { if (!m.look) return null; const k = m.id + m.look; let i = stills.get(k); if (!i) { stills.set(k, i = new Image()); i.onload = () => { loaded++; }; i.src = `/still/${m.id}?v=${m.look}`; } return i.complete && i.naturalWidth ? i : null; };
  const spots = () => [{ id: 'close', x: 1230, y: 32, w: 210, h: 76, t: 'Close' }, ...(pages > 1 ? [{ id: 'prev', x: 860, y: 32, w: 90, h: 76, t: '‹' }, { id: 'next', x: 1110, y: 32, w: 90, h: 76, t: '›' }] : []),
    ...list.slice(page * PER, page * PER + PER).map((m, i) => ({ id: 'pick', m, x: 60 + (i % COLS) * (CW + GAP), y: TOP + 16 + Math.floor(i / COLS) * ROW, w: CW, h: 290 }))];
  const hit = uv => { const px = uv.x * W, py = (1 - uv.y) * H; return spots().find(b => px >= b.x - 6 && px <= b.x + b.w + 6 && py >= b.y && py <= b.y + b.h); };
  const fit = (t, w) => { if (x.measureText(t).width <= w) return t; while (t && x.measureText(t + '…').width > w) t = t.slice(0, -1); return t.trimEnd() + '…'; };
  const turn = d => { page = (page + d + pages) % pages; };
  // Open on the page that holds what is playing.
  const show = id => { page = Math.max(0, Math.floor(list.findIndex(m => m.id === id) / PER)); };
  function draw(s) {
    list = s.list; pages = Math.max(1, Math.ceil(list.length / PER)); page = Math.min(page, pages - 1);
    const o = s.over, shown = spots(); shown.forEach(b => b.m && still(b.m));
    const k = JSON.stringify([page, pages, s.now, o?.id, o?.m?.id, loaded, shown.map(b => b.m && [b.m.id, b.m.title, b.m.state, b.m.pct, b.m.pos, b.m.layout, b.m.look])]);
    if (k === key) return; key = k;
    x.clearRect(0, 0, W, H); x.fillStyle = `rgba(${UI.back},.97)`; UI.plate(x, 0, 0, W, H, 40); x.fill(); x.strokeStyle = UI.edge; x.lineWidth = 3; UI.plate(x, 3, 3, W - 6, H - 6, 38); x.stroke();
    x.textBaseline = 'middle'; x.textAlign = 'left'; x.fillStyle = UI.ink; x.font = `${UI.title} 48px ${UI.titleFont}, sans-serif`; x.fillText('Videos', 60, 72);
    if (pages > 1) { x.textAlign = 'center'; x.font = font(500, 30); x.fillStyle = UI.soft; x.fillText(`${page + 1} of ${pages}`, 1030, 72); }
    if (!list.length) { x.font = font(400, 34); x.fillStyle = UI.soft; x.fillText('The folder is empty. Videos you add show up here by themselves.', 60, 400); }
    for (const b of shown) {
      const on = o?.id === b.id && o?.m?.id === b.m?.id;
      if (!b.m) { x.fillStyle = on ? UI.over : UI.button; UI.plate(x, b.x, b.y, b.w, b.h, 18); x.fill(); x.fillStyle = UI.ink; x.textAlign = 'center'; x.font = font(500, b.t.length > 1 ? 32 : 52); x.fillText(b.t, b.x + b.w / 2, b.y + b.h / 2 + (b.t.length > 1 ? 2 : -3)); continue; }
      const m = b.m, img = still(m), ok = m.state === 'ready', now = m.id === s.now;
      x.save(); UI.plate(x, b.x, b.y, CW, CH, 20); x.clip(); x.fillStyle = UI.empty; x.fillRect(b.x, b.y, CW, CH);
      if (img) { x.globalAlpha = ok ? 1 : .35; cover(x, img, b.x, b.y, CW, CH); x.globalAlpha = 1; }
      if (m.state === 'preparing') { x.fillStyle = UI.mark; x.fillRect(b.x, b.y + CH - 8, CW * m.pct / 100, 8); }
      else if (ok && m.pos > 5 && m.pos < m.duration * .97) { x.fillStyle = 'rgba(0,0,0,.6)'; x.fillRect(b.x, b.y + CH - 8, CW, 8); x.fillStyle = UI.ink; x.fillRect(b.x, b.y + CH - 8, CW * m.pos / m.duration, 8); }
      x.restore();
      if (now || (on && ok)) { x.strokeStyle = now ? UI.mark : UI.ink; x.lineWidth = 6; UI.plate(x, b.x, b.y, CW, CH, 20); x.stroke(); }
      x.textAlign = 'left'; x.font = font(500, 30); x.fillStyle = ok ? UI.ink : UI.soft; x.fillText(fit(m.title, CW), b.x, b.y + CH + 34);
      x.font = font(400, 25); x.fillStyle = now || m.state === 'preparing' ? UI.mark : UI.soft; x.fillText(fit(now ? 'On screen now' : about(m), CW), b.x, b.y + CH + 70);
    }
    tex.needsUpdate = true;
  }
  return { mesh, hit, draw, turn, show };
}

// Shows the moment you are about to jump to.
export function buildPeek() {
  const PW = 480, PH = 360, { x, tex, mesh } = surface(PW, PH, .56); mesh.renderOrder = 12;
  const sheets = new Map(); let key = '', loaded = 0;
  const sheet = (m, n) => { const k = `/sheet/${m.id}/${n}?v=${m.look}`; let i = sheets.get(k); if (!i) { if (sheets.size > 11) sheets.delete(sheets.keys().next().value); sheets.set(k, i = new Image()); i.onload = () => { loaded++; }; i.src = k; } return i.complete && i.naturalWidth ? i : null; };
  function draw(m, t) {
    const per = m.grid * m.grid, n = Math.min(Math.round(t / m.every), Math.floor((m.duration - 1) / m.every)), s = Math.floor(n / per), img = m.sheets > s ? sheet(m, s) : null;
    const k = [m.id, n, Math.floor(t), loaded].join(); if (k === key) return; key = k;
    x.clearRect(0, 0, PW, PH); const w = PW - 8, h = Math.min(PH - 78, w * m.thumb[1] / m.thumb[0]), l = 4 + (w - h * m.thumb[0] / m.thumb[1]) / 2, iw = h * m.thumb[0] / m.thumb[1], y = PH - 74 - h;
    if (img) { const [tw, th] = m.thumb, i = n % per; x.fillStyle = UI.frame; x.fillRect(l - 4, y - 4, iw + 8, h + 8); x.drawImage(img, (i % m.grid) * tw, Math.floor(i / m.grid) * th, tw, th, l, y, iw, h); }
    x.font = font(600, 46); const c = clock(t), cw = x.measureText(c).width + 44; x.fillStyle = `rgba(${UI.back},.95)`; UI.plate(x, (PW - cw) / 2, PH - 66, cw, 62, 14); x.fill(); x.fillStyle = UI.ink; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(c, PW / 2, PH - 33);
    tex.needsUpdate = true;
  }
  return { mesh, draw };
}
