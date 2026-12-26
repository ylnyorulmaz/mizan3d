import type { StatusKind } from '../config/balance.ts';
import type { SimWorld, Unit } from './SimWorld.ts';

/**
 * Rozet kuralları, gösterim sırasıyla. Yeni bir durum (tutma, büyülenme…) için:
 * balance.ts `STATUS` satırı, buraya bir kural ve VfxRenderer `BADGE_ART` çizimi yeterlidir.
 */
const RULES: readonly { kind: StatusKind; on(s: SimWorld, u: Unit): boolean }[] = [
  { kind: 'tekleme', on: (s, u) => u.def.mechanical && (u.inter.active || s.time - u.lastMisfire < 0.7) },
  { kind: 'sonumleme', on: (_, u) => u.damped },
  { kind: 'yavaslama', on: (s, u) => u.slowUntil > s.time },
  { kind: 'yuksek', on: (s, u) => { const t = u.targetId ? s.get(u.targetId) : undefined; return !!t && s.highGround(u, t); } },
];

/** Birimin etkin durumları; `out` verilirse yeni dizi ayrılmaz. */
export function statusesOf(s: SimWorld, u: Unit, out: StatusKind[] = []): StatusKind[] {
  out.length = 0;
  for (const r of RULES) if (r.on(s, u)) out.push(r.kind);
  return out;
}
