// The phone's database part: who is holding it, what each screen shows, and what each tap does. A screen is
// {screen, tabs, rows}; lib/phone.js writes it out for the game. Only the game server gets in, with the mod key
// (functions/api/mod/phone), and staff through functions/api/staff/phone.js. Players can't open any of it on the website.
import { die, newId, charName } from './server.js';
import {
  CITY, isCity, NOBODY, STRANGER, SETTINGS, PIC, HANDLE, cap, clean, short, hash, tintOf, initial, handleFrom, makeNumber, readNumber,
  ago, stamp, dayLine, cityLikes, cityReposts, popOf, wordHit, settingsOf
} from './phone.js';
import { isAccount, NOT_YET, rules, username, accept, pickName } from './murmur-db.js';
import { loadCity, heard } from './city-db.js';
import { JOB_SCREENS, JOB_TAPS, newsSql, newsRows } from './jobs-db.js';
import { SOS_SCREENS, SOS_TAPS } from './radio-db.js';
import { CHATS, chatWith, openEar, askEar, meet, has } from './known.js';

export const PAGE = 10, TALK = 20;                  // rows on a page: posts and people, replies and texts
const POST_MAX = 280, TEXT_MAX = 500, BIO_MAX = 80, NAME_MAX = 40, GROUP_MAX = 12;
const HUSHED = 'Staff stopped you posting and texting. Ask them if you think that’s a mistake.';
const FAST = 'You’re going too fast. Give it a minute.';
const OPEN = "c.status NOT IN ('retired', 'dead')";
const no = (error, status = 409) => ({ error, status });
const holes = a => a.map(() => '?').join(',');
const uniq = a => [...new Set(a.filter(Boolean))];
const sql = (env, text, ...args) => env.DB.prepare(text).bind(...args);
// Several questions in one trip to the database. A missing one gives an empty list back.
async function ask(env, list) {
  const real = list.filter(Boolean), got = real.length ? await env.DB.batch(real) : [];
  let i = 0; return list.map(s => s ? got[i++].results || [] : []);
}
// When the newest `n` rows of a table start. A search by words reads back to there and no further.
export const newest = (table, n) => `COALESCE((SELECT at FROM ${table} WHERE id <= (SELECT MAX(id) FROM ${table}) - ${n} ORDER BY id DESC LIMIT 1), 0)`;
// Conditions with their values beside them, so the two can't get out of step.
const all = parts => { const p = parts.filter(Boolean); return { text: p.map(x => x[0]).join(' AND '), args: p.flatMap(x => x.slice(1)) }; };

/* ---------- whose phone it is ---------- */
// A phone comes with staff's approval, and stays while the sheet is open for changes. One hero, one number.
export async function phoneFor(env, sid, now) {
  await loadCity(env, now);
  const row = await sql(env,
    `SELECT c.id, c.steamid, json_extract(c.data, '$.id') AS ident, json_extract(c.data, '$.adv') AS adv, p.number, p.handle, p.name, p.bio, p.settings, p.alerts_seen, w.hush_at, w.off_at, a.id AS acc, a.name AS acc_name, a.bio AS acc_bio
     FROM characters c LEFT JOIN phones p ON p.char_id = c.id LEFT JOIN murmur_accounts a ON a.char_id = c.id LEFT JOIN players w ON w.steamid = c.steamid
     WHERE c.steamid = ? AND ${OPEN} AND (c.status = 'approved' OR p.char_id IS NOT NULL) ORDER BY (c.status = 'approved') DESC, c.reviewed_at DESC LIMIT 1`, sid).first();
  if (!row) return no('You need a character staff have approved before you get a phone.', 404);
  if (row.off_at) return no('This account is off the server.', 403);
  const name = nameIn(row.ident);
  if (!row.number) Object.assign(row, await givePhones(env, [{ id: row.id, steamid: sid, name }], now).then(m => m[row.id]));
  else if (row.name !== name) Object.assign(row, await rename(env, row, name));
  if (!row.number) return no('The phone couldn’t find a free number. Try again.', 503);
  return { me: { id: row.id, sid, name: row.name, handle: row.handle, number: row.number, bio: row.bio || '', set: settingsOf(row.settings), seen: row.alerts_seen || 0, hush: !!row.hush_at, ear: has({ adv: advIn(row.adv) }, 'Contacts'), acc: row.acc ? { id: row.acc, name: row.acc_name || '', bio: row.acc_bio || '' } : null } };
}
// Who they are on Murmur: the account, not the character (char). knows: the game has the screens for it. Without that it's the character, as before.
const masked = me => { const a = me.knows && me.acc && me.acc.name ? me.acc : null; return !me.knows ? me : { ...me, id: a ? a.id : NOT_YET, char: me.id, name: a ? a.name : '', handle: a ? a.name : '', bio: a ? a.bio : '', phone: me }; };
// Posts from before the accounts and posts from accounts don't mix, and neither do the city's answers to them.
const world = knows => (knows ? "(p.who LIKE 'city:%' OR p.who LIKE 'm:%')" : "p.who NOT LIKE 'm:%'") +
  ` AND NOT EXISTS (SELECT 1 FROM posts z WHERE z.id = COALESCE(p.re, p.parent) AND z.who NOT LIKE 'city:%' AND z.who ${knows ? 'NOT ' : ''}LIKE 'm:%')`;
const mine = (me, who) => isCity(who) || isAccount(who) === !!me.knows;
const advIn = t => { try { return JSON.parse(t) || []; } catch { return []; } };
const nameIn = ident => { try { return charName({ id: JSON.parse(ident) }); } catch { return 'Unnamed'; } };
// New phones for heroes who haven't got one: {id: {name, handle, number}}. Numbers and @names are never shared, so a taken one is rolled again.
export async function givePhones(env, list, now) {
  const out = {};
  for (let n = 0; n < 6; n++) {
    const left = list.filter(h => !out[h.id]); if (!left.length) break;
    const got = await ask(env, left.flatMap(h => [
      sql(env, 'INSERT OR IGNORE INTO phones (char_id, steamid, number, handle, name, alerts_seen, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)', h.id, h.steamid, makeNumber(die), handleFrom(h.name, n < 1 ? 0 : n < 4 ? n + 1 : 10 + die(9989)), h.name, now),
      // Everyone starts out following City Wire.
      sql(env, "INSERT OR IGNORE INTO phone_marks (owner, kind, target, at) SELECT char_id, 'follow', 'city:wire', created_at FROM phones WHERE char_id = ? AND created_at = ?", h.id, now)
    ]).concat(sql(env, `SELECT char_id, name, handle, number FROM phones WHERE char_id IN (${holes(left)})`, ...left.map(h => h.id))));
    for (const r of got[got.length - 1]) out[r.char_id] = { name: r.name, handle: r.handle, number: r.number };
  }
  return out;
}
// The sheet's name changed, so the phone's does too.
async function rename(env, row, name) {
  for (let n = 0; n < 5; n++) {
    const handle = handleFrom(name, n < 1 ? 0 : n < 4 ? n + 1 : 10 + die(9989));
    const r = await sql(env, 'UPDATE OR IGNORE phones SET name = ?, handle = ? WHERE char_id = ?', name, handle, row.id).run();
    if (r.meta.changes) return { name, handle };
  }
  return {};
}

/* ---------- people ---------- */
// Characters and accounts on Murmur. Nothing says whether the character behind an account is still alive.
const whoSql = (env, ids) => { const all_ = uniq(ids).filter(w => !isCity(w)).slice(0, 90), a = all_.filter(w => !isAccount(w)), m = all_.filter(isAccount), parts = [
  a.length && `SELECT p.char_id, p.steamid, p.name, p.handle, p.number, p.bio, p.created_at, c.status, c.ended_at FROM phones p JOIN characters c ON c.id = p.char_id WHERE p.char_id IN (${holes(a)})`,
  m.length && `SELECT id AS char_id, steamid, name, name AS handle, '' AS number, bio, made_at AS created_at, '' AS status, NULL AS ended_at FROM murmur_accounts WHERE name IS NOT NULL AND id IN (${holes(m)})`].filter(Boolean);
  return parts.length ? sql(env, parts.join(' UNION ALL '), ...a, ...m) : null; };
export function person(who, r) {
  if (isCity(who)) { const c = CITY[who]; return { who, name: c.name, handle: c.handle, number: '', ini: c.ini, tint: c.tint, face: who.slice(5), bio: c.bio, city: true, ok: !!c.ok }; }
  // The two chats with nobody at the other end (lib/known.js).
  if (Object.hasOwn(CHATS, who)) { const c = CHATS[who]; return { who, name: c.name, handle: '', number: '', ini: initial(c.name), tint: c.tint, face: '', bio: '', nobody: true }; }
  if (!r) return { who, name: 'Somebody', handle: '', number: '', ini: '?', tint: tintOf(who), face: '', bio: '', lost: true };
  return { who, name: r.name, handle: r.handle, number: r.number, ini: initial(r.name), tint: tintOf(who), face: '', bio: r.bio || '', sid: r.steamid, since: r.created_at || 0, dead: r.status === 'dead', gone: r.status === 'retired', ended: r.ended_at || 0 };
}
// A lookup over the rows whoSql brought back. The city's people are always in it.
const folk = rows => { const m = new Map(rows.map(r => [r.char_id, r])); return who => person(who, m.get(who)); };
const base = who => isCity(who) ? CITY[who].fans : 12 + hash(who) % 31;
const fansSql = (env, who, now) => sql(env,
  `SELECT (SELECT COUNT(*) FROM phone_marks WHERE kind = 'follow' AND target = ?1) + (SELECT COALESCE(SUM(fans), 0) FROM post_tags WHERE who = ?1 AND at <= ?2) AS n,
          (SELECT COUNT(*) FROM phone_marks WHERE owner = ?1 AND kind = 'follow') AS follows, (SELECT COUNT(*) FROM phone_marks WHERE kind = 'candle' AND target = ?1) AS candles`, who, now);
const fansOf = (who, rows) => base(who) + (rows[0] ? rows[0].n : 0);
const show = n => Number(n || 0).toLocaleString('en-US');
const count = (n, one, many) => show(n) + ' ' + (n === 1 ? one : many);

// The first line of every answer: whose phone it is and what's waiting on it.
async function bar(env, me, now) {
  const on = masked(me), r = await sql(env,
    `SELECT (SELECT COUNT(*) FROM chat_members m JOIN texts t ON t.chat_id = m.chat_id AND t.at > m.read_at AND t.at <= ?3
              WHERE m.who = ?1 AND m.left_at IS NULL AND t.who <> ?1 AND t.lost = 0 AND t.held IS NULL AND t.removed_at IS NULL
                AND NOT EXISTS (SELECT 1 FROM phone_marks b WHERE b.owner = ?1 AND b.kind = 'block' AND b.target = t.who)) AS texts,
            (SELECT COUNT(*) FROM post_tags g JOIN posts p ON p.id = g.post_id
              WHERE g.who IN (?1, ?4) AND ?4 <> '${NOT_YET}' AND g.at > ?2 AND g.at <= ?3 AND p.removed_at IS NULL AND p.deleted_at IS NULL AND p.held IS NULL AND ${world(me.knows)} AND ${notHid(me)[0].replace('?', '?4')}) AS tags,
            (SELECT COUNT(DISTINCT kind || target) FROM phone_marks
              WHERE kind IN ('like', 'repost') AND target IN (SELECT 'p' || id FROM posts WHERE who = ?4 ORDER BY at DESC LIMIT 30) AND at > ?2 AND owner <> ?4) AS likes,
            (SELECT COUNT(*) FROM phone_marks WHERE kind = 'follow' AND target = ?4 AND at > ?2) AS follows`, me.id, me.seen, now, on.id).first();
  return { name: me.name, handle: on.handle, number: me.number, ini: initial(me.name), tint: tintOf(me.id), texts: r.texts, alerts: r.tags + r.likes + (r.follows ? 1 : 0), write: me.hush ? 0 : 1, why: me.hush ? HUSHED : '' };
}

