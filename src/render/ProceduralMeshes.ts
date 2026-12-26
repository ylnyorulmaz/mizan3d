import * as THREE from 'three';
import type { BuildingKind, UnitKind } from '../config/balance.ts';
import { PAL, lcg } from './Materials.ts';

type V3 = [number, number, number];
interface PartOpts { p?: V3; r?: V3; s?: V3 | number; glow?: number; jitter?: number; smooth?: boolean }

/** Low-poly parçaları tek köşe-renkli geometride toplar (tek çizim çağrısı). */
export class Kit {
  private pos: number[] = []; private nor: number[] = []; private col: number[] = []; private glow: number[] = [];
  private rnd = lcg(77);

  add(geo: THREE.BufferGeometry, color: number, o: PartOpts = {}): this {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const s = o.s === undefined ? [1, 1, 1] : typeof o.s === 'number' ? [o.s, o.s, o.s] : o.s;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(...(o.p ?? [0, 0, 0])),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...(o.r ?? [0, 0, 0]))),
      new THREE.Vector3(s[0], s[1], s[2]),
    );
    g.applyMatrix4(m);
    if (!o.smooth) g.computeVertexNormals();
    g.computeBoundingBox();
    const y0 = g.boundingBox!.min.y, h = Math.max(1e-3, g.boundingBox!.max.y - y0);
    const p = g.attributes.position!, n = g.attributes.normal!, c = new THREE.Color(color);
    for (let i = 0; i < p.count; i += 3) {
      // Yüzey başına ton oynaması + alttan üste guaj geçişi.
      const j = 1 + (this.rnd() - 0.5) * (o.jitter ?? 0.14);
      for (let k = i; k < i + 3; k++) {
        const t = o.glow ? 1 : (0.74 + 0.34 * ((p.getY(k) - y0) / h)) * j;
        this.pos.push(p.getX(k), p.getY(k), p.getZ(k));
        this.nor.push(n.getX(k), n.getY(k), n.getZ(k));
        // Gölgeye doğru mora kay.
        this.col.push(c.r * t, c.g * t * (0.94 + 0.06 * t), c.b * (t * 0.85 + 0.15));
        this.glow.push(o.glow ?? 0);
      }
    }
    return this;
  }
  box(w: number, h: number, d: number, color: number, o?: PartOpts): this { return this.add(new THREE.BoxGeometry(w, h, d), color, o); }
  cyl(rt: number, rb: number, h: number, seg: number, color: number, o?: PartOpts): this { return this.add(new THREE.CylinderGeometry(rt, rb, h, seg), color, o); }
  ball(r: number, color: number, o?: PartOpts, d = 1): this { return this.add(new THREE.IcosahedronGeometry(r, d), color, o); }
  dome(r: number, color: number, o?: PartOpts, seg = 12): this { return this.add(new THREE.SphereGeometry(r, seg, 5, 0, Math.PI * 2, 0, Math.PI / 2), color, o); }
  torus(r: number, t: number, color: number, o?: PartOpts, seg = 20): this { return this.add(new THREE.TorusGeometry(r, t, 5, seg), color, o); }
  cone(r: number, h: number, seg: number, color: number, o?: PartOpts): this { return this.add(new THREE.ConeGeometry(r, h, seg), color, o); }
  gem(r: number, color: number, o?: PartOpts): this { return this.add(new THREE.OctahedronGeometry(r, 0), color, o); }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aGlow', new THREE.Float32BufferAttribute(this.glow, 1));
    g.computeBoundingSphere();
    return g;
  }
}

/** Dişli çark (XY düzleminde). */
function gear(k: Kit, r: number, teeth: number, thick: number, color: number, p: V3, glow = 0): Kit {
  k.add(new THREE.TorusGeometry(r, r * 0.16, 4, teeth * 2), color, { p, s: [1, 1, thick / (r * 0.3)], glow });
  k.cyl(r * 0.26, r * 0.26, thick * 1.2, 8, PAL.iron, { p, r: [Math.PI / 2, 0, 0] });
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    k.box(r * 0.26, r * 0.24, thick, color, { p: [p[0] + Math.cos(a) * r * 1.18, p[1] + Math.sin(a) * r * 1.18, p[2]], r: [0, 0, a], glow });
    if (i % 3 === 0) k.box(r * 0.95, r * 0.13, thick * 0.7, color, { p: [p[0] + Math.cos(a) * r * 0.55, p[1] + Math.sin(a) * r * 0.55, p[2]], r: [0, 0, a], glow });
  }
  return k;
}

// ─────────────────────────── Birimler ───────────────────────────
export interface UnitParts {
  body: THREE.BufferGeometry;
  leg: THREE.BufferGeometry;
  /** Silah/araç kolu; pivot omuzda. */
  arm: THREE.BufferGeometry;
  legX: number; legY: number;
  arm0: V3; scale: number;
  /** Bacak yerine dönen tekerlek. */
  wheels?: boolean;
  /** Birden çok dingil varsa z konumları. */
  axles?: number[];
  /** Namlu ucu (yerel) — VFX için. */
  muzzle: V3;
}

const HOT = 0xffa040;

