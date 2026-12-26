/** Bağımsız senaryo testleri: `npm test` (Node, ek kütüphane yok). */
import { SEED, assert, finish, msPerTick, rich, run, test } from './harness.ts';
import { BUILDINGS, CENTER, DAMPENING, ECONOMY, GAS, HIGH_GROUND, INTERFERENCE, RUPTURE, SPELLS, UNITS } from '../src/config/balance.ts';
import { MAP_SIZE } from '../src/sim/MapGen.ts';
import { SimWorld, type Building } from '../src/sim/SimWorld.ts';

const linkExtractor = (s: SimWorld): { ext: Building; pipes: number[] } => {
  const n = s.map.nodes[0]!;
  const r = s.place(0, s.factions[0] === 'mizan' ? 'sondaj' : 'mabet', n.cx, n.cz);
  assert(r.ok);
  const ext = s.building(r.id)!;
  return { ext, pipes: layPipes(s, ext) };
};
const layPipes = (s: SimWorld, ext: Building): number[] => {
  const base = s.base(0)!, ring = new Set(s.ringCells(base));
  const route = s.pipeRoute(0, s.ringCells(ext), (x, z) => ring.has(z * MAP_SIZE + x));
  assert(route && route.length > 1, 'hat güzergâhı yok');
  return route.map((c) => { const p = s.place(0, s.factions[0] === 'mizan' ? 'boru' : 'kanal', c.cx, c.cz); assert(p.ok); return p.id; });
};

test('Başlangıç kaynakları ve kadro', () => {
  const s = new SimWorld({ seed: SEED });
  assert.deepEqual(s.res[0], { main: 400, dem: 120 });
  for (const t of [0, 1]) {
    const roles = s.units.filter((u) => u.team === t).map((u) => u.def.role).sort();
    assert.deepEqual(roles, ['ranged', 'ranged', 'tank', 'worker', 'worker']);
    assert.equal(s.buildings.filter((b) => b.team === t).length, 1);
  }
});

test('Harita: tüm gözeler ve karşı üs her tohumda ulaşılabilir', () => {
  for (const seed of [1, 7, 42, SEED, 5551]) {
    const s = new SimWorld({ seed, ai: [] });
    const a = s.map.starts[0], from = s.path.nearestFree(a.x + 4, a.z - 3)!;
    for (const g of [...s.map.nodes, { x: s.map.starts[1].x - 4, z: s.map.starts[1].z + 3 }]) {
      const p = s.path.find(from.x, from.z, { x0: g.x, z0: g.z, x1: g.x, z1: g.z }, 1);
      const ex = p[p.length - 2]!, ez = p[p.length - 1]!;
      assert(Math.hypot(ex - g.x, ez - g.z) <= 1.01, `tohum ${seed}: (${g.x},${g.z}) ulaşılamadı, son (${ex},${ez})`);
    }
    for (const n of s.map.nodes) for (let i = 0; i < 4; i++)
      assert(s.map.buildable[(n.cz + (i >> 1)) * MAP_SIZE + n.cx + (i & 1)], `tohum ${seed}: göze ${n.id} kurulamaz`);
  }
});

test('İşçi <= 2.0 birime gelmeden inşaat ilerlemez', () => {
  const s = new SimWorld({ seed: SEED, ai: [] });
  const n = s.map.nodes[0]!, r = s.place(0, 'sondaj', n.cx, n.cz);
  assert(r.ok);
  const b = s.building(r.id)!;
  let started = false;
  run(s, 40, () => {
    const w = s.assignedWorkers(b.id)[0];
    const d = w ? s.distTo(w, b) : Infinity;
    if (b.progress > 0 && !started) { started = true; assert(d <= ECONOMY.buildReach + 0.2, `uzaklık ${d}`); }
    if (!started) assert.equal(b.progress, 0);
    return b.done;
  });
  assert(b.done, 'bina bitmedi');
  return `${s.time.toFixed(1)} sn`;
});

