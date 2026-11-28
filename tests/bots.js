/*
 * bots.js - Five deterministic bot drivers for the FEAT-003 harness.
 *
 * Playstyles:
 *   management-only : upgrades club buildings + trains, plays league rounds.
 *   gacha-only      : spends gems on scouting draws, plays league rounds.
 *   random-tapping  : taps random registered buttons through a headless app
 *                     facade, interleaved with playing league rounds.
 *   matches-only    : a disciplined FREE player - plays matches + sensible
 *                     management, never spends gems on "wants". Used for the
 *                     economy-tuning evidence (end-of-season gem shortfall).
 *   mixed           : a bit of everything (also a free player wrt gem wants).
 *
 * Each bot plays a FULL league season (config.league.rounds rounds) via the
 * engine, deterministically from a seeded PRNG so runs reproduce byte-for-byte.
 * A bot returns a summary { style, rounds, finalGems, finalCoins, promotion,
 * cupChampion, shortfall, crashed, hash } used by the harness.
 *
 * Node builtins only.
 */
'use strict';

var prng = require('../src/engine/prng.js');
var match = require('../src/engine/match.js');
var season = require('../src/engine/season.js');
var economy = require('../src/engine/economy.js');
var payments = require('../src/engine/payments.js');
var save = require('../src/engine/save.js');
var config = require('../src/data/config.js');
var leagues = require('../src/data/leagues.js');

// Build a fresh free-player state with an in-memory backend.
function freshState(seed) {
  var backend = save.memoryBackend();
  var loaded = save.load(backend, { clubName: '测试俱乐部', seed: seed });
  var s = loaded.state;
  s.seed = seed;
  return { state: s, backend: backend };
}

function playerClub(state) {
  return { id: state.club.id, name: state.club.name, players: state.club.players };
}

// Play one league round for the player's club and settle the free economy:
// stamina consume, match reward (coins + gem drip), round income, stamina regen.
// Returns the (possibly advanced) live season. Mutates `ctx`.
function playLeagueRound(ctx) {
  var season_ = ctx.season;
  if (!season_ || season_.finished) { return false; }
  var club = playerClub(ctx.state);
  var roundIndex = season_.currentRound;

  // Consume stamina for the league match.
  var st = economy.consumeStamina(ctx.state, 'league');
  if (st.ok) {
    ctx.state = st.state;
    if (st.staminaWallHit) { ctx.staminaWalls++; }
  }

  // Advance the whole round in the live season (AI + player).
  season.playRound(season_, club);
  var roundData = season_.results[season_.results.length - 1];
  var myResult = season.playerResultInRound(roundData, ctx.state.club.id);
  if (myResult) {
    var mine = myResult.home.id === ctx.state.club.id;
    var outcome;
    if (myResult.outcome === 'draw') { outcome = 'draw'; }
    else if ((mine && myResult.outcome === 'home') || (!mine && myResult.outcome === 'away')) { outcome = 'win'; }
    else { outcome = 'loss'; }
    var scored = mine ? myResult.score.home : myResult.score.away;
    var rew = economy.grantMatchReward(ctx.state, outcome, scored);
    if (rew.ok) { ctx.state = rew.state; }
    ctx.matchHashes.push(myResult.hash);
  }

  // Round passive income + monthly card drip + stamina regen.
  var inc = economy.grantRoundIncome(ctx.state); if (inc.ok) { ctx.state = inc.state; }
  var rg = economy.regenStamina(ctx.state, 1); if (rg.ok) { ctx.state = rg.state; }
  ctx.state.currentRound = season_.currentRound;

  // Mid-season cup trigger (mirrors app.js).
  if (!season_.cup && season_.currentRound === config.league.cupStartRound) {
    season.runCup(season_, club);
  }
  return true;
}

