import {
  BUILDINGS, CASTING, CENTER, COMBAT, DAMPENING, ECONOMY as E, FACTIONS, FORMATION, GAS, HIGH_GROUND, INTERFERENCE, RUPTURE, SIM_DT, SPELLS, START_UNITS, STORM, SUPPORT, ALERT, UNITS, UPGRADES, UPGRADE_FX,
  type BuildingDef, type BuildingKind, type Cost, type Difficulty, type Faction, type MapKind, type SpellKind, type UnitDef, type UnitKind, type UnitRole, type UpgradeKind,
} from '../config/balance.ts';
import { MAP_SIZE, generateMap, type DemNode, type GameMap } from './MapGen.ts';
import { Pathfinder, rectDist, type Rect } from './Pathfinding.ts';
import { CLEAR, InterferenceField, type FieldSource, type InterferenceState } from './TechMagicInterference.ts';
import { Rng, clamp } from './Rng.ts';
import { SimpleAI } from './SimpleAI.ts';

const S = MAP_SIZE;
export type Team = 0 | 1;

export type Order =
  | { t: 'idle' }
  | { t: 'move'; x: number; z: number; attack: boolean; pace: number; tries?: number; chased?: boolean }
  | { t: 'attack'; id: number }
  | { t: 'build'; id: number }
  | { t: 'repair'; id: number }
  /** Büyü: hedef birim (id) ya da nokta; bitince `then` emrine döner. */
  | { t: 'cast'; spell: SpellKind; id: number; x: number; z: number; then: Order };

export interface Unit {
  type: 'unit'; id: number; team: Team; kind: UnitKind; def: UnitDef;
  x: number; z: number; px: number; pz: number; face: number; pface: number;
  hp: number; order: Order;
  path: number[]; pi: number; repathAt: number;
  cd: number; targetId: number;
  /** Boştayken geri dönülecek nokta. */
  ax: number; az: number;
  inter: InterferenceState; disruptedUntil: number;
  /** Emanet: Mizan basınç alanında sönümleniyor. */
  damped: boolean;
  /** Hat patlamasından yavaşlama bitişi. */
  slowUntil: number;
  /** Büyü bekleme süreleri (sn) ve büyü sonrası duraklama. */
  spells: Record<SpellKind, number>; castUntil: number;
  /** Kıvılcım Arabası: gaz, soğuma, son alev anı ve alevin yönü. */
  gas: number; cooling: boolean; flameAt: number; aimX: number; aimZ: number; jamClock: number;
  /** Alev isabetinden sönümlenme bitişi. */
  singedUntil: number;
  /** Kendiliğinden kullanımı kapatılmış büyüler. */
  manual: Partial<Record<SpellKind, boolean>>;
  /** Şifacı yakınında: sönümleme yarım işler. */
  calm: boolean;
  /** Destek birimi: şu an iyileştirdiği/tamir ettiği birimler. Hedefte: kimin, ne zamana dek ilgilendiği. */
  aid: number[]; aidBy: number; aidUntil: number;
  /** Paratoner: yıldırımı yeniden emebileceği an. */
  rodAt: number;
  moving: boolean; holdUntil: number; stuck: number;
  lastHit: number; lastAttack: number; lastMisfire: number;
}

export interface Building {
  type: 'building'; id: number; team: Team; kind: BuildingKind; def: BuildingDef;
  cx: number; cz: number; x: number; z: number; rect: Rect;
  hp: number; progress: number; done: boolean;
  queue: { kind: UnitKind; left: number }[];
  /** Teknoloji binası: süren araştırma. */
  research: { kind: UpgradeKind; left: number } | null;
  rally: { x: number; z: number } | null;
  linked: boolean;
  nodeId: number;
  inter: InterferenceState; disruptedUntil: number;
  lastHit: number; workedAt: number;
  /** Kule silahı. */
  cd: number; targetId: number; face: number; lastAttack: number;
}
export type Entity = Unit | Building;

export interface Hazard { x: number; z: number; until: number; faction: Faction }
/** Kor Duvarı'nın yanan bir parçası; aynı `group` bir birime tikte bir kez vurur. */
export interface FirePatch { id: number; group: number; team: Team; x: number; z: number; until: number }
/** level: 0–1 etki gücü; kenarlarda yumuşak açılıp kapanır. */
export interface StormState { phase: 'calm' | 'warn' | 'active'; startAt: number; endAt: number; level: number }
export interface MatchStats {
  misfires: number; kills: [number, number]; gathered: [Cost, Cost];
  trained: [number, number]; lost: [number, number];
  /** Takımın kırdığı düşman hat parçaları. */
  pipesBroken: [number, number];
}
export interface CenterState { owner: Team | -1; taker: Team | -1; progress: number; contested: boolean }

export interface Projectile {
  id: number; team: Team; kind: 'orb' | 'sentinel' | 'shell' | 'fireball' | 'kor'; group: number; speed: number;
  /** Gülle: sabit iniş noktası ve uçuş ilerlemesi. */
  sx: number; sy: number; sz: number; tx: number; tz: number; t: number; dur: number;
  splash: number; edge: number; vsBuilding: number; x: number; y: number; z: number; px: number; py: number; pz: number;
  targetId: number; damage: number; disrupt: number;
}

export type SimEvent =
  | { t: 'shot'; id: number; x: number; z: number; tx: number; tz: number; team: Team }
  | { t: 'orb'; id: number; x: number; z: number; team: Team }
  | { t: 'melee'; id: number; x: number; z: number; tx: number; tz: number; faction: Faction }
  | { t: 'orbHit' | 'hit'; x: number; z: number; targetId: number }
  | { t: 'misfire'; id: number; x: number; z: number; face: number; team: Team }
  | { t: 'shell'; id: number; x: number; z: number; tx: number; tz: number; team: Team }
  | { t: 'fireball'; id: number; x: number; z: number; team: Team }
  /** pts: çarpılan birimlerin x,z çiftleri. */
  | { t: 'chain'; id: number; x: number; z: number; pts: number[]; team: Team }
  | { t: 'firewall' | 'gasEmpty'; id: number; x: number; z: number; team: Team }
  | { t: 'korLand'; x: number; z: number; first: boolean }
  | { t: 'blast' | 'shock' | 'fireBlast'; x: number; z: number; radius: number }
  | { t: 'rupture'; x: number; z: number; team: Team; faction: Faction }
  | { t: 'captured'; x: number; z: number; team: Team }
  | { t: 'deathUnit'; unit: Unit }
  | { t: 'deathBuilding'; building: Building }
  | { t: 'buildTick'; x: number; z: number; team: Team; faction: Faction }
  | { t: 'placed' | 'built'; id: number; x: number; z: number; team: Team; kind: BuildingKind }
  | { t: 'trained'; id: number; x: number; z: number; team: Team }
  | { t: 'upgraded'; id: number; x: number; z: number; team: Team; kind: UpgradeKind }
  /** Paratoner zincir yıldırımı emdi. */
  | { t: 'absorb'; id: number; x: number; z: number; team: Team }
  | { t: 'linked' | 'unlinked'; id: number; x: number; z: number; team: Team }
  | { t: 'alert'; x: number; z: number; team: Team }
  | { t: 'stormWarn' | 'stormStart' | 'stormEnd' }
  | { t: 'over'; winner: Team };

export type PlaceResult = { ok: true; id: number } | { ok: false; reason: string };

export class SimWorld {
  readonly map: GameMap;
  readonly rng: Rng;
  readonly path = new Pathfinder();
  readonly field = new InterferenceField();
  readonly factions: [Faction, Faction];
  readonly units: Unit[] = [];
  readonly buildings: Building[] = [];
  readonly projectiles: Projectile[] = [];
  readonly events: SimEvent[] = [];
  readonly res: [Cost, Cost];
  readonly income: [Cost, Cost] = [{ main: 0, dem: 0 }, { main: 0, dem: 0 }];
  readonly visible: [Uint8Array, Uint8Array] = [new Uint8Array(S * S), new Uint8Array(S * S)];
  readonly explored: [Uint8Array, Uint8Array] = [new Uint8Array(S * S), new Uint8Array(S * S)];
  /** Hücre → bina id (0 boş). */
  readonly occupied = new Int32Array(S * S);
  readonly ais: SimpleAI[] = [];
  readonly hazards: Hazard[] = [];
  readonly fires: FirePatch[] = [];
  readonly center: CenterState = { owner: -1, taker: -1, progress: 0, contested: false };
  /** Hat bağlantısı her değiştiğinde artar (görsel katman anında yenilensin). */
  netVersion = 0;
  readonly storm: StormState = { phase: 'calm', startAt: 0, endAt: 0, level: 0 };
  readonly stats: MatchStats = { misfires: 0, kills: [0, 0], gathered: [{ main: 0, dem: 0 }, { main: 0, dem: 0 }], trained: [0, 0], lost: [0, 0], pipesBroken: [0, 0] };
  /** Lobi gösterisi: takım 0 her yeri görür. */
  readonly reveal: boolean;
  /** Takımların tamamladığı yükseltmeler. */
  readonly upgrades: [Set<UpgradeKind>, Set<UpgradeKind>] = [new Set(), new Set()];
  /** Yükseltmeyle değişen birim tanımları (zırh, can). */
  private defs: [Map<UnitKind, UnitDef>, Map<UnitKind, UnitDef>] = [new Map(), new Map()];
  tickCount = 0;
  time = 0;
  winner: Team | null = null;

  private byId = new Map<number, Entity>();
  private nextId = 1;
  private netDirty = true;
  private lastAlert = [{ t: -99, x: 0, z: 0 }, { t: -99, x: 0, z: 0 }];
  /** Fırtına takvimi ayrı üreteçten: savaş zarlarını etkilemez. */
  private stormRng: Rng;

  constructor(opts: { seed: number; playerFaction?: Faction; ai?: Team[]; map?: MapKind; difficulty?: Difficulty | [Difficulty, Difficulty]; reveal?: boolean }) {
    this.map = generateMap(opts.seed, opts.map);
    this.reveal = !!opts.reveal;
    this.stormRng = new Rng(opts.seed ^ 0x57a12d);
    this.scheduleStorm(0);
    this.rng = new Rng(opts.seed ^ 0x9e3779b9);
    const pf = opts.playerFaction ?? 'mizan';
    this.factions = [pf, pf === 'mizan' ? 'emanet' : 'mizan'];
    this.res = [{ main: E.startMain, dem: E.startDem }, { main: E.startMain, dem: E.startDem }];
    this.path.pass.set(this.map.walkable);
    for (const team of [0, 1] as Team[]) {
      const s = this.map.starts[team];
      this.addBuilding(team, FACTIONS[this.factions[team]].buildings.base, s.x - 2, s.z - 2, true);
      const dir = Math.atan2(S / 2 - s.z, S / 2 - s.x);
      START_UNITS.forEach((role, i) => {
        const a = dir + (i - 2) * 0.42;
        const u = this.addUnit(team, FACTIONS[this.factions[team]].units[role], s.x + Math.cos(a) * 4.4, s.z + Math.sin(a) * 4.4);
        u.face = u.pface = Math.atan2(Math.cos(dir), Math.sin(dir));
      });
    }
    for (const team of opts.ai ?? [1]) this.ais.push(new SimpleAI(this, team, Array.isArray(opts.difficulty) ? opts.difficulty[team] : opts.difficulty));
    this.updateNetwork();
    this.updateField();
    this.updateVision();
    this.computeIncome();
  }

