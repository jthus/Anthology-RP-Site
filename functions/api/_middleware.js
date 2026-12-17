import { fail } from '../../lib/server.js';

// Tables are created on the first request, and new columns are added the same way later.
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS players (
     steamid TEXT PRIMARY KEY, name TEXT, avatar TEXT, staff INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER, last_seen INTEGER)`,
  `CREATE TABLE IF NOT EXISTS characters (
     id TEXT PRIMARY KEY, steamid TEXT NOT NULL, season TEXT NOT NULL, name TEXT,
     data TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft',
     roll_a INTEGER, roll_b INTEGER, roll_total INTEGER, rolled_at INTEGER,
     spent INTEGER, budget INTEGER, ok INTEGER, issues TEXT,
     staff_note TEXT, reviewed_by TEXT, reviewed_at INTEGER, submitted_at INTEGER,
     created_at INTEGER, updated_at INTEGER)`,
  `CREATE INDEX IF NOT EXISTS characters_owner ON characters (steamid, updated_at)`,
  `CREATE INDEX IF NOT EXISTS characters_status ON characters (status, submitted_at)`
];
const ADD_COLUMNS = [
  'ALTER TABLE characters ADD COLUMN retire_reason TEXT',
  'ALTER TABLE characters ADD COLUMN retire_requested_at INTEGER',
  'ALTER TABLE characters ADD COLUMN ended_at INTEGER',
  'ALTER TABLE characters ADD COLUMN ended_by TEXT',
  'ALTER TABLE characters ADD COLUMN end_note TEXT'
];
let ready = null;

async function ensure(db) {
  await db.batch(SCHEMA.map(s => db.prepare(s)));
  for (const s of ADD_COLUMNS) { try { await db.prepare(s).run(); } catch (e) { if (!/duplicate column/i.test(String(e))) throw e; } }
}

export async function onRequest({ env, next }) {
  if (!env.DB) return fail(503, 'The database isn’t connected to the site yet.');
  try {
    if (!ready) ready = ensure(env.DB).catch(e => { ready = null; throw e; });
    await ready;
    return await next();
  } catch (e) {
    return fail(500, 'Something went wrong on the server.', { detail: String(e && e.message || e).slice(0, 300) });
  }
}
