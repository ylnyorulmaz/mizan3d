import type { Faction } from '../config/balance.ts';

type Voice = 'kor' | 'crackle' | 'hiss' | 'fire' | 'fireBoom' | 'zap' | 'cannon' | 'boom' | 'shock' | 'burst' | 'capture' | 'steam' | 'rifle' | 'chime' | 'misfire' | 'build' | 'clang' | 'crystal' | 'death' | 'collapse' | 'alert' | 'done' | 'linked' | 'unlinked' | 'click' | 'order' | 'error' | 'victory' | 'defeat' | 'storm';

/** Aynı ses türünün en sık çalma aralığı (sn). */
const GAP: Partial<Record<Voice, number>> = { steam: 0.5, rifle: 0.045, chime: 0.06, misfire: 0.08, build: 0.09, clang: 0.07, crystal: 0.07, death: 0.08, fire: 0.08, fireBoom: 0.06, zap: 0.08, alert: 4, order: 0.08 };

/** Sıfır dosya: her ses Web Audio düğümleriyle anlık sentezlenir. */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private last = new Map<Voice, number>();
  private voices = 0;
  muted = false;
  /** 0–100. */
  volume = 65;
  private get level(): number { return this.muted ? 0 : (this.volume / 100) ** 2 * 1.2; }
  /** Dinleyici: kamera hedefi ve görüş yarıçapı. */
  private lx = 0; private lz = 0; private range = 12;

  /** Tarayıcı politikası gereği ilk kullanıcı hareketinde açılır. */
  unlock(): void {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const c = (this.ctx = new AudioContext());
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 6;
    this.master = c.createGain();
    this.master.gain.value = this.level;
    this.master.connect(comp).connect(c.destination);
    this.noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.wind(); this.burner(); this.resonance();
  }
  setVolume(volume: number, muted: boolean): void {
    this.volume = volume; this.muted = muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.level, this.ctx.currentTime, 0.03);
  }
  listen(x: number, z: number, range: number): void { this.lx = x; this.lz = z; this.range = range; }

  /** Çok kısık rüzgâr yatağı. */
  private wind(): void {
    const c = this.ctx!, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), l = c.createOscillator(), lg = c.createGain();
    s.buffer = this.noise; s.loop = true; f.type = 'lowpass'; f.frequency.value = 260; g.gain.value = 0.035;
    l.frequency.value = 0.09; lg.gain.value = 0.018; l.connect(lg).connect(g.gain);
    s.connect(f).connect(g).connect(this.master); s.start(); l.start();
  }

  private stormGain: GainNode | null = null; private stormK = 0;
  /** Dem Fırtınası yatağı: uzak rüzgâr ve birbirine yakın iki sesin ağır vuruşu; kazancı sıfırken susar. */
  private resonance(): void {
    const c = this.ctx!, g = c.createGain(), s = c.createBufferSource(), f = c.createBiquadFilter(), w = c.createGain(), l = c.createOscillator(), lg = c.createGain();
    s.buffer = this.noise; s.loop = true; f.type = 'bandpass'; f.frequency.value = 420; f.Q.value = 1.4; w.gain.value = 0.16;
    l.frequency.value = 0.17; lg.gain.value = 190; l.connect(lg).connect(f.frequency);
    s.connect(f).connect(w).connect(g); s.start(); l.start();
    for (const [hz, v] of [[110, 0.05], [110.7, 0.05], [165.4, 0.022]] as const) { const o = c.createOscillator(), q = c.createGain(); o.frequency.value = hz; q.gain.value = v; o.connect(q).connect(g); o.start(); }
    g.gain.value = 0; g.connect(this.master); this.stormGain = g;
  }
  storm(k: number): void {
    if (!this.ctx || !this.stormGain || k === this.stormK) return;
    this.stormK = k; this.stormGain.gain.setTargetAtTime(k, this.ctx.currentTime, 0.25);
  }

  private flameGain: GainNode | null = null; private flamePan!: StereoPannerNode; private flameOn = false;
  /** Alev Akışı: süren iki katmanlı süzülmüş gürültü; kazancı sıfırken susar. */
  private burner(): void {
    const c = this.ctx!, s = c.createBufferSource(), lo = c.createBiquadFilter(), mid = c.createBiquadFilter(), mg = c.createGain(), g = c.createGain(), l = c.createOscillator(), lg = c.createGain();
    s.buffer = this.noise; s.loop = true; lo.type = 'lowpass'; lo.frequency.value = 420; mid.type = 'bandpass'; mid.frequency.value = 950; mid.Q.value = 0.6; mg.gain.value = 0.35;
    l.frequency.value = 11; lg.gain.value = 90; l.connect(lg).connect(lo.frequency);
    g.gain.value = 0; this.flamePan = c.createStereoPanner(); this.flameGain = g;
    s.connect(lo).connect(g); s.connect(mid).connect(mg).connect(g); g.connect(this.flamePan).connect(this.master); s.start(); l.start();
  }
  flame(at: { x: number; z: number } | null): void {
    if (!this.ctx || !this.flameGain || (!at && !this.flameOn)) return;
    const t = this.ctx.currentTime, dx = at ? at.x - this.lx : 0, dz = at ? at.z - this.lz : 0;
    this.flameGain.gain.setTargetAtTime(at ? Math.max(0, 1 - (Math.hypot(dx, dz) / this.range) * 0.55) * 0.42 : 0, t, at ? 0.05 : 0.09);
    if (at) this.flamePan.pan.setTargetAtTime(Math.max(-0.8, Math.min(0.8, ((dx - dz) / Math.SQRT2 / this.range) * 0.7)), t, 0.05);
    this.flameOn = !!at;
  }

  play(v: Voice, x?: number, z?: number): void {
    const c = this.ctx;
    if (!c || this.muted || c.state !== 'running') return;
    const t = c.currentTime;
    if (t - (this.last.get(v) ?? -9) < (GAP[v] ?? 0.03) || this.voices > 28) return;
    let vol = 1, pan = 0;
    if (x !== undefined && z !== undefined) {
      const dx = x - this.lx, dz = z - this.lz, d = Math.hypot(dx, dz) / this.range;
      vol = Math.max(0, 1 - d * 0.55);
      if (vol < 0.04) return;
      pan = Math.max(-0.8, Math.min(0.8, ((dx - dz) / Math.SQRT2 / this.range) * 0.7));
    }
    this.last.set(v, t);
    const out = c.createGain(), p = c.createStereoPanner();
    out.gain.value = vol; p.pan.value = pan;
    out.connect(p).connect(this.master);
    this.voices++;
    const len = this.synth(v, out, t, 0.94 + Math.random() * 0.12);
    setTimeout(() => { this.voices--; out.disconnect(); p.disconnect(); }, len * 1000 + 80);
  }

  private hiss(o: AudioNode, t: number, type: BiquadFilterType, f0: number, f1: number, q: number, g: number, a: number, d: number): void {
    const c = this.ctx!, s = c.createBufferSource(), f = c.createBiquadFilter(), e = c.createGain();
    s.buffer = this.noise; f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + a + d);
    e.gain.setValueAtTime(0.0001, t); e.gain.linearRampToValueAtTime(g, t + a); e.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    s.connect(f).connect(e).connect(o);
    s.start(t, Math.random() * 0.5); s.stop(t + a + d + 0.02);
  }
  private tone(o: AudioNode, t: number, type: OscillatorType, f0: number, f1: number, g: number, d: number, a = 0.003): void {
    const c = this.ctx!, s = c.createOscillator(), e = c.createGain();
    s.type = type; s.frequency.setValueAtTime(f0, t); s.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + d);
    e.gain.setValueAtTime(0.0001, t); e.gain.linearRampToValueAtTime(g, t + a); e.gain.exponentialRampToValueAtTime(0.0001, t + d);
    s.connect(e).connect(o); s.start(t); s.stop(t + d + 0.02);
  }

  /** Sesi kurar, süresini döndürür. */
  private synth(v: Voice, o: AudioNode, t: number, k: number): number {
    switch (v) {
      case 'steam': this.hiss(o, t, 'bandpass', 3200 * k, 5200, 0.8, 0.1, 0.08, 0.7); return 0.9;
      case 'rifle':
        this.hiss(o, t, 'lowpass', 5200 * k, 380, 0.7, 0.5, 0.001, 0.13); this.tone(o, t, 'triangle', 190 * k, 48, 0.4, 0.11);
        this.hiss(o, t + 0.03, 'highpass', 4500, 6500, 0.7, 0.07, 0.01, 0.16); return 0.3;
      case 'chime': for (const [m, g, d] of [[1, 0.16, 0.55], [2.01, 0.08, 0.4], [3.98, 0.04, 0.25]] as const) this.tone(o, t, 'sine', 740 * k * m, 700 * k * m, g, d); return 0.6;
      case 'misfire':
        // Boş "tık", metal tıkanma, kısa devre vızıltısı
        this.tone(o, t, 'square', 1500 * k, 700, 0.12, 0.03); this.tone(o, t + 0.04, 'square', 310 * k, 150, 0.2, 0.12); this.tone(o, t + 0.04, 'sawtooth', 437 * k, 210, 0.14, 0.1);
        for (let i = 0; i < 4; i++) this.hiss(o, t + 0.09 + i * 0.035, 'bandpass', 2600 + i * 700, 1800, 9, 0.35, 0.002, 0.022);
        this.hiss(o, t + 0.1, 'lowpass', 900, 200, 0.7, 0.22, 0.03, 0.24); return 0.45;
      case 'cannon': this.hiss(o, t, 'lowpass', 2600, 120, 0.7, 0.75, 0.002, 0.3); this.tone(o, t, 'sine', 130 * k, 34, 0.7, 0.34); this.hiss(o, t + 0.1, 'highpass', 3200, 5200, 0.7, 0.09, 0.04, 0.4); return 0.6;
      case 'boom': this.hiss(o, t, 'lowpass', 1700 * k, 80, 0.7, 0.8, 0.002, 0.5); this.tone(o, t, 'sine', 92 * k, 26, 0.6, 0.42); return 0.6;
      case 'fire':
        // Kabaran alev uğultusu
        this.hiss(o, t, 'lowpass', 240 * k, 900, 0.8, 0.6, 0.12, 0.5); this.hiss(o, t, 'bandpass', 700 * k, 1500, 0.8, 0.16, 0.08, 0.4); this.tone(o, t, 'sine', 62 * k, 105, 0.34, 0.5, 0.08); return 0.7;
      case 'fireBoom': this.hiss(o, t, 'lowpass', 1200 * k, 60, 0.7, 0.85, 0.003, 0.62); this.tone(o, t, 'sine', 78 * k, 24, 0.7, 0.5); this.hiss(o, t + 0.12, 'bandpass', 620, 260, 0.8, 0.2, 0.08, 0.6); return 0.9;
      case 'kor': this.hiss(o, t, 'lowpass', 900 * k, 180, 0.8, 0.5, 0.004, 0.2); this.tone(o, t, 'sine', 150 * k, 55, 0.35, 0.16); return 0.3;
      case 'crackle':
        this.hiss(o, t, 'lowpass', 700, 260, 0.7, 0.26, 0.04, 0.7);
        for (let i = 0; i < 9; i++) this.hiss(o, t + 0.05 + i * 0.085 + Math.random() * 0.05, 'bandpass', 1300 + Math.random() * 1100, 900, 4, 0.12 + Math.random() * 0.12, 0.001, 0.018);
        return 1;
      case 'hiss': this.hiss(o, t, 'bandpass', 4200 * k, 1700, 0.8, 0.26, 0.015, 0.75); return 0.85;
      case 'zap':
        // Bant geçişli kısa çatırtılar; tepe frekansı düşük tutulur ki tırmalamasın.
        this.hiss(o, t, 'bandpass', 2300 * k, 900, 1.6, 0.6, 0.001, 0.07);
        for (let i = 0; i < 5; i++) this.hiss(o, t + 0.045 + i * 0.034 + Math.random() * 0.012, 'bandpass', (2500 - i * 260) * k, 1100, 3, 0.42 - i * 0.06, 0.001, 0.026);
        this.tone(o, t, 'triangle', 210 * k, 60, 0.24, 0.14); return 0.4;
      case 'shock': this.tone(o, t, 'sine', 170 * k, 38, 0.6, 0.4); for (const m of [1, 1.5, 2.4]) this.tone(o, t, 'triangle', 620 * k * m, 210 * m, 0.08, 0.4); return 0.5;
      case 'burst': this.hiss(o, t, 'bandpass', 1400, 4600, 0.9, 0.45, 0.01, 1.4); this.tone(o, t, 'square', 260, 70, 0.14, 0.2); return 1.5;
      case 'capture': [330, 440, 660, 880].forEach((f, i) => this.tone(o, t + i * 0.09, 'sine', f, f, 0.16, 0.5)); return 0.9;
      case 'build': this.tone(o, t, 'triangle', 1250 * k, 820, 0.13, 0.06); this.hiss(o, t, 'bandpass', 2600 * k, 2000, 4, 0.2, 0.001, 0.035); return 0.1;
      case 'clang': for (const m of [1, 1.51, 2.67]) this.tone(o, t, 'square', 330 * k * m, 300 * k * m, 0.06, 0.16); this.hiss(o, t, 'lowpass', 1400, 200, 0.7, 0.35, 0.001, 0.09); return 0.25;
      case 'crystal': for (const m of [1, 1.5]) this.tone(o, t, 'triangle', 980 * k * m, 520 * m, 0.1, 0.2); this.hiss(o, t, 'lowpass', 1100, 180, 0.7, 0.28, 0.001, 0.1); return 0.3;
      case 'death': this.hiss(o, t, 'lowpass', 1500 * k, 140, 0.7, 0.4, 0.004, 0.3); this.tone(o, t, 'sawtooth', 210 * k, 55, 0.12, 0.28); return 0.4;
      case 'collapse': this.hiss(o, t, 'lowpass', 1100, 70, 0.7, 0.9, 0.01, 1.0); this.tone(o, t, 'sine', 95, 28, 0.6, 0.8); for (let i = 0; i < 5; i++) this.tone(o, t + 0.1 + i * 0.09, 'square', 260 + ((i * 83) % 200), 110, 0.05, 0.1); return 1.2;
      case 'alert': this.tone(o, t, 'triangle', 520, 520, 0.22, 0.16); this.tone(o, t + 0.18, 'triangle', 390, 390, 0.22, 0.26); return 0.5;
      case 'done': this.tone(o, t, 'triangle', 392, 392, 0.14, 0.14); this.tone(o, t + 0.1, 'triangle', 587, 587, 0.14, 0.24); return 0.4;
      case 'linked': [392, 494, 587, 784].forEach((f, i) => this.tone(o, t + i * 0.07, 'triangle', f, f, 0.14, 0.24)); this.hiss(o, t + 0.2, 'bandpass', 2500, 5000, 0.8, 0.1, 0.1, 0.5); return 0.9;
      case 'unlinked': [494, 392, 294].forEach((f, i) => this.tone(o, t + i * 0.09, 'triangle', f, f * 0.97, 0.17, 0.2)); this.hiss(o, t, 'highpass', 3000, 1200, 0.8, 0.14, 0.01, 0.6); return 0.8;
      case 'click': this.tone(o, t, 'triangle', 900, 640, 0.07, 0.04); return 0.06;
      case 'order': this.tone(o, t, 'triangle', 480 * k, 620 * k, 0.08, 0.07); return 0.1;
      case 'error': this.tone(o, t, 'square', 180, 140, 0.08, 0.12); return 0.15;
      case 'storm': for (const [m, d] of [[1, 0], [1.5, 0.22], [2.25, 0.44]] as const) this.tone(o, t + d, 'sine', 196 * m, 190 * m, 0.13, 1.1, 0.12); this.hiss(o, t, 'bandpass', 300, 900, 1.2, 0.2, 0.7, 0.9); return 1.7;
      case 'victory': [392, 494, 587, 784, 988].forEach((f, i) => this.tone(o, t + i * 0.14, 'triangle', f, f, 0.2, 0.6)); return 1.5;
      case 'defeat': [392, 349, 311, 233].forEach((f, i) => this.tone(o, t + i * 0.22, 'triangle', f, f * 0.98, 0.2, 0.6)); return 1.6;
    }
  }

  melee(f: Faction, x: number, z: number): void { this.play(f === 'mizan' ? 'clang' : 'crystal', x, z); }
}
