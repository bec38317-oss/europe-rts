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

const MAP_W = 3600;
const MAP_H = 2200;

const FACTIONS = {
  GER: { name: '독일 제국', color: '#4a69bd' },
  FRA: { name: '프랑스 공화국', color: '#e55039' },
  GBR: { name: '대영 제국', color: '#f6b93b' },
  RUS: { name: '러시아 제국', color: '#2ecc71' },
  USA: { name: '미합중국', color: '#00a8ff' }
};

const UNIT_SPECS = {
  WORKER:    { cost: 50,  hp: 65,  range: 36,  dmg: 6,  speed: 135, cd: 0.9,  projSpeed: 0,   splash: 0,  air: false, reqTech: null },
  RIFLE:     { cost: 80,  hp: 110, range: 185, dmg: 15, speed: 115, cd: 0.75, projSpeed: 680, splash: 0,  air: false, reqTech: null },
  GRENADIER: { cost: 120, hp: 135, range: 165, dmg: 26, speed: 105, cd: 1.25, projSpeed: 420, splash: 48, air: false, reqTech: null },
  SNIPER:    { cost: 150, hp: 90,  range: 330, dmg: 46, speed: 100, cd: 1.7,  projSpeed: 950, splash: 0,  air: false, reqTech: 'INF_GEAR' },
  TANK:      { cost: 220, hp: 360, range: 230, dmg: 42, speed: 84,  cd: 1.35, projSpeed: 560, splash: 36, air: false, reqTech: null },
  ARTILLERY: { cost: 260, hp: 170, range: 430, dmg: 58, speed: 68,  cd: 2.1,  projSpeed: 440, splash: 72, air: false, reqTech: 'ARMOR_AMMO' },
  BOMBER:    { cost: 300, hp: 240, range: 260, dmg: 65, speed: 165, cd: 1.8,  projSpeed: 460, splash: 85, air: true,  reqTech: 'AIR_TECH' }
};

const BLD_SPECS = {
  HQ:       { cost: 0,   hp: 1500, size: 42 },
  BARRACKS: { cost: 140, hp: 650,  size: 32 },
  FACTORY:  { cost: 220, hp: 850,  size: 36 },
  AIRFIELD: { cost: 260, hp: 750,  size: 36 }
};

const TECH_SPECS = {
  INF_GEAR:   { cost: 180, label: '보병 화기·기동 개량' },
  ARMOR_AMMO: { cost: 240, label: '장갑 관통 포탄 연구' },
  AIR_TECH:   { cost: 280, label: '항공 폭격기 해금' }
};

