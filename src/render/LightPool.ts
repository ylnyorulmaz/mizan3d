import * as THREE from 'three';
import { shared } from './Materials.ts';

export const MAX_LIGHTS = 8;

interface Slot { light: THREE.PointLight; left: number; life: number; peak: number; key: number; fresh: boolean; prio: number }

/**
 * En fazla 8 PointLight'lık havuz. Işıklar sahnede hep durur (sayı değişirse gölgelendiriciler
 * yeniden derlenir); boşta olan `intensity = 0` ile bekler.
 */
export class LightPool {
  readonly group = new THREE.Group();
  private slots: Slot[] = [];
  /** Doğrulama: aynı anda yanan en çok ışık. */
  peakActive = 0;

  constructor(n = MAX_LIGHTS) {
    for (let i = 0; i < Math.min(n, MAX_LIGHTS); i++) {
      const light = new THREE.PointLight(0xffffff, 0, 6, 1.6);
      this.group.add(light);
      this.slots.push({ light, left: 0, life: 1, peak: 0, key: 0, fresh: false, prio: 0 });
    }
  }

  get active(): number { let n = 0; for (const s of this.slots) if (s.left > 0) n++; return n; }
  get size(): number { return this.slots.length; }

  /** Boş ışık; yoksa ömrü en az kalan parlama; o da yoksa daha düşük öncelikli bir mermi ışığı. */
  private take(prio: number): Slot | null {
    let best: Slot | null = null, carried: Slot | null = null;
    for (const s of this.slots) {
      if (s.left <= 0) return s;
      if (s.key === 0) { if (s.prio <= prio && (!best || s.left < best.left)) best = s; }
      else if (s.prio < prio) carried ??= s;
    }
    return best ?? carried;
  }

  private set(s: Slot, x: number, y: number, z: number, color: number, peak: number, dist: number): void {
    s.light.position.set(x, y, z);
    s.light.color.setHex(color);
    s.light.distance = dist;
    s.peak = peak;
  }

  /** Kısa ömürlü parlama. */
  flash(x: number, y: number, z: number, color: number, peak: number, life: number, dist = 6, prio = 0): void {
    const s = this.take(prio);
    if (!s) return;
    this.set(s, x, y, z, color, peak, dist);
    s.life = s.left = life; s.key = 0; s.prio = prio;
    s.light.intensity = peak;
  }

  /** Bir mermiyle uçan ışık; çağrılmadığı ilk karede havuza döner. */
  follow(key: number, x: number, y: number, z: number, color: number, peak: number, dist = 6, prio = 0): void {
    const s = this.slots.find((q) => q.left > 0 && q.key === key) ?? this.take(prio);
    if (!s) return;
    this.set(s, x, y, z, color, peak, dist);
    s.key = key; s.prio = prio; s.fresh = true; s.left = s.life = 1;
    s.light.intensity = peak;
  }

  update(dt: number): void {
    let n = 0;
    this.slots.forEach((s, i) => {
      if (s.key) {
        // Mermi bu kare yenilenmediyse ışığı havuza iade et.
        if (!s.fresh) s.left = 0;
        s.fresh = false;
      } else if (s.left > 0) {
        // Doğduğu kare tam parlak çizilir, sonra söner.
        s.light.intensity = s.peak * (s.left / s.life);
        s.left = s.light.intensity > 0 ? s.left - dt : 0;
      } else s.light.intensity = 0;
      if (s.key && s.left <= 0) { s.key = 0; s.light.intensity = 0; }
      if (s.light.intensity > 0) n++;
      // Su yüzeyi kendi gölgelendiricisini kullanır; ışıkları oraya da aktar.
      const p = s.light.position, c = s.light.color, k = s.light.intensity * 0.09;
      shared.uLightPos.value[i]!.set(p.x, p.y, p.z, s.light.distance);
      shared.uLightCol.value[i]!.set(c.r * k, c.g * k, c.b * k);
    });
    this.peakActive = Math.max(this.peakActive, n);
  }
}
