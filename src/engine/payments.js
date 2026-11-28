/*
 * payments.js - Single PaymentProvider interface/stub + local analytics.
 *
 * The master switch (config.payments.enabled) defaults OFF. While OFF, every
 * payment point transacts in GEMS and SUCCEEDS: there is no dead path and no
 * "coming soon" popup. Each point carries a price_rmb in {3,6,12,30}, reserved
 * for when the platform opens paid IAP. Flipping the switch ON routes to a real
 * IAP backend (provided by the host) instead of deducting gems.
 *
 * Analytics records key conversion-moment events into state only (which save.js
 * persists to localStorage). No network, no third-party SDK. Deterministic:
 * callers pass an explicit sequence index instead of any clock.
 */
(function (root, factory) {
  'use strict';
  var isNode = (typeof module !== 'undefined' && module.exports);
  var config = isNode ? require('../data/config.js') : (root.GT && root.GT.config);
  var economy = isNode ? require('./economy.js') : (root.GT && root.GT.economy);
  var mod = factory(config, economy);
  if (isNode) {
    module.exports = mod;
  } else {
    root.GT = root.GT || {};
    root.GT.payments = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (config, economy) {
  'use strict';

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

  function getPoint(id) {
    var points = config.payments.points;
    for (var i = 0; i < points.length; i++) {
      if (points[i].id === id) { return points[i]; }
    }
    return null;
  }

  // Valid price tier check against {3,6,12,30}.
  function isValidPriceTier(rmb) {
    return config.payments.priceTiers.indexOf(rmb) !== -1;
  }

  // The injectable real-IAP backend used only when the switch is ON.
  // Shape: { purchase: function(pointId, priceRmb) -> { ok, receipt } }
  var realBackend = null;
  function setBackend(backend) { realBackend = backend; }

  function isEnabled() { return !!config.payments.enabled; }

  // PaymentProvider.purchase: the single entry point for every payment point.
  // state: current game state; id: payment point id; opts may carry a seed for
  // points that resolve into random content (e.g. scout_10draw).
  // Returns { ok, state, mode: 'gems'|'iap', ... }.
  function purchase(state, id, opts) {
    opts = opts || {};
    var point = getPoint(id);
    if (!point) {
      return { ok: false, state: state, reason: 'unknown_point' };
    }
    if (!isValidPriceTier(point.priceRmb)) {
      // Guards the data contract: a bad price must never reach a store.
      return { ok: false, state: state, reason: 'invalid_price_tier' };
    }

    if (isEnabled()) {
      // Real IAP path (switch ON). Delegates to the injected backend.
      if (!realBackend || typeof realBackend.purchase !== 'function') {
        return { ok: false, state: state, reason: 'no_iap_backend' };
      }
      var receipt = realBackend.purchase(id, point.priceRmb);
      if (!receipt || !receipt.ok) {
        return { ok: false, state: state, reason: 'iap_declined' };
      }
      // Grant the gem value of the pack (IAP typically sells gems/entitlements).
      var granted = economy.addGems(state, point.gemValue || 0);
      return assign({ ok: true, state: granted.state, mode: 'iap', point: id }, { receipt: receipt });
    }

    // Switch OFF: transact the equivalent in gems via the economy functions.
    return purchaseWithGems(state, point, opts);
  }

  // Map a payment point to its gem-based economy action while the switch is OFF.
  function purchaseWithGems(state, point, opts) {
    var res;
    switch (point.id) {
      case 'season_pass':
        res = economy.buySeasonPass(state);
        break;
      case 'scout_10draw':
        res = economy.gachaTenPull(state, opts.seed || state.seed || 'default');
        break;
      case 'stamina_refill':
        res = economy.refillStamina(state);
        break;
      case 'monthly_card':
        res = economy.buyMonthlyCard(state);
        break;
      case 'gem_pack_small':
        // While OFF, a "gem pack" cannot sell gems for gems; instead it grants
        // a coin bundle so the button still does something useful (no dead path).
        res = economy.addCoins(state, (point.gemValue || 0) * 20);
        break;
      default:
        // kits / skins -> cosmetics
        res = economy.buyCosmetic(state, point.id);
        break;
    }
    if (!res || !res.ok) {
      return assign({ ok: false, state: state, mode: 'gems' }, { reason: res ? res.reason : 'failed' });
    }
    return assign({ ok: true, state: res.state, mode: 'gems', point: point.id }, { detail: res });
  }

  // Describe a payment point for the UI (price in both currencies + switch).
  function describe(id) {
    var point = getPoint(id);
    if (!point) { return null; }
    return {
      id: point.id,
      name: point.name,
      priceRmb: point.priceRmb,
      gemValue: point.gemValue,
      enabled: isEnabled(),
      mode: isEnabled() ? 'iap' : 'gems'
    };
  }

  function listPoints() {
    return config.payments.points.map(function (p) { return describe(p.id); });
  }

  // ---------------- Local analytics ----------------
  // Events are appended to state.analytics.events (persisted by save.js).
  // seqIndex is supplied by the caller (a deterministic counter) instead of a
  // clock, so analytics never introduces nondeterminism into the sim path.
  var EVENT_TYPES = {
    STAMINA_WALL_HIT: 'stamina_wall_hit',
    PASS_GEM_GAP: 'pass_gem_gap',
    GACHA_PITY_PROGRESS: 'gacha_pity_progress',
    PURCHASE: 'purchase',
    PROMOTION: 'promotion',
    SEASON_END: 'season_end'
  };

  function record(state, type, payload, seqIndex) {
    var s = economy.cloneState(state);
    if (!s.analytics) { s.analytics = { events: [], seq: 0 }; }
    else { s.analytics = { events: s.analytics.events.slice(), seq: s.analytics.seq }; }
    var seq = (typeof seqIndex === 'number') ? seqIndex : s.analytics.seq;
    s.analytics.events.push({
      seq: seq,
      type: type,
      payload: payload || {}
    });
    s.analytics.seq = seq + 1;
    // Cap stored events to keep saves small.
    if (s.analytics.events.length > 500) {
      s.analytics.events = s.analytics.events.slice(-500);
    }
    return { ok: true, state: s };
  }

  return {
    isEnabled: isEnabled,
    setBackend: setBackend,
    getPoint: getPoint,
    isValidPriceTier: isValidPriceTier,
    purchase: purchase,
    describe: describe,
    listPoints: listPoints,
    EVENT_TYPES: EVENT_TYPES,
    record: record
  };
});
