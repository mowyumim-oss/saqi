/* 殺氣 online server: static files + WebSocket rooms + authoritative fight simulation.
   Env: PORT, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SECRET_KEY (sb_secret_… or legacy service_role; only for writing match results),
        ALLOW_GUEST=1 (local testing without Supabase). */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
const SIM = require('./public/sim.js');

const PORT = process.env.PORT || 3000;
/* the project URL and publishable key are public (they ship to every browser); only the secret key must stay in env */
const SB_URL = (process.env.SUPABASE_URL || 'https://madkcbnydjsughraqqil.supabase.co').replace(/\/$/, '');
const SB_ANON = process.env.SUPABASE_ANON_KEY || 'sb_publishable_9DFfDPxml-dR8blTJawleQ_9LlaYYhL';
const SB_SERVICE = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const ALLOW_GUEST = process.env.ALLOW_GUEST === '1';
const PUB = path.join(__dirname, 'public');
const MIME = {'.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css', '.png':'image/png', '.json':'application/json', '.ico':'image/x-icon', '.webmanifest':'application/manifest+json'};

/* ---------- http ---------- */
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/healthz') { res.writeHead(200, {'content-type':'text/plain'}); return res.end('ok') }
  if (url.pathname === '/config.js') {
    res.writeHead(200, {'content-type':'text/javascript; charset=utf-8', 'cache-control':'no-store'});
    return res.end(`window.SAQI_CFG=${JSON.stringify({url:SB_URL, anon:SB_ANON, guest:ALLOW_GUEST})};`);
  }
  let p = decodeURIComponent(url.pathname); if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUB, p));
  if (!file.startsWith(PUB)) { res.writeHead(403); return res.end() }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, {'content-type':'text/plain'}); return res.end('not found') }
    res.writeHead(200, {'content-type':MIME[path.extname(file)] || 'application/octet-stream', 'cache-control':p.endsWith('.html') ? 'no-cache' : 'public, max-age=300'});
    res.end(buf);
  });
});

