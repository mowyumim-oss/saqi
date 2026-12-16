/* 殺氣 — shared combat simulation.
   Runs unchanged in the browser (single-player training, rendering mirror) and in Node (authoritative online rooms).
   It never touches the DOM, audio or canvas: anything visual is reported through W.emit(type, data). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SIM = factory();
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';
const PERF = .62;
const rnd = (a, b) => a + Math.random() * (b - a), clamp = (v, a, b) => v < a ? a : v > b ? b : v, lerp = (a, b, t) => a + (b - a) * t,
  ease = t => { t = clamp(t, 0, 1); return 1 - (1 - t) * (1 - t) };

const CH = {
 knight:{name:'騎士',desc:'高血量與架勢，盾擊破架。大招只能閃避。',hp:1000,spd:3.1,post:100,sta:100,nCost:10,atkCD:.85,comboWin:.5,dodgeCost:26,trail:'#fff4c2',ghost:'#ffe48a',role:'重裝・破架',bg:'radial-gradient(circle at 50% 38%,#6f9cff,#2a4fb8 45%,#101d55)',stats:{生命:1,速度:.62,架勢:1,攻速:.55},
  n:[{wind:.52,dmg:65,post:14,pp:10,range:2.3,lunge:.6},{wind:.6,dmg:90,post:20,pp:14,range:2.4,lunge:.9}],nRec:.32,
  s:{name:'盾擊',cd:7,cost:22,rec:.55,hits:[{wind:.62,dmg:80,post:40,pp:30,range:2,dash:4.5}]},
  u:{name:'聖劍・天光裁決',rec:.8,hits:[{wind:1.05,dmg:300,post:50,range:3,leap:1,unparry:1,stun:.8,kb:2}]}},
 assassin:{name:'刺客',desc:'颯爽的女刺客：速度快、閃避省體力，刀輕被擋也不太虧，影襲瞬移背後。',hp:820,spd:3.9,post:95,parryPen:.75,sta:100,nCost:8,atkCD:.75,comboWin:.45,dodgeCost:18,trail:'#e6c6ff',ghost:'#b48cff',role:'迅捷・瞬殺',bg:'radial-gradient(circle at 50% 38%,#e04a6e,#6a1f5c 45%,#1a0c2e)',stats:{生命:.82,速度:1,架勢:.95,攻速:.9},
  n:[{wind:.42,dmg:55,post:9,pp:8,range:1.8,lunge:.5},{wind:.42,dmg:55,post:9,pp:8,range:1.8,lunge:.5},{wind:.5,dmg:87,post:14,pp:10,range:1.9,lunge:.8}],nRec:.26,
  s:{name:'影襲',cd:6,cost:20,rec:.45,hits:[{wind:.5,dmg:100,post:18,pp:14,range:2,blink:'behind',maxd:8}]},
  u:{name:'影舞・千刃',rec:.7,hits:[{wind:.55,dmg:55,post:10,pp:5,range:2.2,blink:'front'},{wind:.32,dmg:55,post:10,pp:5,range:2.2},{wind:.3,dmg:55,post:10,pp:5,range:2.2},{wind:.3,dmg:55,post:10,pp:5,range:2.2},{wind:.38,dmg:80,post:14,pp:6,range:2.2,kb:1.2}]}}
,
 lancer:{name:'槍客',desc:'中距離反擊型：手最長，擺出迴風架式等你出手。',hp:920,spd:3.3,post:85,parryPen:.9,sta:100,nCost:11,atkCD:.85,comboWin:.5,dodgeCost:22,trail:'#c8ffe0',ghost:'#7fe0b0',role:'長槍・反擊',bg:'radial-gradient(circle at 50% 38%,#5fd8a0,#1f7a5a 45%,#0c2a22)',stats:{生命:.92,速度:.8,架勢:.85,攻速:.7},
  n:[{wind:.48,dmg:58,post:11,pp:9,range:2.8,lunge:.4},{wind:.62,dmg:86,post:18,pp:13,range:2.9,lunge:.6}],nRec:.38,
  s:{name:'迴風架式',cd:9,cost:24,rec:.6,counter:.5,hits:[{wind:.62,dmg:0,post:0,pp:0,range:0}],cnt:{dmg:90,post:30,pp:0,range:9,kb:.9,stun:.6}},
  u:{name:'嵐・百裂槍',rec:.8,hits:[{wind:.5,dmg:42,post:10,pp:5,range:3.2,dash:4.5},{wind:.22,dmg:42,post:10,pp:5,range:3.2},{wind:.22,dmg:42,post:10,pp:5,range:3.2},{wind:.22,dmg:42,post:10,pp:5,range:3.2},{wind:.8,dmg:125,post:30,range:3.4,unparry:1,kb:1.6}]}}
};
const DIFF = {
 basic:{key:'basic',desc:'反應慢、幾乎不連段、不會虛招',name:'基礎',parry:.3,react:.3,aggr:.35,think:.9,feint:0,dodge:.25,combo:.25,skill:.15},
 normal:{key:'normal',desc:'偶爾連段，會躲一半的大招',name:'普通',parry:.55,react:.24,aggr:.5,think:.7,feint:.08,dodge:.5,combo:.55,skill:.25},
 hard:{key:'hard',desc:'會用虛招，懂得抓你的破綻',name:'困難',parry:.8,react:.17,aggr:.65,think:.5,feint:.18,dodge:.8,combo:.75,skill:.35},
 master:{key:'master',desc:'能擋就一定擋，還會完美格擋',name:'大師',parry:1,react:.1,aggr:.75,think:.4,feint:.28,dodge:1,combo:.9,skill:.4}
};
const BUFT = {atk:.2, skill:.15, ult:.15, dodge:.15};
/* story-mode monsters (never playable). Same shape as CH so every combat rule applies to them.
   scale: sprite size, rad: body radius, height: metres (overhead UI), armor: no flinch unless posture-broken, mass: knockback divisor */