export const UNIT_PARTS: Record<UnitKind, () => UnitParts> = {
  tesisatci: () => ({
    body: new Kit()
      .cyl(0.2, 0.27, 0.46, 8, PAL.rust, { p: [0, 0.62, 0] })
      .cyl(0.28, 0.28, 0.07, 8, 0x4a3228, { p: [0, 0.46, 0] })
      .ball(0.17, 0xe3b48a, { p: [0, 0.98, 0.02] })
      .dome(0.21, PAL.gold, { p: [0, 1.02, 0] }, 8)
      .cyl(0.27, 0.27, 0.035, 10, PAL.gold, { p: [0, 1.03, 0.04] })
      .box(0.1, 0.07, 0.05, HOT, { p: [0, 1.11, 0.2], glow: 1 })
      .cyl(0.14, 0.14, 0.4, 8, PAL.brass, { p: [0, 0.68, -0.27] })
      .dome(0.14, PAL.crimson, { p: [0, 0.88, -0.27] }, 8)
      .cyl(0.06, 0.08, 0.34, 6, PAL.rust, { p: [0.26, 0.62, 0.06], r: [0.3, 0, 0.35] })
      .build(),
    leg: new Kit().box(0.14, 0.36, 0.16, 0x4a3b4a, { p: [0, -0.17, 0] }).box(0.16, 0.09, 0.24, 0x33272e, { p: [0, -0.35, 0.03] }).build(),
    arm: new Kit().cyl(0.05, 0.05, 0.6, 6, PAL.iron, { p: [0, 0.02, 0.2], r: [Math.PI / 2.4, 0, 0] })
      .torus(0.11, 0.045, 0x9aa0a8, { p: [0, 0.14, 0.52], r: [0.3, Math.PI / 2, 0] }, 8).ball(0.08, 0xe3b48a, { p: [0, 0, 0.06] }, 0).build(),
    legX: 0.12, legY: 0.4, arm0: [-0.27, 0.72, 0.05], scale: 1, muzzle: [0, 0.8, 0.6],
  }),
  tufekci: () => ({
    body: new Kit()
      .cyl(0.19, 0.3, 0.56, 8, PAL.crimson, { p: [0, 0.62, 0] })
      .cyl(0.2, 0.24, 0.12, 8, PAL.brass, { p: [0, 0.86, 0] })
      .box(0.09, 0.42, 0.03, PAL.ivory, { p: [0, 0.65, 0.25], r: [-0.16, 0, 0.5] })
      .ball(0.165, 0xe3b48a, { p: [0, 1.04, 0.02] })
      .cyl(0.15, 0.17, 0.3, 8, 0x3c2a35, { p: [0, 1.26, -0.01] })
      .cyl(0.27, 0.27, 0.035, 10, 0x3c2a35, { p: [0, 1.13, 0] })
      .cyl(0.175, 0.175, 0.06, 8, PAL.gold, { p: [0, 1.17, -0.01] })
      .box(0.24, 0.05, 0.05, HOT, { p: [0, 1.06, 0.16], glow: 0.9 })
      .cyl(0.1, 0.1, 0.34, 7, PAL.brass, { p: [0.1, 0.72, -0.26] })
      .cyl(0.035, 0.035, 0.3, 5, PAL.iron, { p: [0.1, 0.98, -0.28] })
      .ball(0.1, PAL.brass, { p: [0.22, 0.84, 0] }, 0).ball(0.1, PAL.brass, { p: [-0.22, 0.84, 0] }, 0)
      .build(),
    leg: new Kit().box(0.14, 0.38, 0.16, PAL.ivory, { p: [0, -0.16, 0] }).box(0.16, 0.18, 0.22, 0x33272e, { p: [0, -0.32, 0.02] }).build(),
    arm: new Kit()
      .cyl(0.035, 0.045, 1.05, 6, 0x5a5560, { p: [0, 0.02, 0.62], r: [Math.PI / 2, 0, 0] })
      .cyl(0.06, 0.05, 0.1, 6, PAL.gold, { p: [0, 0.02, 1.15], r: [Math.PI / 2, 0, 0] })
      .box(0.08, 0.14, 0.5, 0x6d4026, { p: [0, -0.03, 0.02] })
      .cyl(0.07, 0.07, 0.18, 6, PAL.brass, { p: [0, 0.09, 0.2], r: [Math.PI / 2, 0, 0] })
      .box(0.05, 0.05, 0.1, HOT, { p: [0.05, 0.09, 0.2], glow: 1 }).build(),
    legX: 0.11, legY: 0.4, arm0: [-0.16, 0.8, 0.14], scale: 1, muzzle: [-0.16, 0.85, 1.3],
  }),
  otomat: () => ({
    body: new Kit()
      .cyl(0.44, 0.36, 0.62, 8, PAL.brass, { p: [0, 0.88, 0] })
      .cyl(0.47, 0.47, 0.09, 8, PAL.crimson, { p: [0, 1.0, 0] })
      .cyl(0.46, 0.46, 0.05, 8, PAL.iron, { p: [0, 0.64, 0] })
      .dome(0.42, PAL.rust, { p: [0, 1.18, 0] }, 8)
      .cyl(0.17, 0.2, 0.2, 8, PAL.iron, { p: [0, 1.6, 0.05] })
      .box(0.24, 0.07, 0.06, 0xff8a2a, { p: [0, 1.6, 0.22], glow: 1.3 })
      .cyl(0.2, 0.2, 0.06, 10, 0xff8a2a, { p: [0, 0.9, 0.38], r: [Math.PI / 2, 0, 0], glow: 0.9 })
      .torus(0.22, 0.045, PAL.iron, { p: [0, 0.9, 0.4] }, 10)
      .box(0.05, 0.4, 0.04, PAL.iron, { p: [0, 0.9, 0.42] })
      .ball(0.24, PAL.crimson, { p: [0.5, 1.12, 0] }).ball(0.24, PAL.crimson, { p: [-0.5, 1.12, 0] })
      .cyl(0.08, 0.1, 0.5, 6, PAL.iron, { p: [0.32, 1.52, -0.24] }).cyl(0.08, 0.1, 0.5, 6, PAL.iron, { p: [-0.32, 1.52, -0.24] })
      .cyl(0.11, 0.11, 0.07, 6, PAL.gold, { p: [0.32, 1.76, -0.24] }).cyl(0.11, 0.11, 0.07, 6, PAL.gold, { p: [-0.32, 1.76, -0.24] })
      .cyl(0.09, 0.09, 0.5, 6, PAL.iron, { p: [0.55, 0.82, 0.08], r: [-0.25, 0, 0.1] })
      .ball(0.17, PAL.brass, { p: [0.58, 0.56, 0.16] }, 0)
      .build(),
    leg: new Kit().cyl(0.12, 0.14, 0.4, 6, PAL.iron, { p: [0, -0.18, 0] }).box(0.3, 0.16, 0.42, PAL.rust, { p: [0, -0.42, 0.05] }).build(),
    arm: new Kit().cyl(0.09, 0.09, 0.5, 6, PAL.iron, { p: [0, -0.2, 0.06], r: [-0.25, 0, 0] })
      .cyl(0.23, 0.23, 0.42, 8, PAL.brass, { p: [0, -0.5, 0.22], r: [Math.PI / 2, 0, 0] })
      .cyl(0.26, 0.26, 0.08, 8, PAL.crimson, { p: [0, -0.5, 0.42], r: [Math.PI / 2, 0, 0] }).build(),
    legX: 0.22, legY: 0.52, arm0: [-0.56, 1.1, 0], scale: 0.95, muzzle: [-0.5, 0.7, 0.7],
  }),
  batarya: () => ({
    body: new Kit()
      // Raylı kaide + kazan + kalkan
      .box(0.16, 0.12, 1.5, PAL.iron, { p: [0.3, 0.42, -0.05] }).box(0.16, 0.12, 1.5, PAL.iron, { p: [-0.3, 0.42, -0.05] })
      .box(0.8, 0.16, 0.7, PAL.rust, { p: [0, 0.54, -0.1] })
      .cyl(0.27, 0.27, 0.62, 9, PAL.brass, { p: [0, 0.78, -0.58], r: [Math.PI / 2, 0, 0] })
      .cyl(0.2, 0.2, 0.05, 9, 0xff8a2a, { p: [0, 0.78, -0.9], r: [Math.PI / 2, 0, 0], glow: 1.1 })
      .cyl(0.08, 0.1, 0.55, 6, PAL.iron, { p: [0.17, 1.2, -0.62] }).cyl(0.12, 0.12, 0.07, 6, PAL.gold, { p: [0.17, 1.46, -0.62] })
      .box(1.02, 0.5, 0.08, PAL.crimson, { p: [0, 0.86, 0.3], r: [-0.25, 0, 0] }).box(1.08, 0.07, 0.1, PAL.gold, { p: [0, 1.1, 0.24], r: [-0.25, 0, 0] })
      .box(0.14, 0.1, 0.12, HOT, { p: [0.36, 0.86, 0.36], glow: 1 }).box(0.14, 0.1, 0.12, HOT, { p: [-0.36, 0.86, 0.36], glow: 1 })
      .build(),
    leg: new Kit().cyl(0.34, 0.34, 0.12, 10, PAL.iron, { r: [0, 0, Math.PI / 2] }).torus(0.32, 0.05, PAL.brass, { r: [0, Math.PI / 2, 0] }, 12)
      .box(0.15, 0.5, 0.07, PAL.brass, {}).box(0.15, 0.07, 0.5, PAL.brass, {}).build(),
    arm: new Kit().add(new THREE.CylinderGeometry(0.13, 0.2, 1.7, 9).rotateX(Math.PI / 2 - 0.42), PAL.iron, { p: [0, 0.34, 0.72] })
      .add(new THREE.CylinderGeometry(0.19, 0.19, 0.14, 9).rotateX(Math.PI / 2 - 0.42), PAL.gold, { p: [0, 0.66, 1.42] })
      .add(new THREE.CylinderGeometry(0.22, 0.22, 0.12, 9).rotateX(Math.PI / 2 - 0.42), PAL.crimson, { p: [0, 0.22, 0.42] }).build(),
    legX: 0.52, legY: 0.34, arm0: [0, 0.68, -0.1], scale: 1, muzzle: [0, 1.45, 1.5], wheels: true,
  }),
  golem: () => ({
    body: new Kit()
      .ball(0.6, 0x7d7490, { p: [0, 1.12, 0], s: [1.05, 0.95, 0.8] }, 0).ball(0.4, 0x8b7d92, { p: [0, 0.66, 0], s: [1.1, 0.8, 0.9] }, 0)
      .ball(0.38, 0xa89bb0, { p: [0.66, 1.38, 0] }, 0).ball(0.38, 0xa89bb0, { p: [-0.66, 1.38, 0] }, 0)
      .box(0.36, 0.34, 0.34, 0x8b7d92, { p: [0, 1.72, 0.12], r: [0.1, 0, 0] })
      .box(0.26, 0.06, 0.06, PAL.teal, { p: [0, 1.74, 0.31], glow: 1.7 })
      // Göğüsteki mühür
      .cyl(0.3, 0.3, 0.08, 6, PAL.gold, { p: [0, 1.14, 0.5], r: [Math.PI / 2, 0, 0] }).torus(0.21, 0.04, PAL.teal, { p: [0, 1.14, 0.56], glow: 1.5 }, 6).gem(0.12, PAL.teal, { p: [0, 1.14, 0.58], glow: 1.8 })
      .gem(0.2, PAL.teal, { p: [0.42, 1.72, -0.25], s: [0.6, 1.9, 0.6], r: [-0.3, 0, -0.4], glow: 1 }).gem(0.16, PAL.teal, { p: [-0.4, 1.76, -0.25], s: [0.6, 1.9, 0.6], r: [-0.3, 0, 0.4], glow: 1 })
      .cyl(0.17, 0.21, 0.62, 6, 0x7d7490, { p: [0.78, 0.98, 0.1], r: [-0.25, 0, 0.12] }).ball(0.27, 0xa89bb0, { p: [0.84, 0.62, 0.2] }, 0)
      .build(),
    leg: new Kit().cyl(0.2, 0.24, 0.42, 6, 0x7d7490, { p: [0, -0.16, 0] }).box(0.42, 0.18, 0.5, 0x8b7d92, { p: [0, -0.4, 0.05] }).build(),
    arm: new Kit().cyl(0.18, 0.2, 0.6, 6, 0x7d7490, { p: [0, -0.28, 0.08], r: [-0.25, 0, 0] })
      .ball(0.36, 0xa89bb0, { p: [0, -0.7, 0.24] }, 0).torus(0.33, 0.045, PAL.teal, { p: [0, -0.7, 0.24], r: [Math.PI / 2, 0, 0], glow: 1.3 }, 7).build(),
    legX: 0.27, legY: 0.5, arm0: [-0.78, 1.36, 0], scale: 1.02, muzzle: [-0.6, 0.6, 0.9],
  }),
  kivilcim: () => ({
    body: new Kit()
      // Pirinç-demir şasi
      .box(0.12, 0.12, 1.5, PAL.iron, { p: [0.27, 0.4, 0] }).box(0.12, 0.12, 1.5, PAL.iron, { p: [-0.27, 0.4, 0] })
      .box(0.74, 0.14, 1.2, PAL.brass, { p: [0, 0.5, 0.02] })
      .box(0.7, 0.34, 0.1, PAL.crimson, { p: [0, 0.72, 0.52], r: [-0.3, 0, 0] }).box(0.76, 0.06, 0.12, PAL.gold, { p: [0, 0.89, 0.46], r: [-0.3, 0, 0] })
      // Bakır gaz tankı
      .cyl(0.33, 0.33, 0.62, 10, 0xc8693a, { p: [0, 0.88, -0.34], r: [Math.PI / 2, 0, 0] })
      .ball(0.33, 0xd87c48, { p: [0, 0.88, -0.66], s: [1, 1, 0.55] }).ball(0.33, 0xd87c48, { p: [0, 0.88, -0.02], s: [1, 1, 0.55] })
      .torus(0.34, 0.035, PAL.gold, { p: [0, 0.88, -0.16] }, 14).torus(0.34, 0.035, PAL.gold, { p: [0, 0.88, -0.52] }, 14)
      // Tank üstündeki gösterge yuvası (ışığı gaz düzeyine göre çizilir)
      .box(0.16, 0.12, 0.44, PAL.iron, { p: [0, 1.24, -0.34] }).cyl(0.045, 0.045, 0.2, 6, PAL.gold, { p: [0.2, 1.24, -0.6] })
      // Hortumlar
      .cyl(0.045, 0.045, 0.62, 6, PAL.iron, { p: [0.2, 0.9, 0.28], r: [Math.PI / 2.1, 0, 0] }).cyl(0.045, 0.045, 0.62, 6, PAL.iron, { p: [-0.2, 0.9, 0.28], r: [Math.PI / 2.1, 0, 0] })
      .build(),
    leg: new Kit().cyl(0.24, 0.24, 0.12, 10, PAL.iron, { r: [0, 0, Math.PI / 2] }).torus(0.23, 0.045, PAL.brass, { r: [0, Math.PI / 2, 0] }, 12)
      .box(0.15, 0.36, 0.06, PAL.gold, {}).box(0.15, 0.06, 0.36, PAL.gold, {}).build(),
    // Uzun çift ağızlı püskürtme namlusu
    arm: new Kit().cyl(0.055, 0.075, 1.05, 7, PAL.iron, { p: [0.11, 0, 0.5], r: [Math.PI / 2, 0, 0] }).cyl(0.055, 0.075, 1.05, 7, PAL.iron, { p: [-0.11, 0, 0.5], r: [Math.PI / 2, 0, 0] })
      .cyl(0.12, 0.075, 0.18, 8, PAL.gold, { p: [0.11, 0, 1.06], r: [Math.PI / 2, 0, 0] }).cyl(0.12, 0.075, 0.18, 8, PAL.gold, { p: [-0.11, 0, 1.06], r: [Math.PI / 2, 0, 0] })
      .cyl(0.07, 0.07, 0.03, 8, HOT, { p: [0.11, 0, 1.155], r: [Math.PI / 2, 0, 0], glow: 1.4 }).cyl(0.07, 0.07, 0.03, 8, HOT, { p: [-0.11, 0, 1.155], r: [Math.PI / 2, 0, 0], glow: 1.4 })
      .box(0.36, 0.1, 0.12, PAL.crimson, { p: [0, 0, 0.62] }).box(0.36, 0.16, 0.2, PAL.brass, { p: [0, 0, 0.05] }).build(),
    legX: 0.46, legY: 0.25, arm0: [0, 0.98, 0.42], scale: 1, muzzle: [0, 0.98, 1.6], wheels: true, axles: [0.46, -0.46],
  }),
  paratoner: () => ({
    body: new Kit()
      // Deri önlüklü saha mühendisi, kaynakçı gözlüğü
      .cyl(0.19, 0.31, 0.6, 8, 0x6d4a34, { p: [0, 0.6, 0] }).box(0.3, 0.44, 0.04, PAL.gold, { p: [0, 0.58, 0.25], r: [-0.2, 0, 0] })
      .cyl(0.25, 0.27, 0.07, 8, 0x33272e, { p: [0, 0.52, 0] }).ball(0.17, 0xe3b48a, { p: [0, 1.0, 0.02] }).dome(0.2, PAL.crimson, { p: [0, 1.04, 0] }, 8)
      .cyl(0.065, 0.065, 0.06, 8, 0x8fe8ff, { p: [0.075, 1.03, 0.17], r: [Math.PI / 2, 0, 0], glow: 1 }).cyl(0.065, 0.065, 0.06, 8, 0x8fe8ff, { p: [-0.075, 1.03, 0.17], r: [Math.PI / 2, 0, 0], glow: 1 })
      // Sırt bobini ve yüksek bakır direk
      .box(0.42, 0.4, 0.2, PAL.iron, { p: [0, 0.72, -0.28] }).cyl(0.11, 0.11, 0.34, 8, 0xd87c48, { p: [0.13, 0.98, -0.3] }).cyl(0.11, 0.11, 0.34, 8, 0xd87c48, { p: [-0.13, 0.98, -0.3] })
      .cyl(0.035, 0.055, 1.75, 6, 0xe08a4c, { p: [0, 1.7, -0.3] })
      .cyl(0.17, 0.12, 0.07, 8, PAL.ivory, { p: [0, 1.38, -0.3] }).cyl(0.15, 0.1, 0.07, 8, PAL.ivory, { p: [0, 1.62, -0.3] }).cyl(0.13, 0.08, 0.07, 8, PAL.ivory, { p: [0, 1.86, -0.3] })
      .torus(0.16, 0.03, 0xe08a4c, { p: [0, 2.3, -0.3], r: [Math.PI / 2, 0, 0] }, 12).ball(0.09, PAL.gold, { p: [0, 2.42, -0.3], glow: 0.5 }).cone(0.05, 0.34, 5, 0xffc08a, { p: [0, 2.64, -0.3] })
      .cone(0.03, 0.24, 4, 0xe08a4c, { p: [0.17, 2.4, -0.3], r: [0, 0, -0.6] }).cone(0.03, 0.24, 4, 0xe08a4c, { p: [-0.17, 2.4, -0.3], r: [0, 0, 0.6] })
      .build(),
    leg: new Kit().box(0.14, 0.36, 0.16, 0x3f4a5a, { p: [0, -0.17, 0] }).box(0.17, 0.11, 0.25, 0x33272e, { p: [0, -0.34, 0.03] }).build(),
    arm: new Kit().cyl(0.05, 0.055, 0.42, 6, PAL.iron, { p: [0, 0, 0.3], r: [Math.PI / 2, 0, 0] }).box(0.07, 0.15, 0.1, 0x6d4026, { p: [0, -0.07, 0.1] }).cyl(0.075, 0.06, 0.08, 6, PAL.gold, { p: [0, 0, 0.52], r: [Math.PI / 2, 0, 0] }).build(),
    legX: 0.12, legY: 0.4, arm0: [-0.27, 0.76, 0.08], scale: 1, muzzle: [-0.27, 0.8, 0.65],
  }),
  murit: () => ({
    body: new Kit()
      .cone(0.36, 0.86, 8, PAL.ivory, { p: [0, 0.55, 0] })
      .cyl(0.31, 0.35, 0.08, 8, PAL.teal, { p: [0, 0.2, 0], glow: 0.35 })
      .cyl(0.2, 0.25, 0.08, 8, PAL.indigo, { p: [0, 0.62, 0] })
      .ball(0.15, 0xd9a57c, { p: [0, 0.98, 0.03] })
      .cone(0.21, 0.4, 7, PAL.indigo, { p: [0, 1.12, -0.05], r: [-0.25, 0, 0] })
      .ball(0.09, PAL.teal, { p: [0.25, 0.55, 0.16], glow: 1 }, 0)
      .box(0.03, 0.2, 0.03, PAL.gold, { p: [0.25, 0.7, 0.16] })
      .build(),
    leg: new Kit().box(0.13, 0.2, 0.18, PAL.indigo, { p: [0, -0.1, 0.02] }).build(),
    arm: new Kit().cyl(0.03, 0.03, 0.9, 5, 0x7a5a3c, { p: [0, 0.05, 0.1] }).gem(0.1, PAL.gold, { p: [0, 0.55, 0.1], glow: 0.8 }).build(),
    legX: 0.11, legY: 0.2, arm0: [-0.27, 0.62, 0.05], scale: 1, muzzle: [0, 0.8, 0.5],
  }),
  sahit: () => ({
    body: new Kit()
      .cone(0.34, 1.05, 7, PAL.indigo, { p: [0, 0.62, 0] })
      .cyl(0.3, 0.34, 0.07, 7, PAL.gold, { p: [0, 0.16, 0] })
      .box(0.14, 0.62, 0.03, PAL.ivory, { p: [0, 0.55, 0.2], r: [-0.3, 0, 0] })
      .box(0.05, 0.5, 0.03, PAL.teal, { p: [0, 0.55, 0.225], r: [-0.3, 0, 0], glow: 1 })
      .cyl(0.28, 0.16, 0.14, 7, PAL.ivory, { p: [0, 0.98, -0.02] })
      .ball(0.16, 0x241c3c, { p: [0, 1.15, 0.02] })
      .cone(0.24, 0.5, 7, PAL.ivory, { p: [0, 1.32, -0.06], r: [-0.2, 0, 0] })
      .box(0.05, 0.045, 0.04, PAL.teal, { p: [0.06, 1.15, 0.16], glow: 2 }).box(0.05, 0.045, 0.04, PAL.teal, { p: [-0.06, 1.15, 0.16], glow: 2 })
      .torus(0.34, 0.022, PAL.gold, { p: [0, 1.28, -0.2], glow: 0.9 }, 18)
      .build(),
    leg: new Kit().box(0.1, 0.14, 0.14, PAL.indigo, { p: [0, -0.07, 0] }).build(),
    arm: new Kit().cyl(0.032, 0.032, 1.25, 5, PAL.gold, { p: [0, 0.05, 0.14] })
      .torus(0.15, 0.028, PAL.gold, { p: [0, 0.78, 0.14] }, 10).gem(0.13, PAL.teal, { p: [0, 0.78, 0.14], glow: 1.5 }).build(),
    legX: 0.1, legY: 0.14, arm0: [-0.3, 0.68, 0.05], scale: 1, muzzle: [-0.3, 1.4, 0.35],
  }),
  arif: () => ({
    body: new Kit()
      // Uzun çivit cübbe, altın şeritler
      .cone(0.42, 1.35, 9, 0x4a42b4, { p: [0, 0.74, 0] })
      .cyl(0.355, 0.42, 0.16, 9, PAL.gold, { p: [0, 0.15, 0] }).cyl(0.26, 0.28, 0.05, 9, PAL.gold, { p: [0, 0.55, 0] })
      .box(0.16, 0.86, 0.03, PAL.gold, { p: [0, 0.62, 0.25], r: [-0.28, 0, 0] })
      // Omuz pelerini ve geniş yakası
      .cone(0.37, 0.42, 9, 0x3a3390, { p: [0, 1.12, -0.02] }).cyl(0.3, 0.17, 0.13, 9, PAL.gold, { p: [0, 1.27, -0.03] })
      .box(0.42, 0.95, 0.04, 0x2f2a66, { p: [0, 0.68, -0.32], r: [0.2, 0, 0] })
      .ball(0.16, 0x1c1636, { p: [0, 1.42, 0.02] })
      .box(0.05, 0.05, 0.04, 0xffb04a, { p: [0.06, 1.43, 0.16], glow: 2 }).box(0.05, 0.05, 0.04, PAL.teal, { p: [-0.06, 1.43, 0.16], glow: 2 })
      // Başın üstünde süzülen sivri taç
      .cyl(0.23, 0.19, 0.08, 6, PAL.gold, { p: [0, 1.67, 0], glow: 0.25 })
      .cone(0.16, 0.62, 6, 0x4a42b4, { p: [0, 2.0, 0] }).gem(0.075, 0xff9a40, { p: [0, 2.36, 0], glow: 1.8 })
      .cone(0.05, 0.26, 4, PAL.gold, { p: [0.21, 1.81, 0], r: [0, 0, -0.18] }).cone(0.05, 0.26, 4, PAL.gold, { p: [-0.21, 1.81, 0], r: [0, 0, 0.18] })
      .cone(0.05, 0.26, 4, PAL.gold, { p: [0, 1.81, 0.21], r: [0.18, 0, 0] }).cone(0.05, 0.26, 4, PAL.gold, { p: [0, 1.81, -0.21], r: [-0.18, 0, 0] })
      .build(),
    leg: new Kit().box(0.11, 0.12, 0.2, PAL.gold, { p: [0, -0.05, 0.04] }).build(),
    // Uzun asa: iki çatal arasında yarısı kor, yarısı turkuaz küre
    arm: new Kit().cyl(0.032, 0.042, 1.85, 6, 0x6d4026, { p: [0, 0.12, 0.16] }).cyl(0.06, 0.05, 0.1, 6, PAL.gold, { p: [0, 0.98, 0.16] })
      .cone(0.04, 0.42, 4, PAL.gold, { p: [0.17, 1.2, 0.16], r: [0, 0, -0.12] }).cone(0.04, 0.42, 4, PAL.gold, { p: [-0.17, 1.2, 0.16], r: [0, 0, 0.12] })
      .box(0.38, 0.05, 0.06, PAL.gold, { p: [0, 1.03, 0.16] })
      .gem(0.13, 0xff8a35, { p: [0.03, 1.24, 0.16], glow: 1.5 }).gem(0.12, PAL.teal, { p: [-0.03, 1.24, 0.16], r: [0, 0.8, 0.5], glow: 1.5 }).build(),
    legX: 0.12, legY: 0.12, arm0: [-0.38, 0.78, 0.08], scale: 1, muzzle: [-0.38, 2.02, 0.26],
  }),
  sifaci: () => ({
    body: new Kit()
      // Fildişi cübbe, turkuaz pelerin, altın hale
      .cone(0.38, 1.05, 9, PAL.ivory, { p: [0, 0.6, 0] }).cyl(0.32, 0.38, 0.09, 9, PAL.gold, { p: [0, 0.14, 0] }).cyl(0.25, 0.27, 0.05, 9, PAL.teal, { p: [0, 0.5, 0], glow: 0.7 })
      .box(0.12, 0.6, 0.03, PAL.teal, { p: [0, 0.56, 0.225], r: [-0.32, 0, 0], glow: 0.8 })
      .cone(0.33, 0.4, 9, 0x2a9d98, { p: [0, 0.95, -0.03] }).box(0.38, 0.7, 0.04, 0x2a9d98, { p: [0, 0.6, -0.27], r: [0.22, 0, 0] })
      .ball(0.16, 0xd9a57c, { p: [0, 1.17, 0.03] }).dome(0.2, PAL.ivory, { p: [0, 1.17, -0.02], r: [-0.35, 0, 0] }, 9)
      .torus(0.25, 0.028, PAL.gold, { p: [0, 1.46, -0.08], r: [Math.PI / 2 - 0.3, 0, 0], glow: 1.1 }, 18)
      .build(),
    leg: new Kit().box(0.1, 0.13, 0.16, PAL.gold, { p: [0, -0.06, 0.02] }).build(),
    // Kıvrık asanın ucunda altın kafesli turkuaz fener
    arm: new Kit().cyl(0.032, 0.036, 1.5, 6, PAL.gold, { p: [0, 0.12, 0.14] }).torus(0.16, 0.03, PAL.gold, { p: [0.0, 0.88, 0.28], r: [0, Math.PI / 2, 0] }, 12)
      .cone(0.15, 0.12, 6, PAL.gold, { p: [0, 0.72, 0.42] }).gem(0.13, 0x7ff5ea, { p: [0, 0.55, 0.42], s: [1, 1.25, 1], glow: 1.9 }).cyl(0.13, 0.09, 0.06, 6, PAL.gold, { p: [0, 0.39, 0.42] })
      .box(0.02, 0.3, 0.02, PAL.gold, { p: [0.12, 0.55, 0.42] }).box(0.02, 0.3, 0.02, PAL.gold, { p: [-0.12, 0.55, 0.42] }).build(),
    legX: 0.1, legY: 0.14, arm0: [-0.33, 0.7, 0.06], scale: 1, muzzle: [-0.33, 1.25, 0.48],
  }),
  muhafiz: () => ({
    body: new Kit()
      .cyl(0.38, 0.3, 0.62, 7, PAL.ivory, { p: [0, 0.88, 0] })
      .cyl(0.3, 0.42, 0.34, 7, PAL.indigo, { p: [0, 0.5, 0] })
      .cyl(0.4, 0.4, 0.07, 7, PAL.gold, { p: [0, 0.68, 0] })
      .ball(0.21, PAL.indigo, { p: [0, 1.36, 0.02] })
      .cone(0.17, 0.42, 6, PAL.gold, { p: [0, 1.64, 0] })
      .box(0.24, 0.05, 0.05, PAL.teal, { p: [0, 1.36, 0.2], glow: 1.6 })
      .ball(0.23, PAL.gold, { p: [0.44, 1.14, 0] }).ball(0.23, PAL.gold, { p: [-0.44, 1.14, 0] })
      // Rün kalkanı
      .cyl(0.52, 0.52, 0.09, 6, PAL.indigo, { p: [0.24, 0.86, 0.52], r: [Math.PI / 2, 0, 0] })
      .torus(0.5, 0.05, PAL.gold, { p: [0.24, 0.86, 0.53] }, 6)
      .torus(0.27, 0.035, PAL.teal, { p: [0.24, 0.86, 0.58], glow: 1.5 }, 6)
      .gem(0.13, PAL.teal, { p: [0.24, 0.86, 0.6], glow: 1.7 })
      .build(),
    leg: new Kit().cyl(0.11, 0.13, 0.34, 6, PAL.ivory, { p: [0, -0.15, 0] }).box(0.24, 0.12, 0.34, PAL.gold, { p: [0, -0.32, 0.04] }).build(),
    arm: new Kit().cyl(0.08, 0.08, 0.4, 6, PAL.ivory, { p: [0, -0.18, 0.06] })
      .cyl(0.035, 0.035, 0.6, 5, PAL.gold, { p: [0, -0.32, 0.4], r: [Math.PI / 2, 0, 0] })
      .gem(0.22, PAL.teal, { p: [0, -0.32, 0.78], s: [0.6, 1, 1.4], glow: 0.7 }).build(),
    legX: 0.18, legY: 0.38, arm0: [-0.48, 1.1, 0.02], scale: 0.98, muzzle: [-0.4, 0.8, 0.8],
  }),
};

