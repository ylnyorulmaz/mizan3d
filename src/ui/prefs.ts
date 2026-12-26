/** Oyuncu ayarları; tarayıcıda saklanır. */
export interface Prefs { volume: number; muted: boolean; shake: boolean; speed: number }

const KEY = 'mizan3d.ayar';
export function loadPrefs(): Prefs {
  const p: Prefs = { volume: 65, muted: false, shake: true, speed: 1 };
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>;
    if (typeof o.volume === 'number' && o.volume >= 0 && o.volume <= 100) p.volume = o.volume;
    if (typeof o.muted === 'boolean') p.muted = o.muted;
    if ([1, 1.5, 2].includes(o.speed!)) p.speed = o.speed!;
    if (typeof o.shake === 'boolean') p.shake = o.shake;
  } catch { /* bozuk ya da kapalı depolama: varsayılan */ }
  return p;
}
export function savePrefs(p: Prefs): void { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* gizli pencere */ } }
