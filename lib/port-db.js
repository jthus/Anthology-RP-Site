// Dockworkers at the port. Everybody who's on shift there loads the same ship. Once it's full, everybody who put a crate on it gets
// something on top of their pay, and the next one comes in. Nobody has to help with the heavy ones: normal crates fill it just as well.
//   ships         one row for each, and at most one that isn't full yet
//   ship_crates   every crate on one of them, and who carried it
//   ship_pay      what each of them got for it
import { RULES, dollars, dayOf } from './jobs.js';

const sql = (env, text, ...args) => env.DB.prepare(text).bind(...args);
const no = (error, status = 409) => ({ error, status });
const NAMES = ['Marigold', 'Lucky Sue', 'Blue Heron', 'Northern Star', 'Evelyn', 'Silver Gull', 'Patience', 'Old Martha', 'Morning Light', 'Cormorant', 'Second Chance', 'Rosalind', 'Long Way Home', 'Little Wren'];
const HEAVY = 2;             // what a heavy crate counts as, because it takes two people
const TAP = /^[A-Za-z0-9_.:-]{1,64}$/;

// Somebody's shift at the port, if they're on one and their clock is running.
const shiftSql = (env, sid) => sql(env, `SELECT c.id, s.id AS shift, s.place, s.away_at FROM characters c LEFT JOIN shifts s ON s.char_id = c.id AND s.ended_at IS NULL WHERE c.steamid = ? AND c.status NOT IN ('retired', 'dead') ORDER BY (c.status = 'approved') DESC LIMIT 1`, sid);
const busy = w => !w ? no('They have no character.', 404) : w.place !== 'port' ? no('They’re not on shift at the port.') : w.away_at ? no('They’re not at work right now.') : null;
const SHIP = "SELECT s.*, (SELECT COALESCE(SUM(n), 0) FROM ship_crates WHERE ship = s.id) AS had, (SELECT COUNT(*) FROM shifts WHERE place = 'port' AND ended_at IS NULL AND away_at IS NULL) AS hands FROM ships s";

// The one that's being loaded. The more people are at work when it comes in, the more it takes.
async function current(env, now) {
  const open = () => sql(env, SHIP + ' WHERE s.full_at IS NULL').first(), is = await open(); if (is) return is;
  const last = await env.DB.prepare('SELECT name FROM ships ORDER BY id DESC LIMIT 1').first(), names = NAMES.filter(n => !last || n !== last.name);
  await sql(env, "INSERT OR IGNORE INTO ships (name, size, at) SELECT ?1, ?2 + ?3 * MAX(0, COUNT(*) - 1), ?4 FROM shifts WHERE place = 'port' AND ended_at IS NULL", names[Math.floor(Math.random() * names.length)], RULES.ship.crates, RULES.ship.more, now).run();
  return open();
}
const shape = s => { const on = Math.min(s.had, s.size); return { ship: s.id, name: s.name, on, of: s.size, heavy: s.hands > 1 ? Math.floor((s.size - on) / HEAVY) : 0, pay: RULES.ship.pay }; };
export async function ship(env, sid, now) {
  const w = await shiftSql(env, sid).first(), bad = busy(w); if (bad) return bad;
  return shape(await current(env, now));
}

export async function crate(env, sid, b, now) {
  const mateId = String(b.with || ''), tap = b.id == null || b.id === '' ? null : String(b.id);
  if (tap !== null && !TAP.test(tap)) return no('id is letters, digits and _ . : - and 64 of them at most.', 400);
  const [w, m] = (await env.DB.batch([shiftSql(env, sid), shiftSql(env, mateId)])).map(r => r.results[0]);
  // Sent again because the answer got lost.
  const had = tap && await sql(env, 'SELECT ship FROM ship_crates WHERE tap = ?', tap).first(); if (had) return after(env, had.ship, now, '');
  const bad = busy(w); if (bad) return bad;
  if (mateId && (mateId === sid || busy(m))) return no('Only somebody else who’s on shift at the port can help with that one.');
  const s = await current(env, now), id = Number(b.ship) || s.id;
  if (id !== s.id) return { ...await after(env, id, now, 'That ship is already full.'), late: true };
  const r = await sql(env, 'INSERT OR IGNORE INTO ship_crates (ship, n, char_id, mate, at, tap) SELECT id, ?, ?, ?, ?, ? FROM ships WHERE id = ? AND full_at IS NULL', mateId ? HEAVY : 1, w.id, mateId ? m.id : null, now, tap, s.id).run();
  if (r.meta.changes) await fill(env, s.id, now);
  return after(env, s.id, now, '');
}
// Full: closed once, and everybody who carried something for it is paid once, up to what somebody can make on top in a day.
async function fill(env, id, now) {
  const full = await sql(env, 'UPDATE ships SET full_at = ?1 WHERE id = ?2 AND full_at IS NULL AND size <= (SELECT SUM(n) FROM ship_crates WHERE ship = ?2)', now, id).run(); if (!full.meta.changes) return;
  const { results } = await sql(env, `SELECT p.char_id, (SELECT s.id FROM shifts s WHERE s.char_id = p.char_id AND s.place = 'port' ORDER BY s.at DESC LIMIT 1) AS shift,
      (SELECT COALESCE(SUM(y.amount), 0) FROM ship_pay y JOIN shifts d ON d.id = y.shift WHERE y.char_id = p.char_id AND d.day = ?2) AS today
    FROM (SELECT char_id FROM ship_crates WHERE ship = ?1 UNION SELECT mate FROM ship_crates WHERE ship = ?1 AND mate IS NOT NULL) p`, id, dayOf(now)).all();
  const list = results.filter(p => p.shift).map(p => ({ ...p, amount: Math.min(RULES.ship.pay, Math.max(0, RULES.tips - p.today)) })).filter(p => p.amount > 0);
  if (list.length) await env.DB.batch(list.flatMap(p => [
    sql(env, 'INSERT OR IGNORE INTO ship_pay (ship, char_id, shift, amount, at) VALUES (?, ?, ?, ?, ?)', id, p.char_id, p.shift, p.amount, now),
    // One line in the bank for all the ships of a shift.
    sql(env, `INSERT INTO money (char_id, at, amount, kind, who, note, ref) SELECT char_id, MAX(at), SUM(amount), 'tip', 'port', 'Extra, ' || COUNT(*) || CASE COUNT(*) WHEN 1 THEN ' full ship' ELSE ' full ships' END, 'ships:' || shift
      FROM ship_pay WHERE shift = ? GROUP BY shift ON CONFLICT (ref) DO UPDATE SET at = excluded.at, amount = excluded.amount, note = excluded.note`, p.shift)
  ]));
}
async function after(env, id, now, says) {
  const s = await sql(env, SHIP + ' WHERE s.id = ?', id).first(); if (!s) return no('There’s no ship like that.', 404);
  const at = shape(s), left = at.of - at.on; if (!s.full_at) return { ...at, full: false, says: says || 'The ' + s.name + ' has room for ' + left + ' more ' + (left === 1 ? 'crate.' : 'crates.'), next: null };
  return { ...at, full: true, says: says || 'The ' + s.name + ' is full. Everybody who helped gets ' + dollars(RULES.ship.pay) + '.', next: shape(await current(env, now)) };
}