test('Sondaj +6 Dem; hatla +8 Dem +5 Verim; hat kırılınca bonus aynı tikte kesilir', () => {
  const s = new SimWorld({ seed: SEED, ai: [] });
  rich(s);
  const n = s.map.nodes[0]!, r = s.place(0, 'sondaj', n.cx, n.cz);
  assert(r.ok);
  const ext = s.building(r.id)!;
  run(s, 60, () => ext.done);
  s.tick();
  assert.deepEqual(s.income[0], { main: 8, dem: 6 });
  const pipes = layPipes(s, ext);
  run(s, 90, () => ext.linked);
  assert(ext.linked, 'bağlanmadı');
  s.tick();
  assert.deepEqual(s.income[0], { main: 13, dem: 8 });
  const t = s.time;
  s.demolish(0, pipes[Math.floor(pipes.length / 2)]!);
  assert.deepEqual(s.income[0], { main: 8, dem: 6 });
  return `${pipes.length} parça, ${t.toFixed(0)} sn'de bağlandı`;
});

test('Tekleme: açıkta ≈%18, boru ağında ≈%9, hız cezası %25–35', () => {
  const measure = (grounded: boolean): { rate: number; slow: number } => {
    const s = new SimWorld({ seed: SEED, ai: [] });
    rich(s);
    if (grounded) { const l = linkExtractor(s); run(s, 90, () => l.ext.linked); assert(l.ext.linked); }
    // Tüfekçiyi hattın orta parçasının yanına koy, karşısına dayanıklı bir Şahit yerleştir.
    const mid = grounded ? s.buildings.filter((b) => b.kind === 'boru')[2]! : { x: 24.5, z: 45.5 };
    const u = s.addUnit(0, 'tufekci', mid.x, mid.z), e = s.addUnit(1, 'sahit', mid.x + 2, mid.z - 2);
    for (const q of s.units.slice()) if (q !== u && q !== e) q.hp = -1;
    s.units.splice(0, s.units.length, u, e);
    run(s, 0.5);
    s.stats.misfires = 0; s.events.length = 0;
    let shots = 0, slow = 0;
    for (let i = 0; i < 90000; i++) {
      u.hp = u.def.hp; e.hp = e.def.hp; u.cd = Math.min(u.cd, 0.05);
      s.tick();
      assert(u.inter.active);
      slow = 1 - u.inter.rate;
      assert.equal(u.inter.grounded, grounded);
      for (const ev of s.events) if ((ev.t === 'shot' || ev.t === 'misfire') && ev.id === u.id) shots++;
      s.events.length = 0;
    }
    return { rate: s.stats.misfires / shots, slow };
  };
  const open = measure(false), net = measure(true);
  assert(Math.abs(open.rate - INTERFERENCE.misfireChance) < 0.012, `açık ${open.rate}`);
  assert(Math.abs(net.rate - INTERFERENCE.groundedMisfireChance) < 0.012, `ağ ${net.rate}`);
  assert(open.slow >= 0.25 && open.slow <= 0.35, `ceza ${open.slow}`);
  assert(net.slow < open.slow / 2 + 0.01);
  return `açık %${(open.rate * 100).toFixed(1)} / ceza %${(open.slow * 100).toFixed(0)}, ağ %${(net.rate * 100).toFixed(1)} / ceza %${(net.slow * 100).toFixed(0)}`;
});

test('Mabet alanı Sondaj/Kışla üretimini yavaşlatır, tek kanal yavaşlatmaz', () => {
  const s = new SimWorld({ seed: SEED, ai: [] });
  s.addBuilding(1, 'kanal', 26, 40, true);
  const u = s.addUnit(0, 'tufekci', 26.5, 41.5);
  run(s, 0.5);
  assert.equal(u.inter.active, false);
  const k = s.addBuilding(0, 'kisla', 26, 43, true);
  s.addBuilding(1, 'mabet', 29, 40, true);
  run(s, 0.5);
  assert(k.inter.active && k.inter.rate <= 0.75 && k.inter.rate >= 0.65, String(k.inter.rate));
});

test('Şahit isabeti Tüfekçiyi tekletir ve yavaşlatır', () => {
  const s = new SimWorld({ seed: SEED, ai: [] });
  const u = s.addUnit(0, 'tufekci', 25, 40), e = s.addUnit(1, 'sahit', 30, 38);
  s.orderTarget(1, [e.id], u.id);
  run(s, 6, () => u.disruptedUntil > s.time);
  assert(u.disruptedUntil > s.time);
  s.tick();
  assert(u.inter.active);
});

