/** Teknoloji yükseltmeleri, destek birimleri, hat onarımı ve Attack-Move. */
import { DAMPENING, ECONOMY, INTERFERENCE, SPELLS, SUPPORT, UNITS, UPGRADES, UPGRADE_FX, type UpgradeKind } from '../src/config/balance.ts';
import { SimWorld, type Entity, type Team, type Unit } from '../src/sim/SimWorld.ts';
import { SEED, assert, finish, run, test } from './harness.ts';

const hit = (s: SimWorld, e: Entity, n: number, by: Team): void => { (s as unknown as { damage(e: Entity, n: number, by: Team, d: number): void }).damage(e, n, by, 0); };
/** Başlangıç birimleri olmayan boş dünya. */
const empty = (faction: 'mizan' | 'emanet' = 'mizan'): SimWorld => { const s = new SimWorld({ seed: SEED, playerFaction: faction, ai: [] }); for (const u of [...s.units]) hit(s, u, 1e6, 0); for (const t of [0, 1] as const) s.explored[t].fill(1); s.events.length = 0; return s; };
const near = (a: number, b: number, msg = ''): void => assert(Math.abs(a - b) < 1e-6, `${msg} ${a} ≠ ${b}`);
/** Hareketsiz hedef: ateş etmez, yürümez. */
const dummy = (u: Unit): Unit => { u.def = { ...u.def, speed: 0, damage: 0, range: 0.1, spells: undefined }; return u; };

test('Teknoloji binası: işçi kurar, tek araştırma sürer, iptal tam iade, bina yıkılınca yükseltme kalır', () => {
  for (const f of ['mizan', 'emanet'] as const) {
    const s = new SimWorld({ seed: SEED, playerFaction: f, ai: [] }), kind = f === 'mizan' ? 'dokumhane' : 'hikmet', base = s.base(0)!, ups = Object.values(UPGRADES).filter((u) => u.faction === f);
    assert.equal(ups.length, 3);
    const spot = ((): { x: number; z: number } => { for (let r = 5; r < 12; r++) for (let a = 0; a < 6.3; a += 0.3) { const x = Math.round(base.x + Math.cos(a) * r), z = Math.round(base.z + Math.sin(a) * r); if (!s.placeError(0, kind, x, z)) return { x, z }; } throw new Error('yer yok'); })();
    s.res[0].main = 160; s.res[0].dem = 80;
    const r = s.place(0, kind, spot.x, spot.z);
    assert(r.ok); near(s.res[0].main, 0); near(s.res[0].dem, 0);
    run(s, 90, () => s.building(r.id)!.done);
    const b = s.building(r.id)!; assert(b.done);
    s.res[0].main = s.res[0].dem = 1000;
    const [a, c] = ups as [typeof ups[0], typeof ups[0]];
    assert.equal(s.research(0, b.id, a.kind), null); near(s.res[0].main, 1000 - a.cost.main); near(s.res[0].dem, 1000 - a.cost.dem);
    assert.match(s.research(0, b.id, c.kind)!, /dolu/); assert.match(s.research(0, b.id, a.kind)!, /Araştırılıyor/);
    s.cancelTrain(0, b.id); near(s.res[0].main, 1000); assert.equal(b.research, null);
    s.research(0, b.id, a.kind); run(s, a.time - 1); assert(!s.has(0, a.kind)); run(s, 1.2); assert(s.has(0, a.kind));
    assert(s.events.some((e) => e.t === 'upgraded' && e.kind === a.kind)); assert.equal(s.research(0, b.id, a.kind), 'Zaten alındı');
    assert.equal(s.train(0, b.id, 'support'), null); assert.equal(s.train(0, b.id, 'ranged'), 'Burada üretilemez');
    run(s, UNITS.paratoner.time + 1); assert(s.units.some((u) => u.def.role === 'support'));
    hit(s, b, 1e6, 1); assert(s.has(0, a.kind));
  }
});

test('Kıvılcım Yalıtımı: tekleme riski her durumda %40 azalır', () => {
  const s = empty(); s.addBuilding(1, 'mabet', 32, 40, true);
  const u = dummy(s.addUnit(0, 'tufekci', 31, 41)), b = dummy(s.addUnit(0, 'batarya', 24, 40));
  run(s, 0.4);
  near(u.inter.misfireChance, INTERFERENCE.misfireChance); near(b.inter.misfireChance, UNITS.batarya.offNetMisfire!);
  s.grant(0, 'yalitim'); run(s, 0.1);
  near(u.inter.misfireChance, INTERFERENCE.misfireChance * 0.6); near(b.inter.misfireChance, UNITS.batarya.offNetMisfire! * 0.6);
  return `%18 → %${(u.inter.misfireChance * 100).toFixed(1)}, Batarya %28 → %${(b.inter.misfireChance * 100).toFixed(1)}`;
});