  // ───────────── Sorgular ─────────────
  get(id: number): Entity | undefined { return this.byId.get(id); }
  unit(id: number): Unit | undefined { const e = this.byId.get(id); return e?.type === 'unit' ? e : undefined; }
  building(id: number): Building | undefined { const e = this.byId.get(id); return e?.type === 'building' ? e : undefined; }
  buildingAt(cx: number, cz: number): Building | undefined {
    if (cx < 0 || cz < 0 || cx >= S || cz >= S) return undefined;
    return this.building(this.occupied[cz * S + cx]!);
  }
  base(team: Team): Building | undefined { return this.buildings.find((b) => b.team === team && b.def.role === 'base'); }
  maxHp(e: Entity): number { return e.def.hp; }

  pop(team: Team): { used: number; cap: number } {
    let used = 0, cap = 0;
    for (const u of this.units) if (u.team === team) used += u.def.pop;
    for (const b of this.buildings) if (b.team === team) {
      if (b.done) cap += b.def.popCap;
      for (const q of b.queue) used += UNITS[q.kind].pop;
    }
    return { used, cap: Math.min(cap, E.maxPop) };
  }

  isVisible(team: Team, x: number, z: number): boolean {
    return this.visible[team][clamp(Math.floor(z), 0, S - 1) * S + clamp(Math.floor(x), 0, S - 1)] === 1;
  }
  entityVisible(team: Team, e: Entity): boolean {
    if (e.team === team) return true;
    if (e.type === 'unit') return this.isVisible(team, e.x, e.z);
    for (let z = e.cz; z < e.cz + e.def.size; z++) for (let x = e.cx; x < e.cx + e.def.size; x++)
      if (this.visible[team][z * S + x]) return true;
    return false;
  }
  distTo(u: { x: number; z: number }, e: Entity): number {
    return e.type === 'unit' ? Math.max(0, Math.hypot(u.x - e.x, u.z - e.z) - e.def.radius) : rectDist(e.rect, u.x, u.z);
  }
  canAfford(team: Team, c: Cost, n = 1): boolean {
    return this.res[team].main >= c.main * n && this.res[team].dem >= c.dem * n;
  }
  /** Eksik kaynağı miktarıyla anlatır; yetiyorsa null. */
  shortage(team: Team, c: Cost, n = 1): string | null {
    const m = Math.ceil(c.main * n - this.res[team].main - 1e-6), d = Math.ceil(c.dem * n - this.res[team].dem - 1e-6), name = FACTIONS[this.factions[team]].main;
    if (m <= 0 && d <= 0) return null;
    return m > 0 && d > 0 ? `Yetersiz ${name} ve Dem (+${m} ${name}, +${d} Dem gerek)` : m > 0 ? `Yetersiz ${name} (+${m} ${name} gerek)` : `Yetersiz Dem (+${d} Dem gerek)`;
  }
  has(team: Team, up: UpgradeKind): boolean { return this.upgrades[team].has(up); }
  unitDef(team: Team, kind: UnitKind): UnitDef { return this.defs[team].get(kind) ?? UNITS[kind]; }
  groundRadius(team: Team): number { return INTERFERENCE.groundRadius * (this.has(team, 'basinc') ? UPGRADE_FX.groundRadius : 1); }
  spellCooldown(team: Team, spell: SpellKind): number { return SPELLS[spell].cooldown * ((spell === 'fireball' || spell === 'chain') && this.has(team, 'muhur') ? UPGRADE_FX.spellCooldown : 1); }
  spellDamage(team: Team, spell: SpellKind): number { return SPELLS[spell].damage * ((spell === 'fireball' || spell === 'chain') && this.has(team, 'muhur') ? UPGRADE_FX.spellDamage : 1); }
  /** Sanayi sönümlemesinin bu birime işleyen oranı. */
  dampK(u: Unit): number { return u.calm ? SUPPORT.breath.factor : 1; }
  private pay(team: Team, c: Cost): void { this.res[team].main -= c.main; this.res[team].dem -= c.dem; }

  /** Yüksekten alçağa atış avantajı var mı? Yalnızca menzilli birimler. */
  highGround(u: Unit, t: { x: number; z: number }): boolean {
    return u.def.range > 2 && this.map.heightAt(u.x, u.z) - this.map.heightAt(t.x, t.z) >= HIGH_GROUND.minDelta;
  }
  rangeOf(u: Unit, t: { x: number; z: number }): number { return u.def.range * (this.highGround(u, t) ? HIGH_GROUND.range : 1); }
  sightOf(u: Unit): number { return u.def.sight + (this.map.heightAt(u.x, u.z) >= HIGH_GROUND.sightAbove ? HIGH_GROUND.sightBonus : 0); }
  /** Dem rezonans yarıçapı (sönümleme dahil); alan yaymayanlarda 0. */
  fieldRadius(e: Entity): number {
    const s = INTERFERENCE.sources[e.kind];
    if (!s) return 0;
    return s.radius * (e.type === 'unit' ? (e.damped ? 1 - DAMPENING.fieldShrink * this.dampK(e) : 1) : this.has(e.team, 'rezonans') ? UPGRADE_FX.resonance : 1);
  }

  /** İşçinin atandığı şantiye var mı? */
  assignedWorkers(siteId: number): Unit[] {
    return this.units.filter((u) => u.order.t === 'build' && u.order.id === siteId);
  }

  // ───────────── Yerleştirme ─────────────
  /** İmlece göre bina köşe hücresi; çıkarıcılar en yakın gözeye yapışır. */
  snap(kind: BuildingKind, x: number, z: number): { cx: number; cz: number } {
    const def = BUILDINGS[kind];
    if (def.role === 'extractor') {
      let best: DemNode | null = null, bd = 2.6;
      for (const n of this.map.nodes) { const d = Math.hypot(n.x - x, n.z - z); if (d < bd) { bd = d; best = n; } }
      if (best) return { cx: best.cx, cz: best.cz };
    }
    const o = def.size / 2;
    return { cx: Math.round(x - o), cz: Math.round(z - o) };
  }

  placeError(team: Team, kind: BuildingKind, cx: number, cz: number): string | null {
    const def = BUILDINGS[kind];
    const node = this.map.nodes.find((n) => n.cx === cx && n.cz === cz);
    if (def.role === 'extractor' && !node) return 'Dem Gözesi üstüne kurulmalı';
    for (let z = cz; z < cz + def.size; z++) for (let x = cx; x < cx + def.size; x++) {
      if (x < 0 || z < 0 || x >= S || z >= S) return 'Harita dışı';
      const k = z * S + x;
      if (!this.explored[team][k]) return 'Keşfedilmemiş alan';
      if (this.occupied[k]) return 'Alan dolu';
      if (Math.hypot(x + 0.5 - CENTER.x, z + 0.5 - CENTER.z) < CENTER.keepClear) return 'Aralık Düğümü çevresi boş kalmalı';
      if (!this.map.buildable[k]) return 'Zemin uygun değil';
      if (def.role !== 'extractor' && this.map.nodes.some((n) => x >= n.cx && x < n.cx + 2 && z >= n.cz && z < n.cz + 2))
        return 'Göze yalnızca çıkarıcı içindir';
    }
    return null;
  }

  place(team: Team, kind: BuildingKind, cx: number, cz: number, preferred: number[] = [], assign = true): PlaceResult {
    const def = BUILDINGS[kind];
    if (def.faction !== this.factions[team] || def.role === 'base') return { ok: false, reason: 'Kurulamaz' };
    const err = this.placeError(team, kind, cx, cz);
    if (err) return { ok: false, reason: err };
    const short = this.shortage(team, def.cost);
    if (short) return { ok: false, reason: short };
    this.pay(team, def.cost);
    const b = this.addBuilding(team, kind, cx, cz, false);
    this.events.push({ t: 'placed', id: b.id, x: b.x, z: b.z, team, kind });
    if (!assign) return { ok: true, id: b.id };
    // En yakın müsait işçi; seçili işçiler önceliklidir.
    let best: Unit | null = null, bd = Infinity;
    for (const u of this.units) {
      if (u.team !== team || u.def.role !== 'worker' || u.order.t === 'build' || u.order.t === 'repair') continue;
      const d = Math.hypot(u.x - b.x, u.z - b.z) - (preferred.includes(u.id) ? 1000 : 0);
      if (d < bd) { bd = d; best = u; }
    }
    if (best) this.setOrder(best, { t: 'build', id: b.id });
    return { ok: true, id: b.id };
  }

  /** Kırılan hat parçalarını yeniden kurar: tek boş işçi hepsini sırayla döşer. Hata metni ya da null döner. */
  rebuildPipes(team: Team, cells: { cx: number; cz: number }[]): string | null {
    const kind = FACTIONS[this.factions[team]].buildings.pipe, gone = cells.filter((c) => !this.buildingAt(c.cx, c.cz)), at = gone[0] ?? cells[0];
    if (!at) return 'Kırık hat yok';
    let w: Unit | null = null, bd = Infinity;
    for (const u of this.units) {
      const d = Math.hypot(u.x - at.cx, u.z - at.cz);
      if (u.team === team && u.def.role === 'worker' && u.order.t === 'idle' && d < bd) { bd = d; w = u; }
    }
    if (!w) return 'Boşta işçi yok';
    if (!gone.length) {
      const hurt = this.buildings.find((b) => b.team === team && b.def.role === 'pipe' && b.done && b.hp < b.def.hp && Math.hypot(b.x - at.cx, b.z - at.cz) < 6);
      if (hurt) { this.setOrder(w, { t: 'repair', id: hurt.id }); return null; }
      const site = this.buildings.find((b) => b.team === team && !b.done && cells.some((c) => c.cx === b.cx && c.cz === b.cz));
      if (!site) return 'Hat zaten onarıldı';
      this.setOrder(w, { t: 'build', id: site.id });
      return null;
    }
    let first = 0, err = '';
    for (const c of gone) { const r = this.place(team, kind, c.cx, c.cz, [], false); if (r.ok) first ||= r.id; else err ||= r.reason; }
    if (first) this.setOrder(w, { t: 'build', id: first });
    return err || null;
  }

