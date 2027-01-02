// The people who come to somebody's workplace and want something (so far: patients at the hospital). The website picks them, knows
// the right answer and pays the tip, so nothing that would give it away ever goes to the game before it's over.
//   job_visits   one row for each of them, never deleted. ended_at is empty while they're there: at most one of those for each worker,
//                plus one player as a patient. asked: [[sign, yes or no, which of the lines], ...] in the order it was asked
import { newId } from './server.js';
import { dayOf } from './jobs.js';
import { ASK, TIP, SIGNS, ILLS, PEOPLE, NO, RIGHT, WRONG, signOf, illOf } from './nurse.js';

const sql = (env, text, ...args) => env.DB.prepare(text).bind(...args);
const no = (error, status = 409, more = {}) => ({ error, status, ...more });
const any = l => l[Math.floor(Math.random() * l.length)], at_ = l => Math.floor(Math.random() * l.length);
// How long until the next one walks up, in seconds, counted from when the last one was done. So a full shift has about 12 to 15 of them.
export const PAUSE = [45, 90];
// The most of them at one place at a time, however many work there. Everybody has their own, and whoever is over that waits for the next.
export const MOST = 2;

// The worker behind this Steam account, their shift if they're on one, and whoever is with them right now.
async function worker(env, sid) {
  const c = await sql(env, `SELECT c.id, s.place, s.day, s.away_at FROM characters c LEFT JOIN shifts s ON s.char_id = c.id AND s.ended_at IS NULL WHERE c.steamid = ? AND c.status NOT IN ('retired', 'dead') ORDER BY (c.status = 'approved') DESC LIMIT 1`, sid).first();
  return c;
}
const asked = v => JSON.parse(v.asked), used = v => asked(v).length;
const lineOf = (v, a) => a[1] ? signOf(a[0]).yes[a[2]] : NO[a[2]];
// What the game may know. The illness isn't in it until it's over.
function shape(v) {
  const player = !!v.patient, ticks = {}; if (v.known) ticks[v.known] = 'yes'; asked(v).forEach(a => { ticks[a[0]] = a[1] ? 'yes' : 'no'; });
  return {
    id: v.id, place: v.place, patient: v.patient_sid || '', name: v.name, look: v.look, body: (PEOPLE.find(p => p.id === v.look) || {}).body || '', says: v.says, ticks, left: player ? null : ASK - used(v),
    signs: SIGNS.map(s => ({ id: s.id, name: s.name, ask: s.ask })), ills: ILLS.map(i => ({ id: i.id, name: i.name, signs: i.signs }))
  };
}
const over = v => ({ right: v.patient ? null : v.gave === v.ill, says: v.reply, tip: v.tip });

// Who's at work with them. The same one until they're done, with what was asked so far, however often the game closes it or stops.
//   patient: another player's Steam ID, when that's who sits down. Then the nurse ticks what they hear, and there's no tip.
//   bodies: what the game has people for, like ["man", "woman"].
export async function visitor(env, sid, b, now) {
  const w = await worker(env, sid); if (!w) return no('They have no character.', 404);
  const pid = String(b.patient || ''), today = dayOf(now);
  let p = null; if (pid) { if (pid === sid) return no('Nobody can be their own patient.', 400); p = await sql(env, "SELECT id FROM characters WHERE steamid = ? AND status = 'approved' LIMIT 1", pid).first(); if (!p) return no('That player has no character.', 404); }
  const open = await sql(env, `SELECT * FROM job_visits WHERE char_id = ? AND ended_at IS NULL AND ${pid ? 'patient IS NOT NULL' : 'patient IS NULL'}`, w.id).first();
  // Still the same one, unless that was on another day, at another job, or another player has sat down since.
  if (open && open.day === (w.day || open.day) && (!w.place || w.place === open.place) && (!pid || open.patient === p.id) && (w.place || now - open.at < 864e5)) return { visit: shape(open), wait: 0 };
  if (!w.place) return no('They’re not on shift.');
  if (w.away_at) return no('They’re not at work right now.');
  if (w.place !== 'hospital') return no('Nobody comes to this workplace yet.', 404);
  const last = pid ? null : await sql(env, 'SELECT * FROM job_visits WHERE char_id = ? AND patient IS NULL AND place = ? ORDER BY at DESC LIMIT 1', w.id, w.place).first();
  if (last && last.next_at > now) return { visit: null, wait: Math.ceil((last.next_at - now) / 1000) };
  if (!pid) {
    const here = await sql(env, 'SELECT COUNT(*) AS n FROM job_visits v JOIN shifts s ON s.char_id = v.char_id AND s.ended_at IS NULL AND s.away_at IS NULL AND s.place = v.place WHERE v.place = ? AND v.day = ? AND v.patient IS NULL AND v.ended_at IS NULL AND v.char_id <> ?', w.place, w.day, w.id).first();
    if (here.n >= MOST) return { visit: null, wait: 20 };
  }
  let row;
  if (pid) row = { ill: '', known: '', name: '', look: '', says: '' };
  else { const has = Array.isArray(b.bodies) && PEOPLE.some(x => b.bodies.includes(x.body)) ? b.bodies : ['man'], ill = any(ILLS.filter(i => !last || i.id !== last.ill)), who = any(PEOPLE.filter(x => has.includes(x.body) && (!last || x.id !== last.look))), known = any(ill.signs); row = { ill: ill.id, known, name: who.name, look: who.id, says: any(signOf(known).open) }; }
  await env.DB.batch([
    ...(open ? [sql(env, "UPDATE job_visits SET ended_at = ?, reply = '' WHERE id = ? AND ended_at IS NULL", now, open.id)] : []),
    sql(env, "INSERT OR IGNORE INTO job_visits (id, char_id, place, day, at, patient, patient_sid, name, look, says, ill, known, asked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]')", newId(), w.id, w.place, w.day || today, now, p ? p.id : null, pid || null, row.name, row.look, row.says, row.ill, row.known)
  ]);
  // Asked for twice at once: only one of them was written, and both get that one.
  const v = await sql(env, `SELECT * FROM job_visits WHERE char_id = ? AND ended_at IS NULL AND ${pid ? 'patient IS NOT NULL' : 'patient IS NULL'}`, w.id).first();
  return v ? { visit: shape(v), wait: 0 } : no('Try again.');
}
const find = async (env, sid, id) => sql(env, 'SELECT v.* FROM job_visits v JOIN characters c ON c.id = v.char_id WHERE v.id = ? AND c.steamid = ?', String(id || ''), sid).first();