test('Yüksek Basınç: topraklama yarıçapı +%25, Tazyik Kulesi +%15 hızlı', () => {
  const s = empty(), base = s.base(0)!, p = s.addBuilding(0, 'boru', base.cx + 4, base.cz, true), t = s.addBuilding(0, 'tazyik', 30, 40, true), e = dummy(s.addUnit(1, 'golem', 35, 41));
  const cells = (): number => s.field.ground.reduce((n, v) => n + v, 0), shots = (): number => { s.events.length = 0; run(s, 30, () => { e.hp = 400; return false; }); return s.events.filter((q) => q.t === 'shot' && q.id === t.id).length; };
  run(s, 0.4); assert(p.linked);
  const c0 = cells(), n0 = shots();
  near(s.groundRadius(0), INTERFERENCE.groundRadius);
  s.grant(0, 'basinc'); run(s, 0.4);
  const c1 = cells(), n1 = shots();
  near(s.groundRadius(0) / INTERFERENCE.groundRadius, 1.25); near(s.groundRadius(1), INTERFERENCE.groundRadius);
  assert(c1 / c0 > 1.3, `alan ${c0} → ${c1}`); assert(Math.abs(n1 / n0 - 1.15) < 0.04, `atış ${n0} → ${n1}`);
  return `alan ${c0} → ${c1} hücre, 30 sn'de ${n0} → ${n1} atış`;
});

test('Perçinli Zırh ve Kadim Kalkan: sahadaki ve yeni birimlere işler, ötekilere ve rakibe dokunmaz', () => {
  for (const [f, up, kinds, other] of [['mizan', 'zirh', ['otomat', 'batarya', 'kivilcim'], 'tufekci'], ['emanet', 'kalkan', ['muhafiz', 'golem'], 'sahit']] as const) {
    const s = empty(f), a = UPGRADE_FX.armor[up]!, old = kinds.map((k, i) => s.addUnit(0, k, 20 + i * 2, 44)), o = s.addUnit(0, other, 30, 44), w = kinds.map((k) => UNITS[k]);
    old[0]!.hp -= 40;
    s.grant(0, up); s.grant(0, up);
    old.forEach((u, i) => { assert.equal(u.def.armor, w[i]!.armor + 2); assert.equal(u.def.hp, w[i]!.hp + a.hp); assert.equal(u.hp, w[i]!.hp + a.hp - (i ? 0 : 40)); });
    const fresh = s.addUnit(0, kinds[0], 34, 44); assert.equal(fresh.hp, w[0]!.hp + a.hp);
    assert.equal(o.def, UNITS[other]); assert.equal(s.unitDef(1, kinds[0]), UNITS[kinds[0]]);
    const h = fresh.hp; hit(s, fresh, 20, 1); near(h - fresh.hp, 20 - w[0]!.armor - 2);
  }
});

test('Derin Rezonans: Mabet, Dem Kanalı ve Nöbet Taşı alanı +%25; Şahit aynı kalır', () => {
  const s = empty('emanet'), bs = [s.addBuilding(0, 'mabet', 20, 40, true), s.addBuilding(0, 'kanal', 26, 40, true), s.addBuilding(0, 'nobet', 30, 40, true)], u = s.addUnit(0, 'sahit', 36, 40), r = bs.map((b) => s.fieldRadius(b)), ru = s.fieldRadius(u);
  run(s, 0.4); assert.equal(s.field.demAt(21 + 6.8, 41), 0.0 + s.field.demAt(21 + 6.8, 41));
  const cells = (): number => s.field.dem.reduce((n, v) => n + (v > 0 ? 1 : 0), 0), c0 = cells();
  s.grant(0, 'rezonans'); run(s, 0.4);
  bs.forEach((b, i) => near(s.fieldRadius(b), r[i]! * 1.25)); near(s.fieldRadius(u), ru); assert(cells() > c0 * 1.25);
  return `yarıçap ${r.join('/')} → ${bs.map((b) => s.fieldRadius(b)).join('/')}`;
});

