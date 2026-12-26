import type { MapKind } from '../config/balance.ts';
import { Rng, clamp, lerp, smoothstep, valueNoise } from './Rng.ts';

export const MAP_SIZE = 64;
/** Yükseklik örnekleri hücre başına 2 adet. */
export const HEIGHT_RES = 2;
export const HEIGHT_N = MAP_SIZE * HEIGHT_RES + 1;
export const WATER_Y = -0.3;

export interface DemNode { id: number; cx: number; cz: number; x: number; z: number }
export interface Prop { type: 'tree' | 'rock'; x: number; z: number; scale: number; rot: number; tint: number }

interface Ramp { angle: number }
interface Plateau { x: number; z: number; r: number; ramps: Ramp[] }

type Seg = [number, number, number, number];
/** Yarım harita tarifi; öteki yarı 180° döndürülerek üretilir. */
interface Template {
  plateaus: Plateau[]; nodes: { x: number; z: number }[]; disc: number;
  river: boolean; rampWidth: number;
  /** Derin, geçilmez yarıklar. */
  cracks: Seg[];
  /** Üsten çıkan patikaların uçları (takım 0). */
  trails: { x: number; z: number }[];
}
const FORD = (26 * Math.SQRT2) / 2;
const TEMPLATES: Record<MapKind, Template> = {
  nehir: {
    disc: 7, river: true, rampWidth: 0.52, cracks: [],
    plateaus: [
      { x: 18, z: 31, r: 5.4, ramps: [{ angle: Math.atan2(20, -5) }, { angle: Math.atan2(1, 14) }] },
      { x: 34, z: 53, r: 5.0, ramps: [{ angle: Math.atan2(-2, -20) }, { angle: Math.atan2(-14, 1) }] },
    ],
    nodes: [{ x: 21, z: 46 }, { x: 18, z: 31 }, { x: 35, z: 54 }],
    trails: [{ x: 32, z: 32 }, { x: 32 - FORD, z: 32 - FORD }, { x: 32 + FORD, z: 32 + FORD }],
  },
  ikiz: {
    disc: 5.6, river: false, rampWidth: 0.4, cracks: [],
    // Her platoya iki üsten de birer rampa çıkar.
    plateaus: [{ x: 20.6, z: 20.6, r: 9.3, ramps: [{ angle: Math.atan2(30.4, -7.6) }, { angle: Math.atan2(-7.6, 30.4) }] }],
    nodes: [{ x: 21, z: 46 }, { x: 18, z: 23 }, { x: 24, z: 57 }],
    trails: [{ x: 32, z: 32 }, { x: 18, z: 31 }, { x: 33, z: 47 }],
  },
  vadi: {
    disc: 8.5, river: false, rampWidth: 0.52,
    cracks: [[14, 38, 23, 30], [35, 51, 45, 43]],
    plateaus: [{ x: 34, z: 44, r: 3.4, ramps: [{ angle: Math.atan2(7, -21) }, { angle: Math.atan2(-12, -2) }] }],
    nodes: [{ x: 22, z: 45 }, { x: 14, z: 33 }, { x: 32, z: 55 }, { x: 16, z: 15 }],
    trails: [{ x: 32, z: 32 }, { x: 14, z: 33 }, { x: 16, z: 15 }, { x: 47, z: 58 }],
  },
};

export interface GameMap {
  seed: number;
  kind: MapKind;
  /** Orta kumtaşı platformun yarıçapı. */
  disc: number;
  height: Float32Array;
  /** Yürünebilir arazi (binalar hariç). */
  walkable: Uint8Array;
  buildable: Uint8Array;
  nodes: DemNode[];
  props: Prop[];
  /** Takım 0 sol, takım 1 sağ. */
  starts: [{ x: number; z: number }, { x: number; z: number }];
  heightAt(x: number, z: number): number;
  /** Arazi boyama maskeleri. */
  sandAt(x: number, z: number): number;
  trailAt(x: number, z: number): number;
}

const angDiff = (a: number, b: number): number => {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
};

const segDist = (px: number, pz: number, ax: number, az: number, bx: number, bz: number): number => {
  const dx = bx - ax, dz = bz - az;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz), 0, 1);
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
};

