# 绿茵大亨 / Greenfield Tycoon

**Version 1.1.0** — expands the player pool from 64 to 128 collectible players
(16 more per position) while keeping V1.0.0 saves fully loadable.

A single-page football (soccer) club management and match-simulation game, built
as a Xiaohongshu mini-tool. You found a club and climb five league tiers, build a
squad, run the transfer market and scouting draws, upgrade your stadium, training
base and fan shop, and chase the mid-season cup and the weekly ladder. Matches
play out as a watchable event feed from a deterministic seeded engine.

The whole game is static HTML/JS/CSS with **no build step, no server, and zero
network requests at runtime**.

## Play

Open `index.html` in any modern browser. That is the entire install. There is no
server to start, nothing to build, and the game never makes a network request.
Saves are written to `localStorage`; a corrupted or partial save self-heals into a
fresh valid state instead of crashing.

Mobile-first: the home screen fits a single phone viewport with no scrolling, and
every popup's buttons are reachable without scrolling. The layout is verified
across eight viewports from 320×568 to 430×932 (see `VERIFICATION.md`).

## The game

### Five-tier progression

Climb from the bottom to the top of the pyramid:

1. 街头联赛 — Street League
2. 城市联赛 — City League
3. 全国联赛 — National League
4. 洲际联赛 — Continental League
5. 世界传奇联赛 — World Legends League

Each tier has 10 teams and an 18-round double round-robin (home and away). At the
end of a season the top clubs are promoted and the bottom clubs relegated.
Standings use a fully deterministic tiebreaker: points → goal difference → goals
for → fewest losses → player id.

### Core loops

- **Matches.** A deterministic seeded engine simulates each match as an event feed
  (attacks, shots, goals, cards, injuries) with speed-up and skip. The same squad
  vs the same opponent on the same round always produces the identical result.
- **Squad.** 128 collectible players across four position groups (32 each of
  GK / DF / MF / FW), each with rating, growth curve, stamina and morale. Training
  raises ratings; it costs coins plus position-specific upgrade materials.
- **Transfer market.** Refreshes each round; buy with coins, sell for coins.
- **Scouting (gacha).** Spend gems to draw players, with published odds and a pity
  counter (guaranteed epic+ by 20 draws, hard legendary pity at 80).
- **Cup.** A mid-season single-elimination cup; the champion earns gems and an
  exclusive kit.
- **Weekly ladder and weekly cup.** Optional extra matches against **deterministic
  local AI teams only** — there are no real players and no online multiplayer.
- **Club management.** Stadium (capacity → ticket income), training base (training
  speed), and fan shop (passive coin income). All three are coin sinks.

### Economy

Dual currency: **coins** (soft, earned from matches and management) and **gems**
(hard, earned in small amounts from achievements, the cup, and season settlement).
Stamina is consumed by matches and regenerates per round; it can be refilled with
gems. The free economy is tuned so a free player feels a stamina wall from about
mid-season onward without the main league path ever hard-blocking, and ends a
season roughly 60–100 gems short of the season pass — the natural purchase moment.
All of this balance lives in `src/data/config.js` and can be retuned without
touching engine code.

Payment points (season pass, scout 10-draw, stamina refill, cosmetic kits and
stadium skins, monthly card) all sit behind a single `PaymentProvider` interface
with a master switch that **defaults OFF**. While OFF, every point transacts in
gems and works as a real button — there are no dead buttons and no "coming soon"
popups. Each point carries a `price_rmb` in the tiers {3, 6, 12, 30} for when the
platform opens paid IAP. Cosmetics are purely visual and give zero stat
advantage. Analytics for key moments (stamina wall, pass gem gap, gacha pity) are
recorded locally only.

## Architecture

The code is split into three layers under `src/`, loaded by `index.html`:

```
src/
  engine/   deterministic, DOM-free game logic
    prng.js      single seeded PRNG (mulberry32), threaded explicitly
    match.js     match simulation + stable result hash
    season.js    fixtures, standings, promotion/relegation, cup, weekly modes
    economy.js   coin/gem flows, stamina, rewards
    payments.js  PaymentProvider (master switch OFF, gem transactions)
    save.js      versioned, self-healing save/load
  data/     all content
    config.js    every tuning number (economy, stamina, gacha, prices)
    players.js   128 players across GK/DF/MF/FW
    leagues.js   5 tiers × 10 teams
  ui/       state-driven rendering, loaded by index.html
    layout.js  audio.js  buttons.js  render.js  app.js  (+ styles.css)
```

**Engine/data separation is strict and is the central design rule.** The engine is
generic, deterministic and DOM-free. All content — leagues, players, season and
every balance number — lives in `src/data`. **Adding a league, a player set, or a
season of content is a data-only change**: edit `src/data/*.js`, no engine edits
required.

Modules use a UMD-ish wrapper: they attach to `window.GT.<name>` in the browser
and are `require()`-able in Node, which is how the headless test harness exercises
the same code the browser runs.

Determinism is a hard, tested requirement: a single seeded PRNG is threaded
explicitly through the sim, there is no `Math.random` / `Date.now` / `new Date` in
the engine or data, and `stableStringify` sorts keys so the match result hash is
stable byte-for-byte.

## Tests

Run the headless Node harness from the repo root:

```sh
node tests/run.js
```

It exits `0` when everything passes and non-zero on any failure. It checks six
suites:

- **Logic** — match/season/economy/payments/save/gacha/transfer/management rules,
  including corrupted-save self-heal and the payment-tier constraints.
- **Determinism** — same seed produces an identical match hash and a byte-for-byte
  identical full season; a different seed differs.
- **Bots** — five playstyles (management-only, gacha-only, random-tapping,
  matches-only, mixed) each complete a full 18-round season.
- **Smoke** — every registered UI button is enumerated and invoked; asserts zero
  dead buttons and zero throws.
- **Adaptation** — the layout fits on eight viewports from 320×568 to 430×932 with
  no critical element off-screen.
- **Economy** — the free-player season-end gem shortfall lands in the 60–100 band.

No npm install is needed; the harness uses only Node builtins and a minimal DOM
shim, so it runs fully offline. See `VERIFICATION.md` for the latest recorded
counts and evidence.
