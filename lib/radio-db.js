// Emergency calls and the police radio, the database part. The phone's Emergency screen is drawn here (lib/phone-db.js hands it over),
// and functions/api/mod/radio.js asks what every radio shows.
//   sos_calls      every call ever made, never deleted. A call for the hospital is kept too, but shows up nowhere yet
//   radio_orders   every new radio somebody paid for. given_at is empty until they have it
// A radio is a thing like any other (lib/things-db.js), with its number in data.num. Numbers go up by one and are never used twice,
// because things are never deleted. data.dead: a new one took its place, so nothing comes in on it anymore.
import { clean, hash, wordHit } from './phone.js';
import { RULES, dollars } from './jobs.js';
import { give } from './things-db.js';

const sql = (env, text, ...args) => env.DB.prepare(text).bind(...args);
const no = (error, status = 409, why) => ({ error, status, ...(why ? { why } : {}) });
export const CALLS = {
  open: 60 * 6e4,          // a call nobody took leaves the radios after this long
  taken: 10 * 6e4,         // and one somebody took after this long
  where: 60, text: 200,    // letters
  most: 6                  // calls from one account in an hour
};
// Still on the radios. Needs two values: now - CALLS.open and now - CALLS.taken.
const LIVE = 'over_at IS NULL AND at > ? AND (took_at IS NULL OR took_at > ?)';
const since = now => [now - CALLS.open, now - CALLS.taken];

/* ---------- the phone: calling ---------- */
const mineSql = (env, me, now) => sql(env, `SELECT id, dest, place, text FROM sos_calls WHERE char_id = ? AND ${LIVE} ORDER BY dest DESC`, me.id, ...since(now));
// One line for each call they have open: one to the police and one to the hospital at most. It never says that somebody took it, or how many could.
async function sos(env, me, q, now) {
  const { results } = await mineSql(env, me, now).all();
  return { screen: { screen: 'sos', title: 'Emergency', sub: '' }, rows: results.map(c => ({ t: 'O', row: c.id, value: c.dest, label: '', note: '' })) };
}
const SOS = { screen: 'sos' }, WHO = { police: 'the police', hospital: 'the hospital' };
async function call(env, me, b, now) {
  const dest = String(b.to || ''), place = clean(b.where, 1000), text = clean(b.text, 5000), long = (s, n) => Array.from(s).length > n;
  if (!Object.hasOwn(WHO, dest)) return no('Call the police or the hospital.', 400);
  if (me.hush) return no('Staff stopped you posting and texting. That goes for calls too.', 403);
  if (!place) return no('Say where you are.', 400);
  if (long(place, CALLS.where)) return no('That’s too long for a place. Keep it under ' + CALLS.where + ' letters.', 400);
  if (!text) return no('Say what’s going on.', 400);
  if (long(text, CALLS.text)) return no('That’s too long. Keep it under ' + CALLS.text + ' letters.', 400);
  const [had, words] = (await env.DB.batch([mineSql(env, me, now), env.DB.prepare('SELECT word FROM phone_words')])).map(r => r.results), open = had.find(c => c.dest === dest);
  // Sent again because the answer got lost.
  if (open && open.place === place && open.text === text) return { go: SOS };
  if (open) return no('You already have a call open with ' + WHO[dest] + '. Take it back first.');
  if (wordHit(words.map(w => w.word), place + ' ' + text)) return no('Staff don’t allow one of those words.');
  const named = [1, '1', true].includes(b.name) ? 1 : 0;
  const [, r] = await env.DB.batch([
    sql(env, `UPDATE sos_calls SET over_at = ?, over_how = 'time' WHERE char_id = ? AND over_at IS NULL AND NOT (${LIVE})`, now, me.id, ...since(now)),
    sql(env, `INSERT OR IGNORE INTO sos_calls (at, dest, char_id, steamid, who, named, place, text) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 WHERE (SELECT COUNT(*) FROM sos_calls WHERE steamid = ?4 AND at > ?1 - 3600000) < ${CALLS.most}`, now, dest, me.id, me.sid, me.name, named, place, text)
  ]);
  if (r.meta.changes || (await mineSql(env, me, now).all()).results.some(c => c.dest === dest)) return { go: SOS };
  return no('You’ve called a lot in the last hour. Give it a while.', 429);
}
async function back(env, me, b, now) {
  await sql(env, "UPDATE sos_calls SET over_at = ?, over_how = 'back' WHERE id = ? AND char_id = ? AND over_at IS NULL", now, Number(b.id) || 0, me.id).run();
  return { go: SOS };
}
export const SOS_SCREENS = { sos };
export const SOS_TAPS = { sos: call, sos_back: back, radio: order };