// Season settlement: season gems by final rank, promotion bonus, cup champion.
// Mirrors app.handleSeasonEnd economy effects (no DOM/navigation).
function settleSeason(ctx) {
  var season_ = ctx.season;
  var club = playerClub(ctx.state);
  if (!season_.cup) { season.runCup(season_, club); }
  var promo = season.resolvePromotion(season_, ctx.state.club.id);
  var rank = promo.finalRank;
  var gems = 0;
  var settle = config.rewards.seasonSettlementGems;
  if (rank >= 0 && rank < settle.length) { gems += settle[rank]; }
  var promoted = promo.movement === 'promoted';
  if (promoted) {
    gems += config.rewards.promotionGems;
    var pc = economy.addCoins(ctx.state, config.rewards.promotionCoins);
    if (pc.ok) { ctx.state = pc.state; }
  }
  var cupChampion = !!(season_.cup && season_.cup.championId === ctx.state.club.id);
  if (cupChampion) { gems += season_.cup.rewardGems; }
  if (gems > 0) {
    var gg = economy.addGems(ctx.state, gems); if (gg.ok) { ctx.state = gg.state; }
  }
  return { rank: rank, movement: promo.movement, gems: gems, promoted: promoted, cupChampion: cupChampion };
}

function startSeason(ctx) {
  var club = playerClub(ctx.state);
  ctx.season = season.createSeason(ctx.state.tierIndex, ctx.state.seed, club);
}

// ---- Individual playstyle hooks (called once per round, before the match) ----

function manageHook(ctx) {
  // Upgrade the cheapest affordable building, then try to train a player.
  tryUpgradeBuildings(ctx);
  tryTrain(ctx);
}

function tryUpgradeBuildings(ctx) {
  var order = ['upgradeFanShop', 'upgradeStadium', 'upgradeTrainingBase'];
  for (var i = 0; i < order.length; i++) {
    var res = economy[order[i]](ctx.state);
    if (res.ok) { ctx.state = res.state; ctx.actions++; }
  }
}

function tryTrain(ctx) {
  var players = ctx.state.club.players;
  if (!players.length) { return; }
  // Train the first player we can afford/have materials for; if none, grant a
  // gem speed-up only for gem-spending bots (handled by caller flags).
  for (var i = 0; i < players.length; i++) {
    var res = economy.trainPlayer(ctx.state, players[i].id);
    if (res.ok) { ctx.state = res.state; ctx.actions++; return; }
  }
}

function gachaHook(ctx) {
  // Spend gems on single draws while affordable (a gem sink; "wants").
  var guard = 0;
  while (ctx.state.wallet.gems >= config.gacha.singleCostGems && guard < 3) {
    var seed = String(ctx.state.seed) + '|botgacha|' + (ctx.state.gacha ? ctx.state.gacha.totalDraws : 0);
    var res = economy.gachaDraw(ctx.state, seed, ctx.state.gacha ? ctx.state.gacha.totalDraws : 0);
    if (!res.ok) { break; }
    ctx.state = res.state; ctx.actions++; ctx.draws++;
    guard++;
  }
}

// ---- Public bot runner ----
// style: one of the five names. seed: deterministic seed string.
function runBot(style, seed) {
  var crashed = null;
  var summary = null;
  try {
    var init = freshState(seed || ('bot-' + style));
    var ctx = {
      state: init.state,
      backend: init.backend,
      season: null,
      actions: 0,
      draws: 0,
      staminaWalls: 0,
      matchHashes: []
    };
    startSeason(ctx);

    var rounds = config.league.rounds;
    for (var r = 0; r < rounds; r++) {
      // Per-style pre-match behavior.
      if (style === 'management-only') { manageHook(ctx); }
      else if (style === 'gacha-only') { gachaHook(ctx); }
      else if (style === 'mixed') {
        if (r % 2 === 0) { manageHook(ctx); }
        else { /* free player: no gem wants on odd rounds */ tryTrain(ctx); }
      }
      // matches-only: disciplined free player, no gem spending, light management.
      else if (style === 'matches-only') {
        // Only coin-based management (buildings), never gem "wants".
        tryUpgradeBuildings(ctx);
      }
      else if (style === 'random-tapping') {
        randomTap(ctx);
      }

      // Everyone plays the league round.
      playLeagueRound(ctx);
    }

    var settle = settleSeason(ctx);

    // Economy evidence: how far from the season pass is a free player?
    var shortfall = economy.seasonPassGap(ctx.state);

    summary = {
      style: style,
      rounds: ctx.season.currentRound,
      finished: ctx.season.finished,
      finalGems: ctx.state.wallet.gems,
      finalCoins: ctx.state.wallet.coins,
      actions: ctx.actions,
      draws: ctx.draws,
      staminaWalls: ctx.staminaWalls,
      promotion: settle.movement,
      finalRank: settle.rank,
      cupChampion: settle.cupChampion,
      settlementGems: settle.gems,
      shortfall: shortfall,
      seasonPassPrice: config.seasonPass.priceGems,
      // Hash of the player's league match results + final wallet for determinism.
      hash: match.hashResult({
        matches: ctx.matchHashes,
        gems: ctx.state.wallet.gems,
        coins: ctx.state.wallet.coins,
        rank: settle.rank
      }),
      crashed: false
    };
  } catch (e) {
    crashed = e;
    summary = { style: style, crashed: true, error: e && e.message ? e.message : String(e),
      stack: e && e.stack };
  }
  return summary;
}

