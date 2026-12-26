import { AudioEngine } from './audio/AudioEngine.ts';
import { ALERT, BREAK, BUILDINGS, CENTER, FACTIONS, SIM_DT, SPELLS, UNITS, UPGRADES, type BuildingKind, type BuildingRole, type Cost, type Faction, type SpellKind, type UnitKind, type UnitRole } from './config/balance.ts';
import { SceneManager, type ViewState } from './render/SceneManager.ts';
import { MAP_SIZE } from './sim/MapGen.ts';
import { SimWorld, type Building, type Entity, type SimEvent, type Team, type Unit } from './sim/SimWorld.ts';
import { pickBest } from './ui/pick.ts';
import { Hud, SLOT, type Command } from './ui/Hud.ts';
import { Input } from './ui/Input.ts';
import { Minimap } from './ui/Minimap.ts';
import { loadPrefs, savePrefs, type Prefs } from './ui/prefs.ts';
import type { MatchSetup } from './ui/setup.ts';

type Mode = { t: 'normal' } | { t: 'attack' } | { t: 'cast'; spell: SpellKind } | { t: 'place'; kind: BuildingKind };
/** Karma seçimde alt grup sırası: önce büyülü birimler, en son işçi. */
const SUB_ORDER: UnitRole[] = ['special', 'support', 'siege', 'tank', 'ranged', 'worker'];
interface Cell { cx: number; cz: number }

/** Simülasyon, sahne, ses ve arayüzü birbirine bağlar; tüm oyuncu komutları buradan geçer. */
export class Game {
  readonly team: Team = 0;
  readonly sim: SimWorld;
  readonly scene: SceneManager;
  readonly audio = new AudioEngine();
  readonly hud: Hud;
  readonly input: Input;
  readonly selection = new Set<number>();
  readonly groups: number[][] = [[], [], []];
  mode: Mode = { t: 'normal' };
  paused = false; menu = false; edgeScroll = true;
  /** Oyun hızı ayarlarda saklanır: yeni maç ya da yardım penceresi onu 1× yapmaz. */
  get speed(): number { return this.prefs.speed; }
  setSpeed(v: number): void { this.applyPrefs({ speed: v }); this.paused = false; }
  readonly prefs: Prefs = loadPrefs();
  readonly setup: MatchSetup;
  /** Son saldırı noktası (H / minimap uyarısı). */
  lastAttack: { x: number; z: number; t: number } | null = null;
  /** Düşmanın kırdığı hat parçaları (en yenisi sonda). */
  readonly breaks: { cx: number; cz: number; x: number; z: number; t: number }[] = [];
  private sub: UnitKind | null = null;
  /** Kare istatistikleri (doğrulama için). */
  readonly perf = { frames: 0, cpu: 0, sim: 0 };
  private mini: Minimap;
  private acc = 0; private last = 0; private hudT = 0;
  /** Hat zinciri: son döşenen/başlanan hücre. */
  private anchor: Cell | null = null;
  private dragging = false;
  private plan: ViewState['place'] = null;

  constructor(canvas: HTMLCanvasElement, setup: MatchSetup, quality: number | null) {
    this.setup = setup;
    this.sim = new SimWorld({ seed: setup.seed, map: setup.map, difficulty: setup.ai, playerFaction: setup.side, ai: [1] });
    this.scene = new SceneManager(canvas, this.sim, this.team, quality);
    const icons = this.scene.icons([...Object.keys(UNITS), ...Object.keys(BUILDINGS)] as (keyof typeof UNITS | BuildingKind)[]);
    this.hud = new Hud(this, icons);
    this.input = new Input(canvas, this);
    this.mini = new Minimap(document.getElementById('minimap') as HTMLCanvasElement, this);
    window.addEventListener('resize', () => this.scene.resize());
    this.applyPrefs();
  }

  get faction(): Faction { return this.sim.factions[this.team]; }
  applyPrefs(change: Partial<Prefs> = {}): void {
    const p = Object.assign(this.prefs, change);
    this.audio.setVolume(p.volume, p.muted); this.scene.shakeOn = p.shake;
    savePrefs(p); this.hud.prefs(p);
  }
  start(): void { this.last = performance.now(); requestAnimationFrame(this.frame); }

