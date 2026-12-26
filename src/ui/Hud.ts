import { AI_LEVELS, ALERT, BREAK, BUILDINGS, CENTER, CASTING, DAMPENING, FACTIONS, GAS, HIGH_GROUND, INTERFERENCE, MAPS, STORM, SUPPORT, TIP_SECONDS, UNITS, UPGRADES, type BuildingKind, type Cost, type UnitKind } from '../config/balance.ts';
import type { Building, Unit } from '../sim/SimWorld.ts';
import type { Game } from '../Game.ts';
import type { Prefs } from './prefs.ts';
import { gotoLobby, startMatch } from './setup.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

export interface Command {
  key: string; label: string; title: string; desc: string; icon?: string; glyph?: string;
  /** Karttaki sabit yeri: seçim ya da üretim sırası değişse de düğme kaymaz. */
  slot: number;
  cost?: Cost; blocked?: string | null; active?: boolean; run: () => void;
  /** Karşılanamayan kaynaklar. */
  short?: { main: boolean; dem: boolean };
  /** Alınmış yükseltme · şu an yapacak işi olmayan düğme. */
  done?: boolean; idle?: boolean;
  /** Büyü: kendiliğinden kullanım açık mı, nasıl değişir. */
  auto?: boolean; toggle?: () => void;
}
/** Komut kartı ızgarası: 8 yer, dokunmatikte 9. yer çıkış. */
export const SLOT: Record<string, number> = { Q: 0, W: 1, E: 2, R: 3, Y: 4, T: 5, A: 6, S: 7, C: 6, X: 7, F: 0, G: 1, Esc: 8 };
const SLOTS = 9;

export type HintKind = 'tekleme' | 'hat' | 'yuksek' | 'firtina';
const pct = (v: number): number => Math.round(v * 100);
function hintText(k: HintKind, mizan: boolean, touch: boolean): string {
  switch (k) {
    case 'tekleme': return mizan ? `Tekleme: Dem alanında atışların %${pct(INTERFERENCE.misfireChance)}'i boşa gider, boru hattında savaş.` : 'Tekleme: Dem alanın Mizan makinelerini tutukluyor, düşmanı oraya çek.';
    case 'hat': return `Hat kesildi, gelir bonusu durdu. ${touch ? 'Bildirime dokun' : 'H'}: kırığa git ve onar.`;
    case 'yuksek': return `Yüksek arazi: menzilliler alçaktaki hedefe +%${pct(HIGH_GROUND.damage - 1)} hasar ve menzil alır.`;
    case 'firtina': return mizan ? `Dem Fırtınası: Dem +%${pct(STORM.dem)}, boru ağı dışında tekleme artar.` : `Dem Fırtınası: Dem +%${pct(STORM.dem)}, Arif büyüleri daha sık atılır.`;
  }
}