const NOSKILL = {name:'', cd:999, cost:999, rec:.5, hits:[{wind:.6, dmg:0, post:0, pp:0, range:1}]};
const MON = {
 slime:{name:'史萊姆', hp:150, spd:2.3, post:40, sta:100, nCost:0, atkCD:.9, comboWin:.4, dodgeCost:99, trail:'#b8ffd8', ghost:'#9ff0c0', scale:1, rad:.36, height:.95, mass:.8,
  n:[{wind:.68, dmg:30, post:10, pp:6, range:1.6, lunge:1.1}], nRec:.55, s:NOSKILL, u:NOSKILL, ai:{dist:1.3, cd:[1.3, 2.4], combo:0, skill:0, feint:0}},
 goblin:{name:'哥布林', hp:230, spd:3.3, post:50, sta:100, nCost:0, atkCD:.7, comboWin:.4, dodgeCost:99, trail:'#e8ffc0', ghost:'#a8e070', scale:1, rad:.38, height:1.45, mass:.9,
  n:[{wind:.44, dmg:32, post:8, pp:7, range:1.7, lunge:.6}, {wind:.48, dmg:40, post:10, pp:8, range:1.8, lunge:.7}], nRec:.35, s:NOSKILL, u:NOSKILL, ai:{dist:1.5, cd:[.9, 1.9], combo:.5, skill:0, feint:0}},
 spear:{name:'投矛哥布林', hp:180, spd:2.9, post:40, sta:100, nCost:0, atkCD:.9, comboWin:.4, dodgeCost:99, trail:'#f0e0b0', ghost:'#c0b080', scale:1, rad:.38, height:1.45, mass:.9,
  n:[{wind:.82, dmg:45, post:10, pp:8, range:10, proj:1}], nRec:.7, s:NOSKILL, u:NOSKILL, ai:{dist:5.6, cd:[1.8, 3.2], combo:0, skill:0, feint:0}},
 skeleton:{name:'骷髏兵', hp:320, spd:2.9, post:60, sta:100, nCost:0, atkCD:.8, comboWin:.45, dodgeCost:99, trail:'#d8f4ff', ghost:'#a0c8e0', scale:1, rad:.4, height:2, mass:1,
  n:[{wind:.5, dmg:45, post:12, pp:9, range:2.1, lunge:.6}, {wind:.56, dmg:55, post:14, pp:10, range:2.2, lunge:.7}], nRec:.38, s:NOSKILL, u:NOSKILL, ai:{dist:1.8, cd:[1, 2], combo:.55, skill:0, feint:.15}},
 golem:{name:'石魔像', hp:900, spd:2.0, post:140, sta:100, nCost:0, atkCD:1, comboWin:.4, dodgeCost:99, trail:'#ffd090', ghost:'#c09060', scale:1.45, rad:.75, height:2.9, mass:3, armor:1,
  n:[{wind:.95, dmg:105, post:38, pp:20, range:2.7, lunge:.4}], nRec:.75,
  s:{name:'震地', cd:6, cost:0, rec:.9, hits:[{wind:1.1, dmg:125, post:30, range:3.3, unparry:1, quake:1, kb:1.4}]}, u:NOSKILL, ai:{dist:2.2, cd:[1.6, 2.8], combo:0, skill:.3, feint:0}},
 kingGob:{name:'哥布林王', hp:1600, spd:2.6, post:180, sta:100, nCost:0, atkCD:.7, comboWin:.5, dodgeCost:99, trail:'#fff0a0', ghost:'#d0c060', scale:1.55, rad:.8, height:3, mass:3.5, armor:1, boss:1,
  n:[{wind:.62, dmg:60, post:16, pp:12, range:2.7, lunge:.6}, {wind:.46, dmg:60, post:16, pp:12, range:2.7, lunge:.5}, {wind:.72, dmg:95, post:26, pp:18, range:2.9, lunge:.8, kb:1}], nRec:.45,
  s:{name:'王之重擊', cd:7, cost:0, rec:.9, hits:[{wind:1.05, dmg:150, post:40, range:3.2, leap:1, unparry:1, quake:1, kb:1.6}]}, u:NOSKILL, ai:{dist:2.2, cd:[1, 1.9], combo:.75, skill:.28, feint:.12}},
 demon:{name:'魔王', hp:2600, spd:3.2, post:230, sta:100, nCost:0, atkCD:.6, comboWin:.5, dodgeCost:99, trail:'#e0a0ff', ghost:'#8040c0', scale:1.6, rad:.8, height:3.1, mass:4, armor:1, boss:1,
  n:[{wind:.56, dmg:70, post:18, pp:12, range:3, lunge:.7}, {wind:.4, dmg:70, post:18, pp:12, range:3, lunge:.6}, {wind:.62, dmg:105, post:28, pp:18, range:3.1, lunge:.9, kb:1}], nRec:.4,
  s:{name:'影踏', cd:6, cost:0, rec:.6, hits:[{wind:.62, dmg:110, post:24, pp:16, range:2.6, blink:'behind', maxd:12}]},
  u:{name:'冥獄爆裂', rec:.9, hits:[{wind:1.25, dmg:180, post:50, range:4.2, unparry:1, quake:1, kb:2}]}, noCutin:1, ai:{dist:2.4, cd:[.8, 1.6], combo:.8, skill:.25, feint:.22, ult:.18}}
};
MON.eliteSkel = Object.assign({}, MON.skeleton, {name:'精英骷髏', hp:560, post:90, elite:1, ai:{dist:1.8, cd:[.7, 1.4], combo:.8, skill:0, feint:.3}});
MON.eliteGob = Object.assign({}, MON.goblin, {name:'哥布林隊長', hp:380, post:70, elite:1, n:MON.goblin.n.concat([{wind:.55, dmg:55, post:14, pp:10, range:1.9, lunge:.8}]), ai:{dist:1.5, cd:[.7, 1.5], combo:.75, skill:0, feint:.15}});

/* ---------- world ---------- */
function newStats() { return {parry:0, perfect:0, feint:0, dodge:0, taken:0, hit:0, maxc:0, combo:0, kills:0} }
const statsOf = (W, i) => W.stats[i] || (W.stats[i] = newStats());
/* opt: {bestOf: 1|3|5, timeLimit: seconds per round (0 = none)} */
function newWorld(emit, opt) {
  opt = opt || {};
  const bestOf = [1, 3, 5].includes(opt.bestOf) ? opt.bestOf : 1, timeLimit = Math.max(0, +opt.timeLimit || 0);
  return {f:[null, null], hid:0, cutin:null, hitstop:0, intro:0, ts:1, over:0, simT:0, done:false, winner:-1,
    bestOf, need:Math.ceil(bestOf / 2), wins:[0, 0], round:1, timeLimit, timeLeft:timeLimit, timeup:false, multi:!!opt.multi, maxAtk:opt.maxAtk || 1, moreWaves:false,
    grace:[0, 0], online:false, stats:[newStats(), newStats()], emit:emit || (() => {})};
}
function resetF(f) {
  const C = f.C;
  Object.assign(f, {x:0, z:f.i ? 2.6 : -2.6, y:0, hp:C.hp, post:0, sta:C.sta, state:'idle', st:0, stDur:0, act:null, combo:-1, comboT:0, buf:null, parry:null, parries:{},
    iframe:0, flash:0, staDelay:0, postDelay:0, vx:0, vz:0, kx:0, kz:0, sq:0, moving:false, inq:[], ib:{}});
  f.cd = {atk:0, skill:0, dodge:0, feint:0}; f.dv = {x:0, z:0}; f.input.mx = f.input.mz = 0;
}
function mkF(W, i, type, x, z) {
  const C = CH[type] || MON[type];
  return {W, i, type, C, parries:{}, ai:null, x, z, y:0, face:0, hp:C.hp, post:0, sta:C.sta, meter:0, state:'idle', st:0, stDur:0, act:null,
    cd:{atk:0, skill:0, dodge:0, feint:0}, combo:-1, comboT:0, buf:null, parry:null, iframe:0, flash:0, staDelay:0, postDelay:0,
    dv:{x:0, z:0}, vx:0, vz:0, kx:0, kz:0, sq:0, slashN:0, moving:false, walkT:0, input:{mx:0, mz:0}, inq:[], ib:{}, opp:null, ctrl:null};
}
function setupDuel(W, typeA, typeB) {
  const a = mkF(W, 0, typeA, 0, -2.6), b = mkF(W, 1, typeB, 0, 2.6);
  a.opp = b; b.opp = a; W.f = [a, b]; return W;
}
const cur = f => f.act.def.hits[f.act.hi];
const dist = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);
function setState(f, s, d) { f.state = s; f.st = 0; f.stDur = d || 0 }
const em = (f, t, d) => f.W.emit(t, d);
function stat(f, k, v) { const s = statsOf(f.W, f.i); s[k] += (v == null ? 1 : v); em(f, 'stat', {i:f.i, k, v:v == null ? 1 : v}) }
function clampA(f) { const r = Math.hypot(f.x, f.z); if (r > 9.3) { f.x *= 9.3 / r; f.z *= 9.3 / r } }
function mid(f, o) { return [(f.x + o.x) / 2, 1.15 + Math.max(f.y, o.y) * .5, (f.z + o.z) / 2] }
function fx(f, o) { f.W.emit('fx', o) }
function burst(f, x, y, z, col, n, sp, sz, streak, gr) { f.W.emit('burst', {x, y, z, col, n, sp, sz, streak:streak || 0, gr:gr == null ? 6 : gr}) }

