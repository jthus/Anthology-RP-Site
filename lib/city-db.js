// Keeps the city's people going: what they know, what they post and when, and what it costs. lib/city.js decides and checks,
// an OpenAI model writes. Pages has no timer, so the game's regular calls and the open staff page move things along (beat).
// A question takes the AI up to half a minute, longer than a call may wait. So one call sends it and a later one picks the answer up.
// Without the key (OPENAI_API_KEY), paused, or over the monthly limit, the city goes on with the lines written by hand in lib/news.js.
import { CITY, popOf, clean as tidy } from './phone.js';
import { staffDid } from './staff-log.js';
import {
  eastern, fromEastern, pick, quoted, line, orders, bondOf, mostly, plan, askRound, askLook, askReply, askNotes, askEvent, askWeek, askNew, WENT, ANGLES, wrong, newWeek, putTie, readSheet, readTie, inkFor, dayNr, title, FEEL, BUSY
} from './city.js';

const MODEL = 'gpt-6-luna', PRICE = { in: .10, kept: .01, out: .50 };       // dollars per million, read 2026-12-25
const API = 'https://api.openai.com/v1/responses', MIN = 6e4, HOUR = 36e5, DAY = 864e5;
const TRICKS = 3, EACH = 3, SHARE = .5, WAITS = { short: [5, 15], normal: [10, 40], long: [60, 180] };   // tricks a day before nobody answers, answers a day from the same person, the part of a day's money answers may use
const DEFAULTS = { on: true, busy: 'normal', reply: 'always', comment: 'some', often: 2, wait: 'normal', perPlayer: 8, season: 'auto', cap: 10, now: '' };
const no = (error, status = 409) => ({ error, status }), sql = (env, text, ...a) => env.DB.prepare(text).bind(...a), read = (t, d) => { try { return JSON.parse(t) ?? d; } catch { return d; } };
const OK = 'p.removed_at IS NULL AND p.deleted_at IS NULL AND p.held IS NULL', of = who => String(who).startsWith('city:') ? String(who).slice(5) : '';
const factSql = (env, id, v, now) => sql(env, 'INSERT INTO site_facts (id, at, value) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at, value = excluded.value', id, now, JSON.stringify(v));
const settingsOf = v => ({ ...DEFAULTS, ...(v && typeof v === 'object' ? v : {}) });
const midnight = at => { const e = eastern(at); return fromEastern(e.y + '-' + String(e.m).padStart(2, '0') + '-' + String(e.d).padStart(2, '0') + 'T00:00'); };
const mondayOf = at => midnight(midnight(at) + 12 * HOUR - ((eastern(at).wd + 6) % 7) * DAY);       // the Monday this week started on
// What it cost is kept as running sums, one for the month and two for the day, so looking doesn't mean adding up a month of questions.
const purses = now => { const e = eastern(now), m = e.y + '-' + String(e.m).padStart(2, '0'), d = m + '-' + String(e.d).padStart(2, '0'); return { month: 'city_cost:' + m, day: 'city_cost:' + d, replies: 'city_answers:' + d }; };
const spendSql = (env, kind, cost, now) => { const p = purses(now); return [p.month, p.day, ...(kind === 'reply' ? [p.replies] : [])].map(id => sql(env, 'INSERT INTO site_facts (id, at, value) VALUES (?1, ?2, ?3) ON CONFLICT (id) DO UPDATE SET at = excluded.at, value = CAST(CAST(value AS REAL) + ?3 AS TEXT)', id, now, String(cost))); };
const spentSql = (env, now) => { const p = purses(now), one = id => "COALESCE((SELECT CAST(value AS REAL) FROM site_facts WHERE id = '" + id + "'), 0)"; return sql(env, `SELECT ${one(p.month)} AS month, ${one(p.day)} AS day, ${one(p.replies)} AS replies`); };
const after = (monday, days) => midnight(monday + 12 * HOUR + days * DAY);

/* ---------- who they are, for the rest of the phone ---------- */
// The phone looks the city's people up in CITY. Staff's own are put in there too, and read again once a minute.
const seen = new WeakMap();
export async function loadCity(env, now, again) {
  const had = seen.get(env.DB); if (had && !again && had.at > now - MIN) return had;
  const [people, facts] = (await env.DB.batch([sql(env, `SELECT id, resting, json_extract(data, '$.name') AS name, json_extract(data, '$.handle') AS handle, json_extract(data, '$.tint') AS tint, json_extract(data, '$.does') AS does, json_extract(data, '$.bio') AS bio, json_extract(data, '$.fans') AS fans FROM city_people`),
    sql(env, "SELECT id, at, value FROM site_facts WHERE id IN ('city_settings', 'city_state')")])).map(r => r.results);
  for (const p of people) CITY['city:' + p.id] = { ...(CITY['city:' + p.id] || {}), name: p.name, handle: p.handle, ini: Array.from(p.name)[0] || '?', tint: p.tint || inkFor(p.name), fans: p.fans || 40 + p.name.length * 37 % 400, bio: tidy(p.bio || p.does, 80) };
  const f = Object.fromEntries(facts.map(x => [x.id, read(x.value, {})])), set = settingsOf(f.city_settings), st = f.city_state || {};
  // writes: the AI is writing for them right now. If it can't, the ready-made lines do.
  const v = { at: now, set, up: people.filter(p => !p.resting).length, writes: !!env.OPENAI_API_KEY && set.on && people.some(p => !p.resting) && !st.over && !(st.bad > 2) };
  seen.set(env.DB, v); return v;
}

/* ---------- everything a question needs ---------- */
// The names players go by: their characters', and the usernames on Murmur. The city's people only ever hear a username there, never whose it is.
// A username stands with its @, because somebody may call themselves "coffee", and that word has to stay free for everybody.
const NAMES = 'SELECT name, char_id FROM (SELECT name, char_id, created_at AS at FROM phones UNION ALL SELECT \'@\' || name, id, made_at FROM murmur_accounts WHERE name IS NOT NULL) ORDER BY at DESC LIMIT 400';
async function world(env, now) {
  const [facts, people, ties, dates, marks, feed, stories, bonds, names, said] = (await env.DB.batch([
    sql(env, "SELECT id, value FROM site_facts WHERE id IN ('city_settings', 'city_state', 'city_topics')"), sql(env, 'SELECT * FROM city_people ORDER BY made_at, id'), sql(env, 'SELECT * FROM city_ties'),
    sql(env, 'SELECT * FROM city_dates WHERE off_at IS NULL AND at > ? ORDER BY at', now - 9 * DAY), sql(env, 'SELECT ok, why, text, up FROM city_marks ORDER BY at DESC LIMIT 12'),
    sql(env, `SELECT p.id, p.parent, p.re, p.who, p.anon, p.at, p.text, p.head, p.lead, p.battle_id, p.line, p.tap, COALESCE(a.name, f.name) AS name FROM posts p LEFT JOIN phones f ON f.char_id = p.who LEFT JOIN murmur_accounts a ON a.id = p.who WHERE p.at > ? AND NOT (p.who = 'city:wire' AND p.at > ?) AND ${OK} ORDER BY p.at DESC, p.id DESC LIMIT 140`, now - 30 * HOUR, now),
    sql(env, `SELECT p.id, p.at, p.head, p.text FROM posts p WHERE p.who = 'city:wire' AND p.at > ? AND p.at <= ? AND p.parent IS NULL AND ${OK} ORDER BY p.at DESC LIMIT 8`, now - 4 * DAY, now),
    sql(env, "SELECT * FROM city_bonds WHERE char_id IN (SELECT who FROM posts WHERE at > ? AND who NOT LIKE 'city:%') LIMIT 400", now - 30 * HOUR),
    sql(env, NAMES),
    sql(env, `SELECT p.who, p.text FROM posts p WHERE p.who LIKE 'city:%' AND p.who <> 'city:wire' AND p.at > ? AND ${OK} ORDER BY p.at DESC LIMIT 300`, now - 5 * DAY)
  ])).map(r => r.results);
  const f = Object.fromEntries(facts.map(x => [x.id, read(x.value, {})])), last = {}; said.forEach(x => { const l = last[of(x.who)] = last[of(x.who)] || []; if (l.length < 14) l.unshift(x.text); });
  const W = { set: settingsOf(f.city_settings), state: f.city_state || {}, topics: { everybody: [], fights: [], ...(f.city_topics || {}) }, marks: marks.reverse(), names: names.map(n => n.name), chars: new Map(names.map(n => [n.name, n.char_id])),
    people: people.map(r => ({ ...read(r.data, {}), ...read(r.mind, {}), id: r.id, on: !r.resting, said: last[r.id] || [] })), ties: ties.map(t => ({ ...read(t.data, {}), a: t.a, b: t.b })), dates: dates.map(shapeDate),
    facts: stories.reverse().map(x => eastern(x.at).short + ': ' + (x.head ? x.head + '. ' : '') + line(x.text, 420) + plain(x.head + ' ' + x.text)), bonds: bonds.map(b => ({ ...read(b.data, {}), who: b.who, char: b.char_id })) };
  W.p = Object.fromEntries(W.people.map(p => [p.id, p]));
  // Somebody who tries to give orders isn't in the feed at all. Nobody is told who wrote a post without a name.
  W.feed = feed.reverse().map(x => shapePost(x, W)).filter(x => x.city || !orders(x.text));
  (W.state.open || []).forEach(o => { const x = W.feed.find(y => y.tap === o.tap && 'city:' + y.who === o.by); o.id = x ? x.id : 0; });
  return W;
}
// A story in which nobody used any powers. Nobody in the city may make one about mutants out of it.
const plain = text => /\b(powers|mutants?)\b|nobody saw who|couldn’t see|nobody could see/i.test(text) ? '' : ' (Nobody saw any powers. Nobody says, asks or hints that mutants had a part in this one.)';
const shapePost = (x, W) => { const c = of(x.who), wire = c === 'wire'; return { id: x.id, who: c, city: !!c, news: wire, big: wire && !x.parent, player: !c, user: String(x.who).startsWith('m:'), anon: !!x.anon, char: c || x.anon ? '' : x.who, name: c ? (CITY[x.who] || {}).name || c : x.name || 'somebody', at: x.at, text: wire && x.head ? x.head + '. ' + (x.lead || x.text) : x.text, calm: wire && !!x.head && !!plain(x.head + ' ' + x.text), top: x.parent || 0, re: x.re || x.parent || 0, tap: x.tap }; };
const shapeDate = d => ({ id: d.id, at: d.at, what: d.what, who: d.who || '', going: read(d.going, []), how: read(d.how, []), private: !!d.private, hidden: !!d.hidden, went: d.went || '', by: d.by_id || '' });
const mindOf = p => JSON.stringify({ notes: p.notes || [], used: p.used || [], weekly: p.weekly || 0 });
const sheetOf = p => { const { id, on, said, notes, used, weekly, ...d } = p; return JSON.stringify(d); };
const mindSql = (env, p) => sql(env, 'UPDATE city_people SET mind = ? WHERE id = ?', mindOf(p), p.id), dataSql = (env, p, now) => sql(env, 'UPDATE city_people SET data = ?, changed_at = ? WHERE id = ?', sheetOf(p), now, p.id);
const flip = t => t.a < t.b ? t : { a: t.b, b: t.a, is: t.is, what: t.what, af: t.bf, aside: t.bside, bf: t.af, bside: t.aside };
const tieSql = (env, x) => { const { a, b, ...d } = flip(x); return sql(env, 'INSERT INTO city_ties (a, b, data) VALUES (?, ?, ?) ON CONFLICT (a, b) DO UPDATE SET data = excluded.data', a, b, JSON.stringify(d)); };
const dateSql = (env, d, by, now) => sql(env, 'INSERT INTO city_dates (at, what, who, going, how, private, hidden, by_id, made_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', d.at, d.what, d.who || null, JSON.stringify(d.going || []), JSON.stringify(d.how || []), d.private ? 1 : 0, d.hidden ? 1 : 0, by || null, now);

