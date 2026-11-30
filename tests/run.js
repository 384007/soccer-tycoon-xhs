#!/usr/bin/env node
/*
 * run.js - Headless self-test / verification harness for 绿茵大亨.
 *
 * Node builtins ONLY (no npm). Imports the FEAT-001 engine/data and the
 * FEAT-002 UI logic (button registry, layout, renderer) and runs five suites:
 *
 *   (a) LOGIC       economy / season / transfer / gacha / save invariants
 *   (b) DETERMINISM same seed twice -> byte-identical hash (match + full bot
 *                   season); a different seed must differ
 *   (c) BOTS        5 playstyles each complete a full season, no crash
 *   (d) SMOKE       load UI via domshim, invoke EVERY button handler, assert
 *                   none throw and none are dead
 *   (e) ADAPTATION  computeLayout on all 8 probe viewports, assert fits + no
 *                   critical element off-screen + home needs no scroll
 *
 * Plus economy-tuning evidence: a free-player season-end gem shortfall vs the
 * season pass, asserted within 60-100 gems.
 *
 * Exit code 0 only if every suite passes; non-zero otherwise.
 */
'use strict';

var path = require('path');

// ---- engine / data / ui modules ----
var prng = require('../src/engine/prng.js');
var match = require('../src/engine/match.js');
var season = require('../src/engine/season.js');
var economy = require('../src/engine/economy.js');
var payments = require('../src/engine/payments.js');
var save = require('../src/engine/save.js');
var config = require('../src/data/config.js');
var players = require('../src/data/players.js');
var leagues = require('../src/data/leagues.js');
var layout = require('../src/ui/layout.js');
var buttons = require('../src/ui/buttons.js');

var domshim = require('./domshim.js');
var bots = require('./bots.js');

// ---- tiny assertion framework (no deps) ----
function Suite(name) {
  this.name = name;
  this.passed = 0;
  this.failed = 0;
  this.failures = [];
}
Suite.prototype.ok = function (cond, label) {
  if (cond) { this.passed++; }
  else { this.failed++; this.failures.push(label); }
};
Suite.prototype.eq = function (a, b, label) {
  this.ok(a === b, label + ' (expected ' + fmt(b) + ', got ' + fmt(a) + ')');
};
Suite.prototype.total = function () { return this.passed + this.failed; };
function fmt(v) {
  if (typeof v === 'string') { return JSON.stringify(v); }
  if (typeof v === 'object') { try { return JSON.stringify(v); } catch (e) { return String(v); } }
  return String(v);
}

function freshStateForTests(seed) {
  var backend = save.memoryBackend();
  var loaded = save.load(backend, { clubName: 'T', seed: seed || 'test' });
  var s = loaded.state;
  s.seed = seed || 'test';
  return s;
}

