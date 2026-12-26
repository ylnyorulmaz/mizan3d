import type { Entity } from '../sim/SimWorld.ts';

/** Tıklama ve kutu seçimi önceliği: birim > bina > boru/kanal. */
export const pickRank = (e: Entity): number => (e.type === 'unit' ? 0 : e.def.role === 'pipe' ? 2 : 1);
/** Adaylardan en öncelikli türün en yakını. */
export function pickBest(list: readonly { e: Entity; d: number }[]): Entity | null {
  let best: { e: Entity; d: number } | null = null;
  for (const c of list) { const k = best ? pickRank(c.e) - pickRank(best.e) : -1; if (k < 0 || (k === 0 && c.d < best!.d)) best = c; }
  return best?.e ?? null;
}
