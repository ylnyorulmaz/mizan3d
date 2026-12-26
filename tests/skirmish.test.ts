/** Harita şablonları, Dem Fırtınası, zorluk seviyeleri ve maç istatistikleri. */
import { AI_LEVELS, BUILDINGS, CENTER, ECONOMY, FACTIONS, MAPS, SPELLS, STORM, UNITS, type Difficulty, type MapKind } from '../src/config/balance.ts';
import { MAP_SIZE, generateMap } from '../src/sim/MapGen.ts';
import { SimWorld, type Entity, type Team } from '../src/sim/SimWorld.ts';
import { SEED, assert, finish, msPerTick, rich, run, test } from './harness.ts';

const hit = (s: SimWorld, e: Entity, n: number, by: Team, burn: number): void => { (s as unknown as { damage(e: Entity, n: number, by: Team, burn: number): void }).damage(e, n, by, burn); };
const KINDS = Object.keys(MAPS) as MapKind[];
/** Fırtınayı hemen başlatır ve tam güce ulaştırır. */
const stormNow = (s: SimWorld): void => { s.storm.startAt = s.time + 0.1; s.storm.endAt = s.storm.startAt + STORM.seconds; run(s, STORM.fade + 0.5); assert.equal(s.storm.level, 1); };

for (const kind of KINDS) test(`Harita ${MAPS[kind].name}: yollar, gözeler, hat güzergâhı ve düğüm her tohumda çalışır`, () => {
  for (const seed of [1, 7, 42, SEED, 5551, 123456, 999999999]) {
    const s = new SimWorld({ seed, map: kind, ai: [] }), m = s.map, at = (x: number, z: number): string => `tohum ${seed}: (${x},${z})`;
    assert.equal(m.nodes.length % 2, 0);
    for (const t of [0, 1] as const) {
      const from = s.path.nearestFree(m.starts[t].x + (t ? -4 : 4), m.starts[t].z + (t ? 3 : -3))!;
      for (const g of [...m.nodes, m.starts[t ? 0 : 1], { x: CENTER.x, z: CENTER.z }].map((q) => ({ x: q.x, z: q.z }))) {
        const base = g.x === m.starts[t ? 0 : 1].x, p = s.path.find(from.x, from.z, { x0: g.x, z0: g.z, x1: g.x, z1: g.z }, base ? 3.2 : 1.6);
        assert(Math.hypot(p[p.length - 2]! - g.x, p[p.length - 1]! - g.z) <= (base ? 3.4 : 2.2), at(g.x, g.z) + ' ulaşılamadı');
      }
      // En yakın üç gözeye çıkarıcı kurulur ve üsse hat çekilebilir.
      const ring = new Set(s.ringCells(s.base(t)!)), k = FACTIONS[s.factions[t]].buildings;
      for (const n of [...m.nodes].sort((a, b) => Math.hypot(a.x - m.starts[t].x, a.z - m.starts[t].z) - Math.hypot(b.x - m.starts[t].x, b.z - m.starts[t].z)).slice(0, 3)) {
        const id = s.addBuilding(t, k.extractor, n.cx, n.cz, true).id;
        for (let i = 0; i < 4; i++) assert(m.buildable[(n.cz + (i >> 1)) * MAP_SIZE + n.cx + (i & 1)], at(n.x, n.z) + ' kurulamaz');
        s.explored[t].fill(1);
        assert(s.pipeRoute(t, s.ringCells(s.building(id)!), (x, z) => ring.has(z * MAP_SIZE + x)), at(n.x, n.z) + ' hat çekilemez');
      }
    }
    // Yürüyerek gelen birlik düğümü alır.
    const u = s.addUnit(0, 'otomat', s.path.nearestFree(m.starts[0].x + 4, m.starts[0].z - 3)!.x, m.starts[0].z - 3);
    for (const q of [...s.units]) if (q.team === 1) hit(s, q, 1e5, 0, 0);
    s.orderMove(0, [u.id], CENTER.x - 2, CENTER.z + 2);
    run(s, 90, () => s.center.owner === 0);
    assert.equal(s.center.owner, 0, `tohum ${seed}: düğüm alınamadı`);
  }
});

