/** Bölge toprağı, durum rozetleri, seçim önceliği ve Attack-Move hedef süzgeci. */
import { BLIGHT, STATUS } from '../src/config/balance.ts';
import { Blight } from '../src/sim/Blight.ts';
import { SimWorld, type Entity } from '../src/sim/SimWorld.ts';
import { statusesOf } from '../src/sim/Status.ts';
import { pickBest } from '../src/ui/pick.ts';
import { SEED, assert, finish, msPerTick, run, test } from './harness.ts';

const world = (f: 'mizan' | 'emanet' = 'mizan'): SimWorld => new SimWorld({ seed: SEED, playerFaction: f, ai: [] });
/** Üs kenarından meydana doğru düz hat; bütün parçaların hücreleri. */
const line = (s: SimWorld, kind: 'boru' | 'kanal', n: number): { x: number; z: number; id: number }[] => {
  const b = s.base(0)!, dir = b.x < 32 ? 1 : -1, cz = Math.floor(b.z), out = [];
  for (let i = 0; i < n; i++) { const p = s.addBuilding(0, kind, dir > 0 ? b.rect.x1 + i : b.rect.x0 - 1 - i, cz, true); out.push({ x: p.x, z: p.z, id: p.id }); }
  return out;
};
const go = (s: SimWorld, b: Blight, sec: number): void => { for (let i = 0; i < sec * 20; i++) { s.tick(); s.events.length = 0; b.update(s, null); } };

test('Zemin: bağlı boru hattı toprağı yavaşça kurutur, hat kopunca yavaşça eski hâline döner', () => {
  const s = world(), b = new Blight(); s.tick(); b.update(s, null);
  const base = s.base(0)!; assert.equal(b.mizanAt(base.x, base.z), 1, 'üs altı açılışta kuru');
  const p = line(s, 'boru', 9), end = p.at(-1)!; go(s, b, 1);
  const early = b.mizanAt(end.x, end.z); assert(early > 0 && early < 0.5, `ani geçiş ${early}`);
  go(s, b, BLIGHT.grow); assert(b.mizanAt(end.x, end.z) > 0.9); assert.equal(b.emanetAt(end.x, end.z), 0);
  assert(s.demolish(0, p[3]!.id) !== undefined || !s.building(p[3]!.id)); go(s, b, 4);
  const mid = b.mizanAt(end.x, end.z); assert(!s.building(end.id)!.linked); assert(mid > 0.6 && mid < 0.95, `solma yavaş olmalı: ${mid}`);
  go(s, b, BLIGHT.fade); assert.equal(b.mizanAt(end.x, end.z), 0); assert(b.mizanAt(p[0]!.x, p[0]!.z) > 0.9, 'üsse bağlı parça kuru kalır');
  return `1 sn ${early.toFixed(2)}, kopmadan 4 sn sonra ${mid.toFixed(2)}, ${BLIGHT.fade} sn sonra 0`;
});

test('Zemin: Mabet, Dem Kanalı ve Nöbet Taşı rezonans alanı kadar yosunlandırır', () => {
  const s = world('emanet'), b = new Blight(), n = s.map.nodes[0]!;
  s.tick(); b.update(s, null);
  const at = [s.addBuilding(0, 'mabet', n.cx, n.cz, true), s.addBuilding(0, 'nobet', 40, 44, true)]; const k = line(s, 'kanal', 4)[3]!;
  go(s, b, BLIGHT.grow + 1);
  for (const q of [...at, k]) { assert(b.emanetAt(q.x, q.z) > 0.9); assert.equal(b.mizanAt(q.x, q.z), 0); }
  const r = s.fieldRadius(at[0]!); assert.equal(b.emanetAt(Math.min(63, at[0]!.x + r + 1.5), at[0]!.z), 0, 'alan dışına taşmaz');
});

test('Zemin: saniyede en çok iki güncelleme, durağanda hiç; görülmeyen bölge son hâlinde kalır; simülasyona dokunmaz', () => {
  const s = world(), q = world(), b = new Blight(), hidden = new Blight(); let n = 0;
  s.tick(); q.tick(); b.update(s, null); line(s, 'boru', 6); line(q, 'boru', 6);
  for (let i = 0; i < 400; i++) { s.tick(); q.tick(); if (b.update(s, null)) n++; }
  assert(n <= 41 && n >= 10, `${n} güncelleme`); assert.equal(s.hash(), q.hash());
  let still = 0; for (let i = 0; i < 100; i++) { s.tick(); if (b.update(s, null)) still++; } assert.equal(still, 0);
  const foe = s.base(1)!; hidden.update(s, 0); assert.equal(hidden.emanetAt(foe.x, foe.z) + hidden.mizanAt(foe.x, foe.z), 0, 'sisteki üs sızmaz');
  return `20 sn'de ${n} doku yüklemesi`;
});