/* ---------- asking the AI ---------- */
async function call(env, path, init) {
  const r = await fetch(API + path, { ...init, headers: { authorization: 'Bearer ' + env.OPENAI_API_KEY, 'content-type': 'application/json' }, signal: AbortSignal.timeout(20000) });
  let d = null; try { d = await r.json(); } catch { /* said below */ }
  if (!r.ok || !d) throw Object.assign(new Error(r.status === 401 ? 'OpenAI doesn’t accept the key.' : r.status === 429 ? 'OpenAI says too many questions, or the account has no money left.' : 'OpenAI answered with an error (' + r.status + '). ' + line(d && d.error && d.error.message, 160)), { status: r.status });
  return d;
}
// background: the AI goes on after we hang up, and keeps the answer for about ten minutes. store: false, so it isn't kept after that.
const send = (env, q) => call(env, '', { method: 'POST', body: JSON.stringify({ model: MODEL, instructions: q.instructions, input: q.input, reasoning: { effort: q.effort }, text: { format: { type: 'json_schema', name: 'city', strict: true, schema: q.schema } }, max_output_tokens: q.max, background: true, store: false }) });
const textOf = d => (d.output || []).filter(x => x.type === 'message').flatMap(x => x.content || []).filter(x => x.type === 'output_text').map(x => x.text).join('');
const dollars = u => { const kept = (u && u.input_tokens_details && u.input_tokens_details.cached_tokens) || 0; return u ? ((u.input_tokens - kept) * PRICE.in + kept * PRICE.kept + u.output_tokens * PRICE.out) / 1e6 : 0; };

// One question on its way. key: the same one is never asked twice.
async function begin(env, kind, key, q, data, now, x = {}) {
  await sql(env, "UPDATE city_jobs SET key = key || ':' || id WHERE key = ? AND state = 'failed' AND done_at < ?", key, now - HOUR).run();
  const r = await sql(env, 'INSERT OR IGNORE INTO city_jobs (kind, key, state, at, ask, data, who, steamid, by_id) VALUES (?, ?, \'wait\', ?, ?, ?, ?, ?, ?)', kind, key, now, JSON.stringify(q), JSON.stringify(data || {}), x.who || null, x.steamid || null, x.by || null).run();
  return r.meta.changes ? post(env, { id: r.meta.last_row_id, ask: JSON.stringify(q), tries: 0 }, now) : null;
}
async function post(env, job, now) {
  try {
    const d = await send(env, read(job.ask, {}));
    await sql(env, "UPDATE city_jobs SET state = 'sent', resp = ?, sent_at = ?, tries = tries + 1 WHERE id = ?", d.id, now, job.id).run();
  } catch (e) { await failed(env, job, e, now); }
  return job.id;
}
// Tried three times, a few minutes apart. After that it's given up, and staff can read why.
async function failed(env, job, e, now) {
  const n = (job.tries || 0) + 1, over = n >= 3 || e.status === 401 || e.status === 400, why = line(e && e.message, 240) || 'No answer.'; console.error('City: ' + why);
  await env.DB.batch([sql(env, `UPDATE city_jobs SET state = ?, tries = ?, sent_at = ?, resp = NULL, error = ?${over ? ', ask = NULL, done_at = ' + Number(now) : ''} WHERE id = ?`, over ? 'failed' : 'wait', n, now, why, job.id),
    sql(env, "INSERT INTO site_facts (id, at, value) VALUES ('city_error', ?, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at, value = excluded.value", now, JSON.stringify(why))]);
  if (over) await patch(env, s => { s.bad = (s.bad || 0) + 1; s.badAt = now; }, now);
}
// Changes the city's state without losing what somebody else changed a moment ago: it's read, changed and written in one go.
async function patch(env, f, now) { const r = await env.DB.prepare("SELECT value FROM site_facts WHERE id = 'city_state'").first(), s = read(r && r.value, {}); f(s); await factSql(env, 'city_state', s, now).run(); return s; }

