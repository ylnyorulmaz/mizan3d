import { AI_LEVELS, MAPS, type Difficulty, type Faction, type MapKind } from '../config/balance.ts';

/** Bir maçı bütünüyle tarif eder; adres çubuğunda taşınır, böylece her maç paylaşılabilir ve tekrar oynanabilir. */
export interface MatchSetup { side: Faction; ai: Difficulty; map: MapKind; seed: number }

const KEY = 'mizan3d.kurulum';
export const DEFAULT_SETUP: MatchSetup = { side: 'mizan', ai: 'usta', map: 'nehir', seed: 1923 };
export const SEED_MAX = 999_999_999;
export const randomSeed = (): number => 1 + Math.floor(Math.random() * 999_999);

const pick = <T extends string>(v: unknown, keys: readonly T[], def: T): T => (keys.includes(v as T) ? (v as T) : def);
const clean = (o: Partial<Record<keyof MatchSetup, unknown>>, d: MatchSetup): MatchSetup => {
  const seed = Math.floor(Number(o.seed));
  return {
    side: pick(o.side, ['mizan', 'emanet'], d.side), ai: pick(o.ai, Object.keys(AI_LEVELS) as Difficulty[], d.ai),
    map: pick(o.map, Object.keys(MAPS) as MapKind[], d.map), seed: seed > 0 && seed <= SEED_MAX ? seed : d.seed,
  };
};

export const fromUrl = (q: URLSearchParams): MatchSetup => clean(Object.fromEntries(q), DEFAULT_SETUP);
/** Lobi, son oynanan kurulumla açılır. */
export function lastSetup(): MatchSetup {
  try { return clean(JSON.parse(localStorage.getItem(KEY) ?? '{}') as object, DEFAULT_SETUP); } catch { return DEFAULT_SETUP; }
}
const quality = (): string => { const q = new URLSearchParams(location.search).get('q'); return q === null ? '' : `q=${encodeURIComponent(q)}`; };
/** Yeni sayfa açılışı bütün GPU kaynaklarını kesin olarak bırakır; maçlar arasında birikme olmaz. */
export function startMatch(s: MatchSetup): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* gizli pencere */ }
  location.search = `?side=${s.side}&ai=${s.ai}&map=${s.map}&seed=${s.seed}${quality() && '&' + quality()}`;
}
export function gotoLobby(): void { const q = quality(); if (q) location.search = '?' + q; else location.assign(location.pathname); }