  // ───────────── Döngü ─────────────
  private frame = (t: number): void => {
    requestAnimationFrame(this.frame);
    const c0 = performance.now(), dt = Math.min(0.1, Math.max(0, (t - this.last) / 1000));
    this.last = t;
    const run = !this.paused && !this.menu && this.sim.winner === null;
    if (run) {
      this.acc += dt * this.speed;
      while (this.acc >= SIM_DT) { this.sim.tick(); this.acc -= SIM_DT; }
      for (const b of this.breaks) b.t += dt;
    }
    this.perf.sim += performance.now() - c0;
    // Duraklatmada verilen emirlerin olayları da (yerleştirme tozu vb.) işlensin.
    for (const e of this.sim.events) this.onEvent(e);
    this.sim.events.length = 0;
    for (const id of this.selection) if (!this.sim.get(id)) this.selection.delete(id);
    this.input.update(dt);
    this.updatePlan();
    const sel = this.selection.size === 1 ? this.sim.building([...this.selection][0]!) : undefined;
    this.scene.entities.setFlag(sel && sel.team === this.team ? sel : null);
    this.scene.render(this.acc / SIM_DT, dt, run ? dt : 0, {
      selection: this.selection, hover: this.menu ? 0 : this.hover, active: this.subgroups().length > 1 ? this.activeKind() : null, paused: this.paused, showBars: this.paused, place: this.plan, cast: this.castView(), breaks: this.breaks,
    });
    this.audio.listen(this.scene.target.x, this.scene.target.z, this.scene.zoom * 1.3);
    this.flameSound(run);
    this.audio.storm(run ? this.sim.storm.level : 0);
    this.hudT -= dt;
    if (this.hudT <= 0) {
      this.hudT = 0.1;
      this.hud.update(0.1); this.mini.draw(0.1);
      this.hover = this.scene.pickEntity(this.input.mx, this.input.my)?.id ?? 0;
      const v = this.scene.renderer.domElement;
      v.classList.toggle('place', this.mode.t === 'place'); v.classList.toggle('attack', this.mode.t === 'attack' || this.mode.t === 'cast');
    }
    this.perf.frames++; this.perf.cpu += performance.now() - c0;
  };
  private hover = 0;

  /** Sürekli alev sesi: görünen en yakın alevli araca göre tek kanal. */
  private flameSound(run: boolean): void {
    const s = this.sim, t = this.scene.target;
    let best: Unit | null = null, bd = Infinity;
    if (run) for (const u of s.units) if (u.def.gas && s.time - u.flameAt < 0.12 && s.isVisible(this.team, u.x, u.z)) { const d = Math.hypot(u.x - t.x, u.z - t.z); if (d < bd) { bd = d; best = u; } }
    this.audio.flame(best);
  }

  /** Yaşanan ilk olayı ipucuna bağlar. */
  private hints(e: SimEvent): void {
    const s = this.sim, mz = this.faction === 'mizan';
    if (e.t === 'misfire' && (e.team === this.team) === mz && s.isVisible(this.team, e.x, e.z)) this.hud.hint('tekleme');
    if (e.t === 'rupture' && e.team === this.team) this.hud.hint('hat');
    if (e.t === 'stormStart') this.hud.hint('firtina');
    if ((e.t === 'shot' || e.t === 'orb' || e.t === 'shell') && e.team === this.team) { const u = s.unit(e.id), t = u && s.get(u.targetId); if (u && t && s.highGround(u, t)) this.hud.hint('yuksek'); }
  }

