// HTTP + Socket.IO sunucusu: hesaplar, çip ekonomisi, odalar, hızlı eşleşme, botlar, yeniden bağlanma.
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const { Game } = require('./game');
const tl = (n) => `B${Number(n).toLocaleString('tr-TR')}`;
const { SQUARES, GROUPS, K } = require('./board');
const { BOT_NAMES, BOT_PERSONALITIES, driveBots } = require('./bots');
const { reactions } = require('../public/table-social');
const { createStore, publicUser } = require('./db');
const shopCatalog = require('../public/shop-catalog');
const auth = require('./auth');
const { snapshot, restore } = require('./persistence');
const { installAccountRoutes } = require('./accounts');
const { createVoice } = require('./voice');

const PORT = process.env.PORT || 3000;
const app = express();
app.set('trust proxy', process.env.TRUST_PROXY_HOPS ? Number(process.env.TRUST_PROXY_HOPS) : false);
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: process.env.CORS_ORIGIN || false }, pingInterval: 10000, pingTimeout: 8000 });
let db, dbError = null;
try { db = createStore(); } catch (e) { dbError = e.message; db = null; }

// ---------- ekonomi ----------
const STAKES = [0, 50, 100, 250, 500];   // oda giriş ücreti (çip)
const QUICK_STAKE = 100;
const BOT_WIN_PER_BOT = 25;              // botlara karşı kazanınca bot başına çip (normal)
const BOT_WIN_BY_LEVEL = { easy: 15, normal: 25, hard: 40 };
const ROUND_LIMITS = [20, 40, 60, 0];    // 0 = sınırsız

const ICONS = ['araba', 'sapka', 'gemi', 'cay', 'nazar', 'ucak', 'tac', 'roket'];
const COLORS = ['#e63946', '#1d7cf2', '#2a9d8f', '#f4a261', '#9b5de5', '#ff4fa3'];
const LOBBY_GRACE_MS = 20_000;
const QUICK_AUTOSTART_MS = 25_000;
const QUICK_MAX = 4;

app.use(express.json({ limit: '10kb' }));
// Sayfa, kod ve stil dosyaları her açılışta sunucuya sorulur (değişmediyse 304 ile hızlıca gelir);
// böylece yeni sürüm yüklenir yüklenmez telefonda da görünür. Yazı tipi ve görseller uzun süre saklanır.
app.use(express.static(path.join(__dirname, '..', 'public'), {
  setHeaders(res, file) {
    if (/\.(html|js|css|webmanifest)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
    else res.setHeader('Cache-Control', 'public, max-age=604800');
  },
}));
app.get('/health', (_req, res) => res.status(dbError ? 503 : 200).json({
  ok: !dbError, rooms: rooms.size, players: io.engine.clientsCount,
  db: dbError ? 'hata' : db.kind,
  ...(dbError ? { dbHata: dbError } : {}),
  ...(db && db.where ? { dbAdres: db.where } : {}),
  databaseUrlTanimli: !!(process.env.DATABASE_URL && process.env.DATABASE_URL.trim()),
}));
// Veritabanı hazır değilse hesap isteklerini anlaşılır bir mesajla reddet
app.use('/api', (req, res, next) => {
  if (dbError && req.path !== '/board') return res.status(503).json({ error: `Veritabanına bağlanılamadı: ${dbError}` });
  next();
});
app.get('/api/board', (_req, res) => res.json({ squares: SQUARES, groups: GROUPS, K }));

// ---------- hesap API ----------
const ipOf = (req) => req.ip;
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error(e); res.status(500).json({ error: 'Sunucu hatası.' }); });
async function userFromReq(req) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  return m ? auth.userFromToken(db, m[1]) : null;
}

app.post('/api/register', wrap(async (req, res) => {
  if (auth.rateLimited(ipOf(req))) return res.status(429).json({ error: 'Çok fazla deneme. Biraz bekle.' });
  const { username, email, password } = req.body || {};
  const display = String(username || '').trim();
  const mail = auth.normEmail(email);
  if (!auth.NAME_RE.test(display)) return res.status(400).json({ error: 'Kullanıcı adı 3–16 karakter olmalı; harf, rakam ve _ kullanabilirsin.' });
  if (!auth.EMAIL_RE.test(mail)) return res.status(400).json({ error: 'Geçerli bir e-posta adresi gir.' });
  if (typeof password !== 'string' || password.length < 6 || password.length > 100) return res.status(400).json({ error: 'Şifre en az 6 karakter olmalı.' });
  const r = await db.create({ username: auth.normName(display), email: mail, display, passHash: await auth.hashPasswordAsync(password), sessionKey: auth.newSessionKey() });
  if (r.conflict) return res.status(409).json({ error: r.conflict === 'email' ? 'Bu e-posta ile zaten bir hesap var.' : 'Bu kullanıcı adı alınmış.' });
  res.json({ token: auth.makeToken(r.user), user: publicUser(r.user) });
}));

app.post('/api/login', wrap(async (req, res) => {
  if (auth.rateLimited(ipOf(req))) return res.status(429).json({ error: 'Çok fazla deneme. Biraz bekle.' });
  // kullanıcı adı veya e-posta ile giriş
  const { login, username, password } = req.body || {};
  const id = String(login || username || '').trim();
  const u = id.includes('@') ? await db.byEmail(auth.normEmail(id)) : await db.byName(auth.normName(id));
  if (!u || !await auth.verifyPasswordAsync(password, u.pass_hash)) return res.status(401).json({ error: 'Kullanıcı adı/e-posta veya şifre hatalı.' });
  res.json({ token: auth.makeToken(u), user: publicUser(u) });
}));

app.get('/api/me', wrap(async (req, res) => {
  const u = await userFromReq(req);
  if (!u) return res.status(401).json({ error: 'Oturum geçersiz.' });
  res.json({ user: { ...publicUser(u), admin: isAdmin(u) } });
}));

app.post('/api/daily', wrap(async (req, res) => {
  const u = await userFromReq(req);
  if (!u) return res.status(401).json({ error: 'Oturum geçersiz.' });
  const { user, reward } = await db.claimDaily(u.id);
  if (!reward) return res.status(409).json({ error: 'Bugünün ödülünü zaten aldın. Yarın tekrar gel!', user: publicUser(user) });
  pushUser(user);
  res.json({ reward, user: publicUser(user) });
}));

