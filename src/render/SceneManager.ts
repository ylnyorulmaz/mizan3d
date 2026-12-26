import * as THREE from 'three';
import { BUILDINGS, CENTER, GAS, HIGH_GROUND, RUPTURE, SHAKE, SPELLS, SUPPORT, UNITS, UPGRADES, BREAK, type BuildingKind, type SpellKind, type StatusKind, type UnitKind } from '../config/balance.ts';
import { MAP_SIZE } from '../sim/MapGen.ts';
import { statusesOf } from '../sim/Status.ts';
import type { Entity, SimEvent, SimWorld, Team, Unit } from '../sim/SimWorld.ts';
import { pickBest } from '../ui/pick.ts';
import { EntityRenderer } from './EntityRenderer.ts';
import { MAX_LIGHTS } from './LightPool.ts';
import { FogOfWar } from './FogOfWar.ts';
import { PAL, makeBrushTexture, makeNoiseTexture, shared } from './Materials.ts';
import { TILE } from './ParticlePool.ts';
import { TerrainRenderer } from './TerrainRenderer.ts';
import { CAM_ELEV, SCREEN_R, VfxRenderer } from './VfxRenderer.ts';

const DIR = new THREE.Vector3(Math.cos(CAM_ELEV) / Math.SQRT2, Math.sin(CAM_ELEV), Math.cos(CAM_ELEV) / Math.SQRT2);
const FWD = new THREE.Vector3(-1, 0, -1).normalize();
const TINT = new THREE.Color();
const SUN = new THREE.Vector3(-0.62, 0.95, 0.72).normalize();
export const ZOOM = { min: 5.5, max: 16, start: 10 };
/** Dikey ekranda yatay görüş daralmasın diye yakınlık sınırları genişler. */
const tall = (): number => Math.min(1.6, Math.max(1, 1.25 / (window.innerWidth / Math.max(1, window.innerHeight))));

export interface ViewState {
  selection: ReadonlySet<number>; hover: number;
  /** Karma seçimde komut kartını kullanan birim türü. */
  active?: UnitKind | null;
  paused: boolean; showBars: boolean;
  /** Yerleştirme önizlemesi. */
  place: { kind: BuildingKind; cx: number; cz: number; ok: boolean; route: { cx: number; cz: number }[] | null } | null;
  /** Büyü hedefleme önizlemesi. */
  cast?: { spell: SpellKind; x: number; z: number; target: number } | null;
  /** Yeni kırılan hat parçaları; t: geçen süre (sn). */
  breaks?: readonly { x: number; z: number; t: number }[];
}

/** Üç aşamalı kalite: ilki varsayılan, kare süresi uzarsa bir alt kademeye iner. */
const QUALITY = [
  { ratio: 1.5, shadow: 2048, every: 1 },
  { ratio: 1, shadow: 1024, every: 1 },
  { ratio: 0.8, shadow: 1024, every: 2 },
  { ratio: 0.6, shadow: 512, every: 3 },
];

