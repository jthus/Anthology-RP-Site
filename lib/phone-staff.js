// What staff see of everybody's phones, and what they can do about it: the staff desk's Phone tab (js/staff-phone.js),
// through functions/api/staff/phone.js. Nothing is hidden here the way it is on a player's phone: a post with no name
// carries its writer, and what was removed, deleted or never delivered can still be read.
// Everything goes by Steam account, because that's who a post is tied to: one player, whatever heroes they've had.
import { staffList } from './server.js';
import { CITY, isCity, clean, tintOf, initial, wordHit } from './phone.js';
import { loadCity } from './city-db.js';
import { CHATS as ALONE } from './known.js';
import { newest } from './phone-db.js';
import { giveName } from './murmur-db.js';
import { staffDid, staffWhy, nameOf } from './staff-log.js';

const THREADS = 12, CHATS = 30, TALK = 60, LIST = 40;       // how many come at once: posts, chats, texts in a chat, removed things
const REACH = 15000;                                        // a search by words reads this many of the newest, no more
const holes = a => a.map(() => '?').join(',');
const uniq = a => [...new Set(a.filter(Boolean))];
const sql = (env, text, ...args) => env.DB.prepare(text).bind(...args);
async function ask(env, list) {
  const real = list.filter(Boolean), got = real.length ? await env.DB.batch(real) : [];
  let i = 0; return list.map(s => s ? got[i++].results || [] : []);
}
const all = parts => { const p = parts.filter(Boolean); return { text: p.length ? p.map(x => x[0]).join(' AND ') : '1', args: p.flatMap(x => x.slice(1)) }; };
const no = (error, status = 409) => ({ error, status });
const SID = /^7656119\d{10}$/;
const cursor = x => { const m = /^(\d{10,16})\.(\d{1,12})(?:\.(post|text))?$/.exec(String(x || '')); return m ? { at: Number(m[1]), id: Number(m[2]), kind: m[3] || '' } : null; };
const before = (c, x) => c && [`${x}.at <= ? AND (${x}.at < ? OR ${x}.id < ?)`, c.at, c.at, c.id];

/* ---------- one post or text, as staff see it ---------- */
const HOT = (kind, x) => `EXISTS (SELECT 1 FROM phone_reports r WHERE r.kind = '${kind}' AND r.item = ${x}.id AND r.done_at IS NULL) AS hot`;
// Behind an account on Murmur is a character (a: the account), and staff see both.
const JOINS = x => `${x === 'p' ? 'LEFT JOIN murmur_accounts a ON a.id = p.who LEFT JOIN phones f ON f.char_id = COALESCE(a.char_id, p.who)' : `LEFT JOIN phones f ON f.char_id = ${x}.who`} LEFT JOIN players w ON w.steamid = ${x}.steamid LEFT JOIN players b ON b.steamid = ${x}.removed_by`;
const POST = `p.id, p.parent, COALESCE(a.char_id, p.who) AS who, p.steamid, p.anon, p.at, p.text, p.head, p.place, p.held, p.deleted_at, p.removed_at, p.removed_by, p.removed_why, f.name, COALESCE(a.name, f.handle) AS handle, a.id AS acc, w.name AS steam, b.name AS by_name, ${HOT('post', 'p')}`;
const TEXT = `t.id, t.chat_id, t.who, t.steamid, t.at, t.kind, t.text, t.lost, t.held, t.removed_at, t.removed_by, t.removed_why, f.name, f.handle, w.name AS steam, b.name AS by_name, ${HOT('text', 't')}`;
function look(r, kind, me) {
  const c = isCity(r.who) ? CITY[r.who] : Object.hasOwn(ALONE, r.who) ? ALONE[r.who] : null, name = c ? c.name : r.name || 'Unnamed';
  return {
    kind: kind === 'text' ? 'text' : r.parent ? 'reply' : 'post', id: r.id, root: r.parent || r.id, chat: r.chat_id || '', at: r.at, who: r.who, sid: r.steamid || '', city: !!c, ok: !!(c && c.ok),
    name, handle: c ? c.handle : r.handle || '', ini: c ? c.ini : initial(name), tint: tintOf(r.who), steam: c ? '' : r.steam || '',
    shown: r.acc ? { ini: initial(r.handle), tint: tintOf(r.acc) } : null,      // what players see of an account on Murmur, instead of the character
    anon: !!r.anon, text: kind === 'text' ? said(r) : r.text, head: r.head || '', place: r.place || '', held: r.held || '', hot: !!r.hot, lost: !!r.lost, deleted: !!r.deleted_at,
    gone: r.removed_at ? { at: r.removed_at, why: r.removed_why || '', by: r.removed_by === me ? 'You' : r.by_name || 'Staff', mine: r.removed_by === me } : null
  };
}
const said = t => t.kind === 'place' ? 'Sent a place: ' + t.text : t.kind === 'card' ? 'Sent a number: ' + t.text : t.kind === 'post' ? 'Sent a post: ' + t.text : t.text;