app.get('/api/leaderboard', wrap(async (_req, res) => {
  const top = await db.top(20);
  res.json({ top: top.map((u) => ({ name: u.display, chips: u.chips, wins: u.wins, games: u.games })) });
}));

const pushUser = (u) => { if (u) io.to(`u:${u.id}`).emit('me', publicUser(u)); };

app.post('/api/shop/buy', wrap(async (req, res) => {
  const u = await userFromReq(req);
  if (!u) return res.status(401).json({ error: 'Oturum geçersiz.' });
  const item = Object.values(shopCatalog).flat().find((entry) => entry.id === req.body?.item);
  if (!item) return res.status(400).json({ error: 'Bu ürün mağazada yok.' });
  const updated = await db.buyCosmetic(u.id, u.session_key, item.id, item.price);
  if (!updated) return res.status(409).json({ error: 'Bu ürüne zaten sahipsin, bakiyen yetersiz veya oturumun sona erdi.' });
  pushUser(updated);
  res.json({ user: publicUser(updated) });
}));

app.post('/api/shop/equip', wrap(async (req, res) => {
  const u = await userFromReq(req);
  if (!u) return res.status(401).json({ error: 'Oturum geçersiz.' });
  const { category, item } = req.body || {};
  if (!Object.hasOwn(shopCatalog, category) || (item !== null && !shopCatalog[category].some((entry) => entry.id === item))) {
    return res.status(400).json({ error: 'Bu görünüm seçilemez.' });
  }
  const updated = await db.equipCosmetic(u.id, u.session_key, category, item);
  if (!updated) return res.status(409).json({ error: 'Bu görünüme sahip değilsin veya oturumun sona erdi.' });
  pushUser(updated);
  res.json({ user: publicUser(updated) });
}));

// ---------- odalar ----------
/** @type {Map<string, any>} */
const rooms = new Map();
const voice = createVoice(io, rooms, (uid) => db.byId(uid));
let worldQueue = Promise.resolve(), unit = null, tickPending = false;
// Oda işlemleri ve zamanlayıcılar aynı sırada çalışır; kayıt bitmeden yanıt gönderilmez.
function runWorld(fn) {
  const job = worldQueue.then(async () => {
    if (dbError) throw new Error('Veritabanı hazır değil.');
    const before = JSON.parse(JSON.stringify(snapshot(rooms)));
    const socketData = new Map([...io.sockets.sockets.values()].map((s) => [s.id, { code: s.data.code, pid: s.data.pid }]));
    let committed = false;
    unit = { operations: [], broadcasts: new Set(), callbacks: [], after: [] };
    try {
      const result = await fn();
      const users = await db.commitWorld(snapshot(rooms, true), unit.operations);
      committed = true;
      const completed = unit; unit = null;
      users.forEach(pushUser);
      voice.sync();
      completed.callbacks.forEach((f) => f());
      completed.broadcasts.forEach((code) => { const r = rooms.get(code); if (r) broadcast(r); });
      completed.after.forEach((f) => f());
      return result;
    } catch (e) {
      if (committed) { unit = null; console.error('Kayıt sonrası bildirim hatası:', e.message); throw e; }
      unit = null; restore(rooms, before);
      if (e.code === 'WORLD_STALE') {
        dbError = 'Bu sunucu artık güncel maç kaydını yönetmiyor.';
        io.disconnectSockets(true);
      }
      for (const s of io.sockets.sockets.values()) {
        Object.assign(s.data, socketData.get(s.id) || { code: null, pid: null });
        for (const code of s.rooms) if (code !== s.id && !code.startsWith('u:')) s.leave(code);
        const r = rooms.get(s.data.code), p = r?.players.find((x) => x.id === s.data.pid && x.socketId === s.id);
        if (p) s.join(r.code); else { s.data.code = null; s.data.pid = null; }
      }
      throw e;
    }
  });
  worldQueue = job.catch(() => {});
  return job;
}
function chipOperation(key, entries) {
  if (!unit) throw new Error('Çip işlemi kayıt kuyruğu dışında.');
  unit.operations.push({ key, entries });
}
const rid = (n = 8) => crypto.randomBytes(n).toString('hex');
function newCode() {
  const A = 'ABCDEFGHJKLMNPRSTUVYZ23456789';
  let c;
  do { c = Array.from({ length: 5 }, () => A[crypto.randomInt(A.length)]).join(''); } while (rooms.has(c));
  return c;
}

function createRoom({ roomName, isPublic, maxPlayers, startMoney, quick, stake, roundLimit, botGame }) {
  const code = newCode();
  const room = {
    code,
    matchId: rid(16),
    name: String(roomName || '').replace(/[<>]/g, '').trim().slice(0, 30) || `Oda ${code}`,
    isPublic: !!isPublic,
    quick: !!quick,
    botGame: !!botGame,
    maxPlayers: Math.min(6, Math.max(2, parseInt(maxPlayers, 10) || 4)),
    startMoney: [1000, 1500, 2000, 2500].map((x) => x * K).includes(+startMoney) ? +startMoney : 1500 * K,
    stake: STAKES.includes(+stake) ? +stake : 0,
    roundLimit: ROUND_LIMITS.includes(+roundLimit) ? +roundLimit : 40,
    hostId: null,
    players: [],
    status: 'lobby',
    game: null,
    pot: 0,
    paid: [],          // giriş ücreti ödeyen kullanıcılar
    result: null,
    chat: [],
    chatSeq: 0,
    autoStartAt: null,
    emptySince: null,
    createdAt: Date.now(),
  };
  if (room.botGame) room.stake = 0;
  rooms.set(code, room);
  return room;
}

