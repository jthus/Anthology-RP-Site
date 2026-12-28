// What people in the city know about somebody, and who can find it out: the Contacts and Well-informed advantages. Both answer by
// text, from a chat that belongs to nobody (CHATS). Only what anybody could know is ever told: a job, City Wire's stories, an opinion
// they tell everybody, how long they've been around. Nothing here touches a sheet's secrets.
import { newId, die, SHEET, RULES, withServerFacts } from './server.js';
import { placeOf } from './jobs.js';

export const KNOWN = {
  minute: 60 * 1000,          // how long the answer takes with Contacts
  again: 60 * 60 * 1000,      // asking about the same person once more takes the usual time
  scene: 60 * 60 * 1000,      // how long Beginner's Luck lasts. The rulebook says a scene, and the game can't tell when one ends
  dc: 10                      // the roll. One thing for reaching it, and one more for every 5 over
};
// The two chats with nobody at the other end. id: who it is with, as a text's "who".
export const CHATS = {
  ear: { adv: 'Contacts', name: 'Your contact', tint: '#5b6b3f', hello: 'You need to know something about somebody? Send me their name.' },
  heard: { adv: 'Well-informed', name: 'What you’ve heard', tint: '#4d5f7a', hello: '' }
};
export const chatWith = (id, me) => 'd:' + [id, me].sort().join(':');
const sql = (env, text, ...args) => env.DB.prepare(text).bind(...args);
const parse = t => { try { return JSON.parse(t) || {}; } catch { return {}; } };
export const has = (data, n) => ((data && data.adv) || []).some(a => a && a.n === n);

/* ---------- Beginner's Luck ---------- */
const BATTLE = new Set(['Close Combat', 'Ranged Combat']);
const keyOf = s => s.s ? s.n + ': ' + s.s : s.n;
// The skills it could be used on: the ones with 4 steps of training or fewer. bonus: what the skill would come to.
export const barely = skills => (skills || []).filter(s => !BATTLE.has(s.n) && s.r <= 4).map(s => ({ key: keyOf(s), name: keyOf(s), bonus: s.total - s.r + 5 }));
// The skills it's on right now: {key: until}.
export const liftedOn = (row, now) => Object.fromEntries(Object.entries(parse(row && row.skill_up)).filter(([, until]) => until > now));
// Gives those skills their 5 steps, in what the sheet calculator worked out.
export function lift(c, row, now = Date.now()) {
  const on = liftedOn(row, now);
  if (!Object.keys(on).length) return c;
  return { ...c, skills: (c.skills || []).map(s => on[keyOf(s)] && s.r < 5 ? { ...s, total: s.total - s.r + 5, r: 5 } : s) };
}
const bonusOf = (c, n) => { const s = (c.skills || []).find(x => x.n === n && !x.s); return s ? s.total : 0; };