/* ---------- Murmur: reading ---------- */
// What a player may see: nothing staff removed or its writer deleted. A post waiting for staff shows to its writer only.
const seenBy = me => ['p.removed_at IS NULL AND p.deleted_at IS NULL AND (p.held IS NULL OR p.who = ?) AND ' + world(me.knows), me.id];
const notHid = me => ["NOT EXISTS (SELECT 1 FROM phone_marks h WHERE h.owner = ? AND h.kind = 'hide' AND h.target = CASE WHEN p.anon = 1 THEN 'noname' ELSE p.who END)", me.id];
const cursor = x => { const m = /^(\d{10,16})\.(\d{1,12})$/.exec(String(x || '')); return m ? { at: Number(m[1]), id: Number(m[2]) } : null; };
// A page of posts, newest first, from just after `c` (the page before's last one).
function pageSql(env, now, parts, c, n, from = 'posts p') {
  const w = all([['p.at <= ?', c ? Math.min(c.at, now) : now], c && ['(p.at < ? OR p.id < ?)', c.at, c.id], ...parts]);
  return sql(env, `SELECT p.*, (SELECT CASE WHEN u.anon = 0 THEN u.who END FROM posts u WHERE u.id = p.re AND u.id <> p.parent) AS re_who FROM ${from} WHERE ${w.text} ORDER BY p.at DESC, p.id DESC LIMIT ${n + 1}`, ...w.args);
}
const cut = (rows, n) => ({ rows: rows.slice(0, n), next: rows.length > n ? rows[n - 1].at + '.' + rows[n - 1].id : '' });

// Posts as the screen shows them. full: the whole story instead of its first line.
async function dress(env, me, posts, now, { full = false, ids = [] } = {}) {
  if (!posts.length && !ids.length) return { rows: [], who: folk([]) };
  const p_ = posts.map(p => p.id), marks = p_.map(i => 'p' + i), lost = p => me.knows && /^dead:/.test(p.battle_id || '') ? p.battle_id.slice(5) : '', dead = uniq(posts.map(lost));
  const [n, tap_, ppl, lit] = await ask(env, [
    p_.length && sql(env, `SELECT p.parent, COUNT(*) AS n FROM posts p WHERE p.parent IN (${holes(p_)}) AND p.at <= ? AND p.removed_at IS NULL AND p.deleted_at IS NULL AND p.held IS NULL AND ${world(me.knows)} GROUP BY p.parent`, ...p_, now),
    p_.length && sql(env, `SELECT kind, target FROM phone_marks WHERE owner = ? AND kind IN ('like', 'repost') AND target IN (${holes(p_)})`, me.id, ...marks),
    whoSql(env, posts.flatMap(p => [p.anon ? '' : p.who, p.via, p.re_who]).concat(ids)),
    // City Wire's story about somebody's death is where people leave candles for them.
    dead.length && sql(env, `SELECT target, COUNT(*) AS n, MAX(owner = ?) AS own FROM phone_marks WHERE kind = 'candle' AND target IN (${holes(dead)}) GROUP BY target`, me.id, ...dead)
  ]);
  const who = folk(ppl), replies = new Map(n.map(r => [r.parent, r.n])), tapped = new Set(tap_.map(r => r.kind + r.target)), candles = new Map(lit.map(r => [r.target, r]));
  return { who, rows: posts.map(p => {
    // Replies stand in one list. One that answers another reply says whose.
    const w = p.anon ? NOBODY : who(p.who), likes = cityLikes(p, now), t = 'p' + p.id, to = p.re_who && p.re_who !== p.who && who(p.re_who).handle, at = to && !p.text.toLowerCase().startsWith('@' + to) ? '@' + to + ' ' : '';
    return {
      t: 'M', id: p.id, kind: p.parent ? 'reply' : p.head ? 'story' : 'post', who: w.who, name: w.name, handle: w.handle, ini: w.ini, tint: w.tint, face: w.face, when: ago(p.at, now), at: p.at,
      // Only its writer still sees a post staff removed: that it's gone and why, not the words.
      text: p.removed_at ? 'Staff removed this ' + (p.parent ? 'reply' : 'post') + '.' + (p.removed_why ? ' Why: ' + p.removed_why + '.' : '') : full || !p.lead ? at + p.text : p.lead, head: p.removed_at ? '' : p.head || '', pic: p.removed_at ? '' : p.pic || '', place: p.place || '', district: p.district || '',
      tag: !p.head || p.seen == null ? '' : p.seen ? 'Confirmed by ' + count(p.seen, 'witness', 'witnesses') : 'Rumor. Not confirmed',
      likes: show(p.likes + likes), reposts: show(p.reposts + cityReposts(p, likes)), replies: show(replies.get(p.id)), parent: p.parent || '', via: p.via ? who(p.via).name : '',
      flags: [p.who === me.id && 'mine', tapped.has('like' + t) && 'liked', tapped.has('repost' + t) && 'reposted', w.ok && 'ok', w.dead && 'dead', p.head && p.seen != null && (p.seen ? 'sure' : 'rumor'),
        p.held && 'waiting', p.removed_at && 'removed', lost(p) && 'memorial', (candles.get(lost(p)) || {}).own && 'lit'].filter(Boolean),
      // The city leaves some too, over the first day or so.
      candles: lost(p) ? show((candles.get(lost(p)) || { n: 0 }).n + Math.floor(p.pop * .9 * (1 - Math.exp(-Math.max(0, now - p.at) / 3e7)))) : ''
    };
  }) };
}

const FEED = [['all', 'For you'], ['mine', 'Following'], ['news', 'News']];
const tabs = (list, on) => list.map(t => ({ id: t[0], label: t[1], on: t[0] === on }));
async function feed(env, me, q, now) {
  const tab = FEED.some(t => t[0] === q.tab) ? q.tab : 'all', c = cursor(q.from), top = ['p.parent IS NULL'];
  let page;
  if (tab === 'mine') {
    // Theirs and the people they follow, and what those people repost.
    const follow = w => `EXISTS (SELECT 1 FROM phone_marks f WHERE f.owner = ? AND f.kind = 'follow' AND f.target = ${w})`;
    const again = all([['m.at < ?', c ? c.at : now + 1], ['m.at > ?', now - 30 * 864e5], [follow('m.owner'), me.id], ['p.at <= ?', now], seenBy(me), notHid(me)]);
    const [own, re] = await ask(env, [
      pageSql(env, now, [top, ['p.anon = 0'], [`(p.who = ? OR ${follow('p.who')})`, me.id, me.id], seenBy(me), notHid(me)], c, PAGE),
      sql(env, `SELECT p.*, m.owner AS via, m.at AS via_at FROM phone_marks m JOIN posts p ON p.id = CAST(substr(m.target, 2) AS INTEGER) WHERE m.kind = 'repost' AND ${again.text} ORDER BY m.at DESC LIMIT ${PAGE + 1}`, ...again.args)
    ]);
    const list = own.map(p => [p.at, p.id, p]).concat(re.map(p => [p.via_at, 0, p])).sort((a, b) => b[0] - a[0] || b[1] - a[1]), some = list.slice(0, PAGE), had = new Set();
    const last = some[some.length - 1];
    page = { rows: some.map(x => x[2]).filter(p => !had.has(p.id) && had.add(p.id)), next: list.length > PAGE ? last[0] + '.' + last[1] : '' };
  } else {
    const news = tab === 'news';
    page = cut((await pageSql(env, now, [top, news && ['p.who = ?', 'city:wire'], seenBy(me), !news && notHid(me)], c, PAGE).all()).results, PAGE);
  }
  const empty = tab === 'mine' ? 'Nobody you follow has posted yet.' : 'Nothing here yet.';
  return { screen: { screen: 'feed', title: 'Murmur', sub: page.rows.length || c ? '' : empty, next: page.next }, tabs: tabs(FEED, tab), rows: (await dress(env, me, page.rows, now)).rows };
}

// A post anyone can open: not removed, deleted or still to come. Its own writer can open one that's waiting or removed.
async function openPost(env, me, id, now) {
  let p = await sql(env, 'SELECT * FROM posts WHERE id = ?', Number(id) || 0).first();
  if (p && p.parent) p = await sql(env, 'SELECT * FROM posts WHERE id = ?', p.parent).first();
  return !p || p.at > now || p.deleted_at || !mine(me, p.who) || ((p.removed_at || p.held) && p.who !== me.id) ? null : p;
}
const LOST = 'That post isn’t there anymore.';
async function post(env, me, q, now) {
  const p = await openPost(env, me, q.id, now); if (!p) return no(LOST, 404);
  const [re, tags] = await ask(env, [pageSql(env, now, [['p.parent = ?', p.id], seenBy(me), notHid(me)], cursor(q.from), TALK),
    p.head && sql(env, "SELECT who FROM post_tags WHERE post_id = ? AND kind = 'story'", p.id)]);
  const page = cut(re, TALK), d = await dress(env, me, [p].concat(page.rows.reverse()), now, { full: true, ids: tags.map(t => t.who) });
  // The newest replies, oldest of them first. next: the ones before these.
  return { screen: { screen: 'post', title: 'Post', next: page.next }, rows: [d.rows[0]].concat(tags.map(t => inStory(me, d.who(t.who))), d.rows.slice(1)) };
}
const human = (w, flags = []) => ({ t: 'I', who: w.who, name: w.name, handle: w.handle, ini: w.ini, tint: w.tint, face: w.face, flags: [w.ok && 'ok', w.dead && 'dead', w.gone && 'gone'].filter(Boolean).concat(flags.filter(Boolean)) });
// Somebody a story is about. It names the character, and with accounts nothing leads from there to anybody on Murmur.
const inStory = (me, w) => me.knows ? { ...human({ ...w, gone: false }, ['story']), who: '', handle: '' } : human(w, ['story']);
// The same row in a list of numbers (who's in a group, who's blocked), from bookOf. Only there does it carry one: on Murmur it
// would give their number away. A number they haven't saved is just out of service when its hero dies: "dead" would be a clue.
const caller = (w, flags) => ({ ...human(w.stranger ? { ...w, dead: false, gone: w.dead || w.gone } : w, flags), number: w.stranger ? '' : w.number });