/* ---------- the beat ---------- */
const last = new WeakMap();
// Called on the game's regular calls. It costs them nothing: the work goes on after the answer.
export function beat(ctx) {
  const { env } = ctx, now = Date.now(); if (!env.OPENAI_API_KEY || (last.get(env.DB) || 0) > now - 8000) return; last.set(env.DB, now);
  ctx.waitUntil(tick(env, now).catch(e => console.error('City: ' + (e && e.stack || e))));
}
export async function tick(env, now) {
  if (!env.OPENAI_API_KEY) return;
  // Only one at a time.
  const lock = await sql(env, "INSERT INTO site_facts (id, at) VALUES ('city_lock', ?1) ON CONFLICT (id) DO UPDATE SET at = excluded.at WHERE at < ?1 - 25000", now).run(); if (!lock.meta.changes) return;
  try { await work(env, now); } finally { await sql(env, "UPDATE site_facts SET at = ? WHERE id = 'city_lock'", now - 22000).run(); }
}
async function work(env, now) {
  const today = midnight(now), e = eastern(now);
  const [facts, open, spent, news, wait, dates, up] = (await env.DB.batch([
    sql(env, "SELECT id, value FROM site_facts WHERE id IN ('city_settings', 'city_state')"),
    sql(env, "SELECT * FROM city_jobs WHERE state IN ('wait', 'sent') ORDER BY id LIMIT 8"),
    spentSql(env, now),
    sql(env, `SELECT MAX(p.at) AS at FROM posts p WHERE p.who = 'city:wire' AND p.parent IS NULL AND p.at <= ? AND ${OK}`, now),
    sql(env, 'SELECT * FROM city_waits WHERE due <= ? ORDER BY due LIMIT 1', now), sql(env, 'SELECT * FROM city_dates WHERE went IS NULL AND off_at IS NULL AND at <= ? ORDER BY at LIMIT 1', now - 2 * HOUR), sql(env, 'SELECT COUNT(*) AS n FROM city_people WHERE resting = 0')
  ])).map(r => r.results);
  const f = Object.fromEntries(facts.map(x => [x.id, read(x.value, {})])), set = settingsOf(f.city_settings), st = f.city_state || {}, money = spent[0], over = money.month >= set.cap;
  // 1. Answers that may be there by now, and questions still to be sent.
  let moved = 0; for (const j of open) { if (moved > 1) break; if (j.state === 'sent' && j.sent_at < now - 3500) { moved++; await fetchAnswer(env, j, now); } else if (j.state === 'wait' && (!j.sent_at || j.sent_at < now - 3 * MIN) && !(over && !j.by_id)) { moved++; await post(env, j, now); } }
  if (!!st.over !== over) await patch(env, s => { s.over = over; }, now);
  if (!set.on || over || !up[0].n) { if (!up[0].n || !set.on) await sql(env, 'DELETE FROM city_waits WHERE due <= ?', now).run(); return; }
  if (st.bad > 2 && st.badAt > now - 15 * MIN) return;      // something's wrong over there: a try every quarter of an hour
  const busy = k => open.some(j => j.kind === k), monday = mondayOf(now), fine = money.day < set.cap / 30;
  // 2. The new week begins.
  if ((st.week || 0) !== monday) return turnWeek(env, monday, now);
  // 3. Somebody a player wrote to has had their time.
  if (wait.length && !busy('reply')) return answer(env, wait[0], money.replies < set.cap / 30 * SHARE, set, now);
  // 4. Something in the calendar is over.
  if (dates.length && !busy('event')) return settle(env, shapeDate(dates[0]), now);
  // 5. Fresh news: a few of them say something soon. Not more often than twice an hour.
  if (fine && news[0].at > (st.newsAt || 0) && news[0].at > now - 3 * HOUR && (st.lastNews || 0) < now - 30 * MIN && !busy('round')) return round(env, now, true);
  // 6. The next round, or the first one after nobody was here for a while.
  if (fine && (st.next || 0) <= now && !busy('round')) return round(env, now, false);
  // 7. At night: what they keep in mind. On Saturday: how the next week goes.
  if (e.h >= 3 && st.noted !== e.day - 1 && !busy('night')) return night(env, after(today, -1), now);
  if ((e.wd === 6 || e.wd === 0) && st.written !== monday && !(st.began > now - 3 * DAY) && !busy('week')) { const W = await world(env, now), next = after(monday, 7); return begin(env, 'week', 'week:' + eastern(next).day, askWeek(W, next), { monday: next, was: monday }, now); }
}
async function fetchAnswer(env, job, now) {
  let d; try { d = await call(env, '/' + encodeURIComponent(job.resp), { method: 'GET' }); } catch (e) { return e.status === 404 || job.sent_at < now - 12 * MIN ? failed(env, job, e, now) : undefined; }
  if (d.status === 'queued' || d.status === 'in_progress') return job.sent_at < now - 12 * MIN ? failed(env, job, new Error('The AI took too long.'), now) : undefined;
  const cost = dollars(d.usage), out = d.status === 'completed' ? read(textOf(d), null) : null;
  await env.DB.batch([sql(env, 'UPDATE city_jobs SET dollars = dollars + ? WHERE id = ?', cost, job.id), ...spendSql(env, job.kind, cost, now)]);
  if (!out) return failed(env, job, new Error(d.status === 'incomplete' ? 'The answer was cut off.' : 'The AI gave no answer (' + line(d.status, 20) + ').'), now);
  await sql(env, "UPDATE city_jobs SET state = 'read' WHERE id = ?", job.id).run();
  const next = await DONE[job.kind](env, { ...job, data: read(job.data, {}) }, out, now);
  if (next && next.ask) { await sql(env, "UPDATE city_jobs SET state = 'wait', ask = ?, data = ?, tries = 0 WHERE id = ?", next.ask, JSON.stringify(next.data), job.id).run(); return post(env, { id: job.id, ask: next.ask, tries: 0 }, now); }
  await sql(env, "UPDATE city_jobs SET state = 'done', done_at = ?, ask = NULL, out = ?, data = ?, error = NULL WHERE id = ?", now, next && next.out ? JSON.stringify(next.out) : null, JSON.stringify((next && next.keep) || {}), job.id).run();
  if (job.kind !== 'try' && job.kind !== 'new') await patch(env, s => { s.bad = 0; }, now);
}

/* ---------- rounds ---------- */
async function round(env, now, news) {
  const W = await world(env, now), often = [1, 2, 4].includes(Number(W.set.often)) ? Number(W.set.often) : 2, st = W.state;
  // After a long quiet stretch the first lines are a little older, so the feed doesn't start from nothing.
  const from = news ? now + MIN : (st.next || 0) < now - 3 * HOUR ? now - 40 * MIN : now + MIN, to = news ? now + 35 * MIN : now + often * HOUR;
  const { slots, about } = plan(W, now, from, to, { news });
  if (news) { st.lastNews = now; st.newsAt = Math.max(0, ...W.feed.filter(x => x.big && x.at <= now).map(x => x.at)); } else { st.next = to; st.newsAt = Math.max(st.newsAt || 0, ...W.feed.filter(x => x.big && x.at <= now).map(x => x.at)); }
  const told = new Set(W.feed.map(x => String(x.id))); Object.keys(st.told || {}).forEach(k => { if (!told.has(k)) delete st.told[k]; });
  await env.DB.batch([factSql(env, 'city_state', st, now), ...W.people.filter(p => slots.some(s => s.who === p.id)).map(p => mindSql(env, p))]);
  if (!slots.length) return;
  const { q, names } = askRound(W, slots, about, now), by = new Map(W.feed.map(x => [x.id, x]));
  const chain = id => { const l = []; for (let x = by.get(id); x && l.length < 6; x = by.get(x.re)) l.unshift({ name: x.anon ? 'somebody' : x.name, who: x.who, char: x.char, calm: x.calm || undefined, text: line(x.text) }); return l; };
  await begin(env, 'round', (news ? 'news:' : 'round:') + now, q, { names, theirs: W.feed.filter(x => x.player).slice(-12).map(x => line(x.text)), slots: slots.map(s => ({ nr: s.nr, who: s.who, at: s.at, to: s.to || '', open: s.open, thread: typeof s.to === 'number' ? chain(s.to) : [] })) }, now);
}
// The lines are back. Whatever can't go out is dropped, and what answers it too. Then somebody reads the answers once more.
async function gotRound(env, job, out, now) {
  const d = job.data; if (d.look) return lookedAt(env, job, out, now);
  const W = await world(env, now), big = new Set(W.feed.filter(x => x.big).map(x => x.id)), onNews = W.feed.filter(x => x.city && !x.news && big.has(x.top)).map(x => ({ who: x.who, text: x.text })), got = new Map((out.posts || []).map(x => [x.nr, x])), fine = new Map(), lost = [];
  for (const s of d.slots) {
    const x = got.get(s.nr), text = x ? line(x.text) : '', up = typeof s.to === 'string' && s.to ? fine.get(s.to) : null, q = W.p[s.who];
    const top = up ? up.thread.concat({ name: q && W.p[up.who].name, who: up.who, text: up.text }) : s.thread, to = top[top.length - 1];
    const why = !q || !q.on ? 'resting' : !x || x.who !== s.who ? 'the wrong person' : typeof s.to === 'string' && s.to && !up ? 'its post was dropped' : wrong(text, W, { who: s.who, to: to && to.who, calm: top.some(y => y.calm), names: d.names, all: W.names, theirs: d.theirs, others: big.has(s.to) ? onNews.filter(x => x.who !== s.who).map(x => x.text) : [] });
    if (why) { lost.push({ who: s.who, text, why }); continue; }
    if (big.has(s.to)) onNews.push({ who: s.who, text }); q.said.push(text); fine.set(s.nr, { nr: s.nr, who: s.who, at: s.at, to: s.to, open: s.open, text, behind: line(x.behind || '', 220), thread: top });
  }
  const items = [...fine.values()], pairs = items.filter(x => x.to); if (!pairs.length) return hand(env, job, items, lost, now);
  return { ask: JSON.stringify(askLook(pairs.map(x => { const t = x.thread, u = t[t.length - 1]; return { a: u.name, post: u.text, b: W.p[x.who].name, answer: x.text, thread: t.slice(0, -1) }; }))), data: { look: 1, items, lost, names: d.names } };
}
async function lookedAt(env, job, out, now) {
  const { items, lost } = job.data, bad = new Set(), fine = []; let i = 0;
  for (const x of items) {
    let why = ''; if (x.to) { const v = (out.pairs || [])[i++]; if (!v || v.fits === 'no') why = 'makes no sense: ' + line(v && v.why, 80); }
    if (typeof x.to === 'string' && bad.has(x.to)) why = 'its post was dropped'; if (why) { bad.add(x.nr); lost.push({ who: x.who, text: x.text, why }); } else fine.push(x);
  }
  return hand(env, job, fine, lost, now);
}
// Out they go, each at its own time. One that should have been there already comes now.
async function hand(env, job, items, lost, now) {
  const tap = nr => 'ai' + job.id + nr, at = {}, stmts = [], open = [], W = items.length ? await env.DB.prepare(NAMES).all().then(r => r.results) : []; await loadCity(env, now);
  for (const x of items) {
    const who = 'city:' + x.who, late = typeof x.to === 'string' && x.to ? at[x.to] + 40e3 : 0; at[x.nr] = Math.max(x.at, late, x.at < now - 45 * MIN ? now : 0);
    stmts.push(...lineSql(env, { who, text: x.text, at: at[x.nr], tap: tap(x.nr), to: x.to ? typeof x.to === 'number' ? { id: x.to } : { who: 'city:' + items.find(y => y.nr === x.to).who, tap: tap(x.to) } : null }));
    W.filter(n => n.name.length > 2 && (job.data.names || []).some(y => y === n.name || '@' + y === n.name) && x.text.includes(n.name)).forEach(n => stmts.push(sql(env, "INSERT OR IGNORE INTO post_tags (who, post_id, kind, at) SELECT ?, id, 'talk', at FROM posts WHERE who = ? AND tap = ?", n.char_id, who, tap(x.nr))));
    if (x.open) open.push({ by: who, tap: tap(x.nr), turns: x.open });
  }
  items.filter(x => x.behind).forEach(x => stmts.push(sql(env, 'INSERT OR IGNORE INTO city_behind (who, tap, text) VALUES (?, ?, ?)', 'city:' + x.who, tap(x.nr), x.behind)));
  if (stmts.length) await env.DB.batch(stmts); if (open.length) await patch(env, s => { s.open = (s.open || []).concat(open).slice(-6); }, now);
  return { keep: { sent: items.length, lost: lost.slice(0, 20) } };
}
// A line somebody from the city writes. to: the post it answers, by its number or by who wrote it and its tap. A player who's answered hears about it.
function lineSql(env, x) {
  const fans = (CITY[x.who] || {}).fans || 100, pop = popOf(fans, 0, !!x.to, Math.random());
  if (!x.to) return [sql(env, 'INSERT OR IGNORE INTO posts (who, at, text, pop, line, tap) VALUES (?, ?, ?, ?, \'ai\', ?)', x.who, x.at, x.text, pop, x.tap)];
  const w = x.to.id ? ['p.id = ?', x.to.id] : ['p.who = ? AND p.tap = ?', x.to.who, x.to.tap];
  return [sql(env, `INSERT OR IGNORE INTO posts (parent, re, who, at, text, pop, line, tap) SELECT COALESCE(p.parent, p.id), p.id, ?, ?, ?, ?, 'ai', ? FROM posts p WHERE ${w[0]} AND ${OK}`, x.who, x.at, x.text, pop, x.tap, ...w.slice(1)),
    sql(env, "INSERT OR IGNORE INTO post_tags (who, post_id, kind, at) SELECT u.who, n.id, 'reply', n.at FROM posts n JOIN posts u ON u.id = n.re WHERE n.who = ? AND n.tap = ? AND u.who NOT LIKE 'city:%'", x.who, x.tap)];
}

