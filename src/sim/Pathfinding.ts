import { MAP_SIZE } from './MapGen.ts';

const S = MAP_SIZE, N = S * S;
const DX = [1, -1, 0, 0, 1, 1, -1, -1], DZ = [0, 0, 1, -1, 1, -1, 1, -1];

export interface Rect { x0: number; z0: number; x1: number; z1: number }

export const rectDist = (r: Rect, x: number, z: number): number =>
  Math.hypot(Math.max(r.x0 - x, 0, x - r.x1), Math.max(r.z0 - z, 0, z - r.z1));

/** 8 yönlü A*; hedef bir dikdörtgene `reach` kadar yaklaşmak. Tampon bellek yeniden kullanılır. */
export class Pathfinder {
  /** 1 = geçilebilir (arazi && bina yok). */
  readonly pass = new Uint8Array(N);
  private g = new Float32Array(N);
  private f = new Float32Array(N);
  private from = new Int32Array(N);
  private stamp = new Uint32Array(N);
  private closed = new Uint32Array(N);
  private gen = 0;
  private heap = new Int32Array(N * 8);
  private hn = 0;

  isFree(x: number, z: number): boolean {
    const cx = Math.floor(x), cz = Math.floor(z);
    return cx >= 0 && cz >= 0 && cx < S && cz < S && this.pass[cz * S + cx] === 1;
  }

  /** (x,z)'ye en yakın geçilebilir hücre merkezi. */
  nearestFree(x: number, z: number): { x: number; z: number } | null {
    if (this.isFree(x, z)) return { x, z };
    const cx = Math.floor(x), cz = Math.floor(z);
    for (let r = 1; r < 12; r++) {
      let best: { x: number; z: number } | null = null, bd = Infinity;
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
        const px = cx + i + 0.5, pz = cz + j + 0.5;
        if (!this.isFree(px, pz)) continue;
        const d = Math.hypot(px - x, pz - z);
        if (d < bd) { bd = d; best = { x: px, z: pz }; }
      }
      if (best) return best;
    }
    return null;
  }

  private push(n: number): void {
    const h = this.heap, f = this.f;
    let i = this.hn++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (f[h[p]!]! <= f[n]!) break;
      h[i] = h[p]!; i = p;
    }
    h[i] = n;
  }

  private pop(): number {
    const h = this.heap, f = this.f, top = h[0]!, last = h[--this.hn]!;
    let i = 0;
    for (;;) {
      let c = i * 2 + 1;
      if (c >= this.hn) break;
      if (c + 1 < this.hn && f[h[c + 1]!]! < f[h[c]!]!) c++;
      if (f[h[c]!]! >= f[last]!) break;
      h[i] = h[c]!; i = c;
    }
    h[i] = last;
    return top;
  }

  /** Düz [x,z,x,z…] yol noktaları. Ulaşılamıyorsa en yakın noktaya götürür. */
  find(sx: number, sz: number, goal: Rect, reach: number): number[] {
    const gen = ++this.gen;
    this.hn = 0;
    const start = Math.min(S - 1, Math.max(0, Math.floor(sz))) * S + Math.min(S - 1, Math.max(0, Math.floor(sx)));
    const pointGoal = reach <= 0;
    const goalCell = Math.floor(goal.z0) * S + Math.floor(goal.x0);
    const H = (n: number): number => Math.max(0, rectDist(goal, (n % S) + 0.5, Math.floor(n / S) + 0.5) - reach);
    this.g[start] = 0; this.f[start] = H(start); this.from[start] = -1; this.stamp[start] = gen;
    this.push(start);
    let best = start, bestH = this.f[start]!, found = -1;
    while (this.hn > 0) {
      const n = this.pop();
      if (this.closed[n] === gen) continue;
      this.closed[n] = gen;
      const h = H(n);
      if (pointGoal ? n === goalCell : h <= 0) { found = n; break; }
      if (h < bestH) { bestH = h; best = n; }
      const cx = n % S, cz = (n - cx) / S;
      for (let d = 0; d < 8; d++) {
        const nx = cx + DX[d]!, nz = cz + DZ[d]!;
        if (nx < 0 || nz < 0 || nx >= S || nz >= S) continue;
        const m = nz * S + nx;
        if (!this.pass[m] || this.closed[m] === gen) continue;
        if (d >= 4 && (!this.pass[cz * S + nx] || !this.pass[nz * S + cx])) continue;
        const g = this.g[n]! + (d < 4 ? 1 : Math.SQRT2);
        if (this.stamp[m] === gen && g >= this.g[m]!) continue;
        this.stamp[m] = gen; this.g[m] = g; this.f[m] = g + H(m); this.from[m] = n;
        this.push(m);
      }
    }
    const cells: number[] = [];
    for (let n = found >= 0 ? found : best; n !== start && n >= 0; n = this.from[n]!) cells.push(n);
    cells.reverse();
    const pts: number[] = [];
    for (const c of cells) pts.push((c % S) + 0.5, Math.floor(c / S) + 0.5);
    if (found >= 0 && pointGoal) {
      if (pts.length) { pts[pts.length - 2] = goal.x0; pts[pts.length - 1] = goal.z0; }
      else pts.push(goal.x0, goal.z0);
    }
    return this.smooth(sx, sz, pts);
  }

  /** Görüş hattı ile ip germe. */
  private smooth(sx: number, sz: number, pts: number[]): number[] {
    if (pts.length <= 2) return pts;
    const out: number[] = [];
    let ax = sx, az = sz, i = 0;
    while (i < pts.length) {
      let j = i;
      for (let k = i + 2; k < pts.length && k < i + 48; k += 2) if (this.clear(ax, az, pts[k]!, pts[k + 1]!)) j = k;
      ax = pts[j]!; az = pts[j + 1]!;
      out.push(ax, az);
      i = j + 2;
    }
    return out;
  }

  /** Birim genişliği kadar koridor boş mu? */
  clear(ax: number, az: number, bx: number, bz: number): boolean {
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
    if (len < 1e-3) return true;
    const ox = (-dz / len) * 0.36, oz = (dx / len) * 0.36, steps = Math.ceil(len / 0.25);
    for (let i = 0; i <= steps; i++) {
      const x = ax + (dx * i) / steps, z = az + (dz * i) / steps;
      if (!this.isFree(x + ox, z + oz) || !this.isFree(x - ox, z - oz)) return false;
    }
    return true;
  }
}