/* ---------- what the radios show ---------- */
// Only radios that work, on somebody who can hear them: not in a stash and not taken by staff.
const radiosSql = (env, sid) => sql(env, `SELECT c.steamid, CAST(json_extract(t.data, '$.num') AS INTEGER) AS num FROM things t JOIN characters c ON c.id = t.char_id AND c.status = 'approved'
  WHERE t.item = 'police_radio' AND t.gone_at IS NULL AND t.spot NOT IN ('stash', 'taken') AND json_extract(t.data, '$.num') > 0 AND json_extract(t.data, '$.dead') IS NULL${sid ? ' AND c.steamid = ?' : ''} ORDER BY num`, ...(sid ? [sid] : []));
export async function radios(env, now, v) {
  const [on, calls] = (await env.DB.batch([radiosSql(env), sql(env, `SELECT id, at, who, named, place, text, took_num FROM sos_calls WHERE dest = 'police' AND ${LIVE} ORDER BY at DESC, id DESC LIMIT 60`, ...since(now))])).map(r => r.results);
  const all = { radios: on, calls: calls.map(c => ({ id: c.id, where: c.place, text: c.text, who: c.named ? c.who : 'No name', at: Math.floor(c.at / 1000), took: c.took_num == null ? '' : c.took_num })) };
  const is = hash(JSON.stringify(all)) || 1;
  return String(v || '') === String(is) ? { same: true } : { v: is, ...all };
}
// num: which of their radios, if they have more than one on them. Without it, the lowest.
export async function take(env, sid, b, now) {
  const mine = (await radiosSql(env, sid).all()).results, num = b.num ? (mine.find(r => r.num === Number(b.num)) || {}).num : mine.length ? mine[0].num : null;
  if (!num) return no('You don’t have a police radio on you that works.', 409, 'no_radio');
  const id = Number(b.id) || 0;
  const [, now_] = await env.DB.batch([
    sql(env, `UPDATE sos_calls SET took_num = ?, took_at = ?, took_char = (SELECT id FROM characters WHERE steamid = ? AND status = 'approved' ORDER BY reviewed_at DESC LIMIT 1) WHERE id = ? AND dest = 'police' AND took_at IS NULL AND ${LIVE}`, num, now, sid, id, ...since(now)),
    sql(env, `SELECT took_num FROM sos_calls WHERE id = ? AND dest = 'police' AND ${LIVE}`, id, ...since(now))
  ]), c = now_.results[0];
  if (!c) return no('That call is over.', 409, 'gone');
  return c.took_num === num ? radios(env, now) : no('Radio ' + c.took_num + ' already took it.', 409, 'taken');
}
// The game itself reports something. Nobody made this call, so nobody can take it back.
export async function dispatch(env, b, now) {
  const place = clean(b.where, CALLS.where), text = clean(b.text, CALLS.text); if (!place || !text) return no('Send where and text.', 400);
  await sql(env, "INSERT INTO sos_calls (at, dest, who, named, place, text) VALUES (?, 'police', 'Dispatch', 1, ?, ?)", now, place, text).run();
  return radios(env, now);
}

