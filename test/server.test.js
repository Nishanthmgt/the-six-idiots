'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { io: ioClient } = require('socket.io-client');
const { createGameServer } = require('../server/index.js');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function startServer(opts = {}) {
  const { server, io } = createGameServer({ hideSeconds: 0.4, seekSeconds: 30, reconnectGraceMs: 5000, ...opts });
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const clients = [];
  return {
    url: `http://127.0.0.1:${port}`,
    connect() {
      const s = ioClient(this.url, { transports: ['websocket'], forceNew: true });
      clients.push(s);
      return new Promise((resolve, reject) => {
        s.on('connect', () => resolve(s));
        s.on('connect_error', reject);
      });
    },
    async close() {
      clients.forEach(c => c.disconnect());
      io.close();
      await new Promise(r => server.close(r));
    },
  };
}
function emitAck(socket, event, payload = {}) {
  return new Promise(resolve => socket.emit(event, payload, resolve));
}
function waitState(socket, predicate, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.off('state', handler); reject(new Error('waitState timeout')); }, timeoutMs);
    function handler(state) {
      if (predicate(state)) { clearTimeout(timer); socket.off('state', handler); resolve(state); }
    }
    socket.on('state', handler);
  });
}
async function makeRoom(env, names) {
  const sockets = [];
  const host = await env.connect(); sockets.push(host);
  const created = await emitAck(host, 'createRoom', { name: names[0], appearance: {} });
  assert.equal(created.ok, true);
  const joins = [created];
  for (const name of names.slice(1)) {
    const s = await env.connect(); sockets.push(s);
    const joined = await emitAck(s, 'joinRoom', { code: created.code, name, appearance: {} });
    assert.equal(joined.ok, true, JSON.stringify(joined));
    joins.push(joined);
  }
  return { sockets, code: created.code, joins };
}
async function moveToward(socket, from, to) {
  const dist = Math.hypot(to.x - from.x, to.z - from.z);
  const steps = Math.max(1, Math.ceil(dist / 0.55));
  for (let i = 1; i <= steps; i++) {
    socket.emit('move', {
      x: from.x + (to.x - from.x) * (i / steps), y: 0,
      z: from.z + (to.z - from.z) * (i / steps), ry: 0, crouch: false,
    });
    await sleep(55);
  }
}

test('create/join room, lobby sync, ready, host-only start, roles', async () => {
  const env = await startServer();
  try {
    const { sockets, code, joins } = await makeRoom(env, ['Host', 'Guest']);
    assert.match(code, /^[A-Z0-9]{6}$/);
    const badJoin = await emitAck(await env.connect(), 'joinRoom', { code: 'ZZZZZZ', name: 'Nope' });
    assert.equal(badJoin.ok, false);

    const lobbySeen = waitState(sockets[0], s => s.players.length === 2 && s.players.some(p => p.ready));
    const readyRes = await emitAck(sockets[1], 'setReady', { ready: true });
    assert.equal(readyRes.ok, true);
    const lobby = await lobbySeen;
    assert.equal(lobby.players.filter(p => p.isHost).length, 1);

    const guestStart = await emitAck(sockets[1], 'startGame', {});
    assert.equal(guestStart.ok, false, 'non-host must not start');

    const hidingSeen = waitState(sockets[1], s => s.phase === 'hiding');
    const hostStart = await emitAck(sockets[0], 'startGame', {});
    assert.equal(hostStart.ok, true);
    const hiding = await hidingSeen;
    assert.equal(hiding.players.filter(p => p.role === 'seeker').length, 1);
    assert.equal(hiding.players.filter(p => p.role === 'hider').length, 1);
    assert.ok(hiding.endsAt > Date.now());
    assert.ok(joins[0].reconnectToken.length >= 16);
  } finally { await env.close(); }
});