  private onEvent(e: SimEvent): void {
    this.scene.handle(e); this.hints(e);
    const a = this.audio, sees = (x: number, z: number): boolean => this.sim.isVisible(this.team, x, z);
    switch (e.t) {
      case 'shot': if (sees(e.x, e.z)) a.play('rifle', e.x, e.z); break;
      case 'orb': if (sees(e.x, e.z)) a.play('chime', e.x, e.z); break;
      case 'melee': if (sees(e.x, e.z)) a.melee(e.faction, e.x, e.z); break;
      case 'misfire': if (sees(e.x, e.z)) a.play('misfire', e.x, e.z); break;
      case 'buildTick': if (sees(e.x, e.z)) a.play('build', e.x, e.z); break;
      case 'shell': if (sees(e.x, e.z)) a.play('cannon', e.x, e.z); break;
      case 'fireball': if (sees(e.x, e.z)) a.play('fire', e.x, e.z); break;
      case 'fireBlast': if (sees(e.x, e.z)) a.play('fireBoom', e.x, e.z); break;
      case 'chain': if (sees(e.pts[0]!, e.pts[1]!)) a.play('zap', e.pts[0], e.pts[1]); break;
      case 'firewall': if (sees(e.x, e.z)) a.play('kor', e.x, e.z); break;
      case 'korLand': if (e.first && sees(e.x, e.z)) a.play('crackle', e.x, e.z); break;
      case 'gasEmpty': if (sees(e.x, e.z)) a.play('hiss', e.x, e.z); break;
      case 'blast': if (sees(e.x, e.z)) a.play('boom', e.x, e.z); break;
      case 'shock': if (sees(e.x, e.z)) a.play('shock', e.x, e.z); break;
      case 'absorb': if (sees(e.x, e.z)) a.play('clang', e.x, e.z); break;
      case 'upgraded': if (e.team === this.team) { a.play('capture'); this.hud.toast(`${UPGRADES[e.kind].name} tamamlandı`); } break;
      case 'rupture':
        if (e.team === this.team) { this.breaks.push({ cx: Math.floor(e.x), cz: Math.floor(e.z), x: e.x, z: e.z, t: 0 }); this.hud.broken(true); }
        if (sees(e.x, e.z)) a.play('burst', e.x, e.z); break;
      case 'captured':
        if (e.team === this.team) { a.play('capture'); this.hud.toast(`Aralık Düğümü bizde: +${CENTER.dem} Dem, +${CENTER.main} ${FACTIONS[this.faction].main} /sn`); }
        else { a.play('alert'); this.mini.alert(e.x, e.z); this.hud.toast('Aralık Düğümü rakibin eline geçti', true); }
        break;
      case 'deathUnit': if (sees(e.unit.x, e.unit.z)) a.play('death', e.unit.x, e.unit.z); break;
      case 'deathBuilding': if (sees(e.building.x, e.building.z)) a.play(e.building.def.role === 'pipe' ? 'clang' : 'collapse', e.building.x, e.building.z); break;
      case 'built': if (e.team === this.team && BUILDINGS[e.kind].role !== 'pipe') { a.play('done'); if (this.faction === 'mizan') a.play('steam', e.x, e.z); this.hud.toast(`${BUILDINGS[e.kind].name} tamamlandı`); } break;
      case 'trained': if (e.team === this.team) a.play(this.faction === 'mizan' ? 'steam' : 'chime', e.x, e.z); break;
      case 'linked': if (e.team === this.team) { a.play('linked'); this.hud.toast(`Hat bağlandı: +8 Dem, +5 ${FACTIONS[this.faction].main} /sn`); } break;
      case 'unlinked': if (e.team === this.team) { a.play('unlinked'); if (!this.liveBreaks().length) this.hud.toast('Hat koptu: gelir bonusu kesildi', true); } break;
      case 'alert': if (e.team === this.team) {
        this.mini.alert(e.x, e.z); a.play('alert');
        this.lastAttack = { x: e.x, z: e.z, t: this.sim.time };
        if (!this.inView(e.x, e.z)) { this.hud.danger(); this.hud.alarm(true); this.hud.toast('Saldırı altındayız!' + (this.input.touch ? '' : ' H: oraya git'), true); }
      } break;
      case 'stormWarn': a.play('storm'); this.hud.toast('Dem Fırtınası yaklaşıyor'); break;
      case 'stormStart': this.hud.toast(this.faction === 'mizan' ? 'Dem Fırtınası: Dem +%25, boru ağı dışında tekleme +%6' : 'Dem Fırtınası: Dem +%25, Arif büyüleri %15 daha sık'); break;
      case 'stormEnd': this.hud.toast('Dem Fırtınası dindi'); break;
      case 'over': this.scene.fow.reveal(); a.play(e.winner === this.team ? 'victory' : 'defeat'); this.cancelMode(); setTimeout(() => this.hud.over(e.winner === this.team), 1400); break;
      default: break;
    }
  }

