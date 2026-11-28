'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const config = require('../config');

const resolvedDbPath = path.resolve(config.dbPath);
fs.mkdirSync(path.dirname(resolvedDbPath), { recursive: true });

const db = new Database(resolvedDbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
db.exec(schema);

// Forward-only column migrations keep older database files usable after upgrades.
function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
  if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
ensureColumn('innings', 'striker_id', 'TEXT REFERENCES players(id)');
ensureColumn('innings', 'non_striker_id', 'TEXT REFERENCES players(id)');
ensureColumn('innings', 'current_bowler_id', 'TEXT REFERENCES players(id)');
ensureColumn('innings', 'opening_batsman_id', 'TEXT REFERENCES players(id)');
ensureColumn('innings', 'opening_partner_id', 'TEXT REFERENCES players(id)');
ensureColumn('innings', 'free_hit', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('balls', 'secondary_extra_type', 'TEXT');
ensureColumn('balls', 'partner_id', 'TEXT REFERENCES players(id)');
ensureColumn('balls', 'dismissed_batsman_id', 'TEXT REFERENCES players(id)');
ensureColumn('balls', 'new_batsman_id', 'TEXT REFERENCES players(id)');
if (!db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_balls_inning'").get()) {
  db.exec('CREATE INDEX IF NOT EXISTS idx_balls_inning ON balls(inning_id, sequence)');
}
if (!db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_balls_match'").get()) {
  db.exec('CREATE INDEX IF NOT EXISTS idx_balls_match ON balls(match_id, sequence)');
}

const uuid = () => require('node:crypto').randomUUID();
const now = () => new Date().toISOString();

function get(sql, ...params) {
  return db.prepare(sql).get(...params);
}

function all(sql, ...params) {
  return db.prepare(sql).all(...params);
}

function run(sql, ...params) {
  return db.prepare(sql).run(...params);
}

function transaction(fn) {
  return db.transaction(fn)();
}

function getSetting(key, fallback = null) {
  const row = get('SELECT value FROM settings WHERE key = ?', key);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value);
  } catch {
    return row.value;
  }
}

function setSetting(key, value) {
  const serialized = JSON.stringify(value);
  run(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    key,
    serialized,
    now()
  );
}

module.exports = { db, uuid, now, get, all, run, transaction, getSetting, setSetting };
