/** Tüm oynanış sayıları burada. Sim ve HUD yalnızca bu dosyadan okur. */

export type Faction = 'mizan' | 'emanet';
export type UnitRole = 'worker' | 'ranged' | 'tank' | 'siege' | 'special';
export type SpellKind = 'fireball' | 'chain' | 'flame' | 'firewall';
export type BuildingRole = 'base' | 'extractor' | 'pipe' | 'barracks' | 'tower';
export type UnitKind = 'tesisatci' | 'tufekci' | 'otomat' | 'batarya' | 'kivilcim' | 'murit' | 'sahit' | 'muhafiz' | 'golem' | 'arif';
export type BuildingKind =
  | 'mizanUssu' | 'sondaj' | 'boru' | 'kisla' | 'tazyik'
  | 'emanetUssu' | 'mabet' | 'kanal' | 'tekke' | 'nobet';

export interface Cost { main: number; dem: number }

export interface UnitDef {
  kind: UnitKind; faction: Faction; role: UnitRole; name: string; desc: string;
  hp: number; armor: number; speed: number; radius: number; sight: number;
  damage: number; cooldown: number; range: number;
  /** Mekanik mi? Yalnızca mekanik birimler tekler. */
  mechanical: boolean;
  /** Vuruşun hedefte bıraktığı girişim süresi (sn). */
  disrupt: number;
  cost: Cost; time: number; pop: number;
  /** Alan hasarı: yarıçap, kenardaki/yan hedeflerdeki hasar oranı. */
  splash?: { radius: number; edge: number };
  /** Binalara hasar çarpanı. */
  vsBuilding?: number;
  /** Boru ağı dışında sabit tekleme olasılığı (Dem alanı olmasa da). */
  offNetMisfire?: number;
  /** Vuruşu alandaki makineleri anında tekletir. */
  shock?: boolean;
  /** Kullandığı büyü/özel atışlar (SPELLS). */
  spells?: SpellKind[];
  /** Vuruşu gazla çalışan sürekli alev mi? */
  gas?: boolean;
}

export interface TowerWeapon { damage: number; cooldown: number; range: number; disrupt: number; projectileSpeed: number; linkedRate: number }

export interface BuildingDef {
  kind: BuildingKind; faction: Faction; role: BuildingRole; name: string; desc: string;
  hp: number; size: number; sight: number; height: number;
  cost: Cost; time: number; popCap: number;
  mechanical: boolean;
  weapon?: TowerWeapon;
}

export type Difficulty = 'cirak' | 'usta' | 'acimasiz';
export type MapKind = 'nehir' | 'ikiz' | 'vadi';

export const SIM_DT = 1 / 20;

/** Dem Fırtınası: süreler sn; başlangıçtan başlangıca `every` aralığında. */
export const STORM = {
  every: [150, 210] as const, warn: 15, seconds: 30,
  /** Etkilerin ve ışığın yumuşak açılma/kapanma süresi. */
  fade: 2.5,
  /** Çıkarıcıların Dem üretimi artışı. */
  dem: 0.25,
  /** Bağlı boru alanı dışındaki makinelere eklenen tekleme olasılığı. */
  misfire: 0.06,
  /** Arif büyülerinin bekleme kısalması. */
  spellHaste: 0.15,
};

/** Kamera sarsıntısı: genlik (dünya birimi) ve süre (sn). */
export const SHAKE = {
  fireball: { amp: 0.08, time: 0.17 },
  cannon: { amp: 0.05, time: 0.12 },
  building: { amp: 0.12, time: 0.2 },
  rupture: { amp: 0.08, time: 0.16 },
};

/** Saldırı uyarısı: aynı bölgede en sık aralık, yeni bölge sayılan uzaklık. */
export const ALERT = { every: 5, minGap: 1, farther: 12, iconSeconds: 14 };

export const ECONOMY = {
  startMain: 400,
  startDem: 120,
  baseIncome: 8,
  extractorDem: 6,
  linkedExtractorDem: 8,
  linkedExtractorMain: 5,
  maxPop: 60,
  repairHpPerSec: 14,
  repairMainPerSec: 1.5,
  /** İkinci ve sonraki işçilerin inşaya katkısı. */
  extraBuilderFactor: 0.6,
  buildReach: 2.0,
  cancelRefund: 0.75,
  queueMax: 5,
};

