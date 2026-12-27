// Keeps this headset's video on the shared clock.
export class Sync {
  constructor(video, on) {
    this.video = video; this.on = on; this.state = null; this.offset = 0; this.samples = []; this.errs = [];
    this.id = 0; this.sentReady = null; this.ver = -1; this.fixing = false; this.lastJump = 0; this.primed = false; this.src = '';
    this.connect();
    setInterval(() => this.tick(), 100);
    setInterval(() => this.ping(), 2000);
    setInterval(() => this.report(), 2000);
    this.stalls = []; video.addEventListener('waiting', () => { if (this.state?.running && !video.seeking) this.stalls.push(performance.now()); });
    video.addEventListener('error', () => this.log('video error ' + video.error?.code + ' ' + video.error?.message));
  }
  connect() {
    const ws = this.ws = new WebSocket(`wss://${location.host}/sync`);
    ws.onopen = () => { this.samples = []; this.sentReady = null; for (let i = 0; i < 6; i++) setTimeout(() => this.ping(), i * 120); this.on.open?.(); };
    ws.onclose = () => { this.on.lost?.(); setTimeout(() => this.connect(), 1000); };
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.t === 'pong') {
        const now = performance.now(), rtt = now - m.c;
        this.samples.push({ rtt, off: m.s + rtt / 2 - now });
        if (this.samples.length > 20) this.samples.shift();
        this.offset = this.samples.reduce((a, b) => a.rtt <= b.rtt ? a : b).off;
        this.rtt = rtt;
      } else if (m.t === 'state') { this.state = m; this.load(); this.on.state?.(m); }
      else if (m.t === 'bye') { if (this.state) Object.assign(this.state, { want: false, running: false, pos: this.video.currentTime }); this.on.bye?.(); }
      else { if (m.t === 'hello') this.id = m.id; this.on[m.t]?.(m); }
    };
  }
  send(m) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }
  log(msg) { this.send({ t: 'log', msg }); }
  ping() { this.send({ t: 'ping', c: performance.now() }); }
  now() { return performance.now() + this.offset; }
  load() {
    const mv = this.state.movie, src = mv ? `video/${mv.id}` : '';
    if (src && src !== this.src) { this.src = src; this.video.src = src; this.video.load(); }
  }
  // Where the film should be right now.
  target() {
    const s = this.state;
    if (!s) return 0;
    const t = s.pos + (s.running ? Math.max(0, this.now() - s.at) / 1000 : 0);
    return s.movie?.duration ? Math.min(t, s.movie.duration) : t;
  }
  jump(to) { this.video.currentTime = to; this.lastJump = performance.now(); this.errs = []; }
  rate(r) { if (Math.abs(this.video.playbackRate - r) > 0.002) this.video.playbackRate = r; }
  tick() {
    const v = this.video, s = this.state;
    if (!s?.movie || v.readyState < 1) return this.ready(false);
    if (s.ver !== this.ver) { this.ver = s.ver; this.sentReady = null; v.pause(); this.jump(s.pos); return; }
    this.ready(!v.seeking && (v.readyState >= 3 || v.ended) && this.primed);
    if (!this.primed) return;
    if (!s.running) {
      if (!v.paused) v.pause();
      this.rate(1); this.errs = [];
      if (!v.seeking && Math.abs(v.currentTime - s.pos) > 0.3) this.jump(s.pos);
      return;
    }
    if (this.now() < s.at) return;
    if (v.paused && !v.ended) { v.play().catch(e => this.log('play ' + e)); return; }
    if (v.seeking) return;
    this.errs.push(v.currentTime - this.target());
    if (this.errs.length > 5) this.errs.shift();
    if (this.errs.length < 5) return;
    const err = this.err = [...this.errs].sort((a, b) => a - b)[2], mag = Math.abs(err);
    if (mag > 0.6) { if (performance.now() - this.lastJump > 3000) this.jump(this.target() + 0.15); return; }
    // Small drift: run a hair fast or slow until the headsets agree again.
    if (mag > 0.025) this.fixing = true; else if (mag < 0.007) this.fixing = false;
    this.rate(this.fixing ? 1 - Math.sign(err) * Math.min(0.05, Math.max(0.004, mag * 0.35)) : 1);
  }
  ready(r) {
    if (r !== this.sentReady || (!r && performance.now() - (this.sentAt || 0) > 1000)) {
      this.sentReady = r; this.sentAt = performance.now(); this.send({ t: 'ready', ready: r, ver: this.ver });
    }
  }
  report() {
    const v = this.video, q = v.getVideoPlaybackQuality?.();
    this.stalls = this.stalls.filter(t => performance.now() - t < 30000);
    this.send({ t: 'stats', stats: { t: +v.currentTime.toFixed(3), errMs: this.err == null ? null : Math.round(this.err * 1000), rate: +v.playbackRate.toFixed(3), paused: v.paused, rs: v.readyState,
      stalls: this.stalls.length, dropped: q?.droppedVideoFrames, frames: q?.totalVideoFrames, size: [v.videoWidth, v.videoHeight], rttMs: this.rtt && Math.round(this.rtt), ...this.extra } });
  }
}