const WALL = [['posts', 'Posts'], ['news', 'In the news']];
async function wall(env, me, q, now) {
  let who = String(q.who || me.id);
  if (who[0] === '@') who = await byHandle(env, me, who.slice(1)) || '';
  if (!mine(me, who)) return no('That profile isn’t there anymore.', 404);
  // What City Wire wrote about somebody is about the character, so an account's profile has no page for it.
  const own = who === me.id, tab = q.tab === 'news' && !me.knows ? 'news' : 'posts', c = cursor(q.from);
  const [ppl, fans, marks, book, posts] = await ask(env, [
    whoSql(env, [who]), fansSql(env, who, now),
    sql(env, "SELECT kind FROM phone_marks WHERE owner = ? AND kind IN ('follow', 'hide', 'block', 'candle') AND target = ?", me.id, who),
    sql(env, 'SELECT 1 AS y FROM contacts WHERE owner = ? AND who = ?', me.id, who),
    tab === 'news'
      ? pageSql(env, now, [['g.who = ?', who], ["g.kind = 'story'"], seenBy(me)], c, PAGE, 'post_tags g JOIN posts p ON p.id = g.post_id')
      : pageSql(env, now, [['p.who = ?', who], ['p.parent IS NULL'], ['p.anon = 0'], own ? ['p.deleted_at IS NULL'] : seenBy(me)], c, PAGE)
  ]);
  const w = folk(ppl)(who); if (w.lost) return no('That profile isn’t there anymore.', 404);
  const page = cut(posts, PAGE), n = fansOf(who, fans), on = new Set(marks.map(m => m.kind));
  // A dead hero's wall is a memorial: the city leaves candles there too, over the first day or so.
  const candles = w.dead ? fans[0].candles + Math.floor(n * .06 * (1 - Math.exp(-Math.max(0, now - w.ended) / 3e7))) : 0;
  return {
    screen: { screen: 'wall', title: w.name, sub: page.rows.length || c ? '' : tab === 'news' ? 'City Wire hasn’t written about them.' : 'No posts yet.', next: page.next }, tabs: me.knows ? [] : tabs(WALL, tab),
    rows: [{ t: 'W', who, name: w.name, handle: w.handle, ini: w.ini, tint: w.tint, face: w.face, bio: w.bio, followers: show(n), following: show(fans[0].follows), state: own ? 'me' : w.dead ? 'memorial' : w.gone ? 'gone' : w.city ? 'city' : 'hero',
      number: own || book.length ? w.number : '', candles: w.dead ? show(candles) : '', flags: [w.ok && 'ok', on.has('follow') && 'following', on.has('hide') && 'hidden', on.has('block') && book.length && 'blocked', on.has('candle') && 'lit', book.length && 'contact'].filter(Boolean) }]
      .concat((await dress(env, me, page.rows, now)).rows)
  };
}
async function byHandle(env, me, h) {
  h = String(h || '').toLowerCase();
  const c = Object.keys(CITY).find(k => CITY[k].handle === h); if (c) return c;
  const r = await sql(env, me.knows ? 'SELECT id AS char_id FROM murmur_accounts WHERE name = ?' : 'SELECT char_id FROM phones WHERE handle = ?', h).first(); return r && r.char_id;
}

// What the city is talking about: the places in City Wire's last stories, the heroes whose names keep coming up, and who to follow.
// What's loud is the same for everybody, so it's worked out once every five minutes at most, however many people look.
async function loudNow(env, now, knows) {
  const fact = knows ? 'loud_accounts' : 'loud', kept = await sql(env, 'SELECT at, value FROM site_facts WHERE id = ?', fact).first();
  if (kept && kept.at > now - 3e5) { try { return JSON.parse(kept.value); } catch { /* worked out again */ } }
  const ok = 'p.removed_at IS NULL AND p.deleted_at IS NULL AND p.held IS NULL AND ' + world(knows), live = who => `(SELECT c.status FROM characters c WHERE c.id = ${who}) NOT IN ('retired', 'dead')`;
  const [news, named, seen, fresh] = await ask(env, [
    sql(env, `SELECT p.id, p.place, p.at, p.pop, p.likes FROM posts p WHERE p.who = 'city:wire' AND p.at > ? AND p.at <= ? AND p.place <> '' AND ${ok} ORDER BY p.at DESC LIMIT 30`, now - 3 * 864e5, now),
    // Not the replies somebody got: that would give away who wrote a post with no name.
    sql(env, `SELECT g.who, COUNT(*) AS n, MAX(g.at) AS at FROM post_tags g JOIN posts p ON p.id = g.post_id WHERE g.at > ? AND g.at <= ? AND g.kind <> 'reply' AND g.who ${knows ? '' : 'NOT '}LIKE 'm:%' AND ${ok} GROUP BY g.who ORDER BY n DESC LIMIT 8`, now - 2 * 864e5, now),
    // Who the city started following lately, over what City Wire wrote.
    !knows && sql(env, `SELECT g.who, SUM(g.fans) AS n FROM posts p JOIN post_tags g ON g.post_id = p.id AND g.kind = 'story' WHERE p.who = 'city:wire' AND p.at > ? AND p.at <= ? GROUP BY g.who HAVING ${live('g.who')} ORDER BY n DESC LIMIT 12`, now - 14 * 864e5, now),
    knows ? sql(env, `SELECT id AS char_id FROM murmur_accounts a WHERE a.name IS NOT NULL AND ${live('a.char_id')} ORDER BY a.made_at DESC LIMIT 12`)
      : sql(env, `SELECT p.char_id FROM phones p WHERE ${live('p.char_id')} ORDER BY p.created_at DESC LIMIT 12`)
  ]);
  const [ppl] = await ask(env, [named.length && whoSql(env, named.map(r => r.who))]), who = folk(ppl), topics = new Map();
  const add = (id, title, n, at) => { const t = topics.get(title) || { id, title, n: 0, at: 0 }; if (at > t.at) { t.id = id; t.at = at; } t.n += n; topics.set(title, t); };
  news.forEach(p => add('post:' + p.id, cap(p.place), (p.pop * 6 + p.likes * 9) * Math.exp(-(now - p.at) / 9e7), p.at));
  named.forEach(r => add('wall:' + r.who, who(r.who).name, r.n * 61 * Math.exp(-(now - r.at) / 9e7), r.at));
  const v = { top: [...topics.values()].filter(t => t.n >= 5).sort((a, b) => b.n - a.n).slice(0, 5), people: uniq(seen.map(r => r.who).concat(fresh.map(r => r.char_id), ['city:marv', 'city:june', 'city:elaine', 'city:truth'])) };
  await sql(env, 'INSERT INTO site_facts (id, at, value) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at, value = excluded.value', fact, now, JSON.stringify(v)).run();
  return v;
}
async function loud(env, me, q, now) {
  const find = clean(q.q, 24); if (find) return search(env, me, find, now);
  const [{ top, people }, known] = await Promise.all([loudNow(env, now, me.knows), sql(env, "SELECT target FROM phone_marks WHERE owner = ? AND kind IN ('follow', 'hide')", me.id).all().then(r => r.results)]);
  const skip = new Set(known.map(r => r.target).concat(me.id)), pick = people.filter(w => !skip.has(w)).slice(0, 3), [ppl] = await ask(env, [pick.length && whoSql(env, pick)]), who = folk(ppl);
  return { screen: { screen: 'loud', title: 'What’s loud right now', sub: top.length ? '' : 'It’s quiet out there.' },
    rows: top.map(t => ({ t: 'Q', id: t.id, title: t.title, sub: count(Math.round(t.n), 'post', 'posts') + (now - t.at > 432e5 ? ', going quiet' : ''), way: now - t.at > 432e5 ? 'down' : 'up' })).concat(pick.map(w => human(who(w)))) };
}
async function search(env, me, find, now) {
  const f = find.toLowerCase().replace(/^@/, ''), city = Object.keys(CITY).filter(k => (CITY[k].name + ' ' + CITY[k].handle).toLowerCase().includes(f));
  const [ppl, hits] = await ask(env, [
    me.knows ? sql(env, 'SELECT id AS char_id FROM murmur_accounts WHERE instr(name, ?1) > 0 ORDER BY length(name) LIMIT 6', f) : sql(env, `SELECT p.char_id FROM phones p JOIN characters c ON c.id = p.char_id AND c.status <> 'retired' WHERE instr(lower(p.name), ?1) > 0 OR instr(p.handle, ?1) > 0 ORDER BY length(p.name) LIMIT 6`, f),
    pageSql(env, now, [['p.at > ' + newest('posts', 5000)], ["instr(lower(COALESCE(p.head, '') || ' ' || p.text), ?) > 0", f], seenBy(me), notHid(me)], null, PAGE)
  ]);
  const ids = city.concat(ppl.map(r => r.char_id)), d = await dress(env, me, hits.slice(0, PAGE), now, { ids });
  return { screen: { screen: 'loud', title: 'Search', sub: ids.length || hits.length ? '' : 'Nothing for “' + find + '”.' }, rows: ids.map(w => human(d.who(w))).concat(d.rows) };
}

async function alerts(env, me, q, now) {
  const week = now - 7 * 864e5, s = seenBy(me), h = notHid(me);
  const [tags, taps, follows, gained] = await ask(env, [
    sql(env, `SELECT p.*, g.kind AS tag, g.at AS tag_at FROM post_tags g JOIN posts p ON p.id = g.post_id WHERE g.who IN (?, ?) AND g.at <= ? AND ${s[0]} AND ${h[0]} ORDER BY g.at DESC LIMIT 25`, me.id, me.char || me.id, now, me.id, me.id),
    // With MAX(at), owner is whoever tapped last.
    sql(env, `SELECT m.kind, m.owner, MAX(m.at) AS at, COUNT(*) AS n, p.id, p.parent, p.text FROM phone_marks m JOIN posts p ON p.id = CAST(substr(m.target, 2) AS INTEGER)
       WHERE m.kind IN ('like', 'repost') AND m.owner <> ?1 AND m.target IN (SELECT 'p' || id FROM posts WHERE who = ?1 ORDER BY at DESC LIMIT 30) AND ${s[0].replace('?', '?1')} GROUP BY m.kind, m.target ORDER BY at DESC LIMIT 15`, me.id),
    sql(env, "SELECT owner, MAX(at) AS at, COUNT(*) AS n FROM phone_marks WHERE kind = 'follow' AND target = ? AND at > ?", me.id, week),
    sql(env, 'SELECT SUM(fans) AS n, MAX(at) AS at FROM post_tags WHERE who = ? AND at > ? AND at <= ? AND fans > 0', me.id, week, now),
    sql(env, 'UPDATE phones SET alerts_seen = ? WHERE char_id = ?', now, me.char || me.id)
  ]);
  const f = follows[0] && follows[0].n ? follows[0] : null, g = gained[0] && gained[0].n ? gained[0] : null;
  const [ppl] = await ask(env, [whoSql(env, tags.filter(t => !t.anon).map(t => t.who).concat(taps.map(t => t.owner), f ? f.owner : ''))]), who = folk(ppl);
  const row = (id, kind, w, did, at, text, open) => ({ t: 'L', id, kind, who: w.who, name: w.name, ini: w.ini, tint: w.tint, face: w.face, did, when: ago(at, now), at, text: short(text, 120), post: open || '', flags: [at > me.seen && 'new', w.ok && 'ok'].filter(Boolean) });
  const DID = { story: 'put you in a story', reply: 'replied to you', mention: 'mentioned you', talk: 'is talking about you' }, others = n => n > 1 ? 'and ' + count(n - 1, 'other', 'others') + ' ' : '';
  const rows = tags.map(t => row('t' + t.id, t.tag === 'story' ? 'news' : 'talk', t.anon ? NOBODY : who(t.who), DID[t.tag] || DID.talk, t.tag_at, t.head || t.text, t.parent || t.id))
    .concat(taps.map(t => row(t.kind + t.id, 'like', who(t.owner), others(t.n) + (t.kind === 'like' ? 'liked your ' : 'reposted your ') + (t.parent ? 'reply' : 'post'), t.at, t.text, t.parent || t.id)));
  if (f) rows.push(row('fans', 'fan', who(f.owner), others(f.n + (g ? g.n : 0)) + 'followed you', f.at, ''));
  else if (g) rows.push(row('fans', 'fan', { who: '', name: count(g.n, 'person', 'people'), ini: '', tint: '#34343b', face: 'fans' }, 'followed you', g.at, ''));
  rows.sort((a, b) => b.at - a.at);
  (me.phone || me).seen = now;
  return { screen: { screen: 'alerts', title: 'Alerts', sub: rows.length ? '' : 'Nothing yet. Post something.' }, rows };
}

