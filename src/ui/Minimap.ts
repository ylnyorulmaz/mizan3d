import { ALERT, BREAK, CENTER, type Faction } from '../config/balance.ts';
import { MAP_SIZE, WATER_Y, type GameMap } from '../sim/MapGen.ts';
import type { Game } from '../Game.ts';

const S = MAP_SIZE;

/** Kuşbakışı arazi; `factions` null ise iki üs de nötr çizilir (lobi önizlemesi). */
export function paintMap(m: GameMap, factions: Faction[] | null): HTMLCanvasElement {
  const c = document.createElement('canvas'), K = 2, N = S * K;
  c.width = c.height = N;
  const g = c.getContext('2d')!, img = g.createImageData(N, N);
  const mz = m.starts[factions?.[0] === 'emanet' ? 1 : 0], em = m.starts[factions?.[0] === 'emanet' ? 0 : 1];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = (i + 0.5) / K, z = (j + 0.5) / K, h = m.heightAt(x, z);
    let col = [118, 172, 74];
    if (m.trailAt(x, z) > 0.5) col = [168, 146, 88];
    if (Math.hypot(x - mz.x, z - mz.z) < 8) col = factions ? [150, 92, 62] : [214, 150, 74];
    if (Math.hypot(x - em.x, z - em.z) < 8) col = factions ? [168, 154, 168] : [214, 150, 74];
    if (m.sandAt(x, z) > 0.5) col = [222, 184, 124];
    if (h < WATER_Y) col = h < -0.8 ? [38, 62, 132] : [62, 158, 164];
    else if (h > 1.4) col = [158, 198, 104];
    else if (!m.walkable[Math.floor(z) * S + Math.floor(x)]) col = [92, 88, 80];
    if (!factions && m.nodes.some((n) => Math.hypot(x - n.x, z - n.z) < 1.7)) col = [95, 245, 234];
    img.data.set([col[0]!, col[1]!, col[2]!, 255], (j * N + i) * 4);
  }
  g.putImageData(img, 0, 0);
  return c;
}

/** Kamera yönüyle hizalı (45° döndürülmüş) interaktif minimap. */
export class Minimap {
  private g: CanvasRenderingContext2D;
  private terrain: HTMLCanvasElement;
  private fog: HTMLCanvasElement;
  private fogData: ImageData;
  private n: number;
  private alerts: { x: number; z: number; t: number }[] = [];
  private game: Game;