// ─────────────────────────── Binalar ───────────────────────────
export interface BuildingParts {
  body: THREE.BufferGeometry;
  /** Dönen/süzülen parça. */
  spin?: { geo: THREE.BufferGeometry; p: V3; axis: 'y' | 'z'; speed: number; float?: number; aim?: boolean };
  /** Baca ağızları (buhar). */
  vents: V3[];
}

const win = (k: Kit, x: number, y: number, z: number, ry: number, w = 0.24, h = 0.36): Kit =>
  k.box(w + 0.1, h + 0.1, 0.05, 0x3b2a30, { p: [x, y, z], r: [0, ry, 0] }).box(w, h, 0.09, 0xffa13c, { p: [x, y, z], r: [0, ry, 0], glow: 1.25 });

export const BUILDING_PARTS: Partial<Record<BuildingKind, () => BuildingParts>> = {
  mizanUssu: () => {
    const k = new Kit();
    k.cyl(2.0, 2.1, 0.3, 12, 0x6a5650, { p: [0, 0.15, 0] });
    k.cyl(1.5, 1.72, 1.35, 12, 0xa8623c, { p: [0, 0.95, 0] });
    k.cyl(1.62, 1.62, 0.14, 12, PAL.brass, { p: [0, 1.66, 0] });
    k.dome(1.48, PAL.rust, { p: [0, 1.7, 0], s: [1, 0.72, 1] }, 12);
    for (let i = 0; i < 6; i++) k.torus(1.49, 0.045, PAL.gold, { p: [0, 1.7, 0], r: [0, (i / 6) * Math.PI, 0], s: [1, 0.73, 1] }, 24);
    // Saat kulesi
    k.cyl(0.62, 0.72, 1.9, 8, 0xb4754a, { p: [0, 3.0, 0] });
    k.cyl(0.78, 0.78, 0.14, 8, PAL.brass, { p: [0, 3.95, 0] });
    k.cone(0.76, 1.05, 8, 0x7c3426, { p: [0, 4.5, 0] });
    k.cyl(0.03, 0.03, 0.5, 5, PAL.gold, { p: [0, 5.2, 0] }).ball(0.1, PAL.gold, { p: [0, 5.45, 0], glow: 0.6 });
    // Kameraya bakan yüzde parlayan kadran.
    k.add(new THREE.CylinderGeometry(0.4, 0.4, 0.08, 16).rotateX(Math.PI / 2), 0xffcf87, { p: [0.49, 3.35, 0.49], r: [0, Math.PI / 4, 0], glow: 0.75 });
    k.add(new THREE.TorusGeometry(0.42, 0.05, 5, 16), PAL.gold, { p: [0.5, 3.35, 0.5], r: [0, Math.PI / 4, 0] });
    k.box(0.05, 0.3, 0.03, 0x33272e, { p: [0.53, 3.45, 0.53], r: [0, Math.PI / 4, 0] }).box(0.2, 0.05, 0.03, 0x33272e, { p: [0.6, 3.35, 0.47], r: [0, Math.PI / 4, 0] });
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + 0.2; win(k, Math.sin(a) * 1.62, 0.95, Math.cos(a) * 1.62, a); }
    // Kapı, yan kazanlar, bacalar
    k.box(0.9, 1.0, 0.3, PAL.iron, { p: [1.18, 0.75, 1.18], r: [0, Math.PI / 4, 0] }).box(0.6, 0.72, 0.34, 0xff9a3c, { p: [1.19, 0.65, 1.19], r: [0, Math.PI / 4, 0], glow: 0.9 });
    k.cyl(0.5, 0.5, 1.1, 10, PAL.brass, { p: [-1.55, 0.8, 0.9] }).dome(0.5, PAL.gold, { p: [-1.55, 1.35, 0.9] }, 10);
    k.cyl(0.17, 0.22, 2.2, 7, PAL.iron, { p: [-1.35, 1.9, -0.9] }).cyl(0.24, 0.24, 0.14, 7, PAL.crimson, { p: [-1.35, 2.95, -0.9] });
    k.cyl(0.15, 0.2, 1.8, 7, PAL.iron, { p: [0.9, 1.9, -1.35] }).cyl(0.22, 0.22, 0.14, 7, PAL.crimson, { p: [0.9, 2.8, -1.35] });
    const g = new Kit(); gear(g, 0.62, 12, 0.16, PAL.gold, [0, 0, 0]);
    return { body: k.build(), spin: { geo: g.build(), p: [-0.5, 2.0, 1.62], axis: 'z', speed: 0.5 }, vents: [[-1.35, 3.1, -0.9], [0.9, 2.95, -1.35]] };
  },
  sondaj: () => {
    const k = new Kit();
    k.cyl(0.95, 1.0, 0.22, 10, 0x5e4c4c, { p: [0, 0.11, 0] });
    k.torus(0.72, 0.09, PAL.teal, { p: [0, 0.24, 0], r: [Math.PI / 2, 0, 0], glow: 0.9 }, 16);
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2, x = Math.cos(a), z = Math.sin(a);
      k.add(new THREE.CylinderGeometry(0.05, 0.075, 2.55, 5).rotateX(-0.21).rotateY(Math.PI / 2 - a), PAL.iron, { p: [x * 0.52, 1.4, z * 0.52] });
    }
    for (const [y, r] of [[0.95, 0.88], [1.65, 0.7]] as const) k.add(new THREE.TorusGeometry(r * 0.78, 0.04, 4, 4), PAL.rust, { p: [0, y, 0], r: [Math.PI / 2, 0, 0] });
    k.cyl(0.24, 0.3, 1.9, 8, PAL.brass, { p: [0, 1.25, 0] }).cyl(0.33, 0.33, 0.12, 8, PAL.crimson, { p: [0, 1.75, 0] }).cyl(0.12, 0.12, 0.7, 6, PAL.teal, { p: [0, 0.35, 0], glow: 1 });
    k.cyl(0.42, 0.36, 0.34, 8, PAL.rust, { p: [0, 2.72, 0] }).cone(0.46, 0.4, 8, PAL.crimson, { p: [0, 3.08, 0] });
    win(k, 0.27, 2.72, 0.27, Math.PI / 4, 0.18, 0.18);
    k.box(0.5, 0.55, 0.5, 0xa8623c, { p: [-0.62, 0.48, 0.55] }).cyl(0.08, 0.1, 0.9, 6, PAL.iron, { p: [-0.7, 1.05, 0.42] });
    win(k, -0.62, 0.5, 0.82, 0, 0.18, 0.2);
    const g = new Kit(); gear(g, 0.32, 9, 0.1, PAL.gold, [0, 0, 0]);
    return { body: k.build(), spin: { geo: g.build(), p: [0, 1.75, 0.42], axis: 'z', speed: 1.6 }, vents: [[-0.7, 1.55, 0.42]] };
  },
  kisla: () => {
    const k = new Kit();
    k.box(2.8, 0.2, 2.8, 0x6a5650, { p: [0, 0.1, 0] });
    k.box(2.4, 1.15, 1.9, 0xa8623c, { p: [0, 0.75, -0.15] });
    k.add(new THREE.CylinderGeometry(0.98, 0.98, 2.46, 10, 1, false, 0, Math.PI).rotateZ(Math.PI / 2), PAL.crimson, { p: [0, 1.3, -0.15], r: [-Math.PI / 2 + Math.PI / 2, 0, 0], s: [1, 0.72, 1] });
    for (const x of [-1.15, -0.4, 0.4, 1.15]) k.add(new THREE.TorusGeometry(1.0, 0.055, 4, 10, Math.PI).rotateY(Math.PI / 2), PAL.brass, { p: [x, 1.3, -0.15], s: [1, 0.74, 1] });
    // Kapı + pencereler
    k.box(0.95, 1.0, 0.14, PAL.iron, { p: [0, 0.68, 0.82] }).box(0.66, 0.78, 0.18, 0xff9a3c, { p: [0, 0.6, 0.82], glow: 0.8 });
    win(k, -0.85, 0.85, 0.82, 0); win(k, 0.85, 0.85, 0.82, 0); win(k, 1.22, 0.85, -0.5, Math.PI / 2); win(k, 1.22, 0.85, 0.25, Math.PI / 2);
    // Baca, kazan, flama
    k.cyl(0.17, 0.22, 1.9, 7, PAL.iron, { p: [-0.95, 1.7, -0.95] }).cyl(0.24, 0.24, 0.13, 7, PAL.gold, { p: [-0.95, 2.6, -0.95] });
    k.cyl(0.32, 0.32, 0.85, 8, PAL.brass, { p: [1.15, 0.6, 1.1], r: [0, 0, Math.PI / 2] }).torus(0.33, 0.04, PAL.rust, { p: [1.15, 0.6, 1.1], r: [0, Math.PI / 2, 0] }, 10);
    k.cyl(0.035, 0.035, 1.5, 5, PAL.iron, { p: [-1.2, 0.9, 1.15] }).box(0.5, 0.36, 0.03, PAL.crimson, { p: [-0.94, 1.45, 1.15] }).box(0.14, 0.14, 0.05, PAL.gold, { p: [-0.94, 1.45, 1.15], r: [0, 0, 0.78] });
    const g = new Kit(); gear(g, 0.36, 10, 0.12, PAL.gold, [0, 0, 0]);
    return { body: k.build(), spin: { geo: g.build(), p: [0, 1.55, 0.98], axis: 'z', speed: 0.7 }, vents: [[-0.95, 2.75, -0.95]] };
  },
  tazyik: () => {
    const k = new Kit();
    k.cyl(0.95, 1.0, 0.2, 8, 0x5e4c4c, { p: [0, 0.1, 0] }).cyl(0.58, 0.8, 1.3, 8, 0xa8623c, { p: [0, 0.82, 0] });
    k.cyl(0.72, 0.72, 0.12, 8, PAL.brass, { p: [0, 0.62, 0] }).cyl(0.82, 0.66, 0.24, 8, PAL.iron, { p: [0, 1.56, 0] }).cyl(0.84, 0.84, 0.07, 8, PAL.gold, { p: [0, 1.7, 0] });
    for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2; win(k, Math.sin(a) * 0.66, 0.98, Math.cos(a) * 0.66, a, 0.16, 0.24); }
    k.cyl(0.22, 0.22, 0.75, 8, PAL.brass, { p: [-0.72, 0.55, 0.5] }).dome(0.22, PAL.crimson, { p: [-0.72, 0.92, 0.5] }, 8).cyl(0.06, 0.06, 0.7, 6, PAL.rust, { p: [-0.55, 1.2, 0.36], r: [0.3, 0, -0.35] });
    // Dönen taret: ikiz buhar topu
    const g = new Kit();
    g.cyl(0.46, 0.52, 0.3, 8, PAL.rust, { p: [0, 0.15, 0] }).dome(0.44, PAL.crimson, { p: [0, 0.3, 0] }, 8);
    for (const x of [-0.17, 0.17]) g.cyl(0.09, 0.12, 0.95, 7, PAL.iron, { p: [x, 0.3, 0.62], r: [Math.PI / 2, 0, 0] }).cyl(0.13, 0.13, 0.12, 7, PAL.gold, { p: [x, 0.3, 1.06], r: [Math.PI / 2, 0, 0] });
    g.box(0.3, 0.09, 0.08, HOT, { p: [0, 0.5, 0.36], glow: 1.3 }).cyl(0.09, 0.11, 0.42, 6, PAL.iron, { p: [0, 0.66, -0.28] });
    return { body: k.build(), spin: { geo: g.build(), p: [0, 1.74, 0], axis: 'y', speed: 0, aim: true }, vents: [[-0.72, 1.2, 0.5]] };
  },
  dokumhane: () => {
    const k = new Kit(), brick = 0x9a5438;
    k.box(2.85, 0.2, 2.85, 0x5e4c4c, { p: [0, 0.1, 0] });
    // Tuğla döküm salonu ve testere dişi çatı
    k.box(1.75, 1.2, 2.3, brick, { p: [-0.5, 0.8, -0.1] }).box(1.85, 0.1, 2.4, PAL.brass, { p: [-0.5, 1.42, -0.1] });
    for (const z of [-0.82, -0.05, 0.72]) k.add(new THREE.CylinderGeometry(0.5, 0.5, 1.7, 3).rotateZ(Math.PI / 2), PAL.iron, { p: [-0.5, 1.6, z - 0.08], s: [1, 0.72, 0.8] }).box(1.5, 0.3, 0.05, 0xffa13c, { p: [-0.5, 1.68, z + 0.17], r: [-0.5, 0, 0], glow: 1.1 });
    // Yüksek fırın: ağzı kameraya bakan kor
    k.cyl(0.52, 0.72, 1.7, 9, 0x6d4a40, { p: [0.86, 1.0, 0.1] }).cyl(0.74, 0.74, 0.1, 9, PAL.brass, { p: [0.86, 0.7, 0.1] }).cyl(0.62, 0.62, 0.1, 9, PAL.brass, { p: [0.86, 1.35, 0.1] }).cyl(0.4, 0.54, 0.34, 9, PAL.crimson, { p: [0.86, 2.0, 0.1] }).cyl(0.34, 0.34, 0.08, 9, 0xff8a2a, { p: [0.86, 2.18, 0.1], glow: 1.6 });
    k.box(0.5, 0.5, 0.2, PAL.iron, { p: [0.95, 0.55, 0.78] }).box(0.34, 0.36, 0.24, 0xff7a20, { p: [0.95, 0.52, 0.79], glow: 1.5 });
    // Erimiş maden oluğu ve kalıp
    k.box(0.16, 0.06, 0.55, 0xffb040, { p: [0.95, 0.26, 1.1], glow: 1.6 }).box(0.7, 0.16, 0.34, PAL.iron, { p: [0.8, 0.26, 1.3] }).box(0.52, 0.06, 0.2, 0xffa030, { p: [0.8, 0.35, 1.3], glow: 1.4 });
    // İki ince uzun baca
    for (const [x, z, h] of [[0.75, -0.95, 3.2], [1.2, -0.8, 2.7]] as const) k.cyl(0.13, 0.19, h, 7, PAL.rust, { p: [x, h / 2 + 0.1, z] }).cyl(0.2, 0.2, 0.12, 7, PAL.gold, { p: [x, h + 0.06, z] });
    win(k, -1.0, 0.8, 1.06, 0); win(k, -0.35, 0.8, 1.06, 0);
    const g = new Kit(); gear(g, 0.42, 10, 0.14, PAL.gold, [0, 0, 0]);
    return { body: k.build(), spin: { geo: g.build(), p: [-0.68, 1.5, 1.2], axis: 'z', speed: 0.6 }, vents: [[0.75, 3.35, -0.95], [1.2, 2.85, -0.8]] };
  },
  nobet: () => {
    const k = new Kit(), stone = 0xe2cfa6;
    k.cyl(0.95, 1.02, 0.2, 6, 0x8b7d92, { p: [0, 0.1, 0] }).cyl(0.72, 0.84, 0.2, 6, stone, { p: [0, 0.3, 0] });
    k.cyl(0.3, 0.52, 1.75, 5, 0x7d7490, { p: [0, 1.25, 0] }).cyl(0.42, 0.34, 0.16, 5, PAL.gold, { p: [0, 2.14, 0] });
    for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2 + 0.63; k.box(0.09, 0.8, 0.05, PAL.teal, { p: [Math.sin(a) * 0.36, 1.2, Math.cos(a) * 0.36], r: [-0.1, a, 0], glow: 1.3 }); }
    for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2 + 0.5; k.gem(0.17, PAL.indigo, { p: [Math.sin(a) * 0.8, 0.62, Math.cos(a) * 0.8], s: [0.8, 2.2, 0.8] }).gem(0.08, PAL.gold, { p: [Math.sin(a) * 0.8, 1.08, Math.cos(a) * 0.8], glow: 0.9 }); }
    const g = new Kit();
    g.ball(0.3, PAL.teal, { glow: 1.4 }).torus(0.5, 0.045, PAL.gold, { r: [1.1, 0, 0], glow: 0.5 }, 20).torus(0.62, 0.03, PAL.teal, { r: [1.9, 0.5, 0], glow: 1.1 }, 20);
    return { body: k.build(), spin: { geo: g.build(), p: [0, 2.72, 0], axis: 'y', speed: 1.3, float: 0.09 }, vents: [] };
  },
  hikmet: () => {
    const k = new Kit(), stone = 0xe2cfa6;
    k.cyl(1.42, 1.5, 0.2, 6, 0x8b7d92, { p: [0, 0.1, 0] }).cyl(1.2, 1.28, 0.18, 6, stone, { p: [0, 0.28, 0] });
    k.torus(0.98, 0.05, PAL.teal, { p: [0, 0.39, 0], r: [Math.PI / 2, 0, 0], glow: 1.2 }, 24);
    // Altı sütun, açık halka saçak ve sivri kuleler
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2, x = Math.sin(a), z = Math.cos(a);
      k.cyl(0.09, 0.12, 1.45, 6, PAL.ivory, { p: [x * 1.12, 1.08, z * 1.12] }).cyl(0.16, 0.12, 0.1, 6, PAL.gold, { p: [x * 1.12, 1.82, z * 1.12] }).cone(0.15, 0.62, 6, PAL.indigo, { p: [x * 1.12, 2.24, z * 1.12] }).gem(0.06, PAL.gold, { p: [x * 1.12, 2.6, z * 1.12], glow: 1 });
    }
    k.torus(1.12, 0.09, stone, { p: [0, 1.9, 0], r: [Math.PI / 2, 0, 0], s: [1, 1, 1.2] }, 6).torus(1.12, 0.045, PAL.gold, { p: [0, 2.02, 0], r: [Math.PI / 2, 0, 0], glow: 0.4 }, 6);
    // Ortada altın mangal ve turkuaz ocak
    k.cyl(0.24, 0.36, 0.5, 8, stone, { p: [0, 0.6, 0] }).cyl(0.52, 0.28, 0.26, 8, PAL.gold, { p: [0, 0.95, 0] }).cyl(0.44, 0.44, 0.06, 8, 0x8ffcf0, { p: [0, 1.08, 0], glow: 1.6 });
    k.gem(0.26, PAL.teal, { p: [0, 1.32, 0], s: [0.8, 1.8, 0.8], glow: 1.7 }).gem(0.16, 0xffd98a, { p: [0.18, 1.24, 0.08], s: [0.7, 1.7, 0.7], glow: 1.5 }).gem(0.15, 0x9ffff4, { p: [-0.16, 1.22, -0.08], s: [0.7, 1.6, 0.7], glow: 1.5 });
    k.box(0.5, 0.12, 0.34, PAL.ivory, { p: [0, 0.26, 1.36] }).box(0.36, 0.05, 0.36, PAL.gold, { p: [0, 0.34, 1.34] });
    // Üstte süzülen açık kitap ve çevresinde dönen yazı halkası
    const g = new Kit();
    g.box(0.44, 0.05, 0.56, PAL.ivory, { p: [0.21, 0.05, 0], r: [0, 0, 0.28], glow: 0.35 }).box(0.44, 0.05, 0.56, PAL.ivory, { p: [-0.21, 0.05, 0], r: [0, 0, -0.28], glow: 0.35 }).box(0.46, 0.04, 0.62, PAL.indigo, { p: [0.21, 0, 0], r: [0, 0, 0.28] }).box(0.46, 0.04, 0.62, PAL.indigo, { p: [-0.21, 0, 0], r: [0, 0, -0.28] });
    g.torus(0.72, 0.03, PAL.gold, { r: [Math.PI / 2, 0, 0], glow: 0.8 }, 24);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; g.gem(0.075, i % 2 ? PAL.teal : 0xffd98a, { p: [Math.cos(a) * 0.72, 0, Math.sin(a) * 0.72], glow: 1.5 }); }
    return { body: k.build(), spin: { geo: g.build(), p: [0, 2.35, 0], axis: 'y', speed: 0.7, float: 0.1 }, vents: [] };
  },
  emanetUssu: () => {
    const k = new Kit(), stone = 0xe2cfa6;
    k.cyl(2.0, 2.15, 0.26, 8, 0x8b7d92, { p: [0, 0.13, 0] }).cyl(1.75, 1.85, 0.2, 8, stone, { p: [0, 0.34, 0] });
    k.cyl(1.2, 1.36, 1.2, 8, stone, { p: [0, 1.0, 0] });
    k.cyl(1.36, 1.3, 0.16, 8, PAL.gold, { p: [0, 1.65, 0] });
    k.dome(1.24, PAL.indigo, { p: [0, 1.7, 0], s: [1, 0.95, 1] }, 12);
    for (let i = 0; i < 4; i++) k.torus(1.25, 0.035, PAL.teal, { p: [0, 1.7, 0], r: [0, (i / 4) * Math.PI, 0], s: [1, 0.96, 1], glow: 0.9 }, 24);
    k.cyl(0.05, 0.09, 0.5, 6, PAL.gold, { p: [0, 3.05, 0] }).gem(0.2, PAL.teal, { p: [0, 3.45, 0], glow: 1.6 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8, x = Math.sin(a), z = Math.cos(a);
      k.cyl(0.1, 0.13, 1.35, 6, PAL.ivory, { p: [x * 1.6, 1.05, z * 1.6] }).ball(0.13, PAL.gold, { p: [x * 1.6, 1.8, z * 1.6] }, 0);
      k.box(0.3, 0.62, 0.1, i % 2 ? PAL.teal : 0xffc868, { p: [Math.sin(a - Math.PI / 8) * 1.24, 0.95, Math.cos(a - Math.PI / 8) * 1.24], r: [0, a - Math.PI / 8, 0], glow: 0.85 });
    }
    for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + (i * Math.PI) / 2; k.cone(0.2, 1.0, 5, PAL.indigo, { p: [Math.sin(a) * 1.95, 0.8, Math.cos(a) * 1.95] }).gem(0.12, PAL.gold, { p: [Math.sin(a) * 1.95, 1.42, Math.cos(a) * 1.95], glow: 0.9 }); }
    const g = new Kit();
    g.torus(1.75, 0.07, PAL.gold, { r: [Math.PI / 2, 0, 0], glow: 0.45 }, 32);
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; g.gem(0.15, PAL.teal, { p: [Math.cos(a) * 1.75, 0, Math.sin(a) * 1.75], glow: 1.4 }); }
    return { body: k.build(), spin: { geo: g.build(), p: [0, 2.75, 0], axis: 'y', speed: 0.45, float: 0.12 }, vents: [] };
  },
  mabet: () => {
    const k = new Kit(), stone = 0xe2cfa6;
    k.cyl(0.95, 1.0, 0.2, 8, 0x8b7d92, { p: [0, 0.1, 0] }).cyl(0.7, 0.82, 0.22, 8, stone, { p: [0, 0.3, 0] });
    k.torus(0.62, 0.06, PAL.teal, { p: [0, 0.42, 0], r: [Math.PI / 2, 0, 0], glow: 1.3 }, 16);
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2, x = Math.sin(a), z = Math.cos(a);
      k.add(new THREE.CylinderGeometry(0.06, 0.13, 1.25, 5).rotateX(-0.28).rotateY(a), stone, { p: [x * 0.8, 0.8, z * 0.8] });
      k.gem(0.1, PAL.gold, { p: [x * 0.62, 1.5, z * 0.62], glow: 0.9 });
    }
    const g = new Kit();
    g.gem(0.42, PAL.teal, { s: [0.85, 2.4, 0.85], glow: 0.95 });
    g.torus(0.56, 0.035, PAL.gold, { r: [Math.PI / 2 + 0.25, 0, 0], glow: 0.5 }, 20);
    for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; g.gem(0.1, 0x9ff0e4, { p: [Math.cos(a) * 0.62, -0.5, Math.sin(a) * 0.62], glow: 1.2 }); }
    return { body: k.build(), spin: { geo: g.build(), p: [0, 1.95, 0], axis: 'y', speed: 0.8, float: 0.1 }, vents: [] };
  },
  tekke: () => {
    const k = new Kit(), stone = 0xe2cfa6;
    k.cyl(1.55, 1.62, 0.2, 4, 0x8b7d92, { p: [0, 0.1, 0], r: [0, Math.PI / 4, 0], s: [1.2, 1, 1.2] });
    k.box(2.1, 1.05, 2.0, stone, { p: [0, 0.72, -0.1] }).box(2.24, 0.14, 2.14, PAL.gold, { p: [0, 1.28, -0.1] });
    k.dome(0.82, PAL.indigo, { p: [0, 1.33, -0.1] }, 10).cyl(0.03, 0.05, 0.35, 5, PAL.gold, { p: [0, 2.3, -0.1] });
    for (const x of [-0.92, 0.92]) for (const z of [-0.98, 0.78]) k.dome(0.28, PAL.indigo, { p: [x, 1.33, z] }, 8).cyl(0.02, 0.03, 0.16, 4, PAL.gold, { p: [x, 1.68, z] });
    // Eyvan kapı + parlayan niş
    k.box(0.9, 1.1, 0.2, PAL.ivory, { p: [0, 0.75, 0.94] }).cyl(0.45, 0.45, 0.2, 10, PAL.ivory, { p: [0, 1.3, 0.94], r: [Math.PI / 2, 0, 0] });
    k.box(0.5, 0.8, 0.24, PAL.teal, { p: [0, 0.6, 0.95], glow: 0.9 }).cyl(0.25, 0.25, 0.24, 8, PAL.teal, { p: [0, 1.0, 0.95], r: [Math.PI / 2, 0, 0], glow: 0.9 });
    for (const z of [-0.6, 0, 0.5]) k.box(0.08, 0.5, 0.26, 0xffc868, { p: [1.06, 0.75, z], glow: 0.9 });
    k.cyl(0.13, 0.17, 2.3, 7, stone, { p: [-1.2, 1.25, 1.15] }).cyl(0.22, 0.22, 0.08, 7, PAL.gold, { p: [-1.2, 1.95, 1.15] }).cone(0.18, 0.55, 7, PAL.indigo, { p: [-1.2, 2.65, 1.15] });
    const g = new Kit(); g.torus(0.42, 0.04, PAL.gold, { r: [Math.PI / 2, 0, 0], glow: 0.7 }, 18).gem(0.15, PAL.teal, { glow: 1.6 });
    return { body: k.build(), spin: { geo: g.build(), p: [0, 2.6, -0.1], axis: 'y', speed: 0.9, float: 0.07 }, vents: [] };
  },
};

