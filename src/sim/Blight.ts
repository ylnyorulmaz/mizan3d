import { BLIGHT as B } from '../config/balance.ts';
import { MAP_SIZE } from './MapGen.ts';
import type { SimWorld, Team } from './SimWorld.ts';

const N = MAP_SIZE;

/**
 * Bölge toprağı: Mizan hattı ve binaları çimeni kurutur, Emanet rezonansı yosunlandırır.
 * Yalnızca simülasyonu okur; saniyede iki kez ilerler, kaynak kalkınca yavaşça solar.
 */
export class Blight {
  /** Hücre başına iki kanal: Mizan kuruması, Emanet yosunu (0–1). */
  readonly level = new Float32Array(N * N * 2);
  private goal = new Float32Array(N * N * 2);
  private last = -1;

  /** Simülasyon saatine göre gerekirse ilerler; bir şey değiştiyse true. `viewer` görmediği hücrenin son hâlini hatırlar. */
  update(sim: SimWorld, viewer: Team | null): boolean {
    const first = this.last < 0, dt = sim.time - this.last;
    if (!first && dt < B.every) return false;
    this.last = sim.time;
    this.targets(sim);
    const up = first ? 1 : dt / B.grow, down = first ? 1 : dt / B.fade, { level, goal } = this;
    let changed = first;
    for (let c = 0; c < N * N; c++) {
      if (viewer !== null && !sim.reveal && !sim.visible[viewer][c]) continue;
      for (let i = c * 2; i < c * 2 + 2; i++) {
        const v = level[i]!, g = goal[i]!;
        if (v === g) continue;
        level[i] = g > v ? Math.min(g, v + up) : Math.max(g, v - down);
        changed = true;
      }
    }
    return changed;
  }

  mizanAt(x: number, z: number): number { return this.level[(Math.floor(z) * N + Math.floor(x)) * 2]!; }
  emanetAt(x: number, z: number): number { return this.level[(Math.floor(z) * N + Math.floor(x)) * 2 + 1]!; }

  private targets(sim: SimWorld): void {
    this.goal.fill(0);
    for (const b of sim.buildings) {
      if (!b.done) continue;
      if (b.def.faction === 'emanet') { const r = sim.fieldRadius(b); if (r > 0) this.stamp(b.x, b.z, r, 1); }
      else if (b.def.role !== 'pipe') this.stamp(b.x, b.z, b.def.size / 2 + B.building, 0);
      else if (b.linked) this.stamp(b.x, b.z, sim.groundRadius(b.team) + 0.4, 0);
    }
  }
  /** Yumuşak fırça: içte dolu, dış kenarda `soft` birim boyunca söner. */
  private stamp(x: number, z: number, r: number, ch: 0 | 1): void {
    const g = this.goal;
    for (let j = Math.max(0, Math.floor(z - r)); j <= Math.min(N - 1, z + r); j++)
      for (let i = Math.max(0, Math.floor(x - r)); i <= Math.min(N - 1, x + r); i++) {
        const v = Math.min(1, (r - Math.hypot(i + 0.5 - x, j + 0.5 - z)) / B.soft), k = (j * N + i) * 2 + ch;
        if (v > g[k]!) g[k] = v;
      }
  }
}
