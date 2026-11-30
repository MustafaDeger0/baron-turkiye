// Hesap deposu. DATABASE_URL tanımlıysa PostgreSQL, değilse yerel JSON dosyası kullanılır.
const fs = require('fs');
const path = require('path');
const { validateOperations } = require('./persistence');

const START_CHIPS = 1000;
const DAILY_REWARDS = [100, 150, 200, 250, 300, 400, 500]; // 1.–7. gün (7+ gün: 500)

// Türkiye saatine göre gün (YYYY-MM-DD)
const dayStr = (t = Date.now()) => new Date(t + 3 * 3600e3).toISOString().slice(0, 10);
const dailyReward = (streak) => DAILY_REWARDS[Math.min(streak, DAILY_REWARDS.length) - 1];

function publicUser(u) {
  if (!u) return null;
  const today = dayStr();
  const yesterday = dayStr(Date.now() - 864e5);
  const nextStreak = u.last_daily === yesterday ? u.streak + 1 : 1;
  return {
    id: u.id, name: u.display, email: u.email || null, chips: u.chips, games: u.games, wins: u.wins,
    streak: u.last_daily === today || u.last_daily === yesterday ? u.streak : 0,
    dailyAvailable: u.last_daily !== today,
    nextDaily: dailyReward(u.last_daily === today ? u.streak + 1 : nextStreak),
    dailyRewards: DAILY_REWARDS,
    cosmetics: u.cosmetics || {},
  };
}

