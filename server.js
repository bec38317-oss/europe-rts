const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));

const MAP_W = 5600;
const MAP_H = 3400;
const MAX_POP_CAP = 200;
const BASE_POP_CAP = 25;
const DEPOT_POP_BONUS = 25;

// 북아메리카와 남아메리카가 육지 지협으로 연결된 대륙 폴리곤
const WORLD_LANDMASSES = [
  [
    [240, 440], [520, 340], [920, 290], [1380, 360], [1560, 620],
    [1360, 1020], [1140, 1280], [1220, 1520], [1580, 1680], [1840, 2080],
    [1580, 2740], [1320, 3140], [1180, 2540], [1120, 1860], [1040, 1520],
    [840, 1380], [560, 1060], [320, 740]
  ],
  [[1580, 180], [1980, 150], [2040, 460], [1680, 540]],
  [[2180, 760], [2360, 730], [2380, 960], [2180, 980]],
  [
    [2420, 440], [2940, 330], [3180, 580], [3120, 1140],
    [2780, 1260], [2660, 1440], [2560, 1220], [2320, 1280], [2240, 1040]
  ],
  [
    [2320, 1420], [2960, 1380], [3340, 1780], [3140, 2620],
    [2780, 2980], [2580, 2480], [2240, 1980]
  ],
  [[3360, 2360], [3480, 2420], [3400, 2740], [3290, 2680]],
  [
    [3180, 520], [4540, 330], [5260, 490], [5380, 1140],
    [4880, 1580], [4460, 1680], [4160, 2120], [3920, 1720],
    [3420, 1520], [3180, 1240]
  ],
  [[5020, 980], [5260, 900], [5300, 1280], [5060, 1320]],
  [[4280, 1820], [4620, 1920], [4940, 2220], [4440, 2280]],
  [[4420, 2380], [5160, 2340], [5240, 2880], [4520, 2940]],
  [[5360, 2860], [5500, 3040], [5380, 3180]]
];

