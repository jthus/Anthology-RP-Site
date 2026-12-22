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
  `CREATE INDEX IF NOT EXISTS characters_status ON characters (status, submitted_at)`,
  // The battler: one row per fight (its whole state as JSON), its event feed, and who is in it.
  `CREATE TABLE IF NOT EXISTS battles (
     id TEXT PRIMARY KEY, source TEXT NOT NULL, zone TEXT, name TEXT, scenario TEXT, status TEXT NOT NULL,
     state TEXT NOT NULL, rev TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0, pos TEXT, pos_at INTEGER,
     setup_id TEXT, result TEXT, tally TEXT, created_at INTEGER, updated_at INTEGER, ended_at INTEGER, ended_by TEXT)`,
  `CREATE INDEX IF NOT EXISTS battles_status ON battles (status, zone)`,
  `CREATE TABLE IF NOT EXISTS battle_events (
     battle_id TEXT NOT NULL, seq INTEGER NOT NULL, at INTEGER, type TEXT, data TEXT, PRIMARY KEY (battle_id, seq))`,
  `CREATE TABLE IF NOT EXISTS battle_players (
     battle_id TEXT NOT NULL, steamid TEXT NOT NULL, char_id TEXT, joined_at INTEGER, done INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (battle_id, steamid))`,
  `CREATE INDEX IF NOT EXISTS battle_players_who ON battle_players (steamid, done)`,
  `CREATE TABLE IF NOT EXISTS npc_types (
     id TEXT PRIMARY KEY, name TEXT, kind TEXT NOT NULL DEFAULT 'enemy', line TEXT NOT NULL, updated_at INTEGER, updated_by TEXT)`,
  `CREATE TABLE IF NOT EXISTS battle_setups (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, zone TEXT NOT NULL, spawn TEXT NOT NULL, policy TEXT NOT NULL,
     armed INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at INTEGER, updated_at INTEGER, used_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS zones (
     id TEXT PRIMARY KEY, name TEXT, district TEXT, centre TEXT, size TEXT, active INTEGER NOT NULL DEFAULT 1, updated_at INTEGER)`,
  // What the game can spawn an NPC as. The game sends the list; a bestiary entry points at one.
  `CREATE TABLE IF NOT EXISTS looks (
     id TEXT PRIMARY KEY, name TEXT, kind TEXT, active INTEGER NOT NULL DEFAULT 1, updated_at INTEGER)`,
  // Gear staff added to the builder's list (stock = 0), and the builder's own items they switched off (stock = 1).
  `CREATE TABLE IF NOT EXISTS gear_items (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, grp TEXT, carry TEXT, descr TEXT, fx TEXT, ep INTEGER,
     offered INTEGER NOT NULL DEFAULT 1, stock INTEGER NOT NULL DEFAULT 0,
     created_by TEXT, created_at INTEGER, updated_at INTEGER, updated_by TEXT)`,
  // Every Hero Point earned, spent, given or taken. why: win, setback, spent, staff.
  `CREATE TABLE IF NOT EXISTS hero_log (
     id INTEGER PRIMARY KEY AUTOINCREMENT, char_id TEXT NOT NULL, at INTEGER NOT NULL, delta INTEGER NOT NULL, total INTEGER NOT NULL,
     why TEXT NOT NULL, note TEXT, battle_id TEXT, by_id TEXT)`,
  `CREATE INDEX IF NOT EXISTS hero_log_char ON hero_log (char_id, id)`,
  // How heroes grow this season: points a week, the top level, the share (%) a next hero starts with, and the points nobody is below.
  `CREATE TABLE IF NOT EXISTS seasons (
     id TEXT PRIMARY KEY, week INTEGER NOT NULL DEFAULT 2, top INTEGER NOT NULL DEFAULT 10, pass INTEGER NOT NULL DEFAULT 50,
     floor INTEGER NOT NULL DEFAULT 0, lifted_at INTEGER, updated_at INTEGER, updated_by TEXT)`,
  // Every power point earned or spent in play. why: fight, time, staff, lift, passed, spent. total: points earned by then.
  `CREATE TABLE IF NOT EXISTS grow_log (
     id INTEGER PRIMARY KEY AUTOINCREMENT, char_id TEXT NOT NULL, at INTEGER NOT NULL, delta INTEGER NOT NULL, total INTEGER NOT NULL,
     why TEXT NOT NULL, note TEXT, battle_id TEXT, by_id TEXT)`,
  `CREATE INDEX IF NOT EXISTS grow_log_char ON grow_log (char_id, id)`
];
const ADD_COLUMNS = [
  'ALTER TABLE characters ADD COLUMN retire_reason TEXT',
  'ALTER TABLE characters ADD COLUMN retire_requested_at INTEGER',
  'ALTER TABLE characters ADD COLUMN ended_at INTEGER',
  'ALTER TABLE characters ADD COLUMN ended_by TEXT',
  'ALTER TABLE characters ADD COLUMN end_note TEXT',
  // Injuries carried out of a fight, and a death in a fight waiting for staff to confirm.
  'ALTER TABLE characters ADD COLUMN injury TEXT',
  'ALTER TABLE characters ADD COLUMN injury_at INTEGER',
  'ALTER TABLE characters ADD COLUMN fight_death TEXT',
  'ALTER TABLE npc_types ADD COLUMN look TEXT',
  // Where a hero carries their gear, and anything staff have taken off them: {slots, taken}.
  'ALTER TABLE characters ADD COLUMN loadout TEXT',
  // Hero Points are kept on the character: everyone starts with one. hero_award_at: when a fight last paid one.
  'ALTER TABLE characters ADD COLUMN hero_points INTEGER NOT NULL DEFAULT 1',
  'ALTER TABLE characters ADD COLUMN hero_award_at INTEGER',
  // Luck used since it last came back, and when the first of it was used (it all comes back a day after that).
  'ALTER TABLE characters ADD COLUMN luck_used INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE characters ADD COLUMN luck_at INTEGER',
  // Points earned by playing, which raise the budget and the level. grow_*: when a point last came, and how many this
  // week (days and weeks are numbered, see lib/grow-db.js). near_*: today's minutes near other players.
  'ALTER TABLE characters ADD COLUMN earned INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE characters ADD COLUMN grow_at INTEGER',
  'ALTER TABLE characters ADD COLUMN grow_day INTEGER',
  'ALTER TABLE characters ADD COLUMN grow_week INTEGER',
  'ALTER TABLE characters ADD COLUMN grow_count INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE characters ADD COLUMN near_day INTEGER',
  'ALTER TABLE characters ADD COLUMN near_min REAL NOT NULL DEFAULT 0',
  'ALTER TABLE characters ADD COLUMN near_at INTEGER',
  // A change to an approved sheet that staff have to read (or sent back), and when it was asked for while it waits.
  'ALTER TABLE characters ADD COLUMN growth_change TEXT',
  'ALTER TABLE characters ADD COLUMN growth_asked_at INTEGER',
  'ALTER TABLE characters ADD COLUMN level_seen INTEGER'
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