test('AI: 90 sn saldırmaz, ekonomisini kurar, sonra baskı yapar', () => {
  const s = new SimWorld({ seed: SEED });
  let first = -1;
  const near = (): boolean => s.units.some((u) => u.team === 1 && Math.hypot(u.x - s.map.starts[0].x, u.z - s.map.starts[0].z) < 20);
  run(s, 90, () => { assert(!near(), 'erken saldırı'); assert.equal(s.stats.kills[1], 0); return false; });
  const kinds = s.buildings.filter((b) => b.team === 1 && b.done).map((b) => b.kind);
  assert(kinds.includes('mabet') && kinds.includes('kanal') && kinds.includes('tekke'), kinds.join());
  assert(s.buildings.some((b) => b.kind === 'mabet' && b.linked), 'mabet bağlı değil');
  run(s, 150, () => { if (near()) first = s.time; return first > 0; });
  assert(first > 90, 'dalga gelmedi');
  return `ilk temas ${first.toFixed(0)} sn`;
});

test('AI üssüne yaklaşanı 90 sn dolmadan savunur', () => {
  const s = new SimWorld({ seed: SEED });
  const b = s.map.starts[1], u = s.addUnit(0, 'otomat', b.x - 9, b.z + 8);
  s.orderMove(0, [u.id], b.x - 4, b.z + 4, true);
  run(s, 30, () => u.hp < u.def.hp);
  assert(u.hp < u.def.hp && s.time < 90);
});

/** Yalnızca verilen birimleri sahada bırakır. */
const only = (s: SimWorld, ...keep: unknown[]): void => { for (let i = s.units.length - 1; i >= 0; i--) if (!keep.includes(s.units[i])) s.units.splice(i, 1); };

test('Yükseklik avantajı: +%15 menzil, +%15 hasar, +2 görüş', () => {
  const s = new SimWorld({ seed: SEED, ai: [] });
  // Plato merkezi ile hemen altındaki düzlük.
  const hi = s.map.nodes[1]!, up = s.addUnit(0, 'tufekci', hi.x, hi.z);
  let low: { x: number; z: number } | null = null;
  for (let a = 0; a < 6.28 && !low; a += 0.1) {
    const d = UNITS.tufekci.range * 1.08 + UNITS.muhafiz.radius, x = hi.x + Math.cos(a) * d, z = hi.z + Math.sin(a) * d;
    if (s.path.isFree(x, z) && s.map.heightAt(up.x, up.z) - s.map.heightAt(x, z) >= HIGH_GROUND.minDelta) low = { x, z };
  }
  assert(low);
  const foe = s.addUnit(1, 'muhafiz', low.x, low.z);
  only(s, up, foe);
  assert.equal(s.rangeOf(up, foe), UNITS.tufekci.range * 1.15);
  assert.equal(s.rangeOf(foe, up), UNITS.muhafiz.range);
  assert.equal(s.sightOf(up), UNITS.tufekci.sight + 2);
  assert.equal(s.sightOf(foe), UNITS.muhafiz.sight);
  // Temel menzilin dışındaki hedefi kımıldamadan vurur; hasar 12×1.15 − 2 zırh.
  s.stop(1, [foe.id]); foe.def = { ...foe.def, speed: 0 };
  assert(s.distTo(up, foe) > UNITS.tufekci.range);
  const x0 = up.x;
  s.orderTarget(0, [up.id], foe.id);
  run(s, 2, () => foe.hp < foe.def.hp);
  assert.equal(up.x, x0);
  assert(Math.abs(foe.def.hp - foe.hp - (UNITS.tufekci.damage * 1.15 - UNITS.muhafiz.armor)) < 1e-6);
  // Aşağıdan yukarı bonus yok.
  const a = s.addUnit(1, 'sahit', low.x, low.z);
  assert.equal(s.rangeOf(a, up), UNITS.sahit.range);
});

test('Orta meydan: 6 sn rakipsiz ele geçirme, +4/+4 gelir, çekişmede durur', () => {
  const s = new SimWorld({ seed: SEED, ai: [] });
  const u = s.addUnit(0, 'tufekci', CENTER.x - 2, CENTER.z);
  run(s, CENTER.seconds - 0.1);
  assert.equal(s.center.owner, -1);
  run(s, 0.3);
  assert.equal(s.center.owner, 0);
  assert.deepEqual(s.income[0], { main: 12, dem: 4 });
  // Rakip girince çekişme: sahiplik değişmez.
  const e = s.addUnit(1, 'muhafiz', CENTER.x + 2, CENTER.z);
  u.hp = e.hp = 1e6;
  run(s, 8);
  assert(s.center.contested); assert.equal(s.center.owner, 0);
  // Bizimki gidince rakip 6 sn'de alır; sahiplik terk edilse de sürer.
  only(s, e);
  run(s, CENTER.seconds + 0.2);
  assert.equal(s.center.owner, 1);
  assert.deepEqual([s.income[0], s.income[1]], [{ main: 8, dem: 0 }, { main: 12, dem: 4 }]);
  only(s);
  run(s, 3);
  assert.equal(s.center.owner, 1);
});

