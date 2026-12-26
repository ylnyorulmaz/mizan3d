import * as THREE from 'three';
import { CENTER, GAS, SIM_DT, SPELLS, UNITS, type BuildingKind, type UnitKind } from '../config/balance.ts';
import { MAP_SIZE } from '../sim/MapGen.ts';
import type { Building, SimWorld, Team, Unit } from '../sim/SimWorld.ts';
import { TILE } from './ParticlePool.ts';
import { PAL, toonMaterial, type ObjUniforms } from './Materials.ts';
import { BUILDING_PARTS, CENTER_PARTS, PIPE_PARTS, PROP_PARTS, UNIT_PARTS, type BuildingParts, type UnitParts } from './ProceduralMeshes.ts';
import type { VfxRenderer } from './VfxRenderer.ts';

const CAP = 160;
/** Ölümde solup küçülme ve isabet parlaması süreleri (sn). */
const DEATH = 0.25, HIT = 0.08;

class Inst {
  readonly mesh: THREE.InstancedMesh;
  private fx: THREE.InstancedBufferAttribute;
  private n = 0;
  private cap: number;
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, cap: number) {
    this.cap = cap;
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.fx = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aInst', this.fx);
    this.mesh.castShadow = true; this.mesh.receiveShadow = true; this.mesh.frustumCulled = false;
  }
  begin(): void { this.n = 0; }
  push(m: THREE.Matrix4, flash: number, power: number, shade: number, fade = 1): void {
    if (this.n >= this.cap) return;
    this.mesh.setMatrixAt(this.n, m);
    this.fx.setXYZW(this.n++, flash, power, shade, fade);
  }
  end(): void {
    this.mesh.count = this.n; this.mesh.visible = this.n > 0;
    this.mesh.instanceMatrix.needsUpdate = true; this.fx.needsUpdate = true;
  }
}

interface Rig { parts: UnitParts; body: Inst; leg: Inst; arm: Inst }
interface BView {
  b: Building; group: THREE.Group; body: THREE.Mesh; spin: THREE.Mesh | null; parts: BuildingParts;
  mats: { mat: THREE.MeshToonMaterial; u: ObjUniforms }[]; scaffold: THREE.Mesh | null; gone: boolean; ventT: number; dieT: number; jamT: number;
}

export interface UnitPose { x: number; y: number; z: number }

/** Birim, bina ve hat görselleri; simülasyonu yalnızca okur. */
export class EntityRenderer {
  readonly group = new THREE.Group();
  private sim: SimWorld;
  private team: Team;
  private vfx: VfxRenderer;
  private rigs = new Map<UnitKind, Rig>();
  private views = new Map<number, BView>();
  private pipes: Record<'boru' | 'kanal', { hub: Inst; arm: Inst }>;
  private seen = new Set<number>();
  private dying: { u: Unit; t: number }[] = [];
  private pipeT = 0;
  /** Bağlı çıkarıcı → üs hattı boyunca hücre merkezleri. */
  private flows: { pts: number[]; team: Team; mizan: boolean }[] = [];
  private buildingGeo = new Map<BuildingKind, BuildingParts>();
  private scaffoldGeo = PROP_PARTS.scaffold();
  private scaffoldMat = toonMaterial().mat;
  private flag: THREE.Mesh;
  private wheel: THREE.Mesh;
  private netSeen = -1;
  /** Binaların son görsel tekleme anı (render zamanı). */
  readonly jams = new Map<number, number>();
  readonly poses = new Map<number, UnitPose>();

  private M = new THREE.Matrix4(); private L = new THREE.Matrix4(); private T = new THREE.Matrix4();
  private Q = new THREE.Quaternion(); private E = new THREE.Euler(); private P = new THREE.Vector3(); private SV = new THREE.Vector3();