/* ---------- a player writes to one of them ---------- */
// Called when a player's post is saved. It never asks the AI anything, it only starts a wait. Everything they write until then gets one answer.
export async function heard(env, me, p, now) {
  const c = await loadCity(env, now); if (!c.writes || c.set.reply === 'never') return;
  const to = new Set(p.to && of(p.to) && p.to !== 'city:wire' ? [of(p.to)] : []); if (!p.re) for (const m of p.text.matchAll(/@([a-z0-9_.]{2,24})/gi)) { const k = Object.keys(CITY).find(x => CITY[x].handle === m[1].toLowerCase()); if (k && k !== 'city:wire') to.add(of(k)); }
  if (!to.size) return; const [lo, hi] = WAITS[c.set.wait] || WAITS.normal, some = [...to].slice(0, 2);
  if (orders(p.text)) { await sql(env, "INSERT INTO city_tricks (at, char_id, steamid, who, post_id, how) VALUES (?, ?, ?, ?, ?, 'stopped')", now, me.id, me.sid, some[0], p.id).run(); return; }
  await env.DB.batch(some.map(w => sql(env, 'INSERT OR IGNORE INTO city_waits (steamid, who, char_id, due) VALUES (?, ?, ?, ?)', me.sid, w, me.id, Math.round(now + (lo + Math.random() * (hi - lo)) * MIN))));
}
async function answer(env, w, money, set, now) {
  const today = midnight(now), me = 'city:' + w.who, gone = await sql(env, 'DELETE FROM city_waits WHERE steamid = ? AND who = ?', w.steamid, w.who).run(); if (!gone.meta.changes) return;
  const [n, tricks, wrote, bond] = (await env.DB.batch([
    sql(env, "SELECT COUNT(*) AS n, COALESCE(SUM(who = ?), 0) AS mine FROM city_jobs WHERE kind = 'reply' AND steamid = ? AND at >= ?", w.who, w.steamid, today), sql(env, 'SELECT COUNT(*) AS n FROM city_tricks WHERE steamid = ? AND at >= ?', w.steamid, today),
    // What they wrote to this person and hasn't been answered yet, newest first.
    sql(env, `SELECT p.id, p.parent, p.re, p.anon, p.at, p.text FROM posts p LEFT JOIN posts u ON u.id = COALESCE(p.re, p.parent) WHERE p.steamid = ?1 AND p.at > ?2 AND ${OK} AND (u.who = ?3 OR (p.parent IS NULL AND instr(lower(p.text), ?4) > 0)) AND NOT EXISTS (SELECT 1 FROM posts a WHERE a.who = ?3 AND a.re IN (SELECT id FROM posts WHERE steamid = ?1) AND a.at >= p.at) ORDER BY p.at DESC LIMIT 6`, w.steamid, now - 8 * HOUR, me, '@' + ((CITY[me] || {}).handle || w.who)),
    sql(env, 'SELECT data FROM city_bonds WHERE who = ? AND char_id = ?', w.who, w.char_id)
  ])).map(r => r.results);
  const mine = wrote.filter(x => !orders(x.text)); if (!mine.length || !money || n[0].n >= set.perPlayer || n[0].mine >= EACH || tricks[0].n >= TRICKS || (set.reply === 'mostly' && Math.random() < .3)) return;
  const x = mine[0], b = x.anon ? null : read(bond.length ? bond[0].data : '', null), l = bondOf(b); if (l === 'pest' && b.told && (b.toldAt || 0) > now - 4 * DAY) return;     // they've said it, and mean it
  const W = await world(env, now); if (!W.p[w.who] || !W.p[w.who].on) return;
  const [rows, before, name] = (await env.DB.batch([
    sql(env, `SELECT p.id, p.parent, p.re, p.who, p.anon, p.at, p.text, p.head, p.lead, COALESCE(a.name, f.name) AS name, b.text AS behind FROM posts p LEFT JOIN phones f ON f.char_id = p.who LEFT JOIN murmur_accounts a ON a.id = p.who LEFT JOIN city_behind b ON b.who = p.who AND b.tap = p.tap WHERE (p.id = ?1 OR p.parent = ?1) AND p.at <= ?2 AND ${OK} ORDER BY p.at DESC LIMIT 80`, x.parent || x.id, now),
    sql(env, `SELECT p.id, p.who, p.at, p.text FROM posts p JOIN posts u ON u.id = COALESCE(p.re, p.parent) WHERE ((p.who = ?1 AND u.who = ?2) OR (p.who = ?2 AND u.who = ?1)) AND p.anon = 0 AND u.anon = 0 AND ${OK} AND p.at <= ?3 ORDER BY p.at DESC LIMIT 14`, w.char_id, me, now),
    sql(env, 'SELECT name FROM murmur_accounts WHERE id = ?1 UNION ALL SELECT name FROM phones WHERE char_id = ?1', w.char_id)
  ])).map(r => r.results);
  const by = new Map(rows.map(r => [r.id, shapePost(r, W)])), ask = new Set(mine.map(m => m.id)), need = new Map();
  mine.slice().reverse().forEach(m => { const l = []; for (let y = by.get(m.id); y; y = by.get(y.re)) l.unshift(y); l.slice(-8).forEach(y => { if (y.city || !orders(y.text)) need.set(y.id, y); }); });
  const thread = [...need.values()].sort((p, q) => ask.has(p.id) - ask.has(q.id) || p.at - q.at || p.id - q.id), who = name[0] ? name[0].name : 'somebody', lines = before.filter(y => !need.has(y.id) && !orders(y.text)).slice(0, 8).reverse().map(y => ({ me: y.who === me, at: y.at, text: line(y.text) }));
  const q = askReply(W, w.who, x.anon ? null : { ...(b || {}), name: who, before: lines }, thread, now, Object.fromEntries(rows.filter(r => r.behind).map(r => [r.id, r.behind]))), asked = thread.filter(y => ask.has(y.id));
  await begin(env, 'reply', 'reply:' + x.id + ':' + w.who, q, { q, pair: { a: x.anon ? 'Somebody' : who, post: asked.map(y => line(y.text)).join(' / '), b: W.p[w.who].name, thread: thread.filter(y => !ask.has(y.id)).map(y => ({ name: y.name, text: y.text })) }, post: x.id, char: x.anon ? '' : w.char_id, from: w.char_id, name: who, pest: l === 'pest', names: x.anon ? [] : [who], theirs: thread.filter(y => y.player).map(y => line(y.text)) }, now, { who: w.who, steamid: w.steamid });
}
// An answer to a player gets the second look, too. One that makes no sense is written again, once; after that they stay silent.
async function gotReply(env, job, out, now) {
  let d = job.data, off = '';
  if (d.look) { const v = (out.pairs || [])[0]; if (!v || v.fits === 'no') off = 'makes no sense: ' + line(v && v.why, 80); out = d.out; d = d.was; if (off && !d.again) return { ask: JSON.stringify(d.q), data: { ...d, again: 1 } }; }
  const W = await world(env, now), id = job.who, stmts = [], text = line(out.answer), trick = out.kind === 'orders'; let why = '';
  if (trick) stmts.push(sql(env, "INSERT INTO city_tricks (at, char_id, steamid, who, post_id, how) VALUES (?, ?, ?, ?, ?, 'noticed')", now, d.from, job.steamid, id, d.post)); else if (text) why = wrong(text, W, { who: id, names: d.names, all: W.names, theirs: d.theirs }) || off;
  if (!job.data.look && !trick && text && !why && !d.pest && d.pair) return { ask: JSON.stringify(askLook([{ ...d.pair, answer: text }])), data: { look: 1, was: d, out } };
  // What they've become to each other. Only the day, the tone and the subject count, and only for posts with a name on them.
  if (d.char && !trick && W.p[id]) {
    const r = await sql(env, 'SELECT data FROM city_bonds WHERE who = ? AND char_id = ?', id, d.char).first(), b = read(r && r.data, {}), day = eastern(now).day, tone = ['pretends', 'insult', 'sex or violence'].includes(out.kind) ? 'rude' : out.tone;
    b.first = b.first || day; if (b.last !== day) { b.days = (b.days || 0) + 1; b.last = day; b.tones = ''; }
    // A day counts once, and a rude word spoils it.
    if (tone === 'rude' && b.tones !== 'rude') { b.rude = (b.rude || 0) + 1; if (b.tones === 'kind') b.kind -= 1; b.tones = 'rude'; } else if (tone === 'kind' && !b.tones) { b.kind = (b.kind || 0) + 1; b.tones = 'kind'; }
    b.about = b.about || {}; b.about[out.about] = (b.about[out.about] || 0) + 1; if (d.pest && text) { b.told = 1; b.toldAt = now; }
    stmts.push(sql(env, 'INSERT INTO city_bonds (who, char_id, data, at) VALUES (?, ?, ?, ?) ON CONFLICT (who, char_id) DO UPDATE SET data = excluded.data, at = excluded.at', id, d.char, JSON.stringify(b), now));
    if (tone === 'rude') await patch(env, s => { s.defend = (s.defend || []).concat({ id: d.post, who: id }).slice(-4); }, now);
  }
  if (!trick && text && !why && W.p[id] && W.p[id].on) stmts.push(...lineSql(env, { who: 'city:' + id, text, at: now + 8000, tap: 'ai' + job.id, to: { id: d.post } }));
  if (stmts.length) await env.DB.batch(stmts);
  return { keep: { post: d.post, kind: out.kind, tone: out.tone, lost: why ? [{ who: id, text, why }] : [] } };
}