export class SceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 160);
  readonly target = new THREE.Vector3();
  readonly vfx: VfxRenderer;
  readonly entities: EntityRenderer;
  readonly terrain: TerrainRenderer;
  readonly fow = new FogOfWar();
  zoom = ZOOM.start;
  zoomGoal = ZOOM.start;
  private sim: SimWorld;
  private team: Team;
  private sun = new THREE.DirectionalLight(PAL.sun, 2.9);
  private quality: number;
  private lockQuality: boolean;
  private slow = 0; private frame = 0;
  private time = 0;
  /** Ayarlardan kapatılabilir. */
  shakeOn = true;
  private quake = { amp: 0, time: 1, t: 1 };
  private sky = new THREE.HemisphereLight(0xa596d0, PAL.dusk, 2.3);
  private pings: { x: number; z: number; t: number; color: number }[] = [];
  private moteT = 0;
  private ghost: { kind: BuildingKind; obj: THREE.Group; tint(ok: boolean): void; dispose(): void } | null = null;
  private w = 1; private h = 1;

  constructor(canvas: HTMLCanvasElement, sim: SimWorld, team: Team, quality: number | null) {
    this.sim = sim; this.team = team;
    this.lockQuality = quality !== null;
    this.quality = quality ?? 0;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    const r = this.renderer;
    r.shadowMap.enabled = true;
    // three r182+ PCFSoftShadowMap'i kaldırdı; PCFShadowMap artık donanım süzmeli yumuşak PCF'tir.
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 1.02;
    r.setClearColor(PAL.night);
    shared.uNoise.value = makeNoiseTexture();
    shared.uBrush.value = makeBrushTexture();

    this.terrain = new TerrainRenderer(sim.map, sim.factions);
    this.vfx = new VfxRenderer((x, z) => Math.max(sim.map.heightAt(x, z), -0.32), MAX_LIGHTS);
    this.entities = new EntityRenderer(sim, team, this.vfx);
    this.scene.add(this.terrain.group, this.entities.group, this.vfx.group);
    this.scene.add(this.sky);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.035; this.sun.shadow.radius = 2.2;
    this.scene.add(this.sun, this.sun.target);
    this.zoom = this.zoomGoal = ZOOM.start * tall();
    this.applyQuality();
    const s = sim.map.starts[team];
    // Açılışta üs ve en yakın göze birlikte görünsün.
    const n = sim.map.nodes.reduce((a, b) => (Math.hypot(a.x - s.x, a.z - s.z) < Math.hypot(b.x - s.x, b.z - s.z) ? a : b));
    this.lookAt((s.x * 1.2 + n.x) / 2.2, (s.z * 1.2 + n.z) / 2.2);
    this.resize();
  }

  private applyQuality(): void {
    const q = QUALITY[this.quality]!;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, q.ratio));
    this.sun.shadow.mapSize.set(q.shadow, q.shadow);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null as unknown as THREE.WebGLRenderTarget;
    this.w = 0;
    this.resize();
  }
  get qualityLevel(): number { return this.quality; }

  resize(): void {
    const w = window.innerWidth, h = window.innerHeight;
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    this.renderer.setSize(w, h, false);
    this.updateCamera();
  }

  /** Lobide harita değişince: WebGL bağlamı ve ona bağlı her şey bırakılır. */
  dispose(): void {
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      for (const q of [m.material ?? []].flat()) { (q as THREE.MeshToonMaterial).gradientMap?.dispose(); q.dispose(); }
    });
    this.renderer.dispose(); this.renderer.forceContextLoss();
  }

  // ───────────── Kamera ─────────────
  /** Kısa, sönümlü sarsıntı; yalnızca olay ekrandaysa. */
  shake(k: keyof typeof SHAKE, x: number, z: number): void {
    if (!this.shakeOn) return;
    const p = this.project(x, 0.5, z), q = this.quake, s = SHAKE[k];
    if (p.x < 0 || p.y < 0 || p.x > this.w || p.y > this.h) return;
    if (q.t < q.time && q.amp * (1 - q.t / q.time) >= s.amp) return;
    q.amp = s.amp; q.time = s.time; q.t = 0;
  }
  get shaking(): boolean { return this.quake.t < this.quake.time; }
  lookAt(x: number, z: number): void {
    this.target.set(THREE.MathUtils.clamp(x, 3, MAP_SIZE - 3), 0, THREE.MathUtils.clamp(z, 3, MAP_SIZE - 3));
  }
  /** Ekran eksenlerinde dünya birimi kadar kaydır. */
  pan(right: number, up: number): void {
    const k = 1 / Math.sin(CAM_ELEV);
    this.lookAt(this.target.x + SCREEN_R.x * right + FWD.x * up * k, this.target.z + SCREEN_R.z * right + FWD.z * up * k);
  }
  zoomBy(f: number): void { this.zoomGoal = THREE.MathUtils.clamp(this.zoomGoal * f, ZOOM.min, ZOOM.max * tall()); }
  get unitsPerPixel(): number { return (this.zoom * 2) / this.h; }

  private updateCamera(): void {
    const a = this.w / Math.max(1, this.h), c = this.camera, z = this.zoom;
    c.left = -z * a; c.right = z * a; c.top = z; c.bottom = -z;
    const q = this.quake, e = q.t < q.time ? q.amp * (1 - q.t / q.time) : 0, sx = e * Math.sin(q.t * 118 + 0.9), sy = e * Math.cos(q.t * 97);
    c.position.copy(this.target).addScaledVector(DIR, 70).addScaledVector(SCREEN_R, sx);
    c.position.y += sy;
    c.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(DIR, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)));
    c.updateProjectionMatrix(); c.updateMatrixWorld();
  }

  project(x: number, y: number, z: number): { x: number; y: number } {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.w, y: ((1 - v.y) / 2) * this.h };
  }

  private ray(px: number, py: number): THREE.Vector3 {
    return new THREE.Vector3((px / this.w) * 2 - 1, 1 - (py / this.h) * 2, -1).unproject(this.camera);
  }

  /** Ekran noktasından yükseklik alanına ışın yürüt. */
  pickGround(px: number, py: number): { x: number; z: number } {
    const o = this.ray(px, py), top = 2.4;
    o.addScaledVector(DIR, -(o.y - top) / DIR.y);
    const step = 0.12;
    for (let i = 0; i < 60; i++) {
      if (o.x >= 0 && o.z >= 0 && o.x <= MAP_SIZE && o.z <= MAP_SIZE && o.y <= Math.max(this.sim.map.heightAt(o.x, o.z), -0.3)) break;
      if (o.y < -0.4) break;
      o.addScaledVector(DIR, -step);
    }
    return { x: THREE.MathUtils.clamp(o.x, 0.5, MAP_SIZE - 0.5), z: THREE.MathUtils.clamp(o.z, 0.5, MAP_SIZE - 0.5) };
  }

  /** İmleç altındaki görünür varlık: birim > bina > boru/kanal. Hat parçasının yakınında birim varsa birim seçilir. */
  pickEntity(px: number, py: number, slack = 1): Entity | null {
    let best: Unit | null = null, near: Unit | null = null, bd = Infinity, nd = Infinity;
    for (const u of this.sim.units) {
      const p = this.entities.poses.get(u.id);
      if (!p) continue;
      const s = this.project(p.x, p.y + 0.65, p.z), k = 1 / this.unitsPerPixel;
      const d = Math.hypot((s.x - px) / 0.55, (s.y - py) / 0.85) / k;
      const reach = (u.def.role === 'tank' || u.def.role === 'siege' ? 1.15 : 0.95) * slack;
      if (d < reach && d < bd) { bd = d; best = u; }
      if (d < reach * 1.5 && d < nd) { nd = d; near = u; }
    }
    if (best) return best;
    const o = this.ray(px, py), ray = new THREE.Ray(o.addScaledVector(DIR, 40), DIR.clone().negate()), hit = new THREE.Vector3(), box = new THREE.Box3();
    const found: { e: Entity; d: number }[] = [];
    for (const b of this.sim.buildings) {
      if (!this.entities.isSeen(b)) continue;
      const y = this.sim.map.heightAt(b.x, b.z), i = b.def.role === 'pipe' ? 0 : 0.2;
      box.min.set(b.rect.x0 + i, y - 0.1, b.rect.z0 + i); box.max.set(b.rect.x1 - i, y + b.def.height * 0.85, b.rect.z1 - i);
      if (!ray.intersectBox(box, hit)) continue;
      found.push({ e: b, d: hit.distanceTo(ray.origin) });
    }
    const b = pickBest(found);
    return near && b?.def.role === 'pipe' ? near : b;
  }

  /** Görüş alanının zemindeki dört köşesi (minimap). */
  viewCorners(): { x: number; z: number }[] {
    const a = this.w / this.h, k = 1 / Math.sin(CAM_ELEV);
    return [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([r, u]) => ({
      x: this.target.x + SCREEN_R.x * r! * this.zoom * a + FWD.x * u! * this.zoom * k,
      z: this.target.z + SCREEN_R.z * r! * this.zoom * a + FWD.z * u! * this.zoom * k,
    }));
  }

  // ───────────── Olaylar ─────────────
  private muzzleOf(id: number): { x: number; y: number; z: number } | null {
    const e = this.sim.get(id);
    return !e ? null : e.type === 'unit' ? this.entities.muzzle(e) : e.def.weapon ? this.entities.towerMuzzle(e) : null;
  }
  private factionColor(t: Team): number { return this.sim.factions[t] === 'mizan' ? 0xffa53a : 0x48d1cc; }

  /** Orta meydan: sahibinin renginde halka; ele geçirme sürerken dolan yay. */
  private centerMark(): void {
    const c = this.sim.center, v = this.vfx, { x, z, radius: r } = CENTER;
    const col = c.owner === -1 ? 0xf6e7cf : this.factionColor(c.owner), beat = 0.75 + 0.2 * Math.sin(this.time * 2.2);
    v.ring(x, z, r, c.owner === -1 ? 0.09 : 0.17, col, c.owner === -1 ? 0.45 : beat, 56);
    if (c.owner !== -1) v.ring(x, z, r - 0.17, 0.9, col, 0.1, 56);
    if (c.contested) v.ring(x, z, r + 0.24, 0.1, 0xff5a44, 0.5 + 0.4 * Math.sin(this.time * 12), 56);
    if (c.taker !== -1 && c.progress > 0) v.ring(x, z, r - 0.3, 0.32, this.factionColor(c.taker), 0.95, 60, 0.1, c.progress / CENTER.seconds);
    if (c.owner !== -1) v.glow(x, this.sim.map.heightAt(x, z) + 1.45, z, col, 1.5 + Math.sin(this.time * 3) * 0.15, 0.8);
  }
  private sees(x: number, z: number): boolean { return this.sim.isVisible(this.team, x, z); }
  ping(x: number, z: number, color: number): void { this.pings.push({ x, z, t: 0, color }); }

  handle(e: SimEvent): void {
    const y = 'x' in e ? this.sim.map.heightAt(e.x, e.z) : 0;
    switch (e.t) {
      case 'shot': {
        const m = this.muzzleOf(e.id);
        if (!m || !(this.sees(e.x, e.z) || this.sees(e.tx, e.tz))) return;
        this.vfx.shot(m, e.tx, this.sim.map.heightAt(e.tx, e.tz) + 0.8, e.tz);
        return;
      }
      case 'melee': {
        if (!this.sees(e.tx, e.tz)) return;
        const gy = this.sim.map.heightAt(e.tx, e.tz);
        if (e.faction === 'mizan') this.vfx.slam(e.tx, gy, e.tz); else this.vfx.runeHit(e.tx, gy, e.tz);
        return;
      }
      case 'hit': case 'orbHit': {
        if (!this.sees(e.x, e.z)) return;
        const x = e.x + (Math.random() - 0.5) * 0.4, z = e.z + (Math.random() - 0.5) * 0.4;
        if (e.t === 'orbHit') this.vfx.demHit(x, y + 0.8, z, y); else this.vfx.metalHit(x, y + 0.8, z);
        return;
      }
      case 'orb': {
        const m = this.muzzleOf(e.id);
        if (m && this.sees(e.x, e.z)) { this.vfx.cast(m.x, m.y, m.z); }
        return;
      }
      case 'misfire': {
        const m = this.muzzleOf(e.id);
        if (m && this.sees(e.x, e.z)) this.vfx.misfire(m.x, m.y, m.z);
        if (this.sim.building(e.id)) this.entities.jams.set(e.id, this.time);
        return;
      }
      case 'shell': {
        const m = this.muzzleOf(e.id);
        if (m && this.sees(e.x, e.z)) { this.vfx.cannon(m, e.tx, e.tz); this.shake('cannon', e.x, e.z); }
        return;
      }
      case 'fireball': {
        const m = this.muzzleOf(e.id);
        if (m && this.sees(e.x, e.z)) this.vfx.fireCast(m.x, m.y, m.z);
        return;
      }
      case 'fireBlast': if (this.sees(e.x, e.z)) { this.vfx.fireBlast(e.x, y, e.z, e.radius, SPELLS.fireball.scorch); this.shake('fireball', e.x, e.z); } return;
      case 'korLand': if (this.sees(e.x, e.z)) this.vfx.korLand(e.x, y, e.z, e.first); return;
      case 'firewall': case 'gasEmpty': {
        const m = this.muzzleOf(e.id);
        if (!m || !this.sees(e.x, e.z)) return;
        if (e.t === 'firewall') this.vfx.fireCast(m.x, m.y, m.z); else for (let i = 0; i < 5; i++) this.vfx.vent(m.x, m.y, m.z, 0, 0);
        return;
      }
      case 'chain': {
        const m = this.muzzleOf(e.id), p = m ? [m.x, m.y, m.z] : [e.x, y + 2, e.z];
        for (let i = 0; i < e.pts.length; i += 2) p.push(e.pts[i]!, this.sim.map.heightAt(e.pts[i]!, e.pts[i + 1]!) + 1, e.pts[i + 1]!);
        if (this.sees(e.x, e.z) || this.sees(e.pts[0]!, e.pts[1]!)) this.vfx.lightning(p);
        return;
      }
      case 'absorb': if (this.sees(e.x, e.z)) this.vfx.absorb(e.x, y, e.z); return;
      case 'upgraded': if (e.team === this.team || this.sees(e.x, e.z)) this.vfx.upgraded(e.x, y, e.z, this.factionColor(e.team)); return;
      case 'blast': if (this.sees(e.x, e.z)) { this.vfx.blast(e.x, y, e.z, e.radius); } return;
      case 'shock': if (this.sees(e.x, e.z)) { this.vfx.demShock(e.x, y, e.z, e.radius); } return;
      case 'rupture': if (this.sees(e.x, e.z)) { this.vfx.death(e.x, y, e.z, e.faction === 'mizan', 1.3); this.shake('rupture', e.x, e.z); } return;
      case 'captured': this.ping(e.x, e.z, this.factionColor(e.team)); this.vfx.lights.flash(e.x, y + 2, e.z, this.factionColor(e.team), 20, 0.6, 10); return;
      case 'deathUnit': {
        const u = e.unit;
        this.entities.onUnitDeath(u);
        if (this.sees(u.x, u.z)) this.vfx.death(u.x, this.sim.map.heightAt(u.x, u.z), u.z, u.def.faction === 'mizan', u.def.role === 'tank' ? 1.5 : 0.9);
        return;
      }
      case 'deathBuilding': {
        const b = e.building;
        if (!this.sees(b.x, b.z)) return;
        for (let i = 0; i < b.def.size * b.def.size; i++)
          this.vfx.death(b.cx + Math.random() * b.def.size, this.sim.map.heightAt(b.x, b.z) + Math.random() * b.def.height * 0.5, b.cz + Math.random() * b.def.size, b.def.faction === 'mizan', b.def.role === 'pipe' ? 0.6 : 1.7);
        if (b.def.role !== 'pipe') this.shake('building', b.x, b.z);
        return;
      }
      case 'buildTick': if (this.sees(e.x, e.z)) this.vfx.weld(e.x + (Math.random() - 0.5), y + 0.4 + Math.random() * 0.6, e.z + (Math.random() - 0.5), e.faction === 'mizan'); return;
      case 'placed': if (e.team === this.team) this.vfx.dust(e.x, y, e.z, 6); return;
      case 'built': case 'linked':
        if (e.team === this.team || this.sees(e.x, e.z)) this.ping(e.x, e.z, e.t === 'linked' ? 0xffd27a : this.sim.factions[e.team] === 'mizan' ? 0xffa53a : PAL.teal);
        return;
      default: return;
    }
  }

  // ───────────── Kare ─────────────
  render(alpha: number, dt: number, simDt: number, v: ViewState): void {
    this.frame++;
    this.govern(dt);
    this.time += dt;
    shared.uTime.value = this.time;
    this.zoom += (this.zoomGoal - this.zoom) * (1 - Math.exp(-dt * 12));
    this.quake.t += dt;
    this.storm(dt);
    this.updateCamera();
    this.fow.update(this.sim, this.team, this.time, dt);
    this.terrain.updateSoil(this.sim, this.team);
    this.vfx.begin(dt, this.time);
    this.entities.update(alpha, this.time, dt, simDt);
    this.placement(v);
    this.markers(alpha, dt, v);
    if (v.cast) this.aim(v.cast, v.selection);
    this.motes(dt);
    this.vfx.end(dt);

    const half = Math.min(26, this.zoom * Math.max(1.25, this.w / this.h) * 1.08 + 2), sh = this.sun.shadow, sc = sh.camera;
    if (Math.abs(sc.right - half) > 0.6) { sc.left = sc.bottom = -half; sc.right = sc.top = half; sc.near = 1; sc.far = 110; sc.updateProjectionMatrix(); }
    if (this.frame % QUALITY[this.quality]!.every === 0) {
      // Gölge haritasını doku adımına oturt: kamera kayarken kenarlar titremesin.
      const step = (half * 2) / sh.mapSize.x * 8, tx = Math.round(this.target.x / step) * step, tz = Math.round(this.target.z / step) * step;
      this.sun.target.position.set(tx, 0, tz);
      this.sun.position.set(tx, 0, tz).addScaledVector(SUN, 50);
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.renderer.render(this.scene, this.camera);
  }

  /** Büyü nişanı: menzil halkası, ateş topu alanı ya da yıldırımın izleyeceği yol. */
  private aim(c: NonNullable<ViewState['cast']>, selection: ReadonlySet<number>): void {
    const { sim, vfx } = this, col = c.spell === 'chain' ? 0x7fd8ff : 0xff9a40;
    for (const id of selection) { const u = sim.unit(id), p = this.entities.poses.get(id); if (u?.def.spells?.includes(c.spell) && p) vfx.ring(p.x, p.z, sim.spellRange(u, c.spell, c), 0.06, col, sim.spellError(u, c.spell) ? 0.25 : 0.7, 60); }
    if (c.spell === 'fireball') { vfx.ring(c.x, c.z, SPELLS.fireball.radius, 0.1, col, 0.9, 36); vfx.ring(c.x, c.z, SPELLS.fireball.radius, SPELLS.fireball.radius - 0.02, col, 0.14, 36); return; }
    if (c.spell !== 'chain') {
      // Şerit atışlar: seçili araçlardan hedefe en yakınının yönüne göre.
      let u: Unit | null = null, bd = Infinity;
      for (const id of selection) { const q = sim.unit(id), d = q?.def.spells?.includes(c.spell) ? Math.hypot(q.x - c.x, q.z - c.z) : Infinity; if (d < bd) { bd = d; u = q!; } }
      if (!u || bd < 0.1) return;
      const dx = (c.x - u.x) / bd, dz = (c.z - u.z) / bd, f = SPELLS.firewall, h = ((f.shells - 1) / 2) * f.spacing + f.radius;
      if (c.spell === 'firewall') vfx.line(c.x - dz * -h, c.z - dx * h, c.x - dz * h, c.z + dx * h, f.radius * 2, col, 0.4);
      else { const l = SPELLS.flame.length, o = Math.max(0, bd - SPELLS.flame.range); vfx.line(u.x + dx * o, u.z + dz * o, u.x + dx * (o + l), u.z + dz * (o + l), SPELLS.flame.widthFar * 1.6, col, 0.3); }
      return;
    }
    const t = sim.unit(c.target);
    if (!t || t.team === this.team) { vfx.ring(c.x, c.z, 0.4, 0.07, col, 0.6, 18); return; }
    let a: Unit | null = null;
    for (const u of sim.chainTargets(this.team, t)) {
      vfx.ring(u.x, u.z, u.def.radius + 0.22, 0.09, col, 0.95, 20);
      if (a) vfx.line(a.x, a.z, u.x, u.z, 0.09, col, 0.8, 0.2, this.time * 3);
      a = u;
    }
  }

  private placement(v: ViewState): void {
    const p = v.place, g = this.terrain.uGrid.value;
    if (this.ghost && this.ghost.kind !== p?.kind) { this.scene.remove(this.ghost.obj); this.ghost.dispose(); this.ghost = null; }
    if (!p) { g.z = 0; g.w = 0; return; }
    if (!this.ghost) { this.ghost = { kind: p.kind, ...this.entities.ghost(p.kind) }; this.scene.add(this.ghost.obj); }
    const def = BUILDINGS[p.kind], h = def.size / 2, x = p.cx + h, z = p.cz + h;
    this.ghost.obj.position.set(x, Math.max(this.sim.map.heightAt(x, z), -0.42) + 0.02, z);
    this.ghost.tint(p.ok);
    g.set(def.size % 2 ? x : Math.floor(x) + 0.5, def.size % 2 ? z : Math.floor(z) + 0.5, 1, def.role === 'pipe' || def.faction === 'mizan' ? 1 : 0);
    const col = p.ok ? 0x9dff8a : 0xff5a44;
    this.vfx.line(p.cx, z, p.cx + def.size, z, def.size, col, 0.16);
    if (p.route) {
      let a: { cx: number; cz: number } | null = null;
      for (const c of p.route) {
        this.vfx.line(c.cx + 0.12, c.cz + 0.5, c.cx + 0.88, c.cz + 0.5, 0.76, col, 0.3);
        if (a) this.vfx.line(a.cx + 0.5, a.cz + 0.5, c.cx + 0.5, c.cz + 0.5, 0.14, 0xfff0c0, 0.9);
        a = c;
      }
    }
    if (def.weapon) this.vfx.ring(x, z, def.weapon.range + h, 0.07, col, 0.6, 60);
    // Uygun gözeleri göster.
    if (def.role === 'extractor') for (const n of this.sim.map.nodes)
      if (this.sim.explored[this.team][n.cz * MAP_SIZE + n.cx] && !this.sim.buildingAt(n.cx, n.cz)) this.vfx.ring(n.x, n.z, 1.5 + Math.sin(this.time * 3) * 0.1, 0.12, PAL.teal, 0.8, 32);
  }

  /** Gerçek 3B modellerden HUD simgeleri üretir (açılışta bir kez). */
  icons(kinds: (UnitKind | BuildingKind)[]): Record<string, string> {
    const r = this.renderer, size = 112, out: Record<string, string> = {};
    const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 100), ratio = r.getPixelRatio();
    const white = new THREE.DataTexture(new Uint8Array([255, 255, 0, 0]), 1, 1); white.needsUpdate = true;
    const fow = shared.uFow.value; shared.uFow.value = white;
    const sun = new THREE.DirectionalLight(PAL.sun, 3.4); sun.position.copy(SUN);
    scene.add(new THREE.HemisphereLight(0xa99ad8, PAL.dusk, 2.6), sun);
    r.setPixelRatio(1); r.setSize(size, size, false); r.setClearColor(0x3a2850);
    for (const k of kinds) {
      const g = this.entities.model(k);
      g.position.set(32, 0, 32); scene.add(g);
      const box = new THREE.Box3().setFromObject(g), c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
      const h = Math.max(s.y * 0.62, (s.x + s.z) * 0.42) * 1.02;
      cam.left = cam.bottom = -h; cam.right = cam.top = h; cam.updateProjectionMatrix();
      cam.position.copy(c).addScaledVector(DIR, 40); cam.lookAt(c);
      r.render(scene, cam);
      out[k] = r.domElement.toDataURL('image/png');
      scene.remove(g);
      this.entities.freeModel(g);
    }
    white.dispose();
    shared.uFow.value = fow;
    r.setClearColor(PAL.night); r.setPixelRatio(ratio); this.w = 0; this.resize();
    return out;
  }

  private govern(dt: number): void {
    if (this.lockQuality || this.quality >= QUALITY.length - 1 || this.frame < 40) return;
    // 50 FPS altında ~1.5 sn kalırsa kademe düşür.
    this.slow = dt > 1 / 50 ? this.slow + Math.min(dt, 0.1) : Math.max(0, this.slow - dt * 2);
    if (this.slow > 1.5) { this.slow = -1; this.quality++; this.applyQuality(); }
  }

  private markers(alpha: number, dt: number, v: ViewState): void {
    const { sim, vfx, team } = this, now = sim.time;
    const mine = team;
    this.centerMark();
    sim.hazards.forEach((h) => { if (this.sees(h.x, h.z)) vfx.rupture(1 + h.x * 64 + h.z * 4096, h.x, sim.map.heightAt(h.x, h.z), h.z, RUPTURE.radius, h.until - now, h.faction === 'mizan'); });
    // Kırılan hat: 5 sn boyunca içeri kapanan parlak halkalar.
    for (const b of v.breaks ?? []) if (b.t < BREAK.ring) {
      const q = (b.t * 1.6) % 1, a = Math.min(1, (BREAK.ring - b.t) * 1.5), on = Math.sin(b.t * 13) > -0.3 ? 1 : 0.35;
      vfx.ring(b.x, b.z, 0.75, 0.13, 0xfff0a0, a * on, 24, 0.12); vfx.ring(b.x, b.z, 3.4 - q * 2.6, 0.14, 0xff5a30, a * (0.3 + q * 0.7), 36, 0.12);
      vfx.glow(b.x, sim.map.heightAt(b.x, b.z) + 0.6, b.z, 0xffb040, 1.8, a * on * 0.8);
    }
    let lit = 0;
    for (const f of sim.fires) { const own = f.group !== lit; lit = f.group; if (this.sees(f.x, f.z)) vfx.wall(f.id, f.x, sim.map.heightAt(f.x, f.z), f.z, SPELLS.firewall.radius, f.until - now, own); }
    for (const u of sim.units) {
      const p = this.entities.poses.get(u.id);
      if (!p) continue;
      const sel = v.selection.has(u.id), own = u.team === mine, r = u.def.radius + 0.16;
      // Takım halkası her zaman var; çatışan birimde belirginleşir, koyu kenarı onu parlak zeminden ayırır.
      const hot = now - Math.max(u.lastAttack, u.lastHit) < 2.5;
      vfx.ring(p.x, p.z, r + 0.04, sel ? 0.2 : 0.14, 0x140a1c, sel || hot ? 0.62 : 0.36, 14, 0.055);
      if (!sel) vfx.ring(p.x, p.z, r, hot ? 0.09 : 0.075, own ? this.factionColor(mine) : 0xff4632, hot ? 1 : 0.68, 14, 0.065);
      if (sel) vfx.ring(p.x, p.z, r, u.kind === v.active ? 0.12 : 0.09, !own ? 0xff5a44 : u.kind === v.active ? 0xffe08a : 0x9dff8a, 1, 20);
      else if (v.hover === u.id) vfx.ring(p.x, p.z, r, 0.05, own ? 0xffffff : 0xff8a70, 0.6, 20);
      const heavy = u.def.role === 'tank' || u.def.role === 'siege', top = p.y + (u.kind === 'arif' ? 2.75 : u.kind === 'paratoner' ? 3 : u.kind === 'sifaci' ? 1.95 : u.kind === 'golem' ? 2.35 : heavy ? 2.15 : 1.75);
      if (sel || v.hover === u.id || v.showBars || u.hp < u.def.hp)
        vfx.bar(p.x, top, p.z, heavy ? 0.95 : 0.7, u.hp / u.def.hp, own ? (u.hp / u.def.hp > 0.35 ? 0x8fdc5a : 0xffb13b) : 0xf0503c);
      const aid = sel && own ? SUPPORT.aid[u.kind] : undefined;
      if (aid) vfx.ring(p.x, p.z, aid.radius, 0.05, u.kind === 'sifaci' ? 0x7ff5ea : 0xffc46a, 0.5, 48);
      if (sel && own && u.kind === 'paratoner') { vfx.ring(p.x, p.z, SUPPORT.groundRadius, 0.05, 0xff9a3a, 0.5, 36); vfx.ring(p.x, p.z, SUPPORT.rod.radius, 0.05, 0x8fdcff, u.rodAt > now ? 0.2 : 0.55, 56); }
      if (u.def.gas) vfx.bar(p.x, top - 0.13, p.z, 0.7, u.gas / GAS.max, u.cooling ? 0xb8a8a0 : 0xff8a2a, 0.05);
      const st = statusesOf(sim, u, this.st);
      // Seçiliyken ya da duraklatmada tepede durmak da gösterilir; yer seçmeye yardım eder.
      if (own && (sel || v.paused) && u.def.range > 2 && p.y > HIGH_GROUND.sightAbove - 0.1 && !st.includes('yuksek')) st.push('yuksek');
      vfx.badges(p.x, top, p.z, heavy ? 0.95 : 0.7, st);
      this.jamTag(p.x, top + 0.16, p.z, u.id, now - u.lastMisfire);
      if (own && (v.paused || sel)) this.orders(u, p.x, p.z, v.paused, sel);
    }
    for (const b of sim.buildings) {
      if (b.def.role === 'pipe' ? !(v.selection.has(b.id) || b.hp < b.def.hp && b.done || v.hover === b.id) : false) continue;
      if (!this.entities.isSeen(b)) continue;
      const own = b.team === mine, sel = v.selection.has(b.id), y = sim.map.heightAt(b.x, b.z), top = y + b.def.height + (b.def.role === 'pipe' ? 0.3 : 0.5);
      if (sel || v.hover === b.id) {
        if (sel && b.def.weapon) vfx.ring(b.x, b.z, b.def.weapon.range + b.def.size / 2, 0.06, 0xffe9b0, 0.55, 60);
        vfx.ring(b.x, b.z, b.def.size * 0.68 + 0.12, sel ? 0.1 : 0.06, own ? 0x9dff8a : 0xff5a44, sel ? 0.9 : 0.5, 36);
      }
      if (!sim.entityVisible(team, b)) continue;
      const w = b.def.role === 'pipe' ? 0.6 : b.def.size * 0.55;
      if (!b.done) vfx.bar(b.x, top, b.z, w, b.progress, 0xffd24a, 0.13);
      else if (sel || v.hover === b.id || b.hp < b.def.hp) vfx.bar(b.x, top, b.z, w, b.hp / b.def.hp, own ? 0x8fdc5a : 0xf0503c, 0.12);
      if (b.def.mechanical && b.done && b.inter.active) { vfx.badges(b.x, top, b.z, w, ['tekleme']); this.jamTag(b.x, top + 0.25, b.z, b.id, this.time - (this.entities.jams.get(b.id) ?? -9)); }
      if (own && b.queue.length && b.done) vfx.bar(b.x, top - 0.22, b.z, w, 1 - b.queue[0]!.left / UNITS[b.queue[0]!.kind].time, 0x6fc8ff, 0.08);
      if (own && b.research) vfx.bar(b.x, top - (b.queue.length ? 0.4 : 0.22), b.z, w, 1 - b.research.left / UPGRADES[b.research.kind].time, 0xe0a0ff, 0.1);
      if (own && sel && b.rally) vfx.line(b.x, b.z, b.rally.x, b.rally.z, 0.07, 0xffe08a, 0.7, 0.3, this.time * 1.5);
    }
    // İşçi → şantiye görev çizgileri
    for (const u of sim.units) {
      if (u.team !== mine || (u.order.t !== 'build' && u.order.t !== 'repair')) continue;
      const b = sim.building(u.order.id), p = this.entities.poses.get(u.id);
      if (b && p) vfx.line(p.x, p.z, b.x, b.z, 0.08, 0xffd83a, 0.9, 0.26, this.time * 1.6);
    }
    for (const p of sim.projectiles) {
      if (p.t < 0) continue;
      const x = p.px + (p.x - p.px) * alpha, y = p.py + (p.y - p.py) * alpha, z = p.pz + (p.z - p.pz) * alpha;
      if (!this.sees(x, z)) continue;
      if (p.kind === 'kor') vfx.kor(x, y, z); else if (p.kind === 'fireball') vfx.fireball(p.id, x, y, z); else if (p.kind === 'shell') vfx.shell(p.id, x, y, z); else if (p.kind === 'sentinel') vfx.sentinelOrb(p.id, x, y, z); else vfx.orb(p.id, x, y, z);
    }
    for (let i = this.pings.length - 1; i >= 0; i--) {
      const p = this.pings[i]!;
      p.t += dt * 2;
      if (p.t >= 1) { this.pings.splice(i, 1); continue; }
      vfx.ring(p.x, p.z, 0.25 + p.t * 0.75, 0.09, p.color, 1 - p.t, 24);
    }
  }

  private st: StatusKind[] = [];
  /** Tekleme anında 0.7 sn süzülen etiket; süren durum rozette görünür. */
  private jamTag(x: number, y: number, z: number, id: number, since: number): void {
    if (since < 0 || since >= 0.7) return;
    const t = since / 0.7;
    this.vfx.misfireTag(x, y + t * 0.75, z, this.time + id, t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45);
  }

  /** Emir okları ve menzil halkaları: taktik duraklatmada tüm birimler, aksi hâlde yalnız seçililer. */
  private orders(u: Unit, x: number, z: number, paused: boolean, sel: boolean): void {
    const vfx = this.vfx, o = u.order;
    if (u.def.range > 2 && (paused || u.def.role === 'siege')) vfx.ring(x, z, u.def.range, 0.05, 0xffe9b0, sel ? 0.65 : 0.32, 48);
    if (paused && u.def.range < 2 && u.def.role !== 'worker') vfx.ring(x, z, u.def.range + u.def.radius, 0.05, 0xffe9b0, 0.45, 24);
    let tx = 0, tz = 0, color = 0x9dff8a;
    if (o.t === 'move') { tx = o.x; tz = o.z; if (o.attack) color = 0xff7a4a; }
    else if (o.t === 'attack') { const e = this.sim.get(o.id); if (!e) return; tx = e.x; tz = e.z; color = 0xff4a3a; }
    else if (o.t === 'cast') { tx = o.x; tz = o.z; color = o.spell === 'chain' ? 0x7fd8ff : 0xff9a40; }
    else return;
    const a = paused ? 0.85 : 0.4;
    let px = x, pz = z;
    // Rota henüz hesaplanmadıysa (duraklatma) düz çizgi çiz.
    for (let i = u.pi; i + 3 < u.path.length; i += 2) { vfx.line(px, pz, u.path[i]!, u.path[i + 1]!, paused ? 0.08 : 0.05, color, a); px = u.path[i]!; pz = u.path[i + 1]!; }
    vfx.line(px, pz, tx, tz, paused ? 0.08 : 0.05, color, a);
    const dx = tx - px, dz = tz - pz, l = Math.hypot(dx, dz);
    if (l > 0.3) vfx.arrowHead(tx, tz, dx / l, dz / l, 0.32, color, a);
  }

  /** Dem Fırtınası: gök ışığı ve güneş hafifçe kısılır, ekranı çapraz geçen seyrek ışık izleri. */
  private storm(dt: number): void {
    const k = this.sim.storm.level;
    if (k === 0 && shared.uStorm.value === 0) return;
    shared.uStorm.value = k;
    this.sky.color.setHex(0xa596d0).lerp(TINT.setHex(0x6f7fe0), k * 0.6);
    this.sun.color.setHex(PAL.sun).lerp(TINT.setHex(0xb79ad8), k * 0.45); this.sun.intensity = 2.9 * (1 - 0.2 * k);
    this.gust -= dt * k;
    if (this.gust > 0) return;
    this.gust = 0.045;
    const a = this.w / this.h, r = (Math.random() * 2.4 - 1) * this.zoom * a, u = (Math.random() * 2 - 0.8) * this.zoom / Math.sin(CAM_ELEV);
    const x = this.target.x + SCREEN_R.x * r + FWD.x * u, z = this.target.z + SCREEN_R.z * r + FWD.z * u;
    if (x < 0 || z < 0 || x > MAP_SIZE || z > MAP_SIZE) return;
    const v = 7 + Math.random() * 5, dust = Math.random() < 0.3;
    this.vfx.emit({ x, y: 1.4 + Math.random() * 2.4, z, vx: SCREEN_R.x * -v, vy: -v * 0.16, vz: SCREEN_R.z * -v + v * 0.25, color: Math.random() < 0.55 ? 0x48d1cc : 0x9a6cff, size: dust ? 0.16 : 0.5, life: 0.9 + Math.random() * 0.8, alpha: dust ? 0.5 : 0.34, add: true, tile: dust ? TILE.glow : TILE.spark });
  }
  private gust = 0;

  private motes(dt: number): void {
    this.moteT -= dt;
    if (this.moteT > 0) return;
    this.moteT = 0.12;
    for (const n of this.sim.map.nodes) {
      if (Math.random() > 0.55 || !this.sees(n.x, n.z)) continue;
      const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * 1.9;
      this.vfx.mote(n.x + Math.cos(a) * r, this.sim.map.heightAt(n.x, n.z) + 0.1, n.z + Math.sin(a) * r);
    }
  }
}
