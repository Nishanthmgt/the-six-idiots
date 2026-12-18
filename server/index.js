'use strict';
/**
 * THE SIX IDIOTS: MADNESS ISLAND — Phase 1 server.
 * Server-authoritative rooms, roles, timers, movement sanity, capture
 * validation and win/lose. Clients only send inputs/intents.
 */
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');

const WORLD_BOUND = 48;          // playable square is [-48, 48] on x/z
const MAX_SPEED = 12;            // units/sec (run speed is ~8; margin for jitter)
const CAPTURE_RANGE = 3.2;
const SPOT_RANGE = 3.5;
const MAX_PLAYERS = 6;

// Hiding spots must match the client village layout (public/js/world.js).
const HIDING_SPOTS = [
  { id: 'bush-1', x: -14, z: -10 }, { id: 'bush-2', x: 16, z: -14 },
  { id: 'bush-3', x: -20, z: 14 },  { id: 'bush-4', x: 22, z: 16 },
  { id: 'bush-5', x: 0, z: -24 },   { id: 'bush-6', x: -6, z: 26 },
  { id: 'cupboard-1', x: -26, z: -22 }, { id: 'cupboard-2', x: 28, z: -24 },
  { id: 'cupboard-3', x: 30, z: 26 },
  { id: 'tunnel-a', x: -34, z: 0 }, { id: 'tunnel-b', x: 34, z: 2 },
  { id: 'garden-1', x: -10, z: 20 }, { id: 'garden-2', x: 12, z: 24 },
];
const SPOT_BY_ID = new Map(HIDING_SPOTS.map(s => [s.id, s]));
const EMOTES = ['laugh', 'cry', 'dance', 'wave', 'angry'];
const SPAWNS = [
  { x: 0, z: 6 }, { x: -4, z: 8 }, { x: 4, z: 8 },
  { x: -8, z: 4 }, { x: 8, z: 4 }, { x: 0, z: 12 },
];

