/** Testlerin ortak yardımcıları. */
import assert from 'node:assert/strict';
import type { SimWorld } from '../src/sim/SimWorld.ts';

export const SEED = 1923;
let failed = 0;
export const test = (name: string, fn: () => string | void): void => {
  const t0 = performance.now();
  try { const m = fn(); console.log(`✔ ${name} (${(performance.now() - t0).toFixed(0)} ms)${m ? ' — ' + m : ''}`); }
  catch (e) { failed++; console.error(`✘ ${name}\n  ${(e as Error).stack}`); }
};
export const run = (s: SimWorld, sec: number, until?: () => boolean): void => {
  for (let i = 0; i < sec * 20; i++) { s.tick(); if (until?.()) return; }
};
export const rich = (s: SimWorld): void => { for (const r of s.res) { r.main = 1e5; r.dem = 1e5; } };
/** Tik başına ortalama ms: ilk tur JIT ısınmasıdır, sonraki üç turun en iyisi makine yükünden arındırır. */
export const msPerTick = (make: () => SimWorld, ticks = 400): number => {
  let best = Infinity;
  for (let k = 0; k < 4; k++) {
    const s = make(), t0 = performance.now();
    for (let i = 0; i < ticks; i++) { s.tick(); s.events.length = 0; }
    if (k) best = Math.min(best, (performance.now() - t0) / ticks);
  }
  return best;
};
export const finish = (): void => {
  if (failed) { console.error(`\n${failed} test başarısız`); process.exit(1); }
  console.log('\nTüm testler geçti.');
};
export { assert };
