// Albi’s kaffekort – lille webapp med kunde- og personaleside.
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
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || ''; // valgfri: kun ejeren ser overblikket
const TZ = 'Europe/Copenhagen';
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
  cardCount: db.prepare('SELECT COUNT(*) AS n FROM cards'),
  eventsSince: db.prepare(`SELECT e.kind, e.amount, e.at, c.name, c.code FROM events e JOIN cards c ON c.id = e.card_id
    WHERE e.at >= ? ORDER BY e.id DESC`),
  cardsSince: db.prepare('SELECT created_at FROM cards WHERE created_at >= ?'),
  totals: db.prepare(`SELECT
      (SELECT COUNT(*) FROM cards) AS cards,
      (SELECT COALESCE(SUM(amount),0) FROM events WHERE kind='stamp') AS cups,
      (SELECT COUNT(*) FROM events WHERE kind='redeem') AS free`),
  recent: db.prepare(`SELECT e.kind, e.amount, e.at, c.name, c.code FROM events e JOIN cards c ON c.id = e.card_id
    ORDER BY e.id DESC LIMIT 25`),
  cardList: db.prepare(`SELECT c.code, c.name, c.stamps, c.redeemed, c.created_at,
      COALESCE(SUM(CASE WHEN e.kind='stamp' THEN e.amount END),0) AS cups,
      MAX(CASE WHEN e.kind IN ('stamp','redeem') THEN e.at END) AS last_seen
    FROM cards c LEFT JOIN events e ON e.card_id = c.id GROUP BY c.id ORDER BY c.created_at DESC`),
};

// Datoer gemmes i UTC; dage og "i dag" regnes i dansk tid.
const dayFmt = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const cphDay = (d) => dayFmt.format(d);
const sqlUtc = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
const fromSql = (s) => new Date(s.replace(' ', 'T') + 'Z');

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
function makeSession(role) {
  const exp = Date.now() + 12 * 3600e3; // 12 timer = én vagt
  const v = `${role}.${exp}`;
  return `${v}.${sign(v)}`;
}
// Returnerer 'admin', 'staff' eller null
function roleOf(req) {
  const s = req.cookies?.albis_staff;
  if (!s) return null;
  const i = s.lastIndexOf('.');
  const v = s.slice(0, i), mac = s.slice(i + 1);
  const good = sign(v);
  if (mac.length !== good.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(good))) return null;
  const [role, exp] = v.split('.');
  return Number(exp) > Date.now() && (role === 'admin' || role === 'staff') ? role : null;
}
const isStaff = (req) => roleOf(req) !== null;
const requireStaff = (req, res, next) => isStaff(req) ? next() : res.status(401).json({ error: 'Log ind som personale.' });
const requireAdmin = (req, res, next) => roleOf(req) === 'admin' ? next()
  : res.status(isStaff(req) ? 403 : 401).json({ error: isStaff(req) ? 'Kun ejeren har adgang til overblikket.' : 'Log ind.' });
const same = (x, y) => crypto.timingSafeEqual(crypto.createHash('sha256').update(x).digest(), crypto.createHash('sha256').update(y).digest());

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
app.get('/admin', page('admin.html'));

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
  // Uden ADMIN_PASSWORD har personalekoden fuld adgang.
  const role = ADMIN_PASSWORD && same(pw, ADMIN_PASSWORD) ? 'admin'
    : same(pw, STAFF_PASSWORD) ? (ADMIN_PASSWORD ? 'staff' : 'admin') : null;
  if (!role) {
    attempts.get(ip).n++;
    return res.status(401).json({ error: 'Forkert adgangskode.' });
  }
  res.cookie('albis_staff', makeSession(role), { httpOnly: true, sameSite: 'strict', secure: SECURE, maxAge: 12 * 3600e3 });
  res.json({ ok: true, role });
});
app.post('/api/staff/logout', (req, res) => { res.clearCookie('albis_staff'); res.json({ ok: true }); });
app.get('/api/config', (req, res) => res.json({ need: NEED, welcome: WELCOME }));
app.get('/api/staff/me', (req, res) => res.json({ staff: isStaff(req), role: roleOf(req) }));
app.get('/api/staff/stats', requireStaff, (req, res) => {
  const today = cphDay(new Date());
  let stamps_today = 0, redeemed_today = 0;
  for (const e of q.eventsSince.all(sqlUtc(new Date(Date.now() - 36 * 3600e3)))) {
    if (cphDay(fromSql(e.at)) !== today) continue;
    if (e.kind === 'stamp') stamps_today += e.amount; else if (e.kind === 'redeem') redeemed_today++;
  }
  res.json({ cards: q.cardCount.get().n, stamps_today, redeemed_today });
});

// --- Ejer-overblik ---
app.get('/api/admin/overview', requireAdmin, (req, res) => {
  const days = [7, 30, 90, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
  const now = new Date();
  const daily = new Map();
  for (let i = days - 1; i >= 0; i--) daily.set(cphDay(new Date(now - i * 864e5)), { date: '', cups: 0, free: 0, newCards: 0 });
  for (const [k, v] of daily) v.date = k;
  const since = sqlUtc(new Date(now - (days + 1) * 864e5));
  const period = { cups: 0, free: 0, newCards: 0, activeCustomers: 0 };
  const active = new Set();
  for (const e of q.eventsSince.all(since)) {
    const d = daily.get(cphDay(fromSql(e.at)));
    if (!d) continue;
    if (e.kind === 'stamp') { d.cups += e.amount; period.cups += e.amount; active.add(e.code); }
    if (e.kind === 'redeem') { d.free++; period.free++; active.add(e.code); }
  }
  for (const c of q.cardsSince.all(since)) {
    const d = daily.get(cphDay(fromSql(c.created_at)));
    if (d) { d.newCards++; period.newCards++; }
  }
  period.activeCustomers = active.size;
  res.json({ days, need: NEED, totals: q.totals.get(), period, daily: [...daily.values()], recent: q.recent.all(), cards: q.cardList.all() });
});

app.get('/api/admin/export.csv', requireAdmin, (req, res) => {
  const cell = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@]/.test(s)) s = "'" + s; // undgå formler i Excel
    return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const t = (s) => s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString('da-DK', { timeZone: TZ }) : '';
  const rows = [['Navn', 'Kode', 'Oprettet', 'Klip nu', 'Kopper købt i alt', 'Gratis kopper fået', 'Sidst set']];
  for (const c of q.cardList.all()) rows.push([c.name || '', c.code, t(c.created_at), c.stamps, c.cups, c.redeemed, t(c.last_seen)]);
  const csv = '\uFEFF' + rows.map((r) => r.map(cell).join(';')).join('\r\n');
  res.type('text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="kaffekort-kunder-${cphDay(new Date())}.csv"`).send(csv);
});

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

app.listen(PORT, () => console.log(`Albi’s kaffekort kører på http://localhost:${PORT}`));
