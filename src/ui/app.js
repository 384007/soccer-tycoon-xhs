/*
 * app.js - Bootstrap + controller that wires the FEAT-001 engine to the
 * renderer and the button registry.
 *
 * Responsibilities:
 *  - Load / save game state via save.js (localStorage in the browser, self-
 *    healing on corruption).
 *  - Own the live season object (created from season.js) which is NOT part of
 *    the persisted save shape; it is rebuilt deterministically from the saved
 *    seed + currentRound when needed, so saves stay small and determinism
 *    holds.
 *  - Implement the `app` facade consumed by buttons.js and render.js
 *    (navigate, commit, openDialog, toast, sfx, selection, matchViewer, ...).
 *  - Drive the match viewer: it REPLAYS the fixed engine event feed; only the
 *    playback speed varies (engine result never changes).
 *  - Surface analytics moments (stamina wall, season-pass gap, gacha pity).
 *
 * Browser-only globals are guarded so the module parses in Node. The heavy
 * controller is instantiated only when createApp() is called in a browser.
 *
 * UMD-ish wrapper: window.GT.app in the browser, require()-able in Node.
 */
(function (root, factory) {
  'use strict';
  var isNode = (typeof module !== 'undefined' && module.exports);
  var deps;
  if (isNode) {
    deps = {
      prng: require('../engine/prng.js'),
      match: require('../engine/match.js'),
      season: require('../engine/season.js'),
      economy: require('../engine/economy.js'),
      payments: require('../engine/payments.js'),
      save: require('../engine/save.js'),
      config: require('../data/config.js'),
      players: require('../data/players.js'),
      leagues: require('../data/leagues.js'),
      buttons: require('./buttons.js'),
      layout: require('./layout.js'),
      render: require('./render.js'),
      audio: require('./audio.js')
    };
  }
  var mod = factory(isNode, deps);
  if (isNode) {
    module.exports = mod;
  } else {
    root.GT = root.GT || {};
    root.GT.app = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (isNode, deps) {
  'use strict';

  function resolveDeps() {
    if (deps) { return deps; }
    var G = (typeof window !== 'undefined' ? window.GT : (typeof globalThis !== 'undefined' ? globalThis.GT : null)) || {};
    return {
      prng: G.prng, match: G.match, season: G.season, economy: G.economy,
      payments: G.payments, save: G.save, config: G.config, players: G.players,
      leagues: G.leagues, buttons: G.buttons, layout: G.layout, render: G.render,
      audio: G.audio
    };
  }

  // ---------------- Match viewer (playback over a fixed event feed) ----------
  function MatchViewer(app) {
    this.app = app;
    this.result = null;     // fixed engine result
    this.cursor = 0;        // index of next event to reveal
    this.playing = false;
    this.speedSteps = [1, 2, 4];
    this.speedIdx = 0;
    this.timer = null;
    this.onComplete = null;
    this.context = null;    // {kind:'league'|'cup'|'ladder'|'weeklycup', ...}
  }
  MatchViewer.prototype.load = function (result, context, onComplete) {
    this.stopTimer();
    this.result = result;
    this.context = context || {};
    this.cursor = 0;
    this.playing = false;
    this.speedIdx = 0;
    this.onComplete = onComplete || null;
  };
  MatchViewer.prototype.events = function () { return (this.result && this.result.events) || []; };
  MatchViewer.prototype.visibleEvents = function () { return this.events().slice(0, this.cursor); };
  MatchViewer.prototype.isFinished = function () { return this.cursor >= this.events().length; };
  MatchViewer.prototype.isPlaying = function () { return this.playing; };
  MatchViewer.prototype.speed = function () { return this.speedSteps[this.speedIdx]; };
  MatchViewer.prototype.progress = function () {
    var evs = this.events();
    if (!evs.length) { return 0; }
    var last = this.cursor > 0 ? evs[this.cursor - 1] : evs[0];
    return Math.max(0, Math.min(1, (last.t || 0) / 90));
  };
  MatchViewer.prototype.scoreText = function () {
    // Score as of the last revealed event (replay the fixed feed).
    var evs = this.visibleEvents();
    var home = 0, away = 0;
    for (var i = 0; i < evs.length; i++) {
      if (evs[i].type === 'goal') {
        if (evs[i].score) { home = evs[i].score.home; away = evs[i].score.away; }
      }
    }
    if (this.isFinished() && this.result) { home = this.result.score.home; away = this.result.score.away; }
    return home + ' - ' + away;
  };
  MatchViewer.prototype.minuteText = function () {
    var evs = this.visibleEvents();
    if (!evs.length) { return "0'"; }
    return (evs[evs.length - 1].t || 0) + "'";
  };
  MatchViewer.prototype.homeName = function () { return this.result ? this.result.home.name : '主队'; };
  MatchViewer.prototype.awayName = function () { return this.result ? this.result.away.name : '客队'; };
  MatchViewer.prototype.homeId = function () { return this.result ? this.result.home.id : 'home'; };
  MatchViewer.prototype.awayId = function () { return this.result ? this.result.away.id : 'away'; };

  MatchViewer.prototype.step = function () {
    if (this.isFinished()) { this.pause(); return; }
    var ev = this.events()[this.cursor];
    this.cursor++;
    // SFX hooks for key events (engine result unaffected).
    if (ev) {
      if (ev.type === 'goal') { this.app.sfx('goal'); }
      else if (ev.type === 'card') { this.app.sfx('card'); }
      else if (ev.type === 'kickoff' || ev.type === 'halftime' || ev.type === 'fulltime') { this.app.sfx('whistle'); }
    }
    if (this.isFinished()) { this.playing = false; this.stopTimer(); }
    this.app.refresh();
  };
  MatchViewer.prototype.play = function () {
    if (this.isFinished()) { return; }
    this.playing = true;
    this.schedule();
    this.app.refresh();
  };
  MatchViewer.prototype.pause = function () {
    this.playing = false;
    this.stopTimer();
    this.app.refresh();
  };
  MatchViewer.prototype.schedule = function () {
    this.stopTimer();
    var self = this;
    if (typeof setInterval === 'undefined') { return; }
    var interval = Math.max(120, Math.round(650 / this.speed()));
    this.timer = setInterval(function () {
      if (!self.playing) { self.stopTimer(); return; }
      self.step();
    }, interval);
  };
  MatchViewer.prototype.stopTimer = function () {
    if (this.timer && typeof clearInterval !== 'undefined') { clearInterval(this.timer); }
    this.timer = null;
  };
  MatchViewer.prototype.cycleSpeed = function () {
    this.speedIdx = (this.speedIdx + 1) % this.speedSteps.length;
    if (this.playing) { this.schedule(); }
    this.app.refresh();
  };
  MatchViewer.prototype.skip = function () {
    // Reveal all remaining events instantly; engine result is unchanged.
    this.cursor = this.events().length;
    this.playing = false;
    this.stopTimer();
    this.app.refresh();
  };

  // ---------------- The App controller ----------------
  function App(opts) {
    opts = opts || {};
    var d = resolveDeps();
    this.engine = {
      prng: d.prng, match: d.match, season: d.season, economy: d.economy,
      payments: d.payments, save: d.save
    };
    this.data = { config: d.config, players: d.players, leagues: d.leagues };
    this.buttons = d.buttons;
    this.layoutMod = d.layout;
    this.renderMod = d.render;
    this.audio = d.audio;

    this.backend = opts.backend || null; // storage backend (tests inject memory)
    this.mount = opts.mount || null;     // DOM mount node
    this.win = opts.win || (typeof window !== 'undefined' ? window : null);

    var loaded = this.engine.save.load(this.backend, { clubName: opts.clubName });
    this.state = loaded.state;
    this.saveSource = loaded.source;

    this.screen = 'home';
    this.dialog = null;
    this.toastMsg = null;
    this.toastTimer = null;
    this.selection = { playerId: null, listingIndex: 0 };
    this.matchViewer = new MatchViewer(this);
    this.season = null;      // live season object (rebuilt as needed)
    this._weeklyHistory = [];
    this._pendingReward = null;

    this.ensureSeason();
    this.ensureMarket();
  }

  // ---- Season management (rebuilt deterministically, not persisted) ----
  App.prototype.ensureSeason = function () {
    if (this.season && this.season.tierIndex === this.state.tierIndex) { return this.season; }
    var club = { id: this.state.club.id, name: this.state.club.name, players: this.state.club.players };
    this.season = this.engine.season.createSeason(this.state.tierIndex, this.state.seed, club);
    // Fast-forward AI-only rounds to match the persisted currentRound so the
    // table reflects progress. Player club uses live roster each time.
    var target = this.state.currentRound || 0;
    while (this.season.currentRound < target && !this.season.finished) {
      this.engine.season.playRound(this.season, this.playerClub());
    }
    return this.season;
  };

  App.prototype.playerClub = function () {
    return { id: this.state.club.id, name: this.state.club.name, players: this.state.club.players };
  };

  App.prototype.ensureMarket = function () {
    var round = this.state.currentRound || 0;
    if (!this.state.market || this.state.market.round !== round ||
        !this.state.market.listings || !this.state.market.listings.length) {
      var res = this.engine.economy.refreshTransferMarket(this.state, this.state.seed, round);
      if (res.ok) { this.state = res.state; }
    }
  };

  // ---- Facade: basic accessors ----
  App.prototype.getState = function () { return this.state; };
  App.prototype.setState = function (s) { this.state = s; };
  App.prototype.currentScreen = function () { return this.screen; };
  App.prototype.currentDialog = function () { return this.dialog; };
  App.prototype.currentToast = function () { return this.toastMsg; };
  App.prototype.viewport = function () {
    if (this.win && this.win.innerWidth) {
      return { w: this.win.innerWidth, h: this.win.innerHeight };
    }
    return { w: 390, h: 844 };
  };
  App.prototype.audioOn = function (which) {
    if (!this.audio) { return false; }
    return which === 'music' ? this.audio.isMusicOn() : this.audio.isSfxOn();
  };

  // ---- Facade: navigation + feedback ----
  App.prototype.navigate = function (screen) {
    this.screen = screen;
    this.dialog = null;
    if (screen === 'market') { this.ensureMarket(); }
    this.refresh();
  };
  App.prototype.openDialog = function (spec) { this.dialog = spec; this.refresh(); };
  App.prototype.closeDialog = function () { this.dialog = null; this.refresh(); };
  App.prototype.toast = function (msg, kind) {
    this.toastMsg = { msg: msg, kind: kind || 'info' };
    var self = this;
    if (this.toastTimer && typeof clearTimeout !== 'undefined') { clearTimeout(this.toastTimer); }
    if (typeof setTimeout !== 'undefined') {
      this.toastTimer = setTimeout(function () { self.toastMsg = null; self.refresh(); }, 1800);
    }
    this.refresh();
  };
  App.prototype.sfx = function (name) { if (this.audio) { this.audio.play(name); } };
  App.prototype.toggleMusic = function () { if (this.audio) { this.audio.toggleMusic(); } this.refresh(); };
  App.prototype.toggleSfx = function () { if (this.audio) { this.audio.toggleSfx(); } this.refresh(); };

  // ---- Facade: invoke a registered button handler ----
  App.prototype.invoke = function (id) {
    var def = this.buttons.get(id);
    if (!def) { return { ok: false, reason: 'no_button' }; }
    var enabled = true;
    try { enabled = def.enabled ? def.enabled(this.state) : true; } catch (e) { enabled = true; }
    if (!enabled) { this.sfx('error'); this.toast('暂不可用', 'warn'); return { ok: false, reason: 'disabled' }; }
    return def.handler(this.state, this);
  };

  // ---- Facade: commit an engine result {ok,state,...} ----
  App.prototype.commit = function (res, sfxName) {
    if (res && res.ok && res.state) {
      this.state = res.state;
      if (sfxName) { this.sfx(sfxName); }
      this.saveGame();
    } else {
      this.sfx('error');
      this.toast(reasonText(res ? res.reason : 'failed'), 'warn');
    }
    this.refresh();
    return res;
  };

  // ---- Facade: gacha results dialog ----
  App.prototype.showGachaResults = function (pulls, newState) {
    if (newState) { this.state = newState; }
    this.saveGame();
    this.recordGachaPity();
    var self = this;
    this.openDialog({
      kind: 'ok', title: '招募结果',
      render: function (body, el) {
        for (var i = 0; i < pulls.length; i++) {
          var pr = pulls[i];
          var row = el('div', 'gacha-row rarity-' + pr.rarity);
          row.appendChild(el('span', 'gacha-rarity', rarityLabel(pr.rarity)));
          row.appendChild(el('span', 'gacha-name', pr.player.name));
          row.appendChild(el('span', 'gacha-rating', pr.player.rating));
          if (pr.duplicate) { row.appendChild(el('span', 'gacha-dup', '重复·转材料')); }
          body.appendChild(row);
        }
      }
    });
  };

  // ---- Season-pass gap + stamina-wall + pity analytics ----
  App.prototype.recordAnalytics = function (type, payload) {
    var res = this.engine.payments.record(this.state, type, payload || {});
    if (res && res.ok) { this.state = res.state; }
  };
  App.prototype.recordGachaPity = function () {
    var g = this.state.gacha || {};
    this.recordAnalytics(this.engine.payments.EVENT_TYPES.GACHA_PITY_PROGRESS,
      { pity: g.pityCounter, legendaryPity: g.legendaryPity, total: g.totalDraws });
  };
  App.prototype.checkSeasonPassGap = function () {
    var gap = this.engine.economy.seasonPassGap(this.state);
    if (gap > 0 && gap <= 100) {
      this.recordAnalytics(this.engine.payments.EVENT_TYPES.PASS_GEM_GAP, { gap: gap });
    }
  };

  // ---- League match flow ----
  App.prototype.startNextLeagueMatch = function () {
    this.ensureSeason();
    if (this.season.finished || this.season.currentRound >= this.season.fixtures.length) {
      this.handleSeasonEnd();
      return;
    }
    // consume stamina (league) with analytics on the wall.
    var st = this.engine.economy.consumeStamina(this.state, 'league');
    if (st.ok) {
      this.state = st.state;
      if (st.staminaWallHit) {
        this.recordAnalytics(this.engine.payments.EVENT_TYPES.STAMINA_WALL_HIT, { round: this.state.currentRound });
        this.toast('体力告急，可用宝石补充', 'warn');
      }
    }
    // Find the player's fixture this round and simulate it for the viewer.
    var roundIndex = this.season.currentRound;
    var fixtures = this.season.fixtures[roundIndex];
    var club = this.playerClub();
    var myFix = null;
    for (var i = 0; i < fixtures.length; i++) {
      if (fixtures[i].home === club.id || fixtures[i].away === club.id) { myFix = fixtures[i]; break; }
    }
    if (!myFix) { this.simulateLeagueRound(); return; }
    var homeSquad = this.engine.season.resolveSquad(this.season, myFix.home, club);
    var awaySquad = this.engine.season.resolveSquad(this.season, myFix.away, club);
    var result = this.engine.match.simulate(homeSquad, awaySquad, this.season.seed,
      { competition: 'league', round: roundIndex });
    var self = this;
    this.matchViewer.load(result, { kind: 'league', roundIndex: roundIndex, myFix: myFix });
    this.screen = 'match';
    this.refresh();
  };

  // Called from the match viewer's "finish" button to settle + advance.
  App.prototype.finishMatch = function () {
    var ctx = this.matchViewer.context || {};
    var result = this.matchViewer.result;
    if (!result) { this.navigate('home'); return; }
    if (ctx.kind === 'league') {
      this.settleLeagueRound(ctx.roundIndex);
    } else if (ctx.kind === 'ladder') {
      this.settleWeekly(result, 'ladder');
    } else if (ctx.kind === 'weeklycup') {
      this.settleWeekly(result, 'weeklycup');
    }
    this.navigate(ctx.kind === 'league' ? 'league' : 'weekly');
  };

  App.prototype.settleLeagueRound = function (roundIndex) {
    this.ensureSeason();
    // Play the whole round in the live season (advances AI + records table).
    if (this.season.currentRound === roundIndex) {
      this.engine.season.playRound(this.season, this.playerClub());
    }
    var roundData = this.season.results[this.season.results.length - 1];
    var myResult = this.engine.season.playerResultInRound(roundData, this.state.club.id);
    if (myResult) {
      var outcome = myResult.outcome === 'draw' ? 'draw' :
        ((myResult.home.id === this.state.club.id && myResult.outcome === 'home') ||
         (myResult.away.id === this.state.club.id && myResult.outcome === 'away') ? 'win' : 'loss');
      var scored = myResult.home.id === this.state.club.id ? myResult.score.home : myResult.score.away;
      var rew = this.engine.economy.grantMatchReward(this.state, outcome, scored);
      if (rew.ok) { this.state = rew.state; }
    }
    // Round income + stamina regen + monthly card drip.
    var inc = this.engine.economy.grantRoundIncome(this.state); if (inc.ok) { this.state = inc.state; }
    var rg = this.engine.economy.regenStamina(this.state, 1); if (rg.ok) { this.state = rg.state; }
    this.state.currentRound = this.season.currentRound;
    // mid-season cup trigger
    if (!this.season.cup && this.season.currentRound === this.data.config.league.cupStartRound) {
      this.engine.season.runCup(this.season, this.playerClub());
    }
    // refresh market for the new round
    this.ensureMarket();
    this.checkSeasonPassGap();
    if (this.season.finished) { this.handleSeasonEnd(); }
    this.saveGame();
  };

  App.prototype.simulateLeagueRound = function () {
    this.ensureSeason();
    if (this.season.finished) { this.handleSeasonEnd(); return; }
    var st = this.engine.economy.consumeStamina(this.state, 'league');
    if (st.ok) { this.state = st.state; }
    var roundIndex = this.season.currentRound;
    this.settleLeagueRound(roundIndex);
    this.toast('第 ' + (roundIndex + 1) + ' 轮已完成', 'ok');
    this.navigate('league');
  };

  App.prototype.handleSeasonEnd = function () {
    this.ensureSeason();
    if (!this.season.cup) { this.engine.season.runCup(this.season, this.playerClub()); }
    var promo = this.engine.season.resolvePromotion(this.season, this.state.club.id);
    // settlement gems by final rank
    var rank = promo.finalRank;
    var gems = 0;
    var settle = this.data.config.rewards.seasonSettlementGems;
    if (rank >= 0 && rank < settle.length) { gems += settle[rank]; }
    if (promo.movement === 'promoted') {
      gems += this.data.config.rewards.promotionGems;
      var pc = this.engine.economy.addCoins(this.state, this.data.config.rewards.promotionCoins);
      if (pc.ok) { this.state = pc.state; }
    }
    // cup champion reward
    if (this.season.cup && this.season.cup.championId === this.state.club.id) {
      gems += this.season.cup.rewardGems;
    }
    if (gems > 0) { var gg = this.engine.economy.addGems(this.state, gems); if (gg.ok) { this.state = gg.state; } }
    this.recordAnalytics(this.engine.payments.EVENT_TYPES.SEASON_END,
      { rank: rank, movement: promo.movement, gems: gems });
    // advance to new tier + reset round
    this.state.tierIndex = promo.newTierIndex;
    this.state.currentRound = 0;
    this.season = null;
    this.ensureSeason();
    this.ensureMarket();
    var moveTxt = promo.movement === 'promoted' ? '升级！' :
      (promo.movement === 'relegated' ? '降级' : '保级');
    this.openDialog({
      kind: 'ok', title: '赛季结束',
      body: '最终排名第 ' + (rank + 1) + ' 名 · ' + moveTxt + ' · 结算 ' + gems + ' 宝石'
    });
    this.saveGame();
  };

  // ---- Cup ----
  App.prototype.runCup = function () {
    this.ensureSeason();
    if (!this.season.cup) {
      this.engine.season.runCup(this.season, this.playerClub());
    }
    var cup = this.season.cup;
    if (cup && cup.championId === this.state.club.id) {
      this.toast('杯赛夺冠！', 'ok');
    }
    this.navigate('cup');
    this.saveGame();
  };

  // ---- Weekly ladder / cup ----
  App.prototype.playWeeklyLadder = function () {
    var club = this.playerClub();
    var st = this.engine.economy.consumeStamina(this.state, 'weekly');
    if (st.ok) { this.state = st.state; }
    var result = this.engine.season.weeklyLadder(club, this.state.seed, this.state.week || 0);
    this.matchViewer.load(result, { kind: 'ladder' });
    this.screen = 'match';
    this.refresh();
  };
  App.prototype.playWeeklyCup = function () {
    var club = this.playerClub();
    var st = this.engine.economy.consumeStamina(this.state, 'cup');
    if (st.ok) { this.state = st.state; }
    var cup = this.engine.season.weeklyCup(club, this.state.seed, this.state.week || 0);
    // Replay the player's first-round match as the viewer feed, then settle.
    var firstRound = cup.rounds[0];
    var myMatch = null;
    for (var i = 0; i < firstRound.matches.length; i++) {
      var m = firstRound.matches[i];
      if (m.home.id === club.id || m.away.id === club.id) { myMatch = m; break; }
    }
    this._pendingWeeklyCup = cup;
    this.matchViewer.load(myMatch || firstRound.matches[0], { kind: 'weeklycup' });
    this.screen = 'match';
    this.refresh();
  };
  App.prototype.settleWeekly = function (result, kind) {
    var club = this.state.club;
    var won;
    if (kind === 'ladder') {
      won = (result.home.id === club.id && result.outcome === 'home') ||
            (result.away.id === club.id && result.outcome === 'away');
      if (won) {
        var g = this.engine.economy.addGems(this.state, this.data.config.rewards.weeklyLadderWinGems);
        if (g.ok) { this.state = g.state; }
      }
      this._weeklyHistory.push('天梯 第' + ((this.state.week || 0) + 1) + '周: ' + (won ? '胜' : '负'));
    } else {
      var cup = this._pendingWeeklyCup;
      var champ = cup && cup.playerWon;
      if (champ) {
        var gg = this.engine.economy.addGems(this.state, this.data.config.rewards.weeklyCupChampionGems);
        if (gg.ok) { this.state = gg.state; }
      }
      this._weeklyHistory.push('每周杯 第' + ((this.state.week || 0) + 1) + '周: ' + (champ ? '夺冠' : '出局'));
    }
    this.state.week = (this.state.week || 0) + 1;
    var rg = this.engine.economy.regenStamina(this.state, 1); if (rg.ok) { this.state = rg.state; }
    this.saveGame();
  };

  // ---- Settings ----
  App.prototype.promptRename = function () {
    if (this.win && typeof this.win.prompt === 'function') {
      return this.win.prompt('输入新的俱乐部名称 (消耗 ' + this.data.config.cosmetics.renameGems + ' 宝石):',
        this.state.club.name);
    }
    // headless fallback: deterministic default
    return this.state.club.name + '·改';
  };
  App.prototype.saveGame = function () {
    this.engine.save.save(this.state, this.backend);
  };
  App.prototype.resetGame = function () {
    this.engine.save.clear(this.backend);
    var loaded = this.engine.save.load(this.backend, {});
    this.state = loaded.state;
    this.selection = { playerId: null, listingIndex: 0 };
    this.season = null;
    this.ensureSeason();
    this.ensureMarket();
    this.navigate('home');
  };

  // ---- View-model helpers for the renderer ----
  App.prototype.standings = function () {
    this.ensureSeason();
    return this.engine.season.sortedStandings(this.season.table);
  };
  App.prototype.cup = function () { this.ensureSeason(); return this.season.cup; };
  App.prototype.tierName = function () {
    var t = this.data.leagues.getTier(this.state.tierIndex);
    return t ? t.name : '联赛';
  };
  App.prototype.roundLabel = function () {
    return Math.min((this.state.currentRound || 0) + 1, this.data.config.league.rounds);
  };
  App.prototype.nextFixtureLabel = function () {
    this.ensureSeason();
    if (this.season.finished) { return '赛季已结束 · 点击结算'; }
    var fixtures = this.season.fixtures[this.season.currentRound];
    if (!fixtures) { return '赛季已结束'; }
    var club = this.state.club;
    for (var i = 0; i < fixtures.length; i++) {
      if (fixtures[i].home === club.id) { return club.name + ' (主) vs ' + this.teamName(fixtures[i].away); }
      if (fixtures[i].away === club.id) { return this.teamName(fixtures[i].home) + ' vs ' + club.name + ' (客)'; }
    }
    return '轮空';
  };
  App.prototype.teamName = function (id) {
    if (id === this.state.club.id) { return this.state.club.name; }
    var t = this.data.leagues.getTier(this.state.tierIndex);
    if (t) { for (var i = 0; i < t.teams.length; i++) { if (t.teams[i].id === id) { return t.teams[i].name; } } }
    return id;
  };
  App.prototype.weeklyHistory = function () { return this._weeklyHistory; };

  // ---- Render loop ----
  App.prototype.refresh = function () {
    if (this.mount && this.renderMod) { this.renderMod.render(this.mount, this); }
  };

  // ---- Boot (browser) ----
  App.prototype.boot = function () {
    if (!this.win) { return; }
    var self = this;
    // viewport var + resize
    this.layoutMod.applyViewportVar(document, this.win);
    this.win.addEventListener('resize', function () {
      self.layoutMod.applyViewportVar(document, self.win);
      self.refresh();
    });
    // unlock audio on first gesture
    var unlocked = false;
    function firstGesture() {
      if (unlocked) { return; }
      unlocked = true;
      if (self.audio) { self.audio.unlock(); self.audio.startMusic(); }
    }
    this.win.addEventListener('pointerdown', firstGesture, { once: true });
    this.win.addEventListener('touchstart', firstGesture, { once: true });
    this.win.addEventListener('keydown', firstGesture, { once: true });
    this.refresh();
  };

  // ---- Helpers ----
  function reasonText(reason) {
    var map = {
      insufficient_coins: '金币不足', insufficient_gems: '宝石不足',
      insufficient_materials: '材料不足', max_level: '已满级',
      no_slot: '转会名额已满', already_owned: '已拥有',
      player_not_found: '未找到球员', no_listing: '挂牌不存在',
      bad_name: '名称无效', no_item: '商品不存在', no_club: '无俱乐部'
    };
    return map[reason] || '操作失败';
  }
  function rarityLabel(r) {
    return { common: '普通', rare: '稀有', epic: '史诗', legendary: '传奇' }[r] || r;
  }

  function createApp(opts) { return new App(opts); }

  return {
    App: App,
    MatchViewer: MatchViewer,
    createApp: createApp
  };
});