  /** 4-komşulu hat güzergâhı. Başlangıç/bitiş hücreleri dahil; mevcut dost borulardan geçebilir. */
  pipeRoute(team: Team, starts: number[], isGoal: (cx: number, cz: number) => boolean): { cx: number; cz: number }[] | null {
    const kind = FACTIONS[this.factions[team]].buildings.pipe;
    const ok = (x: number, z: number): boolean => {
      if (x < 0 || z < 0 || x >= S || z >= S) return false;
      const b = this.buildingAt(x, z);
      if (b) return b.team === team && b.def.role === 'pipe';
      return this.placeError(team, kind, x, z) === null;
    };
    const from = new Int32Array(S * S).fill(-2);
    const q: number[] = [];
    for (const s of starts) if (from[s] === -2 && ok(s % S, Math.floor(s / S))) { from[s] = -1; q.push(s); }
    for (let i = 0; i < q.length; i++) {
      const n = q[i]!, x = n % S, z = Math.floor(n / S);
      if (isGoal(x, z)) {
        const out: { cx: number; cz: number }[] = [];
        for (let c = n; c >= 0; c = from[c]!) out.push({ cx: c % S, cz: Math.floor(c / S) });
        return out.reverse();
      }
      // Uzun ekseni önce dene: hat düz görünsün.
      const p = from[n]!, d = p >= 0 ? n - p : 0;
      const dirs = Math.abs(d) === S ? [d / S > 0 ? 1 : -1, 2, 3, d / S > 0 ? -1 : 1] : null;
      const list: [number, number][] = dirs
        ? [[0, dirs[0]!], [1, 0], [-1, 0], [0, dirs[3]!]]
        : [[d < 0 ? -1 : 1, 0], [0, 1], [0, -1], [d < 0 ? 1 : -1, 0]];
      for (const [dx, dz] of list) {
        const m = (z + dz) * S + x + dx;
        if (!ok(x + dx, z + dz) || from[m] !== -2) continue;
        from[m] = n; q.push(m);
      }
    }
    return null;
  }

  /** Bir binanın çevresindeki kenar-komşu hücreler. */
  ringCells(b: Building): number[] {
    const out: number[] = [], n = b.def.size;
    for (let i = 0; i < n; i++) for (const [x, z] of [[b.cx + i, b.cz - 1], [b.cx + i, b.cz + n], [b.cx - 1, b.cz + i], [b.cx + n, b.cz + i]] as const)
      if (x >= 0 && z >= 0 && x < S && z < S) out.push(z * S + x);
    return out;
  }

  // ───────────── Emirler ─────────────
  private own(team: Team, ids: number[]): Unit[] {
    const out: Unit[] = [];
    for (const id of ids) { const u = this.unit(id); if (u && u.team === team) out.push(u); }
    return out;
  }
  private setOrder(u: Unit, o: Order): void {
    u.order = o; u.path = []; u.pi = 0; u.repathAt = 0; u.targetId = 0; u.stuck = 0;
  }

  orderMove(team: Team, ids: number[], x: number, z: number, attack = false): void {
    const us = this.own(team, ids);
    if (!us.length) return;
    // Yay düzeni: yakın dövüş önde, menzilli arkada, top en geride; kanatlar geriye kıvrılır.
    let mx = 0, mz = 0;
    for (const u of us) { mx += u.x / us.length; mz += u.z / us.length; }
    const a = Math.atan2(z - mz, x - mx), fx = Math.cos(a), fz = Math.sin(a);
    const rank = (u: Unit): number => (u.def.role === 'worker' ? 3 : u.def.range < 2 ? 0 : u.def.role === 'siege' || u.def.role === 'support' || u.kind === 'arif' ? 2 : 1);
    us.sort((p, q) => rank(p) - rank(q) || (p.x - q.x) * -fz + (p.z - q.z) * fx || p.id - q.id);
    const cols = us.length < 4 ? us.length : Math.max(4, Math.ceil(Math.sqrt(us.length * 1.9)));
    // Saldırı yürüyüşünde herkes ön hattın hızına uyar, arka saflar bir tık geriden gelir.
    const front = us.filter((u) => rank(u) === 0), lead = attack && front.length ? Math.min(...front.map((u) => u.def.speed)) : Infinity;
    let depth = 0;
    for (let i = 0; i < us.length;) {
      const rk = rank(us[i]!);
      let n = 0;
      while (n < cols && i + n < us.length && rank(us[i + n]!) === rk) n++;
      const gap = rk === 0 || rk === 2 ? FORMATION.heavyGap : FORMATION.gap;
      for (let k = 0; k < n; k++) {
        const u = us[i + k]!, side = (k - (n - 1) / 2) * gap, back = -depth - side * side * FORMATION.arc;
        const p = this.path.nearestFree(clamp(x - fz * side + fx * back, 1, S - 1.01), clamp(z + fx * side + fz * back, 1, S - 1.01));
        if (!p) continue;
        this.setOrder(u, { t: 'move', x: p.x, z: p.z, attack: attack && u.def.role !== 'worker', pace: rk === 0 ? lead : lead * FORMATION.rearPace });
        u.holdUntil = this.time + 6;
      }
      i += n; depth += FORMATION.rowDepth;
    }
  }

  /** Hedefe göre: düşmana saldır, şantiyeye inşa, hasarlıya tamir. */
  orderTarget(team: Team, ids: number[], targetId: number): void {
    const e = this.get(targetId);
    if (!e) return;
    const walkers: number[] = [];
    for (const u of this.own(team, ids)) {
      if (e.team !== team) this.setOrder(u, { t: 'attack', id: e.id });
      else if (u.def.role === 'worker' && e.type === 'building' && !e.done) this.setOrder(u, { t: 'build', id: e.id });
      else if (u.def.role === 'worker' && e.type === 'building' && e.hp < e.def.hp) this.setOrder(u, { t: 'repair', id: e.id });
      else walkers.push(u.id);
    }
    if (walkers.length) this.orderMove(team, walkers, e.x, e.z + (e.type === 'building' ? e.def.size / 2 + 0.6 : 0));
  }

  /** Atış neden yapılamaz? (bekleme, gaz) */
  spellError(u: Unit, spell: SpellKind): string | null {
    if (u.spells[spell] > 0) return `${SPELLS[spell].name}: ${Math.ceil(u.spells[spell])} sn bekleme`;
    if (u.def.gas && u.cooling) return `Gaz doluyor: %${Math.floor(u.gas)}`;
    if (spell === 'firewall' && u.gas < SPELLS.firewall.gas) return 'Gaz yetersiz';
    return null;
  }

  /** Büyü emri: hazır olanlardan hedefe en yakını atar (Alev Akışı'nda hepsi). Hata metni ya da null döner. */
  orderCast(team: Team, ids: number[], spell: SpellKind, x: number, z: number, targetId = 0): string | null {
    const casters = this.own(team, ids).filter((u) => !!u.def.spells?.includes(spell));
    if (!casters.length) return 'Bu atışı yapacak birim yok';
    let t = this.get(targetId);
    if (t && (t.team === team || !this.entityVisible(team, t))) t = undefined;
    if (spell === 'chain' && t?.type !== 'unit') {
      t = undefined;
      let bd = CASTING.snap;
      for (const e of this.units) {
        const d = Math.hypot(e.x - x, e.z - z);
        if (e.team !== team && d < bd && this.isVisible(team, e.x, e.z)) { bd = d; t = e; }
      }
      if (!t) return 'Bir düşman birimi hedefle';
    }
    if (t) { x = t.x; z = t.z; }
    const ready = casters.filter((u) => !this.spellError(u, spell) && !(spell !== 'flame' && u.order.t === 'cast' && u.order.spell === spell));
    if (!ready.length) return this.spellError(casters[0]!, spell) ?? `${SPELLS[spell].name} zaten yolda`;
    const u = ready.reduce((a, b) => (Math.hypot(b.x - x, b.z - z) < Math.hypot(a.x - x, a.z - z) ? b : a));
    for (const q of spell === 'flame' ? ready : [u]) this.setOrder(q, { t: 'cast', spell, id: t?.id ?? 0, x, z, then: q.order.t === 'cast' ? q.order.then : q.order });
    return null;
  }

  /** Büyünün kendiliğinden kullanımını açar/kapatır. Alev Akışı temel saldırıdır, kapatılamaz. */
  setAuto(team: Team, ids: number[], spell: SpellKind, on: boolean): void {
    if (spell !== 'flame') for (const u of this.own(team, ids)) if (u.def.spells?.includes(spell)) u.manual[spell] = !on;
  }

  stop(team: Team, ids: number[]): void {
    for (const u of this.own(team, ids)) {
      this.setOrder(u, { t: 'idle' });
      u.ax = u.x; u.az = u.z; u.holdUntil = this.time + 8;
    }
  }

  train(team: Team, buildingId: number, role: UnitRole): string | null {
    const b = this.building(buildingId);
    if (!b || b.team !== team || !b.done) return 'Bina hazır değil';
    if (b.def.role !== (role === 'worker' ? 'base' : role === 'support' ? 'tech' : 'barracks')) return 'Burada üretilemez';
    const def = UNITS[FACTIONS[this.factions[team]].units[role]];
    if (b.queue.length >= E.queueMax) return 'Üretim sırası dolu';
    const p = this.pop(team);
    if (p.used + def.pop > p.cap) return 'Nüfus sınırı — yeni ' + BUILDINGS[FACTIONS[this.factions[team]].buildings.barracks].name + ' kur';
    const short = this.shortage(team, def.cost);
    if (short) return short;
    this.pay(team, def.cost);
    b.queue.push({ kind: def.kind, left: def.time });
    return null;
  }
  /** Yükseltme neden başlatılamaz? (kaynak dışında) */
  researchError(team: Team, buildingId: number, up: UpgradeKind): string | null {
    const b = this.building(buildingId);
    if (!b || b.team !== team || !b.done || b.def.role !== 'tech' || UPGRADES[up].faction !== b.def.faction) return 'Burada araştırılamaz';
    if (this.has(team, up)) return 'Zaten alındı';
    if (this.buildings.some((q) => q.team === team && q.research?.kind === up)) return 'Araştırılıyor';
    return b.research ? 'Ocak dolu: süren araştırma bitsin' : null;
  }
  research(team: Team, buildingId: number, up: UpgradeKind): string | null {
    const err = this.researchError(team, buildingId, up) ?? this.shortage(team, UPGRADES[up].cost);
    if (err) return err;
    this.pay(team, UPGRADES[up].cost);
    this.building(buildingId)!.research = { kind: up, left: UPGRADES[up].time };
    return null;
  }
  /** Yükseltmeyi uygular; zırh/can artışı sahadaki birimlere de anında işler. */
  grant(team: Team, up: UpgradeKind): void {
    if (this.has(team, up)) return;
    this.upgrades[team].add(up);
    const a = UPGRADE_FX.armor[up];
    if (!a) return;
    for (const k of a.kinds) { const d = this.unitDef(team, k); this.defs[team].set(k, { ...d, armor: d.armor + a.armor, hp: d.hp + a.hp }); }
    for (const u of this.units) if (u.team === team && a.kinds.includes(u.kind)) { u.def = this.unitDef(team, u.kind); u.hp += a.hp; }
  }
  cancelTrain(team: Team, buildingId: number): void {
    const b = this.building(buildingId);
    if (!b || b.team !== team) return;
    const q = b.queue.pop();
    // Üretim sırası boşsa süren araştırma iptal edilir.
    const back = q ? UNITS[q.kind].cost : b.research ? UPGRADES[b.research.kind].cost : null;
    if (!q) b.research = null;
    if (back) { this.res[team].main += back.main; this.res[team].dem += back.dem; }
  }
  setRally(team: Team, buildingId: number, x: number, z: number): void {
    const b = this.building(buildingId);
    if (b && b.team === team && (b.def.role === 'barracks' || b.def.role === 'base' || b.def.role === 'tech')) b.rally = this.path.nearestFree(x, z);
  }
  /** Şantiyeyi iptal et (kısmi iade) ya da binayı sök. */
  demolish(team: Team, buildingId: number): void {
    const b = this.building(buildingId);
    if (!b || b.team !== team || b.def.role === 'base') return;
    const k = b.done ? 0.4 : E.cancelRefund;
    this.res[team].main += b.def.cost.main * k; this.res[team].dem += b.def.cost.dem * k;
    while (b.queue.length || b.research) this.cancelTrain(team, b.id);
    this.kill(b, true);
  }