/* ---------- combat ---------- */
/* can f parry the attack o is winding up right now? (o defaults to f's locked target) */
function canParry(f, o) {
  o = o || f.opp; const W = f.W;
  if (!o || W.cutin || W.intro > 0 || o.state !== 'atk' || !o.act || o.act.phase !== 'wind' || cur(o).unparry || f.parries[o.act.hid]) return false;
  return f.state === 'idle' || f.state === 'parry' || f.state === 'guardok' || (f.state === 'atk' && f.act && f.act.phase === 'wind' && f.act.def.kind !== 'u');
}
/* the parryable attack closest to landing (multi-enemy: what Space / the generic button defends against) */
function urgent(f) {
  let best = null, bp = -1;
  for (const o of f.W.f) { if (o === f || o.state === 'ko' || !canParry(f, o)) continue; const p = o.act.t / cur(o).wind; if (p > bp) { bp = p; best = o } }
  return best;
}
const hasParries = f => { for (const k in f.parries) return true; return false };
/* info = {hid, prog} sent by an online client: what the defender actually saw when pressing */
function doParry(f, info, o) {
  o = o || f.opp;
  if (!canParry(f, o)) return false;
  const h = cur(o), sp = o.act.t / h.wind;
  let prog = sp;
  if (info) {
    if (info.hid !== o.act.hid) return false;
    const lag = (f.W.grace[f.i] * 2 + .06) / h.wind;           // how far behind the client's view can plausibly be
    prog = clamp(+info.prog || 0, Math.max(0, sp - lag), sp + .02);
  }
  if (f.state === 'atk') { if (f.act.def.kind === 'n') { f.combo = -1; f.cd.atk = .3 } f.act = null }
  if (f.state !== 'parry') setState(f, 'parry');
  f.parry = f.parries[o.act.hid] = {hid:o.act.hid, prog, from:o.i}; f.sq = .05; em(f, 'sfx', {k:'arm', to:f.i}); return true;
}
function doDodge(f, mx, mz) {
  const C = f.C; if (f.state !== 'idle' || f.cd.dodge > 0 || f.sta < C.dodgeCost) return false;
  if (Math.hypot(mx, mz) < .2) { mx = 0; mz = -1 }
  const m = Math.hypot(mx, mz); mx /= m; mz /= m;
  const o = f.opp, d = dist(f, o) || 1, fx_ = (o.x - f.x) / d, fz = (o.z - f.z) / d;
  f.dv.x = (fx_ * mz + fz * mx) * 9; f.dv.z = (fz * mz - fx_ * mx) * 9; setState(f, 'dodge', .34); f.iframe = .28; f.cd.dodge = .45; f.sta -= C.dodgeCost; f.staDelay = .7; f.combo = -1; f.comboT = 0;
  em(f, 'dust', {i:f.i, n:8}); em(f, 'sfx', {k:'dodge'}); return true;
}
function startAttack(f, kind) {
  const C = f.C, o = f.opp, W = f.W; let def;
  if (f.state !== 'idle' || o.state === 'ko' || W.intro > 0) return false;
  if (kind === 'n') { if (f.cd.atk > 0 || f.sta < C.nCost) return false; const idx = f.comboT > 0 ? f.combo + 1 : 0; if (idx >= C.n.length) return false; def = {hits:[C.n[idx]], rec:C.nRec, kind:'n', ci:idx}; f.combo = idx; f.comboT = 0; f.sta -= C.nCost }
  else if (kind === 's' && C.s.counter) { if (f.cd.skill > 0 || f.sta < C.s.cost) return false; f.cd.skill = C.s.cd; f.sta -= C.s.cost; f.staDelay = .7; f.combo = -1; f.comboT = 0; setState(f, 'counter', C.s.counter); f.sq = .06; em(f, 'sfx', {k:'arm'}); fx(f, {t:'ring', x:f.x, y:1, z:f.z, r0:.3, r1:1.1, w:.6, col:'#9ff0c8', life:.25, max:.25}); return true }
  else if (kind === 's') { const h = C.s.hits[0]; if (f.cd.skill > 0 || f.sta < C.s.cost || (h.maxd && dist(f, o) > h.maxd)) return false; def = {hits:C.s.hits, rec:C.s.rec, kind:'s'}; f.cd.skill = C.s.cd; f.sta -= C.s.cost; f.combo = -1; f.comboT = 0 }
  else { if (f.meter < 100) return false; f.meter = 0; def = {hits:C.u.hits, rec:C.u.rec, kind:'u'}; if (!C.noCutin) { W.cutin = {i:f.i, t:0, dur:1.3}; em(f, 'cutin', {i:f.i}) } em(f, 'sfx', {k:'ult'}); f.combo = -1; f.comboT = 0 }
  f.staDelay = .7; setState(f, 'atk'); f.act = {def, hi:0, phase:'wind', t:0, hid:0, feintAt:null, trav:0, lg:0, tk:0}; startHit(f); return true;
}
function startHit(f) {
  const a = f.act, h = cur(f), o = f.opp, W = f.W; a.hid = ++W.hid; a.t = 0; a.phase = 'wind'; a.trav = 0; a.lg = 0; a.tk = 0;
  const d = dist(f, o) || 1, ux = (o.x - f.x) / d, uz = (o.z - f.z) / d;
  if (h.blink === 'behind') { em(f, 'ghost', {i:f.i, life:.4}); em(f, 'puff', {x:f.x, z:f.z}); f.x = o.x + ux * 1.3; f.z = o.z + uz * 1.3; clampA(f); em(f, 'puff', {x:f.x, z:f.z}) }
  if (h.blink === 'front') { em(f, 'ghost', {i:f.i, life:.4}); em(f, 'puff', {x:f.x, z:f.z}); f.x = o.x - ux * 1.5; f.z = o.z - uz * 1.5; em(f, 'puff', {x:f.x, z:f.z}) }
  if (h.leap) { a.sx = f.x; a.sz = f.z; a.tx = o.x - ux * 1.5; a.tz = o.z - uz * 1.5; f.sq = .12 }
  em(f, 'sfx', {k:h.unparry ? 'warnU' : 'warn', to:o.i});
}
function slashFx(f, o, kind) {
  const d = dist(f, o) || 1, ux = (o.x - f.x) / d, uz = (o.z - f.z) / d, r = Math.min(d, 1.3) * .7, angs = [-.55, .6, -.15, .35], n = f.slashN++;
  fx(f, {t:'slash', x:f.x + ux * r, y:1.05 + f.y * .6, z:f.z + uz * r, ang:angs[n % 4], fl:n & 1, col:f.C.trail, r:kind === 'u' ? 1.55 : 1.05, life:.17, max:.17});
}
function resolveHit(f) {
  const o = f.opp, h = cur(f), a = f.act, W = f.W; let d = dist(f, o);
  if (h.lunge && d > 1.05 && a.lg < h.lunge) { const m = Math.min(h.lunge - a.lg, d - 1.05); f.x += (o.x - f.x) / d * m; f.z += (o.z - f.z) / d * m; d -= m }
  em(f, 'sfx', {k:'swing'}); f.sq = -.09;
  if (a.def.kind === 's' && f.type === 'knight') { const m = mid(f, o); fx(f, {t:'ring', x:m[0], y:m[1], z:m[2], r0:.2, r1:1, w:1, col:'#ffd76a', life:.22, max:.22}); em(f, 'dust', {i:f.i, n:10}) }
  else if (h.proj) fx(f, {t:'line', x1:f.x, y1:1.25 * (f.C.scale || 1), z1:f.z, x2:o.x, y2:1.1, z2:o.z, col:'#f3e3b0', life:.16, max:.16});
  else slashFx(f, o, a.def.kind);
  if (h.quake) { fx(f, {t:'gring', x:f.x, z:f.z, r0:.4, r1:h.range, col:'#ffb070', life:.45, max:.45}); em(f, 'dust', {i:f.i, n:20}); em(f, 'shake', {v:8}); em(f, 'sfx', {k:'land'}) }
  if (h.leap) { fx(f, {t:'gring', x:f.x, z:f.z, r0:.3, r1:3.2, col:'#fff3c0', life:.45, max:.45}); fx(f, {t:'gring', x:f.x, z:f.z, r0:.2, r1:2, col:'#ffffff', life:.3, max:.3}); em(f, 'dust', {i:f.i, n:26}); em(f, 'shake', {v:10}); f.sq = .16; em(f, 'sfx', {k:'land'}); em(f, 'vib', {p:60}) }
  if (o.state === 'ko' || d > h.range + .3) return;
  if (o.state === 'dodge' && o.iframe > 0) { em(f, 'text', {i:o.i, txt:'閃避', col:'#d8f4ff', self:1}); stat(o, 'dodge'); return }
  if (!h.unparry && o.state === 'counter') { counterOk(f, o); return }
  if (!h.unparry && (o.state === 'parry' || o.state === 'guardok') && o.parries[f.act.hid]) { parryOk(f, o, h); return }
  land(f, o, h);
}
function parryOk(f, o, h) {
  const W = f.W, pe = o.parries[f.act.hid], perfect = pe.prog >= PERF, ult = f.act.def.kind === 'u';
  delete o.parries[f.act.hid]; o.parry = null; setState(o, 'guardok', ult ? .1 : .22); o.sq = .08;
  if (!perfect) { o.post += h.pp; o.postDelay = 1.1 }
  o.meter = Math.min(100, o.meter + (perfect ? 20 : 12));
  stat(o, 'parry'); if (perfect) stat(o, 'perfect');
  const m = mid(f, o);
  fx(f, {t:'ring', x:m[0], y:m[1], z:m[2], r0:.12, r1:perfect ? 1.7 : 1.1, w:perfect ? 1.4 : .9, col:perfect ? '#ffffff' : '#ffe066', life:perfect ? .36 : .24, max:perfect ? .36 : .24});
  if (perfect) fx(f, {t:'ring', x:m[0], y:m[1], z:m[2], r0:.05, r1:.9, w:1, col:'#fff6a0', life:.22, max:.22});
  burst(f, m[0], m[1], m[2], perfect ? '#ffffff' : '#fff2a0', perfect ? 18 : 10, perfect ? 7 : 5, .05, 1, 9); burst(f, m[0], m[1], m[2], '#ffc93c', perfect ? 12 : 8, 4, .05, 1, 9);
  em(f, 'text', {i:o.i, txt:perfect ? '完美格擋!' : '格擋!', col:perfect ? '#fff36a' : '#bfe9ff', big:perfect, self:1});
  W.hitstop = perfect ? .16 : .075; em(f, 'shake', {v:perfect ? 7 : 3.5}); em(f, 'sfx', {k:perfect ? 'perfect' : 'parry'});
  if (perfect) em(f, 'flash', {to:o.i, a:.42, c:'#ffffff', zk:.06});
  em(f, 'vib', {to:o.i, p:perfect ? [18, 30, 28] : 16}); em(f, 'vib', {to:f.i, p:12});
  checkBreak(o);
  if (!ult) {
    const pen = f.C.parryPen || 1; f.post += (perfect ? 24 : 10) * pen; f.postDelay = 1.1; const k = f.act.def.kind; f.act = null; if (k === 'n') { f.combo = -1; f.cd.atk = .5 }
    setState(f, 'stagger', (perfect ? .9 : .42) * pen); f.sq = -.12;
    const d = dist(f, o) || 1; f.kx = (f.x - o.x) / d * (perfect ? 4.5 : 2.5); f.kz = (f.z - o.z) / d * (perfect ? 4.5 : 2.5); checkBreak(f);
  }
}
/* o was in 迴風架式 when f's blow arrived: the blow is turned aside and o strikes back */
function counterOk(f, o) {
  const W = f.W, m = mid(f, o);
  setState(o, 'guardok', .25); o.sq = .1; o.meter = Math.min(100, o.meter + 18); stat(o, 'parry'); stat(o, 'perfect');
  em(f, 'text', {i:o.i, txt:'反擊!', col:'#9ff0c8', big:1});
  fx(f, {t:'ring', x:m[0], y:m[1], z:m[2], r0:.1, r1:1.6, w:1.4, col:'#c8ffe0', life:.36, max:.36}); burst(f, m[0], m[1], m[2], '#c8ffe0', 18, 7, .05, 1, 9);
  em(f, 'sfx', {k:'perfect'}); em(f, 'flash', {to:o.i, a:.35, c:'#e8fff2', zk:.05}); W.hitstop = .14;
  if (f.act && f.act.def.kind === 'n') { f.combo = -1; f.cd.atk = .5 }
  f.act = null; if (f.state === 'atk') setState(f, 'idle');
  fx(o, {t:'slash', x:m[0], y:1.1, z:m[2], ang:.2, fl:0, col:o.C.trail, r:1.3, life:.18, max:.18});
  land(o, f, o.C.s.cnt);
}
function land(f, o, h) {
  const W = f.W, br = o.state === 'broken', dmg = Math.round(h.dmg * (br ? 1.5 : 1));
  o.hp = Math.max(0, o.hp - dmg); o.post += h.post; o.postDelay = 1.1;
  f.meter = Math.min(100, f.meter + dmg * .12); o.meter = Math.min(100, o.meter + dmg * .08);
  const armor = (o.state === 'atk' && o.act && o.act.def.kind === 'u') || (o.C.armor && o.state !== 'broken');
  if (!armor && !br) { if (o.state === 'atk' && o.act) { if (o.act.def.kind === 'n') { o.combo = -1; o.cd.atk = .4 } o.act = null } o.parry = null; o.parries = {}; o.y = 0; setState(o, 'hitstun', h.stun || .36) }
  const d = dist(f, o) || 1, kb = (h.kb || .35) / (o.C.mass || 1); o.kx = (o.x - f.x) / d * kb * 9; o.kz = (o.z - f.z) / d * kb * 9;
  o.flash = .16; o.sq = .15;
  W.hitstop = Math.max(W.hitstop, .045 + dmg / 2600); em(f, 'shake', {v:2.5 + dmg / 35});
  const hx = lerp(f.x, o.x, .75), hz = lerp(f.z, o.z, .75);
  burst(f, hx, 1.15, hz, '#ff6a5a', 10, 3.5, .06); burst(f, hx, 1.15, hz, '#ffffff', 8, 6, .045, 1, 4);
  fx(f, {t:'ring', x:hx, y:1.15, z:hz, r0:.1, r1:.7, w:.8, col:'#ffffff', life:.14, max:.14});
  em(f, 'text', {i:o.i, txt:String(dmg), col:br ? '#ffcf3a' : '#ffffff', big:br || dmg >= 150, dmg:1});
  em(f, 'hurt', {i:o.i, dmg}); stat(o, 'taken', dmg); em(f, 'flash', {to:o.i, a:.2, c:'#ff3e5a'}); em(f, 'vib', {to:o.i, p:25 + Math.min(60, dmg / 4)});
  const so = statsOf(W, o.i), sf = statsOf(W, f.i); so.combo = 0; if (W.simT - (sf.lt == null ? -9 : sf.lt) > 1.4) sf.combo = 0; sf.lt = W.simT; sf.combo++; sf.maxc = Math.max(sf.maxc, sf.combo); stat(f, 'hit'); em(f, 'combo', {i:f.i, n:sf.combo});
  em(f, 'sfx', {k:'hit'});
  if (o.hp <= 0) ko(o, f); else checkBreak(o);
}
function checkBreak(f) {
  if (f.post >= f.C.post && f.state !== 'broken' && f.state !== 'ko') {
    f.post = f.C.post; f.act = null; f.parry = null; f.parries = {}; f.y = 0; setState(f, 'broken', 1.6);
    em(f, 'text', {i:f.i, txt:'破架!', col:'#ff7a5a', big:1}); em(f, 'sfx', {k:'break'});
    fx(f, {t:'ring', x:f.x, y:1.2, z:f.z, r0:.3, r1:1.5, w:1.2, col:'#ff7a5a', life:.3, max:.3}); em(f, 'shake', {v:6}); em(f, 'vib', {to:f.i, p:80});
  }
}
function ko(o, f) {
  const W = o.W; setState(o, 'ko'); o.act = null; o.parry = null; o.parries = {}; o.y = 0;
  if (W.multi && o.i !== 0) {
    stat(W.f[0], 'kills'); em(o, 'kill', {i:o.i});
    if (W.f.some((x, i) => i > 0 && x.state !== 'ko') || W.moreWaves) {
      W.hitstop = Math.max(W.hitstop, .1); em(o, 'shake', {v:6}); burst(o, o.x, 1, o.z, '#ffffff', 16, 5, .06, 1, 5); em(o, 'sfx', {k:'break'}); return;
    }
    W.winner = 0;
  } else W.winner = f ? f.i : o.opp.i;
  W.ts = .25; W.over = 1.7; W.hitstop = .22; W.timeup = false;
  em(o, 'shake', {v:12}); em(o, 'flash', {a:.5, c:'#ffffff'});
  burst(o, o.x, 1.1, o.z, '#ffffff', 26, 6, .07, 1, 5); fx(o, {t:'ring', x:o.x, y:1.1, z:o.z, r0:.2, r1:2.6, w:1.6, col:'#ffffff', life:.5, max:.5});
  em(o, 'sfx', {k:'ko'}); em(o, 'vib', {p:[60, 40, 120]}); em(o, 'ko', {i:o.i, winner:W.winner});
}
function doFeint(f) {
  if (f.state !== 'atk' || !f.act || f.act.phase !== 'wind' || f.act.def.kind === 'u') return false;
  const h = cur(f); if (f.act.t / h.wind > .9 || f.cd.feint > 0 || f.sta < 15) return false;
  const o = f.opp; f.sta -= 15; f.staDelay = .7; f.cd.feint = 1.4;
  if (o.parries && o.parries[f.act.hid]) { o.parry = null; o.parries = {}; setState(o, 'whiff', .7); o.post += 15; o.postDelay = 1.1; em(f, 'text', {i:o.i, txt:'被騙了!', col:'#ffb0d0', big:1}); stat(f, 'feint'); em(f, 'sfx', {k:'whiff'}); checkBreak(o) }
  const k = f.act.def.kind; f.act = null; if (k === 'n') { f.combo = -1; f.cd.atk = .25 } setState(f, 'feintrec', .2); return true;
}
function updAtk(f, dt, d, fx_, fz) {
  const a = f.act, h = cur(f), W = f.W;
  if (a.phase === 'wind') {
    a.t += dt; const pr = a.t / h.wind;
    if (!a.tk && pr >= PERF) { a.tk = 1; if (!h.unparry) em(f, 'sfx', {k:'tick', to:f.opp.i}) }
    if (h.lunge && pr > .7 && a.lg < h.lunge && d > 1.05) { const m = Math.min(h.lunge / (h.wind * .3) * dt, h.lunge - a.lg, d - 1.05); f.x += fx_ * m; f.z += fz * m; a.lg += m }
    if (h.dash && pr > .5 && d > 1.3 && a.trav < h.dash) { const m = Math.min(13 * dt, d - 1.3); f.x += fx_ * m; f.z += fz * m; a.trav += m; if (Math.random() < dt * 50) em(f, 'dust', {i:f.i, n:1}) }
    if (h.leap) { const q = Math.min(1, pr / .88); f.x = lerp(a.sx, a.tx, ease(q)); f.z = lerp(a.sz, a.tz, ease(q)); f.y = Math.sin(q * Math.PI) * 2.4 }
    if (a.feintAt != null && a.t >= a.feintAt) { a.feintAt = null; doFeint(f); if (f.act !== a) return }
    /* online: the hit waits a little longer for the defender's parry to cross the network (favour the defender) */
    const grace = h.unparry ? 0 : (W.grace[f.opp.i] || 0);
    if (a.t >= h.wind + grace) {
      f.y = 0; resolveHit(f); if (f.state !== 'atk' || f.act !== a) return;
      if (a.hi < a.def.hits.length - 1) { a.hi++; startHit(f) } else { a.phase = 'rec'; a.t = 0 }
    }
  } else {
    a.t += dt;
    if (a.t >= a.def.rec) {
      const k = a.def.kind; setState(f, 'idle'); f.act = null;
      if (k === 'n') { if (f.combo < f.C.n.length - 1) f.comboT = f.C.comboWin; else { f.combo = -1; f.cd.atk = f.C.atkCD } }
      if (f.buf) { const b = f.buf; f.buf = null; startAttack(f, b) }
    }
  }
}
function upd(f, dt) {
  const o = f.opp, C = f.C;
  for (const k in f.cd) f.cd[k] = Math.max(0, f.cd[k] - dt);
  f.flash = Math.max(0, f.flash - dt); f.iframe = Math.max(0, f.iframe - dt); f.sq *= Math.exp(-dt * 11);
  f.staDelay -= dt; if (f.staDelay <= 0) f.sta = Math.min(C.sta, f.sta + 26 * dt);
  f.postDelay -= dt; if (f.postDelay <= 0 && f.state !== 'broken') f.post = Math.max(0, f.post - 14 * dt);
  if (f.comboT > 0) { f.comboT -= dt; if (f.comboT <= 0) { f.combo = -1; f.cd.atk = C.atkCD * .6 } }
  const dx = o.x - f.x, dz = o.z - f.z, d = Math.hypot(dx, dz) || 1, fx_ = dx / d, fz = dz / d;
  if (f.state !== 'ko') f.face = Math.atan2(dx, dz);
  f.st += dt;
  let tvx = 0, tvz = 0, rate = 22;
  if (f.state === 'idle') { const {mx, mz} = f.input, m = Math.hypot(mx, mz); if (m > .15) { const k = Math.min(1, m) / m * C.spd; tvx = (fx_ * mz + fz * mx) * k; tvz = (fz * mz - fx_ * mx) * k } rate = 14 }
  const vk = 1 - Math.exp(-rate * dt); f.vx += (tvx - f.vx) * vk; f.vz += (tvz - f.vz) * vk;
  if (f.state !== 'ko') { f.x += f.vx * dt; f.z += f.vz * dt }
  const sp = Math.hypot(f.vx, f.vz); f.moving = f.state === 'idle' && sp > .35; if (f.moving) f.walkT += dt * Math.min(1.15, sp / C.spd);
  if (f.kx || f.kz) { f.x += f.kx * dt; f.z += f.kz * dt; const kk = Math.exp(-9 * dt); f.kx *= kk; f.kz *= kk; if (Math.abs(f.kx) + Math.abs(f.kz) < .03) f.kx = f.kz = 0 }
  switch (f.state) {
    case 'idle': break;
    case 'atk': updAtk(f, dt, d, fx_, fz); break;
    case 'parry': {
      for (const k in f.parries) { const e = f.parries[k], a = f.W.f[e.from]; if (!(a && a.state === 'atk' && a.act && a.act.hid === e.hid)) delete f.parries[k] }
      if (!hasParries(f)) { f.parry = null; setState(f, 'idle') } break;
    }
    case 'counter': if (f.st >= f.stDur) { setState(f, 'stagger', .5); em(f, 'text', {i:f.i, txt:'架空', col:'#c8d0e0', self:1}) } break;
    case 'dodge': { const k = Math.max(0, 1 - f.st / f.stDur); f.x += f.dv.x * k * dt * 1.9; f.z += f.dv.z * k * dt * 1.9; if (f.st >= f.stDur) setState(f, 'idle'); break }
    case 'ko': break;
    default: if (f.st >= f.stDur) { if (f.state === 'broken') f.post = 0; setState(f, f.state === 'guardok' && hasParries(f) ? 'parry' : 'idle') }
  }
  if (f.y > 0 && f.state !== 'atk') f.y = Math.max(0, f.y - 8 * dt);
  clampA(f);
}
function separate(a, b) { const R = (a.C.rad || .42) + (b.C.rad || .42), dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz); if (d < R && d > 0) { const p = (R - d) / 2; a.x -= dx / d * p; a.z -= dz / d * p; b.x += dx / d * p; b.z += dz / d * p } }

