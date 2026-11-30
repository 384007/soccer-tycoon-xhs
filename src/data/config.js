/*
 * config.js - Central tuning data for 绿茵大亨 (Greenfield Tycoon).
 *
 * Every balance number lives here so that economy tuning is a DATA-ONLY edit.
 * Pure data, no logic, no DOM, no randomness.
 *
 * Monetization note: the payments master switch defaults OFF. While OFF, all
 * payment points transact in gems (never a dead button, never "coming soon").
 * price_rmb tiers are restricted to exactly 3 / 6 / 12 / 30 yuan.
 */
(function (root, factory) {
  'use strict';
  var mod = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = mod;
  } else {
    root.GT = root.GT || {};
    root.GT.config = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // The only RMB price points the platform permits for this tool.
  var PRICE_TIERS = [3, 6, 12, 30];

  var config = {
    // Internal save-schema version (numeric). Bumped 1 -> 2 for V1.1.0 so that
    // a V1.0.0 save (version:1) mismatches and routes through save.repair().
    version: 2,
    // Human-facing release version. NOT used by the save layer.
    versionName: '1.1.0',
    saveKey: 'greenfield_tycoon_save_v1',

    // ---- Starting wallet ----
    start: {
      coins: 3000,
      gems: 120,
      stamina: 100,
      staminaMax: 100,
      transferSlots: 3,
      startingTier: 0 // index into leagues tiers (0 = Street League)
    },

    // ---- Match & management income ----
    rewards: {
      // Coin rewards from league match outcome.
      matchWinCoins: 420,
      matchDrawCoins: 180,
      matchLossCoins: 90,
      // Small gem drips from positive outcomes.
      matchWinGems: 5,
      // Per-goal scored bonus (coins).
      perGoalCoins: 25,
      // Season settlement by final league position (gems).
      seasonSettlementGems: [70, 58, 48, 48, 33, 27, 22, 18, 15, 12],
      // Promotion bonus.
      promotionCoins: 1500,
      promotionGems: 15,
      // Cup rewards.
      cupRoundWinCoins: 200,
      cupChampionGems: 25,
      cupRunnerUpGems: 10,
      // Weekly ladder / weekly cup.
      weeklyLadderWinGems: 2,
      weeklyCupChampionGems: 6
    },

    // ---- Stamina ----
    // Tuned so a free player feels a stamina wall mid-to-late season without
    // main progression ever hard-blocking (ladder/cup are optional).
    stamina: {
      max: 100,
      leagueMatchCost: 18,
      cupMatchCost: 22,
      weeklyMatchCost: 14,
      // Regen is per "round advanced" (the game's natural time unit).
      // Tuned BELOW leagueMatchCost (18) so a free player nets a per-round
      // drain and crosses wallThreshold mid-to-late season (first wall ~R12),
      // feeling the stamina wall without ever hard-blocking the league path.
      regenPerRound: 12,
      // Gem refill: full refill of the stamina bar.
      fullRefillGems: 12,
      // Analytics: fire stamina_wall_hit when stamina would go below this
      // before a required league match.
      wallThreshold: 18
    },

    // ---- Training ----
    // Coin cost scales with target level; materials are position-specific.
    training: {
      baseCoinCost: 160,
      coinCostPerLevel: 90,
      // Material units required per level-up, by position group.
      materialPerLevel: { GK: 2, DF: 2, MF: 3, FW: 3 },
      maxLevel: 20,
      // Rating gained per level is driven by each player's growthCurve.
      // Speed-up (skip training time) is a gem sink.
      speedUpGems: 3
    },

    // ---- Transfer market ----
    transfer: {
      // How many listings appear each round refresh.
      listingsPerRound: 5,
      // Sell price is a fraction of a player's computed value.
      sellValueFraction: 0.6,
      // Buying price multiplier over computed value.
      buyValueMultiplier: 1.15,
      // Base value per rating point (coins).
      coinsPerRatingPoint: 60,
      // Extra transfer slot cost (gem sink), scales with slots already bought.
      extraSlotGems: 8,
      extraSlotGemsPerSlot: 4
    },

    // ---- Gacha scouting (draws) ----
    // Published odds. Pity guarantees an epic+ by pityThreshold draws.
    gacha: {
      singleCostGems: 20,
      tenPullCostGems: 180, // ~10% discount vs 10x single
      // Odds must sum to 1.0. Order is fixed; iteration uses this array,
      // never object key order, so results stay deterministic.
      odds: [
        { rarity: 'common', weight: 0.60 },
        { rarity: 'rare', weight: 0.28 },
        { rarity: 'epic', weight: 0.095 },
        { rarity: 'legendary', weight: 0.025 }
      ],
      // Pity: guaranteed at least epic every `pityThreshold` draws without one.
      pityThreshold: 20,
      // Hard pity: guaranteed legendary counter.
      legendaryPityThreshold: 80
    },

    // ---- Club management (coin sinks that produce income/utility) ----
    management: {
      stadium: {
        // capacity -> per-match ticket income (coins = capacity * ticketPrice).
        ticketPrice: 1.2,
        tiers: [
          { level: 1, capacity: 2000, upgradeCoins: 0 },
          { level: 2, capacity: 5000, upgradeCoins: 2500 },
          { level: 3, capacity: 12000, upgradeCoins: 6000 },
          { level: 4, capacity: 28000, upgradeCoins: 14000 },
          { level: 5, capacity: 60000, upgradeCoins: 32000 }
        ]
      },
      trainingBase: {
        // multiplier on training speed / reduces speed-up need.
        tiers: [
          { level: 1, speedMult: 1.0, upgradeCoins: 0 },
          { level: 2, speedMult: 1.25, upgradeCoins: 3000 },
          { level: 3, speedMult: 1.5, upgradeCoins: 7000 },
          { level: 4, speedMult: 2.0, upgradeCoins: 16000 }
        ]
      },
      fanShop: {
        // passive coin income granted per round advanced.
        tiers: [
          { level: 1, coinsPerRound: 120, upgradeCoins: 0 },
          { level: 2, coinsPerRound: 300, upgradeCoins: 2800 },
          { level: 3, coinsPerRound: 700, upgradeCoins: 6500 },
          { level: 4, coinsPerRound: 1500, upgradeCoins: 15000 }
        ]
      }
    },

    // ---- Season pass ----
    // Priced in gems. Economy is tuned so a free player ends a season roughly
    // 60-100 gems short of this price; that gap is the natural purchase moment.
    seasonPass: {
      priceGems: 300,
      // Pass rewards (claimed progressively; summarized here as totals).
      rewardCoins: 12000,
      rewardGems: 120,
      exclusiveKitId: 'kit_pass_season'
    },

    // ---- Cosmetic gem sinks (zero stats) ----
    cosmetics: {
      limitedKits: [
        { id: 'kit_neon', name: '霓虹限定球衣', priceGems: 60, priceRmb: 6 },
        { id: 'kit_gold', name: '黄金纪念球衣', priceGems: 120, priceRmb: 12 }
      ],
      stadiumSkins: [
        { id: 'skin_sunset', name: '落日球场皮肤', priceGems: 80, priceRmb: 6 },
        { id: 'skin_aurora', name: '极光球场皮肤', priceGems: 150, priceRmb: 12 }
      ],
      renameGems: 20
    },

    // ---- Monthly card (gem sink / value pack while switch OFF) ----
    monthlyCard: {
      id: 'monthly_card',
      priceGems: 200,
      priceRmb: 30,
      // Daily gem drip while active (applied per round advanced for 30 rounds).
      gemsPerRound: 8,
      durationRounds: 30
    },

    // ---- Payments ----
    payments: {
      // MASTER SWITCH defaults OFF. While OFF, every payment point transacts
      // in gems and succeeds. Flipping ON would route to real IAP later.
      enabled: false,
      currency: 'CNY',
      priceTiers: PRICE_TIERS,
      // Each payment point. price_rmb is restricted to {3,6,12,30}.
      points: [
        { id: 'season_pass', name: '赛季通行证', priceRmb: 30, gemValue: 300 },
        { id: 'scout_10draw', name: '球探十连', priceRmb: 12, gemValue: 180 },
        { id: 'stamina_refill', name: '体力满额补充', priceRmb: 3, gemValue: 12 },
        { id: 'kit_neon', name: '霓虹限定球衣', priceRmb: 6, gemValue: 60 },
        { id: 'kit_gold', name: '黄金纪念球衣', priceRmb: 12, gemValue: 120 },
        { id: 'skin_sunset', name: '落日球场皮肤', priceRmb: 6, gemValue: 80 },
        { id: 'skin_aurora', name: '极光球场皮肤', priceRmb: 12, gemValue: 150 },
        { id: 'monthly_card', name: '月卡', priceRmb: 30, gemValue: 200 },
        { id: 'gem_pack_small', name: '宝石小包', priceRmb: 3, gemValue: 60 }
      ]
    },

    // ---- League structure knobs (content detail lives in leagues.js) ----
    league: {
      teamsPerTier: 10,
      rounds: 18, // double round-robin for 10 teams = 18 rounds
      promotionSlots: 2,
      relegationSlots: 2,
      // Mid-season cup fires after this round.
      cupStartRound: 9,
      cupBracketSize: 8
    }
  };

  // Freeze to make the data-only contract explicit (no accidental mutation).
  // Deep freeze keeps determinism guarantees intact.
  function deepFreeze(o) {
    if (o && typeof o === 'object' && !Object.isFrozen(o)) {
      Object.keys(o).forEach(function (k) { deepFreeze(o[k]); });
      Object.freeze(o);
    }
    return o;
  }

  return deepFreeze(config);
});