/** Hat zemine gömülü ve incedir: üstünden geçen birimi örtmesin. Kolun boyu hücreyi doldurduğundan değişmez. */
const THIN = 0.62, SINK = 0.06;
const slim = (g: THREE.BufferGeometry, arm: boolean): THREE.BufferGeometry => g.scale(arm ? 1 : THIN, THIN, THIN).translate(0, -SINK, 0);
/** Hat parçaları: göbek + tek yöne (+x) kol; 4 yöne döndürülür. */
export const PIPE_PARTS: Record<'boru' | 'kanal', () => { hub: THREE.BufferGeometry; arm: THREE.BufferGeometry }> = {
  boru: () => ({
    hub: slim(new Kit().box(0.46, 0.14, 0.46, 0x5e4c4c, { p: [0, 0.07, 0] }).ball(0.23, PAL.brass, { p: [0, 0.32, 0] })
      .cyl(0.09, 0.09, 0.05, 8, PAL.crimson, { p: [0, 0.56, 0] }).cyl(0.03, 0.03, 0.12, 5, PAL.iron, { p: [0, 0.52, 0] }).build(), false),
    arm: slim(new Kit().cyl(0.145, 0.145, 0.5, 8, PAL.brass, { p: [0.25, 0.32, 0], r: [0, 0, Math.PI / 2] })
      .cyl(0.195, 0.195, 0.09, 8, PAL.rust, { p: [0.45, 0.32, 0], r: [0, 0, Math.PI / 2] })
      .box(0.16, 0.05, 0.12, 0xffa13c, { p: [0.28, 0.455, 0], glow: 0.8 }).build(), true),
  }),
  kanal: () => ({
    hub: slim(new Kit().cyl(0.36, 0.42, 0.14, 8, 0xcdbb98, { p: [0, 0.07, 0] }).cyl(0.2, 0.2, 0.05, 8, PAL.teal, { p: [0, 0.15, 0], glow: 1.1 })
      .gem(0.1, PAL.gold, { p: [0, 0.32, 0], glow: 0.7 }).build(), false),
    arm: slim(new Kit().box(0.5, 0.13, 0.16, 0xcdbb98, { p: [0.25, 0.065, 0.2] }).box(0.5, 0.13, 0.16, 0xcdbb98, { p: [0.25, 0.065, -0.2] })
      .box(0.5, 0.07, 0.24, PAL.teal, { p: [0.25, 0.05, 0], glow: 1.1 }).build(), true),
  }),
};

