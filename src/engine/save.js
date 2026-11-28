/*
 * save.js - Versioned, self-healing save/load with an injectable storage.
 *
 * - serialize/deserialize the full game state under a versioned key.
 * - On load: if parse fails, or validation fails (corrupted / partial / old
 *   version), DISCARD and return a fresh valid default state WITHOUT throwing.
 * - migrate/repair logic upgrades older-but-recoverable saves.
 * - A storage backend is injectable so it works in Node (no localStorage) and
 *   in the browser. If none is provided and localStorage is absent, an
 *   in-memory backend is used so nothing crashes.
 */
(function (root, factory) {
  'use strict';
  var isNode = (typeof module !== 'undefined' && module.exports);
  var config = isNode ? require('../data/config.js') : (root.GT && root.GT.config);
  var playersData = isNode ? require('../data/players.js') : (root.GT && root.GT.players);
  var mod = factory(config, playersData);
  if (isNode) {
    module.exports = mod;
  } else {
    root.GT = root.GT || {};
    root.GT.save = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (config, playersData) {
  'use strict';

  var SAVE_VERSION = config.version; // bump when state shape changes
  var SAVE_KEY = config.saveKey;

  // ---- Injectable storage backends ----
  function memoryBackend() {
    var store = {};
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem: function (k, v) { store[k] = String(v); },
      removeItem: function (k) { delete store[k]; }
    };
  }

  // Resolve a usable backend: explicit > browser localStorage > memory.
  function resolveBackend(backend) {
    if (backend && typeof backend.getItem === 'function' &&
        typeof backend.setItem === 'function') {
      return backend;
    }
    try {
      if (typeof localStorage !== 'undefined' && localStorage &&
          typeof localStorage.getItem === 'function') {
        return localStorage;
      }
    } catch (e) {
      // Accessing localStorage can throw (privacy mode); fall through.
    }
    return memoryBackend();
  }

  // ---- Build a starter club: 11 starters drawn deterministically by id ----
  function buildStarterClub(clubName) {
    var formation = [
      ['GK', 1], ['DF', 4], ['MF', 3], ['FW', 3]
    ];
    var chosen = [];
    formation.forEach(function (pair) {
      var pos = pair[0], count = pair[1];
      var pool = playersData.byPosition(pos).slice().sort(function (a, b) {
        return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
      });
      for (var i = 0; i < count && i < pool.length; i++) {
        chosen.push(playersData.buildInstance(pool[i], 0));
      }
    });
    return {
      id: 'player_club',
      name: clubName || '我的俱乐部',
      players: chosen
    };
  }

  // ---- The canonical fresh default state ----
  function defaultState(opts) {
    opts = opts || {};
    return {
      version: SAVE_VERSION,
      seed: opts.seed || 'greenfield-tycoon',
      createdSeq: 0, // deterministic counter in place of a timestamp
      club: buildStarterClub(opts.clubName),
      wallet: {
        coins: config.start.coins,
        gems: config.start.gems,
        stamina: config.start.stamina,
        transferSlots: config.start.transferSlots
      },
      tierIndex: config.start.startingTier,
      currentRound: 0,
      week: 0,
      materials: { gloves: 0, shinpad: 0, playmaker_badge: 0, golden_boot: 0 },
      collection: {},
      management: { stadiumLevel: 1, trainingBaseLevel: 1, fanShopLevel: 1 },
      gacha: { pityCounter: 0, legendaryPity: 0, totalDraws: 0 },
      market: { round: -1, listings: [] },
      seasonPass: { owned: false, kitId: null },
      monthlyCard: { active: false, roundsLeft: 0 },
      cosmetics: {},
      analytics: { events: [], seq: 0 }
    };
  }

  // ---- Validation: structural sanity check ----
  // Returns true only if the object has the critical shape we rely on.
  function isValid(state) {
    if (!state || typeof state !== 'object') { return false; }
    if (typeof state.version !== 'number') { return false; }
    if (!state.wallet || typeof state.wallet !== 'object') { return false; }
    var w = state.wallet;
    if (typeof w.coins !== 'number' || w.coins < 0 || w.coins !== w.coins) { return false; }
    if (typeof w.gems !== 'number' || w.gems < 0 || w.gems !== w.gems) { return false; }
    if (typeof w.stamina !== 'number' || w.stamina < 0) { return false; }
    if (!state.club || !Array.isArray(state.club.players)) { return false; }
    return true;
  }

  // ---- Repair / migrate a partially valid or old-version save ----
  // Fills missing fields from defaults; clamps obviously bad numbers.
  // Returns a repaired state, or null if unrecoverable (caller falls back).
  function repair(raw) {
    if (!raw || typeof raw !== 'object') { return null; }
    var base = defaultState();
    var merged = deepMerge(base, raw);

    // Clamp numeric wallet fields.
    merged.version = SAVE_VERSION;
    merged.wallet.coins = safeNum(merged.wallet.coins, base.wallet.coins, 0);
    merged.wallet.gems = safeNum(merged.wallet.gems, base.wallet.gems, 0);
    merged.wallet.stamina = clamp(safeNum(merged.wallet.stamina, base.wallet.stamina, 0),
      0, config.stamina.max);
    merged.wallet.transferSlots = safeNum(merged.wallet.transferSlots,
      base.wallet.transferSlots, 1);

    // Club must have a players array with at least the starter squad.
    if (!merged.club || !Array.isArray(merged.club.players) || merged.club.players.length === 0) {
      merged.club = base.club;
    }

    if (!isValid(merged)) { return null; }
    return merged;
  }

  function safeNum(v, fallback, min) {
    if (typeof v !== 'number' || v !== v || !isFinite(v)) { return fallback; }
    if (typeof min === 'number' && v < min) { return min; }
    return v;
  }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  // Deep-merge source over a clone of base (base provides defaults).
  function deepMerge(base, src) {
    if (Array.isArray(base)) {
      return Array.isArray(src) ? src.slice() : base.slice();
    }
    if (base && typeof base === 'object') {
      var out = {};
      var k;
      for (k in base) {
        if (Object.prototype.hasOwnProperty.call(base, k)) { out[k] = base[k]; }
      }
      if (src && typeof src === 'object') {
        for (k in src) {
          if (!Object.prototype.hasOwnProperty.call(src, k)) { continue; }
          if (base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
            out[k] = deepMerge(base[k], src[k]);
          } else {
            out[k] = src[k];
          }
        }
      }
      return out;
    }
    return src === undefined ? base : src;
  }

  // ---- Public API ----
  // save(state, backend) -> { ok }
  function save(state, backend) {
    var store = resolveBackend(backend);
    try {
      var payload = JSON.stringify(state);
      store.setItem(SAVE_KEY, payload);
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: 'serialize_failed' };
    }
  }

  // load(backend, opts) -> always a VALID state, never throws.
  // Returns { state, source: 'loaded'|'repaired'|'fresh' }.
  function load(backend, opts) {
    var store = resolveBackend(backend);
    var raw = null;
    try {
      raw = store.getItem(SAVE_KEY);
    } catch (e) {
      raw = null;
    }
    if (raw === null || raw === undefined || raw === '') {
      return { state: defaultState(opts), source: 'fresh' };
    }
    var parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      // corrupted JSON -> fresh
      return { state: defaultState(opts), source: 'fresh' };
    }
    if (isValid(parsed) && parsed.version === SAVE_VERSION) {
      return { state: parsed, source: 'loaded' };
    }
    // Try to repair/migrate partial or old-version saves.
    var repaired = repair(parsed);
    if (repaired) {
      return { state: repaired, source: 'repaired' };
    }
    // Unrecoverable -> fresh (never throw).
    return { state: defaultState(opts), source: 'fresh' };
  }

  // Parse an arbitrary JSON string into a valid state (used by tests / imports).
  function loadFromString(jsonString, opts) {
    var parsed = null;
    try {
      parsed = JSON.parse(jsonString);
    } catch (e) {
      return { state: defaultState(opts), source: 'fresh' };
    }
    if (isValid(parsed) && parsed.version === SAVE_VERSION) {
      return { state: parsed, source: 'loaded' };
    }
    var repaired = repair(parsed);
    if (repaired) { return { state: repaired, source: 'repaired' }; }
    return { state: defaultState(opts), source: 'fresh' };
  }

  function clear(backend) {
    var store = resolveBackend(backend);
    try { store.removeItem(SAVE_KEY); return { ok: true }; }
    catch (e) { return { ok: false }; }
  }

  return {
    SAVE_VERSION: SAVE_VERSION,
    SAVE_KEY: SAVE_KEY,
    memoryBackend: memoryBackend,
    resolveBackend: resolveBackend,
    buildStarterClub: buildStarterClub,
    defaultState: defaultState,
    isValid: isValid,
    repair: repair,
    save: save,
    load: load,
    loadFromString: loadFromString,
    clear: clear
  };
});
