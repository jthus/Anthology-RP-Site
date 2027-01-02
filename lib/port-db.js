// Dockworkers at the port. Everybody who's on shift there loads the same ship, and every crate pays whoever carried it, at once. A full
// ship brings nothing extra: one person could do all the work and another carry a single box. A heavy crate can be carried alone, or
// with a coworker walking along, and then both are paid.
//   ships         one row for each, and at most one that isn't full yet
//   ship_crates   every crate on one of them, who carried it and who helped
//   crate_pay     what each of them got for it, 0 once they've had all the extra there is in a day
import { RULES, dollars } from './jobs.js';

const sql = (env, text, ...args) => env.DB.prepare(text).bind(...args);
const no = (error, status = 409) => ({ error, status });
const NAMES = ['Marigold', 'Lucky Sue', 'Blue Heron', 'Northern Star', 'Evelyn', 'Silver Gull', 'Patience', 'Old Martha', 'Morning Light', 'Cormorant', 'Second Chance', 'Rosalind', 'Long Way Home', 'Little Wren'];
const HEAVY = 2;             // how many crates a heavy one counts as on the ship
const TAP = /^[A-Za-z0-9_.:-]{1,64}$/;

// Somebody's shift at the port, if they're on one and their clock is running.
const shiftSql = (env, sid) => sql(env, `SELECT c.id, s.id AS shift, s.place, s.away_at FROM characters c LEFT JOIN shifts s ON s.char_id = c.id AND s.ended_at IS NULL WHERE c.steamid = ? AND c.status NOT IN ('retired', 'dead') ORDER BY (c.status = 'approved') DESC LIMIT 1`, sid);
const busy = w => !w ? no('They have no character.', 404) : w.place !== 'port' ? no('They’re not on shift at the port.') : w.away_at ? no('They’re not at work right now.') : null;
// What a shift's owner has had for crates on the day of that shift. One that runs over midnight still belongs to the day it began, and
// one that staff gave back doesn't count.
const TODAY = shift => `(SELECT COALESCE(SUM(y.amount), 0) FROM shifts d JOIN shifts w ON w.char_id = d.char_id AND w.day = d.day AND (w.cleared = 0 OR w.id = d.id) JOIN crate_pay y ON y.shift = w.id WHERE d.id = ${shift})`;

// The one that's being loaded. The more people are at work when it comes in, the more it takes.
async function current(env, now) {
  const open = () => env.DB.prepare('SELECT s.*, (SELECT COALESCE(SUM(n), 0) FROM ship_crates WHERE ship = s.id) AS had FROM ships s WHERE s.full_at IS NULL').first(), is = await open(); if (is) return is;
  const last = await env.DB.prepare('SELECT name FROM ships ORDER BY id DESC LIMIT 1').first(), names = NAMES.filter(n => !last || n !== last.name);
  await sql(env, "INSERT OR IGNORE INTO ships (name, size, at) SELECT ?1, ?2 + ?3 * MAX(0, COUNT(*) - 1), ?4 FROM shifts WHERE place = 'port' AND ended_at IS NULL", names[Math.floor(Math.random() * names.length)], RULES.ship.crates, RULES.ship.more, now).run();
  return open();
}
const shape = s => { const on = Math.min(s.had, s.size); return { ship: s.id, name: s.name, on, of: s.size, heavy: Math.floor((s.size - on) / HEAVY) }; };
export async function ship(env, sid, now) {
  const w = await shiftSql(env, sid).first(), bad = busy(w); if (bad) return bad;
  const t = await sql(env, `SELECT ${TODAY('?')} AS today`, w.shift).first();
  return { ...shape(await current(env, now)), pay: RULES.crate, today: t.today, most: RULES.tips };
}