// One question. The same one again costs nothing and has the same answer, so the game can send it twice.
// With a player as the patient nothing is asked here: tick is what the nurse marks, "yes", "no" or "" for neither.
export async function question(env, sid, b, now) {
  const s = signOf(String(b.sign || '')); if (!s) return no('There’s no sign called that. The signs are ' + SIGNS.map(x => x.id).join(', ') + '.', 400);
  for (let i = 0; i < 4; i++) {
    const v = await find(env, sid, b.visit); if (!v) return no('That visit isn’t theirs.', 404);
    const list = asked(v), had = list.find(a => a[0] === s.id), says = a => ({ line: s.ask, answer: lineOf(v, a), yes: !!a[1], visit: shape(v) });
    if (v.patient) {
      if (v.ended_at) return no('That visit is over.');
      const tick = b.tick === 'yes' ? 1 : b.tick === 'no' ? 0 : null, next = list.filter(a => a[0] !== s.id).concat(tick === null ? [] : [[s.id, tick, 0]]);
      if (await swap(env, v, next)) return { visit: shape({ ...v, asked: JSON.stringify(next) }) }; continue;
    }
    if (had) return says(had);
    if (v.known === s.id) return no('They already said that.', 409, { visit: shape(v) });
    if (v.ended_at) return no('That visit is over.');
    if (list.length >= ASK) return no('No questions left.', 409, { visit: shape(v) });
    const yes = illOf(v.ill).signs.includes(s.id), a = [s.id, yes ? 1 : 0, at_(yes ? s.yes : NO)], next = list.concat([a]);
    if (await swap(env, v, next)) { v.asked = JSON.stringify(next); return says(a); }
  }
  return no('Try again.');
}
// Writes only if nobody else has asked something in the meantime, so two clicks at once can't be a fourth question.
const swap = async (env, v, next) => (await sql(env, 'UPDATE job_visits SET asked = ? WHERE id = ? AND asked = ? AND ended_at IS NULL', JSON.stringify(next), v.id, v.asked).run()).meta.changes > 0;

// What the nurse tells the doctor. It counts once: sent again, it's the same answer and no second tip.
export async function serve(env, sid, b, now) {
  const v = await find(env, sid, b.visit); if (!v) return no('That visit isn’t theirs.', 404);
  if (v.ended_at) return v.gave ? over(v) : no('That visit is over.');
  const g = illOf(String(b.ill || '')); if (!g) return no('There’s no illness called that. They are ' + ILLS.map(x => x.id).join(', ') + '.', 400);
  const right = !v.patient && g.id === v.ill, reply = v.patient ? '' : any(right ? RIGHT : WRONG).replace('%', illOf(v.ill).say), next = now + (PAUSE[0] + Math.random() * (PAUSE[1] - PAUSE[0])) * 1000;
  await env.DB.batch([
    sql(env, 'UPDATE job_visits SET ended_at = ?, gave = ?, reply = ?, tip = ?, next_at = ?, shift = (SELECT s.id FROM shifts s WHERE s.char_id = job_visits.char_id AND s.place = job_visits.place ORDER BY s.at DESC LIMIT 1) WHERE id = ? AND ended_at IS NULL', now, g.id, reply, right ? TIP : 0, Math.round(next), v.id),
    // One line in the bank for all the tips of a shift. Each of them is still its own row in job_visits.
    sql(env, `INSERT INTO money (char_id, at, amount, kind, who, note, ref) SELECT char_id, MAX(ended_at), SUM(tip), 'tip', place, 'Tips, ' || COUNT(*) || CASE COUNT(*) WHEN 1 THEN ' patient' ELSE ' patients' END, 'tips:' || shift
      FROM job_visits WHERE tip > 0 AND shift = (SELECT shift FROM job_visits WHERE id = ? AND tip > 0) GROUP BY shift ON CONFLICT (ref) DO UPDATE SET at = excluded.at, amount = excluded.amount, note = excluded.note`, v.id)
  ]);
  return over(await sql(env, 'SELECT * FROM job_visits WHERE id = ?', v.id).first());
}
