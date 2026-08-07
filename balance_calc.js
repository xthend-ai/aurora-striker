// balance_calc.js — 极光战机数值平衡测算（调参工具，不进部署）
// 基于 index.html 真实公式计算：六弹种 DPS / 敌人 TTK / BOSS 战时长 / 掉落期望
// 运行: node balance_calc.js   （v016 弹种切换系统版）
'use strict';

const BASE_W = 900, BASE_H = 1600;

// ---- 敌人配置（与 index.html 一致：基础兵 ×6，坦克/精英 ×10）----
const ENEMY_TYPES = {
  scout:    { hp: 12,  r: 15, score: 100,  speed: 300, fire: 0 },
  zigzag:   { hp: 18,  r: 17, score: 150,  speed: 260, fire: 0 },
  shooter:  { hp: 30,  r: 19, score: 200,  speed: 150, fire: 1 },
  suicide:  { hp: 12,  r: 15, score: 130,  speed: 460, fire: 0 },
  tank:     { hp: 160, r: 26, score: 500,  speed: 60,  fire: 1 },
  elite:    { hp: 400, r: 30, score: 1200, speed: 120, fire: 2 },
};

// ---- 六弹种（与 index.html BULLETS 一致）----
const BULLETS = [
  { name: '脉冲',     kind: 0, hue: 195, desc: '直射扇形' },
  { name: '蜂群守卫', kind: 2, hue: 130, desc: '追踪弹跳' },
  { name: '裂变核心', kind: 3, hue: 45,  desc: '核爆溅射' },
  { name: '月轮回旋', kind: 4, hue: 320, desc: '分裂切割' },
  { name: '噬星之矛', kind: 1, hue: 280, desc: '贯穿加速' },
  { name: '幻影刃',   kind: 5, hue: 25,  desc: '后射追踪' },
];

// 弹种单发总伤害（按等级）——与 index.html Player.fire() 一致（v016.1：伤害曲线 0.11，裂变 ×2.0）
function perShot(idx, lv) {
  const dmg = 1 + (lv - 1) * 0.11;
  const n2 = lv >= 7 ? 3 : lv >= 4 ? 2 : 1;
  switch (idx) {
    case 0: { const fan = Math.min(5, Math.ceil(lv / 2)); return fan * dmg; }   // 脉冲
    case 1: return n2 * dmg;                                                     // 蜂群
    case 2: return n2 * dmg * 2.0;                                               // 裂变
    case 3: return n2 * dmg;                                                     // 月轮
    case 4: return n2 * dmg * 1.1;                                               // 星矛
    case 5: return n2 * dmg;                                                     // 幻影
  }
  return 0;
}
function bulletDPS(idx, lv) {
  const cd = Math.max(0.08, Math.min(0.16, 0.16 - (lv - 1) * 0.009));
  return perShot(idx, lv) / cd;
}

// 破甲等效（钢铁壁垒 special4：仅星矛 kind1 / 裂变 kind3 足额，其余 ×0.4）
function armorDPS(idx, lv) {
  const kind = BULLETS[idx].kind;
  if (kind === 1 || kind === 3) return bulletDPS(idx, lv);
  return bulletDPS(idx, lv) * 0.4;
}

function hpMult(wave) { return 1 + (wave - 1) * 0.07; }

const LEVELS = [
  { name: '灰烬荒原', boss: { name: '炎魔·伊格尼斯', hp: 800,   special: 0 } },
  { name: '极寒冰原', boss: { name: '霜后·葛兰',   hp: 1000,  special: 1 } },
  { name: '雷霆高地', boss: { name: '雷皇·伏尔特', hp: 1300,  special: 2 } },
  { name: '剧毒沼泽', boss: { name: '蚺皇·薇珀',   hp: 1700,  special: 3 } },
  { name: '钢铁壁垒', boss: { name: '督军·泰坦',   hp: 2100,  special: 4 } },
  { name: '幻影回廊', boss: { name: '魅影·诺克斯', hp: 2700,  special: 5 } },
  { name: '虚空裂隙', boss: { name: '吞噬者·厄瑞', hp: 3500,  special: 6 } },
  { name: '奇点神域', boss: { name: '奇点·欧米伽', hp: 4500,  special: 7 } },
];

console.log('===== 六弹种 DPS（单目标，不含追踪/AOE/贯穿/分裂加成）=====');
for (let i = 0; i < BULLETS.length; i++) {
  const row = [1, 4, 7, 9].map(lv => `Lv${lv}:${bulletDPS(i, lv).toFixed(0)}`).join('  ');
  const armor9 = armorDPS(i, 9).toFixed(0);
  console.log(`${BULLETS[i].name.padEnd(8)} ${row}  破甲Lv9:${armor9}`);
}

