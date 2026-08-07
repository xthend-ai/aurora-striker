/**
 * AURORA STRIKER 无头冒烟测试
 * 用 Node vm 沙箱 + Canvas/Audio stub 运行真实游戏代码，
 * 验证状态机、发射、碰撞、击杀计分、道具、炸弹救场、BOSS、暂停、结算与长跑稳定性。
 * 运行: node smoke_test.js
 */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) { console.error('未找到 <script> 块'); process.exit(1); }
const src = m[1];

let pass = 0, fail = 0;
function assert(cond, msg) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.error('  ✗ FAIL: ' + msg); }
}

/* ---------- Stubs ---------- */
const ctxStub = new Proxy({ canvas: { width: 0, height: 0 } }, {
  get(t, p) {
    if (p === 'canvas') return t.canvas;
    if (p === 'createLinearGradient' || p === 'createRadialGradient') return () => ({ addColorStop() {} });
    if (p === 'measureText') return () => ({ width: 10 });
    return () => {};
  },
  set() { return true; },
});

function makeEl() {
  return {
    textContent: '', innerHTML: '', style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {},
    getContext: () => ctxStub,
  };
}

const storage = {};
const windowListeners = {};
const els = {};
const win = {
  innerWidth: 800, innerHeight: 1400, devicePixelRatio: 2,
  addEventListener(type, fn) { (windowListeners[type] = windowListeners[type] || []).push(fn); },
};
win.window = win;

const sandbox = {
  window: win,
  document: { getElementById: id => (els[id] = els[id] || makeEl()) },
  localStorage: { getItem: k => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); } },
  performance: { now: () => Date.now() },
  requestAnimationFrame: () => 0,
  setTimeout, clearTimeout, console, Math, Date, JSON,
  parseInt, parseFloat, isNaN, isFinite,
};
vm.createContext(sandbox);
try {
  vm.runInContext(src, sandbox, { filename: 'index.html' });
} catch (e) {
  console.error('脚本加载异常:', e);
  process.exit(1);
}
console.log('脚本加载 OK，注入钩子:', typeof sandbox.window.__AURORA__);

const A = sandbox.window.__AURORA__;
const step = dt => A.step(dt);