// =========================================================================
// (a) LOGIC
// =========================================================================
function suiteLogic() {
  var S = new Suite('Logic');

  // --- Currency math ---
  var s0 = freshStateForTests('logic');
  var startCoins = s0.wallet.coins;
  var r = economy.addCoins(s0, 500);
  S.eq(r.state.wallet.coins, startCoins + 500, 'addCoins increments');
  S.eq(s0.wallet.coins, startCoins, 'addCoins is pure (input untouched)');
  r = economy.spendCoins(s0, 1000000);
  S.eq(r.ok, false, 'spendCoins fails when insufficient');
  r = economy.spendCoins(s0, 100);
  S.eq(r.state.wallet.coins, startCoins - 100, 'spendCoins deducts');
  var g = economy.spendGems(s0, s0.wallet.gems + 1);
  S.eq(g.ok, false, 'spendGems fails when insufficient');

  // --- Stamina consume / regen / refill ---
  var s1 = freshStateForTests('stam');
  s1.wallet.stamina = 100;
  var c = economy.consumeStamina(s1, 'league');
  S.eq(c.state.wallet.stamina, 100 - config.stamina.leagueMatchCost, 'league stamina cost');
  var cCup = economy.consumeStamina(s1, 'cup');
  S.eq(cCup.state.wallet.stamina, 100 - config.stamina.cupMatchCost, 'cup stamina cost');
  var low = economy.cloneState(s1); low.wallet.stamina = 5;
  var c2 = economy.consumeStamina(low, 'league');
  S.ok(c2.state.wallet.stamina >= 0, 'stamina never goes negative');
  var rg = economy.regenStamina(c.state, 1);
  S.eq(rg.state.wallet.stamina, Math.min(config.stamina.max,
    c.state.wallet.stamina + config.stamina.regenPerRound), 'regen adds per round');
  var refillLow = economy.cloneState(s1); refillLow.wallet.stamina = 10; refillLow.wallet.gems = 100;
  var rf = economy.refillStamina(refillLow);
  S.eq(rf.ok, true, 'refillStamina succeeds with gems');
  S.eq(rf.state.wallet.stamina, config.stamina.max, 'refill fills to max');
  S.eq(rf.state.wallet.gems, 100 - config.stamina.fullRefillGems, 'refill costs gems');
  var noGems = economy.cloneState(s1); noGems.wallet.gems = 0;
  S.eq(economy.refillStamina(noGems).ok, false, 'refill fails without gems');

  // --- Training: cost + materials ---
  var s2 = freshStateForTests('train');
  var p0 = s2.club.players[0];
  // No materials yet -> should fail on materials.
  var t0 = economy.trainPlayer(s2, p0.id);
  S.eq(t0.ok, false, 'train fails without materials');
  S.eq(t0.reason, 'insufficient_materials', 'train reports material shortage');
  // Grant materials + coins and retry.
  s2.materials[p0.material] = 99;
  s2.wallet.coins = 999999;
  var beforeRating = s2.club.players[0].rating;
  var t1 = economy.trainPlayer(s2, p0.id);
  S.eq(t1.ok, true, 'train succeeds with coins+materials');
  S.eq(t1.state.club.players[0].level, p0.level + 1, 'train increments level');
  S.ok(t1.state.club.players[0].rating >= beforeRating, 'train raises/holds rating');
  var matNeed = config.training.materialPerLevel[p0.position];
  S.eq(t1.state.materials[p0.material], 99 - matNeed, 'train consumes position materials');
  S.ok(s2.materials[p0.material] === 99, 'train is pure (materials untouched on input)');

  // --- Transfer buy / sell ---
  var s3 = freshStateForTests('mkt');
  s3 = economy.refreshTransferMarket(s3, s3.seed, 0).state;
  S.ok(s3.market.listings.length > 0, 'market refresh produces listings');
  S.eq(s3.market.listings.length, config.transfer.listingsPerRound, 'market listing count matches config');
  s3.wallet.coins = 9999999;
  var squadBefore = s3.club.players.length;
  var listingPlayer = s3.market.listings[0].player;
  var buy = economy.buyPlayer(s3, 0);
  S.eq(buy.ok, true, 'buyPlayer succeeds with coins + slot');
  S.eq(buy.state.club.players.length, squadBefore + 1, 'buyPlayer adds to squad');
  var sell = economy.sellPlayer(buy.state, listingPlayer.id);
  S.eq(sell.ok, true, 'sellPlayer succeeds');
  S.eq(sell.state.club.players.length, squadBefore, 'sellPlayer removes from squad');
  S.ok(sell.state.wallet.coins > buy.state.wallet.coins, 'sellPlayer returns coins');
  var poor = economy.refreshTransferMarket(freshStateForTests('mkt2'), 'mkt2', 0).state;
  poor.wallet.coins = 0;
  S.eq(economy.buyPlayer(poor, 0).ok, false, 'buyPlayer fails without coins');

  // --- Gacha: odds sum + pity ---
  var oddsSum = 0;
  for (var i = 0; i < config.gacha.odds.length; i++) { oddsSum += config.gacha.odds[i].weight; }
  S.ok(Math.abs(oddsSum - 1.0) < 1e-9, 'gacha odds sum to 1.0');
  var sg = freshStateForTests('gacha');
  sg.wallet.gems = 100000;
  // Draw up to the epic pity threshold; must have produced an epic+ by then.
  var sawEpicPlus = false;
  var st = sg;
  for (var d = 0; d < config.gacha.pityThreshold; d++) {
    var dr = economy.gachaDraw(st, 'pity-seed', st.gacha.totalDraws);
    st = dr.state;
    if (dr.rarity === 'epic' || dr.rarity === 'legendary') { sawEpicPlus = true; }
  }
  S.ok(sawEpicPlus, 'epic+ guaranteed within pity threshold');
  // Hard legendary pity: force the counter near the threshold and draw once.
  var sl = freshStateForTests('legend');
  sl.wallet.gems = 100000;
  sl.gacha.legendaryPity = config.gacha.legendaryPityThreshold - 1;
  var dl = economy.gachaDraw(sl, 'legend-seed', 0);
  S.eq(dl.rarity, 'legendary', 'hard legendary pity guarantees legendary');
  S.eq(dl.state.gacha.legendaryPity, 0, 'legendary pity resets after hit');
  var cheap = economy.cloneState(sg); cheap.wallet.gems = 0;
  S.eq(economy.gachaDraw(cheap, 's', 0).ok, false, 'gacha fails without gems');

  // --- Season: 18-round schedule, standings, promo/releg, cup ---
  var fx = season.generateFixtures(['a','b','c','d','e','f','g','h','i','j']);
  S.eq(fx.length, config.league.rounds, 'fixtures = 18 rounds for 10 teams');
  var totalMatches = 0;
  for (var fi = 0; fi < fx.length; fi++) { totalMatches += fx[fi].length; }
  S.eq(totalMatches, 90, 'double round-robin = 90 matches');
  S.eq(fx[0].length, 5, '5 matches per round for 10 teams');

  // Standings tiebreaker: equal points, gd decides; then gf; then losses; then id.
  var table = {
    t1: { id: 't1', name: 'T1', played: 2, won: 1, drawn: 1, lost: 0, gf: 5, ga: 3, gd: 2, points: 4 },
    t2: { id: 't2', name: 'T2', played: 2, won: 1, drawn: 1, lost: 0, gf: 4, ga: 2, gd: 2, points: 4 },
    t3: { id: 't3', name: 'T3', played: 2, won: 0, drawn: 1, lost: 1, gf: 1, ga: 4, gd: -3, points: 1 }
  };
  var sorted = season.sortedStandings(table);
  S.eq(sorted[0].points >= sorted[1].points, true, 'standings sorted by points');
  // t1 and t2 both gd=2,points=4; gf 5>4 so t1 first.
  S.eq(sorted[0].id, 't1', 'tiebreak: higher goals-for ranks first');
  S.eq(sorted[2].id, 't3', 'lowest points ranks last');
  // Determinism of the sort: same input -> same order.
  var sorted2 = season.sortedStandings(table);
  S.eq(sorted.map(function(x){return x.id;}).join(','),
       sorted2.map(function(x){return x.id;}).join(','), 'standings sort is deterministic');

  // applyResultToTable points logic.
  var tbl2 = season.buildTable([{ id: 'h', name: 'H' }, { id: 'a', name: 'A' }]);
  season.applyResultToTable(tbl2, { home: { id: 'h' }, away: { id: 'a' }, score: { home: 2, away: 0 }, outcome: 'home' });
  S.eq(tbl2.h.points, 3, 'home win = 3 points');
  S.eq(tbl2.a.points, 0, 'away loss = 0 points');
  S.eq(tbl2.h.gd, 2, 'goal difference tracked');

  // Full headless season via advanceSeason: promotion resolves, cup has champ.
  var club = save.buildStarterClub('Promo FC');
  var adv = season.advanceSeason(0, 'adv-seed', club);
  S.eq(adv.season.finished, true, 'advanceSeason finishes the season');
  S.eq(adv.season.currentRound, config.league.rounds, 'all 18 rounds played');
  S.ok(['promoted','relegated','stayed'].indexOf(adv.promotion.movement) >= 0, 'promotion movement resolved');
  // Tier 0 cannot relegate.
  S.ok(adv.promotion.movement !== 'relegated', 'tier 0 never relegates');
  S.ok(adv.cup && adv.cup.championId, 'cup produces a champion');
  S.eq(adv.finalStandings.length, config.league.teamsPerTier, 'final standings has all teams');

  // --- Save self-heal: corrupt / partial / old / missing -> valid, no throw ---
  var cases = [
    ['corrupt', '{not valid json at all'],
    ['partial', JSON.stringify({ version: config.version, wallet: { coins: 5 } })],
    ['old', JSON.stringify({ version: -999, wallet: { coins: 10, gems: 2, stamina: 50 }, club: { players: [{id:'x'}] } })],
    ['missing-wallet', JSON.stringify({ version: config.version, club: { players: [] } })],
    ['null', 'null'],
    ['empty', '']
  ];
  for (var ci = 0; ci < cases.length; ci++) {
    var label = cases[ci][0];
    var out;
    var threw = false;
    try { out = save.loadFromString(cases[ci][1]); } catch (e) { threw = true; }
    S.eq(threw, false, 'save self-heal does not throw: ' + label);
    S.ok(out && save.isValid(out.state), 'save self-heal returns valid state: ' + label);
  }
  // A good save round-trips as 'loaded'.
  var good = save.defaultState({ seed: 'rt' });
  var rt = save.loadFromString(JSON.stringify(good));
  S.eq(rt.source, 'loaded', 'valid save loads as-is');
  // Backend injection + save/load round trip.
  var backend = save.memoryBackend();
  save.save(good, backend);
  var reloaded = save.load(backend);
  S.eq(reloaded.source, 'loaded', 'injected backend round-trips');

  // --- Payments: master switch OFF -> gems, price tiers 3/6/12/30 ---
  S.eq(payments.isEnabled(), false, 'payments master switch defaults OFF');
  var validTiers = config.payments.priceTiers.slice().sort(function(a,b){return a-b;}).join(',');
  S.eq(validTiers, '3,6,12,30', 'price tiers are exactly 3/6/12/30');
  for (var pi = 0; pi < config.payments.points.length; pi++) {
    var pt = config.payments.points[pi];
    S.ok(payments.isValidPriceTier(pt.priceRmb), 'payment point ' + pt.id + ' uses a valid price tier');
  }
  // OFF -> a purchase transacts in gems (mode 'gems') and succeeds when affordable.
  var sp = freshStateForTests('pay'); sp.wallet.gems = 100000;
  var pass = payments.purchase(sp, 'season_pass');
  S.eq(pass.ok, true, 'season pass purchasable with gems while OFF');
  S.eq(pass.mode, 'gems', 'purchase mode is gems while switch OFF');
  S.eq(pass.state.seasonPass.owned, true, 'season pass ownership set');
  var ten = payments.purchase(freshSetGems('pay10', 100000), 'scout_10draw', { seed: 'x' });
  S.eq(ten.ok, true, 'scout 10-draw purchasable with gems');
  S.ok(ten.detail && ten.detail.pulls && ten.detail.pulls.length === 10, '10-draw yields 10 pulls');
  var unknown = payments.purchase(sp, 'does_not_exist');
  S.eq(unknown.ok, false, 'unknown payment point rejected');
  // Analytics record is pure and appends an event.
  var rec = payments.record(freshStateForTests('an'), payments.EVENT_TYPES.PASS_GEM_GAP, { gap: 80 }, 0);
  S.eq(rec.ok, true, 'analytics record ok');
  S.eq(rec.state.analytics.events.length, 1, 'analytics event appended');

  // --- Version: human-facing string + numeric save-schema version ---
  S.eq(config.versionName, '1.1.0', 'config.versionName is the human-facing 1.1.0');
  S.eq(typeof config.version, 'number', 'config.version stays numeric (save-schema version)');
  S.eq(config.saveKey, 'greenfield_tycoon_save_v1', 'saveKey unchanged (old saves not orphaned)');

  // --- Database integrity: expanded 128-player roster (V1.1.0) ---
  var roster = players.roster;
  S.eq(roster.length, 128, 'roster has 128 players');
  S.eq(players.byPosition('GK').length, 32, 'roster has 32 GK');
  S.eq(players.byPosition('DF').length, 32, 'roster has 32 DF');
  S.eq(players.byPosition('MF').length, 32, 'roster has 32 MF');
  S.eq(players.byPosition('FW').length, 32, 'roster has 32 FW');
  var validPositions = ['GK', 'DF', 'MF', 'FW'];
  var validRarities = ['common', 'rare', 'epic', 'legendary'];
  var seenIds = {};
  var allPositionsValid = true;
  var allRaritiesValid = true;
  var allRatingsValid = true;
  var allIdsUnique = true;
  for (var ri = 0; ri < roster.length; ri++) {
    var rp = roster[ri];
    if (validPositions.indexOf(rp.position) < 0) { allPositionsValid = false; }
    if (validRarities.indexOf(rp.rarity) < 0) { allRaritiesValid = false; }
    if (typeof rp.baseRating !== 'number' || rp.baseRating !== Math.floor(rp.baseRating) ||
        rp.baseRating < 40 || rp.baseRating > 99) { allRatingsValid = false; }
    if (seenIds[rp.id]) { allIdsUnique = false; }
    seenIds[rp.id] = true;
  }
  S.eq(allPositionsValid, true, 'every roster entry has a valid position (GK/DF/MF/FW)');
  S.eq(allRaritiesValid, true, 'every roster entry has a valid rarity (common/rare/epic/legendary)');
  S.eq(allRatingsValid, true, 'every baseRating is an integer within 40-99');
  S.eq(allIdsUnique, true, 'all 128 roster ids are unique');
  S.eq(Object.keys(seenIds).length, 128, 'roster exposes 128 distinct ids');

  // --- Old-format (V1.0.0) save loads without errors ---
  // A V1.0.0 save stored version:1 with a full valid wallet + club. Because the
  // numeric save-schema version bumped, it mismatches SAVE_VERSION and must be
  // repaired (or loaded) into a valid state without throwing.
  var oldSaveStr = JSON.stringify({
    version: 1,
    seed: 'legacy-v100',
    club: { id: 'player_club', name: '老存档俱乐部', players: [
      { id: 'gk_01' }, { id: 'df_01' }, { id: 'df_02' }, { id: 'mf_01' }, { id: 'fw_01' }
    ] },
    wallet: { coins: 4200, gems: 150, stamina: 80, transferSlots: 3 }
  });
  var oldThrew = false;
  var oldOut = null;
  try { oldOut = save.loadFromString(oldSaveStr); } catch (e) { oldThrew = true; }
  S.eq(oldThrew, false, 'V1.0.0 old-format save loads without throwing');
  S.ok(oldOut && save.isValid(oldOut.state), 'V1.0.0 old-format save yields a valid state');
  S.ok(oldOut && (oldOut.source === 'repaired' || oldOut.source === 'loaded'),
    'V1.0.0 old-format save is repaired or loaded (not discarded as fresh)');

  return S;
}