function pickLook(room) {
  const used = new Set(room.players.map((p) => p.icon));
  const usedC = new Set(room.players.map((p) => p.color));
  return { icon: ICONS.find((i) => !used.has(i)), color: COLORS.find((c) => !usedC.has(c)) };
}
function addPlayer(room, user) {
  const p = { id: rid(4), userId: user.id, name: user.display, chips: user.chips, ...pickLook(room), connected: true, socketId: null, leaveTimer: null, isBot: false };
  p.style = {};
  for (const [category, items] of Object.entries(shopCatalog)) {
    const id = user.cosmetics?.equipped?.[category];
    if (user.cosmetics?.owned?.includes(id) && items.some((item) => item.id === id)) p.style[category] = id;
  }
  if (p.style.pawn && !room.players.some((player) => player.icon === p.style.pawn)) p.icon = p.style.pawn;
  room.players.push(p);
  if (!room.hostId) room.hostId = p.id;
  sysChat(room, `${p.name} odaya katıldı.`);
  updateAutoStart(room);
  return p;
}
function addBot(room) {
  const used = new Set(room.players.map((p) => p.name));
  const name = BOT_NAMES.find((n) => !used.has(n)) || `Bot ${room.players.length + 1}`;
  const personality = BOT_PERSONALITIES[BOT_NAMES.indexOf(name) % BOT_PERSONALITIES.length];
  const p = { id: `bot-${rid(3)}`, userId: null, name, personality, chips: null, ...pickLook(room), connected: true, socketId: null, isBot: true };
  room.players.push(p);
  sysChat(room, `${name} masaya oturdu.`);
  return p;
}

function removePlayer(room, pid) {
  const p = room.players.find((x) => x.id === pid);
  if (!p) return;
  clearTimeout(p.leaveTimer);
  room.players = room.players.filter((x) => x.id !== pid);
  sysChat(room, `${p.name} odadan ayrıldı.`);
  const humans = room.players.filter((x) => !x.isBot);
  if (room.hostId === pid) room.hostId = humans[0] ? humans[0].id : null;
  if (!humans.length) { rooms.delete(room.code); return; }
  updateAutoStart(room);
}

function updateAutoStart(room) {
  if (!room.quick || room.status !== 'lobby') return;
  if (room.players.length >= 2) { if (!room.autoStartAt) room.autoStartAt = Date.now() + QUICK_AUTOSTART_MS; }
  else room.autoStartAt = null;
  if (room.players.length >= room.maxPlayers) room.autoStartAt = Math.min(room.autoStartAt, Date.now() + 3000);
}

// Oyunu başlat: herkesten giriş ücreti tahsil edilir
async function startGame(room) {
  if (room.status !== 'lobby' || room.starting) return 'Oyun zaten başlıyor.';
  if (room.players.length < 2) return 'En az 2 oyuncu gerekli.';
  room.starting = true;
  try {
    if (room.stake > 0) {
      for (const p of room.players.filter((x) => !x.isBot)) {
        const u = await db.byId(p.userId);
        if (u && u.chips >= room.stake) { room.paid.push(p.userId); room.pot += room.stake; p.chips = u.chips - room.stake; }
        else { sysChat(room, `${p.name} giriş ücretini (${room.stake} çip) karşılayamadı ve masadan kalktı.`); removePlayer(room, p.id); }
      }
      if (!rooms.has(room.code)) return 'Oda kapandı.';
      if (room.players.length < 2) {
        await refundAll(room);
        return 'Yeterli oyuncu kalmadı.';
      }
    }
    room.status = 'playing';
    room.autoStartAt = null;
    room.game = new Game(room.players.map((p) => ({ id: p.id, name: p.name, color: p.color, token: p.icon, style: p.style, isBot: p.isBot, personality: p.personality })),
      { startMoney: room.startMoney, roundLimit: room.roundLimit, startDelay: 3600, botLevel: room.botLevel });
    room.players.forEach((p) => { if (!p.connected) room.game.setConnected(p.id, false); });
    sysChat(room, room.pot ? `Oyun başladı! Masadaki ödül: ${room.pot} çip.` : 'Oyun başladı, bol şans!');
    chipOperation(`${room.matchId}:start`, room.paid.map((uid) => ({ uid, chips: -room.stake })));
    return null;
  } finally { room.starting = false; }
}
async function refundAll(room) {
  // Başlayamayan odalarda ücret henüz tahsil edilmediği için iade yazılmaz.
  if (room.status === 'playing') chipOperation(`${room.matchId}:refund`, room.paid.map((uid) => ({ uid, chips: room.stake, optional: true })));
  else room.players.forEach((p) => { if (room.paid.includes(p.userId)) p.chips += room.stake; });
  room.paid = []; room.pot = 0;
}

// Oyun bitince çipleri dağıt (bir kez)
async function settle(room) {
  if (room.settled || !room.game || room.game.phase !== 'gameover') return;
  room.settled = true;
  room.status = 'ended';
  const g = room.game;
  const winner = room.players.find((p) => p.id === g.winner);
  const deltas = {};
  room.players.filter((p) => !p.isBot).forEach((p) => { deltas[p.id] = room.paid.includes(p.userId) ? -room.stake : 0; });
  let prize = 0;
  if (winner && !winner.isBot) {
    prize = room.pot;
    const bots = room.players.filter((p) => p.isBot).length;
    if (room.botGame) prize += bots * (BOT_WIN_BY_LEVEL[room.botLevel] || BOT_WIN_PER_BOT);
    deltas[winner.id] = (deltas[winner.id] || 0) + prize;
  }
  chipOperation(`${room.matchId}:finish`, room.players.filter((x) => !x.isBot).map((p) => ({ uid: p.userId, games: 1,
    wins: winner && winner.id === p.id ? 1 : 0, chips: winner && winner.id === p.id ? prize : 0, optional: true })));
  room.result = { winner: winner ? winner.id : null, pot: room.pot, prize, deltas };
  sysChat(room, winner ? `${winner.name} kazandı${prize ? ` ve ${prize} çip aldı` : ''}!` : 'Oyun bitti.');
  broadcast(room);
}