test('Sanayi sönümlemesi: boru alanı ve Otomat çevresinde Emanet −%15 saldırı, −%30 alan', () => {
  const s = new SimWorld({ seed: SEED, ai: [] });
  rich(s);
  const { ext } = linkExtractor(s);
  run(s, 90, () => ext.linked);
  const pipe = s.buildings.filter((b) => b.kind === 'boru')[3]!;
  const count = (x: number, z: number): { hits: number; damped: boolean; r: number } => {
    const a = s.addUnit(1, 'sahit', x, z), t = s.addUnit(0, 'tesisatci', x + 2.5, z);
    only(s, a, t);
    a.def = { ...a.def, speed: 0 }; t.def = { ...t.def, speed: 0 };
    s.orderTarget(1, [a.id], t.id);
    let hits = 0;
    for (let i = 0; i < 20 * 200; i++) { t.hp = 60; s.tick(); for (const e of s.events) if (e.t === 'orb') hits++; s.events.length = 0; }
    return { hits, damped: a.damped, r: s.fieldRadius(a) };
  };
  const inside = count(pipe.x, pipe.z), outside = count(32, 26.5);
  assert(inside.damped && !outside.damped);
  assert(Math.abs(inside.hits / outside.hits - (1 - DAMPENING.attackSlow)) < 0.03, `${inside.hits}/${outside.hits}`);
  assert(Math.abs(inside.r / outside.r - 0.7) < 1e-9);
  const o = s.addUnit(0, 'otomat', 32, 26.5), m = s.addUnit(1, 'muhafiz', 33.3, 26.5);
  run(s, 0.5);
  assert(m.damped && o.inter.grounded);
  return `atış ${inside.hits}/${outside.hits}`;
});

test('Hat kırma: alt hatlar anında söner, 3 sn patlama yavaşlatır; kendi sökümü patlamaz', () => {
  const s = new SimWorld({ seed: SEED, ai: [] });
  rich(s);
  const { ext, pipes } = linkExtractor(s);
  run(s, 90, () => ext.linked);
  const cut = s.building(pipes[4]!)!, near = s.addUnit(1, 'muhafiz', cut.x + 1, cut.z);
  only(s, near);
  const speed = (): number => { const x = near.x, z = near.z; s.tick(); return Math.hypot(near.x - x, near.z - z); };
  s.events.length = 0;
  s.orderTarget(1, [near.id], cut.id);
  run(s, 30, () => !s.building(cut.id));
  assert(!s.building(cut.id), 'boru yıkılmadı');
  // Yıkım tikinde: sondaj tarafındaki parçalar sönük, üs tarafı canlı.
  const lit = pipes.map((id) => s.building(id)?.linked);
  assert.deepEqual(lit, [false, false, false, false, undefined, true, true, true]);
  assert(!ext.linked && s.income[0].dem === 6);
  assert(s.events.some((e) => e.t === 'rupture'));
  assert.equal(s.hazards.length, 1);
  s.orderMove(1, [near.id], cut.x + 0.8, cut.z + 0.6);
  speed(); speed();
  s.orderMove(1, [near.id], cut.x - 9, cut.z - 6);
  const slow = speed(), t0 = s.time;
  assert(Math.abs(slow / 0.05 - near.def.speed * (1 - RUPTURE.moveSlow)) < 0.1, `hız ${slow / 0.05}`);
  run(s, 5, () => s.hazards.length === 0);
  assert(s.time - t0 <= RUPTURE.seconds && s.time - t0 > RUPTURE.seconds - 0.5);
  s.demolish(0, pipes[6]!);
  assert.equal(s.hazards.length, 0);
});