function freshSetGems(seed, gems) {
  var s = freshStateForTests(seed); s.wallet.gems = gems; return s;
}

// =========================================================================
// (b) DETERMINISM
// =========================================================================
function suiteDeterminism() {
  var S = new Suite('Determinism');

  // Individual match: same inputs -> identical hash, byte for byte.
  var home = bots.freshState('det-home').state;
  var away = save.buildStarterClub('Away');
  var hClub = { id: home.club.id, name: home.club.name, players: home.club.players };
  var m1 = match.simulate(hClub, { id: away.id, name: away.name, players: away.players }, 'seedA', { competition: 'league', round: 3 });
  var m2 = match.simulate(hClub, { id: away.id, name: away.name, players: away.players }, 'seedA', { competition: 'league', round: 3 });
  S.eq(m1.hash, m2.hash, 'same seed -> identical match hash');
  S.eq(JSON.stringify(m1.events), JSON.stringify(m2.events), 'same seed -> identical event feed');
  S.eq(m1.score.home + '-' + m1.score.away, m2.score.home + '-' + m2.score.away, 'same seed -> identical score');

  // Different seed -> different result (overwhelmingly likely; assert hash differs).
  var m3 = match.simulate(hClub, { id: away.id, name: away.name, players: away.players }, 'seedB', { competition: 'league', round: 3 });
  S.ok(m1.hash !== m3.hash, 'different seed -> different match hash');

  // Full bot season: run the SAME bot+seed twice, hashes must match byte-for-byte.
  var a = bots.runBot('matches-only', 'determinism-season');
  var b = bots.runBot('matches-only', 'determinism-season');
  S.eq(a.crashed, false, 'determinism bot run A does not crash');
  S.eq(b.crashed, false, 'determinism bot run B does not crash');
  S.eq(a.hash, b.hash, 'same seed -> identical full-season hash');
  S.eq(a.finalGems, b.finalGems, 'same seed -> identical final gems');
  S.eq(a.finalCoins, b.finalCoins, 'same seed -> identical final coins');
  S.eq(a.finalRank, b.finalRank, 'same seed -> identical final rank');

  // Different seed -> season hash differs.
  var c = bots.runBot('matches-only', 'determinism-season-OTHER');
  S.ok(a.hash !== c.hash, 'different seed -> different full-season hash');

  // Stable stringify ignores key insertion order.
  var h1 = match.hashResult({ a: 1, b: 2, c: 3 });
  var h2 = match.hashResult({ c: 3, b: 2, a: 1 });
  S.eq(h1, h2, 'hashResult is key-order independent');

  return S;
}