/* ---------- searching ---------- */
// Words, a hero, a Steam name or a Steam ID. Curly and straight apostrophes are the same.
async function find(env, q) {
  const typed = clean(q, 60).replace(/[‘’]/g, "'"), low = typed.toLowerCase(); if (low.length < 2) return null;
  const at = low.replace(/^@/, ''), [heroes, players] = await ask(env, [
    sql(env, `WITH hits AS (SELECT f.char_id, a.id FROM phones f LEFT JOIN murmur_accounts a ON a.char_id = f.char_id WHERE instr(replace(lower(f.name), '’', ''''), ?1) > 0 OR instr(f.handle, ?2) > 0 OR instr(a.name, ?2) > 0 LIMIT 25)
      SELECT char_id FROM hits UNION SELECT id FROM hits WHERE id IS NOT NULL`, low, at),
    sql(env, "SELECT steamid FROM players WHERE instr(replace(lower(name), '’', ''''), ?1) > 0 OR steamid = ?1 LIMIT 25", low)
  ]);
  const city = Object.keys(CITY).filter(k => (CITY[k].name.toLowerCase().replace(/’/g, "'") + ' ' + CITY[k].handle).includes(at));
  return { low, typed, who: heroes.map(r => r.char_id).concat(city), sids: players.map(r => r.steamid) };
}
const hit = (f, x, col) => f && [`(instr(replace(lower(${col}), '’', ''''), ?) > 0 OR instr(${col}, ?) > 0${f.who.length ? ` OR ${x}.who IN (${holes(f.who)})` : ''}${f.sids.length ? ` OR ${x}.steamid IN (${holes(f.sids)})` : ''})`, f.low, f.typed, ...f.who, ...f.sids];

// Whose things: a Steam account, or one of the city's own people.
const byWhom = (by, x) => !by ? null : isCity(by) ? [x + '.who = ?', by] : [x + '.steamid = ?', by];

/* ---------- has anything changed? ---------- */
// Asked every ten seconds by every open staff desk, so it reads a handful of rows and no more.
// p: posts, t: texts, r: open reports (n: how many things they're about), s: the last thing staff did.
const markSql = (env, now) => sql(env, `SELECT (SELECT MAX(at) FROM posts WHERE at <= ?) AS p, (SELECT MAX(id) FROM texts) AS t, (SELECT COUNT(*) || '.' || COALESCE(MAX(at), 0) FROM phone_reports WHERE done_at IS NULL) AS r,
  (SELECT COUNT(DISTINCT kind || item) FROM phone_reports WHERE done_at IS NULL) AS n, (SELECT at FROM site_facts WHERE id = 'phone_staff') AS s`, now);
const marked = rows => ({ p: rows[0].p || 0, t: rows[0].t || 0, r: rows[0].r, s: rows[0].s || 0, reports: rows[0].n });
const touch = (env, now) => sql(env, "INSERT INTO site_facts (id, at) VALUES ('phone_staff', ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at", now);

/* ---------- Murmur ---------- */
const SHOW = {
  people: () => ['p.steamid IS NOT NULL'], anon: () => ['p.anon = 1'], server: () => ['p.steamid IS NULL'],
  hot: () => ["p.id IN (SELECT item FROM phone_reports WHERE kind = 'post' AND done_at IS NULL)"]
};
// Posts with their replies, the ones somebody just wrote on first. A filter or a search brings up the whole post when any part of it matches.
async function feed(env, me, q, now) {
  const c = cursor(q.from), f = q.q ? await find(env, q.q) : null, show = Object.hasOwn(SHOW, q.show) ? SHOW[q.show]() : null, by = byWhom(q.by, 'p');
  const w = all([['p.at <= ?', now], before(c, 'p'), show, by, hit(f, 'p', "(p.text || ' ' || COALESCE(p.head, ''))"), f && ['p.at > ' + newest('posts', REACH)]]);
  const [found, mark, top] = await ask(env, [sql(env, `SELECT p.id, p.parent, p.at FROM posts p WHERE ${w.text} ORDER BY p.at DESC, p.id DESC LIMIT 151`, ...w.args), markSql(env, now), f && sql(env, 'SELECT MAX(id) AS id FROM posts')]);
  const roots = []; let last = null;
  for (const r of found.slice(0, 150)) { const id = r.parent || r.id; if (!roots.includes(id)) { if (roots.length === THREADS) break; roots.push(id); } last = r; }
  const more = last && found[found.length - 1] !== last;
  const [threads, side] = await Promise.all([threadsOf(env, me, roots, now, f || show || by ? 300 : 60), c ? null : sideOf(env, now, q.people !== '0')]);
  return { mark: marked(mark), threads, next: more ? last.at + '.' + last.id : '', side, reach: f && top[0].id > REACH ? REACH : 0 };
}
async function threadsOf(env, me, roots, now, most) {
  if (!roots.length) return [];
  const [tops, replies] = await ask(env, [
    sql(env, `SELECT ${POST} FROM posts p ${JOINS('p')} WHERE p.id IN (${holes(roots)})`, ...roots),
    sql(env, `SELECT ${POST}, p.n FROM (SELECT x.*, ROW_NUMBER() OVER (PARTITION BY x.parent ORDER BY x.at DESC, x.id DESC) AS rn, COUNT(*) OVER (PARTITION BY x.parent) AS n FROM posts x WHERE x.parent IN (${holes(roots)}) AND x.at <= ?) p
       ${JOINS('p')} WHERE p.rn <= ${most} ORDER BY p.at, p.id`, ...roots, now)
  ]);
  return roots.map(id => {
    const top = tops.find(t => t.id === id), re = replies.filter(r => r.parent === id);
    return top && { id, rows: [top, ...re].map(r => look(r, 'post', me)), earlier: re.length ? re[0].n - re.length : 0 };
  }).filter(Boolean);
}
// The list beside the feed: how many there are of each kind, and everybody with a phone (who rarely change, so a page that has them doesn't ask again).
async function sideOf(env, now, everybody) {
  const [n, people, hot] = await Promise.all([tally(env, now), !everybody ? null : sql(env,
    `SELECT f.char_id AS who, f.name, f.steamid AS sid, MAX(f.created_at) AS since, c.status, w.name AS steam, w.off_at, w.hush_at FROM phones f JOIN characters c ON c.id = f.char_id LEFT JOIN players w ON w.steamid = f.steamid GROUP BY f.steamid LIMIT 600`).all().then(r => r.results), writersReported(env)]);
  const reported = new Set(hot.map(r => r.sid));
  return {
    shows: { all: n.all, people: n.people, anon: n.anon, hot: hot.filter(r => r.kind === 'post').length, server: n.all - n.people },
    people: people && people.map(p => ({ who: p.who, sid: p.sid, name: p.name, ini: initial(p.name), tint: tintOf(p.who), steam: p.steam || '', hot: reported.has(p.sid), off: !!p.off_at, hush: !!p.hush_at, ended: p.status === 'dead' ? 'Dead' : p.status === 'retired' ? 'Retired' : '' }))
      .sort((a, b) => b.hot - a.hot || a.name.localeCompare(b.name))
  };
}
const writersReported = env => env.DB.prepare(`SELECT DISTINCT r.kind, r.item, COALESCE(p.steamid, t.steamid) AS sid, t.chat_id FROM phone_reports r
  LEFT JOIN posts p ON r.kind = 'post' AND p.id = r.item LEFT JOIN texts t ON r.kind = 'text' AND t.id = r.item WHERE r.done_at IS NULL LIMIT 1000`).all().then(r => r.results);
