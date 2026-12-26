import * as THREE from 'three';
import { lcg } from './Materials.ts';

/** Atlas karoları. */
export const TILE = { glow: 0, smoke: 1, spark: 2, star: 3 } as const;

export interface ParticleOpts {
  x: number; y: number; z: number; vx?: number; vy?: number; vz?: number;
  color: number; size: number; grow?: number; life: number; alpha?: number;
  /** Toplamsal parıltı (ışık) mı, örten (duman) mı? */
  add?: boolean; gravity?: number; drag?: number;
  tile?: number; spin?: number;
}

const MAX = 1400, FLASH = 480, F = 19;

/** Parıltı, duman, kıvılcım ve yıldız: dört prosedürel doku tek kanvasta. */
function particleAtlas(): THREE.Texture {
  const N = 64, c = document.createElement('canvas'), r = lcg(91);
  c.width = N * 4; c.height = N;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, N * 4, N);
  const radial = (cx: number, cy: number, rad: number, stops: [number, number][]): void => {
    const q = g.createRadialGradient(cx, cy, 0, cx, cy, rad);
    for (const [o, a] of stops) q.addColorStop(o, `rgba(255,255,255,${a})`);
    g.fillStyle = q; g.beginPath(); g.arc(cx, cy, rad, 0, 7); g.fill();
  };
  radial(32, 32, 31, [[0, 1], [0.18, 0.72], [0.45, 0.24], [0.75, 0.06], [1, 0]]);
  // Duman: yumuşak topakların üst üste binmesi
  for (let i = 0; i < 15; i++) { const a = r() * 6.28, d = r() * 13; radial(96 + Math.cos(a) * d, 32 + Math.sin(a) * d, 9 + r() * 8, [[0, 0.5], [0.6, 0.3], [1, 0]]); }
  // Kıvılcım: sağa doğru sivrilen iz
  g.save(); g.translate(160, 32); g.scale(1, 0.2); radial(0, 0, 30, [[0, 1], [0.35, 0.8], [1, 0]]); g.restore();
  // Dört kollu yıldız parıltısı
  for (const s of [[1, 0.09], [0.09, 1]] as const) { g.save(); g.translate(224, 32); g.scale(s[0], s[1]); radial(0, 0, 30, [[0, 1], [0.5, 0.5], [1, 0]]); g.restore(); }
  radial(224, 32, 11, [[0, 1], [1, 0]]);
  const t = new THREE.CanvasTexture(c);
  t.generateMipmaps = false; t.minFilter = THREE.LinearFilter;
  return t;
}

/** Örneklenmiş, kameraya bakan dörtgen havuzu: tüm parçacıklar tek çizim çağrısı, kare başına sıfır tahsis. */
export class ParticlePool {
  readonly mesh: THREE.Mesh;
  private p = new Float32Array(MAX * F);
  private n = 0;
  private f = 0;
  private geo = new THREE.InstancedBufferGeometry();
  private pos = new Float32Array((MAX + FLASH) * 3);
  private col = new Float32Array((MAX + FLASH) * 4);
  private shp = new Float32Array((MAX + FLASH) * 4);
  private tmp = new Float32Array(FLASH * 11);
  private c = new THREE.Color();
  private right: THREE.Vector3; private up: THREE.Vector3;