function sysChat(room, text) { pushChat(room, null, text); }
// Sohbette küfür/hakaret süzgeci (Google Play kullanıcı içeriği politikası)
const BAD_EXACT = ['amk', 'aq', 'amq', 'oç', 'oc', 'piç', 'pic', 'göt', 'got', 'sik', 'sg', 'mk', 'ibne', 'yavşak', 'fuck', 'shit', 'bitch', 'dick'];
const BAD_PREFIX = ['orospu', 'siktir', 'sikerim', 'sikeyim', 'sikik', 'amına', 'amina', 'amcık', 'yarrak', 'yarak', 'pezevenk', 'kahpe', 'şerefsiz', 'serefsiz', 'gavat', 'puşt', 'pust', 'ananı', 'anani', 'fucking', 'motherf'];
const lowerTr = (w) => w.toLocaleLowerCase('tr-TR');
function cleanChat(text) {
  return text.split(/(\s+)/).map((w) => {
    const core = lowerTr(w.replace(/[^\p{L}]/gu, ''));
    if (!core) return w;
    if (BAD_EXACT.includes(core) || BAD_PREFIX.some((b) => core.startsWith(b))) return '*'.repeat(Math.min(6, Math.max(3, core.length)));
    return w;
  }).join('');
}
function pushChat(room, from, text, fromPid = null) {
  room.chat.push({ seq: ++room.chatSeq, from, fromPid, text, t: Date.now() });
  if (room.chat.length > 60) room.chat.shift();
}

function publicRoom(room) {
  return {
    code: room.code, name: room.name, isPublic: room.isPublic, quick: room.quick, botGame: room.botGame,
    maxPlayers: room.maxPlayers, startMoney: room.startMoney, stake: room.stake, pot: room.pot, roundLimit: room.roundLimit,
    hostId: room.hostId, status: room.status, result: room.result, botLevel: room.botLevel || 'normal',
    autoStartAt: room.autoStartAt, serverNow: Date.now(),
    players: room.players.map(({ id, name, icon, color, connected, isBot, chips, style, personality }) => ({ id, name, icon, color, connected, isBot, chips, style, personality })),
    chat: room.chat,
    game: room.game ? room.game.toJSON() : null,
  };
}
function broadcast(room) {
  if (unit) { unit.broadcasts.add(room.code); return; }
  if (rooms.has(room.code)) io.to(room.code).emit('room:state', publicRoom(room));
}

function listPublic() {
  return [...rooms.values()]
    .filter((r) => r.isPublic && r.status === 'lobby' && r.players.length < r.maxPlayers)
    .map((r) => ({ code: r.code, name: r.name, players: r.players.length, maxPlayers: r.maxPlayers, quick: r.quick, stake: r.stake }))
    .slice(0, 30);
}
let listDirty = false;
const markList = () => { listDirty = true; };

// Kullanıcının bulunduğu (bitmemiş) oda
function roomOfUser(uid) {
  let spectator = null;
  for (const r of rooms.values()) {
    if (r.status === 'ended') continue;
    const p = r.players.find((x) => x.userId === uid);
    if (p) {
      if (r.game?.player(p.id)?.bankrupt) { spectator ||= { room: r, p }; continue; }
      return { room: r, p };
    }
  }
  return spectator;
}

// ---------- soket ----------
io.use(async (socket, next) => {
  if (dbError) return next(new Error('server'));
  try {
    const u = await auth.userFromToken(db, socket.handshake.auth && socket.handshake.auth.token);
    if (!u) return next(new Error('auth'));
    socket.data = { uid: u.id, uname: u.display, sessionKey: u.session_key };
    next();
  } catch (e) { next(new Error('server')); }
});

