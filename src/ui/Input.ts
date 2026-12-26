import type { Game } from '../Game.ts';

const DRAG = 5, EDGE = 10;
/** Dokunmatik: kaydırma eşiği (px), basılı tutma süresi (ms), parmak için geniş seçim payı. */
const SLOP = 12, HOLD = 380, FAT = 1.5;

/** Fare/klavye → oyun komutları. */
export class Input {
  private game: Game;
  private keys = new Set<string>();
  private down: { x: number; y: number; button: number } | null = null;
  private mid: { x: number; y: number } | null = null;
  private inside = false; private overHud = false;
  private lastClick = { t: 0, id: 0 };
  private lastGroup = { t: 0, g: -1 };
  /** Son kullanılan işaretçi parmak mı? */
  touch = matchMedia('(pointer: coarse)').matches;
  private fingers = new Map<number, { x: number; y: number }>();
  /** Tek parmak hareketi: bekliyor → kaydırma | kutu | nişan. */
  private tap: { id: number; x: number; y: number; kind: 'wait' | 'pan' | 'box' | 'aim'; timer: number; t0: number } | null = null;
  mx = innerWidth / 2; my = innerHeight / 2;

  constructor(canvas: HTMLCanvasElement, game: Game) {
    this.game = game;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => this.pointerDown(canvas, e));
    window.addEventListener('pointermove', (e) => this.pointerMove(e));
    window.addEventListener('pointerup', (e) => this.pointerUp(e));
    window.addEventListener('pointercancel', () => { this.down = this.mid = null; game.hud.marquee(null); });
    window.addEventListener('pointercancel', (e) => { this.fingers.delete(e.pointerId); this.endTap(); });
    document.body.classList.toggle('touch', this.touch);
    window.addEventListener('pointerdown', (e) => { this.touch = e.pointerType === 'touch'; document.body.classList.toggle('touch', this.touch); }, true);
    // iOS: sayfa yakınlaştırma hareketi oyuna karışmasın.
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    document.addEventListener('pointerleave', () => { this.inside = false; });
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); game.scene.zoomBy(Math.exp(Math.sign(e.deltaY) * Math.min(120, Math.abs(e.deltaY)) * 0.0013)); }, { passive: false });
    window.addEventListener('keydown', (e) => this.keyDown(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.inside = false; });
    window.addEventListener('pointerdown', () => game.audio.unlock(), true);
    window.addEventListener('keydown', () => game.audio.unlock(), true);
  }

  get shift(): boolean { return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'); }

  // ───────────── Dokunmatik ─────────────
  private endTap(): void { if (this.tap) clearTimeout(this.tap.timer); this.tap = null; this.game.hud.marquee(null); }
  private touchDown(e: PointerEvent): void {
    const g = this.game, x = e.clientX, y = e.clientY;
    this.fingers.set(e.pointerId, { x, y });
    if (this.fingers.size > 1) { this.endTap(); g.placeAbort(); return; }
    this.mx = x; this.my = y;
    if (g.mode.t === 'place') g.placeDown(false);
    const aim = g.mode.t !== 'normal';
    this.tap = { id: e.pointerId, x, y, t0: e.timeStamp, kind: aim ? 'aim' : 'wait', timer: aim ? 0 : window.setTimeout(() => {
      // Basılı tutma: sürüklenirse kutu seçimi, kaldırılırsa sağ tık karşılığı.
      if (this.tap?.kind === 'wait') { this.tap.kind = 'box'; g.hud.marquee({ x: x - 22, y: y - 22, w: 44, h: 44 }); }
    }, HOLD) };
  }
  /** Kare gecikince zamanlayıcı parmaktan önce çalışabilir: basılı tutmaya olay saati karar verir. */
  private early(e: PointerEvent): void { const t = this.tap; if (t?.kind === 'box' && e.timeStamp - t.t0 < HOLD) { t.kind = 'wait'; this.game.hud.marquee(null); } }
  private touchMove(e: PointerEvent): void {
    const g = this.game, p = this.fingers.get(e.pointerId);
    if (!p) return;
    const x = e.clientX, y = e.clientY, k = g.scene.unitsPerPixel;
    if (this.fingers.size === 2) {
      // İki parmak: ortalama kayma + aralık oranı kadar yakınlaştırma.
      const o = [...this.fingers.entries()].find(([id]) => id !== e.pointerId)![1], a = Math.hypot(p.x - o.x, p.y - o.y), b = Math.hypot(x - o.x, y - o.y);
      if (a > 20 && b > 20) g.scene.zoomBy(a / b);
      g.scene.pan((-(x - p.x) * k) / 2, ((y - p.y) * k) / 2);
    }
    const dx = x - p.x, dy = y - p.y, t = this.tap;
    p.x = x; p.y = y;
    if (!t || t.id !== e.pointerId) return;
    this.mx = x; this.my = y;
    this.early(e);
    if (t.kind === 'wait' && Math.hypot(x - t.x, y - t.y) > SLOP) { clearTimeout(t.timer); t.kind = 'pan'; g.scene.pan(-(x - t.x) * k, (y - t.y) * k); return; }
    if (t.kind === 'pan') g.scene.pan(-dx * k, dy * k);
    if (t.kind === 'box' && Math.hypot(x - t.x, y - t.y) > SLOP) g.hud.marquee({ x: Math.min(x, t.x), y: Math.min(y, t.y), w: Math.abs(x - t.x), h: Math.abs(y - t.y) });
  }
  private touchUp(e: PointerEvent): void {
    if (!this.fingers.delete(e.pointerId)) return;
    this.early(e);
    const t = this.tap, g = this.game, x = e.clientX, y = e.clientY;
    this.endTap();
    if (!t || t.id !== e.pointerId || t.kind === 'pan') return;
    this.mx = x; this.my = y;
    const hit = g.scene.pickEntity(x, y, FAT), p = g.scene.pickGround(x, y);
    if (g.mode.t === 'place') { g.placeUp(false); return; }
    if (g.mode.t === 'attack') { g.attackMove(p.x, p.z, hit); return; }
    if (g.mode.t === 'cast') { g.castAt(p.x, p.z, hit); return; }
    if (t.kind === 'box') {
      if (Math.hypot(x - t.x, y - t.y) > SLOP) g.boxSelect(t.x, t.y, x, y, false);
      else if (hit) g.commandEntity(hit); else g.commandGround(p.x, p.z);
      return;
    }
    const now = e.timeStamp;
    if (hit && hit.id === this.lastClick.id && now - this.lastClick.t < 400) g.selectSameKind(hit);
    else g.tapAt(hit, p.x, p.z);
    this.lastClick = { t: now, id: hit?.id ?? 0 };
  }

  private pointerDown(canvas: HTMLCanvasElement, e: PointerEvent): void {
    if (e.pointerType === 'touch') { this.touchDown(e); return; }
    this.mx = e.clientX; this.my = e.clientY;
    const g = this.game;
    if (e.button === 1) { e.preventDefault(); this.mid = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); return; }
    if (e.button === 2) {
      if (g.mode.t !== 'normal') { g.cancelMode(); return; }
      const t = g.scene.pickEntity(e.clientX, e.clientY);
      if (t) g.commandEntity(t); else { const p = g.scene.pickGround(e.clientX, e.clientY); g.commandGround(p.x, p.z); }
      return;
    }
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    this.down = { x: e.clientX, y: e.clientY, button: 0 };
    if (g.mode.t === 'place') g.placeDown(e.shiftKey);
  }

  private pointerMove(e: PointerEvent): void {
    if (e.pointerType === 'touch') { this.inside = false; this.touchMove(e); return; }
    this.mx = e.clientX; this.my = e.clientY; this.inside = true;
    this.overHud = !!(e.target as HTMLElement).closest?.('#card, #mini, #alarm, #hat, .chip, .popup, #groups, dialog');
    const g = this.game;
    if (this.mid) {
      const k = g.scene.unitsPerPixel;
      g.scene.pan(-(e.clientX - this.mid.x) * k, (e.clientY - this.mid.y) * k);
      this.mid = { x: e.clientX, y: e.clientY };
      return;
    }
    if (this.down && g.mode.t === 'normal') {
      const x = Math.min(this.down.x, e.clientX), y = Math.min(this.down.y, e.clientY), w = Math.abs(e.clientX - this.down.x), h = Math.abs(e.clientY - this.down.y);
      g.hud.marquee(w > DRAG || h > DRAG ? { x, y, w, h } : null);
    }
  }

  private pointerUp(e: PointerEvent): void {
    if (e.pointerType === 'touch') { this.touchUp(e); return; }
    if (e.button === 1) { this.mid = null; return; }
    const d = this.down, g = this.game;
    if (e.button !== 0 || !d) return;
    this.down = null;
    g.hud.marquee(null);
    if (g.mode.t === 'place') { g.placeUp(e.shiftKey); return; }
    if (g.mode.t === 'attack') { const p = g.scene.pickGround(e.clientX, e.clientY); g.attackMove(p.x, p.z, g.scene.pickEntity(e.clientX, e.clientY)); return; }
    if (g.mode.t === 'cast') { const p = g.scene.pickGround(e.clientX, e.clientY); g.castAt(p.x, p.z, g.scene.pickEntity(e.clientX, e.clientY)); return; }
    if (Math.abs(e.clientX - d.x) > DRAG || Math.abs(e.clientY - d.y) > DRAG) { g.boxSelect(d.x, d.y, e.clientX, e.clientY, e.shiftKey); return; }
    const t = g.scene.pickEntity(e.clientX, e.clientY), now = e.timeStamp;
    if (t && t.id === this.lastClick.id && now - this.lastClick.t < 350) g.selectSameKind(t);
    else g.clickSelect(t, e.shiftKey);
    this.lastClick = { t: now, id: t?.id ?? 0 };
  }

  private keyDown(e: KeyboardEvent): void {
    const g = this.game, c = e.code;
    // Yardım penceresi aynı tuşla kapanır; oyun kaldığı hızla sürer.
    if (g.menu && (c === 'F1' || e.key === '?')) { e.preventDefault(); g.hud.help(false); return; }
    if (g.menu || g.sim.winner !== null || e.target instanceof HTMLInputElement) return;
    this.keys.add(c);
    if (e.altKey || e.metaKey) return;
    if (e.key === '?') { e.preventDefault(); g.hud.help(true); return; }
    const digit = /^Digit([1-3])$/.exec(c);
    if (digit) {
      const i = Number(digit[1]) - 1;
      // Chrome Ctrl+rakamı sekme değiştirmeye ayırabilir; Shift+rakam eşdeğerdir.
      if (e.ctrlKey || e.shiftKey) g.assignGroup(i);
      else {
        const now = performance.now();
        g.recallGroup(i, this.lastGroup.g === i && now - this.lastGroup.t < 350);
        this.lastGroup = { t: now, g: i };
      }
      e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.repeat && !c.startsWith('Arrow')) { if (c === 'Space') e.preventDefault(); return; }
    switch (c) {
      case 'Space': e.preventDefault(); g.togglePause(); return;
      case 'Escape': if (g.hud.settings(false)) return; if (g.mode.t !== 'normal') g.cancelMode(); else g.selection.clear(); return;
      case 'Tab': e.preventDefault(); g.cycleSubgroup(e.shiftKey ? -1 : 1); return;
      case 'KeyH': g.focusAttack(); return;
      case 'F1': e.preventDefault(); g.hud.help(true); return;
      case 'KeyM': g.hud.mute(); return;
      case 'KeyF': g.selectIdleWorker(); return;
      case 'KeyG': g.selectArmy(); return;
      case 'KeyX': case 'Delete': g.hud.runKey('X'); return;
      case 'KeyQ': case 'KeyW': case 'KeyE': case 'KeyR': case 'KeyT': case 'KeyY': case 'KeyA': case 'KeyS': case 'KeyC': if (g.selection.size) g.hud.runKey(c.slice(3)); return;
    }
    if (c.startsWith('Arrow')) e.preventDefault();
  }

  /** Sürekli kamera kaydırma. */
  update(dt: number): void {
    const g = this.game, k = this.keys, free = g.selection.size === 0 && g.mode.t === 'normal';
    if (g.menu) return;
    let r = 0, u = 0;
    if (k.has('ArrowLeft') || (free && k.has('KeyA'))) r--;
    if (k.has('ArrowRight') || (free && k.has('KeyD'))) r++;
    if (k.has('ArrowUp') || (free && k.has('KeyW'))) u++;
    if (k.has('ArrowDown') || (free && k.has('KeyS'))) u--;
    if (this.inside && !this.overHud && !this.down && !this.mid && g.edgeScroll) {
      if (this.mx <= EDGE) r--; else if (this.mx >= innerWidth - EDGE) r++;
      if (this.my <= EDGE) u++; else if (this.my >= innerHeight - EDGE) u--;
    }
    if (!r && !u) return;
    const s = (g.scene.zoom * 1.5 * dt) / Math.hypot(r, u);
    g.scene.pan(r * s, u * s);
  }
}