console.log('\n===== 敌人 TTK（秒，当前弹种 Lv5 / Lv9）=====');
for (const [t, c] of Object.entries(ENEMY_TYPES)) {
  const best5 = Math.min(...BULLETS.map((_, i) => c.hp / bulletDPS(i, 5)));
  const best9 = Math.min(...BULLETS.map((_, i) => c.hp / bulletDPS(i, 9)));
  console.log(`${t.padEnd(8)} hp=${String(c.hp).padEnd(4)} 最佳弹种Lv5:${best5.toFixed(1)}s  Lv9:${best9.toFixed(1)}s`);
}

console.log('\n===== BOSS 战时长（假设当前弹种 Lv9，秒）=====');
LEVELS.forEach((L, i) => {
  let best = Infinity, bestName = '';
  for (let b = 0; b < BULLETS.length; b++) {
    const dps = L.boss.special === 4 ? armorDPS(b, 9) : bulletDPS(b, 9);
    const t = L.boss.hp / dps;
    if (t < best) { best = t; bestName = BULLETS[b].name; }
  }
  console.log(`L${i + 1} ${L.boss.name.padEnd(10)} hp=${String(L.boss.hp).padEnd(5)} 最优弹种 ${bestName} ≈ ${best.toFixed(0)}s`);
});

console.log('\n===== 关卡难度系数（v020：L1=30%，每关+10%，L8=100%）=====');
for (let L = 1; L <= 8; L++) {
  const lm = 0.3 + (L - 1) * 0.1;
  console.log(`L${L}: 系数=${lm.toFixed(1)}  scout实际=${Math.round(12 * lm)}  tank实际=${Math.round(160 * lm)}  elite实际=${Math.round(400 * lm)}`);
}

console.log('\n===== 波次血量乘数（后期敌人实际 HP）=====');
for (const wave of [1, 8, 16, 24, 32]) {
  const m = hpMult(wave);
  console.log(`wave${String(wave).padStart(2)}: 乘数=${m.toFixed(2)}  scout=${Math.round(12 * m)}  tank=${Math.round(160 * m)}  elite=${Math.round(400 * m)}`);
}

console.log('\n===== 火力补偿（v033：满级敌机不瞬秒）=====');
// 敌人实际 HP = 基础 × 关卡系数(0.3+L×0.1) × 波次乘数 × 难度 × (1 + max(0, avgLv-6)×0.35)
for (const avgLv of [1, 6, 7, 8, 9]) {
  const surge = Math.max(0, avgLv - 6) * 0.35;
  const l8 = (0.3 + 7 * 0.1) * hpMult(20) * (1 + surge);   // 第 8 关 wave20
  console.log(`avgLv${avgLv}: 补偿=×${(1 + surge).toFixed(2)}  第8关wave20 scout=${Math.round(12 * l8)}  tank=${Math.round(160 * l8)}`);
}

console.log('\n===== 掉落期望（每关 3 杂兵波）=====');
function waveEnemyCount(level, n) {
  let c = Math.round(4 + level * 1.2 + n * 0.7);
  if (level >= 1 || n >= 2) c += Math.round(2 + level * 0.5 + n * 0.5);
  if (level >= 1 && n >= 2) c += Math.min(2 + level + Math.floor(n / 2), 7);
  if (level >= 2 && n >= 2) c += Math.round((level + n) * 0.6);
  if (level >= 3 && n >= 3) c += Math.max(1, Math.floor((level + n - 3) / 2));
  if (level >= 4 && n >= 3) c += 1 + Math.floor((level + n - 4) / 5);
  if (level >= 1) c += Math.round(2 + level * 0.6 + n * 0.5); // 背后偷袭组
  if (level >= 3 && n >= 2) c += 1;
  return c;
}
for (let L = 1; L <= 8; L++) {
  let total = 0;
  for (let n = 1; n <= 3; n++) total += waveEnemyCount(L - 1, n);
  total += 2 + Math.min(L - 1, 4);
  const g = Math.floor(total / 10);                       // 每10杀必掉（W/U 交替）
  const w = total * 0.10, u = total * 0.08;               // 随机 W 10% / U 8%
  console.log(`L${L}: 击杀≈${total}  保底W/U=${g}  随机W≈${w.toFixed(1)}  U≈${u.toFixed(1)}`);
}
let cumW = 0, cumU = 0;
for (let L = 1; L <= 8; L++) {
  let total = 0;
  for (let n = 1; n <= 3; n++) total += waveEnemyCount(L - 1, n);
  total += 2 + Math.min(L - 1, 4);
  cumW += Math.floor(total / 10) / 2 + total * 0.10;
  cumU += Math.floor(total / 10) / 2 + total * 0.08;
  console.log(`到第${L}关结束：累计 W(切换)≈${cumW.toFixed(0)}  U(升级)≈${cumU.toFixed(0)}（单弹种满级需 8 个 U）`);
}
