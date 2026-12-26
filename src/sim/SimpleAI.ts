import { AI, AI_LEVELS, BUILDINGS, CENTER, FACTIONS, UNITS, UPGRADES, type AiConfig, type BuildingRole, type Difficulty, type UnitRole, type UpgradeKind } from '../config/balance.ts';
import { MAP_SIZE, type DemNode } from './MapGen.ts';
import type { Building, SimWorld, Team, Unit } from './SimWorld.ts';

/** Yükseltme öncelikleri: sıra, yüzlerce AI maçında ölçülen dengeye göre. */
export const RESEARCH: Record<'mizan' | 'emanet', UpgradeKind[]> = { mizan: ['zirh', 'yalitim', 'basinc'], emanet: ['rezonans', 'muhur', 'kalkan'] };

/** Rol tabanlı basit rakip: iki tarafı da oynayabilir, oyuncuyla aynı kuralları ve maliyetleri kullanır. */
export class SimpleAI {
  private sim: SimWorld;
  private team: Team;
  private wave = 0;
  private nextWave: number;
  private attackers = new Set<number>();
  /** Orta meydan bekçileri. */
  private holders = new Set<number>();
  private built = 0;
  /** Hat sabotajcıları. */
  private raiders = new Set<number>();
  private nextRaid: number;
  /** Sıradaki yükseltmenin en erken zamanı. */
  private nextTech = 0;
  readonly level: Difficulty;
  readonly cfg: AiConfig;

  constructor(sim: SimWorld, team: Team, level: Difficulty = 'usta') {
    this.sim = sim; this.team = team; this.level = level;
    this.cfg = { ...AI, ...AI_LEVELS[level].cfg };
    this.nextWave = this.cfg.graceSeconds; this.nextRaid = this.cfg.sabotageAt;
  }

  tick(): void {
    const { sim, team } = this;
    if (sim.tickCount % this.cfg.thinkEvery !== 0) return;
    const base = sim.base(team);
    if (!base) return;
    this.economy(base);
    this.technology();
    this.production(base);
    this.army(base);
  }

  private mine(role: BuildingRole): Building[] {
    return this.sim.buildings.filter((b) => b.team === this.team && b.def.role === role);
  }
  private kind(role: BuildingRole) { return FACTIONS[this.sim.factions[this.team]].buildings[role]; }

  private economy(base: Building): void {
    const { sim, team } = this;
    // Aynı anda tek büyük proje; hat parçaları art arda.
    const sites = sim.buildings.filter((b) => b.team === team && !b.done);
    if (sites.some((b) => b.def.role !== 'pipe')) return;
    const ext = this.mine('extractor'), bar = this.mine('barracks');

    // Bağlı olmayan çıkarıcıya hat çek (kırılırsa da onarır).
    const loose = ext.find((e) => e.done && !e.linked);
    if (loose) {
      if (sites.length) return;
      const baseRing = new Set(sim.ringCells(base));
      const net = (x: number, z: number): boolean => baseRing.has(z * MAP_SIZE + x);
      const route = sim.pipeRoute(team, sim.ringCells(loose), net);
      const missing = route?.filter((c) => !sim.buildingAt(c.cx, c.cz)) ?? [];
      const cost = BUILDINGS[this.kind('pipe')].cost;
      if (missing.length && sim.canAfford(team, cost, missing.length)) {
        for (const c of missing) sim.place(team, this.kind('pipe'), c.cx, c.cz);
        return;
      }
      if (missing.length && !bar.length) return; // Önce hattın parasını biriktir.
    }
    if (sites.length) return;

    const wantExt = sim.time > this.cfg.thirdNodeAt ? 3 : sim.time > this.cfg.secondNodeAt ? 2 : 1;
    if (ext.length < wantExt) {
      const n = this.freeNode(base);
      if (n) {
        // Dört hücresi de keşfedilmiş olmalı; tek hücre görünüyorsa keşif sürer.
        if ([0, 1, MAP_SIZE, MAP_SIZE + 1].every((o) => sim.explored[team][n.cz * MAP_SIZE + n.cx + o])) sim.place(team, this.kind('extractor'), n.cx, n.cz);
        else this.scout(n);
      }
      if (!ext.length) return;
    }
    const wantBar = sim.time > this.cfg.expandAt ? Math.min(this.cfg.maxBarracks, 1 + Math.floor(sim.res[team].main / this.cfg.barracksPerMain)) : 1;
    if (bar.length < wantBar && sim.canAfford(team, BUILDINGS[this.kind('barracks')].cost)) { this.placeNear(base, 'barracks'); return; }
    if (bar.length && this.techDue() && !this.mine('tech').length && sim.canAfford(team, BUILDINGS[this.kind('tech')].cost)) { this.placeNear(base, 'tech'); return; }
    const towers = this.mine('tower').length;
    if (bar.length && sim.time > (this.cfg.towersAt[towers] ?? Infinity) && sim.canAfford(team, BUILDINGS[this.kind('tower')].cost)) this.placeTower(base);
  }