export const START_UNITS: UnitRole[] = ['worker', 'worker', 'ranged', 'ranged', 'tank'];

/** Büyü–mekanik girişimi. */
export const INTERFERENCE = {
  threshold: 0.6,
  /** Eşikteki / doygun alandaki hız cezası. */
  slowMin: 0.25,
  slowMax: 0.35,
  /** Doğrudan Emanet isabeti sonrası ceza. */
  slowOnHit: 0.3,
  misfireChance: 0.18,
  groundedMisfireChance: 0.09,
  groundedSlowFactor: 0.5,
  groundRadius: 2.6,
  /** İsabet alan mekanik birimin hareket yavaşlaması. */
  moveSlowOnHit: 0.25,
  sources: {
    mabet: { radius: 6, strength: 1 },
    sahit: { radius: 3.2, strength: 0.7 },
    /** Tek kanal hafiftir; iki kanal üst üste binince eşiği aşar. */
    kanal: { radius: 2.4, strength: 0.35 },
    nobet: { radius: 5, strength: 1 },
  } as Partial<Record<UnitKind | BuildingKind, { radius: number; strength: number }>>,
};

/** Mizan'ın karşı etkisi: basınç alanı Emanet savaşçılarını sönümler. */
export const DAMPENING = {
  /** Boru parçası alanı INTERFERENCE.groundRadius; bu, Otomat'ın taşıdığı alan. */
  otomatRadius: 2.4,
  /** Dem rezonans yarıçapı daralması ve saldırı hızı kaybı. */
  fieldShrink: 0.3,
  attackSlow: 0.15,
};

/** Kırılan hat parçasında basınç patlaması / Dem sızıntısı. */
export const RUPTURE = { seconds: 3, radius: 2.2, moveSlow: 0.4, linger: 0.4 };

export const HIGH_GROUND = {
  /** Avantaj sayılan en az kot farkı. */
  minDelta: 0.8,
  range: 1.15, damage: 1.15,
  /** Bu kotun üstündeki birim uzağı görür. */
  sightAbove: 1.3, sightBonus: 2,
};

/** Orta meydandaki Aralık Düğümü. */
export const CENTER = { x: 32, z: 32, radius: 3.7, seconds: 6, main: 4, dem: 4, keepClear: 2.6 };

export const COMBAT = {
  orbSpeed: 11,
  shellSpeed: 9, shellArc: 0.28,
  /** Zorla tekletmenin aynı birime tekrar işleme aralığı: kilitlenme olmasın. */
  shockImmunity: 2.6,
};

