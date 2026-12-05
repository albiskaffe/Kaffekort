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
const CROISSANT_CAP = Math.max(0, Number(process.env.CROISSANT_CAP ?? 2)); // maks croissanter pr. kunde pr. måned for at dele
const CROISSANT_DAYS = Math.max(1, Number(process.env.CROISSANT_DAYS || 30)); // dage før en croissant udløber
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'albis.db');
const SECURE = process.env.NODE_ENV === 'production';

if (!STAFF_PASSWORD || STAFF_PASSWORD.length < 6) {
  console.error('FEJL: Variablen STAFF_PASSWORD mangler eller er under 6 tegn. Tilføj den under Variables i Railway. (STAFF_PASSWORD is missing.)');
  process.exit(1);
}

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
// Vent på låsen i stedet for at crashe, hvis den gamle version stadig lukker ned under et nyt deploy.
db.exec('PRAGMA busy_timeout = 15000');
try { db.exec('PRAGMA journal_mode = WAL'); } catch (e) { console.warn('Kunne ikke slå WAL til:', e.message); }
db.exec(`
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
  CREATE TABLE IF NOT EXISTS rewards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    card_id TEXT NOT NULL REFERENCES cards(id),   -- den der delte
    friend_id TEXT NOT NULL REFERENCES cards(id), -- vennen der købte sin første kop
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    redeemed_at TEXT
  );
  CREATE INDEX IF NOT EXISTS rewards_card ON rewards(card_id, created_at);
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS info_visits (day TEXT PRIMARY KEY, n INTEGER NOT NULL);
`);
// Nye kolonner til del-funktionen (tilføjes til eksisterende databaser)
const cols = db.prepare('PRAGMA table_info(cards)').all().map((c) => c.name);
if (!cols.includes('referred_by')) db.exec('ALTER TABLE cards ADD COLUMN referred_by TEXT');
if (!cols.includes('ref_done')) db.exec('ALTER TABLE cards ADD COLUMN ref_done INTEGER NOT NULL DEFAULT 0');

