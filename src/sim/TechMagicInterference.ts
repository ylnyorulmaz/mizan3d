import { DAMPENING, INTERFERENCE as I } from '../config/balance.ts';
import { MAP_SIZE } from './MapGen.ts';
import { clamp, lerp } from './Rng.ts';

const S = MAP_SIZE;

export interface FieldSource { x: number; z: number; radius: number; strength: number }

export interface InterferenceState {
  active: boolean;
  /** Boru ağına topraklı mı? */
  grounded: boolean;
  /** Ateş/üretim hızı çarpanı (1 = cezasız). */
  rate: number;
  misfireChance: number;
}

export const CLEAR: Readonly<InterferenceState> = { active: false, grounded: false, rate: 1, misfireChance: 0 };

/** Dem yoğunluğu ve topraklama ızgaraları. */
export class InterferenceField {
  readonly dem = new Float32Array(S * S);
  /** Bağlı boru ağının ve Paratonerlerin topraklaması. */
  readonly ground = new Uint8Array(S * S);
  /** Basınç alanı: boru ağı + Otomat'lar. */
  readonly pressure = new Uint8Array(S * S);

  /** `grounds`: bağlı borular ve Paratonerler; `otomats` yalnızca basınç yayar. */
  rebuild(sources: FieldSource[], grounds: { x: number; z: number; r: number }[], otomats: { x: number; z: number }[]): void {
    this.dem.fill(0);
    this.ground.fill(0);
    for (const s of sources) this.stamp(s.x, s.z, s.radius, (k) => { this.dem[k] = this.dem[k]! + s.strength; });
    for (const p of grounds) this.stamp(p.x, p.z, p.r, (k) => { this.ground[k] = 1; });
    this.pressure.set(this.ground);
    for (const o of otomats) this.stamp(o.x, o.z, DAMPENING.otomatRadius, (k) => { this.pressure[k] = 1; });
  }

  private stamp(x: number, z: number, r: number, fn: (k: number) => void): void {
    for (let j = Math.max(0, Math.floor(z - r)); j <= Math.min(S - 1, z + r); j++)
      for (let i = Math.max(0, Math.floor(x - r)); i <= Math.min(S - 1, x + r); i++)
        if ((i + 0.5 - x) ** 2 + (j + 0.5 - z) ** 2 <= r * r) fn(j * S + i);
  }

  private cell(x: number, z: number): number {
    return clamp(Math.floor(z), 0, S - 1) * S + clamp(Math.floor(x), 0, S - 1);
  }
  demAt(x: number, z: number): number { return this.dem[this.cell(x, z)]!; }
  groundedAt(x: number, z: number): boolean { return this.ground[this.cell(x, z)] === 1; }

  pressureAt(x: number, z: number): boolean { return this.pressure[this.cell(x, z)] === 1; }

  /** Mekanik bir varlığın o anki girişim durumu. */
  evaluate(x: number, z: number, disrupted: boolean, connected = false, offNet = 0): InterferenceState {
    const dem = this.demAt(x, z);
    // Raylı Batarya yalnızca boru ağı ya da Paratonerle dengelenir; ötekilere Otomat alanı da yeter.
    const grounded = connected || (offNet ? this.groundedAt(x, z) : this.pressureAt(x, z));
    const open = offNet && !grounded ? offNet : 0;
    const inField = dem >= I.threshold;
    if (!inField && !disrupted) return { active: false, grounded, rate: 1, misfireChance: open };
    let slow = inField ? lerp(I.slowMin, I.slowMax, clamp((dem - I.threshold) / 0.8, 0, 1)) : 0;
    if (disrupted) slow = Math.max(slow, I.slowOnHit);
    return {
      active: true, grounded,
      rate: 1 - slow * (grounded ? I.groundedSlowFactor : 1),
      misfireChance: grounded ? I.groundedMisfireChance : Math.max(open, I.misfireChance),
    };
  }
}