/** Özel birimlerin büyü ve atışları. Menzil ve hasar, yüksek zemin çarpanından da yararlanır. */
export const SPELLS = {
  fireball: {
    key: 'Q', name: 'Ateş Topu', desc: 'Noktaya kavisli ateş topu atar; alan hasarı, binalara ek hasar.',
    cooldown: 6, range: 7.5, damage: 40, radius: 2.1, edge: 0.45, vsBuilding: 2,
    speed: 9, arc: 0.24,
    /** Zemindeki kor izinin süresi (sn, yalnızca görsel). */
    scorch: 2.5,
  },
  chain: {
    key: 'W', name: 'Zincir Yıldırım', desc: 'Birime çarpar, yakındaki 3 düşmana sıçrar; makineleri anında tekletir.',
    cooldown: 8, range: 7, damage: 26,
    /** İlk hedeften sonraki sıçrama sayısı, menzili ve her sıçramada kalan hasar oranı. */
    jumps: 3, jumpRange: 3.4, falloff: 0.85,
    /** Çarpılan makinenin aşırı yüklenme (girişim) süresi. */
    overload: 1.6,
  },
  flame: {
    key: 'Q', name: 'Alev Akışı', desc: 'Hedefe doğru, gaz bitene dek kesintisiz alev. Şerit boyunca herkesi yakar ve sönümler.',
    cooldown: 0, range: 3.9,
    /** Alev şeridinin boyu ve namludan uca yarı genişliği. */
    length: 4.5, widthNear: 0.3, widthFar: 0.75,
    /** Her `tick` saniyede bir hasar. */
    damage: 7, tick: 0.2, vsBuilding: 1,
    /** Yanan Emanet biriminde sönümleme süresi. */
    dampen: 0.8,
  },
  firewall: {
    key: 'W', name: 'Kor Duvarı', desc: 'Üç kor kapsülü atar; düştükleri yerde 3,5 sn yanan dar bir alev şeridi bırakır.',
    cooldown: 6, range: 6.5, gas: 35,
    shells: 3, spacing: 1.05, radius: 0.65, stagger: 0.13, speed: 8.5, arc: 0.3,
    seconds: 3.5, damage: 6, tick: 0.25, vsBuilding: 2,
  },
};
/** Kıvılcım Arabası'nın gaz deposu. */
export const GAS = {
  max: 100, drain: 28, regen: 10,
  /** Boşalan depo bu düzeye dolana kadar alev kusamaz. */
  restart: 35,
  /** Bağlı boru hattı yakınında dolum çarpanı. */
  pipeBonus: 1.4,
  /** Tekleme alev akışını bu kadar keser; Dem alanında zar bu aralıkla atılır. */
  jamSeconds: 0.6, misfireEvery: 1.2,
};
export const CASTING = {
  /** Bağlı boru hattı alanında bekleme süresi çarpanı. */
  dampedCooldown: 1.2,
  /** Büyü sonrası duraklama; iki büyü aynı anda çıkmaz. */
  recover: 0.55,
  /** Otomatik kullanım: hedef değerleri toplamı en az bu olmalı. */
  autoMin: 2,
  autoWeight: { worker: 0.6, ranged: 1, tank: 1.5, siege: 1.5, special: 1.5, building: 2, pipe: 0.4 },
  /** Alev menzilinde düşman varken Kor Duvarı için gereken kalabalık. */
  autoMinClose: 3,
  /** Manuel yıldırımda tıklanan noktanın çevresinde hedef arama yarıçapı. */
  snap: 1.6,
};

export const FORMATION = { gap: 1.05, heavyGap: 1.3, rowDepth: 1.25, arc: 0.055, rearPace: 0.94, softMargin: 0.24, softPush: 0.06 };

export const AI = {
  graceSeconds: 90,
  /** Orta meydana ilk müfreze. */
  centerAt: 90,
  thinkEvery: 10,
  defendRadius: 13,
  waveInterval: 80,
  firstWaveSize: 3,
  waveGrowth: 2,
  maxWave: 26,
  /** Ordu tavanı: 4 + süre / armyPace. */
  armyPace: 14, armyCap: 42,
  /** Bu süreden sonra bekçiler dahil tüm ordu birlikte yürür. */
  allInAt: 480, allInSize: 20,
  thirdNodeAt: 330,
  workers: 3,
  secondNodeAt: 170,
  /** Bu süreden sonra her `barracksPerMain` birikmiş kaynak için bir üretim binası daha. */
  expandAt: 170, barracksPerMain: 550, maxBarracks: 4,
  /** Meydan bekçileri, kuleler ve kuşatma birimleri. */
  centerSquad: 4, centerSquadPace: 160,
  towersAt: [130, 260, 420],
  siegeAt: 150,
  siegePerArmy: 0.2,
  /** Arif / Kıvılcım Arabası: her eşikte istenen sayı bir artar; ordu en az specialMinArmy olmalı. */
  specialAt: [270, 480], specialMinArmy: 6, casterBehind: 2.6,
  /** Hat sabotajı: `sabotageAt` sonrası her `sabotageEvery` sn'de `sabotageSize` birim düşman hattına yollanır (0 = yapmaz). */
  sabotageAt: 0, sabotageEvery: 60, sabotageSize: 0,
};
export type AiConfig = typeof AI;

