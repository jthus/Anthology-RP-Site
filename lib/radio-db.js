// Emergency calls and the police radio, the database part. The phone's Emergency screen is drawn here (lib/phone-db.js hands it over),
// and functions/api/mod/radio.js asks what every radio shows.
//   sos_calls      every call ever made, never deleted. A call for the hospital is kept too, but shows up nowhere yet. crime: the game's own
//                  id for what it reported, and run: which start of the game server that was in, because those ids may come again after one.
//                  pos: where the caller stood, only for the map of whoever takes the call
//   radio_on       everybody who ever took a call or helped with one, and when they left it
//   radio_orders   every new radio somebody paid for. given_at is empty until they have it
// A radio is a thing like any other (lib/things-db.js), with its number in data.num. Numbers go up by one and are never used twice,
// because things are never deleted. data.dead: a new one took its place, so nothing comes in on it anymore.
import { clean, hash, wordHit } from './phone.js';
import { RULES, dollars } from './jobs.js';
import { give } from './things-db.js';

const sql = (env, text, ...args) => env.DB.prepare(text).bind(...args);
const no = (error, status = 409, why) => ({ error, status, ...(why ? { why } : {}) });
export const CALLS = {
  open: 30 * 6e4,          // a call is over after this long. Not one for a crime: the game says when that's over
  line: 6e4,               // how long the radios still show what became of a call
  where: 60, text: 200,    // letters
  most: 6                  // calls from one account in an hour
};
// Still going on.
const live = (now, t = '') => `(${t}over_at IS NULL AND (${t}crime IS NOT NULL OR ${t}at > ${now - CALLS.open}))`;
// "x|y" on the game's map, or nothing. A call is never refused for it.
const spot = v => /^-?\d{1,9}(\.\d{1,9})?\|-?\d{1,9}(\.\d{1,9})?$/.test(String(v || '')) ? String(v) : null;

/* ---------- the phone: calling ---------- */
const mineSql = (env, me, now) => sql(env, `SELECT id, dest, place, text FROM sos_calls WHERE char_id = ? AND ${live(now)} ORDER BY dest DESC`, me.id);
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
    sql(env, `UPDATE sos_calls SET over_at = ?, over_how = 'time' WHERE char_id = ? AND over_at IS NULL AND NOT ${live(now)}`, now, me.id),
    sql(env, `INSERT OR IGNORE INTO sos_calls (at, dest, char_id, steamid, who, named, place, text, pos) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9 WHERE (SELECT COUNT(*) FROM sos_calls WHERE steamid = ?4 AND at > ?1 - 3600000) < ${CALLS.most}`, now, dest, me.id, me.sid, me.name, named, place, text, spot(b.pos))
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
const radiosSql = (env, sid) => sql(env, `SELECT c.id, c.steamid, CAST(json_extract(t.data, '$.num') AS INTEGER) AS num FROM things t JOIN characters c ON c.id = t.char_id AND c.status = 'approved'
  WHERE t.item = 'police_radio' AND t.gone_at IS NULL AND t.spot NOT IN ('stash', 'taken') AND json_extract(t.data, '$.num') > 0 AND json_extract(t.data, '$.dead') IS NULL${sid ? ' AND c.steamid = ?' : ''} ORDER BY num`, ...(sid ? [sid] : []));
// What became of a call, as the radios say it. One that isn't in here leaves them at once.
const OVER = {
  stopped: () => 'The men were stopped.', away: () => 'They got away.', some: () => 'Some of them got away.', back: () => 'The caller took it back.',
  done: c => 'Radio ' + c.took_num + ' took care of it.', time: () => 'The call was open for half an hour and is over now.'
};
// When the game server last said it started. Without that, it's a game version from before crimes had ids: it would show a call that's over like
// any other, and it has no way to give one back.
const RUN = "(SELECT CAST(value AS INTEGER) FROM site_facts WHERE id = 'radio_run')";
export async function radios(env, now, v) {
  const show = `dest = 'police' AND (${live(now)} OR (${RUN} IS NOT NULL AND (over_at > ${now - CALLS.line} AND over_how IN ('stopped', 'away', 'some', 'back', 'done') OR over_at IS NULL AND crime IS NULL AND at > ${now - CALLS.open - CALLS.line})))`;
  const [on, calls, help] = (await env.DB.batch([radiosSql(env),
    sql(env, `SELECT id, at, who, named, place, text, took_num, crime, pos, over_how, ${live(now)} AS live, (char_id IS NOT NULL OR test = 1) AS player FROM sos_calls WHERE ${show} ORDER BY at DESC, id DESC LIMIT 60`),
    sql(env, `SELECT call, num FROM radio_on WHERE helps = 1 AND left_at IS NULL AND call IN (SELECT id FROM sos_calls WHERE ${show}) ORDER BY id`)])).map(r => r.results);
  const all = { radios: on.map(r => ({ steamid: r.steamid, num: r.num })), calls: calls.map(c => ({
    id: c.id, where: c.place, text: c.text, who: c.named ? c.who : 'No name', at: Math.floor(c.at / 1000), took: c.took_num == null ? '' : c.took_num,
    kind: c.player ? 'player' : 'crime', crime: c.crime || '', pos: c.pos || '', help: help.filter(h => h.call === c.id).map(h => h.num), over: c.live ? '' : OVER[c.over_how || 'time'](c)
  })) };
  const is = hash(JSON.stringify(all)) || 1;
  return String(v || '') === String(is) ? { same: true } : { v: is, ...all };
}