  private techDue(): boolean { return this.sim.time > this.cfg.techAt; }
  /** Teknoloji için ayrılacak ana kaynak: önce bina, sonra sıradaki yükseltme. */
  private techCost(): number {
    if (!this.techDue()) return 0;
    const tech = this.mine('tech')[0], up = this.nextUpgrade();
    if (!tech) return BUILDINGS[this.kind('tech')].cost.main;
    return tech.done && !tech.research && up && this.sim.time > this.nextTech ? UPGRADES[up].cost.main : 0;
  }
  private nextUpgrade(): UpgradeKind | undefined {
    const { sim, team } = this;
    return sim.upgrades[team].size >= this.cfg.upgrades ? undefined : RESEARCH[sim.factions[team]].find((u) => !sim.has(team, u));
  }
  private technology(): void {
    const { sim, team } = this, tech = this.mine('tech').find((b) => b.done), up = this.nextUpgrade();
    if (!tech || !up || sim.time < this.nextTech) return;
    if (!sim.research(team, tech.id, up)) this.nextTech = sim.time + UPGRADES[up].time + this.cfg.upgradeEvery;
  }

  /** Kule: hatta bitişik, düşmana en yakın yer (Mizan'da +%25 atış, Emanet'te hattı koruyan alan). */
  private placeTower(base: Building): void {
    const { sim, team } = this, kind = this.kind('tower'), foe = sim.map.starts[team === 0 ? 1 : 0];
    let best: { cx: number; cz: number } | null = null, bs = Infinity;
    for (const p of this.mine('pipe')) for (const [dx, dz] of [[1, 0], [1, -1], [-2, 0], [-2, -1], [0, 1], [-1, 1], [0, -2], [-1, -2]] as const) {
      const cx = p.cx + dx, cz = p.cz + dz;
      if (!p.linked || sim.placeError(team, kind, cx, cz)) continue;
      let s = Math.hypot(cx - foe.x, cz - foe.z);
      // Kuleler birbirine yığılmasın.
      for (const t of this.mine('tower')) s += Math.max(0, 6 - Math.hypot(t.cx - cx, t.cz - cz)) * 3;
      if (s < bs) { bs = s; best = { cx, cz }; }
    }
    if (best) sim.place(team, kind, best.cx, best.cz); else if (!this.mine('pipe').length) this.placeNear(base, 'tower');
  }