  /** Henüz yeniden kurulmamış, son bir dakikadaki kırıklar. */
  liveBreaks(): { cx: number; cz: number; x: number; z: number; t: number }[] {
    for (let i = this.breaks.length - 1; i >= 0; i--) if (this.breaks[i]!.t > 60 || this.sim.buildingAt(this.breaks[i]!.cx, this.breaks[i]!.cz)) this.breaks.splice(i, 1);
    return this.breaks;
  }
  /** Son kırığa odaklanır; boşta işçi varsa aynı olaydaki bütün parçaları ona döşetir. */
  fixBreak(): void {
    const all = this.liveBreaks(), last = all[all.length - 1];
    if (!last) { this.hud.broken(false); return; }
    this.scene.lookAt(last.x, last.z);
    const cells = all.filter((b) => Math.hypot(b.x - last.x, b.z - last.z) <= BREAK.near), err = this.sim.rebuildPipes(this.team, cells);
    if (err) { this.hud.toast(err, true); this.audio.play('error'); return; }
    this.hud.toast(cells.length > 1 ? `İşçi ${cells.length} parçayı onarmaya gidiyor` : 'İşçi hattı onarmaya gidiyor');
    this.hud.broken(false); this.audio.play('order');
  }
  /** Kamerayı son olaya götürür: kırık hat bildirimi açıksa oraya, değilse son saldırı noktasına. */
  focusAttack(): void {
    if (this.hud.breakOpen && this.liveBreaks().length) { this.fixBreak(); return; }
    if (!this.lastAttack) { this.hud.toast('Henüz saldırı yok'); return; }
    this.scene.lookAt(this.lastAttack.x, this.lastAttack.z);
    this.lastAttack.t = Math.min(this.lastAttack.t, this.sim.time - ALERT.iconSeconds);
    this.hud.alarm(false); this.audio.play('click');
  }

  togglePause(): void { this.paused = !this.paused; this.audio.play('click'); }