/* ---------- controllers ---------- */
/* queued presses: {a, hid?, prog?}. Movement is in f.input. Same buffer rules for keyboard, touch and network. */
function inputCtrl(f) {
  const W = f.W, mx = f.input.mx, mz = f.input.mz;
  for (const p of f.inq) {
    if (p.a === 'parry') { let o = p.vs != null ? W.f[p.vs] : null; if (!o && W.multi) o = urgent(f); doParry(f, W.online ? p : null, o) }
    else if (p.a === 'feint') doFeint(f);
    else if (BUFT[p.a]) { f.ib[p.a] = W.simT; const C = f.C, cost = p.a === 'atk' ? C.nCost : p.a === 'skill' ? C.s.cost : p.a === 'dodge' ? C.dodgeCost : 0; if (cost && f.sta < cost) em(f, 'stawarn', {to:f.i}) }
  }
  f.inq.length = 0;
  for (const a of ['dodge', 'ult', 'skill', 'atk']) {
    if (f.ib[a] == null) continue;
    if (W.simT - f.ib[a] > BUFT[a]) { delete f.ib[a]; continue }
    let ok = false;
    if (a === 'dodge') ok = doDodge(f, mx, mz); else if (a === 'ult') ok = startAttack(f, 'u'); else if (a === 'skill') ok = startAttack(f, 's');
    else { ok = startAttack(f, 'n'); if (!ok && f.state === 'atk' && f.act && f.act.phase === 'rec' && f.act.def.kind === 'n') { f.buf = 'n'; ok = true } }
    if (ok) delete f.ib[a];
  }
}
function mkBot(dk) { return {D:DIFF[dk] || DIFF.normal, seen:0, plan:null, think:.6, strafe:1, strafeT:0, wantD:1.5, cr:null} }
function botCtrl(B) {
  return function (f, dt) {
    const o = f.opp, D = B.D, inp = f.input; inp.mx = 0; inp.mz = 0;
    if (f.state === 'ko' || o.state === 'ko') return;
    if (o.state === 'atk' && o.act && o.act.phase === 'wind') {
      const h = cur(o);
      if (o.act.hid !== B.seen) {
        B.seen = o.act.hid; B.plan = null;
        if (h.unparry) { if (Math.random() < D.dodge) B.plan = {type:'dodge', at:h.wind - rnd(.1, .2)} }
        else if (Math.random() < D.parry) { let at = D.key === 'master' ? h.wind * rnd(.35, .88) : rnd(D.react, Math.max(D.react, h.wind * .92)); if (at > h.wind * .95) at = h.wind * .9; B.plan = {type:'parry', at} }
      }
      if (f.type === 'lancer' && f.state === 'idle' && f.cd.skill <= 0 && o.act.t / h.wind > .3 && o.act.t / h.wind < .7 && !h.unparry && Math.random() < D.skill * dt * 6) { startAttack(f, 's'); B.plan = null }
      if (B.plan && o.act.t >= B.plan.at) { if (B.plan.type === 'parry') { if (canParry(f)) { doParry(f); B.plan = null } } else if (f.state === 'idle') { doDodge(f, 0, -1); B.plan = null } }
    } else B.plan = null;
    if (f.state === 'atk' && f.act && f.act.phase === 'rec' && f.act.def.kind === 'n' && f.combo < f.C.n.length - 1) { if (B.cr === null) B.cr = Math.random() < D.combo; if (B.cr && !f.buf) f.buf = 'n' } else if (f.state !== 'atk') B.cr = null;
    B.think -= dt; B.strafeT -= dt; if (B.strafeT <= 0) { B.strafe = Math.random() < .5 ? -1 : 1; B.strafeT = rnd(1, 2.5) }
    const d = dist(f, o), rng = f.C.n[0].range, opening = ['stagger', 'whiff', 'broken', 'hitstun'].includes(o.state) || (o.state === 'atk' && o.act && o.act.phase === 'rec');
    if (opening && d <= rng + .3) B.think = Math.min(B.think, D.react);
    if (f.state === 'idle') {
      if (B.think <= 0) {
        B.think = D.think * rnd(.6, 1.4);
        if (f.meter >= 100 && Math.random() < .6 && d < 7) startAttack(f, 'u');
        else if (d <= rng + .2) {
          if (opening || Math.random() < D.aggr) { if (f.cd.skill <= 0 && Math.random() < D.skill) startAttack(f, 's'); else startAttack(f, 'n'); if (f.state === 'atk' && f.act && f.act.def.kind !== 'u' && Math.random() < D.feint) f.act.feintAt = cur(f).wind * rnd(.45, .78) }
          else B.wantD = rng + rnd(.8, 1.8);
        }
        else if (f.type === 'assassin' && f.cd.skill <= 0 && d < 7 && Math.random() < D.skill * .6) startAttack(f, 's');
        else B.wantD = rng * .8;
      }
      if (f.state === 'idle') { const df = d - B.wantD; inp.mz = Math.abs(df) > .25 ? Math.sign(df) : 0; inp.mx = B.strafe * .6; if (f.sta < 25) inp.mz = -1 }
    }
  };
}