// Counting every post would read them all each time, so a full count is kept for a day and only what's newer is counted on top.
async function tally(env, now) {
  const kept = await env.DB.prepare("SELECT at, value FROM site_facts WHERE id = 'post_counts'").first(); let v = null;
  try { v = kept && kept.at > now - 864e5 ? JSON.parse(kept.value) : null; } catch { v = null; }
  const r = await sql(env, `SELECT COUNT(*) AS n, COUNT(steamid) AS people, COALESCE(SUM(anon), 0) AS anon, COALESCE((SELECT MAX(id) FROM posts), 0) AS upto, (SELECT COUNT(*) FROM posts WHERE at > ?1 AND removed_at IS NULL) AS ahead
     FROM posts WHERE id > ?2 AND removed_at IS NULL`, now, v ? v.upto : 0).first();
  if (!v) await sql(env, "INSERT INTO site_facts (id, at, value) VALUES ('post_counts', ?, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at, value = excluded.value", now, JSON.stringify({ upto: r.upto, n: r.n, people: r.people, anon: r.anon })).run();
  const b = v || { n: 0, people: 0, anon: 0 };
  return { all: b.n + r.n - r.ahead, people: b.people + r.people, anon: b.anon + r.anon };    // the city's replies still to come aren't there yet
}
// Posts removed or put back are taken off the kept count, or added to it.
async function recount(env, rows, sign) {
  const kept = await env.DB.prepare("SELECT value FROM site_facts WHERE id = 'post_counts'").first(); if (!kept) return; let v; try { v = JSON.parse(kept.value); } catch { return; }
  const old = rows.filter(r => r.id <= v.upto); if (!old.length) return;
  v.n += sign * old.length; v.people += sign * old.filter(r => r.steamid).length; v.anon += sign * old.filter(r => r.anon).length;
  await sql(env, "UPDATE site_facts SET value = ? WHERE id = 'post_counts'", JSON.stringify(v)).run();
}
async function thread(env, me, q, now) {
  const [t] = await threadsOf(env, me, [Number(q.id) || 0], now, 500);
  return t ? { thread: t } : no('That post isn’t there.', 404);
}

/* ---------- Texts ---------- */
async function chats(env, me, q, now) {
  const c = cursor(q.from), f = q.q ? await find(env, q.q) : null, by = SID.test(q.by) ? q.by : '';
  const w = all([
    c && ['c.last_at < ?', c.at], by && ['c.id IN (SELECT m.chat_id FROM chat_members m JOIN phones f ON f.char_id = m.who WHERE f.steamid = ?)', by],
    f && [`(instr(lower(COALESCE(c.name, '')), ?) > 0 OR c.id IN (SELECT chat_id FROM (SELECT t.chat_id FROM texts t WHERE t.id > (SELECT COALESCE(MAX(id), 0) FROM texts) - ${REACH} AND (instr(replace(lower(t.text), '’', ''''), ?) > 0 OR instr(t.text, ?) > 0) ORDER BY t.id DESC LIMIT 300))
      OR c.id IN (SELECT m.chat_id FROM chat_members m JOIN phones f ON f.char_id = m.who WHERE ${f.who.length ? 'm.who IN (' + holes(f.who) + ')' : '0'} OR ${f.sids.length ? 'f.steamid IN (' + holes(f.sids) + ')' : '0'}))`, f.low, f.low, f.typed, ...f.who, ...f.sids]
  ]);
  const [list, mark] = await ask(env, [sql(env, `SELECT c.id, c.last_at FROM chats c WHERE ${w.text} ORDER BY c.last_at DESC LIMIT ${CHATS + 1}`, ...w.args), markSql(env, now)]);
  const ids = list.slice(0, CHATS).map(r => r.id), [got, hits] = await Promise.all([chatsOf(env, ids), f && ids.length ? matches(env, ids, f) : []]);
  for (const h of hits) { const x = got.find(y => y.id === h.chat_id); if (x) { x.near = h.id; x.at = h.at; x.last = (x.group ? h.writer + ': ' : '') + said(h); } }
  return { mark: marked(mark), chats: got, next: list.length > CHATS ? list[CHATS - 1].last_at + '.0' : '', reach: f && mark[0].t > REACH ? REACH : 0 };
}
// A search by words says which text it found in each chat, the newest one, so opening the chat can go straight to it.
const matches = (env, ids, f) => sql(env, `SELECT t.id, t.chat_id, t.kind, t.text, t.at, f.name AS writer FROM texts t LEFT JOIN phones f ON f.char_id = t.who WHERE t.id IN (SELECT MAX(x.id) FROM texts x WHERE x.chat_id IN (${holes(ids)})
  AND x.id > (SELECT COALESCE(MAX(id), 0) FROM texts) - ${REACH} AND (instr(replace(lower(x.text), '’', ''''), ?) > 0 OR instr(x.text, ?) > 0) GROUP BY x.chat_id)`, ...ids, f.low, f.typed).all().then(r => r.results);