// =========================================================================
// (c) BOTS
// =========================================================================
function suiteBots() {
  var S = new Suite('Bots');
  var results = {};
  for (var i = 0; i < bots.STYLES.length; i++) {
    var style = bots.STYLES[i];
    var r = bots.runBot(style, 'botseason-' + style);
    results[style] = r;
    S.eq(!!r.crashed, false, style + ' completes without crash' + (r.crashed ? (': ' + r.error) : ''));
    if (!r.crashed) {
      S.ok(r.finished === true, style + ' finishes the full season');
      S.ok(r.rounds >= config.league.rounds, style + ' played all 18 rounds');
      S.ok(r.finalCoins >= 0 && r.finalGems >= 0, style + ' sane end wallet (no negatives)');
      S.ok(typeof r.hash === 'string' && r.hash.length > 0, style + ' produced a season hash');
    }
  }
  S._botResults = results;
  return S;
}

// =========================================================================
// (d) SMOKE
// =========================================================================
function suiteSmoke() {
  var S = new Suite('Smoke');
  var handle = domshim.install(globalThis, { width: 390, height: 844 });
  try {
    // Clear require cache for UI modules so they pick up the installed globals
    // (they capture `document`/`window` lazily, but re-require to be safe).
    var app = requireFreshApp();
    var mount = handle.document.createElement('div');

    var instance = app.createApp({ backend: save.memoryBackend(), mount: mount, win: handle.window });
    S.ok(!!instance, 'app instance created with DOM shim');

    // Initial render must not throw and must build a non-empty tree.
    var rendered = false;
    try { instance.refresh(); rendered = true; } catch (e) { S.failures.push('initial render threw: ' + e.message); }
    S.ok(rendered, 'initial home render does not throw');
    S.ok(mount.childNodes.length > 0, 'home render produces DOM nodes');

    // Enumerate EVERY button and invoke its handler against the live app.
    var all = buttons.all();
    S.ok(all.length > 0, 'button registry is non-empty');
    var deadButtons = [];
    var threwButtons = [];
    var invoked = 0;

    // Visit every screen first so screen-specific buttons render, then invoke.
    var screens = buttons.SCREENS;
    for (var si = 0; si < screens.length; si++) {
      try { instance.navigate(screens[si]); } catch (e) { /* captured below per button */ }
    }

    for (var i = 0; i < all.length; i++) {
      var def = all[i];
      // Dead-button check: a real handler must exist.
      if (typeof def.handler !== 'function') { deadButtons.push(def.id); continue; }
      // enabled() must be callable without throwing.
      try { if (def.enabled) { def.enabled(instance.getState()); } }
      catch (e) { threwButtons.push(def.id + ' (enabled: ' + e.message + ')'); }
      // Navigate to the button's home screen when it is screen-specific so the
      // handler runs in a realistic context, then invoke it.
      try {
        if (def.screen && def.screen !== '*') { instance.navigate(def.screen); }
        instance.invoke(def.id);
        invoked++;
      } catch (e) {
        threwButtons.push(def.id + ': ' + e.message);
      }
    }

    S.eq(deadButtons.length, 0, 'no dead buttons (all have handlers): ' + deadButtons.join(','));
    S.eq(threwButtons.length, 0, 'no button handler throws: ' + threwButtons.join(' | '));
    S.eq(invoked, all.length, 'every button handler was invoked');
    S._buttonCount = all.length;

    // Dispatch a real pointer event through the shim on a rendered button to
    // prove the pointer/touch binding path works end to end.
    instance.navigate('home');
    instance.refresh();
    var domButtons = mount.querySelectorAll('[data-id]');
    S.ok(domButtons.length > 0, 'rendered home exposes tappable [data-id] nodes');
    var tapThrew = false;
    try { handle.fireEvent(domButtons[0], 'pointerup', { cancelable: true }); }
    catch (e) { tapThrew = true; }
    S.eq(tapThrew, false, 'dispatching a pointer event does not throw');
  } finally {
    handle.uninstall();
  }
  return S;
}

