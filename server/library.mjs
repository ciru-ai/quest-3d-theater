// The video folder. Anything dropped in is found, made playable in the headsets, and listed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const VIDEO = /\.(mkv|mk3d|mp4|m4v|mov|avi|ts|m2ts|mts|webm|wmv|mpe?g|flv|ogv|3gp|vob|divx|iso)$/i;
const EVERY = 10, GRID = 10, THUMB = 240;      // seek pictures: one every 10 s, 100 to a sheet
export const STRIP = 16;                       // pictures shown one by one on the desktop while a film is being converted
const even = n => Math.max(2, Math.round(n / 2) * 2);

/* ---- What is this file? ---- */
export function nameOf(rel) {
  const parts = rel.split(/[\\/]/), disc = parts.findIndex(p => /^(BDMV|VIDEO_TS)$/i.test(p));
  const raw = disc > 0 ? parts[disc - 1] : parts.at(-1).replace(/\.[^.]+$/, '').replace(/ 3D (Full|Half)-(SBS|OU)( \d+)?$/, '');
  const m = /^(.*?)[ ._([]+((?:19|20)\d\d)(?!\d)/.exec(raw);
  return { title: (m?.[1] || raw).replace(/[._]+/g, ' ').trim() || raw, year: m?.[1] ? m[2] : '' };
}
// Side by side, over-under, or flat: from the file's own label, then its shape, then its name.
export function kindOf(rel, w, h, tag = '') {
  if (/left_right|right_left|side by side/.test(tag)) return 'sbs';
  if (/top_bottom|bottom_top|top and bottom/.test(tag)) return 'ou';
  if (w / h > 2.8) return 'sbs';
  if (h > 1080 && h / w > 0.9 && h / w < 1.3) return 'ou';
  const n = '.' + rel.toLowerCase().replace(/[^a-z0-9]+/g, '.') + '.';
  if (/\.(h|f|half\.?|full\.?)?(ou|tab|over\.under|top\.(and\.)?bottom)\./.test(n)) return 'ou';
  if (/\.(h|f|half\.?|full\.?)?(sbs|side\.by\.side)\.|\.3d\./.test(n)) return 'sbs';
  return '2d';
}
export function shape(kind, w, h, sar = 1) {
  if (kind === 'sbs') return w / h > 2.8 ? { layout: 'fsbs', aspect: w / 2 / h } : { layout: 'hsbs', aspect: w / h };
  if (kind === 'ou') return w / h < 1.3 ? { layout: 'fou', aspect: w / (h / 2) } : { layout: 'hou', aspect: w / h };
  return { layout: '2d', aspect: w / h * sar };
}
const LABEL = { fsbs: ' 3D Full-SBS', hsbs: ' 3D Half-SBS', fou: ' 3D Full-OU', hou: ' 3D Half-OU' };
const idOf = st => crypto.createHash('sha1').update(`${st.size}:${Math.floor(st.mtimeMs)}`).digest('hex').slice(0, 16);
const leftEye = layout => layout.endsWith('sbs') ? 'crop=iw/2:ih:0:0,' : layout.endsWith('ou') ? 'crop=iw:ih/2:0:0,' : '';

// Surround folded to stereo with the dialogue kept up front.
const FOLD = { 6: ['0.4*BL+0.4*SL', '0.4*BR+0.4*SR'], 7: ['0.35*BL+0.35*SL+0.25*BC', '0.35*BR+0.35*SR+0.25*BC'], 8: ['0.35*BL+0.35*SL', '0.35*BR+0.35*SR'] };
const soundArgs = a => {
  if (!a) return [];
  const f = FOLD[a.channels], pan = f ? `pan=stereo|FL<0.8*FC+0.6*FL+${f[0]}+0.2*LFE|FR<0.8*FC+0.6*FR+${f[1]}+0.2*LFE,volume=1.8,` : '';
  return ['-map', `0:${a.index}`, '-af', pan + 'alimiter=limit=0.95:level=0,aresample=48000', '-ac', '2', '-c:a', 'aac', '-b:a', '320k'];
};
// Only for files the headset can't play or show properly; everything else is passed through untouched.
const TAGS = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
const ENCODERS = [
  ['-c:v', 'hevc_amf', '-usage', 'transcoding', '-quality', 'quality', '-rc', 'cqp', '-qp_i', '17', '-qp_p', '19', '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1'],
  ['-c:v', 'hevc_nvenc', '-preset', 'p6', '-rc', 'vbr', '-cq', '17', '-b:v', '0', '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1'],
  ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p'],
];
// The headset's screen is standard range. HDR10, HLG and Dolby Vision masters are mapped to it here, scene by scene, at full resolution.
const TONE = 'libplacebo=tonemapping=auto:peak_detect=true:colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv:format=yuv420p';
const TONE_CPU = 'zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=mobius:desat=0,zscale=t=bt709:m=bt709:r=tv:d=error_diffusion,format=yuv420p';

export class Library {
  constructor({ dir, cache, ffmpeg = 'ffmpeg', ffprobe = 'ffprobe', disc3d = 'disc3d', log = () => {}, changed = () => {} }) {
    Object.assign(this, { dir, cache, ffmpeg, ffprobe, disc3d, log, changed, items: new Map(), sizes: new Map(), gone: new Map(), done: new Map(), coming: [], last: null, looking: {}, running: new Set(), closed: false });
    fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(cache, { recursive: true });
    this.db = path.join(cache, 'library.json');
    try {
      const d = JSON.parse(fs.readFileSync(this.db, 'utf8')); this.last = d.last; this.done = new Map(d.done || []);
      for (const r of d.items) this.items.set(r.id, { ...r, state: r.state !== 'ready' ? 'waiting' : r.state, note: '', pct: 0, ...(r.missed && { quick: 0, fine: 0, missed: false }) });
    } catch {}
    const kept = new Set([...this.items.values()].map(r => r.pics));
    for (const f of fs.readdirSync(cache)) if (f.includes('.tmp') || (/\.s\d+$/.test(f) && !kept.has(f))) try { fs.rmSync(path.join(cache, f), { recursive: true }); } catch {}
  }
  start() {
    this.scan(); this.timer = setInterval(() => this.scan(), 5000);
  }
  // Ends every converter this library started and leaves no half-made file behind.
  async stop() {
    this.closed = true; clearInterval(this.timer); clearTimeout(this.saving);
    await Promise.all([...this.running].map(c => new Promise(ok => { c.once('close', ok); c.kill(); setTimeout(ok, 3000); })));
    for (const f of fs.readdirSync(this.cache)) if (f.includes('.tmp')) try { fs.rmSync(path.join(this.cache, f), { force: true }); } catch {}
    this.flush();
  }
  save() { if (this.closed) return; clearTimeout(this.saving); this.saving = setTimeout(() => this.flush(), 500); }
  flush() {
    try { fs.writeFileSync(this.db + '.new', JSON.stringify({ last: this.last, done: [...this.done], items: [...this.items.values()].map(({ job, ...r }) => r) })); fs.renameSync(this.db + '.new', this.db); }
    catch (e) { this.log('library not saved', String(e)); }
  }
  touch() { this.save(); this.changed(); }
  at(id, end) { return path.join(this.cache, id + end); }

  /* ---- Finding videos ---- */
  walk(dir = this.dir, out = []) {
    const here = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name); let st; try { st = fs.statSync(p); } catch { continue; }
      if (st.isDirectory()) this.walk(p, out);
      else if (VIDEO.test(e.name) && !(st.size < 4e8 && /\bsample\b/i.test(e.name))) here.push({ p, st });
    }
    // A disc folder holds hundreds of clips; the film is the biggest one.
    const disc = /[\\/](BDMV|VIDEO_TS)([\\/]|$)/i.test(dir + path.sep) && here.length ? [here.reduce((a, b) => a.st.size >= b.st.size ? a : b)] : here;
    out.push(...disc); return out;
  }
  scan() {
    let found; try { found = this.walk(); this.lost = false; } catch (e) { if (!this.lost) { this.lost = true; this.log('cannot read the video folder', String(e)); this.changed(); } return; }
    const seen = new Set(), sizes = new Map(), coming = []; let dirty = false;
    for (const { p, st } of found) {
      // Named by size and time, so renaming or moving a file keeps its place and its preparation.
      const id = idOf(st), rel = path.relative(this.dir, p);
      sizes.set(p, id);
      const r = this.items.get(id);
      if (r) { if (!seen.has(id) && r.rel !== rel) { Object.assign(r, { rel }, nameOf(rel)); dirty = true; } seen.add(id); continue; }
      // Already converted: the finished film stands on its own, whether or not the original is kept.
      if (this.done.has(id)) { if (this.items.has(this.done.get(id))) continue; this.done.delete(id); }
      // Still being copied in: wait until it has stopped changing and can be opened.
      const settled = st.size && this.sizes.get(p) === id && Date.now() - st.mtimeMs >= 8000 && (() => { try { fs.closeSync(fs.openSync(p, 'r')); return true; } catch { return false; } })();
      if (!settled) { coming.push({ ...nameOf(rel), size: st.size }); continue; }
      seen.add(id); dirty = true;
      this.items.set(id, { id, rel, ...nameOf(rel), size: st.size, added: Date.now(), state: 'waiting', note: '', pct: 0, pos: 0, look: 0, sheets: 0 });
      this.log('found', rel);
    }
    this.sizes = sizes; if (JSON.stringify(coming) !== JSON.stringify(this.coming)) { this.coming = coming; this.changed(); }
    for (const [id, r] of this.items) {
      if (seen.has(id)) { this.gone.delete(id); continue; }
      const n = (this.gone.get(id) || 0) + 1; this.gone.set(id, n);
      if (n < 4 || r.state === 'preparing' || Object.values(this.looking).includes(id)) continue;
      this.items.delete(id); this.gone.delete(id); dirty = true; this.log('removed', r.rel);
      for (const f of fs.readdirSync(this.cache)) if (f.startsWith(id)) fs.rm(path.join(this.cache, f), { recursive: true }, () => {});
    }
    if (dirty) this.touch();
    this.prepareNext(); this.lookNext();
  }

  /* ---- Tools ---- */
  run(cmd, args, { onLine, raw, prio, errors, env } = {}) {
    return new Promise((ok, no) => {
      if (this.closed) return no(new Error('closing'));
      const c = spawn(cmd, args, { windowsHide: true, ...(env && { env: { ...process.env, ...env } }), stdio: ['ignore', 'pipe', 'pipe'] }), out = []; let err = ''; this.running.add(c);
      if (prio && c.pid) try { os.setPriority(c.pid, prio); } catch {}
      c.stdout.on('data', d => onLine ? String(d).split('\n').forEach(onLine) : out.push(d));
      c.stderr.on('data', d => { err = (err + d).slice(-1500); });
      c.on('error', e => { this.running.delete(c); no(e); });
      c.on('close', code => { this.running.delete(c); const b = Buffer.concat(out); if (code) no(new Error(err.trim() || `exit ${code}`)); else ok(errors ? err : raw ? b : b.toString()); });
    });
  }
  async probe(file, before = []) { return JSON.parse(await this.run(this.ffprobe, ['-v', 'error', ...before, '-show_streams', '-show_format', '-of', 'json', file])); }

  /* ---- Making a file playable ---- */
  retry(id) { const r = this.items.get(id); if (r?.state !== 'failed') return; r.state = 'waiting'; r.note = ''; r.first = Date.now(); this.touch(); this.prepareNext(); }
  prefer(id) { const r = this.items.get(id); if (r?.state === 'waiting') { r.first = Date.now(); this.touch(); } }
  async prepareNext() {
    if (this.preparing || this.closed) return;
    const r = [...this.items.values()].filter(r => r.state === 'waiting').sort((a, b) => (b.first || 0) - (a.first || 0) || a.size - b.size)[0];
    if (!r) return;
    this.preparing = true; r.state = 'preparing'; r.pct = 0; this.touch();
    const t = Date.now();
    try { await this.prepare(r); r.state = 'ready'; r.note = ''; this.log('ready', r.rel, r.layout, r.direct ? 'as is' : r.how, `${((Date.now() - t) / 1000).toFixed(0)} s`); }
    catch (e) { if (this.closed) return; r.state = 'failed'; r.note = e.plain || (/moov atom not found|ended prematurely|Invalid data found/.test(e.message) ? 'Damaged or unfinished' : "Can't play this file"); this.log('failed', r.rel, String(e.message || e)); }
    r.job = null; this.preparing = false; this.touch(); this.prepareNext(); this.lookNext();
  }
  // A Blu-ray (image or copied folder) or an .mkv with both eyes in it (MVC): where it is, what ffmpeg should open, and the 3D film if there is one.
  async disc(r) {
    const file = path.join(this.dir, r.rel), up = /^(.*?)[\\/]BDMV[\\/]/i.exec(file), iso = /\.iso$/i.test(file);
    if (/\.(mkv|mk3d)$/i.test(file)) return this.run(this.disc3d, ['info', file]).then(o => ({ at: file, open: [file], film: JSON.parse(o) }), e => { if (!/no 3D film|ENOENT/.test(e.message)) this.log('3D check', r.rel, e.message); return null; });
    if (!iso && !(up && fs.existsSync(path.join(up[1], 'BDMV', 'STREAM', 'SSIF')))) return null;
    const at = iso ? file : up[1], open = iso ? ['bluray:' + file] : [file];
    try { const film = JSON.parse(await this.run(this.disc3d, ['info', at])); return { at, film, open: iso ? ['-playlist', String(film.playlist), ...open] : open }; }
    catch (e) {
      if (/still encrypted/.test(e.message)) throw Object.assign(e, { plain: 'This disc copy is still encrypted' });
      if (/not a disc image|no Blu-ray film/.test(e.message)) throw Object.assign(e, { plain: "Can't read this disc image" });
      this.log('no 3D film', r.rel, e.message); return { at, open };
    }
  }
  // The finished film goes into the video folder as an ordinary file and takes over from the original, which can then be deleted.
  settle(r, file) {
    const stem = path.basename(r.rel).replace(/\.[^.]+$/, ''), label = LABEL[r.layout] || '', clean = `${r.title}${r.year ? ` (${r.year})` : ''}`.replace(/[<>:"/\\|?*]/g, '').trim();
    const names = [clean, stem, ...Array.from({ length: 50 }, (_, k) => `${stem}${label} ${k + 2}`)].map((n, k) => (k < 2 ? n + label : n) + '.mp4'), rel = names.find(n => !fs.existsSync(path.join(this.dir, n))), to = path.join(this.dir, rel);
    fs.renameSync(file, to); const st = fs.statSync(to), old = r.id, id = idOf(st);
    for (const f of fs.readdirSync(this.cache)) if (f.startsWith(old) && !f.includes('.tmp')) fs.renameSync(path.join(this.cache, f), path.join(this.cache, id + f.slice(old.length)));
    this.items.delete(old); this.done.set(old, id); if (this.last === old) this.last = id;
    Object.assign(r, { id, rel, size: st.size, direct: true, disc: null, hdr: false, was: r.hdr ? 'HDR' : '', video: 0, pics: r.pics && id + r.pics.slice(old.length) }); this.items.set(id, r); this.touch();
  }
  async prepare(r) {
    const disc = await this.disc(r), src = disc ? disc.open.at(-1) : path.join(this.dir, r.rel), before = disc ? disc.open.slice(0, -1) : [], info = await this.probe(src, before);
    r.disc = disc && { open: disc.open, film: disc.film || null }; r.was = '';
    const v = info.streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic && !['mjpeg', 'png'].includes(s.codec_name)) || info.streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
    if (!v) throw Object.assign(new Error('no picture'), { plain: 'No picture in this file' });
    const sounds = info.streams.filter(s => s.codec_type === 'audio' && s.channels), plainSound = s => !s.disposition?.comment && !/comment/i.test(s.tags?.title || '');
    const a = sounds.find(s => /^en/.test(s.tags?.language || '') && plainSound(s)) || sounds.find(s => s.disposition?.default) || sounds[0];
    const side = v.side_data_list || [], turned = Math.abs(side.find(s => s.rotation)?.rotation || 0) % 180 === 90, spin = side.some(s => s.rotation);
    const [sn, sd] = (v.sample_aspect_ratio || '1:1').split(':').map(Number), sar = sn && sd ? sn / sd : 1;
    Object.assign(r, { video: v.index, codec: v.codec_name, w: turned ? v.height : v.width, h: turned ? v.width : v.height, sar: turned ? 1 / sar : sar, duration: Number(info.format.duration || v.duration || 0) });
    const dolby = side.find(s => /DOVI/i.test(s.side_data_type || '')); r.hdr = !!dolby || /smpte2084|arib-std-b67/.test(v.color_transfer || '');
    r.auto = kindOf(r.rel, r.w, r.h, [v.tags?.stereo_mode, ...side.map(s => s.type)].join(' '));
    Object.assign(r, shape(r.kind || r.auto, r.w, r.h, r.sar));
    if (disc?.film) Object.assign(r, { w: disc.film.width * 2, h: disc.film.height, sar: 1, auto: 'sbs', layout: 'fsbs', aspect: disc.film.width / disc.film.height, duration: disc.film.seconds });
    if (r.duration < 1) throw Object.assign(new Error('no length'), { plain: 'Damaged or unfinished' });
    await this.still(r).catch(e => this.log('no still', r.rel, e.message)); this.touch();

    const eight = v.pix_fmt === 'yuv420p' || v.pix_fmt === 'yuvj420p', ten = v.pix_fmt === 'yuv420p10le', woven = /^(tt|bb|tb|bt)$/.test(v.field_order || '');
    const fits = !spin && !woven && !r.hdr && ((v.codec_name === 'h264' && eight && v.width <= 4096) || (['hevc', 'av1'].includes(v.codec_name) && (eight || ten)) || (v.codec_name === 'vp9' && eight));
    r.direct = fits && /\.(mp4|m4v)$/i.test(src) && /mp4/.test(info.format.format_name) && (v.codec_name !== 'hevc' || v.codec_tag_string === 'hvc1') && (!a || (a.codec_name === 'aac' && a.channels <= 2 && a === sounds[0]));
    if (disc) r.direct = false; r.mbps = Math.round((info.format.bit_rate || 0) / 1e5) / 10;
    if (r.direct) return;
    const disk = fs.statfsSync(this.cache);
    if (disk.bavail * disk.bsize < r.size * (disc?.film ? 2 : 1.1) + 4e9) throw Object.assign(new Error('disk full'), { plain: 'Not enough disk space' });
    const tmp = this.at(r.id, `.tmp${process.pid}.mp4`), tidy = [woven && 'bwdif=mode=send_frame', 'scale=trunc(iw/2)*2:trunc(ih/2)*2'].filter(Boolean).join(',');
    // Dolby Vision profile 5 has its own colours that only the first converter understands.
    const looks = !r.hdr ? [tidy] : [`${tidy},${TONE}`, ...(dolby?.dv_profile === 5 ? [] : [`${tidy},${TONE_CPU}`])];
    const ways = [...(fits ? [['-c:v', 'copy', ...(v.codec_name === 'hevc' ? ['-tag:v', 'hvc1'] : [])]] : []), ...looks.flatMap(f => ENCODERS.map(e => ['-vf', f, '-g', '48', ...e, ...(r.hdr ? TAGS : [])]))];
    // Both eyes decoded and set side by side by disc3d, which starts ffmpeg itself; the sound comes from the same disc.
    const f = disc?.film, late = f ? Math.max(0, Number(v.start_time || 0) - Number(info.format.start_time || 0)) : 0;
    if (f) ways.splice(0, ways.length, ...ENCODERS.map(e => ['-g', '48', ...e, ...TAGS]));
    const command = way => f
      ? [this.disc3d, ['encode', disc.at, this.ffmpeg, '-v', 'error', '-y', '-itsoffset', String(late), '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', `${f.width * 2}x${f.height}`, '-framerate', f.rate, '-i', 'pipe:0', ...disc.open.slice(0, -1), '-i', src, '-map', '0:v', ...soundArgs(a).map(x => x.replace(/^0:/, '1:'))]]
      : [this.ffmpeg, ['-v', 'error', '-nostdin', '-y', '-fflags', '+genpts', ...before, '-i', src, '-map', `0:${v.index}`, ...soundArgs(a)]];
    let fault;
    for (const way of ways) {
      try {
        const with_ = way.includes('copy') ? 'copy' : way[way.indexOf('-c:v') + 1], since = [];
        r.job = { with: with_, eyes: !!f, out: 0, bytes: 0, speed: 0, left: null, strip: 0 }; this.changed();
        const [program, args] = command(way);
        const go = env => this.run(program, [...args, '-map_metadata', '-1', '-map_chapters', '-1', '-sn', '-dn', ...way, '-progress', 'pipe:1', tmp], {
          errors: !!f, env,
          prio: os.constants.priority.PRIORITY_BELOW_NORMAL,
          onLine: l => {
            const [k, v] = l.split('='), j = r.job; if (k === 'total_size' && v > 0) j.bytes = Number(v); if (k !== 'out_time_us' || !(v > 0)) return;
            // How fast it has been going over the last half minute, and so how long is left.
            j.out = v / 1e6; since.push([Date.now(), j.out]); while (since.length > 2 && Date.now() - since[0][0] > 30000) since.shift();
            const took = (Date.now() - since[0][0]) / 1000; if (took > 3) { j.speed = (j.out - since[0][1]) / took; j.left = j.speed > 0 ? Math.max(0, r.duration - j.out) / j.speed : null; }
            this.develop(r);
            const p = Math.min(99, Math.floor(j.out * 100 / r.duration)); if (p > r.pct) { r.pct = p; this.changed(); }
          },
        });
        // A damaged file can lock up the faster decoder; one thread is slower but always gets through.
        const notes = await go().catch(e => { if (!f || !/locked up/.test(e.message)) throw e; this.log('3D decoder locked up, going slower', r.rel); return go({ DISC3D_THREADS: '1' }); });
        const made = await this.probe(tmp), len = Number(made.format.duration);
        if (!(len > r.duration * 0.9)) throw Object.assign(new Error(`only ${len} s of ${r.duration} s came out`), { plain: 'Damaged or unfinished' });
        r.duration = len; r.mbps = Math.round(made.format.bit_rate / 1e5) / 10; if (f) this.log('both eyes', r.rel, notes.trim().split('\n').at(-1));
        r.codec = with_ === 'copy' ? r.codec : /hevc/.test(with_) ? 'hevc' : 'h264'; r.how = way.includes('copy') ? 'repacked' : (f ? 'both eyes from MVC, ' : r.hdr ? 'HDR converted, ' : '') + 're-encoded with ' + way[way.indexOf('-c:v') + 1] + `, ${r.mbps} Mbps`;
        this.settle(r, tmp); return;
      } catch (e) { fault = e; r.pct = 0; if (e.plain || this.closed) break; this.log('attempt failed', r.rel, way.includes('copy') ? 'copy' : way[way.indexOf('-c:v') + 1], String(e.message).slice(0, 300)); }
    }
    fs.rm(tmp, { force: true }, () => {}); throw fault;
  }

  /* ---- Pictures ---- */
  // HDR films are looked at through the same conversion as the film itself.
  source(r) { return { src: r.disc ? r.disc.open.at(-1) : path.join(this.dir, r.rel), before: r.disc ? r.disc.open.slice(0, -1) : [], map: `0:${r.video}`, tone: r.hdr ? TONE + ',' : '', oneEye: !!r.disc?.film }; }
  async frame(r, t, width) {
    const { src, map, tone, before, oneEye } = this.source(r);
    return this.run(this.ffmpeg, ['-v', 'error', '-nostdin', '-ss', String(Math.max(0, t)), ...before, '-i', src, '-map', map, '-frames:v', '1', '-vf', `${tone}${oneEye ? '' : leftEye(r.layout)}scale=${width}:${even(width / r.aspect)}`, '-q:v', '4', '-f', 'mjpeg', '-'], { raw: true, prio: os.constants.priority.PRIORITY_BELOW_NORMAL });
  }
  // One picture for every sixteenth of the film, each made when the conversion gets there.
  async develop(r) {
    const j = r.job; if (this.developing || !j || j.strip >= STRIP || j.out < r.duration * (j.strip + 0.5) / STRIP) return;
    this.developing = true;
    try { this.pictures ??= new Map(); if (this.pictures.id !== r.id) { this.pictures = new Map(); this.pictures.id = r.id; } this.pictures.set(j.strip, await this.frame(r, r.duration * (j.strip + 0.5) / STRIP, 240)); } catch {}
    j.strip++; this.developing = false;
  }
  // Shelf picture: the most colourful, well-lit frame out of 24, ignoring frames with black borders.
  async still(r) {
    const { src, map, tone, before = [], oneEye } = this.source(r), { layout, aspect } = r, crop = oneEye ? '' : leftEye(layout), times = Array.from({ length: 24 }, (_, k) => r.duration * (0.06 + 0.78 * k / 23)), scored = [];
    const look = async t => {
      const px = await this.run(this.ffmpeg, ['-v', 'error', '-nostdin', '-ss', String(t), ...before, '-i', src, '-map', map, '-frames:v', '1', '-vf', `${crop}scale=48:27:flags=area,format=rgb24`, '-f', 'rawvideo', '-'], { raw: true }).catch(() => null);
      if (px?.length !== 3888) return;
      const L = [], C = []; for (let i = 0; i < 3888; i += 3) { L.push((px[i] + px[i + 1] + px[i + 2]) / 3); C.push(Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2])); }
      const mean = L.reduce((a, b) => a + b) / 1296, edge = Math.min(...[1, 46].map(c => { let s = 0; for (let y = 6; y < 21; y++) s += L[y * 48 + c]; return s / 15; }));
      scored.push([Math.sqrt(L.reduce((a, l) => a + (l - mean) ** 2, 0) / 1296) + 0.8 * C.reduce((a, b) => a + b) / 1296 - Math.abs(mean - 95) * 0.3 - (edge < 12 ? 60 : 0), t]);
    };
    await Promise.all([0, 1, 2, 3, 4, 5].map(async () => { while (times.length) await look(times.shift()); }));
    const t = scored.sort((a, b) => b[0] - a[0])[0]?.[1] ?? r.duration * 0.3, tmp = this.at(r.id, '.tmp.jpg');
    await this.run(this.ffmpeg, ['-v', 'error', '-nostdin', '-y', '-ss', String(t), ...before, '-i', src, '-map', map, '-frames:v', '1', '-vf', `${tone}${crop}scale=1280:${even(1280 / aspect)}`, '-q:v', '3', '-update', '1', tmp]);
    fs.renameSync(tmp, this.at(r.id, '.jpg')); r.look = Date.now(); r.eye = layout;
  }
  // The film's average colour four times a second for the room lights, and pictures for seeking.
  // First a quick pass over key frames only: pictures within a minute, up to ten seconds off. Then every frame, for exact ones.
  lookNext() { if (this.closed) return; this.look('quick'); this.look('fine'); }
  async look(pass) {
    if (this.looking[pass]) return;
    const r = [...this.items.values()].find(r => r.state === 'ready' && (pass === 'quick' ? r.quick !== r.layout : r.quick === r.layout && r.fine !== r.layout));
    if (!r) return;
    this.looking[pass] = r.id; const layout = r.layout, { src, map } = this.source(r), name = `${r.id}.s${Date.now()}`, dir = path.join(this.cache, name), t = Date.now();
    try {
      if (r.eye !== layout) await this.still(r);
      fs.mkdirSync(dir);
      const filter = `[${map}]fps=4,tpad=stop_mode=clone:stop_duration=12,${leftEye(layout)}split[a][b];[a]scale=1:1:flags=area,format=rgb24[g];[b]select='not(mod(n,${EVERY * 4}))',scale=${THUMB}:${even(THUMB / r.aspect)}:flags=area,tile=${GRID}x${GRID}[s]`;
      // The video hardware is quicker; the processor always works. "auto" picks a path that fails in a background Windows session.
      const ways = pass === 'quick' ? [['-skip_frame', 'nokey']] : [...(process.platform === 'win32' ? [['-hwaccel', 'd3d11va']] : []), []];
      for (const [n, way] of ways.entries()) try {
        await this.run(this.ffmpeg, ['-v', 'error', '-nostdin', '-y', ...way, '-i', src, '-filter_complex', filter, '-map', '[g]', '-f', 'rawvideo', path.join(dir, 'glow'), '-map', '[s]', '-fps_mode', 'passthrough', '-q:v', '5', '-start_number', '0', path.join(dir, '%d.jpg')],
          { prio: pass === 'quick' ? os.constants.priority.PRIORITY_BELOW_NORMAL : os.constants.priority.PRIORITY_LOW });
        break;
      } catch (e) { if (n === ways.length - 1) throw e; this.log('trying another way', r.rel, String(e.message).slice(0, 200)); }
      const old = r.pics; r.pics = name; r.sheets = fs.readdirSync(dir).filter(f => f.endsWith('.jpg')).length; r.look = Date.now();
      if (old) fs.rm(path.join(this.cache, old), { recursive: true, force: true }, () => {});
      this.log(pass === 'quick' ? 'seek pictures ready' : 'room lights ready', r.rel, `${((Date.now() - t) / 1000).toFixed(0)} s`);
    } catch (e) { if (this.closed) return; r.missed = true; this.log('no seek pictures', pass, r.rel, String(e.message).slice(0, 300)); fs.rm(dir, { recursive: true, force: true }, () => {}); }
    r[pass] = layout; this.looking[pass] = null; this.touch(); this.lookNext();
  }

  /* ---- For the theater ---- */
  view(r) { return r && { id: r.id, title: r.title, year: r.year, layout: r.layout, aspect: r.aspect, duration: r.duration, look: r.look, sheets: r.sheets, every: EVERY, grid: GRID, thumb: [THUMB, even(THUMB / (r.aspect || 1.78))] }; }
  get(id) { return this.items.get(id); }
  first() { const ready = [...this.items.values()].filter(r => r.state === 'ready'); return ready.find(r => r.id === this.last) || ready.sort((a, b) => b.added - a.added)[0] || null; }
  list() { return [...this.items.values()].sort((a, b) => (a.state === 'failed') - (b.state === 'failed') || b.added - a.added).map(r => ({ ...this.view(r), state: r.state, pct: r.pct, note: r.note, pos: Math.round(r.pos || 0) })); }
  // More about each film, for the desktop window.
  desk() {
    const left = new Map(); for (const [p, id] of this.sizes) if (this.done.has(id)) left.set(this.done.get(id), p);
    const near = Object.values(this.looking);
    return this.list().map(m => { const r = this.items.get(m.id), o = left.get(m.id), j = r.job; return { ...m, size: r.size, w: r.w, h: r.h, codec: r.codec, mbps: r.mbps, was: r.was || '', disc: !!r.disc?.film, hdr: !!r.hdr, seeking: near.includes(m.id),
      original: o ? { name: path.relative(this.dir, o), size: Number(this.items.get(m.id) && fs.statSync(o, { throwIfNoEntry: false })?.size) || 0, folder: /[\\/](BDMV|VIDEO_TS)[\\/]/i.test(o) } : null, job: j && { ...j } }; });
  }
  // Only ever deletes the file a finished film was made from, and only while that finished film is really there.
  async dropOriginal(id) {
    const o = this.desk().find(m => m.id === id)?.original, film = this.file(id); if (!o || o.folder || !film) return false;
    const from = path.join(this.dir, o.name); if (from === film || this.done.get(idOf(fs.statSync(from))) !== id) return false;
    const made = await this.probe(film); if (!(Number(made.format.duration) > this.items.get(id).duration * 0.98)) return false;
    fs.rmSync(from); this.log('original deleted', o.name); this.scan(); this.changed(); return true;
  }
  file(id) { const r = this.items.get(id); return r?.state === 'ready' ? path.join(this.dir, r.rel) : null; }
  picture(id, what) { return !this.items.has(id) ? null : what === 'still' ? this.at(id, '.jpg') : path.join(this.cache, this.items.get(id).pics || '-', what); }
  setKind(id, kind) { const r = this.items.get(id); if (!r?.w || !['2d', 'sbs', 'ou'].includes(kind)) return; r.kind = kind; Object.assign(r, shape(kind, r.w, r.h, r.sar)); this.touch(); this.lookNext(); }
  setPos(id, pos) { const r = this.items.get(id); if (!r || Math.abs((r.pos || 0) - pos) < 0.5) return; r.pos = pos; this.save(); }
  resume(id) { const r = this.items.get(id); return r && r.pos > 5 && r.pos < r.duration * 0.97 ? r.pos : 0; }
}