  constructor(right: THREE.Vector3, up: THREE.Vector3) {
    this.right = right; this.up = up;
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    const inst = (a: Float32Array, s: number): THREE.InstancedBufferAttribute => new THREE.InstancedBufferAttribute(a, s).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('iPos', inst(this.pos, 3)); this.geo.setAttribute('iCol', inst(this.col, 4)); this.geo.setAttribute('iShape', inst(this.shp, 4));
    // Ön-çarpımlı alfa: toplamsal parıltı (alfa 0 yazar) ve duman aynı çağrıda karışır.
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uTex: { value: particleAtlas() } },
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `attribute vec3 iPos; attribute vec4 iCol; attribute vec4 iShape; varying vec4 vC; varying vec2 vU;
void main(){
  vC = iCol; vU = vec2((position.x + 0.5 + floor(iShape.w)) * 0.25, position.y + 0.5);
  vec2 q = position.xy * iShape.x * vec2(iShape.z, 1.0);
  float c = cos(iShape.y), s = sin(iShape.y);
  vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
  mv.xy += vec2(q.x * c - q.y * s, q.x * s + q.y * c);
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: 'varying vec4 vC; varying vec2 vU; uniform sampler2D uTex; void main(){ float m = texture2D(uTex, vU).r * abs(vC.a); if (m < 0.004) discard; gl_FragColor = vec4(vC.rgb * m, vC.a < 0.0 ? 0.0 : m); }',
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5;
  }

  get alive(): number { return this.n; }

  emit(o: ParticleOpts): void {
    if (this.n >= MAX) return;
    const p = this.p, i = this.n++ * F;
    this.c.setHex(o.color, THREE.LinearSRGBColorSpace);
    const tile = o.tile ?? (o.add ? TILE.glow : TILE.smoke);
    p[i] = o.x; p[i + 1] = o.y; p[i + 2] = o.z; p[i + 3] = o.vx ?? 0; p[i + 4] = o.vy ?? 0; p[i + 5] = o.vz ?? 0;
    p[i + 6] = this.c.r; p[i + 7] = this.c.g; p[i + 8] = this.c.b;
    p[i + 9] = o.size; p[i + 10] = o.grow ?? 0; p[i + 11] = p[i + 12] = o.life;
    p[i + 13] = (o.alpha ?? 1) * (o.add ? -1 : 1); p[i + 14] = o.gravity ?? 0; p[i + 15] = o.drag ?? 0;
    p[i + 16] = tile; p[i + 17] = tile === TILE.smoke ? Math.random() * 6.28 : 0; p[i + 18] = o.spin ?? (tile === TILE.smoke ? (Math.random() - 0.5) * 1.4 : 0);
  }

  /** Tek karelik parıltı (mermi çekirdeği, hat nabzı). */
  flash(x: number, y: number, z: number, color: number, size: number, a: number, tile: number, rot: number, stretch: number): void {
    if (this.f >= FLASH) return;
    this.c.setHex(color, THREE.LinearSRGBColorSpace);
    this.tmp.set([x, y, z, this.c.r, this.c.g, this.c.b, -a, size, rot, stretch, tile], this.f++ * 11);
  }

  begin(): void { this.f = 0; }

  end(dt: number): void {
    const { p, pos, col, shp, right: R, up: U } = this;
    for (let k = this.n - 1; k >= 0; k--) {
      const i = k * F;
      p[i + 11]! -= dt;
      if (p[i + 11]! <= 0 || p[i + 9]! <= 0.005) { this.n--; if (k !== this.n) p.copyWithin(i, this.n * F, this.n * F + F); continue; }
      const d = Math.max(0, 1 - p[i + 15]! * dt);
      p[i + 3]! *= d; p[i + 5]! *= d; p[i + 4] = p[i + 4]! * d - p[i + 14]! * dt;
      p[i]! += p[i + 3]! * dt; p[i + 1]! += p[i + 4]! * dt; p[i + 2]! += p[i + 5]! * dt;
      p[i + 9]! += p[i + 10]! * dt; p[i + 17]! += p[i + 18]! * dt;
    }
    for (let k = 0; k < this.n; k++) {
      const i = k * F, t = p[i + 11]! / p[i + 12]!, spark = p[i + 16] === TILE.spark;
      pos[k * 3] = p[i]!; pos[k * 3 + 1] = p[i + 1]!; pos[k * 3 + 2] = p[i + 2]!;
      const fade = p[i + 13]! < 0 ? Math.min(1, t * 2) : Math.min(1, t * 1.6) * Math.min(1, (1 - t) * 8 + 0.3);
      col[k * 4] = p[i + 6]!; col[k * 4 + 1] = p[i + 7]!; col[k * 4 + 2] = p[i + 8]!; col[k * 4 + 3] = p[i + 13]! * fade;
      let rot = p[i + 17]!, stretch = 1;
      if (spark) {
        // Kıvılcım, ekrandaki hız yönüne uzar.
        const vx = p[i + 3]!, vy = p[i + 4]!, vz = p[i + 5]!, sx = vx * R.x + vz * R.z, sy = vx * U.x + vy * U.y + vz * U.z;
        rot = Math.atan2(sy, sx); stretch = 1 + Math.min(2.2, Math.hypot(sx, sy) * 0.35);
      }
      shp[k * 4] = p[i + 9]!; shp[k * 4 + 1] = rot; shp[k * 4 + 2] = stretch; shp[k * 4 + 3] = p[i + 16]!;
    }
    for (let k = 0; k < this.f; k++) {
      const s = k * 11, j = this.n + k, t = this.tmp;
      pos[j * 3] = t[s]!; pos[j * 3 + 1] = t[s + 1]!; pos[j * 3 + 2] = t[s + 2]!;
      col[j * 4] = t[s + 3]!; col[j * 4 + 1] = t[s + 4]!; col[j * 4 + 2] = t[s + 5]!; col[j * 4 + 3] = t[s + 6]!;
      shp[j * 4] = t[s + 7]!; shp[j * 4 + 1] = t[s + 8]!; shp[j * 4 + 2] = t[s + 9]!; shp[j * 4 + 3] = t[s + 10]!;
    }
    const total = this.n + this.f;
    this.geo.instanceCount = total;
    this.mesh.visible = total > 0;
    for (const [k, s] of [['iPos', 3], ['iCol', 4], ['iShape', 4]] as const) {
      const a = this.geo.attributes[k] as THREE.InstancedBufferAttribute;
      a.clearUpdateRanges(); a.addUpdateRange(0, total * s); a.needsUpdate = true;
    }
  }
}
