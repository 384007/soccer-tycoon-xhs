/*
 * economy.js - Dual-currency economy, stamina, training, transfers, gacha,
 * club-management sinks, season pass and gem sinks.
 *
 * Every function is PURE: it takes a state object and returns a NEW state
 * (shallow-cloned where mutated) plus an outcome. No DOM, no randomness other
 * than the explicitly passed seeded PRNG. Deterministic and trivially testable.
 *
 * A "state" is the game state produced by save.js (see defaultState there).
 * Economy only touches the fields it owns and leaves the rest intact.
 */
(function (root, factory) {
  'use strict';
  var isNode = (typeof module !== 'undefined' && module.exports);
  var prng = isNode ? require('./prng.js') : (root.GT && root.GT.prng);
  var config = isNode ? require('../data/config.js') : (root.GT && root.GT.config);
  var playersData = isNode ? require('../data/players.js') : (root.GT && root.GT.players);
  var mod = factory(prng, config, playersData);
  if (isNode) {
    module.exports = mod;
  } else {
    root.GT = root.GT || {};
    root.GT.economy = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (prng, config, playersData) {
  'use strict';

  // Shallow clone the top-level state and the wallet so callers never see
  // mutation of their input. Nested structures that we change are cloned too.
  function cloneState(state) {
    var s = {};
    for (var k in state) {
      if (Object.prototype.hasOwnProperty.call(state, k)) {
        s[k] = state[k];
      }
    }
    s.wallet = assign({}, state.wallet);
    return s;
  }

  function assign(target) {
    for (var i = 1; i < arguments.length; i++) {
      var src = arguments[i];
      if (!src) { continue; }
      for (var k in src) {
        if (Object.prototype.hasOwnProperty.call(src, k)) { target[k] = src[k]; }
      }
    }
    return target;
  }

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  function ok(state, extra) {
    return assign({ ok: true, state: state }, extra || {});
  }
  function fail(state, reason, extra) {
    return assign({ ok: false, state: state, reason: reason }, extra || {});
  }

  // ---------- Currency ----------
  function addCoins(state, amount) {
    var s = cloneState(state);
    s.wallet.coins = Math.max(0, s.wallet.coins + Math.round(amount));
    return ok(s, { delta: Math.round(amount) });
  }

  function addGems(state, amount) {
    var s = cloneState(state);
    s.wallet.gems = Math.max(0, s.wallet.gems + Math.round(amount));
    return ok(s, { delta: Math.round(amount) });
  }

  function spendCoins(state, amount) {
    amount = Math.round(amount);
    if (state.wallet.coins < amount) {
      return fail(state, 'insufficient_coins');
    }
    var s = cloneState(state);
    s.wallet.coins -= amount;
    return ok(s, { spent: amount });
  }

  function spendGems(state, amount) {
    amount = Math.round(amount);
    if (state.wallet.gems < amount) {
      return fail(state, 'insufficient_gems');
    }
    var s = cloneState(state);
    s.wallet.gems -= amount;
    return ok(s, { spent: amount });
  }

  // ---------- Match / management income ----------
  // Grant league-match rewards from a result outcome for the player club.
  function grantMatchReward(state, outcome, goalsScored) {
    var r = config.rewards;
    var coins = 0, gems = 0;
    if (outcome === 'win') { coins += r.matchWinCoins; gems += r.matchWinGems; }
    else if (outcome === 'draw') { coins += r.matchDrawCoins; }
    else { coins += r.matchLossCoins; }
    coins += (goalsScored || 0) * r.perGoalCoins;
    // ticket income from stadium.
    coins += ticketIncome(state);
    var s = cloneState(state);
    s.wallet.coins += coins;
    s.wallet.gems += gems;
    return ok(s, { coins: coins, gems: gems });
  }

  function ticketIncome(state) {
    var level = (state.management && state.management.stadiumLevel) || 1;
    var tier = findTier(config.management.stadium.tiers, level);
    if (!tier) { return 0; }
    return Math.round(tier.capacity * config.management.stadium.ticketPrice);
  }

  function findTier(tiers, level) {
    for (var i = 0; i < tiers.length; i++) {
      if (tiers[i].level === level) { return tiers[i]; }
    }
    return tiers[0];
  }

  // Per-round passive income from the fan shop + monthly card drip.
  function grantRoundIncome(state) {
    var s = cloneState(state);
    var level = (s.management && s.management.fanShopLevel) || 1;
    var tier = findTier(config.management.fanShop.tiers, level);
    var coins = tier ? tier.coinsPerRound : 0;
    s.wallet.coins += coins;
    var gems = 0;
    if (s.monthlyCard && s.monthlyCard.roundsLeft > 0) {
      gems += config.monthlyCard.gemsPerRound;
      s.monthlyCard = assign({}, s.monthlyCard);
      s.monthlyCard.roundsLeft -= 1;
    }
    s.wallet.gems += gems;
    return ok(s, { coins: coins, gems: gems });
  }

  // ---------- Stamina ----------
  function consumeStamina(state, kind) {
    var cost = config.stamina.leagueMatchCost;
    if (kind === 'cup') { cost = config.stamina.cupMatchCost; }
    else if (kind === 'weekly') { cost = config.stamina.weeklyMatchCost; }
    var s = cloneState(state);
    var before = s.wallet.stamina;
    s.wallet.stamina = clamp(before - cost, 0, config.stamina.max);
    // Analytics: stamina wall hit when a league match would drop us low.
    var wall = (before - cost) < config.stamina.wallThreshold;
    return ok(s, { cost: cost, staminaWallHit: wall && kind === 'league' });
  }

  function regenStamina(state, rounds) {
    rounds = rounds || 1;
    var s = cloneState(state);
    s.wallet.stamina = clamp(
      s.wallet.stamina + config.stamina.regenPerRound * rounds, 0, config.stamina.max);
    return ok(s);
  }

  // Gem-paid full stamina refill (gem sink).
  function refillStamina(state) {
    var cost = config.stamina.fullRefillGems;
    if (state.wallet.gems < cost) { return fail(state, 'insufficient_gems'); }
    var s = cloneState(state);
    s.wallet.gems -= cost;
    s.wallet.stamina = config.stamina.max;
    return ok(s, { spentGems: cost });
  }

  // ---------- Training ----------
  // Upgrade a player's level: coin cost + position-specific materials.
  function trainPlayer(state, playerId) {
    var club = state.club;
    if (!club) { return fail(state, 'no_club'); }
    var idx = -1;
    for (var i = 0; i < club.players.length; i++) {
      if (club.players[i].id === playerId) { idx = i; break; }
    }
    if (idx < 0) { return fail(state, 'player_not_found'); }
    var player = club.players[idx];
    if (player.level >= config.training.maxLevel) {
      return fail(state, 'max_level');
    }
    var nextLevel = player.level + 1;
    var coinCost = config.training.baseCoinCost + config.training.coinCostPerLevel * player.level;
    var matType = player.material;
    var matNeed = config.training.materialPerLevel[player.position] || 2;
    var owned = (state.materials && state.materials[matType]) || 0;
    if (state.wallet.coins < coinCost) { return fail(state, 'insufficient_coins'); }
    if (owned < matNeed) { return fail(state, 'insufficient_materials', { need: matNeed, have: owned, material: matType }); }

    var s = cloneState(state);
    s.wallet.coins -= coinCost;
    s.materials = assign({}, state.materials);
    s.materials[matType] = owned - matNeed;
    // clone club + player
    s.club = assign({}, state.club);
    s.club.players = state.club.players.slice();
    var np = assign({}, player);
    np.level = nextLevel;
    np.rating = Math.round(np.baseRating + np.growthCurve * nextLevel);
    s.club.players[idx] = np;
    return ok(s, { coinCost: coinCost, material: matType, materialUsed: matNeed, newLevel: nextLevel, newRating: np.rating });
  }

  // Gem-paid training speed-up (gem sink; grants materials instantly).
  function speedUpTraining(state, playerId) {
    var cost = config.training.speedUpGems;
    if (state.wallet.gems < cost) { return fail(state, 'insufficient_gems'); }
    var player = findClubPlayer(state, playerId);
    if (!player) { return fail(state, 'player_not_found'); }
    var s = cloneState(state);
    s.wallet.gems -= cost;
    s.materials = assign({}, state.materials);
    var matType = player.material;
    var give = config.training.materialPerLevel[player.position] || 2;
    s.materials[matType] = ((s.materials[matType] || 0) + give);
    return ok(s, { spentGems: cost, material: matType, granted: give });
  }

  function findClubPlayer(state, playerId) {
    if (!state.club) { return null; }
    for (var i = 0; i < state.club.players.length; i++) {
      if (state.club.players[i].id === playerId) { return state.club.players[i]; }
    }
    return null;
  }

  // ---------- Transfer market ----------
  function playerValue(template) {
    return Math.round((template.rating || template.baseRating || 50) * config.transfer.coinsPerRatingPoint);
  }

  // Refresh market listings deterministically from a seeded PRNG + round.
  function refreshTransferMarket(state, seed, round) {
    var rng = prng.create(String(seed) + '|market|' + round);
    var roster = playersData.roster.slice().sort(function (a, b) {
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });
    rng.shuffle(roster);
    var listings = [];
    for (var i = 0; i < config.transfer.listingsPerRound && i < roster.length; i++) {
      var tpl = roster[i];
      var inst = playersData.buildInstance(tpl, rng.nextInt(0, 3));
      var buyPrice = Math.round(playerValue(inst) * config.transfer.buyValueMultiplier);
      listings.push({ player: inst, price: buyPrice });
    }
    var s = cloneState(state);
    s.market = { round: round, listings: listings };
    return ok(s, { listings: listings });
  }

  // Buy a listed player (coins). Requires a free transfer slot.
  function buyPlayer(state, listingIndex) {
    if (!state.market || !state.market.listings[listingIndex]) {
      return fail(state, 'no_listing');
    }
    var listing = state.market.listings[listingIndex];
    var slots = (state.wallet.transferSlots || config.start.transferSlots);
    if (state.club.players.length >= slots + 11) {
      // 11 starters + bench limited by slots
      return fail(state, 'no_slot');
    }
    if (state.wallet.coins < listing.price) { return fail(state, 'insufficient_coins'); }
    var s = cloneState(state);
    s.wallet.coins -= listing.price;
    s.club = assign({}, state.club);
    s.club.players = state.club.players.concat([assign({}, listing.player)]);
    s.market = assign({}, state.market);
    s.market.listings = state.market.listings.slice();
    s.market.listings.splice(listingIndex, 1);
    return ok(s, { bought: listing.player.id, price: listing.price });
  }

  // Sell a player from the club (coins).
  function sellPlayer(state, playerId) {
    var idx = -1;
    for (var i = 0; i < state.club.players.length; i++) {
      if (state.club.players[i].id === playerId) { idx = i; break; }
    }
    if (idx < 0) { return fail(state, 'player_not_found'); }
    var player = state.club.players[idx];
    var value = Math.round(playerValue(player) * config.transfer.sellValueFraction);
    var s = cloneState(state);
    s.wallet.coins += value;
    s.club = assign({}, state.club);
    s.club.players = state.club.players.slice();
    s.club.players.splice(idx, 1);
    return ok(s, { sold: playerId, value: value });
  }

  // Buy an extra transfer slot (gem sink, cost scales).
  function buyTransferSlot(state) {
    var current = state.wallet.transferSlots || config.start.transferSlots;
    var bought = current - config.start.transferSlots;
    var cost = config.transfer.extraSlotGems + config.transfer.extraSlotGemsPerSlot * bought;
    if (state.wallet.gems < cost) { return fail(state, 'insufficient_gems'); }
    var s = cloneState(state);
    s.wallet.gems -= cost;
    s.wallet.transferSlots = current + 1;
    return ok(s, { spentGems: cost, slots: s.wallet.transferSlots });
  }

  // ---------- Gacha scouting ----------
  // Resolve a single draw against the published odds + pity counters.
  // Mutates pity counters inside the returned state.
  function gachaDraw(state, seed, drawIndex) {
    var cost = config.gacha.singleCostGems;
    if (state.wallet.gems < cost) { return fail(state, 'insufficient_gems'); }
    var s = cloneState(state);
    s.wallet.gems -= cost;
    var out = resolveDraw(s, seed, drawIndex);
    return ok(s, out);
  }

  // Ten-pull: 10 draws, cheaper bundle.
  function gachaTenPull(state, seed) {
    var cost = config.gacha.tenPullCostGems;
    if (state.wallet.gems < cost) { return fail(state, 'insufficient_gems'); }
    var s = cloneState(state);
    s.wallet.gems -= cost;
    var results = [];
    var base = s.gacha.totalDraws;
    for (var i = 0; i < 10; i++) {
      results.push(resolveDraw(s, seed, base + i));
    }
    return ok(s, { pulls: results });
  }

  // Internal: performs one draw, updates pity, returns { rarity, player }.
  // Requires s.gacha = { pityCounter, legendaryPity, totalDraws }.
  function resolveDraw(s, seed, drawIndex) {
    if (!s.gacha) { s.gacha = { pityCounter: 0, legendaryPity: 0, totalDraws: 0 }; }
    else { s.gacha = assign({}, s.gacha); }
    var rng = prng.create(String(seed) + '|gacha|' + drawIndex);
    var rarity = rollRarity(rng);

    // Soft pity: guarantee at least epic at threshold.
    s.gacha.pityCounter += 1;
    s.gacha.legendaryPity += 1;
    s.gacha.totalDraws += 1;

    if (s.gacha.pityCounter >= config.gacha.pityThreshold &&
        (rarity === 'common' || rarity === 'rare')) {
      rarity = 'epic';
    }
    if (s.gacha.legendaryPity >= config.gacha.legendaryPityThreshold) {
      rarity = 'legendary';
    }

    // Reset counters on hitting the guaranteed rarities.
    if (rarity === 'epic' || rarity === 'legendary') { s.gacha.pityCounter = 0; }
    if (rarity === 'legendary') { s.gacha.legendaryPity = 0; }

    var pool = playersData.byRarity(rarity).slice().sort(function (a, b) {
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });
    var tpl = pool.length ? pool[rng.nextInt(0, pool.length - 1)] : playersData.roster[0];
    var inst = playersData.buildInstance(tpl, 0);

    // Add to collection; duplicates convert to materials.
    if (!s.collection) { s.collection = {}; }
    else { s.collection = assign({}, s.collection); }
    var dup = !!s.collection[inst.id];
    s.collection[inst.id] = (s.collection[inst.id] || 0) + 1;
    if (dup) {
      s.materials = assign({}, s.materials);
      s.materials[inst.material] = (s.materials[inst.material] || 0) + 1;
    }

    return {
      rarity: rarity,
      player: inst,
      duplicate: dup,
      pityCounter: s.gacha.pityCounter,
      legendaryPity: s.gacha.legendaryPity
    };
  }

  function rollRarity(rng) {
    var roll = rng.next();
    var acc = 0;
    var odds = config.gacha.odds;
    for (var i = 0; i < odds.length; i++) {
      acc += odds[i].weight;
      if (roll < acc) { return odds[i].rarity; }
    }
    return odds[odds.length - 1].rarity;
  }

  // ---------- Club management upgrades (coin sinks) ----------
  function upgradeStadium(state) { return upgradeManagement(state, 'stadium', 'stadiumLevel'); }
  function upgradeTrainingBase(state) { return upgradeManagement(state, 'trainingBase', 'trainingBaseLevel'); }
  function upgradeFanShop(state) { return upgradeManagement(state, 'fanShop', 'fanShopLevel'); }

  function upgradeManagement(state, key, levelField) {
    var tiers = config.management[key].tiers;
    var current = (state.management && state.management[levelField]) || 1;
    var next = current + 1;
    var nextTier = findTier(tiers, next);
    if (!nextTier || next > tiers[tiers.length - 1].level) {
      return fail(state, 'max_level');
    }
    if (state.wallet.coins < nextTier.upgradeCoins) {
      return fail(state, 'insufficient_coins');
    }
    var s = cloneState(state);
    s.wallet.coins -= nextTier.upgradeCoins;
    s.management = assign({}, state.management);
    s.management[levelField] = next;
    return ok(s, { level: next, cost: nextTier.upgradeCoins });
  }

  // ---------- Season pass (gems while switch OFF) ----------
  function buySeasonPass(state) {
    if (state.seasonPass && state.seasonPass.owned) {
      return fail(state, 'already_owned');
    }
    var price = config.seasonPass.priceGems;
    if (state.wallet.gems < price) {
      return fail(state, 'insufficient_gems', { short: price - state.wallet.gems });
    }
    var s = cloneState(state);
    s.wallet.gems -= price;
    s.wallet.coins += config.seasonPass.rewardCoins;
    s.wallet.gems += config.seasonPass.rewardGems;
    s.seasonPass = { owned: true, kitId: config.seasonPass.exclusiveKitId };
    return ok(s, { price: price });
  }

  // Compute how far a free player is from affording the pass (analytics).
  function seasonPassGap(state) {
    return Math.max(0, config.seasonPass.priceGems - state.wallet.gems);
  }

  // ---------- Cosmetics / rename (gem sinks, zero stats) ----------
  function buyCosmetic(state, id) {
    var all = config.cosmetics.limitedKits.concat(config.cosmetics.stadiumSkins);
    var item = null;
    for (var i = 0; i < all.length; i++) { if (all[i].id === id) { item = all[i]; break; } }
    if (!item) { return fail(state, 'no_item'); }
    if (state.cosmetics && state.cosmetics[id]) { return fail(state, 'already_owned'); }
    if (state.wallet.gems < item.priceGems) { return fail(state, 'insufficient_gems'); }
    var s = cloneState(state);
    s.wallet.gems -= item.priceGems;
    s.cosmetics = assign({}, state.cosmetics);
    s.cosmetics[id] = true;
    return ok(s, { bought: id, price: item.priceGems });
  }

  function renameClub(state, newName) {
    var cost = config.cosmetics.renameGems;
    if (state.wallet.gems < cost) { return fail(state, 'insufficient_gems'); }
    if (!newName || typeof newName !== 'string') { return fail(state, 'bad_name'); }
    var s = cloneState(state);
    s.wallet.gems -= cost;
    s.club = assign({}, state.club);
    s.club.name = String(newName).slice(0, 24);
    return ok(s, { name: s.club.name, spentGems: cost });
  }

  // ---------- Monthly card ----------
  function buyMonthlyCard(state) {
    var price = config.monthlyCard.priceGems;
    if (state.wallet.gems < price) { return fail(state, 'insufficient_gems'); }
    var s = cloneState(state);
    s.wallet.gems -= price;
    s.monthlyCard = { active: true, roundsLeft: config.monthlyCard.durationRounds };
    return ok(s, { price: price });
  }

  return {
    cloneState: cloneState,
    addCoins: addCoins,
    addGems: addGems,
    spendCoins: spendCoins,
    spendGems: spendGems,
    grantMatchReward: grantMatchReward,
    ticketIncome: ticketIncome,
    grantRoundIncome: grantRoundIncome,
    consumeStamina: consumeStamina,
    regenStamina: regenStamina,
    refillStamina: refillStamina,
    trainPlayer: trainPlayer,
    speedUpTraining: speedUpTraining,
    playerValue: playerValue,
    refreshTransferMarket: refreshTransferMarket,
    buyPlayer: buyPlayer,
    sellPlayer: sellPlayer,
    buyTransferSlot: buyTransferSlot,
    gachaDraw: gachaDraw,
    gachaTenPull: gachaTenPull,
    upgradeStadium: upgradeStadium,
    upgradeTrainingBase: upgradeTrainingBase,
    upgradeFanShop: upgradeFanShop,
    buySeasonPass: buySeasonPass,
    seasonPassGap: seasonPassGap,
    buyCosmetic: buyCosmetic,
    renameClub: renameClub,
    buyMonthlyCard: buyMonthlyCard
  };
});