async function compose(env, me, q, now) {
  const f = await fansSql(env, me.id, now).first(), note = 'Your ' + count(fansOf(me.id, [f]), 'follower', 'followers') + ' will see this.';
  return { screen: { screen: 'compose', title: 'New post', sub: note },
    rows: [...(me.knows ? [] : [{ t: 'O', row: 'as', value: 'me', label: me.name, note }, { t: 'O', row: 'as', value: 'none', label: 'No name', note: 'Players won’t see it was you. Staff will.' }]),
      { t: 'G', id: 'max', label: 'Letters', value: POST_MAX, shown: show(POST_MAX) }] };
}

async function home(env, me, q, now) {
  const [news] = await ask(env, [pageSql(env, now, [['p.who = ?', 'city:wire'], ['p.parent IS NULL'], seenBy(me)], null, 3)]);
  return { screen: { screen: 'home', title: (me.phone || me).name }, rows: settingRows(me).filter(r => r.t === 'G').concat((await dress(env, me, news.slice(0, 3), now)).rows) };
}

/* ---------- Texts: reading ---------- */
const otherIn = (id, me) => id.startsWith('d:') ? id.slice(2).split(':').find(w => w !== me.id) || '' : '';
const chatId = (a, b) => 'd:' + [a, b].sort().join(':');
// What a player calls someone: the name they saved, or the hero's own. Never an @name: "Brick" may be only what they typed
// in, and an @name beside it would say whose number it is. A number they haven't saved is only a number, with no name and no
// color of its own anywhere on the phone.
async function bookOf(env, me, ids) {
  const a = uniq(ids).filter(w => w !== me.id), lots = []; for (let i = 0; i < a.length; i += 90) lots.push(a.slice(i, i + 90));
  const got = await ask(env, lots.flatMap(l => [whoSql(env, l), sql(env, `SELECT who, name, met, how, at FROM contacts WHERE owner = ? AND who IN (${holes(l)})`, me.id, ...l),
    sql(env, `SELECT target FROM phone_marks WHERE owner = ? AND kind = 'block' AND target IN (${holes(l)})`, me.id, ...l)])), part = n => got.filter((_, i) => i % 3 === n).flat();
  const who = folk(part(0)), saved = new Map(part(1).map(r => [r.who, r])), blocked = new Set(part(2).map(r => r.target));
  return id => {
    if (Object.hasOwn(CHATS, id)) { const c = person(id); return { ...c, real: c.name, saved: {}, blocked: false }; }
    if (id === me.id) return { ...person(me.id, { name: me.name, handle: me.handle, number: me.number, status: '' }), mine: true };
    if (isCity(id)) return who(id);
    const w = who(id), k = saved.get(id);
    return { ...w, handle: '', real: w.name, saved: k || null, blocked: blocked.has(id), ...(k ? (k.name ? { name: k.name, ini: initial(k.name) } : {}) : { ...STRANGER, name: w.number || 'Unknown number' }) };
  };
}
// A group nobody named goes by who's in it, as this player knows them. So it's titled differently on every phone.
const groupName = (name, who, call) => name || who.slice(0, 3).map(w => call(w).name).join(', ') + (who.length > 3 ? ' and more' : '') || 'Just you';
const reaches = "(t.who = ? OR (t.lost = 0 AND t.held IS NULL))";
// One line for a text, in the list of chats or a notification.
export function gist(t) {
  return t.removed_at ? 'Staff removed this text.' : t.kind === 'place' ? 'Sent a place: ' + t.text : t.kind === 'card' ? 'Sent a number' : t.kind === 'post' ? 'Sent a post: ' + t.text : t.text;
}
async function texts(env, me, q, now) {
  const read = async () => (await sql(env,
    `SELECT m.chat_id, m.muted, c.name AS title, t.who, t.kind, t.text, t.at, t.removed_at,
            (SELECT COUNT(*) FROM texts u WHERE u.chat_id = m.chat_id AND u.at > m.read_at AND u.at <= ?2 AND u.who <> ?1 AND u.lost = 0 AND u.held IS NULL AND u.removed_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM phone_marks b WHERE b.owner = ?1 AND b.kind = 'block' AND b.target = u.who)) AS unread, c.made_at,
            CASE WHEN c.name IS NULL AND m.chat_id LIKE 'g:%' THEN (SELECT group_concat(x.who, '|') FROM (SELECT who FROM chat_members WHERE chat_id = m.chat_id AND left_at IS NULL AND who <> ?1 ORDER BY joined_at, who LIMIT 4) x) END AS crowd
     FROM chat_members m JOIN chats c ON c.id = m.chat_id
     LEFT JOIN texts t ON t.id = (SELECT t.id FROM texts t WHERE t.chat_id = m.chat_id AND t.at >= m.joined_at AND t.at <= ?2 AND ${reaches.replace('?', '?1')}
       AND NOT EXISTS (SELECT 1 FROM phone_marks b WHERE b.owner = ?1 AND b.kind = 'block' AND b.target = t.who) ORDER BY t.at DESC, t.id DESC LIMIT 1)
     WHERE m.who = ?1 AND m.left_at IS NULL ORDER BY c.last_at DESC LIMIT 60`, me.id, now).all()).results;
  let rows = await read();
  if (me.ear && !rows.some(r => r.chat_id === chatWith('ear', me.id))) { await openEar(env, me, now); rows = await read(); }
  const crowd = r => (r.crowd || '').split('|').filter(Boolean), call = await bookOf(env, me, rows.flatMap(r => [otherIn(r.chat_id, me), r.who, ...crowd(r)])), find = clean(q.q, 24).toLowerCase();
  const out = rows.map(r => {
    const other = otherIn(r.chat_id, me), w = other ? call(other) : null, title = w ? w.name : groupName(r.title, crowd(r), call);
    if (w ? w.blocked || r.at == null : false) return null;           // blocked, or nothing they can see ever got here
    const last = r.at == null ? 'New group' : (r.who === me.id ? 'You: ' : other ? '' : call(r.who).name + ': ') + gist(r), at = r.at || r.made_at;
    if (find && !(title + ' ' + (w ? w.number + ' ' : '') + last).toLowerCase().includes(find)) return null;
    return { t: 'C', chat: r.chat_id, name: title, ini: w ? w.ini : initial(title), tint: w ? w.tint : tintOf(r.chat_id), face: w ? w.face : 'group', who: other, last: short(last, 90), when: stamp(at, now), at, unread: r.unread || '',
      flags: [!other && 'group', w && w.stranger && 'stranger', w && (w.dead || w.gone) && 'gone', r.muted && 'muted'].filter(Boolean) };
  }).filter(Boolean).sort((a, b) => b.at - a.at);
  return { screen: { screen: 'texts', title: 'Texts', sub: out.length ? '' : find ? 'Nothing for “' + clean(q.q, 24) + '”.' : 'No texts yet. Trade numbers with someone.' }, rows: out };
}

// Which chat a call means: one they're in, or the one with somebody whose number they have.
async function chatOf(env, me, x) {
  let who = String(x.who || ''), typed = false;
  const get = id => sql(env, 'SELECT c.id, c.name, m.joined_at, m.left_at, m.read_at, m.muted FROM chat_members m JOIN chats c ON c.id = m.chat_id WHERE m.chat_id = ? AND m.who = ?', id, me.id).first();
  if (x.chat) {
    const c = await get(String(x.chat)); if (!c || c.left_at) return no('You’re not in that chat.', 404);
    return Object.assign(c, { made: true, who: otherIn(c.id, me) });
  }
  if (!who && x.number) { who = await byNumber(env, x.number) || ''; typed = true; if (!who) return no('That number isn’t in service.', 404); }
  if (!who) return no('Who is it for?', 400);
  if (who === me.id) return no('That’s your own number.', 400);
  if (isCity(who)) return no('They don’t take texts yet.');
  const id = chatId(me.id, who), c = await get(id); if (c) return Object.assign(c, { made: true, who });
  if (!typed && !await sql(env, 'SELECT 1 AS y FROM contacts WHERE owner = ? AND who = ?', me.id, who).first()) return no('You don’t have their number.', 403);
  return { id, name: '', made: false, who, joined_at: 0, read_at: 0, muted: 0 };
}
async function byNumber(env, x) { const n = readNumber(x), r = n && await sql(env, 'SELECT p.char_id FROM phones p JOIN characters c ON c.id = p.char_id AND ' + OPEN + ' WHERE p.number = ?', n).first(); return r ? r.char_id : ''; }