test('room caps at 6 players; 7th is rejected', async () => {
  const env = await startServer();
  try {
    const { code } = await makeRoom(env, ['P1', 'P2', 'P3', 'P4', 'P5', 'P6']);
    const seventh = await env.connect();
    const res = await emitAck(seventh, 'joinRoom', { code, name: 'P7' });
    assert.equal(res.ok, false);
    assert.match(res.error, /full/i);
  } finally { await env.close(); }
});

test('capture validation: role + range enforced, valid capture ends game', async () => {
  const env = await startServer({ hideSeconds: 0.3, seekSeconds: 30 });
  try {
    const { sockets, joins } = await makeRoom(env, ['A', 'B']);
    const seekingSeen = waitState(sockets[0], s => s.phase === 'seeking');
    await emitAck(sockets[0], 'startGame', {});
    const state = await seekingSeen;
    const seeker = state.players.find(p => p.role === 'seeker');
    const hider = state.players.find(p => p.role === 'hider');
    const seekerSock = sockets[joins.findIndex(j => j.playerId === seeker.id)];
    const hiderSock = sockets[joins.findIndex(j => j.playerId === hider.id)];

    const hiderCapture = await emitAck(hiderSock, 'capture', { targetId: seeker.id });
    assert.equal(hiderCapture.ok, false, 'hider cannot capture');

    const dist = Math.hypot(seeker.pos.x - hider.pos.x, seeker.pos.z - hider.pos.z);
    assert.ok(dist > 3.2, `spawn distance ${dist} should exceed capture range for this test`);
    const farCapture = await emitAck(seekerSock, 'capture', { targetId: hider.id });
    assert.equal(farCapture.ok, false, 'out-of-range capture rejected');

    const endedSeen = waitState(seekerSock, s => s.phase === 'ended');
    await moveToward(seekerSock, seeker.pos, hider.pos);
    const goodCapture = await emitAck(seekerSock, 'capture', { targetId: hider.id });
    assert.equal(goodCapture.ok, true, JSON.stringify(goodCapture));
    const ended = await endedSeen;
    assert.equal(ended.winner, 'seeker');
    assert.equal(ended.players.find(p => p.id === hider.id).captured, true);
  } finally { await env.close(); }
});

test('timer expiry: surviving hider wins', async () => {
  const env = await startServer({ hideSeconds: 0.3, seekSeconds: 0.8 });
  try {
    const { sockets } = await makeRoom(env, ['A', 'B']);
    const endedSeen = waitState(sockets[0], s => s.phase === 'ended', 6000);
    await emitAck(sockets[0], 'startGame', {});
    const ended = await endedSeen;
    assert.equal(ended.winner, 'hiders');
  } finally { await env.close(); }
});

test('chat broadcast + rate limiting', async () => {
  const env = await startServer();
  try {
    const { sockets } = await makeRoom(env, ['A', 'B']);
    const received = new Promise(resolve => sockets[1].once('chat', resolve));
    const first = await emitAck(sockets[0], 'chat', { text: 'hello idiots' });
    assert.equal(first.ok, true);
    const msg = await received;
    assert.equal(msg.text, 'hello idiots');

    let rejected = 0;
    for (let i = 0; i < 9; i++) {
      const res = await emitAck(sockets[0], 'chat', { text: `spam ${i}` });
      if (!res.ok) rejected++;
    }
    assert.ok(rejected > 0, 'chat spam should be rate limited');
  } finally { await env.close(); }
});

test('teleport movement is rejected with a correction', async () => {
  const env = await startServer({ hideSeconds: 5, seekSeconds: 30 });
  try {
    const { sockets, joins } = await makeRoom(env, ['A', 'B']);
    const hidingSeen = waitState(sockets[0], s => s.phase === 'hiding');
    await emitAck(sockets[0], 'startGame', {});
    const state = await hidingSeen;
    const hider = state.players.find(p => p.role === 'hider');
    const hiderSock = sockets[joins.findIndex(j => j.playerId === hider.id)];
    const correction = new Promise(resolve => hiderSock.once('correction', resolve));
    hiderSock.emit('move', { x: 45, y: 0, z: 45, ry: 0 });
    const corr = await correction;
    assert.ok(Math.hypot(corr.pos.x - hider.pos.x, corr.pos.z - hider.pos.z) < 0.01);
  } finally { await env.close(); }
});

