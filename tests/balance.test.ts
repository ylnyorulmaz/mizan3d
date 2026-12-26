/** Uzun yapay zekâ maçları: denge ve determinizm. */
import { SimWorld } from '../src/sim/SimWorld.ts';
import { assert, finish, run, test } from './harness.ts';

test('AI iki tarafı da oynar; maç sonuçlanır ve deterministiktir', () => {
  const play = (): SimWorld => { const s = new SimWorld({ seed: 7, ai: [0, 1] }); run(s, 1500, () => { s.events.length = 0; return s.winner !== null; }); return s; };
  const a = play(), b = play();
  assert.equal(a.hash(), b.hash());
  assert.equal(a.tickCount, b.tickCount);
  return `kazanan ${a.winner === null ? 'yok' : a.factions[a.winner]} @${a.time.toFixed(0)} sn, ${a.stats.misfires} tekleme, leş ${a.stats.kills}`;
});


test('AI-vs-AI denge: 8 maçta iki taraf da kazanır, ezici üstünlük yok', () => {
  const win = { mizan: 0, emanet: 0 }, log: string[] = [], used = new Set<string>();
  for (let i = 0; i < 8; i++) {
    const s = new SimWorld({ seed: 101 + (i >> 1), playerFaction: i % 2 ? 'emanet' : 'mizan', ai: [0, 1] });
    let owned = false;
    run(s, 1800, () => { s.events.length = 0; if (s.center.owner !== -1) owned = true; if (s.tickCount % 200 === 0) for (const e of [...s.units, ...s.buildings]) used.add(e.kind); return s.winner !== null; });
    assert(owned, 'düğüm hiç alınmadı');
    if (s.winner !== null) win[s.factions[s.winner]]++;
    log.push(`${s.winner === null ? '–' : s.factions[s.winner][0]}${Math.round(s.time / 60)}dk`);
  }
  for (const k of ['tazyik', 'nobet', 'batarya', 'golem', 'arif', 'kivilcim']) assert(used.has(k), `${k} hiç kurulmadı`);
  assert(win.mizan >= 2 && win.emanet >= 2, `${JSON.stringify(win)} ${log.join(' ')}`);
  return `Mizan ${win.mizan} – Emanet ${win.emanet} (${log.join(' ')})`;
});

finish();