// Headless app facade so the random-tapping bot drives the SAME button handlers
// the UI uses. Mutations flow through app.commit / engine functions.
function makeHeadlessApp(ctx) {
  var buttons = require('../src/ui/buttons.js');
  var app = {
    engine: { match: match, season: season, economy: economy, payments: payments, save: save, prng: prng },
    data: { config: config, players: require('../src/data/players.js'), leagues: leagues },
    buttons: buttons,
    selection: { playerId: null, listingIndex: 0 },
    _gacha: [],
    getState: function () { return ctx.state; },
    setState: function (s) { ctx.state = s; },
    navigate: function () {},
    refresh: function () {},
    openDialog: function () {},
    closeDialog: function () {},
    toast: function () {},
    sfx: function () {},
    toggleMusic: function () {},
    toggleSfx: function () {},
    saveGame: function () {},
    resetGame: function () {},
    promptRename: function () { return ctx.state.club.name + '·改'; },
    commit: function (res) {
      if (res && res.ok && res.state) { ctx.state = res.state; ctx.actions++; }
      return res;
    },
    showGachaResults: function (pulls, newState) {
      if (newState) { ctx.state = newState; }
      ctx.actions++;
    },
    // Match / season flows the buttons call: keep them headless + safe.
    startNextLeagueMatch: function () { playLeagueRound(ctx); },
    simulateLeagueRound: function () { playLeagueRound(ctx); },
    finishMatch: function () {},
    runCup: function () {
      if (ctx.season && !ctx.season.cup) { season.runCup(ctx.season, playerClub(ctx.state)); }
    },
    playWeeklyLadder: function () {
      var st = economy.consumeStamina(ctx.state, 'weekly'); if (st.ok) { ctx.state = st.state; }
      season.weeklyLadder(playerClub(ctx.state), ctx.state.seed, ctx.state.week || 0);
    },
    playWeeklyCup: function () {
      var st = economy.consumeStamina(ctx.state, 'cup'); if (st.ok) { ctx.state = st.state; }
      season.weeklyCup(playerClub(ctx.state), ctx.state.seed, ctx.state.week || 0);
    },
    matchViewer: {
      play: function () {}, pause: function () {}, cycleSpeed: function () {},
      skip: function () {}
    }
  };
  app.invoke = function (id) {
    var def = buttons.get(id);
    if (!def) { return { ok: false }; }
    var enabled = true;
    try { enabled = def.enabled ? def.enabled(ctx.state) : true; } catch (e) { enabled = true; }
    if (!enabled) { return { ok: false, reason: 'disabled' }; }
    return def.handler(ctx.state, app);
  };
  return app;
}

function randomTap(ctx) {
  var buttons = require('../src/ui/buttons.js');
  if (!ctx._app) { ctx._app = makeHeadlessApp(ctx); }
  var ids = buttons.ids();
  var rng = prng.create(String(ctx.state.seed) + '|tap|' + ctx.state.currentRound);
  var taps = 6;
  for (var i = 0; i < taps; i++) {
    var id = ids[rng.nextInt(0, ids.length - 1)];
    // The match-flow buttons advance the season; cap so we don't overrun.
    ctx._app.invoke(id);
    ctx.actions++;
    if (ctx.season && ctx.season.finished) { break; }
  }
}

module.exports = {
  STYLES: ['management-only', 'gacha-only', 'random-tapping', 'matches-only', 'mixed'],
  runBot: runBot,
  freshState: freshState,
  playLeagueRound: playLeagueRound,
  settleSeason: settleSeason,
  startSeason: startSeason
};
