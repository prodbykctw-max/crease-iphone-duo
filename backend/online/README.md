# CREASE online relay

A Cloudflare Worker that lets any two people playing CREASE meet in a live
match. The server owns the puck, the scores and the paddle limits, so a player
cannot move their paddle somewhere the rules do not allow or invent a goal.

Two ways in, both served by the same Worker:

- **Quick match** - `GET /match` asks the lobby who is waiting. The first
  player is told to create a room; the next person to ask is sent to that same
  room. Nobody types anything.
- **Room code** - `GET /room/<CODE>` over WebSocket, where `<CODE>` is ten
  characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`. `?create=1` opens the
  room; without it the player joins an existing one.

`Lobby` is a single Durable Object holding waiting room codes: an unconfirmed code for 30 seconds, a confirmed host for as long as their room stays open (60 seconds).
A code is only offered to a second player after its host's socket is open in
the Room (the Room calls the lobby's internal `/ready`), and never to a request
from the host's own IP. Offering a code does not remove it: it stays listed
until the Room reports that the second player connected (`/paired`) or that the
room closed (`/gone`). An offer that is not paired within 5 seconds lapses and
the code goes to the next arrival; the IP that let it lapse is not offered that
code again. Each IP holds at most one unopened code (asking again returns the
same code), and when the list is full (32) the oldest unconfirmed code is
dropped first; a confirmed waiting host is never dropped. `/ready`, `/paired`
and `/gone` are internal: the public Worker forwards only `/match` to the
lobby. `Room` is one Durable Object per match: it accepts two
sockets, steps the physics at 60 Hz and broadcasts state at 30 Hz. A room that
nobody joins closes 60 seconds after its first player arrived (a storage
alarm); a finished match closes about 5 seconds after the winner is decided; a
match is capped at ten minutes. Only origins in `ALLOWED_ORIGINS` are served;
everything else gets 403 before any socket is opened.

## Playing over a slow connection

The page's half is `assets/online-net.mjs` (phone page and headset share it); the
server's half is `Room` in `worker.mjs`.

- Clock sync: the page sends `{type:'ping',t}`; the server answers `{type:'pong',t,tick}`.
  Every `state` carries its `tick`. The loop catches up when the timer runs slow.
- Prediction: your paddle, and the puck on your half, are run ahead with
  `physics.mjs` to the tick your move will arrive on.
- Interpolation: the other paddle is drawn 3 ticks behind the newest update.
- Lag compensation: a move carries the tick it was made on (`at`), plus up to 4
  hand positions since the last one (`path`). A late one is put back on its tick and
  the match replayed, at most `REWIND` ticks (150 ms), never past a goal. The
  paddle speed limit holds inside the replay.
- Watching: `/room/<CODE>?watch=1` on a room that already has two players joins as a
  spectator (20 at most). Spectators can send only pings. Players see how many are
  watching. Quick-match codes are never shown to anyone else.
- Pages without any of this (no `at`) still play: their moves count on arrival.

Abuse limits:

- `MATCH_LIMIT` (Workers Rate Limiting, namespace 3003): 20 requests / 60 s per
  `CF-Connecting-IP` across `/match` and `/room/*`. Skipped if the binding is
  missing.
- Paddle speed: a `move` message only sets a target; each physics tick moves
  the paddle toward it by at most `MAX_SPEED` (4.2 table units/s, in
  `physics.mjs`), just over the official client's ceiling of 0.12 per 30 ms.
- What a player can send: only `{type:'move',x,y,at,path}` and `{type:'ping',t}`. No paddle skin, Design Studio picture, name or Premium Pass status is sent to an opponent, and `tests/checkout.test.mjs` fails if the page or the relay starts handling them. If premium skins are ever shown to an opponent, the relay must verify the signed pass token (`backend/license/token.mjs`) first; see `docs/CHECKOUT.md`.
- Tests: `node --test tests/online.test.mjs tests/online-security.test.mjs tests/online-net.test.mjs`. The last one plays whole matches through the real `Room` with simulated delay (`SHOW=1` prints the hit counts).

## Deploy

This needs a Cloudflare login, so it has to be run by the account owner.

```bash
cd backend/online
npx wrangler login          # opens a browser, one time
npx wrangler deploy
```

`deploy` prints the Worker's HTTPS URL. Put that URL in `/online-config.js` at
the repo root and commit it:

```js
window.CREASE_ONLINE_URL = 'https://crease-online.<your-subdomain>.workers.dev';
```

Until that value is set, the online page says online play is not switched on
yet and the buttons stay disabled - nothing breaks, and local play is
unaffected.

If you later serve CREASE from a custom domain, add that origin to
`ALLOWED_ORIGINS` in `wrangler.jsonc` and deploy again, or the browser will be
refused with 403.

## Run it locally

```bash
cd backend/online
npx wrangler dev --env dev --port 8787 --local
```

Production allows `https://prodbykctw-max.github.io`, `https://playcrease.app` and `https://www.playcrease.app`. The `dev`
environment in `wrangler.jsonc` allows `http://127.0.0.1:8765` (and localhost
on 8787), so serving the repo root on port 8765 and opening `online.html`
there will talk to the local Worker - point `window.CREASE_ONLINE_URL` at
`http://127.0.0.1:8787` to try it. `online.html` has a Content-Security-Policy
whose `connect-src` only allows the production Worker, so for a local test also
add `http://127.0.0.1:8787 ws://127.0.0.1:8787` to that `connect-src` (do not
commit either change). `npx wrangler deploy` (no `--env`) deploys production
with no localhost origins.

## Verified

Against `wrangler dev --local`, running this Worker's real code including both
Durable Objects, with two separate browser contexts:

- quick match paired two clients that exchanged nothing - same room, opposite
  player slots, both connected
- one player's drag appeared on the other's screen (paddle moved 0.418)
- the puck advanced and read identically on both sides at every sample
- room code: host created, friend joined by code, both live in the same room
- the invite link pre-fills the code
- a malformed code is refused in the UI; `/room/nope` returns 400
- `Origin: https://evil.example` and a missing Origin both return 403
- the Room loop measured 58 Hz against a 60 Hz target

Scoring was verified by simulating this directory's own `physics.mjs` rather
than in a browser: 120 seconds of play produced 7 goals and a winner. Two idle
automated clients do not chase the puck, so a live goal was not observed in the
browser run.