/** Büyü simgeleri: model değil, küçük kanvas çizimi. */
function spellIcons(): Record<string, string> {
  const draw = (bg: string, f: (g: CanvasRenderingContext2D) => void): string => {
    const c = document.createElement('canvas'), g = c.getContext('2d')!;
    c.width = c.height = 112;
    const q = g.createRadialGradient(56, 56, 6, 56, 56, 74); q.addColorStop(0, bg); q.addColorStop(1, '#2a1a40');
    g.fillStyle = q; g.fillRect(0, 0, 112, 112); g.lineJoin = 'round'; f(g);
    return c.toDataURL('image/png');
  };
  return {
    fireball: draw('#a8401c', (g) => {
      for (const [c, k] of [['#ff6a1a', 1], ['#ffb83a', 0.68], ['#fff3cc', 0.36]] as const) {
        g.fillStyle = c; g.beginPath(); g.arc(46, 68, 27 * k, 0.55, 4.2);
        g.quadraticCurveTo(46 + 14 * k, 68 - 36 * k, 46 + 52 * k, 68 - 56 * k); g.quadraticCurveTo(46 + 34 * k, 68 - 14 * k, 46 + 23 * k, 68 + 14 * k); g.fill();
      }
    }),
    flame: draw('#8a3a1c', (g) => {
      g.fillStyle = '#c9a050'; g.fillRect(6, 40, 24, 10); g.fillRect(6, 62, 24, 10);
      for (const [c, k] of [['#ff6a1a', 1], ['#ffb83a', 0.64], ['#fff3cc', 0.3]] as const) {
        g.fillStyle = c; g.beginPath(); g.moveTo(30, 56 - 12 * k); g.quadraticCurveTo(70, 56 - 48 * k, 40 + 66 * k, 56 - 18 * k); g.quadraticCurveTo(40 + 48 * k, 56, 40 + 66 * k, 56 + 22 * k); g.quadraticCurveTo(66, 56 + 40 * k, 30, 56 + 12 * k); g.fill();
      }
    }),
    firewall: draw('#7a2c18', (g) => {
      g.fillStyle = '#1c1014'; g.beginPath(); g.ellipse(56, 90, 48, 9, 0, 0, 7); g.fill();
      for (const [c, k] of [['#ff5a18', 1], ['#ffb83a', 0.62], ['#fff3cc', 0.3]] as const) for (const [x, h] of [[26, 52], [56, 70], [86, 48]] as const) {
        g.fillStyle = c; g.beginPath(); g.moveTo(x - 17 * k, 90); g.quadraticCurveTo(x - 15 * k, 90 - h * 0.5 * k, x + 3, 90 - h * k); g.quadraticCurveTo(x + 20 * k, 90 - h * 0.4 * k, x + 16 * k, 90); g.fill();
      }
    }),
    yalitim: draw('#8a4a1c', (g) => {
      g.strokeStyle = '#f0e2c2'; g.lineWidth = 9; g.beginPath(); g.arc(56, 58, 36, 0, 7); g.stroke();
      g.fillStyle = '#7fe0ff'; g.beginPath(); g.moveTo(64, 26); g.lineTo(38, 62); g.lineTo(54, 62); g.lineTo(46, 92); g.lineTo(76, 52); g.lineTo(60, 52); g.fill();
      g.strokeStyle = '#ff6a3a'; g.lineWidth = 9; g.beginPath(); g.moveTo(30, 84); g.lineTo(82, 32); g.stroke();
    }),
    basinc: draw('#7a4a1c', (g) => {
      g.fillStyle = '#f0e2c2'; g.beginPath(); g.arc(56, 58, 38, 0, 7); g.fill(); g.strokeStyle = '#d9a441'; g.lineWidth = 8; g.stroke();
      g.strokeStyle = '#c8452c'; g.lineWidth = 9; g.beginPath(); g.arc(56, 58, 25, -0.9, 0.5); g.stroke();
      g.strokeStyle = '#2b1b3a'; g.lineWidth = 7; g.beginPath(); g.moveTo(56, 60); g.lineTo(76, 42); g.stroke(); g.fillStyle = '#2b1b3a'; g.beginPath(); g.arc(56, 60, 7, 0, 7); g.fill();
    }),
    zirh: draw('#5a4a50', (g) => {
      g.fillStyle = '#b9813a'; g.strokeStyle = '#f0c878'; g.lineWidth = 6; g.beginPath(); g.moveTo(24, 24); g.lineTo(88, 24); g.lineTo(88, 62); g.lineTo(56, 94); g.lineTo(24, 62); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#c8452c'; g.fillRect(49, 28, 14, 54); g.fillStyle = '#fff0cc'; for (const [x, y] of [[35, 36], [77, 36], [35, 58], [77, 58]] as const) { g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); }
    }),
    rezonans: draw('#1f7a80', (g) => {
      for (const [r, a] of [[42, 0.45], [29, 0.75], [16, 1]] as const) { g.globalAlpha = a; g.strokeStyle = '#8ffcf0'; g.lineWidth = 7; g.beginPath(); g.arc(56, 56, r, 0, 7); g.stroke(); }
      g.globalAlpha = 1; g.fillStyle = '#ffe6a8'; g.beginPath(); g.moveTo(56, 40); g.lineTo(66, 56); g.lineTo(56, 74); g.lineTo(46, 56); g.fill();
    }),
    muhur: draw('#4a42b4', (g) => {
      g.strokeStyle = '#ffd98a'; g.lineWidth = 6; g.beginPath(); g.arc(56, 56, 40, 0, 7); g.stroke();
      for (const [c, s] of [['#ff8a35', 0], ['#5fe6dc', Math.PI / 4]] as const) { g.strokeStyle = c; g.lineWidth = 7; g.beginPath(); for (let i = 0; i < 5; i++) { const a = s - Math.PI / 2 + (i * Math.PI) / 2; g[i ? 'lineTo' : 'moveTo'](56 + Math.cos(a) * 32, 56 + Math.sin(a) * 32); } g.stroke(); }
      g.fillStyle = '#fff3cc'; g.beginPath(); g.arc(56, 56, 8, 0, 7); g.fill();
    }),
    kalkan: draw('#2a5a78', (g) => {
      g.fillStyle = '#35407f'; g.strokeStyle = '#ffd27a'; g.lineWidth = 7; g.beginPath(); g.moveTo(56, 14); g.lineTo(90, 28); g.quadraticCurveTo(90, 76, 56, 98); g.quadraticCurveTo(22, 76, 22, 28); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#5ff5ea'; g.beginPath(); g.moveTo(56, 32); g.lineTo(73, 55); g.lineTo(56, 80); g.lineTo(39, 55); g.fill(); g.fillStyle = '#d8fff8'; g.beginPath(); g.moveTo(56, 32); g.lineTo(56, 80); g.lineTo(39, 55); g.fill();
    }),
    chain: draw('#1f6fa0', (g) => {
      for (const [c, w] of [['#2f9cff', 15], ['#8fe8ff', 8], ['#ffffff', 3.5]] as const) {
        g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(24, 14); g.lineTo(52, 40); g.lineTo(38, 52); g.lineTo(72, 74); g.lineTo(58, 84); g.lineTo(90, 100); g.moveTo(52, 40); g.lineTo(86, 30); g.stroke();
      }
    }),
  };
}

