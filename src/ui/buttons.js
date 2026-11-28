/*
 * buttons.js - Central, enumerable button/action registry.
 *
 * Every interactive control in the game is declared here as:
 *   { id, label, screen, enabled(state), handler(state, app) }
 *
 * The renderer builds its buttons from this registry and the FEAT-003 smoke
 * test enumerates EVERY entry and invokes its handler against a game state via
 * a minimal app facade. There are NO dead buttons: every handler either
 * mutates state through the engine (returning a new state / action descriptor)
 * or requests navigation. Handlers are PURE with respect to the DOM: they call
 * methods on the injected `app` facade (navigate, commit, openDialog, toast,
 * sfx) and never touch browser globals directly, so they run in Node.
 *
 * `app` facade contract (implemented by app.js, stubbable in tests):
 *   app.getState()            -> current state
 *   app.commit(result, sfx)   -> apply an engine result {ok,state,...}
 *   app.setState(state)       -> replace state (navigation-only changes)
 *   app.navigate(screen,opts) -> change the active screen
 *   app.openDialog(spec)      -> open a modal
 *   app.closeDialog()         -> close the modal
 *   app.toast(msg, kind)      -> transient message
 *   app.sfx(name)             -> play a sound
 *   app.engine                -> { match, season, economy, payments, save, prng }
 *   app.data                  -> { config, players, leagues }
 *   app.matchViewer           -> playback controls (play/pause/speed/skip)
 *   app.selection             -> ephemeral UI selection (playerId, listingIndex...)
 *
 * UMD-ish wrapper; no browser globals referenced at module scope.
 */