test('Raylı Batarya: ağ dışında %28 tekler, alan hasarı vurur', () => {
  const s = new SimWorld({ seed: SEED, ai: [] });
  const b = s.addUnit(0, 'batarya', 26, 32), es = [0, 1, 2].map((i) => s.addUnit(1, 'sahit', 33 + i * 0.7, 32));
  only(s, b, ...es);
  s.addUnit(0, 'tesisatci', 29, 34);
  let shots = 0, multi = 0;
  s.stats.misfires = 0;
  for (let i = 0; i < 60000; i++) {
    for (const e of es) { e.hp = 1000; e.cd = 9; } b.hp = 1e6; b.cd = Math.min(b.cd, 0.05);
    s.tick();
    for (const e of s.events) if (e.t === 'shell') shots++;
    if (es.filter((e) => e.hp < 1000).length > 1) multi++;
    s.events.length = 0;
  }
  const r = s.stats.misfires / (shots + s.stats.misfires);
  assert(Math.abs(r - 0.28) < 0.015, String(r)); assert(multi > 0);
  return `%${(r * 100).toFixed(1)}`;
});

test('Mühür Golemi: şok yakındaki makineleri anında tekletir, binaya ek hasar', () => {
  const s = new SimWorld({ seed: SEED, ai: [] });
  const g = s.addUnit(1, 'golem', 30, 28), a = s.addUnit(0, 'tufekci', 31.2, 28), b = s.addUnit(0, 'tufekci', 31.8, 28.8);
  only(s, g, a, b);
  s.orderTarget(1, [g.id], a.id);
  run(s, 3, () => a.lastMisfire > 0);
  assert(a.lastMisfire > 0 && b.lastMisfire === a.lastMisfire);
  assert(UNITS.golem.vsBuilding! > 1);
});

test('Arif — Ateş Topu: alan hasarı, binaya ek hasar, dost ateşi yok', () => {
  const s = new SimWorld({ seed: SEED, ai: [] }), f = SPELLS.fireball;
  const m = s.addUnit(1, 'arif', 36, 28), es = [0, 1, 2].map((i) => s.addUnit(0, 'tesisatci', 30 + i * 0.9, 28)), far = s.addUnit(0, 'tesisatci', 30, 32.5), ally = s.addUnit(1, 'golem', 30.9, 29.2);
  only(s, m, ally, far, ...es);
  for (const e of [...es, far, ally]) { e.hp = 1000; e.def = { ...e.def, speed: 0, damage: 0 }; e.cd = 1e9; }
  m.cd = 1e9; m.spells.chain = 1e9;
  s.stop(1, [ally.id]);
  assert.equal(s.orderCast(1, [m.id], 'fireball', 30.9, 28), null);
  let hit = false;
  run(s, 3, () => { hit ||= s.events.some((e) => e.t === 'fireBlast'); s.events.length = 0; return hit; });
  const loss = es.map((e) => 1000 - e.hp);
  assert(hit && loss.every((d) => d >= f.damage * f.edge * 0.9) && loss[1]! >= loss[0]!, loss.join());
  assert(far.hp === 1000 && ally.hp === 1000);
  assert(m.spells.fireball > f.cooldown - 2);
  assert.match(s.orderCast(1, [m.id], 'fireball', 30, 28)!, /bekleme/);
  // Bina: aynı büyü, çarpanlı hasar
  const w = new SimWorld({ seed: SEED, ai: [] }), k = w.addBuilding(0, 'tazyik', 29, 27, true), n = w.addUnit(1, 'arif', 36.5, 28), hp = k.hp;
  only(w, n); n.spells.chain = 1e9; k.def = { ...k.def, weapon: undefined };
  run(w, 5, () => { const done = w.events.some((e) => e.t === 'fireBlast'); return done; });
  assert.equal(hp - k.hp, 0 + f.damage * f.vsBuilding - 1);
  return `${loss.map((d) => d.toFixed(0)).join('/')}, bina ${hp - k.hp}`;
});

