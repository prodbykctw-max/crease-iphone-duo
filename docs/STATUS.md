# Status

CREASE is a single-page HTML5 canvas game served from this repository's `main`
branch by GitHub Pages at
https://prodbykctw-max.github.io/crease-iphone-duo/ — the deployed site is the
root of `main`, so anything merged there is live within minutes.

## Shipped

- **Fold-first play.** The crease sits on the hinge. Portrait is the pocket
  table, landscape the full table with one player per side. A match survives
  folding or rotating mid-play: mode, score and power-ups carry over.
- **Modes.** Solo vs CPU (easy / normal / hard) and local two-player.
  First to 7.
- **Ten arenas** with photographic plates and a shared WebGL centerpiece on the
  crease, equal from both sides. Arenas unlock through play.
- **Intro sequence** — boot screen, prodbyKCTW studio splash, cutscene — on
  **every** open. It is not a first-run-only event; `?nointro` (tests) and an
  incoming `?challenge=1` link are the only things that skip it.
- **Paddles are never repositioned between rounds.** After a goal the puck is
  re-served but each paddle stays exactly where its player left it. If a paddle
  is sitting on the serve spot, the serve slides aside instead.
- **Progression** — achievements, Fire Mode, arena unlocks — and a premium
  garage of paddle styles. All state is per-device.
- **Meta Quest VR** at `vr.html`: WebXR, hand tracking with a gaze fallback,
  haptics, a VR menu and the CREASE intro in-headset. Reachable from the menu.
- **Online play, live.** `online.html` offers QUICK MATCH, which pairs any two
  visitors with nothing exchanged, and room codes for playing a specific
  person. The relay is a deployed Cloudflare Worker at
  `https://crease-online.prodbykctw.workers.dev` (source in `backend/online/`),
  with a `Lobby` Durable Object for matchmaking and one `Room` Durable Object
  per match. The server owns the puck, the score and the paddle limits.
  Verified on the live site in WebKit: two clients paired and played, one
  player's drag appeared on the other's screen, room codes and invite links
  worked, and only allow-listed origins are served.
- **Online play on a slow connection.** Clock sync, prediction, interpolation,
  lag compensation and spectators; how each works is in `backend/online/README.md`.
  In Chromium with 150 ms of added round trip, a paddle was drawn moving 9 to 25 ms
  after the touch; the server's own answer took 175 to 192 ms. Deploy the Worker
  before the page: the old page works with the new Worker.
- **SEO** — llms.txt, sitemap, robots, manifest, icons, OG tags, JSON-LD.
- **Analytics** send anonymous match events to the `crease-metrics` Worker set in
  `analytics-config.js`. Nothing is sent when that endpoint is blank or not
  HTTPS, or when the browser sends Do Not Track or Global Privacy Control.
- **Checkout is configured.** The Premium Pass is sold through a Stripe Payment
  Link set as `CHECKOUT_URL` in `assets/commerce-config.js`, with the
  `backend/license/` Worker verifying the purchase. Details: `docs/CHECKOUT.md`.

## Not done

- **No physical device testing.** Every check so far is emulated — Playwright
  Chromium and WebKit at iPhone Duo dimensions. No real iPhone Duo and no real
  Quest headset has run this build.

## Things that bite

- **Home-screen app dead band (fixed 2026-12-16).** iOS starts an installed app
  with viewport-fit=cover + black-translucent one status-bar height short
  (WebKit bug 301108): owner's iPhone showed a solid band from 793pt to the foot
  of an 852pt screen. `@media (display-mode: standalone), (display-mode:
  fullscreen) { html, body { height: 100vh } }` in index.html makes the view
  grow on launch; onResize picks it up. Do not size anything past innerHeight
  to "fill" the band: content past the short line is cut off, not shown.

- **Cache tags.** Scripts are loaded as `assets/<name>.js?v=<hash>`. Browsers
  cache on the URL, so changing a file without changing its tag means returning
  players keep the old one forever. This already happened:
  `assets/arena-engine.js` changed five times under the tag `shared-sun-1`,
  including the commit that made the centerpiece spin, so warm-cache devices
  never got it. Tags are now content hashes produced by
  `node tools/stamp-assets.mjs`, and the **Cache tags** workflow fails any push
  or PR where a tag no longer matches its file. Do not hand-edit them. The
  script normalises CRLF before hashing so a Windows checkout and CI agree.
- **GitHub Pages serves `index.html` with `max-age=600`.** An installed
  home-screen app can hold the HTML well past that, so a device can keep asking
  for old asset URLs even after the tags change.
- **WebKit is not Chromium.** CSS `background-clip:text` and `clip-path`
  animations freeze on iOS, and WebM alpha does not composite. The title is
  drawn on canvas and the studio logo is an animated WebP for this reason.
  Verify on WebKit, not only Chromium.
- **No developer-facing text in player-facing UI** — no endpoints, no "testing
  pending", no changelog lines where product copy belongs. Open each screen and
  read what renders before shipping.
