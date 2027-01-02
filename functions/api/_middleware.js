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
  `CREATE INDEX IF NOT EXISTS grow_log_char ON grow_log (char_id, id)`,
  // The phone in the game (lib/phone-db.js). One for each hero: a new hero gets a new number and a new name on Murmur.
  // `who` everywhere below is a hero's character id, or one of the city's own people ("city:marv", see lib/phone.js).
  `CREATE TABLE IF NOT EXISTS phones (
     char_id TEXT PRIMARY KEY, steamid TEXT NOT NULL, number TEXT NOT NULL, handle TEXT NOT NULL, name TEXT NOT NULL,
     bio TEXT, settings TEXT, alerts_seen INTEGER NOT NULL DEFAULT 0, created_at INTEGER)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS phones_number ON phones (number)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS phones_handle ON phones (handle)`,
  `CREATE INDEX IF NOT EXISTS phones_steam ON phones (steamid)`,
  // An account on Murmur (lib/murmur-db.js): one for each character, with an id of its own ("m:...") that is `who` on everything it does there.
  // name is the username, and empty until they've picked one. Every username anybody ever had stays in murmur_names.
  `CREATE TABLE IF NOT EXISTS murmur_accounts (id TEXT PRIMARY KEY, char_id TEXT NOT NULL, steamid TEXT NOT NULL, name TEXT, bio TEXT, accepted_at INTEGER NOT NULL, made_at INTEGER)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS murmur_accounts_char ON murmur_accounts (char_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS murmur_accounts_name ON murmur_accounts (name) WHERE name IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS murmur_names (name TEXT PRIMARY KEY, account TEXT NOT NULL, at INTEGER NOT NULL)`,
  // Murmur: posts, replies (parent) and City Wire stories (head). steamid: the account behind it, no-name posts included.
  // at can be a little ahead: the city's replies to a story are written with it and show once their time comes.
  // likes and reposts are counted off phone_marks at each tap. pop: likes the city ends up giving it. held: the staff word that stopped it, until staff have read it.
  `CREATE TABLE IF NOT EXISTS posts (
     id INTEGER PRIMARY KEY AUTOINCREMENT, parent INTEGER, who TEXT NOT NULL, steamid TEXT, anon INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL,
     text TEXT NOT NULL, head TEXT, lead TEXT, pic TEXT, place TEXT, seen INTEGER, pop INTEGER NOT NULL DEFAULT 0, likes INTEGER NOT NULL DEFAULT 0, reposts INTEGER NOT NULL DEFAULT 0,
     battle_id TEXT, line TEXT, tap TEXT, held TEXT, deleted_at INTEGER, removed_at INTEGER, removed_by TEXT, removed_why TEXT)`,
  `CREATE INDEX IF NOT EXISTS posts_feed ON posts (parent, at)`,
  `CREATE INDEX IF NOT EXISTS posts_at ON posts (at)`,
  `CREATE INDEX IF NOT EXISTS posts_who ON posts (who, at)`,
  `CREATE INDEX IF NOT EXISTS posts_steam ON posts (steamid, at)`,
  `CREATE INDEX IF NOT EXISTS posts_anon ON posts (at) WHERE anon = 1`,
  `CREATE INDEX IF NOT EXISTS posts_removed ON posts (removed_at) WHERE removed_at IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS posts_story ON posts (battle_id) WHERE battle_id IS NOT NULL AND parent IS NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS posts_tap ON posts (who, tap) WHERE tap IS NOT NULL`,
  // Who has to hear about a post. kind: story (City Wire named them), reply (to them), mention (@name), talk (their name came up).
  // fans: how many in the city started following them over it.
  `CREATE TABLE IF NOT EXISTS post_tags (
     who TEXT NOT NULL, post_id INTEGER NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, fans INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (who, post_id))`,
  `CREATE INDEX IF NOT EXISTS post_tags_post ON post_tags (post_id)`,
  `CREATE INDEX IF NOT EXISTS post_tags_who ON post_tags (who, at)`,
  `CREATE INDEX IF NOT EXISTS post_tags_at ON post_tags (at)`,
  // One tap each: like and repost (target "p12"), follow, hide and block (target a who), candle (target a dead hero).
  `CREATE TABLE IF NOT EXISTS phone_marks (
     owner TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (owner, kind, target))`,
  `CREATE INDEX IF NOT EXISTS phone_marks_target ON phone_marks (kind, target, at)`,
  `CREATE INDEX IF NOT EXISTS phone_marks_recent ON phone_marks (kind, at)`,
  // Texts. A chat between two people has their two ids in its own ("d:a:b"); a group has a name if somebody gave it one.
  // lost: it never reached them (they had blocked the sender, or only take texts from contacts).
  `CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, name TEXT, made_by TEXT, made_at INTEGER, last_at INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS chats_last ON chats (last_at)`,
  `CREATE TABLE IF NOT EXISTS chat_members (
     chat_id TEXT NOT NULL, who TEXT NOT NULL, joined_at INTEGER NOT NULL DEFAULT 0, left_at INTEGER, read_at INTEGER NOT NULL DEFAULT 0, muted INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (chat_id, who))`,
  `CREATE INDEX IF NOT EXISTS chat_members_who ON chat_members (who)`,
  `CREATE TABLE IF NOT EXISTS texts (
     id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, who TEXT NOT NULL, steamid TEXT, at INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'text',
     text TEXT NOT NULL, extra TEXT, lost INTEGER NOT NULL DEFAULT 0, tap TEXT, held TEXT, removed_at INTEGER, removed_by TEXT, removed_why TEXT)`,
  `CREATE INDEX IF NOT EXISTS texts_chat ON texts (chat_id, at)`,
  `CREATE INDEX IF NOT EXISTS texts_at ON texts (at)`,
  `CREATE INDEX IF NOT EXISTS texts_steam ON texts (steamid, at)`,
  `CREATE INDEX IF NOT EXISTS texts_removed ON texts (removed_at) WHERE removed_at IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS texts_tap ON texts (who, tap) WHERE tap IS NOT NULL`,
  // Numbers a hero has. how: given (handed over in person), typed, or saved out of a text.
  `CREATE TABLE IF NOT EXISTS contacts (
     owner TEXT NOT NULL, who TEXT NOT NULL, name TEXT, met TEXT, how TEXT, at INTEGER NOT NULL, PRIMARY KEY (owner, who))`,
  `CREATE INDEX IF NOT EXISTS contacts_at ON contacts (at)`,
  // Reported to staff. kind: post or text. by_who is "list" when a word on the staff list caught it. how: removed or left.
  `CREATE TABLE IF NOT EXISTS phone_reports (
     id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, item INTEGER NOT NULL, by_who TEXT NOT NULL, by_steam TEXT, why TEXT, at INTEGER NOT NULL,
     done_at INTEGER, done_by TEXT, how TEXT)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS phone_reports_once ON phone_reports (kind, item, by_who)`,
  `CREATE INDEX IF NOT EXISTS phone_reports_open ON phone_reports (done_at, at)`,
  `CREATE TABLE IF NOT EXISTS phone_words (word TEXT PRIMARY KEY, by_id TEXT, at INTEGER)`,
  // Jobs and money (lib/jobs-db.js). One job and one line for each character. had: minutes they'd worked that day before this shift.
  // due: when it's a full one. away_at: they're not at their workplace, since then. off_at: they're not in the game, since then. seen: the game has shown them what it paid. cleared: staff gave them that day's shift back, so it doesn't count. lost: how long they were away before that, in ms. settled_at: when it was paid. Rows in shifts, money and job_log are never deleted.
  `CREATE TABLE IF NOT EXISTS job_posts (char_id TEXT PRIMARY KEY, place TEXT NOT NULL, since INTEGER NOT NULL, how TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS job_posts_place ON job_posts (place)`,
  `CREATE INDEX IF NOT EXISTS job_posts_since ON job_posts (since)`,
  `CREATE TABLE IF NOT EXISTS job_waits (char_id TEXT PRIMARY KEY, place TEXT NOT NULL, since INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS shifts (
     id INTEGER PRIMARY KEY AUTOINCREMENT, char_id TEXT NOT NULL, place TEXT NOT NULL, day TEXT NOT NULL, at INTEGER NOT NULL, due INTEGER NOT NULL,
     had INTEGER NOT NULL DEFAULT 0, ended_at INTEGER, mins INTEGER NOT NULL DEFAULT 0, pay INTEGER NOT NULL DEFAULT 0, how TEXT, settled_at INTEGER,
     away_at INTEGER, lost INTEGER NOT NULL DEFAULT 0)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS shifts_open ON shifts (char_id) WHERE ended_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS shifts_char ON shifts (char_id, at)`,
  `CREATE INDEX IF NOT EXISTS shifts_settled ON shifts (settled_at)`,
  `CREATE TABLE IF NOT EXISTS money (
     id INTEGER PRIMARY KEY AUTOINCREMENT, char_id TEXT NOT NULL, at INTEGER NOT NULL, amount INTEGER NOT NULL, kind TEXT NOT NULL, who TEXT, note TEXT, ref TEXT UNIQUE)`,
  `CREATE INDEX IF NOT EXISTS money_char ON money (char_id, at, id, amount)`,
  `CREATE TABLE IF NOT EXISTS job_log (id INTEGER PRIMARY KEY AUTOINCREMENT, char_id TEXT NOT NULL, at INTEGER NOT NULL, place TEXT NOT NULL, did TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS job_log_char ON job_log (char_id, at)`,
  // Things people have on them, and trades (lib/things-db.js). Nothing is ever deleted.
  `CREATE TABLE IF NOT EXISTS things (
     id TEXT PRIMARY KEY, char_id TEXT NOT NULL, kind TEXT NOT NULL, item TEXT NOT NULL, name TEXT, data TEXT,
     spot TEXT NOT NULL, box TEXT, x INTEGER, y INTEGER, turn INTEGER NOT NULL DEFAULT 0,
     first_char TEXT NOT NULL, origin TEXT, made_at INTEGER NOT NULL, gone_at INTEGER, gone_how TEXT)`,
  `CREATE INDEX IF NOT EXISTS things_char ON things (char_id) WHERE gone_at IS NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS things_origin ON things (first_char, origin) WHERE origin IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS thing_log (
     id INTEGER PRIMARY KEY AUTOINCREMENT, thing TEXT NOT NULL, at INTEGER NOT NULL, did TEXT NOT NULL, from_char TEXT, to_char TEXT, ref TEXT)`,
  `CREATE INDEX IF NOT EXISTS thing_log_thing ON thing_log (thing, at)`,
  `CREATE TABLE IF NOT EXISTS trades (
     id TEXT PRIMARY KEY, at INTEGER NOT NULL, a_char TEXT NOT NULL, b_char TEXT NOT NULL, what TEXT NOT NULL, ok INTEGER NOT NULL)`,
  // Crates that dockworkers carried (lib/port-db.js), a row for everybody who was paid for one. crate: the game's own id for it, so one
  // sent again isn't a second one. with_id: who did it with them. Never deleted.
  `CREATE TABLE IF NOT EXISTS port_crates (crate TEXT NOT NULL, char_id TEXT NOT NULL, with_id TEXT, helped INTEGER NOT NULL DEFAULT 0, heavy INTEGER NOT NULL DEFAULT 0, shift INTEGER NOT NULL, amount INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (crate, char_id))`,
  `CREATE INDEX IF NOT EXISTS port_crates_shift ON port_crates (shift)`,
  // Emergency calls and police radios (lib/radio-db.js). dest: police or hospital. who: the caller's name, whether or not they gave it (named).
  // char_id is empty for a call the game made. took_num: the radio that took it. over_how: back (taken back), done, time, start (the game server started), test, or
  // what became of the crime: stopped, away, some (some of them got away), gone. Never deleted.
  `CREATE TABLE IF NOT EXISTS sos_calls (
     id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, dest TEXT NOT NULL, char_id TEXT, steamid TEXT, who TEXT NOT NULL, named INTEGER NOT NULL DEFAULT 0,
     place TEXT NOT NULL, text TEXT NOT NULL, took_num INTEGER, took_char TEXT, took_at INTEGER, over_at INTEGER, over_how TEXT, test INTEGER NOT NULL DEFAULT 0)`,
  'DROP INDEX IF EXISTS sos_calls_one',     // for a few hours it was one call for everything
  `CREATE UNIQUE INDEX IF NOT EXISTS sos_calls_each ON sos_calls (char_id, dest) WHERE over_at IS NULL AND char_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS sos_calls_open ON sos_calls (at) WHERE over_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS sos_calls_steam ON sos_calls (steamid, at)`,
  // Everybody who took a call (helps = 0) or went along (1), until they gave it back. Never deleted.
  `CREATE TABLE IF NOT EXISTS radio_on (id INTEGER PRIMARY KEY AUTOINCREMENT, call INTEGER NOT NULL, char_id TEXT NOT NULL, num INTEGER NOT NULL, helps INTEGER NOT NULL, at INTEGER NOT NULL, left_at INTEGER)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS radio_on_one ON radio_on (call, char_id) WHERE left_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS radio_on_char ON radio_on (char_id) WHERE left_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS radio_orders (id INTEGER PRIMARY KEY AUTOINCREMENT, char_id TEXT NOT NULL, at INTEGER NOT NULL, ready_at INTEGER NOT NULL, given_at INTEGER, thing TEXT)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS radio_orders_one ON radio_orders (char_id) WHERE given_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS things_radio ON things (first_char) WHERE item = 'police_radio'`,
  // Who came to somebody's workplace (lib/visits-db.js). patient: another player's character. next_at: when the next one may walk up. Never deleted.
  `CREATE TABLE IF NOT EXISTS job_visits (
     id TEXT PRIMARY KEY, char_id TEXT NOT NULL, place TEXT NOT NULL, day TEXT NOT NULL, at INTEGER NOT NULL, patient TEXT, patient_sid TEXT, name TEXT, look TEXT, says TEXT, ill TEXT, known TEXT,
     asked TEXT NOT NULL DEFAULT '[]', gave TEXT, reply TEXT, tip INTEGER NOT NULL DEFAULT 0, ended_at INTEGER, next_at INTEGER NOT NULL DEFAULT 0)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS job_visits_open ON job_visits (char_id, (patient IS NULL)) WHERE ended_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS job_visits_char ON job_visits (char_id, at)`,
  // What somebody did outside a fight (lib/hero-use.js), kept for good. kind: heal, treat, skill, switch or mind. until: how
  // long it holds them back (a healing that failed, a mind that threw them out).
  `CREATE TABLE IF NOT EXISTS hero_rolls (
     id TEXT PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, char_id TEXT NOT NULL, target_id TEXT, until INTEGER, data TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS hero_rolls_char ON hero_rolls (char_id, until)`,
  `CREATE INDEX IF NOT EXISTS hero_rolls_at ON hero_rolls (at)`,
  // What people did, for staff to look up (lib/deeds.js reads it off a fight or a roll). n: how many people or times. to_id: the
  // other player's character it was done to. seen: bystanders around, if anybody knows. off: the fight was called off, so it never
  // counts. mark: the same for the same deed, so reading a fight again changes its rows and adds none. v: which reading it's from.
  // struck_*: crossed out by staff, who, when and why. notes: every time that changed, as a list of {at, by, on, why}.
  `CREATE TABLE IF NOT EXISTS deeds (
     id INTEGER PRIMARY KEY AUTOINCREMENT, char_id TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 1,
     to_id TEXT, battle_id TEXT, seen INTEGER, hidden INTEGER NOT NULL DEFAULT 0, off INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL,
     mark TEXT NOT NULL, v INTEGER NOT NULL DEFAULT 0, struck_at INTEGER, struck_by TEXT, struck_why TEXT, notes TEXT)`,
  // Scenes in the street that were over without a fight, as the game told it (functions/api/mod/scene.js).
  `CREATE TABLE IF NOT EXISTS scenes (id TEXT PRIMARY KEY, at INTEGER NOT NULL, zone TEXT, name TEXT, data TEXT NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS deeds_mark ON deeds (mark)`,
  `CREATE INDEX IF NOT EXISTS deeds_char ON deeds (char_id, at)`,
  `CREATE INDEX IF NOT EXISTS deeds_battle ON deeds (battle_id) WHERE battle_id IS NOT NULL`,
  // Who did what (lib/staff-log.js): one line for everything staff change, in the words the owner reads. plays: the character whoever
  // did it had then. about: the player it was done to. item: what it was, like "post:12". game: the game sent it, tap is its own id for it.
  `CREATE TABLE IF NOT EXISTS staff_log (
     id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, by_id TEXT, plays TEXT, did TEXT NOT NULL, why TEXT,
     about TEXT, item TEXT, game INTEGER NOT NULL DEFAULT 0, tap TEXT)`,
  `CREATE INDEX IF NOT EXISTS staff_log_at ON staff_log (at, id)`,
  `CREATE INDEX IF NOT EXISTS staff_log_item ON staff_log (item, at) WHERE item IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS staff_log_tap ON staff_log (tap) WHERE tap IS NOT NULL`,
  // The city's own people (lib/city-db.js). data: the sheet staff wrote, with their weeks so far and the next one. mind: what they
  // remember and which topics they've used. resting: they don't post for now.
  `CREATE TABLE IF NOT EXISTS city_people (
     id TEXT PRIMARY KEY, data TEXT NOT NULL, mind TEXT, resting INTEGER NOT NULL DEFAULT 0, made_at INTEGER, changed_at INTEGER, changed_by TEXT)`,
  // What two of them are to each other: one row for both (a is before b), so neither can know the other alone.
  `CREATE TABLE IF NOT EXISTS city_ties (a TEXT NOT NULL, b TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (a, b))`,
  // The city's calendar. how: ways it can go. went: how it did. private: only whoever it's about knows.
  `CREATE TABLE IF NOT EXISTS city_dates (
     id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, what TEXT NOT NULL, who TEXT, going TEXT, how TEXT, private INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,
     went TEXT, by_id TEXT, made_at INTEGER, off_at INTEGER, off_by TEXT)`,
  `CREATE INDEX IF NOT EXISTS city_dates_at ON city_dates (at)`,
  // Lines staff marked "sounds real" (ok) or "sounds off". They go along as examples.
  `CREATE TABLE IF NOT EXISTS city_marks (post_id INTEGER PRIMARY KEY, ok INTEGER NOT NULL, why TEXT, text TEXT NOT NULL, up TEXT, by_id TEXT, at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS city_marks_at ON city_marks (at)`,
  // What really happened behind something one of them posted. Only the AI gets it, when somebody asks. It has its own table so no phone screen can ever show it.
  `CREATE TABLE IF NOT EXISTS city_behind (who TEXT NOT NULL, tap TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (who, tap))`,
  // What a player's character has become to one of them: days they talked, how many were kind or rude, and about what.
  `CREATE TABLE IF NOT EXISTS city_bonds (who TEXT NOT NULL, char_id TEXT NOT NULL, data TEXT NOT NULL, at INTEGER, PRIMARY KEY (who, char_id))`,
  `CREATE INDEX IF NOT EXISTS city_bonds_char ON city_bonds (char_id)`,
  // Posts that tried to give the AI orders. how: stopped (it never got there) or noticed (the AI saw through it).
  `CREATE TABLE IF NOT EXISTS city_tricks (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, char_id TEXT, steamid TEXT, who TEXT, post_id INTEGER, how TEXT)`,
  `CREATE INDEX IF NOT EXISTS city_tricks_steam ON city_tricks (steamid, at)`,
  // A player wrote to one of them. When it's due, everything they wrote since gets one answer.
  `CREATE TABLE IF NOT EXISTS city_waits (steamid TEXT NOT NULL, who TEXT NOT NULL, char_id TEXT NOT NULL, due INTEGER NOT NULL, PRIMARY KEY (steamid, who))`,
  `CREATE INDEX IF NOT EXISTS city_waits_due ON city_waits (due)`,
  // Every question to the AI, and what it cost. key: the same one isn't asked twice. ask: the question, until it's answered.
  `CREATE TABLE IF NOT EXISTS city_jobs (
     id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, key TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL, ask TEXT, data TEXT, out TEXT, resp TEXT, sent_at INTEGER, done_at INTEGER,
     tries INTEGER NOT NULL DEFAULT 0, dollars REAL NOT NULL DEFAULT 0, who TEXT, steamid TEXT, by_id TEXT, error TEXT)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS city_jobs_key ON city_jobs (key)`,
  `CREATE INDEX IF NOT EXISTS city_jobs_state ON city_jobs (state)`,
  `CREATE INDEX IF NOT EXISTS city_jobs_at ON city_jobs (at)`,
  // Single facts worth remembering, like when the game last asked who is off the server.
  `CREATE TABLE IF NOT EXISTS site_facts (id TEXT PRIMARY KEY, at INTEGER, value TEXT)`,
  // Whose Discord is whose, one row per link (lib/discord.js). One link for each Discord and one for each Steam account.
  `CREATE TABLE IF NOT EXISTS discord_links (
     id INTEGER PRIMARY KEY AUTOINCREMENT, discord TEXT NOT NULL, name TEXT NOT NULL, tag TEXT NOT NULL, steamid TEXT NOT NULL, steam TEXT,
     state TEXT NOT NULL, at INTEGER NOT NULL, answered_at INTEGER, over_at INTEGER, over_by TEXT)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS discord_links_linked ON discord_links (discord) WHERE state = 'yes'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS discord_links_steam ON discord_links (steamid) WHERE state = 'yes'`,
  `CREATE INDEX IF NOT EXISTS discord_links_who ON discord_links (discord, id)`,
  `CREATE INDEX IF NOT EXISTS discord_links_state ON discord_links (state, id)`,
  // The code somebody who isn't linked sees in the game, to type to Smudge. One for each Steam account, gone once it's used.
  `CREATE TABLE IF NOT EXISTS discord_codes (steamid TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, until INTEGER NOT NULL)`,
  // Who came in through Smudge's questions (lib/discord-door.js).
  `CREATE TABLE IF NOT EXISTS discord_people (
     discord TEXT PRIMARY KEY, name TEXT NOT NULL, tag TEXT NOT NULL, first_at INTEGER NOT NULL, draft TEXT, adult INTEGER, rules_at INTEGER, call_name TEXT, found TEXT,
     passed_at INTEGER, minor_at INTEGER, ticket_id TEXT, ticket_at INTEGER, reminded_at INTEGER, removed_at INTEGER)`,
  `CREATE INDEX IF NOT EXISTS discord_people_minor ON discord_people (minor_at) WHERE minor_at IS NOT NULL`,
  // What the Owners changed in Smudge's posts (lib/discord-edit.js), with every text before and after as a JSON list.
  `CREATE TABLE IF NOT EXISTS smudge_edits (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, who TEXT NOT NULL, tag TEXT NOT NULL, channel TEXT NOT NULL, message TEXT NOT NULL, was TEXT NOT NULL, now TEXT NOT NULL)`,
  // Donations (lib/donations.js). Amounts are in cents. Rows here are never deleted.
  `CREATE TABLE IF NOT EXISTS donors (who TEXT PRIMARY KEY, name TEXT NOT NULL, tag TEXT NOT NULL, code TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, hide INTEGER, role INTEGER NOT NULL DEFAULT 0, role_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS gifts (
     id INTEGER PRIMARY KEY AUTOINCREMENT, src TEXT NOT NULL, ref TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, cents INTEGER NOT NULL, off INTEGER NOT NULL DEFAULT 0, currency TEXT NOT NULL,
     name TEXT, said TEXT, open INTEGER NOT NULL DEFAULT 1, mail TEXT, monthly INTEGER NOT NULL DEFAULT 0, who TEXT, how TEXT)`,
  `CREATE INDEX IF NOT EXISTS gifts_who ON gifts (who, at)`,
  `CREATE INDEX IF NOT EXISTS gifts_mail ON gifts (mail) WHERE mail IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS gifts_at ON gifts (at)`,
  `CREATE TABLE IF NOT EXISTS gift_changes (id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT NOT NULL UNIQUE, gift INTEGER, at INTEGER NOT NULL, cents INTEGER NOT NULL, kind TEXT NOT NULL, by_id TEXT, done INTEGER)`,
  `CREATE INDEX IF NOT EXISTS gift_changes_gift ON gift_changes (gift)`,
  `CREATE TABLE IF NOT EXISTS gift_paypal (txn TEXT PRIMARY KEY, at INTEGER NOT NULL, cents INTEGER NOT NULL, currency TEXT NOT NULL, mail TEXT, gift INTEGER)`,
  `CREATE INDEX IF NOT EXISTS gift_paypal_gift ON gift_paypal (gift) WHERE gift IS NOT NULL`
];
const ADD_COLUMNS = [
  // 'human', or nothing for a mutant. Said when the character is made (lib/server.js, withServerFacts).
  'ALTER TABLE characters ADD COLUMN kind TEXT',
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
  'ALTER TABLE characters ADD COLUMN level_seen INTEGER',
  // Staff stopped this account posting and texting (hush), or took it off the server (off).
  'ALTER TABLE players ADD COLUMN hush_at INTEGER',
  'ALTER TABLE players ADD COLUMN hush_by TEXT',
  'ALTER TABLE players ADD COLUMN off_at INTEGER',
  'ALTER TABLE players ADD COLUMN off_by TEXT',
  // When the owner made this account staff (or took that back), and with which account.
  'ALTER TABLE players ADD COLUMN staff_at INTEGER',
  'ALTER TABLE players ADD COLUMN staff_by TEXT',
  // Which reading of lib/deeds.js a fight or a roll has been through (0: none yet).
  'ALTER TABLE battles ADD COLUMN deeds INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE hero_rolls ADD COLUMN deeds INTEGER NOT NULL DEFAULT 0',
  // Which post a reply answers. Replies hang off the post at the top (parent), however deep the conversation goes.
  'ALTER TABLE posts ADD COLUMN re INTEGER',
  // The part of town a story is from. place is the spot itself, or the part of town again when the spot has no name yet.
  'ALTER TABLE posts ADD COLUMN district TEXT',
  // Who has a wall between them in a fight, as the game last said: ["<id> <id>", ...]. NULL when it never did.
  'ALTER TABLE battles ADD COLUMN walls TEXT',
  'ALTER TABLE battles ADD COLUMN walls_at INTEGER',
  // 0: their gear is still only on their sheet. Goes up with every change to their things.
  'ALTER TABLE characters ADD COLUMN things_rev INTEGER NOT NULL DEFAULT 0',
  // Beginner's Luck: the skills that count as 5 steps for now, as {skill: until} (lib/known.js).
  'ALTER TABLE characters ADD COLUMN skill_up TEXT',
  // The role for this season's cast that Smudge gave somebody, and when it last tried (lib/discord-roles.js).
  'ALTER TABLE discord_people ADD COLUMN cast_role TEXT',
  'ALTER TABLE discord_people ADD COLUMN cast_at INTEGER',
  // Shifts: see the table. Every shift from before the game could show what one paid counts as seen.
  'ALTER TABLE shifts ADD COLUMN off_at INTEGER',
  'ALTER TABLE shifts ADD COLUMN seen INTEGER NOT NULL DEFAULT 1',
  'ALTER TABLE shifts ADD COLUMN cleared INTEGER NOT NULL DEFAULT 0',
  // The shift a tip was earned on, so the bank has one line for all of them.
  'ALTER TABLE job_visits ADD COLUMN shift INTEGER',
  // Calls for a crime, see lib/radio-db.js.
  'ALTER TABLE sos_calls ADD COLUMN crime TEXT',
  'ALTER TABLE sos_calls ADD COLUMN run INTEGER',
  'ALTER TABLE sos_calls ADD COLUMN pos TEXT'
];
// Indexes on columns the list above adds, so they come after it.
const LATE = [
  // The game asks for this list every minute or so.
  'CREATE INDEX IF NOT EXISTS players_off ON players(off_at) WHERE off_at IS NOT NULL',
  // What still has to be read for the deeds.
  'CREATE INDEX IF NOT EXISTS posts_re ON posts (re) WHERE re IS NOT NULL',
  'CREATE INDEX IF NOT EXISTS battles_deeds ON battles (status, deeds)',
  'CREATE INDEX IF NOT EXISTS hero_rolls_deeds ON hero_rolls (kind, deeds)',
  'CREATE INDEX IF NOT EXISTS shifts_unseen ON shifts (settled_at) WHERE seen = 0',
  'CREATE INDEX IF NOT EXISTS job_visits_shift ON job_visits (shift) WHERE shift IS NOT NULL',
  'CREATE UNIQUE INDEX IF NOT EXISTS sos_calls_crime ON sos_calls (run, crime) WHERE crime IS NOT NULL',
  'CREATE INDEX IF NOT EXISTS sos_calls_over ON sos_calls (over_at) WHERE over_at IS NOT NULL',
  // Help that's waiting for somebody's next roll.
  "CREATE INDEX IF NOT EXISTS hero_rolls_help ON hero_rolls (target_id, until) WHERE kind = 'help'"
];
let ready = null;

async function ensure(db) {
  await db.batch(SCHEMA.map(s => db.prepare(s)));
  // Ask once which columns the tables have and add only the missing ones: a visit may make 50 database calls, no more.
  const parts = ADD_COLUMNS.map(s => /TABLE (\w+) ADD COLUMN (\w+)/.exec(s)), tables = [...new Set(parts.map(p => p[1]))], have = new Set();
  try {
    const info = await db.batch(tables.map(t => db.prepare(`PRAGMA table_info("${t}")`)));
    tables.forEach((t, i) => (info[i].results || []).forEach(c => have.add(t + '.' + c.name)));
  } catch { /* then every one is tried, and the ones already there are skipped below */ }
  for (let i = 0; i < ADD_COLUMNS.length; i++) {
    if (have.has(parts[i][1] + '.' + parts[i][2])) continue;
    try { await db.prepare(ADD_COLUMNS[i]).run(); } catch (e) { if (!/duplicate column/i.test(String(e))) throw e; }
  }
  await db.batch(LATE.map(s => db.prepare(s)));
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