  constructor(sim: SimWorld, team: Team, vfx: VfxRenderer) {
    this.sim = sim; this.team = team; this.vfx = vfx;
    const mat = toonMaterial({ instanced: true }).mat;
    for (const k of Object.keys(UNITS) as UnitKind[]) {
      const parts = UNIT_PARTS[k]();
      const rig = { parts, body: new Inst(parts.body, mat, CAP), leg: new Inst(parts.leg, mat, CAP * 2), arm: new Inst(parts.arm, mat, CAP) };
      this.rigs.set(k, rig);
      this.group.add(rig.body.mesh, rig.leg.mesh, rig.arm.mesh);
    }
    const mk = (k: 'boru' | 'kanal'): { hub: Inst; arm: Inst } => {
      const g = PIPE_PARTS[k](), r = { hub: new Inst(g.hub, mat, 500), arm: new Inst(g.arm, mat, 1600) };
      this.group.add(r.hub.mesh, r.arm.mesh);
      return r;
    };
    this.pipes = { boru: mk('boru'), kanal: mk('kanal') };
    const fm = toonMaterial().mat;
    fm.color.set(sim.factions[team] === 'mizan' ? PAL.crimson : PAL.teal);
    this.flag = new THREE.Mesh(PROP_PARTS.flag(), fm);
    const cp = CENTER_PARTS(), cm = toonMaterial().mat, cb = new THREE.Mesh(cp.body, cm), cy = sim.map.heightAt(CENTER.x, CENTER.z);
    this.wheel = new THREE.Mesh(cp.wheel, cm);
    cb.position.set(CENTER.x, cy, CENTER.z); this.wheel.position.set(CENTER.x, cy + 1.42, CENTER.z);
    for (const m of [cb, this.wheel]) { m.castShadow = m.receiveShadow = true; this.group.add(m); }
    this.flag.visible = false; this.flag.castShadow = true;
    this.group.add(this.flag);
  }

  onUnitDeath(u: Unit): void { if (u.team === this.team || this.sim.isVisible(this.team, u.x, u.z)) this.dying.push({ u, t: 0 }); }
  isSeen(b: Building): boolean { return b.team === this.team || this.seen.has(b.id); }
  setFlag(b: Building | null): void {
    const r = b?.rally;
    this.flag.visible = !!r;
    if (r) this.flag.position.set(r.x, this.sim.map.heightAt(r.x, r.z), r.z);
  }

  private parts(k: BuildingKind): BuildingParts {
    let p = this.buildingGeo.get(k);
    if (!p) { p = BUILDING_PARTS[k]!(); this.buildingGeo.set(k, p); }
    return p;
  }

  /** Yerleştirme hayaleti için bina ağı. */
  ghost(kind: BuildingKind): { obj: THREE.Group; tint(ok: boolean): void; dispose(): void } {
    const m = toonMaterial({ transparent: true }), obj = new THREE.Group();
    m.mat.depthWrite = true;
    const own: THREE.BufferGeometry[] = [];
    if (kind === 'boru' || kind === 'kanal') { own.push(PIPE_PARTS[kind]().hub); obj.add(new THREE.Mesh(own[0], m.mat)); }
    else {
      const p = this.parts(kind);
      obj.add(new THREE.Mesh(p.body, m.mat));
      if (p.spin) { const s = new THREE.Mesh(p.spin.geo, m.mat); s.position.set(...p.spin.p); obj.add(s); }
    }
    return { obj, dispose: () => { m.mat.dispose(); for (const g of own) g.dispose(); }, tint: (ok) => m.u.uGhost.value.set(ok ? 0.35 : 1, ok ? 0.9 : 0.16, ok ? 0.55 : 0.12, ok ? 0.35 : 0.6) };
  }

