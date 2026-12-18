# Deploy THE SIX IDIOTS online

The game server is a single long-lived Node process (Socket.IO rooms live in
memory), so deploy exactly ONE instance. HTTPS is required for microphone
(voice chat) in browsers; all hosts below provide it automatically.

## Option A — Render (free tier, easiest)
1. Push this folder to a GitHub repo.
2. On render.com: New > Blueprint, pick the repo. `render.yaml` does the rest.
3. Share the `https://the-six-idiots.onrender.com` URL with friends.
Note: the free tier sleeps when idle — first visit can take ~1 minute to wake.

## Option B — Fly.io (always-on, small cost)
1. Install flyctl, `fly auth login`.
2. `fly launch --no-deploy` (keep the included fly.toml; region `bom` = Mumbai).
3. `fly deploy`. Share the `https://the-six-idiots.fly.dev` URL.

## Option C — Railway
1. New Project > Deploy from GitHub repo. Railway detects Node and runs
   `npm start` (Procfile included). Generate a public domain in Settings.

## Voice chat / TURN
STUN works for most home networks. For strict NATs, set TURN_URLS,
TURN_USERNAME and TURN_CREDENTIAL env vars (e.g. from a TURN provider).
Use short-lived/ephemeral TURN credentials in production — never commit them.

## Verify after deploy
- `GET /health` returns `{"ok":true,...}`
- Open the URL in two browsers, create a room in one, join with the code in
  the other, ready up, start.