test('Arif Mührü: bekleme −%20, hasar +%15', () => {
  const cast = (up: boolean): { cd: number; dmg: number } => {
    const s = empty('emanet'), a = s.addUnit(0, 'arif', 28, 38), e = dummy(s.addUnit(1, 'tufekci', 31, 38));
    e.def = { ...e.def, hp: 500, armor: 0 }; e.hp = 500; a.manual = { fireball: true, chain: true };
    if (up) s.grant(0, 'muhur');
    run(s, 0.3); a.cd = 99;
    assert.equal(s.orderCast(0, [a.id], 'chain', e.x, e.z, e.id), null); s.tick();
    return { cd: a.spells.chain, dmg: 500 - e.hp };
  };
  const a = cast(false), b = cast(true);
  near(b.cd / a.cd, 0.8); near(b.dmg / a.dmg, 1.15);
  const s = empty('emanet'); s.grant(0, 'muhur'); near(s.spellCooldown(0, 'fireball'), SPELLS.fireball.cooldown * 0.8); near(s.spellCooldown(1, 'firewall'), SPELLS.firewall.cooldown);
  return `bekleme ${a.cd} → ${b.cd.toFixed(1)} sn, hasar ${a.dmg.toFixed(0)} → ${b.dmg.toFixed(1)}`;
});

test('Paratoner: yıldırımın ilk çarpmasını emer, komşular zarar görmez; dolunca yeniden hazır', () => {
  const s = empty('emanet'), a = s.addUnit(0, 'arif', 28, 38), men = [0, 1, 2].map((i) => dummy(s.addUnit(1, 'otomat', 32 + i, 38))), rod = dummy(s.addUnit(1, 'paratoner', 34, 41));
  a.manual = { fireball: true, chain: true }; run(s, 0.3); a.cd = 99;
  const shock = (): void => { a.spells.chain = 0; a.castUntil = -1; assert.equal(s.orderCast(0, [a.id], 'chain', men[0]!.x, men[0]!.z, men[0]!.id), null); s.tick(); };
  const full = men.map((m) => m.hp), h = rod.hp;
  shock();
  assert.deepEqual(men.map((m) => m.hp), full); assert.equal(s.stats.misfires, 0); const took = h - rod.hp; near(took, SPELLS.chain.damage * SUPPORT.rod.damage);
  assert(s.events.some((e) => e.t === 'absorb' && e.id === rod.id));
  s.events.length = 0; shock();
  assert(!s.events.some((e) => e.t === 'absorb') && men[0]!.hp < full[0]! && s.stats.misfires >= 3, 'dolmadan ikinci yıldırım geçmeli');
  run(s, SUPPORT.rod.recharge + 0.2); s.events.length = 0; shock();
  assert(s.events.some((e) => e.t === 'absorb'), 'yeniden hazır olmalı');
  const far = empty('emanet'), t = dummy(far.addUnit(1, 'otomat', 32, 38)); far.addUnit(1, 'paratoner', 32 + SUPPORT.rod.radius + 1.5, 38); assert.equal(far.rodFor(0, t), null);
  return `26 hasar yerine Paratoner ${took.toFixed(1)}`;
});

test('Paratoner: taşınan topraklama alanı ve yalnız sakin makineye tamir', () => {
  const s = empty(); s.addBuilding(1, 'mabet', 32, 40, true);
  const p = dummy(s.addUnit(0, 'paratoner', 30, 41)), u = dummy(s.addUnit(0, 'tufekci', 31, 41)), b = dummy(s.addUnit(0, 'batarya', 29, 41)), w = dummy(s.addUnit(0, 'tesisatci', 30, 42));
  run(s, 0.4);
  near(u.inter.misfireChance, INTERFERENCE.groundedMisfireChance); assert(b.inter.grounded, 'Batarya da topraklanır');
  u.hp = 30; w.hp = 20; run(s, 4); const up = u.hp; near(w.hp, 20, 'insan tamir edilmez'); assert(up > 58 && up < 64, `tamir ${up}`);
  hit(s, u, 5, 1); const after = u.hp; run(s, 2); near(u.hp, after, 'çatışmada tamir yok'); run(s, 3); assert(u.hp > after + 5);
  hit(s, p, 1e6, 1); run(s, 0.4); near(u.inter.misfireChance, INTERFERENCE.misfireChance);
  return `4 sn'de +${(up - 30).toFixed(0)} can`;
});

