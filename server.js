// Albis kaffeklippekort – lille webapp med kunde- og personaleside.
// Kør: STAFF_PASSWORD=... SESSION_SECRET=... node server.js
const express = require('express');
const cookieParser = require('cookie-parser');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const QRCode = require('qrcode');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT || 3000);
const NEED = Number(process.env.STAMPS_NEEDED || 6); // klip før gratis kop
const WELCOME = Math.max(0, Math.min(NEED - 1, Number(process.env.WELCOME_STAMPS ?? 1))); // gratis klip ved oprettelse
const STAFF_PASSWORD = process.env.STAFF_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'albis.db');
const SECURE = process.env.NODE_ENV === 'production';

if (!STAFF_PASSWORD || STAFF_PASSWORD.length < 6) {
  console.error('FEJL: Variablen STAFF_PASSWORD mangler eller er under 6 tegn. Tilføj den under Variables i Railway. (STAFF_PASSWORD is missing.)');
  process.exit(1);
}

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS cards (
    id TEXT PRIMARY KEY,          -- hemmeligt token i kundens link
    code TEXT UNIQUE NOT NULL,    -- kort kode som personalet kan taste
    name TEXT,
    stamps INTEGER NOT NULL DEFAULT 0,
    redeemed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    card_id TEXT NOT NULL REFERENCES cards(id),
    kind TEXT NOT NULL,           -- 'stamp' | 'redeem' | 'welcome'
    amount INTEGER NOT NULL,
    at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS events_card ON events(card_id, at DESC);
`);

const q = {
  insert: db.prepare('INSERT INTO cards (id, code, name, stamps) VALUES (?, ?, ?, ?)'),
  byId: db.prepare('SELECT * FROM cards WHERE id = ?'),
  byCode: db.prepare('SELECT * FROM cards WHERE code = ?'),
  stamp: db.prepare('UPDATE cards SET stamps = stamps + ? WHERE id = ? AND stamps + ? <= ?'),
  redeem: db.prepare('UPDATE cards SET stamps = 0, redeemed = redeemed + 1 WHERE id = ? AND stamps >= ?'),
  event: db.prepare('INSERT INTO events (card_id, kind, amount) VALUES (?, ?, ?)'),
  events: db.prepare('SELECT kind, amount, at FROM events WHERE card_id = ? ORDER BY id DESC LIMIT 8'),
  stats: db.prepare(`SELECT
      (SELECT COUNT(*) FROM cards) AS cards,
      (SELECT COALESCE(SUM(amount),0) FROM events WHERE kind='stamp' AND at >= date('now')) AS stamps_today,
      (SELECT COUNT(*) FROM events WHERE kind='redeem' AND at >= date('now')) AS redeemed_today`),
};

// Koder uden forvekslelige tegn (0/O, 1/I/L)
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newCode() {
  for (;;) {
    let c = '';
    for (const b of crypto.randomBytes(6)) c += ALPHA[b % ALPHA.length];
    if (!q.byCode.get(c)) return c;
  }
}

function publicCard(c) {
  return {
    code: c.code, name: c.name, stamps: c.stamps, redeemed: c.redeemed,
    need: NEED, ready: c.stamps >= NEED, created_at: c.created_at,
    events: q.events.all(c.id),
  };
}

// --- Personale-session: signeret cookie ---
const sign = (v) => crypto.createHmac('sha256', SESSION_SECRET).update(v).digest('base64url');
function makeSession() {
  const exp = Date.now() + 12 * 3600e3; // 12 timer = én vagt
  const v = `staff.${exp}`;
  return `${v}.${sign(v)}`;
}
function isStaff(req) {
  const s = req.cookies?.albis_staff;
  if (!s) return false;
  const i = s.lastIndexOf('.');
  const v = s.slice(0, i), mac = s.slice(i + 1);
  const good = sign(v);
  if (mac.length !== good.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(good))) return false;
  return Number(v.split('.')[1]) > Date.now();
}
const requireStaff = (req, res, next) => isStaff(req) ? next() : res.status(401).json({ error: 'Log ind som personale.' });

// Simpel bremse på login-forsøg pr. IP
const attempts = new Map();
function loginAllowed(ip) {
  const now = Date.now(), a = attempts.get(ip) || { n: 0, t: now };
  if (now - a.t > 15 * 60e3) { a.n = 0; a.t = now; }
  attempts.set(ip, a);
  return a.n < 10;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '10kb' }));
app.use(cookieParser());
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
  });
  next();
});
app.use(express.static(path.join(__dirname, 'public')));
app.get('/vendor/jsQR.js', (req, res) => res.sendFile(require.resolve('jsqr/dist/jsQR.js')));

const page = (f) => (req, res) => res.sendFile(path.join(__dirname, 'public', f));
app.get('/k/:id', page('card.html'));
app.get('/personale', page('staff.html'));

// --- Kunde-API ---
app.post('/api/cards', (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 40) || null;
  const id = crypto.randomBytes(16).toString('base64url');
  q.insert.run(id, newCode(), name, WELCOME);
  if (WELCOME) q.event.run(id, 'welcome', WELCOME);
  res.json({ id });
});

app.get('/api/cards/:id', (req, res) => {
  const c = q.byId.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Kortet findes ikke.' });
  res.json(publicCard(c));
});

app.get('/api/cards/:id/qr.svg', async (req, res) => {
  const c = q.byId.get(req.params.id);
  if (!c) return res.sendStatus(404);
  // QR'en indeholder kun den korte kode – ikke kundens hemmelige link.
  const svg = await QRCode.toString(`ALBIS:${c.code}`, { type: 'svg', margin: 1, color: { dark: '#2b1a12', light: '#ffffff' } });
  res.type('image/svg+xml').set('Cache-Control', 'private, max-age=86400').send(svg);
});

// --- Personale-API ---
app.post('/api/staff/login', (req, res) => {
  const ip = req.ip;
  if (!loginAllowed(ip)) return res.status(429).json({ error: 'For mange forsøg. Vent 15 minutter.' });
  const pw = String(req.body?.password || '');
  const a = crypto.createHash('sha256').update(pw).digest();
  const b = crypto.createHash('sha256').update(STAFF_PASSWORD).digest();
  if (!crypto.timingSafeEqual(a, b)) {
    attempts.get(ip).n++;
    return res.status(401).json({ error: 'Forkert adgangskode.' });
  }
  res.cookie('albis_staff', makeSession(), { httpOnly: true, sameSite: 'strict', secure: SECURE, maxAge: 12 * 3600e3 });
  res.json({ ok: true });
});
app.post('/api/staff/logout', (req, res) => { res.clearCookie('albis_staff'); res.json({ ok: true }); });
app.get('/api/config', (req, res) => res.json({ need: NEED, welcome: WELCOME }));
app.get('/api/staff/me', (req, res) => res.json({ staff: isStaff(req) }));
app.get('/api/staff/stats', requireStaff, (req, res) => res.json(q.stats.get()));

function cardByCode(req, res) {
  const code = String(req.params.code || '').toUpperCase().replace(/^ALBIS:/, '').replace(/[^A-Z0-9]/g, '');
  const c = q.byCode.get(code);
  if (!c) res.status(404).json({ error: `Intet kort med koden ${code}.` });
  return c;
}
app.get('/api/staff/cards/:code', requireStaff, (req, res) => {
  const c = cardByCode(req, res); if (c) res.json(publicCard(c));
});
app.post('/api/staff/cards/:code/stamp', requireStaff, (req, res) => {
  const c = cardByCode(req, res); if (!c) return;
  const n = Math.trunc(Number(req.body?.amount));
  if (!(n >= 1 && n <= NEED)) return res.status(400).json({ error: 'Ugyldigt antal.' });
  const r = q.stamp.run(n, c.id, n, NEED);
  if (r.changes !== 1) return res.status(409).json({ error: `Kortet har kun plads til ${NEED - c.stamps} klip mere.` });
  q.event.run(c.id, 'stamp', n);
  res.json(publicCard(q.byId.get(c.id)));
});
app.post('/api/staff/cards/:code/redeem', requireStaff, (req, res) => {
  const c = cardByCode(req, res); if (!c) return;
  const r = q.redeem.run(c.id, NEED);
  if (r.changes !== 1) return res.status(409).json({ error: 'Kortet er ikke fuldt endnu.' });
  q.event.run(c.id, 'redeem', 1);
  res.json(publicCard(q.byId.get(c.id)));
});

app.listen(PORT, () => console.log(`Albis klippekort kører på http://localhost:${PORT}`));
