import * as THREE from 'three';
import { STATUS, type StatusKind } from '../config/balance.ts';
import { LightPool } from './LightPool.ts';
import { lcg } from './Materials.ts';
import { ParticlePool, TILE, type ParticleOpts } from './ParticlePool.ts';

type RGB = [number, number, number];
export const rgb = (hex: number): RGB => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];

// Kamera açısı sabit olduğundan ekran eksenleri de dünya uzayında sabittir.
export const CAM_ELEV = 0.66;
export const SCREEN_R = new THREE.Vector3(1, 0, -1).normalize();
export const SCREEN_U = new THREE.Vector3(-Math.sin(CAM_ELEV) / Math.SQRT2, Math.cos(CAM_ELEV), -Math.sin(CAM_ELEV) / Math.SQRT2);
const VIEW = new THREE.Vector3().crossVectors(SCREEN_R, SCREEN_U);

/** Her karede yeniden doldurulan dörtgen tamponu — tek çizim çağrısı. */
class QuadBatch {
  readonly mesh: THREE.Mesh;
  private max: number;
  private n = 0;
  private pos: Float32Array; private col: Float32Array; private uv: Float32Array;
  private geo = new THREE.BufferGeometry();

  constructor(max: number, tex: THREE.Texture, depthTest: boolean, order: number) {
    this.max = max;
    this.pos = new Float32Array(max * 12); this.col = new Float32Array(max * 16); this.uv = new Float32Array(max * 8);
    const idx = new Uint32Array(max * 6);
    for (let i = 0; i < max; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    const attr = (a: Float32Array, s: number): THREE.BufferAttribute => new THREE.BufferAttribute(a, s).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', attr(this.pos, 3));
    this.geo.setAttribute('aCol', attr(this.col, 4));
    this.geo.setAttribute('uv', attr(this.uv, 2));
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest, side: THREE.DoubleSide, uniforms: { uTex: { value: tex } },
      vertexShader: 'attribute vec4 aCol; varying vec4 vC; varying vec2 vU; void main(){ vC = aCol; vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec4 vC; varying vec2 vU; uniform sampler2D uTex; void main(){ gl_FragColor = texture2D(uTex, vU) * vC; }',
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
  }
  begin(): void { this.n = 0; }
  quad(p: ArrayLike<number>, c: RGB, a: number, u0 = 0.004, v0 = 0.5, u1 = 0.004, v1 = 0.5): void {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.pos.set(p, i * 12);
    for (let k = 0; k < 4; k++) { const o = i * 16 + k * 4; this.col[o] = c[0]; this.col[o + 1] = c[1]; this.col[o + 2] = c[2]; this.col[o + 3] = a; }
    this.uv.set([u0, v0, u1, v0, u1, v1, u0, v1], i * 8);
  }
  end(): void {
    this.geo.setDrawRange(0, this.n * 6);
    this.mesh.visible = this.n > 0;
    for (const [k, s] of [['position', 12], ['aCol', 16], ['uv', 8]] as const) {
      const a = this.geo.attributes[k] as THREE.BufferAttribute;
      a.clearUpdateRanges(); a.addUpdateRange(0, this.n * s); a.needsUpdate = true;
    }
  }
}

/** Durum rozetlerinin çizimi (64×64 karo, merkez 32,32). */
const BADGE_ART: Record<StatusKind, (g: CanvasRenderingContext2D) => void> = {
  // Çatlak şimşek
  tekleme: (g) => { g.fillStyle = '#8ffcf0'; g.beginPath(); g.moveTo(37, 11); g.lineTo(19, 35); g.lineTo(30, 35); g.lineTo(25, 53); g.lineTo(45, 28); g.lineTo(34, 28); g.fill(); },
  // Basınç göstergesi
  sonumleme: (g) => { g.strokeStyle = '#ffd9a0'; g.lineWidth = 6; g.beginPath(); g.arc(32, 38, 15, Math.PI, 0); g.stroke(); g.strokeStyle = '#ff6a3a'; g.lineWidth = 6; g.beginPath(); g.moveTo(32, 41); g.lineTo(21, 28); g.stroke(); },
  // Aşağı çift ok
  yavaslama: (g) => { g.strokeStyle = '#e6dcff'; g.lineWidth = 7; for (const y of [20, 34]) { g.beginPath(); g.moveTo(20, y); g.lineTo(32, y + 11); g.lineTo(44, y); g.stroke(); } },
  yuksek: (g) => { g.fillStyle = '#ffe08a'; g.beginPath(); g.moveTo(32, 11); g.lineTo(49, 32); g.lineTo(39, 32); g.lineTo(39, 51); g.lineTo(25, 51); g.lineTo(25, 32); g.lineTo(15, 32); g.fill(); },
};
const BADGES = Object.keys(BADGE_ART) as StatusKind[], AW = 512, AH = 128;

/** Tek kanvas atlası: üst satır "TEKLEME" etiketi, alt satır rozetler, solda düz beyaz. */
function atlas(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = AW; c.height = AH;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, 10, 128);
  g.translate(16, 0);
  g.fillStyle = 'rgba(38,20,48,.9)'; g.strokeStyle = '#48D1CC'; g.lineWidth = 4;
  g.beginPath(); g.roundRect(4, 8, 228, 48, 14); g.fill(); g.stroke();
  // Çatlak dişli + şimşek
  g.save(); g.translate(34, 32); g.fillStyle = '#F6A93B';
  for (let i = 0; i < 8; i++) { g.rotate(Math.PI / 4); g.fillRect(-4, -19, 8, 9); }
  g.beginPath(); g.arc(0, 0, 13, 0, 7); g.fill(); g.restore();
  g.fillStyle = '#261430'; g.beginPath(); g.moveTo(38, 15); g.lineTo(26, 35); g.lineTo(34, 35); g.lineTo(30, 50); g.lineTo(43, 29); g.lineTo(35, 29); g.fill();
  g.fillStyle = '#FFD9A0'; g.font = '800 29px system-ui, sans-serif'; g.textBaseline = 'middle';
  g.fillText('TEKLEME', 60, 34, 164);
  BADGES.forEach((k, i) => {
    g.save(); g.translate(i * 64, 64);
    g.beginPath(); g.arc(32, 32, 28, 0, 7); g.fillStyle = 'rgba(26,14,36,.94)'; g.fill(); g.lineWidth = 5; g.strokeStyle = STATUS[k].color; g.stroke();
    BADGE_ART[k](g); g.restore();
  });
  const t = new THREE.CanvasTexture(c);
  t.premultiplyAlpha = false;
  return t;
}

/** Efekt sözlüğü: parçacık + ışık havuzu, zemin işaretleri ve ekran üstü işaretler. */
export class VfxRenderer {
  readonly group = new THREE.Group();
  readonly ground: QuadBatch;
  readonly over: QuadBatch;
  readonly particles = new ParticlePool(SCREEN_R, SCREEN_U);
  readonly lights: LightPool;
  private heightAt: (x: number, z: number) => number;
  private shocks: { x: number; z: number; t: number; r: number }[] = [];
  private tracers: { a: THREE.Vector3; b: THREE.Vector3; t: number }[] = [];
  private fires: { x: number; z: number; t: number; r: number }[] = [];
  private scorches: { x: number; z: number; t: number; dur: number; r: number; seed: number }[] = [];
  private bolts: { p: number[]; t: number; seed: number }[] = [];
  private time = 0; private dt = 0;