  /** Simge çekimi için tekil statik model. */
  model(kind: UnitKind | BuildingKind): THREE.Group {
    const g = new THREE.Group(), mat = toonMaterial().mat;
    const add = (geo: THREE.BufferGeometry, x = 0, y = 0, z = 0): void => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); };
    if (kind in UNIT_PARTS) {
      // Örnekli geometrilerin aInst niteliğine dokunmamak için taze parça üret.
      const p = UNIT_PARTS[kind as UnitKind]();
      add(p.body); add(p.leg, p.legX, p.legY); add(p.leg, -p.legX, p.legY); add(p.arm, ...p.arm0);
      g.rotation.y = 0.35;
    } else if (kind === 'boru' || kind === 'kanal') {
      const p = PIPE_PARTS[kind]();
      add(p.hub); add(p.arm);
      const back = new THREE.Mesh(p.arm, mat); back.rotation.y = Math.PI; g.add(back);
    } else {
      const p = this.parts(kind as BuildingKind);
      add(p.body); if (p.spin) add(p.spin.geo, ...p.spin.p);
    }
    return g;
  }

  /** Paylaşılan bina geometrilerine dokunmadan geçici modeli bırakır. */
  freeModel(g: THREE.Group): void {
    const keep = new Set<THREE.BufferGeometry>();
    for (const p of this.buildingGeo.values()) { keep.add(p.body); if (p.spin) keep.add(p.spin.geo); }
    for (const m of g.children as THREE.Mesh[]) { if (!keep.has(m.geometry)) m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
  }

  update(alpha: number, time: number, dt: number, simDt: number): void {
    this.updateUnits(alpha, dt);
    this.updateBuildings(alpha, time, dt, simDt);
    const c = this.sim.center;
    if (simDt > 0) this.wheel.rotation.y += dt * (c.taker !== -1 && !c.contested ? 4 : c.owner !== -1 ? 1.2 : 0.15);
    this.pipeT -= dt;
    // Hat koptuğu karede sönsün: ağ sürümü değiştiyse bekleme.
    if (this.pipeT <= 0 || this.netSeen !== this.sim.netVersion) {
      this.netSeen = this.sim.netVersion; this.pipeT = 0.12; this.rebuildPipes(); }
    this.drawFlows(time);
  }

  private part(inst: Inst, x: number, y: number, z: number, rx: number, rz: number, flash: number, power: number, fade: number): void {
    this.L.compose(this.P.set(x, y, z), this.Q.setFromEuler(this.E.set(rx, 0, rz)), this.SV.set(1, 1, 1));
    inst.push(this.T.multiplyMatrices(this.M, this.L), flash, power, 1, fade);
  }

  private updateUnits(alpha: number, dt: number): void {
    for (const r of this.rigs.values()) { r.body.begin(); r.leg.begin(); r.arm.begin(); }
    this.poses.clear();
    const now = this.sim.time + alpha * SIM_DT - SIM_DT;
    for (const u of this.sim.units) {
      if (!this.sim.entityVisible(this.team, u)) continue;
      this.drawUnit(u, alpha, now, 0);
    }
    for (let i = this.dying.length - 1; i >= 0; i--) {
      const d = this.dying[i]!;
      d.t += dt;
      if (d.t > DEATH) { this.dying.splice(i, 1); continue; }
      this.drawUnit(d.u, 1, now, d.t);
    }
    for (const r of this.rigs.values()) { r.body.end(); r.leg.end(); r.arm.end(); }
  }

  private drawUnit(u: Unit, a: number, now: number, dead: number): void {
    const rig = this.rigs.get(u.kind)!, { parts } = rig, def = u.def;
    const x = u.px + (u.x - u.px) * a, z = u.pz + (u.z - u.pz) * a;
    let df = u.face - u.pface;
    if (df > Math.PI) df -= Math.PI * 2; else if (df < -Math.PI) df += Math.PI * 2;
    const yaw = u.pface + df * a, tank = def.role === 'tank' || def.role === 'siege', robe = def.faction === 'emanet' && !tank;
    let y = Math.max(this.sim.map.heightAt(x, z), -0.62);
    if (!dead) this.poses.set(u.id, { x, y, z });
    const ph = now * def.speed * (tank ? 3.6 : 4.2) + u.id * 1.7;
    const walk = u.moving && !dead ? 1 : 0;
    const swing = Math.sin(ph) * (tank ? 0.45 : 0.62) * walk;
    const bob = walk * Math.abs(Math.cos(ph)) * (tank ? 0.07 : 0.06) + (robe && !dead ? 0.05 + Math.sin(now * 2.2 + u.id) * 0.03 : 0) + (walk ? 0 : Math.sin(now * 1.9 + u.id) * 0.012);
    const sinceA = now - u.lastAttack, sinceM = now - u.lastMisfire, sinceH = now - u.lastHit;
    let lean = walk * 0.09, armX = 0, back = 0, shake = 0;
    if (def.range > 2) {
      const k = Math.max(0, 1 - sinceA / 0.3);
      if (parts.wheels) { back = k * k * 0.42; lean = -k * 0.1; }
      else if (def.faction === 'mizan') { back = k * k * 0.2; armX = -k * 0.35 + (walk ? 0.45 : 0); lean -= k * 0.16; }
      else { armX = k * 0.75; lean += k * 0.12; }
    } else {
      // Kurulma → iniş → toparlanma
      const s = sinceA / (tank ? 0.55 : 0.4);
      if (s >= 0 && s < 1) armX = s < 0.25 ? -2.1 + s * 9.5 : 0.28 * (1 - s);
      else armX = -swing * 0.7;
      if (s >= 0 && s < 1) lean += Math.sin(s * Math.PI) * 0.17;
    }
    if (sinceM >= 0 && sinceM < 0.45) { shake = Math.sin(now * 90) * 0.05; back = 0.08; armX = 0.45; }
    if (u.inter.active && def.mechanical) shake += Math.sin(now * 60 + u.id) * 0.012;
    const roll = parts.wheels ? (x * Math.sin(yaw) + z * Math.cos(yaw)) * (parts.axles ? 4 : 2.9) : swing;
    let rx = lean, rz = Math.sin(ph) * 0.05 * walk, scale = parts.scale * 1.08, fade = 1;
    if (dead) {
      const t = Math.min(1, dead / DEATH);
      rx -= t * 0.5; scale *= 1 - t * t * 0.7; fade = 1 - t * 0.9;
    }
    const flash = dead ? Math.max(0, 1 - dead / HIT) : sinceH >= 0 && sinceH < HIT ? 1 : 0;
    this.M.compose(this.P.set(x + shake, y + bob * scale, z), this.Q.setFromEuler(this.E.set(rx, yaw, rz, 'YXZ')), this.SV.set(scale, scale, scale));
    this.E.order = 'XYZ';
    this.part(rig.body, 0, 0, 0, 0, 0, flash, 1, fade);
    for (const az of parts.axles ?? [0]) this.part(rig.leg, parts.legX, parts.legY, az, roll, 0, flash, 1, fade);
    for (const az of parts.axles ?? [0]) this.part(rig.leg, -parts.legX, parts.legY, az, parts.wheels ? roll : -swing, 0, flash, 1, fade);
    const [ax, ay, az] = parts.arm0;
    this.part(rig.arm, ax, ay, az - back, armX, 0, flash, 1, fade);
    // Otomat omuz bacaları
    if (u.kind === 'otomat' && !dead && this.vfx.chance(walk ? 6 : 1.6)) this.vfx.steam(x, y + 1.95, z, 0.7, true);
    if (def.gas && !dead) {
      const s = Math.sin(yaw), c = Math.cos(yaw);
      // Tank göstergesi: dört amber lamba gaz düzeyiyle söner.
      for (let i = 0; i < 4; i++) {
        const lit = Math.max(0, Math.min(1, u.gas / GAS.max * 4 - i)), gz = -0.49 + i * 0.1;
        if (lit > 0.05) this.vfx.glow(x + s * gz, y + 1.42, z + c * gz, u.cooling ? 0xff4a1a : 0xffa632, 0.26, lit * (u.cooling ? 0.5 + 0.5 * Math.sin(now * 14) : 1));
      }
      const m = this.muzzle(u, x, z, yaw);
      if (now - u.flameAt < 0.12) this.vfx.flame(u.id, m, s, c, SPELLS.flame.length - 1.5);
      else {
        this.vfx.glow(m.x, m.y, m.z, 0xff8a2a, 0.3, 0.7 + 0.3 * Math.sin(now * 9 + u.id));
        if (u.cooling && this.vfx.chance(16)) this.vfx.vent(m.x, m.y, m.z, s, c);
      }
    } else if (parts.wheels && !dead && this.vfx.chance(1.4)) this.vfx.steam(x - Math.sin(yaw) * 0.6, y + 1.55, z - Math.cos(yaw) * 0.6, 0.6, u.inter.misfireChance > 0.2);
    // Alev değen birim kısa süre tutuşmuş kalır.
    if (u.singedUntil > now && !dead && this.vfx.chance(22)) this.vfx.emit({ x: x + (Math.random() - 0.5) * 0.6, y: y + 0.3 + Math.random() * 0.9, z: z + (Math.random() - 0.5) * 0.6, vy: 1.1, color: Math.random() < 0.6 ? 0xff6418 : 0xffb43a, size: 0.42, grow: -0.8, life: 0.35, alpha: 0.85, add: true });
    // Basınç alanındaki savaşçıya is ve buhar çöker.
    if (u.damped && !dead && this.vfx.chance(3)) this.vfx.emit({ x: x + (Math.random() - 0.5) * 0.5, y: y + 1.3, z: z + (Math.random() - 0.5) * 0.5, vy: -0.35, color: Math.random() < 0.5 ? 0x4a3438 : 0xd99a58, size: 0.22, grow: 0.3, life: 0.8, alpha: 0.45 });
    if (u.kind === 'arif' && !dead) {
      // Asa küresi kor ile turkuaz arasında döner; çevresinde iki renkli kıvılcım.
      const m = this.muzzle(u, x, z, yaw), hot = 0.5 + 0.5 * Math.sin(now * 2.4 + u.id), hold = now < u.castUntil ? 1.7 : 1;
      this.vfx.glow(m.x, m.y, m.z, 0xff8a35, 0.95 * hold, 0.25 + 0.7 * hot); this.vfx.glow(m.x, m.y, m.z, 0x35d6d0, 0.95 * hold, 0.95 - 0.7 * hot);
      for (let i = 0; i < 2; i++) { const q = now * 5 + i * Math.PI + u.id; this.vfx.glow(m.x + Math.cos(q) * 0.26, m.y + Math.sin(q * 0.7) * 0.1, m.z + Math.sin(q) * 0.26, i ? 0xffc27a : 0x9ffff4, 0.24, 1, TILE.star); }
    }
    if (u.kind === 'paratoner' && !dead) {
      // Direk ucu: hazırken mavi-beyaz çıtırtı, boşalınca sönük bakır.
      const s = Math.sin(yaw), c = Math.cos(yaw), tx = x - s * 0.32, tz = z - c * 0.32, ready = u.rodAt <= now;
      this.vfx.glow(tx, y + 2.72, tz, ready ? 0x8fdcff : 0xff8a4a, ready ? 0.55 + 0.1 * Math.sin(now * 7 + u.id) : 0.3, ready ? 0.9 : 0.5);
      if (ready && this.vfx.chance(3)) this.vfx.glow(tx, y + 2.72, tz, 0xffffff, 0.8, 1, TILE.star, Math.random() * 3);
      for (const id of u.aid) { const p = this.poses.get(id); if (p && this.vfx.chance(5)) this.vfx.weld(p.x + (Math.random() - 0.5) * 0.6, p.y + 0.5 + Math.random() * 0.6, p.z + (Math.random() - 0.5) * 0.6, true); }
    }
    if (u.kind === 'sifaci' && !dead) {
      const m = this.muzzle(u, x, z, yaw);
      this.vfx.glow(m.x, m.y, m.z, 0x4ff0e6, 0.9 + 0.12 * Math.sin(now * 3 + u.id), 0.75); this.vfx.glow(m.x, m.y, m.z, 0xffd98a, 0.4, 0.8);
      for (const id of u.aid) { const e = this.sim.unit(id); if (e && this.sim.entityVisible(this.team, e)) this.vfx.healBeam(u.id * 7 + id, m, e.px + (e.x - e.px) * a, this.sim.map.heightAt(e.x, e.z) + 0.8, e.pz + (e.z - e.pz) * a); }
    }
    if (walk && this.vfx.chance(1.5)) this.vfx.dust(x, y, z, 1);
    if (u.inter.active && def.mechanical && !dead) this.vfx.static(u.id, x, y, z, def.radius + 0.22);
  }

  /** Namlu ucunun dünya konumu. */
  muzzle(u: Unit, x = u.x, z = u.z, yaw = u.face): UnitPose {
    const m = this.rigs.get(u.kind)!.parts.muzzle, s = Math.sin(yaw), c = Math.cos(yaw);
    return { x: x + m[0] * c + m[2] * s, y: this.sim.map.heightAt(x, z) + m[1] * 1.08, z: z - m[0] * s + m[2] * c };
  }

  towerMuzzle(b: Building): UnitPose {
    const y = this.sim.map.heightAt(b.x, b.z), f = b.def.weapon!.projectileSpeed > 0 ? 0 : 1.05;
    return { x: b.x + Math.sin(b.face) * f, y: y + (f ? 2.05 : 2.72), z: b.z + Math.cos(b.face) * f };
  }

  private updateBuildings(alpha: number, time: number, dt: number, simDt: number): void {
    const now = this.sim.time + alpha * SIM_DT - SIM_DT;
    for (const b of this.sim.buildings) {
      if (b.team !== this.team && this.sim.entityVisible(this.team, b)) this.seen.add(b.id);
      if (b.def.role === 'pipe' || !this.isSeen(b)) continue;
      if (!this.views.has(b.id)) this.views.set(b.id, this.makeView(b));
    }
    for (const [id, v] of this.views) {
      const b = v.b;
      if (!v.gone && !this.sim.building(id)) v.gone = true;
      // Görüş dışında yıkılan düşman binası, tekrar görülene dek hatırlanır.
      if (v.gone && this.sim.entityVisible(this.team, b)) {
        v.dieT += dt;
        const t = v.dieT / DEATH;
        if (t < 1) {
          v.group.scale.set(1 - t * 0.35, 1 - t * 0.75, 1 - t * 0.35);
          for (const m of v.mats) { m.u.uFade.value = 1 - t * 0.9; m.u.uFlash.value = Math.max(0, 1 - v.dieT / HIT); }
          continue;
        }
        this.group.remove(v.group);
        for (const m of v.mats) m.mat.dispose();
        this.views.delete(id);
        continue;
      }
      const H = b.def.height + 1.2, vis = this.sim.entityVisible(this.team, b);
      const sinceH = now - b.lastHit, flash = sinceH >= 0 && sinceH < HIT ? 0.6 : 0;
      const working = b.done && simDt > 0 && !v.gone;
      for (const m of v.mats) {
        m.u.uFlash.value = flash;
        m.u.uBuildY.value = b.done ? 99 : 0.25 + b.progress * H;
        m.u.uPower.value = b.done ? (b.inter.active ? 0.45 + 0.55 * Math.abs(Math.sin(time * 13) * Math.sin(time * 5.3)) : 1) : 0.15;
      }
      if (v.scaffold) {
        v.scaffold.visible = !b.done;
        v.scaffold.scale.set(b.def.size, Math.max(0.4, Math.min(1, b.progress + 0.35)) * b.def.height * 0.75, b.def.size);
      }
      if (v.spin) {
        const s = v.parts.spin!;
        v.spin.visible = b.done;
        const rate = b.done ? s.speed * (b.def.role === 'extractor' && !b.linked ? 0.55 : b.research ? 3 : 1) * b.inter.rate : 0;
        if (s.aim) {
          let d = b.face - v.spin.rotation.y;
          d = Math.atan2(Math.sin(d), Math.cos(d));
          v.spin.rotation.y += d * (1 - Math.exp(-dt * 14));
        } else if (s.axis === 'y') v.spin.rotation.y += rate * dt * (simDt > 0 ? 1 : 0); else v.spin.rotation.z += rate * dt * (simDt > 0 ? 1 : 0);
        if (s.float) v.spin.position.y = s.p[1] + Math.sin(time * 1.6 + b.id) * s.float;
      }
      if (working && vis && v.parts.vents.length) {
        v.ventT -= dt * (b.research ? 2.4 : b.queue.length || b.def.role === 'extractor' ? 1.6 : 1);
        if (v.ventT <= 0) {
          v.ventT = 0.3;
          const p = v.parts.vents[Math.floor(Math.random() * v.parts.vents.length)]!;
          this.vfx.steam(b.x + p[0], v.group.position.y + p[1], b.z + p[2], b.def.role === 'base' ? 1.3 : 0.9, b.inter.active);
        }
      }
      if (working && vis && b.inter.active && b.def.mechanical) {
        this.vfx.static(b.id, b.x, v.group.position.y + 0.6, b.z, b.def.size * 0.62);
        // Bina girişimde kaldıkça gövdesi düzenli aralıkla tekler.
        if ((v.jamT -= dt) <= 0) {
          v.jamT = 2.4;
          this.jams.set(b.id, time);
          this.vfx.misfire(b.x + b.def.size * 0.3, v.group.position.y + b.def.height * 0.6, b.z + b.def.size * 0.3, 1.4);
        }
      }
    }
  }

  private makeView(b: Building): BView {
    const parts = this.parts(b.kind), group = new THREE.Group(), m = toonMaterial(), mats = [m];
    const body = new THREE.Mesh(parts.body, m.mat);
    group.add(body);
    let spin: THREE.Mesh | null = null, scaffold: THREE.Mesh | null = null;
    if (parts.spin) {
      const sm = toonMaterial(); mats.push(sm);
      spin = new THREE.Mesh(parts.spin.geo, sm.mat);
      spin.position.set(...parts.spin.p);
      group.add(spin);
    }
    if (!b.done) { scaffold = new THREE.Mesh(this.scaffoldGeo, this.scaffoldMat); group.add(scaffold); }
    for (const o of group.children) { o.castShadow = true; o.receiveShadow = true; }
    let y = Infinity;
    for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) y = Math.min(y, this.sim.map.heightAt(b.cx + i * b.def.size, b.cz + j * b.def.size));
    group.position.set(b.x, Math.max(y, (y + this.sim.map.heightAt(b.x, b.z)) / 2 - 0.05), b.z);
    this.group.add(group);
    return { b, group, body, spin, parts, mats, scaffold, gone: false, ventT: 0, dieT: 0, jamT: 0 };
  }

  private rebuildPipes(): void {
    const S = MAP_SIZE, sim = this.sim;
    for (const k of ['boru', 'kanal'] as const) { this.pipes[k].hub.begin(); this.pipes[k].arm.begin(); }
    const joins = (cx: number, cz: number, b: Building): boolean => {
      const n = sim.buildingAt(cx, cz);
      return !!n && n.team === b.team && (n.def.role === 'pipe' || n.done);
    };
    const up = new THREE.Vector3(0, 1, 0);
    for (const b of sim.buildings) {
      if (b.def.role !== 'pipe' || !this.isSeen(b)) continue;
      const set = this.pipes[b.kind as 'boru' | 'kanal'], y = Math.max(sim.map.heightAt(b.x, b.z), -0.42);
      const s = b.done ? 1 : 0.35 + b.progress * 0.6, shade = !b.done ? 0.65 : b.linked ? 1 : 0.6, pow = b.linked ? 1.15 : 0.04;
      const flash = sim.time - b.lastHit < HIT + 0.05 ? 0.8 : 0;
      this.M.compose(this.P.set(b.x, y, b.z), this.Q.identity(), this.SV.set(1, s, 1));
      set.hub.push(this.M, flash, pow, shade);
      [[1, 0], [0, -1], [-1, 0], [0, 1]].forEach(([dx, dz], i) => {
        if (!joins(b.cx + dx!, b.cz + dz!, b)) return;
        // Eğimde kolu komşuya doğru yatır.
        const y2 = Math.max(sim.map.heightAt(b.x + dx! * 0.5, b.z + dz! * 0.5), -0.42);
        this.Q.setFromAxisAngle(up, (i * Math.PI) / 2);
        this.Q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.atan2(y2 - y, 0.5)));
        this.M.compose(this.P.set(b.x, y, b.z), this.Q, this.SV.set(1, s, 1));
        set.arm.push(this.M, flash, pow, shade);
      });
    }
    for (const k of ['boru', 'kanal'] as const) { this.pipes[k].hub.end(); this.pipes[k].arm.end(); }

    this.flows = [];
    for (const e of sim.buildings) {
      if (e.def.role !== 'extractor' || !e.linked || !this.isSeen(e)) continue;
      const base = sim.base(e.team);
      if (!base) continue;
      const from = new Map<number, number>(), q: number[] = [];
      for (const c of sim.ringCells(e)) { const p = sim.building(sim.occupied[c]!); if (p?.linked && p.def.role === 'pipe' && p.team === e.team) { from.set(c, -1); q.push(c); } }
      const goal = new Set(sim.ringCells(base));
      for (let i = 0; i < q.length; i++) {
        const n = q[i]!;
        if (goal.has(n)) {
          const pts: number[] = [base.x, base.z];
          for (let c = n; c >= 0; c = from.get(c)!) pts.push((c % S) + 0.5, Math.floor(c / S) + 0.5);
          pts.push(e.x, e.z);
          const rev: number[] = [];
          for (let k = pts.length - 2; k >= 0; k -= 2) rev.push(pts[k]!, pts[k + 1]!);
          this.flows.push({ pts: rev, team: e.team, mizan: sim.factions[e.team] === 'mizan' });
          break;
        }
        for (const m of [n + 1, n - 1, n + S, n - S]) {
          if (from.has(m)) continue;
          const p = sim.building(sim.occupied[m] ?? 0);
          if (p?.linked && p.def.role === 'pipe' && p.team === e.team) { from.set(m, n); q.push(m); }
        }
      }
    }
  }

  /** Hattın içinden üsse akan ışık/buhar nabzı. */
  private drawFlows(time: number): void {
    for (const f of this.flows) {
      const n = f.pts.length / 2 - 1;
      for (let s = (time * 2.6) % 2.6; s < n; s += 2.6) {
        const i = Math.floor(s), t = s - i;
        const x = f.pts[i * 2]! * (1 - t) + f.pts[i * 2 + 2]! * t, z = f.pts[i * 2 + 1]! * (1 - t) + f.pts[i * 2 + 3]! * t;
        if (f.team !== this.team && !this.sim.isVisible(this.team, x, z)) continue;
        const y = Math.max(this.sim.map.heightAt(x, z), -0.42) + (f.mizan ? 0.24 : 0.1);
        this.vfx.glow(x, y, z, f.mizan ? 0xff9a30 : 0x35d6d0, 0.72, 0.9);
        this.vfx.glow(x, y, z, f.mizan ? 0xffe9c0 : 0xd8fff8, 0.28, 0.95);
        // Nabzın sönümlenen kuyruğu
        for (let q = 1; q <= 3; q++) {
          const w = s - q * 0.2;
          if (w < 0) break;
          const wi = Math.floor(w), wt = w - wi;
          this.vfx.glow(f.pts[wi * 2]! * (1 - wt) + f.pts[wi * 2 + 2]! * wt, y, f.pts[wi * 2 + 1]! * (1 - wt) + f.pts[wi * 2 + 3]! * wt, f.mizan ? 0xff7a20 : 0x25a6b8, 0.42 - q * 0.08, 0.6 - q * 0.13);
        }
        if (f.mizan && this.vfx.chance(0.5)) this.vfx.steam(x, y, z, 0.3);
      }
    }
  }
}
