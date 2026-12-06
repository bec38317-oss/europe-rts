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

// 대형 세계지도 대륙/섬 폴리곤 (클라이언트와 동일 좌표계)
const WORLD_LANDMASSES = [
  // 북아메리카
  [
    [240, 440], [520, 340], [920, 290], [1380, 360], [1560, 620],
    [1360, 1020], [1120, 1280], [1040, 1520], [840, 1380], [560, 1060], [320, 740]
  ],
  // 그린란드
  [[1580, 180], [1980, 150], [2040, 460], [1680, 540]],
  // 남아메리카
  [
    [1180, 1560], [1580, 1680], [1840, 2080], [1580, 2740],
    [1320, 3140], [1180, 2540], [1080, 1920]
  ],
  // 영국 & 아일랜드
  [[2180, 760], [2360, 730], [2380, 960], [2180, 980]],
  // 유럽 (스칸디나비아, 이베리아, 중부, 이탈리아, 발칸)
  [
    [2420, 440], [2940, 330], [3180, 580], [3120, 1140],
    [2780, 1260], [2660, 1440], [2560, 1220], [2320, 1280], [2240, 1040]
  ],
  // 아프리카
  [
    [2320, 1420], [2960, 1380], [3340, 1780], [3140, 2620],
    [2780, 2980], [2580, 2480], [2240, 1980]
  ],
  // 마다가스카르
  [[3360, 2360], [3480, 2420], [3400, 2740], [3290, 2680]],
  // 아시아 (시베리아, 중동, 중앙아시아, 인도, 동아시아)
  [
    [3180, 520], [4540, 330], [5260, 490], [5380, 1140],
    [4880, 1580], [4460, 1680], [4160, 2120], [3920, 1720],
    [3420, 1520], [3180, 1240]
  ],
  // 일본 열도
  [[5020, 980], [5260, 900], [5300, 1280], [5060, 1320]],
  // 동남아 / 인도네시아
  [[4280, 1820], [4620, 1920], [4940, 2220], [4440, 2280]],
  // 호주
  [[4420, 2380], [5160, 2340], [5240, 2880], [4520, 2940]],
  // 뉴질랜드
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

function findNearestLand(x, y, maxRadius = 450) {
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
  // 기본 육지 폴백 (유럽 중앙)
  return { x: 2750, y: 880 };
}

const FACTIONS = {
  GER: { name: '독일 제국', color: '#3b82f6' },
  FRA: { name: '프랑스 공화국', color: '#ef4444' },
  GBR: { name: '대영 제국', color: '#f59e0b' },
  RUS: { name: '러시아 제국', color: '#10b981' },
  USA: { name: '미합중국', color: '#06b6d4' }
};

// 유닛 15종 (인간 9종 + 기계 6종, 수송기 TRANSPORT 포함)
const UNIT_SPECS = {
  WORKER:       { kind: 'HUMAN', name: '공병',       pop: 1, costSup: 50,  costSteel: 0,   trainSec: 2.5, hp: 75,  armor: 0,  range: 46,  dmg: 8,  speed: 145, fireCd: 0.85, reloadSec: 0.45, projSpeed: 0,    splash: 0,   air: false, clip: 6 },
  RIFLE:        { kind: 'HUMAN', name: '소총수',     pop: 1, costSup: 80,  costSteel: 10,  trainSec: 3.0, hp: 120, armor: 1,  range: 205, dmg: 17, speed: 125, fireCd: 0.55, reloadSec: 0.85, projSpeed: 840,  splash: 0,   air: false, clip: 14 },
  MEDIC:        { kind: 'HUMAN', name: '의무병',     pop: 1, costSup: 110, costSteel: 15,  trainSec: 3.5, hp: 110, armor: 1,  range: 160, dmg: 14, speed: 130, fireCd: 0.70, reloadSec: 0.60, projSpeed: 0,    splash: 0,   air: false, clip: 12, isMedic: true },
  GRENADIER:    { kind: 'HUMAN', name: '척탄병',     pop: 2, costSup: 120, costSteel: 25,  trainSec: 4.0, hp: 145, armor: 2,  range: 185, dmg: 32, speed: 115, fireCd: 1.15, reloadSec: 1.05, projSpeed: 480,  splash: 62,  air: false, clip: 4 },
  SNIPER:       { kind: 'HUMAN', name: '저격수',     pop: 2, costSup: 150, costSteel: 30,  trainSec: 4.5, hp: 95,  armor: 1,  range: 380, dmg: 56, speed: 110, fireCd: 1.45, reloadSec: 1.25, projSpeed: 1220, splash: 0,   air: false, clip: 5 },
  COMMANDO:     { kind: 'HUMAN', name: '돌격대',     pop: 2, costSup: 170, costSteel: 40,  trainSec: 4.5, hp: 170, armor: 3,  range: 170, dmg: 26, speed: 158, fireCd: 0.35, reloadSec: 0.75, projSpeed: 900,  splash: 0,   air: false, clip: 24 },
  FLAMER:       { kind: 'HUMAN', name: '화염방사병', pop: 2, costSup: 155, costSteel: 45,  trainSec: 4.5, hp: 155, armor: 2,  range: 145, dmg: 28, speed: 118, fireCd: 0.30, reloadSec: 1.10, projSpeed: 420,  splash: 38,  air: false, clip: 20 },
  MORTAR:       { kind: 'HUMAN', name: '박격포병',   pop: 2, costSup: 185, costSteel: 55,  trainSec: 5.0, hp: 115, armor: 1,  range: 430, dmg: 48, speed: 98,  fireCd: 1.80, reloadSec: 1.30, projSpeed: 430,  splash: 78,  air: false, clip: 4 },
  MG:           { kind: 'HUMAN', name: '중기관총병', pop: 2, costSup: 165, costSteel: 50,  trainSec: 5.0, hp: 150, armor: 3,  range: 255, dmg: 21, speed: 100, fireCd: 0.25, reloadSec: 1.35, projSpeed: 940,  splash: 0,   air: false, clip: 32 },
  ARMOURED_CAR: { kind: 'MECH',  name: '경장갑차',   pop: 3, costSup: 160, costSteel: 60,  trainSec: 4.5, hp: 230, armor: 5,  range: 240, dmg: 28, speed: 152, fireCd: 0.65, reloadSec: 0.90, projSpeed: 780,  splash: 0,   air: false, clip: 16 },
  AA_TRUCK:     { kind: 'MECH',  name: '방공차량',   pop: 3, costSup: 190, costSteel: 80,  trainSec: 5.0, hp: 250, armor: 6,  range: 340, dmg: 38, speed: 128, fireCd: 0.50, reloadSec: 1.00, projSpeed: 980,  splash: 28,  air: false, clip: 18 },
  TANK:         { kind: 'MECH',  name: '중전차',     pop: 4, costSup: 220, costSteel: 95,  trainSec: 6.0, hp: 420, armor: 9,  range: 255, dmg: 48, speed: 94,  fireCd: 1.25, reloadSec: 1.05, projSpeed: 680,  splash: 48,  air: false, clip: 8 },
  ARTILLERY:    { kind: 'MECH',  name: '자주포',     pop: 4, costSup: 260, costSteel: 125, trainSec: 6.5, hp: 190, armor: 5,  range: 500, dmg: 74, speed: 76,  fireCd: 1.85, reloadSec: 1.45, projSpeed: 500,  splash: 92,  air: false, clip: 3 },
  BOMBER:       { kind: 'MECH',  name: '전략폭격기', pop: 5, costSup: 300, costSteel: 150, trainSec: 7.0, hp: 270, armor: 6,  range: 300, dmg: 82, speed: 205, fireCd: 1.50, reloadSec: 1.15, projSpeed: 540,  splash: 105, air: true,  clip: 4 },
  TRANSPORT:    { kind: 'MECH',  name: '공중수송기', pop: 3, costSup: 180, costSteel: 70,  trainSec: 5.0, hp: 310, armor: 5,  range: 0,   dmg: 0,  speed: 225, fireCd: 1.0,  reloadSec: 1.0,  projSpeed: 0,    splash: 0,   air: true,  clip: 1, isTransport: true, maxCargo: 6 }
};

// 건물 10종
const BLD_SPECS = {
  HQ:           { name: '사령부',     costSup: 0,   costSteel: 0,   hp: 1900, buildSec: 0,   size: 48 },
  SUPPLY_DEPOT: { name: '보급창',     costSup: 110, costSteel: 20,  hp: 650,  buildSec: 4.5, size: 34 },
  FOUNDRY:      { name: '제철소',     costSup: 130, costSteel: 30,  hp: 700,  buildSec: 5.0, size: 36 },
  BARRACKS:     { name: '병영',       costSup: 140, costSteel: 30,  hp: 780,  buildSec: 5.5, size: 36 },
  RESEARCH:     { name: '연구소',     costSup: 180, costSteel: 70,  hp: 740,  buildSec: 6.5, size: 36 },
  FACTORY:      { name: '군수공장',   costSup: 220, costSteel: 80,  hp: 980,  buildSec: 7.0, size: 40 },
  AIRFIELD:     { name: '비행장',     costSup: 250, costSteel: 100, hp: 880,  buildSec: 7.0, size: 40 },
  TURRET:       { name: '방어포대',   costSup: 150, costSteel: 65,  hp: 820,  buildSec: 5.0, size: 30 },
  RADAR:        { name: '레이더기지', costSup: 170, costSteel: 75,  hp: 680,  buildSec: 6.0, size: 34 },
  CMD_POST:     { name: '전술지휘소', costSup: 280, costSteel: 130, hp: 1100, buildSec: 8.0, size: 42 }
};

const TECH_MAX_LV = 5;
const TECH_SPECS = {
  GUN:   { name: '총기·보병 숙련',   sup: 100, steel: 40, sec: 4.0 },
  TANK:  { name: '기갑·장갑 체계',   sup: 120, steel: 60, sec: 5.0 },
  RANGE: { name: '탄도·사거리 연장', sup: 110, steel: 50, sec: 4.5 },
  DMG:   { name: '화약·공격력 강화', sup: 120, steel: 55, sec: 4.5 },
  ARMOR: { name: '방탄·방어력 증강', sup: 110, steel: 55, sec: 4.5 }
};

function createRoom(id, name, maxPlayers) {
  const resources = [];
  for (let i = 0; i < 48; i++) {
    let rx = 380 + (i % 12) * 440 + (Math.random() * 140 - 70);
    let ry = 360 + Math.floor(i / 12) * 720 + (Math.random() * 140 - 70);
    const landPos = findNearestLand(rx, ry, 550);
    resources.push({
      id: `res_${i}`,
      kind: i % 3 === 2 ? 'STEEL' : 'SUPPLY',
      x: landPos.x,
      y: landPos.y,
      amount: 10000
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
  'world-1': createRoom('world-1', '🌍 [세계 전장 1] 유라시아·대서양 총력전', 12),
  'world-2': createRoom('world-2', '🌐 [세계 전장 2] 다극 패권 대전', 12),
  'world-3': createRoom('world-3', '🗺️ [세계 전장 3] 대륙간 보급로 쟁탈전', 10)
};

let uidCounter = 1;
const nextId = (prefix) => `${prefix}_${uidCounter++}`;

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

function getUnitStats(u, player) {
  const base = UNIT_SPECS[u.type];
  const techs = (player && player.techs) || { GUN: 0, TANK: 0, RANGE: 0, DMG: 0, ARMOR: 0 };

  let dmg = base.dmg * (1 + techs.DMG * 0.15);
  let range = base.range + techs.RANGE * 24;
  let armor = base.armor + techs.ARMOR * 2;
  let speed = base.speed;

  if (base.kind === 'HUMAN' && techs.GUN > 0) {
    dmg *= 1 + techs.GUN * 0.13;
    speed *= 1 + techs.GUN * 0.04;
  }
  if (base.kind === 'MECH' && techs.TANK > 0) {
    dmg *= 1 + techs.TANK * 0.14;
    armor += techs.TANK * 2;
  }

  return {
    ...base,
    dmg: Math.round(dmg),
    range: Math.round(range),
    armor: Math.round(armor),
    speed: Math.round(speed)
  };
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
  const pos = findNearestLand(x, y, 400);
  return {
    id: nextId(type === 'HQ' ? 'hq' : 'bld'),
    ownerId,
    type,
    x: pos.x,
    y: pos.y,
    hp: built ? spec.hp : Math.max(80, Math.round(spec.hp * 0.2)),
    maxHp: spec.hp,
    built,
    buildProgress: built ? 1 : 0.05,
    buildRemainSec: built ? 0 : (spec.buildSec || 5),
    queue: [],
    turretCd: 0
  };
}

function createUnitObj(ownerId, type, x, y) {
  const spec = UNIT_SPECS[type];
  const pos = spec.air ? { x, y } : findNearestLand(x, y, 350);
  return {
    id: nextId('u'),
    ownerId,
    type,
    x: pos.x,
    y: pos.y,
    tx: pos.x,
    ty: pos.y + 18,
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
    passengers: [], // 수송기 탑승 병력 배열
    boardTargetId: null,
    state: 'IDLE',
    targetResId: null,
    targetId: null,
    targetBldId: null
  };
}

function spawnPlayerBase(room, socketId, nickname, factionKey) {
  const faction = FACTIONS[factionKey] || FACTIONS.GER;
  const existingHq = Object.values(room.buildings).filter(b => b.type === 'HQ');

  let bestPos = findNearestLand(2750, 880);
  let bestScore = -1;

  for (let attempt = 0; attempt < 45; attempt++) {
    const rawX = 450 + Math.random() * (MAP_W - 900);
    const rawY = 400 + Math.random() * (MAP_H - 800);
    if (!isLand(rawX, rawY)) continue;

    let minD = Infinity;
    for (const hq of existingHq) {
      minD = Math.min(minD, Math.hypot(hq.x - rawX, hq.y - rawY));
    }
    if (existingHq.length === 0 || minD > bestScore) {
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
    supplies: 600,
    steel: 250,
    pop: 0,
    maxPop: BASE_POP_CAP,
    techs: { GUN: 0, TANK: 0, RANGE: 0, DMG: 0, ARMOR: 0 }
  };

  const hq = createBuildingObj(socketId, 'HQ', bestPos.x, bestPos.y, true);
  const depot = createBuildingObj(socketId, 'SUPPLY_DEPOT', bestPos.x, bestPos.y - 115, true);
  const bar = createBuildingObj(socketId, 'BARRACKS', bestPos.x + 135, bestPos.y - 35, true);
  const res = createBuildingObj(socketId, 'RESEARCH', bestPos.x - 135, bestPos.y - 35, true);
  room.buildings[hq.id] = hq;
  room.buildings[depot.id] = depot;
  room.buildings[bar.id] = bar;
  room.buildings[res.id] = res;

  for (let i = 0; i < 3; i++) {
    const w = createUnitObj(socketId, 'WORKER', bestPos.x + (i - 1) * 38, bestPos.y + 82);
    room.units[w.id] = w;
  }
  for (let i = 0; i < 4; i++) {
    const r = createUnitObj(socketId, 'RIFLE', bestPos.x + (i - 1.5) * 36, bestPos.y + 124);
    room.units[r.id] = r;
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
    const targetOwner = room.players[unit.ownerId];
    const tStats = getUnitStats(unit, targetOwner);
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
      const deadOwner = bld.ownerId;
      delete room.buildings[targetId];
      if (bld.type === 'HQ' && room.players[deadOwner]) {
        const prevFaction = room.players[deadOwner].faction;
        const prevNick = room.players[deadOwner].nickname;
        io.to(deadOwner).emit('notice', '사령부가 함락되었습니다! 새 전선 기지로 재편성됩니다.');
        cleanupPlayer(room, deadOwner);
        spawnPlayerBase(room, deadOwner, prevNick, prevFaction);
      }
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
      if (d <= radius + BLD_SPECS[b.type].size * 0.5) {
        applyDamage(room, bid, rawDmg * 0.85, attackerOwnerId);
      }
    }
  }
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

    socket.emit('joined', {
      roomId,
      playerId: socket.id,
      mapW: MAP_W,
      mapH: MAP_H
    });
  });

  // 이동 명령 (지상 유닛은 육지 제한, 공중 유닛은 바다/육지 모두 이동 가능)
  socket.on('cmdMove', ({ unitIds, x, y }) => {
    const room = rooms[currentRoomId];
    if (!room || !Array.isArray(unitIds)) return;
    unitIds.forEach((uid, idx) => {
      const u = room.units[uid];
      if (!u || u.ownerId !== socket.id) return;
      const spec = UNIT_SPECS[u.type];
      const angle = (idx / Math.max(1, unitIds.length)) * Math.PI * 2;
      const spread = unitIds.length > 1 ? Math.min(115, 22 + unitIds.length * 4) : 0;
      let gx = Math.max(60, Math.min(MAP_W - 60, x + Math.cos(angle) * spread));
      let gy = Math.max(60, Math.min(MAP_H - 60, y + Math.sin(angle) * spread));

      if (!spec.air) {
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
      u.state = 'MOVE';
    });
  });

  // 수송기 탑승 명령
  socket.on('cmdBoardTransport', ({ unitIds, transportId }) => {
    const room = rooms[currentRoomId];
    if (!room || !Array.isArray(unitIds)) return;
    const tp = room.units[transportId];
    if (!tp || tp.ownerId !== socket.id || tp.type !== 'TRANSPORT') return;

    unitIds.forEach(uid => {
      const u = room.units[uid];
      if (!u || u.ownerId !== socket.id || u.id === transportId) return;
      if (UNIT_SPECS[u.type].air) return;
      u.state = 'BOARD';
      u.boardTargetId = transportId;
      u.tx = tp.x;
      u.ty = tp.y;
    });
  });

  // 수송기 병력 하차 명령
  socket.on('cmdUnloadTransport', ({ transportId, x, y }) => {
    const room = rooms[currentRoomId];
    if (!room) return;
    const tp = room.units[transportId];
    if (!tp || tp.ownerId !== socket.id || tp.type !== 'TRANSPORT') return;
    if (!Array.isArray(tp.passengers) || tp.passengers.length === 0) return;

    const dropPt = findNearestLand(x ?? tp.x, y ?? tp.y, 400);
    tp.passengers.forEach((pUnit, idx) => {
      const ang = (idx / Math.max(1, tp.passengers.length)) * Math.PI * 2;
      const offX = dropPt.x + Math.cos(ang) * 28;
      const offY = dropPt.y + Math.sin(ang) * 28;
      const landed = findNearestLand(offX, offY, 160);
      pUnit.x = landed.x;
      pUnit.y = landed.y;
      pUnit.tx = landed.x;
      pUnit.ty = landed.y;
      pUnit.state = 'IDLE';
      pUnit.boardTargetId = null;
      room.units[pUnit.id] = pUnit;
    });
    tp.passengers = [];
    spawnParticles(room, dropPt.x, dropPt.y, 12, '#38bdf8', 90, 0.4, 3.5);
  });

  socket.on('cmdGather', ({ unitIds, resId }) => {
    const room = rooms[currentRoomId];
    if (!room || !Array.isArray(unitIds)) return;
    const res = room.resources.find(r => r.id === resId);
    if (!res) return;

    unitIds.forEach(uid => {
      const u = room.units[uid];
      if (u && u.ownerId === socket.id && u.type === 'WORKER') {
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

  socket.on('cmdAttack', ({ unitIds, targetId }) => {
    const room = rooms[currentRoomId];
    if (!room || !Array.isArray(unitIds)) return;
    unitIds.forEach(uid => {
      const u = room.units[uid];
      if (u && u.ownerId === socket.id) {
        u.targetId = targetId;
        u.targetResId = null;
        u.targetBldId = null;
        u.boardTargetId = null;
        u.state = 'ATTACK';
      }
    });
  });

  socket.on('startConstruct', ({ type, x, y, builderIds }) => {
    const room = rooms[currentRoomId];
    if (!room) return;
    const player = room.players[socket.id];
    const spec = BLD_SPECS[type];
    if (!player || !spec || type === 'HQ') return;
    if (player.supplies < spec.costSup || player.steel < spec.costSteel) {
      socket.emit('notice', `자원 부족 (보급 ${spec.costSup}, 강철 ${spec.costSteel})`);
      return;
    }

    const landPos = findNearestLand(x, y, 420);
    player.supplies -= spec.costSup;
    player.steel -= spec.costSteel;

    const bld = createBuildingObj(socket.id, type, landPos.x, landPos.y, false);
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
      w.state = 'BUILD';
      w.targetBldId = bld.id;
      w.targetResId = null;
      w.targetId = null;
      w.tx = bld.x;
      w.ty = bld.y + 38;
    });
  });

  // 건물 생산 큐 (최대 5개 예약 가능)
  socket.on('queueTrain', ({ buildingId, unitType }) => {
    const room = rooms[currentRoomId];
    if (!room) return;
    const player = room.players[socket.id];
    const spec = UNIT_SPECS[unitType];
    if (!player || !spec) return;

    const bld = room.buildings[buildingId];
    if (!bld || bld.ownerId !== socket.id || !bld.built) {
      socket.emit('notice', '완공된 내 건물을 선택해 주세요.');
      return;
    }
    if (bld.queue.length >= 5) {
      socket.emit('notice', '유닛 생산 예약은 최대 5개까지 가능합니다.');
      return;
    }

    const { usedPop, maxPop } = getPlayerPopInfo(room, socket.id);
    if (usedPop + spec.pop > maxPop) {
      socket.emit('notice', `인구 부족! (${usedPop + spec.pop}/${maxPop}) 보급창을 건설해 인구를 늘리세요.`);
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

  // 연구소 5단계 연구 큐 (최대 5개 예약 가능)
  socket.on('queueResearch', ({ buildingId, techKey }) => {
    const room = rooms[currentRoomId];
    if (!room) return;
    const player = room.players[socket.id];
    const tSpec = TECH_SPECS[techKey];
    if (!player || !tSpec) return;

    const bld = room.buildings[buildingId];
    if (!bld || bld.ownerId !== socket.id || !bld.built || bld.type !== 'RESEARCH') {
      socket.emit('notice', '완공된 연구소를 선택해 주세요.');
      return;
    }
    if (bld.queue.length >= 5) {
      socket.emit('notice', '연구 대기열은 최대 5개까지 가능합니다.');
      return;
    }

    const curLv = player.techs[techKey] || 0;
    const queuedSame = bld.queue.filter(q => q.kind === 'TECH' && q.key === techKey).length;
    if (curLv + queuedSame >= TECH_MAX_LV) {
      socket.emit('notice', '이미 최대 단계(Lv.5)에 도달했거나 예약되었습니다.');
      return;
    }

    const effLv = curLv + queuedSame;
    const costSup = Math.round(tSpec.sup * (1 + effLv * 0.65));
    const costSteel = Math.round(tSpec.steel * (1 + effLv * 0.65));
    if (player.supplies < costSup || player.steel < costSteel) {
      socket.emit('notice', `연구 자원 부족 (보급 ${costSup}, 강철 ${costSteel})`);
      return;
    }

    player.supplies -= costSup;
    player.steel -= costSteel;

    bld.queue.push({
      kind: 'TECH',
      key: techKey,
      name: `${tSpec.name} Lv.${effLv + 1}`,
      totalSec: tSpec.sec + effLv * 1.2,
      remainSec: tSpec.sec + effLv * 1.2
    });
  });

  socket.on('disconnect', () => {
    if (currentRoomId && rooms[currentRoomId]) {
      cleanupPlayer(rooms[currentRoomId], socket.id);
    }
  });
});

// ==========================================
// 서버 권위적 실시간 게임 루프 (초당 20틱)
// ==========================================
const TICK_RATE = 20;
const DT = 1 / TICK_RATE;

setInterval(() => {
  for (const roomId in rooms) {
    const room = rooms[roomId];
    if (Object.keys(room.players).length === 0) continue;

    // 1. 건물 공사/생산 큐/방어포대 처리
    for (const bid in room.buildings) {
      const b = room.buildings[bid];
      if (!b) continue;
      const owner = room.players[b.ownerId];
      const bSpec = BLD_SPECS[b.type];

      if (!b.built) {
        const totalBuild = Math.max(2, bSpec?.buildSec || 6);
        b.buildRemainSec = Math.max(0, (b.buildRemainSec || totalBuild) - DT * 0.45);
        b.buildProgress = Math.min(1, 1 - (b.buildRemainSec / totalBuild));
        b.hp = Math.min(b.maxHp, Math.max(80, Math.round(b.maxHp * b.buildProgress)));
        if (b.buildRemainSec <= 0) {
          b.built = true;
          b.buildProgress = 1;
          b.hp = b.maxHp;
          spawnParticles(room, b.x, b.y, 14, '#4ade80', 110, 0.45, 4);
        }
      } else if (Array.isArray(b.queue) && b.queue.length > 0) {
        const item = b.queue[0];
        item.remainSec -= DT;
        if (item.remainSec <= 0) {
          b.queue.shift();
          if (item.kind === 'UNIT') {
            const ox = (Math.random() - 0.5) * 86;
            const oy = 62 + Math.random() * 24;
            const nu = createUnitObj(b.ownerId, item.key, b.x + ox, b.y + oy);
            room.units[nu.id] = nu;
            spawnParticles(room, nu.x, nu.y, 12, '#4ade80', 95, 0.4, 3.5);
          } else if (item.kind === 'TECH' && owner) {
            owner.techs[item.key] = Math.min(TECH_MAX_LV, (owner.techs[item.key] || 0) + 1);
            io.to(b.ownerId).emit('notice', `[연구 완료] ${item.name}`);
          }
        }
      }

      if (b.built && b.type === 'TURRET') {
        if (b.turretCd > 0) b.turretCd -= DT;
        if (b.turretCd <= 0) {
          let nearest = null;
          let minD = 340;
          for (const uid in room.units) {
            const eu = room.units[uid];
            if (eu.ownerId !== b.ownerId) {
              const d = Math.hypot(eu.x - b.x, eu.y - b.y);
              if (d < minD) { minD = d; nearest = eu; }
            }
          }
          if (nearest) {
            b.turretCd = 1.1;
            room.projectiles.push({
              id: nextId('p'),
              ownerId: b.ownerId,
              targetId: nearest.id,
              type: 'TANK',
              x: b.x,
              y: b.y,
              tx: nearest.x,
              ty: nearest.y,
              speed: 750,
              dmg: 36,
              splash: 35,
              color: '#f97316',
              life: 2.0
            });
          }
        }
      }
    }

    // 2. 충격파 업데이트
    for (let i = room.shockwaves.length - 1; i >= 0; i--) {
      const sw = room.shockwaves[i];
      sw.life -= DT;
      if (sw.life <= 0) {
        room.shockwaves.splice(i, 1);
        continue;
      }
      sw.radius = 8 + (sw.maxRadius - 8) * (1 - sw.life / sw.maxLife);
    }

    // 3. 파티클 업데이트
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

    // 4. 투사체 업데이트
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

      if (p.type === 'ARTILLERY' || p.type === 'GRENADIER' || p.type === 'BOMBER' || p.type === 'MORTAR') {
        spawnParticles(room, p.x, p.y, 1, 'rgba(226,232,240,0.7)', 28, 0.25, 2.6);
      }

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

    // 5. 유닛 업데이트
    for (const uid in room.units) {
      const u = room.units[uid];
      if (!u) continue;
      const owner = room.players[u.ownerId];
      const stats = getUnitStats(u, owner);

      if (u.cooldown > 0) u.cooldown -= DT;
      if (u.recoil > 0) u.recoil = Math.max(0, u.recoil - DT * 4.2);
      if (u.muzzleFlash > 0) u.muzzleFlash = Math.max(0, u.muzzleFlash - DT * 9);

      if (u.reloadTimer > 0) {
        u.reloadTimer -= DT;
        if (u.reloadTimer <= 0) {
          u.ammo = u.maxAmmo;
        }
      }

      // 수송기 탑승 처리
      if (u.state === 'BOARD' && u.boardTargetId) {
        const tp = room.units[u.boardTargetId];
        if (!tp || tp.type !== 'TRANSPORT' || tp.ownerId !== u.ownerId) {
          u.state = 'IDLE';
          u.boardTargetId = null;
        } else {
          const d = Math.hypot(tp.x - u.x, tp.y - u.y);
          u.tx = tp.x;
          u.ty = tp.y;
          if (d <= 36) {
            tp.passengers = tp.passengers || [];
            if (tp.passengers.length < (UNIT_SPECS.TRANSPORT.maxCargo || 6)) {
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

      // 공병 건설 루프
      if (u.type === 'WORKER' && u.state === 'BUILD') {
        const bld = room.buildings[u.targetBldId];
        if (!bld || bld.built) {
          u.state = 'IDLE';
          u.targetBldId = null;
        } else {
          const dist = Math.hypot(bld.x - u.x, bld.y - u.y);
          if (dist > 58) {
            u.tx = bld.x;
            u.ty = bld.y + 36;
          } else {
            u.tx = u.x;
            u.ty = u.y;
            u.angle = Math.atan2(bld.y - u.y, bld.x - u.x);
            u.walkPhase += DT * 14;
            const bSpec = BLD_SPECS[bld.type];
            const totalBuild = Math.max(2, bSpec?.buildSec || 6);
            bld.buildRemainSec = Math.max(0, (bld.buildRemainSec ?? totalBuild) - DT * 1.35);
            bld.buildProgress = Math.min(1, 1 - (bld.buildRemainSec / totalBuild));
            bld.hp = Math.min(bld.maxHp, Math.max(80, Math.round(bld.maxHp * bld.buildProgress)));
            if (Math.random() < 0.4) {
              spawnParticles(room, bld.x + (Math.random() - 0.5) * 30, bld.y + (Math.random() - 0.5) * 30, 1, '#facc15', 70, 0.25, 2.6);
            }
            if (bld.buildRemainSec <= 0) {
              bld.built = true;
              bld.buildProgress = 1;
              bld.hp = bld.maxHp;
              u.state = 'IDLE';
              u.targetBldId = null;
            }
          }
        }
      }

      // 공병 자원 채취 루프
      if (u.type === 'WORKER' && (u.state === 'GATHER' || u.state === 'RETURN')) {
        const hq = Object.values(room.buildings).find(b => b.ownerId === u.ownerId && b.type === 'HQ' && b.built);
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
            const mined = Math.min(30, res.amount);
            res.amount -= mined;
            u.cargo = mined;
            u.cargoKind = res.kind;
            u.state = 'RETURN';
          }
        } else if (u.state === 'RETURN' && hq) {
          const dist = Math.hypot(hq.x - u.x, hq.y - u.y);
          if (dist > 68) {
            u.tx = hq.x;
            u.ty = hq.y;
          } else {
            if (owner) {
              if (u.cargoKind === 'STEEL') owner.steel += u.cargo;
              else owner.supplies += u.cargo;
            }
            u.cargo = 0;
            u.state = 'GATHER';
          }
        }
      }

      // 의무병 치유
      if (stats.isMedic) {
        let woundedAlly = null;
        let minHealDist = stats.range + 40;
        for (const aid in room.units) {
          const ally = room.units[aid];
          if (ally.ownerId === u.ownerId && ally.id !== u.id && ally.hp < ally.maxHp) {
            const d = Math.hypot(ally.x - u.x, ally.y - u.y);
            if (d < minHealDist) { minHealDist = d; woundedAlly = ally; }
          }
        }
        if (woundedAlly) {
          u.angle = Math.atan2(woundedAlly.y - u.y, woundedAlly.x - u.x);
          if (minHealDist > stats.range) {
            u.tx = woundedAlly.x;
            u.ty = woundedAlly.y;
          } else {
            u.tx = u.x;
            u.ty = u.y;
            if (u.cooldown <= 0) {
              u.cooldown = stats.fireCd;
              woundedAlly.hp = Math.min(woundedAlly.maxHp, woundedAlly.hp + stats.dmg);
              spawnParticles(room, woundedAlly.x, woundedAlly.y, 4, '#4ade80', 55, 0.35, 3);
            }
          }
        }
      }

      // 전투 타겟 추적 및 발사
      let target = room.units[u.targetId] || room.buildings[u.targetId];
      if (target && target.ownerId === u.ownerId) target = null;

      if (!target && u.type !== 'WORKER' && !stats.isMedic && !stats.isTransport) {
        let minDist = stats.range + 75;
        for (const eid in room.units) {
          const enemy = room.units[eid];
          if (enemy.ownerId !== u.ownerId) {
            const d = Math.hypot(enemy.x - u.x, enemy.y - u.y);
            if (d < minDist) {
              minDist = d;
              target = enemy;
            }
          }
        }
        if (!target) {
          for (const bid in room.buildings) {
            const eb = room.buildings[bid];
            if (eb.ownerId !== u.ownerId) {
              const d = Math.hypot(eb.x - u.x, eb.y - u.y);
              if (d < minDist) {
                minDist = d;
                target = eb;
              }
            }
          }
        }
      }

      if (target) {
        const dist = Math.hypot(target.x - u.x, target.y - u.y);
        u.angle = Math.atan2(target.y - u.y, target.x - u.x);

        if (dist > stats.range) {
          u.tx = target.x;
          u.ty = target.y;
        } else {
          u.tx = u.x;
          u.ty = u.y;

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
                RIFLE: '#fef08a',
                GRENADIER: '#fb923c',
                SNIPER: '#38bdf8',
                COMMANDO: '#f87171',
                FLAMER: '#ff5722',
                MORTAR: '#facc15',
                MG: '#fde047',
                ARMOURED_CAR: '#38bdf8',
                AA_TRUCK: '#a855f7',
                TANK: '#f97316',
                ARTILLERY: '#f43f5e',
                BOMBER: '#ef4444'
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

      // 이동 처리 (지상 유닛은 바다 진입 차단, 공중 유닛만 바다 통과 가능)
      const dx = u.tx - u.x;
      const dy = u.ty - u.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 3) {
        if (!target) u.angle = Math.atan2(dy, dx);
        const stepX = (dx / dist) * stats.speed * DT;
        const stepY = (dy / dist) * stats.speed * DT;
        const nextX = u.x + stepX;
        const nextY = u.y + stepY;

        if (stats.air || isLand(nextX, nextY)) {
          u.walkPhase += DT * (stats.speed * 0.13);
          u.x = nextX;
          u.y = nextY;
        } else {
          // 해안선 근처에서 막히면 육지 방향으로 보정 시도
          const fallback = findNearestLand(nextX, nextY, 80);
          if (isLand(fallback.x, fallback.y) && Math.hypot(fallback.x - u.x, fallback.y - u.y) < 35) {
            u.walkPhase += DT * (stats.speed * 0.1);
            u.x = fallback.x;
            u.y = fallback.y;
          } else {
            u.tx = u.x;
            u.ty = u.y;
          }
        }
      }
    }

    // 6. 플레이어 인구수 업데이트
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