function createRoom(id, name, maxPlayers) {
  const resources = [];
  for (let i = 0; i < 28; i++) {
    const col = i % 7;
    const row = Math.floor(i / 7);
    resources.push({
      id: `res_${i}`,
      x: 320 + col * 490 + (Math.random() * 110 - 55),
      y: 300 + row * 520 + (Math.random() * 110 - 55),
      amount: 6500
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
    explosions: []
  };
}

const rooms = {
  'world-1': createRoom('world-1', '🌍 [세계 전장 1] 대서양·유럽·유라시아 패권전', 12),
  'world-2': createRoom('world-2', '🌐 [세계 전장 2] 다극 세계 대전 (고속 교전)', 12),
  'world-3': createRoom('world-3', '🗺️ [세계 전장 3] 태평양·아프리카·유럽 요충지', 10)
};

let uidCounter = 1;
const nextId = (prefix) => `${prefix}_${uidCounter++}`;

function getUnitStats(u, player) {
  const base = UNIT_SPECS[u.type];
  let dmg = base.dmg;
  let range = base.range;
  let speed = base.speed;

  if (player && player.techs) {
    if (player.techs.INF_GEAR && ['RIFLE', 'GRENADIER', 'SNIPER'].includes(u.type)) {
      dmg = Math.round(dmg * 1.35);
      speed = Math.round(speed * 1.15);
    }
    if (player.techs.ARMOR_AMMO && ['TANK', 'ARTILLERY'].includes(u.type)) {
      dmg = Math.round(dmg * 1.4);
      range += 35;
    }
    if (player.techs.AIR_TECH && u.type === 'BOMBER') {
      dmg = Math.round(dmg * 1.25);
    }
  }
  return { ...base, dmg, range, speed };
}

function spawnPlayerBase(room, socketId, nickname, factionKey) {
  const faction = FACTIONS[factionKey] || FACTIONS.GER;
  const existingHq = Object.values(room.buildings).filter(b => b.type === 'HQ');

  let bestX = 500 + Math.random() * (MAP_W - 1000);
  let bestY = 400 + Math.random() * (MAP_H - 800);
  let bestScore = -1;

  for (let attempt = 0; attempt < 25; attempt++) {
    const cx = 420 + Math.random() * (MAP_W - 840);
    const cy = 360 + Math.random() * (MAP_H - 720);
    let minD = Infinity;
    for (const hq of existingHq) {
      minD = Math.min(minD, Math.hypot(hq.x - cx, hq.y - cy));
    }
    if (existingHq.length === 0 || minD > bestScore) {
      bestScore = minD;
      bestX = cx;
      bestY = cy;
    }
  }

  room.players[socketId] = {
    id: socketId,
    nickname: nickname || `사령관_${socketId.slice(0, 4)}`,
    faction: factionKey,
    factionName: faction.name,
    color: faction.color,
    supplies: 350,
    techs: {
      INF_GEAR: false,
      ARMOR_AMMO: false,
      AIR_TECH: false
    }
  };

  const hqId = nextId('hq');
  room.buildings[hqId] = {
    id: hqId,
    ownerId: socketId,
    type: 'HQ',
    x: bestX,
    y: bestY,
    hp: BLD_SPECS.HQ.hp,
    maxHp: BLD_SPECS.HQ.hp
  };

  const barId = nextId('bld');
  room.buildings[barId] = {
    id: barId,
    ownerId: socketId,
    type: 'BARRACKS',
    x: bestX + 110,
    y: bestY - 45,
    hp: BLD_SPECS.BARRACKS.hp,
    maxHp: BLD_SPECS.BARRACKS.hp
  };

  for (let i = 0; i < 3; i++) {
    const id = nextId('u');
    const spec = UNIT_SPECS.WORKER;
    room.units[id] = {
      id, ownerId: socketId, type: 'WORKER',
      x: bestX + (i - 1) * 36, y: bestY + 75,
      tx: bestX + (i - 1) * 36, ty: bestY + 75,
      angle: Math.PI / 2, recoil: 0,
      hp: spec.hp, maxHp: spec.hp,
      cooldown: 0, cargo: 0, state: 'IDLE', targetResId: null, targetId: null
    };
  }

  for (let i = 0; i < 4; i++) {
    const id = nextId('u');
    const spec = UNIT_SPECS.RIFLE;
    room.units[id] = {
      id, ownerId: socketId, type: 'RIFLE',
      x: bestX + (i - 1.5) * 34, y: bestY + 115,
      tx: bestX + (i - 1.5) * 34, ty: bestY + 115,
      angle: 0, recoil: 0,
      hp: spec.hp, maxHp: spec.hp,
      cooldown: 0, cargo: 0, state: 'IDLE', targetResId: null, targetId: null
    };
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

function applyDamage(room, targetId, dmg, attackerOwnerId) {
  const unit = room.units[targetId];
  if (unit && unit.ownerId !== attackerOwnerId) {
    unit.hp -= dmg;
    if (unit.hp <= 0) delete room.units[targetId];
    return;
  }
  const bld = room.buildings[targetId];
  if (bld && bld.ownerId !== attackerOwnerId) {
    bld.hp -= dmg;
    if (bld.hp <= 0) {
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

function applySplashDamage(room, x, y, radius, dmg, attackerOwnerId) {
  for (const uid in room.units) {
    const u = room.units[uid];
    if (u && u.ownerId !== attackerOwnerId && Math.hypot(u.x - x, u.y - y) <= radius) {
      u.hp -= dmg;
      if (u.hp <= 0) delete room.units[uid];
    }
  }
  for (const bid in room.buildings) {
    const b = room.buildings[bid];
    if (b && b.ownerId !== attackerOwnerId && Math.hypot(b.x - x, b.y - y) <= radius + BLD_SPECS[b.type].size * 0.5) {
      b.hp -= dmg;
      if (b.hp <= 0) {
        const deadOwner = b.ownerId;
        delete room.buildings[bid];
        if (b.type === 'HQ' && room.players[deadOwner]) {
          const prevFaction = room.players[deadOwner].faction;
          const prevNick = room.players[deadOwner].nickname;
          io.to(deadOwner).emit('notice', '사령부가 함락되었습니다! 새 전선 기지로 재편성됩니다.');
          cleanupPlayer(room, deadOwner);
          spawnPlayerBase(room, deadOwner, prevNick, prevFaction);
        }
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

  socket.on('cmdMove', ({ unitIds, x, y }) => {
    const room = rooms[currentRoomId];
    if (!room || !Array.isArray(unitIds)) return;
    unitIds.forEach((uid, idx) => {
      const u = room.units[uid];
      if (u && u.ownerId === socket.id) {
        const angle = (idx / Math.max(1, unitIds.length)) * Math.PI * 2;
        const spread = unitIds.length > 1 ? Math.min(90, 18 + unitIds.length * 4) : 0;
        u.tx = Math.max(40, Math.min(MAP_W - 40, x + Math.cos(angle) * spread));
        u.ty = Math.max(40, Math.min(MAP_H - 40, y + Math.sin(angle) * spread));
        u.targetId = null;
        u.targetResId = null;
        u.state = 'MOVE';
      }
    });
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
        u.state = 'ATTACK';
      }
    });
  });

  socket.on('buildStructure', ({ type, x, y }) => {
    const room = rooms[currentRoomId];
    if (!room) return;
    const player = room.players[socket.id];
    const spec = BLD_SPECS[type];
    if (!player || !spec || type === 'HQ') return;
    if (player.supplies < spec.cost) {
      socket.emit('notice', '보급품이 부족합니다.');
      return;
    }

    const bx = Math.max(120, Math.min(MAP_W - 120, x));
    const by = Math.max(120, Math.min(MAP_H - 120, y));

    player.supplies -= spec.cost;
    const id = nextId('bld');
    room.buildings[id] = {
      id,
      ownerId: socket.id,
      type,
      x: bx,
      y: by,
      hp: spec.hp,
      maxHp: spec.hp
    };
  });

  socket.on('researchTech', ({ techKey }) => {
    const room = rooms[currentRoomId];
    if (!room) return;
    const player = room.players[socket.id];
    const spec = TECH_SPECS[techKey];
    if (!player || !spec) return;
    if (player.techs[techKey]) {
      socket.emit('notice', '이미 완료된 연구입니다.');
      return;
    }
    if (player.supplies < spec.cost) {
      socket.emit('notice', '연구에 필요한 보급품이 부족합니다.');
      return;
    }
    player.supplies -= spec.cost;
    player.techs[techKey] = true;
    socket.emit('notice', `[연구 완료] ${spec.label}`);
  });

  socket.on('trainUnit', ({ type }) => {
    const room = rooms[currentRoomId];
    if (!room) return;
    const player = room.players[socket.id];
    const spec = UNIT_SPECS[type];
    if (!player || !spec) return;

    if (spec.reqTech && !player.techs[spec.reqTech]) {
      socket.emit('notice', `선행 연구(${TECH_SPECS[spec.reqTech].label})가 필요합니다.`);
      return;
    }
    if (player.supplies < spec.cost) {
      socket.emit('notice', '보급품이 부족합니다.');
      return;
    }

    const myBlds = Object.values(room.buildings).filter(b => b.ownerId === socket.id);
    if (myBlds.length === 0) return;

    let spawnBld = myBlds.find(b => b.type === 'HQ');
    if (['RIFLE', 'GRENADIER', 'SNIPER'].includes(type)) {
      spawnBld = myBlds.find(b => b.type === 'BARRACKS') || spawnBld;
    } else if (['TANK', 'ARTILLERY'].includes(type)) {
      spawnBld = myBlds.find(b => b.type === 'FACTORY') || spawnBld;
    } else if (type === 'BOMBER') {
      spawnBld = myBlds.find(b => b.type === 'AIRFIELD') || spawnBld;
    }

    player.supplies -= spec.cost;
    const id = nextId('u');
    const ox = (Math.random() - 0.5) * 80;
    const oy = 55 + Math.random() * 25;

    room.units[id] = {
      id,
      ownerId: socket.id,
      type,
      x: spawnBld.x + ox,
      y: spawnBld.y + oy,
      tx: spawnBld.x + ox,
      ty: spawnBld.y + oy + 20,
      angle: Math.PI / 2,
      recoil: 0,
      hp: spec.hp,
      maxHp: spec.hp,
      cooldown: 0,
      cargo: 0,
      state: 'IDLE',
      targetResId: null,
      targetId: null
    };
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

    room.explosions = [];

    // 1. 진행 중인 투사체 이동 및 명중 판정
    for (let i = room.projectiles.length - 1; i >= 0; i--) {
      const p = room.projectiles[i];
      p.life -= DT;
      if (p.life <= 0) {
        room.projectiles.splice(i, 1);
        continue;
      }

      const dx = p.tx - p.x;
      const dy = p.ty - p.y;
      const dist = Math.hypot(dx, dy);
      const step = p.speed * DT;

      if (dist <= step + 6) {
        if (p.splash > 0) {
          applySplashDamage(room, p.tx, p.ty, p.splash, p.dmg, p.ownerId);
          room.explosions.push({ x: p.tx, y: p.ty, radius: p.splash, color: p.color });
        } else {
          if (p.targetId) applyDamage(room, p.targetId, p.dmg, p.ownerId);
          room.explosions.push({ x: p.tx, y: p.ty, radius: 14, color: p.color });
        }
        room.projectiles.splice(i, 1);
      } else {
        p.x += (dx / dist) * step;
        p.y += (dy / dist) * step;
      }
    }

    // 2. 유닛 행동·채취·공격 루프
    for (const uid in room.units) {
      const u = room.units[uid];
      if (!u) continue;
      const owner = room.players[u.ownerId];
      const stats = getUnitStats(u, owner);

      if (u.cooldown > 0) u.cooldown -= DT;
      if (u.recoil > 0) u.recoil = Math.max(0, u.recoil - DT * 3.5);

      // 일꾼 자원 채취 루프
      if (u.type === 'WORKER' && (u.state === 'GATHER' || u.state === 'RETURN')) {
        const hq = Object.values(room.buildings).find(b => b.ownerId === u.ownerId && b.type === 'HQ');
        const res = room.resources.find(r => r.id === u.targetResId);

        if (u.state === 'GATHER' && res && res.amount > 0) {
          const dist = Math.hypot(res.x - u.x, res.y - u.y);
          if (dist > 34) {
            u.tx = res.x;
            u.ty = res.y;
          } else {
            const mined = Math.min(20, res.amount);
            res.amount -= mined;
            u.cargo = mined;
            u.state = 'RETURN';
          }
        } else if (u.state === 'RETURN' && hq) {
          const dist = Math.hypot(hq.x - u.x, hq.y - u.y);
          if (dist > 64) {
            u.tx = hq.x;
            u.ty = hq.y;
          } else {
            if (owner) owner.supplies += u.cargo;
            u.cargo = 0;
            u.state = 'GATHER';
          }
        }
      }

      // 전투 타겟 추적 및 사격
      let target = room.units[u.targetId] || room.buildings[u.targetId];
      if (target && target.ownerId === u.ownerId) target = null;

      if (!target && u.type !== 'WORKER') {
        let minDist = stats.range + 65;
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
          if (u.cooldown <= 0) {
            u.cooldown = stats.cd;
            u.recoil = 1;

            if (stats.projSpeed > 0) {
              const colorMap = {
                RIFLE: '#ffeaa7',
                GRENADIER: '#ff9f43',
                SNIPER: '#74b9ff',
                TANK: '#ff7675',
                ARTILLERY: '#fd79a8',
                BOMBER: '#ff6b6b'
              };
              room.projectiles.push({
                id: nextId('p'),
                ownerId: u.ownerId,
                targetId: target.id,
                type: u.type,
                x: u.x + Math.cos(u.angle) * 14,
                y: u.y + Math.sin(u.angle) * 14,
                tx: target.x,
                ty: target.y,
                speed: stats.projSpeed,
                dmg: stats.dmg,
                splash: stats.splash,
                color: colorMap[u.type] || '#fff',
                life: 2.2
              });
            } else {
              applyDamage(room, target.id, stats.dmg, u.ownerId);
            }
          }
        }
      }

      // 이동 및 조준 각도 갱신
      const dx = u.tx - u.x;
      const dy = u.ty - u.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 3) {
        if (!target) u.angle = Math.atan2(dy, dx);
        u.x += (dx / dist) * stats.speed * DT;
        u.y += (dy / dist) * stats.speed * DT;
      }
    }

    io.to(roomId).emit('state', {
      players: room.players,
      units: room.units,
      buildings: room.buildings,
      resources: room.resources,
      projectiles: room.projectiles,
      explosions: room.explosions
    });
  }
}, 1000 / TICK_RATE);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`World RTS Server running on port ${PORT}`);
});