io.on('connection', (socket) => {
  voice.attach(socket);
  const uid = socket.data.uid;
  socket.join(`u:${uid}`);
  let bucket = 0;
  const limiter = setInterval(() => { bucket = 0; }, 1000);
  const guard = (fn) => (...args) => {
    const cb = args.find((a) => typeof a === 'function');
    if (++bucket > 25) { if (cb) cb({ error: 'Çok hızlı işlem yapıyorsun.' }); return; }
    runWorld(async () => {
      const u = await db.byId(uid);
      if (!socket.connected || !u || u.session_key !== socket.data.sessionKey) throw new Error('Oturum geçersiz.');
      const buffered = args.map((a) => typeof a === 'function' ? (...values) => unit.callbacks.push(() => a(...values)) : a);
      return fn(...buffered);
    }).catch((e) => { console.error(e.message); if (cb) cb({ error: 'İşlem kaydedilemedi. Lütfen tekrar dene.' }); });
  };
  const ctx = () => {
    const room = rooms.get(socket.data.code);
    const me = room && room.players.find((p) => p.id === socket.data.pid);
    return { room, me };
  };
  const attach = (room, p) => {
    clearTimeout(p.leaveTimer);
    if (p.socketId && p.socketId !== socket.id) {
      const old = io.sockets.sockets.get(p.socketId);
      if (old) { unit.after.push(() => old.emit('kicked', 'Hesabına başka bir sekmeden bağlanıldı.')); old.leave(room.code); old.data.code = null; old.data.pid = null; }
    }
    p.socketId = socket.id; p.connected = true;
    p.disconnectedAt = null;
    socket.data.code = room.code; socket.data.pid = p.id;
    socket.join(room.code);
    room.emptySince = null;
    if (room.game) room.game.setConnected(p.id, true);
  };
  const leave = () => {
    const { room, me } = ctx();
    socket.data.code = null; socket.data.pid = null;
    if (!room || !me) return;
    socket.leave(room.code);
    if (room.status === 'lobby') removePlayer(room, me.id);
    else {
      me.connected = false; me.socketId = null;
      if (room.game) {
        const gp = room.game.player(me.id);
        if (gp && !gp.bankrupt && room.game.phase !== 'gameover') room.game.bankrupt(gp, 'oyundan ayrıldı');
        room.game.setConnected(me.id, false);
        if (room.game.phase === 'gameover') settle(room);
      }
    }
    broadcast(room); markList();
  };
  // Yeni bir odaya girmeden önce: lobideki eski odadan çık, süren oyun varsa engelle
  const ensureFree = () => {
    const cur = roomOfUser(uid);
    if (!cur) return null;
    if (cur.room.status === 'lobby') { if (socket.data.code !== cur.room.code) { socket.data.code = cur.room.code; socket.data.pid = cur.p.id; } leave(); return null; }
    const gp = cur.room.game && cur.room.game.player(cur.p.id);
    if (gp && !gp.bankrupt) return 'Devam eden bir oyunun var. Önce ona dön ya da çık.';
    return null;
  };
  const canAfford = async (stake) => {
    if (!stake) return null;
    const u = await db.byId(uid);
    return u && u.chips >= stake ? null : `Bu masa için ${stake} çip gerekiyor. Günlük ödülünü almayı unutma!`;
  };
  const joined = (room, p, cb) => { attach(room, p); cb({ ok: true, code: room.code, pid: p.id }); broadcast(room); markList(); };

  socket.on('rooms:list', guard((cb) => typeof cb === 'function' && cb(listPublic())));

  socket.on('room:resume', guard((cb) => {
    const cur = roomOfUser(uid);
    if (!cur) return cb({ none: true });
    attach(cur.room, cur.p);
    cb({ ok: true, code: cur.room.code, pid: cur.p.id });
    broadcast(cur.room);
  }));

  socket.on('room:create', guard(async (opts = {}, cb) => {
    const busy = ensureFree(); if (busy) return cb({ error: busy });
    const stake = STAKES.includes(+opts.stake) ? +opts.stake : 0;
    const err = await canAfford(stake); if (err) return cb({ error: err });
    const u = await db.byId(uid);
    const room = createRoom({ ...opts, stake, quick: false });
    joined(room, addPlayer(room, u), cb);
  }));

  socket.on('room:bots', guard(async (opts = {}, cb) => {
    const busy = ensureFree(); if (busy) return cb({ error: busy });
    const n = Math.min(5, Math.max(1, parseInt(opts.bots, 10) || 3));
    const u = await db.byId(uid);
    const level = ['easy', 'normal', 'hard'].includes(opts.level) ? opts.level : 'normal';
    const room = createRoom({ roomName: `Botlarla Oyun (${{ easy: 'Kolay', normal: 'Normal', hard: 'Zor' }[level]})`, isPublic: false, maxPlayers: n + 1, startMoney: opts.startMoney, roundLimit: opts.roundLimit, botGame: true });
    room.botLevel = level; room.botOpts = { bots: n, roundLimit: opts.roundLimit, startMoney: opts.startMoney, level };
    const p = addPlayer(room, u);
    if (opts.icon && (ICONS.includes(opts.icon) || opts.icon === p.style.pawn)) p.icon = opts.icon;
    if (COLORS.includes(opts.color)) p.color = opts.color;
    for (let i = 0; i < n; i++) addBot(room);
    attach(room, p);
    await startGame(room);
    cb({ ok: true, code: room.code, pid: p.id });
    broadcast(room);
  }));

  socket.on('room:join', guard(async ({ code } = {}, cb) => {
    const room = rooms.get(String(code || '').toUpperCase().trim());
    if (!room) return cb({ error: 'Oda bulunamadı.' });
    const mine = room.players.find((x) => x.userId === uid);
    if (mine) return joined(room, mine, cb);
    if (room.status !== 'lobby') return cb({ error: 'Bu odada oyun başlamış.' });
    if (room.players.length >= room.maxPlayers) return cb({ error: 'Oda dolu.' });
    const busy = ensureFree(); if (busy) return cb({ error: busy });
    const err = await canAfford(room.stake); if (err) return cb({ error: err });
    if (!rooms.has(room.code) || room.status !== 'lobby' || room.players.length >= room.maxPlayers) return cb({ error: 'Oda artık uygun değil.' });
    joined(room, addPlayer(room, await db.byId(uid)), cb);
  }));

  socket.on('room:quick', guard(async (_o, cb) => {
    const busy = ensureFree(); if (busy) return cb({ error: busy });
    const err = await canAfford(QUICK_STAKE); if (err) return cb({ error: err });
    let room = [...rooms.values()]
      .filter((r) => r.quick && r.isPublic && r.status === 'lobby' && r.players.length < r.maxPlayers)
      .sort((a, b) => b.players.length - a.players.length)[0];
    if (!room) room = createRoom({ roomName: 'Hızlı Oyun', isPublic: true, maxPlayers: QUICK_MAX, quick: true, stake: QUICK_STAKE, roundLimit: 40 });
    joined(room, addPlayer(room, await db.byId(uid)), cb);
  }));

  socket.on('room:leave', guard((cb) => { leave(); if (typeof cb === 'function') cb({ ok: true }); }));

  socket.on('lobby:start', guard(async (cb) => {
    const { room, me } = ctx();
    if (!room || !me) return cb && cb({ error: 'Odada değilsin.' });
    if (room.hostId !== me.id) return cb && cb({ error: 'Oyunu yalnızca oda sahibi başlatabilir.' });
    const err = await startGame(room);
    if (cb) cb(err ? { error: err } : { ok: true });
    broadcast(room); markList();
  }));

  socket.on('lobby:bot', guard(({ add, id } = {}, cb) => {
    const { room, me } = ctx();
    const done = (r) => typeof cb === 'function' && cb(r);
    if (!room || !me || room.status !== 'lobby') return done({ error: 'Lobide değilsin.' });
    if (room.hostId !== me.id) return done({ error: 'Botları yalnızca oda sahibi yönetebilir.' });
    if (room.stake > 0) return done({ error: 'Çipli masalara bot eklenemez.' });
    if (add) {
      if (room.players.length >= room.maxPlayers) return done({ error: 'Masa dolu.' });
      addBot(room);
    } else {
      const b = room.players.find((p) => p.id === id && p.isBot);
      if (b) removePlayer(room, b.id);
    }
    done({ ok: true });
    broadcast(room); markList();
  }));

  // Oda sahibi, oyun başlamadan oda ayarlarını değiştirebilir (giriş ücreti hariç: ödemeler buna göre yapıldı)
  socket.on('lobby:settings', guard((s = {}, cb = () => {}) => {
    const { room, me } = ctx();
    if (!room || !me || room.status !== 'lobby') return cb({ error: 'Ayarlar yalnızca lobide değiştirilebilir.' });
    if (room.hostId !== me.id) return cb({ error: 'Ayarları yalnızca oda sahibi değiştirebilir.' });
    if (room.quick) return cb({ error: 'Hızlı eşleşme odalarının ayarları değiştirilemez.' });
    if (typeof s.name === 'string') { const n = s.name.replace(/[<>]/g, '').trim().slice(0, 30); if (n) room.name = n; }
    if (typeof s.isPublic === 'boolean') room.isPublic = s.isPublic;
    const mp = parseInt(s.maxPlayers, 10);
    if (mp >= 2 && mp <= 6) { if (mp < room.players.length) return cb({ error: `Odada ${room.players.length} kişi var; kişi sayısı bundan az olamaz.` }); room.maxPlayers = mp; }
    if ([1000, 1500, 2000, 2500].map((x) => x * K).includes(+s.startMoney)) room.startMoney = +s.startMoney;
    if (ROUND_LIMITS.includes(+s.roundLimit)) room.roundLimit = +s.roundLimit;
    if (['easy', 'normal', 'hard'].includes(s.botLevel)) room.botLevel = s.botLevel;
    sysChat(room, 'Oda sahibi masa ayarlarını güncelledi.');
    updateAutoStart(room);
    broadcast(room); markList();
    cb({ ok: true });
  }));

  socket.on('lobby:token', guard(({ icon, color } = {}) => {
    const { room, me } = ctx();
    if (!room || !me || room.status !== 'lobby') return;
    if (icon && (ICONS.includes(icon) || icon === me.style?.pawn) && !room.players.some((p) => p !== me && p.icon === icon)) me.icon = icon;
    if (COLORS.includes(color) && !room.players.some((p) => p !== me && p.color === color)) me.color = color;
    broadcast(room);
  }));

  if (process.env.DEBUG) {
    // Yalnızca geliştirme: sonraki zarları sabitler (testler için)
    socket.on('debug:end', () => { const { room } = ctx(); if (room && room.game && room.game.phase !== 'gameover') { room.game.forceEnd('test'); settle(room).catch(console.error); broadcast(room); } });
    socket.on('debug:dice', (d) => { const { room } = ctx(); if (room && room.game) room.game.forceDice = Array.isArray(d) ? d : null; });
  }

  let nextReactionAt = 0;
  socket.on('table:reaction', async (key, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (typeof key !== 'string' || !Object.hasOwn(reactions, key)) return reply({ error: 'Tepki bulunamadı.' });
    const { room, me } = ctx();
    if (!room || room.status !== 'playing' || !me || me.socketId !== socket.id) return reply({ error: 'Tepkiler oyun sırasında kullanılabilir.' });
    if (Date.now() < nextReactionAt) return reply({ error: 'Yeni bir tepki için biraz bekle.' });
    nextReactionAt = Date.now() + 3000;
    try {
      const user = await db.byId(uid);
      if (!socket.connected || !user || user.session_key !== socket.data.sessionKey || user.chat_muted ||
          ctx().room !== room || room.status !== 'playing' || me.socketId !== socket.id) {
        return reply({ error: 'Bu masaya tepki gönderilemedi.' });
      }
      io.to(room.code).emit('table:reaction', { code: room.code, pid: me.id, key });
      reply({ ok: true });
    } catch {
      reply({ error: 'Tepki gönderilemedi. Tekrar dene.' });
    }
  });

  socket.on('chat', guard(async (text, cb) => {
    const { room, me } = ctx();
    const t = String(text || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 200);
    if (!room || !me || !t) return;
    const u = await db.byId(uid);
    if (u && u.chat_muted) { if (typeof cb === 'function') cb({ error: 'Sohbetin yönetici tarafından kapatıldı.' }); return; }
    pushChat(room, me.name, cleanChat(t), me.id);
    broadcast(room);
  }));
  // Oyuncu şikayeti: son mesajlarıyla birlikte yöneticiye gider
  socket.on('chat:report', guard(async ({ pid, reason } = {}, cb = () => {}) => {
    const { room, me } = ctx();
    const target = room && room.players.find((p) => p.id === pid);
    if (!room || !me || !target || target.isBot || target.id === me.id) return cb({ error: 'Bu oyuncu şikayet edilemez.' });
    const msgs = room.chat.filter((m) => m.fromPid === target.id).slice(-20).map((m) => `[${new Date(m.t).toISOString().slice(11, 16)}] ${m.text}`).join('\n');
    await db.addReport({ reporterId: uid, targetId: target.userId, targetName: target.name, room: room.code, reason: String(reason || '').slice(0, 300), messages: msgs });
    console.log(`[ŞİKAYET] ${me.name} → ${target.name} (oda ${room.code})`);
    cb({ ok: true });
  }));

  socket.on('game:act', guard((action, cb) => {
    const { room, me } = ctx();
    if (!room || !me || !room.game) return cb && cb({ error: 'Aktif oyun yok.' });
    const err = room.game.act(me.id, action);
    if (cb) cb(err ? { error: err } : { ok: true });
    if (!err) broadcast(room);
    if (room.game.phase === 'gameover') settle(room);
  }));

  socket.on('disconnect', () => {
    clearInterval(limiter);
    runWorld(() => {
    const { room, me } = ctx();
    if (!room || !me || me.socketId !== socket.id) return;
    me.connected = false; me.socketId = null;
    if (room.status === 'lobby') {
      // Bağlantısız lobi koltuklarını ana döngü temizler; diske zamanlayıcı yazılmaz.
      me.disconnectedAt = Date.now();
    } else if (room.game) {
      room.game.setConnected(me.id, false);
    }
    broadcast(room);
    }).catch(console.error);
  });
});