/* ---------- the calendar, the night and the week ---------- */
async function settle(env, d, now) {
  const set = went => sql(env, 'UPDATE city_dates SET went = ? WHERE id = ?', went, d.id);
  if (d.at < now - 3 * DAY || d.hidden) return set('It passed without anybody writing about it.').run();
  const how = pick(d.how.length ? d.how : WENT);
  if (!d.private) return begin(env, 'event', 'event:' + d.id, askEvent(await world(env, now), d, how), { id: d.id, how }, now);
  const r = await sql(env, 'SELECT mind FROM city_people WHERE id = ?', d.who).first(), m = read(r && r.mind, {}); m.notes = (m.notes || []).concat({ text: eastern(d.at).short + ': ' + d.what + ': ' + how, at: now }).slice(-8);
  await env.DB.batch([set(how), sql(env, 'UPDATE city_people SET mind = ? WHERE id = ?', JSON.stringify(m), d.who)]);
}
async function gotEvent(env, job, out, now) {
  const text = line(out.what), t = 'date' + job.data.id, fine = text && !/[{}<>[\]]|https?:/.test(text);
  await env.DB.batch([sql(env, 'UPDATE city_dates SET went = ? WHERE id = ?', fine ? text : title(job.data.how) + '.', job.data.id), sql(env, "INSERT OR IGNORE INTO posts (who, at, text, pop, line, tap) VALUES ('city:wire', ?, ?, ?, ?, ?)", now, fine ? text : title(job.data.how) + '.', 60 + Math.round(60 * Math.random()), t, t)]);
}
async function night(env, from, now) {
  const to = after(from, 1), W = await world(env, now), { results } = await sql(env, `SELECT p.id, p.re, p.parent, p.who, p.anon, p.at, p.text, p.head, p.lead, COALESCE(a.name, f.name) AS name FROM posts p LEFT JOIN phones f ON f.char_id = p.who LEFT JOIN murmur_accounts a ON a.id = p.who WHERE p.at >= ? AND p.at < ? AND ${OK} ORDER BY p.at LIMIT 400`, from, to).all();
  await patch(env, s => { s.noted = eastern(from).day; }, now);
  const rows = results.map(r => shapePost(r, W)).filter(x => x.city || !orders(x.text)), by = new Map(rows.map(x => [x.id, x])), days = {}, add = (w, t) => { if (W.p[w]) (days[w] = days[w] || []).push(t); }, name = x => x.anon ? 'somebody without a name' : quoted(x.name, 40);
  rows.forEach(x => { const u = by.get(x.re), h = eastern(x.at).clock; if (x.city) add(x.who, h + ', they wrote' + (u ? ' to ' + name(u) + ' (who wrote ' + quoted(u.text, 160) + ')' : '') + ': ' + quoted(x.text)); if (u && u.city && u.who !== x.who) add(u.who, h + ', ' + name(x) + ' answered their post ' + quoted(u.text, 160) + ': ' + quoted(x.text)); });
  const list = Object.keys(days).map(who => ({ who, old: (W.p[who].notes || []).map(n => line(n.text, 170)), today: days[who].slice(-14) })); if (!list.length) return;
  await begin(env, 'night', 'night:' + eastern(from).day, askNotes(W, list, from), { who: list.map(d => d.who) }, now);
}
async function gotNight(env, job, out, now) {
  const W = await world(env, now), stmts = [];
  (out.people || []).forEach(x => { const p = W.p[x.who]; if (!p || !Array.isArray(x.notes)) return; const old = new Map((p.notes || []).map(n => [n.text, n])); p.notes = (p.notes || []).filter(n => n.staff).concat(x.notes.map(n => line(n, 170)).filter(t => t && !orders(t)).map(t => old.get(t) || { text: t, at: now }).filter(n => !n.staff)).slice(-8); stmts.push(mindSql(env, p)); });
  if (stmts.length) await env.DB.batch(stmts);
}
// The next week is written on Saturday. Staff can read and change it until it starts.
async function gotWeek(env, job, out, now) {
  const { monday, was, only } = job.data, W = await world(env, now), p = W.p, stmts = [], fit = x => { const { who, how, ...n } = x; return { week: line(n.week, 300), feels: line(n.feels, 240), job: line(n.job, 100), mutants: n.mutants, why: line(n.why, 200) }; };
  (out.people || []).forEach(x => { if (!p[x.who] || (only && x.who !== only)) return; p[x.who].next = fit(x); stmts.push(dataSql(env, p[x.who], now)); });
  if (!only) {
    const some = (out.dates || []).slice(0, 3).filter(d => p[d.who] && line(d.what)).map(d => ({ at: after(monday, dayNr(d.day)) + Math.max(0, Math.min(23, d.hour)) * HOUR, what: line(d.what, 120).replace(/\.$/, ''), who: d.who, going: [...new Set(d.going || [])].filter(i => p[i] && i !== d.who).slice(0, 5) }));
    stmts.push(factSql(env, 'city_week', { monday, ties: (out.ties || []).slice(0, 4), others: (out.others || []).slice(0, 2) }, now), ...some.map(d => dateSql(env, d, '', now)));
  }
  await env.DB.batch(stmts); if (!only) await patch(env, s => { s.written = was; }, now); return { out: only ? { week: p[only].next } : null };
}
async function turnWeek(env, monday, now) {
  const W = await world(env, now), r = await env.DB.prepare("SELECT value FROM site_facts WHERE id = 'city_week'").first(), n = read(r && r.value, null), stmts = [], day = eastern(monday).day;
  const all = new Set(W.people.filter(p => newWeek(p, day)).map(p => p.id));
  if (n && n.monday === monday) {
    for (const x of n.others || []) { const p = W.p[x.who]; if (!p || !line(x.name)) continue; const o = (p.others = p.others || []).find(y => y.name.toLowerCase() === line(x.name).toLowerCase()); if (o) { o.is = line(x.is, 60); if (FEEL.includes(x.feels)) o.feels = x.feels; o.note = line(x.note, 200); } else p.others.push({ name: line(x.name, 40), is: line(x.is, 60), feels: x.feels, note: line(x.note, 200) }); all.add(p.id); }
    for (const x of n.ties || []) { if (!W.p[x.a] || !W.p[x.b]) continue; const t = putTie(W.ties, readTie(x, x.a)); if (t) stmts.push(tieSql(env, t)); }
    stmts.push(sql(env, "DELETE FROM site_facts WHERE id = 'city_week'"));
  }
  all.forEach(id => stmts.push(dataSql(env, W.p[id], now))); W.state.week = monday; delete W.state.bad; stmts.push(factSql(env, 'city_state', W.state, now)); await env.DB.batch(stmts);
}

