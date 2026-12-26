import { AI_LEVELS, FACTIONS, MAPS, SIM_DT, type Difficulty, type Faction, type MapKind } from '../config/balance.ts';
import { SceneManager } from '../render/SceneManager.ts';
import { generateMap } from '../sim/MapGen.ts';
import { SimWorld } from '../sim/SimWorld.ts';
import { paintMap } from './Minimap.ts';
import { SEED_MAX, lastSetup, randomSeed, startMatch, type MatchSetup } from './setup.ts';

const SIDES: Record<Faction, { tags: string; desc: string }> = {
  mizan: { tags: 'Sanayi · Buhar · Boru Ağı', desc: 'Hattını cepheye uzat, makineleri ağında koru.' },
  emanet: { tags: 'Dem · Büyü · Rezonans', desc: 'Dem alanınla makineleri tekletip büyüyle dağıt.' },
};
/** Gösteri maçı bu ana kadar hızlı ilerletilir ki harita canlı görünsün. */
const WARM = 150;

/** Açılış ekranı: arkada iki yapay zekânın oynadığı canlı harita, önde maç kurulumu. */
export class Lobby {
  sim!: SimWorld;
  scene!: SceneManager;
  readonly perf = { frames: 0, cpu: 0, sim: 0 };
  readonly setup: MatchSetup = { ...lastSetup() };
  private canvas: HTMLCanvasElement;
  private quality: number | null;
  private acc = 0; private last = 0; private t = 0; private rebuildT = 0;
  private still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private el = document.getElementById('lobby') as HTMLFormElement;

  constructor(canvas: HTMLCanvasElement, quality: number | null) {
    this.canvas = canvas; this.quality = quality;
    document.body.classList.add('lobby');
    this.build();
    this.form(this.scene.icons(['mizanUssu', 'emanetUssu']));
    window.addEventListener('resize', () => this.scene.resize());
  }
  start(): void { this.last = performance.now(); requestAnimationFrame(this.frame); }

  /** Seçilen harita için gösteri maçını baştan kurar; eski WebGL bağlamı tümüyle bırakılır. */
  private build(): void {
    if (this.scene) {
      this.scene.dispose();
      const c = this.canvas.cloneNode() as HTMLCanvasElement;
      this.canvas.replaceWith(c); this.canvas = c;
    }
    const { map, seed, side } = this.setup;
    this.sim = new SimWorld({ seed, map, playerFaction: side, ai: [0, 1], reveal: true });
    this.scene = new SceneManager(this.canvas, this.sim, 0, this.quality);
    this.scene.shakeOn = false;
    this.scene.fow.reveal();
    this.scene.zoom = this.scene.zoomGoal = 12;
    this.acc = 0;
  }

  private frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    const c0 = performance.now(), dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now; this.t += dt;
    if (this.rebuildT > 0 && (this.rebuildT -= dt) <= 0) this.build();
    const { sim, scene } = this;
    // Isınma kare başına ~5 ms ile sınırlı: arayüz takılmaz.
    if (sim.time < WARM) { while (sim.time < WARM && performance.now() - c0 < 5) sim.tick(); sim.events.length = 0; }
    else { this.acc += dt; while (this.acc >= SIM_DT) { sim.tick(); this.acc -= SIM_DT; } }
    if (sim.winner !== null && !this.rebuildT) this.rebuildT = 4;
    for (const e of sim.events) scene.handle(e);
    sim.events.length = 0;
    // Üsler ve meydan arasında süzülen yavaş tur; panel solda kaldığı için hedef sağa kaydırılır.
    const a = this.still ? 0.6 : this.t * 0.045;
    scene.lookAt(32 + Math.sin(a) * 15, 32 - Math.sin(a) * 13 + Math.sin(a * 2.3) * 5);
    if (innerWidth > 900) scene.pan(-scene.zoom * (innerWidth / innerHeight) * 0.3, 0);
    scene.render(this.acc / SIM_DT, dt, dt, { selection: new Set(), hover: 0, paused: false, showBars: false, place: null });
    this.perf.frames++; this.perf.cpu += performance.now() - c0;
  };

  private form(icons: Record<string, string>): void {
    const { el, setup } = this;
    const radio = (name: string, value: string, body: string): string => `<label><input type="radio" name="${name}" value="${value}"${setup[name as 'side'] === value ? ' checked' : ''}><span>${body}</span></label>`;
    const fill = (id: string, html: string): void => { document.getElementById(id)!.innerHTML = html; };
    fill('lSide', (['mizan', 'emanet'] as const).map((s) => radio('side', s, `<img src="${icons[s === 'mizan' ? 'mizanUssu' : 'emanetUssu']}" alt=""><b>${FACTIONS[s].name}</b><i>${SIDES[s].tags}</i><small>${SIDES[s].desc}</small>`)).join(''));
    fill('lAi', (Object.keys(AI_LEVELS) as Difficulty[]).map((k) => radio('ai', k, `<b>${AI_LEVELS[k].name}</b><small>${AI_LEVELS[k].desc}</small>`)).join(''));
    fill('lMap', (Object.keys(MAPS) as MapKind[]).map((k) => radio('map', k, `<em data-map="${k}"></em><b>${MAPS[k].name}</b><small>${MAPS[k].desc}</small>`)).join(''));
    const seed = el.elements.namedItem('seed') as HTMLInputElement;
    seed.value = String(setup.seed); seed.max = String(SEED_MAX);
    this.thumbs();
    el.addEventListener('input', () => {
      const d = new FormData(el), before = `${setup.map}${setup.seed}${setup.side}`;
      setup.side = d.get('side') as Faction; setup.ai = d.get('ai') as Difficulty; setup.map = d.get('map') as MapKind;
      const n = Number(d.get('seed')), was = setup.seed;
      if (seed.value && seed.validity.valid) setup.seed = n;
      if (setup.seed !== was) this.thumbs();
      // Yazarken her tuşta yeniden kurma.
      if (before !== `${setup.map}${setup.seed}${setup.side}`) this.rebuildT = 0.35;
    });
    document.getElementById('lRandom')!.onclick = () => { seed.value = String(randomSeed()); el.dispatchEvent(new Event('input')); };
    el.addEventListener('submit', (e) => {
      e.preventDefault();
      // Boş bırakılan tohum: rastgele harita.
      startMatch({ ...setup, seed: seed.value ? setup.seed : randomSeed() });
    });
  }
  private thumbs(): void {
    for (const e of this.el.querySelectorAll<HTMLElement>('[data-map]')) e.replaceChildren(paintMap(generateMap(this.setup.seed, e.dataset.map as MapKind), null));
  }
}