test('Harita şablonları birbirinden farklı, 180° simetrik; klasik harita varsayılan', () => {
  const share = (k: MapKind, f: (h: number) => boolean): number => { const m = generateMap(SEED, k); let n = 0; for (let z = 2; z < 62; z++) for (let x = 2; x < 62; x++) if (f(m.heightAt(x + 0.5, z + 0.5))) n++; return n / 3600; };
  const high = KINDS.map((k) => share(k, (h) => h > 1.4));
  assert(high[1]! > high[0]! * 1.4 && high[1]! > high[2]! * 4, `yüksek zemin ${high}`);
  assert(generateMap(SEED, 'vadi').nodes.length > generateMap(SEED, 'nehir').nodes.length);
  assert.deepEqual(generateMap(SEED).height, generateMap(SEED, 'nehir').height);
  for (const k of KINDS) { const m = generateMap(SEED, k); for (const n of m.nodes) assert(m.nodes.some((q) => Math.hypot(q.x + n.x - 64, q.z + n.z - 64) < 0.1)); }
  return `yüksek zemin %${high.map((h) => Math.round(h * 100)).join(' / %')}`;
});

test('Dem Fırtınası: takvim, uyarı, 30 sn süre, yumuşak dönüş; aynı tohumda aynı', () => {
  const log = (): [string, number][] => {
    const s = new SimWorld({ seed: SEED, ai: [] }), out: [string, number][] = [];
    run(s, 640, () => { for (const e of s.events) if (e.t.startsWith('storm')) out.push([e.t, s.time]); s.events.length = 0; return false; });
    return out;
  };
  const a = log(), of = (t: string): number[] => a.filter((e) => e[0] === t).map((e) => e[1]);
  assert.deepEqual(a, log());
  const w = of('stormWarn'), b = of('stormStart'), e = of('stormEnd');
  assert(b.length >= 3);
  for (let i = 0; i < e.length; i++) {
    assert(Math.abs(b[i]! - w[i]! - STORM.warn) < 0.11 && Math.abs(e[i]! - b[i]! - STORM.seconds) < 0.11);
    const gap = b[i]! - (b[i - 1] ?? 0);
    assert(gap >= STORM.every[0] - 0.1 && gap <= STORM.every[1] + 0.1, `aralık ${gap}`);
  }
  return `başlangıçlar ${b.map((t) => t.toFixed(0)).join(', ')}. sn`;
});

test('Dem Fırtınası etkileri: Dem +%25, açıkta tekleme +%6 (ağda yok), Arif beklemesi −%15; sonra normale döner', () => {
  const s = new SimWorld({ seed: SEED, playerFaction: 'mizan', ai: [] });
  for (const q of [...s.units]) hit(s, q, 1e5, 0, 0);
  const n = s.map.nodes[0]!; s.addBuilding(0, 'sondaj', n.cx, n.cz, true);
  const m = s.map.nodes[3]!; s.addBuilding(1, 'mabet', m.cx, m.cz, true);
  const base = s.base(0)!, p = s.addBuilding(0, 'boru', base.cx + base.def.size, base.cz, true);
  const inside = s.addUnit(0, 'tufekci', p.x + 1.5, p.z), open = s.addUnit(0, 'tufekci', 32, 38), arif = s.addUnit(1, 'arif', 44, 32);
  run(s, 1);
  assert(p.linked && inside.inter.grounded && !open.inter.grounded);
  const dem0 = [s.income[0].dem, s.income[1].dem];
  const drain = (): number => { arif.spells.fireball = 5; const t = s.time; run(s, 1); return (5 - arif.spells.fireball) / (s.time - t); };
  const cd0 = drain();
  assert.equal(open.inter.misfireChance, 0);
  stormNow(s);
  assert(Math.abs(s.income[0].dem / dem0[0]! - 1.25) < 1e-6 && Math.abs(s.income[1].dem / dem0[1]! - 1.25) < 1e-6);
  assert(Math.abs(open.inter.misfireChance - 0.06) < 1e-9 && inside.inter.misfireChance === 0);
  const k = cd0 / drain();
  assert(Math.abs(k - 0.85) < 0.005, `bekleme ×${k}`);
  run(s, 40, () => s.storm.phase === 'calm');
  const mid = open.inter.misfireChance;
  assert(mid > 0.04, 'etki bir anda kesilmemeli');
  run(s, STORM.fade + 0.2);
  assert.equal(s.storm.level, 0); assert.equal(open.inter.misfireChance, 0); assert.deepEqual([s.income[0].dem, s.income[1].dem], dem0);
  return `Dem ${dem0[0]} → ${dem0[0]! * 1.25}, Ateş Topu ${SPELLS.fireball.cooldown} → ${(SPELLS.fireball.cooldown * k).toFixed(1)} sn`;
});

