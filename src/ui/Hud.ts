import { AI_LEVELS, ALERT, BUILDINGS, CENTER, CASTING, DAMPENING, FACTIONS, GAS, HIGH_GROUND, MAPS, STORM, UNITS, type BuildingKind, type Cost, type UnitKind } from '../config/balance.ts';
import type { Building, Unit } from '../sim/SimWorld.ts';
import type { Game } from '../Game.ts';
import type { Prefs } from './prefs.ts';
import { gotoLobby, startMatch } from './setup.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

export interface Command {
  key: string; label: string; title: string; desc: string; icon?: string; glyph?: string;
  cost?: Cost; blocked?: string | null; active?: boolean; run: () => void;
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
  private cmds: Command[] = [];
  private cmdSig = '';
  private goalsDone = 0;

  constructor(game: Game, icons: Record<string, string>) {
    this.game = game; this.icons = { ...icons, ...spellIcons() };
    const f = FACTIONS[game.faction];
    $('mainIcon').textContent = f.mainIcon;
    $('main').parentElement!.title = f.main;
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
    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => { b.onclick = () => { game.speed = Number(b.dataset.speed); game.paused = false; }; });
    document.querySelectorAll<HTMLButtonElement>('[data-go]').forEach((b) => { b.onclick = () => {
      const s = game.setup;
      if (b.dataset.go === 'lobby') gotoLobby(); else startMatch(b.dataset.go === 'swap' ? { ...s, side: s.side === 'mizan' ? 'emanet' : 'mizan' } : s);
    }; });
    // Esc maç sonu ekranını kapatıp oyuncuyu çıkışsız bırakmasın.
    $('over').addEventListener('cancel', (e) => e.preventDefault());
    // Düğmeler odağı çalıp SPACE'i tetiklemesin.
    document.addEventListener('pointerup', (e) => { if ((e.target as HTMLElement).closest?.('button, input') && !document.querySelector('dialog[open]')) (document.activeElement as HTMLElement | null)?.blur(); });
    const box = $('cmds');
    box.onclick = (e) => { const b = (e.target as HTMLElement).closest('button'); if (b) this.cmds[Number(b.dataset.i)]?.run(); };
    box.onpointerover = (e) => { const b = (e.target as HTMLElement).closest('button'); if (b) this.tip(b, this.cmds[Number(b.dataset.i)]); };
    box.onpointerleave = () => { $('tip').style.display = 'none'; };
    $('info').onclick = (e) => { const b = (e.target as HTMLElement).closest('button'); if (b?.dataset.kind) game.filterSelection(b.dataset.kind); };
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
    this.settings(false); this.alarm(false);
    $('over').className = win ? 'win' : 'loss';
    $('overT').textContent = win ? 'Zafer' : 'Yenilgi';
    $('overS').textContent = `${win ? 'Rakip ana üs yıkıldı' : 'Ana üssün yıkıldı'}. ${MAPS[g.setup.map].name} · ${AI_LEVELS[g.setup.ai].name} · seed ${g.setup.seed}`;
    const rival = FACTIONS[s.factions[foe]], rows: [string, string, string][] = [
      [`Toplanan ${f.main === rival.main ? f.main : `${f.main} / ${rival.main}`}`, n(st.gathered[me].main), n(st.gathered[foe].main)],
      ['Toplanan Dem', n(st.gathered[me].dem), n(st.gathered[foe].dem)],
      ['Üretilen birim', n(st.trained[me]), n(st.trained[foe])],
      ['Kaybedilen birim', n(st.lost[me]), n(st.lost[foe])],
      ['Kırdığı boru / kanal', n(st.pipesBroken[me]), n(st.pipesBroken[foe])],
    ];
    $('overBig').innerHTML = `<div><dt>Maç süresi</dt><dd>${clock(s.time)}</dd></div><div><dt>Tekleme</dt><dd>${n(st.misfires)}</dd></div>`;
    $('overRows').innerHTML = `<tr><td></td><th scope="col">${f.name} (sen)</th><th scope="col">${rival.name}</th></tr>` + rows.map((r) => `<tr><th scope="row">${r[0]}</th><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('');
    $<HTMLDialogElement>('over').showModal();
  }

  private tip(b: HTMLElement, c: Command | undefined): void {
    const t = $('tip');
    if (!c) return;
    const f = FACTIONS[this.game.faction];
    t.replaceChildren();
    const h = document.createElement('b');
    h.textContent = `${c.title} (${c.key})`;
    t.append(h, c.desc);
    if (c.cost) t.append(document.createElement('br'), `${f.mainIcon} ${c.cost.main}   ◆ ${c.cost.dem}`);
    if (c.blocked) { const w = document.createElement('div'); w.style.color = '#ff9a80'; w.textContent = c.blocked; t.append(w); }
    t.style.display = 'block';
    const r = b.getBoundingClientRect();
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
      this.html(el, `<div class="txt"><h3>${FACTIONS[game.faction].name}</h3><p>Seçim yok. Birimleri kutuyla seç, sağ tıkla yolla.</p><p class="${idle ? 'warn' : ''}">${idle ? `${idle} işçi boşta — F ile seç` : 'Tüm işçiler çalışıyor'}</p></div>`);
      return;
    }
    if (sel.length === 1) {
      const e = sel[0]!, hp = Math.max(0, Math.ceil(e.hp));
      const own = e.team === game.team;
      this.html(el, `<img src="${this.icons[e.kind]}" alt=""><div class="txt"><h3>${e.def.name}</h3><div class="hp"><i style="width:${Math.round((e.hp / e.def.hp) * 100)}%"></i></div><div class="stat">${hp}/${e.def.hp} can${e.type === 'unit' ? ` · ${e.def.damage} hasar · ${e.def.armor} zırh` : ''}</div>${e.type === 'unit' ? this.unitLine(e) : this.buildingLine(e, own)}</div>`);
      return;
    }
    const by = new Map<string, number>(), active = game.activeKind();
    for (const k of game.subgroups()) by.set(k, 0);
    for (const e of sel) by.set(e.kind, (by.get(e.kind) ?? 0) + 1);
    const jam = sel.filter((e) => e.def.mechanical && e.inter.active).length;
    this.html(el, `<div class="txt"><div class="many">${[...by].map(([k, n]) => `<button data-kind="${k}" class="${by.size > 1 && k === active ? 'act' : ''}" title="${nameOf(k)}"><img src="${this.icons[k]}" alt=""><b>${n}</b></button>`).join('')}</div><p class="${jam ? 'warn' : ''}">${jam ? `ϟ ${jam} birim teklemede` : by.size > 1 ? `${sel.length} birim · Tab: ${nameOf(active!)}` : `${sel.length} birim seçili`}</p></div>`);
  }
  private unitLine(u: Unit): string {
    if (u.def.gas) {
      const pipe = this.game.sim.field.groundedAt(u.x, u.z), jam = u.inter.active ? ` · ϟ tekleme %${Math.round(u.inter.misfireChance * 100)}` : '';
      return `<p class="${u.cooling || jam ? 'warn' : pipe ? 'ok' : ''}">Gaz %${Math.floor(u.gas)}${u.cooling ? ` · soğuyor (%${GAS.restart})` : ''}${pipe ? ` · boru: dolum +%${Math.round((GAS.pipeBonus - 1) * 100)}` : ''}${jam}</p>${jam || u.cooling ? '' : `<p>${u.def.desc}</p>`}`;
    }
    const storm = this.game.sim.storm.level > 0.5;
    if (storm && u.def.mechanical && !u.def.offNetMisfire && !this.game.sim.field.groundedAt(u.x, u.z)) return `<p class="warn">Dem Fırtınası, boru ağı dışında: tekleme %${Math.round(u.inter.misfireChance * 100)}${u.inter.active ? ` · ateş hızı −%${Math.round((1 - u.inter.rate) * 100)}` : ''}</p>`;
    if (u.def.offNetMisfire && !u.inter.grounded) return `<p class="warn">ϟ Boru ağı dışında: tekleme %${Math.round(u.inter.misfireChance * 100)}. Hattı cepheye uzat.</p>`;
    if (u.kind === 'arif' && this.game.sim.field.groundedAt(u.x, u.z)) return `<p class="warn">Boru alanı: büyü beklemesi +%${Math.round((CASTING.dampedCooldown - 1) * 100)}, saldırı hızı −%${Math.round(DAMPENING.attackSlow * 100)}</p>`;
    if (u.damped) return `<p class="warn">Sönümleme: saldırı hızı −%${Math.round(DAMPENING.attackSlow * 100)}, Dem alanı −%${Math.round(DAMPENING.fieldShrink * 100)}</p>`;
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
    else if (b.queue.length) s += `<div class="queue">${b.queue.map((q) => `<img src="${this.icons[q.kind]}" alt="">`).join('')}</div>`;
    else if (!s) s = `<p>${b.def.desc}</p>`;
    return s;
  }

  private commands(): void {
    this.cmds = this.game.commands();
    const main = FACTIONS[this.game.faction].mainIcon;
    const sig = this.cmds.map((c) => `${c.key}${c.label}${c.blocked ?? ''}${c.active ? 1 : 0}`).join('|');
    if (sig === this.cmdSig) return;
    this.cmdSig = sig;
    $('tip').style.display = 'none';
    $('cmds').innerHTML = this.cmds.map((c, i) => `<button data-i="${i}" class="${c.blocked ? 'no ' : ''}${c.active ? 'act' : ''}" aria-label="${c.title}"><span class="pic">${c.icon ? `<img src="${this.icons[c.icon]}" alt="">` : c.glyph}</span><kbd>${c.key}</kbd><i>${c.cost ? `<u>${main}${c.cost.main}</u>${c.cost.dem ? ` <s>◆${c.cost.dem}</s>` : ''}` : c.label}</i></button>`).join('');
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
      [`Orta meydandaki Aralık Düğümü'nü tut (+${CENTER.main}/+${CENTER.dem})`, sim.center.owner === team],
      ['Karşı üssü yık', sim.winner === team],
    ];
    const now = st.findIndex((s) => !s[1]);
    this.html($('goals'), st.map((s, i) => `<li class="${s[1] ? 'ok' : i === now ? 'now' : ''}">${s[0]}</li>`).join(''));
    if (st[1]![1] && st[2]![1]) { this.goalsDone += 0.02; if (this.goalsDone >= 5) $('goals').style.display = 'none'; }
  }
}

const nameOf = (k: string): string => (k in UNITS ? UNITS[k as UnitKind].name : BUILDINGS[k as BuildingKind].name);
const fmt = (n: number): string => (Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1));
const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