async function chatsOf(env, ids) {
  if (!ids.length) return [];
  const [heads, members, hot] = await Promise.all([
    sql(env, `SELECT c.id, c.name, c.last_at, t.who, t.kind, t.text, t.at, t.held, t.removed_at, f.name AS writer FROM chats c LEFT JOIN texts t ON t.id = (SELECT u.id FROM texts u WHERE u.chat_id = c.id ORDER BY u.at DESC, u.id DESC LIMIT 1)
       LEFT JOIN phones f ON f.char_id = t.who WHERE c.id IN (${holes(ids)})`, ...ids).all().then(r => r.results),
    sql(env, `SELECT m.chat_id, m.who, m.left_at, f.name, f.steamid AS sid, w.name AS steam FROM chat_members m LEFT JOIN phones f ON f.char_id = m.who LEFT JOIN players w ON w.steamid = f.steamid WHERE m.chat_id IN (${holes(ids)}) ORDER BY m.joined_at, m.who`, ...ids).all().then(r => r.results),
    writersReported(env)
  ]);
  const reported = new Set(hot.map(r => r.chat_id));
  return ids.map(id => {
    const h = heads.find(x => x.id === id); if (!h) return null;
    const who = members.filter(m => m.chat_id === id).map(m => ({ who: m.who, sid: m.sid || '', name: m.name || 'Unnamed', steam: m.steam || '', ini: initial(m.name), tint: tintOf(m.who), left: !!m.left_at })), group = id.startsWith('g:'), none = Object.keys(ALONE).find(k => id.split(':').includes(k));
    if (none) who.push({ who: none, sid: '', name: ALONE[none].name, steam: '', ini: initial(ALONE[none].name), tint: ALONE[none].tint, left: false });
    return { id, group, name: group ? h.name || who.slice(0, 3).map(p => p.name).join(', ') + (who.length > 3 ? ' and more' : '') : who.map(p => p.name).join(' and '), who, at: h.at || h.last_at, last: !h.text ? 'No texts yet' : h.held ? 'Covered by your word list' : (group ? h.writer + ': ' : '') + said(h), hot: reported.has(id) };
  }).filter(Boolean);
}
// One chat, oldest text first: the newest page of it, the page before `from`, or the part around one text (`near`).
async function chat(env, me, q, now) {
  const id = String(q.id || ''), c = cursor(q.from), at = q.near ? await sql(env, 'SELECT id, at FROM texts WHERE id = ? AND chat_id = ?', Number(q.near) || 0, id).first() : null;
  const page = (cond, args, dir, n) => sql(env, `SELECT ${TEXT} FROM texts t ${JOINS('t')} WHERE t.chat_id = ? AND ${cond} ORDER BY t.at ${dir}, t.id ${dir} LIMIT ${n}`, id, ...args);
  const old = before(c, 't') || ['1'], [head, rows, after, mark] = await Promise.all([
    c ? null : chatsOf(env, [id]), at ? page('(t.at < ? OR (t.at = ? AND t.id <= ?))', [at.at, at.at, at.id], 'DESC', 31).all() : page(old[0], old.slice(1), 'DESC', TALK + 1).all(),
    at ? page('(t.at > ? OR (t.at = ? AND t.id > ?))', [at.at, at.at, at.id], 'ASC', 16).all() : null, markSql(env, now).all()
  ]);
  if (head && !head.length) return no('That chat isn’t there.', 404);
  const n = at ? 30 : TALK, got = rows.results.slice(0, n), last = got[got.length - 1];
  return {
    mark: marked(mark.results), chat: head && head[0], lines: got.reverse().concat(after ? after.results.slice(0, 15) : []).map(r => look(r, 'text', me)), next: rows.results.length > n ? last.at + '.' + last.id : '', later: !!(after && after.results.length > 15)
  };
}

