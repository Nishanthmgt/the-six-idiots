import * as THREE from 'three';
import { buildVillage, buildCharacter, animateCharacter, resolveCollisions, HIDING_SPOTS, emoteBubble, setNameLabel } from './world.js';
import { initAudio, applyAudioSettings, audioSettings, sfx } from './audio.js';
import { VoiceChat } from './voice.js';

const $ = (id) => document.getElementById(id);
const isTouch = matchMedia('(pointer: coarse)').matches;
if (isTouch) document.body.classList.add('touch');

/* ---------------- persistent profile / settings ---------------- */
const SKIN_TONES = ['#ffe0bd', '#f2c79b', '#d99e6a', '#a9713f', '#6f4423'];
const DEFAULT_SLOTS = [
  { name: 'You', skin: '#d99e6a', hairStyle: 'spiky', hairColor: '#1c1c1c', shirt: '#7b2d8b', pants: '#2e5fa3', shoes: '#ffffff', accessory: 'glasses', expression: 'happy' },
  { name: 'Bablu', skin: '#f2c79b', hairStyle: 'bun', hairColor: '#5b3a1e', shirt: '#e74c3c', pants: '#27ae60', shoes: '#ffd93d', accessory: 'bow', expression: 'silly' },
  { name: 'Chintu', skin: '#a9713f', hairStyle: 'mohawk', hairColor: '#e74c3c', shirt: '#f39c12', pants: '#34495e', shoes: '#e74c3c', accessory: 'none', expression: 'cool' },
  { name: 'Guddu', skin: '#ffe0bd', hairStyle: 'long', hairColor: '#2980b9', shirt: '#16a085', pants: '#e84393', shoes: '#ffffff', accessory: 'hat', expression: 'surprised' },
  { name: 'Pappu', skin: '#6f4423', hairStyle: 'bald', hairColor: '#000000', shirt: '#2980b9', pants: '#f1c40f', shoes: '#2d3436', accessory: 'mask', expression: 'angry' },
  { name: 'Motu', skin: '#d99e6a', hairStyle: 'cap', hairColor: '#3b2a20', shirt: '#00b894', pants: '#6c5ce7', shoes: '#ff7675', accessory: 'none', expression: 'happy' },
];
function loadJSON(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; } }
let slots = loadJSON('six-idiots-slots', null);
if (!Array.isArray(slots) || slots.length !== 6) {
  slots = DEFAULT_SLOTS.map(s => ({ ...s, id: crypto.randomUUID() }));
}
let selectedSlot = loadJSON('six-idiots-selected', 0);
const settings = Object.assign(
  { volume: 70, mute: false, music: true, ptt: false, quickSolo: false, sensitivity: 100 },
  loadJSON('six-idiots-settings', {}));
function saveProfile() {
  localStorage.setItem('six-idiots-slots', JSON.stringify(slots));
  localStorage.setItem('six-idiots-selected', JSON.stringify(selectedSlot));
}
function saveSettings() {
  localStorage.setItem('six-idiots-settings', JSON.stringify(settings));
  audioSettings.volume = settings.volume / 100;
  audioSettings.muted = settings.mute;
  audioSettings.music = settings.music;
  applyAudioSettings();
  if (voice) voice.setPushToTalk(settings.ptt);
}
const myAppearance = () => slots[selectedSlot];

/* ---------------- three.js scene ---------------- */
const canvas = $('game-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, 1, 0.1, 400);
function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();
const { colliders, clouds } = buildVillage(scene);

// Menu idle idiots dancing on the plaza
const menuChars = [];
function rebuildMenuChars() {
  menuChars.forEach(c => scene.remove(c));
  menuChars.length = 0;
  slots.forEach((slot, i) => {
    const c = buildCharacter(slot, slot.name);
    const a = (i / 6) * Math.PI * 2;
    c.position.set(Math.cos(a) * 4.6, 0, 4 + Math.sin(a) * 4.6);
    c.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a)) + Math.PI;
    c.userData.emote = ['dance', 'wave', 'laugh'][i % 3];
    scene.add(c); menuChars.push(c);
  });
}
rebuildMenuChars();

/* ---------------- game state ---------------- */
let screen = 'menu'; // menu | creator | settings | online | lobby | game
let mode = null;     // solo | online
let phase = 'lobby'; // hiding | seeking | ended
let entities = new Map(); // id -> entity
let localId = 'local';
let seekerId = null;
let endsAt = null;
let serverOffset = 0;
let onlineState = null;
let socket = null;
let voice = null;
let myPlayerId = null;
let camYaw = 0, camPitch = 0.42, camDist = 10;
let spectatorTargetId = null;
let lastBannerSecond = -1;
let prevOnlinePhase = 'lobby';

function toast(msg, ms = 3200) {
  const el = $('toast'); el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.add('hidden'), ms);
}
function showScreen(name) {
  screen = name;
  for (const id of ['menu', 'online-panel', 'lobby', 'creator', 'settings', 'end-screen']) {
    $(id).classList.add('hidden');
  }
  $('hud').classList.toggle('hidden', name !== 'game');
  const map = { menu: 'menu', online: 'online-panel', lobby: 'lobby', creator: 'creator', settings: 'settings', end: 'end-screen' };
  if (map[name]) $(map[name]).classList.remove('hidden');
  menuChars.forEach(c => { c.visible = ['menu', 'creator', 'settings', 'online', 'lobby'].includes(name); });
}
function banner(text, ms = 2600) {
  const el = $('hud-banner'); el.textContent = text; el.classList.remove('hidden');
  clearTimeout(banner._t); banner._t = setTimeout(() => el.classList.add('hidden'), ms);
}
function addChat(name, text, system = false) {
  const box = $('chat-messages');
  const div = document.createElement('div');
  div.className = 'chat-msg' + (system ? ' system' : '');
  div.textContent = system ? text : `${name}: ${text}`;
  box.appendChild(div);
  while (box.children.length > 40) box.firstChild.remove();
  box.scrollTop = box.scrollHeight;
}