/** Zorluklar yalnızca davranışı değiştirir; kaynak ya da hasar hilesi yoktur. */
export const AI_LEVELS: Record<Difficulty, { name: string; desc: string; cfg: Partial<AiConfig> }> = {
  cirak: {
    name: 'Çırak', desc: 'Rahat tempo, geç ve küçük saldırılar',
    cfg: {
      graceSeconds: 180, centerAt: 240, thinkEvery: 20, waveInterval: 130, firstWaveSize: 2, waveGrowth: 1, maxWave: 9,
      armyPace: 26, armyCap: 18, allInAt: 1300, allInSize: 14, secondNodeAt: 330, thirdNodeAt: 800, expandAt: 500, maxBarracks: 2,
      centerSquad: 2, centerSquadPace: 600, towersAt: [320, 700], siegeAt: 420, siegePerArmy: 0.12, specialAt: [600],
    },
  },
  usta: { name: 'Usta', desc: 'Dengeli ekonomi ve düzenli dalgalar', cfg: {} },
  acimasiz: {
    name: 'Acımasız', desc: 'Hızlı genişler, meydanı zorlar, hatları sabote eder',
    cfg: {
      graceSeconds: 100, centerAt: 60, waveInterval: 75, firstWaveSize: 6, waveGrowth: 4, maxWave: 30,
      armyPace: 8, armyCap: 46, allInAt: 420, allInSize: 22, workers: 4, secondNodeAt: 60, thirdNodeAt: 150, expandAt: 120, barracksPerMain: 380, maxBarracks: 5,
      centerSquad: 4, centerSquadPace: 130, towersAt: [130, 260, 380], siegeAt: 130, specialAt: [220, 400],
      sabotageAt: 130, sabotageEvery: 90, sabotageSize: 2,
    },
  },
};

export const MAPS: Record<MapKind, { name: string; desc: string }> = {
  nehir: { name: 'Nehir Geçidi', desc: 'Ortada yuvarlak meydan, iki yanda sığ geçitler' },
  ikiz: { name: 'İkiz Plato', desc: 'İki geniş yüksek plato, aralarında dar geçit' },
  vadi: { name: 'Kırık Vadi', desc: 'Bol Dem Gözesi, uzun ve savunmasız hatlar' },
};