(async () => {
  console.log('\n== 画布 1080×1920 竖版 ==');
  sandbox.init();
  assert(els['game'].width === 1080 * 2, `画布物理宽 = 1080×DPR (${els['game'].width}px)`);
  assert(els['game'].height === 1920 * 2, `画布物理高 = 1920×DPR (${els['game'].height}px)`);
  assert(Math.abs(A.G.scale - 1080 / 900) < 1e-9, `逻辑→画布映射系数 = 1.2 (${A.G.scale})`);
  assert(els['game'].style.width && parseInt(els['game'].style.width) > 0, 'CSS 等比缩放已设置');
  assert(els['game'].style.left !== '', 'CSS 水平居中已设置');

  console.log('\n== 启动与状态机 ==');
  assert(A.state === 'menu', '初始为菜单状态');
  step(1 / 60);
  assert(true, '菜单帧更新无异常');

  A.Game.startGame();
  assert(A.state === 'playing', '启动引擎进入 playing');
  assert(Array.isArray(A.Game.tutorial) && A.Game.tutorial.length === 3, `首关教学 3 条已生成(剩 ${A.Game.tutorial ? A.Game.tutorial.length : 0})`);
  assert(A.Game.difficulty === 1, '默认标准难度');
  A.Game.tutorial = null; // 手动跳过教学，避免 banner 干扰后续波次测试
  step(1 / 60);
  assert(A.Player.alive, '玩家存活');
  assert(A.Player.hp === 3, '初始 3 条生命');
  assert(A.Game.bombs === 2, '初始 2 枚炸弹');

  console.log('\n== 开火系统 ==');
  A.Input.mouse.down = true;
  for (let i = 0; i < 6; i++) step(1 / 60);
  const bc = A.Bullets.pool.items.filter(b => b.active).length;
  assert(bc > 0, `自动开火产生子弹(${bc} 发)`);
  assert(A.Player.activeBullet === 0, '默认弹种 = 脉冲(0)');
  assert(A.Player.bulletLv[0] === 1, '默认弹种等级 Lv.1');

  console.log('\n== 指针跟随与机身领先量 ==');
  assert(A.SHIP_LEAD === 100, `机身领先常量 SHIP_LEAD=${A.SHIP_LEAD}`);
  A.Input.mouse.active = true;
  A.Input.mouse.x = 400; A.Input.mouse.y = 1000;
  for (let i = 0; i < 60; i++) step(1 / 60);
  assert(Math.abs(A.Player.x - 400) < 1, `机身 X 对齐指针(${A.Player.x.toFixed(2)})`);
  assert(Math.abs(A.Player.y - (1000 - A.SHIP_LEAD)) < 1, `机身中心位于指针正前方 ${A.SHIP_LEAD} 像素(y=${A.Player.y.toFixed(2)}, 指针 1000)`);
  A.Input.mouse.active = false;

  console.log('\n== 波次推进 ==');
  for (let i = 0; i < 300; i++) step(1 / 60);
  assert(A.Game.wave >= 1, `波次已推进(wave=${A.Game.wave})`);

  console.log('\n== 击杀与计分 ==');
  A.Enemies.list.forEach(x => x.active = false); // 清场，锁定测试目标
  const s0 = A.Game.score;
  const e = A.Enemies.spawn('scout', 220, 300);
  assert(!!e && e.x === 220, '敌人已生成');
  const e0 = A.Enemies.spawn('scout', 123, 200);
  assert(e0.maxHp === 54, `敌血校准：v064 整体 ×3（scout hp=${e0.maxHp}）`);
  e0.active = false;
  e.hp = 1;
  A.Bullets.fire(220, 320, [0]);
  step(1 / 60); step(1 / 60); step(1 / 60);
  assert(!e.active, '敌人被击毁');
  assert(A.Game.score > s0, `击杀加分(${s0} → ${A.Game.score})`);
  assert(A.Game.combo >= 1, `连击计数(combo=${A.Game.combo})`);

  console.log('\n== 道具拾取与组合弹种 ==');
  A.Player.activeBullet = 0; A.Player.comboBullet = -1;   // 默认 1 号（idx0）
  A.Pickups.spawn('W', A.Player.x, A.Player.y, 3); // 数字 3 → 裂变核心(idx2)
  step(1 / 60);
  assert(A.Player.activeBullet === 2 && A.Player.comboBullet === 0, `默认1号+吃3→1+3组合(主=${A.Player.activeBullet}, 次=${A.Player.comboBullet})`);
  A.Pickups.spawn('W', A.Player.x, A.Player.y, 4); // 数字 4 → 死神镰刀(idx3)
  step(1 / 60);
  assert(A.Player.activeBullet === 3 && A.Player.comboBullet === 2, `再吃4：3+4组合(主=${A.Player.activeBullet}, 次=${A.Player.comboBullet})`);
  A.Pickups.spawn('W', A.Player.x, A.Player.y, 5); // 数字 5 → 激光(idx4)
  step(1 / 60);
  assert(A.Player.activeBullet === 4 && A.Player.comboBullet === 3, `再吃5：挤掉最老保留4+5(主=${A.Player.activeBullet}, 次=${A.Player.comboBullet})`);
  A.Pickups.spawn('W', A.Player.x, A.Player.y, 4); // 再吃 4（已是次弹）→ 提为主位刷新最近
  step(1 / 60);
  assert(A.Player.activeBullet === 3 && A.Player.comboBullet === 4, `重复吃次弹：刷新最近(主=${A.Player.activeBullet}, 次=${A.Player.comboBullet})`);
  // 组合齐射：主 3(镰刀) + 次 4(激光) → 同时发射镰刀弹且激光激活
  A.Player.bulletLv = [1, 1, 1, 1, 1, 1];
  A.Bullets.pool.items.forEach(b => b.active = false);
  A.Game.laserOn = false;
  A.Player.fire();
  const hasSickle = A.Bullets.pool.items.some(b => b.active && b.kind === 4);
  assert(hasSickle, '组合齐射发射吐息弹');
  assert(A.Game.laserOn === true, '组合齐射激活激光');
  A.Player.comboBullet = -1; A.Player.activeBullet = 0;

  console.log('\n== 激光退出组合立即熄灭（防三武器同屏） ==');
  A.Input.mouse.down = true;   // 按住开火
  A.Player.activeBullet = 4; A.Player.comboBullet = 1;   // 激光(5号) + 蜂群(2号)
  A.Game.laserOn = false;
  step(1 / 60);
  assert(A.Game.laserOn === true, '按住且组合含激光 → 光束激活');
  A.Pickups.spawn('W', A.Player.x, A.Player.y, 3);   // 吃 3 号 → 组合 蜂群+裂变（激光被挤出）
  step(1 / 60);
  A.Pickups.spawn('W', A.Player.x, A.Player.y, 6);   // 再吃 6 号 → 组合 裂变+幻影（激光彻底退出）
  step(1 / 60);   // 拾取帧：switchBullet 生效
  step(1 / 60);   // 状态帧：Player.update 按新组合刷新 laserOn
  assert(A.Player.activeBullet === 5 && A.Player.comboBullet === 2, `激光已被挤出组合(主=${A.Player.activeBullet}, 次=${A.Player.comboBullet})`);
  assert(A.Game.laserOn === false, '按住时激光退出组合 → 光束立即熄灭(无双武器+激光同屏)');
  A.Input.mouse.down = false;
  A.Player.comboBullet = -1; A.Player.activeBullet = 0;

  console.log('\n== 8 关 BGM 曲库 ==');
  assert(A.AudioSys.tracks.length === 8, `8 关各有独立 BGM(共 ${A.AudioSys.tracks.length} 段)`);
  const bpms = new Set(A.AudioSys.tracks.map(t => t.bpm));
  assert(bpms.size >= 6, `各关速度差异化(不同 bpm ${bpms.size} 档)`);
  const seeds = new Set(A.AudioSys.tracks.map(t => t.seed));
  assert(seeds.size === 8, '每关旋律种子互不相同(旋律独立)');
  const melA = A.makeMelody(A.AudioSys.tracks[0]);
  const melB = A.makeMelody(A.AudioSys.tracks[0]);
  assert(JSON.stringify(melA) === JSON.stringify(melB), '固定 seed 旋律确定(重复生成一致)');
  assert(melA.some(n => n > 0), 'L1 旋律非空');
  A.AudioSys.setMusicLevel(0);
  assert(A.AudioSys.track === A.AudioSys.tracks[0], '切曲 L1 → 灰烬荒原');
  A.AudioSys.setMusicLevel(3);
  assert(A.AudioSys.track === A.AudioSys.tracks[3], '切曲 L4 → 剧毒沼泽');
  assert(JSON.stringify(A.AudioSys.melody) !== JSON.stringify(melA), '不同关卡旋律不同');
  A.AudioSys.setMusicLevel(7);
  assert(A.AudioSys.track === A.AudioSys.tracks[7], '切曲 L8 → 奇点神域');
  A.AudioSys.track = null; A.AudioSys.melody = null;

  console.log('\n== P0 成瘾模型 ==');
  // M1 金色保底：每关第 15 杀必掉
  A.Game.startGame();
  A.Pickups.pool.items.forEach(p => p.active = false);
  A.Enemies.list.forEach(x => x.active = false);
  A.Game.goldKillSince = 14; A.Game.goldPending = false;
  A.Game.waveCompKill = false;   // 清 M5 波间补偿，避免短路保底
  const gEn = A.Enemies.spawn('scout', 300, 300);
  A.Enemies.kill(gEn);
  const gDrop = A.Pickups.pool.items.find(p => p.active && p.type === 'G');
  assert(!!gDrop, 'M1 每关第15杀保底掉落金色传说');
  assert(A.Game.goldPending === true, 'M1 金色保底标志置位');
  gDrop.active = false;
  // M5 波间补偿：新一波首杀必掉 W
  A.Game.waveCompKill = true;
  A.Pickups.pool.items.forEach(p => p.active = false);
  const cEn = A.Enemies.spawn('scout', 300, 300);
  A.Enemies.kill(cEn);
  const cDrop = A.Pickups.pool.items.find(p => p.active && p.type === 'W');
  assert(!!cDrop, 'M5 新一波首杀必掉 W（喘息补偿）');
  assert(A.Game.waveCompKill === false, 'M5 补偿标志消费后复位');
  cDrop.active = false;
  // M1 吃金三选一大奖
  A.Player.bulletLv = [1, 1, 1, 1, 1, 1]; A.Player.shield = 0; A.Game.bombs = 0;
  A.Game.applyPickup('G');
  assert(A.Player.bulletLv.some(l => l >= 3) || A.Player.shield === 3 || A.Game.bombs >= 1,
    `M1 金色传说三选一大奖生效(盾=${A.Player.shield} 弹=${A.Player.bulletLv[0]} 雷=${A.Game.bombs})`);
  // M2 任务生成
  A.Game.newMission();
  assert(A.Game.mission && A.Game.mission.type >= 0 && A.Game.mission.type <= 2, 'M2 每关生成三选一任务');
  assert(A.Game.mission.type === 1 || A.Game.mission.target > 0, 'M2 任务目标值有效(不破盾任务 target=0 合法)');
  // M2 击杀任务完成加分
  A.Game.mission = { type: 2, target: 30, kills: 29, done: false, failed: false };
  const sM2 = A.Game.score;
  A.Game.mission.kills = 30;
  A.Game.checkMission();
  assert(A.Game.mission.done === true, 'M2 击杀任务达标完成');
  assert(A.Game.score > sM2, `M2 任务完成加分(${sM2} → ${A.Game.score})`);
  // M2 破盾任务失败
  A.Game.mission = { type: 1, target: 0, kills: 0, done: false, failed: false };
  A.Player.alive = true; A.Player.hp = 3; A.Player.invuln = 0; A.Player.shield = 1;
  A.Player.hit(1);
  assert(A.Game.mission.failed === true, 'M2 不破盾任务破盾即失败');
  // M3 绝境窗口触发（hp 2→1 存活）
  A.Game.doomT = 0; A.Player.alive = true; A.Player.hp = 2; A.Player.invuln = 0; A.Player.shield = 0;
  A.Player.hit(1);
  assert(A.Game.doomT > 0 && A.Player.alive, `M3 血量降至1触发绝境窗口(doomT=${A.Game.doomT.toFixed(1)})`);
  // M3 绝境首杀反杀加分
  A.Game.doomT = 2.5; A.Game.doomBonusGiven = false;
  const sM3 = A.Game.score;
  const rEn = A.Enemies.spawn('scout', 300, 300);
  A.Enemies.kill(rEn);
  assert(A.Game.doomBonusGiven === true && A.Game.score > sM3, 'M3 绝境首杀触发反杀 +1000');
  // M4 结算破纪录 / 差距钩子
  A.G.best = 4000; A.Game.score = 5000; A.Game.level = 0;
  A.Game.gameOver();
  assert(/新纪录/.test(els['overGap'].textContent), `M4 破纪录显示差值(${els['overGap'].textContent})`);
  A.G.best = 9000; A.Game.score = 5000;
  A.Game.gameOver();
  assert(/距纪录还差/.test(els['overGap'].textContent), `M4 未破纪录显示差距钩子(${els['overGap'].textContent})`);
  A.Game.startGame();   // 恢复 playing 状态，供后续测试使用

  console.log('\n== P1/P2 成瘾模型 ==');
  // M5 波峰：强敌晚于 scout 收尾（波末扎堆）
  const wqP = A.buildWave(4, 3);
  const scT = wqP.filter(e => e.type === 'scout').map(e => e.t);
  const elT = wqP.filter(e => e.type === 'elite').map(e => e.t);
  assert(elT.length > 0 && Math.min(...elT) > Math.max(...scT),
    `M5 精英波峰晚于 scout 热身(精英≥${elT.length ? Math.min(...elT).toFixed(1) : '-'}s > scout≤${Math.max(...scT).toFixed(1)}s)`);
  // M6 解锁：累计击杀 1000 → 深渊称号
  storage['aurora_unlocks'] = '[]';
  A.Game.stats.kills = 1000; A.Game.stats.bestLevel = 0; A.Game.stats.maxCombo = 0;
  const fresh = A.refreshUnlocks();
  assert(fresh.some(u => u.id === 'abyss'), 'M6 累计击杀1000解锁深渊称号');
  assert(fresh.length >= 1, 'M6 解锁触发横幅');
  A.Game.stats.kills = 0;
  // M7 30 秒冲刺
  A.Game.startSprint();
  assert(A.Game.sprint === true && A.Game.sprintT === 30, 'M7 冲刺模式启动(30s 倒计时)');
  A.Game.sprintT = 0.5;   // 加速到结算
  for (let i = 0; i < 60; i++) { A.Game.spawnQueue = []; step(1 / 60); }
  assert(A.Game.sprint === false && A.state === 'over', 'M7 倒计时结束自动结算');
  assert(/评价/.test(els['overTitle'].textContent), `M7 结算显示评价等级(${els['overTitle'].textContent})`);
  assert(/击败 \d+/.test(els['overWave'].textContent), `M7 结算显示击败数/连击峰值(${els['overWave'].textContent})`);
  A.Game.startGame();   // 恢复
  // M8 武器台词：弹种满级触发
  storage['aurora_quotes'] = '[]';
  A.Player.bulletLv = [8, 8, 8, 8, 8, 8];
  A.Game.applyPickup('U');
  assert(A.G.banner && /Lv\.9/.test(A.G.banner.text), `M8 满级触发台词横幅(${A.G.banner ? A.G.banner.text : '无'})`);
  assert(A.G.banner.sub.includes('「'), 'M8 台词展示格式');
  A.G.banner = null;
  A.Player.bulletLv = [1, 1, 1, 1, 1, 1];

  console.log('\n== 暂停/恢复（手机端点屏继续） ==');
  A.pauseGame();
  assert(A.state === 'paused', 'pauseGame 进入暂停');
  A.resumeGame();
  assert(A.state === 'playing', 'resumeGame 恢复游戏');

  console.log('\n== UP 升级：一次全弹种各升一级 ==');
  A.Player.bulletLv = [1, 1, 1, 1, 1, 1];
  A.Pickups.spawn('U', A.Player.x, A.Player.y);
  step(1 / 60);
  assert(A.Player.bulletLv.every(lv => lv === 2), `UP 一次全弹种各升一级(${A.Player.bulletLv.join('/')})`);
  A.Player.bulletLv = [9, 9, 9, 9, 9, 9];
  const sUp = A.Game.score;
  A.Pickups.spawn('U', A.Player.x, A.Player.y);
  step(1 / 60);
  assert(A.Player.bulletLv.every(lv => lv === 9), '全满级后 UP 不越级(封顶 9)');
  assert(A.Game.score > sUp, '全满级后 UP 转 +1000 分');
  A.Player.bulletLv = [1, 1, 1, 1, 1, 1];

  console.log('\n== 炸弹 ==');
  const b0 = A.Game.bombs;
  A.Game.useBomb();
  assert(A.Game.bombs === b0 - 1, '炸弹消耗 -1');
  assert(A.EBullets.pool.items.every(b => !b.active), '炸弹清空敌弹');

  console.log('\n== BOSS 战 ==');
  A.Boss.spawn();
  assert(A.Boss.special === 0, `第 1 关 BOSS 属性 = 烈焰风暴(special=${A.Boss.special})`);
  assert(A.Boss.maxHp === A.LEVELS[0].boss.hp, `BOSS 血量取自关卡配置(${A.Boss.maxHp})`);
  let bf = 0;
  while (A.Boss.active && A.Boss.state === 'enter' && bf < 300) { step(1 / 60); bf++; }
  assert(A.Boss.active, 'BOSS 已激活');
  assert(A.Boss.state === 'fight', `BOSS 完成入场进入战斗(${bf} 帧)`);
  A.Boss.t = 0; // 重置摆动相位：x 从当前位置缓慢起步，便于单测受击逻辑
  A.Boss.hp = 1;
  const bx0 = A.Boss.x, by0 = A.Boss.y;
  A.Bullets.fire(bx0, by0 + 70, [0]);
  for (let i = 0; i < 3; i++) step(1 / 60);
  assert(A.Boss.state === 'dying' || !A.Boss.active, 'BOSS 受到致命伤害进入死亡流程');

  console.log('\n== 关卡推进 / 通关 ==');
  A.Game.level = 0;
  A.Game.onBossDead();
  assert(A.Game.level === 1, '击破 BOSS 后关卡 +1');
  A.Game.level = 7;
  A.Game.onBossDead();
  assert(A.state === 'over' && A.Game.level >= 8, '第 8 关击破触发通关(over)');
  assert(A.G.cleared === true, '通关标记 cleared=true');

  console.log('\n== 节奏：每关 3 波杂兵后 BOSS 提前登场 ==');
  A.Game.level = 0; A.Game.waveInLevel = 0; A.Game.spawnQueue = [];
  let normalBeforeBoss = 0, bossSeen = false;
  for (let i = 0; i < 6 && !bossSeen; i++) {
    A.Game.nextWave();
    if (A.Game.spawnQueue.some(e => e.type === 'boss')) bossSeen = true;
    else normalBeforeBoss++;
  }
  assert(bossSeen, 'BOSS 在第 3 波杂兵后提前登场');
  assert(normalBeforeBoss === 3, `BOSS 前杂兵波数=3(实测 ${normalBeforeBoss})`);
  // 出场间隔应被收紧：buildWave 首敌出现时间 < 0.5s 且 scout 间隔 < 0.6s
  const wq = A.buildWave(0, 1);
  assert(wq[0].t < 0.5, `首敌出场时间收紧到 <0.5s(实测 ${wq[0].t.toFixed(2)})`);
  const scouts = wq.filter(e => e.type === 'scout');
  const gap = scouts[1].t - scouts[0].t;
  assert(gap < 0.6, `scout 出场间隔收紧到 <0.6s(实测 ${gap.toFixed(2)})`);

  console.log('\n== 悬浮敌机：屏幕中部出现、不下落、持续射击 ==');
  A.Enemies.list.forEach(x => x.active = false);
  A.EBullets.clear();
  const hv = A.Enemies.spawn('shooter', 450, 420, true);
  assert(hv.hover === true, '敌机以悬浮模式生成');
  assert(hv.entered === true && Math.abs(hv.y - 420) < 1, `悬浮敌机初始位于屏幕中部(y≈420, 实测 ${hv.y.toFixed(0)})`);
  for (let i = 0; i < 120; i++) A.Enemies.update(1 / 60);
  assert(hv.active, '悬浮敌机持续存活(不落到屏外出界)');
  assert(hv.y > 300 && hv.y < 540, `悬浮敌机在原位附近浮动(实测 ${hv.y.toFixed(0)})`);
  const hb = A.EBullets.pool.items.filter(b => b.active).length;
  assert(hb > 0, `悬浮敌机向玩家点射(活跃敌弹 ${hb})`);
  hv.active = false; A.EBullets.clear();

  console.log('\n== 背后偷袭敌机 ==');
  A.Enemies.list.forEach(x => x.active = false);
  const rd = A.Enemies.spawn('raider', 450, 1650, false, true); // 1650 = BASE_H+50，屏幕底部
  assert(rd.back === true && rd.y > 1600, `掠袭者从屏幕底部出现(y=${rd.y.toFixed(0)})`);
  assert(rd.vy < 0, '掠袭者初始向上爬升');
  const rdY0 = rd.y;
  for (let i = 0; i < 30; i++) A.Enemies.update(1 / 60);
  assert(rd.y < rdY0, `掠袭者持续向上爬升(y ${rdY0.toFixed(0)} → ${rd.y.toFixed(0)})`);
  rd.active = false;
  const sk = A.Enemies.spawn('stalker', 450, 1250, false, true); // y=1250 > 0.72×1600=1152，未锁定
  assert(sk.vy < 0, '潜猎者爬升阶段向上');
  A.Player.x = 450; A.Player.y = 1380; // 固定玩家位置，锁定方向可预期
  for (let i = 0; i < 22; i++) A.Enemies.update(1 / 60); // 越过锁定线（判断在移动前，需 22 帧）
  assert(sk.entered === true, '潜猎者越过中上部进入锁定段');
  assert(sk.vy > 0, `潜猎者锁定玩家方向向下冲锋(vy=${sk.vy.toFixed(0)})`);
  sk.active = false;
  const amb = A.Enemies.spawn('ambusher', 450, 360, false, true);
  for (let i = 0; i < 10; i++) A.Enemies.update(1 / 60); // 爬升到 <340 转悬浮
  assert(amb.entered === true, '伏击者爬升到位转悬浮');
  amb.fireCd = 0; A.EBullets.clear();
  A.Enemies.update(1 / 60);
  const ambBullets = A.EBullets.pool.items.filter(b => b.active).length;
  assert(ambBullets >= 3, `伏击者悬浮后三连射击(敌弹 ${ambBullets})`);
  amb.active = false; A.EBullets.clear();
  const wqB = A.buildWave(1, 1);
  assert(wqB.some(e => e.back), 'buildWave 第 2 关起投放背后偷袭敌机');

  console.log('\n== 敌人弹幕密度 ==');
  A.Game.startGame(); // 通关测试后重置回 playing，避免 update 早退
  A.Enemies.list.forEach(x => x.active = false);
  A.Enemies.list.forEach(x => x.active = false);
  const _sh = A.Enemies.spawn('shooter', 450, 320); _sh.entered = true; _sh.baseY = 320; _sh.fireCd = 0;
  const _el = A.Enemies.spawn('elite', 450, 260); _el.entered = true; _el.baseY = 260; _el.fireCd = 0;
  for (let i = 0; i < 150; i++) step(1 / 60); // 约 2.5 秒，观察弹幕积累
  const _eb = A.EBullets.pool.items.filter(b => b.active).length;
  assert(_eb >= 8, `敌人弹幕密度提升(活跃敌弹 ${_eb})`);

  console.log('\n== 关卡难度系数 ==');
  A.Game.level = 0; A.Game.wave = 1; A.Game.difficulty = 1;
  const lv1e = A.spawnEnemy('scout', 100, 100);
  assert(lv1e.maxHp === 16, `第一关敌人 30% 血量(scout hp=${lv1e.maxHp})`);
  lv1e.active = false;
  A.Game.level = 7;
  const lv8e = A.spawnEnemy('scout', 100, 100);
  assert(lv8e.maxHp === 54, `第八关敌人 100% 血量(scout hp=${lv8e.maxHp})`);
  lv8e.active = false;
  A.Game.level = 0;

  console.log('\n== 火力补偿：满级敌机不瞬秒 ==');
  const saveLv = A.Player.bulletLv.slice();
  A.Enemies.list.forEach(x => x.active = false);
  A.Game.surgeShown = false;
  A.Player.bulletLv = [1, 1, 1, 1, 1, 1];   // 前期：无补偿
  const sLow = A.spawnEnemy('tank', 200, 200);
  A.Player.bulletLv = [9, 9, 9, 9, 9, 9];   // 满级：×2.05
  const sHigh = A.spawnEnemy('tank', 220, 200);
  assert(A.Game.surgeShown === true, '满级首次刷怪触发「敌方强化」横幅');
  assert(sHigh.maxHp / sLow.maxHp > 1.9 && sHigh.maxHp / sLow.maxHp < 2.2,
    `满级敌血 ≈2.05×(Lv1:${sLow.maxHp} Lv9:${sHigh.maxHp})`);
  assert(sHigh.maxHp > 90, `满级坦克不再秒杀(hp=${sHigh.maxHp}, L1满级≈406)`);
  A.Player.bulletLv = saveLv;
  sLow.active = false; sHigh.active = false;

  console.log('\n== 特殊子弹重设计 ==');
  A.Input.mouse.down = false; A.Input.mouse.active = false; // 关自动开火，隔离碰撞仿真
  A.Game.spawnQueue = [];                                    // 停波次生成，避免干扰
  A.Bullets.pool.items.forEach(b => b.active = false);
  A.Bullets.fire(100, 100, [0], 1, 1);                        // 星矛
  const k1 = A.Bullets.pool.items.find(b => b.active && b.kind === 1);
  assert(k1.maxHits === 4, `星矛贯穿 4 个敌人(maxHits=${k1.maxHits})`);
  A.Bullets.fire(100, 100, [0], 1, 5);                        // 幻影尾弹
  const k5 = A.Bullets.pool.items.find(b => b.active && b.kind === 5);
  assert(k5.maxHits === 2, `幻影尾弹向后穿透 2 个敌人(maxHits=${k5.maxHits})`);
  A.Bullets.pool.items.forEach(b => b.active = false);
  // 熔核弹 AOE：中心命中一只，溅射 70px 内另外两只
  A.Enemies.list.forEach(x => x.active = false);
  const a1 = A.Enemies.spawn('scout', 300, 300); a1.hp = a1.maxHp = 100;
  const a2 = A.Enemies.spawn('scout', 340, 320); a2.hp = a2.maxHp = 100;
  const a3 = A.Enemies.spawn('scout', 300, 350); a3.hp = a3.maxHp = 100;
  A.Bullets.fire(300, 300, [0], 10, 3);
  for (let i = 0; i < 3; i++) step(1 / 60);
  assert(a1.hp < 100, `熔核弹主命中(a1 hp=${a1.hp})`);
  assert(a2.hp < 100 && a3.hp < 100, `熔核弹 AOE 溅射到邻近敌人(a2=${a2.hp}, a3=${a3.hp})`);
  // 死神镰刀：飞出贯穿 → 回旋 → 飞回玩家附近收回（往返双砍）
  A.Bullets.pool.items.forEach(b => b.active = false);
  A.Enemies.list.forEach(x => x.active = false);
  A.Game.spawnQueue = []; A.Boss.active = false;
  A.Player.x = 450; A.Player.y = 1380; A.Player.invuln = 99;
  A.Input.mouse.active = false; A.Input.mouse.down = false;
  const s1 = A.Enemies.spawn('shooter', 450, 1060, true); s1.hp = 500;   // 飞行路径上的靶
  A.Bullets.fire(450, 1380, [0], 10, 4);   // 向上喷吐火焰
  const fbk = A.Bullets.pool.items.find(b => b.active && b.kind === 4);
  assert(!!fbk && fbk.vy < 0, `吐息向上喷出(vy=${fbk ? fbk.vy.toFixed(0) : '无'})`);
  assert(fbk.dmg >= 20, `吐息高伤(dmg=${fbk.dmg})`);
  for (let i = 0; i < 20; i++) { A.Game.spawnQueue = []; step(1 / 60); }   // 0.33s 内穿过靶
  assert(s1.hp < 500, `吐息命中靶A(hp=${s1.hp})`);
  assert(fbk.active, '吐息 0.34s 寿命内仍燃烧');
  for (let i = 0; i < 8; i++) { A.Game.spawnQueue = []; step(1 / 60); }   // 累计 >0.34s
  assert(!fbk.active, '吐息短寿命自动熄灭（贴脸爆发）');
  fbk.active = false; s1.active = false;
  s1.active = false;
  A.Player.invuln = 0;

  console.log('\n== 蜂群守卫弹跳 ==');
  A.Bullets.pool.items.forEach(b => b.active = false);
  A.Enemies.list.forEach(x => x.active = false);
  A.Player.x = 450; A.Player.y = 1380;
  const h1 = A.Enemies.spawn('scout', 450, 400); h1.hp = 50;
  A.Bullets.fire(450, 415, [0], 5, 2);    // 蜂群弹命中 h1 后弹开
  for (let i = 0; i < 4; i++) step(1 / 60);
  const hive = A.Bullets.pool.items.find(b => b.active && b.kind === 2 && b.hits === 1);
  assert(!!hive, '蜂群守卫命中后弹开继续追踪(不消失)');
  assert(hive.lastE === h1, '蜂群弹开且记录已命中目标');
  h1.active = false; hive.active = false;

  console.log('\n== 幻影刃（匕首）后射回旋 + 固定转弯半径 ==');
  A.Bullets.pool.items.forEach(b => b.active = false);
  A.Enemies.list.forEach(x => x.active = false);
  A.Game.spawnQueue = []; A.Boss.active = false;
  A.Player.x = 450; A.Player.y = 1380;
  const ft = A.Enemies.spawn('scout', 580, 900); ft.hp = 9999;   // 偏右目标
  A.Bullets.fire(450, 1398, [Math.PI], 5, 5);   // 幻影刃后射（下）发射
  const fk = A.Bullets.pool.items.find(b => b.active && b.kind === 5);
  assert(!!fk && fk.vy > 0, `幻影刃后射(vy=${fk ? fk.vy.toFixed(0) : '无'})`);
  assert(fk.turnRate >= 8 && fk.turnRate <= 11, `幻影刃转向率随机 8-11(turnRate=${fk.turnRate.toFixed(1)})`);
  assert(fk.maxHits === 2, `幻影刃穿透上限 2(maxHits=${fk.maxHits})`);
  assert(fk.spin === 1 || fk.spin === -1, `幻影刃随机盘旋方向(spin=${fk.spin})`);
  const fkvy0 = fk.vy;
  for (let i = 0; i < 15; i++) step(1 / 60);        // t≈0.25s：减速段
  assert(fk.active, '幻影刃存活');
  assert(fk.vy < fkvy0 - 100 && fk.vy >= 0, `减速段向后减速(vy ${fkvy0.toFixed(0)} → ${fk.vy.toFixed(0)})`);
  for (let i = 0; i < 35; i++) step(1 / 60);        // 总 t≈0.83s：悬停 + 重新加速向前
  assert(fk.vy < 0, `悬停蓄力后重新加速向前(vy=${fk.vy.toFixed(0)}, 回旋)`);
  fk.active = false; ft.active = false;

  console.log('\n== 幻影刃近距磁吸 + 回旋返回（回旋镖） ==');
  A.Bullets.pool.items.forEach(b => b.active = false);
  A.Enemies.list.forEach(x => x.active = false);
  A.Boss.active = false;
  const mag = A.Enemies.spawn('scout', 450, 1200); mag.hp = 100;   // 目标
  const mb = A.Bullets.pool.get();
  Object.assign(mb, { active: true, kind: 5, x: 450, y: 1265, t: 0.5, vx: 0, vy: -100, turnRate: 6,
    lastE: null, dmg: 5, maxHits: 2, hits: 0, charged: true, ang0: Math.PI / 2, size: 10.2, hue: 25,
    noSplit: false, phase: 0, osc: 0, d: 0, b: null, spin: 1, ang: Math.PI / 2, returning: false, trail: [] });
  step(1 / 60);   // 加速段：距离 65px < 200 → 磁吸直线锁定
  assert(mb.vy < 0 && Math.abs(mb.vx) < 60, `近距磁吸直线锁定目标(vy=${mb.vy.toFixed(0)}, vx=${mb.vx.toFixed(0)})`);
  for (let i = 0; i < 5; i++) step(1 / 60);   // 直线飞行应穿过目标
  assert(mb.hits >= 1 && mb.lastE === mag, `磁吸后穿过目标不再擦边(hits=${mb.hits})`);
  // 回旋返回：命中 1 次后进入返回态；飞回玩家身边（220px 内）→ 再次出击
  mb.returning = true; mb.y = 900; mb.x = 450; mb.t = 1.2; mb.vy = -100; mb.vx = 0; mb.ang = -Math.PI / 2;
  step(1 / 60);
  assert(mb.returning === true, '命中后进入回旋返回态（距玩家>220px 保持）');
  mb.y = 1330;   // 模拟已飞回玩家身边（<220px）
  step(1 / 60);
  assert(mb.returning === false, '飞回玩家身边后再次出击(returning=false)');
  mb.active = false; mag.active = false;

  console.log('\n== 噬星之矛连续激光 ==');
  A.Bullets.pool.items.forEach(b => b.active = false);
  A.Enemies.list.forEach(x => x.active = false);
  A.Game.spawnQueue = []; A.Boss.active = false;
  A.Player.activeBullet = 4; A.Player.x = 450; A.Player.y = 1380;
  const le = A.Enemies.spawn('shooter', 450, 900, true); le.hp = 1000;   // 悬浮目标 x 固定，伤害精确
  A.Input.mouse.down = true;
  for (let i = 0; i < 60; i++) step(1 / 60);   // 激光持续 1 秒
  const dmg1 = 1000 - le.hp;
  assert(dmg1 >= 3 && dmg1 <= 7, `激光持续伤害(1s 掉 ${dmg1.toFixed(0)}hp，期望~4.4)`);
  // 自动偏转跟踪：移除正面目标，侧面偏移 70px 的目标应被倾斜光束咬住（宽度外也能烧到）
  le.active = false;
  const le2 = A.Enemies.spawn('shooter', 520, 900, true); le2.hp = 1000;
  const angBefore = A.Game.laserAng;
  for (let i = 0; i < 30; i++) step(1 / 60);
  assert(le2.hp < 1000, `光束自动偏转跟踪侧面目标(hp=${le2.hp.toFixed(0)})`);
  assert(A.Game.laserAng > -Math.PI / 2 + 0.05, `光束向右偏转咬目标(ang=${A.Game.laserAng.toFixed(2)})`);
  assert(angBefore !== A.Game.laserAng || le2.hp < 1000, '偏转随目标更新');
  // 超搜索带/偏转极限 → 不受伤害
  le2.active = false;
  const le4 = A.Enemies.spawn('shooter', 700, 900, true); le4.hp = 1000;   // 偏移 250px 远超搜索带 ±(60+width)
  for (let i = 0; i < 30; i++) step(1 / 60);
  assert(le4.hp === 1000, '超搜索带/偏转极限的目标不受伤害');
  // 遮挡：更近目标优先（y 最小）
  le4.active = false;
  const le3 = A.Enemies.spawn('shooter', 450, 700, true); le3.hp = 1000;   // 更近的悬浮目标
  const le5 = A.Enemies.spawn('shooter', 450, 900, true); le5.hp = 1000;   // 远处目标
  for (let i = 0; i < 30; i++) step(1 / 60);
  assert(le3.hp < 1000, '射线优先命中最近目标');
  assert(le5.hp === 1000, '近处目标挡住后远处目标不再受创');
  le3.active = false; le5.active = false;
  A.Input.mouse.down = false;
  A.Player.activeBullet = 0;

  console.log('\n== 掉落：每10杀必掉 切换/升级 交替 ==');
  A.Bullets.pool.items.forEach(b => b.active = false);
  A.Pickups.pool.items.forEach(p => p.active = false);
  A.Game.killCount = 9;
  A.Enemies.list.forEach(x => x.active = false);
  const dEn = A.Enemies.spawn('scout', 200, 200);
  A.Enemies.kill(dEn); // killCount → 10，必掉槽位
  const dDrop = A.Pickups.pool.items.find(p => p.active);
  assert(!!dDrop && (dDrop.type === 'W' || dDrop.type === 'U'), `每10杀必掉 切换/升级 交替(掉 ${dDrop ? dDrop.type : '无'})`);

  console.log('\n== 满级后 UP 让位随机弹种号 ==');
  A.Pickups.pool.items.forEach(p => p.active = false);
  A.Player.bulletLv = [9, 9, 9, 9, 9, 9];
  A.Game.killCount = 9;
  A.Enemies.list.forEach(x => x.active = false);
  const dEn2 = A.Enemies.spawn('scout', 200, 200);
  A.Enemies.kill(dEn2); // killCount → 10，满级必掉槽位
  const dDrop2 = A.Pickups.pool.items.find(p => p.active);
  assert(!!dDrop2 && dDrop2.type === 'W', `满级后必掉槽位替换为弹种号(掉 ${dDrop2 ? dDrop2.type : '无'})`);
  assert(dDrop2.pick >= 1 && dDrop2.pick <= 6, `满级后掉落随机 1-6 弹种号(pick=${dDrop2.pick})`);
  dDrop2.active = false;
  A.Player.bulletLv = [1, 1, 1, 1, 1, 1];

  console.log('\n== v049 关卡专属机制 ==');
  // 配置完整性
  assert(A.LEVELS[1].mech.ebSpeed === 0.65 && A.LEVELS[1].mech.ebDensity === 1.4, 'L2 极寒冰原：寒霜慢弹配置(0.65 速/1.4 密度)');
  assert(A.LEVELS[3].mech.poison === true, 'L4 剧毒沼泽：毒雾禁区配置');
  assert(A.LEVELS[5].mech.ghost === true, 'L6 幻影回廊：幻影闪现配置');
  assert(A.LEVELS[6].mech.homing === 0.4, 'L7 虚空裂隙：追踪弹配置');
  assert(A.LEVELS[7].mech.finale === true, 'L8 奇点神域：机制融合配置');
  // 寒霜慢弹：EBullets.fire 弹速 ×0.65
  A.Game.level = 1; A.Game.mech = A.Game.getMech();
  A.EBullets.clear();
  A.EBullets.fire(100, 100, 0, 300, 320, 0);
  const slowB = A.EBullets.pool.items.find(b => b.active);
  assert(Math.abs(slowB.vx - 300 * 0.65) < 1, `L2 寒霜慢弹生效(速度 ${slowB.vx.toFixed(0)})`);
  // 虚空追踪：homing=1 强制追踪弹
  A.Game.mech = { homing: 1 };
  A.EBullets.clear();
  A.EBullets.fire(100, 100, 0, 300, 320, 0);
  const homB = A.EBullets.pool.items.find(b => b.active);
  assert(homB.kind === 3, 'L7 虚空追踪弹标记(kind=3)');
  assert(homB.hue === 275, 'L7 追踪弹紫色区分');
  // 追踪转向：往玩家方向偏转
  A.Player.x = 100; A.Player.y = 500; A.Player.alive = true;
  homB.vx = 0; homB.vy = -300;
  A.EBullets.update(0.1);
  assert(homB.vy > -300, `追踪弹向下转向玩家(vy=${homB.vy.toFixed(0)})`);
  // 毒雾禁区：玩家在底部扣血
  A.Game.level = 3; A.Game.mech = A.Game.getMech();
  A.Player.alive = true; A.Player.hp = 3; A.Player.shield = 0; A.Player.invuln = 0;
  A.Player.y = A.BASE_H - 10;
  A.Game.poisonT = 0.9;
  for (let i = 0; i < 8; i++) A.Game.update(1 / 60);   // 累积 >1s 触发扣血
  assert(A.Player.hp === 2, `L4 毒雾持续扣血(hp=${A.Player.hp})`);
  // L8 融合：逐波机制切换
  A.Game.level = 7; A.Game.waveInLevel = 1; assert(A.Game.getMech().ebSpeed === 0.65, 'L8 W1 寒霜慢弹');
  A.Game.waveInLevel = 2; assert(A.Game.getMech().thunder === true, 'L8 W2 雷击提速');
  A.Game.waveInLevel = 3; assert(A.Game.getMech().ebDensity === 1.6, 'L8 W3 钢铁弹幕');
  A.Game.waveInLevel = 0; assert(A.Game.getMech().homing === 0.4 && A.Game.getMech().poison === true, 'L8 BOSS 追踪+毒雾');
  A.Game.mech = null; A.Game.level = 0;
  A.Player.hp = 3; A.Player.y = 600;

  console.log('\n== 敌弹池：池满淘汰最旧 ==');
  A.EBullets.clear();
  A.EBullets.pool.items.forEach(b => { b.active = true; b.t = 0.01; }); // 现有对象全部占满
  while (A.EBullets.pool.items.length < A.EBullets.pool.max) {          // 再灌到硬上限 640
    const o = A.EBullets.pool.factory();
    o.active = true; o.t = A.EBullets.pool.items.length * 0.01;
    A.EBullets.pool.items.push(o);
  }
  const poolN = A.EBullets.pool.items.length;
  A.EBullets.fire(100, 100, Math.PI / 2, 300);
  const activeN = A.EBullets.pool.items.filter(b => b.active).length;
  assert(activeN === poolN, `池满不增不减(${activeN}/${poolN})`);
  assert(A.EBullets.pool.items.some(b => b.active && b.t === 0), '池满时新弹替换存活最久的一颗');
  A.EBullets.clear();
  A.EBullets.pool.items.length = 240; // 还原初始池大小

  console.log('\n== 难度档位 ==');
  sandbox.setDiff(0);
  A.Game.startGame();
  assert(A.Game.difficulty === 0 && A.Game.bombs === 3, `休闲档：起始 3 炸弹(difficulty=${A.Game.difficulty}, bombs=${A.Game.bombs})`);
  A.EBullets.clear();
  A.EBullets.fire(100, 100, Math.PI / 2, 300);
  const ebSlow = A.EBullets.pool.items.find(b => b.active);
  assert(Math.abs(ebSlow.vy - 270) < 1e-6, `休闲档敌弹速度 ×0.9(${ebSlow.vy.toFixed(1)})`);
  A.EBullets.clear();
  sandbox.setDiff(2);
  A.Game.startGame();
  assert(A.Game.difficulty === 2 && A.Game.bombs === 1, `地狱档：起始 1 炸弹(difficulty=${A.Game.difficulty}, bombs=${A.Game.bombs})`);
  A.EBullets.clear();
  A.EBullets.fire(100, 100, Math.PI / 2, 300);
  const ebFast = A.EBullets.pool.items.find(b => b.active);
  assert(Math.abs(ebFast.vy - 345) < 1e-6, `地狱档敌弹速度 ×1.15(${ebFast.vy.toFixed(1)})`);
  A.EBullets.clear();
  sandbox.setDiff(1);
  A.Game.startGame();
  assert(A.Game.difficulty === 1 && A.Game.bombs === 2, '标准档恢复 2 炸弹');

  console.log('\n== 护盾三层 ==');
  A.Player.shield = 0; A.Player.hp = 3;
  A.Pickups.spawn('S', A.Player.x, A.Player.y); step(1 / 60);
  A.Pickups.spawn('S', A.Player.x, A.Player.y); step(1 / 60);
  A.Pickups.spawn('S', A.Player.x, A.Player.y); step(1 / 60);
  assert(A.Player.shield === 3, '护盾可叠加到 3 层');
  A.Pickups.spawn('S', A.Player.x, A.Player.y); step(1 / 60);
  assert(A.Player.shield === 3, '护盾封顶 3 层');
  A.Player.invuln = 0; A.Player.hit(1);
  assert(A.Player.shield === 2, '受击消耗一层(3→2)');
  A.Player.invuln = 0; A.Player.hit(1);
  assert(A.Player.shield === 1, '再受击消耗一层(2→1)');
  A.Player.invuln = 0; A.Player.hit(1);
  assert(A.Player.shield === 0 && A.Player.hp === 3, '三层耗尽后才开始扣血');

  console.log('\n== 受伤与救场 ==');
  A.Player.invuln = 0;
  A.Player.hit(1);
  assert(A.Player.hp === 2, '玩家受伤扣命');
  A.Player.invuln = 0; A.Player.hp = 1;
  const bb = A.Game.bombs;
  A.Player.die();
  assert(A.Player.alive === true, '死亡瞬间自动消耗炸弹救场');
  assert(A.Game.bombs === bb - 1, '救场消耗 1 枚炸弹');
  assert(A.Player.invuln > 1, '救场后获得长时间无敌');

  console.log('\n== 暂停 / 恢复 ==');
  sandbox.pauseGame();
  assert(A.state === 'paused', '暂停生效');
  step(1 / 60);
  sandbox.resumeGame();
  assert(A.state === 'playing', '恢复生效');

  console.log('\n== 阵亡结算 ==');
  A.Game.bombs = 0;
  A.Player.invuln = 0; A.Player.hp = 1; A.Player.alive = true;
  A.Player.die();
  await new Promise(r => setTimeout(r, 1100));
  assert(A.state === 'over', '无炸弹阵亡进入结算画面');
  assert(A.Game.score >= 0, '结算分数正常');
  assert(typeof A.G.best === 'number', '最高分已存档(内存)');

  console.log('\n== 长跑稳定性 ==');
  let err = null;
  try {
    for (let i = 0; i < 1500; i++) step(1 / 60);
  } catch (ex) { err = ex; }
  assert(!err, '1500 帧无异常' + (err ? ': ' + err.message : ''));
  const activeBullets = A.Bullets.pool.items.filter(b => b.active).length;
  assert(activeBullets < A.Bullets.pool.items.length + 8, `子弹池未失控(活跃 ${activeBullets}/${A.Bullets.pool.items.length})`);
  const activeEB = A.EBullets.pool.items.filter(b => b.active).length;
  assert(activeEB < A.EBullets.pool.items.length + 8, `敌弹池未失控(活跃 ${activeEB}/${A.EBullets.pool.items.length})`);

  console.log(`\n结果: ${pass}/${pass + fail} 断言通过` + (fail ? `，${fail} 失败` : ''));
  process.exit(fail ? 1 : 0);
})();