// Re-require app.js fresh so its module-scope dep resolution runs after the
// shim is installed (app.js resolves deps via require() in Node, so globals
// are not strictly needed, but this keeps the smoke test self-contained).
function requireFreshApp() {
  var appPath = path.resolve(__dirname, '../src/ui/app.js');
  delete require.cache[require.resolve(appPath)];
  return require(appPath);
}

// =========================================================================
// (e) ADAPTATION
// =========================================================================
function suiteAdaptation() {
  var S = new Suite('Adaptation');
  var vps = layout.PROBE_VIEWPORTS;
  S.eq(vps.length, 8, 'probe has 8 viewports');
  var expected = [[320,568],[360,640],[375,667],[390,844],[393,852],[412,915],[414,896],[430,932]];
  for (var i = 0; i < vps.length; i++) {
    var vp = vps[i];
    S.eq(vp.w + 'x' + vp.h, expected[i][0] + 'x' + expected[i][1], 'probe viewport ' + i + ' matches spec');
    var lay = layout.computeLayout(vp.w, vp.h);
    var tag = vp.w + 'x' + vp.h;
    // Home fits one viewport, no scroll.
    S.ok(lay.fits === true, tag + ': layout reports fits=true');
    S.ok(lay.bottomEdge <= vp.h, tag + ': bottom edge within viewport (no scroll)');
    // Every critical region on-screen (x>=0, y>=0, right<=w, bottom<=h).
    var regs = lay.regions;
    ['status', 'hero', 'nav', 'action'].forEach(function (name) {
      var r = regs[name];
      S.ok(r.x >= 0 && r.y >= 0, tag + ': ' + name + ' not off top/left');
      S.ok(r.x + r.w <= vp.w + 0.5, tag + ': ' + name + ' not off right');
      S.ok(r.y + r.h <= vp.h + 0.5, tag + ': ' + name + ' not off bottom');
      S.ok(r.w > 0 && r.h > 0, tag + ': ' + name + ' has positive size');
    });
    // Hero band stays visible (non-trivial height).
    S.ok(regs.hero.h >= 60, tag + ': hero band keeps a usable height');
    // All 9 nav tiles on-screen.
    S.eq(lay.nav.tiles.length, 9, tag + ': 9 nav tiles');
    for (var t = 0; t < lay.nav.tiles.length; t++) {
      var tile = lay.nav.tiles[t];
      S.ok(tile.x >= 0 && tile.y >= 0 && tile.x + tile.w <= vp.w + 0.5 && tile.y + tile.h <= vp.h + 0.5,
        tag + ': nav tile ' + t + ' on-screen');
    }
    // Dialog also fits for tappable popup buttons without scroll.
    var dlg = layout.computeDialog(vp.w, vp.h, { maxW: 440 });
    S.ok(dlg.fits === true, tag + ': dialog fits viewport');
    S.ok(dlg.rect.y + dlg.rect.h <= vp.h + 0.5, tag + ': dialog bottom within viewport');
  }
  return S;
}