/* ---------- getting one ---------- */
const REAL = "item = 'police_radio' AND json_extract(data, '$.test') IS NULL";
// Every radio the station ever gave them, newest first, and the new one they paid for.
const givenSql = (env, char) => [
  sql(env, `SELECT char_id, spot, gone_at, json_extract(data, '$.num') AS num, json_extract(data, '$.dead') AS dead FROM things WHERE first_char = ? AND ${REAL} ORDER BY num DESC`, char),
  sql(env, 'SELECT * FROM radio_orders WHERE char_id = ? AND given_at IS NULL', char)
];
const given = async (env, char) => { const [had, orders] = (await env.DB.batch(givenSql(env, char))).map(r => r.results); return { had, order: orders[0] || null }; };
// The next number is worked out while it's written, so two radios can never get the same one.
const NEXT = `(SELECT COALESCE(MAX(json_extract(data, '$.num')), 0) + 1 FROM things WHERE ${REAL})`;
// Somebody clocked in at the police station: their first radio, or the new one that has come in. Gives back a sentence, or nothing.
export async function atStation(env, me, now) {
  const due = g => !g.had.length || (g.order && g.order.ready_at <= now); if (!due(await given(env, me.id))) return '';
  let fresh = false;
  const r = await give(env, me.sid, { kind: 'radio', item: 'police_radio' }, now, 'police station', async row => {
    const g = await given(env, me.id); if (row.id !== me.id || !due(g)) return null; fresh = !!g.had.length;
    return id => [
      ...(g.order ? [sql(env, `UPDATE things SET data = json_set(COALESCE(data, '{}'), '$.dead', 1) WHERE first_char = ? AND id <> ? AND ${REAL}`, me.id, id), sql(env, 'UPDATE radio_orders SET given_at = ?, thing = ? WHERE id = ?', now, id, g.order.id)] : []),
      sql(env, `UPDATE things SET data = json_object('num', ${NEXT}), name = 'Police radio ' || ${NEXT} WHERE id = ?`, id)
    ];
  });
  if (r.id) return fresh ? 'Your new police radio is in your pockets. The old one doesn’t work anymore.' : 'Your police radio is in your pockets.';
  return r.why === 'full' ? 'You don’t have room for your police radio. Make some space, and you’ll get it the next time you clock in.' : '';
}
// The line about it on a police officer's "My job" page. value is the tap, or empty when there's nothing to tap.
export async function radioRow(env, me, now) {
  const { had, order } = await given(env, me.id), row = (text, value = '') => ({ t: 'G', id: 'radio', label: value ? 'New radio, ' + dollars(RULES.radio.price) : 'Police radio', value, shown: text }), days = RULES.radio.days + (RULES.radio.days === 1 ? ' day' : ' days');
  if (order) return row(order.ready_at <= now ? 'Your new radio is here. You get it the next time you clock in.' : 'Your new radio comes in ' + left(order.ready_at - now) + '. You get it when you clock in after that.');
  if (!had.length) return row('You get your radio when you clock in.');
  const mine = had.find(r => r.char_id === me.id && !r.gone_at && !r.dead);
  if (mine) return row('You have radio ' + mine.num + '.' + (mine.spot === 'stash' ? ' It’s in your stash, so you don’t hear it.' : ''));
  return row('Lost yours? A new one comes in ' + days + '. Your old one stops working when you get it.', 'radio');
}
const left = ms => { const h = Math.ceil(ms / 36e5), d = Math.ceil(h / 24); return h <= 1 ? 'an hour' : h < 24 ? h + ' hours' : d === 1 ? 'a day' : d + ' days'; };
async function order(env, me, b, now) {
  const [had, orders, job, sum] = (await env.DB.batch([...givenSql(env, me.id), sql(env, 'SELECT place FROM job_posts WHERE char_id = ?', me.id), sql(env, 'SELECT COALESCE(SUM(amount), 0) AS n FROM money WHERE char_id = ?', me.id)])).map(r => r.results), go = { screen: 'jobs', tab: 'mine' };
  if (!job[0] || job[0].place !== 'police_station') return no('Only police officers get a radio from the station.');
  if (orders[0]) return { go };
  if (!had.length) return no('You get your first radio when you clock in. It’s free.');
  if (had.some(r => r.char_id === me.id && !r.gone_at && !r.dead)) return no('You still have your radio.');
  if (sum[0].n < RULES.radio.price) return no('A new radio is ' + dollars(RULES.radio.price) + ', and you have ' + dollars(sum[0].n) + '.');
  // Asked again while it's written: one order at a time, and never without the money.
  const [r] = await env.DB.batch([
    sql(env, 'INSERT OR IGNORE INTO radio_orders (char_id, at, ready_at) SELECT ?1, ?2, ?3 WHERE (SELECT COALESCE(SUM(amount), 0) FROM money WHERE char_id = ?1) >= ?4', me.id, now, now + RULES.radio.days * 864e5, RULES.radio.price),
    sql(env, "INSERT OR IGNORE INTO money (char_id, at, amount, kind, who, note, ref) SELECT char_id, at, ?, 'radio', 'police_station', 'New radio', 'radio:' || id FROM radio_orders WHERE char_id = ? AND given_at IS NULL", -RULES.radio.price, me.id)
  ]);
  return r.meta.changes ? { notice: 'Your new radio comes in ' + RULES.radio.days + ' days.', go } : { go };
}