// ---------------- PostgreSQL ----------------
function pgStore(url) {
  const { Pool } = require('pg');
  // Bağlantı adresindeki sslmode / channel_binding gibi parametreleri temizle; SSL'i kendimiz ayarlayalım
  let u;
  try { u = new URL(url); } catch { throw new Error('DATABASE_URL geçerli bir adres değil. "postgresql://" ile başlamalı.'); }
  if (!/^postgres(ql)?:$/.test(u.protocol)) throw new Error(`DATABASE_URL "postgresql://" ile başlamalı (şu an: ${u.protocol}).`);
  ['sslmode', 'channel_binding', 'sslrootcert'].forEach((k) => u.searchParams.delete(k));
  const host = u.hostname;
  const internal = host === 'localhost' || host === '127.0.0.1' || !host.includes('.'); // Render iç adresi: dpg-xxxx-a
  const ssl = internal || process.env.PGSSL === 'off' ? false : { rejectUnauthorized: false };
  // Neon gibi servisler boşta kalınca uyur ve açık bağlantıları kapatır:
  // boştaki bağlantıları erken bırak, kopan bağlantı sunucuyu çökertmesin.
  const pool = new Pool({ connectionString: u.toString(), ssl, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 15_000 });
  pool.on('error', (e) => console.warn('Veritabanı bağlantısı koptu (otomatik yeniden bağlanılacak):', e.message));
  const one = async (q, args) => (await pool.query(q, args)).rows[0] || null;
  let worldRevision = 0;
  return {
    kind: 'postgres',
    where: maskDbUrl(u.toString()),
    async init() {
      await pool.query(`CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        display TEXT NOT NULL,
        pass_hash TEXT NOT NULL,
        chips INTEGER NOT NULL DEFAULT ${START_CHIPS},
        games INTEGER NOT NULL DEFAULT 0,
        wins INTEGER NOT NULL DEFAULT 0,
        streak INTEGER NOT NULL DEFAULT 0,
        last_daily TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
      // eski tablolar için sütun ekle (göç)
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS session_key TEXT');
      await pool.query("UPDATE users SET session_key = md5(random()::text || id::text) WHERE session_key IS NULL");
      await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS users_email_uq ON users (email)');
      await pool.query('CREATE INDEX IF NOT EXISTS users_chips_idx ON users (chips DESC)');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS chat_muted BOOLEAN NOT NULL DEFAULT false');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT false');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_hash TEXT');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_expires BIGINT');
      await pool.query('CREATE TABLE IF NOT EXISTS game_world (id INTEGER PRIMARY KEY CHECK (id = 1), payload JSONB NOT NULL)');
      await pool.query('ALTER TABLE game_world ADD COLUMN IF NOT EXISTS revision BIGINT NOT NULL DEFAULT 0');
      await pool.query('CREATE TABLE IF NOT EXISTS chip_ledger (operation_key TEXT PRIMARY KEY, entries JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())');
      await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS cosmetics JSONB NOT NULL DEFAULT '{}'::jsonb");
      await pool.query(`CREATE TABLE IF NOT EXISTS reports (
        id SERIAL PRIMARY KEY, reporter_id INTEGER, target_id INTEGER, target_name TEXT, room TEXT,
        reason TEXT, messages TEXT, status TEXT NOT NULL DEFAULT 'open', created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    },
    async create({ username, email, display, passHash, sessionKey }) {
      try {
        return { user: await one('INSERT INTO users (username, email, display, pass_hash, session_key) VALUES ($1, $2, $3, $4, $5) RETURNING *', [username, email, display, passHash, sessionKey]) };
      } catch (e) {
        if (e.code === '23505') return { conflict: /email/.test(e.constraint || e.detail || '') ? 'email' : 'username' };
        throw e;
      }
    },
    byName: (username) => one('SELECT * FROM users WHERE username = $1', [username]),
    byEmail: (email) => one('SELECT * FROM users WHERE email = $1', [email]),
    byId: (id) => one('SELECT * FROM users WHERE id = $1', [id]),
    async loadWorld() { const row = await one('SELECT payload, revision FROM game_world WHERE id = 1'); worldRevision = Number(row?.revision || 0); return row?.payload || null; },
    async claimWorld(recover) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query("INSERT INTO game_world (id, payload) VALUES (1, 'null'::jsonb) ON CONFLICT DO NOTHING");
        const { rows: [saved] } = await client.query('SELECT payload FROM game_world WHERE id = 1 FOR UPDATE');
        const world = recover(saved.payload);
        const { rows: [updated] } = await client.query('UPDATE game_world SET payload = $1, revision = revision + 1 WHERE id = 1 RETURNING revision', [JSON.stringify(world)]);
        await client.query('COMMIT');
        worldRevision = Number(updated.revision);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    async commitWorld(world, operations = []) {
      validateOperations(operations);
      const client = await pool.connect();
      const touched = new Set();
      let users;
      try {
        await client.query('BEGIN');
        for (const op of operations) {
          const ins = await client.query('INSERT INTO chip_ledger (operation_key, entries) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING operation_key', [op.key, JSON.stringify(op.entries)]);
          if (!ins.rowCount) continue;
          for (const e of [...op.entries].sort((a, b) => a.uid - b.uid)) {
            const r = await client.query('UPDATE users SET chips = chips + $2, games = games + $3, wins = wins + $4 WHERE id = $1 AND chips + $2 >= 0 RETURNING id', [e.uid, e.chips || 0, e.games || 0, e.wins || 0]);
            if (!r.rowCount && !e.optional) throw new Error('Çip işlemi tamamlanamadı; bakiye veya hesap değişti.');
            touched.add(e.uid);
          }
        }
        const updated = await client.query('INSERT INTO game_world (id, payload, revision) VALUES (1,$1,1) ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, revision = game_world.revision + 1 WHERE game_world.revision = $2 RETURNING revision', [JSON.stringify(world), worldRevision]);
        if (!updated.rowCount) { const e = new Error('Başka bir sunucu maç kaydını devraldı.'); e.code = 'WORLD_STALE'; throw e; }
        users = touched.size ? (await client.query('SELECT * FROM users WHERE id = ANY($1::integer[])', [[...touched]])).rows : [];
        await client.query('COMMIT');
        worldRevision = Number(updated.rows[0].revision);
      } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
      return users;
    },
    async provisionAdmins(ids) {
      if (ids.length) await pool.query('UPDATE users SET is_admin = true WHERE id = ANY($1::integer[])', [ids]);
    },
    rotateSession: (id, key) => one('UPDATE users SET session_key = $2 WHERE id = $1 RETURNING *', [id, key]),
    async changePassword(id, oldKey, passHash, key) {
      return one('UPDATE users SET pass_hash = $3, session_key = $4, reset_hash = NULL, reset_expires = NULL WHERE id = $1 AND session_key = $2 RETURNING *', [id, oldKey, passHash, key]);
    },
    setReset: (id, hash, expires) => one('UPDATE users SET reset_hash = $2, reset_expires = $3 WHERE id = $1 RETURNING *', [id, hash, expires]),
    consumeReset: (hash, now, passHash, key) => one('UPDATE users SET pass_hash = $3, session_key = $4, reset_hash = NULL, reset_expires = NULL WHERE reset_hash = $1 AND reset_expires > $2 RETURNING *', [hash, now, passHash, key]),
    debit: (id, amt) => one('UPDATE users SET chips = chips - $2 WHERE id = $1 AND chips >= $2 RETURNING *', [id, amt]),
    credit: (id, amt) => one('UPDATE users SET chips = chips + $2 WHERE id = $1 RETURNING *', [id, amt]),
    buyCosmetic: (id, session, item, price) => one(
      `UPDATE users SET chips = chips - $4,
         cosmetics = cosmetics || jsonb_build_object('owned', COALESCE(cosmetics->'owned', '[]'::jsonb) || jsonb_build_array($3::text))
       WHERE id = $1 AND session_key = $2 AND chips >= $4
         AND NOT (COALESCE(cosmetics->'owned', '[]'::jsonb) ? $3::text)
       RETURNING *`, [id, session, item, price]),
    equipCosmetic: (id, session, category, item) => one(
      `UPDATE users SET cosmetics = cosmetics || jsonb_build_object('equipped',
         COALESCE(cosmetics->'equipped', '{}'::jsonb) || jsonb_build_object($3::text, $4::text))
       WHERE id = $1 AND session_key = $2
         AND ($4::text IS NULL OR COALESCE(cosmetics->'owned', '[]'::jsonb) ? $4::text)
       RETURNING *`, [id, session, category, item]),
    addStats: (id, games, wins) => one('UPDATE users SET games = games + $2, wins = wins + $3 WHERE id = $1 RETURNING *', [id, games, wins]),
    async claimDaily(id) {
      const today = dayStr(), yesterday = dayStr(Date.now() - 864e5);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const u = (await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [id])).rows[0];
        if (!u || u.last_daily === today) { await client.query('ROLLBACK'); return { user: u, reward: 0 }; }
        const streak = u.last_daily === yesterday ? u.streak + 1 : 1;
        const reward = dailyReward(streak);
        const nu = (await client.query('UPDATE users SET chips = chips + $2, streak = $3, last_daily = $4 WHERE id = $1 RETURNING *', [id, reward, streak, today])).rows[0];
        await client.query('COMMIT');
        return { user: nu, reward };
      } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    },
    top: async (n) => (await pool.query('SELECT * FROM users ORDER BY chips DESC, wins DESC LIMIT $1', [n])).rows,
    // ---- hesap silme ve şikayetler ----
    async deleteUser(id) { await pool.query('UPDATE reports SET reporter_id = NULL WHERE reporter_id = $1', [id]); return (await pool.query('DELETE FROM users WHERE id = $1', [id])).rowCount > 0; },
    setMuted: (id, muted) => one('UPDATE users SET chat_muted = $2 WHERE id = $1 RETURNING *', [id, !!muted]),
    addReport: (r) => one('INSERT INTO reports (reporter_id, target_id, target_name, room, reason, messages) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [r.reporterId, r.targetId, r.targetName, r.room, r.reason, r.messages]),
    listReports: async (status) => (await pool.query('SELECT * FROM reports WHERE ($1::text IS NULL OR status = $1) ORDER BY id DESC LIMIT 200', [status || null])).rows,
    setReport: (id, status) => one('UPDATE reports SET status = $2 WHERE id = $1 RETURNING *', [id, status]),
    // ---- yönetici ----
    adjust: (id, delta) => one('UPDATE users SET chips = GREATEST(0, chips + $2) WHERE id = $1 RETURNING *', [id, delta]),
    setChips: (id, n) => one('UPDATE users SET chips = $2 WHERE id = $1 RETURNING *', [id, Math.max(0, n)]),
    adjustAll: async (delta) => (await pool.query('UPDATE users SET chips = GREATEST(0, chips + $1) RETURNING *', [delta])).rows,
    async search(q, limit = 50, offset = 0) {
      const like = `%${String(q || '').toLowerCase()}%`;
      const rows = (await pool.query('SELECT * FROM users WHERE username LIKE $1 OR lower(coalesce(email, \'\')) LIKE $1 OR lower(display) LIKE $1 ORDER BY id LIMIT $2 OFFSET $3', [like, limit, offset])).rows;
      const total = +(await pool.query('SELECT count(*) FROM users WHERE username LIKE $1 OR lower(coalesce(email, \'\')) LIKE $1 OR lower(display) LIKE $1', [like])).rows[0].count;
      return { rows, total };
    },
    close: () => pool.end(),
  };
}

// ---------------- JSON dosyası (geliştirme / tek sunucu) ----------------
function jsonStore(file) {
  let data = { seq: 0, users: {} };
  const save = () => {
      const tmp = `${file}.tmp`;
      const fd = fs.openSync(tmp, 'w');
      try { fs.writeFileSync(fd, JSON.stringify(data)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, file);
  };
  const find = (pred) => Object.values(data.users).find(pred) || null;
  const upd = (id, fn) => { const u = data.users[id]; if (!u) return null; fn(u); save(); return { ...u }; };
  const updateCosmetics = (id, session, update) => {
    const user = data.users[id];
    if (!user || user.session_key !== session) return null;
    const next = update(user);
    if (!next) return null;
    data.users[id] = next;
    try { save(); } catch (error) { data.users[id] = user; throw error; }
    return { ...next };
  };
  return {
    kind: 'json',
    async init() {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (fs.existsSync(file)) data = JSON.parse(fs.readFileSync(file, 'utf8'));
    },
    async create({ username, email, display, passHash, sessionKey }) {
      if (find((u) => u.username === username)) return { conflict: 'username' };
      if (email && find((u) => u.email === email)) return { conflict: 'email' };
      const u = { id: ++data.seq, username, email, display, pass_hash: passHash, session_key: sessionKey, chips: START_CHIPS, games: 0, wins: 0, streak: 0, last_daily: null, created_at: new Date().toISOString() };
      data.users[u.id] = u; save();
      return { user: { ...u } };
    },
    byName: async (username) => { const u = find((x) => x.username === username); return u && { ...u }; },
    byEmail: async (email) => { const u = find((x) => x.email === email); return u && { ...u }; },
    byId: async (id) => (data.users[id] ? { ...data.users[id] } : null),
    loadWorld: async () => data.world ? structuredClone(data.world) : null,
    async claimWorld(recover) {
      await this.commitWorld(recover(await this.loadWorld()));
    },
    async commitWorld(world, operations = []) {
      validateOperations(operations);
      const before = structuredClone(data), touched = new Set();
      try {
        data.ledger ||= {};
        for (const op of operations) {
          if (data.ledger[op.key]) continue;
          for (const e of op.entries) {
            const u = data.users[e.uid];
            if (!u && e.optional) continue;
            if (!u || u.chips + (e.chips || 0) < 0) throw new Error('Çip işlemi tamamlanamadı; bakiye veya hesap değişti.');
            u.chips += e.chips || 0; u.games += e.games || 0; u.wins += e.wins || 0;
            touched.add(e.uid);
          }
          data.ledger[op.key] = { entries: op.entries, at: Date.now() };
        }
        data.world = structuredClone(world); save();
      } catch (e) { data = before; throw e; }
      return [...touched].map((id) => ({ ...data.users[id] }));
    },
    async provisionAdmins(ids) { ids.forEach((id) => { if (data.users[id]) data.users[id].is_admin = true; }); save(); },
    rotateSession: async (id, key) => upd(id, (u) => { u.session_key = key; }),
    changePassword: async (id, oldKey, passHash, key) => data.users[id]?.session_key === oldKey ? upd(id, (u) => { u.pass_hash = passHash; u.session_key = key; u.reset_hash = null; u.reset_expires = null; }) : null,
    setReset: async (id, hash, expires) => upd(id, (u) => { u.reset_hash = hash; u.reset_expires = expires; }),
    async consumeReset(hash, now, passHash, key) {
      const u = find((x) => x.reset_hash === hash && x.reset_expires > now);
      return u ? upd(u.id, (x) => { x.pass_hash = passHash; x.session_key = key; x.reset_hash = null; x.reset_expires = null; }) : null;
    },
    debit: async (id, amt) => (data.users[id] && data.users[id].chips >= amt ? upd(id, (u) => { u.chips -= amt; }) : null),
    credit: async (id, amt) => upd(id, (u) => { u.chips += amt; }),
    buyCosmetic: async (id, session, item, price) => updateCosmetics(id, session, (u) => {
      const cosmetics = u.cosmetics || {};
      const owned = cosmetics.owned || [];
      if (u.chips < price || owned.includes(item)) return null;
      return { ...u, chips: u.chips - price, cosmetics: { ...cosmetics, owned: [...owned, item] } };
    }),
    equipCosmetic: async (id, session, category, item) => updateCosmetics(id, session, (u) => {
      const cosmetics = u.cosmetics || {};
      if (item !== null && !cosmetics.owned?.includes(item)) return null;
      return { ...u, cosmetics: { ...cosmetics, equipped: { ...cosmetics.equipped, [category]: item } } };
    }),
    addStats: async (id, games, wins) => upd(id, (u) => { u.games += games; u.wins += wins; }),
    async claimDaily(id) {
      const u = data.users[id];
      const today = dayStr(), yesterday = dayStr(Date.now() - 864e5);
      if (!u || u.last_daily === today) return { user: u && { ...u }, reward: 0 };
      const streak = u.last_daily === yesterday ? u.streak + 1 : 1;
      const reward = dailyReward(streak);
      return { user: upd(id, (x) => { x.chips += reward; x.streak = streak; x.last_daily = today; }), reward };
    },
    top: async (n) => Object.values(data.users).sort((a, b) => b.chips - a.chips || b.wins - a.wins).slice(0, n).map((u) => ({ ...u })),
    async deleteUser(id) { if (!data.users[id]) return false; delete data.users[id]; (data.reports || []).forEach((r) => { if (r.reporter_id === +id) r.reporter_id = null; }); save(); return true; },
    setMuted: async (id, muted) => upd(id, (u) => { u.chat_muted = !!muted; }),
    async addReport(r) { data.reports = data.reports || []; data.rseq = (data.rseq || 0) + 1; const x = { id: data.rseq, reporter_id: r.reporterId, target_id: r.targetId, target_name: r.targetName, room: r.room, reason: r.reason, messages: r.messages, status: 'open', created_at: new Date().toISOString() }; data.reports.push(x); save(); return { ...x }; },
    listReports: async (status) => (data.reports || []).filter((r) => !status || r.status === status).slice().reverse().slice(0, 200),
    async setReport(id, status) { const r = (data.reports || []).find((x) => x.id === +id); if (!r) return null; r.status = status; save(); return { ...r }; },
    adjust: async (id, delta) => upd(id, (u) => { u.chips = Math.max(0, u.chips + delta); }),
    setChips: async (id, n) => upd(id, (u) => { u.chips = Math.max(0, n); }),
    adjustAll: async (delta) => Object.keys(data.users).map((id) => upd(id, (u) => { u.chips = Math.max(0, u.chips + delta); })),
    async search(q, limit = 50, offset = 0) {
      const s = String(q || '').toLowerCase();
      const all = Object.values(data.users).filter((u) => !s || u.username.includes(s) || (u.email || '').toLowerCase().includes(s) || u.display.toLowerCase().includes(s)).sort((a, b) => a.id - b.id);
      return { rows: all.slice(offset, offset + limit).map((u) => ({ ...u })), total: all.length };
    },
    close: async () => {},
  };
}

// Panelden yapıştırılan adresi temizle: boşluk, tırnak, baştaki "psql" gibi fazlalıklar
function cleanDbUrl(raw) {
  let u = String(raw || '').trim();
  u = u.replace(/^psql\s+/i, '').trim();
  u = u.replace(/^DATABASE_URL\s*=\s*/i, '').trim();
  u = u.replace(/^['"]+|['"]+$/g, '').trim();
  if (u.startsWith('postgres://')) u = `postgresql://${u.slice('postgres://'.length)}`;
  return u;
}
// Günlüklerde şifreyi göstermeden adres özeti
function maskDbUrl(u) {
  try { const x = new URL(u); return `${x.protocol}//${x.username}:***@${x.host}${x.pathname}`; } catch { return '(okunamadı)'; }
}

function createStore() {
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.trim()) return pgStore(cleanDbUrl(process.env.DATABASE_URL));
  return jsonStore(process.env.DATA_FILE || path.join(__dirname, '..', 'data', 'db.json'));
}

module.exports = { createStore, cleanDbUrl, maskDbUrl, publicUser, dayStr, dailyReward, START_CHIPS, DAILY_REWARDS };
