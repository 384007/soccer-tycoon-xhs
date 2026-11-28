/*
 * season.js - League structure, scheduling, standings, cup, weekly modes.
 *
 * Deterministic and DOM-free. Builds an 18-round double round-robin for a
 * 10-team tier, applies match results, sorts standings with a fully
 * deterministic tiebreaker, handles promotion/relegation across the 5 tiers,
 * runs a mid-season single-elimination cup, and provides weekly ladder +
 * weekly cup vs deterministic LOCAL AI. advanceSeason() runs a whole season
 * headlessly for bots. All randomness flows from the seeded PRNG.
 */
(function (root, factory) {
  'use strict';
  var isNode = (typeof module !== 'undefined' && module.exports);
  var prng = isNode ? require('./prng.js') : (root.GT && root.GT.prng);
  var match = isNode ? require('./match.js') : (root.GT && root.GT.match);
  var players = isNode ? require('../data/players.js') : (root.GT && root.GT.players);
  var leagues = isNode ? require('../data/leagues.js') : (root.GT && root.GT.leagues);
  var config = isNode ? require('../data/config.js') : (root.GT && root.GT.config);
  var mod = factory(prng, match, players, leagues, config);
  if (isNode) {
    module.exports = mod;
  } else {
    root.GT = root.GT || {};
    root.GT.season = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (prng, match, playersData, leagues, config) {
  'use strict';

  // ---- Fixture generation: circle method double round-robin ----
  // teamIds: array of ids. Returns an array of rounds; each round is an array
  // of { home, away }. Deterministic (no randomness) and no key-order reliance.
  function generateFixtures(teamIds) {
    var ids = teamIds.slice();
    var n = ids.length;
    if (n % 2 !== 0) {
      ids.push(null); // bye
      n++;
    }
    var rounds = [];
    var half = n / 2;
    var list = ids.slice();
    var firstLeg = [];
    for (var r = 0; r < n - 1; r++) {
      var round = [];
      for (var i = 0; i < half; i++) {
        var a = list[i];
        var b = list[n - 1 - i];
        if (a !== null && b !== null) {
          // alternate home/away for balance
          if (r % 2 === 0) {
            round.push({ home: a, away: b });
          } else {
            round.push({ home: b, away: a });
          }
        }
      }
      firstLeg.push(round);
      // rotate (keep first fixed)
      var fixed = list[0];
      var rest = list.slice(1);
      rest.unshift(rest.pop());
      list = [fixed].concat(rest);
    }
    // Second leg: reverse home/away.
    var secondLeg = firstLeg.map(function (round) {
      return round.map(function (m) { return { home: m.away, away: m.home }; });
    });
    rounds = firstLeg.concat(secondLeg);
    return rounds;
  }

  // ---- Build a deterministic AI squad for a team from its strength profile ----
  // Uses a PRNG forked from the season seed + team id so each team is stable.
  function buildAiSquad(team, seed) {
    var rng = prng.create(String(seed) + '|team|' + team.id);
    var roster = playersData.roster;
    // Choose a formation: 1 GK, 4 DF, 3 MF, 3 FW.
    var formation = { GK: 1, DF: 4, MF: 3, FW: 3 };
    var squadPlayers = [];
    Object.keys(formation).sort().forEach(function (pos) {
      var pool = roster.filter(function (p) { return p.position === pos; });
      // sort pool deterministically by id to avoid any ambiguity before shuffle
      pool = pool.slice().sort(function (a, b) { return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0); });
      rng.shuffle(pool);
      for (var i = 0; i < formation[pos] && i < pool.length; i++) {
        var tpl = pool[i];
        // Scale the player's effective rating toward the team strength so the
        // league has a believable strength spread.
        var inst = playersData.buildInstance(tpl, 0);
        var target = team.strength + rng.nextInt(-4, 4);
        inst.rating = clampInt(Math.round((inst.baseRating + target) / 2), 30, 99);
        inst.stamina = inst.staminaMax;
        inst.morale = 70 + rng.nextInt(-5, 10);
        squadPlayers.push(inst);
      }
    });
    return { id: team.id, name: team.name, players: squadPlayers, strength: team.strength };
  }

  function clampInt(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  // ---- Standings ----
  function emptyStanding(teamId, teamName) {
    return {
      id: teamId, name: teamName,
      played: 0, won: 0, drawn: 0, lost: 0,
      gf: 0, ga: 0, gd: 0, points: 0
    };
  }

  function buildTable(teamList) {
    var table = {};
    teamList.forEach(function (t) { table[t.id] = emptyStanding(t.id, t.name); });
    return table;
  }

  function applyResultToTable(table, result) {
    var h = table[result.home.id];
    var a = table[result.away.id];
    if (!h || !a) { return; }
    h.played++; a.played++;
    h.gf += result.score.home; h.ga += result.score.away;
    a.gf += result.score.away; a.ga += result.score.home;
    h.gd = h.gf - h.ga; a.gd = a.gf - a.ga;
    if (result.outcome === 'home') {
      h.won++; h.points += 3; a.lost++;
    } else if (result.outcome === 'away') {
      a.won++; a.points += 3; h.lost++;
    } else {
      h.drawn++; a.drawn++; h.points++; a.points++;
    }
  }

  // Deterministic standings sort: points, then goal difference, then goals for,
  // then fewest losses, then team id (ASCII, locale-independent). No floats.
  function sortedStandings(table) {
    var rows = Object.keys(table).map(function (k) { return table[k]; });
    rows.sort(function (x, y) {
      if (y.points !== x.points) { return y.points - x.points; }
      if (y.gd !== x.gd) { return y.gd - x.gd; }
      if (y.gf !== x.gf) { return y.gf - x.gf; }
      if (x.lost !== y.lost) { return x.lost - y.lost; }
      return x.id < y.id ? -1 : (x.id > y.id ? 1 : 0);
    });
    return rows;
  }

  // ---- Create a fresh season state for a given tier ----
  // playerClub = { id, name, players } the human club; aiOnly builds all AI.
  function createSeason(tierIndex, seed, playerClub) {
    var tier = leagues.getTier(tierIndex);
    if (!tier) { return null; }
    // The human club occupies one slot; fill the rest with AI teams.
    var teamList = [];
    var aiTeams = tier.teams.slice();
    if (playerClub) {
      // Replace the last AI team slot with the player's club (keeps 10 teams).
      aiTeams = aiTeams.slice(0, tier.teams.length - 1);
      teamList.push({ id: playerClub.id, name: playerClub.name, isPlayer: true });
    }
    aiTeams.forEach(function (t) {
      teamList.push({ id: t.id, name: t.name, strength: t.strength, profile: t });
    });

    var teamIds = teamList.map(function (t) { return t.id; });
    var fixtures = generateFixtures(teamIds);

    return {
      tierIndex: tierIndex,
      tierId: tier.id,
      tierName: tier.name,
      seed: seed,
      teams: teamList,
      fixtures: fixtures,
      currentRound: 0,
      table: buildTable(teamList),
      results: [],
      cup: null,
      finished: false
    };
  }

  // Resolve a squad for a team id within a season (player club or AI).
  function resolveSquad(season, teamId, playerClub) {
    if (playerClub && teamId === playerClub.id) {
      return { id: playerClub.id, name: playerClub.name, players: playerClub.players };
    }
    var tier = leagues.getTier(season.tierIndex);
    var profile = null;
    for (var i = 0; i < tier.teams.length; i++) {
      if (tier.teams[i].id === teamId) { profile = tier.teams[i]; break; }
    }
    if (!profile) {
      // fallback for any team entry carrying its own profile
      for (var j = 0; j < season.teams.length; j++) {
        if (season.teams[j].id === teamId && season.teams[j].profile) {
          profile = season.teams[j].profile; break;
        }
      }
    }
    if (!profile) { return { id: teamId, name: teamId, players: [] }; }
    return buildAiSquad(profile, season.seed);
  }

  // ---- Play one league round; returns { round, matches:[result...] } ----
  function playRound(season, playerClub) {
    if (season.finished || season.currentRound >= season.fixtures.length) {
      return null;
    }
    var roundIndex = season.currentRound;
    var fixtures = season.fixtures[roundIndex];
    var matches = [];
    for (var i = 0; i < fixtures.length; i++) {
      var fx = fixtures[i];
      var homeSquad = resolveSquad(season, fx.home, playerClub);
      var awaySquad = resolveSquad(season, fx.away, playerClub);
      var result = match.simulate(homeSquad, awaySquad, season.seed, {
        competition: 'league', round: roundIndex
      });
      applyResultToTable(season.table, result);
      matches.push(result);
    }
    season.results.push({ round: roundIndex, matches: matches });
    season.currentRound++;
    if (season.currentRound >= season.fixtures.length) {
      season.finished = true;
    }
    return { round: roundIndex, matches: matches };
  }

  // Find the player's result within a played round.
  function playerResultInRound(roundData, playerClubId) {
    if (!roundData) { return null; }
    for (var i = 0; i < roundData.matches.length; i++) {
      var m = roundData.matches[i];
      if (m.home.id === playerClubId || m.away.id === playerClubId) {
        return m;
      }
    }
    return null;
  }

  // ---- Promotion / relegation across the 5 tiers ----
  // Returns { newTierIndex, movement: 'promoted'|'relegated'|'stayed', finalRank }
  function resolvePromotion(season, playerClubId) {
    var standings = sortedStandings(season.table);
    var rank = -1;
    for (var i = 0; i < standings.length; i++) {
      if (standings[i].id === playerClubId) { rank = i; break; }
    }
    var cfg = config.league;
    var tierCount = leagues.tierCount();
    var movement = 'stayed';
    var newTier = season.tierIndex;
    if (rank >= 0) {
      if (rank < cfg.promotionSlots && season.tierIndex < tierCount - 1) {
        movement = 'promoted';
        newTier = season.tierIndex + 1;
      } else if (rank >= standings.length - cfg.relegationSlots && season.tierIndex > 0) {
        movement = 'relegated';
        newTier = season.tierIndex - 1;
      }
    }
    return { newTierIndex: newTier, movement: movement, finalRank: rank, standings: standings };
  }

  // ---- Mid-season single-elimination cup ----
  // participants: array of team entries; size must be a power of two (we use
  // config.league.cupBracketSize). Returns bracket + champion.
  function runCup(season, playerClub) {
    var bracketSize = config.league.cupBracketSize;
    var rng = prng.create(String(season.seed) + '|cup|' + season.tierId);
    // Seed participants: player's club plus top AI teams by strength.
    var pool = season.teams.slice();
    // Deterministic order: player first, then by strength desc, then id.
    pool.sort(function (a, b) {
      var sa = a.strength || 0, sb = b.strength || 0;
      if (sb !== sa) { return sb - sa; }
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });
    var participants = [];
    // ensure player is included
    var playerEntry = null;
    for (var pi = 0; pi < pool.length; pi++) {
      if (playerClub && pool[pi].id === playerClub.id) { playerEntry = pool[pi]; }
    }
    if (playerEntry) { participants.push(playerEntry); }
    for (var k = 0; k < pool.length && participants.length < bracketSize; k++) {
      if (!playerEntry || pool[k].id !== playerClub.id) {
        participants.push(pool[k]);
      }
    }
    rng.shuffle(participants);

    var rounds = [];
    var alive = participants.slice();
    var roundNo = 0;
    while (alive.length > 1) {
      var roundMatches = [];
      var next = [];
      for (var m = 0; m < alive.length; m += 2) {
        var aTeam = alive[m];
        var bTeam = alive[m + 1];
        if (!bTeam) { next.push(aTeam); continue; }
        var aSquad = resolveSquad(season, aTeam.id, playerClub);
        var bSquad = resolveSquad(season, bTeam.id, playerClub);
        var result = match.simulate(aSquad, bSquad, season.seed, {
          competition: 'cup', round: roundNo
        });
        // Cup needs a winner: penalties on draw, decided deterministically.
        var winner;
        if (result.outcome === 'home') { winner = aTeam; }
        else if (result.outcome === 'away') { winner = bTeam; }
        else {
          var penRng = prng.create(result.hash + '|pens');
          winner = penRng.chance(0.5) ? aTeam : bTeam;
          result.penalties = true;
        }
        result.winnerId = winner.id;
        roundMatches.push(result);
        next.push(winner);
      }
      rounds.push({ round: roundNo, matches: roundMatches });
      alive = next;
      roundNo++;
    }
    var champion = alive[0] || null;
    season.cup = {
      bracketSize: bracketSize,
      rounds: rounds,
      championId: champion ? champion.id : null,
      championName: champion ? champion.name : null,
      rewardGems: config.rewards.cupChampionGems,
      exclusiveKitId: 'kit_cup_' + season.tierId
    };
    return season.cup;
  }

  // ---- Weekly ladder vs deterministic local AI ----
  // Returns a single result against a scaled local AI opponent.
  function weeklyLadder(playerClub, seed, week) {
    var rng = prng.create(String(seed) + '|ladder|' + week);
    // Opponent strength tracks the player's average squad rating.
    var avg = averageRating(playerClub);
    var oppStrength = clampInt(Math.round(avg + rng.nextInt(-3, 5)), 30, 99);
    var oppProfile = {
      id: 'ladder_ai_' + week,
      name: '天梯挑战者#' + (week + 1),
      strength: oppStrength, attack: 0.55, defense: 0.5
    };
    var oppSquad = buildAiSquad(oppProfile, String(seed) + '|ladder|' + week);
    var result = match.simulate(
      { id: playerClub.id, name: playerClub.name, players: playerClub.players },
      oppSquad, seed, { competition: 'ladder', round: week }
    );
    return result;
  }

  // ---- Weekly cup vs deterministic local AI (single elim, 4 bots) ----
  function weeklyCup(playerClub, seed, week) {
    var rng = prng.create(String(seed) + '|weeklycup|' + week);
    var avg = averageRating(playerClub);
    var bots = [];
    for (var i = 0; i < 3; i++) {
      var strength = clampInt(Math.round(avg + rng.nextInt(-5, 8)), 30, 99);
      var prof = { id: 'wc_bot_' + week + '_' + i, name: '杯赛机器人#' + (i + 1),
        strength: strength, attack: 0.55, defense: 0.5 };
      bots.push({ id: prof.id, name: prof.name,
        squad: buildAiSquad(prof, String(seed) + '|wc|' + week + '|' + i) });
    }
    var playerEntry = { id: playerClub.id, name: playerClub.name,
      squad: { id: playerClub.id, name: playerClub.name, players: playerClub.players } };
    var alive = [playerEntry].concat(bots);
    rng.shuffle(alive);
    var rounds = [];
    var roundNo = 0;
    while (alive.length > 1) {
      var next = [], roundMatches = [];
      for (var m = 0; m < alive.length; m += 2) {
        var a = alive[m], b = alive[m + 1];
        if (!b) { next.push(a); continue; }
        var result = match.simulate(a.squad, b.squad, seed,
          { competition: 'weeklycup', round: roundNo });
        var winner;
        if (result.outcome === 'home') { winner = a; }
        else if (result.outcome === 'away') { winner = b; }
        else { winner = prng.create(result.hash + '|wcpens').chance(0.5) ? a : b; }
        result.winnerId = winner.id;
        roundMatches.push(result);
        next.push(winner);
      }
      rounds.push({ round: roundNo, matches: roundMatches });
      alive = next;
      roundNo++;
    }
    var champ = alive[0];
    return {
      rounds: rounds,
      championId: champ ? champ.id : null,
      playerWon: champ ? champ.id === playerClub.id : false
    };
  }

  function averageRating(club) {
    var players = (club && club.players) ? club.players : [];
    if (players.length === 0) { return 50; }
    var sum = 0;
    for (var i = 0; i < players.length; i++) {
      sum += players[i].rating || players[i].baseRating || 50;
    }
    return sum / players.length;
  }

  // ---- Headless full-season advance for bots ----
  // Plays every round; runs the cup at config.league.cupStartRound; then
  // resolves promotion/relegation. Returns a summary object.
  function advanceSeason(tierIndex, seed, playerClub) {
    var season = createSeason(tierIndex, seed, playerClub);
    var cupRun = null;
    while (!season.finished) {
      playRound(season, playerClub);
      if (!cupRun && season.currentRound === config.league.cupStartRound) {
        cupRun = runCup(season, playerClub);
      }
    }
    if (!cupRun) {
      cupRun = runCup(season, playerClub);
    }
    var promo = resolvePromotion(season, playerClub ? playerClub.id : null);
    return {
      season: season,
      cup: cupRun,
      promotion: promo,
      finalStandings: promo.standings
    };
  }

  return {
    generateFixtures: generateFixtures,
    buildAiSquad: buildAiSquad,
    createSeason: createSeason,
    resolveSquad: resolveSquad,
    playRound: playRound,
    playerResultInRound: playerResultInRound,
    buildTable: buildTable,
    applyResultToTable: applyResultToTable,
    sortedStandings: sortedStandings,
    resolvePromotion: resolvePromotion,
    runCup: runCup,
    weeklyLadder: weeklyLadder,
    weeklyCup: weeklyCup,
    advanceSeason: advanceSeason
  };
});