  constructor(canvas: HTMLCanvasElement, game: Game) {
    this.game = game;
    this.g = canvas.getContext('2d')!;
    this.n = canvas.width;
    this.terrain = paintMap(game.sim.map, game.sim.factions);
    this.fog = document.createElement('canvas');
    this.fog.width = this.fog.height = S;
    this.fogData = new ImageData(S, S);

    let panning = false;
    const at = (e: PointerEvent): { x: number; z: number } => {
      const r = canvas.getBoundingClientRect();
      const sx = ((e.clientX - r.left) / r.width - 0.5) * S, sy = ((e.clientY - r.top) / r.height - 0.5) * S;
      // sx = (x−z)/2, sy = (x+z)/2 − S/2
      return { x: sy + S / 2 + sx, z: sy + S / 2 - sx };
    };
    canvas.addEventListener('pointerdown', (e) => {
      const p = at(e);
      if (e.button === 0) { panning = true; canvas.setPointerCapture(e.pointerId); game.scene.lookAt(p.x, p.z); }
      if (e.button === 2) game.commandGround(p.x, p.z);
    });
    canvas.addEventListener('pointermove', (e) => { if (panning) { const p = at(e); game.scene.lookAt(p.x, p.z); } });
    canvas.addEventListener('pointerup', () => { panning = false; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  alert(x: number, z: number): void { this.alerts.push({ x, z, t: 0 }); }

  draw(dt: number): void {
    const { g, n } = this, { sim, team, scene } = this.game, k = n / S / 2;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, n, n);
    // Dünya (x,z) → ekran: kameranın sağ/yukarı eksenleri.
    g.setTransform(k, k, -k, k, n / 2, 0);
    g.imageSmoothingEnabled = true;
    g.drawImage(this.terrain, 0, 0, S, S);
    const d = this.fogData.data, ex = sim.explored[team], vi = sim.visible[team];
    for (let i = 0; i < S * S; i++) { d[i * 4] = 30; d[i * 4 + 1] = 18; d[i * 4 + 2] = 52; d[i * 4 + 3] = vi[i] ? 0 : ex[i] ? 120 : 245; }
    this.fog.getContext('2d')!.putImageData(this.fogData, 0, 0);
    g.drawImage(this.fog, 0, 0);
    for (const q of sim.map.nodes) if (ex[q.cz * S + q.cx]) { g.fillStyle = '#5ff5ea'; g.fillRect(q.x - 0.9, q.z - 0.9, 1.8, 1.8); }
    const own = '#ffb02e', foe = '#ff4a3c', c = sim.center;
    // Aralık Düğümü: sahibinin renginde halka + ele geçirme yayı
    g.lineWidth = 1.3; g.strokeStyle = c.owner === -1 ? '#fff4dc' : c.owner === team ? own : foe;
    g.beginPath(); g.arc(CENTER.x, CENTER.z, CENTER.radius, 0, 7); g.stroke();
    if (c.owner !== -1) { g.globalAlpha = 0.35; g.fillStyle = g.strokeStyle; g.fill(); g.globalAlpha = 1; }
    if (c.taker !== -1) { g.lineWidth = 1.6; g.strokeStyle = c.taker === team ? own : foe; g.beginPath(); g.arc(CENTER.x, CENTER.z, CENTER.radius + 1.8, 0, (c.progress / CENTER.seconds) * Math.PI * 2); g.stroke(); }
    for (const b of sim.buildings) {
      if (!scene.entities.isSeen(b)) continue;
      g.fillStyle = b.team === team ? own : foe;
      const p = b.def.role === 'pipe' ? 0 : 0.4;
      g.globalAlpha = b.done ? 1 : 0.55;
      g.fillRect(b.cx - p, b.cz - p, b.def.size + p * 2, b.def.size + p * 2);
    }
    g.globalAlpha = 1;
    for (const u of sim.units) {
      if (!sim.entityVisible(team, u)) continue;
      const s = u.def.role === 'tank' ? 1.7 : 1.35;
      g.fillStyle = this.game.selection.has(u.id) ? '#ffffff' : u.team === team ? own : foe;
      g.fillRect(u.x - s / 2, u.z - s / 2, s, s);
    }
    g.lineWidth = 0.45; g.strokeStyle = 'rgba(255,255,255,.9)';
    g.beginPath();
    scene.viewCorners().forEach((c, i) => (i ? g.lineTo(c.x, c.z) : g.moveTo(c.x, c.z)));
    g.closePath(); g.stroke();
    for (let i = this.alerts.length - 1; i >= 0; i--) {
      const a = this.alerts[i]!;
      a.t += dt;
      if (a.t > 3.6) { this.alerts.splice(i, 1); continue; }
      // Yanıp sönen kırmızı halka
      const q = (a.t * 1.7) % 1;
      g.strokeStyle = `rgba(255,50,30,${1 - q * 0.8})`; g.lineWidth = 1;
      g.beginPath(); g.arc(a.x, a.z, 1.5 + q * 5, 0, 7); g.stroke();
    }
    // Kırılan hat: 5 sn parlak, yanıp sönen halka.
    for (const b of this.game.breaks) if (b.t < BREAK.ring) {
      const q = (b.t * 1.6) % 1;
      g.lineWidth = 1.5; g.strokeStyle = `rgba(255,226,120,${0.55 + 0.45 * Math.sin(b.t * 13)})`; g.beginPath(); g.arc(b.x, b.z, 2.4, 0, 7); g.stroke();
      g.lineWidth = 1.1; g.strokeStyle = `rgba(255,110,40,${1 - q})`; g.beginPath(); g.arc(b.x, b.z, 2.4 + q * 5, 0, 7); g.stroke();
    }
    // Son saldırı noktası: H ile gidilene ya da süresi dolana dek kırmızı ünlem
    const la = this.game.lastAttack;
    if (la && sim.time - la.t < ALERT.iconSeconds) {
      g.save(); g.translate(la.x, la.z); g.rotate(-Math.PI / 4);
      g.fillStyle = '#ff3a26'; g.strokeStyle = '#fff'; g.lineWidth = 0.35; g.beginPath(); g.moveTo(0, -3); g.lineTo(2.7, 1.8); g.lineTo(-2.7, 1.8); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#fff'; g.fillRect(-0.3, -1.4, 0.6, 1.7); g.fillRect(-0.3, 0.7, 0.6, 0.6); g.restore();
    }
    g.lineWidth = 0.9; g.strokeStyle = 'rgba(246,189,122,.85)'; g.strokeRect(0.4, 0.4, S - 0.8, S - 0.8);
  }
}