async function chat(env, me, q, now) {
  const c = await chatOf(env, me, q); if (c.error) return c;
  const back = cursor(q.from), w = all([['t.chat_id = ?', c.id], ['t.at >= ?', c.joined_at], ['t.at <= ?', now], [reaches, me.id], back && ['t.at <= ? AND (t.at < ? OR t.id < ?)', back.at, back.at, back.id],
    !c.who && ["NOT EXISTS (SELECT 1 FROM phone_marks b WHERE b.owner = ? AND b.kind = 'block' AND b.target = t.who)", me.id]]);
  const [list, members, theirs] = await ask(env, [
    c.made && sql(env, `SELECT t.* FROM texts t WHERE ${w.text} ORDER BY t.at DESC, t.id DESC LIMIT ${TALK + 1}`, ...w.args),
    !c.who && sql(env, 'SELECT who FROM chat_members WHERE chat_id = ? AND left_at IS NULL ORDER BY joined_at, who', c.id),
    c.who && c.made && sql(env, 'SELECT read_at FROM chat_members WHERE chat_id = ? AND who = ?', c.id, c.who),
    c.made && sql(env, 'UPDATE chat_members SET read_at = MAX(read_at, ?) WHERE chat_id = ? AND who = ?', now, c.id, me.id)
  ]);
  const page = cut(list, TALK), rows = page.rows.reverse(), cards = rows.filter(t => t.kind === 'card').map(t => t.extra);
  const call = await bookOf(env, me, [c.who].concat(members.map(m => m.who), rows.map(t => t.who), cards)), other = c.who ? call(c.who) : null, read = theirs[0] ? theirs[0].read_at : 0;
  const lastMine = rows.length && rows[rows.length - 1].who === me.id ? rows.length - 1 : -1, out = [];
  rows.forEach((t, i) => {
    const w = call(t.who), pv = rows[i - 1], card = t.kind === 'card' ? call(t.extra) : null, mine = t.who === me.id;
    if (!pv || t.at - pv.at > 36e5) out.push({ t: 'T', id: 'd' + t.id, kind: 'day', text: dayLine(t.at, now), at: t.at });
    out.push({ t: 'T', id: t.id, kind: t.removed_at ? 'gone' : t.kind, who: t.who, name: w.name, ini: w.ini, tint: w.tint, face: w.face, text: t.removed_at ? 'Staff removed this text.' : card ? card.real || card.name : t.text,
      extra: t.removed_at ? '' : card ? t.extra + '|' + card.number : t.extra || '', when: dayLine(t.at, now), at: t.at,
      // Under the last thing they said: whether it got there. A text that was blocked, or is waiting for staff, just never says so.
      status: i !== lastMine || t.lost || t.removed_at ? '' : t.held ? 'Waiting for staff to read it' : other && read >= t.at ? 'Read' : 'Delivered',
      flags: [mine && 'mine', card && (card.saved || card.mine) && 'known', t.held && 'waiting'].filter(Boolean) });
  });
  const crowd = members.map(m => m.who).filter(w => w !== me.id), names = crowd.map(w => call(w).name).concat('you'), title = other ? other.name : groupName(c.name, crowd, call);
  const gone = other && (other.dead || other.gone);
  return {
    screen: { screen: 'chat', title, sub: gone ? 'This number is out of service.' : other && other.stranger ? 'This number isn’t in your contacts.' : '', next: page.next },
    rows: [{ t: 'H', chat: c.made ? c.id : '', name: title, sub: other ? other.number : names.slice(0, -1).join(', ') + (names.length > 1 ? ' and ' : '') + 'you', ini: other ? other.ini : initial(title), tint: other ? other.tint : tintOf(c.id), face: other ? other.face : 'group',
      who: c.who, number: other ? other.number : '', flags: [!other && 'group', other && other.stranger && 'stranger', other && other.blocked && 'blocked', gone && 'gone', c.muted && 'muted'].filter(Boolean) }]
      .concat(crowd.map(w => caller(call(w), ['member', call(w).stranger && 'stranger'])), out)
  };
}

/* ---------- Contacts and Settings: reading ---------- */
async function contacts(env, me, q, now) {
  const find = clean(q.q, 24).toLowerCase(), digits = find.replace(/\D/g, '');
  const rows = (await sql(env,
    `SELECT k.who, k.name AS called, k.met, p.name, p.handle, p.number, c.status, EXISTS (SELECT 1 FROM phone_marks b WHERE b.owner = k.owner AND b.kind = 'block' AND b.target = k.who) AS blocked
     FROM contacts k JOIN phones p ON p.char_id = k.who JOIN characters c ON c.id = k.who WHERE k.owner = ? LIMIT 400`, me.id).all()).results;
  const out = rows.map(r => bookRow(r)).filter(r => !find || r.name.toLowerCase().includes(find) || (digits.length > 1 && r.number.replace(/\D/g, '').includes(digits)))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  return { screen: { screen: 'contacts', title: 'Contacts', sub: out.length ? '' : find ? 'Nobody called “' + clean(q.q, 24) + '”.' : 'No contacts yet. Give someone your number.' }, rows: out };
}
function bookRow(r, more = {}) {
  const name = r.called || r.name, L = initial(name);
  return Object.assign({ t: 'B', who: r.who, name, number: r.number, ini: L, tint: tintOf(r.who), face: '', letter: /\p{L}/u.test(L) ? L : '#', met: r.met || '', last: '', flags: [r.status === 'dead' && 'dead', (r.status === 'dead' || r.status === 'retired') && 'gone', r.blocked && 'blocked'].filter(Boolean) }, more);
}
async function contact(env, me, q, now) {
  const who = String(q.who || ''), id = chatId(me.id, who);
  const [rows, last] = await ask(env, [
    sql(env, `SELECT k.who, k.name AS called, k.met, k.how, k.at, p.name, p.handle, p.number, c.status, EXISTS (SELECT 1 FROM phone_marks b WHERE b.owner = k.owner AND b.kind = 'block' AND b.target = k.who) AS blocked
       FROM contacts k JOIN phones p ON p.char_id = k.who JOIN characters c ON c.id = k.who WHERE k.owner = ? AND k.who = ?`, me.id, who),
    sql(env, `SELECT t.* FROM texts t WHERE t.chat_id = ? AND ${reaches} ORDER BY t.at DESC, t.id DESC LIMIT 1`, id, me.id)
  ]);
  if (!rows.length) return no('They’re not in your contacts.', 404);
  const r = rows[0], t = last[0], b = bookRow(r, { met: r.met || (r.how === 'typed' ? 'You typed it in' : r.how === 'card' ? 'From a text' : 'You haven’t said'), last: t ? short((t.who === me.id ? 'You: ' : '') + gist(t), 120) : '' });
  return { screen: { screen: 'person', title: b.name, sub: b.flags.includes('gone') ? 'This number is out of service.' : '' }, rows: [b].concat(me.knows ? [] : human({ ...person(who, { name: r.name, handle: r.handle, number: r.number, status: r.status }) }, ['wall'])) };
}
function settingRows(me) {
  return Object.entries(SETTINGS).flatMap(([id, [label, list]]) => {
    const v = me.set[id], on = list.find(o => o[0] === v);
    return [{ t: 'G', id, label, value: v, shown: on ? on[1] : id === 'photo' ? 'Photo' : v }].concat(list.map(o => ({ t: 'O', row: id, value: o[0], label: o[1] })));
  });
}
async function settings(env, me) {
  const off = (await sql(env, "SELECT target FROM phone_marks WHERE owner = ? AND kind = 'block' ORDER BY at DESC LIMIT 90", me.id).all()).results.map(r => r.target), call = await bookOf(env, me, off);
  return { screen: { screen: 'settings', title: 'Settings', sub: off.length ? '' : 'You haven’t blocked anyone.' }, rows: settingRows(me).concat(off.map(w => caller(call(w), ['blocked']))) };
}

const MURMUR = new Set(['feed', 'post', 'wall', 'loud', 'alerts', 'compose']);     // the ones that need an account
// The city's news is for everybody, so the list and a story with its comments open without one (the News app). Commenting doesn't.
const isStory = async (env, id, now, itself) => !!await sql(env, `SELECT 1 AS y FROM posts p WHERE p.id = ? AND p.at <= ? AND COALESCE((SELECT z.who FROM posts z WHERE z.id = p.parent), p.who) = 'city:wire'${itself ? ' AND p.parent IS NULL' : ''}`, Number(id) || 0, now).first();
const forAll = async (env, q, now) => q.screen === 'feed' ? q.tab === 'news' : q.screen === 'post' && await isStory(env, q.id, now);
const SCREENS = { home, feed, post, wall, loud, alerts, compose, texts, chat, contacts, person: contact, settings, ...JOB_SCREENS, ...SOS_SCREENS };
export const SCREEN_NAMES = Object.keys(SCREENS);
// One screen, with the phone's own line on top. Opening Alerts or a chat reads what's in it, so that line is counted after.
export async function view(env, me, q, now, extra = {}) {
  if (String(q.murmur) === '1') me.knows = true;
  const f = Object.hasOwn(SCREENS, q.screen) ? SCREENS[q.screen] : null, on = MURMUR.has(q.screen) || q.screen === 'home', named = !!(me.acc && me.acc.name);
  const first = !me.knows || (!named && await forAll(env, q, now)) ? null : q.screen === 'rules' || (!me.acc && (MURMUR.has(q.screen) || q.screen === 'username')) ? rules(me) : !named && (MURMUR.has(q.screen) || q.screen === 'username') ? username() : q.screen === 'username' ? await feed(env, masked(me), {}, now) : null;
  const v = first ? first : !q.screen ? {} : f ? await f(env, on ? masked(me) : me, q, now) : no('There’s no screen called that. The screens are ' + SCREEN_NAMES.join(', ') + '.', 404);
  // The account's own letter and color, for the bar at the bottom and the reply field. P has the character's.
  if (me.knows && me.acc && me.acc.name && v.screen && v.rows && MURMUR.has(v.screen.screen)) v.rows = [{ t: 'G', id: 'mine', label: initial(me.acc.name), value: tintOf(me.acc.id) }, ...v.rows];
  return Object.assign({ phone: await bar(env, me, now) }, v, extra.error ? { error: extra.error, status: extra.status } : {}, extra.notice ? { notice: extra.notice } : {});
}

/* ---------- taps ---------- */
const flag = x => !(x === false || x === 0 || x === '0' || x === 'off');
const tapOf = b => /^[A-Za-z0-9_.:-]{1,40}$/.test(String(b.tap || '')) ? String(b.tap) : newId();
// A place the game hasn't named yet goes by its part of town.
const zoneSql = (env, b) => b.zone ? sql(env, "SELECT COALESCE(NULLIF(name, id), district, '') AS name FROM zones WHERE id = ?", String(b.zone).slice(0, 64)) : null;
const placeIn = (b, zone) => zone[0] ? zone[0].name || '' : clean(b.place, 60);
const markSql = (env, me, kind, target, on, now) => on
  ? sql(env, 'INSERT OR IGNORE INTO phone_marks (owner, kind, target, at) VALUES (?, ?, ?, ?)', me.id, kind, target, now)
  : sql(env, 'DELETE FROM phone_marks WHERE owner = ? AND kind = ? AND target = ?', me.id, kind, target);
// A word from the staff list was in it: nobody else sees it until staff have read it.
const caughtSql = (env, kind, table, who, tap, word, now) => sql(env,
  `INSERT OR IGNORE INTO phone_reports (kind, item, by_who, why, at) SELECT '${kind}', id, 'list', ?, ? FROM ${table} WHERE who = ? AND tap = ?`, word, now, who, tap);

