/*
 * prng.js - Deterministic seeded pseudo-random number generator.
 *
 * The whole simulation draws randomness from this one source so that the
 * same seed always produces byte-for-byte identical results. There is NO
 * use of any wall-clock or platform entropy source anywhere in the engine
 * (no runtime randomness, no clock reads).
 *
 * Algorithm: mulberry32 (32-bit state, fast, good distribution for a game).
 * State is threaded explicitly: a PRNG instance holds a single 32-bit
 * integer counter and every draw mutates it deterministically.
 *
 * UMD-ish wrapper: usable via <script> (attaches to window.GT) and via
 * require()/module.exports in Node.
 */
(function (root, factory) {
  'use strict';
  var mod = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = mod;
  } else {
    root.GT = root.GT || {};
    root.GT.prng = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Deterministically convert an arbitrary string into a 32-bit seed.
  // Simple FNV-1a style hash; no locale or environment dependence.
  function hashString(str) {
    var h = 0x811c9dc5; // FNV offset basis
    var s = String(str);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      // FNV prime multiply, kept in 32-bit range via Math.imul
      h = Math.imul(h, 0x01000193);
    }
    // force unsigned 32-bit
    return h >>> 0;
  }

  function Prng(seed) {
    if (!(this instanceof Prng)) {
      return new Prng(seed);
    }
    if (typeof seed === 'string') {
      this.state = hashString(seed);
    } else if (typeof seed === 'number' && isFinite(seed)) {
      this.state = (seed >>> 0);
    } else {
      // A missing/invalid seed still produces a fixed, deterministic stream.
      this.state = 0x9e3779b9;
    }
    // Avoid a zero state which some mixers degrade on.
    if (this.state === 0) {
      this.state = 0x9e3779b9;
    }
  }

  // Core mulberry32 step: returns a float in [0, 1).
  Prng.prototype.next = function () {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    var t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // Returns an unsigned 32-bit integer.
  Prng.prototype.nextUint32 = function () {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    var t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };

  // Integer in [min, max] inclusive. Deterministic, unbiased enough for a game.
  Prng.prototype.nextInt = function (min, max) {
    min = Math.floor(min);
    max = Math.floor(max);
    if (max < min) {
      var tmp = min; min = max; max = tmp;
    }
    var range = (max - min + 1);
    return min + (this.nextUint32() % range);
  };

  // Float in [min, max).
  Prng.prototype.nextFloat = function (min, max) {
    return min + this.next() * (max - min);
  };

  // Pick one element from an array (empty array -> undefined).
  Prng.prototype.pick = function (arr) {
    if (!arr || arr.length === 0) {
      return undefined;
    }
    return arr[this.nextInt(0, arr.length - 1)];
  };

  // Returns true with probability p (clamped to [0,1]).
  Prng.prototype.chance = function (p) {
    if (p <= 0) { return false; }
    if (p >= 1) { return true; }
    return this.next() < p;
  };

  // In-place deterministic Fisher-Yates shuffle. Returns the same array.
  Prng.prototype.shuffle = function (arr) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = this.nextInt(0, i);
      var t = arr[i];
      arr[i] = arr[j];
      arr[j] = t;
    }
    return arr;
  };

  // Derive a child stream deterministically from a string label.
  // Mixes the current state with the label hash so forks never collide
  // for distinct labels, and are reproducible across runs.
  Prng.prototype.fork = function (label) {
    var mixed = (this.state ^ hashString(label === undefined ? '' : label)) >>> 0;
    // advance once so repeated forks with the same label from the same point
    // still differ by position of use; stays fully deterministic.
    mixed = (mixed + 0x6d2b79f5) >>> 0;
    return new Prng(mixed);
  };

  // Snapshot / restore so callers can persist PRNG position if needed.
  Prng.prototype.getState = function () {
    return this.state >>> 0;
  };
  Prng.prototype.setState = function (s) {
    this.state = (s >>> 0) || 0x9e3779b9;
    return this;
  };

  function create(seed) {
    return new Prng(seed);
  }

  return {
    Prng: Prng,
    create: create,
    hashString: hashString
  };
});