// A crate lies on the deck. It always goes on the ship that's being loaded, even if the one they set out for filled up on the way.
export async function crate(env, sid, b, now) {
  const mateId = String(b.with || ''), tap = String(b.id ?? '');
  if (!TAP.test(tap)) return no('Every crate needs an id of its own: letters, digits and _ . : - and 64 of them at most.', 400);
  if (mateId === sid) return no('Nobody can help themself.', 400);
  // Sent again because the answer got lost.
  const had = await landed(env, tap, now); if (had) return had;
  const [w, m] = (await env.DB.batch([shiftSql(env, sid), shiftSql(env, mateId)])).map(r => r.results[0]), bad = busy(w); if (bad) return bad;
  // A helper who isn't at work (anymore) doesn't count, and the crate was carried alone.
  const mate = mateId && !busy(m) ? m : null, heavy = !!mateId || b.heavy === true, each = mate ? RULES.crate.both : heavy ? RULES.crate.heavy : RULES.crate.one;
  for (let i = 0; i < 3; i++) {
    const s = await current(env, now), pays = (p, col) => [
      sql(env, `INSERT OR IGNORE INTO crate_pay (crate, char_id, shift, amount, at) SELECT k.id, ?1, ?2, MIN(?3, MAX(0, ?4 - ${TODAY('?2')})), ?5 FROM ship_crates k WHERE k.tap = ?6 AND k.${col} = ?1`, p.id, p.shift, each, RULES.tips, now, tap),
      // One line in the bank for all the crates of a shift.
      sql(env, `INSERT INTO money (char_id, at, amount, kind, who, note, ref) SELECT char_id, MAX(at), SUM(amount), 'tip', 'port', 'Extra, ' || COUNT(*) || CASE COUNT(*) WHEN 1 THEN ' crate' ELSE ' crates' END, 'crates:' || shift
        FROM crate_pay WHERE shift = ? GROUP BY shift HAVING SUM(amount) > 0 ON CONFLICT (ref) DO UPDATE SET at = excluded.at, amount = excluded.amount, note = excluded.note`, p.shift)
    ];
    // All of it or nothing: the crate, the money, and the ship closes once it's full.
    await env.DB.batch([
      sql(env, 'INSERT OR IGNORE INTO ship_crates (ship, n, char_id, mate, at, tap) SELECT id, ?, ?, ?, ?, ? FROM ships WHERE id = ? AND full_at IS NULL', heavy ? HEAVY : 1, w.id, mate && mate.id, now, tap, s.id),
      ...pays(w, 'char_id'), ...(mate ? pays(mate, 'mate') : []),
      sql(env, 'UPDATE ships SET full_at = ?1 WHERE id = ?2 AND full_at IS NULL AND size <= (SELECT SUM(n) FROM ship_crates WHERE ship = ?2)', now, s.id)
    ]);
    // Nothing there: somebody else filled that ship a moment ago, so it goes on the next one.
    const is = await landed(env, tap, now); if (is) return is;
  }
  return no('Try again.');
}
// What a crate did, the ship as it was with that crate on it. Sent twice, it's the same answer.
async function landed(env, tap, now) {
  const [k, paid] = (await env.DB.batch([
    sql(env, 'SELECT s.*, (SELECT SUM(n) FROM ship_crates WHERE ship = s.id AND id <= k.id) AS had FROM ship_crates k JOIN ships s ON s.id = k.ship WHERE k.tap = ?', tap),
    sql(env, `SELECT p.amount, (p.char_id IS k.mate) AS helped, c.steamid, ${TODAY('p.shift')} AS today FROM ship_crates k JOIN crate_pay p ON p.crate = k.id JOIN characters c ON c.id = p.char_id WHERE k.tap = ?`, tap)
  ])).map(r => r.results);
  if (!k.length) return null;
  const at = shape(k[0]), full = at.on >= at.of, next = full ? shape(await current(env, now)) : null, left = at.of - at.on;
  const room = full ? 'The ' + at.name + ' is full. The ' + next.name + ' is next.' : 'The ' + at.name + ' has room for ' + left + ' more.';
  const says = (p, what) => (p.amount ? 'That’s ' + dollars(p.amount) + what + '. ' : '') + (p.today >= RULES.tips ? 'You’ve made all the extra you can make today. ' : '') + room;
  const me = paid.find(p => !p.helped) || { amount: 0, today: 0 }, mate = paid.find(p => p.helped);
  return { ...at, paid: me.amount, today: me.today, most: RULES.tips, says: says(me, ''), mate: mate ? { steamid: mate.steamid, paid: mate.amount, today: mate.today, says: says(mate, ' for helping') } : null, full, next };
}