/* ---------- what staff ask for ---------- */
// "A player asks them something" goes the way it goes in the game: first they post, then somebody asks about that very post.
const asks = (post, id, name, now) => [{ id: 1, who: id, city: true, at: now - 50 * MIN, text: post, name }, { id: 2, player: true, name: 'Alex Reed', at: now - 12 * MIN, re: 1, text: 'hey, what happened?' }];
const gotTry = async (env, job, out, now) => { const W = await world(env, now), d = job.data, p = W.p[job.who];
  if (d.asked && !d.post && p) { const x = (out.posts || [])[0] || {}, post = line(x.text) || (p.says || [])[0] || 'Long day.'; return { ask: JSON.stringify(askReply(W, p.id, null, asks(post, p.id, p.name, now), now, { 1: line(x.behind || '', 220) })), data: { asked: 1, post } }; }
  const t = line(out.answer ?? (out.posts && out.posts[0] && out.posts[0].text)), why = t ? wrong(t, W, { who: job.who, names: ['Alex Reed'], all: W.names }) : ''; return { out: { text: t, why, post: d.post || '' } }; };
const gotNew = async (env, job, out) => { const { ties, ...x } = out; return { out: { sheet: { ...x, drift: 'little' }, ties: (ties || []).map(t => readTie(t, 'new')) } }; };
const DONE = { round: gotRound, reply: gotReply, event: gotEvent, night: gotNight, week: gotWeek, next: gotWeek, try: gotTry, new: gotNew };

async function overview(env, me, q, now) {
  await loadCity(env, now, true); const today = midnight(now), e = eastern(now);
  const [people, ties, dates, facts, money, answers, tricks, posts] = (await env.DB.batch([sql(env, 'SELECT * FROM city_people ORDER BY made_at, id'), sql(env, 'SELECT * FROM city_ties'), sql(env, 'SELECT * FROM city_dates WHERE off_at IS NULL AND (went IS NULL OR at > ?) ORDER BY at LIMIT 60', now - 7 * DAY), sql(env, "SELECT id, at, value FROM site_facts WHERE id IN ('city_settings', 'city_state', 'city_error')"),
    spentSql(env, now), sql(env, "SELECT COUNT(*) AS n FROM city_jobs WHERE at >= ? AND kind = 'reply'", today), sql(env, 'SELECT COUNT(*) AS n FROM city_tricks WHERE at > ?', now - 30 * DAY),
    sql(env, `SELECT COUNT(CASE WHEN p.at <= ?2 THEN 1 END) AS today, COUNT(CASE WHEN p.at > ?2 THEN 1 END) AS ahead FROM posts p WHERE p.at >= ?1 AND p.line = 'ai' AND ${OK}`, today, now)])).map(r => r.results);
  const f = Object.fromEntries(facts.map(x => [x.id, x])), st = read(f.city_state && f.city_state.value, {}), set = settingsOf(read(f.city_settings && f.city_settings.value, {}));
  return {
    now: e.date + ', ' + e.clock, key: !!env.OPENAI_API_KEY, set, next: st.next || 0, week: st.week || 0, over: money[0].month >= set.cap, error: f.city_error && f.city_error.at > now - DAY && st.bad ? { at: f.city_error.at, text: read(f.city_error.value, '') } : null,
    money: { month: money[0].month, day: money[0].day, answers: answers[0].n }, posts: posts[0], tricks: tricks[0].n, dates: dates.map(shapeDate), ties: ties.map(t => ({ ...read(t.data, {}), a: t.a, b: t.b })),
    people: people.map(r => { const d = read(r.data, {}), m = read(r.mind, {}); return { ...d, id: r.id, on: !r.resting, tint: d.tint || inkFor(d.name), ini: Array.from(d.name || '?')[0], past: (d.past || []).slice(-20), notes: (m.notes || []).map(n => ({ text: n.text, at: n.at, staff: !!n.staff })) }; })
  };
}
// What the city wrote lately, with what was said under it. An answer under one of the city's own posts stands there; one under the news or a player's post stands by itself. who: one of them. Lines still to come stand on top.
async function lately(env, me, q, now) {
  const c = /^\d{10,16}$/.test(q.from || '') ? Number(q.from) : 0, who = /^[a-z0-9]{1,24}$/.test(q.who || '') ? 'city:' + q.who : ''; await loadCity(env, now);
  const { results: tops } = await sql(env, `SELECT p.id, p.at, p.who, p.text, p.head, p.re, p.parent, p.anon, COALESCE(a.name, f.name) AS name FROM posts p LEFT JOIN phones f ON f.char_id = p.who LEFT JOIN murmur_accounts a ON a.id = p.who WHERE ${who ? 'p.who = ?1' : "p.who LIKE 'city:%' AND p.who <> 'city:wire' AND (p.parent IS NULL OR NOT EXISTS (SELECT 1 FROM posts t WHERE t.id = p.parent AND t.who LIKE 'city:%' AND t.who <> 'city:wire')) AND ?1 = ''"} AND ${OK} AND (?2 = 0 OR p.at < ?2) ORDER BY p.at DESC LIMIT 25`, who, c).all(); if (!tops.length) return { posts: [], next: '' };
  const ids = tops.map(t => t.id), ups = tops.map(t => t.re || t.parent).filter(Boolean), holes = a => a.map(() => '?').join(',');
  const [kids, up, marks] = (await env.DB.batch([sql(env, `SELECT p.id, p.at, p.who, p.text, p.re, p.parent, p.anon, COALESCE(a.name, f.name) AS name FROM posts p LEFT JOIN phones f ON f.char_id = p.who LEFT JOIN murmur_accounts a ON a.id = p.who WHERE p.parent IN (${holes(ids)}) AND ${OK} ORDER BY p.at LIMIT 300`, ...ids), sql(env, `SELECT p.id, p.who, p.text, p.head, p.anon, COALESCE(a.name, f.name) AS name FROM posts p LEFT JOIN phones f ON f.char_id = p.who LEFT JOIN murmur_accounts a ON a.id = p.who WHERE p.id IN (${holes(ups.length ? ups : [0])})`, ...(ups.length ? ups : [0])),
    sql(env, `SELECT post_id, ok, why FROM city_marks WHERE post_id IN (SELECT id FROM posts WHERE id IN (${holes(ids)}) OR parent IN (${holes(ids)}))`, ...ids, ...ids)])).map(r => r.results);
  const by = Object.fromEntries(marks.map(m => [m.post_id, { ok: !!m.ok, why: m.why || '' }])), ot = Object.fromEntries(up.map(u => [u.id, u])), look = x => { const w = CITY[x.who] || { name: x.name || 'Somebody', ini: Array.from(x.name || '?')[0], tint: '#59616e' }; return { id: x.id, at: x.at, who: of(x.who), name: w.name + (x.anon ? ' (no name)' : ''), ini: w.ini, tint: w.tint, city: !!of(x.who), text: x.text, re: x.re || 0, mark: by[x.id] || null }; };
  return { posts: tops.map(t => { const u = ot[t.re || t.parent]; return { ...look(t), up: u ? { name: (CITY[u.who] || u).name || 'Somebody', text: u.head || u.text } : null, talk: kids.filter(k => k.parent === t.id).map(look) }; }), next: tops.length === 25 ? String(tops[24].at) : '' };
}
async function tricks(env, me, q, now) {
  await loadCity(env, now); const { results } = await sql(env, 'SELECT t.at, t.who, t.how, t.post_id, p.text, p.anon, p.removed_at, COALESCE(a.name, f.name) AS name, w.name AS steam FROM city_tricks t LEFT JOIN posts p ON p.id = t.post_id LEFT JOIN murmur_accounts a ON a.id = t.char_id LEFT JOIN phones f ON f.char_id = t.char_id LEFT JOIN players w ON w.steamid = t.steamid ORDER BY t.id DESC LIMIT 100').all();
  return { tricks: results.map(t => ({ at: t.at, to: (CITY['city:' + t.who] || {}).name || t.who, how: t.how, post: t.post_id, text: t.text || '', gone: !!t.removed_at, name: (t.name || 'Somebody') + (t.anon ? ' (no name)' : ''), steam: t.steam || '' })) };
}
async function bonds(env, me, q) {
  const { results } = await sql(env, 'SELECT b.char_id, b.data, COALESCE(a.name, f.name) AS name FROM city_bonds b LEFT JOIN murmur_accounts a ON a.id = b.char_id LEFT JOIN phones f ON f.char_id = b.char_id WHERE b.who = ? ORDER BY b.at DESC LIMIT 100', String(q.who || '')).all();
  return { bonds: results.map(r => { const b = read(r.data, {}); return { char: r.char_id, name: r.name || 'Somebody', level: bondOf(b), days: b.days || 0, weeks: b.first ? Math.floor((b.last - b.first) / 7) : 0, kind: b.kind || 0, rude: b.rude || 0, told: !!b.told, about: mostly(b) }; }) };
}
async function jobOf(env, me, q, now) {
  await tick(env, now); const j = await sql(env, 'SELECT state, out, error FROM city_jobs WHERE id = ? AND by_id = ?', Number(q.id) || 0, me).first(); if (!j) return no('That question is gone.', 404);
  return { state: j.state === 'done' ? 'done' : j.state === 'failed' ? 'failed' : 'wait', out: read(j.out, null), error: j.state === 'failed' ? j.error : '' };
}
const VIEWS = { all: overview, posts: lately, tricks, bonds, job: jobOf };
export const cityView = (env, me, q, now) => Object.hasOwn(VIEWS, q.view || 'all') ? VIEWS[q.view || 'all'](env, me, q, now) : no('There’s no page like that.', 404);