/** DOM HUD; yalnızca değişen metinleri yazar. */
export class Hud {
  private game: Game;
  private icons: Record<string, string>;
  private cache = new Map<HTMLElement, string>();
  private toastT = 0;
  /** Yere göre komutlar; düğme öğeleri bir kez kurulur, yalnızca değişen yer yenilenir. */
  private cmds: (Command | undefined)[] = [];
  private cmdSig: string[] = [];
  private tipI = -1;
  private seen = new Set<HintKind>(); private queue: HintKind[] = []; private hintT = 0;
  private goalsDone = 0;

  constructor(game: Game, icons: Record<string, string>) {
    this.game = game; this.icons = { ...icons, ...spellIcons() };
    const f = FACTIONS[game.faction];
    $('mainIcon').textContent = f.mainIcon;
    const tip = (id: string, t: string): void => { const e = $(id).closest<HTMLElement>('.r')!; e.dataset.tip = t; e.setAttribute('aria-label', t); };
    tip('main', `${f.main}: bina, birim ve yükseltme bedeli. Üs, hatta bağlı ${BUILDINGS[f.buildings.extractor].name} ve Aralık Düğümü üretir.`);
    tip('dem', `Dem: ileri birim ve yükseltme bedeli. Göze üstündeki ${BUILDINGS[f.buildings.extractor].name} üretir, hatta bağlıyken daha çok.`);
    tip('pop', `Nüfus: kullanılan / sınır. ${BUILDINGS[f.buildings.barracks].name} sınırı 10 artırır.`);
    tip('mis', game.faction === 'mizan' ? 'Tekleme: Dem alanında boşa giden atışların toplamı. Yandaki sayı şu an etkilenen birimler.' : 'Tekleme: Mizan makinelerinin boşa giden atışları. Yandaki sayı şu an Dem alanındaki makineler.');
    $('bPause').onclick = () => game.togglePause();
    $('bMute').onclick = () => this.settings(!!$('settings').hidden);
    $<HTMLInputElement>('sVol').oninput = (e) => game.applyPrefs({ volume: Number((e.target as HTMLInputElement).value), muted: false });
    $<HTMLInputElement>('sVol').onchange = () => game.audio.play('order');
    $<HTMLInputElement>('sMute').onchange = (e) => game.applyPrefs({ muted: (e.target as HTMLInputElement).checked });
    $<HTMLInputElement>('sShake').onchange = (e) => game.applyPrefs({ shake: (e.target as HTMLInputElement).checked });
    document.addEventListener('pointerdown', (e) => { if (!(e.target as HTMLElement).closest?.('#settings, #bMute')) this.settings(false); }, true);
    $('alarm').onclick = () => game.focusAttack();
    $('bHelp').onclick = () => this.help(true);
    $('bClose').onclick = () => this.help(false);
    $<HTMLDialogElement>('help').onclose = () => { game.menu = false; };
    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => { b.onclick = () => game.setSpeed(Number(b.dataset.speed)); });
    document.querySelectorAll<HTMLButtonElement>('[data-go]').forEach((b) => { b.onclick = () => {
      const s = game.setup;
      if (b.dataset.go === 'lobby') gotoLobby(); else startMatch(b.dataset.go === 'swap' ? { ...s, side: s.side === 'mizan' ? 'emanet' : 'mizan' } : s);
    }; });
    // Esc maç sonu ekranını kapatıp oyuncuyu çıkışsız bırakmasın.
    $('over').addEventListener('cancel', (e) => e.preventDefault());
    // Düğmeler odağı çalıp SPACE'i tetiklemesin.
    document.addEventListener('pointerup', (e) => { if ((e.target as HTMLElement).closest?.('button, input') && !document.querySelector('dialog[open]')) (document.activeElement as HTMLElement | null)?.blur(); });
    $('hat').onclick = () => game.fixBreak();
    const box = $('cmds'), at = (e: Event): Command | undefined => { const b = (e.target as HTMLElement).closest('button'); return b ? this.cmds[Number(b.dataset.i)] : undefined; };
    box.innerHTML = Array.from({ length: SLOTS }, (_, i) => `<button data-i="${i}" class="bos"></button>`).join('');
    box.onclick = (e) => { const c = at(e); if ((e.target as HTMLElement).closest('.oto')) c?.toggle?.(); else c?.run(); };
    box.oncontextmenu = (e) => { e.preventDefault(); at(e)?.toggle?.(); };
    box.onpointerover = (e) => { if (e.pointerType === 'touch') return; const b = (e.target as HTMLElement).closest('button'); if (b) { this.tipI = Number(b.dataset.i); this.tip(); } };
    box.onpointerleave = () => { this.tipI = -1; this.tip(); };
    $('info').onclick = (e) => { const b = (e.target as HTMLElement).closest('button'); if (b?.dataset.kind) { if (game.input.touch) game.setSubgroup(b.dataset.kind); else game.filterSelection(b.dataset.kind); } };
    $('groups').onclick = (e) => { const b = (e.target as HTMLElement).closest('button'); if (b) game.recallGroup(Number(b.dataset.g)); };
  }

  private text(el: HTMLElement, v: string): void { if (this.cache.get(el) !== v) { this.cache.set(el, v); el.textContent = v; } }
  private html(el: HTMLElement, v: string): void { if (this.cache.get(el) !== v) { this.cache.set(el, v); el.innerHTML = v; } }

  mute(): void { this.game.applyPrefs({ muted: !this.game.prefs.muted }); this.toast(this.game.prefs.muted ? 'Ses kapalı' : 'Ses açık'); }
  /** Ayar penceresini açar/kapatır; kapatılacak açık pencere varsa true. */
  settings(open: boolean): boolean {
    const s = $('settings'), was = !s.hidden;
    s.hidden = !open; $('bMute').setAttribute('aria-expanded', String(open));
    return was;
  }
  prefs(p: Prefs): void {
    $('bMute').classList.toggle('off', p.muted || p.volume === 0);
    $<HTMLInputElement>('sVol').value = String(p.volume); $('sVolN').textContent = `%${p.volume}`;
    $<HTMLInputElement>('sMute').checked = p.muted; $<HTMLInputElement>('sShake').checked = p.shake;
  }
  private alarmT = 0;
  alarm(on: boolean): void { this.alarmT = on ? ALERT.iconSeconds : 0; $('alarm').hidden = !on; }
  private breakT = 0;
  get breakOpen(): boolean { return this.breakT > 0; }
  /** Kırık hat bildirimi: tıkla ya da H. */
  broken(on: boolean): void {
    this.breakT = on ? BREAK.notice : 0; $('hat').hidden = !on;
    if (on) $('hatT').textContent = `${BUILDINGS[FACTIONS[this.game.faction].buildings.pipe].name} koptu`;
  }
  /** Tek satırlık ipucu; her tür maç başına bir kez, sırayla. */
  hint(k: HintKind): void { if (!this.seen.has(k)) { this.seen.add(k); this.queue.push(k); } }
  private hints(dt: number): void {
    const e = $('ipucu');
    if (this.game.paused || this.game.menu) return;
    if (this.hintT > 0 && (this.hintT -= dt) > 0) return;
    const k = this.queue.shift();
    e.classList.toggle('show', !!k);
    if (k) { e.textContent = hintText(k, this.game.faction === 'mizan', this.game.input.touch); this.hintT = TIP_SECONDS; }
  }
  /** Oyun `menu` boyunca durur; duraklatma ve hız ayarı değişmediğinden kapanınca kaldığı gibi sürer. */
  help(open: boolean): void {
    const d = $<HTMLDialogElement>('help');
    this.game.menu = open;
    if (open && !d.open) d.showModal(); else if (!open) d.close();
  }
  toast(msg: string, bad = false): void {
    const t = $('toast');
    t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
    this.toastT = 2.6;
  }
  danger(): void { const e = $('edge'); e.classList.add('show'); setTimeout(() => e.classList.remove('show'), 260); }
  marquee(r: { x: number; y: number; w: number; h: number } | null): void {
    const m = $('marquee');
    m.style.display = r ? 'block' : 'none';
    if (r) Object.assign(m.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
  }
  over(win: boolean): void {
    const g = this.game, s = g.sim;
    const st = s.stats, me = g.team, foe = me === 0 ? 1 : 0, f = FACTIONS[g.faction], n = (v: number): string => Math.round(v).toLocaleString('tr-TR');
    this.settings(false); this.alarm(false); this.broken(false); $('ipucu').classList.remove('show');
    $('over').className = win ? 'win' : 'loss';
    $('overT').textContent = win ? 'Zafer' : 'Yenilgi';
    $('overS').textContent = `${win ? 'Rakip ana üs yıkıldı' : 'Ana üssün yıkıldı'}. ${MAPS[g.setup.map].name} · ${AI_LEVELS[g.setup.ai].name} · seed ${g.setup.seed}`;
    const rival = FACTIONS[s.factions[foe]], rows: [string, string, string][] = [
      [`Toplanan ${f.main === rival.main ? f.main : `${f.main} / ${rival.main}`}`, n(st.gathered[me].main), n(st.gathered[foe].main)],
      ['Toplanan Dem', n(st.gathered[me].dem), n(st.gathered[foe].dem)],
      ['Üretilen birim', n(st.trained[me]), n(st.trained[foe])],
      ['Kaybedilen birim', n(st.lost[me]), n(st.lost[foe])],
      ['Alınan yükseltme', n(s.upgrades[me].size), n(s.upgrades[foe].size)],
      ['Kırdığı boru / kanal', n(st.pipesBroken[me]), n(st.pipesBroken[foe])],
    ];
    $('overBig').innerHTML = `<div><dt>Maç süresi</dt><dd>${clock(s.time)}</dd></div><div><dt>Tekleme</dt><dd>${n(st.misfires)}</dd></div>`;
    $('overRows').innerHTML = `<tr><td></td><th scope="col">${f.name} (sen)</th><th scope="col">${rival.name}</th></tr>` + rows.map((r) => `<tr><th scope="row">${r[0]}</th><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('');
    $<HTMLDialogElement>('over').showModal();
  }

  /** İmleç altındaki düğmenin açıklaması; kaynak değiştikçe kendini yeniler. */
  private tip(): void {
    const t = $('tip'), c = this.cmds[this.tipI];
    if (!c) { t.style.display = 'none'; return; }
    const sig = `${c.title}|${c.desc}|${c.blocked}`;
    if (t.style.display === 'block' && t.dataset.sig === sig) return;
    t.dataset.sig = sig;
    const f = FACTIONS[this.game.faction];
    t.replaceChildren();
    const h = document.createElement('b');
    h.textContent = `${c.title} (${c.key})`;
    t.append(h, c.desc);
    if (c.cost) t.append(document.createElement('br'), `${f.mainIcon} ${c.cost.main}   ◆ ${c.cost.dem}`);
    if (c.blocked) { const w = document.createElement('div'); w.style.color = '#ff9a80'; w.textContent = c.blocked; t.append(w); }
    t.style.display = 'block';
    const r = $('cmds').children[this.tipI]!.getBoundingClientRect();
    t.style.left = Math.min(r.left, innerWidth - 340) + 'px';
  }

  update(dt: number): void {
    const { game } = this, { sim, team } = game, res = sim.res[team], inc = sim.income[team], pop = sim.pop(team);
    this.text($('main'), String(Math.floor(res.main))); this.text($('dem'), String(Math.floor(res.dem)));
    this.text($('mainInc'), `+${fmt(inc.main)}/sn`); this.text($('demInc'), `+${fmt(inc.dem)}/sn`);
    this.text($('pop'), `${pop.used}/${pop.cap}`);
    $('pop').parentElement!.classList.toggle('low', pop.used >= pop.cap);
    let hot = 0;
    for (const u of sim.units) if (u.def.mechanical && u.inter.active && sim.entityVisible(team, u)) hot++;
    this.text($('mis'), String(sim.stats.misfires)); this.text($('misNow'), hot ? `${hot} girişimde` : '');
    $('misWrap').classList.toggle('hot', hot > 0);
    this.text($('clock'), clock(sim.time));
    document.body.classList.toggle('paused', game.paused && sim.winner === null);
    $('bPause').classList.toggle('on', game.paused);
    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => b.classList.toggle('on', !game.paused && Number(b.dataset.speed) === game.speed));
    this.storm();
    // Süresi dolunca ya da oyuncu kamerayı oraya getirince uyarı kalkar.
    if (this.alarmT > 0 && ((!game.paused && (this.alarmT -= dt) <= 0) || (game.lastAttack && game.inView(game.lastAttack.x, game.lastAttack.z)))) this.alarm(false);
    if (this.toastT > 0 && (this.toastT -= dt) <= 0) $('toast').className = '';
    if (this.breakT > 0 && ((!game.paused && !game.menu && (this.breakT -= dt) <= 0) || !game.liveBreaks().length)) this.broken(false);
    this.hints(dt);
    this.info();
    this.commands();
    this.goals();
    this.html($('groups'), game.groups.map((g, i) => ({ i, n: g.filter((id) => sim.unit(id)).length })).filter((g) => g.n).map((g) => `<button data-g="${g.i}">${g.i + 1} · ${g.n}</button>`).join(''));
  }

  private storm(): void {
    const s = this.game.sim.storm, t = this.game.sim.time, e = $('storm');
    e.hidden = s.phase === 'calm';
    if (e.hidden) return;
    const on = s.phase === 'active', left = Math.max(0, (on ? s.endAt : s.startAt) - t);
    e.classList.toggle('on', on);
    this.text($('stormT'), on ? 'Dem Fırtınası' : 'Dem Fırtınası yaklaşıyor');
    this.text($('stormN'), clock(Math.ceil(left)));
    $('stormB').style.transform = `scaleX(${(on ? left / STORM.seconds : 1 - left / STORM.warn).toFixed(3)})`;
  }

  private info(): void {
    const { game } = this, el = $('info'), sel = game.selected();
    if (!sel.length) {
      const idle = game.sim.units.filter((u) => u.team === game.team && u.def.role === 'worker' && u.order.t === 'idle').length;
      this.html(el, `<div class="txt"><h3>${FACTIONS[game.faction].name}</h3><p>${game.input.touch ? 'Birime dokunup seç, gideceği yere dokun. Basılı tutup sürükle: kutu.' : 'Seçim yok. Birimleri kutuyla seç, sağ tıkla yolla.'}</p><p class="${idle ? 'warn' : ''}">${idle ? `${idle} işçi boşta${game.input.touch ? '' : ' — F ile seç'}` : 'Tüm işçiler çalışıyor'}</p></div>`);
      return;
    }
    if (sel.length === 1) {
      const e = sel[0]!, hp = Math.max(0, Math.ceil(e.hp));
      const own = e.team === game.team;
      this.html(el, `<img src="${this.icons[e.kind]}" alt=""><div class="txt"><h3>${e.def.name}</h3><div class="hp"><i style="width:${Math.round((e.hp / e.def.hp) * 100)}%"></i></div><div class="stat">${hp}/${e.def.hp} can${e.type === 'unit' ? ` · ${e.def.damage} hasar · ${e.def.armor} zırh${e.def.armor > UNITS[e.kind].armor ? ' ▲' : ''}` : ''}</div>${e.type === 'unit' ? this.unitLine(e) : this.buildingLine(e, own)}</div>`);
      return;
    }
    const by = new Map<string, number>(), active = game.activeKind();
    for (const k of game.subgroups()) by.set(k, 0);
    for (const e of sel) by.set(e.kind, (by.get(e.kind) ?? 0) + 1);
    const jam = sel.filter((e) => e.def.mechanical && e.inter.active).length;
    this.html(el, `<div class="txt"><div class="many">${[...by].map(([k, n]) => `<button data-kind="${k}" class="${by.size > 1 && k === active ? 'act' : ''}" title="${nameOf(k)}"><img src="${this.icons[k]}" alt=""><b>${n}</b></button>`).join('')}</div><p class="${jam ? 'warn' : ''}">${jam ? `ϟ ${jam} birim teklemede` : by.size > 1 ? `${sel.length} birim · ${game.input.touch ? '' : 'Tab: '}${nameOf(active!)}` : `${sel.length} birim seçili`}</p></div>`);
  }
  private unitLine(u: Unit): string {
    if (u.def.gas) {
      const pipe = this.game.sim.field.groundedAt(u.x, u.z), jam = u.inter.active ? ` · ϟ tekleme %${Math.round(u.inter.misfireChance * 100)}` : '';
      return `<p class="${u.cooling || jam ? 'warn' : pipe ? 'ok' : ''}">Gaz %${Math.floor(u.gas)}${u.cooling ? ` · soğuyor (%${GAS.restart})` : ''}${pipe ? ` · topraklama: dolum +%${Math.round((GAS.pipeBonus - 1) * 100)}` : ''}${jam}</p>${jam || u.cooling ? '' : `<p>${u.def.desc}</p>`}`;
    }
    const heal = SUPPORT.aid[u.kind];
    if (heal && u.team === this.game.team) {
      const n = u.aid.length, wait = Math.ceil(u.rodAt - this.game.sim.time), work = u.kind === 'paratoner' ? 'tamir ediliyor' : 'iyileştiriliyor';
      return `${u.kind === 'paratoner' ? `<p class="${wait > 0 ? 'warn' : 'ok'}">${wait > 0 ? `Direk doluyor: ${wait} sn` : 'Yıldırım emmeye hazır'}</p>` : ''}<p class="${n ? 'ok' : ''}">${n ? `${n} birim ${work} (+${heal.hp}/sn)` : u.kind === 'paratoner' ? 'Çatışma dışındaki makineleri tamir eder' : 'Yakında yaralı yok. Sönümlemeyi yarıya indirir.'}</p>`;
    }
    const storm = this.game.sim.storm.level > 0.5;
    if (storm && u.def.mechanical && !u.def.offNetMisfire && !this.game.sim.field.groundedAt(u.x, u.z)) return `<p class="warn">Dem Fırtınası, boru ağı dışında: tekleme %${Math.round(u.inter.misfireChance * 100)}${u.inter.active ? ` · ateş hızı −%${Math.round((1 - u.inter.rate) * 100)}` : ''}</p>`;
    if (u.def.offNetMisfire && !u.inter.grounded) return `<p class="warn">ϟ Boru ağı dışında: tekleme %${Math.round(u.inter.misfireChance * 100)}. Hattı cepheye uzat.</p>`;
    if (u.kind === 'arif' && this.game.sim.field.groundedAt(u.x, u.z)) return `<p class="warn">Boru alanı: büyü beklemesi +%${+((CASTING.dampedCooldown - 1) * 100 * this.game.sim.dampK(u)).toFixed(1)}, saldırı hızı −%${+(DAMPENING.attackSlow * 100 * this.game.sim.dampK(u)).toFixed(1)}</p>`;
    if (u.damped) return `<p class="warn">Sönümleme: saldırı hızı −%${+(DAMPENING.attackSlow * 100 * this.game.sim.dampK(u)).toFixed(1)}, Dem alanı −%${+(DAMPENING.fieldShrink * 100 * this.game.sim.dampK(u)).toFixed(1)}${u.calm ? ' · Şifacı koruyor' : ''}</p>`;
    if (u.def.mechanical && u.inter.active)
      return `<p class="warn">ϟ Tekleme %${Math.round(u.inter.misfireChance * 100)} · ateş hızı −%${Math.round((1 - u.inter.rate) * 100)}${u.inter.grounded ? ' · boru ağı koruyor' : ''}</p>`;
    if (u.def.mechanical && u.inter.grounded) return '<p class="ok">Basınç alanında: tekleme riski yarıya iner</p>';
    if (u.def.range > 2 && this.game.sim.map.heightAt(u.x, u.z) >= HIGH_GROUND.sightAbove) return '<p class="ok">Yüksek zemin: alçaktakine +%15 menzil ve hasar, +2 görüş</p>';
    const o = u.order.t;
    return `<p>${o === 'build' ? 'İnşa ediyor' : o === 'repair' ? 'Tamir ediyor' : u.def.desc}</p>`;
  }
  private buildingLine(b: Building, own: boolean): string {
    if (!b.done) return `<p class="${this.game.sim.assignedWorkers(b.id).length ? '' : 'warn'}">Şantiye %${Math.floor(b.progress * 100)}${this.game.sim.assignedWorkers(b.id).length ? '' : ' · işçi bekliyor'}</p>`;
    let s = '';
    if (b.def.mechanical && b.inter.active) s += `<p class="warn">ϟ Dem girişimi: üretim −%${Math.round((1 - b.inter.rate) * 100)}</p>`;
    if (!own) return s + `<p>${b.def.desc}</p>`;
    if (b.def.weapon) s += `<p class="${b.linked && b.def.weapon.linkedRate > 1 ? 'ok' : ''}">${b.def.weapon.damage} hasar · ${b.def.weapon.range} menzil${b.def.weapon.linkedRate > 1 ? (b.linked ? ' · hatta bağlı, +%25 hız' : ' · hatta bitişik kurulursa +%25 hız') : ''}</p>`;
    else if (b.def.role === 'extractor') s += b.linked ? '<p class="ok">Hatta bağlı: +8 Dem, +5 ' + FACTIONS[b.def.faction].main + ' /sn</p>' : `<p class="warn">Bağlı değil: ${FACTIONS[b.def.faction].name} Üssüne ${BUILDINGS[FACTIONS[b.def.faction].buildings.pipe].name} çek</p>`;
    else if (b.def.role === 'tech') {
      const r = b.research, got = [...this.game.sim.upgrades[b.team]];
      if (r) s += `<p class="ok">${UPGRADES[r.kind].name}: ${Math.ceil(r.left / b.inter.rate)} sn</p>`;
      if (b.queue.length) s += `<div class="queue">${b.queue.map((q) => `<img src="${this.icons[q.kind]}" alt="">`).join('')}</div>`;
      if (!r && !b.queue.length) s += `<p>${got.length === 3 ? 'Bütün yükseltmeler alındı.' : `Yükseltme ${got.length}/3. Q, W, E ile araştır.`}</p>`;
    } else if (b.queue.length) s += `<div class="queue">${b.queue.map((q) => `<img src="${this.icons[q.kind]}" alt="">`).join('')}</div>`;
    else if (!s) s = `<p>${b.def.desc}</p>`;
    return s;
  }

  private commands(): void {
    const main = FACTIONS[this.game.faction].mainIcon, box = $('cmds');
    this.cmds = [];
    for (const c of this.game.commands()) this.cmds[c.slot] = c;
    for (let i = 0; i < SLOTS; i++) {
      const c = this.cmds[i], sig = c ? [c.key, c.title, c.label, c.icon, c.cost?.main, !!c.blocked, c.short?.main, c.short?.dem, c.active, c.done, c.idle, c.auto].join('|') : '';
      if (sig === (this.cmdSig[i] ?? '')) continue;
      this.cmdSig[i] = sig;
      const b = box.children[i] as HTMLButtonElement;
      b.className = c ? [c.blocked && !c.done && 'no', c.active && 'act', c.done && 'done', c.idle && 'pasif'].filter(Boolean).join(' ') : 'bos';
      if (!c) { b.innerHTML = ''; b.removeAttribute('aria-label'); continue; }
      b.setAttribute('aria-label', c.title);
      const low = (on: boolean | undefined): string => (on ? ' class="az"' : '');
      b.innerHTML = `<span class="pic">${c.icon ? `<img src="${this.icons[c.icon]}" alt="">` : c.glyph}</span><kbd>${c.key}</kbd>${c.auto === undefined ? '' : `<em class="oto${c.auto ? '' : ' el'}">${c.auto ? 'OTO' : 'ELLE'}</em>`}<i>${c.cost ? `<u${low(c.short?.main)}>${main}${c.cost.main}</u>${c.cost.dem ? ` <s${low(c.short?.dem)}>◆${c.cost.dem}</s>` : ''}` : c.label}</i>`;
    }
    this.tip();
  }
  runKey(key: string): boolean {
    // Kart 10 Hz yenilenir; kısayol o anki seçime göre çalışmalı.
    const c = this.game.commands().find((q) => q.key === key);
    if (c) c.run();
    return !!c;
  }

  /** Kısa açılış hedefleri; tamamlanınca kaybolur. */
  private goals(): void {
    if (this.goalsDone >= 5) return;
    const { sim, team, faction } = this.game, f = FACTIONS[faction], mine = sim.buildings.filter((b) => b.team === team);
    const ext = BUILDINGS[f.buildings.extractor], pipe = BUILDINGS[f.buildings.pipe], bar = BUILDINGS[f.buildings.barracks];
    const st: [string, boolean][] = [
      [`İşçiyle Dem Gözesine ${ext.name} kur (F, Q)`, mine.some((b) => b.def.role === 'extractor')],
      [`${ext.name} → Üs arasına ${pipe.name} çek (W, sürükle)`, mine.some((b) => b.def.role === 'extractor' && b.linked)],
      [`${bar.name} kur (E) ve asker üret`, mine.some((b) => b.def.role === 'barracks' && b.done)],
      [`${BUILDINGS[f.buildings.tech].name} kur (Y) ve bir yükseltme al`, sim.upgrades[team].size > 0],
      [`Orta meydandaki Aralık Düğümü'nü tut (+${CENTER.main}/+${CENTER.dem})`, sim.center.owner === team],
      ['Karşı üssü yık', sim.winner === team],
    ];
    const now = st.findIndex((s) => !s[1]);
    this.html($('goals'), st.map((s, i) => `<li class="${s[1] ? 'ok' : i === now ? 'now' : ''}">${s[0]}</li>`).join(''));
    if (st[1]![1] && st[2]![1] && st[3]![1]) { this.goalsDone += 0.02; if (this.goalsDone >= 5) $('goals').style.display = 'none'; }
  }
}

const nameOf = (k: string): string => (k in UNITS ? UNITS[k as UnitKind].name : BUILDINGS[k as BuildingKind].name);
const fmt = (n: number): string => (Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1));
const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