  // ───────────── Seçim ─────────────
  selected(): Entity[] { return [...this.selection].map((id) => this.sim.get(id)).filter((e): e is Entity => !!e); }
  private myUnits(): Unit[] { return this.selected().filter((e): e is Unit => e.type === 'unit' && e.team === this.team); }
  private ids(): number[] { return this.myUnits().map((u) => u.id); }
  private pick(list: Entity[], add = false): void {
    if (!add) this.selection.clear();
    for (const e of list) this.selection.add(e.id);
    this.mode = { t: 'normal' };
    if (list.length) this.audio.play('click');
  }
  /** Seçimdeki birim türleri, alt grup sırasıyla. */
  subgroups(): UnitKind[] {
    const kinds = new Set<UnitKind>();
    for (const id of this.selection) { const u = this.sim.unit(id); if (u && u.team === this.team) kinds.add(u.kind); }
    return [...kinds].sort((a, b) => SUB_ORDER.indexOf(UNITS[a].role) - SUB_ORDER.indexOf(UNITS[b].role));
  }
  activeKind(): UnitKind | null { const k = this.subgroups(); return this.sub && k.includes(this.sub) ? this.sub : k[0] ?? null; }
  /** Tab: seçimi bozmadan komut kartını sıradaki birim türüne geçirir. */
  cycleSubgroup(step: 1 | -1): void {
    const k = this.subgroups();
    if (k.length < 2) return;
    this.sub = k[(k.indexOf(this.activeKind()!) + step + k.length) % k.length]!;
    this.cancelMode(); this.audio.play('click');
  }
  clickSelect(e: Entity | null, add: boolean): void {
    if (!e) { if (!add) this.selection.clear(); return; }
    if (add && e.type === 'unit' && e.team === this.team) {
      // Karışık bina/birim seçimine izin verme.
      for (const s of this.selected()) if (s.type !== 'unit' || s.team !== this.team) this.selection.delete(s.id);
      if (this.selection.has(e.id)) this.selection.delete(e.id); else this.selection.add(e.id);
    } else this.pick([e]);
  }
  boxSelect(x0: number, y0: number, x1: number, y1: number, add: boolean): void {
    const [l, r, t, b] = [Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1)];
    const hit = this.sim.units.filter((u) => {
      const p = this.scene.entities.poses.get(u.id);
      if (u.team !== this.team || !p) return false;
      const s = this.scene.project(p.x, p.y + 0.6, p.z);
      return s.x >= l && s.x <= r && s.y >= t && s.y <= b;
    });
    // Askerler varsa işçileri kutudan ayıkla.
    const army = hit.filter((u) => u.def.role !== 'worker');
    if (hit.length || add) { this.pick(army.length ? army : hit, add); return; }
    // Kutuda birim yoksa merkeze en yakın bina, o da yoksa hat parçası.
    const near = this.sim.buildings.filter((q) => q.team === this.team).map((e) => { const s = this.scene.project(e.x, this.sim.map.heightAt(e.x, e.z), e.z); return { e, s, d: Math.hypot(s.x - (l + r) / 2, s.y - (t + b) / 2) }; })
      .filter(({ s }) => s.x >= l && s.x <= r && s.y >= t && s.y <= b), best = pickBest(near);
    this.pick(best ? [best] : []);
  }
  selectSameKind(e: Entity): void {
    if (e.team !== this.team || e.type !== 'unit') { this.pick([e]); return; }
    this.pick(this.sim.units.filter((u) => u.team === this.team && u.kind === e.kind && this.onScreen(u)));
  }
  inView(x: number, z: number): boolean { const s = this.scene.project(x, 0.6, z); return s.x > 0 && s.y > 0 && s.x < innerWidth && s.y < innerHeight; }
  private onScreen(u: Unit): boolean { return this.inView(u.x, u.z); }
  filterSelection(kind: string): void { this.pick(this.selected().filter((e) => e.kind === kind)); }
  selectIdleWorker(): void {
    const ws = this.sim.units.filter((u) => u.team === this.team && u.def.role === 'worker'), idle = ws.filter((u) => u.order.t === 'idle');
    const list = idle.length ? idle : ws;
    if (!list.length) return;
    const cur = list.findIndex((u) => this.selection.has(u.id)), u = list[(cur + 1) % list.length]!;
    this.pick([u]);
    if (!this.onScreen(u)) this.scene.lookAt(u.x, u.z);
  }
  selectArmy(): void { this.pick(this.sim.units.filter((u) => u.team === this.team && u.def.role !== 'worker')); }
  assignGroup(i: number): void { const ids = this.ids(); if (ids.length) { this.groups[i] = ids; this.hud.toast(`Grup ${i + 1}: ${ids.length} birim`); this.audio.play('click'); } }
  recallGroup(i: number, focus = false): void {
    const us = this.groups[i]!.map((id) => this.sim.unit(id)).filter((u): u is Unit => !!u);
    this.groups[i] = us.map((u) => u.id);
    if (!us.length) return;
    this.pick(us);
    if (focus) this.scene.lookAt(us.reduce((s, u) => s + u.x, 0) / us.length, us.reduce((s, u) => s + u.z, 0) / us.length);
  }

  // ───────────── Emirler ─────────────
  commandGround(x: number, z: number): void {
    const ids = this.ids();
    if (ids.length) { this.sim.orderMove(this.team, ids, x, z); this.scene.ping(x, z, 0x9dff8a); this.audio.play('order'); return; }
    for (const e of this.selected()) if (e.type === 'building' && e.team === this.team && (e.def.role === 'barracks' || e.def.role === 'base' || e.def.role === 'tech')) {
      this.sim.setRally(this.team, e.id, x, z); this.scene.ping(x, z, 0xffe08a); this.audio.play('order');
    }
  }
  commandEntity(t: Entity): void {
    const ids = this.ids();
    if (!ids.length) { this.commandGround(t.x, t.z); return; }
    this.sim.orderTarget(this.team, ids, t.id);
    this.scene.ping(t.x, t.z, t.team === this.team ? 0xffd83a : 0xff5a44);
    this.audio.play('order');
  }
  attackMove(x: number, z: number, t: Entity | null): void {
    this.mode = { t: 'normal' };
    if (t && t.team !== this.team) { this.commandEntity(t); return; }
    this.sim.orderMove(this.team, this.ids(), x, z, true);
    this.scene.ping(x, z, 0xff7a4a); this.audio.play('order');
  }
  castAt(x: number, z: number, t: Entity | null): void {
    if (this.mode.t !== 'cast') return;
    const { spell } = this.mode, err = this.sim.orderCast(this.team, this.ids(), spell, x, z, t?.id);
    // Geçersiz hedefte nişan açık kalır; oyuncu yeniden tıklayabilir.
    if (err) { this.hud.toast(err, true); this.audio.play('error'); return; }
    this.mode = { t: 'normal' };
    this.scene.ping(x, z, spell === 'chain' ? 0x7fd8ff : 0xff9a40); this.audio.play('order');
  }
  private castView(): ViewState['cast'] {
    if (this.mode.t !== 'cast') return null;
    const p = this.scene.pickGround(this.input.mx, this.input.my);
    return { spell: this.mode.spell, x: p.x, z: p.z, target: this.hover };
  }
  /** Dokunma: seçili birlik varsa emir, yoksa seçim. Boş yere dokunmak birliği yürütür. */
  tapAt(t: Entity | null, x: number, z: number): void {
    const us = this.myUnits();
    if (!us.length) { this.clickSelect(t, false); return; }
    if (!t) { this.commandGround(x, z); return; }
    const work = t.type === 'building' && us.some((u) => u.def.role === 'worker') && (!t.done || t.hp < t.def.hp);
    if (t.team !== this.team || work) this.commandEntity(t); else this.clickSelect(t, false);
  }
  /** İkinci parmak indi: süren yerleştirme sürüklemesi iptal, mod açık kalır. */
  placeAbort(): void { this.dragging = false; this.anchor = null; }
  setSubgroup(kind: string): void { this.sub = kind as UnitKind; this.cancelMode(); this.audio.play('click'); }
  cancelMode(): void { this.mode = { t: 'normal' }; this.anchor = null; this.dragging = false; }

  // ───────────── Yerleştirme ─────────────
  beginPlace(role: BuildingRole): void {
    const kind = FACTIONS[this.faction].buildings[role];
    this.mode = { t: 'place', kind }; this.anchor = null; this.dragging = false;
    this.audio.play('click');
    if (role === 'pipe') this.hud.toast(this.input.touch ? 'Parmağını sürükleyerek hat döşe, bitince Vazgeç' : 'Sürükle ya da Shift+Tık: zincir döşe · sağ tık: bitir');
  }

  /** İki uç arası hat; uç bir binaya denk gelirse kenarından başlar/biter. */
  private route(a: Cell, b: Cell): Cell[] | null {
    const s = this.sim, S = MAP_SIZE;
    const ends = (c: Cell): number[] => {
      const q = s.buildingAt(c.cx, c.cz);
      return q && q.team === this.team && q.def.role !== 'pipe' ? s.ringCells(q) : [c.cz * S + c.cx];
    };
    const goal = new Set(ends(b));
    return s.pipeRoute(this.team, ends(a), (x, z) => goal.has(z * S + x));
  }
  private missing(r: Cell[]): Cell[] { return r.filter((c) => !this.sim.buildingAt(c.cx, c.cz)); }

  private updatePlan(): void {
    if (this.mode.t !== 'place') { this.plan = null; return; }
    const { kind } = this.mode, def = BUILDINGS[kind], p = this.scene.pickGround(this.input.mx, this.input.my), c = this.sim.snap(kind, p.x, p.z);
    let route: Cell[] | null = null, ok: boolean;
    if (def.role === 'pipe' && this.anchor && (this.dragging || this.input.shift) && (this.anchor.cx !== c.cx || this.anchor.cz !== c.cz)) {
      const same = this.plan?.route && this.planKey === `${this.anchor.cx},${this.anchor.cz},${c.cx},${c.cz}`;
      route = same ? this.plan!.route : this.route(this.anchor, c);
      this.planKey = `${this.anchor.cx},${this.anchor.cz},${c.cx},${c.cz}`;
      ok = !!route && this.sim.canAfford(this.team, def.cost, this.missing(route).length);
    } else ok = this.sim.placeError(this.team, kind, c.cx, c.cz) === null && this.sim.canAfford(this.team, def.cost);
    this.plan = { kind, ...c, ok, route };
  }
  private planKey = '';

  placeDown(shift: boolean): void {
    this.updatePlan();
    if (!this.plan || BUILDINGS[this.plan.kind].role !== 'pipe') return;
    this.dragging = true;
    if (!(shift && this.anchor)) this.anchor = { cx: this.plan.cx, cz: this.plan.cz };
  }
  placeUp(shift: boolean): void {
    this.updatePlan();
    const p = this.plan;
    if (!p) return;
    const def = BUILDINGS[p.kind], team = this.team;
    if (def.role !== 'pipe') {
      const r = this.sim.place(team, p.kind, p.cx, p.cz, this.ids());
      if (!r.ok) { this.hud.toast(r.reason, true); this.audio.play('error'); return; }
      this.audio.play('build');
      if (!shift || def.role === 'extractor') this.cancelMode();
      return;
    }
    const a = this.anchor ?? p, single = a.cx === p.cx && a.cz === p.cz;
    this.dragging = false;
    const cells = single ? [{ cx: p.cx, cz: p.cz }] : this.route(a, p);
    if (!cells) { this.hud.toast('Bu iki nokta arasında hat yolu yok', true); this.audio.play('error'); return; }
    let n = 0, err = '';
    const need = single ? cells : this.missing(cells);
    for (const c of need) { const r = this.sim.place(team, p.kind, c.cx, c.cz, this.ids()); if (r.ok) n++; else { err = r.reason; break; } }
    if (err) { this.hud.toast(single ? err : `${this.sim.shortage(team, def.cost, need.length - n) ?? err}: ${n}/${need.length} parça döşendi`, true); this.audio.play('error'); }
    else if (n) this.audio.play('build');
    this.anchor = { cx: p.cx, cz: p.cz };
  }

  // ───────────── Komut kartı ─────────────
  commands(): Command[] {
    const out = this.cardCommands();
    if (!this.input?.touch) return out;
    // Klavye ve sağ tık olmayan cihazda çıkış yolları karta eklenir.
    if (this.mode.t !== 'normal') out.push({ key: 'Esc', slot: SLOT.Esc, label: 'Vazgeç', title: 'Vazgeç', desc: '', glyph: '✕', active: true, run: () => this.cancelMode() });
    else if (this.selection.size) out.push({ key: 'Esc', slot: SLOT.Esc, label: 'Bırak', title: 'Seçimi bırak', desc: '', glyph: '○', run: () => this.selection.clear() });
    return out;
  }
  private cardCommands(): Command[] {
    const sel = this.selected().filter((e) => e.team === this.team), f = FACTIONS[this.faction], s = this.sim, out: Command[] = [], r = s.res[this.team];
    const price = (c: Cost): Pick<Command, 'cost' | 'short' | 'blocked'> => ({ cost: c, short: { main: r.main < c.main, dem: r.dem < c.dem }, blocked: s.shortage(this.team, c) });
    const say = (err: string | null): void => { if (err) { this.hud.toast(err, true); this.audio.play('error'); } else this.audio.play('click'); };
    const b = sel.length === 1 && sel[0]!.type === 'building' ? (sel[0] as Building) : null;
    if (b) {
      const train = (key: string, role: UnitRole): void => {
        const u = s.unitDef(this.team, f.units[role]), pop = s.pop(this.team);
        const p = price(u.cost), blocked = pop.used + u.pop > pop.cap ? `Nüfus dolu (${pop.used}/${pop.cap}): ${BUILDINGS[f.buildings.barracks].name} kur` : p.blocked;
        out.push({ ...p, key, slot: SLOT[key]!, label: u.name, title: u.name, desc: `${u.desc} (${u.time} sn, ${u.pop} nüfus)`, icon: u.kind, blocked, run: () => say(s.train(this.team, b.id, role)) });
      };
      if (b.done && b.def.role === 'base') train('Q', 'worker');
      if (b.done && b.def.role === 'barracks') { train('Q', 'ranged'); train('W', 'tank'); train('E', 'siege'); train('R', 'special'); }
      if (b.done && b.def.role === 'tech') {
        for (const u of Object.values(UPGRADES)) if (u.faction === this.faction) {
          const own = s.has(this.team, u.kind), run = b.research?.kind === u.kind ? b.research : null, err = s.researchError(this.team, b.id, u.kind);
          out.push({
            ...(own || run ? {} : price(u.cost)), ...(err ? { blocked: err } : {}), key: u.key, slot: SLOT[u.key]!, title: u.name, desc: `${u.desc} (kalıcı, ${u.time} sn)`, icon: u.kind,
            label: own ? '✓ Alındı' : run ? `%${Math.floor((1 - run.left / u.time) * 100)}` : u.name, done: own, active: !!run, run: () => say(s.research(this.team, b.id, u.kind)),
          });
        }
        train('R', 'support');
      }
      // Üretim yapan binada iptal hep aynı yerde durur; sıra boşken pasiftir.
      if (b.done && b.def.role !== 'pipe' && b.def.role !== 'extractor' && b.def.role !== 'tower') {
        const last = b.queue.length ? 'Son üretimi iptal et' : b.research ? 'Araştırmayı iptal et' : null;
        out.push({ key: 'C', slot: SLOT.C, label: 'İptal', title: last ?? 'İptal', desc: last ? 'Kaynak tam iade edilir.' : 'Sırada üretim yok.', glyph: '↶', idle: !last, run: () => { if (last) { s.cancelTrain(this.team, b.id); this.audio.play('click'); } } });
      }
      if (b.def.role !== 'base') out.push({ key: 'X', slot: SLOT.X, label: b.done ? 'Sök' : 'İptal', title: b.done ? 'Binayı sök' : 'Şantiyeyi iptal et', desc: b.done ? "Maliyetin %40'ı iade edilir." : "Maliyetin %75'i iade edilir.", glyph: '✕', run: () => s.demolish(this.team, b.id) });
      return out;
    }
    const units = sel.filter((e): e is Unit => e.type === 'unit');
    if (!units.length) {
      out.push({ key: 'F', slot: SLOT.F, label: 'İşçi', title: 'Boş işçi seç', desc: 'Boştaki işçiler arasında gezinir.', icon: f.units.worker, run: () => this.selectIdleWorker() });
      out.push({ key: 'G', slot: SLOT.G, label: 'Ordu', title: 'Tüm orduyu seç', desc: 'Haritadaki bütün savaşçılar.', icon: f.units.ranged, run: () => this.selectArmy() });
      return out;
    }
    const kind = this.activeKind(), act = units.filter((u) => u.kind === kind);
    if (act[0]!.def.role === 'worker') {
      ([['Q', 'extractor'], ['W', 'pipe'], ['E', 'barracks'], ['R', 'tower'], ['Y', 'tech']] as const).forEach(([key, role]) => {
        const d = BUILDINGS[f.buildings[role]];
        out.push({ ...price(d.cost), key, slot: SLOT[key]!, label: d.name, title: d.name, desc: d.desc, icon: d.kind, active: this.mode.t === 'place' && this.mode.kind === d.kind, run: () => this.beginPlace(role) });
      });
      out.push({ key: 'T', slot: SLOT.T, label: 'Tamir', title: 'En yakın hasarı tamir et', desc: 'Sağ tıkla belirli bir binayı da seçebilirsin.', glyph: '✚', run: () => this.repairNearest(units) });
    }
    const list = act.filter((u) => u.def.spells);
    if (list.length) for (const spell of list[0]!.def.spells!) {
      const d = SPELLS[spell], left = Math.ceil(Math.min(...list.map((u) => u.spells[spell]))), n = list.filter((u) => !s.spellError(u, spell)).length, err = n ? null : s.spellError(list[0]!, spell), fixed = spell === 'flame', auto = fixed || list.some((u) => !u.manual[spell]), cd = s.spellCooldown(this.team, spell);
      out.push({
        key: d.key, slot: SLOT[d.key]!, auto, label: left > 0 ? `${left} sn` : err ? 'Gaz doluyor' : list.length > 1 ? `Hazır ×${n}` : 'Hazır', title: d.name, desc: d.desc + (cd ? ` (${+cd.toFixed(1)} sn bekleme)` : '') + (fixed ? ' OTO: temel saldırıdır, menzildeki düşmana hep kendisi atar; tuşla hedefini sen seçersin.' : auto ? ' OTO: çatışmada kendisi atar, tuşla sen de atabilirsin. Elle kullanım için OTO yazısına ya da sağ tıkla.' : ' ELLE: yalnızca sen atarsın. Otomatiğe almak için ELLE yazısına ya da sağ tıkla.'), icon: spell,
        blocked: left > 0 ? 'Bekleme süresinde' : err ? 'Gaz doluyor' : null, active: this.mode.t === 'cast' && this.mode.spell === spell,
        toggle: () => {
          if (fixed) { this.hud.toast('Alev Akışı temel saldırıdır, hep otomatik kalır'); return; }
          s.setAuto(this.team, list.map((u) => u.id), spell, !auto); this.audio.play('click');
          this.hud.toast(`${d.name}: ${auto ? 'elle kullanım' : 'otomatik kullanım'}`);
        },
        run: () => { if (err) { this.hud.toast(err, true); this.audio.play('error'); } else { this.mode = { t: 'cast', spell }; this.audio.play('click'); } },
      });
    }
    if (units.some((u) => u.def.role !== 'worker'))
      out.push({ key: 'A', slot: SLOT.A, label: 'Saldır', title: 'Saldırarak yürü', desc: 'Yolda karşılaşılan düşmana girer.', glyph: '⚔', active: this.mode.t === 'attack', run: () => { this.mode = { t: 'attack' }; } });
    out.push({ key: 'S', slot: SLOT.S, label: 'Dur', title: 'Dur', desc: 'Emri iptal eder, yerinde savunur.', glyph: '■', run: () => { s.stop(this.team, this.ids()); this.audio.play('order'); } });
    return out;
  }
  private repairNearest(units: Unit[]): void {
    const w = units.filter((u) => u.def.role === 'worker'), o = w[0];
    if (!o) return;
    const hurt = this.sim.buildings.filter((b) => b.team === this.team && b.done && b.hp < b.def.hp).sort((p, q) => Math.hypot(p.x - o.x, p.z - o.z) - Math.hypot(q.x - o.x, q.z - o.z))[0];
    if (hurt) this.sim.orderTarget(this.team, w.map((u) => u.id), hurt.id); else this.hud.toast('Hasarlı bina yok');
  }
}