export const UNITS: Record<UnitKind, UnitDef> = {
  tesisatci: {
    kind: 'tesisatci', faction: 'mizan', role: 'worker', name: 'Tesisatçı',
    desc: 'Bina kurar, boru döşer, tamir eder.',
    hp: 60, armor: 0, speed: 2.7, radius: 0.32, sight: 7,
    damage: 4, cooldown: 1.2, range: 0.9, mechanical: false, disrupt: 0,
    cost: { main: 50, dem: 0 }, time: 8, pop: 1,
  },
  tufekci: {
    kind: 'tufekci', faction: 'mizan', role: 'ranged', name: 'Tüfekçi',
    desc: 'Uzun menzilli buharlı tüfek. Dem alanında tekler.',
    hp: 78, armor: 0, speed: 2.4, radius: 0.32, sight: 8.5,
    damage: 13, cooldown: 1.2, range: 6, mechanical: true, disrupt: 0,
    cost: { main: 70, dem: 20 }, time: 9, pop: 1,
  },
  otomat: {
    kind: 'otomat', faction: 'mizan', role: 'tank', name: 'Otomat',
    desc: 'Ağır buhar tankı. Yüksek zırh, yakın dövüş.',
    hp: 270, armor: 3, speed: 1.8, radius: 0.5, sight: 7,
    damage: 24, cooldown: 1.5, range: 0.95, mechanical: true, disrupt: 0,
    cost: { main: 130, dem: 60 }, time: 15, pop: 2,
  },
  batarya: {
    kind: 'batarya', faction: 'mizan', role: 'siege', name: 'Raylı Batarya',
    desc: 'Uzun menzilli alan topu. Boru ağı dışında %28 tekler.',
    hp: 150, armor: 1, speed: 1.4, radius: 0.55, sight: 9,
    damage: 29, cooldown: 3.2, range: 9, mechanical: true, disrupt: 0,
    splash: { radius: 1.7, edge: 0.45 }, vsBuilding: 1.6, offNetMisfire: 0.28,
    cost: { main: 130, dem: 60 }, time: 18, pop: 3,
  },
  kivilcim: {
    kind: 'kivilcim', faction: 'mizan', role: 'special', name: 'Kıvılcım Arabası',
    desc: 'Yakına kesintisiz alev, orta menzile Kor Duvarı.',
    hp: 135, armor: 2, speed: 2.3, radius: 0.5, sight: 8,
    damage: 7, cooldown: 0.2, range: 3.9, mechanical: true, disrupt: 0, spells: ['flame', 'firewall'], gas: true,
    cost: { main: 120, dem: 70 }, time: 17, pop: 2,
  },
  murit: {
    kind: 'murit', faction: 'emanet', role: 'worker', name: 'Mürit',
    desc: 'Bina kurar, Dem Kanalı çeker, onarır.',
    hp: 55, armor: 0, speed: 2.8, radius: 0.32, sight: 7,
    damage: 4, cooldown: 1.2, range: 0.9, mechanical: false, disrupt: 0,
    cost: { main: 50, dem: 0 }, time: 8, pop: 1,
  },
  sahit: {
    kind: 'sahit', faction: 'emanet', role: 'ranged', name: 'Şahit',
    desc: 'Dem atıcısı. İsabeti mekanik hedefi tekletir ve yavaşlatır.',
    hp: 74, armor: 0, speed: 2.4, radius: 0.32, sight: 8.5,
    damage: 13, cooldown: 1.35, range: 6.3, mechanical: false, disrupt: 3,
    cost: { main: 70, dem: 25 }, time: 10, pop: 1,
  },
  muhafiz: {
    kind: 'muhafiz', faction: 'emanet', role: 'tank', name: 'Kalkanlı Muhafız',
    desc: 'Rün kalkanlı ön hat savaşçısı.',
    hp: 250, armor: 2, speed: 1.9, radius: 0.48, sight: 7,
    damage: 22, cooldown: 1.4, range: 0.95, mechanical: false, disrupt: 1.5,
    cost: { main: 120, dem: 55 }, time: 14, pop: 2,
  },
  golem: {
    kind: 'golem', faction: 'emanet', role: 'siege', name: 'Mühür Golemi',
    desc: 'Dem Şoku çevredeki makineleri tekletir; binalara ek hasar.',
    hp: 430, armor: 3, speed: 1.55, radius: 0.6, sight: 7.5,
    damage: 26, cooldown: 1.9, range: 1.05, mechanical: false, disrupt: 2.5,
    splash: { radius: 1.9, edge: 0.5 }, vsBuilding: 1.7, shock: true,
    cost: { main: 130, dem: 60 }, time: 18, pop: 3,
  },
  arif: {
    kind: 'arif', faction: 'emanet', role: 'special', name: 'Arif',
    desc: 'Ateş Topu ve Zincir Yıldırım atar. Çok kırılgan: ön hattın arkasında tut.',
    hp: 65, armor: 0, speed: 2.2, radius: 0.34, sight: 9,
    damage: 6, cooldown: 1.6, range: 6, mechanical: false, disrupt: 0, spells: ['fireball', 'chain'],
    cost: { main: 120, dem: 70 }, time: 18, pop: 2,
  },
};