/* ---------- story-mode helpers ---------- */
const SLOTS = [0, -.75, .75, -1.3, 1.3, -1.8, 1.8];
function spawn(W, type, x, z) {
  const P = W.f[0], f = mkF(W, W.f.length, type, x, z); f.opp = P;
  const used = new Set(W.f.filter(e => e.i > 0 && e.state !== 'ko' && e.ai).map(e => e.ai.slotN));
  let n = 0; while (used.has(n)) n++;
  f.ai = {cd:rnd(.8, 1.8), slotN:n, slot:SLOTS[n % SLOTS.length], cr:null};
  f.ctrl = monsterCtrl; W.f.push(f); statsOf(W, f.i);
  if (!P.opp || P.opp.state === 'ko' || P.opp === P) P.opp = f;
  return f;
}
/* keep the player locked on: stay on the current target unless it fell or another is much closer */
function retarget(W, force) {
  const P = W.f[0]; let cur_ = P.opp && P.opp !== P && P.opp.state !== 'ko' ? P.opp : null, best = null, bs = 1e9;
  for (const e of W.f) { if (e.i === 0 || e.state === 'ko') continue; const s = dist(P, e); if (s < bs) { bs = s; best = e } }
  if (!best) return P.opp;
  if (force) { const al = W.f.filter(e => e.i > 0 && e.state !== 'ko'); if (al.length) { const k = al.indexOf(cur_); P.opp = al[(k + 1) % al.length] } return P.opp }
  if (!cur_ || dist(P, cur_) > bs * 1.8 + 1) P.opp = best;
  return P.opp;
}
function monsterCtrl(f, dt) {
  const W = f.W, P = W.f[0], A = f.ai, D = f.C.ai, inp = f.input; inp.mx = 0; inp.mz = 0;
  if (P.state === 'ko') return;
  /* formation: hold a slot in front of the player's view so attacks stay visible */
  const t = P.opp && P.opp !== P && P.opp.state !== 'ko' ? P.opp : f;
  let fx = t.x - P.x, fz = t.z - P.z; const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
  const ca = Math.cos(A.slot), sa = Math.sin(A.slot), wx = P.x + (fx * ca - fz * sa) * D.dist, wz = P.z + (fx * sa + fz * ca) * D.dist;
  const d = dist(f, P) || 1, ux = (P.x - f.x) / d, uz = (P.z - f.z) / d, tx = wx - f.x, tz = wz - f.z;
  let mz = tx * ux + tz * uz, mx = tx * uz - tz * ux; const m = Math.hypot(mx, mz);
  if (m > .3) { inp.mx = mx / Math.max(1, m); inp.mz = mz / Math.max(1, m) }
  if (f.state === 'atk' && f.act && f.act.phase === 'rec' && f.act.def.kind === 'n' && f.combo < f.C.n.length - 1) { if (A.cr === null) A.cr = Math.random() < D.combo; if (A.cr && !f.buf) f.buf = 'n' } else if (f.state !== 'atk') A.cr = null;
  if (f.state !== 'idle') return;
  A.cd -= dt; const range = f.C.n[0].range;
  const sk = f.C.s.hits[0], skillOk = f.cd.skill <= 0 && D.skill > 0 && (sk.maxd ? d < sk.maxd : d <= sk.range + .2);
  if (A.cd > 0 || (d > range + .25 && !skillOk)) return;
  let winding = 0; for (const e of W.f) if (e.i > 0 && e.state === 'atk' && e.act && e.act.phase === 'wind') winding++;
  if (winding >= W.maxAtk) { A.cd = rnd(.15, .45); return }
  let ok = false;
  if (D.ult && f.meter >= 100 && Math.random() < D.ult * 3) ok = startAttack(f, 'u');
  if (!ok && skillOk && Math.random() < D.skill) ok = startAttack(f, 's');
  if (!ok && d <= range + .25) ok = startAttack(f, 'n');
  if (ok && f.act && f.act.def.kind !== 'u' && Math.random() < D.feint) f.act.feintAt = cur(f).wind * rnd(.45, .8);
  A.cd = rnd(D.cd[0], D.cd[1]) * (W.aggro || 1);
}