function makeEntity(id, name, appearance, x, z, isAI = false) {
  const char = buildCharacter(appearance, name);
  char.position.set(x, 0, z);
  scene.add(char);
  const e = {
    id, name, appearance: { ...appearance }, char, isAI,
    pos: { x, y: 0, z }, targetPos: { x, y: 0, z }, ry: 0, speed: 0,
    vy: 0, grounded: true, crouch: false, role: null, captured: false,
    hiddenSpotId: null, emote: null, emoteUntil: 0, capturedSpinUntil: 0,
    ai: { state: 'idle', spot: null, waitUntil: 0, searchQueue: [] },
  };
  entities.set(id, e);
  return e;
}
function clearEntities() {
  entities.forEach(e => scene.remove(e.char));
  entities.clear();
}
const local = () => entities.get(localId);

/* ---------------- input ---------------- */
const keys = {};
let joyVec = { x: 0, y: 0 };
let touchRun = false;
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') {
    if (e.key === 'Enter' && e.target.id === 'chat-input') sendChat();
    return;
  }
  keys[e.code] = true;
  if (screen === 'game') {
    if (e.code === 'Space') { jump(); e.preventDefault(); }
    if (e.code === 'KeyE') interact();
    if (e.code === 'KeyC') { const l = local(); if (l) l.crouch = !l.crouch; }
    if (e.code === 'Tab') { e.preventDefault(); $('player-list').classList.remove('hidden'); renderPlayerList(); }
    if (e.code === 'Enter') { e.preventDefault(); $('chat-input').focus(); }
    if (e.code === 'KeyV' && voice) voice.setTalking(true);
    const emoteKeys = { Digit1: 'laugh', Digit2: 'cry', Digit3: 'dance', Digit4: 'wave', Digit5: 'angry' };
    if (emoteKeys[e.code]) doEmote(emoteKeys[e.code]);
  }
});
addEventListener('keyup', (e) => {
  keys[e.code] = false;
  if (e.code === 'Tab') $('player-list').classList.add('hidden');
  if (e.code === 'KeyV' && voice) voice.setTalking(false);
});
let dragging = false, lastPX = 0, lastPY = 0;
canvas.addEventListener('pointerdown', (e) => { dragging = true; lastPX = e.clientX; lastPY = e.clientY; initAudio(); });
addEventListener('pointerup', () => { dragging = false; });
addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const s = 0.005 * (settings.sensitivity / 100);
  camYaw -= (e.clientX - lastPX) * s;
  camPitch = Math.max(0.05, Math.min(1.25, camPitch + (e.clientY - lastPY) * s));
  lastPX = e.clientX; lastPY = e.clientY;
});
canvas.addEventListener('wheel', (e) => { camDist = Math.max(5, Math.min(18, camDist + Math.sign(e.deltaY))); });
// joystick
const joy = $('joystick'), knob = $('joystick-knob');
let joyActive = false;
joy.addEventListener('pointerdown', (e) => { joyActive = true; joy.setPointerCapture(e.pointerId); moveJoy(e); });
joy.addEventListener('pointermove', (e) => { if (joyActive) moveJoy(e); });
joy.addEventListener('pointerup', () => { joyActive = false; joyVec = { x: 0, y: 0 }; knob.style.transform = 'translate(-50%,-50%)'; });
function moveJoy(e) {
  const r = joy.getBoundingClientRect();
  let dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
  let dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
  const len = Math.hypot(dx, dy);
  if (len > 1) { dx /= len; dy /= len; }
  joyVec = { x: dx, y: dy };
  knob.style.transform = `translate(calc(-50% + ${dx * 34}px), calc(-50% + ${dy * 34}px))`;
}
$('btn-touch-jump').addEventListener('click', jump);
$('btn-touch-interact').addEventListener('click', interact);
$('btn-touch-run').addEventListener('click', (e) => { touchRun = !touchRun; e.target.classList.toggle('on', touchRun); });
$('btn-touch-emote').addEventListener('click', () => doEmote(['laugh', 'dance', 'wave', 'cry', 'angry'][Math.floor(Math.random() * 5)]));
$('btn-touch-chat').addEventListener('click', () => $('chat-input').focus());

function jump() {
  const l = local();
  if (screen !== 'game' || !l || l.captured || !l.grounded || isFrozen()) return;
  l.vy = 8.2; l.grounded = false; sfx.jump();
}
function isFrozen() {
  const l = local();
  return phase === 'hiding' && l && l.role === 'seeker';
}