test('Rozetler: Tekleme, Sönümleme ve Yüksek Arazi doğru anda; her durumun tanımı var', () => {
  const s = world(); for (const u of [...s.units]) if (u.team === 1) { u.x = 60; }
  const o = s.addUnit(0, 'tufekci', 32, 40), a = s.addUnit(1, 'muhafiz', 40, 40);
  assert.deepEqual(statusesOf(s, o), []); assert.deepEqual(statusesOf(s, a), []);
  o.inter = { active: true, grounded: false, rate: 0.7, misfireChance: 0.18 }; assert.deepEqual(statusesOf(s, o), ['tekleme']);
  a.damped = true; assert.deepEqual(statusesOf(s, a), ['sonumleme']); a.slowUntil = s.time + 1; assert.deepEqual(statusesOf(s, a), ['sonumleme', 'yavaslama']);
  let hi = { x: 0, z: 0, h: -9 }, lo = { x: 0, z: 0, h: 9 };
  for (let z = 1; z < 63; z++) for (let x = 1; x < 63; x++) { const h = s.map.heightAt(x, z); if (h > hi.h) hi = { x, z, h }; if (h < lo.h) lo = { x, z, h }; }
  Object.assign(o, { x: hi.x, z: hi.z, targetId: a.id, inter: { ...o.inter, active: false } }); Object.assign(a, { x: lo.x, z: lo.z });
  assert.deepEqual(statusesOf(s, o), ['yuksek']); o.targetId = 0; assert.deepEqual(statusesOf(s, o), []);
  for (const k of statusesOf(s, a)) assert(STATUS[k].name);
});

test('Seçim önceliği: birim > bina > boru/kanal; aynı türde yakın olan', () => {
  const s = world(), pipe = s.building(line(s, 'boru', 1)[0]!.id)!, base = s.base(0)!, foe = s.base(1)!, u = s.units[0]!;
  const c = (e: Entity, d: number): { e: Entity; d: number } => ({ e, d });
  assert.equal(pickBest([c(pipe, 0), c(base, 5), c(u, 9)]), u); assert.equal(pickBest([c(pipe, 0), c(base, 5)]), base);
  assert.equal(pickBest([c(base, 5), c(pipe, 0)]), base); assert.equal(pickBest([c(foe, 7), c(base, 5)]), base); assert.equal(pickBest([c(pipe, 3)]), pipe); assert.equal(pickBest([]), null);
});

test('Attack-Move: yalnız düşmana kilitlenir, hasarlı dost Mabet\'in önünde durmaz', () => {
  const s = world('emanet'), n = s.map.nodes.reduce((a, b) => (Math.hypot(a.x - 32, a.z - 32) < Math.hypot(b.x - 32, b.z - 32) ? a : b));
  const m = s.addBuilding(0, 'mabet', n.cx, n.cz, true); m.hp *= 0.4; s.explored[0].fill(1);
  const k = Math.hypot(n.x - 32, n.z - 32), dx = (n.x - 32) / k, dz = (n.z - 32) / k, from = s.path.nearestFree(n.x + dx * 5, n.z + dz * 5)!, to = s.path.nearestFree(n.x - dx * 8, n.z - dz * 8)!;
  const us = Array.from({ length: 12 }, (_, i) => s.addUnit(0, i % 3 ? 'muhafiz' : 'sahit', from.x + (i % 4) * 0.5, from.z + Math.floor(i / 4) * 0.5));
  s.orderMove(0, us.map((u) => u.id), to.x, to.z, true);
  run(s, 40, () => { for (const u of us) { const t = u.targetId ? s.get(u.targetId) : undefined; assert(!t || t.team !== u.team, 'dosta kilitlendi'); } return false; });
  const worst = Math.max(...us.map((u) => Math.hypot(u.x - to.x, u.z - to.z))); assert(worst < 5, `biri ${worst.toFixed(1)} geride`);
  return `en geride kalan ${worst.toFixed(1)}`;
});

test('Performans: 60v60 savaş + zemin + rozetler < 1 ms/tik', () => {
  const b = new Blight(), ms = msPerTick(() => {
    const s = world(); line(s, 'boru', 12);
    for (let i = 0; i < 60; i++) { s.addUnit(0, i % 5 ? 'tufekci' : 'otomat', 26 + (i % 10) * 0.8, 36 + Math.floor(i / 10)); s.addUnit(1, i % 5 ? 'sahit' : 'muhafiz', 36 + (i % 10) * 0.8, 26 + Math.floor(i / 10)); }
    const t = s.tick.bind(s); s.tick = () => { t(); b.update(s, null); for (const u of s.units) statusesOf(s, u); };
    return s;
  });
  assert(ms < 1, `${ms.toFixed(2)} ms`); return `${ms.toFixed(2)} ms/tik`;
});

finish();
