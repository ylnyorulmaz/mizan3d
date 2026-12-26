import * as THREE from 'three';
import { DAMPENING, INTERFERENCE, SUPPORT, type BuildingKind, type UnitKind } from '../config/balance.ts';
import { MAP_SIZE } from '../sim/MapGen.ts';
import type { SimWorld, Team } from '../sim/SimWorld.ts';
import { shared } from './Materials.ts';

const N = MAP_SIZE;

/**
 * Yumuşak savaş sisi dokusu: R keşfedilmiş, G görünür, B Dem alanı, A Mizan basınç alanı.
 * Hedef maske 5 Hz hesaplanır, dokuya her karede yumuşakça yaklaşılır.
 */
export class FogOfWar {
  readonly tex: THREE.DataTexture;
  private data = new Uint8Array(N * N * 4);
  private cur = new Float32Array(N * N * 4);
  private goal = new Float32Array(N * N * 4);
  private next = 0;
  private first = true;

  constructor() {
    this.tex = new THREE.DataTexture(this.data, N, N);
    this.tex.magFilter = this.tex.minFilter = THREE.LinearFilter;
    shared.uFow.value = this.tex;
  }

  update(sim: SimWorld, team: Team, now: number, dt: number): void {
    if (now >= this.next) { this.next = now + 0.2; this.compute(sim, team); }
    const k = this.first ? 1 : 1 - Math.exp(-dt * 6);
    this.first = false;
    const { cur, goal, data } = this;
    for (let i = 0; i < cur.length; i++) { cur[i]! += (goal[i]! - cur[i]!) * k; data[i] = cur[i]! * 255; }
    this.tex.needsUpdate = true;
  }

  /** Sis kapalı (maç sonu) görünümü. */
  reveal(): void { for (let i = 0; i < this.goal.length; i += 4) this.goal[i] = this.goal[i + 1] = 1; this.next = Infinity; }

  private compute(sim: SimWorld, team: Team): void {
    const g = this.goal;
    for (let i = 0; i < g.length; i += 4) g[i + 1] = g[i + 2] = g[i + 3] = 0;
    // Yumuşak dairesel düşüş: kenarda ~2 birimlik geçiş.
    const see = (x: number, z: number, r: number): void => this.stamp(x, z, r + 0.8, (i, d) => {
      const v = Math.min(1, Math.max(0, (r + 0.8 - d) / 2.2));
      if (v > g[i + 1]!) g[i + 1] = v;
      if (v > g[i]!) g[i] = v;
    });
    const dem = (x: number, z: number, kind: UnitKind | BuildingKind, r: number): void => {
      if (r > 0) this.stamp(x, z, r + 0.5, (i, d) => { g[i + 2] = Math.min(1, Math.max(g[i + 2]!, ((r + 0.5 - d) / r) * (0.55 + INTERFERENCE.sources[kind]!.strength * 0.45))); });
    };
    const press = (x: number, z: number, r: number): void => this.stamp(x, z, r + 0.5, (i, d) => { g[i + 3] = Math.min(1, Math.max(g[i + 3]!, (r + 0.5 - d) / r)); });
    for (const u of sim.units) {
      if (u.team === team) see(u.x, u.z, sim.sightOf(u));
      if (!sim.entityVisible(team, u)) continue;
      dem(u.x, u.z, u.kind, sim.fieldRadius(u));
      if (u.kind === 'otomat') press(u.x, u.z, DAMPENING.otomatRadius);
      if (u.kind === 'paratoner') press(u.x, u.z, SUPPORT.groundRadius);
    }
    for (const b of sim.buildings) {
      if (b.team === team) see(b.x, b.z, b.done ? b.def.sight + b.def.size / 2 : 2.5);
      if (b.done && sim.entityVisible(team, b)) dem(b.x, b.z, b.kind, sim.fieldRadius(b));
      if (b.kind === 'boru' && b.linked && sim.entityVisible(team, b)) press(b.x, b.z, sim.groundRadius(b.team));
    }
  }

  private stamp(x: number, z: number, r: number, fn: (i: number, d: number) => void): void {
    for (let j = Math.max(0, Math.floor(z - r)); j <= Math.min(N - 1, z + r); j++)
      for (let i = Math.max(0, Math.floor(x - r)); i <= Math.min(N - 1, x + r); i++) {
        const d = Math.hypot(i + 0.5 - x, j + 0.5 - z);
        if (d < r) fn((j * N + i) * 4, d);
      }
  }
}
