'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword } = require('./passwords');
const { ALL_PERMISSIONS } = require('./permissions');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone         TEXT,
  position      TEXT,
  role          TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('owner','staff')),
  password_hash TEXT NOT NULL,
  active        INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_permissions (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  PRIMARY KEY (user_id, permission)
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tips (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date  TEXT NOT NULL,
  shift      TEXT NOT NULL DEFAULT 'evening',
  cash_tips  REAL NOT NULL DEFAULT 0,
  card_tips  REAL NOT NULL DEFAULT 0,
  hours      REAL,
  notes      TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS tips_by_date ON tips(work_date);

CREATE TABLE IF NOT EXISTS expenses (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  spent_on    TEXT NOT NULL,
  category    TEXT NOT NULL,
  amount      REAL NOT NULL,
  description TEXT,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS expenses_by_date ON expenses(spent_on);

-- Shortages of things the lounge uses (hookah flavors, ice, drinks…), reported by staff.
-- level: 'low' = running low, 'out' = out of stock, 'bought' = the staff member bought it
-- themselves; then cost is what they paid and expense_id is the spending created for payback.
CREATE TABLE IF NOT EXISTS shortages (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category        TEXT NOT NULL,
  item            TEXT NOT NULL,
  level           TEXT NOT NULL CHECK (level IN ('low','out','bought')),
  quantity        TEXT,
  cost            REAL,
  expense_id      INTEGER REFERENCES expenses(id) ON DELETE SET NULL,
  notes           TEXT,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  resolved_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  resolved_at     TEXT,
  resolution_note TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS licenses (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL,
  license_number  TEXT,
  issuer          TEXT,
  issued_on       TEXT,
  expires_on      TEXT NOT NULL,
  notes           TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One row per reminder already sent, so each reminder goes out only once.
CREATE TABLE IF NOT EXISTS license_reminders (
  license_id  INTEGER NOT NULL REFERENCES licenses(id) ON DELETE CASCADE,
  expires_on  TEXT NOT NULL,
  kind        TEXT NOT NULL,
  sent_at     TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (license_id, expires_on, kind)
);

CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  body       TEXT,
  link       TEXT,
  read_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS site_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

const DEFAULT_SITE = {
  business_name: 'Champion',
  tagline: 'Sports Bar & Restaurant',
  about: 'Catch every game on the big screens with great food, cold drinks and premium hookah. Bring your friends and stay a while.',
  address: '123 Main Street, Your City',
  phone: '(703) 379-2535',
  email: 'hello@example.com',
  hours: 'Mon–Thu: 5pm – 1am\nFri–Sat: 5pm – 3am\nSun: 4pm – 12am',
  menu_hookah: 'Classic Double Apple — $25\nMint Breeze — $25\nBlue Mist — $28\nHouse Signature Mix — $32',
  menu_food: 'Mixed Grill Platter — $24\nChicken Shawarma Wrap — $14\nHummus & Pita — $9\nLoaded Fries — $8',
  menu_drinks: 'Fresh Mint Lemonade — $6\nMoroccan Tea — $5\nTurkish Coffee — $5\nSoft Drinks — $3',
};

/** Earlier default website text, replaced on start-up if the owner never changed it. */
const OLD_SITE_DEFAULTS = {
  business_name: 'Champions',
  tagline: 'Hookah Lounge & Restaurant',
  phone: '(555) 123-4567',
  about: 'Premium hookah, great food and a relaxed atmosphere. Bring your friends, catch the game and stay a while.',
};

function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  // An early test version stored cash shortages in a differently shaped table; replace it.
  const cols = db.prepare("SELECT name FROM pragma_table_info('shortages')").all().map((c) => c.name);
  if (cols.length && !cols.includes('level')) db.exec('DROP TABLE shortages');
  db.exec(SCHEMA);
  return db;
}

/** Creates the owner account on first start, and fills default website text. */
function seed(db, { ownerEmail, ownerPassword, ownerName }) {
  const insertSetting = db.prepare('INSERT OR IGNORE INTO site_settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SITE)) insertSetting.run(k, v);
  const upgrade = db.prepare('UPDATE site_settings SET value = ? WHERE key = ? AND value = ?');
  for (const [k, old] of Object.entries(OLD_SITE_DEFAULTS)) upgrade.run(DEFAULT_SITE[k], k, old);

  const owner = db.prepare("SELECT id FROM users WHERE role = 'owner' LIMIT 1").get();
  if (owner) return null;
  const generated = !ownerPassword;
  const password = ownerPassword || require('node:crypto').randomBytes(9).toString('base64url');
  db.prepare(
    `INSERT INTO users (name, email, role, position, password_hash, must_change_password)
     VALUES (?, ?, 'owner', 'Owner', ?, ?)`
  ).run(ownerName || 'Owner', ownerEmail, hashPassword(password), generated ? 1 : 0);
  return { email: ownerEmail, password, generated };
}

function getPermissions(db, user) {
  if (!user) return [];
  if (user.role === 'owner') return [...ALL_PERMISSIONS];
  return db
    .prepare('SELECT permission FROM user_permissions WHERE user_id = ?')
    .all(user.id)
    .map((r) => r.permission)
    .filter((p) => ALL_PERMISSIONS.includes(p));
}

module.exports = { openDatabase, seed, getPermissions, DEFAULT_SITE };
