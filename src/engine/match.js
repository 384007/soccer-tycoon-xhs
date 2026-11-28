/*
 * match.js - Deterministic match simulation.
 *
 * simulate(homeSquad, awaySquad, seed, roundContext) returns:
 *   {
 *     score: { home, away },
 *     events: [ ...chronological event objects... ],
 *     hash: "<stable result hash string>",
 *     stats: { ...aggregate stats... }
 *   }
 *
 * The engine does NO timing and NO animation; the event feed is pure data the
 * UI replays. All randomness is drawn from the seeded PRNG so the same inputs
 * yield byte-identical events and hash. No runtime randomness or clock reads.
 */
(function (root, factory) {
  'use strict';
  var prng = (typeof module !== 'undefined' && module.exports)
    ? require('./prng.js')
    : (root.GT && root.GT.prng);
  var mod = factory(prng);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = mod;
  } else {
    root.GT = root.GT || {};
    root.GT.match = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (prng) {
  'use strict';

  var MINUTES = 90;
  // Discrete simulation ticks; each tick is one "possession phase".
  var TICKS = 45; // 2 minutes of match time per tick

  // Compute a squad's aggregate attack / defense / overall from its players.
  // Expects squad = { name, players: [ { position, rating, stamina, morale } ] }
  function rateSquad(squad) {
    var players = (squad && squad.players) ? squad.players : [];
    var atk = 0, def = 0, mid = 0, gk = 0, count = 0;
    var fitness = 0;
    for (var i = 0; i < players.length; i++) {
      var p = players[i];
      var r = p.rating || p.baseRating || 50;
      // morale/stamina modulate effective rating (kept deterministic).
      var moraleMult = 0.85 + (clamp(p.morale, 0, 100) / 100) * 0.3; // 0.85..1.15
      var stam = (typeof p.stamina === 'number') ? p.stamina : (p.staminaMax || 100);
      var stamMult = 0.8 + (clamp(stam, 0, (p.staminaMax || 100)) / (p.staminaMax || 100)) * 0.2;
      var eff = r * moraleMult * stamMult;
      fitness += stam;
      count++;
      switch (p.position) {
        case 'GK': gk += eff; break;
        case 'DF': def += eff; break;
        case 'MF': mid += eff; break;
        case 'FW': atk += eff; break;
        default: mid += eff; break;
      }
    }
    if (count === 0) {
      return { attack: 50, defense: 50, overall: 50, fitness: 100 };
    }
    // Weighted team ratings. Midfield contributes to both ends.
    var attack = (atk * 1.0 + mid * 0.5) / Math.max(1, count) * 2.2;
    var defense = (def * 1.0 + gk * 1.1 + mid * 0.4) / Math.max(1, count) * 2.0;
    var overall = (atk + def + mid + gk) / count;
    return {
      attack: round2(attack),
      defense: round2(defense),
      overall: round2(overall),
      fitness: round2(fitness / count)
    };
  }

  function clamp(v, lo, hi) {
    if (typeof v !== 'number' || v !== v) { return lo; }
    return v < lo ? lo : (v > hi ? hi : v);
  }
  function round2(v) { return Math.round(v * 100) / 100; }

  // Stable string hash of an arbitrary JSON-serializable value, using the
  // engine FNV hash. Output is a hex string so it is byte-stable across runs.
  function hashResult(obj) {
    var json = stableStringify(obj);
    var h = prng.hashString(json);
    // extend to 64-bit-ish by hashing twice with a salt for lower collision.
    var h2 = prng.hashString('salt:' + json);
    return toHex(h) + toHex(h2);
  }

  function toHex(n) {
    var s = (n >>> 0).toString(16);
    while (s.length < 8) { s = '0' + s; }
    return s;
  }

  // Deterministic JSON stringify with sorted keys (never relies on insertion
  // or engine key-iteration order).
  function stableStringify(value) {
    if (value === null || typeof value !== 'object') {
      return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
      var parts = [];
      for (var i = 0; i < value.length; i++) {
        parts.push(stableStringify(value[i]));
      }
      return '[' + parts.join(',') + ']';
    }
    var keys = Object.keys(value).sort();
    var out = [];
    for (var k = 0; k < keys.length; k++) {
      out.push(JSON.stringify(keys[k]) + ':' + stableStringify(value[keys[k]]));
    }
    return '{' + out.join(',') + '}';
  }

  function pickScorer(rng, squad, preferred) {
    var players = (squad && squad.players) ? squad.players : [];
    // Weight forwards and midfielders higher as scorers.
    var pool = [];
    for (var i = 0; i < players.length; i++) {
      var p = players[i];
      var w = 1;
      if (p.position === 'FW') { w = 6; }
      else if (p.position === 'MF') { w = 3; }
      else if (p.position === 'DF') { w = 1; }
      else { w = 0; } // GK effectively never scores
      for (var j = 0; j < w; j++) { pool.push(p); }
    }
    if (pool.length === 0) { return { name: preferred || '球员', id: 'unknown' }; }
    var chosen = rng.pick(pool);
    return { name: chosen.name, id: chosen.id };
  }

  function pickAny(rng, squad) {
    var players = (squad && squad.players) ? squad.players : [];
    if (players.length === 0) { return { name: '球员', id: 'unknown' }; }
    var c = rng.pick(players);
    return { name: c.name, id: c.id };
  }

  function simulate(homeSquad, awaySquad, seed, roundContext) {
    var ctx = roundContext || {};
    // Thread a dedicated PRNG seeded from the provided seed + context so that
    // the same fixture in the same round always reproduces identically.
    var seedLabel = String(seed) + '|' + (ctx.competition || 'league') +
      '|r' + (ctx.round === undefined ? 0 : ctx.round) +
      '|' + (homeSquad && homeSquad.id ? homeSquad.id : 'home') +
      '|' + (awaySquad && awaySquad.id ? awaySquad.id : 'away');
    var rng = prng.create(seedLabel);

    var home = rateSquad(homeSquad);
    var away = rateSquad(awaySquad);

    var homeName = (homeSquad && homeSquad.name) || '主队';
    var awayName = (awaySquad && awaySquad.name) || '客队';

    // Home advantage factor.
    var homeAtk = home.attack * 1.08;
    var awayAtk = away.attack;
    var homeDef = home.defense * 1.04;
    var awayDef = away.defense;

    var events = [];
    var score = { home: 0, away: 0 };
    var stats = {
      home: { shots: 0, onTarget: 0, attacks: 0, cards: 0, injuries: 0 },
      away: { shots: 0, onTarget: 0, attacks: 0, cards: 0, injuries: 0 }
    };

    events.push({ t: 0, type: 'kickoff', team: null,
      text: homeName + ' vs ' + awayName });

    for (var tick = 1; tick <= TICKS; tick++) {
      var minute = Math.min(MINUTES, Math.round((tick / TICKS) * MINUTES));

      // Which side launches an attack this tick (based on attack vs opp def).
      var homePressure = homeAtk / (homeAtk + awayDef + 1);
      var awayPressure = awayAtk / (awayAtk + homeDef + 1);
      var total = homePressure + awayPressure;
      var attackIsHome = rng.next() < (homePressure / (total || 1));

      var atkRating = attackIsHome ? homeAtk : awayAtk;
      var defRating = attackIsHome ? awayDef : homeDef;
      var atkSquad = attackIsHome ? homeSquad : awaySquad;
      var defSquad = attackIsHome ? awaySquad : homeSquad;
      var atkName = attackIsHome ? homeName : awayName;
      var sideKey = attackIsHome ? 'home' : 'away';

      // Does an attack actually develop this tick?
      var attackChance = 0.5 + (atkRating / (atkRating + defRating + 1)) * 0.2;
      if (!rng.chance(attackChance)) {
        continue;
      }
      stats[sideKey].attacks++;
      events.push({ t: minute, type: 'attack', team: sideKey, text: atkName + ' 发起进攻' });

      // Shot probability from the attack.
      var shotChance = 0.35 + (atkRating / (atkRating + defRating + 1)) * 0.3;
      if (!rng.chance(shotChance)) {
        // occasional foul leading to a card
        maybeCard(rng, events, stats, minute, sideKey === 'home' ? 'away' : 'home',
          defSquad, 0.04);
        maybeInjury(rng, events, stats, minute, sideKey, atkSquad, 0.015);
        continue;
      }
      stats[sideKey].shots++;
      var shooter = pickScorer(rng, atkSquad, atkName);
      events.push({ t: minute, type: 'shot', team: sideKey, player: shooter.id,
        text: shooter.name + ' 射门' });

      // On target?
      var onTargetChance = 0.45 + (atkRating / (atkRating + defRating + 1)) * 0.2;
      if (!rng.chance(onTargetChance)) {
        events.push({ t: minute, type: 'miss', team: sideKey, player: shooter.id,
          text: shooter.name + ' 射偏了' });
        continue;
      }
      stats[sideKey].onTarget++;

      // Goal? Defense/keeper has a save chance.
      var goalChance = 0.30 + (atkRating / (atkRating + defRating * 1.3 + 1)) * 0.35;
      if (rng.chance(goalChance)) {
        score[sideKey]++;
        events.push({ t: minute, type: 'goal', team: sideKey, player: shooter.id,
          text: shooter.name + ' 进球！ ' + homeName + ' ' + score.home + '-' +
            score.away + ' ' + awayName,
          score: { home: score.home, away: score.away } });
      } else {
        var keeper = pickKeeper(defSquad);
        events.push({ t: minute, type: 'save', team: sideKey === 'home' ? 'away' : 'home',
          player: keeper.id, text: keeper.name + ' 扑出射门' });
      }

      maybeInjury(rng, events, stats, minute, sideKey, atkSquad, 0.01);
    }

    events.push({ t: 45, type: 'halftime', team: null,
      text: '中场 ' + homeName + ' ' + score.home + '-' + score.away + ' ' + awayName });
    // halftime event should sit mid-feed; re-sort below keeps order stable.

    events.push({ t: 90, type: 'fulltime', team: null,
      text: '全场结束 ' + homeName + ' ' + score.home + '-' + score.away + ' ' + awayName,
      score: { home: score.home, away: score.away } });

    // Stable chronological sort: by minute, then by a fixed type priority,
    // then by original index. No locale, no float ambiguity.
    var typeOrder = { kickoff: 0, attack: 1, shot: 2, miss: 3, save: 4, goal: 5,
      card: 6, injury: 7, halftime: 8, fulltime: 9 };
    for (var ei = 0; ei < events.length; ei++) { events[ei]._i = ei; }
    events.sort(function (a, b) {
      if (a.t !== b.t) { return a.t - b.t; }
      var oa = typeOrder[a.type] === undefined ? 50 : typeOrder[a.type];
      var ob = typeOrder[b.type] === undefined ? 50 : typeOrder[b.type];
      if (oa !== ob) { return oa - ob; }
      return a._i - b._i;
    });
    for (var ej = 0; ej < events.length; ej++) { delete events[ej]._i; }

    var result = {
      home: { id: homeSquad && homeSquad.id, name: homeName },
      away: { id: awaySquad && awaySquad.id, name: awayName },
      score: score,
      events: events,
      stats: stats,
      outcome: score.home > score.away ? 'home' : (score.away > score.home ? 'away' : 'draw')
    };
    // Hash covers the deterministic, UI-independent payload.
    result.hash = hashResult({ score: score, events: events, stats: stats });
    return result;
  }

  function pickKeeper(squad) {
    var players = (squad && squad.players) ? squad.players : [];
    for (var i = 0; i < players.length; i++) {
      if (players[i].position === 'GK') {
        return { name: players[i].name, id: players[i].id };
      }
    }
    return { name: '门将', id: 'gk_unknown' };
  }

  function maybeCard(rng, events, stats, minute, sideKey, squad, p) {
    if (rng.chance(p)) {
      var who = pickAny(rng, squad);
      var red = rng.chance(0.12);
      stats[sideKey].cards++;
      events.push({ t: minute, type: 'card', team: sideKey, player: who.id,
        card: red ? 'red' : 'yellow',
        text: who.name + (red ? ' 红牌罚下' : ' 吃到黄牌') });
    }
  }

  function maybeInjury(rng, events, stats, minute, sideKey, squad, p) {
    if (rng.chance(p)) {
      var who = pickAny(rng, squad);
      stats[sideKey].injuries++;
      events.push({ t: minute, type: 'injury', team: sideKey, player: who.id,
        text: who.name + ' 受伤' });
    }
  }

  return {
    simulate: simulate,
    rateSquad: rateSquad,
    hashResult: hashResult,
    stableStringify: stableStringify
  };
});