test('Arif — Zincir Yıldırım: tam 4 hedef, her makine anında tekler', () => {
  const s = new SimWorld({ seed: SEED, ai: [] }), c = SPELLS.chain;
  const m = s.addUnit(1, 'arif', 36, 28), es = (['tufekci', 'otomat', 'batarya', 'tufekci', 'tufekci'] as const).map((k, i) => s.addUnit(0, k, 32 - i * 1.6, 28));
  only(s, m, ...es);
  // Az önce teklemiş olmak zinciri engellemez.
  m.spells.fireball = m.spells.chain = 1e9; m.cd = 1e9;
  for (const e of es) { e.cd = 1e9; e.def = { ...e.def, speed: 0 }; }
  run(s, 0.4); m.spells.chain = 0; s.events.length = 0;
  es[1]!.lastMisfire = s.time;
  s.stats.misfires = 0;
  assert.equal(s.orderCast(1, [m.id], 'chain', es[0]!.x, es[0]!.z, es[0]!.id), null);
  s.tick(); const ev = s.events.find((e) => e.t === 'chain');
  assert(ev?.t === 'chain' && ev.pts.length === (1 + c.jumps) * 2);
  assert.deepEqual(es.map((e) => e.hp < e.def.hp), [true, true, true, true, false]);
  assert.deepEqual(es.map((e) => e.lastMisfire === s.time), [true, true, true, true, false]);
  assert.deepEqual(es.map((e) => e.disruptedUntil > s.time), [true, true, true, true, false]);
  assert.equal(s.stats.misfires, 4);
  assert(es[0]!.def.hp - es[0]!.hp > es[3]!.def.hp - es[3]!.hp);
});

test('Arif: emirsiz otomatik büyü; boru alanında bekleme +%20', () => {
  const s = new SimWorld({ seed: SEED, ai: [] });
  const m = s.addUnit(1, 'arif', 36, 28), es = [0, 1, 2].map((i) => s.addUnit(0, 'tufekci', 31 + i * 0.8, 28));
  only(s, m, ...es);
  for (const e of es) { e.hp = 1e5; e.cd = 1e9; } m.hp = 1e5;
  const seen = new Set<string>();
  run(s, 3, () => { for (const e of s.events) seen.add(e.t); return false; });
  assert(seen.has('fireball') && seen.has('chain'));
  const cool = (piped: boolean): number => {
    const w = new SimWorld({ seed: SEED, ai: [] }), base = w.base(0)!;
    if (piped) w.addBuilding(0, 'boru', base.cx + 4, base.cz, true);
    const u = w.addUnit(1, 'arif', base.cx + 5.5, base.cz + 0.5);
    only(w, u); u.def = { ...u.def, damage: 0, speed: 0 }; run(w, 0.3);
    assert.equal(w.field.groundedAt(u.x, u.z), piped);
    u.spells.fireball = 1e9; u.spells.chain = SPELLS.chain.cooldown;
    const t0 = w.time; run(w, 12, () => u.spells.chain <= 0);
    return w.time - t0;
  };
  const a = cool(false), b = cool(true);
  assert(Math.abs(a - 8) < 0.11 && Math.abs(b - 9.6) < 0.11, `${a} ${b}`);
  return `${a.toFixed(1)} → ${b.toFixed(1)} sn`;
});

test('Kıvılcım Arabası — gaz: 3,5 sn alev, soğuma, %35te yeniden ateş; boruda dolum +%40', () => {
  const s = new SimWorld({ seed: SEED, ai: [] }), c = s.addUnit(0, 'kivilcim', 30, 28);
  const es = [2.2, 3.4].map((d) => s.addUnit(1, 'muhafiz', 30 + d, 28)), side = s.addUnit(1, 'murit', 30, 31);
  only(s, c, side, ...es);
  c.spells.firewall = 1e9; c.def = { ...c.def, speed: 0 };
  for (const e of [...es, side]) { e.hp = 1e5; e.cd = 1e9; e.def = { ...e.def, speed: 0, radius: 0.3 }; }
  s.orderTarget(0, [c.id], es[0]!.id);
  run(s, 1, () => c.flameAt > 0); const t0 = s.time;
  run(s, 6, () => c.cooling); const burn = s.time - t0;
  assert(Math.abs(burn - GAS.max / GAS.drain) < 0.15, `alev ${burn}`);
  assert(s.events.some((e) => e.t === 'gasEmpty') && es.every((e) => e.hp < 1e5 && e.damped) && side.hp === 1e5, 'şerit');
  const t1 = s.time; let sprayed = false;
  run(s, 6, () => { if (c.cooling && c.flameAt > t1) sprayed = true; return !c.cooling; });
  const cool = s.time - t1;
  assert(!sprayed && Math.abs(cool - GAS.restart / GAS.regen) < 0.15, `soğuma ${cool}`);
  run(s, 0.2); assert(c.flameAt > t1 + cool - 0.01, 'yeniden ateş');
  const fill = (piped: boolean): number => {
    const w = new SimWorld({ seed: SEED, ai: [] }), b = w.base(0)!;
    if (piped) w.addBuilding(0, 'boru', b.cx + 4, b.cz, true);
    const u = w.addUnit(0, 'kivilcim', b.cx + 5.5, b.cz + 0.5); only(w, u); run(w, 0.3); u.gas = 10; run(w, 2);
    return u.gas - 10;
  };
  const r = fill(true) / fill(false);
  assert(Math.abs(r - 1.4) < 0.01, String(r));
  return `alev ${burn.toFixed(2)} sn, soğuma ${cool.toFixed(2)} sn, boru ×${r.toFixed(2)}`;
});