function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    const intersect = ((yi > y) !== (yj > y)) &&
      (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function isLand(x, y) {
  for (let i = 0; i < WORLD_LANDMASSES.length; i++) {
    if (pointInPolygon(x, y, WORLD_LANDMASSES[i])) return true;
  }
  return false;
}

function findNearestLand(x, y, maxRadius = 500) {
  if (isLand(x, y)) return { x, y };
  for (let r = 20; r <= maxRadius; r += 20) {
    const steps = 24;
    for (let s = 0; s < steps; s++) {
      const ang = (s / steps) * Math.PI * 2;
      const nx = Math.max(120, Math.min(MAP_W - 120, x + Math.cos(ang) * r));
      const ny = Math.max(120, Math.min(MAP_H - 120, y + Math.sin(ang) * r));
      if (isLand(nx, ny)) return { x: nx, y: ny };
    }
  }
  return { x: 2750, y: 880 };
}

function findNearestWater(x, y, maxRadius = 500) {
  if (!isLand(x, y)) return { x, y };
  for (let r = 20; r <= maxRadius; r += 20) {
    const steps = 24;
    for (let s = 0; s < steps; s++) {
      const ang = (s / steps) * Math.PI * 2;
      const nx = Math.max(120, Math.min(MAP_W - 120, x + Math.cos(ang) * r));
      const ny = Math.max(120, Math.min(MAP_H - 120, y + Math.sin(ang) * r));
      if (!isLand(nx, ny)) return { x: nx, y: ny };
    }
  }
  return { x: 1950, y: 1200 };
}

const FACTIONS = {
  GER: { name: '독일 연방', color: '#3b82f6' },
  FRA: { name: '프랑스 공화국', color: '#ef4444' },
  GBR: { name: '영국 왕국', color: '#f59e0b' },
  RUS: { name: '러시아 연방', color: '#10b981' },
  USA: { name: '미합중국', color: '#06b6d4' }
};

// 현실 기반 유닛 (일꾼 제외 최소 30초 이상, 해상 함선 3종 포함)
const UNIT_SPECS = {
  WORKER:       { kind: 'HUMAN', name: '공병',       pop: 1, costSup: 50,  costSteel: 0,   trainSec: 12.0, hp: 85,  armor: 1,  radius: 12, range: 48,  dmg: 9,  speed: 148, fireCd: 0.85, reloadSec: 0.45, projSpeed: 0,    splash: 0,   air: false, naval: false, clip: 6,  reqTech: null },
  RIFLE:        { kind: 'HUMAN', name: '보병',       pop: 1, costSup: 80,  costSteel: 10,  trainSec: 30.0, hp: 130, armor: 1,  radius: 12, range: 215, dmg: 18, speed: 126, fireCd: 0.55, reloadSec: 0.85, projSpeed: 860,  splash: 0,   air: false, naval: false, clip: 14, reqTech: null },
  MEDIC:        { kind: 'HUMAN', name: '야전의무병', pop: 1, costSup: 110, costSteel: 15,  trainSec: 32.0, hp: 115, armor: 1,  radius: 12, range: 165, dmg: 15, speed: 132, fireCd: 0.70, reloadSec: 0.60, projSpeed: 0,    splash: 0,   air: false, naval: false, clip: 12, reqTech: null, isMedic: true },
  GRENADIER:    { kind: 'HUMAN', name: '척탄병',     pop: 2, costSup: 120, costSteel: 25,  trainSec: 34.0, hp: 150, armor: 2,  radius: 13, range: 195, dmg: 34, speed: 116, fireCd: 1.15, reloadSec: 1.05, projSpeed: 490,  splash: 64,  air: false, naval: false, clip: 4,  reqTech: null },
  SNIPER:       { kind: 'HUMAN', name: '저격수',     pop: 2, costSup: 150, costSteel: 30,  trainSec: 36.0, hp: 100, armor: 1,  radius: 12, range: 390, dmg: 58, speed: 112, fireCd: 1.45, reloadSec: 1.25, projSpeed: 1240, splash: 0,   air: false, naval: false, clip: 5,  reqTech: 'SNIPER_OPS' },
  COMMANDO:     { kind: 'HUMAN', name: '특공대',     pop: 2, costSup: 170, costSteel: 40,  trainSec: 36.0, hp: 175, armor: 3,  radius: 13, range: 175, dmg: 27, speed: 160, fireCd: 0.35, reloadSec: 0.75, projSpeed: 920,  splash: 0,   air: false, naval: false, clip: 24, reqTech: 'SPEC_OPS' },
  FLAMER:       { kind: 'HUMAN', name: '화염방사병', pop: 2, costSup: 155, costSteel: 45,  trainSec: 35.0, hp: 160, armor: 2,  radius: 13, range: 150, dmg: 30, speed: 118, fireCd: 0.30, reloadSec: 1.10, projSpeed: 430,  splash: 40,  air: false, naval: false, clip: 20, reqTech: 'INCENDIARY' },
  MORTAR:       { kind: 'HUMAN', name: '박격포병',   pop: 2, costSup: 185, costSteel: 55,  trainSec: 38.0, hp: 120, armor: 1,  radius: 13, range: 440, dmg: 50, speed: 98,  fireCd: 1.80, reloadSec: 1.30, projSpeed: 440,  splash: 80,  air: false, naval: false, clip: 4,  reqTech: 'ARTILLERY_DOC' },
  MG:           { kind: 'HUMAN', name: '중기관총병', pop: 2, costSup: 165, costSteel: 50,  trainSec: 35.0, hp: 155, armor: 3,  radius: 13, range: 260, dmg: 22, speed: 102, fireCd: 0.25, reloadSec: 1.35, projSpeed: 960,  splash: 0,   air: false, naval: false, clip: 32, reqTech: 'SPEC_OPS' },
  ARMOURED_CAR: { kind: 'MECH',  name: '장갑차',     pop: 3, costSup: 160, costSteel: 60,  trainSec: 35.0, hp: 240, armor: 5,  radius: 15, range: 245, dmg: 29, speed: 154, fireCd: 0.65, reloadSec: 0.90, projSpeed: 800,  splash: 0,   air: false, naval: false, clip: 16, reqTech: null },
  AA_TRUCK:     { kind: 'MECH',  name: '자주대공포', pop: 3, costSup: 190, costSteel: 80,  trainSec: 38.0, hp: 255, armor: 6,  radius: 15, range: 345, dmg: 40, speed: 130, fireCd: 0.50, reloadSec: 1.00, projSpeed: 1000, splash: 30,  air: false, naval: false, clip: 18, reqTech: 'AIR_DEFENSE' },
  TANK:         { kind: 'MECH',  name: '주력전차',   pop: 4, costSup: 220, costSteel: 95,  trainSec: 42.0, hp: 440, armor: 9,  radius: 17, range: 260, dmg: 50, speed: 96,  fireCd: 1.25, reloadSec: 1.05, projSpeed: 700,  splash: 50,  air: false, naval: false, clip: 8,  reqTech: 'MBT_ARMOR' },
  ARTILLERY:    { kind: 'MECH',  name: '자주포',     pop: 4, costSup: 260, costSteel: 125, trainSec: 45.0, hp: 200, armor: 5,  radius: 17, range: 510, dmg: 76, speed: 78,  fireCd: 1.85, reloadSec: 1.45, projSpeed: 520,  splash: 95,  air: false, naval: false, clip: 3,  reqTech: 'ARTILLERY_DOC' },
  BOMBER:       { kind: 'MECH',  name: '전략폭격기', pop: 5, costSup: 300, costSteel: 150, trainSec: 48.0, hp: 280, armor: 6,  radius: 18, range: 310, dmg: 85, speed: 210, fireCd: 1.50, reloadSec: 1.15, projSpeed: 560,  splash: 108, air: true,  naval: false, clip: 4,  reqTech: 'HEAVY_AVIATION' },
  TRANSPORT:    { kind: 'MECH',  name: '군용수송기', pop: 3, costSup: 180, costSteel: 70,  trainSec: 36.0, hp: 320, armor: 5,  radius: 18, range: 0,   dmg: 0,  speed: 230, fireCd: 1.0,  reloadSec: 1.0,  projSpeed: 0,    splash: 0,   air: true,  naval: false, clip: 1,  reqTech: 'HEAVY_AVIATION', isTransport: true, maxCargo: 6 },
  // 항구 생산 함선 3종
  CARGO_SHIP:   { kind: 'NAVAL', name: '수송선',     pop: 3, costSup: 170, costSteel: 75,  trainSec: 34.0, hp: 360, armor: 6,  radius: 19, range: 0,   dmg: 0,  speed: 175, fireCd: 1.0,  reloadSec: 1.0,  projSpeed: 0,    splash: 0,   air: false, naval: true,  clip: 1,  reqTech: 'NAVAL_OPS', isTransport: true, maxCargo: 8 },
  WARSHIP:      { kind: 'NAVAL', name: '전투선',     pop: 5, costSup: 280, costSteel: 140, trainSec: 44.0, hp: 560, armor: 10, radius: 22, range: 380, dmg: 68, speed: 135, fireCd: 1.35, reloadSec: 1.15, projSpeed: 760,  splash: 65,  air: false, naval: true,  clip: 6,  reqTech: 'NAVAL_OPS' },
  INFILTRATOR:  { kind: 'NAVAL', name: '침투선',     pop: 3, costSup: 190, costSteel: 85,  trainSec: 36.0, hp: 270, armor: 4,  radius: 16, range: 260, dmg: 38, speed: 210, fireCd: 0.48, reloadSec: 0.85, projSpeed: 940,  splash: 0,   air: false, naval: true,  clip: 16, reqTech: 'NAVAL_OPS' }
};

// 건물 (커맨더 본부 포함, 보급창 제외 전 건물 고유 기능 보유, 항구는 바다 전용)
const BLD_SPECS = {
  COMMANDER:    { name: '커맨더 본부',   costSup: 220, costSteel: 90,  hp: 2400, buildSec: 70.0, size: 50, reqTech: null,             placement: 'LAND',  isBase: true },
  HQ:           { name: '사령부',        costSup: 160, costSteel: 40,  hp: 2000, buildSec: 70.0, size: 48, reqTech: null,             placement: 'LAND',  isBase: true },
  SUPPLY_DEPOT: { name: '보급창',        costSup: 110, costSteel: 20,  hp: 680,  buildSec: 60.0, size: 34, reqTech: null,             placement: 'LAND' },
  FOUNDRY:      { name: '제철소',        costSup: 130, costSteel: 30,  hp: 720,  buildSec: 65.0, size: 36, reqTech: null,             placement: 'LAND' },
  BARRACKS:     { name: '병영',          costSup: 140, costSteel: 30,  hp: 800,  buildSec: 65.0, size: 36, reqTech: null,             placement: 'LAND' },
  RESEARCH:     { name: '군사연구소',    costSup: 180, costSteel: 70,  hp: 760,  buildSec: 70.0, size: 36, reqTech: null,             placement: 'LAND' },
  FACTORY:      { name: '군수공장',      costSup: 220, costSteel: 80,  hp: 1000, buildSec: 75.0, size: 40, reqTech: null,             placement: 'LAND' },
  TURRET:       { name: '대공·방어포대', costSup: 150, costSteel: 65,  hp: 840,  buildSec: 60.0, size: 30, reqTech: 'AIR_DEFENSE',    placement: 'LAND' },
  RADAR:        { name: '조기경보레이더', costSup: 170, costSteel: 75, hp: 700,  buildSec: 65.0, size: 34, reqTech: 'RADAR_SYS',      placement: 'LAND' },
  AIRFIELD:     { name: '비행장',        costSup: 250, costSteel: 100, hp: 900,  buildSec: 80.0, size: 40, reqTech: 'HEAVY_AVIATION', placement: 'LAND' },
  CMD_POST:     { name: '야전지휘소',    costSup: 280, costSteel: 130, hp: 1120, buildSec: 85.0, size: 42, reqTech: 'SPEC_OPS',       placement: 'LAND' },
  PORT:         { name: '항구',          costSup: 210, costSteel: 95,  hp: 920,  buildSec: 75.0, size: 42, reqTech: 'NAVAL_OPS',      placement: 'WATER' }
};

const TECH_SPECS = {
  NAVAL_OPS:      { name: '해군·항구 해금',       sup: 150, steel: 80,  sec: 24.0, unlocksBld: 'PORT' },
  SNIPER_OPS:     { name: '저격병 운용 해금',      sup: 110, steel: 40,  sec: 22.0, unlocksUnit: 'SNIPER' },
  SPEC_OPS:       { name: '특공대·야전지휘소 해금',sup: 140, steel: 65,  sec: 26.0, unlocksUnit: 'COMMANDO', unlocksBld: 'CMD_POST' },
  INCENDIARY:     { name: '화염방사병 운용 해금',  sup: 120, steel: 55,  sec: 22.0, unlocksUnit: 'FLAMER' },
  ARTILLERY_DOC:  { name: '포병 교리 해금',        sup: 150, steel: 75,  sec: 28.0, unlocksUnit: 'MORTAR' },
  AIR_DEFENSE:    { name: '대공포·방어포대 해금',  sup: 140, steel: 70,  sec: 24.0, unlocksUnit: 'AA_TRUCK', unlocksBld: 'TURRET' },
  MBT_ARMOR:      { name: '주력전차 생산 해금',    sup: 170, steel: 90,  sec: 28.0, unlocksUnit: 'TANK' },
  RADAR_SYS:      { name: '조기경보레이더 해금',   sup: 130, steel: 65,  sec: 24.0, unlocksBld: 'RADAR' },
  HEAVY_AVIATION: { name: '비행장·폭격·수송 해금', sup: 180, steel: 100, sec: 30.0, unlocksBld: 'AIRFIELD' }
};

function createRoom(id, name, maxPlayers) {
  const resources = [];
  for (let i = 0; i < 48; i++) {
    const rx = 380 + (i % 12) * 440 + (Math.random() * 140 - 70);
    const ry = 360 + Math.floor(i / 12) * 720 + (Math.random() * 140 - 70);
    const landPos = findNearestLand(rx, ry, 550);
    resources.push({
      id: `res_${i}`,
      kind: i % 3 === 2 ? 'STEEL' : 'SUPPLY',
      x: landPos.x,
      y: landPos.y,
      amount: 12000
    });
  }
  return {
    id,
    name,
    maxPlayers,
    players: {},
    units: {},
    buildings: {},
    resources,
    projectiles: [],
    particles: [],
    shockwaves: []
  };
}

const rooms = {
  'world-1': createRoom('world-1', '🌍 [공식 전장 1] 유라시아·대서양 총력전', 12),
  'world-2': createRoom('world-2', '🌐 [공식 전장 2] 다극 패권 대전', 12)
};

let uidCounter = 1;
const nextId = (prefix) => `${prefix}_${uidCounter++}`;

function isPlacementValid(room, type, x, y) {
  const spec = BLD_SPECS[type];
  if (!spec) return false;
  const size = spec.size || 36;
  const land = isLand(x, y);

  if (spec.placement === 'WATER') {
    if (land) return false;
  } else {
    if (!land) return false;
  }

  for (const bid in room.buildings) {
    const b = room.buildings[bid];
    const bSize = BLD_SPECS[b.type]?.size || 36;
    if (Math.hypot(b.x - x, b.y - y) < size + bSize + 20) return false;
  }
  for (const uid in room.units) {
    const u = room.units[uid];
    const uSpec = UNIT_SPECS[u.type];
    const isFree = uSpec?.air || (spec.placement === 'WATER' && uSpec?.naval);
    if (!isFree && Math.hypot(u.x - x, u.y - y) < size + (uSpec?.radius || 14) + 12) return false;
  }
  if (spec.placement === 'LAND') {
    for (const r of room.resources) {
      if (r.amount > 0 && Math.hypot(r.x - x, r.y - y) < size + 24) return false;
    }
  }
  return true;
}

function getPlayerPopInfo(room, playerId) {
  let usedPop = 0;
  for (const uid in room.units) {
    const u = room.units[uid];
    if (u.ownerId === playerId) {
      usedPop += (UNIT_SPECS[u.type]?.pop || 1);
    }
  }
  for (const bid in room.buildings) {
    const b = room.buildings[bid];
    if (b.ownerId === playerId && Array.isArray(b.queue)) {
      for (const item of b.queue) {
        if (item.kind === 'UNIT') {
          usedPop += (UNIT_SPECS[item.key]?.pop || 1);
        }
      }
    }
  }

  let depotCount = 0;
  for (const bid in room.buildings) {
    const b = room.buildings[bid];
    if (b.ownerId === playerId && b.type === 'SUPPLY_DEPOT' && b.built) {
      depotCount += 1;
    }
  }

  const maxPop = Math.min(MAX_POP_CAP, BASE_POP_CAP + depotCount * DEPOT_POP_BONUS);
  return { usedPop, maxPop };
}

function getUnitStats(u) {
  return UNIT_SPECS[u.type];
}

function spawnParticles(room, x, y, count, color, speedMax, life, size) {
  for (let i = 0; i < count; i++) {
    const ang = Math.random() * Math.PI * 2;
    const spd = (0.2 + Math.random() * 0.8) * speedMax;
    room.particles.push({
      x,
      y,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd,
      color,
      life: life * (0.6 + Math.random() * 0.6),
      maxLife: life,
      size: size * (0.65 + Math.random() * 0.75)
    });
  }
}

function spawnShockwave(room, x, y, maxRadius, color) {
  room.shockwaves.push({
    x,
    y,
    radius: 8,
    maxRadius,
    color,
    life: 0.35,
    maxLife: 0.35
  });
}

function createBuildingObj(ownerId, type, x, y, built = false) {
  const spec = BLD_SPECS[type];
  return {
    id: nextId(BLD_SPECS[type]?.isBase ? 'base' : 'bld'),
    ownerId,
    type,
    x,
    y,
    hp: built ? spec.hp : Math.max(80, Math.round(spec.hp * 0.2)),
    maxHp: spec.hp,
    built,
    buildProgress: built ? 1 : 0.05,
    buildRemainSec: built ? 0 : (spec.buildSec || 60),
    hasWorker: built,
    queue: [],
    turretCd: 0,
    incomeTimer: 0,
    alertCd: 0,
    buffTimer: 0
  };
}

function createUnitObj(ownerId, type, x, y) {
  const spec = UNIT_SPECS[type];
  let pos = { x, y };
  if (spec.naval) pos = findNearestWater(x, y, 450);
  else if (!spec.air) pos = findNearestLand(x, y, 350);

  return {
    id: nextId('u'),
    ownerId,
    type,
    x: pos.x,
    y: pos.y,
    tx: pos.x,
    ty: pos.y + 24,
    angle: Math.PI / 2,
    walkPhase: Math.random() * 6,
    recoil: 0,
    reloadTimer: 0,
    maxReload: spec.reloadSec || 1,
    muzzleFlash: 0,
    hp: spec.hp,
    maxHp: spec.hp,
    cooldown: 0,
    ammo: spec.clip,
    maxAmmo: spec.clip,
    cargo: 0,
    cargoKind: 'SUPPLY',
    passengers: [],
    boardTargetId: null,
    dropDest: null,
    stance: 'NORMAL',
    state: 'IDLE',
    targetResId: null,
    targetId: null,
    targetBldId: null
  };
}

// 처음에 커맨더 본부(COMMANDER 건물) 1개 + 공병(WORKER) 4기 기본 지급
function spawnPlayerBase(room, socketId, nickname, factionKey) {
  const faction = FACTIONS[factionKey] || FACTIONS.GER;
  const existingBlds = Object.values(room.buildings);

  let bestPos = findNearestLand(2750, 880);
  let bestScore = -1;

  for (let attempt = 0; attempt < 50; attempt++) {
    const rawX = 450 + Math.random() * (MAP_W - 900);
    const rawY = 400 + Math.random() * (MAP_H - 800);
    if (!isLand(rawX, rawY)) continue;

    let minD = Infinity;
    for (const eb of existingBlds) {
      minD = Math.min(minD, Math.hypot(eb.x - rawX, eb.y - rawY));
    }
    if (existingBlds.length === 0 || minD > bestScore) {
      bestScore = minD;
      bestPos = { x: rawX, y: rawY };
    }
  }

  room.players[socketId] = {
    id: socketId,
    nickname: nickname || `사령관_${socketId.slice(0, 4)}`,
    faction: factionKey,
    factionName: faction.name,
    color: faction.color,
    supplies: 750,
    steel: 350,
    pop: 4,
    maxPop: BASE_POP_CAP,
    unlockedTechs: {}
  };

  const cmdBase = createBuildingObj(socketId, 'COMMANDER', bestPos.x, bestPos.y, true);
  room.buildings[cmdBase.id] = cmdBase;

  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const wPt = findNearestLand(bestPos.x + Math.cos(ang) * 76, bestPos.y + Math.sin(ang) * 76, 180);
    const worker = createUnitObj(socketId, 'WORKER', wPt.x, wPt.y);
    room.units[worker.id] = worker;
  }
}