/* ---------- what's known ---------- */
const STANCE = {
  same: 'They think mutants are people like anybody else', quiet: 'They’re fine with mutants who keep it to themselves', scared: 'They’re scared of mutants', out: 'They think mutants don’t belong here'
};
// What anybody could find out about this character, the easiest first. Somebody with an alias keeps their own life to themself:
// people know the alias, so nobody hears where the person behind it works.
async function factsOf(env, id, now) {
  const [who, news] = (await env.DB.batch([
    sql(env, 'SELECT c.kind, c.status, c.data, j.place, p.created_at AS since FROM characters c LEFT JOIN job_posts j ON j.char_id = c.id LEFT JOIN phones p ON p.char_id = c.id WHERE c.id = ?', id),
    sql(env, `SELECT p.head, COUNT(*) OVER () AS n FROM post_tags g JOIN posts p ON p.id = g.post_id
      WHERE g.who = ? AND g.kind = 'story' AND p.who = 'city:wire' AND p.at <= ? AND p.head IS NOT NULL AND p.removed_at IS NULL AND p.deleted_at IS NULL AND p.held IS NULL ORDER BY p.at DESC LIMIT 1`, id, now)
  ])).map(r => r.results || []);
  const r = who[0]; if (!r) return [];
  const data = parse(r.data), ident = data.id || {}, alias = String(ident.hero || '').trim(), own = String(ident.name || ident.first || ident.last || '').trim(), hidden = !!alias && !!own && alias !== own && ident.identity !== 'public';
  const h = r.kind === 'human' && data.human || {}, days = r.since ? (now - r.since) / 864e5 : 0, place = r.place && placeOf(r.place), out = [];
  if (place && !hidden && r.status !== 'dead') out.push('They have a job at ' + place.at + '.');
  if (news[0]) out.push('City Wire wrote about them' + (news[0].n > 2 ? ' ' + news[0].n + ' times' : news[0].n > 1 ? ' twice' : '') + (news[0].n > 1 ? '. The last one was “' : ': “') + news[0].head + '”.');
  if (h.loud === 'any' && STANCE[h.stance]) out.push(STANCE[h.stance] + ', and they tell anybody who asks.');
  if (r.since && r.status !== 'dead') out.push(days < 7 ? 'They haven’t been around for long, less than a week.' : 'They’ve been around for ' + (days < 14 ? 'about a week.' : days < 60 ? 'about ' + Math.round(days / 7) + ' weeks.' : 'about ' + Math.round(days / 30.4) + ' months.'));
  return out;
}
// A roll for what somebody finds out. asked: the row of the character who asks. skills: which ones, the best counts.
function rollFor(asked, skills, now) {
  const c = lift(SHEET.compute(withServerFacts(asked, parse(asked.data)), RULES), asked, now), name = skills.slice().sort((a, b) => bonusOf(c, b) - bonusOf(c, a))[0];
  const tired = Number(parse(asked.injury).fatigue) >= 2 ? 2 : 0, bonus = bonusOf(c, name) - tired, d20 = die(20), total = d20 + bonus;
  return { skill: name, d20, bonus, dc: KNOWN.dc, total, degrees: total >= KNOWN.dc ? 1 + Math.floor((total - KNOWN.dc) / 5) : 0 };
}
const rolled = (env, now, kind, by, to, until, data) => sql(env, 'INSERT INTO hero_rolls (id, at, kind, char_id, target_id, until, data) VALUES (?, ?, ?, ?, ?, ?, ?)', newId(), now, kind, by, to, until, JSON.stringify(data));

/* ---------- the chats ---------- */
// One text from somebody who isn't anybody. It can be a little ahead: nothing shows a text before its time.
const textSql = (env, id, me, at, text, tap) => sql(env, 'INSERT OR IGNORE INTO texts (chat_id, who, at, kind, text, tap) VALUES (?, ?, ?, \'text\', ?, ?)', chatWith(id, me), id, at, text, tap || newId());
const openSql = (env, id, me, now) => [
  sql(env, 'INSERT OR IGNORE INTO chats (id, name, made_by, made_at, last_at) VALUES (?, NULL, ?, ?, ?)', chatWith(id, me), me, now, now),
  sql(env, 'INSERT OR IGNORE INTO chat_members (chat_id, who) VALUES (?, ?)', chatWith(id, me), me)
];
const lastSql = (env, id, me, at) => sql(env, 'UPDATE chats SET last_at = MAX(last_at, ?) WHERE id = ?', at, chatWith(id, me));
// Somebody with Contacts finds the chat on their phone the first time they open their texts.
export async function openEar(env, me, now) {
  await env.DB.batch([...openSql(env, 'ear', me.id, now), textSql(env, 'ear', me.id, now, CHATS.ear.hello, 'hello:' + me.id), lastSql(env, 'ear', me.id, now)]);
}

