# THE SIX IDIOTS: MADNESS ISLAND — Phase 1

Playable multiplayer 3D hide-and-seek prototype. Six friends, one mission,
zero brain cells.

## Stack & trade-offs

| Design brief | This repo | Why |
|---|---|---|
| Three.js + TypeScript | Three.js (CDN import map) + plain ES modules | Zero build step; clone → `npm start` → play. Types can be added later without restructuring. |
| Rapier physics | Simple custom movement + AABB collision (`public/js/world.js`) | The game needs ground/jump/collision only; a full physics engine adds weight without gameplay value at this stage. |
| Node + Socket.IO, server-authoritative | ✅ Exactly that (`server/index.js`) | Rooms, roles, timers, capture and win/lose are decided server-side. |
| WebRTC proximity voice | ✅ Real WebRTC mesh, signaling relayed via Socket.IO | Media is peer-to-peer; see TURN notes below. |

No secret keys exist in the frontend. TURN credentials (if configured) are
served by the backend from environment variables — see the security note.

## Run it

```bash
npm install
npm start          # http://localhost:3000
```

Development (auto-restart on change): `npm run dev`
Tests: `npm test`

Configuration: copy `.env.example` values into your environment
(`PORT`, `HIDE_SECONDS=25`, `SEEK_SECONDS=150`, `RECONNECT_GRACE_MS`,
`CORS_ORIGIN`, `STUN_URLS`, `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`).
The server reads plain environment variables; use your host's env settings or
a process manager. (There is intentionally no dotenv dependency.)

## Test multiplayer

1. `npm start`, open `http://localhost:3000` in two browser windows
   (or two devices on the same network using your machine's LAN IP,
   e.g. `http://192.168.1.20:3000`).
2. Window 1: **CREATE ROOM** → note the 6-character code.
3. Window 2: **JOIN ROOM** → enter the code. Both should see the same lobby.
4. Ready up; the host presses **START GAME**. One random seeker, 25s to hide,
   150s to seek. For a quick test, restart the server with
   `HIDE_SECONDS=5 SEEK_SECONDS=30 npm start`.
5. Solo: **PLAY SOLO** fills the other five slots with AI idiots that run to
   hiding spots, panic-relocate, search spots and chase visible hiders.
6. Voice: in an online game press **🎙️ Enable voice** in both windows and
   allow the microphone. Note: browsers only allow mic access on
   `localhost` or HTTPS — a LAN IP over plain HTTP will be blocked by the
   browser, not by this code.

## Controls

- **Desktop:** WASD/arrows move · mouse drag camera · wheel zoom ·
  Space jump · Shift run · E hide/search/capture · C crouch ·
  Tab player list (with per-player voice mute) · Enter chat ·
  1–5 emotes · hold V push-to-talk (if enabled in Settings)
- **Mobile:** left joystick · swipe to move camera · on-screen
  jump/run/interact/emote/chat buttons

## Deploy

Any Node host works (Render, Railway, Fly.io, a VPS). Requirements:

- A single long-running Node process with WebSocket support
  (Socket.IO). Serverless/edge functions will not work.
- **HTTPS is required** for microphone access (and recommended generally).
  Render/Railway/Fly provide HTTPS automatically.
- Set `PORT` if your host requires it (most inject it automatically).
- Rooms live in memory: restarting the server drops active rooms, and
  running multiple instances needs sticky sessions + the Socket.IO Redis
  adapter (not included in Phase 1).

Example (Render): New Web Service → build `npm install` → start `npm start`.

### Voice / TURN (external service requirement)

WebRTC needs STUN (included by default, Google's public STUN) and, for
players behind strict NATs or mobile carriers, a TURN relay. Configure one
(e.g. Twilio, Cloudflare Calls, or self-hosted coturn) via `TURN_URLS`,
`TURN_USERNAME`, `TURN_CREDENTIAL`.

⚠️ The `/api/ice-servers` endpoint returns those credentials to any visitor.
For production, use **ephemeral, short-lived TURN credentials** generated
per session by your TURN provider instead of one static password.

## Project layout

```
server/index.js     Express + Socket.IO, authoritative game logic
public/index.html   Menu / lobby / creator / settings / HUD markup
public/css/         Responsive UI styling
public/js/main.js   Game client: input, solo AI, online sync, UI wiring
public/js/world.js  Madness Village scene + character builder/animation
public/js/voice.js  WebRTC mesh voice with proximity volume
public/js/audio.js  WebAudio-synthesized music + SFX (no audio assets)
test/               node:test + socket.io-client integration tests
```

## Implemented features checklist

Verified by automated tests (`npm test`, 9 tests) unless marked otherwise:

- [x] Private rooms, 6-char codes, max 6 players (7th rejected) — tested
- [x] Synchronized lobby: names, avatar colors, ready status, host controls — tested
- [x] Host-only start; random seeker; server timers (25s/150s, env-configurable) — tested
- [x] Server-validated movement (bounds + max-speed/teleport rejection) — tested
- [x] Server-validated capture (seeker-only, range, hidden players must be
      found by searching their spot) — tested
- [x] Hidden hiders' spot + position masked from the seeker server-side — tested
- [x] Win/lose decided server-side (all caught vs timer expiry) — tested
- [x] Captured → spectator camera; rematch / return-to-lobby
- [x] Disconnect grace period + reconnect token (wrong token rejected) — tested
- [x] Text chat + quick phrases, chat/action rate limiting — tested
- [x] Emotes (laugh/cry/dance/wave/angry) synced + validated — tested
- [x] Secret tunnels (server-validated teleport between entrances)
- [x] Solo mode with 5 AI characters (hide, seek, search, chase, capture)
- [x] Main menu with animated 3D island + dancing idiots; all six menu buttons
- [x] Character creator: 6 slots with unique IDs, skin/hair/shirt/pants/
      shoes/accessory/expression, photo reference upload (manual recreation,
      no auto photo-to-3D), 3D preview, saved to localStorage
- [x] Madness Village: houses, shops, school, playground, gardens, trees,
      bushes, hiding cupboards, tunnels, crates/barrels; third-person camera
- [x] Movement: walk/run/jump/crouch/interact/hide/emote, collision, gravity
- [x] Mobile joystick + action buttons + camera swipe
- [x] WebRTC voice: mic permission handling, push-to-talk, global + per-player
      mute, proximity volume *(implemented; needs two real browsers + HTTPS
      to verify end-to-end — not covered by automated tests)*
- [x] Synthesized music/SFX (jump, footsteps, capture, win/lose…) with
      volume/mute/music settings

### Partial / not in Phase 1

- [ ] TypeScript + Rapier (plain JS + AABB instead — see trade-offs above)
- [ ] Automatic photo-to-3D avatar conversion (manual recreation only)
- [ ] Accounts/persistent profiles across devices (localStorage only)
- [ ] Horizontal scaling (single in-memory server; no Redis adapter)
- [ ] Anti-cheat beyond movement/capture/timer authority (e.g. a modified
      client can still see non-hidden players through walls — the seeker
      masking only covers hidden hiders)
- [ ] Additional maps/modes (Phase 2+)

## Acceptance test status

Automated: room create/join, 6-player cap, lobby sync, ready/host start,
role assignment, capture rejection + acceptance, hiding-spot masking +
search capture, timer win, chat rate limit, teleport rejection, reconnect,
emotes — **9/9 passing**.

Still needs a human with two browsers/devices on HTTPS: real voice chat,
mobile touch controls feel, and a full 6-player match.