test('Kıvılcım Arabası — Kor Duvarı: dar şerit yakar, binaya ek hasar, gaz ve süre', () => {
  const s = new SimWorld({ seed: SEED, ai: [] }), f = SPELLS.firewall, c = s.addUnit(0, 'kivilcim', 28, 28);
  // Atış yönü +x: duvar z boyunca uzanır.
  const line = [-1.2, 0, 1.2].map((o) => s.addUnit(1, 'murit', 33.5, 28 + o)), out = [s.addUnit(1, 'murit', 31, 28), s.addUnit(1, 'murit', 33.5, 31.5)], ally = s.addUnit(0, 'tufekci', 33.5, 28.6);
  only(s, c, ally, ...line, ...out);
  for (const e of [...line, ...out, ally]) { e.hp = 1000; e.cd = 1e9; e.def = { ...e.def, speed: 0, damage: 0 }; }
  c.def = { ...c.def, range: 0.1, speed: 0 };
  assert.equal(s.orderCast(0, [c.id], 'firewall', 33.5, 28), null);
  s.tick(); assert(Math.abs(c.gas - (GAS.max - f.gas)) < 1);
  let start = 0; run(s, 3, () => { if (s.fires.length && !start) start = s.time; return s.fires.length === f.shells; });
  assert.equal(new Set(s.fires.map((p) => p.group)).size, 1);
  c.spells.firewall = 1e9;
  run(s, 6, () => s.fires.length === 0);
  const loss = line.map((e) => 1000 - e.hp), full = (f.seconds / f.tick) * f.damage;
  assert(loss.every((d) => Math.abs(d - full) <= f.damage * 1.5), loss.join());
  assert(out.every((e) => e.hp === 1000) && ally.hp === 1000);
  assert(s.time - start < f.seconds + f.stagger * f.shells + 0.3);
  const w = new SimWorld({ seed: SEED, ai: [] }), b = w.addBuilding(1, 'mabet', w.map.nodes[2]!.cx, w.map.nodes[2]!.cz, true), hp = b.hp;
  only(w); w.fires.push({ id: 1, group: 1, team: 0, x: b.x, z: b.z, until: 1 }); run(w, 1.2);
  assert.equal(Math.round((hp - b.hp) / (f.damage * f.vsBuilding - 1)), 3);
  return `${loss.join('/')} hasar`;
});

test('Kıvılcım Arabası: Zincir Yıldırım ve Dem alanı alevi 0,6 sn keser', () => {
  const s = new SimWorld({ seed: SEED, ai: [] }), c = s.addUnit(0, 'kivilcim', 30, 28), e = s.addUnit(1, 'murit', 32.5, 28), m = s.addUnit(1, 'arif', 36, 28);
  only(s, c, e, m);
  for (const u of [c, e, m]) u.hp = 1e5;
  c.spells.firewall = m.spells.fireball = m.spells.chain = 1e9; m.cd = 1e9; e.def = { ...e.def, speed: 0 };
  s.orderTarget(0, [c.id], e.id); run(s, 1);
  assert(s.time - c.flameAt < 0.06);
  m.spells.chain = 0; assert.equal(s.orderCast(1, [m.id], 'chain', c.x, c.z, c.id), null);
  run(s, 1, () => c.lastMisfire > 0); const t = c.lastMisfire, before = c.flameAt;
  assert(t > 0, 'yıldırım gelmedi');
  run(s, 2, () => c.flameAt > t + 0.01);
  const gap = c.flameAt - before;
  assert(gap >= GAS.jamSeconds - 0.01 && gap < GAS.jamSeconds + 0.15, String(gap));
  // Yoğun Dem alanında zar atılır.
  s.addBuilding(1, 'mabet', 33, 29, true); let jams = 0;
  s.events.length = 0;
  run(s, 60, () => { c.gas = 90; m.spells.chain = 1e9; jams += s.events.filter((q) => q.t === 'misfire').length; s.events.length = 0; return false; });
  assert(jams > 2, String(jams));
  return `kesinti ${gap.toFixed(2)} sn, 60 sn'de ${jams} tekleme`;
});

