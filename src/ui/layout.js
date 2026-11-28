/*
 * layout.js - Pure, DOM-free responsive layout math + small CSS helpers.
 *
 * The critical export is computeLayout(viewportW, viewportH): a PURE function
 * that returns the rects and visibility of the critical UI regions for a given
 * viewport. The FEAT-003 adaptation probe calls this in headless Node (no
 * browser) to assert that nothing important overflows off-screen across the 8
 * probe sizes (320x568 .. 430x932).
 *
 * The home screen is modelled as a vertical stack that MUST fit one viewport
 * with no scrolling: a top status bar (wallet), a hero/pitch band, a grid of
 * navigation tiles, and a bottom action bar. computeLayout proves the stack
 * fits by construction (it clamps the hero band so the sum never exceeds the
 * viewport height) and reports a `fits` flag plus per-region rects.
 *
 * UMD-ish wrapper: attaches to window.GT.layout in the browser and is
 * require()-able in Node. No browser globals are touched at module scope.
 */
(function (root, factory) {
  'use strict';
  var mod = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = mod;
  } else {
    root.GT = root.GT || {};
    root.GT.layout = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  // Safe-area insets we assume for notched phones (kept small + deterministic).
  var SAFE_TOP = 8;
  var SAFE_BOTTOM = 10;

  // Compute the home-screen vertical stack for a given viewport.
  // Returns region rects {x,y,w,h}, a nav grid spec, and a `fits` flag.
  function computeLayout(viewportW, viewportH) {
    var w = Math.max(240, Math.floor(viewportW || 0));
    var h = Math.max(360, Math.floor(viewportH || 0));

    var padX = w < 360 ? 8 : 12;
    var contentW = w - padX * 2;

    // Fixed-height bands. The hero band flexes to absorb the remainder so the
    // total never exceeds h (guaranteeing no-scroll by construction).
    var statusH = clamp(Math.round(h * 0.085), 44, 64);
    var navRows = 3;
    var navCols = 3;
    var gap = w < 360 ? 6 : 8;
    // Each nav tile is square-ish; derive tile height from available width.
    var tileW = Math.floor((contentW - gap * (navCols - 1)) / navCols);
    var tileH = clamp(Math.round(tileW * 0.82), 54, 96);
    var navH = tileH * navRows + gap * (navRows - 1);

    var actionH = clamp(Math.round(h * 0.09), 48, 68);

    var vGap = w < 360 ? 6 : 8;
    var topY = SAFE_TOP;

    // Remaining space for the hero/pitch band after the fixed bands + gaps.
    var usedFixed = statusH + navH + actionH + vGap * 3 + SAFE_TOP + SAFE_BOTTOM;
    var heroH = h - usedFixed;
    // Clamp hero so the layout always fits; if space is tight shrink nav gaps
    // handled above, but guarantee a minimum hero band and recompute fit.
    var heroMin = 90;
    if (heroH < heroMin) {
      // Reclaim space by trimming the nav tiles height.
      var deficit = heroMin - heroH;
      var trimPerRow = Math.ceil(deficit / navRows);
      tileH = Math.max(44, tileH - trimPerRow);
      navH = tileH * navRows + gap * (navRows - 1);
      usedFixed = statusH + navH + actionH + vGap * 3 + SAFE_TOP + SAFE_BOTTOM;
      heroH = h - usedFixed;
    }
    heroH = Math.max(0, heroH);

    var status = { x: padX, y: topY, w: contentW, h: statusH };
    var hero = { x: padX, y: status.y + status.h + vGap, w: contentW, h: heroH };
    var nav = { x: padX, y: hero.y + hero.h + vGap, w: contentW, h: navH };
    var action = { x: padX, y: nav.y + nav.h + vGap, w: contentW, h: actionH };

    var bottomEdge = action.y + action.h + SAFE_BOTTOM;
    var fits = bottomEdge <= h && heroH >= 0 && hero.h >= 60;

    // Nav tile rects (left-to-right, top-to-bottom).
    var tiles = [];
    for (var r = 0; r < navRows; r++) {
      for (var c = 0; c < navCols; c++) {
        tiles.push({
          index: r * navCols + c,
          x: nav.x + c * (tileW + gap),
          y: nav.y + r * (tileH + gap),
          w: tileW,
          h: tileH
        });
      }
    }

    return {
      viewport: { w: w, h: h },
      padX: padX,
      regions: { status: status, hero: hero, nav: nav, action: action },
      nav: { rows: navRows, cols: navCols, gap: gap, tileW: tileW, tileH: tileH, tiles: tiles },
      bottomEdge: bottomEdge,
      fits: fits
    };
  }

  // Compute a centered modal/popup rect that always fits within the viewport
  // with margins, so popup buttons are tappable without scrolling. Returns the
  // dialog rect plus the max content height available for its body.
  function computeDialog(viewportW, viewportH, opts) {
    opts = opts || {};
    var w = Math.max(240, Math.floor(viewportW || 0));
    var h = Math.max(360, Math.floor(viewportH || 0));
    var marginX = w < 360 ? 12 : 18;
    var marginY = Math.max(16, Math.round(h * 0.06));
    var dialogW = Math.min(opts.maxW || 460, w - marginX * 2);
    var dialogH = h - marginY * 2;
    var headerH = 48;
    var footerH = opts.hasFooter === false ? 0 : 60;
    var bodyH = dialogH - headerH - footerH;
    var x = Math.round((w - dialogW) / 2);
    var y = marginY;
    return {
      rect: { x: x, y: y, w: dialogW, h: dialogH },
      headerH: headerH,
      footerH: footerH,
      bodyH: Math.max(0, bodyH),
      fits: (dialogH <= h) && (bodyH >= 0)
    };
  }

  // Set the --vh custom property so CSS can use real viewport height on mobile
  // (works around mobile browser 100vh issues). Browser-only; guarded.
  function applyViewportVar(doc, win) {
    try {
      var d = doc || (typeof document !== 'undefined' ? document : null);
      var wnd = win || (typeof window !== 'undefined' ? window : null);
      if (!d || !wnd || !d.documentElement) { return; }
      var vh = wnd.innerHeight * 0.01;
      d.documentElement.style.setProperty('--vh', vh + 'px');
      d.documentElement.style.setProperty('--vw', (wnd.innerWidth * 0.01) + 'px');
    } catch (e) { /* no-op in headless */ }
  }

  // The 8 adaptation-probe viewports (shared with FEAT-003 for consistency).
  var PROBE_VIEWPORTS = [
    { w: 320, h: 568 }, { w: 360, h: 640 }, { w: 375, h: 667 },
    { w: 390, h: 844 }, { w: 393, h: 852 }, { w: 412, h: 915 },
    { w: 414, h: 896 }, { w: 430, h: 932 }
  ];

  return {
    computeLayout: computeLayout,
    computeDialog: computeDialog,
    applyViewportVar: applyViewportVar,
    PROBE_VIEWPORTS: PROBE_VIEWPORTS
  };
});