/** Rakibi etkisiz tek AI: yalnızca zorluğun kendi davranışı ölçülür. */
const profile = (level: Difficulty) => {
  const s = new SimWorld({ seed: SEED, playerFaction: 'mizan', ai: [1], difficulty: level });
  const r = { ext2: Infinity, center: Infinity, contact: Infinity, army5: 0, raids: 0 };
  // Oyuncunun bağlı bir hattı olsun; üsse dokunulamasın ki maç bitmesin.
  const n = s.map.nodes[0]!, base = s.base(0)!, ring = new Set(s.ringCells(base));
  const ext = s.addBuilding(0, 'sondaj', n.cx, n.cz, true);
  for (const c of s.pipeRoute(0, s.ringCells(ext), (x, z) => ring.has(z * MAP_SIZE + x))!) s.addBuilding(0, 'boru', c.cx, c.cz, true);
  for (const b of s.buildings) if (b.team === 0) b.def = { ...b.def, hp: 1e6 }, b.hp = 1e6;
  run(s, 420, () => {
    s.events.length = 0;
    if (r.ext2 === Infinity && s.buildings.filter((b) => b.team === 1 && b.def.role === 'extractor').length > 1) r.ext2 = s.time;
    if (r.center === Infinity && s.center.owner === 1) r.center = s.time;
    if (r.contact === Infinity && s.units.some((u) => u.team === 1 && u.def.role !== 'worker' && Math.hypot(u.x - base.x, u.z - base.z) < 14)) r.contact = s.time;
    if (Math.abs(s.time - 300) < 0.02) r.army5 = s.units.filter((u) => u.team === 1 && u.def.role !== 'worker').length + s.stats.lost[1];
    if (s.tickCount % 10 === 0 && s.units.some((u) => u.team === 1 && u.order.t === 'attack' && s.building(u.order.id)?.def.role === 'pipe')) r.raids++;
    return false;
  });
  return r;
};

test('Zorluk: Çırak geç ve küçük, Acımasız hızlı genişler, meydanı erken alır ve hatları hedefler', () => {
  const c = profile('cirak'), u = profile('usta'), a = profile('acimasiz');
  assert(a.ext2 < u.ext2 && u.ext2 < c.ext2, 'genişleme'); assert(a.center <= u.center && u.center < c.center, 'meydan');
  assert(c.contact > u.contact + 60, 'ilk temas'); assert(a.army5 > u.army5 && u.army5 > c.army5, 'ordu'); assert(a.raids > u.raids && a.raids > c.raids, 'sabotaj');
  assert.deepEqual(AI_LEVELS.usta.cfg, {});
  const f = (k: keyof typeof a): string => [c, u, a].map((r) => (r[k] === Infinity ? '–' : Math.round(r[k]))).join('/');
  return `Çırak/Usta/Acımasız: 2. çıkarıcı ${f('ext2')} sn, meydan ${f('center')} sn, temas ${f('contact')} sn, 5. dk ordu ${f('army5')}, hat saldırısı ${f('raids')}`;
});