// Which post a reply is meant for: the reply it was written on, or the post itself. Under a player's own post it's the last one from
// the city who wrote to them there, since the game's reply box doesn't say.
async function answers(env, me, up, id, now) {
  const [one, last] = await ask(env, [id !== up.id && sql(env, 'SELECT * FROM posts p WHERE p.id = ? AND p.parent = ? AND p.at <= ? AND p.removed_at IS NULL AND p.deleted_at IS NULL AND p.held IS NULL', id, up.id, now),
    id === up.id && up.who === me.id && sql(env, "SELECT p.* FROM posts p JOIN posts u ON u.id = p.re AND u.who = ? WHERE p.parent = ? AND p.at <= ? AND p.who LIKE 'city:%' AND p.removed_at IS NULL ORDER BY p.at DESC LIMIT 1", me.id, up.id, now)]);
  return one[0] || last[0] || up;
}
// A post or a reply. `tap` is the game's own id for this tap: sent twice, it still posts once.
async function write(env, me, b, now) {
  if (me.hush) return no(HUSHED, 403);
  const text = clean(b.text, POST_MAX), anon = b.as === 'none' && !me.knows ? 1 : 0, tap = tapOf(b); if (!text) return no('Write something first.', 400);
  let up = null, to = null; if (b.do === 'reply') { up = await openPost(env, me, b.id, now); if (!up || up.removed_at || up.held) return no(LOST, 404); to = await answers(env, me, up, Number(b.id), now); }
  // A username can end in an underscore, and a sentence in a dot.
  const ats = uniq(me.knows ? [...text.matchAll(/@([a-z0-9._]{3,24})/gi)].map(m => m[1].toLowerCase().replace(/\.+$/, '')) : [...text.matchAll(HANDLE)].map(m => m[1].toLowerCase())).slice(0, 20), theirs = me.knows ? uniq([up, to].map(p => p && isAccount(p.who) ? p.who : '')) : [], at_ = me.knows ? [] : ats;
  const [words, zone, named, fans, accounts] = await ask(env, [
    sql(env, 'SELECT word FROM phone_words'), !up && zoneSql(env, b),
    sql(env, `SELECT p.char_id, p.handle, p.name FROM phones p JOIN characters c ON c.id = p.char_id AND ${OPEN} WHERE ${at_.length ? 'p.handle IN (' + holes(at_) + ') OR ' : ''}(length(p.name) > 2 AND instr(?, p.name) > 0) LIMIT 40`, ...at_, text),
    fansSql(env, me.id, now),
    me.knows && ats.length + theirs.length && sql(env, `SELECT id, name, char_id FROM murmur_accounts WHERE name IN (${holes(ats.length ? ats : ['']) }) OR id IN (${holes(theirs.length ? theirs : [''])})`, ...(ats.length ? ats : ['']), ...(theirs.length ? theirs : ['']))
  ]);
  const held = wordHit(words.map(w => w.word), text) || null, tags = new Map();
  const whole = n => new RegExp('(^|[^\\p{L}\\p{N}@])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}])', 'u').test(text);
  [up, to].forEach(p => { if (p && !isCity(p.who)) tags.set(p.who, 'reply'); });
  accounts.forEach(a => { if (ats.includes(a.name)) tags.set(a.id, tags.get(a.id) || 'mention'); });
  // Somebody's character came up by name. They hear about it, and only they do. Not twice, if the post is to their account anyway.
  const told = new Set(accounts.filter(a => tags.has(a.id)).map(a => a.char_id).concat(me.char || []));
  named.forEach(r => { if (told.has(r.char_id)) return; if (at_.includes(r.handle)) tags.set(r.char_id, tags.get(r.char_id) || 'mention'); else if (!tags.has(r.char_id) && whole(r.name)) tags.set(r.char_id, 'talk'); });
  tags.delete(me.id);
  const got = await ask(env, [
    sql(env, `INSERT OR IGNORE INTO posts (parent, re, who, steamid, anon, at, text, pic, place, pop, tap, held)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM posts WHERE steamid = ? AND at > ?) < 6 AND (SELECT COUNT(*) FROM posts WHERE steamid = ? AND at > ?) < 60`,
    up ? up.id : null, to ? to.id : null, me.id, me.sid, anon, now, text, !up && PIC.test(b.pic || '') ? b.pic : null, up ? null : placeIn(b, zone) || null, popOf(fansOf(me.id, fans), anon, !!up, die(1000) / 1000), tap, held, me.sid, now - 6e4, me.sid, now - 36e5),
    ...[...tags].map(([w, kind]) => sql(env, 'INSERT OR IGNORE INTO post_tags (who, post_id, kind, at) SELECT ?, id, ?, at FROM posts WHERE who = ? AND tap = ?', w, kind, me.id, tap)),
    held && caughtSql(env, 'post', 'posts', me.id, tap, held, now),
    sql(env, 'SELECT id, parent, held FROM posts WHERE who = ? AND tap = ?', me.id, tap)
  ]);
  const p = got[got.length - 1][0]; if (!p) return no(FAST, 429);
  // Somebody from the city may answer, later. Whatever goes wrong with that, the post is up.
  if (!p.held) try { await heard(env, me, { id: p.id, text, re: to ? to.id : 0, to: to && to.who }, now); } catch (e) { console.error('The city didn’t hear post ' + p.id, e); }
  return { notice: p.held ? 'Staff will read this before anyone sees it.' : up ? '' : 'Posted.', go: up ? { screen: 'post', id: up.id } : { screen: 'feed' } };
}

// A like or a repost. The count on the post is worked out again each time, so it can't drift.
async function tapPost(env, me, b, now) {
  const kind = b.do, p = await sql(env, 'SELECT id, who, at FROM posts WHERE id = ? AND removed_at IS NULL AND deleted_at IS NULL AND held IS NULL', Number(b.id) || 0).first(), on = flag(b.on);
  if (!p || p.at > now || !mine(me, p.who)) return no(LOST, 404);
  const t = 'p' + p.id;
  await env.DB.batch([markSql(env, me, kind, t, on, now), sql(env, `UPDATE posts SET ${kind}s = (SELECT COUNT(*) FROM phone_marks WHERE kind = ? AND target = ?) WHERE id = ?`, kind, t, p.id)]);
  return { notice: kind === 'like' ? '' : on ? 'Reposted to your followers.' : 'Took it back.' };
}
async function erase(env, me, b, now) {
  const r = await sql(env, 'UPDATE posts SET deleted_at = ? WHERE id = ? AND who = ? AND deleted_at IS NULL', now, Number(b.id) || 0, me.id).run();
  return r.meta.changes ? { notice: 'Deleted.', go: { screen: 'feed' } } : no(LOST, 404);
}
// "Hide posts from X", named by the post (which works for a post with no name too) or by the person.
async function hide(env, me, b, now) {
  const p = b.id ? await sql(env, 'SELECT who, anon FROM posts WHERE id = ?', Number(b.id) || 0).first() : null, on = flag(b.on);
  const target = p ? (p.anon ? 'noname' : p.who) : String(b.who || ''); if (!target || target === me.id || (b.id && !p) || (target !== 'noname' && !mine(me, target))) return no(LOST, 404);
  const [ppl] = await ask(env, [target === 'noname' ? null : whoSql(env, [target])]), w = target === 'noname' ? null : folk(ppl)(target); if (w && w.lost) return no(LOST, 404);
  await markSql(env, me, 'hide', target, on, now).run();
  const whose = w ? 'posts from ' + w.name : 'posts with no name';
  return { notice: on ? 'You won’t see ' + whose + '.' : 'You’ll see ' + whose + ' again.', go: { screen: 'feed' } };
}
// Reports go to the staff desk. A chat is reported by the newest thing the other side said in it.
async function report(env, me, b, now) {
  const why = clean(b.why, 200) || null; let kind = 'post', item = 0;
  if (b.chat || b.text) {
    kind = 'text';
    const t = await sql(env, `SELECT t.id FROM texts t JOIN chat_members m ON m.chat_id = t.chat_id AND m.who = ?1 WHERE ${b.text ? 't.id' : 't.chat_id'} = ?2 AND t.who <> ?1 AND t.lost = 0 AND t.held IS NULL AND t.who NOT IN ('ear', 'heard') ORDER BY t.at DESC LIMIT 1`, me.id, b.text ? Number(b.text) || 0 : String(b.chat)).first();
    if (!t) return no('There’s nothing from them to report.', 404); item = t.id;
  } else {
    const p = await sql(env, 'SELECT id FROM posts WHERE id = ? AND at <= ?', Number(b.id) || 0, now).first(); if (!p) return no(LOST, 404); item = p.id;
  }
  // One report from one person each time staff have answered the last one.
  const r = await sql(env, `INSERT INTO phone_reports (kind, item, by_who, by_steam, why, at) SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE (SELECT COUNT(*) FROM phone_reports WHERE by_who = ?3 AND at > ?7) < 20
    ON CONFLICT (kind, item, by_who) DO UPDATE SET at = excluded.at, why = COALESCE(excluded.why, why), done_at = NULL, done_by = NULL, how = NULL WHERE done_at IS NOT NULL AND how = 'left'`, kind, item, me.id, me.sid, why, now, now - 36e5).run();
  if (!r.meta.changes && !await sql(env, 'SELECT 1 AS y FROM phone_reports WHERE kind = ? AND item = ? AND by_who = ?', kind, item, me.id).first()) return no(FAST, 429);
  return { notice: b.chat ? 'Reported. Staff will read this chat.' : 'Reported. Staff will look at it.' };
}
// A number they have: a contact's, or one that turned up in a chat of theirs (a text that never got there doesn't count).
const hasNumberSql = (env, me, who) => sql(env, `SELECT 1 AS y FROM chat_members a JOIN chat_members o ON o.chat_id = a.chat_id AND o.who = ?2
  WHERE a.who = ?1 AND (a.chat_id LIKE 'g:%' OR EXISTS (SELECT 1 FROM texts t WHERE t.chat_id = a.chat_id AND ${reaches.replace('?', '?1')})) LIMIT 1`, me.id, who);
// Follow an account or somebody from the city, or leave a candle under City Wire's story about a death.
async function follow(env, me, b, now) {
  const who = String(b.who || ''), [ppl] = await ask(env, [mine(me, who) && whoSql(env, [who])]); if (!who || who === me.id || !mine(me, who) || folk(ppl)(who).lost) return no('That profile isn’t there anymore.', 404);
  await markSql(env, me, 'follow', who, flag(b.on), now).run();
  return { go: { screen: 'wall', who } };
}
async function candle(env, me, b, now) {
  const p = await sql(env, "SELECT id, battle_id FROM posts WHERE id = ? AND who = 'city:wire' AND at <= ? AND removed_at IS NULL AND deleted_at IS NULL", Number(b.id) || 0, now).first();
  if (!p || !/^dead:/.test(p.battle_id || '')) return no('You can’t leave a candle there.');
  await markSql(env, me, 'candle', p.battle_id.slice(5), flag(b.on), now).run();
  return { go: { screen: 'post', id: p.id } };
}
async function mark(env, me, b, now) {
  if (me.knows && b.do !== 'block') return (b.do === 'follow' ? follow : candle)(env, me, b, now);
  const kind = b.do, who = String(b.who || ''), on = flag(b.on), call = await bookOf(env, me, [who]), w = who && who !== me.id ? call(who) : { lost: true };
  if (w.lost) return no('That profile isn’t there anymore.', 404);
  if (w.nobody) return no(kind === 'block' ? 'You can’t block this one. You can mute it instead.' : 'That profile isn’t there anymore.');
  if (kind === 'candle' && !w.dead) return no('That wall isn’t a memorial.');
  if (kind === 'block' && w.city) return no('They don’t text anyone. Hide their posts instead.');
  // Blocking is for numbers. Without this, blocking somebody from their wall would answer with a number they never gave out.
  if (kind === 'block' && !w.saved && !w.blocked && !await hasNumberSql(env, me, who).first()) return no('You don’t have their number. You can hide their posts instead.', 403);
  await markSql(env, me, kind, who, on, now).run();
  return { notice: kind === 'block' ? (on ? w.name + ' can’t text you now.' : w.name + ' can text you again.') : '', go: kind === 'block' ? null : { screen: 'wall', who } };
}
async function bio(env, me, b) {
  if (me.hush) return no(HUSHED, 403);
  const text = clean(b.text, BIO_MAX), words = (await env.DB.prepare('SELECT word FROM phone_words').all()).results;
  if (wordHit(words.map(w => w.word), text)) return no('Staff don’t allow one of those words.');
  await sql(env, me.knows ? 'UPDATE murmur_accounts SET bio = ? WHERE id = ?' : 'UPDATE phones SET bio = ? WHERE char_id = ?', text, me.id).run(); me.bio = text; if (me.phone) me.phone.acc.bio = text;
  return { notice: 'Saved.', go: { screen: 'wall', who: me.id } };
}

