import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR =
  process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, 'data');
const APP_PASSWORD = process.env.APP_PASSWORD;

if (!APP_PASSWORD) {
  console.error('APP_PASSWORD is niet ingesteld. Zet deze env var (lokaal: in .env).');
  process.exit(1);
}
// Zonder SESSION_SECRET leiden we die af van het wachtwoord: wachtwoord wijzigen logt iedereen uit.
const SESSION_SECRET =
  process.env.SESSION_SECRET ||
  crypto.createHash('sha256').update('kenniskaart:' + APP_PASSWORD).digest('hex');
const SESSION_DAYS = 30;

// ---------- Database ----------
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'kenniskaart.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS people (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    nickname TEXT DEFAULT '',
    birthday TEXT DEFAULT '',          -- 'YYYY-MM-DD' of '0000-MM-DD' (jaar onbekend)
    circle TEXT DEFAULT '',            -- familie, vrienden, werk, ...
    tags TEXT DEFAULT '',              -- komma-gescheiden
    city TEXT DEFAULT '',              -- woonplaats
    notes TEXT DEFAULT '',
    is_me INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS facts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    category TEXT NOT NULL DEFAULT 'Overig',
    value TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS relationships (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    a_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    b_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    type TEXT NOT NULL,                -- bv. 'partner', 'ouder van', 'vriend'
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    date TEXT NOT NULL,                -- 'YYYY-MM-DD' of '0000-MM-DD'
    yearly INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_facts_person ON facts(person_id);
  CREATE INDEX IF NOT EXISTS idx_events_person ON events(person_id);
  CREATE INDEX IF NOT EXISTS idx_rel_a ON relationships(a_id);
  CREATE INDEX IF NOT EXISTS idx_rel_b ON relationships(b_id);
`);

// Migratie: oudere databases hebben nog geen woonplaats-kolom.
if (!db.prepare('PRAGMA table_info(people)').all().some((c) => c.name === 'city')) {
  db.exec("ALTER TABLE people ADD COLUMN city TEXT DEFAULT ''");
}

// Zorg dat er altijd een "Ik"-knoop is: daarmee leg je je eigen band met iedereen vast.
if (!db.prepare('SELECT id FROM people WHERE is_me = 1').get()) {
  db.prepare("INSERT INTO people (name, is_me, circle) VALUES ('Ik', 1, 'ik')").run();
}

// Per tabel welke kolommen via de API geschreven mogen worden.
const TABLES = {
  people: ['name', 'nickname', 'birthday', 'circle', 'tags', 'city', 'notes'],
  facts: ['person_id', 'category', 'value'],
  relationships: ['a_id', 'b_id', 'type', 'notes'],
  events: ['person_id', 'label', 'date', 'yearly'],
};
const REQUIRED = {
  people: ['name'],
  facts: ['person_id', 'value'],
  relationships: ['a_id', 'b_id', 'type'],
  events: ['person_id', 'label', 'date'],
};

function pick(table, body) {
  const out = {};
  for (const col of TABLES[table]) {
    if (body[col] === undefined) continue;
    let v = body[col];
    if (typeof v === 'boolean') v = v ? 1 : 0;
    if (v !== null && typeof v !== 'string' && typeof v !== 'number') continue;
    if (typeof v === 'string') v = v.trim().slice(0, 20000);
    out[col] = v;
  }
  return out;
}

function getAll() {
  return {
    people: db.prepare('SELECT * FROM people ORDER BY name COLLATE NOCASE').all(),
    facts: db.prepare('SELECT * FROM facts ORDER BY category, id').all(),
    relationships: db.prepare('SELECT * FROM relationships ORDER BY id').all(),
    events: db.prepare('SELECT * FROM events ORDER BY date').all(),
  };
}

// ---------- Sessies (stateless, HMAC-ondertekende cookie) ----------
function sign(value) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(value).digest('base64url');
}
function makeToken() {
  const exp = String(Date.now() + SESSION_DAYS * 864e5);
  return `${exp}.${sign(exp)}`;
}
function validToken(token) {
  if (!token) return false;
  const [exp, sig] = token.split('.');
  if (!exp || !sig) return false;
  const expected = sign(exp);
  if (sig.length !== expected.length) return false;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
  return Number(exp) > Date.now();
}
function getCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}
function passwordMatches(input) {
  const a = crypto.createHash('sha256').update(String(input ?? '')).digest();
  const b = crypto.createHash('sha256').update(APP_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}

// Eenvoudige rem op wachtwoord raden: 10 pogingen per 15 minuten per IP.
const attempts = new Map();
function tooManyAttempts(ip) {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry || entry.reset < now) {
    attempts.set(ip, { count: 1, reset: now + 15 * 60e3 });
    return false;
  }
  entry.count++;
  return entry.count > 10;
}

// ---------- App ----------
const app = express();
app.set('trust proxy', 1); // Railway zit achter een proxy (voor req.secure / req.ip)
app.disable('x-powered-by');
app.use(express.json({ limit: '20mb' }));
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  res.set('X-Frame-Options', 'DENY');
  next();
});

app.use(express.static(path.join(__dirname, 'public')));
app.get('/vendor/vis-network.min.js', (req, res) =>
  res.sendFile(path.join(__dirname, 'node_modules/vis-network/standalone/umd/vis-network.min.js'))
);
app.get('/health', (req, res) => res.json({ ok: true }));

app.post('/api/login', (req, res) => {
  if (tooManyAttempts(req.ip)) return res.status(429).json({ error: 'Te veel pogingen, probeer later opnieuw.' });
  if (!passwordMatches(req.body?.password)) return res.status(401).json({ error: 'Onjuist wachtwoord.' });
  attempts.delete(req.ip);
  const secure = req.secure ? '; Secure' : '';
  res.set(
    'Set-Cookie',
    `session=${makeToken()}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`
  );
  res.json({ ok: true });
});

app.post('/api/logout', (req, res) => {
  res.set('Set-Cookie', 'session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ ok: true });
});

// Alles hieronder vereist een geldige sessie.
app.use('/api', (req, res, next) => {
  if (!validToken(getCookie(req, 'session'))) return res.status(401).json({ error: 'Niet ingelogd.' });
  // Schrijfacties alleen als JSON: samen met SameSite-cookies een simpele CSRF-bescherming.
  if (req.method !== 'GET' && !req.is('application/json')) {
    return res.status(415).json({ error: 'Verwacht JSON.' });
  }
  next();
});

app.get('/api/me', (req, res) => res.json({ ok: true }));
app.get('/api/data', (req, res) => res.json(getAll()));

app.get('/api/export', (req, res) => {
  const stamp = new Date().toISOString().slice(0, 10);
  res.set('Content-Disposition', `attachment; filename="kenniskaart-${stamp}.json"`);
  res.json({ version: 1, exported_at: new Date().toISOString(), ...getAll() });
});

app.post('/api/import', (req, res) => {
  const data = req.body;
  if (!data || !Array.isArray(data.people)) return res.status(400).json({ error: 'Ongeldig exportbestand.' });
  try {
    db.exec('BEGIN');
    db.exec('DELETE FROM relationships; DELETE FROM facts; DELETE FROM events; DELETE FROM people;');
    const cols = {
      people: ['id', 'is_me', 'created_at', 'updated_at', ...TABLES.people],
      facts: ['id', 'created_at', 'updated_at', ...TABLES.facts],
      relationships: ['id', 'created_at', 'updated_at', ...TABLES.relationships],
      events: ['id', 'created_at', 'updated_at', ...TABLES.events],
    };
    for (const table of ['people', 'facts', 'relationships', 'events']) {
      for (const row of data[table] || []) {
        const keys = cols[table].filter((c) => row[c] !== undefined && row[c] !== null);
        db.prepare(
          `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`
        ).run(...keys.map((k) => row[k]));
      }
    }
    if (!db.prepare('SELECT id FROM people WHERE is_me = 1').get()) {
      db.prepare("INSERT INTO people (name, is_me, circle) VALUES ('Ik', 1, 'ik')").run();
    }
    db.exec('COMMIT');
    res.json(getAll());
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: 'Import mislukt: ' + err.message });
  }
});

// Generieke CRUD voor de vier tabellen.
app.post('/api/:table', (req, res) => {
  const { table } = req.params;
  if (!TABLES[table]) return res.status(404).json({ error: 'Onbekend type.' });
  const row = pick(table, req.body || {});
  for (const col of REQUIRED[table]) {
    if (row[col] === undefined || row[col] === '') return res.status(400).json({ error: `Veld "${col}" is verplicht.` });
  }
  if (table === 'relationships' && Number(row.a_id) === Number(row.b_id)) {
    return res.status(400).json({ error: 'Een relatie met zichzelf kan niet.' });
  }
  const keys = Object.keys(row);
  try {
    const info = db
      .prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`)
      .run(...keys.map((k) => row[k]));
    res.status(201).json(db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(info.lastInsertRowid));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/:table/:id', (req, res) => {
  const { table, id } = req.params;
  if (!TABLES[table]) return res.status(404).json({ error: 'Onbekend type.' });
  const row = pick(table, req.body || {});
  for (const col of REQUIRED[table]) {
    if (row[col] === '') return res.status(400).json({ error: `Veld "${col}" mag niet leeg zijn.` });
  }
  const keys = Object.keys(row);
  if (!keys.length) return res.status(400).json({ error: 'Niets om op te slaan.' });
  try {
    const info = db
      .prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`)
      .run(...keys.map((k) => row[k]), id);
    if (!info.changes) return res.status(404).json({ error: 'Niet gevonden.' });
    res.json(db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/:table/:id', (req, res) => {
  const { table, id } = req.params;
  if (!TABLES[table]) return res.status(404).json({ error: 'Onbekend type.' });
  if (table === 'people' && db.prepare('SELECT is_me FROM people WHERE id = ?').get(id)?.is_me) {
    return res.status(400).json({ error: 'De "Ik"-knoop kan niet verwijderd worden.' });
  }
  const info = db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
  if (!info.changes) return res.status(404).json({ error: 'Niet gevonden.' });
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`Kenniskaart draait op http://localhost:${PORT} (data in ${DATA_DIR})`);
});