/* ---------- supabase helpers (plain REST, no SDK needed) ---------- */
async function verify(token) {
  if (!SB_URL || !token) return null;
  try {
    const r = await fetch(`${SB_URL}/auth/v1/user`, {headers:{apikey:SB_ANON, authorization:`Bearer ${token}`}});
    if (!r.ok) return null;
    const u = await r.json();
    const pr = await fetch(`${SB_URL}/rest/v1/profiles?id=eq.${u.id}&select=nickname,wins,losses`, {headers:{apikey:SB_ANON, authorization:`Bearer ${token}`}});
    const rows = pr.ok ? await pr.json() : [];
    return {uid:u.id, nick:(rows[0] && rows[0].nickname) || (u.email || '玩家').split('@')[0], wins:rows[0] ? rows[0].wins : 0, losses:rows[0] ? rows[0].losses : 0};
  } catch (e) { console.error('verify', e.message); return null }
}
async function recordMatch(w, l, wc, lc, dur) {
  if (!SB_URL || !SB_SERVICE || !w.uid || !l.uid || w.uid === l.uid) return;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/rpc/record_match`, {method:'POST', headers:Object.assign({apikey:SB_SERVICE, 'content-type':'application/json'}, SB_SERVICE.startsWith('eyJ') ? {authorization:`Bearer ${SB_SERVICE}`} : {}),
      body:JSON.stringify({p_winner:w.uid, p_loser:l.uid, p_wc:wc, p_lc:lc, p_dur:Math.round(dur)})});
    if (!r.ok) console.error('record_match', r.status, await r.text());
  } catch (e) { console.error('record_match', e.message) }
}

/* ---------- rooms ---------- */
const rooms = new Map();
const send = (ws, m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)) };
function newCode() { for (let i = 0; i < 200; i++) { const c = String(Math.floor(1000 + Math.random() * 9000)); if (!rooms.has(c)) return c } return null }
function roomView(r) { return {t:'room', code:r.code, state:r.state, players:r.players.map(p => p ? {nick:p.nick, ch:p.ch, ready:p.ready, wins:p.wins, losses:p.losses} : null)} }
function broadcastRoom(r) { r.players.forEach((p, i) => p && send(p.ws, Object.assign(roomView(r), {you:i}))) }
function leave(p) {
  const r = p.room; if (!r) return; p.room = null;
  const i = r.players.indexOf(p); if (i < 0) return;
  const other = r.players[1 - i];
  if (r.state === 'fight' && other) finish(r, other.idx, 'left');
  r.players[i] = null;
  if (!r.players[0] && !r.players[1]) { stopLoop(r); rooms.delete(r.code); return }
  if (other) { other.ready = false; send(other.ws, {t:'opp_left'}) }
  r.state = 'lobby'; stopLoop(r); broadcastRoom(r);
}
function stopLoop(r) { if (r.loop) { clearInterval(r.loop); r.loop = null } }
function startFight(r) {
  const [a, b] = r.players; a.idx = 0; b.idx = 1;
  const W = SIM.newWorld((t, d) => r.ev.push([t, d]));
  SIM.setupDuel(W, a.ch, b.ch); W.online = true; W.intro = 1.8;
  for (const f of W.f) f.ctrl = SIM.inputCtrl;
  r.W = W; r.ev = []; r.state = 'fight'; r.t0 = Date.now(); r.tick = 0; r.last = process.hrtime.bigint();
  r.players.forEach((p, i) => { p.ready = false; send(p.ws, {t:'start', you:i, chars:[a.ch, b.ch], nicks:[a.nick, b.nick]}) });
  stopLoop(r);
  r.loop = setInterval(() => roomTick(r), 1000 / 60);
}
function roomTick(r) {
  const W = r.W; if (!W) return;
  const now = process.hrtime.bigint(); let dt = Number(now - r.last) / 1e9; r.last = now; dt = Math.min(dt, .1);
  r.players.forEach((p, i) => { if (p) W.grace[i] = Math.min(.1, p.rtt / 2 + 1 / 60) });
  const n = Math.max(1, Math.ceil(dt * 120 - 1e-6)), sdt = dt / n;
  for (let k = 0; k < n && !W.done; k++) SIM.step(W, sdt);
  r.tick++;
  if (r.tick % 2 === 0 || W.done || r.ev.length > 40) {
    const msg = JSON.stringify({t:'s', w:SIM.packW(W), ev:r.ev}); r.ev = [];
    r.players.forEach(p => p && p.ws.readyState === 1 && p.ws.send(msg));
  }
  if (W.done) finish(r, W.winner, 'ko');
}
function finish(r, winner, why) {
  if (r.state !== 'fight') return;
  stopLoop(r); r.state = 'result';
  const W = r.W, dur = (Date.now() - r.t0) / 1000, w = r.players[winner], l = r.players[1 - winner];
  r.players.forEach((p, i) => p && send(p.ws, {t:'end', winner, why, stats:W ? W.stats : null, you:i}));
  if (w && l) { w.wins++; l.losses++; recordMatch(w, l, w.ch, l.ch, dur) }
  r.W = null; broadcastRoom(r);
}

/* ---------- websocket ---------- */
const wss = new WebSocketServer({server, path:'/ws', maxPayload:16 * 1024});
wss.on('connection', ws => {
  const p = {ws, uid:null, nick:null, ch:'knight', ready:false, room:null, rtt:.08, idx:0, wins:0, losses:0, acts:0, actT:Date.now(), alive:true};
  ws.on('pong', () => { p.alive = true });
  ws.on('message', async raw => {
    let m; try { m = JSON.parse(raw) } catch (e) { return }
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'pong') { const rtt = (Date.now() - (+m.ts || 0)) / 1000; if (rtt >= 0 && rtt < 3) p.rtt = p.rtt * .7 + rtt * .3; return }
    if (m.t === 'hello') {
      let who = await verify(m.token);
      if (!who && ALLOW_GUEST) who = {uid:null, nick:String(m.nick || '訪客').slice(0, 16), wins:0, losses:0};
      if (!who) return send(ws, {t:'err', code:'auth', msg:'登入已失效，請重新登入'});
      Object.assign(p, who); return send(ws, {t:'hi', nick:p.nick, wins:p.wins, losses:p.losses});
    }
    if (!p.nick) return send(ws, {t:'err', code:'auth', msg:'請先登入'});
    const r = p.room;
    switch (m.t) {
      case 'create': {
        if (r) leave(p);
        const code = newCode(); if (!code) return send(ws, {t:'err', msg:'房間已滿，請稍後再試'});
        const room = {code, players:[p, null], state:'lobby', W:null, ev:[], loop:null};
        rooms.set(code, room); p.room = room; p.ready = false; if (m.ch && SIM.CH[m.ch]) p.ch = m.ch;
        return broadcastRoom(room);
      }
      case 'join': {
        const room = rooms.get(String(m.code || '').trim());
        if (!room) return send(ws, {t:'err', msg:'找不到這個房號'});
        if (room === r) return broadcastRoom(room);
        const slot = room.players.indexOf(null);
        if (slot < 0) return send(ws, {t:'err', msg:'房間已經滿了'});
        if (p.uid && room.players.some(q => q && q.uid === p.uid)) return send(ws, {t:'err', msg:'不能和自己對戰（同一個帳號）'});
        if (r) leave(p);
        room.players[slot] = p; p.room = room; p.ready = false; if (m.ch && SIM.CH[m.ch]) p.ch = m.ch;
        return broadcastRoom(room);
      }
      case 'pick': if (r && r.state !== 'fight' && SIM.CH[m.ch]) { p.ch = m.ch; p.ready = false; broadcastRoom(r) } return;
      case 'ready': {
        if (!r || r.state === 'fight') return;
        p.ready = !!m.v; broadcastRoom(r);
        if (r.players[0] && r.players[1] && r.players[0].ready && r.players[1].ready) startFight(r);
        return;
      }
      case 'leave': if (r) leave(p); return send(ws, {t:'left'});
      case 'in': {
        if (!r || r.state !== 'fight' || !r.W) return;
        const f = r.W.f[p.idx], c = v => Math.max(-1, Math.min(1, +v || 0)); f.input.mx = c(m.mx); f.input.mz = c(m.mz); return;
      }
      case 'act': {
        if (!r || r.state !== 'fight' || !r.W) return;
        const now = Date.now(); if (now - p.actT > 1000) { p.actT = now; p.acts = 0 } if (++p.acts > 40) return;
        if (!['atk', 'skill', 'ult', 'dodge', 'feint', 'parry'].includes(m.a)) return;
        r.W.f[p.idx].inq.push({a:m.a, hid:+m.hid || 0, prog:+m.prog || 0}); return;
      }
    }
  });
  ws.on('close', () => leave(p));
  ws.on('error', () => {});
  p.pinger = setInterval(() => { send(ws, {t:'ping', ts:Date.now(), rtt:p.rtt}) }, 1000);
  ws.on('close', () => clearInterval(p.pinger));
});
/* drop dead sockets */
setInterval(() => { for (const ws of wss.clients) { if (ws._dead) { ws.terminate(); continue } ws._dead = true; ws.ping() } }, 30000);
wss.on('connection', ws => ws.on('pong', () => { ws._dead = false }));

server.listen(PORT, () => console.log(`殺氣 server on :${PORT}  supabase=${SB_URL ? 'on' : 'off'} guest=${ALLOW_GUEST}`));