const q = {
  insert: db.prepare('INSERT INTO cards (id, code, name, stamps, referred_by) VALUES (?, ?, ?, ?, ?)'),
  byId: db.prepare('SELECT * FROM cards WHERE id = ?'),
  byCode: db.prepare('SELECT * FROM cards WHERE code = ?'),
  stamp: db.prepare('UPDATE cards SET stamps = stamps + ? WHERE id = ? AND stamps + ? <= ?'),
  redeem: db.prepare('UPDATE cards SET stamps = 0, redeemed = redeemed + 1 WHERE id = ? AND stamps >= ?'),
  event: db.prepare('INSERT INTO events (card_id, kind, amount) VALUES (?, ?, ?)'),
  events: db.prepare('SELECT kind, amount, at FROM events WHERE card_id = ? ORDER BY id DESC LIMIT 8'),
  hasStamp: db.prepare("SELECT 1 FROM events WHERE card_id = ? AND kind = 'stamp' LIMIT 1"),
  refDone: db.prepare('UPDATE cards SET ref_done = 1 WHERE id = ? AND ref_done = 0'),
  rewardsSince: db.prepare('SELECT created_at FROM rewards WHERE card_id = ? AND created_at >= ?'),
  addReward: db.prepare('INSERT INTO rewards (card_id, friend_id, expires_at) VALUES (?, ?, ?)'),
  activeRewards: db.prepare("SELECT id, expires_at FROM rewards WHERE card_id = ? AND redeemed_at IS NULL AND expires_at > datetime('now') ORDER BY expires_at"),
  useReward: db.prepare("UPDATE rewards SET redeemed_at = datetime('now') WHERE id = ? AND redeemed_at IS NULL"),
  friends: db.prepare('SELECT COUNT(*) AS n FROM cards WHERE referred_by = ?'),
  friendsBought: db.prepare('SELECT COUNT(*) AS n FROM cards WHERE referred_by = ? AND ref_done = 1'),
  croissantsEarned: db.prepare('SELECT COUNT(*) AS n FROM rewards WHERE card_id = ?'),
  cardCount: db.prepare('SELECT COUNT(*) AS n FROM cards'),
  eventsSince: db.prepare(`SELECT e.kind, e.amount, e.at, c.name, c.code FROM events e JOIN cards c ON c.id = e.card_id
    WHERE e.at >= ? ORDER BY e.id DESC`),
  cardsSince: db.prepare('SELECT created_at FROM cards WHERE created_at >= ?'),
  totals: db.prepare(`SELECT
      (SELECT COUNT(*) FROM cards) AS cards,
      (SELECT COALESCE(SUM(amount),0) FROM events WHERE kind='stamp') AS cups,
      (SELECT COUNT(*) FROM events WHERE kind='redeem') AS free,
      (SELECT COUNT(*) FROM cards WHERE referred_by IS NOT NULL) AS referred,
      (SELECT COUNT(*) FROM rewards) AS croissants,
      (SELECT COUNT(*) FROM rewards WHERE redeemed_at IS NOT NULL) AS croissantsUsed`),
  recent: db.prepare(`SELECT e.kind, e.amount, e.at, c.name, c.code FROM events e JOIN cards c ON c.id = e.card_id
    ORDER BY e.id DESC LIMIT 25`),
  cardList: db.prepare(`SELECT c.code, c.name, c.stamps, c.redeemed, c.created_at,
      COALESCE(SUM(CASE WHEN e.kind='stamp' THEN e.amount END),0) AS cups,
      MAX(CASE WHEN e.kind IN ('stamp','redeem','croissant_used') THEN e.at END) AS last_seen,
      (SELECT COALESCE(r.name, r.code) FROM cards r WHERE r.id = c.referred_by) AS via,
      (SELECT COUNT(*) FROM cards f WHERE f.referred_by = c.id) AS friends,
      (SELECT COUNT(*) FROM rewards w WHERE w.card_id = c.id) AS croissants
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
  const croissants = q.activeRewards.all(c.id);
  return {
    code: c.code, name: c.name, stamps: c.stamps, redeemed: c.redeemed,
    need: NEED, ready: c.stamps >= NEED, created_at: c.created_at,
    events: q.events.all(c.id),
    croissants: croissants.length, croissantExpires: croissants[0]?.expires_at || null,
    friends: q.friends.get(c.id).n, friendsBought: q.friendsBought.get(c.id).n,
    croissantsEarned: q.croissantsEarned.get(c.id).n, sharing: CROISSANT_CAP > 0,
    refBy: c.referred_by && c.ref_done ? (q.byId.get(c.referred_by)?.name || null) : null,
  };
}

// Når en henvist ven køber sin første kop, får den der delte en croissant (med loft pr. måned).
function rewardReferral(friend) {
  if (!friend.referred_by || friend.ref_done) return null;
  if (q.refDone.run(friend.id).changes !== 1) return null;
  const ref = q.byId.get(friend.referred_by);
  if (!ref) return null;
  const month = cphDay(new Date()).slice(0, 7);
  const thisMonth = q.rewardsSince.all(ref.id, sqlUtc(new Date(Date.now() - 32 * 864e5)))
    .filter((w) => cphDay(fromSql(w.created_at)).slice(0, 7) === month).length;
  const by = ref.name || ref.code;
  if (thisMonth >= CROISSANT_CAP) return { by, rewarded: false };
  q.addReward.run(ref.id, friend.id, sqlUtc(new Date(Date.now() + CROISSANT_DAYS * 864e5)));
  q.event.run(ref.id, 'croissant', 1);
  q.event.run(friend.id, 'ref_thanks', 1); // vennen får at vide, at den der inviterede fik en croissant
  return { by, rewarded: true };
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

// --- Infoside bag QR-koden på A5-skiltet. Teksten rettes i overblikket, så QR-koden aldrig skal trykkes om. ---
const INFO_DEFAULT = {
  title: 'Albi’s kaffekort',
  body: 'Hver 7. varme drik er på huset. Du får det første klip, når du opretter dit kort.\n\n'
    + 'Kortet ligger på din telefon. Ingen app og intet login.\n\n'
    + 'Vis QR-koden på dit kort ved kassen, så får du et klip.\n\n'
    + 'Inviter en ven, og få en croissant, når din ven køber sin første varme drik.',
  button: 'Få dit kaffekort',
  redirect: '',
};
const getSetting = db.prepare('SELECT value FROM settings WHERE key = ?');
const putSetting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
const countVisit = db.prepare('INSERT INTO info_visits (day, n) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET n = n + 1');
const visitsSince = db.prepare('SELECT COALESCE(SUM(n),0) AS n FROM info_visits WHERE day >= ?');
function readInfo() {
  try { return { ...INFO_DEFAULT, ...JSON.parse(getSetting.get('info')?.value || '{}') }; } catch (e) { return { ...INFO_DEFAULT }; }
}
app.get('/info', (req, res) => {
  const info = readInfo();
  try { countVisit.run(cphDay(new Date())); } catch (e) {}
  res.set('Cache-Control', 'no-store');
  if (info.redirect) return res.redirect(302, info.redirect);
  res.sendFile(path.join(__dirname, 'public', 'info.html'));
});
app.get('/api/info', (req, res) => { const { title, body, button } = readInfo(); res.set('Cache-Control', 'no-store').json({ title, body, button }); });

const page = (f) => (req, res) => res.sendFile(path.join(__dirname, 'public', f));
app.get('/k/:id', page('card.html'));
app.get('/personale', page('staff.html'));
app.get('/admin', page('admin.html'));

// --- Kunde-API ---
app.post('/api/cards', (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 40) || null;
  const id = crypto.randomBytes(16).toString('base64url');
  // Henvisning: koden fra delelinket. Man kan ikke henvise sig selv (samme enhed).
  const refCode = String(req.body?.ref || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const ref = CROISSANT_CAP > 0 && refCode ? q.byCode.get(refCode) : null;
  const mine = String(req.body?.mine || '');
  const referredBy = ref && ref.id !== mine ? ref.id : null;
  q.insert.run(id, newCode(), name, WELCOME, referredBy);
  if (WELCOME) q.event.run(id, 'welcome', WELCOME);
  res.json({ id });
});

app.get('/api/cards/:id', (req, res) => {
  const c = q.byId.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Kortet findes ikke.' });
  res.json(publicCard(c));
});

// Navnet på den der inviterer (til forsiden via delelink)
app.get('/api/ref/:code', (req, res) => {
  const c = CROISSANT_CAP > 0 && q.byCode.get(String(req.params.code).toUpperCase().replace(/[^A-Z0-9]/g, ''));
  res.json({ name: c ? c.name : null, valid: !!c });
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
    if (e.kind === 'croissant') period.croissants = (period.croissants || 0) + 1;
  }
  for (const c of q.cardsSince.all(since)) {
    const d = daily.get(cphDay(fromSql(c.created_at)));
    if (d) { d.newCards++; period.newCards++; }
  }
  period.activeCustomers = active.size;
  res.json({ days, need: NEED, cap: CROISSANT_CAP, totals: q.totals.get(), period, daily: [...daily.values()], recent: q.recent.all(), cards: q.cardList.all() });
});

// Slet et kort helt: klip, historik og croissanter. Venner det har inviteret beholder deres kort.
app.post('/api/admin/cards/:code/delete', requireAdmin, (req, res) => {
  const c = cardByCode(req, res); if (!c) return;
  // Den der inviterede kortet beholder sin croissant, så rewards.friend_id må pege på et slettet kort.
  db.exec('PRAGMA foreign_keys = OFF; BEGIN');
  try {
    db.prepare('DELETE FROM events WHERE card_id = ?').run(c.id);
    db.prepare('DELETE FROM rewards WHERE card_id = ?').run(c.id);
    db.prepare('UPDATE cards SET referred_by = NULL WHERE referred_by = ?').run(c.id);
    db.prepare('DELETE FROM cards WHERE id = ?').run(c.id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  finally { db.exec('PRAGMA foreign_keys = ON'); }
  res.json({ ok: true });
});

app.get('/api/admin/info', requireAdmin, (req, res) => {
  const day = (n) => cphDay(new Date(Date.now() - n * 864e5));
  res.json({ ...readInfo(), defaults: INFO_DEFAULT, visits: { total: visitsSince.get('0000').n, d30: visitsSince.get(day(29)).n, d7: visitsSince.get(day(6)).n } });
});
app.post('/api/admin/info', requireAdmin, (req, res) => {
  const b = req.body || {}, str = (v, n) => String(v ?? '').replace(/\r/g, '').trim().slice(0, n);
  const info = { title: str(b.title, 80) || INFO_DEFAULT.title, body: str(b.body, 2000), button: str(b.button, 40) || INFO_DEFAULT.button, redirect: str(b.redirect, 500) };
  if (info.redirect) {
    let u; try { u = new URL(info.redirect); } catch (e) {}
    if (!u || u.protocol !== 'https:') return res.status(400).json({ error: 'Adressen skal starte med https://' });
    if (u.host === req.get('host') && u.pathname.replace(/\/$/, '') === '/info') return res.status(400).json({ error: 'Siden kan ikke sende videre til sig selv.' });
    info.redirect = u.href;
  }
  putSetting.run('info', JSON.stringify(info));
  res.json({ ok: true });
});

app.get('/api/admin/export.csv', requireAdmin, (req, res) => {
  const cell = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@]/.test(s)) s = "'" + s; // undgå formler i Excel
    return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const t = (s) => s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString('da-DK', { timeZone: TZ }) : '';
  const rows = [['Navn', 'Kode', 'Oprettet', 'Klip nu', 'Kopper købt i alt', 'Gratis kopper fået', 'Henvist af', 'Venner henvist', 'Croissanter optjent', 'Sidst set']];
  for (const c of q.cardList.all()) rows.push([c.name || '', c.code, t(c.created_at), c.stamps, c.cups, c.redeemed, c.via || '', c.friends, c.croissants, t(c.last_seen)]);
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
  const first = !q.hasStamp.get(c.id);
  const r = q.stamp.run(n, c.id, n, NEED);
  if (r.changes !== 1) return res.status(409).json({ error: `Kortet har kun plads til ${NEED - c.stamps} klip mere.` });
  q.event.run(c.id, 'stamp', n);
  const referral = first ? rewardReferral(c) : null;
  res.json({ ...publicCard(q.byId.get(c.id)), referral });
});
app.post('/api/staff/cards/:code/croissant', requireStaff, (req, res) => {
  const c = cardByCode(req, res); if (!c) return;
  const w = q.activeRewards.all(c.id)[0];
  if (!w || q.useReward.run(w.id).changes !== 1) return res.status(409).json({ error: 'Kunden har ingen croissant til gode.' });
  q.event.run(c.id, 'croissant_used', 1);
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