// ---------- ana döngü ----------
const ticker = setInterval(() => {
  if (tickPending || dbError || !dbReady) return;
  tickPending = true;
  runWorld(async () => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.status === 'lobby') {
      for (const p of [...room.players]) if (!p.isBot && !p.connected && now - (p.disconnectedAt || room.emptySince || now) > LOBBY_GRACE_MS) removePlayer(room, p.id);
      if (!rooms.has(room.code)) continue;
    }
    if (room.status === 'lobby' && room.autoStartAt && now >= room.autoStartAt && !room.starting) {
      room.autoStartAt = null;
      const err = await startGame(room); if (!err) { broadcast(room); markList(); }
    }
    if (room.status === 'playing' && room.game) {
      if (room.game.phase !== 'gameover' && !room.game.players.some((p) => !p.isBot && !p.bankrupt)) room.game.forceEnd('masada oyuncu kalmadı');
      const a = room.game.tick(now);
      const b = driveBots(room.game, now);
      if (a || b) broadcast(room);
      if (room.game.phase === 'gameover') await settle(room);
    }
    const anyOnline = room.players.some((p) => !p.isBot && p.connected);
    if (anyOnline) room.emptySince = null;
    else if (!room.emptySince) room.emptySince = now;
    else if (now - room.emptySince > (room.status === 'playing' ? 10 * 60_000 : 2 * 60_000)) {
      rooms.delete(room.code);
      if (room.status === 'playing' && !room.settled) await refundAll(room); // yarım kalan oyun: ücret iadesi
    }
  }
  if (listDirty) { listDirty = false; unit.after.push(() => io.emit('rooms:list', listPublic())); }
  }).catch((e) => console.error('Maç kaydı:', e.message)).finally(() => { tickPending = false; });
}, 1000);