(function (root, factory) {
  'use strict';
  var mod = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = mod;
  } else {
    root.GT = root.GT || {};
    root.GT.buttons = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // All navigable screens.
  var SCREENS = [
    'home', 'squad', 'training', 'market', 'scout', 'match',
    'league', 'cup', 'weekly', 'club', 'shop', 'settings'
  ];

  var registry = [];
  var byId = {};

  function register(def) {
    if (byId[def.id]) { throw new Error('duplicate button id: ' + def.id); }
    if (typeof def.handler !== 'function') {
      throw new Error('button ' + def.id + ' has no handler');
    }
    if (typeof def.enabled !== 'function') {
      def.enabled = function () { return true; };
    }
    registry.push(def);
    byId[def.id] = def;
    return def;
  }

  // Convenience: a navigation button.
  function nav(id, label, screen, target) {
    return register({
      id: id, label: label, screen: screen,
      enabled: function () { return true; },
      handler: function (state, app) { app.sfx('tap'); app.navigate(target); }
    });
  }

  // ---------------- Global / top bar ----------------
  nav('nav_home', '主页', '*', 'home');
  register({
    id: 'toggle_music', label: '音乐', screen: '*',
    enabled: function () { return true; },
    handler: function (state, app) { app.sfx('tap'); app.toggleMusic(); }
  });
  register({
    id: 'toggle_sfx', label: '音效', screen: '*',
    enabled: function () { return true; },
    handler: function (state, app) { app.toggleSfx(); }
  });

  // ---------------- Home navigation tiles ----------------
  nav('home_squad', '阵容训练', 'home', 'squad');
  nav('home_market', '转会市场', 'home', 'market');
  nav('home_scout', '球探招募', 'home', 'scout');
  nav('home_league', '联赛积分', 'home', 'league');
  nav('home_cup', '杯赛对阵', 'home', 'cup');
  nav('home_weekly', '每周挑战', 'home', 'weekly');
  nav('home_club', '俱乐部', 'home', 'club');
  nav('home_shop', '商店', 'home', 'shop');
  nav('home_settings', '设置', 'home', 'settings');

  // Primary home action: play the next league round (opens the match viewer).
  register({
    id: 'home_play_next', label: '下一场比赛', screen: 'home',
    enabled: function (state) { return !!state && !!state.club; },
    handler: function (state, app) {
      app.sfx('whistle');
      app.startNextLeagueMatch();
    }
  });

  // ---------------- Squad / training ----------------
  register({
    id: 'squad_select_player', label: '选择球员', screen: 'squad',
    enabled: function (state) { return !!(state && state.club && state.club.players.length); },
    handler: function (state, app) {
      var players = state.club.players;
      var cur = app.selection.playerId;
      var idx = 0;
      for (var i = 0; i < players.length; i++) { if (players[i].id === cur) { idx = i; break; } }
      var next = players[(idx + 1) % players.length];
      app.selection.playerId = next ? next.id : null;
      app.sfx('tap');
      app.refresh();
    }
  });
  register({
    id: 'train_player', label: '训练升级', screen: 'training',
    enabled: function (state) {
      return !!(state && state.club && state.club.players && state.club.players.length);
    },
    handler: function (state, app) {
      var pid = app.selection.playerId || firstPlayerId(state);
      var res = app.engine.economy.trainPlayer(state, pid);
      app.commit(res, res.ok ? 'purchase' : 'error');
    }
  });
  register({
    id: 'train_speedup', label: '加速训练', screen: 'training',
    enabled: function (state) { return !!(state && state.club); },
    handler: function (state, app) {
      var pid = app.selection.playerId || firstPlayerId(state);
      var res = app.engine.economy.speedUpTraining(state, pid);
      app.commit(res, res.ok ? 'purchase' : 'error');
    }
  });
  register({
    id: 'sell_player', label: '出售球员', screen: 'squad',
    enabled: function (state) { return !!(state && state.club && state.club.players.length > 11); },
    handler: function (state, app) {
      var pid = app.selection.playerId || firstPlayerId(state);
      var res = app.engine.economy.sellPlayer(state, pid);
      app.commit(res, res.ok ? 'purchase' : 'error');
    }
  });

  // ---------------- Transfer market ----------------
  register({
    id: 'market_refresh', label: '刷新市场', screen: 'market',
    enabled: function (state) { return !!state; },
    handler: function (state, app) {
      var round = (state.currentRound || 0);
      var res = app.engine.economy.refreshTransferMarket(state, state.seed, round);
      app.commit(res, 'tap');
    }
  });
  register({
    id: 'market_buy', label: '买入', screen: 'market',
    enabled: function (state) {
      return !!(state && state.market && state.market.listings && state.market.listings.length);
    },
    handler: function (state, app) {
      var idx = clampIndex(app.selection.listingIndex, state.market ? state.market.listings.length : 0);
      var res = app.engine.economy.buyPlayer(state, idx);
      app.commit(res, res.ok ? 'purchase' : 'error');
    }
  });
  register({
    id: 'market_select', label: '选择挂牌', screen: 'market',
    enabled: function (state) {
      return !!(state && state.market && state.market.listings && state.market.listings.length);
    },
    handler: function (state, app) {
      var n = state.market.listings.length;
      app.selection.listingIndex = clampIndex((app.selection.listingIndex || 0) + 1, n, true);
      app.sfx('tap');
      app.refresh();
    }
  });
  register({
    id: 'market_buy_slot', label: '购买转会名额', screen: 'market',
    enabled: function (state) { return !!state; },
    handler: function (state, app) {
      var res = app.engine.economy.buyTransferSlot(state);
      app.commit(res, res.ok ? 'purchase' : 'error');
    }
  });

  // ---------------- Scout / gacha ----------------
  register({
    id: 'scout_single', label: '单次招募', screen: 'scout',
    enabled: function (state) { return !!state; },
    handler: function (state, app) {
      var seed = drawSeed(state);
      var res = app.engine.economy.gachaDraw(state, seed, (state.gacha ? state.gacha.totalDraws : 0));
      if (res.ok) { app.showGachaResults([res], res.state); app.sfx('goal'); }
      else { app.commit(res, 'error'); }
    }
  });
  register({
    id: 'scout_ten', label: '十连招募', screen: 'scout',
    enabled: function (state) { return !!state; },
    handler: function (state, app) {
      var res = app.engine.payments.purchase(state, 'scout_10draw', { seed: drawSeed(state) });
      if (res.ok && res.detail && res.detail.pulls) {
        app.showGachaResults(res.detail.pulls, res.state); app.sfx('goal');
      } else if (res.ok) {
        app.commit(res, 'purchase');
      } else { app.commit(res, 'error'); }
    }
  });

  // ---------------- Match viewer controls ----------------
  register({
    id: 'match_play', label: '播放', screen: 'match',
    enabled: function () { return true; },
    handler: function (state, app) { app.sfx('tap'); app.matchViewer.play(); }
  });
  register({
    id: 'match_pause', label: '暂停', screen: 'match',
    enabled: function () { return true; },
    handler: function (state, app) { app.sfx('tap'); app.matchViewer.pause(); }
  });
  register({
    id: 'match_speed', label: '倍速', screen: 'match',
    enabled: function () { return true; },
    handler: function (state, app) { app.sfx('tap'); app.matchViewer.cycleSpeed(); }
  });
  register({
    id: 'match_skip', label: '跳过', screen: 'match',
    enabled: function () { return true; },
    handler: function (state, app) { app.sfx('whistle'); app.matchViewer.skip(); }
  });
  register({
    id: 'match_finish', label: '完成结算', screen: 'match',
    enabled: function () { return true; },
    handler: function (state, app) { app.sfx('tap'); app.finishMatch(); }
  });

  // ---------------- League ----------------
  register({
    id: 'league_play_round', label: '进行本轮', screen: 'league',
    enabled: function (state) { return !!state; },
    handler: function (state, app) { app.sfx('whistle'); app.startNextLeagueMatch(); }
  });
  register({
    id: 'league_sim_round', label: '模拟整轮', screen: 'league',
    enabled: function (state) { return !!state; },
    handler: function (state, app) { app.sfx('tap'); app.simulateLeagueRound(); }
  });

  // ---------------- Cup ----------------
  register({
    id: 'cup_run', label: '进行杯赛', screen: 'cup',
    enabled: function (state) { return !!state; },
    handler: function (state, app) { app.sfx('whistle'); app.runCup(); }
  });

  // ---------------- Weekly ladder / cup ----------------
  register({
    id: 'weekly_ladder', label: '天梯挑战', screen: 'weekly',
    enabled: function (state) { return !!state; },
    handler: function (state, app) { app.sfx('whistle'); app.playWeeklyLadder(); }
  });
  register({
    id: 'weekly_cup', label: '每周杯赛', screen: 'weekly',
    enabled: function (state) { return !!state; },
    handler: function (state, app) { app.sfx('whistle'); app.playWeeklyCup(); }
  });

  // ---------------- Club management ----------------
  register({
    id: 'club_upgrade_stadium', label: '升级球场', screen: 'club',
    enabled: function (state) { return !!state; },
    handler: function (state, app) {
      var res = app.engine.economy.upgradeStadium(state);
      app.commit(res, res.ok ? 'purchase' : 'error');
    }
  });
  register({
    id: 'club_upgrade_training', label: '升级训练基地', screen: 'club',
    enabled: function (state) { return !!state; },
    handler: function (state, app) {
      var res = app.engine.economy.upgradeTrainingBase(state);
      app.commit(res, res.ok ? 'purchase' : 'error');
    }
  });
  register({
    id: 'club_upgrade_fanshop', label: '升级球迷商店', screen: 'club',
    enabled: function (state) { return !!state; },
    handler: function (state, app) {
      var res = app.engine.economy.upgradeFanShop(state);
      app.commit(res, res.ok ? 'purchase' : 'error');
    }
  });

  // ---------------- Shop / payment entries ----------------
  // These transact in GEMS while the master switch is OFF (payments.purchase),
  // and each shows its price_rmb tier. None are dead and none open a stub popup.
  function paymentButton(id, label, pointId) {
    register({
      id: id, label: label, screen: 'shop',
      enabled: function (state) { return !!state; },
      handler: function (state, app) {
        var res = app.engine.payments.purchase(state, pointId, { seed: drawSeed(state) });
        if (res.ok && res.detail && res.detail.pulls) {
          app.showGachaResults(res.detail.pulls, res.state); app.sfx('goal');
        } else {
          app.commit(res, res.ok ? 'purchase' : 'error');
        }
      }
    });
  }
  paymentButton('shop_season_pass', '赛季通行证', 'season_pass');
  paymentButton('shop_scout_10draw', '球探十连', 'scout_10draw');
  paymentButton('shop_stamina_refill', '体力补充', 'stamina_refill');
  paymentButton('shop_monthly_card', '月卡', 'monthly_card');
  paymentButton('shop_kit_neon', '霓虹球衣', 'kit_neon');
  paymentButton('shop_kit_gold', '黄金球衣', 'kit_gold');
  paymentButton('shop_skin_sunset', '落日皮肤', 'skin_sunset');
  paymentButton('shop_skin_aurora', '极光皮肤', 'skin_aurora');
  paymentButton('shop_gem_pack', '宝石小包', 'gem_pack_small');

  // ---------------- Settings ----------------
  register({
    id: 'settings_rename', label: '俱乐部改名', screen: 'settings',
    enabled: function (state) { return !!(state && state.club); },
    handler: function (state, app) {
      var name = app.promptRename();
      if (name === null || name === undefined) { app.sfx('tap'); return; }
      var res = app.engine.economy.renameClub(state, name);
      app.commit(res, res.ok ? 'purchase' : 'error');
    }
  });
  register({
    id: 'settings_save', label: '保存游戏', screen: 'settings',
    enabled: function (state) { return !!state; },
    handler: function (state, app) { app.saveGame(); app.sfx('tap'); app.toast('已保存', 'ok'); }
  });
  register({
    id: 'settings_reset', label: '重开存档', screen: 'settings',
    enabled: function (state) { return !!state; },
    handler: function (state, app) {
      app.openDialog({
        kind: 'confirm', title: '确认重开', body: '将清除当前存档并重新开始。',
        confirmId: 'settings_reset_confirm', cancelId: 'dialog_cancel'
      });
      app.sfx('tap');
    }
  });
  register({
    id: 'settings_reset_confirm', label: '确认', screen: 'settings',
    enabled: function (state) { return !!state; },
    handler: function (state, app) { app.resetGame(); app.sfx('whistle'); }
  });

  // ---------------- Dialog-generic ----------------
  register({
    id: 'dialog_cancel', label: '取消', screen: '*',
    enabled: function () { return true; },
    handler: function (state, app) { app.sfx('tap'); app.closeDialog(); }
  });
  register({
    id: 'dialog_ok', label: '确定', screen: '*',
    enabled: function () { return true; },
    handler: function (state, app) { app.sfx('tap'); app.closeDialog(); }
  });

  // ---------------- helpers ----------------
  function firstPlayerId(state) {
    if (!state || !state.club || !state.club.players.length) { return null; }
    return state.club.players[0].id;
  }
  function clampIndex(i, len, wrap) {
    if (!len) { return 0; }
    i = i || 0;
    if (wrap) { return ((i % len) + len) % len; }
    return i < 0 ? 0 : (i >= len ? len - 1 : i);
  }
  function drawSeed(state) {
    return String(state && state.seed ? state.seed : 'default') + '|scout|' +
      (state && state.gacha ? state.gacha.totalDraws : 0);
  }

  // Public registry API (enumerable for the smoke test).
  function all() { return registry.slice(); }
  function get(id) { return byId[id] || null; }
  function forScreen(screen) {
    return registry.filter(function (b) {
      return b.screen === screen || b.screen === '*';
    });
  }
  function ids() { return registry.map(function (b) { return b.id; }); }

  return {
    SCREENS: SCREENS,
    register: register,
    all: all,
    get: get,
    forScreen: forScreen,
    ids: ids
  };
});
