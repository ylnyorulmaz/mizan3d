import './ui/style.css';
import { Game } from './Game.ts';
import { Lobby } from './ui/Lobby.ts';
import { fromUrl } from './ui/setup.ts';

// Lobi: parametresiz açılış. Doğrudan maç: ?side=emanet · &ai=cirak|usta|acimasiz · &map=nehir|ikiz|vadi · &seed=42 · ?q=0..3 (kaliteyi sabitle)
const q = new URLSearchParams(location.search);
const quality = q.has('q') ? Math.min(3, Math.max(0, Number(q.get('q')) || 0)) : null;
const canvas = document.getElementById('view') as HTMLCanvasElement;

try {
  const game = q.has('side') ? new Game(canvas, fromUrl(q), quality) : new Lobby(canvas, quality);
  game.start();
  document.documentElement.classList.add('hazir');
  // Konsol ve otomatik doğrulama için.
  Object.assign(window, { mizan: game });
} catch (e) {
  console.error(e);
  document.getElementById('yukleT')!.textContent = 'Oyun başlatılamadı: tarayıcıda WebGL2 kapalı olabilir.';
}