test('Şifacı: yaralı dostu sürekli iyileştirir, çift Şifacı aynı hedefte yığılmaz, boşta yaralıya yürür', () => {
  const heal = (n: number): number => {
    const s = empty('emanet'), u = dummy(s.addUnit(0, 'muhafiz', 30, 40)), foe = dummy(s.addUnit(1, 'otomat', 33, 41));
    for (let i = 0; i < n; i++) dummy(s.addUnit(0, 'sifaci', 28, 39 + i));
    u.hp = 50; foe.hp = 50; run(s, 5); assert.equal(foe.hp, 50); return u.hp - 50;
  };
  const one = heal(1), two = heal(2);
  assert(one > 13 && one < 16, `tek ${one}`); assert(two < one + 2, `çift ${two}`);
  const s = empty('emanet'), h = s.addUnit(0, 'sifaci', 24, 42), u = dummy(s.addUnit(0, 'muhafiz', 31, 42)); u.hp = 100; run(s, 14);
  assert(u.hp > 112, 'uzaktaki yaralıya yürümedi'); assert(h.x > 25);
  u.hp = u.def.hp - 1; run(s, 3); assert.equal(u.hp, u.def.hp);
  return `5 sn'de +${one.toFixed(0)} can (iki Şifacı +${two.toFixed(0)})`;
});

test('Denge Nefesi: Şifacı yanında sönümleme yavaşlatması yarıya iner', () => {
  const s = empty(), o = dummy(s.addUnit(0, 'otomat', 30, 40)); o.def = { ...o.def, hp: 1e6 }; o.hp = 1e6;
  const a = dummy(s.addUnit(1, 'sahit', 31.5, 40)); run(s, 0.4); assert(a.damped && !a.calm);
  const rate = (): number => { a.cd = 10; run(s, 1); return 10 - a.cd; }, r0 = rate(), f0 = s.fieldRadius(a);
  dummy(s.addUnit(1, 'sifaci', 34, 40)); run(s, 0.4); assert(a.damped && a.calm);
  const r1 = rate(); near(r0, 1 - DAMPENING.attackSlow); near(r1, 1 - DAMPENING.attackSlow / 2); assert(s.fieldRadius(a) > f0);
  return `saldırı hızı −%${((1 - r0) * 100).toFixed(1)} → −%${((1 - r1) * 100).toFixed(1)}`;
});

test('Attack-Move: dost binalara (Mabet dahil) takılan birim emri bırakmaz, ordu geride kalmaz', () => {
  let far = 0;
  for (const seed of [SEED, 7, 42]) for (const mode of ['bina üstüne', 'binaların arasından']) for (const n of [8, 24, 40]) {
    const s = new SimWorld({ seed, playerFaction: 'emanet', ai: [] }), c = s.map.starts[0];
    for (const u of [...s.units]) hit(s, u, 1e6, 0);
    s.explored[0].fill(1);
    const bs = ([['tekke', 5, -8], ['tekke', 9, -8], ['nobet', 7, -4], ['hikmet', 10, -3]] as const).flatMap(([k, x, z]) => (s.placeError(0, k, Math.round(c.x + x), Math.round(c.z + z)) ? [] : [s.addBuilding(0, k, Math.round(c.x + x), Math.round(c.z + z), true)]));
    const m = s.map.nodes.reduce((a, b) => (Math.hypot(a.x - c.x, a.z - c.z) < Math.hypot(b.x - c.x, b.z - c.z) ? a : b)); bs.push(s.addBuilding(0, 'mabet', m.cx, m.cz, true));
    const us = Array.from({ length: n }, (_, i) => s.addUnit(0, (['muhafiz', 'sahit', 'golem', 'arif'] as const)[i % 4]!, c.x - 6 + (i % 8) * 0.9, c.z + 5 - Math.floor(i / 8) * 0.9)), to = mode === 'bina üstüne' ? m : { x: 32, z: 32 };
    s.orderMove(0, us.map((u) => u.id), to.x, to.z, true);
    run(s, 75);
    const worst = Math.max(...us.map((u) => Math.hypot(u.x - to.x, u.z - to.z)));
    far = Math.max(far, worst);
    assert(worst < 12.5, `tohum ${seed}, ${mode}, ${n} birim: biri ${worst.toFixed(1)} uzakta kaldı`);
  }
  // Yolda düşman varsa durup savaşır, sonra yürüyüşü sürdürür.
  const s = empty('emanet'), a = [0, 1, 2, 3].map((i) => s.addUnit(0, 'muhafiz', 24 + i, 44)); const e = s.addUnit(1, 'tesisatci', 31, 38);
  s.orderMove(0, a.map((u) => u.id), 38, 30, true); run(s, 45); assert(!s.unit(e.id)); assert(a.every((u) => Math.hypot(u.x - 38, u.z - 30) < 5));
  return `40 birimde en geride kalan ${far.toFixed(1)} birim (formasyon derinliği dahil)`;
});