/* ---------------- solo mode ---------------- */
const AI_LINES = ['You will never find me 😎', 'I am definitely not in a bush', 'Shhh…', 'I see the seeker!!', 'This cupboard is my home now', '😂😂😂'];
function startSolo() {
  initAudio(); sfx.click();
  mode = 'solo'; clearEntities(); $('chat-messages').innerHTML = '';
  const spawns = [[0, 6], [-4, 8], [4, 8], [-8, 4], [8, 4], [0, 12]];
  const player = makeEntity('local', myAppearance().name, myAppearance(), spawns[0][0], spawns[0][1]);
  localId = 'local';
  const aiSlots = slots.filter((_, i) => i !== selectedSlot);
  aiSlots.forEach((slot, i) => makeEntity(`ai-${i}`, slot.name, slot, spawns[i + 1][0], spawns[i + 1][1], true));
  const all = [...entities.values()];
  const seeker = all[Math.floor(Math.random() * all.length)];
  seekerId = seeker.id;
  all.forEach(e => { e.role = e.id === seekerId ? 'seeker' : 'hider'; });
  phase = 'hiding';
  const hideSec = settings.quickSolo ? 10 : 25;
  endsAt = Date.now() + hideSec * 1000;
  // AI hiders pick spots (avoid duplicates where possible)
  const spots = [...HIDING_SPOTS].sort(() => Math.random() - 0.5);
  all.filter(e => e.isAI && e.role === 'hider').forEach((e, i) => {
    e.ai.spot = spots[i % spots.length]; e.ai.state = 'toSpot';
  });
  if (seeker.isAI) { seeker.ai.state = 'waiting'; }
  showScreen('game');
  banner(player.role === 'seeker' ? `👀 You are the SEEKER!\nHiders hide for ${hideSec}s…` : `🙈 You are a HIDER!\n${seeker.name} seeks in ${hideSec}s — RUN & HIDE!`, 4200);
  addChat('', `${seeker.name} is the seeker! Hiders have ${hideSec}s.`, true);
  updateHudRole();
}
function soloCapture(seeker, target) {
  if (target.captured) return;
  target.captured = true; target.hiddenSpotId = null;
  target.capturedSpinUntil = performance.now() + 900;
  sfx.capture();
  addChat('', `${seeker.name} caught ${target.name}!`, true);
  banner(`🎯 ${target.name} caught!`, 1800);
  if (target.id === localId) { spectatorTargetId = seeker.id; toast('You were caught! Spectating…'); }
  checkSoloWin();
}
function checkSoloWin() {
  if (phase === 'ended') return;
  const hiders = [...entities.values()].filter(e => e.role === 'hider');
  if (hiders.every(e => e.captured)) endSolo('seeker');
}
function endSolo(winner) {
  phase = 'ended';
  const l = local();
  const playerWon = (winner === 'seeker' && l.role === 'seeker') || (winner === 'hiders' && l.role === 'hider' && !l.captured);
  const survivors = [...entities.values()].filter(e => e.role === 'hider' && !e.captured).map(e => e.name);
  $('end-title').textContent = playerWon ? '🏆 YOU WIN!' : '💀 YOU LOSE';
  $('end-text').textContent = winner === 'seeker'
    ? 'The seeker found every single idiot.'
    : `Time up! ${survivors.join(', ')} survived the madness. Hiders win!`;
  if (playerWon) sfx.win(); else sfx.lose();
  $('btn-end-lobby').textContent = 'Play Solo Again';
  setTimeout(() => showScreen('end'), 900);
}
function updateSoloAI(dt) {
  const now = Date.now();
  for (const e of entities.values()) {
    if (!e.isAI || e.captured) continue;
    let tx = null, tz = null, speed = 5.6;
    if (e.role === 'hider') {
      if (phase === 'hiding' || (phase === 'seeking' && !e.hiddenSpotId)) {
        if (e.ai.spot) { tx = e.ai.spot.x; tz = e.ai.spot.z; }
        if (tx !== null && Math.hypot(e.pos.x - tx, e.pos.z - tz) < 1.6) {
          e.hiddenSpotId = e.ai.spot.id; e.ai.state = 'hidden'; tx = null;
        }
      } else if (phase === 'seeking' && e.hiddenSpotId) {
        // Occasionally panic and relocate if seeker is very close to the spot
        const seeker = entities.get(seekerId);
        if (seeker && Math.hypot(seeker.pos.x - e.pos.x, seeker.pos.z - e.pos.z) < 4 && Math.random() < dt * 0.25) {
          e.hiddenSpotId = null;
          e.ai.spot = HIDING_SPOTS[Math.floor(Math.random() * HIDING_SPOTS.length)];
          addChat(e.name, '🏃 RUN!');
        }
      }
    } else if (e.role === 'seeker' && phase === 'seeking') {
      const visible = [...entities.values()].filter(h =>
        h.role === 'hider' && !h.captured && !h.hiddenSpotId &&
        Math.hypot(h.pos.x - e.pos.x, h.pos.z - e.pos.z) < 20);
      if (visible.length) {
        visible.sort((a, b) => Math.hypot(a.pos.x - e.pos.x, a.pos.z - e.pos.z) - Math.hypot(b.pos.x - e.pos.x, b.pos.z - e.pos.z));
        tx = visible[0].pos.x; tz = visible[0].pos.z; speed = 7.0;
        if (Math.hypot(tx - e.pos.x, tz - e.pos.z) < 2.3) soloCapture(e, visible[0]);
      } else {
        if (!e.ai.spot || Math.hypot(e.pos.x - e.ai.spot.x, e.pos.z - e.ai.spot.z) < 2.2) {
          if (e.ai.spot) { // search this spot
            const found = [...entities.values()].find(h => h.role === 'hider' && !h.captured && h.hiddenSpotId === e.ai.spot.id);
            if (found) { soloCapture(e, found); }
            else if (Math.random() < 0.4) addChat(e.name, `Nobody in the ${e.ai.spot.kind}… 🤔`);
          }
          if (!e.ai.searchQueue.length) e.ai.searchQueue = [...HIDING_SPOTS].sort(() => Math.random() - 0.5);
          e.ai.spot = e.ai.searchQueue.pop();
        }
        if (e.ai.spot) { tx = e.ai.spot.x; tz = e.ai.spot.z; speed = 6.2; }
      }
    }
    if (tx !== null && phase !== 'ended') {
      const dx = tx - e.pos.x, dz = tz - e.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.4) {
        e.pos.x += (dx / d) * speed * dt;
        e.pos.z += (dz / d) * speed * dt;
        e.ry = Math.atan2(dx, dz);
        e.speed = speed;
        resolveCollisions(e.pos, 0.55, colliders);
      } else e.speed = 0;
    } else e.speed = 0;
    if (Math.random() < dt * 0.01 && phase === 'seeking') addChat(e.name, AI_LINES[Math.floor(Math.random() * AI_LINES.length)]);
  }
}