/* ---------- one simulation step ---------- */
function step(W, dt) {
  if (W.cutin) { W.cutin.t += dt; if (W.cutin.t >= W.cutin.dur) W.cutin = null; for (const f of W.f) { f.inq.length = 0; f.ib = {} } return }
  if (W.hitstop > 0) { W.hitstop -= dt; return }
  if (W.intro > 0) { const was = W.intro; W.intro -= dt; if (was > .8 && W.intro <= .8) W.emit('gong', {}) }
  if (W.over > 0) {
    W.over -= dt;
    if (W.over <= 0) {
      if (W.multi) { W.done = true; W.emit('end', {winner:W.winner}); return }
      W.wins[W.winner]++;
      if (W.wins[W.winner] >= W.need) { W.done = true; W.emit('end', {winner:W.winner, wins:W.wins.slice()}); return }
      W.round++; W.intro = 1.8; W.ts = 1; W.timeLeft = W.timeLimit; W.timeup = false; W.hitstop = 0; W.cutin = null; W.winner = -1;
      for (const f of W.f) resetF(f);
      W.emit('round', {n:W.round, wins:W.wins.slice()}); return;
    }
  }
  const sdt = dt * W.ts; W.simT += sdt;
  const [a, b] = W.f;
  const live = W.intro <= 0 && W.over <= 0 && (W.multi ? a.state !== 'ko' && (W.moreWaves || W.f.some((x, i) => i > 0 && x.state !== 'ko')) : a.state !== 'ko' && b.state !== 'ko');
  if (W.multi) {
    for (const f of W.f) { if (f.state === 'ko' && f.i > 0) { f.st += sdt; continue } if (live && f.ctrl) f.ctrl(f, sdt); else { f.inq.length = 0; f.ib = {}; f.input.mx = f.input.mz = 0 } }
    const al = W.f.filter(f => !(f.state === 'ko' && f.i > 0));
    for (const f of al) upd(f, sdt);
    for (let i = 0; i < al.length; i++) for (let j = i + 1; j < al.length; j++) separate(al[i], al[j]);
    return;
  }
  if (live && W.timeLimit > 0) {
    W.timeLeft -= dt;
    if (W.timeLeft <= 0) {
      W.timeLeft = 0; const ra = a.hp / a.C.hp, rb = b.hp / b.C.hp;
      W.winner = ra > rb + 1e-6 ? 0 : rb > ra + 1e-6 ? 1 : a.post / a.C.post < b.post / b.C.post ? 0 : b.post / b.C.post < a.post / a.C.post ? 1 : (Math.random() < .5 ? 0 : 1);
      W.timeup = true; W.over = 1.7; W.ts = .4; W.emit('timeup', {winner:W.winner}); W.emit('sfx', {k:'gong'});
    }
  }
  for (const f of W.f) { if (live && f.ctrl) f.ctrl(f, sdt); else { f.inq.length = 0; f.ib = {}; f.input.mx = f.input.mz = 0 } }
  upd(a, sdt); upd(b, sdt); separate(a, b);
}

