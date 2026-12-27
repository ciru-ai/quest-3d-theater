// The remote: a small control panel that floats below the screen.
import * as THREE from 'three';
import { UI } from './look.js';
const W = 1500, H = 570;
export const clock = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); };
export function buildPanel() {
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d'), tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5 * H / W), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false }));
  mesh.renderOrder = 10; mesh.visible = false;
  const B = [
    { id: 'smaller', x: 60, w: 110, t: '−' }, { id: 'bigger', x: 180, w: 110, t: '+' },
    { id: 'back', x: 470, w: 150, t: '−10' }, { id: 'toggle', x: 650, w: 200 }, { id: 'fwd', x: 880, w: 150, t: '+30' },
    { id: 'quieter', x: 1210, w: 110, t: '−' }, { id: 'louder', x: 1330, w: 110, t: '+' },
    { id: 'shelf', x: 60, w: 250, t: 'Videos', low: 1 }, { id: 'room-on', x: 340, w: 250, t: 'Theater on', low: 1 }, { id: 'room-dim', x: 605, w: 190, t: 'Dim', low: 1 }, { id: 'room-off', x: 810, w: 250, t: 'Screen only', low: 1 }, { id: 'kind', x: 1090, w: 350, low: 1 }].map(b => b.low ? { y: 432, h: 92, ...b } : { y: 210, h: 120, ...b });
  const BAR = { id: 'bar', x: 60, y: 104, w: 1380, h: 84 }, KINDS = { '2d': 'Flat picture', sbs: '3D side by side', ou: '3D over-under' };
  // How far along the bar a point on the remote is, even when the hand has drifted off it.
  const along = px => Math.min(1, Math.max(0, ((px / 1.5 + .5) * W - BAR.x) / BAR.w)), barX = f => ((BAR.x + BAR.w * f) / W - .5) * 1.5;
  const hit = uv => { const px = uv.x * W, py = (1 - uv.y) * H; const b = [...B, BAR].find(b => px >= b.x && px <= b.x + b.w && py >= b.y - 8 && py <= b.y + b.h + 8); return b && { id: b.id, f: (px - BAR.x) / BAR.w }; };
  const plate = (...a) => UI.plate(x, ...a), font = (weight, px, f = UI.text) => `${weight} ${px}px ${f}, sans-serif`;
  let key = '';
  function draw(s) {
    const k = JSON.stringify([s.want, Math.floor(s.time), s.dur, s.over?.id, s.over?.id === 'bar' ? s.over.f.toFixed(3) : 0, s.vol, s.size, s.note, s.title, s.room, s.kind, s.drag?.toFixed(4)]);
    if (k === key) return; key = k;
    x.clearRect(0, 0, W, H); x.fillStyle = `rgba(${UI.back},.95)`; plate(0, 0, W, H, 40); x.fill(); x.strokeStyle = UI.edge; x.lineWidth = 3; plate(3, 3, W - 6, H - 6, 38); x.stroke();
    x.textBaseline = 'middle'; x.textAlign = 'left'; x.fillStyle = UI.ink; x.font = font(UI.title, 44, UI.titleFont); x.fillText(s.title || '', 60, 66, 900);
    x.textAlign = 'right'; x.font = font(500, 32); x.fillStyle = s.note ? UI.mark : UI.soft; x.fillText(s.note || `${clock(s.time)} of ${clock(s.dur)}`, 1440, 68);
    const f = s.drag ?? (s.dur ? s.time / s.dur : 0), held = s.drag != null, big = held || s.over?.id === 'bar', t = big ? 24 : 16;
    x.fillStyle = UI.track; x.beginPath(); x.roundRect(BAR.x, 147 - t / 2, BAR.w, t, t / 2); x.fill();
    x.fillStyle = UI.mark; x.beginPath(); x.roundRect(BAR.x, 147 - t / 2, Math.max(t, BAR.w * f), t, t / 2); x.fill();
    x.beginPath(); x.arc(BAR.x + BAR.w * f, 147, held ? 30 : big ? 24 : 18, 0, 7); x.fill();
    if (!held && big) { x.fillStyle = '#fff'; x.fillRect(BAR.x + BAR.w * s.over.f - 2, 124, 4, 46); }
    for (const b of B) {
      const o = s.over?.id === b.id, main = b.id === 'toggle', on = b.id === 'room-' + s.room;
      x.fillStyle = main ? (o ? UI.markOver : UI.mark) : on ? UI.on : o ? UI.over : UI.button; plate(b.x, b.y, b.w, b.h, 22); x.fill(); if (on) { x.strokeStyle = UI.mark; x.lineWidth = 4; x.stroke(); }
      x.fillStyle = main ? UI.onMark : UI.ink; const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      if (main) { if (s.want) { x.fillRect(cx - 24, cy - 28, 16, 56); x.fillRect(cx + 8, cy - 28, 16, 56); } else { x.beginPath(); x.moveTo(cx - 20, cy - 32); x.lineTo(cx + 34, cy); x.lineTo(cx - 20, cy + 32); x.fill(); } }
      else { x.textAlign = 'center'; x.font = b.low ? font(500, 34) : font(600, 46); x.fillText(b.t || KINDS[s.kind] || '', cx, cy + 3); }
    }
    x.textAlign = 'center'; x.font = font(500, 28); x.fillStyle = UI.soft;
    x.fillText('Screen size', 175, 372); x.fillText('Volume ' + Math.round(s.vol * 100), 1325, 372);
    tex.needsUpdate = true;
  }
  return { mesh, hit, draw, along, barX };
}