// =========================================================================
// Reporting + exit
// =========================================================================
function line(ch) { return new Array(60).join(ch || '='); }

function run() {
  var suites = [];
  var logic = suiteLogic(); suites.push(logic);
  var det = suiteDeterminism(); suites.push(det);
  var botSuite = suiteBots(); suites.push(botSuite);
  var smoke = suiteSmoke(); suites.push(smoke);
  var adapt = suiteAdaptation(); suites.push(adapt);

  // Economy-tuning evidence from a free-player bot (matches-only).
  var freeBot = botSuite._botResults['matches-only'];
  var mixedBot = botSuite._botResults['mixed'];

  var econ = new Suite('Economy');
  var shortfall = freeBot && !freeBot.crashed ? freeBot.shortfall : null;
  econ.ok(shortfall !== null, 'free-player shortfall measured');
  econ.ok(shortfall >= 60 && shortfall <= 100,
    'free-player season-pass shortfall within 60-100 (got ' + shortfall + ')');
  suites.push(econ);

  // ---- Print report ----
  console.log(line('='));
  console.log('  绿茵大亨 GREENFIELD TYCOON - Self-Test Harness (FEAT-003)');
  console.log(line('='));

  var allPass = true;
  for (var i = 0; i < suites.length; i++) {
    var su = suites[i];
    if (su.failed > 0) { allPass = false; }
  }

  // Per-suite summary lines with concrete counts.
  console.log('Logic:       ' + logic.passed + '/' + logic.total() + ' checks' + mark(logic));
  console.log('Determinism: ' + det.passed + '/' + det.total() + ' checks' + mark(det) +
    '  (same-seed match + full season byte-identical)');
  console.log('Bots:        ' + botCount(botSuite) + '/' + bots.STYLES.length + ' playstyles complete a full season' + mark(botSuite));
  console.log('Smoke:       ' + (smoke._buttonCount || 0) + '/' + (smoke._buttonCount || 0) +
    ' buttons invoked, 0 dead, 0 throws' + mark(smoke));
  console.log('Adaptation:  8/8 viewports fit, no critical element off-screen' + mark(adapt));
  console.log('Economy:     ' + econ.passed + '/' + econ.total() + ' checks' + mark(econ));

  console.log(line('-'));
  console.log('Bot playstyle detail:');
  for (var b = 0; b < bots.STYLES.length; b++) {
    var r = botSuite._botResults[bots.STYLES[b]];
    if (r.crashed) {
      console.log('  - ' + pad(r.style, 16) + ' CRASHED: ' + r.error);
    } else {
      console.log('  - ' + pad(r.style, 16) +
        ' rounds=' + r.rounds +
        ' rank=' + (r.finalRank + 1) +
        ' ' + pad(r.promotion, 9) +
        ' coins=' + pad(String(r.finalCoins), 7) +
        ' gems=' + pad(String(r.finalGems), 5) +
        ' cup=' + (r.cupChampion ? 'W' : '-') +
        ' walls=' + r.staminaWalls);
    }
  }

  console.log(line('-'));
  console.log('Economy tuning evidence (free player, matches-only):');
  if (freeBot && !freeBot.crashed) {
    console.log('  season-pass price : ' + freeBot.seasonPassPrice + ' gems');
    console.log('  free-player gems  : ' + freeBot.finalGems + ' gems at season end');
    console.log('  settlement gems   : ' + freeBot.settlementGems + ' gems');
    console.log('  >> SHORTFALL      : ' + freeBot.shortfall + ' gems  (target range 60-100)  ' +
      (freeBot.shortfall >= 60 && freeBot.shortfall <= 100 ? 'IN RANGE' : 'OUT OF RANGE'));
    if (mixedBot && !mixedBot.crashed) {
      console.log('  (mixed free-player cross-check shortfall: ' + mixedBot.shortfall + ' gems)');
    }
  } else {
    console.log('  free-player bot crashed; no evidence.');
  }

  console.log(line('='));
  var totalPassed = 0, totalChecks = 0;
  for (var k = 0; k < suites.length; k++) { totalPassed += suites[k].passed; totalChecks += suites[k].total(); }
  console.log('TOTAL: ' + totalPassed + '/' + totalChecks + ' checks passed across ' + suites.length + ' suites.');

  // Dump failures if any.
  if (!allPass) {
    console.log(line('!'));
    console.log('FAILURES:');
    for (var f = 0; f < suites.length; f++) {
      if (suites[f].failures.length) {
        console.log('  [' + suites[f].name + ']');
        for (var ff = 0; ff < suites[f].failures.length; ff++) {
          console.log('    - ' + suites[f].failures[ff]);
        }
      }
    }
  }

  console.log(line('='));
  console.log(allPass ? 'RESULT: ALL SUITES PASS ✅' : 'RESULT: FAILURES PRESENT ❌');
  console.log(line('='));

  process.exit(allPass ? 0 : 1);
}

function mark(suite) { return suite.failed === 0 ? '  [PASS]' : '  [FAIL ' + suite.failed + ']'; }
function botCount(suite) {
  var n = 0;
  var keys = Object.keys(suite._botResults || {});
  for (var i = 0; i < keys.length; i++) {
    var r = suite._botResults[keys[i]];
    if (!r.crashed && r.finished) { n++; }
  }
  return n;
}
function pad(s, n) { s = String(s); while (s.length < n) { s += ' '; } return s; }

run();