function cleanupPlayer(room, socketId) {
  delete room.players[socketId];
  for (const id in room.units) {
    if (room.units[id].ownerId === socketId) delete room.units[id];
  }
  for (const id in room.buildings) {
    if (room.buildings[id].ownerId === socketId) delete room.buildings[id];
  }
}

function applyDamage(room, targetId, rawDmg, attackerOwnerId) {
  const unit = room.units[targetId];
  if (unit && unit.ownerId !== attackerOwnerId) {
    const tStats = getUnitStats(unit);
    const finalDmg = Math.max(3, Math.round(rawDmg - tStats.armor * 0.5));
    unit.hp -= finalDmg;
    spawnParticles(room, unit.x, unit.y, 5, '#ef4444', 100, 0.32, 3.2);
    if (unit.hp <= 0) {
      spawnParticles(room, unit.x, unit.y, 18, '#f97316', 180, 0.6, 4.8);
      spawnShockwave(room, unit.x, unit.y, 28, '#fb923c');
      delete room.units[targetId];
    }
    return;
  }
  const bld = room.buildings[targetId];
  if (bld && bld.ownerId !== attackerOwnerId) {
    bld.hp -= Math.max(4, Math.round(rawDmg));
    spawnParticles(room, bld.x + (Math.random() - 0.5) * 32, bld.y + (Math.random() - 0.5) * 32, 6, '#fbbf24', 110, 0.38, 3.6);
    if (bld.hp <= 0) {
      spawnParticles(room, bld.x, bld.y, 32, '#ef4444', 240, 0.85, 6.5);
      spawnShockwave(room, bld.x, bld.y, 75, '#f87171');
      delete room.buildings[targetId];
    }
  }
}