export function generateMap(seed: number, kind: MapKind = 'nehir'): GameMap {
  const tpl = TEMPLATES[kind], disc = tpl.disc;
  const S = MAP_SIZE, C = S / 2;
  const rng = new Rng(seed);
  const noise = valueNoise(seed);
  // 180° dönel simetrik gürültü: iki taraf da aynı araziyi alır.
  const sym = (x: number, z: number, f: number): number =>
    0.5 * (noise(x * f + 40, z * f + 40) + noise((S - x) * f + 40, (S - z) * f + 40));

  const starts: GameMap['starts'] = [{ x: 13, z: 51 }, { x: 51, z: 13 }];
  const cracks = tpl.cracks.concat(tpl.cracks.map((c) => c.map((v) => S - v) as Seg));
  const plateaus = tpl.plateaus.concat(tpl.plateaus.map((p) => ({
    x: S - p.x, z: S - p.z, r: p.r, ramps: p.ramps.map((r) => ({ angle: r.angle + Math.PI })),
  })));

  const riverDist = (x: number, z: number): number => {
    if (!tpl.river) return 99;
    const s = x + z - S;
    return Math.abs((x - z) / Math.SQRT2 + Math.sin(s * 0.1) * 2.6);
  };
  const fordAt = (x: number, z: number): number => {
    const s = Math.abs((x + z - S) / Math.SQRT2);
    return smoothstep(4.2, 2.2, Math.abs(s - 26));
  };

  const rawHeight = (x: number, z: number): number => {
    let h = 0.18 + (sym(x, z, 0.13) - 0.5) * 0.7 + (sym(x, z, 0.35) - 0.5) * 0.16;
    for (const s of starts) h = lerp(0.3, h, smoothstep(6, 11, Math.hypot(x - s.x, z - s.z)));
    for (const p of plateaus) {
      const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz), a = Math.atan2(dz, dx);
      const r = p.r + (sym(x, z, 0.5) - 0.5) * 1.2;
      let k = smoothstep(r + 0.55, r - 0.55, d);
      for (const ramp of p.ramps) {
        const w = smoothstep(tpl.rampWidth, tpl.rampWidth - 0.16, angDiff(a, ramp.angle));
        k = lerp(k, clamp((r + 4.2 - d) / 5.2, 0, 1), w);
      }
      h = lerp(h, 1.9 + (sym(x, z, 0.35) - 0.5) * 0.12, k);
    }
    const dc = Math.hypot(x - C, z - C);
    // Nehir yatağı; geçitlerde sığ.
    const river = smoothstep(4.6, 1.6, riverDist(x, z));
    const bed = lerp(-1.75, -0.48, fordAt(x, z));
    h = lerp(h, bed, river * smoothstep(8, 10.5, dc));
    // Orta meydanı saran sığ halka + kumtaşı platform.
    const ring = smoothstep(7.4, 8.4, dc) * smoothstep(11.4, 10, dc) * smoothstep(8.5, 5.5, riverDist(x, z));
    h = lerp(h, Math.max(-0.5, Math.min(h, -0.5)), ring);
    for (const c of cracks) {
      // Uçlara doğru sığlaşıp kapanan, kenarı pürüzlü yarık.
      const d = segDist(x, z, ...c) + (sym(x, z, 0.6) - 0.5) * 0.9;
      h = lerp(h, -1.7, smoothstep(2.1, 0.9, d));
    }
    h = lerp(h, 0.42, smoothstep(disc + 1.1, disc - 0.1, dc));
    return h;
  };

  const height = new Float32Array(HEIGHT_N * HEIGHT_N);
  for (let j = 0; j < HEIGHT_N; j++)
    for (let i = 0; i < HEIGHT_N; i++) height[j * HEIGHT_N + i] = rawHeight(i / HEIGHT_RES, j / HEIGHT_RES);

  const nodeCenters = tpl.nodes;
  const nodes: DemNode[] = [];
  for (const c of nodeCenters.concat(nodeCenters.map((n) => ({ x: S - n.x, z: S - n.z }))))
    nodes.push({ id: nodes.length, cx: c.x - 1, cz: c.z - 1, x: c.x, z: c.z });
  // Göze çevrelerini düzle.
  for (const n of nodes) {
    const h0 = height[n.z * HEIGHT_RES * HEIGHT_N + n.x * HEIGHT_RES]!;
    for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) {
      const k = (n.z * HEIGHT_RES + j) * HEIGHT_N + n.x * HEIGHT_RES + i;
      height[k] = lerp(height[k]!, h0, smoothstep(4.5, 2.5, Math.hypot(i, j)));
    }
  }

  const heightAt = (x: number, z: number): number => {
    const fx = clamp(x, 0, S - 1e-4) * HEIGHT_RES, fz = clamp(z, 0, S - 1e-4) * HEIGHT_RES;
    const ix = Math.floor(fx), iz = Math.floor(fz), u = fx - ix, v = fz - iz;
    const k = iz * HEIGHT_N + ix;
    return lerp(lerp(height[k]!, height[k + 1]!, u), lerp(height[k + HEIGHT_N]!, height[k + HEIGHT_N + 1]!, u), v);
  };

  const walkable = new Uint8Array(S * S), buildable = new Uint8Array(S * S);
  for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
    let lo = Infinity, hi = -Infinity;
    for (let j = 0; j <= HEIGHT_RES; j++) for (let i = 0; i <= HEIGHT_RES; i++) {
      const h = height[(z * HEIGHT_RES + j) * HEIGHT_N + x * HEIGHT_RES + i]!;
      if (h < lo) lo = h;
      if (h > hi) hi = h;
    }
    const edge = x < 1 || z < 1 || x >= S - 1 || z >= S - 1;
    const mid = heightAt(x + 0.5, z + 0.5);
    const walk = !edge && mid > -0.78 && hi - lo < 0.72;
    walkable[z * S + x] = walk ? 1 : 0;
    buildable[z * S + x] = walk && mid > -0.6 && hi - lo < 0.6 ? 1 : 0;
  }

  // Aralık Düğümü'nün gövdesi (orta 2×2).
  for (const k of [31 * S + 31, 31 * S + 32, 32 * S + 31, 32 * S + 32]) walkable[k] = buildable[k] = 0;

  const trails: number[][] = [];
  for (const s of starts) {
    for (const t of tpl.trails) trails.push(s === starts[0] ? [s.x, s.z, t.x, t.z] : [s.x, s.z, S - t.x, S - t.z]);
  }
  const trailDist = (x: number, z: number): number => {
    const wx = x + (noise(x * 0.3, z * 0.3) - 0.5) * 3, wz = z + (noise(x * 0.3 + 90, z * 0.3) - 0.5) * 3;
    let d = Infinity;
    for (const t of trails) d = Math.min(d, segDist(wx, wz, t[0]!, t[1]!, t[2]!, t[3]!));
    return d;
  };
  const trailAt = (x: number, z: number): number => smoothstep(1.5, 0.5, trailDist(x, z));
  const sandAt = (x: number, z: number): number => {
    const h = heightAt(x, z), dc = Math.hypot(x - C, z - C);
    return Math.max(smoothstep(disc + 1.6, disc + 0.2, dc), smoothstep(0.12, -0.15, h));
  };

  // Ağaç/kaya kümeleri: yarı haritada üret, karşıya yansıt.
  const props: Prop[] = [];
  const used = new Uint8Array(S * S);
  for (let tries = 0; tries < 2600 && props.length < 300; tries++) {
    const x = rng.range(1.2, S - 1.2), z = rng.range(1.2, S - 1.2);
    const roll = rng.next(), scale = rng.range(0.8, 1.25), rot = rng.range(0, 6.28), tint = rng.next();
    if (x - z > -1) continue;
    const cx = Math.floor(x), cz = Math.floor(z), k = cz * S + cx;
    const edgeD = Math.min(x, z, S - x, S - z);
    const density = noise(x * 0.17 + 7, z * 0.17 + 7) + (edgeD < 5 ? 0.3 : 0);
    if (used[k] || !walkable[k] || density < 0.6) continue;
    if (heightAt(x, z) < 0 || trailDist(x, z) < 1.8) continue;
    if (starts.some((s) => Math.hypot(x - s.x, z - s.z) < 9.5)) continue;
    if (nodes.some((n) => Math.hypot(x - n.x, z - n.z) < 4)) continue;
    if (plateaus.some((p) => Math.hypot(x - p.x, z - p.z) < p.r + 4.6)) continue;
    if (Math.hypot(x - C, z - C) < 12) continue;
    const type = roll < 0.8 ? 'tree' : 'rock';
    const px = cx + 0.5 + (x - cx - 0.5) * 0.5, pz = cz + 0.5 + (z - cz - 0.5) * 0.5;
    for (const [qx, qz] of [[px, pz], [S - px, S - pz]] as const) {
      const q = Math.floor(qz) * S + Math.floor(qx);
      used[q] = 1; walkable[q] = 0; buildable[q] = 0;
      props.push({ type, x: qx, z: qz, scale, rot, tint });
    }
  }

  // Güvence: elle girilen her tohumda üsler, gözeler ve meydan birbirine bağlı kalsın; bağı koparan ağaçlar kaldırılır.
  const open = (): boolean => {
    const seen = new Uint8Array(S * S), q = [Math.floor(starts[0].z - 4) * S + Math.floor(starts[0].x + 4)];
    seen[q[0]!] = 1;
    for (let i = 0; i < q.length; i++) for (const d of [1, -1, S, -S]) { const k = q[i]! + d; if (walkable[k] && !seen[k]) { seen[k] = 1; q.push(k); } }
    return [...nodes, { x: C + 3, z: C }, { x: starts[1].x - 4, z: starts[1].z + 4 }].every((n) => seen[Math.floor(n.z) * S + Math.floor(n.x)]);
  };
  if (!open()) for (const p of props.splice(0)) { const k = Math.floor(p.z) * S + Math.floor(p.x); walkable[k] = buildable[k] = 1; }

  return { seed, kind, disc, height, walkable, buildable, nodes, props, starts, heightAt, sandAt, trailAt };
}