test('Zorluk gücü: Usta Çırağı, Acımasız Ustayı çoğunlukla yener', () => {
  const duel = (lo: Difficulty, hi: Difficulty, seeds: number[]): number => {
    let w = 0;
    for (const [i, seed] of seeds.entries()) {
      const hiTeam = (i % 2) as Team, s = new SimWorld({ seed, map: KINDS[i % 3]!, playerFaction: i % 4 < 2 ? 'mizan' : 'emanet', ai: [0, 1], difficulty: hiTeam ? [lo, hi] : [hi, lo] });
      run(s, 1300, () => { s.events.length = 0; return s.winner !== null; });
      if (s.winner === hiTeam) w++;
    }
    return w;
  };
  const a = duel('cirak', 'usta', [1, 2, 3, 4]), b = duel('usta', 'acimasiz', [1, 2, 3, 4, 5, 6, 7, 8]);
  assert(a >= 4 && b >= 5, `${a}/4, ${b}/8`);
  return `Usta ${a}/4, Acımasız ${b}/8`;
});

test('İstatistikler: toplanan kaynak, üretilen, kaybedilen, kırılan hat', () => {
  const s = new SimWorld({ seed: SEED, ai: [] }), base = s.base(0)!;
  rich(s);
  run(s, 10);
  assert(Math.abs(s.stats.gathered[0].main - s.income[0].main * 10) < 0.5);
  s.train(0, base.id, 'worker'); run(s, UNITS[FACTIONS.mizan.units.worker].time + 1);
  assert.equal(s.stats.trained[0], 1);
  hit(s, s.units.find((u) => u.team === 0)!, 1e5, 1, 0);
  const p = s.addBuilding(0, 'boru', base.cx + base.def.size, base.cz, true), q = s.addBuilding(0, 'boru', base.cx + base.def.size, base.cz + 1, true);
  run(s, 0.1); hit(s, p, 1e5, 1, 0); s.demolish(0, q.id);
  assert.deepEqual([s.stats.lost, s.stats.pipesBroken], [[1, 0], [0, 1]], 'kendi sökümü sayılmaz');
  assert(ECONOMY && BUILDINGS.boru);
});

test('Saldırı uyarısı: başka bölgedeki yeni saldırı 5 sn beklemez', () => {
  const s = new SimWorld({ seed: SEED, ai: [] }), a = s.addUnit(0, 'otomat', 20, 40), b = s.addUnit(0, 'otomat', 40, 40), n = (): number => s.events.filter((e) => e.t === 'alert' && e.team === 0).length;
  hit(s, a, 1, 1, 0); run(s, 1.5); hit(s, a, 1, 1, 0); assert.equal(n(), 1);
  hit(s, b, 1, 1, 0); assert.equal(n(), 2);
  assert(s.events.some((e) => e.t === 'alert' && Math.hypot(e.x - b.x, e.z - b.z) < 1));
});

test('Performans: 120 birimlik savaş + fırtına, üç haritada < 1 ms/tik', () => KINDS.map((map) => {
  const avg = msPerTick(() => {
  const s = new SimWorld({ seed: SEED, map, ai: [] });
  for (let i = 0; i < 60; i++) {
    s.addUnit(0, (['otomat', 'tufekci', 'kivilcim', 'batarya'] as const)[i % 4]!, 25 + (i % 10), 37 + Math.floor(i / 10));
    s.addUnit(1, (['muhafiz', 'sahit', 'arif', 'golem'] as const)[i % 4]!, 30 + (i % 10), 22 + Math.floor(i / 10));
  }
  for (const u of s.units) { const p = s.path.nearestFree(u.x, u.z)!; u.x = p.x; u.z = p.z; }
  s.storm.startAt = 1; s.storm.endAt = 31;
  for (const t of [0, 1] as const) s.orderMove(t, s.units.filter((u) => u.team === t).map((u) => u.id), 32, 32, true);
  return s;
  });
  assert(avg < 1, `${map} ${avg}`);
  return `${MAPS[map].name} ${avg.toFixed(2)} ms`;
}).join(', '));

finish();