  // ───────────── Varlıklar ─────────────
  addUnit(team: Team, kind: UnitKind, x: number, z: number): Unit {
    const p = this.path.nearestFree(x, z) ?? { x, z };
    const u: Unit = {
      type: 'unit', id: this.nextId++, team, kind, def: this.unitDef(team, kind),
      x: p.x, z: p.z, px: p.x, pz: p.z, face: 0, pface: 0, hp: this.unitDef(team, kind).hp, order: { t: 'idle' },
      path: [], pi: 0, repathAt: 0, cd: 0, targetId: 0, ax: p.x, az: p.z, inter: CLEAR, disruptedUntil: -1, damped: false, slowUntil: -1, spells: { fireball: 0, chain: 0, flame: 0, firewall: 0 }, castUntil: -1,
      gas: GAS.max, cooling: false, flameAt: -9, aimX: p.x, aimZ: p.z, jamClock: 0, singedUntil: -1, manual: {}, calm: false, aid: [], aidBy: 0, aidUntil: -1, rodAt: -1,
      moving: false, holdUntil: 0, stuck: 0, lastHit: -9, lastAttack: -9, lastMisfire: -9,
    };
    this.units.push(u); this.byId.set(u.id, u);
    return u;
  }

  addBuilding(team: Team, kind: BuildingKind, cx: number, cz: number, done: boolean): Building {
    const def = BUILDINGS[kind], n = def.size;
    const node = this.map.nodes.find((q) => q.cx === cx && q.cz === cz);
    const b: Building = {
      type: 'building', id: this.nextId++, team, kind, def, cx, cz, x: cx + n / 2, z: cz + n / 2,
      rect: { x0: cx, z0: cz, x1: cx + n, z1: cz + n },
      hp: done ? def.hp : def.hp * 0.12, progress: done ? 1 : 0, done, queue: [], research: null, rally: null, linked: false,
      nodeId: def.role === 'extractor' && node ? node.id : -1, inter: CLEAR, disruptedUntil: -1, lastHit: -9, workedAt: -9,
      cd: 0, targetId: 0, face: 0, lastAttack: -9,
    };
    for (let z = cz; z < cz + n; z++) for (let x = cx; x < cx + n; x++) {
      this.occupied[z * S + x] = b.id;
      if (def.role !== 'pipe') this.path.pass[z * S + x] = 0;
    }
    this.buildings.push(b); this.byId.set(b.id, b);
    this.netDirty = true;
    if (def.role !== 'pipe') this.repathAll();
    return b;
  }

  private repathAll(): void { for (const u of this.units) if (u.path.length) u.repathAt = 0; }

  /** quiet: oyuncunun kendi sökümü — hat patlaması olmaz. */
  private kill(e: Entity, quiet = false): void {
    if (!this.byId.delete(e.id)) return;
    if (e.type === 'unit') {
      this.units.splice(this.units.indexOf(e), 1);
      this.stats.lost[e.team]++;
      this.events.push({ t: 'deathUnit', unit: e });
      return;
    }
    this.buildings.splice(this.buildings.indexOf(e), 1);
    if (e.def.role === 'pipe' && e.done && !quiet) {
      this.stats.pipesBroken[e.team === 0 ? 1 : 0]++;
      this.hazards.push({ x: e.x, z: e.z, until: this.time + RUPTURE.seconds, faction: e.def.faction });
      this.events.push({ t: 'rupture', x: e.x, z: e.z, team: e.team, faction: e.def.faction });
    }
    for (let z = e.cz; z < e.cz + e.def.size; z++) for (let x = e.cx; x < e.cx + e.def.size; x++) {
      this.occupied[z * S + x] = 0;
      this.path.pass[z * S + x] = this.map.walkable[z * S + x]!;
    }
    this.events.push({ t: 'deathBuilding', building: e });
    // Bonus aynı tikte kesilsin.
    this.updateNetwork(); this.updateField(); this.computeIncome();
    if (e.def.role === 'base' && this.winner === null) {
      this.winner = e.team === 0 ? 1 : 0;
      this.events.push({ t: 'over', winner: this.winner });
    }
  }

  private damage(target: Entity, amount: number, by: Team, disrupt: number, burn = false): void {
    if (!this.byId.has(target.id)) return;
    // Alev yükseltme zırhını deler: küçük ve sık vuruşlar +2 zırhta erimesin.
    const armor = target.type === 'unit' ? (burn ? UNITS[target.kind] : target.def).armor : 1;
    target.hp -= Math.max(1, amount - armor);
    // Sürekli yanma her tikte parlatmasın: göz yoran titreme olur.
    if (!burn || this.time - target.lastHit > 0.9) target.lastHit = this.time;
    if (disrupt > 0 && target.def.mechanical) target.disruptedUntil = Math.max(target.disruptedUntil, this.time + disrupt);
    // Başka bir bölgeye yapılan saldırı, süren çatışmanın bekleme süresine takılmaz.
    const la = this.lastAlert[target.team]!, gap = this.time - la.t;
    if (gap > ALERT.every || (gap > ALERT.minGap && Math.hypot(target.x - la.x, target.z - la.z) > ALERT.farther)) {
      la.t = this.time; la.x = target.x; la.z = target.z;
      this.events.push({ t: 'alert', x: target.x, z: target.z, team: target.team });
    }
    if (target.hp <= 0) { this.stats.kills[by]++; this.kill(target); }
  }

  // ───────────── Tik ─────────────
  tick(): void {
    if (this.winner !== null) return;
    this.tickCount++;
    this.time = this.tickCount * SIM_DT;
    if (this.netDirty) this.updateNetwork();
    if (this.tickCount % 4 === 0) { this.updateField(); this.updateVision(); }
    this.updateStorm();
    this.updateInterference();
    this.updateCenter();
    this.updateHazards();
    this.updateFires();
    this.computeIncome();
    for (const t of [0, 1] as Team[]) {
      this.res[t].main += this.income[t].main * SIM_DT;
      this.res[t].dem += this.income[t].dem * SIM_DT;
      this.stats.gathered[t].main += this.income[t].main * SIM_DT;
      this.stats.gathered[t].dem += this.income[t].dem * SIM_DT;
    }
    for (const b of this.buildings) this.tickBuilding(b);
    if (this.tickCount % 8 === 0) this.autoAssignWorkers();
    for (const u of this.units.slice()) if (this.byId.has(u.id)) this.tickUnit(u);
    this.separate();
    this.tickProjectiles();
    for (const ai of this.ais) ai.tick();
  }

  private updateNetwork(): void {
    this.netDirty = false;
    this.netVersion++;
    const linked = new Set<number>();
    for (const team of [0, 1] as Team[]) {
      const base = this.base(team);
      if (!base) continue;
      linked.add(base.id);
      const q = [base];
      for (let i = 0; i < q.length; i++) for (const c of this.ringCells(q[i]!)) {
        const n = this.building(this.occupied[c]!);
        if (!n || n.team !== team || !n.done || linked.has(n.id)) continue;
        // İletim yalnızca boru üzerinden: iki uçtan en az biri hat parçası olmalı.
        if (n.def.role !== 'pipe' && q[i]!.def.role !== 'pipe') continue;
        linked.add(n.id); q.push(n);
      }
    }
    for (const b of this.buildings) {
      const now = linked.has(b.id);
      if (now !== b.linked && b.def.role === 'extractor')
        this.events.push({ t: now ? 'linked' : 'unlinked', id: b.id, x: b.x, z: b.z, team: b.team });
      b.linked = now;
    }
  }

  private updateField(): void {
    const src: FieldSource[] = [], grounds: { x: number; z: number; r: number }[] = [], healers: Unit[] = [], otomats: Unit[] = [];
    for (const b of this.buildings) {
      if (!b.done) continue;
      const s = INTERFERENCE.sources[b.kind];
      if (s) src.push({ x: b.x, z: b.z, strength: s.strength, radius: this.fieldRadius(b) });
      if (b.kind === 'boru' && b.linked) grounds.push({ x: b.x, z: b.z, r: this.groundRadius(b.team) });
    }
    for (const u of this.units) {
      const s = INTERFERENCE.sources[u.kind];
      if (s) src.push({ x: u.x, z: u.z, strength: s.strength, radius: this.fieldRadius(u) });
      if (u.kind === 'otomat') otomats.push(u);
      if (u.kind === 'paratoner') grounds.push({ x: u.x, z: u.z, r: SUPPORT.groundRadius });
      if (u.kind === 'sifaci') healers.push(u);
    }
    for (const u of this.units) if (u.def.faction === 'emanet') u.calm = healers.some((h) => h.team === u.team && Math.hypot(h.x - u.x, h.z - u.z) <= SUPPORT.breath.radius);
    this.field.rebuild(src, grounds, otomats);
  }

  private updateInterference(): void {
    for (const u of this.units) {
      if (u.def.mechanical) {
        u.inter = this.field.evaluate(u.x, u.z, u.disruptedUntil > this.time, false, u.def.offNetMisfire);
        if (this.storm.level > 0 && !this.field.groundedAt(u.x, u.z)) u.inter.misfireChance += STORM.misfire * this.storm.level;
        if (u.inter.misfireChance > 0 && this.has(u.team, 'yalitim')) u.inter.misfireChance *= UPGRADE_FX.misfire;
      }
      else if (u.def.faction === 'emanet' && u.def.role !== 'worker') u.damped = u.singedUntil > this.time || this.field.pressureAt(u.x, u.z);
    }
    for (const b of this.buildings) if (b.def.mechanical) b.inter = this.field.evaluate(b.x, b.z, b.disruptedUntil > this.time, b.linked);
  }

  private scheduleStorm(from: number): void {
    this.storm.startAt = from + this.stormRng.range(STORM.every[0], STORM.every[1]);
    this.storm.endAt = this.storm.startAt + STORM.seconds;
  }