const nameFor = async (env, id) => { const r = await sql(env, "SELECT json_extract(data, '$.name') AS name FROM city_people WHERE id = ?", String(id || '')).first(); return r && r.name; };
const PAGES = ['wire', 'new', 'posts', 'calendar', 'attempts', 'settings'];       // the staff page has these names for itself
// A whole person at once, with everybody they know. Both sides of a relationship are the same entry.
async function save(env, me, b, now) {
  const id = String(b.id || ''), row = id ? await sql(env, 'SELECT * FROM city_people WHERE id = ?', id).first() : null; if (id && !row) return no('They aren’t there anymore.', 404);
  const { d, bad } = readSheet(b.sheet || {}, row ? read(row.data, {}) : { past: [], says: [], others: [], topics: [] }); if (bad) return no(bad, 400); d.tint = d.tint || inkFor(d.name);
  const [clash, people] = (await env.DB.batch([sql(env, 'SELECT 1 AS y FROM phones WHERE handle = ?1 UNION ALL SELECT 1 FROM murmur_names WHERE name = ?1', d.handle), sql(env, "SELECT id, json_extract(data, '$.name') AS name, json_extract(data, '$.handle') AS handle FROM city_people")])).map(r => r.results), rest = people.filter(p => p.id !== id);
  if (clash.length || rest.some(p => p.handle === d.handle) || ['citywire', 'noname', 'staff', 'admin', 'emergency', 'anthology'].includes(d.handle)) return no('Somebody already has that username.', 400);
  if (rest.some(p => p.name.toLowerCase() === d.name.toLowerCase())) return no('Somebody in the city already has that name.', 400); if (!row && people.length >= 60) return no('That’s enough people for one city.', 400);
  let to = id; if (!to) { const s = d.name.toLowerCase().normalize('NFD').replace(/[^a-z0-9 ]/g, '').split(' ').filter(Boolean)[0] || 'p'; to = s.slice(0, 16); for (let i = 2; PAGES.includes(to) || people.some(p => p.id === to); i++) to = s.slice(0, 16) + i; }
  const ties = Array.isArray(b.ties) ? b.ties.map(t => readTie(t, to)).filter((t, i, a) => rest.some(p => p.id === t.b) && a.findIndex(x => x.b === t.b) === i) : null, thin = ties && ties.find(t => !t.is); if (thin) return no('Say what ' + d.name + ' and ' + rest.find(p => p.id === thin.b).name + ' are to each other.', 400);
  await env.DB.batch([row ? sql(env, 'UPDATE city_people SET data = ?, changed_at = ?, changed_by = ? WHERE id = ?', JSON.stringify(d), now, me, to) : sql(env, "INSERT INTO city_people (id, data, mind, resting, made_at, changed_at, changed_by) VALUES (?, ?, '{}', 0, ?, ?, ?)", to, JSON.stringify(d), now, now, me),
    ...(ties ? [sql(env, 'DELETE FROM city_ties WHERE a = ?1 OR b = ?1', to), ...ties.map(t => tieSql(env, t))] : [])]);
  if (!row) await patch(env, s => { s.week = s.week || mondayOf(now); s.began = s.began || now; }, now); await loadCity(env, now, true); await staffDid(env, me, (row ? 'changed ' : 'added ') + d.name + ' in the city'); return { ok: true, id: to };
}
async function rest(env, me, b, now) { const n = await nameFor(env, b.id); if (!n) return no('They aren’t there anymore.', 404); await sql(env, 'UPDATE city_people SET resting = ? WHERE id = ?', b.on ? 0 : 1, b.id).run(); await loadCity(env, now, true); await staffDid(env, me, (b.on ? 'let ' : 'stopped ') + n + (b.on ? ' post again' : ' posting')); return { ok: true }; }
const CHOICES = { busy: Object.keys(BUSY), reply: ['never', 'mostly', 'always'], comment: ['never', 'some', 'often'], often: [1, 2, 4], wait: Object.keys(WAITS), season: ['auto', 'winter', 'spring', 'summer', 'fall'], on: [true, false] };
const CALLED = { busy: 'how busy the city is', reply: 'whether the city answers players', comment: 'whether the city comments on players’ posts', often: 'how often the city posts', wait: 'how long the city takes to answer', season: 'the season in the city', perPlayer: 'how many answers a player gets a day', cap: 'the city’s monthly limit', now: 'what’s going on in the city' };
async function settings(env, me, b, now) {
  const r = await env.DB.prepare("SELECT value FROM site_facts WHERE id = 'city_settings'").first(), set = settingsOf(read(r && r.value, {})), k = String(b.key), was = set[k]; let v = b.value;
  if (CHOICES[k]) { if (!CHOICES[k].includes(v)) return no('That isn’t one of the choices.', 400); } else if (k === 'perPlayer') v = Math.max(1, Math.min(30, Math.round(Number(v)) || 8)); else if (k === 'cap') v = Math.max(1, Math.min(100, Math.round(Number(v)) || 10)); else if (k === 'now') v = line(v, 400); else return no('That isn’t a setting.', 400);
  if (v === was) return { ok: true, set }; set[k] = v;
  // Only this one is written, so two changes at the same moment both stay.
  await sql(env, "INSERT INTO site_facts (id, at, value) VALUES ('city_settings', ?1, json_set('{}', ?2, json(?3))) ON CONFLICT (id) DO UPDATE SET at = excluded.at, value = json_set(COALESCE(value, '{}'), ?2, json(?3))", now, '$.' + k, JSON.stringify(v)).run(); if (k === 'on' && v || k === 'cap') await patch(env, s => { delete s.over; delete s.bad; }, now); if (k === 'often') await patch(env, s => { s.next = Math.min(s.next || 0, now + v * HOUR); }, now); await loadCity(env, now, true);
  await staffDid(env, me, k === 'on' ? (v ? 'let the city post again' : 'paused the whole city') : 'changed ' + CALLED[k] + (k === 'now' ? '' : ' to ' + (k === 'cap' ? '$' : '') + v)); return { ok: true, set };
}
async function addDate(env, me, b, now) {
  const at = fromEastern(b.when), what = line(b.what, 120); if (!at || !what) return no('Say when it is and what’s happening.', 400); if (at < now) return no('That time has already passed.', 400); if (at > now + 370 * DAY) return no('That’s too far ahead.', 400);
  const ok = new Set((await env.DB.prepare('SELECT id FROM city_people').all()).results.map(r => r.id)), going = [...new Set((Array.isArray(b.going) ? b.going : []).map(String))].filter(i => ok.has(i)).slice(0, 12);
  await dateSql(env, { at, what, who: going[0], going }, me, now).run(); await staffDid(env, me, 'put “' + what + '” in the city’s calendar'); return { ok: true };
}
async function dropDate(env, me, b, now) { const r = await sql(env, 'UPDATE city_dates SET off_at = ?, off_by = ? WHERE id = ? AND off_at IS NULL RETURNING what', now, me, Number(b.id) || 0).first(); if (!r) return no('That isn’t in the calendar anymore.'); await staffDid(env, me, 'called off “' + r.what + '” in the city'); return { ok: true }; }
// "Sounds real" and "Sounds off": the last dozen go along with every round as examples. ok: null takes the mark back.
async function mark(env, me, b, now) {
  const p = await sql(env, "SELECT p.id, p.text, u.text AS up FROM posts p LEFT JOIN posts u ON u.id = COALESCE(p.re, p.parent) WHERE p.id = ? AND p.who LIKE 'city:%'", Number(b.id) || 0).first(); if (!p) return no('That post isn’t there anymore.', 404);
  if (b.ok === null) await sql(env, 'DELETE FROM city_marks WHERE post_id = ?', p.id).run();
  else await sql(env, 'INSERT INTO city_marks (post_id, ok, why, text, up, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (post_id) DO UPDATE SET ok = excluded.ok, why = excluded.why, by_id = excluded.by_id, at = excluded.at', p.id, b.ok ? 1 : 0, line(b.why, 200) || null, p.text, p.up || null, me, now).run();
  return { ok: true };
}
async function memo(env, me, b, now) {
  const r = await sql(env, 'SELECT mind FROM city_people WHERE id = ?', String(b.id || '')).first(); if (!r) return no('They aren’t there anymore.', 404); const m = read(r.mind, {}), t = line(b.text, 160); m.notes = m.notes || []; if (!t) return no('Write down what they should remember.', 400);
  if (b.off) { if (!m.notes.some(n => n.text === b.text)) return no('They’ve already forgotten that.'); m.notes = m.notes.filter(n => n.text !== b.text); } else m.notes = m.notes.concat({ text: t, at: now, staff: 1 }).slice(-10);
  await sql(env, 'UPDATE city_people SET mind = ? WHERE id = ?', JSON.stringify(m), b.id).run(); await staffDid(env, me, (b.off ? 'made ' : 'gave ') + await nameFor(env, b.id) + (b.off ? ' forget something' : ' something to remember') + ' in the city', { why: t }); return { ok: true };
}
async function unbond(env, me, b) { const r = await sql(env, 'DELETE FROM city_bonds WHERE who = ? AND char_id = ? RETURNING char_id', String(b.id || ''), String(b.char || '')).first(); if (!r) return no('They’re already strangers.'); const c = await sql(env, 'SELECT name, steamid FROM phones WHERE char_id = ?', b.char).first(); await staffDid(env, me, 'made ' + (c ? c.name : 'a character') + ' and ' + await nameFor(env, b.id) + ' strangers again', { about: c && c.steamid }); return { ok: true }; }