export const BUILDINGS: Record<BuildingKind, BuildingDef> = {
  mizanUssu: {
    kind: 'mizanUssu', faction: 'mizan', role: 'base', name: 'Mizan Üssü',
    desc: 'Tesisatçı üretir, +8 Verim/sn.',
    hp: 1500, size: 4, sight: 11, height: 4.6, cost: { main: 500, dem: 0 }, time: 40, popCap: 20, mechanical: false,
  },
  sondaj: {
    kind: 'sondaj', faction: 'mizan', role: 'extractor', name: 'Sondaj',
    desc: 'Dem Gözesi üstüne kurulur. +6 Dem/sn; hatta bağlıyken +8 Dem, +5 Verim.',
    hp: 460, size: 2, sight: 7, height: 3.2, cost: { main: 100, dem: 0 }, time: 9, popCap: 0, mechanical: true,
  },
  boru: {
    kind: 'boru', faction: 'mizan', role: 'pipe', name: 'Boru Hattı',
    desc: 'Sondajı Üsse bağlar, yakınındakileri topraklar. Shift+Tık: zincir döşe.',
    hp: 90, size: 1, sight: 2.5, height: 0.5, cost: { main: 10, dem: 0 }, time: 0.9, popCap: 0, mechanical: false,
  },
  kisla: {
    kind: 'kisla', faction: 'mizan', role: 'barracks', name: 'Kışla',
    desc: 'Tüfekçi, Otomat, Batarya ve Kıvılcım Arabası üretir. Sağ tık: toplanma noktası.',
    hp: 700, size: 3, sight: 8, height: 2.6, cost: { main: 140, dem: 40 }, time: 14, popCap: 10, mechanical: true,
  },
  tazyik: {
    kind: 'tazyik', faction: 'mizan', role: 'tower', name: 'Tazyik Kulesi',
    desc: 'Seri buhar topu. Bağlı Boru Hattına bitişikse %25 hızlı atar.',
    hp: 520, size: 2, sight: 8.5, height: 2.7, cost: { main: 110, dem: 30 }, time: 11, popCap: 0, mechanical: true,
    weapon: { damage: 10, cooldown: 0.75, range: 7, disrupt: 0, projectileSpeed: 0, linkedRate: 1.25 },
  },
  emanetUssu: {
    kind: 'emanetUssu', faction: 'emanet', role: 'base', name: 'Emanet Üssü',
    desc: 'Mürit üretir, +8 Adak/sn.',
    hp: 1500, size: 4, sight: 11, height: 4.2, cost: { main: 500, dem: 0 }, time: 40, popCap: 20, mechanical: false,
  },
  mabet: {
    kind: 'mabet', faction: 'emanet', role: 'extractor', name: 'Mabet',
    desc: 'Dem Gözesi üstüne kurulur; güçlü Dem alanı yayar. Kanala bağlıyken +8 Dem, +5 Adak.',
    hp: 430, size: 2, sight: 7, height: 3.2, cost: { main: 100, dem: 0 }, time: 9, popCap: 0, mechanical: false,
  },
  kanal: {
    kind: 'kanal', faction: 'emanet', role: 'pipe', name: 'Dem Kanalı',
    desc: 'Mabedi Üsse bağlar, hafif Dem alanı yayar. Shift+Tık: zincir döşe.',
    hp: 90, size: 1, sight: 2.5, height: 0.3, cost: { main: 10, dem: 0 }, time: 0.9, popCap: 0, mechanical: false,
  },
  tekke: {
    kind: 'tekke', faction: 'emanet', role: 'barracks', name: 'Tekke',
    desc: 'Şahit, Muhafız, Golem ve Arif üretir. Sağ tık: toplanma noktası.',
    hp: 680, size: 3, sight: 8, height: 2.6, cost: { main: 140, dem: 40 }, time: 14, popCap: 10, mechanical: false,
  },
  nobet: {
    kind: 'nobet', faction: 'emanet', role: 'tower', name: 'Nöbet Taşı',
    desc: 'Güdümlü ağır Dem küresi atar, geniş Dem alanı yayar.',
    hp: 500, size: 2, sight: 8.5, height: 3.1, cost: { main: 110, dem: 30 }, time: 11, popCap: 0, mechanical: false,
    weapon: { damage: 32, cooldown: 2.4, range: 7.5, disrupt: 3, projectileSpeed: 6.5, linkedRate: 1 },
  },
};

export const FACTIONS: Record<Faction, {
  name: string; main: string; mainIcon: string;
  units: Record<UnitRole, UnitKind>; buildings: Record<BuildingRole, BuildingKind>;
}> = {
  mizan: {
    name: 'Mizan', main: 'Verim', mainIcon: '⚙',
    units: { worker: 'tesisatci', ranged: 'tufekci', tank: 'otomat', siege: 'batarya', special: 'kivilcim' },
    buildings: { base: 'mizanUssu', extractor: 'sondaj', pipe: 'boru', barracks: 'kisla', tower: 'tazyik' },
  },
  emanet: {
    name: 'Emanet', main: 'Adak', mainIcon: '✦',
    units: { worker: 'murit', ranged: 'sahit', tank: 'muhafiz', siege: 'golem', special: 'arif' },
    buildings: { base: 'emanetUssu', extractor: 'mabet', pipe: 'kanal', barracks: 'tekke', tower: 'nobet' },
  },
};