  /** Dem Fırtınası: uyarı → etkin → sönme. */
  private updateStorm(): void {
    const s = this.storm;
    if (s.phase === 'calm' && this.time >= s.startAt - STORM.warn) { s.phase = 'warn'; this.events.push({ t: 'stormWarn' }); }
    if (s.phase === 'warn' && this.time >= s.startAt) { s.phase = 'active'; this.events.push({ t: 'stormStart' }); }
    if (s.phase === 'active' && this.time >= s.endAt) { s.phase = 'calm'; this.scheduleStorm(s.startAt); this.events.push({ t: 'stormEnd' }); }
    const step = SIM_DT / STORM.fade;
    s.level = s.phase === 'active' ? Math.min(1, s.level + step) : Math.max(0, s.level - step);
  }

  /** Aralık Düğümü: rakipsiz duran taraf ele geçirir, bırakıp gitse de elinde kalır. */
  private updateCenter(): void {
    const c = this.center, n = [0, 0];
    for (const u of this.units) if (Math.hypot(u.x - CENTER.x, u.z - CENTER.z) <= CENTER.radius) n[u.team]!++;
    c.contested = n[0]! > 0 && n[1]! > 0;
    if (c.contested) return;
    const sole: Team | -1 = n[0] ? 0 : n[1] ? 1 : -1;
    if (sole === -1 || sole === c.owner) {
      c.progress = Math.max(0, c.progress - SIM_DT);
      if (c.progress === 0) c.taker = -1;
      return;
    }
    if (c.taker !== sole) { c.taker = sole; c.progress = 0; }
    c.progress += SIM_DT;
    if (c.progress < CENTER.seconds - 1e-6) return;
    c.owner = sole; c.taker = -1; c.progress = 0;
    this.events.push({ t: 'captured', x: CENTER.x, z: CENTER.z, team: sole });
  }