// A text, a place, somebody's number or a post, sent to a person or a group.
async function send(env, me, b, now) {
  if (me.hush) return no(HUSHED, 403);
  const c = await chatOf(env, me, b); if (c.error) return c;
  if (Object.hasOwn(CHATS, c.who)) return toNobody(env, me, b, c, now);
  const kind = b.do, tap = tapOf(b), card = kind === 'card' ? String(b.card || me.id) : '';
  const [words, zone, them, mine, book, shared] = await ask(env, [
    sql(env, 'SELECT word FROM phone_words'), kind === 'place' ? zoneSql(env, b) : null,
    c.who && sql(env, `SELECT c.status, p.settings, EXISTS (SELECT 1 FROM phone_marks WHERE owner = p.char_id AND kind = 'block' AND target = ?1) AS shut, EXISTS (SELECT 1 FROM contacts WHERE owner = p.char_id AND who = ?1) AS knows,
        EXISTS (SELECT 1 FROM texts WHERE chat_id = ?2 AND who = p.char_id) AS spoke FROM phones p JOIN characters c ON c.id = p.char_id WHERE p.char_id = ?3`, me.id, c.id, c.who),
    c.who && sql(env, "SELECT 1 AS y FROM phone_marks WHERE owner = ? AND kind = 'block' AND target = ?", me.id, c.who),
    card && card !== me.id && sql(env, 'SELECT p.name FROM contacts k JOIN phones p ON p.char_id = k.who WHERE k.owner = ? AND k.who = ?', me.id, card),
    kind === 'share' && sql(env, `SELECT p.id, p.head, p.text, p.anon, COALESCE(a.name, f.name) AS name, p.who FROM posts p LEFT JOIN phones f ON f.char_id = p.who LEFT JOIN murmur_accounts a ON a.id = p.who WHERE p.id = ? AND p.at <= ? AND p.removed_at IS NULL AND p.deleted_at IS NULL AND p.held IS NULL AND ${world(me.knows)}`, Number(b.id) || 0, now)
  ]);
  if (c.who && (!them.length || them[0].status === 'dead' || them[0].status === 'retired')) return no('This number is out of service.');
  if (mine.length) return no('You blocked them. Unblock them first.');
  let text, extra = null, as = kind;
  if (kind === 'text') text = clean(b.text, TEXT_MAX);
  else if (kind === 'place') { text = placeIn(b, zone); extra = /^-?[\d.]{1,12}(,-?[\d.]{1,12}){1,2}$/.test(String(b.spot || '')) ? String(b.spot) : null; }
  else if (kind === 'card') { if (card !== me.id && !book.length) return no('They’re not in your contacts.', 404); text = card === me.id ? me.name : book[0].name; extra = card; }
  else { const p = shared[0]; if (!p) return no(LOST, 404); as = 'post'; text = (p.anon ? 'No name' : isCity(p.who) ? CITY[p.who].name : p.name || 'Somebody') + ': ' + short(p.head || p.text, 160); extra = String(p.parent || p.id); }
  if (!text) return no(kind === 'place' ? 'Which place?' : 'Write something first.', 400);
  const t = them[0] || {}, lost = c.who && (t.shut || (settingsOf(t.settings).from === 'known' && !t.knows && !t.spoke)) ? 1 : 0, held = wordHit(words.map(w => w.word), text) || null;
  const got = await ask(env, [
    ...(c.made ? [] : [sql(env, 'INSERT OR IGNORE INTO chats (id, name, made_by, made_at, last_at) VALUES (?, NULL, ?, ?, ?)', c.id, me.id, now, now)].concat([me.id, c.who].map(w => sql(env, 'INSERT OR IGNORE INTO chat_members (chat_id, who) VALUES (?, ?)', c.id, w)))),
    sql(env, `INSERT OR IGNORE INTO texts (chat_id, who, steamid, at, kind, text, extra, lost, held, tap) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM texts WHERE steamid = ? AND at > ?) < 25`, c.id, me.id, me.sid, now, as, text, extra, lost, held, tap, me.sid, now - 6e4),
    sql(env, 'UPDATE chats SET last_at = ? WHERE id = ?', now, c.id), sql(env, 'UPDATE chat_members SET read_at = MAX(read_at, ?) WHERE chat_id = ? AND who = ?', now, c.id, me.id),
    held && caughtSql(env, 'text', 'texts', me.id, tap, held, now),
    sql(env, 'SELECT id FROM texts WHERE who = ? AND tap = ?', me.id, tap)
  ]);
  if (!got[got.length - 1].length) return no(FAST, 429);
  return { notice: kind === 'share' ? 'Sent.' : '', go: { screen: 'chat', chat: c.id } };
}
// A text to their contact, who asks around. The other chat is only for reading.
async function toNobody(env, me, b, c, now) {
  if (c.who !== 'ear') return no('Nobody reads this one. It’s only what you’ve heard about people.');
  const text = b.do === 'text' ? clean(b.text, TEXT_MAX) : ''; if (!text) return no(b.do === 'text' ? 'Write something first.' : 'Send them a name instead.', 400);
  return await askEar(env, me, text, tapOf(b), now) ? { notice: '', go: { screen: 'chat', chat: c.id } } : no(FAST, 429);
}
// A new group, from people in their contacts. Anyone who blocked them, or only takes texts from contacts, isn't added.
async function group(env, me, b, now) {
  if (me.hush) return no(HUSHED, 403);
  const ids = uniq([].concat(typeof b.who === 'string' ? b.who.split(/[|,]/) : b.who || []).map(String)).filter(w => w !== me.id).slice(0, GROUP_MAX - 1), name = clean(b.name, 30), id = 'g:' + newId(); if (!ids.length) return no('Pick who’s in it.', 400);
  const [ok, words, lately] = await ask(env, [
    sql(env, `SELECT k.who, p.settings, EXISTS (SELECT 1 FROM phone_marks WHERE owner = k.who AND kind = 'block' AND target = ?1) AS shut, EXISTS (SELECT 1 FROM contacts WHERE owner = k.who AND who = ?1) AS knows
       FROM contacts k JOIN phones p ON p.char_id = k.who JOIN characters c ON c.id = k.who AND ${OPEN} WHERE k.owner = ?1 AND k.who IN (${ids.map((_, i) => '?' + (i + 2)).join(',')})`, me.id, ...ids),
    sql(env, 'SELECT word FROM phone_words'), sql(env, 'SELECT COUNT(*) AS n FROM chats WHERE made_by = ? AND made_at > ?', me.id, now - 864e5)
  ]);
  const inn = ok.filter(r => !r.shut && (settingsOf(r.settings).from !== 'known' || r.knows)); if (!inn.length) return no('None of them can be added to a group.');
  if (wordHit(words.map(w => w.word), name)) return no('Staff don’t allow one of those words.');
  if (lately[0].n >= 20) return no(FAST, 429);
  await env.DB.batch([sql(env, 'INSERT INTO chats (id, name, made_by, made_at, last_at) VALUES (?, ?, ?, ?, ?)', id, name || null, me.id, now, now)]
    .concat([me.id, ...inn.map(r => r.who)].map(w => sql(env, 'INSERT INTO chat_members (chat_id, who, joined_at, read_at) VALUES (?, ?, ?, ?)', id, w, now, now))));
  return { notice: inn.length < ids.length ? count(ids.length - inn.length, 'person', 'people') + ' couldn’t be added.' : '', go: { screen: 'chat', chat: id } };
}
async function leave(env, me, b, now) {
  const c = await chatOf(env, me, { chat: b.chat || '-' }); if (c.error) return c;
  if (c.who) return no('Only a group can be left. You can block a number instead.');
  await sql(env, 'UPDATE chat_members SET left_at = ? WHERE chat_id = ? AND who = ?', now, c.id, me.id).run();
  return { notice: 'You left ' + (c.name || 'the group') + '.', go: { screen: 'texts' } };
}
async function mute(env, me, b) {
  const c = await chatOf(env, me, { chat: b.chat || '-' }), on = flag(b.on); if (c.error) return c;
  await sql(env, 'UPDATE chat_members SET muted = ? WHERE chat_id = ? AND who = ?', on ? 1 : 0, c.id, me.id).run();
  return { notice: on ? 'Muted. You’ll still get the texts.' : 'Not muted anymore.' };
}