function num(v, fallback) { const n = Number(v); return Number.isFinite(n) ? n : fallback; }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function cleanName(v) {
  const s = String(v || '').replace(/[<>&"']/g, '').trim().slice(0, 20);
  return s || 'Idiot';
}
function cleanColor(v, fallback) {
  return /^#[0-9a-fA-F]{6}$/.test(String(v || '')) ? String(v) : fallback;
}
function cleanChoice(v, allowed, fallback) { return allowed.includes(v) ? v : fallback; }
function sanitizeAppearance(a) {
  a = (a && typeof a === 'object') ? a : {};
  return {
    id: String(a.id || crypto.randomUUID()).slice(0, 64),
    skin: cleanColor(a.skin, '#f2c79b'),
    hairStyle: cleanChoice(a.hairStyle, ['spiky', 'bun', 'mohawk', 'bald', 'long', 'cap'], 'spiky'),
    hairColor: cleanColor(a.hairColor, '#3b2a20'),
    shirt: cleanColor(a.shirt, '#e74c3c'),
    pants: cleanColor(a.pants, '#2e5fa3'),
    shoes: cleanColor(a.shoes, '#ffffff'),
    accessory: cleanChoice(a.accessory, ['none', 'glasses', 'hat', 'bow', 'mask'], 'none'),
    expression: cleanChoice(a.expression, ['happy', 'silly', 'cool', 'surprised', 'angry'], 'happy'),
  };
}
function cleanChat(v) {
  return String(v || '').replace(/[<>&]/g, '').trim().slice(0, 200);
}

/** Simple sliding-window rate limiter keyed per player+bucket. */
function makeLimiter(limit, windowMs) {
  const hits = new Map();
  return function allow(key) {
    const now = Date.now();
    const arr = (hits.get(key) || []).filter(t => now - t < windowMs);
    if (arr.length >= limit) { hits.set(key, arr); return false; }
    arr.push(now); hits.set(key, arr); return true;
  };
}

function createGameServer(options = {}) {
  const cfg = {
    hideSeconds: num(options.hideSeconds ?? process.env.HIDE_SECONDS, 25),
    seekSeconds: num(options.seekSeconds ?? process.env.SEEK_SECONDS, 150),
    reconnectGraceMs: num(options.reconnectGraceMs ?? process.env.RECONNECT_GRACE_MS, 30000),
    corsOrigin: options.corsOrigin ?? process.env.CORS_ORIGIN ?? '*',
  };

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));
  app.get('/health', (req, res) => res.json({ ok: true, rooms: rooms.size, uptime: process.uptime() }));
  app.get('/api/ice-servers', (req, res) => {
    const iceServers = [];
    const stun = (process.env.STUN_URLS || 'stun:stun.l.google.com:19302')
      .split(',').map(s => s.trim()).filter(Boolean);
    if (stun.length) iceServers.push({ urls: stun });
    const turn = (process.env.TURN_URLS || '').split(',').map(s => s.trim()).filter(Boolean);
    if (turn.length) {
      iceServers.push({
        urls: turn,
        username: process.env.TURN_USERNAME || undefined,
        credential: process.env.TURN_CREDENTIAL || undefined,
      });
    }
    res.json({ iceServers });
  });
  app.use(express.static(path.join(__dirname, '..', 'public')));

  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin: cfg.corsOrigin } });
  const rooms = new Map();
  const chatLimit = makeLimiter(5, 5000);
  const actionLimit = makeLimiter(20, 5000);
  const moveLimit = makeLimiter(40, 1000);

  function newRoomCode() {
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    let code;
    do {
      code = Array.from({ length: 6 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
    } while (rooms.has(code));
    return code;
  }

  function publicPlayer(p) {
    return {
      id: p.id, name: p.name, appearance: p.appearance, ready: p.ready,
      connected: p.connected, role: p.role, captured: p.captured,
      hiddenSpotId: p.hiddenSpotId, pos: p.pos, crouch: p.crouch,
      isHost: false, // filled by caller
    };
  }
  function roomState(room, viewerId) {
    const viewer = room.players.get(viewerId);
    return {
      code: room.code, phase: room.phase, seekerId: room.seekerId,
      hostId: room.hostId, endsAt: room.endsAt, serverNow: Date.now(),
      winner: room.winner, hideSeconds: cfg.hideSeconds, seekSeconds: cfg.seekSeconds,
      players: [...room.players.values()].map(p => {
        const pub = { ...publicPlayer(p), isHost: p.id === room.hostId };
        // The seeker must not learn where (or exactly where) hidden hiders are.
        if (viewer && viewer.role === 'seeker' && p.role === 'hider' && p.hiddenSpotId && p.id !== viewerId) {
          pub.hiddenSpotId = 'hidden';
          pub.pos = null;
        }
        return pub;
      }),
    };
  }
  function broadcast(room) {
    for (const p of room.players.values()) {
      if (p.connected) io.to(p.socketId).emit('state', roomState(room, p.id));
    }
  }
  function systemChat(room, text) { io.to(room.code).emit('chat', { from: 'system', name: 'Madness Island', text, at: Date.now() }); }

  function makePlayer(socket, name, appearance, spawnIndex) {
    const spawn = SPAWNS[spawnIndex % SPAWNS.length];
    return {
      id: crypto.randomUUID(),
      reconnectToken: crypto.randomBytes(24).toString('hex'),
      socketId: socket.id, name: cleanName(name),
      appearance: sanitizeAppearance(appearance),
      ready: false, connected: true, role: null, captured: false,
      hiddenSpotId: null, crouch: false,
      pos: { x: spawn.x, y: 0, z: spawn.z, ry: 0 },
      lastMoveAt: Date.now(), disconnectTimer: null,
    };
  }

  function joinSocketToRoom(socket, room, player) {
    socket.join(room.code);
    socket.data.roomCode = room.code;
    socket.data.playerId = player.id;
  }
  function currentRoom(socket) {
    const room = rooms.get(socket.data.roomCode);
    const player = room && room.players.get(socket.data.playerId);
    return room && player ? { room, player } : {};
  }
  function ackOk(ack, room, player) {
    if (typeof ack === 'function') {
      ack({ ok: true, code: room.code, playerId: player.id, reconnectToken: player.reconnectToken, state: roomState(room, player.id) });
    }
  }
  function ackErr(ack, error) { if (typeof ack === 'function') ack({ ok: false, error }); }

  function clearRoomTimer(room) { if (room.timer) { clearTimeout(room.timer); room.timer = null; } }

  function endGame(room, winner, reason) {
    clearRoomTimer(room);
    room.phase = 'ended'; room.winner = winner; room.endsAt = null;
    systemChat(room, reason);
    broadcast(room);
  }
  function checkWin(room) {
    if (room.phase !== 'seeking' && room.phase !== 'hiding') return;
    const hiders = [...room.players.values()].filter(p => p.role === 'hider');
    if (hiders.length && hiders.every(p => p.captured)) {
      endGame(room, 'seeker', 'The seeker found every idiot. Seeker wins!');
    }
  }
  function capture(room, seeker, target) {
    target.captured = true; target.hiddenSpotId = null;
    io.to(room.code).emit('captured', { seekerId: seeker.id, targetId: target.id, at: Date.now() });
    systemChat(room, `${seeker.name} caught ${target.name}!`);
    broadcast(room);
    checkWin(room);
  }

  function startSeeking(room) {
    if (room.phase !== 'hiding') return;
    room.phase = 'seeking';
    room.endsAt = Date.now() + cfg.seekSeconds * 1000;
    systemChat(room, 'Ready or not, here comes the seeker!');
    broadcast(room);
    clearRoomTimer(room);
    room.timer = setTimeout(() => {
      if (room.phase !== 'seeking') return;
      const survivors = [...room.players.values()].filter(p => p.role === 'hider' && !p.captured);
      if (survivors.length) endGame(room, 'hiders', `Time up! ${survivors.map(p => p.name).join(', ')} survived. Hiders win!`);
      else endGame(room, 'seeker', 'The seeker found every idiot. Seeker wins!');
    }, cfg.seekSeconds * 1000);
  }

  function removePlayer(room, player) {
    room.players.delete(player.id);
    if (room.players.size === 0) { clearRoomTimer(room); rooms.delete(room.code); return; }
    if (room.hostId === player.id) {
      const next = [...room.players.values()].find(p => p.connected) || [...room.players.values()][0];
      room.hostId = next.id;
      systemChat(room, `${next.name} is now the host.`);
    }
    if ((room.phase === 'hiding' || room.phase === 'seeking')) {
      if (player.role === 'seeker') endGame(room, 'hiders', 'The seeker left the island. Hiders win!');
      else checkWin(room);
    }
    broadcast(room);
  }

  io.on('connection', (socket) => {
    socket.on('createRoom', (payload, ack) => {
      payload = payload || {};
      const room = {
        code: newRoomCode(), hostId: null, players: new Map(),
        phase: 'lobby', seekerId: null, endsAt: null, winner: null, timer: null,
      };
      const player = makePlayer(socket, payload.name, payload.appearance, 0);
      room.hostId = player.id;
      room.players.set(player.id, player);
      rooms.set(room.code, room);
      joinSocketToRoom(socket, room, player);
      ackOk(ack, room, player); broadcast(room);
    });

    socket.on('joinRoom', (payload, ack) => {
      payload = payload || {};
      const code = String(payload.code || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) return ackErr(ack, 'Room not found. Check the code.');
      if (room.phase !== 'lobby') return ackErr(ack, 'That game has already started.');
      if (room.players.size >= MAX_PLAYERS) return ackErr(ack, 'Room is full (6 players max).');
      const player = makePlayer(socket, payload.name, payload.appearance, room.players.size);
      room.players.set(player.id, player);
      joinSocketToRoom(socket, room, player);
      systemChat(room, `${player.name} joined the madness.`);
      ackOk(ack, room, player); broadcast(room);
    });

    socket.on('reconnectRoom', (payload, ack) => {
      payload = payload || {};
      const room = rooms.get(String(payload.code || '').trim().toUpperCase());
      const player = room && room.players.get(String(payload.playerId || ''));
      if (!room || !player || player.reconnectToken !== String(payload.reconnectToken || '')) {
        return ackErr(ack, 'Reconnect failed. Join again with the room code.');
      }
      if (player.disconnectTimer) { clearTimeout(player.disconnectTimer); player.disconnectTimer = null; }
      player.connected = true; player.socketId = socket.id; player.lastMoveAt = Date.now();
      joinSocketToRoom(socket, room, player);
      systemChat(room, `${player.name} reconnected.`);
      ackOk(ack, room, player); broadcast(room);
    });

    socket.on('setReady', (payload, ack) => {
      const { room, player } = currentRoom(socket);
      if (!room) return ackErr(ack, 'Not in a room.');
      player.ready = !!(payload && payload.ready);
      broadcast(room);
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('startGame', (payload, ack) => {
      const { room, player } = currentRoom(socket);
      if (!room) return ackErr(ack, 'Not in a room.');
      if (room.hostId !== player.id) return ackErr(ack, 'Only the host can start the game.');
      if (room.phase !== 'lobby' && room.phase !== 'ended') return ackErr(ack, 'Game already running.');
      const players = [...room.players.values()].filter(p => p.connected);
      if (players.length < 2) return ackErr(ack, 'Need at least 2 players online (or play solo vs AI).');
      const seeker = players[crypto.randomInt(players.length)];
      room.seekerId = seeker.id; room.winner = null;
      [...room.players.values()].forEach((p, i) => {
        p.role = p.id === seeker.id ? 'seeker' : 'hider';
        p.captured = false; p.hiddenSpotId = null; p.ready = false;
        const spawn = SPAWNS[i % SPAWNS.length];
        p.pos = { x: spawn.x, y: 0, z: spawn.z, ry: 0 };
        p.lastMoveAt = Date.now();
      });
      room.phase = 'hiding';
      room.endsAt = Date.now() + cfg.hideSeconds * 1000;
      systemChat(room, `${seeker.name} is the seeker! Hiders have ${cfg.hideSeconds}s to hide.`);
      broadcast(room);
      clearRoomTimer(room);
      room.timer = setTimeout(() => startSeeking(room), cfg.hideSeconds * 1000);
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('returnToLobby', (payload, ack) => {
      const { room, player } = currentRoom(socket);
      if (!room) return ackErr(ack, 'Not in a room.');
      if (room.hostId !== player.id) return ackErr(ack, 'Only the host can return everyone to the lobby.');
      clearRoomTimer(room);
      room.phase = 'lobby'; room.seekerId = null; room.winner = null; room.endsAt = null;
      [...room.players.values()].forEach(p => {
        p.role = null; p.captured = false; p.hiddenSpotId = null; p.ready = false;
      });
      broadcast(room);
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('leaveRoom', () => {
      const { room, player } = currentRoom(socket);
      if (!room) return;
      socket.leave(room.code);
      socket.data.roomCode = null; socket.data.playerId = null;
      systemChat(room, `${player.name} left.`);
      removePlayer(room, player);
    });

    socket.on('move', (payload) => {
      const { room, player } = currentRoom(socket);
      if (!room || !payload) return;
      if (!moveLimit(player.id)) return;
      if (room.phase !== 'hiding' && room.phase !== 'seeking') return;
      if (player.captured) return; // spectators don't move in the world
      if (room.phase === 'hiding' && player.role === 'seeker') return; // seeker waits
      const x = num(payload.x, NaN), y = num(payload.y, NaN), z = num(payload.z, NaN);
      if (![x, y, z].every(Number.isFinite)) return;
      const nx = clamp(x, -WORLD_BOUND, WORLD_BOUND);
      const nz = clamp(z, -WORLD_BOUND, WORLD_BOUND);
      const ny = clamp(y, 0, 6);
      const now = Date.now();
      const dt = Math.max(0.05, (now - player.lastMoveAt) / 1000);
      const dist = Math.hypot(nx - player.pos.x, nz - player.pos.z);
      if (dist / dt > MAX_SPEED && dist > 1.5) {
        socket.emit('correction', { pos: player.pos });
        return; // teleport/speed-hack rejected; keep last valid position
      }
      player.pos = { x: nx, y: ny, z: nz, ry: num(payload.ry, player.pos.ry) };
      player.crouch = !!payload.crouch;
      player.lastMoveAt = now;
      if (player.hiddenSpotId) {
        const spot = SPOT_BY_ID.get(player.hiddenSpotId);
        if (!spot || Math.hypot(nx - spot.x, nz - spot.z) > SPOT_RANGE) player.hiddenSpotId = null;
      }
      for (const other of room.players.values()) {
        if (other.id === player.id || !other.connected) continue;
        if (player.hiddenSpotId && other.role === 'seeker') {
          io.to(other.socketId).emit('playerMoved', { id: player.id, hidden: true });
        } else {
          io.to(other.socketId).emit('playerMoved', {
            id: player.id, pos: player.pos, crouch: player.crouch, hiddenSpotId: player.hiddenSpotId,
          });
        }
      }
    });

    socket.on('interact', (payload, ack) => {
      const { room, player } = currentRoom(socket);
      if (!room || !payload) return ackErr(ack, 'Not in a room.');
      if (!actionLimit(player.id)) return ackErr(ack, 'Slow down!');
      const spot = SPOT_BY_ID.get(String(payload.spotId || ''));
      if (!spot) return ackErr(ack, 'Unknown hiding spot.');
      const nearSpot = Math.hypot(player.pos.x - spot.x, player.pos.z - spot.z) <= SPOT_RANGE;
      if (!nearSpot) return ackErr(ack, 'Too far from that spot.');
      if (room.phase !== 'hiding' && room.phase !== 'seeking') return ackErr(ack, 'Game is not running.');

      if (spot.id.startsWith('tunnel') && !player.captured) {
        if (player.role === 'seeker' && room.phase === 'hiding') return ackErr(ack, 'Seeker must wait while hiders hide.');
        const other = HIDING_SPOTS.find(s2 => s2.id.startsWith('tunnel') && s2.id !== spot.id);
        player.pos = { x: other.x + (other.x < 0 ? 4 : -4), y: 0, z: other.z, ry: player.pos.ry };
        player.hiddenSpotId = null;
        player.lastMoveAt = Date.now();
        socket.emit('teleported', { pos: player.pos });
        broadcast(room);
        return typeof ack === 'function' && ack({ ok: true, teleported: true });
      }
      if (player.role === 'hider' && !player.captured) {
        player.hiddenSpotId = player.hiddenSpotId === spot.id ? null : spot.id;
        broadcast(room);
        return typeof ack === 'function' && ack({ ok: true, hiddenSpotId: player.hiddenSpotId });
      }
      if (player.role === 'seeker' && room.phase === 'seeking') {
        const found = [...room.players.values()].find(p =>
          p.role === 'hider' && !p.captured && p.hiddenSpotId === spot.id);
        if (found) { capture(room, player, found); return typeof ack === 'function' && ack({ ok: true, captured: found.id }); }
        systemChat(room, `${player.name} searched ${spot.id}… nobody there.`);
        return typeof ack === 'function' && ack({ ok: true, captured: null });
      }
      return ackErr(ack, 'You cannot do that right now.');
    });

    socket.on('capture', (payload, ack) => {
      const { room, player } = currentRoom(socket);
      if (!room || !payload) return ackErr(ack, 'Not in a room.');
      if (!actionLimit(player.id)) return ackErr(ack, 'Slow down!');
      if (room.phase !== 'seeking') return ackErr(ack, 'Captures only count while seeking.');
      if (player.role !== 'seeker') return ackErr(ack, 'Only the seeker can capture.');
      const target = room.players.get(String(payload.targetId || ''));
      if (!target || target.role !== 'hider' || target.captured) return ackErr(ack, 'Invalid target.');
      if (target.hiddenSpotId) return ackErr(ack, 'They are hidden — search the hiding spot instead.');
      const dist = Math.hypot(player.pos.x - target.pos.x, player.pos.z - target.pos.z);
      if (dist > CAPTURE_RANGE) return ackErr(ack, 'Too far away to capture.');
      capture(room, player, target);
      if (typeof ack === 'function') ack({ ok: true, captured: target.id });
    });

    socket.on('chat', (payload, ack) => {
      const { room, player } = currentRoom(socket);
      if (!room) return ackErr(ack, 'Not in a room.');
      if (!chatLimit(player.id)) return ackErr(ack, 'Chat rate limit — wait a few seconds.');
      const text = cleanChat(payload && payload.text);
      if (!text) return ackErr(ack, 'Empty message.');
      io.to(room.code).emit('chat', { from: player.id, name: player.name, text, at: Date.now() });
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('emote', (payload, ack) => {
      const { room, player } = currentRoom(socket);
      if (!room) return ackErr(ack, 'Not in a room.');
      if (!actionLimit(player.id)) return ackErr(ack, 'Slow down!');
      const emote = cleanChoice(payload && payload.emote, EMOTES, null);
      if (!emote) return ackErr(ack, 'Unknown emote.');
      io.to(room.code).emit('emote', { from: player.id, emote, at: Date.now() });
      if (typeof ack === 'function') ack({ ok: true });
    });

    // WebRTC mesh signaling relay: offer/answer/ICE between room members only.
    socket.on('voiceSignal', (payload) => {
      const { room, player } = currentRoom(socket);
      if (!room || !payload) return;
      const target = room.players.get(String(payload.to || ''));
      if (!target || !target.connected) return;
      const data = payload.data;
      if (!data || typeof data !== 'object') return;
      if (!['offer', 'answer', 'ice'].includes(data.kind)) return;
      if (JSON.stringify(data).length > 20000) return;
      io.to(target.socketId).emit('voiceSignal', { from: player.id, data });
    });

    socket.on('disconnect', () => {
      const { room, player } = currentRoom(socket);
      if (!room || player.socketId !== socket.id) return;
      player.connected = false;
      systemChat(room, `${player.name} disconnected (can reconnect for ${Math.round(cfg.reconnectGraceMs / 1000)}s).`);
      broadcast(room);
      player.disconnectTimer = setTimeout(() => removePlayer(room, player), cfg.reconnectGraceMs);
    });
  });

  return { app, server, io, rooms, cfg };
}

if (require.main === module) {
  const port = num(process.env.PORT, 3000);
  const { server } = createGameServer();
  server.listen(port, () => console.log(`THE SIX IDIOTS server listening on http://localhost:${port}`));
}

module.exports = { createGameServer, HIDING_SPOTS, sanitizeAppearance, cleanChat, MAX_PLAYERS };