// Veritabanını hazırla (Neon uykudaysa birkaç kez dene). Başaramazsa sunucu yine açılır,
// /health sayfasında hatanın nedeni görünür — böylece sorun gizli kalmaz.
async function initDb() {
  if (!db) return;
  for (let k = 1; k <= 5; k++) {
    try { await db.init(); dbError = null; return; } catch (e) {
      dbError = e.message;
      console.error(`Veritabanına bağlanılamadı (deneme ${k}/5): ${e.message}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}
console.log(`DATABASE_URL ${process.env.DATABASE_URL && process.env.DATABASE_URL.trim() ? `bulundu → ${db && db.where ? db.where : '(geçersiz)'}` : 'TANIMLI DEĞİL → hesaplar geçici dosyaya yazılacak'}`);
if (dbError) console.error(`HATA: ${dbError}`);
// ---------- hesap silme (Google Play zorunluluğu) ----------
function kickUser(userId) {
  for (const room of [...rooms.values()]) {
    const p = room.players.find((x) => x.userId === userId);
    if (!p) continue;
    if (room.status === 'lobby') removePlayer(room, p.id);
    else if (room.game) {
      const gp = room.game.player(p.id);
      if (gp && !gp.bankrupt && room.game.phase !== 'gameover') room.game.bankrupt(gp, 'hesabını sildi');
      p.connected = false; room.game.setConnected(p.id, false);
      if (room.game.phase === 'gameover') settle(room).catch(console.error);
    }
    if (rooms.has(room.code)) broadcast(room);
  }
  markList();
  io.in(`u:${userId}`).disconnectSockets(true);
}
app.post('/api/account/delete', wrap(async (req, res) => {
  if (auth.rateLimited(ipOf(req), 8)) return res.status(429).json({ error: 'Çok fazla deneme. Biraz bekle.' });
  const { login, password } = req.body || {};
  let u = await userFromReq(req);
  if (!u && login) { const id = String(login).trim(); u = id.includes('@') ? await db.byEmail(auth.normEmail(id)) : await db.byName(auth.normName(id)); }
  if (!u || !await auth.verifyPasswordAsync(password, u.pass_hash)) return res.status(401).json({ error: 'Kullanıcı adı/e-posta veya şifre hatalı.' });
  await runWorld(() => kickUser(u.id));
  await db.deleteUser(u.id);
  console.log(`[HESAP SİLİNDİ] #${u.id} ${u.username}`);
  res.json({ ok: true });
}));
app.get('/api/site-info', (_req, res) => res.json({ contact: process.env.CONTACT_EMAIL || 'mustafaddeger@gmail.com', developer: process.env.DEVELOPER_NAME || 'DGR Studio', updated: '22 Kasım 2026' }));
// Android uygulaması ile site arasındaki bağ (adres çubuğu gizlensin diye). Parmak izleri Render'da ANDROID_SHA256 ile verilir.
app.get('/.well-known/assetlinks.json', (_req, res) => {
  // Yükleme anahtarının parmak izi her zaman eklenir; Play Console'daki "uygulama imzalama anahtarı" parmak izi ANDROID_SHA256 ile eklenir
  const UPLOAD_FP = 'D5:F0:D1:7D:FC:55:CB:77:F3:D8:90:DC:D5:B9:0C:36:4C:22:67:C3:6D:F6:28:5D:8E:2E:44:09:4A:0F:EC:5E';
  const fps = [...new Set([...String(process.env.ANDROID_SHA256 || '').split(','), UPLOAD_FP].map((x) => x.trim().toUpperCase()).filter(Boolean))];
  res.json(fps.length ? [{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: process.env.ANDROID_PACKAGE || 'com.baronturkiye.oyun', sha256_cert_fingerprints: fps } }] : []);
});