/* ---------------- online mode ---------------- */
let onlineIntent = 'create';
function ensureSocket() {
  if (socket) return socket;
  socket = io();
  voice = new VoiceChat(socket, () => myPlayerId, (msg) => { $('voice-status').textContent = msg; });
  voice.setPushToTalk(settings.ptt);
  socket.on('state', onOnlineState);
  socket.on('playerMoved', ({ id, pos, crouch, hiddenSpotId, hidden }) => {
    const e = entities.get(id);
    if (!e) return;
    if (hidden) { e.hiddenSpotId = 'hidden'; return; }
    if (pos) { e.targetPos = { ...pos }; e.ry = pos.ry; e.crouch = crouch; e.hiddenSpotId = hiddenSpotId; }
  });
  socket.on('correction', ({ pos }) => {
    const l = local(); if (l) { l.pos = { ...pos }; toast('Server corrected your position.'); }
  });
  socket.on('chat', ({ name, text, from }) => addChat(name, text, from === 'system'));
  socket.on('emote', ({ from, emote }) => {
    const e = entities.get(from);
    if (e) { e.emote = emote; e.emoteUntil = performance.now() + 2400; emoteBubble(e.char, emote); }
  });
  socket.on('captured', ({ targetId }) => {
    const e = entities.get(targetId);
    if (e) { e.capturedSpinUntil = performance.now() + 900; }
    sfx.capture();
    if (targetId === myPlayerId) toast('You were caught! Spectating…');
  });
  socket.on('teleported', ({ pos }) => {
    const l = local(); if (l) { l.pos = { ...pos }; sfx.hide(); banner('🌀 Secret tunnel!', 1400); }
  });
  socket.on('disconnect', () => toast('Disconnected — trying to reconnect…', 5000));
  socket.on('connect', () => {
    let saved = null; try { saved = JSON.parse(sessionStorage.getItem('six-idiots-session')); } catch {}
    if (saved && mode === 'online' && !onlineState) {
      socket.emit('reconnectRoom', saved, (res) => {
        if (res.ok) enterOnline(res);
      });
    }
  });
  return socket;
}
function enterOnline(res) {
  myPlayerId = res.playerId; localId = res.playerId;
  sessionStorage.setItem('six-idiots-session', JSON.stringify({
    code: res.code, playerId: res.playerId, reconnectToken: res.reconnectToken,
  }));
  mode = 'online';
  onOnlineState(res.state);
  showScreen(res.state.phase === 'lobby' ? 'lobby' : 'game');
}
function onOnlineState(state) {
  onlineState = state;
  serverOffset = state.serverNow - Date.now();
  phase = state.phase === 'lobby' ? 'lobby' : state.phase;
  seekerId = state.seekerId;
  endsAt = state.endsAt ? state.endsAt - serverOffset : null;
  $('lobby-code').textContent = state.code;
  renderLobby(state);

  if (state.phase !== 'lobby') {
    if (state.phase !== prevOnlinePhase && state.phase === 'hiding') {
      const me = state.players.find(p => p.id === myPlayerId);
      setTimeout(() => banner(me && me.role === 'seeker' ? '👀 You are the SEEKER! Wait while they hide…' : '🙈 You are a HIDER! RUN & HIDE!', 3800), 60);
    }
    if (state.phase !== prevOnlinePhase && state.phase === 'seeking') banner('👀 Ready or not, here comes the seeker!', 3000);
    prevOnlinePhase = state.phase;
    if (screen === 'lobby' || screen === 'end') { showScreen('game'); $('chat-messages').innerHTML = $('chat-messages').innerHTML; }
    // sync entities
    const seen = new Set();
    for (const p of state.players) {
      seen.add(p.id);
      let e = entities.get(p.id);
      if (!e) {
        const pos = p.pos || { x: 0, y: 0, z: 6, ry: 0 };
        e = makeEntity(p.id, p.name, p.appearance, pos.x, pos.z);
        e.targetPos = { ...pos };
        if (voice && voice.localStream && p.id !== myPlayerId) voice.connectTo(p.id);
      }
      e.name = p.name; e.role = p.role; e.captured = p.captured;
      if (p.id !== myPlayerId) {
        if (p.pos) e.targetPos = { ...p.pos };
        e.hiddenSpotId = p.hiddenSpotId;
        e.crouch = p.crouch;
      } else {
        e.hiddenSpotId = p.hiddenSpotId;
      }
      setNameLabel(e.char, p.name + (p.role === 'seeker' ? ' 👀' : ''), p.role === 'seeker' ? '#ffd93d' : '#ffffff');
    }
    for (const id of [...entities.keys()]) {
      if (!seen.has(id)) { scene.remove(entities.get(id).char); entities.delete(id); if (voice) voice.removePeer(id); }
    }
    if (state.phase === 'ended' && screen === 'game') {
      const l = local();
      const playerWon = l && ((state.winner === 'seeker' && l.role === 'seeker') ||
        (state.winner === 'hiders' && l.role === 'hider' && !l.captured));
      $('end-title').textContent = playerWon ? '🏆 YOU WIN!' : '💀 YOU LOSE';
      $('end-text').textContent = state.winner === 'seeker' ? 'The seeker found every idiot.' : 'At least one hider survived. Hiders win!';
      if (playerWon) sfx.win(); else sfx.lose();
      $('btn-end-lobby').textContent = 'Return to Lobby';
      setTimeout(() => { if (onlineState && onlineState.phase === 'ended') showScreen('end'); }, 1000);
    }
    updateHudRole();
  } else {
    prevOnlinePhase = 'lobby';
    clearEntities();
    if (screen === 'game' || screen === 'end') showScreen('lobby');
  }
}
function renderLobby(state) {
  const wrap = $('lobby-players');
  wrap.innerHTML = '';
  for (const p of state.players) {
    const div = document.createElement('div');
    div.className = 'lobby-player' + (p.ready ? ' ready' : '');
    const dot = document.createElement('div');
    dot.className = 'avatar-dot';
    dot.style.background = p.appearance.shirt;
    dot.textContent = '🤪';
    const name = document.createElement('div');
    name.textContent = p.name + (p.id === myPlayerId ? ' (you)' : '');
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${p.isHost ? '👑 Host · ' : ''}${p.connected ? (p.ready ? '✅ Ready' : '⏳ Not ready') : '📴 Disconnected'}`;
    div.append(dot, name, meta);
    wrap.appendChild(div);
  }
  const me = state.players.find(p => p.id === myPlayerId);
  $('btn-ready').textContent = me && me.ready ? '❌ Not Ready' : '✅ Ready';
  $('btn-start').classList.toggle('hidden', !(me && me.isHost));
}
function renderPlayerList() {
  const wrap = $('player-list');
  wrap.innerHTML = '<h3>Players (Tab)</h3>';
  for (const e of entities.values()) {
    const row = document.createElement('div');
    const status = e.captured ? '👻 caught' : e.role === 'seeker' ? '👀 seeker' : e.hiddenSpotId && e.id === localId ? '🙈 hidden' : '🏃 hiding';
    row.textContent = `${e.name} — ${status} `;
    if (mode === 'online' && e.id !== localId) {
      const btn = document.createElement('button');
      btn.textContent = '🔇';
      btn.title = `Mute ${e.name} (voice)`;
      btn.onclick = () => { if (voice) { voice.setPlayerMuted(e.id, true); toast(`${e.name} muted`); } };
      row.appendChild(btn);
    }
    wrap.appendChild(row);
  }
}
function updateHudRole() {
  const l = local();
  if (!l) return;
  $('hud-role').textContent = l.captured ? '👻 Spectating'
    : l.role === 'seeker' ? '👀 SEEKER' : l.hiddenSpotId ? '🙈 HIDDEN!' : '🏃 HIDER';
  const hiders = [...entities.values()].filter(e => e.role === 'hider');
  const alive = hiders.filter(e => !e.captured).length;
  $('hud-status').textContent = hiders.length ? `${alive}/${hiders.length} hiders free` : '';
}

/* ---------------- actions ---------------- */
function nearestSpot(pos) {
  let best = null, bestD = 3.5;
  for (const spot of HIDING_SPOTS) {
    const d = Math.hypot(pos.x - spot.x, pos.z - spot.z);
    if (d < bestD) { bestD = d; best = spot; }
  }
  return best;
}
function interact() {
  const l = local();
  if (screen !== 'game' || !l || l.captured || phase === 'ended' || isFrozen()) return;
  const spot = nearestSpot(l.pos);
  if (mode === 'solo') {
    if (l.role === 'seeker' && phase === 'seeking') {
      const near = [...entities.values()].find(e => e.role === 'hider' && !e.captured && !e.hiddenSpotId &&
        Math.hypot(e.pos.x - l.pos.x, e.pos.z - l.pos.z) < 3.2);
      if (near) return soloCapture(l, near);
      if (spot) {
        const found = [...entities.values()].find(e => e.role === 'hider' && !e.captured && e.hiddenSpotId === spot.id);
        if (found) return soloCapture(l, found);
        toast(`Searched the ${spot.kind}… nobody there.`); sfx.click(); return;
      }
      toast('Get close to a hider or a hiding spot, then press E.');
      return;
    }
    if (l.role === 'hider') {
      if (spot && spot.kind === 'tunnel') {
        const other = HIDING_SPOTS.find(s => s.kind === 'tunnel' && s.id !== spot.id);
        l.pos.x = other.x + (other.x < 0 ? 4 : -4); l.pos.z = other.z;
        l.hiddenSpotId = null; sfx.hide(); banner('🌀 Secret tunnel!', 1400); return;
      }
      if (spot) {
        l.hiddenSpotId = l.hiddenSpotId === spot.id ? null : spot.id;
        sfx.hide(); updateHudRole();
        toast(l.hiddenSpotId ? `Hidden in the ${spot.kind}! Press E to leave.` : 'You left your hiding spot.');
        return;
      }
      toast('Find a bush, cupboard or garden to hide in.');
    }
  } else if (mode === 'online' && socket) {
    if (l.role === 'seeker' && phase === 'seeking') {
      const near = [...entities.values()].find(e => e.id !== localId && e.role === 'hider' && !e.captured && !e.hiddenSpotId &&
        Math.hypot(e.pos.x - l.pos.x, e.pos.z - l.pos.z) < 3.2);
      if (near) {
        socket.emit('capture', { targetId: near.id }, (res) => { if (!res.ok) toast(res.error); });
        return;
      }
    }
    if (spot) {
      socket.emit('interact', { spotId: spot.id }, (res) => {
        if (!res.ok) toast(res.error);
        else { sfx.hide(); updateHudRole(); }
      });
    } else toast('Get close to a bush, cupboard or tunnel first.');
  }
}
function doEmote(emote) {
  const l = local();
  if (!l) return;
  l.emote = emote; l.emoteUntil = performance.now() + 2400;
  emoteBubble(l.char, emote); sfx.emote();
  if (mode === 'online' && socket) socket.emit('emote', { emote }, () => {});
  if (mode === 'solo' && Math.random() < 0.6) {
    const ai = [...entities.values()].filter(e => e.isAI && !e.captured);
    if (ai.length) {
      const a = ai[Math.floor(Math.random() * ai.length)];
      setTimeout(() => { a.emote = emote; a.emoteUntil = performance.now() + 2400; emoteBubble(a.char, emote); }, 500);
    }
  }
}
function sendChat(textOverride) {
  const input = $('chat-input');
  const text = (textOverride || input.value).trim().slice(0, 200);
  if (!text) return;
  input.value = ''; input.blur();
  if (mode === 'online' && socket) {
    socket.emit('chat', { text }, (res) => { if (res && !res.ok) toast(res.error); });
  } else {
    addChat(myAppearance().name, text);
    const ai = [...entities.values()].filter(e => e.isAI && !e.captured);
    if (ai.length && Math.random() < 0.7) {
      const a = ai[Math.floor(Math.random() * ai.length)];
      setTimeout(() => addChat(a.name, AI_LINES[Math.floor(Math.random() * AI_LINES.length)]), 900);
    }
  }
}
$('chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendChat(); e.stopPropagation(); });
document.querySelectorAll('#quick-chat button').forEach(b =>
  b.addEventListener('click', () => sendChat(b.dataset.phrase)));
document.querySelectorAll('#emote-bar button').forEach(b =>
  b.addEventListener('click', () => doEmote(b.dataset.emote)));

/* voice buttons */
$('btn-voice').addEventListener('click', async () => {
  if (mode !== 'online') { toast('Voice chat is for online rooms.'); return; }
  ensureSocket();
  const ok = await voice.enable();
  if (ok) {
    $('btn-voice').textContent = '🎙️ Voice on';
    $('btn-mute-all').classList.remove('hidden');
    if (onlineState) onlineState.players.forEach(p => { if (p.id !== myPlayerId) voice.connectTo(p.id); });
  }
});
$('btn-mute-all').addEventListener('click', (e) => {
  const muted = e.target.dataset.muted !== '1';
  e.target.dataset.muted = muted ? '1' : '0';
  e.target.textContent = muted ? '🔊 Unmute all' : '🔇 Mute all';
  if (voice) voice.setMutedAll(muted);
});

/* ---------------- menu wiring ---------------- */
function goMenu() {
  mode = null; phase = 'lobby'; clearEntities(); onlineState = null;
  if (voice) voice.closeAll();
  $('btn-voice').textContent = '🎙️ Enable voice';
  showScreen('menu');
}
document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', () => { sfx.click(); showScreen('menu'); }));
$('btn-solo').addEventListener('click', startSolo);
$('btn-online').addEventListener('click', () => openOnline('create', 'Play Online — create a room'));
$('btn-create').addEventListener('click', () => openOnline('create', 'Create Private Room'));
$('btn-join').addEventListener('click', () => openOnline('join', 'Join Room'));
$('btn-customize').addEventListener('click', () => { initAudio(); openCreator(); });
$('btn-settings').addEventListener('click', () => { initAudio(); showScreen('settings'); });
function openOnline(intent, title) {
  initAudio(); sfx.click();
  onlineIntent = intent;
  $('online-title').textContent = title;
  $('join-code-row').classList.toggle('hidden', intent !== 'join');
  $('player-name').value = myAppearance().name;
  $('online-error').textContent = '';
  showScreen('online');
}
$('btn-online-go').addEventListener('click', () => {
  const name = $('player-name').value.trim() || myAppearance().name;
  ensureSocket();
  const payload = { name, appearance: myAppearance() };
  const done = (res) => {
    if (!res.ok) { $('online-error').textContent = res.error; return; }
    $('chat-messages').innerHTML = '';
    enterOnline(res);
    toast(`Room ${res.code} — share the code!`);
  };
  if (onlineIntent === 'join') {
    const code = $('join-code').value.trim().toUpperCase();
    if (code.length !== 6) { $('online-error').textContent = 'Enter the 6-character room code.'; return; }
    socket.emit('joinRoom', { ...payload, code }, done);
  } else {
    socket.emit('createRoom', payload, done);
  }
});
$('btn-ready').addEventListener('click', () => {
  const me = onlineState && onlineState.players.find(p => p.id === myPlayerId);
  socket.emit('setReady', { ready: !(me && me.ready) }, () => {});
});
$('btn-start').addEventListener('click', () => {
  socket.emit('startGame', {}, (res) => { if (!res.ok) $('lobby-error').textContent = res.error; });
});
function leaveOnline() {
  if (socket) socket.emit('leaveRoom');
  sessionStorage.removeItem('six-idiots-session');
  goMenu();
}
$('btn-leave-lobby').addEventListener('click', leaveOnline);
$('btn-leave-game').addEventListener('click', () => { if (mode === 'online') leaveOnline(); else goMenu(); });
$('btn-end-menu').addEventListener('click', () => { if (mode === 'online') leaveOnline(); else goMenu(); });
$('btn-rematch').addEventListener('click', () => {
  if (mode === 'solo') startSolo();
  else if (socket) socket.emit('startGame', {}, (res) => { if (!res.ok) toast(res.error + ' (host starts the rematch)'); });
});
$('btn-end-lobby').addEventListener('click', () => {
  if (mode === 'solo') startSolo();
  else if (socket) {
    socket.emit('returnToLobby', {}, (res) => { if (!res.ok) toast(res.error); });
    showScreen('lobby');
  }
});

/* ---------------- character creator ---------------- */
const creatorFields = ['hairStyle', 'hairColor', 'shirt', 'pants', 'shoes', 'accessory', 'expression'];
function openCreator() {
  renderSlots(); syncCreatorInputs(); showScreen('creator');
}
function renderSlots() {
  const wrap = $('slot-row'); wrap.innerHTML = '';
  slots.forEach((slot, i) => {
    const b = document.createElement('button');
    b.className = 'slot-btn' + (i === selectedSlot ? ' active' : '');
    b.textContent = `${i + 1}. ${slot.name}`;
    b.onclick = () => { selectedSlot = i; renderSlots(); syncCreatorInputs(); };
    wrap.appendChild(b);
  });
  const sw = document.querySelector('.swatches[data-field="skin"]');
  sw.innerHTML = '';
  SKIN_TONES.forEach(tone => {
    const s = document.createElement('button');
    s.className = 'swatch' + (myAppearance().skin === tone ? ' active' : '');
    s.style.background = tone; s.type = 'button';
    s.onclick = () => { myAppearance().skin = tone; renderSlots(); refreshPreview(); };
    sw.appendChild(s);
  });
}
function syncCreatorInputs() {
  $('creator-name').value = myAppearance().name;
  creatorFields.forEach(f => { $(`creator-${f}`).value = myAppearance()[f]; });
}
function refreshPreview() { rebuildMenuChars(); menuChars.forEach(c => { c.visible = true; }); }
$('creator-name').addEventListener('input', (e) => { myAppearance().name = e.target.value.slice(0, 20) || 'Idiot'; refreshPreview(); });
creatorFields.forEach(f => {
  $(`creator-${f}`).addEventListener('input', (e) => { myAppearance()[f] = e.target.value; refreshPreview(); });
});
$('creator-photo').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const img = $('creator-photo-preview');
  img.src = URL.createObjectURL(file);
  img.classList.remove('hidden');
  toast('Reference photo loaded — recreate yourself with the options! 📸');
});
$('btn-creator-save').addEventListener('click', () => {
  saveProfile(); sfx.win();
  toast(`Saved! ${myAppearance().name} is ready for madness.`);
  showScreen('menu');
});

/* ---------------- settings ---------------- */
function syncSettingsInputs() {
  $('set-volume').value = settings.volume;
  $('set-mute').checked = settings.mute;
  $('set-music').checked = settings.music;
  $('set-ptt').checked = settings.ptt;
  $('set-quick-solo').checked = settings.quickSolo;
  $('set-sensitivity').value = settings.sensitivity;
}
$('set-volume').addEventListener('input', (e) => { settings.volume = Number(e.target.value); saveSettings(); });
$('set-mute').addEventListener('change', (e) => { settings.mute = e.target.checked; saveSettings(); });
$('set-music').addEventListener('change', (e) => { settings.music = e.target.checked; initAudio(); saveSettings(); });
$('set-ptt').addEventListener('change', (e) => { settings.ptt = e.target.checked; saveSettings(); toast(settings.ptt ? 'Push-to-talk on: hold V to talk.' : 'Open mic.'); });
$('set-quick-solo').addEventListener('change', (e) => { settings.quickSolo = e.target.checked; saveSettings(); });
$('set-sensitivity').addEventListener('input', (e) => { settings.sensitivity = Number(e.target.value); saveSettings(); });
syncSettingsInputs(); saveSettings();
document.addEventListener('pointerdown', () => initAudio(), { once: true });

/* ---------------- main loop ---------------- */
let lastTime = performance.now();
let moveSendTimer = 0, stepTimer = 0, lastSentPos = null;
function updateLocalMovement(dt) {
  const l = local();
  if (!l || l.captured || phase === 'ended') return;
  let ix = 0, iz = 0;
  if (keys.KeyW || keys.ArrowUp) iz += 1;
  if (keys.KeyS || keys.ArrowDown) iz -= 1;
  if (keys.KeyA || keys.ArrowLeft) ix -= 1;
  if (keys.KeyD || keys.ArrowRight) ix += 1;
  ix += joyVec.x; iz -= joyVec.y;
  const len = Math.hypot(ix, iz);
  const frozen = isFrozen();
  if (len > 0.1 && !frozen) {
    ix /= Math.max(1, len); iz /= Math.max(1, len);
    const running = keys.ShiftLeft || keys.ShiftRight || touchRun;
    const speed = l.crouch ? 2.2 : running ? 7.5 : 4.4;
    const sin = Math.sin(camYaw), cos = Math.cos(camYaw);
    const wx = iz * sin - ix * cos;
    const wz = iz * cos + ix * sin;
    l.pos.x += wx * speed * dt;
    l.pos.z += wz * speed * dt;
    l.ry = Math.atan2(wx, wz);
    l.speed = speed;
    if (l.hiddenSpotId && mode === 'solo') l.hiddenSpotId = null;
    resolveCollisions(l.pos, 0.55, colliders);
    stepTimer -= dt;
    if (stepTimer <= 0 && l.grounded) { sfx.step(running); stepTimer = running ? 0.27 : 0.42; }
  } else l.speed = 0;
  // gravity / jump
  if (!l.grounded || l.pos.y > 0) {
    l.vy -= 22 * dt;
    l.pos.y += l.vy * dt;
    if (l.pos.y <= 0) {
      if (l.vy < -9) sfx.fall();
      l.pos.y = 0; l.vy = 0; l.grounded = true; sfx.land();
    }
  }
  // solo: seeker touch-capture
  if (mode === 'solo' && l.role === 'seeker' && phase === 'seeking') {
    const near = [...entities.values()].find(e => e.role === 'hider' && !e.captured && !e.hiddenSpotId &&
      Math.hypot(e.pos.x - l.pos.x, e.pos.z - l.pos.z) < 1.9);
    if (near) soloCapture(l, near);
  }
  // online: send movement at ~12 Hz when changed
  if (mode === 'online' && socket) {
    moveSendTimer -= dt;
    const changed = !lastSentPos || Math.hypot(l.pos.x - lastSentPos.x, l.pos.z - lastSentPos.z) > 0.05 || l.pos.y !== lastSentPos.y;
    if (moveSendTimer <= 0 && changed) {
      socket.emit('move', { x: l.pos.x, y: l.pos.y, z: l.pos.z, ry: l.ry, crouch: l.crouch });
      lastSentPos = { ...l.pos };
      moveSendTimer = 0.08;
    }
  }
}
function updateTimerAndPhases() {
  if (screen !== 'game' || !endsAt || phase === 'ended' || phase === 'lobby') {
    if (phase === 'ended') $('hud-timer').textContent = '🏁';
    return;
  }
  const remain = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
  $('hud-timer').textContent = `${Math.floor(remain / 60)}:${String(remain % 60).padStart(2, '0')}`;
  $('hud-role').textContent = phase === 'hiding'
    ? (local() && local().role === 'seeker' ? `🙈 Counting… ${remain}s` : `🏃 HIDE! ${remain}s`)
    : (local() && local().captured ? '👻 Spectating' : local() && local().role === 'seeker' ? '👀 SEEKER' : local() && local().hiddenSpotId ? '🙈 HIDDEN!' : '🏃 HIDER');
  if (remain <= 5 && remain > 0 && remain !== lastBannerSecond) { lastBannerSecond = remain; sfx.countdown(); }
  if (mode === 'solo' && remain <= 0) {
    if (phase === 'hiding') {
      phase = 'seeking';
      const seekSec = settings.quickSolo ? 60 : 150;
      endsAt = Date.now() + seekSec * 1000;
      banner('👀 Ready or not, here comes the seeker!', 3000);
      addChat('', 'Seeking started!', true);
      const seeker = entities.get(seekerId);
      if (seeker && seeker.isAI) seeker.ai.searchQueue = [...HIDING_SPOTS].sort(() => Math.random() - 0.5);
    } else if (phase === 'seeking') {
      endSolo('hiders');
    }
  }
}
function animate() {
  requestAnimationFrame(animate);
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  clouds.position.x = Math.sin(now / 60000) * 8;

  if (screen === 'menu' || screen === 'online' || screen === 'lobby' || screen === 'settings') {
    const a = now / 14000;
    camera.position.set(Math.cos(a) * 17, 7.5, 4 + Math.sin(a) * 17);
    camera.lookAt(0, 1.6, 4);
    menuChars.forEach((c, i) => animateCharacter(c, dt, {
      speed: 0, emote: c.userData.emote, emoteUntil: now + 1000,
    }));
  } else if (screen === 'creator') {
    const c = menuChars[selectedSlot];
    if (c) {
      const p = c.position;
      camera.position.set(p.x + Math.sin(now / 2600) * 5.5, 2.6, p.z + Math.cos(now / 2600) * 5.5);
      camera.lookAt(p.x, 1.5, p.z);
      animateCharacter(c, dt, { speed: 0, emote: 'wave', emoteUntil: now + 1000 });
    }
  } else if (screen === 'game' || screen === 'end') {
    if (screen === 'game') {
      updateLocalMovement(dt);
      if (mode === 'solo') updateSoloAI(dt);
      updateTimerAndPhases();
      const l = local();
      const spot = l && !l.captured ? nearestSpot(l.pos) : null;
      $('interact-prompt').classList.toggle('hidden', !spot || phase === 'ended');
      if (spot) $('interact-prompt').innerHTML = l.role === 'seeker'
        ? `Press <b>E</b> to search the ${spot.kind}`
        : spot.kind === 'tunnel' ? 'Press <b>E</b> to use the secret tunnel 🌀'
        : l.hiddenSpotId === spot.id ? 'Press <b>E</b> to leave hiding spot' : `Press <b>E</b> to hide in the ${spot.kind}`;
      updateHudRole();
    }
    // sync entity transforms + visibility rules
    const l = local();
    for (const e of entities.values()) {
      if (e.id !== localId && mode === 'online') {
        const dx = e.targetPos.x - e.pos.x, dz = e.targetPos.z - e.pos.z;
        const d = Math.hypot(dx, dz);
        e.speed = d > 0.15 ? Math.min(8, d * 6) : 0;
        e.pos.x += dx * Math.min(1, dt * 10);
        e.pos.z += dz * Math.min(1, dt * 10);
        e.pos.y += ((e.targetPos.y || 0) - e.pos.y) * Math.min(1, dt * 10);
      }
      e.char.position.set(e.pos.x, e.pos.y, e.pos.z);
      // smooth facing
      let diff = e.ry - e.char.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      e.char.rotation.y += diff * Math.min(1, dt * 12);
      const viewerIsSeeker = l && l.role === 'seeker';
      e.char.visible = !(e.hiddenSpotId && viewerIsSeeker && e.id !== localId) &&
        !(e.captured && e.capturedSpinUntil < now);
      animateCharacter(e.char, dt, {
        speed: e.speed, crouch: e.crouch, emote: e.emote,
        emoteUntil: e.emoteUntil, capturedSpinUntil: e.capturedSpinUntil,
      });
      if (voice && mode === 'online' && e.id !== localId && l) {
        voice.setProximity(e.id, Math.hypot(e.pos.x - l.pos.x, e.pos.z - l.pos.z));
      }
    }
    // third-person follow (or spectate)
    let focus = l;
    if (l && l.captured) {
      focus = entities.get(spectatorTargetId) ||
        [...entities.values()].find(e => !e.captured) || l;
    }
    if (focus) {
      const tx = focus.pos.x - Math.sin(camYaw) * Math.cos(camPitch) * camDist;
      const tz = focus.pos.z - Math.cos(camYaw) * Math.cos(camPitch) * camDist;
      const ty = focus.pos.y + 2 + Math.sin(camPitch) * camDist;
      camera.position.lerp(new THREE.Vector3(tx, ty, tz), Math.min(1, dt * 7));
      camera.lookAt(focus.pos.x, focus.pos.y + 1.8, focus.pos.z);
    }
  }
  renderer.render(scene, camera);
}
showScreen('menu');
animate();