  private updateHazards(): void {
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const h = this.hazards[i]!;
      if (h.until <= this.time) { this.hazards.splice(i, 1); continue; }
      for (const u of this.units) if (Math.hypot(u.x - h.x, u.z - h.z) <= RUPTURE.radius) u.slowUntil = this.time + RUPTURE.linger;
    }
  }

  /** Kor Duvarı: üstündeki düşmanlara aralıklı yanma hasarı. */
  private updateFires(): void {
    const f = SPELLS.firewall;
    for (let i = this.fires.length - 1; i >= 0; i--) if (this.fires[i]!.until <= this.time) this.fires.splice(i, 1);
    if (!this.fires.length || this.tickCount % Math.round(f.tick / SIM_DT) !== 0) return;
    const hit = new Set<number>(), all = [...this.units, ...this.buildings];
    for (const p of this.fires) for (const e of all) {
      const key = p.group * 1e6 + e.id;
      if (e.team === p.team || this.distTo(p, e) > f.radius || hit.has(key)) continue;
      hit.add(key);
      this.damage(e, f.damage * (e.type === 'building' ? f.vsBuilding : 1), p.team, 0, true);
    }
  }

  private updateVision(): void {
    this.visible[0].fill(this.reveal ? 1 : 0); this.visible[1].fill(0);
    if (this.reveal) this.explored[0].fill(1);
    const reveal = (t: Team, x: number, z: number, r: number): void => {
      const v = this.visible[t], e = this.explored[t];
      for (let j = Math.max(0, Math.floor(z - r)); j <= Math.min(S - 1, z + r); j++)
        for (let i = Math.max(0, Math.floor(x - r)); i <= Math.min(S - 1, x + r); i++)
          if ((i + 0.5 - x) ** 2 + (j + 0.5 - z) ** 2 <= r * r) v[j * S + i] = e[j * S + i] = 1;
    };
    for (const u of this.units) reveal(u.team, u.x, u.z, this.sightOf(u));
    for (const b of this.buildings) reveal(b.team, b.x, b.z, b.done ? b.def.sight + b.def.size / 2 : 2.5);
  }

  private computeIncome(): void {
    for (const t of [0, 1] as Team[]) this.income[t].main = this.income[t].dem = 0;
    if (this.center.owner !== -1) { const inc = this.income[this.center.owner]; inc.main += CENTER.main; inc.dem += CENTER.dem; }
    for (const b of this.buildings) {
      if (!b.done) continue;
      const inc = this.income[b.team];
      if (b.def.role === 'base') inc.main += E.baseIncome;
      if (b.def.role === 'extractor') {
        inc.dem += (b.linked ? E.linkedExtractorDem : E.extractorDem) * b.inter.rate * (1 + STORM.dem * this.storm.level);
        if (b.linked) inc.main += E.linkedExtractorMain * b.inter.rate;
      }
    }
  }

  private tickTower(b: Building): void {
    const w = b.def.weapon!;
    b.cd -= SIM_DT * b.inter.rate * (b.linked ? w.linkedRate : 1) * (b.kind === 'tazyik' && this.has(b.team, 'basinc') ? UPGRADE_FX.towerRate : 1);
    const reach = w.range + b.def.size / 2, ok = (u: Unit): boolean => u.team !== b.team && Math.hypot(u.x - b.x, u.z - b.z) - u.def.radius <= reach && this.isVisible(b.team, u.x, u.z);
    let t = this.unit(b.targetId);
    if (!t || !ok(t)) {
      b.targetId = 0; t = undefined;
      if ((this.tickCount + b.id) % 4 !== 0) return;
      let bd = Infinity;
      for (const u of this.units) {
        if (!ok(u)) continue;
        const d = Math.hypot(u.x - b.x, u.z - b.z) + (u.def.role === 'worker' ? 3 : 0);
        if (d < bd) { bd = d; t = u; }
      }
      if (!t) return;
      b.targetId = t.id;
    }
    b.face = Math.atan2(t.x - b.x, t.z - b.z);
    if (b.cd > 0) return;
    // Tikten artan süre devreder: hız bonusları yuvarlamada kaybolmasın.
    b.cd = w.cooldown + Math.max(b.cd, -SIM_DT);
    if (b.inter.misfireChance > 0 && this.rng.next() < b.inter.misfireChance) {
      this.stats.misfires++;
      this.events.push({ t: 'misfire', id: b.id, x: b.x, z: b.z, face: b.face, team: b.team });
      return;
    }
    b.lastAttack = this.time;
    if (w.projectileSpeed > 0) {
      this.launch(b.team, 'sentinel', b, this.map.heightAt(b.x, b.z) + b.def.height * 0.85, t, w.damage, w.disrupt, w.projectileSpeed);
      this.events.push({ t: 'orb', id: b.id, x: b.x, z: b.z, team: b.team });
      return;
    }
    this.events.push({ t: 'shot', id: b.id, x: b.x, z: b.z, tx: t.x, tz: t.z, team: b.team }, { t: 'hit', x: t.x, z: t.z, targetId: t.id });
    this.damage(t, w.damage, b.team, w.disrupt);
  }

  private tickBuilding(b: Building): void {
    if (b.def.weapon && b.done) { this.tickTower(b); return; }
    if (b.research && b.done && (b.research.left -= SIM_DT * b.inter.rate) <= 0) {
      const { kind } = b.research;
      b.research = null; this.grant(b.team, kind);
      this.events.push({ t: 'upgraded', id: b.id, x: b.x, z: b.z, team: b.team, kind });
    }
    const q = b.queue[0];
    if (!q || !b.done) return;
    q.left -= SIM_DT * b.inter.rate;
    if (q.left > 0) return;
    b.queue.shift();
    const c = this.map.starts[b.team === 0 ? 1 : 0];
    const to = b.rally ?? c, a = Math.atan2(to.z - b.z, to.x - b.x), r = b.def.size / 2 + 0.7;
    const u = this.addUnit(b.team, q.kind, b.x + Math.cos(a) * r * 1.15, b.z + Math.sin(a) * r * 1.15);
    u.face = u.pface = Math.atan2(Math.cos(a), Math.sin(a));
    this.stats.trained[b.team]++;
    this.events.push({ t: 'trained', id: u.id, x: u.x, z: u.z, team: b.team });
    if (b.rally) {
      this.orderMove(b.team, [u.id], b.rally.x, b.rally.z, false);
      const site = this.buildingAt(Math.floor(b.rally.x), Math.floor(b.rally.z));
      if (site) this.orderTarget(b.team, [u.id], site.id);
    }
  }

  /** Sahipsiz şantiyelere en yakın boş işçiyi yollar. */
  private autoAssignWorkers(): void {
    const taken = new Set<number>();
    for (const u of this.units) if (u.order.t === 'build') taken.add(u.order.id);
    for (const b of this.buildings) {
      if (b.done || taken.has(b.id)) continue;
      let best: Unit | null = null, bd = Infinity;
      for (const u of this.units) {
        if (u.team !== b.team || u.def.role !== 'worker' || u.order.t !== 'idle' || u.holdUntil > this.time) continue;
        const d = Math.hypot(u.x - b.x, u.z - b.z);
        if (d < bd) { bd = d; best = u; }
      }
      if (best) this.setOrder(best, { t: 'build', id: b.id });
    }
  }

  // ───────────── Birim davranışı ─────────────
  private tickUnit(u: Unit): void {
    u.px = u.x; u.pz = u.z; u.pface = u.face;
    u.moving = false;
    if (u.cd > 0) u.cd -= SIM_DT * u.inter.rate * (u.damped ? 1 - DAMPENING.attackSlow * this.dampK(u) : 1);
    if (u.def.role === 'support') this.tickAid(u);
    if (u.def.gas) this.tickGas(u);
    if (u.def.spells && this.tickCaster(u)) return;
    const o = u.order;
    switch (o.t) {
      case 'idle': this.tickIdle(u); break;
      case 'move': {
        if (o.attack) {
          const t = this.acquire(u, this.sightOf(u));
          if (t) { this.engage(u, t); o.chased = true; break; }
          // Kovalama bitti: eldeki rota düşmana aitti; asıl hedefe yeniden yol bul.
          if (o.chased) { o.chased = false; u.path = []; u.pi = 0; u.repathAt = 0; }
        }
        if (u.repathAt === 0) this.route(u, { x0: o.x, z0: o.z, x1: o.x, z1: o.z }, 0);
        const left = Math.hypot(u.x - o.x, u.z - o.z);
        if (this.walk(u, o.pace) || (u.stuck > 0.6 && left < 1.6)) { this.toIdle(u); break; }
        if (u.stuck <= 3) break;
        // Bina köşesinde ya da kalabalıkta sıkışan birim emri bırakmaz: yolu yeniden bulup sürdürür.
        if (left < FORMATION.giveUp || (o.tries = (o.tries ?? 0) + 1) > FORMATION.maxTries) this.toIdle(u);
        else { u.stuck = 0; u.repathAt = 0; }
        break;
      }
      case 'attack': {
        const t = this.get(o.id);
        if (!t || t.team === u.team || !this.entityVisible(u.team, t)) { this.toIdle(u); break; }
        this.engage(u, t);
        break;
      }
      case 'build': case 'repair': this.tickWork(u, o); break;
      case 'cast': this.tickCast(u, o); break;
    }
  }

  /** Şifacı/Paratoner: en yaralı uygun komşulara sürekli can verir. */
  private tickAid(u: Unit): void {
    const a = SUPPORT.aid[u.kind];
    if (!a) return;
    const ok = (e: Unit): boolean => e !== u && e.team === u.team && e.hp < e.def.hp && (u.kind === 'paratoner' ? e.def.mechanical : true)
      && this.time - e.lastHit >= a.calm && this.time - u.lastHit >= a.calm && Math.hypot(e.x - u.x, e.z - u.z) <= a.radius && (e.aidBy === u.id || e.aidUntil < this.time);
    if ((this.tickCount + u.id) % 6 === 0) u.aid = this.units.filter(ok).sort((p, q) => p.hp / p.def.hp - q.hp / q.def.hp || p.id - q.id).slice(0, a.targets).map((e) => e.id);
    if (!u.aid.length) return;
    u.aid = u.aid.filter((id) => { const e = this.unit(id); return !!e && ok(e); });
    for (const id of u.aid) { const e = this.unit(id)!; e.aidBy = u.id; e.aidUntil = this.time + 0.3; e.hp = Math.min(e.def.hp, e.hp + a.hp * SIM_DT); }
  }

  /** İlk çarpmayı üstüne çekecek hazır Paratoner (hedefe en yakını). */
  rodFor(caster: Team, t: Unit): Unit | null {
    let best: Unit | null = null, bd = SUPPORT.rod.radius;
    for (const u of this.units) {
      if (u.kind !== 'paratoner' || u.team === caster || u.rodAt > this.time) continue;
      const d = Math.hypot(u.x - t.x, u.z - t.z);
      if (d <= bd) { bd = d; best = u; }
    }
    return best;
  }

  // ───────────── Büyü ─────────────
  spellRange(u: Unit, spell: SpellKind, t: { x: number; z: number }): number { return SPELLS[spell].range * (this.highGround(u, t) ? HIGH_GROUND.range : 1); }

  /** Bekleme sürelerini işletir, çatışmada kendiliğinden büyü atar. true: bu tik başka iş yapma. */
  private tickCaster(u: Unit): boolean {
    const dt = SIM_DT / (u.def.faction === 'emanet' && this.field.groundedAt(u.x, u.z) ? 1 + (CASTING.dampedCooldown - 1) * this.dampK(u) : 1) / (u.kind === 'arif' ? 1 - STORM.spellHaste * this.storm.level : 1);
    for (const k of u.def.spells!) u.spells[k] = Math.max(0, u.spells[k] - dt);
    if (u.castUntil > this.time) return true;
    const o = u.order, fight = o.t === 'idle' || o.t === 'attack' || (o.t === 'move' && o.attack);
    if (!fight || (this.tickCount + u.id) % 4 !== 0) return false;
    if (u.def.gas) return !u.manual.firewall && !this.jammed(u) && !this.spellError(u, 'firewall') && this.autoFirewall(u);
    return ((u.spells.chain <= 0 && !u.manual.chain && this.autoChain(u)) || (u.spells.fireball <= 0 && !u.manual.fireball && this.autoFireball(u)));
  }

  private tickCast(u: Unit, o: Extract<Order, { t: 'cast' }>): void {
    const done = (): void => { if (o.then.t === 'idle') this.toIdle(u); else this.setOrder(u, o.then); };
    const t = o.id ? this.get(o.id) : undefined;
    if (t && this.entityVisible(u.team, t)) { o.x = t.x; o.z = t.z; }
    else if (o.spell === 'chain') { done(); return; }
    if (Math.hypot(o.x - u.x, o.z - u.z) > this.spellRange(u, o.spell, o)) {
      if (this.time >= u.repathAt) { this.route(u, { x0: o.x, z0: o.z, x1: o.x, z1: o.z }, SPELLS[o.spell].range - 0.5); u.repathAt = this.time + 0.5; }
      if (this.walk(u)) u.stuck += SIM_DT;
      if (u.stuck > 3) done();
      return;
    }
    if (o.spell === 'flame') {
      // Sürekli atış: hedef ölene ya da gaz bitene dek emirde kalır.
      if (u.cooling || (o.id && !t)) { done(); return; }
      u.path = []; u.pi = 0;
      this.turn(u, o.x, o.z); this.spray(u, o.x, o.z);
      return;
    }
    if (o.spell === 'firewall') { if (this.jammed(u)) return; if (!this.spellError(u, 'firewall')) this.castFirewall(u, o.x, o.z); done(); return; }
    if (o.spell === 'chain') this.castChain(u, t as Unit); else { const p = t?.type === 'unit' ? this.lead(u, t) : o; this.castFireball(u, p.x, p.z); }
    done();
  }

  /** Uçuş süresince hedefin alacağı yolu hesaba katar. */
  private lead(u: Unit, t: Unit): { x: number; z: number } {
    const k = t.moving ? Math.hypot(t.x - u.x, t.z - u.z) / SPELLS.fireball.speed / SIM_DT : 0;
    return { x: t.x + (t.x - t.px) * k, z: t.z + (t.z - t.pz) * k };
  }

  private beginCast(u: Unit, spell: 'fireball' | 'chain' | 'firewall', x: number, z: number): number {
    u.spells[spell] = this.spellCooldown(u.team, spell);
    u.castUntil = this.time + CASTING.recover; u.lastAttack = this.time;
    u.path = []; u.pi = 0; u.repathAt = 0;
    u.face = Math.atan2(x - u.x, z - u.z);
    return this.spellDamage(u.team, spell) * (this.highGround(u, { x, z }) ? HIGH_GROUND.damage : 1);
  }

  private castFireball(u: Unit, x: number, z: number): void {
    const f = SPELLS.fireball, dmg = this.beginCast(u, 'fireball', x, z);
    this.launch(u.team, 'fireball', u, this.map.heightAt(u.x, u.z) + 1.7, { id: 0, x, z }, dmg, 0, f.speed, { splash: f, vsBuilding: f.vsBuilding });
    this.events.push({ t: 'fireball', id: u.id, x: u.x, z: u.z, team: u.team });
  }

  /** Yıldırımın izleyeceği birimler: her adımda en yakın, henüz çarpılmamış görünür düşman. */
  chainTargets(team: Team, first: Unit): Unit[] {
    const out = [first];
    while (out.length <= SPELLS.chain.jumps) {
      const from = out[out.length - 1]!;
      let best: Unit | null = null, bd = SPELLS.chain.jumpRange;
      for (const e of this.units) {
        if (e.team === team || out.includes(e) || !this.isVisible(team, e.x, e.z)) continue;
        const d = Math.hypot(e.x - from.x, e.z - from.z);
        if (d <= bd) { bd = d; best = e; }
      }
      if (!best) break;
      out.push(best);
    }
    return out;
  }

  private castChain(u: Unit, first: Unit): void {
    let dmg = this.beginCast(u, 'chain', first.x, first.z);
    const rod = this.rodFor(u.team, first);
    if (rod) {
      // Paratoner yıldırımı toprağa akıtır: zincir burada biter.
      rod.rodAt = this.time + SUPPORT.rod.recharge;
      this.events.push({ t: 'chain', id: u.id, x: u.x, z: u.z, pts: [rod.x, rod.z], team: u.team }, { t: 'absorb', id: rod.id, x: rod.x, z: rod.z, team: rod.team });
      this.damage(rod, dmg * SUPPORT.rod.damage, u.team, 0);
      return;
    }
    const hit = this.chainTargets(u.team, first);
    this.events.push({ t: 'chain', id: u.id, x: u.x, z: u.z, pts: hit.flatMap((e) => [e.x, e.z]), team: u.team });
    for (const e of hit) {
      this.jam(e, true);
      this.damage(e, dmg, u.team, SPELLS.chain.overload);
      dmg *= SPELLS.chain.falloff;
    }
  }

  // ───────────── Kıvılcım Arabası ─────────────
  private jammed(u: Unit): boolean { return this.time - u.lastMisfire < GAS.jamSeconds; }

  /** Alev kusmadığı her tik depo dolar. */
  private tickGas(u: Unit): void {
    if (this.time - u.flameAt > SIM_DT * 1.5) u.gas = Math.min(GAS.max, u.gas + GAS.regen * (this.field.groundedAt(u.x, u.z) ? GAS.pipeBonus : 1) * SIM_DT);
    if (u.cooling && u.gas >= GAS.restart - 1e-6) u.cooling = false;
  }

  /** Bir tiklik alev: şerit boyunca aralıklı hasar, gaz tüketimi, Dem alanında tekleme. */
  private spray(u: Unit, x: number, z: number): void {
    if (u.cooling || this.jammed(u)) return;
    const f = SPELLS.flame;
    if (u.inter.misfireChance > 0 && (u.jamClock += SIM_DT) >= GAS.misfireEvery) {
      u.jamClock = 0;
      if (this.rng.next() < u.inter.misfireChance) { this.jam(u, true); return; }
    }
    u.flameAt = this.time; u.aimX = x; u.aimZ = z;
    u.gas -= GAS.drain * SIM_DT;
    if (u.gas <= 1e-6) { u.gas = 0; u.cooling = true; this.events.push({ t: 'gasEmpty', id: u.id, x: u.x, z: u.z, team: u.team }); }
    if (u.cd > 0) return;
    u.cd += f.tick;
    const d = Math.hypot(x - u.x, z - u.z) || 1, dx = (x - u.x) / d, dz = (z - u.z) / d;
    const dmg = f.damage * (this.highGround(u, { x, z }) ? HIGH_GROUND.damage : 1);
    for (const e of [...this.units, ...this.buildings]) {
      if (e.team === u.team || this.distTo(u, e) > f.length) continue;
      // Birimin şeride göre konumu: boyuna `along`, enine `off`.
      let hit = false;
      if (e.type === 'unit') {
        const along = (e.x - u.x) * dx + (e.z - u.z) * dz, off = Math.abs((e.x - u.x) * dz - (e.z - u.z) * dx);
        hit = along > 0 && off <= f.widthNear + (f.widthFar - f.widthNear) * Math.min(1, along / f.length) + e.def.radius;
      } else for (let s = 0.5; s <= f.length && !hit; s += 0.5) hit = rectDist(e.rect, u.x + dx * s, u.z + dz * s) <= f.widthNear;
      if (!hit) continue;
      if (e.type === 'unit') e.singedUntil = this.time + f.dampen;
      this.damage(e, dmg * (e.type === 'building' ? f.vsBuilding : 1), u.team, 0, true);
    }
  }

  /** Atış yönüne dik, dar bir alev şeridi: geçidi kapatır. */
  private castFirewall(u: Unit, x: number, z: number): void {
    const f = SPELLS.firewall, d = Math.hypot(x - u.x, z - u.z) || 1, nx = -(z - u.z) / d, nz = (x - u.x) / d, group = this.nextId++;
    this.beginCast(u, 'firewall', x, z);
    u.gas -= f.gas;
    for (let i = 0; i < f.shells; i++) {
      const o = (i - (f.shells - 1) / 2) * f.spacing;
      this.launch(u.team, 'kor', u, this.map.heightAt(u.x, u.z) + 1, { id: 0, x: x + nx * o, z: z + nz * o }, 0, 0, f.speed);
      const p = this.projectiles[this.projectiles.length - 1]!;
      p.group = group; p.t = (-i * f.stagger) / p.dur;
    }
    this.events.push({ t: 'firewall', id: u.id, x: u.x, z: u.z, team: u.team });
  }

  /** Kalabalığa ya da orta mesafedeki hedefe Kor Duvarı; yakındaki tekil hedefler aleve kalır. */
  private autoFirewall(u: Unit): boolean {
    const f = SPELLS.firewall, near = [...this.units, ...this.buildings].filter((e) => e.team !== u.team && this.distTo(u, e) < f.range + 2 && this.entityVisible(u.team, e));
    const close = near.some((e) => e.type === 'unit' && this.distTo(u, e) <= SPELLS.flame.range);
    let at: { x: number; z: number } | null = null, bs = (close ? CASTING.autoMinClose : CASTING.autoMin) - 1e-6;
    for (const e of near) {
      const d = Math.hypot(e.x - u.x, e.z - u.z) || 1;
      if (d > this.spellRange(u, 'firewall', e)) continue;
      const nx = -(e.z - u.z) / d, nz = (e.x - u.x) / d;
      let s = 0;
      for (const q of near) {
        const along = clamp((q.x - e.x) * nx + (q.z - e.z) * nz, -f.spacing, f.spacing);
        if (this.distTo({ x: e.x + nx * along, z: e.z + nz * along }, q) <= f.radius) s += CASTING.autoWeight[q.type === 'unit' ? q.def.role : q.def.role === 'pipe' ? 'pipe' : 'building'];
      }
      if (s > bs) { bs = s; at = e; }
    }
    if (at) this.castFirewall(u, at.x, at.z);
    return !!at;
  }

  private autoChain(u: Unit): boolean {
    let best: Unit | null = null, bs = CASTING.autoMin - 1e-6;
    for (const e of this.units) {
      if (e.team === u.team || !this.isVisible(u.team, e.x, e.z) || Math.hypot(e.x - u.x, e.z - u.z) > this.spellRange(u, 'chain', e)) continue;
      let s = 0;
      for (const q of this.chainTargets(u.team, e)) s += CASTING.autoWeight[q.def.role];
      if (s > bs) { bs = s; best = e; }
    }
    if (best) this.castChain(u, best);
    return !!best;
  }

  private autoFireball(u: Unit): boolean {
    let at: { x: number; z: number } | null = null, bs = CASTING.autoMin - 1e-6;
    const near = [...this.units, ...this.buildings].filter((e) => e.team !== u.team && this.distTo(u, e) < SPELLS.fireball.range + 4 && this.entityVisible(u.team, e));
    for (const e of near) {
      const p = e.type === 'unit' ? this.lead(u, e) : e;
      if (Math.hypot(p.x - u.x, p.z - u.z) > this.spellRange(u, 'fireball', p)) continue;
      let s = 0;
      for (const q of near) if (this.distTo(p, q) <= SPELLS.fireball.radius) s += CASTING.autoWeight[q.type === 'unit' ? q.def.role : q.def.role === 'pipe' ? 'pipe' : 'building'];
      if (s > bs) { bs = s; at = p; }
    }
    if (at) this.castFireball(u, at.x, at.z);
    return !!at;
  }

  private toIdle(u: Unit): void { this.setOrder(u, { t: 'idle' }); u.ax = u.x; u.az = u.z; }

  private tickIdle(u: Unit): void {
    if (u.def.role === 'worker') return;
    const t = this.acquire(u, u.def.range < 2 ? 6 : u.def.role === 'support' ? u.def.range : u.def.range + 1);
    const leash = Math.hypot(u.x - u.ax, u.z - u.az);
    if (t && leash < 7) { this.engage(u, t); return; }
    if (u.def.role === 'support' && !u.aid.length && leash < SUPPORT.seek && this.seekHurt(u)) return;
    if (leash > 1.2) {
      u.targetId = 0;
      if (u.repathAt <= this.time) this.route(u, { x0: u.ax, z0: u.az, x1: u.ax, z1: u.az }, 0);
      if (this.walk(u) || u.stuck > 1) { u.ax = u.x; u.az = u.z; u.path = []; }
    }
  }

  /** Boştaki destek birimi, menzili dışındaki en yakın yaralıya yaklaşır. */
  private seekHurt(u: Unit): boolean {
    const a = SUPPORT.aid[u.kind]!;
    let best: Unit | null = null, bd = SUPPORT.seek;
    for (const e of this.units) {
      if (e === u || e.team !== u.team || e.hp >= e.def.hp || (u.kind === 'paratoner' && !e.def.mechanical) || this.time - e.lastHit < a.calm || e.aidUntil >= this.time) continue;
      const d = Math.hypot(e.x - u.x, e.z - u.z);
      if (d < bd) { bd = d; best = e; }
    }
    if (!best || bd <= a.radius) return false;
    if (u.repathAt <= this.time || u.pi >= u.path.length) this.route(u, { x0: best.x, z0: best.z, x1: best.x, z1: best.z }, a.radius - 1);
    this.walk(u);
    return true;
  }

  /** Görünür en uygun hedef: önce asker, sonra işçi, bina, boru. */
  private acquire(u: Unit, range: number): Entity | null {
    const cur = u.targetId ? this.get(u.targetId) : undefined;
    if (cur && (this.tickCount + u.id) % 10 !== 0 && this.distTo(u, cur) <= range + 1 && this.entityVisible(u.team, cur)) return cur;
    if (!cur && (this.tickCount + u.id) % 4 !== 0) return null;
    let best: Entity | null = null, bs = Infinity;
    for (const e of this.units) {
      if (e.team === u.team) continue;
      const d = this.distTo(u, e);
      if (d > range || !this.isVisible(u.team, e.x, e.z)) continue;
      const s = d + (e.def.role === 'worker' ? 2 : 0) - (e.id === u.targetId ? 1 : 0);
      if (s < bs) { bs = s; best = e; }
    }
    for (const e of this.buildings) {
      if (e.team === u.team) continue;
      const d = this.distTo(u, e);
      if (d > range || !this.entityVisible(u.team, e)) continue;
      const s = d + (e.def.role === 'pipe' ? 9 : 6) - (e.id === u.targetId ? 1 : 0);
      if (s < bs) { bs = s; best = e; }
    }
    u.targetId = best?.id ?? 0;
    return best;
  }

  private engage(u: Unit, t: Entity): void {
    u.targetId = t.id;
    const d = this.distTo(u, t);
    // Gazı biten araç düşmanın içine yürümez; olduğu yerde dolumu bekler.
    if (u.cooling && d < u.def.range + 3) { u.path = []; u.pi = 0; this.turn(u, t.x, t.z); return; }
    if (d > this.rangeOf(u, t) + (u.def.range > 2 ? 0 : 0.1)) {
      if (this.time >= u.repathAt) {
        const rect = t.type === 'building' ? t.rect : { x0: t.x, z0: t.z, x1: t.x, z1: t.z };
        const slack = t.type === 'unit' ? t.def.radius : 0;
        this.route(u, rect, Math.max(0.75, u.def.range + slack - 0.4));
        u.repathAt = this.time + 0.45 + (u.id % 5) * 0.04;
      }
      // Yakın dövüşte son adımı doğrudan at.
      if (u.pi >= u.path.length && d < 2.5) u.path.push(t.x, t.z);
      this.walk(u);
      return;
    }
    u.path = []; u.pi = 0;
    this.turn(u, t.x, t.z);
    if (u.def.gas) { this.spray(u, t.x, t.z); return; }
    if (u.cd > 0) return;
    this.fire(u, t);
  }

  private fire(u: Unit, t: Entity): void {
    u.cd = u.def.cooldown;
    if (u.def.mechanical && u.inter.misfireChance > 0 && this.rng.next() < u.inter.misfireChance) {
      u.lastMisfire = this.time;
      this.stats.misfires++;
      this.events.push({ t: 'misfire', id: u.id, x: u.x, z: u.z, face: u.face, team: u.team });
      return;
    }
    u.lastAttack = this.time;
    const f = u.def.faction, dmg = u.def.damage * (this.highGround(u, t) ? HIGH_GROUND.damage : 1);
    if (u.def.splash && u.def.range > 2) {
      this.launch(u.team, 'shell', u, this.map.heightAt(u.x, u.z) + 1.3, t, dmg, 0, COMBAT.shellSpeed, u.def);
      this.events.push({ t: 'shell', id: u.id, x: u.x, z: u.z, tx: t.x, tz: t.z, team: u.team });
      return;
    }
    if ((u.def.role === 'ranged' || u.def.role === 'special' || u.def.role === 'support') && f === 'emanet') {
      this.launch(u.team, 'orb', u, this.map.heightAt(u.x, u.z) + 1.3, t, dmg, u.def.disrupt, COMBAT.orbSpeed);
      this.events.push({ t: 'orb', id: u.id, x: u.x, z: u.z, team: u.team });
      return;
    }
    if (u.def.range > 2) this.events.push({ t: 'shot', id: u.id, x: u.x, z: u.z, tx: t.x, tz: t.z, team: u.team });
    else this.events.push({ t: 'melee', id: u.id, x: u.x, z: u.z, tx: t.x, tz: t.z, faction: f });
    this.events.push({ t: 'hit', x: t.x, z: t.z, targetId: t.id });
    if (u.def.splash) {
      const { x, z } = t.type === 'unit' ? t : { x: clamp(u.x, t.rect.x0, t.rect.x1), z: clamp(u.z, t.rect.z0, t.rect.z1) };
      this.events.push({ t: 'shock', x, z, radius: u.def.splash.radius });
      this.blast(u.team, x, z, dmg, u.def.splash.radius, u.def.splash.edge, u.def.vsBuilding ?? 1, u.def.disrupt, !!u.def.shock);
      return;
    }
    this.damage(t, dmg, u.team, u.def.disrupt);
  }

  private launch(team: Team, kind: Projectile['kind'], from: { x: number; z: number }, y: number, t: { id: number; x: number; z: number }, damage: number, disrupt: number, speed: number, def?: Pick<UnitDef, 'splash' | 'vsBuilding'>): void {
    this.projectiles.push({
      id: this.nextId++, team, kind, group: 0, speed, x: from.x, y, z: from.z, px: from.x, py: y, pz: from.z, sx: from.x, sy: y, sz: from.z,
      tx: t.x, tz: t.z, t: 0, dur: Math.max(0.45, Math.hypot(t.x - from.x, t.z - from.z) / speed),
      splash: def?.splash?.radius ?? 0, edge: def?.splash?.edge ?? 0, vsBuilding: def?.vsBuilding ?? 1, targetId: t.id, damage, disrupt,
    });
  }

  /** Alan hasarı; merkezden kenara doğru `edge` oranına iner. */
  private blast(team: Team, x: number, z: number, amount: number, radius: number, edge: number, vsBuilding: number, disrupt: number, shock: boolean): void {
    for (const e of [...this.units, ...this.buildings]) {
      if (e.team === team) continue;
      const d = this.distTo({ x, z }, e);
      if (d > radius) continue;
      if (shock && e.type === 'unit') this.jam(e);
      this.damage(e, amount * (1 - (1 - edge) * (d / radius)) * (e.type === 'building' ? vsBuilding : 1), team, disrupt);
    }
  }

  /** Dem Şoku: makineyi anında tekletir. */
  private jam(u: Unit, force = false): void {
    if (!u.def.mechanical || !force && this.time - u.lastMisfire < COMBAT.shockImmunity) return;
    u.lastMisfire = this.time; u.cd = Math.max(u.cd, u.def.cooldown);
    this.stats.misfires++;
    this.events.push({ t: 'misfire', id: u.id, x: u.x, z: u.z, face: u.face, team: u.team });
  }

  private tickProjectiles(): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i]!;
      p.px = p.x; p.py = p.y; p.pz = p.z;
      if (p.kind === 'shell' || p.kind === 'fireball' || p.kind === 'kor') {
        p.t = Math.min(1, p.t + SIM_DT / p.dur);
        if (p.t <= 0) continue;
        const len = Math.hypot(p.tx - p.sx, p.tz - p.sz), ty = this.map.heightAt(p.tx, p.tz) + 0.3;
        p.x = p.sx + (p.tx - p.sx) * p.t; p.z = p.sz + (p.tz - p.sz) * p.t;
        p.y = p.sy + (ty - p.sy) * p.t + 4 * len * (p.kind === 'shell' ? COMBAT.shellArc : SPELLS[p.kind === 'kor' ? 'firewall' : 'fireball'].arc) * p.t * (1 - p.t);
        if (p.t < 1) continue;
        this.projectiles.splice(i, 1);
        if (p.kind === 'kor') {
          this.events.push({ t: 'korLand', x: p.tx, z: p.tz, first: !this.fires.some((q) => q.group === p.group) });
          this.fires.push({ id: p.id, group: p.group, team: p.team, x: p.tx, z: p.tz, until: this.time + SPELLS.firewall.seconds });
          continue;
        }
        this.events.push({ t: p.kind === 'shell' ? 'blast' : 'fireBlast', x: p.tx, z: p.tz, radius: p.splash });
        this.blast(p.team, p.tx, p.tz, p.damage, p.splash, p.edge, p.vsBuilding, 0, false);
        continue;
      }
      const t = this.get(p.targetId);
      if (!t) { this.projectiles.splice(i, 1); continue; }
      const ty = this.map.heightAt(t.x, t.z) + 0.8;
      const dx = t.x - p.x, dy = ty - p.y, dz = t.z - p.z, d = Math.hypot(dx, dy, dz), step = p.speed * SIM_DT;
      if (d <= step + (t.type === 'building' ? t.def.size * 0.35 : 0.2)) {
        this.projectiles.splice(i, 1);
        this.events.push({ t: 'orbHit', x: t.x, z: t.z, targetId: t.id });
        this.damage(t, p.damage, p.team, p.disrupt);
      } else { p.x += (dx / d) * step; p.y += (dy / d) * step; p.z += (dz / d) * step; }
    }
  }

  private tickWork(u: Unit, o: { t: 'build' | 'repair'; id: number }): void {
    const b = this.building(o.id);
    if (!b || (o.t === 'build' ? b.done : b.hp >= b.def.hp)) { this.toIdle(u); this.nextSite(u); return; }
    const d = rectDist(b.rect, u.x, u.z);
    const inside = d === 0 && b.def.role !== 'pipe';
    if (d > E.buildReach || inside || (d > 1.1 && u.path.length > u.pi)) {
      if (u.repathAt === 0) { this.route(u, b.rect, 0.9); u.repathAt = this.time + 1; }
      this.walk(u);
      if (u.pi >= u.path.length && d > E.buildReach && this.time >= u.repathAt) {
        u.repathAt = 0;
        // Ulaşılamayan şantiyede sonsuza dek bekleme.
        if ((u.stuck += 0.5) > 4) { this.toIdle(u); u.holdUntil = this.time + 5; }
      }
      if (d > E.buildReach || inside) return;
    }
    if (!u.moving) this.turn(u, b.x, b.z);
    if (o.t === 'repair') {
      const cost = E.repairMainPerSec * SIM_DT;
      if (this.res[u.team].main < cost) return;
      this.res[u.team].main -= cost;
      b.hp = Math.min(b.def.hp, b.hp + E.repairHpPerSec * SIM_DT);
    } else {
      const k = b.workedAt === this.time ? E.extraBuilderFactor : 1;
      const dp = Math.min((SIM_DT / b.def.time) * k, 1 - b.progress);
      b.progress += dp;
      b.hp = Math.min(b.def.hp, b.hp + b.def.hp * 0.88 * dp);
      b.workedAt = this.time;
      if (b.progress >= 1 - 1e-6) {
        b.progress = 1; b.done = true; this.netDirty = true;
        // Kayan nokta artığı, yeni biten binayı sonsuza dek "hasarlı" gösterirdi.
        if (b.def.hp - b.hp < 0.01) b.hp = b.def.hp;
        this.events.push({ t: 'built', id: b.id, x: b.x, z: b.z, team: b.team, kind: b.kind });
      }
    }
    if ((this.tickCount + u.id) % 11 === 0) {
      u.lastAttack = this.time;
      this.events.push({ t: 'buildTick', x: b.x, z: b.z, team: b.team, faction: u.def.faction });
    }
  }

  /** İş bitince en yakın sahipsiz şantiyeye geç — boru zinciri akıcı ilerlesin. */
  private nextSite(u: Unit): void {
    let best: Building | null = null, bd = Infinity;
    for (const b of this.buildings) {
      if (b.team !== u.team || b.done || this.units.some((w) => w.order.t === 'build' && w.order.id === b.id)) continue;
      const d = Math.hypot(b.x - u.x, b.z - u.z);
      if (d < bd) { bd = d; best = b; }
    }
    if (best) this.setOrder(u, { t: 'build', id: best.id });
  }

  // ───────────── Hareket ─────────────
  private route(u: Unit, goal: Rect, reach: number): void {
    u.path = this.path.find(u.x, u.z, goal, reach);
    u.pi = 0;
    u.repathAt = this.time + 2;
  }

  private turn(u: Unit, x: number, z: number): void {
    const want = Math.atan2(x - u.x, z - u.z);
    let d = want - u.face;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    u.face += clamp(d, -0.55, 0.55);
  }

  /** Yol bittiyse true. */
  private walk(u: Unit, pace = Infinity): boolean {
    if (u.pi >= u.path.length) return true;
    const slow = u.disruptedUntil > this.time && u.def.mechanical ? 1 - INTERFERENCE.moveSlowOnHit : 1;
    const leak = u.slowUntil > this.time ? 1 - RUPTURE.moveSlow : 1;
    let step = Math.min(u.def.speed, pace) * Math.min(slow, leak) * SIM_DT;
    const ox = u.x, oz = u.z;
    while (step > 0 && u.pi < u.path.length) {
      const tx = u.path[u.pi]!, tz = u.path[u.pi + 1]!, dx = tx - u.x, dz = tz - u.z, d = Math.hypot(dx, dz);
      if (d <= step) { if (!this.tryMove(u, tx, tz)) break; step -= d; u.pi += 2; continue; }
      if (!this.tryMove(u, u.x + (dx / d) * step, u.z + (dz / d) * step)) u.stuck += 0.1;
      this.turn(u, tx, tz);
      break;
    }
    const want = u.def.speed * SIM_DT, moved = Math.hypot(u.x - ox, u.z - oz);
    u.moving = moved > want * 0.2;
    // Ayrışma itmesiyle birlikte gerçek ilerleme: son hedef uzaklığı separate() içinde ölçülür.
    return u.pi >= u.path.length;
  }

  private tryMove(u: Unit, x: number, z: number): boolean {
    if (this.path.isFree(x, z) || !this.path.isFree(u.x, u.z)) { u.x = x; u.z = z; return true; }
    if (this.path.isFree(x, u.z)) { u.x = x; return true; }
    if (this.path.isFree(u.x, z)) { u.z = z; return true; }
    return false;
  }

  private separate(): void {
    const us = this.units;
    for (let i = 0; i < us.length; i++) {
      const a = us[i]!;
      for (let j = i + 1; j < us.length; j++) {
        const b = us[j]!, hard = a.def.radius + b.def.radius, r = hard + (a.team === b.team ? FORMATION.softMargin : 0);
        let dx = b.x - a.x, dz = b.z - a.z;
        if (Math.abs(dx) >= r || Math.abs(dz) >= r) continue;
        let d = Math.hypot(dx, dz);
        if (d >= r) continue;
        if (d < 1e-3) { const q = (a.id * 2.399) % 6.283; dx = Math.cos(q) * 0.01; dz = Math.sin(q) * 0.01; d = 0.01; }
        // Temas serttir; dost birimler arasındaki pay yalnızca hafifçe iter.
        const push = ((d < hard ? (hard - d) * 0.35 : 0) + (r > hard ? (r - Math.max(d, hard)) * FORMATION.softPush : 0)) / d;
        // Duran birim yürüyene daha çok yol verir; savaşan yerinden az oynar.
        const wa = a.moving ? 0.5 : a.def.range < 2 ? 0.25 : 0.5, wb = b.moving ? 0.5 : b.def.range < 2 ? 0.25 : 0.5;
        this.nudge(a, -dx * push * wa * 2, -dz * push * wa * 2);
        this.nudge(b, dx * push * wb * 2, dz * push * wb * 2);
      }
    }
    for (const u of us) {
      if (!this.path.isFree(u.x, u.z)) {
        // Üstüne bina kurulan birim en yakın boşluğa kayar.
        const p = this.path.nearestFree(u.x, u.z);
        if (p) { const d = Math.hypot(p.x - u.x, p.z - u.z) || 1, s = Math.min(d, 0.15); u.x += ((p.x - u.x) / d) * s; u.z += ((p.z - u.z) / d) * s; }
      }
      if (u.pi < u.path.length) {
        const net = Math.hypot(u.x - u.px, u.z - u.pz);
        if (net < u.def.speed * SIM_DT * 0.3) {
          u.stuck += SIM_DT;
          if (u.stuck > 0.8 && u.order.t === 'move' && (this.tickCount + u.id) % 20 === 0) u.repathAt = 0;
        } else u.stuck = Math.max(0, u.stuck - SIM_DT * 2);
      }
    }
  }

  private nudge(u: Unit, dx: number, dz: number): void {
    if (this.path.isFree(u.x + dx, u.z + dz)) { u.x += dx; u.z += dz; }
  }

  /** Determinizm testi için durum özeti. */
  hash(): number {
    let h = 2166136261;
    const mix = (v: number): void => { h = Math.imul(h ^ Math.round(v * 1000), 16777619) >>> 0; };
    for (const u of this.units) { mix(u.id); mix(u.x); mix(u.z); mix(u.hp); }
    for (const b of this.buildings) { mix(b.id); mix(b.hp); mix(b.progress); }
    for (const r of this.res) { mix(r.main); mix(r.dem); }
    return h;
  }
}