/* ---------- Reports ---------- */
const listOf = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
// Everything waiting, and what staff answered lately. Several reports about one post are one line.
async function reports(env, me, q, now) {
  const get = `SELECT r.kind, r.item, r.by_who, r.why, r.at, r.done_at, r.done_by, r.how, f.name, b.name AS staff FROM phone_reports r LEFT JOIN phones f ON f.char_id = r.by_who LEFT JOIN players b ON b.steamid = r.done_by`;
  const [open, done, mark, words] = await ask(env, [
    sql(env, get + ' WHERE r.done_at IS NULL ORDER BY r.at DESC LIMIT 400'), sql(env, get + ' WHERE r.done_at IS NOT NULL ORDER BY r.done_at DESC LIMIT 60'), markSql(env, now), sql(env, 'SELECT COUNT(*) AS n FROM phone_words')
  ]);
  const by = new Map();
  for (const r of open.concat(done)) { const k = r.kind + '-' + r.item; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  const some = [...by.values()].slice(0, 120), ids = kind => some.filter(g => g[0].kind === kind).map(g => g[0].item).slice(0, 90);
  const [ps, ts] = await ask(env, [ids('post').length && sql(env, `SELECT ${POST} FROM posts p ${JOINS('p')} WHERE p.id IN (${holes(ids('post'))})`, ...ids('post')), ids('text').length && sql(env, `SELECT ${TEXT} FROM texts t ${JOINS('t')} WHERE t.id IN (${holes(ids('text'))})`, ...ids('text'))]);
  return { mark: marked(mark), words: words[0].n, reports: some.map(g => {
    const x = (g[0].kind === 'post' ? ps : ts).find(i => i.id === g[0].item); if (!x) return null;
    const it = look(x, g[0].kind, me), wait = g.filter(r => !r.done_at), use = wait.length ? wait : g, people = use.filter(r => r.by_who !== 'list').map(r => r.name || 'Somebody'), list = use.some(r => r.by_who === 'list'), whys = uniq(use.filter(r => r.by_who !== 'list').map(r => r.why));
    const done = !wait.length && g[0];
    return {
      id: g[0].kind + '-' + g[0].item, kind: g[0].kind, item: g[0].item, what: it.kind, sid: it.sid, who: it.who, chat: it.chat, root: it.root, held: !!it.held, list: list && !people.length,
      by: people.length ? listOf(uniq(people).slice(0, 3)) + (people.length > 3 ? ' and ' + (people.length - 3) + ' more' : '') : 'Your word list', why: whys.length ? listOf(whys.slice(0, 2)) : list ? 'The word “' + (it.held || use[0].why || '') + '”' : 'No reason given',
      at: Math.max(...use.map(r => r.at)), state: !done ? '' : it.gone ? 'Removed' : done.how === 'removed' ? 'Put back' : done.how === 'through' ? 'Let through' : 'Left up', done_by: !done ? '' : done.done_by === me ? 'You' : done.staff || 'Staff'
    };
  }).filter(Boolean) };
}

/* ---------- Removed ---------- */
async function removed(env, me, q, now) {
  const c = cursor(q.from), f = q.q ? await find(env, q.q) : null;
  // Posts and texts are two lists, read side by side. At the same moment, texts come before posts.
  const past = (kind, x) => !c ? null : c.kind === kind ? [`(${x}.removed_at < ? OR (${x}.removed_at = ? AND ${x}.id < ?))`, c.at, c.at, c.id] : [`${x}.removed_at ${kind === 'post' ? '<=' : '<'} ?`, c.at];
  const w = (kind, x, col) => all([[x + '.removed_at IS NOT NULL'], past(kind, x), hit(f, x, col)]), a = w('post', 'p', "(p.text || ' ' || COALESCE(p.head, '') || ' ' || COALESCE(p.removed_why, ''))"), b = w('text', 't', "(t.text || ' ' || COALESCE(t.removed_why, ''))");
  const [ps, ts, mark] = await ask(env, [
    sql(env, `SELECT ${POST} FROM posts p ${JOINS('p')} WHERE ${a.text} ORDER BY p.removed_at DESC, p.id DESC LIMIT ${LIST + 1}`, ...a.args),
    sql(env, `SELECT ${TEXT} FROM texts t ${JOINS('t')} WHERE ${b.text} ORDER BY t.removed_at DESC, t.id DESC LIMIT ${LIST + 1}`, ...b.args), markSql(env, now)
  ]);
  const rows = ts.map(r => look(r, 'text', me)).concat(ps.map(r => look(r, 'post', me))).sort((x, y) => y.gone.at - x.gone.at || (x.kind === 'text' ? 0 : 1) - (y.kind === 'text' ? 0 : 1) || y.id - x.id), got = rows.slice(0, LIST), end = got[got.length - 1];
  const names = new Map((await chatsOf(env, uniq(got.map(r => r.chat)).slice(0, 60))).map(x => [x.id, (x.group ? 'Text in ' : 'Text between ') + x.name]));
  got.forEach(r => { r.where = names.get(r.chat) || ''; });
  return { mark: marked(mark), rows: got, next: rows.length > LIST ? end.gone.at + '.' + end.id + '.' + (end.kind === 'text' ? 'text' : 'post') : '' };
}

/* ---------- one person ---------- */
async function person(env, me, q) {
  const key = String(q.key || '');
  if (isCity(key)) {
    const c = CITY[key], r = await sql(env, 'SELECT COUNT(*) AS n, COUNT(removed_at) AS gone FROM posts WHERE who = ?', key).first();
    return { person: { key, city: true, name: c.name, ini: c.ini, tint: c.tint, posts: r.n, texts: 0, reported: 0, removed: r.gone, up: r.n - r.gone } };
  }
  if (!SID.test(key)) return no('That player isn’t there.', 404);
  const tied = (table, kind) => `(SELECT COUNT(*) FROM ${table} x WHERE x.steamid = ?1 AND EXISTS (SELECT 1 FROM phone_reports r WHERE r.kind = '${kind}' AND r.item = x.id AND r.by_who <> 'list'))`;
  const [w, phones, n, asked] = await ask(env, [
    sql(env, 'SELECT w.name, w.staff, w.hush_at, w.off_at, h.name AS hush_by, o.name AS off_by FROM players w LEFT JOIN players h ON h.steamid = w.hush_by LEFT JOIN players o ON o.steamid = w.off_by WHERE w.steamid = ?', key),
    sql(env, 'SELECT f.char_id, f.name, f.handle, f.number, COALESCE(a.bio, f.bio) AS bio, a.name AS user, c.status FROM phones f JOIN characters c ON c.id = f.char_id LEFT JOIN murmur_accounts a ON a.char_id = f.char_id WHERE f.steamid = ? ORDER BY f.created_at DESC LIMIT 12', key),
    sql(env, `SELECT (SELECT COUNT(*) FROM posts WHERE steamid = ?1) AS posts, (SELECT COUNT(*) FROM posts WHERE steamid = ?1 AND removed_at IS NOT NULL) AS pg, (SELECT COUNT(*) FROM texts WHERE steamid = ?1) AS texts, (SELECT COUNT(*) FROM texts WHERE steamid = ?1 AND removed_at IS NOT NULL) AS tg, ${tied('posts', 'post')} + ${tied('texts', 'text')} AS reported`, key),
    sql(env, "SELECT at FROM site_facts WHERE id = 'off_asked'")
  ]);
  if (!w.length && !phones.length) return no('That player isn’t there.', 404);
  const p = w[0] || {}, f = phones[0], k = n[0];
  return { person: {
    key, sid: key, city: false, who: f ? f.char_id : '', name: f ? f.name : p.name || 'No character yet', ini: initial(f ? f.name : p.name), tint: tintOf(f ? f.char_id : key), steam: p.name || '', handle: f ? f.user || f.handle : '', user: f && f.user || '', number: f ? f.number : '', bio: f ? f.bio || '' : '',
    ended: f && f.status === 'dead' ? 'Dead' : f && f.status === 'retired' ? 'Retired' : '', before: phones.slice(1).map(x => x.name), posts: k.posts, texts: k.texts, reported: k.reported, removed: k.pg + k.tg, up: k.posts + k.texts - k.pg - k.tg,
    hush: p.hush_at ? { at: p.hush_at, by: p.hush_by || '' } : null, off: p.off_at ? { at: p.off_at, by: p.off_by || '' } : null, asked: asked.length ? asked[0].at : 0, me: key === me, staff: !!p.staff || staffList(env).includes(key)
  } };
}

/* ---------- the word list ---------- */
const words = async env => ({ words: (await env.DB.prepare('SELECT word FROM phone_words ORDER BY word').all()).results.map(r => r.word) });

const VIEWS = { feed, thread, texts: chats, chat, reports, removed, person, words, mark: async (env, me, q, now) => ({ mark: marked((await markSql(env, now).all()).results) }) };
export const staffView = async (env, me, q, now) => Object.hasOwn(VIEWS, q.view) ? (await loadCity(env, now), VIEWS[q.view](env, me, q, now)) : no('There’s no page like that.', 404);

/* ---------- what staff can do ---------- */
const TABLE = { post: 'posts', text: 'texts' };
// For the owner's list of who did what: what a post or a text is called there. A post with no name stays one, so the line doesn't say whose it was.
async function thing(env, kind, id) {
  const r = await sql(env, `SELECT x.who, x.steamid, ${kind === 'post' ? 'x.anon, x.parent' : '0 AS anon, NULL AS parent'}, f.name FROM ${TABLE[kind]} x LEFT JOIN murmur_accounts a ON a.id = x.who LEFT JOIN phones f ON f.char_id = COALESCE(a.char_id, x.who) WHERE x.id = ?`, id).first() || {};
  const what = kind === 'text' ? 'text' : r.parent ? 'reply' : 'post';
  return r.anon ? { name: 'a no-name ' + what, more: { item: kind + ':' + id } } : { name: 'a ' + what + ' by ' + (isCity(r.who) ? CITY[r.who].name : r.name || 'somebody'), more: { item: kind + ':' + id, about: r.steamid } };
}
const did = async (env, me, before, b, after = '', more = {}) => { const x = await thing(env, b.kind, b.id); return staffDid(env, me, before + x.name + after, { ...x.more, ...more }); };
const doneSql = (env, me, kind, ids, how, now) => sql(env, `UPDATE phone_reports SET done_at = ?, done_by = ?, how = ? WHERE kind = ? AND item IN (${holes(ids)}) AND done_at IS NULL`, now, me, how, kind, ...ids);
// Take one thing down. Its writer and everyone else see that staff removed it, not what it said.
async function remove(env, me, b, now) {
  const [rows] = await ask(env, [
    sql(env, `UPDATE ${TABLE[b.kind]} SET removed_at = ?, removed_by = ?, removed_why = ? WHERE id = ? AND removed_at IS NULL RETURNING id, steamid${b.kind === 'post' ? ', anon' : ''}`, now, me, clean(b.why, 60) || null, b.id),
    doneSql(env, me, b.kind, [b.id], 'removed', now), touch(env, now)
  ]);
  if (!rows.length) return no('That’s already gone.');
  if (b.kind === 'post') await recount(env, rows, -1);
  await did(env, me, 'removed ', b, '', { why: clean(b.why, 60), at: now });
  return { ok: true };
}
// Put it back. `again`: staff are changing their mind, so a report that removing it closed is waiting once more, and a caught word still covers it.
// Without that, putting it back is the answer: the report is closed and anyone can read it.
async function restore(env, me, b, now) {
  const t = TABLE[b.kind], through = b.again ? '' : `, at = CASE WHEN held IS NULL THEN at ELSE ${Number(now)} END, held = NULL`;
  const [rows] = await ask(env, [
    sql(env, `UPDATE ${t} SET removed_at = NULL, removed_by = NULL, removed_why = NULL${through} WHERE id = ? AND removed_at IS NOT NULL RETURNING id, steamid, at${b.kind === 'post' ? ', anon' : ''}`, b.id),
    b.again ? sql(env, "UPDATE phone_reports SET done_at = NULL, done_by = NULL, how = NULL WHERE kind = ? AND item = ? AND how = 'removed'", b.kind, b.id) : sql(env, "UPDATE phone_reports SET done_at = ?, done_by = ?, how = 'left' WHERE kind = ? AND item = ?", now, me, b.kind, b.id), touch(env, now)
  ]);
  if (!rows.length) return no('That’s already back.');
  if (b.kind === 'post') { await recount(env, rows, 1); if (rows[0].at === now) await sql(env, 'UPDATE post_tags SET at = ? WHERE post_id = ?', now, b.id).run(); }
  await did(env, me, 'put back ', b);
  return { ok: true };
}
async function why(env, me, b, now) {
  const [rows] = await ask(env, [sql(env, `UPDATE ${TABLE[b.kind]} SET removed_why = ? WHERE id = ? AND removed_at IS NOT NULL RETURNING id, removed_at`, clean(b.why, 60) || null, b.id), touch(env, now)]);
  if (!rows.length) return no('That isn’t removed anymore.');
  // It's the reason for a removal a moment ago, so it goes with that line. Somebody else's removal gets one of its own.
  if (!await staffWhy(env, me, b.kind + ':' + b.id, rows[0].removed_at, b.why)) await did(env, me, (clean(b.why, 60) ? 'gave another' : 'took back the') + ' reason for removing ', b, '', { why: clean(b.why, 60) });
  return { ok: true };
}
// Staff looked and it's fine. Something the word list caught goes out now, as if it had just been sent.
async function leave(env, me, b, now) {
  const post = b.kind === 'post', [rows] = await ask(env, [
    sql(env, `UPDATE ${TABLE[b.kind]} SET held = NULL, at = ? WHERE id = ? AND held IS NOT NULL AND removed_at IS NULL RETURNING id${post ? '' : ', chat_id'}`, now, b.id)
  ]);
  const r = await env.DB.batch([doneSql(env, me, b.kind, [b.id], rows.length ? 'through' : 'left', now), touch(env, now),
    ...(rows.length ? [post ? sql(env, 'UPDATE post_tags SET at = ? WHERE post_id = ?', now, b.id) : sql(env, 'UPDATE chats SET last_at = MAX(last_at, ?) WHERE id = ?', now, rows[0].chat_id)] : [])]);
  if (rows.length || r[0].meta.changes) await did(env, me, rows.length ? 'let ' : 'left ', b, rows.length ? ' through' : ' up');
  return { ok: true, through: rows.length > 0 };
}
async function reopen(env, me, b, now) {
  const r = await env.DB.batch([sql(env, 'UPDATE phone_reports SET done_at = NULL, done_by = NULL, how = NULL WHERE kind = ? AND item = ? AND done_at IS NOT NULL', b.kind, b.id), touch(env, now)]);
  if (r[0].meta.changes) await did(env, me, 'opened the report on ', b, ' again');
  return { ok: true };
}

// Everything one account wrote, at once. `now` marks the lot, so the same lot can be put back.
const wipeSql = (env, me, sid, why, now) => ['posts', 'texts'].map(t => sql(env, `UPDATE ${t} SET removed_at = ?, removed_by = ?, removed_why = ? WHERE steamid = ? AND removed_at IS NULL`, now, me, why, sid)).concat(
  ['post', 'text'].map(k => sql(env, `UPDATE phone_reports SET done_at = ?1, done_by = ?2, how = 'removed' WHERE done_at IS NULL AND kind = '${k}' AND item IN (SELECT id FROM ${TABLE[k]} WHERE steamid = ?3 AND removed_at = ?1)`, now, me, sid)),
  env.DB.prepare("DELETE FROM site_facts WHERE id = 'post_counts'"), touch(env, now));
async function wipe(env, me, b, now) {
  const r = await env.DB.batch(wipeSql(env, me, b.sid, clean(b.why, 60) || null, now)), n = r[0].meta.changes + r[1].meta.changes;
  if (!n) return no('There’s nothing left to remove.');
  await staffDid(env, me, 'removed everything ' + await nameOf(env, b.sid) + ' wrote on the phone (' + n + ')', { why: clean(b.why, 60), about: b.sid });
  return { ok: true, n, stamp: now };
}
// Undo a wipe, or taking someone off, by the moment it was done.
async function undo(env, me, b, now) {
  const at = Number(b.stamp) || 0, r = await env.DB.batch([
    ...['post', 'text'].map(k => sql(env, `UPDATE phone_reports SET done_at = NULL, done_by = NULL, how = NULL WHERE done_at = ?1 AND kind = '${k}' AND item IN (SELECT id FROM ${TABLE[k]} WHERE steamid = ?2 AND removed_at = ?1)`, at, b.sid)),
    ...['posts', 'texts'].map(t => sql(env, `UPDATE ${t} SET removed_at = NULL, removed_by = NULL, removed_why = NULL WHERE steamid = ? AND removed_at = ? AND removed_by = ?`, b.sid, at, me)),
    sql(env, 'UPDATE players SET off_at = NULL, off_by = NULL WHERE steamid = ? AND off_at = ? AND off_by = ?', b.sid, at, me), env.DB.prepare("DELETE FROM site_facts WHERE id = 'post_counts'"), touch(env, now)
  ]);
  const back = r[2].meta.changes + r[3].meta.changes, on = r[4].meta.changes; if (!back && !on) return no('That can’t be undone from here anymore. The Removed list has everything.');
  const name = await nameOf(env, b.sid);
  await staffDid(env, me, on ? 'let ' + name + ' back on the server' + (back ? ' and put back what they wrote' : '') : 'put back everything ' + name + ' wrote on the phone (' + back + ')', { about: b.sid });
  return { ok: true };
}
const flagSql = (env, me, sid, k, on, now) => sql(env, `INSERT INTO players (steamid, created_at, last_seen, ${k}_at, ${k}_by) VALUES (?1, ?2, NULL, ?3, ?4) ON CONFLICT (steamid) DO UPDATE SET ${k}_at = ?3, ${k}_by = ?4`, sid, now, on ? now : null, on ? me : null);
// Was it like that already? Then the button changed nothing, and there's no line for it.
const flagged = async (env, sid, k) => !!((await sql(env, `SELECT ${k}_at AS at FROM players WHERE steamid = ?`, sid).first() || {}).at);
async function hush(env, me, b, now) {
  const was = await flagged(env, b.sid, 'hush');
  await env.DB.batch([flagSql(env, me, b.sid, 'hush', b.on, now), touch(env, now)]);
  if (was !== b.on) await staffDid(env, me, (b.on ? 'stopped ' : 'let ') + await nameOf(env, b.sid) + (b.on ? ' posting and texting' : ' post and text again'), { about: b.sid });
  return { ok: true };
}
// Off the server: the game asks for the list (functions/api/mod/off.js), the phone stops working, and what they wrote comes down.
async function off(env, me, b, now) {
  if (b.on && b.sid === me) return no('That’s you.');
  if (b.on && (staffList(env).includes(b.sid) || (await sql(env, 'SELECT staff FROM players WHERE steamid = ?', b.sid).first() || {}).staff)) return no('They’re staff, so they can’t be taken off from here.');
  const was = await flagged(env, b.sid, 'off');
  const r = await env.DB.batch([flagSql(env, me, b.sid, 'off', b.on, now)].concat(b.on ? wipeSql(env, me, b.sid, 'Taken off the server', now) : touch(env, now)));
  if (was !== b.on) await staffDid(env, me, (b.on ? 'took ' : 'let ') + await nameOf(env, b.sid) + (b.on ? ' off the server' : ' back on the server'), { why: b.why, about: b.sid });
  return { ok: true, stamp: now, n: b.on ? r[1].meta.changes + r[2].meta.changes : 0 };
}
// The line about themselves on someone's profile, and a group's name: both are words everyone else sees.
async function bio(env, me, b, now) {
  const r = await env.DB.batch([sql(env, "UPDATE phones SET bio = NULL WHERE steamid = ? AND COALESCE(bio, '') <> ''", b.sid), sql(env, "UPDATE murmur_accounts SET bio = NULL WHERE steamid = ? AND COALESCE(bio, '') <> ''", b.sid), touch(env, now)]);
  if (r[0].meta.changes + r[1].meta.changes) await staffDid(env, me, 'cleared the line on ' + await nameOf(env, b.sid) + '’s profile', { about: b.sid });
  return { ok: true };
}
// Another username on Murmur, for one that shouldn't be there.
async function username(env, me, b, now) {
  const r = await giveName(env, b.sid, b.name, now); if (r.error) return r;
  await touch(env, now).run(); await staffDid(env, me, 'gave ' + await nameOf(env, b.sid) + ' another username on Murmur: ' + r.name + ' instead of ' + r.was, { about: b.sid });
  return { ok: true, name: r.name };
}
async function title(env, me, b, now) {
  const id = String(b.chat || ''), was = await sql(env, "SELECT name FROM chats WHERE id = ? AND id LIKE 'g:%'", id).first(); if (!was) return no('That chat isn’t there.', 404);
  await env.DB.batch([sql(env, 'UPDATE chats SET name = NULL WHERE id = ?', id), touch(env, now)]);
  if (was.name) await staffDid(env, me, 'took the name “' + was.name + '” off a group chat', { item: 'chat:' + id });
  return { ok: true };
}
async function word(env, me, b, now) {
  const w = clean(b.word, 40).toLowerCase();
  if (!b.on) {
    if ((await sql(env, 'DELETE FROM phone_words WHERE word = ?', w).run()).meta.changes) await staffDid(env, me, 'took “' + w + '” off the word list', { item: 'words' });
    return words(env);
  }
  if (w.replace(/[^\p{L}\p{N}]/gu, '').length < 2 || !wordHit([w], w.replace(/\*+$/, ''))) return no('That’s too short to catch anything.', 400);
  if ((await env.DB.prepare('SELECT COUNT(*) AS n FROM phone_words').first()).n >= 500) return no('The list is full. Take a few off first.');
  if ((await sql(env, 'INSERT OR IGNORE INTO phone_words (word, by_id, at) VALUES (?, ?, ?)', w, me, now).run()).meta.changes) await staffDid(env, me, 'put “' + w + '” on the word list', { item: 'words' });
  return words(env);
}

const ONE = { remove, restore, why, leave, reopen }, ACCOUNT = { wipe, undo, hush, off, bio, username }, REST = { title, word };
export async function staffDo(env, me, b, now) {
  const on = !(b.on === false || b.on === 0);
  if (Object.hasOwn(ONE, b.do)) {
    const id = Number(b.id) || 0; if (!Object.hasOwn(TABLE, b.kind) || !id) return no('Which one?', 400);
    return ONE[b.do](env, me, { ...b, id }, now);
  }
  if (Object.hasOwn(ACCOUNT, b.do)) { if (!SID.test(String(b.sid || ''))) return no('Which player?', 400); return ACCOUNT[b.do](env, me, { ...b, on }, now); }
  if (Object.hasOwn(REST, b.do)) return REST[b.do](env, me, { ...b, on }, now);
  return no('There’s no button like that.', 400);
}