/* ---------- who goes ---------- */
const gone = () => no('That call is over.', 409, 'gone'), busy = () => no('You’re already on a call.', 409, 'busy');
const taken = num => ({ ...no('Radio ' + num + ' already took it.', 409, 'taken'), num: String(num) });
const callSql = (env, id, now) => sql(env, `SELECT *, ${live(now)} AS live, (char_id IS NOT NULL OR test = 1) AS player FROM sos_calls WHERE id = ? AND dest = 'police'`, id);
// Whether the character in ?char is on a call already, other than the one in ?id.
const onOne = (now, char, id) => `(EXISTS (SELECT 1 FROM sos_calls o WHERE o.took_char = ${char} AND o.id <> ${id} AND o.dest = 'police' AND ${live(now, 'o.')})
  OR EXISTS (SELECT 1 FROM radio_on h JOIN sos_calls o ON o.id = h.call WHERE h.char_id = ${char} AND h.helps = 1 AND h.left_at IS NULL AND o.id <> ${id} AND ${live(now, 'o.')}))`;
// Which radio of theirs: num, if they have more than one on them. Without it, the lowest.
async function theirs(env, sid, b) { const mine = (await radiosSql(env, sid).all()).results; return b.num ? mine.find(r => r.num === Number(b.num)) : mine[0]; }
const none = () => no('You don’t have a police radio on you that works.', 409, 'no_radio');

// The first one who says so has the call.
export async function take(env, sid, b, now) {
  const me = await theirs(env, sid, b), id = Number(b.id) || 0; if (!me) return none();
  const c = (await env.DB.batch([
    sql(env, `UPDATE sos_calls SET took_num = ?1, took_at = ?2, took_char = ?3 WHERE id = ?4 AND dest = 'police' AND took_at IS NULL AND ${live(now)} AND (${RUN} IS NULL OR NOT ${onOne(now, '?3', '?4')})`, me.num, now, me.id, id),
    sql(env, `INSERT OR IGNORE INTO radio_on (call, char_id, num, helps, at) SELECT id, took_char, took_num, 0, took_at FROM sos_calls WHERE id = ? AND took_char = ? AND ${live(now)}`, id, me.id),
    callSql(env, id, now)
  ]))[2].results[0];
  if (!c || !c.live) return gone();
  return c.took_char === me.id ? radios(env, now) : c.took_at ? taken(c.took_num) : busy();
}
// Goes along on a call somebody else took.
export async function help(env, sid, b, now) {
  const me = await theirs(env, sid, b), id = Number(b.id) || 0; if (!me) return none();
  const r = (await env.DB.batch([
    sql(env, `INSERT OR IGNORE INTO radio_on (call, char_id, num, helps, at) SELECT id, ?1, ?2, 1, ?3 FROM sos_calls WHERE id = ?4 AND dest = 'police' AND took_at IS NOT NULL AND took_char IS NOT ?1 AND ${live(now)} AND NOT ${onOne(now, '?1', '?4')}`, me.id, me.num, now, id),
    callSql(env, id, now), sql(env, 'SELECT 1 AS yes FROM radio_on WHERE call = ? AND char_id = ? AND helps = 1 AND left_at IS NULL', id, me.id)
  ])).map(x => x.results), c = r[1][0];
  if (!c || !c.live) return gone();
  return r[2].length ? radios(env, now) : c.took_at ? busy() : no('Nobody has taken that one yet.', 409, 'free');
}
// Somebody doesn't go after all. If they had the call, it's open again and nobody helps with it anymore. They don't need a radio for that.
const CHARS = 'SELECT id FROM characters WHERE steamid = ?2';
export async function giveBackCall(env, sid, b, now) {
  const id = Number(b.id) || 0, its = `id = ?1 AND dest = 'police' AND ${live(now)}`;
  await env.DB.batch([
    sql(env, `UPDATE radio_on SET left_at = ?3 WHERE call = ?1 AND left_at IS NULL AND EXISTS (SELECT 1 FROM sos_calls WHERE ${its} AND (took_char IN (${CHARS}) OR radio_on.char_id IN (${CHARS})))`, id, sid, now),
    sql(env, `UPDATE sos_calls SET took_num = NULL, took_at = NULL, took_char = NULL WHERE ${its} AND took_char IN (${CHARS})`, id, sid)
  ]);
  return radios(env, now);
}
// Whoever has a player's call says it's dealt with.
export async function doneCall(env, sid, b, now) {
  const id = Number(b.id) || 0, mine = 'took_char IN (' + CHARS + ')';
  const [, r] = await env.DB.batch([
    sql(env, `UPDATE sos_calls SET over_at = ?3, over_how = 'done' WHERE id = ?1 AND dest = 'police' AND ${live(now)} AND ${mine} AND (char_id IS NOT NULL OR test = 1)`, id, sid, now),
    sql(env, `SELECT *, ${live(now)} AS live, (char_id IS NOT NULL OR test = 1) AS player, ${mine} AS mine FROM sos_calls WHERE id = ?1 AND dest = 'police'`, id, sid)
  ]), c = r.results[0];
  if (c && c.mine && c.over_how === 'done') return radios(env, now);
  if (!c || !c.live) return gone();
  return c.mine ? no('That one is over when the crime is.', 409, 'crime') : no('That isn’t your call.', 409, 'not_yours');
}

