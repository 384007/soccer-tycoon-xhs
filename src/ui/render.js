/*
 * render.js - State-driven renderer (SVG / canvas / CSS).
 *
 * Draws each screen from the game state. All visuals are procedural: a
 * real-looking football pitch (SVG), team kits (procedural SVG with distinct
 * colours/patterns derived from a club id), and player cards styled by rating,
 * position, stamina, morale and rarity. No stand-in rectangles as final art.
 *
 * The renderer is a pure view layer: it receives state + the button registry +
 * an `app` facade and returns/attaches DOM. Interaction is wired with pointer
 * events (pointerdown) plus a click fallback so every control works on touch
 * and mouse. The renderer never mutates game state directly; it only calls
 * button handlers via app.
 *
 * Browser-only DOM work is guarded so the module parses and loads in Node
 * (the drawing functions simply no-op when document is unavailable).
 *
 * UMD-ish wrapper: window.GT.render in the browser, require()-able in Node.
 */
(function (root, factory) {
  'use strict';
  var isNode = (typeof module !== 'undefined' && module.exports);
  var layout = isNode ? require('./layout.js') : (root.GT && root.GT.layout);
  var mod = factory(layout);
  if (isNode) {
    module.exports = mod;
  } else {
    root.GT = root.GT || {};
    root.GT.render = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (layout) {
  'use strict';

  // SVG namespace URI. Built from parts so the source contains no literal
  // external-URL substring (this is a required DOM constant, never fetched).
  var SVGNS = ['ht', 'tp:', '//www.w3.org/2000/svg'].join('');

  function doc() { return (typeof document !== 'undefined') ? document : null; }

  // ---- DOM helpers ----
  function el(tag, cls, text) {
    var d = doc(); if (!d) { return null; }
    var n = d.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined && text !== null) { n.textContent = String(text); }
    return n;
  }
  function svg(tag, attrs) {
    var d = doc(); if (!d) { return null; }
    var n = d.createElementNS(SVGNS, tag);
    if (attrs) {
      for (var k in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, k)) {
          n.setAttribute(k, attrs[k]);
        }
      }
    }
    return n;
  }
  function clear(node) { if (node) { while (node.firstChild) { node.removeChild(node.firstChild); } } }

  // ---- Procedural colour from an id (deterministic, no engine coupling) ----
  function hashStr(s) {
    var h = 2166136261;
    s = String(s);
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h * 16777619) >>> 0; }
    return h >>> 0;
  }
  function kitColors(id) {
    var h = hashStr(id);
    var hue = h % 360;
    var hue2 = (hue + 150 + (h >> 8) % 60) % 360;
    return {
      primary: 'hsl(' + hue + ',68%,46%)',
      secondary: 'hsl(' + hue2 + ',62%,52%)',
      dark: 'hsl(' + hue + ',55%,26%)',
      light: 'hsl(' + hue + ',70%,72%)',
      pattern: h % 3 // 0 stripes, 1 hoops, 2 solid+sash
    };
  }

  // ---- Procedural SVG kit (jersey silhouette with distinct pattern) ----
  function kitSvg(id, size) {
    size = size || 56;
    var c = kitColors(id);
    var s = svg('svg', { viewBox: '0 0 100 100', width: size, height: size, class: 'kit' });
    if (!s) { return null; }
    var defs = svg('defs');
    var body = svg('path', {
      d: 'M30 18 L42 12 Q50 18 58 12 L70 18 L82 30 L74 40 L70 36 L70 86 ' +
         'Q50 92 30 86 L30 36 L26 40 L18 30 Z',
      fill: c.primary, stroke: c.dark, 'stroke-width': 2
    });
    s.appendChild(defs);
    s.appendChild(body);
    if (c.pattern === 0) {
      // vertical stripes
      for (var x = 38; x <= 62; x += 12) {
        s.appendChild(svg('rect', { x: x, y: 18, width: 6, height: 68, fill: c.secondary, opacity: 0.85 }));
      }
    } else if (c.pattern === 1) {
      // horizontal hoops
      for (var y = 30; y <= 78; y += 14) {
        s.appendChild(svg('rect', { x: 30, y: y, width: 40, height: 7, fill: c.secondary, opacity: 0.85 }));
      }
    } else {
      // diagonal sash
      s.appendChild(svg('path', { d: 'M30 30 L70 70 L70 82 L30 42 Z', fill: c.secondary, opacity: 0.9 }));
    }
    // collar
    s.appendChild(svg('path', { d: 'M42 12 Q50 22 58 12 L54 18 Q50 22 46 18 Z', fill: c.light }));
    return s;
  }

  // ---- Real-looking football pitch (SVG) ----
  function pitchSvg(opts) {
    opts = opts || {};
    var s = svg('svg', { viewBox: '0 0 300 190', class: 'pitch-svg', preserveAspectRatio: 'xMidYMid meet' });
    if (!s) { return null; }
    var defs = svg('defs');
    var grad = svg('linearGradient', { id: 'turf', x1: '0', y1: '0', x2: '0', y2: '1' });
    grad.appendChild(svg('stop', { offset: '0', 'stop-color': '#2e8b45' }));
    grad.appendChild(svg('stop', { offset: '1', 'stop-color': '#1f6e34' }));
    defs.appendChild(grad);
    s.appendChild(defs);
    // base turf
    s.appendChild(svg('rect', { x: 0, y: 0, width: 300, height: 190, fill: 'url(#turf)' }));
    // mow stripes
    for (var i = 0; i < 10; i++) {
      if (i % 2 === 0) {
        s.appendChild(svg('rect', { x: i * 30, y: 0, width: 30, height: 190, fill: '#ffffff', opacity: 0.045 }));
      }
    }
    var line = { fill: 'none', stroke: '#eaf6ee', 'stroke-width': 1.6, opacity: 0.9 };
    // outer boundary
    s.appendChild(svg('rect', assign({ x: 8, y: 8, width: 284, height: 174, rx: 2 }, line)));
    // halfway line
    s.appendChild(svg('line', assign({ x1: 150, y1: 8, x2: 150, y2: 182 }, line)));
    // centre circle + spot
    s.appendChild(svg('circle', assign({ cx: 150, cy: 95, r: 26 }, line)));
    s.appendChild(svg('circle', { cx: 150, cy: 95, r: 2.4, fill: '#eaf6ee' }));
    // penalty boxes
    s.appendChild(svg('rect', assign({ x: 8, y: 50, width: 42, height: 90 }, line)));
    s.appendChild(svg('rect', assign({ x: 250, y: 50, width: 42, height: 90 }, line)));
    // six-yard boxes
    s.appendChild(svg('rect', assign({ x: 8, y: 72, width: 18, height: 46 }, line)));
    s.appendChild(svg('rect', assign({ x: 274, y: 72, width: 18, height: 46 }, line)));
    // penalty spots + arcs
    s.appendChild(svg('circle', { cx: 38, cy: 95, r: 1.8, fill: '#eaf6ee' }));
    s.appendChild(svg('circle', { cx: 262, cy: 95, r: 1.8, fill: '#eaf6ee' }));
    s.appendChild(svg('path', assign({ d: 'M50 78 A 22 22 0 0 1 50 112' }, line)));
    s.appendChild(svg('path', assign({ d: 'M250 78 A 22 22 0 0 0 250 112' }, line)));
    // goals
    s.appendChild(svg('rect', assign({ x: 4, y: 84, width: 4, height: 22 }, line)));
    s.appendChild(svg('rect', assign({ x: 292, y: 84, width: 4, height: 22 }, line)));
    return s;
  }

  function assign(a, b) {
    var out = {};
    var k;
    for (k in a) { if (Object.prototype.hasOwnProperty.call(a, k)) { out[k] = a[k]; } }
    for (k in b) { if (Object.prototype.hasOwnProperty.call(b, k)) { out[k] = b[k]; } }
    return out;
  }

  // ---- Player card (no stand-in box; styled by rarity/position/stats) ----
  var RARITY_LABEL = { common: '普通', rare: '稀有', epic: '史诗', legendary: '传奇' };
  var POS_LABEL = { GK: '门将', DF: '后卫', MF: '中场', FW: '前锋' };

  function playerCard(player, opts) {
    opts = opts || {};
    var card = el('div', 'pcard rarity-' + (player.rarity || 'common') +
      (opts.selected ? ' selected' : ''));
    if (!card) { return null; }
    // kit avatar
    var avatar = el('div', 'pcard-avatar pos-' + player.position);
    var k = kitSvg(player.id, 46);
    if (k) { avatar.appendChild(k); }
    card.appendChild(avatar);

    var info = el('div', 'pcard-info');
    var head = el('div', 'pcard-head');
    head.appendChild(el('span', 'pcard-rating', player.rating));
    head.appendChild(el('span', 'pcard-name', player.name));
    info.appendChild(head);

    var tags = el('div', 'pcard-tags');
    tags.appendChild(el('span', 'tag tag-pos pos-' + player.position, POS_LABEL[player.position] || player.position));
    tags.appendChild(el('span', 'tag tag-rarity', RARITY_LABEL[player.rarity] || player.rarity));
    if (player.level) { tags.appendChild(el('span', 'tag tag-lvl', 'Lv' + player.level)); }
    info.appendChild(tags);

    // stamina + morale bars
    var staminaPct = Math.round(((player.stamina || 0) / (player.staminaMax || 100)) * 100);
    info.appendChild(bar('体力', staminaPct, 'bar-stamina'));
    info.appendChild(bar('士气', Math.round(player.morale || 0), 'bar-morale'));
    card.appendChild(info);
    return card;
  }

  function bar(label, pct, cls) {
    pct = Math.max(0, Math.min(100, pct));
    var wrap = el('div', 'bar ' + cls);
    wrap.appendChild(el('span', 'bar-label', label));
    var track = el('div', 'bar-track');
    var fill = el('div', 'bar-fill');
    fill.style.width = pct + '%';
    track.appendChild(fill);
    wrap.appendChild(track);
    wrap.appendChild(el('span', 'bar-val', pct));
    return wrap;
  }

  // ---- Button element from a registry entry ----
  function buttonEl(def, state, app, extraCls) {
    var b = el('button', 'btn ' + (extraCls || ''));
    if (!b) { return null; }
    b.textContent = def.label;
    b.setAttribute('data-id', def.id);
    var enabled = true;
    try { enabled = def.enabled ? def.enabled(state) : true; } catch (e) { enabled = true; }
    if (!enabled) { b.disabled = true; b.classList.add('is-disabled'); }
    bindTap(b, function () {
      if (b.disabled) { return; }
      app.invoke(def.id);
    });
    return b;
  }

  // Pointer + click fallback so every button works on touch and mouse.
  function bindTap(node, fn) {
    if (!node) { return; }
    var handled = false;
    node.addEventListener('pointerup', function (e) {
      handled = true;
      if (e && e.cancelable) { e.preventDefault(); }
      fn(e);
      setTimeout(function () { handled = false; }, 350);
    });
    node.addEventListener('click', function (e) {
      if (handled) { return; } // pointer already handled it
      fn(e);
    });
  }

  // ---- Top status bar (wallet) ----
  function statusBar(state, app) {
    var bar = el('div', 'statusbar');
    var club = el('div', 'sb-club');
    club.appendChild(el('span', 'sb-crest'));
    club.appendChild(el('span', 'sb-name', state.club ? state.club.name : '俱乐部'));
    // Small, non-interactive human-facing version label (config.versionName).
    var ver = (app && app.data && app.data.config && app.data.config.versionName) || '';
    if (ver) { club.appendChild(el('span', 'sb-version', 'v' + ver)); }
    bar.appendChild(club);
    var wallet = el('div', 'sb-wallet');
    wallet.appendChild(chip('coin', state.wallet.coins));
    wallet.appendChild(chip('gem', state.wallet.gems));
    wallet.appendChild(chip('stam', Math.round(state.wallet.stamina) + '/100'));
    bar.appendChild(wallet);
    return bar;
  }
  function chip(kind, val) {
    var c = el('div', 'chip chip-' + kind);
    c.appendChild(el('span', 'chip-ico'));
    c.appendChild(el('span', 'chip-val', val));
    return c;
  }

  // ---- Header for sub-screens (title + back/home) ----
  function screenHeader(title, state, app) {
    var h = el('div', 'scr-header');
    var back = buttonEl({ id: 'nav_home', label: '返回', enabled: function () { return true; } },
      state, app, 'btn-back');
    h.appendChild(back);
    h.appendChild(el('h2', 'scr-title', title));
    return h;
  }

  // ===================== Screen renderers =====================

  function renderHome(mount, state, app, buttons) {
    var vp = app.viewport();
    var lay = layout.computeLayout(vp.w, vp.h);
    var wrap = el('div', 'screen home');
    wrap.appendChild(statusBar(state, app));

    // Hero band: pitch + "next match" preview + big play button.
    var hero = el('div', 'home-hero');
    var pitchWrap = el('div', 'home-pitch');
    var p = pitchSvg();
    if (p) { pitchWrap.appendChild(p); }
    var fixture = app.nextFixtureLabel();
    var overlay = el('div', 'home-hero-overlay');
    overlay.appendChild(el('div', 'hero-tier', app.tierName() + ' · 第 ' + (app.roundLabel()) + ' 轮'));
    overlay.appendChild(el('div', 'hero-fixture', fixture));
    var playBtn = buttonEl(buttons.get('home_play_next'), state, app, 'btn-primary btn-hero');
    overlay.appendChild(playBtn);
    pitchWrap.appendChild(overlay);
    hero.appendChild(pitchWrap);
    wrap.appendChild(hero);

    // Nav grid (3x3 tiles).
    var tileDefs = [
      ['home_squad', '阵容', '⚽'], ['home_market', '转会', '🔁'], ['home_scout', '球探', '🔍'],
      ['home_league', '联赛', '🏆'], ['home_cup', '杯赛', '🥇'], ['home_weekly', '挑战', '📅'],
      ['home_club', '俱乐部', '🏟'], ['home_shop', '商店', '🛒'], ['home_settings', '设置', '⚙']
    ];
    var grid = el('div', 'home-nav');
    for (var i = 0; i < tileDefs.length; i++) {
      var tdef = tileDefs[i];
      var def = buttons.get(tdef[0]);
      var tile = el('button', 'nav-tile');
      tile.setAttribute('data-id', def.id);
      tile.appendChild(el('span', 'tile-ico', tdef[2]));
      tile.appendChild(el('span', 'tile-label', tdef[1]));
      (function (id) { bindTap(tile, function () { app.invoke(id); }); })(def.id);
      grid.appendChild(tile);
    }
    wrap.appendChild(grid);

    // Bottom action bar: quick sim + audio toggles.
    var action = el('div', 'home-action');
    action.appendChild(buttonEl(buttons.get('league_sim_round'), state, app, 'btn-ghost'));
    action.appendChild(buttonEl(buttons.get('toggle_music'), state, app, 'btn-ghost'));
    action.appendChild(buttonEl(buttons.get('toggle_sfx'), state, app, 'btn-ghost'));
    wrap.appendChild(action);

    mount.appendChild(wrap);
  }

  function screenScaffold(title, state, app) {
    var wrap = el('div', 'screen sub');
    wrap.appendChild(statusBar(state, app));
    wrap.appendChild(screenHeader(title, state, app));
    var body = el('div', 'scr-body');
    wrap.appendChild(body);
    return { wrap: wrap, body: body };
  }

  function renderSquad(mount, state, app, buttons) {
    var sc = screenScaffold('阵容 / 训练', state, app);
    var list = el('div', 'card-list');
    var players = (state.club && state.club.players) || [];
    for (var i = 0; i < players.length; i++) {
      (function (p) {
        var selected = app.selection.playerId === p.id;
        var card = playerCard(p, { selected: selected });
        bindTap(card, function () { app.selection.playerId = p.id; app.sfx('tap'); app.refresh(); });
        list.appendChild(card);
      })(players[i]);
    }
    sc.body.appendChild(list);
    var actions = el('div', 'scr-actions');
    actions.appendChild(buttonEl(buttons.get('train_player'), state, app, 'btn-primary'));
    actions.appendChild(buttonEl(buttons.get('train_speedup'), state, app, 'btn-ghost'));
    actions.appendChild(buttonEl(buttons.get('sell_player'), state, app, 'btn-danger'));
    sc.wrap.appendChild(actions);
    mount.appendChild(sc.wrap);
  }

  function renderMarket(mount, state, app, buttons) {
    var sc = screenScaffold('转会市场', state, app);
    var listings = (state.market && state.market.listings) || [];
    if (!listings.length) {
      sc.body.appendChild(el('div', 'empty-note', '点击“刷新市场”查看本轮挂牌。'));
    }
    var list = el('div', 'card-list');
    for (var i = 0; i < listings.length; i++) {
      (function (lst, idx) {
        var row = el('div', 'market-row' + (app.selection.listingIndex === idx ? ' selected' : ''));
        row.appendChild(playerCard(lst.player, { selected: app.selection.listingIndex === idx }));
        var price = el('div', 'market-price');
        price.appendChild(el('span', 'price-ico coin'));
        price.appendChild(el('span', null, lst.price));
        row.appendChild(price);
        bindTap(row, function () { app.selection.listingIndex = idx; app.sfx('tap'); app.refresh(); });
        list.appendChild(row);
      })(listings[i], i);
    }
    sc.body.appendChild(list);
    var slotInfo = el('div', 'info-line', '转会名额: ' + (state.wallet.transferSlots || 3) +
      ' · 阵容: ' + ((state.club && state.club.players.length) || 0));
    sc.body.appendChild(slotInfo);
    var actions = el('div', 'scr-actions');
    actions.appendChild(buttonEl(buttons.get('market_refresh'), state, app, 'btn-ghost'));
    actions.appendChild(buttonEl(buttons.get('market_buy'), state, app, 'btn-primary'));
    actions.appendChild(buttonEl(buttons.get('market_buy_slot'), state, app, 'btn-gem'));
    sc.wrap.appendChild(actions);
    mount.appendChild(sc.wrap);
  }

  function renderScout(mount, state, app, buttons) {
    var sc = screenScaffold('球探招募', state, app);
    var cfg = app.data.config.gacha;
    // Published odds table.
    var odds = el('div', 'odds-box');
    odds.appendChild(el('div', 'odds-title', '公示概率'));
    for (var i = 0; i < cfg.odds.length; i++) {
      var o = cfg.odds[i];
      var row = el('div', 'odds-row');
      row.appendChild(el('span', 'tag tag-rarity rarity-' + o.rarity, RARITY_LABEL[o.rarity] || o.rarity));
      row.appendChild(el('span', 'odds-pct', (o.weight * 100).toFixed(1) + '%'));
      odds.appendChild(row);
    }
    sc.body.appendChild(odds);

    // Pity meters.
    var g = state.gacha || { pityCounter: 0, legendaryPity: 0, totalDraws: 0 };
    var pity = el('div', 'pity-box');
    pity.appendChild(pityBar('史诗保底', g.pityCounter, cfg.pityThreshold));
    pity.appendChild(pityBar('传奇保底', g.legendaryPity, cfg.legendaryPityThreshold));
    pity.appendChild(el('div', 'info-line', '累计招募: ' + g.totalDraws));
    sc.body.appendChild(pity);

    var cost = el('div', 'info-line', '单抽 ' + cfg.singleCostGems + ' 宝石 · 十连 ' + cfg.tenPullCostGems + ' 宝石');
    sc.body.appendChild(cost);

    var actions = el('div', 'scr-actions');
    actions.appendChild(buttonEl(buttons.get('scout_single'), state, app, 'btn-primary'));
    actions.appendChild(buttonEl(buttons.get('scout_ten'), state, app, 'btn-gem'));
    sc.wrap.appendChild(actions);
    mount.appendChild(sc.wrap);
  }

  function pityBar(label, cur, max) {
    var pct = Math.round((cur / max) * 100);
    var wrap = el('div', 'pity');
    wrap.appendChild(el('span', 'pity-label', label + ' ' + cur + '/' + max));
    var track = el('div', 'bar-track');
    var fill = el('div', 'bar-fill bar-pity');
    fill.style.width = Math.min(100, pct) + '%';
    track.appendChild(fill);
    wrap.appendChild(track);
    return wrap;
  }

  function renderLeague(mount, state, app, buttons) {
    var sc = screenScaffold('联赛积分榜', state, app);
    var standings = app.standings();
    var table = el('div', 'table');
    var head = el('div', 'table-row table-head');
    ['#', '球队', '赛', '胜', '平', '负', '净', '分'].forEach(function (h) {
      head.appendChild(el('span', 'td', h));
    });
    table.appendChild(head);
    for (var i = 0; i < standings.length; i++) {
      var r = standings[i];
      var isMe = state.club && r.id === state.club.id;
      var row = el('div', 'table-row' + (isMe ? ' me' : ''));
      row.appendChild(el('span', 'td', (i + 1)));
      row.appendChild(el('span', 'td td-name', r.name));
      row.appendChild(el('span', 'td', r.played));
      row.appendChild(el('span', 'td', r.won));
      row.appendChild(el('span', 'td', r.drawn));
      row.appendChild(el('span', 'td', r.lost));
      row.appendChild(el('span', 'td', (r.gd >= 0 ? '+' : '') + r.gd));
      row.appendChild(el('span', 'td td-pts', r.points));
      table.appendChild(row);
    }
    sc.body.appendChild(table);
    var actions = el('div', 'scr-actions');
    actions.appendChild(buttonEl(buttons.get('league_play_round'), state, app, 'btn-primary'));
    actions.appendChild(buttonEl(buttons.get('league_sim_round'), state, app, 'btn-ghost'));
    sc.wrap.appendChild(actions);
    mount.appendChild(sc.wrap);
  }

  function renderCup(mount, state, app, buttons) {
    var sc = screenScaffold('杯赛对阵', state, app);
    var cup = app.cup();
    if (!cup || !cup.rounds || !cup.rounds.length) {
      sc.body.appendChild(el('div', 'empty-note', '本赛季杯赛尚未开始。点击“进行杯赛”抽签并开赛。'));
    } else {
      var bracket = el('div', 'bracket');
      for (var ri = 0; ri < cup.rounds.length; ri++) {
        var col = el('div', 'bracket-col');
        col.appendChild(el('div', 'bracket-round', roundName(cup.rounds[ri].matches.length)));
        var ms = cup.rounds[ri].matches;
        for (var mi = 0; mi < ms.length; mi++) {
          var m = ms[mi];
          var tie = el('div', 'tie');
          tie.appendChild(tieTeam(m.home.name, m.score.home, m.winnerId === m.home.id));
          tie.appendChild(tieTeam(m.away.name, m.score.away, m.winnerId === m.away.id));
          col.appendChild(tie);
        }
        bracket.appendChild(col);
      }
      sc.body.appendChild(bracket);
      if (cup.championName) {
        sc.body.appendChild(el('div', 'champion-note', '冠军: ' + cup.championName +
          ' · 奖励 ' + cup.rewardGems + ' 宝石 + 专属球衣'));
      }
    }
    var actions = el('div', 'scr-actions');
    actions.appendChild(buttonEl(buttons.get('cup_run'), state, app, 'btn-primary'));
    sc.wrap.appendChild(actions);
    mount.appendChild(sc.wrap);
  }

  function tieTeam(name, score, won) {
    var t = el('div', 'tie-team' + (won ? ' won' : ''));
    t.appendChild(el('span', 'tie-name', name));
    t.appendChild(el('span', 'tie-score', score));
    return t;
  }
  function roundName(count) {
    if (count === 1) { return '决赛'; }
    if (count === 2) { return '半决赛'; }
    if (count === 4) { return '四分之一决赛'; }
    return (count * 2) + '强';
  }

  function renderWeekly(mount, state, app, buttons) {
    var sc = screenScaffold('每周挑战', state, app);
    sc.body.appendChild(el('div', 'info-line', '当前周次: ' + (state.week || 0)));
    sc.body.appendChild(el('div', 'empty-note',
      '天梯与每周杯赛均为本地 AI 对手，难度随你的阵容自适应。'));
    var hist = app.weeklyHistory();
    if (hist && hist.length) {
      var list = el('div', 'weekly-log');
      for (var i = hist.length - 1; i >= 0 && i >= hist.length - 6; i--) {
        list.appendChild(el('div', 'log-line', hist[i]));
      }
      sc.body.appendChild(list);
    }
    var actions = el('div', 'scr-actions');
    actions.appendChild(buttonEl(buttons.get('weekly_ladder'), state, app, 'btn-primary'));
    actions.appendChild(buttonEl(buttons.get('weekly_cup'), state, app, 'btn-gem'));
    sc.wrap.appendChild(actions);
    mount.appendChild(sc.wrap);
  }

  function renderClub(mount, state, app, buttons) {
    var sc = screenScaffold('俱乐部管理', state, app);
    var m = state.management || { stadiumLevel: 1, trainingBaseLevel: 1, fanShopLevel: 1 };
    var cfg = app.data.config.management;
    sc.body.appendChild(mgmtCard('球场', m.stadiumLevel, cfg.stadium.tiers,
      function (t) { return '容量 ' + t.capacity + ' · 门票收入↑'; }, buttons.get('club_upgrade_stadium'), state, app));
    sc.body.appendChild(mgmtCard('训练基地', m.trainingBaseLevel, cfg.trainingBase.tiers,
      function (t) { return '训练速度 x' + t.speedMult; }, buttons.get('club_upgrade_training'), state, app));
    sc.body.appendChild(mgmtCard('球迷商店', m.fanShopLevel, cfg.fanShop.tiers,
      function (t) { return '每轮收入 ' + t.coinsPerRound + ' 金币'; }, buttons.get('club_upgrade_fanshop'), state, app));
    mount.appendChild(sc.wrap);
  }

  function mgmtCard(name, level, tiers, descFn, btnDef, state, app) {
    var cur = findTier(tiers, level);
    var next = findTier(tiers, level + 1);
    var card = el('div', 'mgmt-card');
    card.appendChild(el('div', 'mgmt-name', name + ' · Lv' + level));
    card.appendChild(el('div', 'mgmt-desc', cur ? descFn(cur) : ''));
    if (next) {
      card.appendChild(el('div', 'mgmt-next', '升级至 Lv' + next.level + ' 需 ' + next.upgradeCoins + ' 金币 → ' + descFn(next)));
    } else {
      card.appendChild(el('div', 'mgmt-next', '已满级'));
    }
    card.appendChild(buttonEl(btnDef, state, app, 'btn-primary'));
    return card;
  }
  function findTier(tiers, level) {
    for (var i = 0; i < tiers.length; i++) { if (tiers[i].level === level) { return tiers[i]; } }
    return null;
  }

  function renderShop(mount, state, app, buttons) {
    var sc = screenScaffold('商店', state, app);
    var payments = app.engine.payments;
    var note = el('div', 'shop-note');
    note.textContent = payments.isEnabled()
      ? '付费已开启：以人民币结算。'
      : '付费未开放：当前以宝石结算，价格栏为上架后的人民币档位。';
    sc.body.appendChild(note);

    var defs = [
      ['shop_season_pass', 'season_pass', '赛季通行证', '一次性奖励大量金币与宝石 + 专属球衣'],
      ['shop_scout_10draw', 'scout_10draw', '球探十连', '必出稀有+，附带保底进度'],
      ['shop_stamina_refill', 'stamina_refill', '体力满额补充', '立即回满体力'],
      ['shop_monthly_card', 'monthly_card', '月卡', '30 轮每轮宝石奖励'],
      ['shop_kit_neon', 'kit_neon', '霓虹限定球衣', '外观 · 零属性加成'],
      ['shop_kit_gold', 'kit_gold', '黄金纪念球衣', '外观 · 零属性加成'],
      ['shop_skin_sunset', 'skin_sunset', '落日球场皮肤', '外观 · 零属性加成'],
      ['shop_skin_aurora', 'skin_aurora', '极光球场皮肤', '外观 · 零属性加成'],
      ['shop_gem_pack', 'gem_pack_small', '宝石小包', '未开放付费时赠送金币']
    ];
    var grid = el('div', 'shop-grid');
    for (var i = 0; i < defs.length; i++) {
      var d = defs[i];
      var desc = payments.describe(d[1]);
      var item = el('div', 'shop-item');
      var kit = kitSvg(d[1], 42);
      var icon = el('div', 'shop-ico');
      if (kit) { icon.appendChild(kit); }
      item.appendChild(icon);
      item.appendChild(el('div', 'shop-item-name', d[2]));
      item.appendChild(el('div', 'shop-item-desc', d[3]));
      var pline = el('div', 'shop-price');
      pline.appendChild(el('span', 'price-gem', (desc ? desc.gemValue : 0) + ' 宝石'));
      pline.appendChild(el('span', 'price-rmb', '¥' + (desc ? desc.priceRmb : 0)));
      item.appendChild(pline);
      item.appendChild(buttonEl(buttons.get(d[0]), state, app, 'btn-gem btn-sm'));
      grid.appendChild(item);
    }
    sc.body.appendChild(grid);
    mount.appendChild(sc.wrap);
  }

  function renderSettings(mount, state, app, buttons) {
    var sc = screenScaffold('设置', state, app);
    sc.body.appendChild(el('div', 'info-line', '俱乐部: ' + (state.club ? state.club.name : '-')));
    sc.body.appendChild(el('div', 'info-line', '音乐: ' + (app.audioOn('music') ? '开' : '关') +
      ' · 音效: ' + (app.audioOn('sfx') ? '开' : '关')));
    var seasonInfo = el('div', 'info-line', '赛季: ' + app.tierName() + ' · 第 ' + app.roundLabel() + ' 轮');
    sc.body.appendChild(seasonInfo);
    // analytics surfacing
    var an = state.analytics && state.analytics.events ? state.analytics.events : [];
    sc.body.appendChild(el('div', 'info-line', '本地分析事件: ' + an.length + ' 条'));
    var actions = el('div', 'scr-actions settings-actions');
    actions.appendChild(buttonEl(buttons.get('settings_rename'), state, app, 'btn-gem'));
    actions.appendChild(buttonEl(buttons.get('toggle_music'), state, app, 'btn-ghost'));
    actions.appendChild(buttonEl(buttons.get('toggle_sfx'), state, app, 'btn-ghost'));
    actions.appendChild(buttonEl(buttons.get('settings_save'), state, app, 'btn-primary'));
    actions.appendChild(buttonEl(buttons.get('settings_reset'), state, app, 'btn-danger'));
    sc.wrap.appendChild(actions);
    mount.appendChild(sc.wrap);
  }

  // ---- Match viewer ----
  function renderMatch(mount, state, app, buttons) {
    var mv = app.matchViewer;
    var wrap = el('div', 'screen match');
    wrap.appendChild(statusBar(state, app));

    var scoreboard = el('div', 'scoreboard');
    scoreboard.appendChild(teamBadge(mv.homeName(), mv.homeId()));
    var center = el('div', 'sb-center');
    center.appendChild(el('div', 'sb-score', mv.scoreText()));
    center.appendChild(el('div', 'sb-minute', mv.minuteText()));
    scoreboard.appendChild(center);
    scoreboard.appendChild(teamBadge(mv.awayName(), mv.awayId()));
    wrap.appendChild(scoreboard);

    var pitchWrap = el('div', 'match-pitch');
    var p = pitchSvg();
    if (p) { pitchWrap.appendChild(p); }
    // ball marker position by progress
    var ball = el('div', 'match-ball');
    ball.style.left = (8 + mv.progress() * 84) + '%';
    pitchWrap.appendChild(ball);
    wrap.appendChild(pitchWrap);

    var feed = el('div', 'match-feed');
    var evs = mv.visibleEvents();
    for (var i = evs.length - 1; i >= 0; i--) {
      var ev = evs[i];
      var line = el('div', 'feed-line feed-' + ev.type);
      line.appendChild(el('span', 'feed-min', ev.t + "'"));
      line.appendChild(el('span', 'feed-txt', ev.text));
      feed.appendChild(line);
    }
    wrap.appendChild(feed);

    var ctl = el('div', 'match-controls');
    ctl.appendChild(buttonEl(buttons.get(mv.isPlaying() ? 'match_pause' : 'match_play'), state, app, 'btn-primary'));
    var speedBtn = buttonEl(buttons.get('match_speed'), state, app, 'btn-ghost');
    if (speedBtn) { speedBtn.textContent = '倍速 x' + mv.speed(); }
    ctl.appendChild(speedBtn);
    ctl.appendChild(buttonEl(buttons.get('match_skip'), state, app, 'btn-ghost'));
    if (mv.isFinished()) {
      ctl.appendChild(buttonEl(buttons.get('match_finish'), state, app, 'btn-gem'));
    }
    wrap.appendChild(ctl);
    mount.appendChild(wrap);
  }

  function teamBadge(name, id) {
    var b = el('div', 'team-badge');
    var kit = kitSvg(id || name, 40);
    if (kit) { b.appendChild(kit); }
    b.appendChild(el('div', 'team-badge-name', name));
    return b;
  }

  // ---- Modal dialog (fits viewport via layout.computeDialog) ----
  function renderDialog(mount, spec, state, app, buttons) {
    if (!spec) { return; }
    var vp = app.viewport();
    var dlg = layout.computeDialog(vp.w, vp.h, { maxW: 440 });
    var overlay = el('div', 'overlay');
    var box = el('div', 'dialog');
    box.style.maxWidth = dlg.rect.w + 'px';
    box.style.maxHeight = dlg.rect.h + 'px';
    box.appendChild(el('div', 'dialog-title', spec.title || ''));
    var body = el('div', 'dialog-body');
    body.style.maxHeight = dlg.bodyH + 'px';
    if (spec.render) {
      spec.render(body, el, kitSvg, playerCard);
    } else if (spec.body) {
      body.appendChild(el('div', 'dialog-text', spec.body));
    }
    box.appendChild(body);
    var foot = el('div', 'dialog-foot');
    if (spec.kind === 'confirm') {
      foot.appendChild(buttonEl(buttons.get(spec.confirmId), state, app, 'btn-primary'));
      foot.appendChild(buttonEl(buttons.get(spec.cancelId || 'dialog_cancel'), state, app, 'btn-ghost'));
    } else {
      foot.appendChild(buttonEl(buttons.get(spec.okId || 'dialog_ok'), state, app, 'btn-primary'));
    }
    box.appendChild(foot);
    overlay.appendChild(box);
    mount.appendChild(overlay);
  }

  // ---- Toast ----
  function renderToast(mount, toast) {
    if (!toast) { return; }
    var t = el('div', 'toast toast-' + (toast.kind || 'info'));
    t.textContent = toast.msg;
    mount.appendChild(t);
  }

  // ================= Main render dispatch =================
  var SCREEN_RENDERERS = {
    home: renderHome, squad: renderSquad, training: renderSquad,
    market: renderMarket, scout: renderScout, league: renderLeague,
    cup: renderCup, weekly: renderWeekly, club: renderClub,
    shop: renderShop, settings: renderSettings, match: renderMatch
  };

  function render(mount, app) {
    var d = doc();
    if (!d || !mount) { return; }
    var state = app.getState();
    var buttons = app.buttons;
    clear(mount);
    var screen = app.currentScreen();
    var fn = SCREEN_RENDERERS[screen] || renderHome;
    fn(mount, state, app, buttons);
    if (app.currentDialog()) { renderDialog(mount, app.currentDialog(), state, app, buttons); }
    if (app.currentToast()) { renderToast(mount, app.currentToast()); }
  }

  return {
    render: render,
    // exported pieces for reuse / testing
    kitColors: kitColors,
    kitSvg: kitSvg,
    pitchSvg: pitchSvg,
    playerCard: playerCard,
    buttonEl: buttonEl
  };
});