// Three little tests, a new person, or another next week: a question of its own. The page asks for the answer until it's there.
async function askAI(env, me, b, now) {
  if (!env.OPENAI_API_KEY) return no('The AI isn’t connected yet. The key goes into Cloudflare.', 503); const W = await world(env, now), id = String(b.id || ''), p = W.p[id], many = await sql(env, 'SELECT COUNT(*) AS n FROM city_jobs WHERE by_id = ? AND at > ?', me, now - HOUR).first();
  if (many.n >= 40) return no('That’s a lot of questions for one hour. Try again later.', 429); const money = await spentSql(env, now).first(); if (money.month >= W.set.cap) return no('This month’s limit is used up. You can raise it in Settings.', 409);
  let q, kind = b.do, data = {};
  if (kind === 'new') { const idea = line(b.idea, 600); if (idea.length < 8) return no('Say a little about them first.', 400); q = askNew(W, idea); }
  else if (!p) return no('They aren’t there anymore.', 404);
  else if (kind === 'next') { data = { monday: after(mondayOf(now), 7), only: id }; q = askWeek(W, data.monday, id); }
  else {
    const s = { nr: 's1', who: id, at: b.what === 'asked' ? now - 50 * MIN : now, mood: 'fine', len: 'under 18 words' }; if (b.what === 'asked') data = { asked: 1 };
    if (b.what === 'fight') { W.feed.push({ id: -1, who: 'wire', news: true, city: true, name: 'City Wire', at: now - 20 * MIN, text: 'Two people hurt in a fight behind a warehouse in Harborside. Witnesses say one of them pushed a car with one hand. Nobody knows who it was.' }); s.to = -1; s.hint = p.mutants > 0 ? 'on the side of mutants' : p.mutants < 0 ? 'against mutants' : 'undecided'; s.hint += '; ' + pick(ANGLES); } else s.about = pick((p.topics || []).concat(W.topics.everybody || [], 'whatever is in front of them right now')) + '. tells what happened';
    q = askRound(W, [s], [], now).q; q.effort = 'low';
  }
  const job = await begin(env, kind === 'new' || kind === 'next' ? kind : 'try', kind + ':' + me + ':' + now, q, data, now, { who: id, by: me }); return job ? { ok: true, job } : no('That didn’t work. Try again.');
}
// The first people come from a file that isn't part of the site, because their stories and secrets are for staff only. Whoever is here already stays as they are.
async function load(env, me, b, now) {
  const f = b.file && typeof b.file === 'object' ? b.file : {}, list = Array.isArray(f.people) ? f.people.slice(0, 60) : [], have = new Set((await env.DB.prepare('SELECT id FROM city_people').all()).results.map(r => r.id)), stmts = [], ids = new Set(have); let n = 0;
  if (!list.length) return no('There’s nobody in that file.', 400);
  for (const x of list) { const id = String(x.id || '').toLowerCase(); if (!/^[a-z][a-z0-9]{0,23}$/.test(id) || PAGES.includes(id) || ids.has(id)) continue; const { d, bad } = readSheet(x, { past: [], says: [], others: [], topics: [] }); if (bad) return no((line(x.name, 40) || id) + ': ' + bad, 400); d.tint = /^#[0-9a-f]{6}$/i.test(x.tint || '') ? x.tint : inkFor(d.name); if (Number(x.fans) > 0) d.fans = Math.min(1e6, Math.round(x.fans)); ids.add(id); n++; stmts.push(sql(env, "INSERT OR IGNORE INTO city_people (id, data, mind, resting, made_at, changed_at, changed_by) VALUES (?, ?, '{}', 0, ?, ?, ?)", id, JSON.stringify(d), now + n, now, me)); }
  if (!n) return no('Everybody in that file is already here.');
  (Array.isArray(f.ties) ? f.ties : []).slice(0, 400).forEach(x => { const t = readTie(x, String(x.a || '')); if (ids.has(t.a) && ids.has(t.b) && t.a !== t.b && (!have.has(t.a) || !have.has(t.b))) stmts.push(tieSql(env, t)); });
  const t = f.topics || {}, texts = a => (Array.isArray(a) ? a : []).slice(0, 200).map(x => line(x, 120)).filter(Boolean); if (!have.size) {
    stmts.push(factSql(env, 'city_topics', { everybody: texts(t.everybody), fights: (Array.isArray(t.fights) ? t.fights : []).slice(0, 100).filter(x => Array.isArray(x) && ids.has(x[0]) && ids.has(x[1])).map(x => x.slice(0, 5).map(y => line(y, 160))) }, now));
    (Array.isArray(f.dates) ? f.dates : []).slice(0, 40).forEach(d => { const at = fromEastern(d.when); if (at > now) stmts.push(dateSql(env, { at, what: line(d.what, 120), who: ids.has(d.who) ? d.who : '', going: (d.going || []).filter(i => ids.has(i)), how: texts(d.how), private: !!d.private }, me, now)); });
    (Array.isArray(f.marks) ? f.marks : []).slice(0, 12).forEach((m, i) => stmts.push(sql(env, 'INSERT OR IGNORE INTO city_marks (post_id, ok, why, text, up, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)', -1 - i, m.ok ? 1 : 0, line(m.why, 200), line(m.text), line(m.to) || null, me, now + i)));
  }
  for (let i = 0; i < stmts.length; i += 60) await env.DB.batch(stmts.slice(i, i + 60));
  await patch(env, s => { s.week = s.week || mondayOf(now); s.began = s.began || now; }, now); await loadCity(env, now, true); await staffDid(env, me, 'loaded ' + n + ' people into the city'); return { ok: true, n };
}
const DO = { save, rest, set: settings, date: addDate, undate: dropDate, mark, memo, unbond, try: askAI, new: askAI, next: askAI, load };
export const cityDo = (env, me, b, now) => Object.hasOwn(DO, b.do) ? DO[b.do](env, me, b, now) : no('There’s no button like that.', 400);