/* ---------- what the game reports itself ---------- */
// The game server started: nothing from before goes on.
export async function radioStart(env, now) {
  await env.DB.batch([
    sql(env, "UPDATE sos_calls SET over_at = ?, over_how = 'start' WHERE over_at IS NULL", now),
    sql(env, "INSERT INTO site_facts (id, at, value) VALUES ('radio_run', ?1, ?2) ON CONFLICT (id) DO UPDATE SET at = excluded.at, value = excluded.value", now, String(now))
  ]);
  return radios(env, now);
}
const crimeOf = v => { const s = String(v ?? '').trim(); return s && s.length <= 64 && !/[\u0000-\u001f]/.test(s) ? s : null; };
const badCrime = () => no('crime is your own id for it, 64 letters at most.', 400);
// Nobody made this call, so nobody can take it back. The same crime twice is one call, also once it's over.
export async function dispatch(env, b, now) {
  const place = clean(b.where, CALLS.where), text = clean(b.text, CALLS.text); if (!place || !text) return no('Send where and text.', 400);
  const crime = b.crime == null || b.crime === '' ? null : crimeOf(b.crime); if (!crime && b.crime) return badCrime();
  const [, r] = await env.DB.batch([
    sql(env, `INSERT OR IGNORE INTO sos_calls (at, dest, who, named, place, text, crime, run, pos) SELECT ?, 'police', 'Dispatch', 1, ?, ?, ?, COALESCE(${RUN}, 0), ?`, now, place, text, crime, spot(b.pos)),
    crime ? sql(env, `SELECT id FROM sos_calls WHERE crime = ? AND run = COALESCE(${RUN}, 0)`, crime) : sql(env, 'SELECT MAX(id) AS id FROM sos_calls WHERE char_id IS NULL AND at = ?', now)
  ]);
  return { id: r.results[0].id, ...await radios(env, now) };
}
// A crime is over. how: "stopped", "away", "gone" (off the radios without a word), or "fight", and then the fight says how it went.
export async function crimeOver(env, b, now) {
  const crime = crimeOf(b.crime); if (!crime) return badCrime();
  let how = String(b.how || ''); if (!['stopped', 'away', 'gone', 'fight'].includes(how)) return no('how is "stopped", "away", "gone" or "fight".', 400);
  if (how === 'fight') {
    const f = await sql(env, 'SELECT status, state FROM battles WHERE id = ?', String(b.fight || '')).first(); if (f && f.status !== 'ended') return no('That fight isn’t over yet.', 409, 'running');
    how = f ? endOf(JSON.parse(f.state)) : 'away';
  }
  await sql(env, `UPDATE sos_calls SET over_at = ?, over_how = ? WHERE crime = ? AND run = COALESCE(${RUN}, 0) AND over_at IS NULL`, now, how, crime).run();
  return radios(env, now);
}
// Every one of them has to lie there. Whoever lost their nerve and ran got away. A fight that broke off is the same as all of them getting away.
function endOf(st) {
  const men = Object.values(st.actors || {}).filter(a => a.kind === 'enemy'), down = men.filter(a => a.down && !a.gone).length;
  return !['stopped', 'street'].includes((st.end || {}).result) || !down ? 'away' : down === men.length ? 'stopped' : 'some';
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