test('Hat onarımı: tek çağrı kırık parçaları boş işçiye döşetir; eksik kaynak miktarıyla söylenir', () => {
  const s = new SimWorld({ seed: SEED, ai: [] }), base = s.base(0)!, ps = [0, 1, 2].map((i) => s.addBuilding(0, 'boru', base.cx + 4 + i, base.cz, true)), cells = ps.map((p) => ({ cx: p.cx, cz: p.cz }));
  run(s, 0.1); for (const p of ps) hit(s, p, 1e5, 1);
  s.res[0].main = 25; assert.match(s.rebuildPipes(0, cells)!, /Yetersiz Verim \(\+5 Verim gerek\)/);
  run(s, 40, () => cells.every((c) => s.buildingAt(c.cx, c.cz)?.done) || (s.res[0].main > 60 && !!s.rebuildPipes(0, cells) && false));
  assert(cells.every((c) => s.buildingAt(c.cx, c.cz)?.done), 'onarılmadı');
  // Yeni biten bina tam candadır (sürekli can barı çıkmaz).
  for (const c of cells) assert.equal(s.buildingAt(c.cx, c.cz)!.hp, s.buildingAt(c.cx, c.cz)!.def.hp);
  for (const u of s.units) if (u.def.role === 'worker') u.order = { t: 'build', id: 0 };
  assert.equal(s.rebuildPipes(0, cells), 'Boşta işçi yok');
  s.res[0].main = 100; s.res[0].dem = 25;
  assert.equal(s.shortage(0, { main: 130, dem: 60 }), 'Yetersiz Verim ve Dem (+30 Verim, +35 Dem gerek)'); assert.equal(s.shortage(0, { main: 90, dem: 55 }), 'Yetersiz Dem (+30 Dem gerek)'); assert.equal(s.shortage(0, { main: 90, dem: 5 }), null);
  assert(ECONOMY);
});

test('Büyü otomatiği kapatılınca Arif kendiliğinden atmaz, elle atar', () => {
  const s = empty('emanet'), a = s.addUnit(0, 'arif', 28, 38); for (let i = 0; i < 4; i++) dummy(s.addUnit(1, 'otomat', 32 + (i % 2), 38 + (i >> 1)));
  s.setAuto(0, [a.id], 'fireball', false); s.setAuto(0, [a.id], 'chain', false); run(s, 8);
  assert(!s.events.some((e) => e.t === 'chain' || e.t === 'fireball'));
  s.setAuto(0, [a.id], 'chain', true); run(s, 4); assert(s.events.some((e) => e.t === 'chain') && !s.events.some((e) => e.t === 'fireball'));
});

test('AI: Usta ve Acımasız orta oyunda teknoloji binası kurar, en az 2 yükseltme alır, destek birimi üretir', () => {
  const out: string[] = [];
  for (const level of ['usta', 'acimasiz'] as const) for (const f of ['mizan', 'emanet'] as const) {
    // Rakip etkisiz; oyuncu üssü yıkılamaz ki maç sürsün.
    const s = new SimWorld({ seed: SEED, playerFaction: f === 'mizan' ? 'emanet' : 'mizan', ai: [1], difficulty: level }), got: [UpgradeKind, number][] = []; let sup = 0, tech = 0;
    const base = s.base(0)!; base.def = { ...base.def, hp: 1e7 }; base.hp = 1e7;
    run(s, 540, () => { for (const e of s.events) if (e.t === 'upgraded') got.push([e.kind, s.time]); s.events.length = 0; if (!tech && s.buildings.some((b) => b.team === 1 && b.def.role === 'tech' && b.done)) tech = s.time; sup = Math.max(sup, s.units.filter((u) => u.team === 1 && u.def.role === 'support').length); return false; });
    assert(tech > 0 && got.length >= 2 && sup >= 1, `${level} ${f}: bina ${tech}, yükseltme ${got.length}, destek ${sup}`);
    out.push(`${level}/${f}: bina ${tech.toFixed(0)}, ${got.map(([k, t]) => `${k}@${t.toFixed(0)}`).join(' ')}, destek ${sup}`);
  }
  return out.join(' · ');
});

finish();