/* ---------- network snapshot ---------- */
const r3 = v => Math.round(v * 1000) / 1000;
function packF(f) {
  const a = f.act;
  return [r3(f.x), r3(f.z), r3(f.y), r3(f.face), f.state, r3(f.st), r3(f.stDur), f.hp, r3(f.post), r3(f.sta), r3(f.meter),
    a ? [a.def.kind, a.hi, a.phase === 'wind' ? 0 : 1, r3(a.t), a.hid, a.def.ci || 0] : 0,
    r3(f.flash), r3(f.sq), f.moving ? 1 : 0, r3(f.walkT), r3(f.cd.atk), r3(f.cd.skill), r3(f.cd.feint), f.parry ? f.parry.hid : 0, f.combo];
}
function packW(W) { return {c:W.cutin ? [W.cutin.i, r3(W.cutin.t)] : 0, h:r3(W.hitstop), n:r3(W.intro), o:r3(W.over), ts:W.ts, r:[W.round, W.wins[0], W.wins[1], Math.round(W.timeLeft * 10) / 10, W.bestOf, W.timeLimit, W.timeup ? 1 : 0, W.winner], f:[packF(W.f[0]), packF(W.f[1])]} }
function defFor(C, kind, ci) { return kind === 'n' ? {hits:[C.n[ci]], rec:C.nRec, kind:'n', ci} : kind === 's' ? {hits:C.s.hits, rec:C.s.rec, kind:'s'} : {hits:C.u.hits, rec:C.u.rec, kind:'u'} }
function unpackF(f, p) {
  [f.sx, f.sz, f.y, f.face, f.state, f.st, f.stDur, f.hp, f.post, f.sta, f.meter] = p;
  const A = p[11];
  if (A) { const [kind, hi, ph, t, hid, ci] = A; if (!f.act || f.act.hid !== hid || f.act.def.kind !== kind) f.act = {def:defFor(f.C, kind, ci), hi, phase:'wind', t:0, hid}; f.act.hi = hi; f.act.phase = ph ? 'rec' : 'wind'; f.act.t = t; f.act.hid = hid }
  else f.act = null;
  f.flash = p[12]; f.sq = p[13]; f.moving = !!p[14]; f.walkT = p[15]; f.cd.atk = p[16]; f.cd.skill = p[17]; f.cd.feint = p[18];
  f.parry = p[19] ? {hid:p[19], prog:0} : null; f.combo = p[20];
}

return {PERF, CH, DIFF, MON, BUFT, spawn, retarget, monsterCtrl, newWorld, setupDuel, mkF, resetF, land, urgent, hasParries, statsOf, startHit, cur, dist, canParry, doParry, doDodge, startAttack, doFeint, step, inputCtrl, mkBot, botCtrl, packW, unpackF, defFor};
});