  constructor(heightAt: (x: number, z: number) => number, lights: number) {
    this.heightAt = heightAt;
    const tex = atlas();
    this.lights = new LightPool(lights);
    this.ground = new QuadBatch(9000, tex, true, 2);
    this.over = new QuadBatch(1500, tex, false, 10);
    this.group.add(this.ground.mesh, this.particles.mesh, this.over.mesh, this.lights.group);
  }

  emit(o: ParticleOpts): void { this.particles.emit(o); }
  private spray(n: number, f: (r: () => number) => ParticleOpts): void { for (let i = 0; i < n; i++) this.particles.emit(f(Math.random)); }
  /** Kare hızından bağımsız olasılık: saniyede ortalama `perSec` olay. */
  chance(perSec: number): boolean { return Math.random() < perSec * this.dt; }

  begin(dt: number, time: number): void { this.dt = dt; this.time = time; this.ground.begin(); this.over.begin(); this.particles.begin(); }

  /** Tek karelik parıltı. */
  glow(x: number, y: number, z: number, color: number, size: number, a = 1, tile: number = TILE.glow, rot = 0, stretch = 1): void {
    this.particles.flash(x, y, z, color, size, a, tile, rot, stretch);
  }

  end(dt: number): void {
    this.drawTracers(dt);
    this.drawScorches(dt);
    this.drawShocks(dt);
    this.drawBolts(dt);
    this.lights.update(dt);
    this.particles.end(dt);
    this.ground.end(); this.over.end();
  }

