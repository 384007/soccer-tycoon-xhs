/*
 * leagues.js - League content (pure data) for the 5-tier ladder.
 *
 * Five tiers, ten teams each. Every team is a fictional LOCAL AI club with a
 * strength profile. There is NO real-player data and NO online multiplayer
 * anywhere; all opponents are deterministic local AI generated from these
 * profiles plus a seed. Adding a league/tier is a DATA-ONLY change.
 *
 * Team strength profile fields:
 *   id        stable id
 *   name      fictional club name
 *   strength  overall team strength baseline (used to derive AI squad)
 *   attack    attacking bias 0..1
 *   defense   defensive bias 0..1
 */
(function (root, factory) {
  'use strict';
  var mod = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = mod;
  } else {
    root.GT = root.GT || {};
    root.GT.leagues = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function team(id, name, strength, attack, defense) {
    return { id: id, name: name, strength: strength, attack: attack, defense: defense };
  }

  // Five tiers from amateur streets up to the world legends league.
  var tiers = [
    {
      id: 'tier_street',
      name: '街头联赛',
      nameEn: 'Street League',
      strengthBand: [48, 60],
      teams: [
        team('st_01', '巷口野马', 50, 0.55, 0.45),
        team('st_02', '水泥地狼群', 52, 0.50, 0.52),
        team('st_03', '夜灯脚斗士', 49, 0.58, 0.42),
        team('st_04', '铁门闪电', 54, 0.48, 0.55),
        team('st_05', '废墟先锋', 51, 0.53, 0.48),
        team('st_06', '街角旋风', 53, 0.56, 0.46),
        team('st_07', '涂鸦飞人', 48, 0.60, 0.40),
        team('st_08', '栏杆突击队', 55, 0.47, 0.57),
        team('st_09', '斜阳射手', 50, 0.57, 0.44),
        team('st_10', '窄巷铁卫', 56, 0.44, 0.60)
      ]
    },
    {
      id: 'tier_city',
      name: '城市联赛',
      nameEn: 'City League',
      strengthBand: [58, 70],
      teams: [
        team('ci_01', '滨江竞技', 60, 0.54, 0.47),
        team('ci_02', '高架骑士', 62, 0.52, 0.50),
        team('ci_03', '中央车站队', 59, 0.57, 0.44),
        team('ci_04', '霓虹门将', 64, 0.49, 0.56),
        team('ci_05', '环路快车', 61, 0.55, 0.46),
        team('ci_06', '钟楼勇士', 63, 0.53, 0.49),
        team('ci_07', '港口风暴', 58, 0.59, 0.42),
        team('ci_08', '天桥铁人', 66, 0.47, 0.58),
        team('ci_09', '广场斗牛', 60, 0.56, 0.45),
        team('ci_10', '地铁闪光', 67, 0.45, 0.61)
      ]
    },
    {
      id: 'tier_national',
      name: '全国联赛',
      nameEn: 'National League',
      strengthBand: [68, 80],
      teams: [
        team('na_01', '长城雄狮', 70, 0.55, 0.48),
        team('na_02', '黄河之翼', 72, 0.53, 0.51),
        team('na_03', '东海龙骑', 69, 0.58, 0.45),
        team('na_04', '昆仑铁壁', 74, 0.49, 0.57),
        team('na_05', '京畿飓风', 71, 0.56, 0.47),
        team('na_06', '岭南猎豹', 73, 0.54, 0.50),
        team('na_07', '塞北劲旅', 68, 0.60, 0.43),
        team('na_08', '江南铁卫', 76, 0.48, 0.59),
        team('na_09', '天府电锋', 70, 0.57, 0.46),
        team('na_10', '平原堡垒', 77, 0.46, 0.62)
      ]
    },
    {
      id: 'tier_continental',
      name: '大陆联赛',
      nameEn: 'Continental League',
      strengthBand: [78, 88],
      teams: [
        team('co_01', '欧陆先锋', 80, 0.56, 0.49),
        team('co_02', '阿尔卑斯之鹰', 82, 0.54, 0.52),
        team('co_03', '地中海浪潮', 79, 0.59, 0.46),
        team('co_04', '北境堡垒', 84, 0.50, 0.58),
        team('co_05', '莱茵铁骑', 81, 0.57, 0.48),
        team('co_06', '伊比利亚风', 83, 0.55, 0.51),
        team('co_07', '多瑙河闪电', 78, 0.61, 0.44),
        team('co_08', '斯拉夫铁壁', 85, 0.49, 0.60),
        team('co_09', '高卢雄鸡', 80, 0.58, 0.47),
        team('co_10', '亚平宁壁垒', 86, 0.47, 0.63)
      ]
    },
    {
      id: 'tier_world',
      name: '世界传奇联赛',
      nameEn: 'World Legends League',
      strengthBand: [86, 95],
      teams: [
        team('wo_01', '银河传奇', 88, 0.57, 0.50),
        team('wo_02', '苍穹王朝', 90, 0.55, 0.53),
        team('wo_03', '赤道飓风', 87, 0.60, 0.47),
        team('wo_04', '永恒之壁', 92, 0.51, 0.59),
        team('wo_05', '极光战舰', 89, 0.58, 0.49),
        team('wo_06', '黄金时代', 91, 0.56, 0.52),
        team('wo_07', '闪电帝国', 86, 0.62, 0.45),
        team('wo_08', '钢铁意志', 93, 0.50, 0.61),
        team('wo_09', '星辰远征', 88, 0.59, 0.48),
        team('wo_10', '不朽军团', 95, 0.48, 0.64)
      ]
    }
  ];

  function getTier(index) {
    if (index < 0 || index >= tiers.length) {
      return null;
    }
    return tiers[index];
  }

  function tierCount() {
    return tiers.length;
  }

  function getTeam(tierIndex, teamId) {
    var t = getTier(tierIndex);
    if (!t) { return null; }
    for (var i = 0; i < t.teams.length; i++) {
      if (t.teams[i].id === teamId) { return t.teams[i]; }
    }
    return null;
  }

  return {
    tiers: tiers,
    getTier: getTier,
    tierCount: tierCount,
    getTeam: getTeam
  };
});