const whole = (text, n) => new RegExp('(^|[^\\p{L}\\p{N}])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}])', 'iu').test(text);
// Who a text is about: a full name in it, else a first name only one person has. {id, name}, or {many: name}, or null.
async function meant(env, text) {
  const low = text.toLowerCase(), rows = (await sql(env, `SELECT p.char_id AS id, p.name FROM phones p JOIN characters c ON c.id = p.char_id AND c.status <> 'retired'
    WHERE length(p.name) > 1 AND (instr(?1, lower(p.name)) > 0 OR instr(' ' || ?1 || ' ', ' ' || lower(substr(p.name, 1, instr(p.name || ' ', ' ') - 1)) || ' ') > 0) LIMIT 60`, low).all()).results || [];
  const full = rows.filter(r => whole(text, r.name)).sort((a, b) => b.name.length - a.name.length);
  if (full.length) return full[0];
  const first = r => r.name.split(' ')[0], some = rows.filter(r => first(r).length > 2 && whole(text, first(r)));
  return some.length > 1 ? { many: first(some[0]) } : some[0] || null;
}
// A text to the contact. The answer comes a minute later.
export async function askEar(env, me, text, tap, now) {
  const mine = sql(env, `INSERT OR IGNORE INTO texts (chat_id, who, steamid, at, kind, text, tap) SELECT ?, ?, ?, ?, 'text', ?, ? WHERE (SELECT COUNT(*) FROM texts WHERE steamid = ? AND at > ?) < 25`, chatWith('ear', me.id), me.id, me.sid, now, text, tap, me.sid, now - 6e4);
  const sent = (await env.DB.batch([mine, sql(env, 'UPDATE chat_members SET read_at = MAX(read_at, ?) WHERE chat_id = ? AND who = ?', now, chatWith('ear', me.id), me.id)]))[0].meta.changes;
  if (!sent) return !!await sql(env, 'SELECT 1 AS y FROM texts WHERE who = ? AND tap = ?', me.id, tap).first();
  const say = (line, at = now + 1) => env.DB.batch([textSql(env, 'ear', me.id, at, line), lastSql(env, 'ear', me.id, at)]);
  const row = await sql(env, 'SELECT * FROM characters WHERE id = ?', me.id).first();
  if (!has(parse(row.data), 'Contacts')) { await say('Sorry, I can’t help you anymore.'); return true; }
  const x = await meant(env, text);
  if (!x) { await say('I don’t know who you mean. What’s their full name?'); return true; }
  if (x.many) { await say('There’s more than one ' + x.many + '. What’s the full name?'); return true; }
  if (x.id === me.id) { await say('That’s you.'); return true; }
  if (await sql(env, "SELECT 1 AS y FROM hero_rolls WHERE char_id = ? AND target_id = ? AND kind = 'ask' AND until > ?", me.id, x.id, now).first()) { await say('I already asked around about ' + x.name + '. Try me again in an hour.'); return true; }
  const r = rollFor(row, ['Investigation'], now), got = r.degrees ? (await factsOf(env, x.id, now)).slice(0, r.degrees) : [];
  const line = !r.degrees ? 'Nobody I asked knows anything about ' + x.name + '.' : got.length ? 'I asked around about ' + x.name + '. ' + got.join(' ') : 'People know ' + x.name + ' by name, but nobody had anything to tell me.';
  await env.DB.batch([rolled(env, now, 'ask', me.id, x.id, now + KNOWN.again, { by: me.sid, roll: r, lines: [line] }), textSql(env, 'ear', me.id, now + 1, 'Give me a minute.'), textSql(env, 'ear', me.id, now + KNOWN.minute, line), lastSql(env, 'ear', me.id, now + KNOWN.minute)]);
  return true;
}
// Well-informed: somebody meets a character for the first time (once for the two of them, ever). It goes in a chat of its own,
// so they can read it again. by: the one with the advantage. Gives the line, or '' when there's nothing to roll.
export async function meet(env, by, to, now) {
  if (by === to) return '';
  const [mine, other, was] = (await env.DB.batch([
    sql(env, "SELECT * FROM characters WHERE id = ? AND status = 'approved'", by), sql(env, 'SELECT name FROM phones WHERE char_id = ?', to),
    sql(env, "SELECT 1 AS y FROM hero_rolls WHERE char_id = ? AND target_id = ? AND kind = 'heard' LIMIT 1", by, to)
  ])).map(r => (r.results || [])[0]);
  if (!mine || !other || was || !has(parse(mine.data), 'Well-informed')) return '';
  const r = rollFor(mine, ['Investigation', 'Persuasion'], now), got = r.degrees ? (await factsOf(env, to, now)).slice(0, r.degrees) : [];
  const line = other.name + ': ' + (!r.degrees ? 'you’ve never heard of them.' : got.length ? 'you’ve heard of them. ' + got.join(' ') : 'you’ve heard the name, but that’s all.');
  await env.DB.batch([rolled(env, now, 'heard', by, to, null, { by: mine.steamid, roll: r, lines: [line] }), ...openSql(env, 'heard', by, now), textSql(env, 'heard', by, now, line, 'heard:' + by + ':' + to), lastSql(env, 'heard', by, now)]);
  return line;
}