  // ───────────── Mizan ─────────────
  steam(x: number, y: number, z: number, big = 1, dark = false): void {
    this.emit({ x: x + (Math.random() - 0.5) * 0.1, y, z, vx: 0.18 + Math.random() * 0.12, vy: 0.5 + Math.random() * 0.25, vz: -0.12, color: dark ? 0x4b3b50 : 0xf3dcc8, size: 0.32 * big, grow: 0.5 * big, life: 1.8 + Math.random(), alpha: dark ? 0.5 : 0.42, drag: 0.3 });
  }
  /** Namlu alevi + 0.06 sn amber ışık + iz. */
  shot(m: { x: number; y: number; z: number }, tx: number, ty: number, tz: number): void {
    const l = Math.hypot(tx - m.x, tz - m.z) || 1, dx = (tx - m.x) / l, dz = (tz - m.z) / l, { x, y, z } = m;
    this.emit({ x, y, z, color: 0xffa632, size: 1.25, grow: -6, life: 0.09, add: true });
    this.emit({ x: x + dx * 0.15, y, z: z + dz * 0.15, color: 0xffe2a0, size: 0.95, life: 0.06, add: true, tile: TILE.star });
    this.spray(4, (r) => ({ x, y, z, vx: dx * (4 + r() * 5) + (r() - 0.5) * 2, vy: r() * 1.6, vz: dz * (4 + r() * 5) + (r() - 0.5) * 2, color: 0xffb84a, size: 0.22, life: 0.12 + r() * 0.1, add: true, tile: TILE.spark }));
    this.spray(2, (r) => ({ x, y, z, vx: dx * 1.1, vy: 0.4 + r() * 0.3, vz: dz * 1.1, color: 0xe6d2c6, size: 0.24, grow: 0.8, life: 0.65, alpha: 0.45, drag: 2 }));
    this.lights.flash(x, y + 0.25, z, 0xff9a35, 15, 0.06, 6.5);
    this.tracers.push({ a: new THREE.Vector3(x, y, z), b: new THREE.Vector3(tx, ty, tz), t: 0 });
  }
  /** 4–6 metalik kıvılcım + beyaz-gri buhar pufu. */
  metalHit(x: number, y: number, z: number): void {
    this.emit({ x, y, z, color: 0xffd79a, size: 0.7, grow: -3, life: 0.08, add: true, tile: TILE.star });
    this.spray(4 + Math.floor(Math.random() * 3), (r) => ({ x, y, z, vx: (r() - 0.5) * 6.5, vy: 1.4 + r() * 2.6, vz: (r() - 0.5) * 6.5, color: r() < 0.6 ? 0xffc566 : 0xfff0d0, size: 0.2, life: 0.22 + r() * 0.16, add: true, gravity: 11, tile: TILE.spark }));
    this.emit({ x, y, z, vy: 0.5, color: 0xe4e0e2, size: 0.28, grow: 0.9, life: 0.5, alpha: 0.42, drag: 1 });
  }
  /** Otomat yumruğu: toz + sıcak parlama. */
  slam(x: number, y: number, z: number): void {
    this.metalHit(x, y + 0.7, z); this.dust(x, y, z, 3);
    this.lights.flash(x, y + 1, z, 0xffa04a, 8, 0.07, 4.5);
  }
  private drawTracers(dt: number): void {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i]!, h = Math.min(1, t.t * 1.5 + 0.25), q = Math.max(0, t.t * 1.6 - 0.6);
      if (t.t >= 1) { this.tracers.splice(i, 1); continue; }
      const { a, b } = t, mx = (k: number): [number, number, number] => [a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k];
      const p = mx(q), r = mx(h), f = 1 - t.t * 0.7;
      this.beam(...p, ...r, 0.17, 0xff8a2a, 0.45 * f);
      this.beam(...p, ...r, 0.055, 0xfff0c4, f);
      this.glow(...r, 0xffc060, 0.42, f);
      t.t += dt / 0.09;
    }
  }

  /** Raylı Batarya ağız alevi: büyük parlama, geriye savrulan buhar. */
  cannon(m: { x: number; y: number; z: number }, tx: number, tz: number): void {
    const l = Math.hypot(tx - m.x, tz - m.z) || 1, dx = (tx - m.x) / l, dz = (tz - m.z) / l, { x, y, z } = m;
    this.emit({ x, y, z, color: 0xff9a35, size: 2.1, grow: -8, life: 0.13, add: true });
    this.emit({ x, y, z, color: 0xffecc0, size: 1.4, life: 0.07, add: true, tile: TILE.star });
    this.spray(8, (r) => ({ x, y, z, vx: dx * (3 + r() * 5) + (r() - 0.5) * 3, vy: 1.5 + r() * 3, vz: dz * (3 + r() * 5) + (r() - 0.5) * 3, color: 0xffb84a, size: 0.26, life: 0.2 + r() * 0.15, add: true, gravity: 6, tile: TILE.spark }));
    this.spray(5, (r) => ({ x, y, z, vx: dx * (0.6 + r()) + (r() - 0.5), vy: 0.5 + r() * 0.6, vz: dz * (0.6 + r()) + (r() - 0.5), color: 0xd9c8c0, size: 0.4, grow: 1, life: 0.9 + r() * 0.4, alpha: 0.5, drag: 1.6 }));
    this.lights.flash(x, y + 0.4, z, 0xff9a35, 22, 0.1, 7.5);
  }
  /** Uçan gülle: kor çekirdek, is kuyruğu, taşınan amber ışık. */
  shell(id: number, x: number, y: number, z: number): void {
    this.glow(x, y, z, 0xff7a20, 0.95); this.glow(x, y, z, 0xffe9c0, 0.34);
    this.lights.follow(id, x, y, z, 0xff8a35, 6, 6);
    for (let n = Math.floor(this.dt * 45 + Math.random()); n > 0; n--) this.emit({ x, y, z, vy: 0.2, color: 0x4a3a44, size: 0.2, grow: 0.5, life: 0.55, alpha: 0.5 });
  }
  /** Gülle patlaması. */
  blast(x: number, y: number, z: number, r: number): void {
    this.fires.push({ x, z, t: 0, r });
    this.emit({ x, y: y + 0.5, z, color: 0xff8a2a, size: r * 2, grow: -8, life: 0.2, add: true });
    this.emit({ x, y: y + 0.5, z, color: 0xfff0d0, size: r * 1.1, life: 0.07, add: true, tile: TILE.star });
    this.spray(13, (q) => ({ x, y: y + 0.3, z, vx: (q() - 0.5) * 9, vy: 2 + q() * 4.5, vz: (q() - 0.5) * 9, color: q() < 0.6 ? 0xffa53a : 0xffdf9a, size: 0.25, life: 0.35 + q() * 0.3, add: true, gravity: 11, tile: TILE.spark }));
    this.spray(6, (q) => ({ x: x + (q() - 0.5) * r, y: y + 0.2, z: z + (q() - 0.5) * r, vx: (q() - 0.5) * 1.4, vy: 0.7 + q(), vz: (q() - 0.5) * 1.4, color: 0x33262f, size: 0.5, grow: 1, life: 0.9 + q() * 0.6, alpha: 0.65, drag: 1.2 }));
    this.dust(x, y, z, 5);
    this.lights.flash(x, y + 1.1, z, 0xff8a35, 26, 0.24, 8);
  }
  /** Kırılan hat: 3 sn süren buhar püskürmesi ya da Dem sızıntısı. */
  rupture(id: number, x: number, y: number, z: number, r: number, left: number, mizan: boolean): void {
    const k = Math.min(1, left * 1.2), c = mizan ? 0xff9a35 : 0x4ff0e6;
    this.ring(x, z, r, 0.06, c, 0.55 * k, 32); this.ring(x, z, r * ((this.time * 1.3) % 1), 0.05, c, 0.35 * k, 28);
    this.lights.follow(-id, x, y + 0.7, z, mizan ? 0xff9a35 : 0x3fe6dc, (4 + Math.sin(this.time * 31) * 1.5) * k, 5);
    for (let n = Math.floor(this.dt * 26 * k + Math.random()); n > 0; n--) {
      const a = Math.random() * 6.28, v = 0.5 + Math.random() * 1.4;
      if (mizan) this.emit({ x, y: y + 0.3, z, vx: Math.cos(a) * v, vy: 1.8 + Math.random() * 2, vz: Math.sin(a) * v, color: Math.random() < 0.35 ? 0x2a1e2c : 0xf3dcc8, size: 0.3, grow: 1, life: 0.9, alpha: 0.55, drag: 1.3 });
      else this.emit({ x: x + Math.cos(a) * 0.3, y: y + 0.1, z: z + Math.sin(a) * 0.3, vx: Math.cos(a) * v, vy: 1.4 + Math.random() * 2, vz: Math.sin(a) * v, color: Math.random() < 0.3 ? 0xb566ff : 0x35d6d0, size: 0.42, grow: -0.3, life: 0.8, alpha: 0.8, add: true, drag: 1.2 });
    }
    if (this.chance(11 * k)) this.spray(3, (q) => ({ x, y: y + 0.3, z, vx: (q() - 0.5) * 6, vy: 1.5 + q() * 3, vz: (q() - 0.5) * 6, color: mizan ? 0xffc066 : 0x9ffff4, size: 0.22, life: 0.3 + q() * 0.2, add: true, gravity: 9, tile: TILE.spark }));
  }

  // ───────────── Emanet ─────────────
  /** Uçan Dem mermisi: üç katmanlı çekirdek, kuyruk ve onunla taşınan ışık. */
  orb(id: number, x: number, y: number, z: number): void {
    const k = 1 + Math.sin(this.time * 38 + id) * 0.12;
    this.glow(x, y, z, 0x1fb8c8, 1.5 * k);
    this.glow(x, y, z, 0xe8b04a, 0.8, 0.85, TILE.star, this.time * 9 + id);
    this.glow(x, y, z, 0xd8fff8, 0.42 * k);
    this.lights.follow(id, x, y + 0.15, z, 0x3fe6dc, 6.5, 6.5);
    for (let n = Math.floor(this.dt * 75 + Math.random()); n > 0; n--)
      this.emit({ x: x + (Math.random() - 0.5) * 0.12, y: y + (Math.random() - 0.5) * 0.12, z: z + (Math.random() - 0.5) * 0.12, vy: 0.2, color: Math.random() < 0.25 ? 0xe8b04a : 0x35d6d0, size: 0.46, grow: -1.5, life: 0.3, add: true, alpha: 0.75 });
  }
  cast(x: number, y: number, z: number): void {
    this.emit({ x, y, z, color: 0x35d6d0, size: 0.9, grow: -3, life: 0.16, add: true });
    this.emit({ x, y, z, color: 0xffd98a, size: 0.8, life: 0.09, add: true, tile: TILE.star });
  }
  /** Nöbet Taşı'nın ağır küresi. */
  sentinelOrb(id: number, x: number, y: number, z: number): void {
    this.orb(id, x, y, z);
    this.glow(x, y, z, 0x7a4dff, 2.1, 0.55);
    for (let i = 0; i < 2; i++) { const a = this.time * 8 + i * Math.PI; this.glow(x + Math.cos(a) * 0.42, y, z + Math.sin(a) * 0.42, 0xffcf70, 0.36, 0.9); }
  }
  /** Golem vuruşu: yerde yayılan çift Dem şok dalgası. */
  demShock(x: number, y: number, z: number, r: number): void {
    this.shocks.push({ x, z, t: 0, r }, { x, z, t: -0.25, r: r * 0.75 });
    this.emit({ x, y: y + 0.5, z, color: 0x4ff0e6, size: 2.2, grow: -7, life: 0.18, add: true });
    this.spray(9, (q) => { const a = q() * 6.28, v = 3 + q() * 3; return { x, y: y + 0.25, z, vx: Math.cos(a) * v, vy: 0.8 + q() * 1.8, vz: Math.sin(a) * v, color: q() < 0.4 ? 0xb566ff : 0x4ff0e6, size: 0.26, life: 0.3 + q() * 0.2, add: true, gravity: 6, tile: TILE.spark }; });
    this.dust(x, y, z, 4);
    this.lights.flash(x, y + 1, z, 0x5fd8ff, 13, 0.2, 7);
  }

  /** İsabet: şok halkası + parlama + yükselen zerreler. */
  demHit(x: number, y: number, z: number, groundY: number): void {
    this.shocks.push({ x, z, t: 0, r: 1.5 });
    this.emit({ x, y, z, color: 0x4ff0e6, size: 1.5, grow: -5, life: 0.16, add: true });
    this.emit({ x, y, z, color: 0xffffff, size: 0.9, life: 0.06, add: true, tile: TILE.star });
    this.spray(6, (r) => ({ x, y, z, vx: (r() - 0.5) * 4.6, vy: 0.8 + r() * 2, vz: (r() - 0.5) * 4.6, color: r() < 0.3 ? 0xffcf70 : 0x4ff0e6, size: 0.2, life: 0.28 + r() * 0.18, add: true, gravity: 5, tile: TILE.spark }));
    this.lights.flash(x, groundY + 1, z, 0x3fe6dc, 9, 0.18, 6);
  }
  /** Muhafız vuruşu: rün parıltısı. */
  runeHit(x: number, y: number, z: number): void {
    this.shocks.push({ x, z, t: 0.15, r: 1 });
    this.emit({ x, y: y + 0.8, z, color: 0xffcf70, size: 0.9, grow: -3, life: 0.1, add: true, tile: TILE.star });
    this.spray(4, (r) => ({ x, y: y + 0.8, z, vx: (r() - 0.5) * 5, vy: 1 + r() * 2, vz: (r() - 0.5) * 5, color: r() < 0.5 ? 0xffcf70 : 0x4ff0e6, size: 0.18, life: 0.25 + r() * 0.12, add: true, gravity: 8, tile: TILE.spark }));
    this.dust(x, y, z, 1);
    this.lights.flash(x, y + 1, z, 0x5fe0c8, 6, 0.08, 4.5);
  }
  // ───────────── Kıvılcım Arabası ─────────────
  /** Kesintisiz alev şeridi: dalgalanan çekirdek, sürüklenen parçacıklar ve şerit boyunca gezinen ışık. */
  flame(id: number, m: { x: number; y: number; z: number }, dx: number, dz: number, len: number): void {
    const t = this.time;
    let px = m.x, py = m.y, pz = m.z;
    for (let i = 0; i < 15; i++) {
      const k = i / 14, s = k * len, w = Math.sin(t * 21 - k * 9 + id) * 0.13 * k, y = m.y - 0.35 * k * k + Math.sin(t * 17 - k * 7) * 0.05 * k;
      const x = m.x + dx * s - dz * w, z = m.z + dz * s + dx * w;
      this.glow(x, y, z, k < 0.25 ? 0xffc24a : 0xff6a1a, 0.4 + k * 0.95, 0.7 - k * 0.2);
      // Kesintisiz şerit: dış alev, sarı gövde, beyaz öz
      if (i) { this.beam(px, py, pz, x, y, z, 0.2 + k * 0.55, 0xff6418, 0.5 - k * 0.3); this.beam(px, py, pz, x, y, z, 0.13 + k * 0.26, 0xffb43a, 0.85 - k * 0.6); if (k < 0.7) this.beam(px, py, pz, x, y, z, 0.07 + k * 0.08, 0xfff3cc, 1 - k * 1.3); }
      px = x; py = y; pz = z;
    }
    for (let n = Math.floor(this.dt * 80 + Math.random()); n > 0; n--) {
      const q = Math.random(), side = q < 0.5 ? 0.11 : -0.11, v = len / 0.42, j = (Math.random() - 0.5) * 1.5;
      this.emit({ x: m.x - dz * side, y: m.y, z: m.z + dx * side, vx: dx * v - dz * j, vy: (Math.random() - 0.35) * 0.9, vz: dz * v + dx * j, color: Math.random() < 0.55 ? 0xff6418 : 0xffb43a, size: 0.26, grow: 1.7, life: 0.3 + Math.random() * 0.16, alpha: 0.8, add: true });
    }
    if (this.chance(9)) this.emit({ x: m.x + dx * len, y: m.y - 0.1, z: m.z + dz * len, vx: dx, vy: 0.9, vz: dz, color: 0x2e2228, size: 0.4, grow: 0.8, life: 0.7, alpha: 0.45, drag: 1 });
    const p = len * (0.55 + 0.25 * Math.sin(t * 13 + id));
    this.lights.follow(1e6 + id, m.x + dx * p, m.y + 0.35, m.z + dz * p, 0xff7a28, 8 + Math.sin(t * 37) * 1.5, 6.5, 1);
  }
  /** Boşalan depodan beyaz buhar. */
  vent(x: number, y: number, z: number, dx: number, dz: number): void {
    this.spray(2, (r) => ({ x, y, z, vx: dx * (0.8 + r()) + (r() - 0.5) * 0.9, vy: 0.7 + r() * 0.8, vz: dz * (0.8 + r()) + (r() - 0.5) * 0.9, color: 0xf6f0ee, size: 0.22, grow: 1, life: 0.6 + r() * 0.3, alpha: 0.55, drag: 1.6 }));
  }
  /** Uçan kor kapsülü. */
  kor(x: number, y: number, z: number): void {
    this.glow(x, y, z, 0xff5a18, 0.95); this.glow(x, y, z, 0xffe0a0, 0.36);
    for (let n = Math.floor(this.dt * 40 + Math.random()); n > 0; n--) this.emit({ x, y, z, vy: 0.3, color: Math.random() < 0.7 ? 0xff7a20 : 0xffc24a, size: 0.32, grow: -0.9, life: 0.28, add: true, alpha: 0.8 });
  }
  korLand(x: number, y: number, z: number, light: boolean): void {
    this.emit({ x, y: y + 0.3, z, color: 0xff8a2a, size: 1.7, grow: -6, life: 0.2, add: true });
    this.spray(6, (q) => ({ x, y: y + 0.2, z, vx: (q() - 0.5) * 5, vy: 1.5 + q() * 2.5, vz: (q() - 0.5) * 5, color: 0xffb04a, size: 0.2, life: 0.3 + q() * 0.2, add: true, gravity: 9, tile: TILE.spark }));
    if (light) this.lights.flash(x, y + 0.8, z, 0xff8a35, 11, 0.16, 5);
  }
  /** Yanan duvar parçası; ışığı yalnız ilk parça taşır. */
  wall(id: number, x: number, y: number, z: number, r: number, left: number, light: boolean): void {
    const k = Math.min(1, left * 1.4), t = this.time;
    this.ring(x, z, r * 1.15, r * 1.13, 0x1c1014, 0.2 * k, 16, 0.1); this.ring(x, z, r * 0.8, r * 0.78, 0xff5a18, (0.34 + 0.08 * Math.sin(t * 11 + id)) * k, 14, 0.12);
    // Yükselen alev dilleri: dikine uzatılmış, titreyen parıltılar
    for (let i = 0; i < 5; i++) {
      const a = i * 1.257 + id, f = 0.8 + 0.3 * Math.sin(t * (12 + i) + i * 2.3 + id), h = (i % 2 ? 0.85 : 1.15) * f * k, w = Math.PI / 2 + Math.sin(t * 9 + i * 1.7 + id) * 0.14;
      const fx = x + Math.cos(a) * r * 0.62, fz = z + Math.sin(a) * r * 0.62;
      this.glow(fx, y + h * 0.5, fz, 0xff5a14, 0.62 * k, 1, TILE.glow, w, h * 2.4); this.glow(fx, y + h * 0.36, fz, 0xffb43a, 0.4 * k, 1, TILE.glow, w, h * 2.2); this.glow(fx, y + h * 0.22, fz, 0xfff0c0, 0.22 * k, 0.9, TILE.glow, w, h * 1.8);
    }
    for (let n = Math.floor(this.dt * 20 * k + Math.random()); n > 0; n--) {
      const a = Math.random() * 6.28, d = Math.sqrt(Math.random()) * r;
      this.emit({ x: x + Math.cos(a) * d, y: y + 0.12, z: z + Math.sin(a) * d, vy: 1.5 + Math.random() * 1.1, color: Math.random() < 0.6 ? 0xff6418 : 0xffb43a, size: 0.55, grow: -0.9, life: 0.34 + Math.random() * 0.22, alpha: 0.85, add: true });
    }
    if (this.chance(2.5 * k)) this.emit({ x, y: y + 0.8, z, vy: 0.9, color: 0x2e2228, size: 0.35, grow: 0.7, life: 0.9, alpha: 0.4 });
    if (light) this.lights.follow(2e6 + id, x, y + 0.7, z, 0xff7a28, (6 + Math.sin(t * 23 + id)) * k, 6);
  }

  // ───────────── Arif ─────────────
  fireCast(x: number, y: number, z: number): void {
    this.emit({ x, y, z, color: 0xff7a20, size: 1.9, grow: -5, life: 0.22, add: true });
    this.emit({ x, y, z, color: 0xffe2a0, size: 1.3, life: 0.1, add: true, tile: TILE.star });
    this.spray(8, (r) => ({ x, y, z, vx: (r() - 0.5) * 4, vy: r() * 2.5, vz: (r() - 0.5) * 4, color: r() < 0.5 ? 0xff8a2a : 0xffd070, size: 0.24, life: 0.25 + r() * 0.2, add: true, gravity: 3, tile: TILE.spark }));
  }
  /** Uçan ateş topu: dört katmanlı çekirdek, alev ve is kuyruğu, taşınan turuncu ışık. */
  fireball(id: number, x: number, y: number, z: number): void {
    const t = this.time, k = 1 + Math.sin(t * 34 + id) * 0.1;
    this.glow(x, y, z, 0xff4a12, 2.5 * k, 0.7); this.glow(x, y, z, 0xff8a22, 1.5 * k);
    this.glow(x, y, z, 0xffc24a, 1.25, 0.9, TILE.star, t * 7 + id); this.glow(x, y, z, 0xfff3cc, 0.66 * k);
    this.lights.follow(id, x, y + 0.2, z, 0xff7a28, 11, 8, 1);
    for (let n = Math.floor(this.dt * 95 + Math.random()); n > 0; n--) {
      const j = (): number => (Math.random() - 0.5) * 0.3;
      this.emit({ x: x + j(), y: y + j(), z: z + j(), vx: j() * 2, vy: 0.5 + Math.random() * 0.5, vz: j() * 2, color: Math.random() < 0.6 ? 0xff6a1a : 0xffb83a, size: 0.62, grow: -1.4, life: 0.24 + Math.random() * 0.16, add: true, alpha: 0.85 });
    }
    for (let n = Math.floor(this.dt * 26 + Math.random()); n > 0; n--) this.emit({ x, y, z, vy: 0.45, color: 0x32242c, size: 0.3, grow: 0.7, life: 0.55, alpha: 0.5, drag: 1 });
  }
  fireBlast(x: number, y: number, z: number, r: number, scorch: number): void {
    this.fires.push({ x, z, t: 0, r: r * 1.15 }, { x, z, t: -0.2, r: r * 0.8 });
    this.scorches.push({ x, z, t: 0, dur: scorch, r, seed: Math.random() * 100 });
    this.emit({ x, y: y + 0.6, z, color: 0xff6a1a, size: r * 2.3, grow: -7, life: 0.26, add: true });
    this.emit({ x, y: y + 0.6, z, color: 0xfff0c0, size: r * 1.3, life: 0.08, add: true, tile: TILE.star });
    // Dışa açılan alev dilleri, kıvılcım ve is
    this.spray(16, (q) => { const a = q() * 6.28, v = 2 + q() * 3.4; return { x, y: y + 0.25, z, vx: Math.cos(a) * v, vy: 0.8 + q() * 2.2, vz: Math.sin(a) * v, color: q() < 0.55 ? 0xff6a1a : 0xffb83a, size: 0.8, grow: -1.4, life: 0.32 + q() * 0.22, add: true, drag: 2.6 }; });
    this.spray(12, (q) => ({ x, y: y + 0.3, z, vx: (q() - 0.5) * 9, vy: 2.5 + q() * 4, vz: (q() - 0.5) * 9, color: q() < 0.6 ? 0xffa53a : 0xffe2a0, size: 0.24, life: 0.4 + q() * 0.3, add: true, gravity: 11, tile: TILE.spark }));
    this.spray(6, (q) => ({ x: x + (q() - 0.5) * r, y: y + 0.3, z: z + (q() - 0.5) * r, vy: 0.9 + q() * 0.8, color: 0x2a1c22, size: 0.5, grow: 0.9, life: 0.9 + q() * 0.5, alpha: 0.6, drag: 1 }));
    this.lights.flash(x, y + 1.2, z, 0xff7a28, 20, 0.32, 8.5, 1);
  }
  /** Yanık izi: koyu leke, sönen kor çatlakları ve kıvılcım. */
  private drawScorches(dt: number): void {
    for (let i = this.scorches.length - 1; i >= 0; i--) {
      const s = this.scorches[i]!, k = 1 - s.t / s.dur;
      if (k <= 0) { this.scorches.splice(i, 1); continue; }
      const heat = k * k * (0.8 + 0.2 * Math.sin(this.time * 7 + s.seed)), r = s.r * 0.72;
      for (const q of [1, 0.78, 0.5]) this.ring(s.x, s.z, r * q, r * q - 0.02, 0x1c1014, 0.24 * Math.min(1, k * 2.2), 20, 0.1);
      this.ring(s.x, s.z, r * 0.62, r * 0.6, 0xff5a18, 0.2 * heat, 18, 0.11); this.ring(s.x, s.z, r * 0.36, r * 0.34, 0xff8a2a, 0.3 * heat, 16, 0.12);
      for (let c = 0; c < 7; c++) {
        const a = s.seed + c * 0.9, b = a + Math.sin(s.seed + c * 5) * 0.5, m = r * (0.4 + 0.12 * Math.sin(c * 3 + s.seed)), e = r * (0.8 + 0.18 * Math.sin(c * 7 + s.seed));
        const mx = s.x + Math.cos(a) * m, mz = s.z + Math.sin(a) * m;
        this.line(s.x, s.z, mx, mz, 0.1, 0xffa540, heat); this.line(mx, mz, s.x + Math.cos(b) * e, s.z + Math.sin(b) * e, 0.06, 0xff6a22, heat);
      }
      if (this.chance(8 * k)) { const a = Math.random() * 6.28, d = Math.random() * r, x = s.x + Math.cos(a) * d, z = s.z + Math.sin(a) * d; this.emit({ x, y: this.heightAt(x, z) + 0.1, z, vy: 0.7 + Math.random() * 0.6, color: 0xff9a35, size: 0.17, life: 0.6, add: true }); }
      s.t += dt;
    }
  }
  /** Zincir yıldırım: `p` asa ucundan başlayıp çarpılan birimleri gezen x,y,z dizisi. */
  lightning(p: number[]): void {
    this.bolts.push({ p, t: 0, seed: Math.random() * 1000 });
    for (let i = 0; i < p.length; i += 3) {
      const [x, y, z] = [p[i]!, p[i + 1]!, p[i + 2]!];
      this.emit({ x, y, z, color: 0x6fc8ff, size: i ? 1.5 : 1.1, grow: -4, life: 0.22, add: true });
      this.emit({ x, y, z, color: 0xffffff, size: 0.95, life: 0.1, add: true, tile: TILE.star });
      if (i) this.spray(7, (r) => ({ x, y, z, vx: (r() - 0.5) * 7, vy: 0.6 + r() * 3, vz: (r() - 0.5) * 7, color: r() < 0.5 ? 0xe8f8ff : 0x5fd0ff, size: 0.22, life: 0.18 + r() * 0.2, add: true, gravity: 8, tile: TILE.spark }));
    }
    const n = p.length;
    this.lights.flash(p[3]!, p[4]! + 0.6, p[5]!, 0x5fc8ff, 13, 0.16, 7, 1);
    if (n > 6) this.lights.flash(p[n - 3]!, p[n - 2]! + 0.6, p[n - 1]!, 0x48e0e0, 8, 0.2, 6, 1);
  }
  // ───────────── Destek birimleri ─────────────
  /** Paratonerin emdiği yıldırım: bakır kıvılcım, direkten toprağa inen halka. */
  absorb(x: number, y: number, z: number): void {
    this.shocks.push({ x, z, t: 0, r: 1.8 }); this.fires.push({ x, z, t: 0, r: 1.3 });
    this.emit({ x, y: y + 2.6, z, color: 0xff9a4a, size: 1.7, grow: -5, life: 0.24, add: true });
    this.spray(16, (r) => ({ x, y: y + 2.5 - r() * 1.4, z, vx: (r() - 0.5) * 6, vy: 0.5 + r() * 2.4, vz: (r() - 0.5) * 6, color: r() < 0.65 ? 0xff9a4a : 0xffe2b0, size: 0.22, life: 0.35 + r() * 0.25, add: true, gravity: 9, tile: TILE.spark }));
    this.lights.flash(x, y + 1.6, z, 0xff9a55, 12, 0.2, 6, 1);
  }
  /** Şifacının yumuşak turkuaz huzmesi. */
  healBeam(id: number, a: { x: number; y: number; z: number }, x: number, y: number, z: number): void {
    const t = this.time, k = 0.8 + 0.2 * Math.sin(t * 5 + id);
    let px = a.x, py = a.y, pz = a.z;
    for (let i = 1; i <= 8; i++) {
      const q = i / 8, s = Math.sin(q * Math.PI), w = Math.sin(t * 4 - q * 7 + id) * 0.1 * s, bx = a.x + (x - a.x) * q + w, by = a.y + (y - a.y) * q + s * 0.45, bz = a.z + (z - a.z) * q - w;
      this.beam(px, py, pz, bx, by, bz, 0.3, 0x35d6d0, 0.2 * k); this.beam(px, py, pz, bx, by, bz, 0.09, 0xc9fff2, 0.6 * k);
      px = bx; py = by; pz = bz;
    }
    const f = (t * 1.4 + id * 0.37) % 1;
    this.glow(a.x + (x - a.x) * f, a.y + (y - a.y) * f + Math.sin(f * Math.PI) * 0.45, a.z + (z - a.z) * f, 0xffe6a8, 0.36, 0.9);
    this.glow(x, y, z, 0x35d6d0, 1.1, 0.28 * k);
    if (this.chance(6)) this.emit({ x: x + (Math.random() - 0.5) * 0.7, y: y - 0.4, z: z + (Math.random() - 0.5) * 0.7, vy: 0.9, color: Math.random() < 0.3 ? 0xffe0a0 : 0x7ff5ea, size: 0.24, life: 0.7, add: true, tile: TILE.star });
  }
  /** Tamamlanan yükseltme: binadan yükselen ışık sütunu. */
  upgraded(x: number, y: number, z: number, color: number): void {
    this.shocks.push({ x, z, t: 0, r: 3 });
    this.spray(26, (r) => { const a = r() * 6.28, d = 0.6 + r(); return { x: x + Math.cos(a) * d, y: y + r() * 2, z: z + Math.sin(a) * d, vy: 1.8 + r() * 2.4, color: r() < 0.4 ? 0xffe6b0 : color, size: 0.34, life: 0.8 + r() * 0.6, add: true, tile: r() < 0.4 ? TILE.star : TILE.glow }; });
    this.lights.flash(x, y + 2.4, z, color, 16, 0.6, 9);
  }

  private drawBolts(dt: number): void {
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i]!, k = 1 - b.t / 0.3;
      if (k <= 0) { this.bolts.splice(i, 1); continue; }
      // Şekil saniyede ~25 kez değişir: çatırtılı titreşim.
      const rnd = lcg(Math.floor(b.seed + b.t * 25) * 7919 + 13), a = 0.35 + 0.65 * k;
      for (let s = 0; s + 5 < b.p.length; s += 3) {
        const [ax, ay, az, bx, by, bz] = b.p.slice(s, s + 6) as [number, number, number, number, number, number];
        const n = Math.max(4, Math.min(9, Math.round(Math.hypot(bx - ax, bz - az) * 1.8)));
        let px = ax, py = ay, pz = az;
        for (let q = 1; q <= n; q++) {
          const t = q / n, w = q < n ? 0.5 : 0, j = (): number => (rnd() - 0.5) * w;
          const x = ax + (bx - ax) * t + j(), y = ay + (by - ay) * t + Math.sin(t * Math.PI) * 0.35 + j(), z = az + (bz - az) * t + j();
          this.beam(px, py, pz, x, y, z, 0.34, 0x2f9cff, 0.3 * a); this.beam(px, py, pz, x, y, z, 0.15, 0x6fe0ff, 0.8 * a); this.beam(px, py, pz, x, y, z, 0.06, 0xffffff, a);
          if (w && rnd() < 0.35) this.beam(x, y, z, x + (rnd() - 0.5) * 1.1, y + (rnd() - 0.6) * 0.8, z + (rnd() - 0.5) * 1.1, 0.06, 0xa8ecff, 0.75 * a);
          px = x; py = y; pz = z;
        }
        this.glow(bx, by, bz, 0x9fe4ff, 0.9 * k, k);
      }
      b.t += dt;
    }
  }

  private drawShocks(dt: number): void {
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i]!;
      if (f.t < 0) { f.t += dt / 0.45; continue; }
      if (f.t >= 1) { this.fires.splice(i, 1); continue; }
      const r = 0.3 + (1 - (1 - f.t) ** 2.6) * f.r;
      this.ring(f.x, f.z, r, 0.12, 0xffc27a, (1 - f.t) ** 1.3, 30, 0.1); this.ring(f.x, f.z, r * 0.8, r * 0.78, 0x2a1a20, (1 - f.t) * 0.35, 30, 0.08);
      f.t += dt / 0.45;
    }
    for (let i = this.shocks.length - 1; i >= 0; i--) {
      const s = this.shocks[i]!;
      if (s.t < 0) { s.t += dt / 0.42; continue; }
      if (s.t >= 1) { this.shocks.splice(i, 1); continue; }
      const e = 1 - (1 - s.t) ** 2.4, a = (1 - s.t) ** 1.4, r = 0.2 + e * s.r;
      this.ring(s.x, s.z, r, 0.07, 0x9ffff4, a, 30, 0.1);
      this.ring(s.x, s.z, r - 0.05, Math.min(r - 0.06, 0.4), 0x35d6d0, a * 0.28, 30, 0.09);
      s.t += dt / 0.42;
    }
  }

  // ───────────── Tekleme ─────────────
  /** Mor-turkuaz kısa devre + koyu siyah duman pufu. */
  misfire(x: number, y: number, z: number, big = 1): void {
    this.emit({ x, y, z, color: 0xa64dff, size: 1.3 * big, grow: -4, life: 0.18, add: true });
    this.emit({ x, y, z, color: 0xbffcf6, size: 0.85 * big, life: 0.07, add: true, tile: TILE.star });
    this.spray(Math.round(11 * big), (r) => ({ x, y, z, vx: (r() - 0.5) * 6.5, vy: 0.8 + r() * 3, vz: (r() - 0.5) * 6.5, color: r() < 0.55 ? 0xb566ff : 0x48d1cc, size: 0.24, life: 0.24 + r() * 0.26, add: true, gravity: 8, tile: TILE.spark }));
    this.spray(Math.round(6 * big), (r) => ({ x: x + (r() - 0.5) * 0.25 * big, y, z: z + (r() - 0.5) * 0.25 * big, vx: (r() - 0.5) * 0.6, vy: 0.7 + r() * 0.6, vz: (r() - 0.5) * 0.6, color: 0x120c18, size: 0.36 * big, grow: 0.75, life: 0.8 + r() * 0.5, alpha: 0.85, drag: 1 }));
    this.lights.flash(x, y + 0.3, z, 0x9a5cff, 11, 0.12, 5);
  }
  /** Dem alanındaki makinenin çevresinde dönen, aralıklı statik parıltı. */
  static(id: number, x: number, y: number, z: number, r: number): void {
    const t = this.time;
    // ~%55 görev döngüsü: sürekli değil, titreyerek.
    if (Math.sin(t * 5.1 + id * 2.3) + Math.sin(t * 8.7 + id) < -0.15) return;
    for (let i = 0; i < 3; i++) {
      const a = t * 3.4 + id + i * 2.094, h = y + 0.55 + Math.sin(t * 6 + i * 2 + id) * 0.4, j = 0.7 + Math.random() * 0.5;
      this.glow(x + Math.cos(a) * r, h, z + Math.sin(a) * r, i % 2 ? 0xb06cff : 0x48d1cc, 0.36 * j, 0.95 * j, TILE.spark, Math.random() * 3.14, 1.5);
    }
    if (this.chance(5)) this.spray(1, (q) => ({ x: x + (q() - 0.5) * r, y: y + 0.4 + q() * 0.8, z: z + (q() - 0.5) * r, vx: (q() - 0.5) * 3, vy: 0.6 + q(), vz: (q() - 0.5) * 3, color: q() < 0.5 ? 0xffb347 : 0x48d1cc, size: 0.18, life: 0.16 + q() * 0.12, add: true, gravity: 4, tile: TILE.spark }));
  }

  // ───────────── Ölüm ve ortam ─────────────
  death(x: number, y: number, z: number, mizan: boolean, size: number): void {
    this.lights.flash(x, y + 1, z, mizan ? 0xff8a35 : 0x3fe6dc, 9 * Math.min(2, size), 0.22, 5 + size);
    this.emit({ x, y: y + 0.6, z, color: mizan ? 0xffa040 : 0x4ff0e6, size: 1.7 * size, grow: -5, life: 0.2, add: true });
    if (mizan) {
      // Sıcak buhar + koyu duman + pirinç kırıntısı
      this.spray(Math.round(4 * size), (r) => ({ x: x + (r() - 0.5) * 0.5 * size, y: y + 0.3 + r() * 0.4, z: z + (r() - 0.5) * 0.5 * size, vx: (r() - 0.5) * 1.4, vy: 0.9 + r() * 0.9, vz: (r() - 0.5) * 1.4, color: 0xffdcb8, size: 0.36 * size, grow: 0.9, life: 0.7 + r() * 0.5, alpha: 0.55, drag: 1.2 }));
      this.spray(Math.round(5 * size), (r) => ({ x: x + (r() - 0.5) * 0.6 * size, y: y + 0.2 + r() * 0.3, z: z + (r() - 0.5) * 0.6 * size, vx: (r() - 0.5) * 0.8, vy: 0.5 + r() * 0.7, vz: (r() - 0.5) * 0.8, color: 0x2a1e2c, size: 0.42 * size, grow: 0.8, life: 1 + r() * 0.7, alpha: 0.7, drag: 1 }));
      this.spray(Math.round(7 * size), (r) => ({ x, y: y + 0.4, z, vx: (r() - 0.5) * 6, vy: 1.6 + r() * 3, vz: (r() - 0.5) * 6, color: r() < 0.5 ? 0xffb84a : 0xff7a2a, size: 0.22, life: 0.35 + r() * 0.3, add: true, gravity: 10, tile: TILE.spark }));
    } else {
      this.shocks.push({ x, z, t: 0, r: 1.1 * size });
      // Yukarı süzülen turkuaz/altın Dem zerreleri
      this.spray(Math.round(16 * size), (r) => ({ x: x + (r() - 0.5) * 0.7 * size, y: y + 0.1 + r() * 0.9, z: z + (r() - 0.5) * 0.7 * size, vx: (r() - 0.5) * 0.7, vy: 0.9 + r() * 1.7, vz: (r() - 0.5) * 0.7, color: r() < 0.35 ? 0xffcf70 : 0x4ff0e6, size: 0.22 + r() * 0.14, grow: -0.1, life: 0.8 + r() * 0.8, add: true, drag: 0.8, tile: r() < 0.3 ? TILE.star : TILE.glow }));
    }
  }
  dust(x: number, y: number, z: number, n = 2): void {
    this.spray(n, (r) => ({ x: x + (r() - 0.5) * 0.5, y: y + 0.08, z: z + (r() - 0.5) * 0.5, vx: (r() - 0.5) * 0.7, vy: 0.25 + r() * 0.3, vz: (r() - 0.5) * 0.7, color: 0xcfae86, size: 0.24, grow: 0.6, life: 0.6 + r() * 0.3, alpha: 0.42, drag: 1.5 }));
  }
  /** İnşa/tamir kıvılcımı. */
  weld(x: number, y: number, z: number, mizan: boolean): void {
    const c = mizan ? 0xffc46a : 0x7ff0e6;
    this.emit({ x, y, z, color: c, size: 0.6, grow: -3, life: 0.1, add: true, tile: TILE.star });
    this.spray(3, (r) => ({ x, y, z, vx: (r() - 0.5) * 4, vy: 1 + r() * 2, vz: (r() - 0.5) * 4, color: c, size: 0.17, life: 0.2 + r() * 0.12, add: true, gravity: 9, tile: TILE.spark }));
  }
  mote(x: number, y: number, z: number): void {
    const gold = Math.random() < 0.3;
    this.emit({ x, y, z, vx: (Math.random() - 0.5) * 0.2, vy: 0.22 + Math.random() * 0.25, vz: (Math.random() - 0.5) * 0.2, color: gold ? 0xffd98a : 0x7ff0e6, size: 0.2 + Math.random() * 0.12, life: 3 + Math.random() * 2, alpha: 0.8, add: true, tile: gold ? TILE.star : TILE.glow });
  }

  // ───────────── Zemin işaretleri ─────────────
  ring(x: number, z: number, r: number, w: number, color: number, a: number, seg = 28, lift = 0.07, frac = 1): void {
    const c = rgb(color), y = (px: number, pz: number): number => this.heightAt(px, pz) + lift;
    let ix = x + r - w, iz = z, ox = x + r, oz = z, yi = y(ix, iz), yo = y(ox, oz);
    for (let i = 1; i <= seg * frac; i++) {
      const t = (i / seg) * Math.PI * 2, cs = Math.cos(t), sn = Math.sin(t);
      const jx = x + cs * (r - w), jz = z + sn * (r - w), qx = x + cs * r, qz = z + sn * r, yj = y(jx, jz), yq = y(qx, qz);
      this.ground.quad([ix, yi, iz, ox, yo, oz, qx, yq, qz, jx, yj, jz], c, a);
      ix = jx; iz = jz; ox = qx; oz = qz; yi = yj; yo = yq;
    }
  }
  /** Zemini takip eden şerit; dash > 0 ise akan kesikli çizgi. */
  line(ax: number, az: number, bx: number, bz: number, w: number, color: number, a: number, dash = 0, phase = 0): void {
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
    if (len < 0.05) return;
    const c = rgb(color), ux = dx / len, uz = dz / len, nx = -uz * w * 0.5, nz = ux * w * 0.5;
    const step = dash > 0 ? dash * 2 : 1, on = dash > 0 ? dash : 1;
    for (let s = dash > 0 ? ((phase % step) + step) % step - step : 0; s < len; s += step) {
      const p = Math.max(0, s), q = Math.min(len, s + on);
      if (q <= p) continue;
      const x0 = ax + ux * p, z0 = az + uz * p, x1 = ax + ux * q, z1 = az + uz * q;
      const y0 = this.heightAt(x0, z0) + 0.09, y1 = this.heightAt(x1, z1) + 0.09;
      this.ground.quad([x0 + nx, y0, z0 + nz, x1 + nx, y1, z1 + nz, x1 - nx, y1, z1 - nz, x0 - nx, y0, z0 - nz], c, a);
    }
  }
  arrowHead(x: number, z: number, dx: number, dz: number, s: number, color: number, a: number): void {
    const y = this.heightAt(x, z) + 0.1, c = rgb(color);
    this.ground.quad([x + dx * s, y, z + dz * s, x - dx * s * 0.6 - dz * s * 0.7, y, z - dz * s * 0.6 + dx * s * 0.7, x - dx * s * 0.2, y, z - dz * s * 0.2, x - dx * s * 0.6 + dz * s * 0.7, y, z - dz * s * 0.6 - dx * s * 0.7], c, a);
  }
  /** Havada iki nokta arası ışın (mermi izi). */
  beam(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, color: number, a: number): void {
    // Genişlik ekseni hem ışına hem bakış yönüne dik: her doğrultuda tam kalınlıkta görünür.
    const dx = bx - ax, dy = by - ay, dz = bz - az, c = rgb(color), V = VIEW;
    let nx = dy * V.z - dz * V.y, ny = dz * V.x - dx * V.z, nz = dx * V.y - dy * V.x;
    const l = (w * 0.5) / (Math.hypot(nx, ny, nz) || 1);
    nx *= l; ny *= l; nz *= l;
    this.ground.quad([ax + nx, ay + ny, az + nz, bx + nx, by + ny, bz + nz, bx - nx, by - ny, bz - nz, ax - nx, ay - ny, az - nz], c, a);
  }

  // ───────────── Ekran üstü ─────────────
  private bill(x: number, y: number, z: number, ox: number, oy: number, w: number, h: number, c: RGB, a: number, uv?: [number, number, number, number]): void {
    const R = SCREEN_R, U = SCREEN_U, q: number[] = [];
    for (const [sx, sy] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
      const p = ox + sx * w, v = oy + sy * h;
      q.push(x + R.x * p + U.x * v, y + R.y * p + U.y * v, z + R.z * p + U.z * v);
    }
    if (uv) this.over.quad(q, c, a, ...uv); else this.over.quad(q, c, a);
  }
  bar(x: number, y: number, z: number, w: number, frac: number, color: number, h = 0.09): void {
    this.bill(x, y, z, -w / 2 - 0.03, -0.03, w + 0.06, h + 0.06, [0.1, 0.06, 0.14], 0.8);
    this.bill(x, y, z, -w / 2, 0, w * Math.max(0, Math.min(1, frac)), h, rgb(color), 1);
  }
  /** Atış boşa gidince süzülen etiket. */
  misfireTag(x: number, y: number, z: number, t: number, a: number): void {
    this.bill(x, y, z, -0.55 + Math.sin(t * 47) * 0.025, Math.cos(t * 39) * 0.02, 1.1, 0.29, [1, 1, 1], a, [16 / AW, 0.52, 252 / AW, 0.98]);
  }
  /** Can barının sağında yan yana durum rozetleri; en çok üçü çizilir. */
  badges(x: number, y: number, z: number, barW: number, list: readonly StatusKind[]): void {
    const s = 0.3, n = Math.min(3, list.length);
    for (let i = 0; i < n; i++) {
      const u = 16 + BADGES.indexOf(list[i]!) * 64;
      this.bill(x, y, z, barW / 2 + 0.07 + i * (s + 0.02), 0.045 - s / 2, s, s, [1, 1, 1], 1, [(u + 1) / AW, 0.01, (u + 63) / AW, 0.49]);
    }
  }
}