test('hiding spot: seeker cannot see spot/pos; searching the spot captures', async () => {
  const env = await startServer({ hideSeconds: 6, seekSeconds: 30 });
  try {
    const { sockets, joins } = await makeRoom(env, ['A', 'B']);
    const hidingSeen = waitState(sockets[0], s => s.phase === 'hiding');
    await emitAck(sockets[0], 'startGame', {});
    const state = await hidingSeen;
    const seeker = state.players.find(p => p.role === 'seeker');
    const hider = state.players.find(p => p.role === 'hider');
    const seekerSock = sockets[joins.findIndex(j => j.playerId === seeker.id)];
    const hiderSock = sockets[joins.findIndex(j => j.playerId === hider.id)];
    const garden = { x: -10, z: 20 }; // garden-1

    const seekingP = waitState(seekerSock, s => s.phase === 'seeking', 12000);
    const seekerViewP = waitState(seekerSock, s =>
      s.players.find(p => p.id === hider.id).hiddenSpotId === 'hidden');
    await moveToward(hiderSock, hider.pos, garden);
    const hideRes = await emitAck(hiderSock, 'interact', { spotId: 'garden-1' });
    assert.equal(hideRes.ok, true, JSON.stringify(hideRes));
    assert.equal(hideRes.hiddenSpotId, 'garden-1');

    const seekerView = await seekerViewP;
    const masked = seekerView.players.find(p => p.id === hider.id);
    assert.equal(masked.pos, null, 'hidden hider position must be masked from seeker');

    const directCapture = await emitAck(seekerSock, 'capture', { targetId: hider.id });
    assert.equal(directCapture.ok, false, 'cannot directly capture a hidden hider');

    await seekingP;
    const endedSeen = waitState(seekerSock, s => s.phase === 'ended');
    await moveToward(seekerSock, seeker.pos, garden);
    const search = await emitAck(seekerSock, 'interact', { spotId: 'garden-1' });
    assert.equal(search.ok, true, JSON.stringify(search));
    assert.equal(search.captured, hider.id);
    const ended = await endedSeen;
    assert.equal(ended.winner, 'seeker');
  } finally { await env.close(); }
});

test('reconnect with token restores the player; wrong token rejected', async () => {
  const env = await startServer();
  try {
    const { sockets, code, joins } = await makeRoom(env, ['A', 'B']);
    sockets[1].disconnect();
    await sleep(150);
    const impostor = await env.connect();
    const bad = await emitAck(impostor, 'reconnectRoom', {
      code, playerId: joins[1].playerId, reconnectToken: 'wrong-token',
    });
    assert.equal(bad.ok, false);
    const back = await env.connect();
    const good = await emitAck(back, 'reconnectRoom', {
      code, playerId: joins[1].playerId, reconnectToken: joins[1].reconnectToken,
    });
    assert.equal(good.ok, true, JSON.stringify(good));
    assert.equal(good.state.players.length, 2);
    assert.equal(good.state.players.find(p => p.id === joins[1].playerId).connected, true);
  } finally { await env.close(); }
});

test('emote validation + broadcast', async () => {
  const env = await startServer();
  try {
    const { sockets } = await makeRoom(env, ['A', 'B']);
    const received = new Promise(resolve => sockets[1].once('emote', resolve));
    const ok = await emitAck(sockets[0], 'emote', { emote: 'dance' });
    assert.equal(ok.ok, true);
    assert.equal((await received).emote, 'dance');
    const bad = await emitAck(sockets[0], 'emote', { emote: 'explode' });
    assert.equal(bad.ok, false);
  } finally { await env.close(); }
});
