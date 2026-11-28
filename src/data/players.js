/*
 * players.js - Collectible player roster (content, pure data).
 *
 * 60+ fictional players across four position groups GK/DF/MF/FW.
 * Everything is deterministic: the roster is a fixed data array authored by
 * hand (no randomness, no Date). Adding players is a DATA-ONLY change.
 *
 * Every name is fictional. No real players are represented anywhere.
 *
 * Fields per player:
 *   id           stable unique string id
 *   name         display name (fictional)
 *   position     one of GK / DF / MF / FW
 *   baseRating   starting overall rating (integer)
 *   growthCurve  rating gained per training level (float)
 *   stamina      max stamina contribution / fitness (integer)
 *   morale       starting morale 0..100
 *   rarity       common / rare / epic / legendary
 *   material     position-specific upgrade material type
 */
(function (root, factory) {
  'use strict';
  var mod = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = mod;
  } else {
    root.GT = root.GT || {};
    root.GT.players = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Upgrade material type per position (position-specific).
  var MATERIAL = {
    GK: 'gloves',
    DF: 'shinpad',
    MF: 'playmaker_badge',
    FW: 'golden_boot'
  };

  // Rarity -> growth curve baseline (higher rarity grows faster/higher).
  // Authored constants, not random.
  function mk(id, name, position, baseRating, rarity, growthCurve, stamina, morale) {
    return {
      id: id,
      name: name,
      position: position,
      baseRating: baseRating,
      rarity: rarity,
      growthCurve: growthCurve,
      stamina: stamina,
      morale: morale,
      material: MATERIAL[position]
    };
  }

  // --- Roster: 64 players (16 per position group) ---
  var roster = [
    // ===== Goalkeepers (GK) =====
    mk('gk_01', '铁闸·守望', 'GK', 58, 'common', 1.4, 90, 70),
    mk('gk_02', '石墙·安稳', 'GK', 55, 'common', 1.3, 88, 68),
    mk('gk_03', '飞猫·敏捷', 'GK', 62, 'rare', 1.8, 92, 72),
    mk('gk_04', '门神·冷静', 'GK', 66, 'rare', 2.0, 93, 74),
    mk('gk_05', '长臂·封堵', 'GK', 70, 'epic', 2.4, 95, 76),
    mk('gk_06', '天幕·不破', 'GK', 74, 'epic', 2.6, 96, 78),
    mk('gk_07', '极地·零封', 'GK', 80, 'legendary', 3.0, 98, 82),
    mk('gk_08', '时间·凝固', 'GK', 83, 'legendary', 3.2, 99, 84),
    mk('gk_09', '稳如·泰山', 'GK', 57, 'common', 1.4, 89, 69),
    mk('gk_10', '扑救·本能', 'GK', 60, 'common', 1.5, 90, 70),
    mk('gk_11', '反应·闪电', 'GK', 64, 'rare', 1.9, 91, 73),
    mk('gk_12', '指挥·塔台', 'GK', 68, 'rare', 2.1, 92, 75),
    mk('gk_13', '扇形·覆盖', 'GK', 72, 'epic', 2.5, 95, 77),
    mk('gk_14', '神经·稳定', 'GK', 76, 'epic', 2.7, 96, 79),
    mk('gk_15', '传奇·之壁', 'GK', 82, 'legendary', 3.1, 98, 83),
    mk('gk_16', '不眠·之眼', 'GK', 85, 'legendary', 3.3, 99, 85),

    // ===== Defenders (DF) =====
    mk('df_01', '磐石·拦截', 'DF', 56, 'common', 1.4, 86, 70),
    mk('df_02', '铁血·后腰', 'DF', 54, 'common', 1.3, 85, 68),
    mk('df_03', '风之·边卫', 'DF', 61, 'rare', 1.8, 88, 72),
    mk('df_04', '堡垒·中坚', 'DF', 65, 'rare', 2.0, 89, 73),
    mk('df_05', '飞翼·助攻', 'DF', 69, 'epic', 2.3, 90, 75),
    mk('df_06', '清道·大师', 'DF', 73, 'epic', 2.6, 91, 77),
    mk('df_07', '钢铁·长城', 'DF', 79, 'legendary', 2.9, 94, 81),
    mk('df_08', '无懈·防线', 'DF', 82, 'legendary', 3.1, 95, 83),
    mk('df_09', '盯人·专家', 'DF', 57, 'common', 1.4, 86, 69),
    mk('df_10', '扫荡·机器', 'DF', 59, 'common', 1.5, 87, 70),
    mk('df_11', '插上·利刃', 'DF', 63, 'rare', 1.9, 88, 72),
    mk('df_12', '制空·权威', 'DF', 67, 'rare', 2.1, 89, 74),
    mk('df_13', '预判·鹰眼', 'DF', 71, 'epic', 2.4, 91, 76),
    mk('df_14', '沉稳·后场', 'DF', 75, 'epic', 2.7, 92, 78),
    mk('df_15', '不败·脊梁', 'DF', 81, 'legendary', 3.0, 94, 82),
    mk('df_16', '绝境·回追', 'DF', 84, 'legendary', 3.2, 95, 84),

    // ===== Midfielders (MF) =====
    mk('mf_01', '节拍·组织', 'MF', 57, 'common', 1.5, 84, 71),
    mk('mf_02', '穿针·引线', 'MF', 55, 'common', 1.4, 83, 69),
    mk('mf_03', '引擎·中场', 'MF', 62, 'rare', 1.9, 86, 73),
    mk('mf_04', '节奏·掌控', 'MF', 66, 'rare', 2.1, 87, 74),
    mk('mf_05', '手术·直塞', 'MF', 70, 'epic', 2.5, 88, 76),
    mk('mf_06', '全能·发动', 'MF', 74, 'epic', 2.7, 89, 78),
    mk('mf_07', '大师·调度', 'MF', 80, 'legendary', 3.1, 92, 82),
    mk('mf_08', '时空·编织', 'MF', 83, 'legendary', 3.3, 93, 84),
    mk('mf_09', '抢断·先锋', 'MF', 56, 'common', 1.4, 84, 70),
    mk('mf_10', '覆盖·肺活', 'MF', 60, 'common', 1.6, 85, 71),
    mk('mf_11', '远射·冷箭', 'MF', 64, 'rare', 2.0, 86, 73),
    mk('mf_12', '视野·开阔', 'MF', 68, 'rare', 2.2, 87, 75),
    mk('mf_13', '前插·幽灵', 'MF', 72, 'epic', 2.5, 88, 77),
    mk('mf_14', '节拍·大脑', 'MF', 76, 'epic', 2.8, 89, 79),
    mk('mf_15', '传奇·指挥官', 'MF', 82, 'legendary', 3.2, 92, 83),
    mk('mf_16', '绝杀·助攻王', 'MF', 85, 'legendary', 3.4, 93, 85),

    // ===== Forwards (FW) =====
    mk('fw_01', '尖刀·突击', 'FW', 58, 'common', 1.6, 82, 72),
    mk('fw_02', '抢点·门前', 'FW', 56, 'common', 1.5, 81, 70),
    mk('fw_03', '闪电·边锋', 'FW', 63, 'rare', 2.0, 84, 74),
    mk('fw_04', '支点·中锋', 'FW', 67, 'rare', 2.2, 85, 75),
    mk('fw_05', '冷静·终结', 'FW', 71, 'epic', 2.6, 86, 77),
    mk('fw_06', '双足·神射', 'FW', 75, 'epic', 2.8, 87, 79),
    mk('fw_07', '禁区·之王', 'FW', 81, 'legendary', 3.2, 90, 83),
    mk('fw_08', '破门·机器', 'FW', 84, 'legendary', 3.4, 91, 85),
    mk('fw_09', '灵巧·盘带', 'FW', 57, 'common', 1.5, 82, 71),
    mk('fw_10', '速度·猎手', 'FW', 61, 'common', 1.7, 83, 72),
    mk('fw_11', '头槌·重炮', 'FW', 65, 'rare', 2.1, 84, 74),
    mk('fw_12', '爆发·杀机', 'FW', 69, 'rare', 2.3, 85, 76),
    mk('fw_13', '鬼魅·跑位', 'FW', 73, 'epic', 2.6, 86, 78),
    mk('fw_14', '致命·一击', 'FW', 77, 'epic', 2.9, 87, 80),
    mk('fw_15', '传奇·金靴', 'FW', 83, 'legendary', 3.3, 90, 84),
    mk('fw_16', '不朽·射手', 'FW', 86, 'legendary', 3.5, 91, 86)
  ];

  // Build a mutable player INSTANCE from a roster template.
  // level defaults to 0. Rating at a given level = baseRating + growth*level.
  function buildInstance(template, level) {
    var lv = (typeof level === 'number' && level > 0) ? Math.floor(level) : 0;
    return {
      id: template.id,
      name: template.name,
      position: template.position,
      rarity: template.rarity,
      material: template.material,
      baseRating: template.baseRating,
      growthCurve: template.growthCurve,
      level: lv,
      rating: ratingAtLevel(template, lv),
      staminaMax: template.stamina,
      stamina: template.stamina,
      morale: template.morale
    };
  }

  function ratingAtLevel(template, level) {
    return Math.round(template.baseRating + template.growthCurve * level);
  }

  function getById(id) {
    for (var i = 0; i < roster.length; i++) {
      if (roster[i].id === id) {
        return roster[i];
      }
    }
    return null;
  }

  function byPosition(position) {
    return roster.filter(function (p) { return p.position === position; });
  }

  function byRarity(rarity) {
    return roster.filter(function (p) { return p.rarity === rarity; });
  }

  return {
    MATERIAL: MATERIAL,
    roster: roster,
    positions: ['GK', 'DF', 'MF', 'FW'],
    rarities: ['common', 'rare', 'epic', 'legendary'],
    buildInstance: buildInstance,
    ratingAtLevel: ratingAtLevel,
    getById: getById,
    byPosition: byPosition,
    byRarity: byRarity
  };
});
