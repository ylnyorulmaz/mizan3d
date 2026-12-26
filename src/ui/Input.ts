import type { Game } from '../Game.ts';

const DRAG = 5, EDGE = 10;

/** Fare/klavye → oyun komutları. */
export class Input {
  private game: Game;
  private keys = new Set<string>();
  private down: { x: number; y: number; button: number } | null = null;
  private mid: { x: number; y: number } | null = null;
  private inside = false; private overHud = false;
  private lastClick = { t: 0, id: 0 };
  private lastGroup = { t: 0, g: -1 };
  mx = innerWidth / 2; my = innerHeight / 2;

  constructor(canvas: HTMLCanvasElement, game: Game) {
    this.game = game;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => this.pointerDown(canvas, e));
    window.addEventListener('pointermove', (e) => this.pointerMove(e));
    window.addEventListener('pointerup', (e) => this.pointerUp(e));
    window.addEventListener('pointercancel', () => { this.down = this.mid = null; game.hud.marquee(null); });
    document.addEventListener('pointerleave', () => { this.inside = false; });
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); game.scene.zoomBy(Math.exp(Math.sign(e.deltaY) * Math.min(120, Math.abs(e.deltaY)) * 0.0013)); }, { passive: false });
    window.addEventListener('keydown', (e) => this.keyDown(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.inside = false; });
    window.addEventListener('pointerdown', () => game.audio.unlock(), true);
    window.addEventListener('keydown', () => game.audio.unlock(), true);
  }

  get shift(): boolean { return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'); }

  private pointerDown(canvas: HTMLCanvasElement, e: PointerEvent): void {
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
    this.mx = e.clientX; this.my = e.clientY; this.inside = true;
    this.overHud = !!(e.target as HTMLElement).closest?.('#card, #mini, #alarm, .chip, .popup, #groups, dialog');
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
    if (g.menu || g.sim.winner !== null || e.target instanceof HTMLInputElement) return;
    this.keys.add(c);
    if (e.altKey || e.metaKey) return;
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
      case 'KeyQ': case 'KeyW': case 'KeyE': case 'KeyR': case 'KeyT': case 'KeyA': case 'KeyS': case 'KeyC': if (g.selection.size) g.hud.runKey(c.slice(3)); return;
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