function applySplashDamage(room, x, y, radius, rawDmg, attackerOwnerId) {
  spawnParticles(room, x, y, 22, '#fb923c', 210, 0.6, 5.2);
  spawnParticles(room, x, y, 12, '#fef08a', 130, 0.38, 3.2);
  spawnShockwave(room, x, y, radius, '#fb923c');

  for (const uid in room.units) {
    const u = room.units[uid];
    if (u && u.ownerId !== attackerOwnerId) {
      const d = Math.hypot(u.x - x, u.y - y);
      if (d <= radius) {
        const falloff = 1 - (d / (radius + 1)) * 0.45;
        applyDamage(room, uid, rawDmg * falloff, attackerOwnerId);
      }
    }
  }
  for (const bid in room.buildings) {
    const b = room.buildings[bid];
    if (b && b.ownerId !== attackerOwnerId) {
      const d = Math.hypot(b.x - x, b.y - y);
      if (d <= radius + (BLD_SPECS[b.type]?.size || 36) * 0.5) {
        applyDamage(room, bid, rawDmg * 0.85, attackerOwnerId);
      }
    }
  }
}

function emitRoomList() {
  const list = Object.values(rooms).map(r => ({
    id: r.id,
    name: r.name,
    count: Object.keys(r.players).length,
    max: r.maxPlayers
  }));
  io.emit('roomList', list);
}