/** Aralık Düğümü: yarısı vana, yarısı mihrap. */
export const CENTER_PARTS = (): { body: THREE.BufferGeometry; wheel: THREE.BufferGeometry } => {
  const k = new Kit(), stone = 0xcdb088;
  k.cyl(1.0, 1.14, 0.22, 10, 0x8b7d92, { p: [0, 0.11, 0] }).cyl(0.72, 0.84, 0.3, 10, stone, { p: [0, 0.36, 0] }).cyl(0.24, 0.32, 0.9, 8, PAL.brass, { p: [0, 0.9, 0] });
  for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + (i * Math.PI) / 2, x = Math.sin(a) * 0.9, z = Math.cos(a) * 0.9; k.cyl(0.08, 0.13, 1.0, 5, stone, { p: [x, 0.7, z] }).gem(0.12, i % 2 ? PAL.teal : 0xffa040, { p: [x, 1.32, z], glow: 1 }); }
  const w = new Kit(); gear(w, 0.5, 8, 0.12, PAL.gold, [0, 0, 0]); w.gem(0.2, 0xfff0cc, { p: [0, 0, 0], s: [1, 1, 1.6], glow: 1 });
  return { body: k.build(), wheel: w.build().rotateX(Math.PI / 2) };
};

export const PROP_PARTS = {
  tree: () => new Kit()
    .cyl(0.08, 0.14, 0.7, 6, 0x6b4538, { p: [0, 0.35, 0] })
    .ball(0.62, 0x4f8f45, { p: [0, 1.05, 0], s: [1, 0.85, 1] }).ball(0.46, 0x6fae4c, { p: [0.28, 1.42, 0.14], s: [1, 0.85, 1] })
    .ball(0.42, 0x8fc257, { p: [-0.16, 1.68, 0.05], s: [1, 0.85, 1] }).ball(0.36, 0x47803f, { p: [-0.42, 1.12, 0.2] }).build(),
  rock: () => new Kit().ball(0.52, 0x8a7a88, { p: [0, 0.24, 0], s: [1, 0.8, 0.85], r: [0.3, 0.4, 0] }, 0)
    .ball(0.32, 0xa08f96, { p: [0.36, 0.14, 0.24], r: [0.8, 0, 0.4] }, 0).ball(0.26, 0x6fa052, { p: [-0.1, 0.55, 0], s: [1.2, 0.4, 1.1] }, 0).build(),
  tuft: () => new Kit().cone(0.05, 0.34, 3, 0x9ad15c, { p: [0, 0.15, 0], r: [0, 0, 0.12] }).cone(0.045, 0.28, 3, 0x7fb84a, { p: [0.09, 0.12, 0.03], r: [0, 1, -0.3] })
    .cone(0.045, 0.26, 3, 0xb4dc6c, { p: [-0.08, 0.12, 0.04], r: [0.25, 2, 0.3] }).build(),
  flower: () => new Kit().cone(0.03, 0.26, 3, 0x7fb84a, { p: [0, 0.12, 0] }).ball(0.07, 0xffd27a, { p: [0, 0.28, 0] }, 0).ball(0.055, 0xf08a5d, { p: [0.12, 0.2, 0.06] }, 0).build(),
  node: () => {
    const k = new Kit();
    for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; k.ball(0.22 + (i % 3) * 0.05, 0x7d7490, { p: [Math.cos(a) * 1.0, 0.05, Math.sin(a) * 1.0], r: [a, i, 0] }, 0); }
    k.cyl(0.85, 0.85, 0.08, 14, 0x3fd8cf, { p: [0, 0.05, 0], glow: 0.75 }).cyl(0.42, 0.42, 0.06, 10, 0xc9fff2, { p: [0, 0.1, 0], glow: 0.6 });
    k.gem(0.2, PAL.teal, { p: [0.72, 0.34, -0.5], s: [0.7, 2, 0.7], glow: 1.1 }).gem(0.15, PAL.teal, { p: [-0.8, 0.26, 0.3], s: [0.7, 2, 0.7], r: [0, 0, 0.3], glow: 1.1 }).gem(0.13, PAL.gold, { p: [-0.55, 0.24, -0.7], s: [0.7, 2, 0.7], glow: 1 });
    return k.build();
  },
  flag: () => new Kit().cyl(0.035, 0.035, 1.3, 5, PAL.iron, { p: [0, 0.65, 0] }).box(0.5, 0.3, 0.03, 0xffffff, { p: [0.26, 1.12, 0], glow: 0.35 }).cyl(0.16, 0.2, 0.08, 8, PAL.gold, { p: [0, 0.04, 0] }).build(),
  scaffold: () => {
    const k = new Kit(), w = 0x9a6f45;
    for (const x of [-0.47, 0.47]) for (const z of [-0.47, 0.47]) k.box(0.05, 1, 0.05, w, { p: [x, 0.5, z] });
    for (const y of [0.45, 0.95]) for (const s of [-0.47, 0.47]) k.box(0.98, 0.035, 0.03, w, { p: [0, y, s] }).box(0.03, 0.035, 0.98, w, { p: [s, y, 0] });
    k.box(0.03, 1.06, 0.03, w, { p: [0, 0.48, 0.48], r: [0, 0, 1.05] }).box(0.03, 1.06, 0.03, w, { p: [0.48, 0.48, 0], r: [1.05, 0, 0] });
    return k.build();
  },
};