// A number that's handed over pops up on their phone (its `at` is new), but not again for the same one within the hour.
const keepSql = (env, owner, who, name, met, how, now) => sql(env, `INSERT INTO contacts (owner, who, name, met, how, at) VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT (owner, who) DO UPDATE SET name = COALESCE(excluded.name, name), met = COALESCE(met, excluded.met), at = CASE WHEN excluded.how = 'given' AND (how <> 'given' OR at < excluded.at - 3600000) THEN excluded.at ELSE at END, how = excluded.how`, owner, who, name || null, met || null, how, now);
// Save a number: typed in, or one that came in a text.
async function save(env, me, b, now) {
  const name = clean(b.name, NAME_MAX); let who = String(b.who || ''), how = 'card';
  if (!who) {
    if (!readNumber(b.number)) return no('That’s not a whole number. They look like (555) 012-3456.', 400);
    who = await byNumber(env, b.number); how = 'typed'; if (!who) return no('That number isn’t in service.', 404);
  }
  if (who === me.id) return no('That’s your own number.');
  if (how === 'card' && !await sql(env, `SELECT 1 AS y FROM chat_members m JOIN texts t ON t.chat_id = m.chat_id WHERE m.who = ?1 AND ((t.kind = 'card' AND t.extra = ?2) OR t.who = ?2) AND t.lost = 0 LIMIT 1`, me.id, who).first()) return no('You don’t have their number.', 403);
  if ((await sql(env, 'SELECT COUNT(*) AS n FROM contacts WHERE owner = ?', me.id).first()).n >= 400) return no('Your contacts are full.');
  await keepSql(env, me.id, who, name, null, how, now).run();
  return { notice: 'Saved.', go: { screen: 'person', who } };
}
async function editContact(env, me, b) {
  const who = String(b.who || ''), gone = b.do === 'forget', [w] = (await sql(env, 'SELECT COALESCE(k.name, p.name) AS name FROM contacts k JOIN phones p ON p.char_id = k.who WHERE k.owner = ? AND k.who = ?', me.id, who).all()).results;
  if (!w) return no('They’re not in your contacts.', 404);
  await (gone ? sql(env, 'DELETE FROM contacts WHERE owner = ? AND who = ?', me.id, who) : sql(env, 'UPDATE contacts SET name = ? WHERE owner = ? AND who = ?', clean(b.name, NAME_MAX) || null, me.id, who)).run();
  return gone ? { notice: w.name + ' is gone from your contacts.', go: { screen: 'contacts' } } : { notice: 'Saved.', go: { screen: 'person', who } };
}
// Hand a number over in person: their own, or one from their contacts. The game says who is standing there (`to`, SteamIDs) and where.
async function give(env, me, b, now) {
  const to = uniq([].concat(b.to || []).flatMap(x => String(x).split(/[|,]/))).filter(s => /^7656119\d{10}$/.test(s) && s !== me.sid).slice(0, 20), who = String(b.who || me.id); if (!to.length) return no('Nobody’s near enough.', 400);
  const [heroes, zone, book] = await ask(env, [
    sql(env, `SELECT c.id, c.steamid, json_extract(c.data, '$.id') AS ident, json_extract(c.data, '$.adv') AS adv, p.number, EXISTS (SELECT 1 FROM phone_marks WHERE owner = c.id AND kind = 'block' AND target = ?) AS shut FROM characters c LEFT JOIN phones p ON p.char_id = c.id
       WHERE c.steamid IN (${holes(to)}) AND ${OPEN} AND (c.status = 'approved' OR p.char_id IS NOT NULL)`, me.id, ...to),
    zoneSql(env, b), who !== me.id && sql(env, 'SELECT COALESCE(k.name, p.name) AS name FROM contacts k JOIN phones p ON p.char_id = k.who WHERE k.owner = ? AND k.who = ?', me.id, who)
  ]);
  if (who !== me.id && !book.length) return no('They’re not in your contacts.', 404);
  const get = heroes.filter(h => h.id !== who); if (!get.length) return no('They don’t have a phone yet.');
  const fresh = get.filter(h => !h.number); if (fresh.length) await givePhones(env, fresh.map(h => ({ id: h.id, steamid: h.steamid, name: nameIn(h.ident) })), now);
  const met = placeIn(b, zone), send_ = get.filter(h => !h.shut);
  if (send_.length) await env.DB.batch(send_.map(h => keepSql(env, h.id, who, null, met && cap(met), 'given', now)));
  // Somebody Well-informed may have heard of whoever this is. That mustn't stop the number from getting there.
  if (who === me.id) for (const h of send_) if (has({ adv: advIn(h.adv) }, 'Well-informed')) try { await meet(env, h.id, me.id, now); } catch (e) { console.error('Nothing heard about ' + me.id, e); }
  const call = await bookOf(env, me, get.map(h => h.id)), one = get.length === 1 && !call(get[0].id).stranger ? call(get[0].id).name : '';
  return { notice: (one ? one + ' has ' : get.length === 1 ? 'They have ' : count(get.length, 'person has ', 'people have ')) + (who === me.id ? 'your number' : book[0].name + '’s number') + ' now.' };
}
async function set(env, me, b) {
  const id = String(b.id || ''), v = String(b.value ?? ''), list = Object.hasOwn(SETTINGS, id) ? SETTINGS[id][1] : null;
  if (!list || !(list.some(o => o[0] === v) || (id === 'photo' && PIC.test(v)))) return no('That’s not one of the choices.', 400);
  me.set[id] = v;
  await sql(env, 'UPDATE phones SET settings = ? WHERE char_id = ?', JSON.stringify(me.set), me.id).run();
  return { go: { screen: 'settings' } };
}

// The taps that are made as the account. The ones in NEEDS don't work without one: they lead to the rules instead. Sending a friend
// a story from the news works, it's only a text.
const AS_ACCOUNT = new Set(['post', 'reply', 'like', 'repost', 'delete', 'hide', 'follow', 'candle', 'bio']), NEEDS = new Set([...AS_ACCOUNT, 'share', 'report']);
const TAPS = { accept, username: pickName, post: write, reply: write, like: tapPost, repost: tapPost, delete: erase, hide, report, follow: mark, candle: mark, block: mark, bio, text: send, place: send, card: send, share: send, group, leave, mute, save, rename: editContact, forget: editContact, give, set, ...JOB_TAPS, ...SOS_TAPS };
export const TAP_NAMES = Object.keys(TAPS);
// One tap, answered with the screen the game asked for (`show`), or the one it leads to.
export async function tap(env, me, b, now) {
  if (!Object.hasOwn(TAPS, b.do)) return no('There’s no tap called that. The taps are ' + TAP_NAMES.join(', ') + '.', 400);
  const show = b.show && typeof b.show === 'object' ? b.show : {}, ask_ = Object.keys(show).some(k => k !== 'murmur') ? show : null; if (b.do === 'accept' || b.do === 'username' || String(b.murmur) === '1' || String(show.murmur) === '1') me.knows = true;
  if (me.knows && NEEDS.has(b.do) && !(me.acc && me.acc.name) && !(b.do === 'report' && (b.chat || b.text)) && !(b.do === 'share' && await isStory(env, b.id, now, true))) return view(env, me, { screen: 'feed' }, now);
  const r = await TAPS[b.do](env, me.knows && AS_ACCOUNT.has(b.do) ? masked(me) : me, b, now);
  const to = r.error ? ask_ : ask_ && !(ask_.screen === 'chat' && !ask_.chat && r.go) ? ask_ : r.go || ask_;
  const at = Math.max(now, Date.now()), v = await view(env, me, to || {}, at, r);
  return v.error && !r.error && r.go && to !== r.go ? view(env, me, r.go, at, r) : v;     // like the page of a post they just deleted
}

/* ---------- what's new, for everyone ---------- */
const SETTLE = 2000, MOST = 100;      // rows this fresh may still be landing, so they wait for the next call
// The game asks once every 10 or 15 seconds, for everybody at once: what to pop up on whose phone since `mark`.
// knows: the game has the screens for accounts. Then somebody without one hears nothing from Murmur.
export async function whatsNew(env, mark, now, knows) {
  await loadCity(env, now); const top = now - SETTLE; if (!(mark > 0)) return { mark: top, more: false, rows: [] };
  const since = Math.max(mark, top - 36e5); if (since >= top) return { mark, more: false, rows: [] };
  // Written as a question about one hero, not a join: a join has SQLite look at every hero there is whenever something is new.
  const live = "AND (SELECT c.status FROM characters c WHERE c.id = f.char_id) NOT IN ('retired', 'dead')";
  const [txt, tag, num, hired, worked] = await ask(env, [
    sql(env, `SELECT t.id, t.chat_id, t.who, t.kind, t.text, t.at, f.steamid, f.settings, k.who AS known, k.name AS called, s.name AS sender, s.number, h.name AS title
       FROM texts t JOIN chats h ON h.id = t.chat_id JOIN chat_members m ON m.chat_id = t.chat_id AND m.who <> t.who AND m.left_at IS NULL AND m.muted = 0 AND t.at > m.read_at JOIN phones f ON f.char_id = m.who
       LEFT JOIN contacts k ON k.owner = m.who AND k.who = t.who LEFT JOIN phones s ON s.char_id = t.who
       WHERE t.at > ? AND t.at <= ? ${live} AND t.lost = 0 AND t.held IS NULL AND t.removed_at IS NULL AND NOT EXISTS (SELECT 1 FROM phone_marks b WHERE b.owner = m.who AND b.kind = 'block' AND b.target = t.who) ORDER BY t.at, t.id LIMIT ${MOST + 1}`, since, top),
    sql(env, `SELECT g.kind, g.at, p.id, p.parent, p.who, p.anon, p.head, p.text, f.steamid, f.settings, COALESCE(a.name, s.name) AS sender FROM post_tags g JOIN posts p ON p.id = g.post_id
       JOIN phones f ON f.char_id = CASE WHEN g.who LIKE 'm:%' THEN (SELECT char_id FROM murmur_accounts WHERE id = g.who) ELSE g.who END LEFT JOIN phones s ON s.char_id = p.who LEFT JOIN murmur_accounts a ON a.id = p.who
       WHERE g.at > ? AND g.at <= ? ${live} AND ${world(knows)}${knows ? ' AND EXISTS (SELECT 1 FROM murmur_accounts y WHERE y.char_id = f.char_id AND y.name IS NOT NULL)' : ''} AND p.removed_at IS NULL AND p.deleted_at IS NULL AND p.held IS NULL AND NOT EXISTS (SELECT 1 FROM phone_marks h WHERE h.owner IN (g.who, (SELECT id FROM murmur_accounts WHERE char_id = g.who)) AND h.kind = 'hide' AND h.target = CASE WHEN p.anon = 1 THEN 'noname' ELSE p.who END) ORDER BY g.at, p.id LIMIT ${MOST + 1}`, since, top),
    sql(env, `SELECT k.who, k.met, k.at, f.steamid, s.name AS sender FROM contacts k JOIN phones f ON f.char_id = k.owner JOIN phones s ON s.char_id = k.who WHERE k.at > ? AND k.at <= ? ${live} AND k.how = 'given' ORDER BY k.at LIMIT ${MOST + 1}`, since, top),
    ...newsSql(env, since, top, MOST)
  ]);
  // A full list stops short of its last moment, so nothing that happened at the same time is split between two answers.
  const stop = Math.min(...[txt, tag, num, hired, worked].map(l => l.length > MOST ? l[MOST].at - 1 : top)), end = stop > since ? stop : top, upTo = l => l.filter(r => r.at <= end);
  const DID = { story: 'put you in a story', reply: 'replied to you', mention: 'mentioned you', talk: 'is talking about you' };
  const rows = upTo(txt).filter(r => settingsOf(r.settings).texts !== '0').map(r => {
    const from = Object.hasOwn(CHATS, r.who) ? CHATS[r.who].name : r.known ? r.called || r.sender : r.number, group = r.chat_id.startsWith('g:');
    return { steamid: r.steamid, app: 'texts', id: 'x' + r.id, title: group ? r.title || 'Group text' : from, text: short((group ? from + ': ' : '') + gist(r), 90), screen: 'chat', open: r.chat_id, at: r.at };
  }).concat(upTo(tag).filter(r => settingsOf(r.settings).murmur !== '0').map(r => ({ steamid: r.steamid, app: 'murmur', id: 'm' + r.id, title: (r.anon ? 'No name' : isCity(r.who) ? CITY[r.who].name : r.sender || 'Somebody') + ' ' + DID[r.kind], text: short(r.head || r.text, 90), screen: 'post', open: r.parent || r.id, at: r.at })),
    upTo(num).map(r => ({ steamid: r.steamid, app: 'contacts', id: 'c' + r.who + r.at, title: 'New contact', text: r.sender + ' is in your contacts now.', screen: 'person', open: r.who, at: r.at })), newsRows(upTo(hired), upTo(worked))).sort((a, b) => a.at - b.at);
  return { mark: end, more: end < top, rows };
}