  private freeNode(base: Building): DemNode | null {
    let best: DemNode | null = null, bd = 34;
    for (const n of this.sim.map.nodes) {
      if (this.sim.buildingAt(n.cx, n.cz)) continue;
      const d = Math.hypot(n.x - base.x, n.z - base.z);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }
  private scout(n: DemNode): void {
    const u = this.sim.units.find((q) => q.team === this.team && q.def.role === 'ranged' && q.order.t === 'idle');
    if (u) this.sim.orderMove(this.team, [u.id], n.x + 2, n.z);
  }

  /** Üssün düşmana bakan yüzünde, çevresinde yürüme payı kalan bir yer. */
  private placeNear(base: Building, role: BuildingRole): void {
    const { sim, team } = this, kind = this.kind(role), n = BUILDINGS[kind].size;
    const foe = sim.map.starts[team === 0 ? 1 : 0], face = Math.atan2(foe.z - base.z, foe.x - base.x);
    for (let r = 6; r < 12; r += 0.75) for (let i = 0; i < 16; i++) {
      const a = face + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.32 + this.built * 0.7;
      const cx = Math.round(base.x + Math.cos(a) * r - n / 2), cz = Math.round(base.z + Math.sin(a) * r - n / 2);
      if (sim.placeError(team, kind, cx, cz)) continue;
      let clear = true;
      for (let z = cz - 1; z <= cz + n && clear; z++) for (let x = cx - 1; x <= cx + n; x++)
        if (sim.buildingAt(x, z) || !sim.path.isFree(x + 0.5, z + 0.5)) { clear = false; break; }
      if (clear && sim.place(team, kind, cx, cz).ok) { this.built++; return; }
    }
  }

  private count(role: UnitRole): number {
    const kind = FACTIONS[this.sim.factions[this.team]].units[role];
    let n = this.sim.units.filter((u) => u.team === this.team && u.kind === kind).length;
    for (const b of this.sim.buildings) if (b.team === this.team) n += b.queue.filter((q) => q.kind === kind).length;
    return n;
  }

  private production(base: Building): void {
    const { sim, team } = this;
    if (this.count('worker') < this.cfg.workers && base.queue.length === 0 && this.mine('extractor').length > 0) sim.train(team, base.id, 'worker');
    const ranged = this.count('ranged'), tank = this.count('tank'), siege = this.count('siege'), special = this.count('special'), support = this.count('support'), army = ranged + tank + siege + special + support;
    // Zamanla açılan ordu tavanı: erken baskı dengeli kalsın.
    const cap = Math.min(this.cfg.armyCap, 4 + Math.floor(sim.time / this.cfg.armyPace));
    if (army >= cap) return;
    // Ordu yeterince büyükse sıradaki teknoloji için pay biriktir.
    const save = army >= this.cfg.techArmy ? this.techCost() : 0, tech = this.mine('tech').find((b) => b.done && !b.queue.length);
    if (tech && support < Math.min(this.cfg.maxSupport, Math.floor(army / this.cfg.supportPer)) && sim.res[team].main >= UNITS[FACTIONS[sim.factions[team]].units.support].cost.main + save) { sim.train(team, tech.id, 'support'); return; }
    // Kaynak yettiğinde araya sıkıştırılır; Dem birikmesini bekleyip orduyu aç bırakmaz.
    const wantSpecial = army >= this.cfg.specialMinArmy && special < this.cfg.specialAt.filter((t) => sim.time > t).length && sim.canAfford(team, UNITS[FACTIONS[sim.factions[team]].units.special].cost);
    const role: UnitRole = wantSpecial ? 'special' : sim.time > this.cfg.siegeAt && siege < army * this.cfg.siegePerArmy ? 'siege' : tank * 2 < ranged ? 'tank' : 'ranged';
    const cost = UNITS[FACTIONS[sim.factions[team]].units[role]].cost;
    // Bağlanmamış çıkarıcı varken hat için pay ayır.
    const reserve = this.mine('extractor').some((e) => !e.linked) ? 60 : save;
    for (const b of this.mine('barracks')) if (b.done && b.queue.length < 1 && sim.res[team].main >= cost.main + reserve) { sim.train(team, b.id, role); break; }
  }

  private army(base: Building): void {
    const { sim, team } = this;
    const mil = sim.units.filter((u) => u.team === team && u.def.role !== 'worker');
    const threat = this.findThreat();
    if (threat) {
      const def = mil.filter((u) => !this.attackers.has(u.id) && !this.raiders.has(u.id) && u.order.t !== 'attack' && !(u.order.t === 'move' && u.order.attack && Math.hypot(u.order.x - threat.x, u.order.z - threat.z) < 5) && !u.targetId);
      if (def.length) sim.orderMove(team, def.map((u) => u.id), threat.x, threat.z, true);
    }
    for (const id of [...this.attackers]) {
      const u = sim.unit(id);
      if (!u) { this.attackers.delete(id); continue; }
      if (u.order.t === 'idle' && !u.targetId) {
        const g = ((u.kind === 'arif' || u.def.role === 'support') && this.escort(u)) || this.target(u);
        if (g) sim.orderMove(team, [id], g.x, g.z, true);
      }
    }
    if (this.cfg.sabotageSize) this.sabotage(mil);
    if (sim.time > this.cfg.centerAt && !threat) this.holdCenter(mil);
    if (sim.time < this.nextWave) return;
    const size = Math.min(this.cfg.maxWave, this.cfg.firstWaveSize + this.wave * this.cfg.waveGrowth);
    const allIn = sim.time > this.cfg.allInAt;
    const ready = mil.filter((u) => !this.attackers.has(u.id) && !this.raiders.has(u.id) && (allIn || !this.holders.has(u.id)));
    if (ready.length < (allIn ? this.cfg.allInSize : size) || (threat && !allIn)) return;
    if (allIn) this.holders.clear();
    const go = allIn ? ready : ready.slice(0, size + 1);
    const g = this.target(base);
    if (!g) return;
    for (const u of go) this.attackers.add(u.id);
    sim.orderMove(team, go.map((u) => u.id), g.x, g.z, true);
    this.wave++;
    this.nextWave = sim.time + this.cfg.waveInterval;
  }

  /** Küçük bir grup, savaşa girmeden düşman hattının en korunmasız parçasına sızar ve onu kırar. */
  private sabotage(mil: Unit[]): void {
    const { sim, team } = this;
    for (const id of [...this.raiders]) if (!sim.unit(id)) this.raiders.delete(id);
    if (sim.time >= this.nextRaid && !this.raiders.size) {
      const free = mil.filter((u) => !this.attackers.has(u.id) && !this.holders.has(u.id) && u.def.role !== 'siege' && u.def.role !== 'special' && u.def.role !== 'support');
      if (free.length >= this.cfg.sabotageSize && this.weakPipe()) {
        for (const u of free.sort((a, b) => b.def.speed - a.def.speed || a.id - b.id).slice(0, this.cfg.sabotageSize)) this.raiders.add(u.id);
        this.nextRaid = sim.time + this.cfg.sabotageEvery;
      }
    }
    if (!this.raiders.size) return;
    const goal = this.weakPipe();
    for (const id of [...this.raiders]) {
      const u = sim.unit(id)!;
      if (!goal) { this.raiders.delete(id); this.attackers.add(id); continue; }
      if (u.order.t === 'attack' && sim.building(u.order.id)?.def.role === 'pipe') continue;
      let near: Building | null = null, bd = u.def.range + 5;
      for (const b of sim.buildings) {
        if (b.team === team || b.def.role !== 'pipe' || !sim.entityVisible(team, b)) continue;
        const d = Math.hypot(b.x - u.x, b.z - u.z);
        if (d < bd) { bd = d; near = b; }
      }
      if (near) sim.orderTarget(team, [id], near.id);
      else if (u.order.t !== 'move' || Math.hypot(u.order.x - goal.x, u.order.z - goal.z) > 4) sim.orderMove(team, [id], goal.x, goal.z);
    }
  }

  /** Düşman üssünden ve kulelerinden en uzak, bağlı hat parçası. */
  private weakPipe(): Building | null {
    const { sim, team } = this, foes = sim.buildings.filter((b) => b.team !== team && (b.def.role === 'base' || b.def.weapon));
    let best: Building | null = null, bs = -1;
    for (const b of sim.buildings) {
      if (b.team === team || b.def.role !== 'pipe' || !b.done) continue;
      let s = Infinity;
      for (const f of foes) s = Math.min(s, Math.hypot(f.x - b.x, f.z - b.z));
      if (s > bs) { bs = s; best = b; }
    }
    return best;
  }

  /** Büyücü tek başına ilerlemez: en yakın tank/kuşatma biriminin arkasına geçer. */
  private escort(u: Unit): { x: number; z: number } | null {
    let front: Unit | null = null, bd = Infinity;
    for (const id of this.attackers) {
      const q = this.sim.unit(id);
      if (!q || (q.def.role !== 'tank' && q.def.role !== 'siege')) continue;
      const d = Math.hypot(q.x - u.x, q.z - u.z);
      if (d < bd) { bd = d; front = q; }
    }
    const g = front && this.target(front);
    if (!front || !g) return null;
    const d = Math.hypot(g.x - front.x, g.z - front.z) || 1;
    return { x: front.x - ((g.x - front.x) / d) * this.cfg.casterBehind, z: front.z - ((g.z - front.z) / d) * this.cfg.casterBehind };
  }

  /** Düğüm bizde değilse küçük bir müfreze yollar; eksildikçe tamamlar. */
  private holdCenter(mil: Unit[]): void {
    const { sim, team } = this;
    for (const id of [...this.holders]) if (!sim.unit(id)) this.holders.delete(id);
    const want = sim.center.owner === team ? 2 : this.cfg.centerSquad + Math.floor(sim.time / this.cfg.centerSquadPace);
    const free = mil.filter((u) => !this.attackers.has(u.id) && !this.raiders.has(u.id) && !this.holders.has(u.id) && u.def.role !== 'siege' && u.def.role !== 'special' && u.def.role !== 'support');
    if (this.holders.size < want && free.length + this.holders.size >= want) for (const u of free.slice(0, want - this.holders.size)) this.holders.add(u.id);
    const far = [...this.holders].filter((id) => { const u = sim.unit(id)!; return u.order.t === 'idle' && !u.targetId && Math.hypot(u.x - CENTER.x, u.z - CENTER.z) > CENTER.radius - 0.3; });
    if (far.length) sim.orderMove(team, far, CENTER.x + (team === 0 ? -2 : 2), CENTER.z + (team === 0 ? 2 : -2), true);
  }

  private findThreat(): Unit | null {
    const { sim, team } = this;
    let best: Unit | null = null, bd: number = this.cfg.defendRadius;
    for (const e of sim.units) {
      if (e.team === team || !sim.isVisible(team, e.x, e.z)) continue;
      for (const b of sim.buildings) {
        if (b.team !== team) continue;
        const d = Math.hypot(b.x - e.x, b.z - e.z) + (b.def.role === 'base' ? 0 : 5);
        if (d < bd) { bd = d; best = e; }
      }
    }
    return best;
  }

  /** Dalga hedefi: en yakın önemli düşman binası (hat parçaları değil). */
  private target(from: { x: number; z: number }): { x: number; z: number } | null {
    let best: Building | null = null, bd = Infinity;
    for (const b of this.sim.buildings) {
      if (b.team === this.team || b.def.role === 'pipe') continue;
      const d = Math.hypot(b.x - from.x, b.z - from.z);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }
}