test('Kuleler: Tazyik hatta bitişikken +%25 atar; Nöbet Taşı güdümlü vurur ve alan yayar', () => {
  const s = new SimWorld({ seed: SEED, ai: [] });
  const rate = (piped: boolean): number => {
    const w = new SimWorld({ seed: SEED, ai: [] }), base = w.base(0)!;
    const cx = base.cx + 5, cz = base.cz;
    if (piped) w.addBuilding(0, 'boru', base.cx + 4, cz, true);
    const k = w.addBuilding(0, 'tazyik', cx, cz, true), t = w.addUnit(1, 'murit', cx + 5, cz + 1);
    only(w, t); t.def = { ...t.def, speed: 0 };
    let n = 0;
    for (let i = 0; i < 6000; i++) { t.hp = 50; w.tick(); n += w.events.filter((e) => e.t === 'shot').length; w.events.length = 0; }
    assert.equal(k.linked, piped);
    return n;
  };
  const r = rate(true) / rate(false);
  assert(Math.abs(r - 1.25) < 0.06, String(r));
  const n = s.addBuilding(1, 'nobet', 34, 26, true), u = s.addUnit(0, 'tufekci', 30, 27);
  run(s, 4, () => u.disruptedUntil > 0);
  assert(u.hp < u.def.hp && u.disruptedUntil > 0 && s.field.demAt(n.x + 4, n.z) >= INTERFERENCE.threshold);
  return `×${r.toFixed(2)}`;
});

test('Formasyon: tank önde, menzilli arkada, top en geride; üst üste yığılma yok', () => {
  const s = new SimWorld({ seed: SEED, ai: [] });
  const us = (['tufekci', 'batarya', 'otomat', 'tufekci', 'otomat', 'tufekci', 'otomat', 'batarya', 'tufekci'] as const).map((k, i) => s.addUnit(0, k, 25 + (i % 3) * 0.2, 38 + (i / 3) * 0.2));
  only(s, ...us);
  s.orderMove(0, us.map((u) => u.id), 33, 29, true);
  run(s, 20);
  const depth = (kind: string): number => { const q = us.filter((u) => u.kind === kind); return q.reduce((a, u) => a + (u.x - u.z), 0) / q.length; };
  assert(depth('otomat') > depth('tufekci') + 0.8 && depth('tufekci') > depth('batarya') + 0.8, [depth('otomat'), depth('tufekci'), depth('batarya')].join());
  for (const a of us) for (const b of us) if (a.id < b.id) assert(Math.hypot(a.x - b.x, a.z - b.z) > (a.def.radius + b.def.radius) * 0.9);
});

test('Performans: 60v60 savaşta ortalama tik', () => {
  const avg = msPerTick(() => {
  const s = new SimWorld({ seed: SEED, ai: [] });
  for (let i = 0; i < 60; i++) {
    s.addUnit(0, (['otomat', 'tufekci', 'kivilcim', 'batarya'] as const)[i % 4]!, 24 + (i % 10), 36 + Math.floor(i / 10));
    s.addUnit(1, (['muhafiz', 'sahit', 'arif', 'golem'] as const)[i % 4]!, 32 + (i % 10), 24 + Math.floor(i / 10));
  }
  for (const t of [0, 1] as const) s.orderMove(t, s.units.filter((u) => u.team === t).map((u) => u.id), 32, 32, true);
  return s;
  });
  assert(avg < 1, `ortalama ${avg}`);
  return `ort ${avg.toFixed(2)} ms`;
});

test('Config tutarlılığı', () => {
  for (const [k, d] of [...Object.entries(UNITS), ...Object.entries(BUILDINGS)]) assert.equal(k, d.kind);
});

finish();
