// Dockworkers at the port. Every crate pays whoever carried it onto the ship, at once, and a full ship brings nothing extra: one person
// could do all the work and another carry a single box. A heavy crate can be carried alone, or with a coworker walking along, and then
// both are paid. The game counts what's on the ship itself.
//   port_crates   a row for everybody who was paid for a crate. with_id: who did it with them. amount: 0 once they've had all the
//                 extra there is in a day
import { RULES, dollars } from './jobs.js';

const sql = (env, text, ...args) => env.DB.prepare(text).bind(...args);
const no = (error, status = 409) => ({ error, status });
const TAP = /^[A-Za-z0-9_.:-]{1,64}$/;

// Somebody's shift at the port, if they're on one and their clock is running.
const shiftSql = (env, sid) => sql(env, `SELECT c.id, s.id AS shift, s.place, s.away_at FROM characters c LEFT JOIN shifts s ON s.char_id = c.id AND s.ended_at IS NULL WHERE c.steamid = ? AND c.status NOT IN ('retired', 'dead') ORDER BY (c.status = 'approved') DESC LIMIT 1`, sid);
const busy = w => !w ? no('They have no character.', 404) : w.place !== 'port' ? no('They’re not on shift at the port.') : w.away_at ? no('They’re not at work right now.') : null;
// What a shift's owner has had for crates on the day of that shift. One that runs over midnight still belongs to the day it began, and
// one that staff gave back doesn't count.
const TODAY = shift => `(SELECT COALESCE(SUM(y.amount), 0) FROM shifts d JOIN shifts w ON w.char_id = d.char_id AND w.day = d.day AND (w.cleared = 0 OR w.id = d.id) JOIN port_crates y ON y.shift = w.id WHERE d.id = ${shift})`;

// What crates pay, and how much of it somebody has had today.
export async function ship(env, sid) {
  const w = await shiftSql(env, sid).first(), bad = busy(w); if (bad) return bad;
  return { pay: RULES.crate, today: (await sql(env, `SELECT ${TODAY('?')} AS today`, w.shift).first()).today, most: RULES.tips };
}

// A crate lies on the deck.
export async function crate(env, sid, b, now) {
  const mateId = String(b.with || ''), tap = String(b.id ?? '');
  if (!TAP.test(tap)) return no('Every crate needs an id of its own: letters, digits and _ . : - and 64 of them at most.', 400);
  if (mateId === sid) return no('Nobody can help themself.', 400);
  // Sent again because the answer got lost.
  const had = await landed(env, tap); if (had) return had;
  const [w, m] = (await env.DB.batch([shiftSql(env, sid), shiftSql(env, mateId)])).map(r => r.results[0]), bad = busy(w); if (bad) return bad;
  // A helper who isn't at work (anymore) doesn't count, and the crate was carried alone.
  const mate = mateId && !busy(m) ? m : null, heavy = !!mateId || b.heavy === true, each = mate ? RULES.crate.both : heavy ? RULES.crate.heavy : RULES.crate.one;
  // The carrier's row only if that crate is new, and the helper's only if the carrier's says they did it together.
  const pays = (p, other, helped) => [
    sql(env, `INSERT OR IGNORE INTO port_crates (crate, char_id, with_id, helped, heavy, shift, amount, at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, MIN(?7, MAX(0, ?8 - ${TODAY('?6')})), ?9
      WHERE ${helped ? 'EXISTS (SELECT 1 FROM port_crates WHERE crate = ?1 AND char_id = ?3 AND with_id = ?2 AND helped = 0)' : 'NOT EXISTS (SELECT 1 FROM port_crates WHERE crate = ?1)'}`, tap, p.id, other && other.id, helped, heavy ? 1 : 0, p.shift, each, RULES.tips, now),
    // One line in the bank for all the crates of a shift.
    sql(env, `INSERT INTO money (char_id, at, amount, kind, who, note, ref) SELECT char_id, MAX(at), SUM(amount), 'tip', 'port', 'Extra, ' || COUNT(*) || CASE COUNT(*) WHEN 1 THEN ' crate' ELSE ' crates' END, 'crates:' || shift
      FROM port_crates WHERE shift = ? GROUP BY shift HAVING SUM(amount) > 0 ON CONFLICT (ref) DO UPDATE SET at = excluded.at, amount = excluded.amount, note = excluded.note`, p.shift)
  ];
  await env.DB.batch([...pays(w, mate, 0), ...(mate ? pays(mate, w, 1) : [])]);
  return landed(env, tap);
}
// What a crate paid. Sent twice, it's the same answer.
async function landed(env, tap) {
  const { results } = await sql(env, `SELECT p.amount, p.helped, c.steamid, ${TODAY('p.shift')} AS today FROM port_crates p JOIN characters c ON c.id = p.char_id WHERE p.crate = ?`, tap).all();
  const me = results.find(p => !p.helped), mate = results.find(p => p.helped); if (!me) return null;
  const says = (p, what) => [p.amount ? 'That’s ' + dollars(p.amount) + what + '.' : '', p.today >= RULES.tips ? 'You’ve made all the extra you can make today.' : ''].filter(Boolean).join(' ');
  return { paid: me.amount, today: me.today, most: RULES.tips, says: says(me, ''), mate: mate ? { steamid: mate.steamid, paid: mate.amount, today: mate.today, says: says(mate, ' for helping') } : null };
}