io.on('connection', (socket) => {
  let currentRoomId = null;

  socket.on('getRooms', () => {
    const list = Object.values(rooms).map(r => ({
      id: r.id,
      name: r.name,
      count: Object.keys(r.players).length,
      max: r.maxPlayers
    }));
    socket.emit('roomList', list);
  });

  socket.on('createRoom', ({ title, maxPlayers, nickname, faction }) => {
    const cleanTitle = (title || '').trim() || `전술 방_${Date.now().toString().slice(-4)}`;
    const cap = Math.max(2, Math.min(20, Number(maxPlayers) || 10));
    const roomId = `custom-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    rooms[roomId] = createRoom(roomId, `⚔️ ${cleanTitle}`, cap);
    emitRoomList();

    currentRoomId = roomId;
    socket.join(roomId);
    spawnPlayerBase(rooms[roomId], socket.id, nickname, faction);
    socket.emit('joined', {
      roomId,
      roomName: rooms[roomId].name,
      playerId: socket.id,
      mapW: MAP_W,
      mapH: MAP_H
    });
  });

  socket.on('joinRoom', ({ roomId, nickname, faction }) => {
    const room = rooms[roomId];
    if (!room) return;
    if (Object.keys(room.players).length >= room.maxPlayers) {
      socket.emit('joinError', '서버 인원이 가득 찼습니다.');
      return;
    }

    currentRoomId = roomId;
    socket.join(roomId);
    spawnPlayerBase(room, socket.id, nickname, faction);
    emitRoomList();

    socket.emit('joined', {
      roomId,
      roomName: room.name,
      playerId: socket.id,
      mapW: MAP_W,
      mapH: MAP_H
    });
  });

  socket.on('cmdMove', ({ unitIds, x, y, moveOnly = false }) => {
    const room = rooms[currentRoomId];
    if (!room || !Array.isArray(unitIds)) return;
    const cols = Math.ceil(Math.sqrt(Math.max(1, unitIds.length)));
    const spacing = 30;

    unitIds.forEach((uid, idx) => {
      const u = room.units[uid];
      if (!u || u.ownerId !== socket.id) return;
      const spec = UNIT_SPECS[u.type];

      const rIdx = Math.floor(idx / cols) - (cols - 1) / 2;
      const cIdx = (idx % cols) - (cols - 1) / 2;
      let gx = Math.max(60, Math.min(MAP_W - 60, x + cIdx * spacing));
      let gy = Math.max(60, Math.min(MAP_H - 60, y + rIdx * spacing));

      if (spec.naval) {
        const wPt = findNearestWater(gx, gy, 380);
        gx = wPt.x;
        gy = wPt.y;
      } else if (!spec.air) {
        const landPt = findNearestLand(gx, gy, 320);
        gx = landPt.x;
        gy = landPt.y;
      }

      u.tx = gx;
      u.ty = gy;
      u.targetId = null;
      u.targetResId = null;
      u.targetBldId = null;
      u.boardTargetId = null;
      u.dropDest = null;
      u.stance = moveOnly ? 'MOVE_ONLY' : 'NORMAL';
      u.state = 'MOVE';
    });
  });

  socket.on('cmdStop', ({ unitIds }) => {
    const room = rooms[currentRoomId];
    if (!room || !Array.isArray(unitIds)) return;
    unitIds.forEach(uid => {
      const u = room.units[uid];
      if (u && u.ownerId === socket.id) {
        u.tx = u.x;
        u.ty = u.y;
        u.targetId = null;
        u.targetResId = null;
        u.targetBldId = null;
        u.boardTargetId = null;
        u.dropDest = null;
        u.stance = 'STOP';
        u.state = 'IDLE';
      }
    });
  });

  socket.on('cmdHold', ({ unitIds }) => {
    const room = rooms[currentRoomId];
    if (!room || !Array.isArray(unitIds)) return;
    unitIds.forEach(uid => {
      const u = room.units[uid];
      if (u && u.ownerId === socket.id) {
        u.tx = u.x;
        u.ty = u.y;
        u.targetResId = null;
        u.targetBldId = null;
        u.boardTargetId = null;
        u.dropDest = null;
        u.stance = 'HOLD';
        u.state = 'HOLD';
      }
    });
  });

  socket.on('cmdAttackMove', ({ unitIds, x, y, targetId }) => {
    const room = rooms[currentRoomId];
    if (!room || !Array.isArray(unitIds)) return;
    const cols = Math.ceil(Math.sqrt(Math.max(1, unitIds.length)));
    const spacing = 30;

    unitIds.forEach((uid, idx) => {
      const u = room.units[uid];
      if (!u || u.ownerId !== socket.id) return;
      const spec = UNIT_SPECS[u.type];

      u.stance = 'NORMAL';
      u.targetResId = null;
      u.targetBldId = null;
      u.boardTargetId = null;
      u.dropDest = null;

      if (targetId) {
        u.targetId = targetId;
        u.state = 'ATTACK';
      } else {
        const rIdx = Math.floor(idx / cols) - (cols - 1) / 2;
        const cIdx = (idx % cols) - (cols - 1) / 2;
        let gx = Math.max(60, Math.min(MAP_W - 60, x + cIdx * spacing));
        let gy = Math.max(60, Math.min(MAP_H - 60, y + rIdx * spacing));
        if (spec.naval) {
          const wPt = findNearestWater(gx, gy, 380);
          gx = wPt.x;
          gy = wPt.y;
        } else if (!spec.air) {
          const landPt = findNearestLand(gx, gy, 320);
          gx = landPt.x;
          gy = landPt.y;
        }
        u.targetId = null;
        u.tx = gx;
        u.ty = gy;
        u.state = 'ATTACK_MOVE';
      }
    });
  });

  socket.on('cmdBoardTransport', ({ unitIds, transportId }) => {
    const room = rooms[currentRoomId];
    if (!room || !Array.isArray(unitIds)) return;
    const tp = room.units[transportId];
    if (!tp || tp.ownerId !== socket.id || !UNIT_SPECS[tp.type]?.isTransport) return;

    unitIds.forEach(uid => {
      const u = room.units[uid];
      if (!u || u.ownerId !== socket.id || u.id === transportId) return;
      const uSpec = UNIT_SPECS[u.type];
      if (uSpec.air || uSpec.naval) return;
      u.stance = 'NORMAL';
      u.state = 'BOARD';
      u.boardTargetId = transportId;
      const landNearTp = findNearestLand(tp.x, tp.y, 260);
      u.tx = landNearTp.x;
      u.ty = landNearTp.y;
    });
  });

  socket.on('cmdTransportMoveAndDrop', ({ transportId, x, y }) => {
    const room = rooms[currentRoomId];
    if (!room) return;
    const tp = room.units[transportId];
    if (!tp || tp.ownerId !== socket.id || !UNIT_SPECS[tp.type]?.isTransport) return;

    const dropPt = findNearestLand(x, y, 450);
    if (tp.type === 'CARGO_SHIP') {
      const seaPt = findNearestWater(dropPt.x, dropPt.y, 320);
      tp.tx = seaPt.x;
      tp.ty = seaPt.y;
    } else {
      tp.tx = dropPt.x;
      tp.ty = dropPt.y;
    }
    tp.dropDest = (tp.passengers && tp.passengers.length > 0) ? dropPt : null;
    tp.state = 'MOVE';
  });

  socket.on('cmdGather', ({ unitIds, resId }) => {
    const room = rooms[currentRoomId];
    if (!room || !Array.isArray(unitIds)) return;
    const res = room.resources.find(r => r.id === resId);
    if (!res) return;

    unitIds.forEach(uid => {
      const u = room.units[uid];
      if (u && u.ownerId === socket.id && u.type === 'WORKER') {
        u.stance = 'NORMAL';
        u.state = 'GATHER';
        u.targetResId = resId;
        u.targetId = null;
        u.targetBldId = null;
        u.boardTargetId = null;
        u.tx = res.x;
        u.ty = res.y;
      }
    });
  });

  socket.on('startConstruct', ({ type, x, y, builderIds }) => {
    const room = rooms[currentRoomId];
    if (!room) return;
    const player = room.players[socket.id];
    const spec = BLD_SPECS[type];
    if (!player || !spec) return;

    if (spec.reqTech && !player.unlockedTechs[spec.reqTech]) {
      socket.emit('notice', '군사연구소에서 해당 건물 해금 연구를 먼저 완료하세요.');
      return;
    }

    if (!isPlacementValid(room, type, x, y)) {
      socket.emit('notice', spec.placement === 'WATER'
        ? '항구는 바다 위 빈 공간에만 설치할 수 있습니다!'
        : '설치 불가 위치입니다! (육지이며 건물·유닛·자원과 겹치지 않아야 합니다)');
      return;
    }

    if (player.supplies < spec.costSup || player.steel < spec.costSteel) {
      socket.emit('notice', `자원 부족 (보급 ${spec.costSup}, 강철 ${spec.costSteel})`);
      return;
    }

    player.supplies -= spec.costSup;
    player.steel -= spec.costSteel;

    const bld = createBuildingObj(socket.id, type, x, y, false);
    room.buildings[bld.id] = bld;

    let workers = Array.isArray(builderIds)
      ? builderIds.map(id => room.units[id]).filter(u => u && u.ownerId === socket.id && u.type === 'WORKER')
      : [];

    if (workers.length === 0) {
      const myWorkers = Object.values(room.units).filter(u => u.ownerId === socket.id && u.type === 'WORKER');
      myWorkers.sort((a, b) => Math.hypot(a.x - bld.x, a.y - bld.y) - Math.hypot(b.x - bld.x, b.y - bld.y));
      if (myWorkers[0]) workers = [myWorkers[0]];
    }

    workers.forEach(w => {
      const workPt = spec.placement === 'WATER'
        ? findNearestLand(bld.x, bld.y, 260)
        : { x: bld.x, y: bld.y + spec.size + 18 };
      w.stance = 'NORMAL';
      w.state = 'BUILD';
      w.targetBldId = bld.id;
      w.targetResId = null;
      w.targetId = null;
      w.tx = workPt.x;
      w.ty = workPt.y;
    });
  });

  socket.on('queueTrain', ({ buildingId, unitType }) => {
    const room = rooms[currentRoomId];
    if (!room) return;
    const player = room.players[socket.id];
    const spec = UNIT_SPECS[unitType];
    if (!player || !spec) return;

    if (spec.reqTech && !player.unlockedTechs[spec.reqTech]) {
      socket.emit('notice', '군사연구소에서 해당 병력 해금 연구를 먼저 완료하세요.');
      return;
    }

    const bld = room.buildings[buildingId];
    if (!bld || bld.ownerId !== socket.id || !bld.built) {
      socket.emit('notice', '완공된 내 건물을 선택해 주세요.');
      return;
    }
    if (bld.queue.length >= 5) {
      socket.emit('notice', '생산 예약은 최대 5개까지 가능합니다.');
      return;
    }

    const { usedPop, maxPop } = getPlayerPopInfo(room, socket.id);
    if (usedPop + spec.pop > maxPop) {
      socket.emit('notice', `인구 부족! (${usedPop + spec.pop}/${maxPop}) 보급창을 지어 인구를 늘리세요.`);
      return;
    }

    if (player.supplies < spec.costSup || player.steel < spec.costSteel) {
      socket.emit('notice', `자원 부족 (보급 ${spec.costSup}, 강철 ${spec.costSteel})`);
      return;
    }

    player.supplies -= spec.costSup;
    player.steel -= spec.costSteel;

    bld.queue.push({
      kind: 'UNIT',
      key: unitType,
      name: spec.name,
      pop: spec.pop,
      totalSec: spec.trainSec,
      remainSec: spec.trainSec
    });
  });

  socket.on('queueResearch', ({ buildingId, techKey }) => {
    const room = rooms[currentRoomId];
    if (!room) return;
    const player = room.players[socket.id];
    const tSpec = TECH_SPECS[techKey];
    if (!player || !tSpec) return;

    const bld = room.buildings[buildingId];
    if (!bld || bld.ownerId !== socket.id || !bld.built || bld.type !== 'RESEARCH') {
      socket.emit('notice', '완공된 군사연구소를 선택해 주세요.');
      return;
    }
    if (bld.queue.length >= 5) {
      socket.emit('notice', '연구 예약은 최대 5개까지 가능합니다.');
      return;
    }

    const alreadyUnlocked = !!player.unlockedTechs[techKey];
    const alreadyQueued = bld.queue.some(q => q.kind === 'TECH' && q.key === techKey);
    if (alreadyUnlocked || alreadyQueued) {
      socket.emit('notice', '이미 연구 완료되었거나 대기 중입니다.');
      return;
    }

    if (player.supplies < tSpec.sup || player.steel < tSpec.steel) {
      socket.emit('notice', `연구 자원 부족 (보급 ${tSpec.sup}, 강철 ${tSpec.steel})`);
      return;
    }

    player.supplies -= tSpec.sup;
    player.steel -= tSpec.steel;

    bld.queue.push({
      kind: 'TECH',
      key: techKey,
      name: tSpec.name,
      totalSec: tSpec.sec,
      remainSec: tSpec.sec
    });
  });

  socket.on('disconnect', () => {
    if (currentRoomId && rooms[currentRoomId]) {
      cleanupPlayer(rooms[currentRoomId], socket.id);
      emitRoomList();
    }
  });
});

const TICK_RATE = 20;
const DT = 1 / TICK_RATE;

setInterval(() => {
  for (const roomId in rooms) {
    const room = rooms[roomId];
    if (Object.keys(room.players).length === 0) continue;

    // 1. 건물 건설 & 생산/연구 & 고유 기능(보급창 제외)
    for (const bid in room.buildings) {
      const b = room.buildings[bid];
      if (!b) continue;
      const owner = room.players[b.ownerId];
      const bSpec = BLD_SPECS[b.type];

      if (!b.built) {
        let activeBuilders = 0;
        for (const uid in room.units) {
          const w = room.units[uid];
          if (w && w.ownerId === b.ownerId && w.type === 'WORKER') {
            if (Math.hypot(w.x - b.x, w.y - b.y) <= (bSpec?.size || 36) + 75) {
              activeBuilders++;
            }
          }
        }
        b.hasWorker = activeBuilders > 0;

        if (activeBuilders > 0) {
          const totalBuild = Math.max(10, bSpec?.buildSec || 60);
          b.buildRemainSec = Math.max(0, (b.buildRemainSec ?? totalBuild) - DT * activeBuilders);
          b.buildProgress = Math.min(1, 1 - (b.buildRemainSec / totalBuild));
          b.hp = Math.min(b.maxHp, Math.max(80, Math.round(b.maxHp * b.buildProgress)));
          if (b.buildRemainSec <= 0) {
            b.built = true;
            b.buildProgress = 1;
            b.buildRemainSec = 0;
            b.hp = b.maxHp;
            spawnParticles(room, b.x, b.y, 16, '#4ade80', 110, 0.45, 4);
          }
        }
      } else {
        if (Array.isArray(b.queue) && b.queue.length > 0) {
          const item = b.queue[0];
          item.remainSec -= DT;
          if (item.remainSec <= 0) {
            b.queue.shift();
            if (item.kind === 'UNIT') {
              const uSpec = UNIT_SPECS[item.key];
              const bSize = bSpec?.size || 36;
              const uRad = uSpec?.radius || 14;
              const spawnPt = uSpec?.naval
                ? findNearestWater(b.x, b.y + bSize + uRad + 18, 280)
                : findNearestLand(b.x + (Math.random() - 0.5) * 40, b.y + bSize + uRad + 16, 220);
              const nu = createUnitObj(b.ownerId, item.key, spawnPt.x, spawnPt.y);
              room.units[nu.id] = nu;
              spawnParticles(room, nu.x, nu.y, 12, '#4ade80', 95, 0.4, 3.5);
            } else if (item.kind === 'TECH' && owner) {
              owner.unlockedTechs[item.key] = true;
              io.to(b.ownerId).emit('notice', `[연구소 해금 완료] ${item.name}`);
            }
          }
        }

        // 제철소 고유 기능: 5초마다 강철 +18 생산
        if (b.type === 'FOUNDRY' && owner) {
          b.incomeTimer = (b.incomeTimer || 0) + DT;
          if (b.incomeTimer >= 5.0) {
            b.incomeTimer = 0;
            owner.steel += 18;
          }
        }

        // 대공·방어포대 고유 기능: 주변 적 자동 포격
        if (b.type === 'TURRET') {
          if (b.turretCd > 0) b.turretCd -= DT;
          if (b.turretCd <= 0) {
            let nearest = null;
            let minD = 360;
            for (const uid in room.units) {
              const eu = room.units[uid];
              if (eu.ownerId !== b.ownerId) {
                const d = Math.hypot(eu.x - b.x, eu.y - b.y);
                if (d < minD) { minD = d; nearest = eu; }
              }
            }
            if (nearest) {
              b.turretCd = 1.05;
              room.projectiles.push({
                id: nextId('p'),
                ownerId: b.ownerId,
                targetId: nearest.id,
                type: 'TANK',
                x: b.x,
                y: b.y,
                tx: nearest.x,
                ty: nearest.y,
                speed: 780,
                dmg: 40,
                splash: 38,
                color: '#f97316',
                life: 2.0
              });
            }
          }
        }

        // 조기경보레이더 고유 기능: 반경 650 내 적 감지 시 경보 발령
        if (b.type === 'RADAR') {
          if (b.alertCd > 0) b.alertCd -= DT;
          if (b.alertCd <= 0) {
            for (const uid in room.units) {
              const eu = room.units[uid];
              if (eu.ownerId !== b.ownerId && Math.hypot(eu.x - b.x, eu.y - b.y) <= 650) {
                b.alertCd = 8.0;
                io.to(b.ownerId).emit('notice', '🚨 조기경보레이더 경보: 레이더 반경 내 적 부대 접근 감지!');
                break;
              }
            }
          }
        }

        // 야전지휘소 고유 기능: 반경 260 내 아군 유닛 주기적 체력 회복
        if (b.type === 'CMD_POST') {
          b.buffTimer = (b.buffTimer || 0) + DT;
          if (b.buffTimer >= 2.0) {
            b.buffTimer = 0;
            for (const uid in room.units) {
              const au = room.units[uid];
              if (au.ownerId === b.ownerId && au.hp < au.maxHp && Math.hypot(au.x - b.x, au.y - b.y) <= 260) {
                au.hp = Math.min(au.maxHp, au.hp + 12);
              }
            }
          }
        }
      }
    }

    // 2. 충격파
    for (let i = room.shockwaves.length - 1; i >= 0; i--) {
      const sw = room.shockwaves[i];
      sw.life -= DT;
      if (sw.life <= 0) {
        room.shockwaves.splice(i, 1);
        continue;
      }
      sw.radius = 8 + (sw.maxRadius - 8) * (1 - sw.life / sw.maxLife);
    }

    // 3. 파티클
    for (let i = room.particles.length - 1; i >= 0; i--) {
      const pt = room.particles[i];
      pt.life -= DT;
      if (pt.life <= 0) {
        room.particles.splice(i, 1);
        continue;
      }
      pt.x += pt.vx * DT;
      pt.y += pt.vy * DT;
      pt.vx *= 0.92;
      pt.vy *= 0.92;
    }

    // 4. 투사체
    for (let i = room.projectiles.length - 1; i >= 0; i--) {
      const p = room.projectiles[i];
      p.life -= DT;
      if (p.life <= 0) {
        room.projectiles.splice(i, 1);
        continue;
      }

      if (p.targetId && !p.splash) {
        const liveT = room.units[p.targetId] || room.buildings[p.targetId];
        if (liveT) {
          p.tx = liveT.x;
          p.ty = liveT.y;
        }
      }

      const dx = p.tx - p.x;
      const dy = p.ty - p.y;
      const dist = Math.hypot(dx, dy);
      const step = p.speed * DT;

      if (dist <= step + 8) {
        if (p.splash > 0) {
          applySplashDamage(room, p.tx, p.ty, p.splash, p.dmg, p.ownerId);
        } else {
          if (p.targetId) applyDamage(room, p.targetId, p.dmg, p.ownerId);
          spawnParticles(room, p.tx, p.ty, 6, '#fef08a', 100, 0.22, 2.8);
        }
        room.projectiles.splice(i, 1);
      } else {
        p.x += (dx / dist) * step;
        p.y += (dy / dist) * step;
      }
    }

    // 5. 유닛 이동·전투·건물/유닛 겹침 방지
    const unitList = Object.values(room.units);
    const bldList = Object.values(room.buildings);

    for (const u of unitList) {
      if (!room.units[u.id]) continue;
      const stats = getUnitStats(u);

      if (u.cooldown > 0) u.cooldown -= DT;
      if (u.recoil > 0) u.recoil = Math.max(0, u.recoil - DT * 4.2);
      if (u.muzzleFlash > 0) u.muzzleFlash = Math.max(0, u.muzzleFlash - DT * 9);

      if (u.reloadTimer > 0) {
        u.reloadTimer -= DT;
        if (u.reloadTimer <= 0) {
          u.ammo = u.maxAmmo;
        }
      }

      if (u.state === 'BOARD' && u.boardTargetId) {
        const tp = room.units[u.boardTargetId];
        if (!tp || !UNIT_SPECS[tp.type]?.isTransport || tp.ownerId !== u.ownerId) {
          u.state = 'IDLE';
          u.boardTargetId = null;
        } else {
          const d = Math.hypot(tp.x - u.x, tp.y - u.y);
          if (d <= 68) {
            tp.passengers = tp.passengers || [];
            if (tp.passengers.length < (UNIT_SPECS[tp.type].maxCargo || 6)) {
              tp.passengers.push({ ...u, state: 'IDLE', boardTargetId: null });
              delete room.units[u.id];
              continue;
            } else {
              u.state = 'IDLE';
              u.boardTargetId = null;
            }
          }
        }
      }

      if (u.type === 'WORKER' && u.state === 'BUILD') {
        const bld = room.buildings[u.targetBldId];
        if (!bld || bld.built) {
          u.state = 'IDLE';
          u.targetBldId = null;
        } else {
          const bSize = BLD_SPECS[bld.type]?.size || 36;
          const dist = Math.hypot(bld.x - u.x, bld.y - u.y);
          if (dist <= bSize + 58) {
            u.tx = u.x;
            u.ty = u.y;
            u.angle = Math.atan2(bld.y - u.y, bld.x - u.x);
            u.walkPhase += DT * 14;
            if (Math.random() < 0.35) {
              spawnParticles(room, bld.x + (Math.random() - 0.5) * 30, bld.y + (Math.random() - 0.5) * 30, 1, '#facc15', 70, 0.25, 2.6);
            }
          }
        }
      }

      if (u.type === 'WORKER' && (u.state === 'GATHER' || u.state === 'RETURN')) {
        const baseBld = Object.values(room.buildings).find(
          b => b.ownerId === u.ownerId && (b.type === 'HQ' || b.type === 'COMMANDER') && b.built
        );
        const res = room.resources.find(r => r.id === u.targetResId);

        if (u.state === 'GATHER' && res && res.amount > 0) {
          const dist = Math.hypot(res.x - u.x, res.y - u.y);
          if (dist > 36) {
            u.tx = res.x;
            u.ty = res.y;
          } else {
            u.tx = u.x;
            u.ty = u.y;
            u.angle = Math.atan2(res.y - u.y, res.x - u.x);
            u.walkPhase += DT * 11;
            const mined = Math.min(35, res.amount);
            res.amount -= mined;
            u.cargo = mined;
            u.cargoKind = res.kind;
            u.state = 'RETURN';
          }
        } else if (u.state === 'RETURN' && baseBld) {
          const bSize = BLD_SPECS[baseBld.type]?.size || 48;
          const dist = Math.hypot(baseBld.x - u.x, baseBld.y - u.y);
          if (dist > bSize + 22) {
            u.tx = baseBld.x;
            u.ty = baseBld.y;
          } else {
            const owner = room.players[u.ownerId];
            if (owner) {
              if (u.cargoKind === 'STEEL') owner.steel += u.cargo;
              else owner.supplies += u.cargo;
            }
            u.cargo = 0;
            u.state = 'GATHER';
          }
        }
      }

      if (stats.isMedic && u.stance !== 'STOP' && u.stance !== 'MOVE_ONLY') {
        let woundedAlly = null;
        let minHealDist = stats.range + 45;
        for (const aid in room.units) {
          const ally = room.units[aid];
          if (ally.ownerId === u.ownerId && ally.id !== u.id && ally.hp < ally.maxHp) {
            const d = Math.hypot(ally.x - u.x, ally.y - u.y);
            if (d < minHealDist) { minHealDist = d; woundedAlly = ally; }
          }
        }
        if (woundedAlly) {
          u.angle = Math.atan2(woundedAlly.y - u.y, woundedAlly.x - u.x);
          if (minHealDist > stats.range && u.stance !== 'HOLD') {
            u.tx = woundedAlly.x;
            u.ty = woundedAlly.y;
          } else if (minHealDist <= stats.range) {
            if (u.stance === 'HOLD') { u.tx = u.x; u.ty = u.y; }
            if (u.cooldown <= 0) {
              u.cooldown = stats.fireCd;
              woundedAlly.hp = Math.min(woundedAlly.maxHp, woundedAlly.hp + stats.dmg);
              spawnParticles(room, woundedAlly.x, woundedAlly.y, 4, '#4ade80', 55, 0.35, 3);
            }
          }
        }
      }

      let target = null;
      if (u.stance !== 'STOP' && u.stance !== 'MOVE_ONLY' && u.type !== 'WORKER' && !stats.isMedic && !stats.isTransport) {
        target = room.units[u.targetId] || room.buildings[u.targetId];
        if (target && target.ownerId === u.ownerId) target = null;

        if (!target) {
          const detectRange = u.stance === 'HOLD' ? stats.range : stats.range + 90;
          let minDist = detectRange;
          for (const eid in room.units) {
            const enemy = room.units[eid];
            if (enemy.ownerId !== u.ownerId) {
              const d = Math.hypot(enemy.x - u.x, enemy.y - u.y);
              if (d < minDist) { minDist = d; target = enemy; }
            }
          }
          if (!target) {
            for (const bid in room.buildings) {
              const eb = room.buildings[bid];
              if (eb.ownerId !== u.ownerId) {
                const d = Math.hypot(eb.x - u.x, eb.y - u.y);
                if (d < minDist) { minDist = d; target = eb; }
              }
            }
          }
        }
      }

      if (target) {
        const dist = Math.hypot(target.x - u.x, target.y - u.y);
        u.angle = Math.atan2(target.y - u.y, target.x - u.x);

        if (dist > stats.range && u.stance !== 'HOLD') {
          u.tx = target.x;
          u.ty = target.y;
        } else if (dist <= stats.range) {
          if (u.stance === 'HOLD') {
            u.tx = u.x;
            u.ty = u.y;
          }

          if (u.reloadTimer <= 0 && u.cooldown <= 0) {
            u.cooldown = stats.fireCd;
            u.recoil = 1;
            u.muzzleFlash = 1;
            u.ammo -= 1;
            if (u.ammo <= 0) {
              u.reloadTimer = stats.reloadSec;
              u.maxReload = stats.reloadSec;
            }

            const muzzleX = u.x + Math.cos(u.angle) * 16;
            const muzzleY = u.y + Math.sin(u.angle) * 16;
            spawnParticles(room, muzzleX, muzzleY, 4, '#fde047', 90, 0.14, 3);

            if (stats.projSpeed > 0) {
              const colorMap = {
                RIFLE: '#fef08a', GRENADIER: '#fb923c',
                SNIPER: '#38bdf8', COMMANDO: '#f87171', FLAMER: '#ff5722',
                MORTAR: '#facc15', MG: '#fde047', ARMOURED_CAR: '#38bdf8',
                AA_TRUCK: '#a855f7', TANK: '#f97316', ARTILLERY: '#f43f5e',
                BOMBER: '#ef4444', WARSHIP: '#fbbf24', INFILTRATOR: '#38bdf8'
              };
              room.projectiles.push({
                id: nextId('p'),
                ownerId: u.ownerId,
                targetId: target.id,
                type: u.type,
                x: muzzleX,
                y: muzzleY,
                tx: target.x,
                ty: target.y,
                speed: stats.projSpeed,
                dmg: stats.dmg,
                splash: stats.splash,
                color: colorMap[u.type] || '#fde047',
                life: 2.5
              });
            } else {
              applyDamage(room, target.id, stats.dmg, u.ownerId);
            }
          }
        }
      }

      // 유닛끼리 겹치지 않게 하는 분리력 + 지상 유닛-건물 충돌 회피/밀어내기
      let sepX = 0;
      let sepY = 0;
      const myRad = stats.radius || 13;

      if (!stats.air) {
        for (const other of unitList) {
          if (other.id === u.id || !room.units[other.id]) continue;
          const oSpec = UNIT_SPECS[other.type];
          if (oSpec?.air) continue;
          if (!!oSpec?.naval !== !!stats.naval) continue;
          const dxo = u.x - other.x;
          const dyo = u.y - other.y;
          const d = Math.hypot(dxo, dyo);
          const minSep = myRad + (oSpec?.radius || 13) + 4;
          if (d > 0.01 && d < minSep) {
            const push = ((minSep - d) / minSep) * 135;
            sepX += (dxo / d) * push;
            sepY += (dyo / d) * push;
          }
        }

        if (!stats.naval) {
          for (const bld of bldList) {
            if (!room.buildings[bld.id]) continue;
            const bSpec = BLD_SPECS[bld.type];
            if (bSpec?.placement === 'WATER') continue;
            const bSize = bSpec?.size || 36;
            const dxB = u.x - bld.x;
            const dyB = u.y - bld.y;
            const dB = Math.hypot(dxB, dyB);
            const minBldSep = bSize + myRad + 8;
            if (dB < minBldSep) {
              const nx = dB > 0.01 ? dxB / dB : 0;
              const ny = dB > 0.01 ? dyB / dB : 1;
              const pen = minBldSep - dB;
              sepX += nx * pen * 14;
              sepY += ny * pen * 14;
            }
          }
        }
      }

      const dx = u.tx - u.x;
      const dy = u.ty - u.y;
      const dist = Math.hypot(dx, dy);

      if (dist > 3 || Math.hypot(sepX, sepY) > 1) {
        if (dist > 3 && !target) u.angle = Math.atan2(dy, dx);
        const moveVx = dist > 3 ? (dx / dist) * stats.speed : 0;
        const moveVy = dist > 3 ? (dy / dist) * stats.speed : 0;
        let nextX = u.x + (moveVx + sepX) * DT;
        let nextY = u.y + (moveVy + sepY) * DT;

        if (!stats.air && !stats.naval) {
          for (const bld of bldList) {
            if (!room.buildings[bld.id]) continue;
            const bSpec = BLD_SPECS[bld.type];
            if (bSpec?.placement === 'WATER') continue;
            const bSize = bSpec?.size || 36;
            const minBldDist = bSize + myRad + 6;
            const bx = nextX - bld.x;
            const by = nextY - bld.y;
            const bd = Math.hypot(bx, by);
            if (bd < minBldDist) {
              const ux = bd > 0.01 ? bx / bd : 0;
              const uy = bd > 0.01 ? by / bd : 1;
              nextX = bld.x + ux * minBldDist;
              nextY = bld.y + uy * minBldDist;
            }
          }
        }

        const terrainOk = stats.air ? true : (stats.naval ? !isLand(nextX, nextY) : isLand(nextX, nextY));
        if (terrainOk) {
          if (dist > 3) u.walkPhase += DT * (stats.speed * 0.13);
          u.x = Math.max(40, Math.min(MAP_W - 40, nextX));
          u.y = Math.max(40, Math.min(MAP_H - 40, nextY));
        } else {
          u.tx = u.x;
          u.ty = u.y;
        }
      }

      if (stats.isTransport && u.dropDest && Array.isArray(u.passengers) && u.passengers.length > 0) {
        if (Math.hypot(u.dropDest.x - u.x, u.dropDest.y - u.y) <= 28) {
          const dropPt = findNearestLand(u.dropDest.x, u.dropDest.y, 350);
          u.passengers.forEach((pUnit, idx) => {
            const ang = (idx / Math.max(1, u.passengers.length)) * Math.PI * 2;
            const landed = findNearestLand(dropPt.x + Math.cos(ang) * 34, dropPt.y + Math.sin(ang) * 34, 180);
            pUnit.x = landed.x;
            pUnit.y = landed.y;
            pUnit.tx = landed.x;
            pUnit.ty = landed.y;
            pUnit.state = 'IDLE';
            pUnit.boardTargetId = null;
            room.units[pUnit.id] = pUnit;
          });
          u.passengers = [];
          u.dropDest = null;
          spawnParticles(room, dropPt.x, dropPt.y, 14, '#38bdf8', 95, 0.4, 3.5);
        }
      }
    }

    // 6. 플레이어 인구수 동기화
    for (const pid in room.players) {
      const popInfo = getPlayerPopInfo(room, pid);
      room.players[pid].pop = popInfo.usedPop;
      room.players[pid].maxPop = popInfo.maxPop;
    }

    io.to(roomId).emit('state', {
      players: room.players,
      units: room.units,
      buildings: room.buildings,
      resources: room.resources,
      projectiles: room.projectiles,
      particles: room.particles,
      shockwaves: room.shockwaves
    });
  }
}, 1000 / TICK_RATE);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`World War RTS Server running on port ${PORT}`);
});