// ---------- yönetici paneli ----------
// Yöneticiler yalnızca mevcut hesap kimliklerinden atanır; ad/e-posta yetki vermez.
const ADMIN_IDS = String(process.env.ADMIN_USER_IDS || '').split(',').map(Number).filter((n) => Number.isSafeInteger(n) && n > 0);
const isAdmin = (u) => !!u && !!u.is_admin;
const adminOnly = (fn) => wrap(async (req, res) => {
  const u = await userFromReq(req);
  if (!u) return res.status(401).json({ error: 'Önce giriş yapmalısın.' });
  if (!isAdmin(u)) return res.status(403).json({ error: 'Bu sayfa yalnızca yöneticiler içindir.' });
  return fn(req, res, u);
});
const adminRow = (u) => ({ muted: !!u.chat_muted, id: u.id, username: u.username, name: u.display, email: u.email || null, chips: u.chips, games: u.games, wins: u.wins, createdAt: u.created_at, admin: isAdmin(u), online: io.sockets.adapter.rooms.has(`u:${u.id}`) });
const intIn = (v, max = 1e9) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) && Math.abs(n) <= max ? n : null; };
app.get('/api/admin/check', adminOnly(async (_req, res, u) => res.json({ ok: true, name: u.display })));
app.get('/api/admin/users', adminOnly(async (req, res) => {
  const page = Math.max(0, intIn(req.query.page) || 0), q = String(req.query.q || '').slice(0, 60);
  const { rows, total } = await db.search(q, 50, page * 50);
  res.json({ users: rows.map(adminRow), total, page });
}));
app.post('/api/admin/chips', adminOnly(async (req, res, admin) => {
  const id = intIn(req.body.id), delta = intIn(req.body.delta), set = intIn(req.body.set);
  if (id == null || (delta == null && set == null)) return res.status(400).json({ error: 'Geçersiz istek.' });
  const u = set != null ? await db.setChips(id, set) : await db.adjust(id, delta);
  if (!u) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
  pushUser(u);
  console.log(`[YÖNETİCİ] ${admin.username} → ${u.username}: ${set != null ? `çip = ${set}` : `${delta > 0 ? '+' : ''}${delta} çip`}`);
  res.json({ user: adminRow(u) });
}));
app.post('/api/admin/chips-all', adminOnly(async (req, res, admin) => {
  const delta = intIn(req.body.delta); if (!delta) return res.status(400).json({ error: 'Geçersiz miktar.' });
  const list = await db.adjustAll(delta);
  list.forEach(pushUser);
  console.log(`[YÖNETİCİ] ${admin.username} → herkese ${delta > 0 ? '+' : ''}${delta} çip (${list.length} kişi)`);
  res.json({ count: list.length });
}));
app.get('/api/admin/reports', adminOnly(async (req, res) => {
  const list = await db.listReports(req.query.all ? null : 'open');
  const ids = [...new Set(list.map((r) => r.target_id).filter(Boolean))];
  const muted = {}; for (const id of ids) { const u = await db.byId(id); muted[id] = u ? !!u.chat_muted : null; }
  res.json({ reports: list.map((r) => ({ id: r.id, target: r.target_name, targetId: r.target_id, room: r.room, reason: r.reason, messages: r.messages, status: r.status, at: r.created_at, muted: muted[r.target_id] })) });
}));
app.post('/api/admin/report', adminOnly(async (req, res) => {
  const r = await db.setReport(intIn(req.body.id), req.body.status === 'open' ? 'open' : 'closed');
  res.json({ ok: !!r });
}));
app.post('/api/admin/mute', adminOnly(async (req, res, admin) => {
  const u = await db.setMuted(intIn(req.body.id), !!req.body.muted);
  if (!u) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
  console.log(`[YÖNETİCİ] ${admin.username} → ${u.username} sohbet ${u.chat_muted ? 'kapatıldı' : 'açıldı'}`);
  res.json({ user: adminRow(u) });
}));
app.post('/api/admin/delete-user', adminOnly(async (req, res, admin) => {
  const u = await db.byId(intIn(req.body.id));
  if (!u) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
  if (isAdmin(u)) return res.status(400).json({ error: 'Yönetici hesabı buradan silinemez.' });
  await runWorld(() => kickUser(u.id)); await db.deleteUser(u.id);
  console.log(`[YÖNETİCİ] ${admin.username} → ${u.username} hesabını sildi`);
  res.json({ ok: true });
}));
app.get('/api/admin/rooms', adminOnly(async (_req, res) => {
  const list = [...rooms.values()].map((r) => ({
    code: r.code, name: r.name, status: r.status, botGame: !!r.botGame, stake: r.stake,
    players: r.players.map((p) => { const gp = r.game && r.game.player(p.id); return { id: p.id, name: p.name, isBot: !!p.isBot, color: p.color, cash: gp ? gp.cash : null, bankrupt: gp ? gp.bankrupt : false }; }),
  }));
  res.json({ rooms: list });
}));
app.post('/api/admin/cash', adminOnly(async (req, res, admin) => {
  const error = await runWorld(() => {
    const room = rooms.get(String(req.body.code || '').toUpperCase()), delta = intIn(req.body.delta);
    if (!room || !room.game || room.game.phase === 'gameover') return 'Devam eden oyun bulunamadı.';
    if (!delta) return 'Geçersiz miktar.';
    const g = room.game;
    const targets = req.body.pid === '*' ? g.active() : [g.player(String(req.body.pid))].filter((p) => p && !p.bankrupt);
    if (!targets.length) return 'Oyuncu bulunamadı.';
    for (const p of targets) {
      p.cash += delta;
      if (p.cash < 0 && !p.debtSince) { p.debtSince = Date.now(); p.debtTo = null; }
      g.addLog(delta > 0 ? `Yönetici ${p.name} oyuncusuna ${tl(delta)} verdi.` : `Yönetici ${p.name} oyuncusundan ${tl(-delta)} aldı.`);
    }
    g.refreshDebts(); broadcast(room);
    console.log(`[YÖNETİCİ] ${admin.username} → oda ${room.code} ${req.body.pid}: ${delta}`);
    return null;
  });
  if (error) return res.status(400).json({ error });
  res.json({ ok: true });
}));

installAccountRoutes({ app, db: () => db, auth, wrap, userFromReq, ipOf, io, runWorld });
let dbReady = false;
const ready = initDb().then(async () => {
  if (!dbError) {
    try {
      await db.provisionAdmins(ADMIN_IDS);
      await db.claimWorld((saved) => {
        restore(rooms, saved, true);
        return snapshot(rooms, true);
      });
      dbReady = true;
    } catch (e) { dbError = e.message; }
  }
}).then(() => new Promise((ok) => {
  server.listen(PORT, () => {
    console.log(`Baron Türkiye sunucusu http://localhost:${PORT} (veri: ${dbError ? 'HATA' : db.kind})`);
    if (dbError) console.error(`Veritabanı çalışmıyor: ${dbError}. /health sayfasına bak.`);
    else if (db.kind === 'json') console.log('Not: DATABASE_URL bulunamadı, hesaplar yerel dosyaya yazılıyor (Render gibi ortamlarda kalıcı değildir).');
    ok();
  });
}));

module.exports = { server, io, db, ready, rooms, runWorld, settle, ticker };
