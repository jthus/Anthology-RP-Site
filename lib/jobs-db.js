// Jobs and the bank, the database part. Who works where, who waits for a post, shifts, and the money they bring in.
// The phone's Jobs and Bank apps are drawn here (lib/phone-db.js hands them their screens and taps).
//   job_posts   one row for whoever has a job: one job each            job_waits   one row for whoever stands in a line: one line each
//   shifts      every shift ever worked. ended_at is empty while it's on. at most one of those for each character
//   money       every dollar in or out, never changed or deleted. What somebody has is the sum of it
//   job_log     every time somebody was hired, moved, quit or was let go
import { clean, tintOf, initial, clockOf, dayWord } from './phone.js';
import { RULES, PLACES, PLANS, placeOf, dollars, minutes, payFor, postsEach, dayOf, nth } from './jobs.js';
import { atStation, radioRow } from './radio-db.js';
import { staffDid, nameOf } from './staff-log.js';
import { player } from './server.js';

const sql = (env, text, ...args) => env.DB.prepare(text).bind(...args);
const no = (error, status = 409) => ({ error, status });
const run = async (env, list) => { for (let i = 0; i < list.length; i += 80) await env.DB.batch(list.slice(i, i + 80)); };
const parse = (s, d) => { try { return JSON.parse(s) || d; } catch { return d; } };

/* ---------- shifts ---------- */
// Ends one shift and pays for it. Nothing happens twice: only an open shift is ended, and each one can be paid only once.
// lost: time they were away from work, which isn't paid. Whoever is away right now has worked until they left.
// seen = 0: the game still has to show them what it paid (see paid).
function closeSql(env, s, end, how, now) {
  if (s.away_at) end = Math.min(end, s.away_at);
  const full = Math.round((s.due - s.at - s.lost) / 6e4), m = Math.max(0, Math.min(full, Math.floor((end - s.at - s.lost) / 6e4))), at = Math.max(s.at, Math.min(end, s.due));
  return [
    sql(env, 'UPDATE shifts SET ended_at = ?, mins = ?, pay = ?, how = ?, settled_at = ?, seen = 0 WHERE id = ? AND ended_at IS NULL', at, m, payFor(s.had, m), m >= full ? 'done' : how, now, s.id),
    sql(env, `INSERT OR IGNORE INTO money (char_id, at, amount, kind, who, note, ref) SELECT char_id, ended_at, pay, 'pay', place, 'Shift, ' || mins || CASE mins WHEN 1 THEN ' minute' ELSE ' minutes' END, 'shift:' || id FROM shifts WHERE id = ? AND ended_at IS NOT NULL AND pay > 0`, s.id)
  ];
}
// When somebody whose clock stands still is clocked out: a while after they walked out of work, and sooner once they've left the game.
const backBy = s => Math.min(s.away_at ? s.away_at + RULES.away * 6e4 : Infinity, s.off_at ? s.off_at + RULES.gone * 6e4 : Infinity);
// Shifts that ran their full time end by themselves, whether or not anybody looks. So do those of people who left and didn't come back.
// The game server can go down without a word. Then everybody at work stopped working when it was last heard from, and nobody is paid
// for a shift that ran out while there was no game.
async function settle(env, now) {
  const quiet = "(SELECT at FROM site_facts WHERE id = 'game_heard' AND at < ?)", before = now - RULES.silent * 6e4;
  const [, { results }] = await env.DB.batch([
    sql(env, `UPDATE shifts SET away_at = COALESCE(away_at, MAX(at, ${quiet})), off_at = MAX(at, ${quiet}) WHERE ended_at IS NULL AND off_at IS NULL AND (away_at IS NOT NULL OR due > ${quiet}) AND ${quiet} IS NOT NULL`, before, before, before, before),
    sql(env, 'SELECT * FROM shifts WHERE ended_at IS NULL AND (due <= ? OR away_at IS NOT NULL)', now)
  ]);
  const over = results.filter(s => s.away_at ? backBy(s) <= now : s.due <= now);
  if (over.length) await run(env, over.flatMap(s => closeSql(env, s, s.due, s.off_at ? 'left' : 'walked off', now)));
  return over.length;
}
// The game has just been heard from. What it didn't say before is settled first.
export async function heard(env, now) {
  const r = await sql(env, "SELECT at FROM site_facts WHERE id = 'game_heard'").first(); if (r && r.at > now - 30000) return;
  await settle(env, now);
  await sql(env, "INSERT INTO site_facts (id, at) VALUES ('game_heard', ?1) ON CONFLICT (id) DO UPDATE SET at = MAX(at, excluded.at)", now).run();
}
// The clock runs again, as long after as it stood still.
const resumeSql = (env, s, now) => sql(env, 'UPDATE shifts SET lost = lost + ?1 - away_at, due = due + ?1 - away_at, away_at = NULL, off_at = NULL WHERE id = ?2 AND ended_at IS NULL AND away_at IS NOT NULL', now, s.id);

/* ---------- posts and lines ---------- */
const GONE = `(c.status IN ('retired', 'dead') OR w.off_at IS NOT NULL OR MAX(COALESCE(w.last_seen, 0), j.since) < ?)`;
const who = (table, extra) => `SELECT j.*, ${GONE} AS gone${extra} FROM ${table} j LEFT JOIN characters c ON c.id = j.char_id LEFT JOIN players w ON w.steamid = c.steamid`;
async function load(env, now) {
  const [fact, posts, waits, people, on] = (await env.DB.batch([
    env.DB.prepare("SELECT id, value FROM site_facts WHERE id IN ('jobs_open', 'job_posts_set')"),
    sql(env, who('job_posts', '') + ' ORDER BY j.since', now - RULES.idle), sql(env, who('job_waits', '') + ' ORDER BY j.since, j.char_id', now - RULES.idle),
    sql(env, "SELECT COUNT(DISTINCT c.id) AS n FROM characters c JOIN players p ON p.steamid = c.steamid WHERE c.status = 'approved' AND p.off_at IS NULL AND p.last_seen > ?", now - RULES.idle),
    env.DB.prepare('SELECT * FROM shifts WHERE ended_at IS NULL')
  ])).map(r => r.results);
  // A job that isn't on the list anymore lets everybody go, whether they had it or were waiting for it.
  for (const x of [...posts, ...waits]) if (!placeOf(x.place)) x.gone = 1;
  // The places the game says are standing, and what it calls them if that's something else.
  const said = id => parse((fact.find(f => f.id === id) || {}).value, {}), open = said('jobs_open'), places = PLACES.filter(p => Object.hasOwn(open, p.id)).map(p => open[p.id] ? { ...p, name: open[p.id], at: open[p.id] } : p);
  return { places, open: new Map(places.map(p => [p.id, p])), posts, waits, on: new Map(on.map(s => [s.char_id, s])), set: said('job_posts_set'), each: postsEach(people[0].n, places.length), soon: postsEach(people[0].n, PLACES.length) };
}
// Posts at a place: what staff set for it, or else what comes out of how many people play. For one the game doesn't have yet, how many can hold a spot.
const postsAt = (S, id) => Number.isInteger(S.set[id]) ? S.set[id] : S.open.has(id) ? S.each : S.soon;
const held = (S, id) => S.posts.filter(p => p.place === id).length;
const inLine = (S, id) => S.waits.filter(w => w.place === id);
const nameAt = (S, id) => S.open.get(id) || placeOf(id) || { id, title: 'Job', name: id, at: id, district: '', what: '' };
const logSql = (env, char, now, place, did) => sql(env, 'INSERT INTO job_log (char_id, at, place, did) VALUES (?, ?, ?, ?)', char, now, place, did);
const newPost = 'ON CONFLICT (char_id) DO UPDATE SET place = excluded.place, since = excluded.since, how = excluded.how';

// Lets go whoever is gone, and gives every free post to the next in line. Somebody who had a job moves over, which frees
// their old post for the next one there, so it goes round until nothing changes. Writes only when there's something to do.
async function tidy(env, now) {
  await settle(env, now);
  const S = await load(env, now), out = [], leaveShift = (char, how) => { const s = S.on.get(char); if (s) { out.push(...closeSql(env, s, now, how, now)); S.on.delete(char); } };
  for (const p of S.posts.filter(x => x.gone)) { leaveShift(p.char_id, 'let go'); out.push(sql(env, 'DELETE FROM job_posts WHERE char_id = ? AND since = ?', p.char_id, p.since), logSql(env, p.char_id, now, p.place, 'let go')); }
  for (const w of S.waits.filter(x => x.gone)) out.push(sql(env, 'DELETE FROM job_waits WHERE char_id = ? AND since = ?', w.char_id, w.since), logSql(env, w.char_id, now, w.place, 'out of the line'));
  S.posts = S.posts.filter(x => !x.gone); S.waits = S.waits.filter(x => !x.gone);
  for (let again = true; again;) {
    again = false;
    for (const p of S.places) for (const w of inLine(S, p.id)) {
      if (held(S, p.id) >= postsAt(S, p.id)) break;
      const old = S.posts.find(x => x.char_id === w.char_id); if (old) leaveShift(w.char_id, 'moved');
      // The line is asked again as it's written, so two calls at the same moment can't hire the same person twice.
      out.push(
        sql(env, `INSERT INTO job_posts (char_id, place, since, how) SELECT char_id, place, ?1, 'line' FROM job_waits WHERE char_id = ?2 AND place = ?3 AND (SELECT COUNT(*) FROM job_posts WHERE place = ?3) < ?4 ${newPost}`, now, w.char_id, p.id, postsAt(S, p.id)),
        sql(env, "INSERT INTO job_log (char_id, at, place, did) SELECT w.char_id, ?1, w.place, ?3 FROM job_waits w JOIN job_posts j ON j.char_id = w.char_id AND j.place = w.place WHERE w.char_id = ?2", now, w.char_id, old ? 'moved' : 'hired'),
        sql(env, 'DELETE FROM job_waits WHERE char_id = ?1 AND place = (SELECT place FROM job_posts WHERE char_id = ?1)', w.char_id));
      S.posts = S.posts.filter(x => x !== old).concat({ char_id: w.char_id, place: p.id, since: now, how: 'line' }); S.waits = S.waits.filter(x => x !== w); again = true;
    }
  }
  if (out.length) await run(env, out);
  return S;
}

/* ---------- the Jobs app ---------- */
const face = p => ({ ini: initial(p.name), tint: tintOf('job:' + p.id) });
const TABS = [['find', 'Find a job'], ['line', 'In line'], ['mine', 'My job']];
// A job the game doesn't have yet. People can hold a spot: they wait in its line, and tidy gives them the job on the day it opens.
// soon: how many can hold one. It's never more than the posts there will be, so whoever holds one gets in.
function soonRow(S, me, p, long) {
  const line = inLine(S, p.id), at = line.findIndex(w => w.char_id === me.id) + 1, job = S.posts.find(x => x.char_id === me.id), mine = !!job && job.place === p.id, soon = postsAt(S, p.id), spots = Math.max(0, soon - line.length);
  const [do_, label] = mine ? ['', 'You work here'] : at ? ['unline', at > soon ? 'Leave the line' : 'Give up your spot'] : ['line', spots ? 'Hold a spot' : 'Get in line'];
  return {
    t: 'J', id: p.id, title: p.title, place: p.name, district: p.district, pay: dollars(RULES.pay), per: minutes(RULES.shift) + ' a day',
    posts: at ? (at > soon ? 'You’re ' + nth(at) + ' in line' : 'Your spot is held') : spots ? spots + (spots === 1 ? ' spot to hold' : ' spots to hold') : line.length + ' in line',
    now: 0, ...face(p), do: do_, label, text: long ? 'This job isn’t in the game yet. ' + (at > soon ? 'When it opens, you’re next once a post is free.' : at ? 'You’re holding a spot, and it’s yours when the job opens.' : spots ? 'You can hold a spot, and it’s yours when the job opens.' : 'All spots are held, but you can get in line.') + (job && !mine ? ' Until then you keep the job you have.' : '') : '',
    flags: ['soon', mine && 'mine', at && 'line'].filter(Boolean), plan: long ? PLANS[p.id] || '' : ''
  };
}
function jobRow(S, me, p, long) {
  if (!S.open.has(p.id)) return soonRow(S, me, p, long);
  const free = Math.max(0, postsAt(S, p.id) - held(S, p.id)), line = inLine(S, p.id), at = line.findIndex(w => w.char_id === me.id) + 1, job = S.posts.find(x => x.char_id === me.id), mine = !!job && job.place === p.id;
  const [do_, label] = mine ? ['', 'You work here'] : at ? ['unline', 'Leave the line'] : !free ? ['line', 'Get in line'] : job ? ['', 'Quit your job first'] : ['take', 'Take this job'];
  return {
    t: 'J', id: p.id, title: p.title, place: p.name, district: p.district, pay: dollars(RULES.pay), per: minutes(RULES.shift) + ' a day',
    posts: free ? free + (free === 1 ? ' post open' : ' posts open') : at ? (line.length === 1 ? 'Only you in line' : 'You’re ' + nth(at) + ' of ' + line.length + ' in line') : line.length ? 'Full, ' + line.length + ' in line' : 'Full',
    now: [...S.on.values()].filter(s => s.place === p.id && !s.away_at).length, ...face(p), do: do_, label, text: long ? p.what : '', flags: [mine && 'mine', at && 'line', !free && 'full'].filter(Boolean), plan: long ? PLANS[p.id] || '' : ''
  };
}
const shiftRow = (s, now) => ({ t: 'R', id: 's' + s.id, kind: 'shift', title: dayWord(s.at, now), sub: s.ended_at ? clockOf(s.at) + ' to ' + clockOf(s.ended_at) + ', ' + minutes(s.mins) : 'Since ' + clockOf(s.at), amount: s.ended_at ? (s.pay ? '+' : '') + dollars(s.pay) : 'Now', when: '', at: s.at, ini: '', tint: '', flags: s.ended_at ? [] : ['on'] });
const workedSql = (env, me, now) => sql(env, 'SELECT COALESCE(SUM(CASE WHEN cleared = 0 THEN mins END), 0) AS m, COALESCE(SUM(pay), 0) AS d FROM shifts WHERE char_id = ? AND day = ? AND ended_at IS NOT NULL', me.id, dayOf(now));

async function jobs(env, me, q, now) {
  const S = await tidy(env, now), job = S.posts.find(x => x.char_id === me.id), wait = S.waits.find(x => x.char_id === me.id), tab = TABS.some(t => t[0] === q.tab) ? q.tab : 'find';
  const rows = [], tabs = TABS.map(t => ({ id: t[0], label: t[1], on: t[0] === tab })); let sub = '';
  if (tab === 'find') {
    // Free ones first, then full ones, then those that are still to come.
    const last = r => r.flags.includes('soon') ? 2 : r.flags.includes('full') ? 1 : 0;
    rows.push(...PLACES.map(p => jobRow(S, me, nameAt(S, p.id))).sort((a, b) => last(a) - last(b)));
    if (!S.places.length) sub = 'None of these jobs are in the game yet, but you can hold a spot.';
  } else if (tab === 'line') {
    if (wait) rows.push(jobRow(S, me, nameAt(S, wait.place))); else sub = 'You’re not in line anywhere. When a place is full or isn’t in the game yet, you can wait for a post there.';
  } else if (!job) sub = 'You don’t have a job yet.' + (wait && !S.open.has(wait.place) ? ' You’re holding a spot at ' + nameAt(S, wait.place).at + '.' : '');
  else {
    const p = nameAt(S, job.place), s = S.on.get(me.id), [had, list] = (await env.DB.batch([workedSql(env, me, now), sql(env, 'SELECT * FROM shifts WHERE char_id = ? ORDER BY at DESC LIMIT 20', me.id)])).map(r => r.results), left = RULES.shift - had[0].m, shut = !S.open.has(p.id);
    rows.push({
      t: 'U', id: p.id, title: p.title, place: p.name, on: s ? 1 : 0, since: s ? s.at : '', ends: s ? s.due : '', pay: dollars(RULES.pay), per: minutes(RULES.shift) + ' a day', today: dollars(had[0].d), ...face(p),
      do: s ? 'clockout' : shut || left <= 0 ? '' : 'clockin', label: s ? 'Clock out' : shut ? 'Closed right now' : left <= 0 ? 'Done for today' : 'Clock in',
      text: s && s.away_at ? 'You’re not at work, so the clock has stopped. Be back by ' + clockOf(backBy(s)) + ' or you’re clocked out.' : s ? 'Clocked in since ' + clockOf(s.at) + '. Your shift ends at ' + clockOf(s.due) + '.' + (p.roams ? ' You can go anywhere in the city.' : '') : shut ? 'This place isn’t open at the moment.' : left <= 0 ? 'You’ve worked your shift today. The next one starts tomorrow.' : left < RULES.shift ? minutes(left) + ' of today’s shift left.' : 'You’re paid for ' + minutes(RULES.shift) + ' of work a day. You can clock out and come back in between.',
      flags: [s && 'on', s && s.away_at && 'away', !s && !shut && left <= 0 && 'done', shut && 'shut', p.roams && 'roams'].filter(Boolean),
      // Seconds still to work, for a countdown that doesn't need the player's own clock. It stands still while they're away.
      left: s ? Math.max(0, Math.ceil((s.due - (s.away_at || now)) / 1000)) : ''
    }, ...(p.id === 'police_station' ? [await radioRow(env, me, now)] : []), ...list.map(x => shiftRow(x, now)));
  }
  return { screen: { screen: 'jobs', title: 'Jobs', sub }, tabs, rows };
}
async function job(env, me, q, now) {
  const S = await tidy(env, now), id = String(q.id || ''), p = placeOf(id) && nameAt(S, id); if (!p) return no('That job isn’t there anymore.', 404);
  return { screen: { screen: 'job', title: p.title, sub: '' }, rows: [jobRow(S, me, p, true)] };
}

const MINE = { screen: 'jobs', tab: 'mine' }, FIND = { screen: 'jobs', tab: 'find' }, LINE = { screen: 'jobs', tab: 'line' };
async function take(env, me, b, now) {
  const S = await tidy(env, now), p = S.open.get(String(b.id || '')), job = S.posts.find(x => x.char_id === me.id); if (!p) return placeOf(String(b.id || '')) ? no('This job isn’t in the game yet. You can hold a spot.') : no('That job isn’t there anymore.', 404);
  if (job) return job.place === p.id ? { go: MINE } : no('You already work at ' + nameAt(S, job.place).at + '. Quit there first.');
  const [r] = await env.DB.batch([
    sql(env, "INSERT INTO job_posts (char_id, place, since, how) SELECT ?1, ?2, ?3, 'took' WHERE (SELECT COUNT(*) FROM job_posts WHERE place = ?2) < ?4 ON CONFLICT (char_id) DO NOTHING", me.id, p.id, now, postsAt(S, p.id)),
    sql(env, "INSERT INTO job_log (char_id, at, place, did) SELECT char_id, since, place, 'hired' FROM job_posts WHERE char_id = ? AND place = ? AND since = ? AND how = 'took'", me.id, p.id, now),
    sql(env, 'DELETE FROM job_waits WHERE char_id = ?1 AND EXISTS (SELECT 1 FROM job_posts WHERE char_id = ?1)', me.id)
  ]);
  return r.meta.changes ? { notice: 'You’re hired. You work at ' + p.at + ' now.', go: MINE } : no('That place is full. You can get in line.');
}
async function line(env, me, b, now) {
  const S = await tidy(env, now), id = String(b.id || ''), soon = !S.open.has(id), p = placeOf(id) && nameAt(S, id), job = S.posts.find(x => x.char_id === me.id), wait = S.waits.find(x => x.char_id === me.id); if (!p) return no('That job isn’t there anymore.', 404);
  if (wait && wait.place === p.id) return { go: LINE };
  if (job && job.place === p.id) return no('You already work there.');
  if (!soon && held(S, p.id) < postsAt(S, p.id)) return no(job ? 'They have a post open. Quit your job first, then take it.' : 'They have a post open. You can take it right now.');
  await env.DB.batch([
    sql(env, 'INSERT INTO job_waits (char_id, place, since) VALUES (?, ?, ?) ON CONFLICT (char_id) DO UPDATE SET place = excluded.place, since = excluded.since', me.id, p.id, now), logSql(env, me.id, now, p.id, soon ? 'holds a spot' : 'in line')
  ]);
  if (soon) return { notice: (inLine(S, p.id).length < postsAt(S, p.id) ? 'Your spot is held. When the job opens, it’s yours.' : 'You’re in line for it.') + (wait ? ' You gave up your place at ' + nameAt(S, wait.place).at + ' for it.' : ''), go: LINE };
  return { notice: wait ? 'You’re in line at ' + p.at + ' now, and not at ' + nameAt(S, wait.place).at + ' anymore.' : 'You’re in line. When a post opens, it’s yours.', go: LINE };
}
async function unline(env, me, b, now) {
  const w = await sql(env, 'DELETE FROM job_waits WHERE char_id = ? RETURNING place', me.id).first(); if (w) await logSql(env, me.id, now, w.place, 'left the line').run();
  return { notice: w ? 'You’re not waiting anymore.' : '', go: FIND };
}
async function quit(env, me, b, now) {
  await settle(env, now);
  const [post, on] = (await env.DB.batch([sql(env, 'SELECT * FROM job_posts WHERE char_id = ?', me.id), sql(env, 'SELECT * FROM shifts WHERE char_id = ? AND ended_at IS NULL', me.id)])).map(r => r.results[0]); if (!post) return { go: FIND };
  await env.DB.batch([...(on ? closeSql(env, on, now, 'quit', now) : []), sql(env, 'DELETE FROM job_posts WHERE char_id = ?', me.id), logSql(env, me.id, now, post.place, 'quit')]);
  await tidy(env, now);
  return { notice: 'You quit.', go: FIND };
}
async function clockin(env, me, b, now) {
  await heard(env, now);
  const S = await tidy(env, now), job = S.posts.find(x => x.char_id === me.id); if (!job) return no('You don’t have a job yet.');
  const at = S.on.get(me.id); if (at) { if (at.away_at && String(b.here || '') === at.place) await resumeSql(env, at, now).run(); return { go: MINE }; }
  if (!S.open.has(job.place)) return no('This place isn’t open at the moment.');
  if (String(b.here || '') !== job.place) return no('You have to be at ' + nameAt(S, job.place).at + ' to clock in.');
  const had = (await workedSql(env, me, now).first()).m, left = RULES.shift - had; if (left <= 0) return no('You’ve worked your shift today. The next one starts tomorrow.');
  const one = placeOf(job.place).one, r = await sql(env, `INSERT OR IGNORE INTO shifts (char_id, place, day, at, due, had) SELECT ?1, ?2, ?3, ?4, ?5, ?6${one ? ' WHERE NOT EXISTS (SELECT 1 FROM shifts WHERE place = ?2 AND ended_at IS NULL AND char_id <> ?1)' : ''}`, me.id, job.place, dayOf(now), now, now + left * 6e4, had).run();
  if (one && !r.meta.changes && !await sql(env, 'SELECT 1 AS n FROM shifts WHERE char_id = ? AND ended_at IS NULL', me.id).first()) return no('Somebody else is on right now. You can start when they’re done.');
  // Whatever goes wrong with the radio, they're clocked in.
  let radio = ''; if (job.place === 'police_station') try { radio = await atStation(env, me, now); } catch (e) { console.error('Radio: ' + (e && e.stack || e)); }
  return { notice: 'Clocked in.' + (radio ? ' ' + radio : ''), go: MINE };
}
async function clockout(env, me, b, now) {
  await settle(env, now);
  const s = await sql(env, 'SELECT * FROM shifts WHERE char_id = ? AND ended_at IS NULL', me.id).first(); if (!s) return { go: MINE };
  await env.DB.batch(closeSql(env, s, now, 'out', now));
  const r = await sql(env, 'SELECT mins, pay FROM shifts WHERE id = ?', s.id).first();
  return { notice: r.pay ? 'You worked ' + minutes(r.mins) + '. ' + dollars(r.pay) + ' is in your bank.' : 'That was less than a minute, so there’s no pay.', go: MINE };
}

/* ---------- the Bank app ---------- */
const PAGE = 20;
async function bank(env, me, q, now) {
  await settle(env, now);
  const c = /^(\d{10,16})\.(\d{1,12})$/.exec(String(q.from || '')), [sum, list, fact] = (await env.DB.batch([
    sql(env, 'SELECT COALESCE(SUM(amount), 0) AS n FROM money WHERE char_id = ?', me.id),
    sql(env, `SELECT * FROM money WHERE char_id = ? ${c ? 'AND (at, id) < (?, ?)' : ''} ORDER BY at DESC, id DESC LIMIT ${PAGE + 1}`, me.id, ...(c ? [Number(c[1]), Number(c[2])] : [])),
    env.DB.prepare("SELECT value FROM site_facts WHERE id = 'jobs_open'")
  ])).map(r => r.results), page = list.slice(0, PAGE), end = page[page.length - 1], names = parse(fact[0] && fact[0].value, {});
  return {
    screen: { screen: 'bank', title: 'Bank', sub: page.length || c ? '' : 'Nothing here yet. Your pay lands here when you work a shift.', next: list.length > PAGE ? end.at + '.' + end.id : '' },
    rows: [{ t: 'V', cash: sum[0].n, shown: dollars(sum[0].n) }].concat(page.map(m => {
      const p = placeOf(m.who) || { id: m.who, name: m.who || 'Bank' }, name = names[p.id] || p.name;
      return { t: 'R', id: 'm' + m.id, kind: m.kind, title: name, sub: m.note || '', amount: (m.amount > 0 ? '+' : '') + dollars(m.amount), when: dayWord(m.at, now), at: m.at, ...face({ id: p.id, name }), flags: [m.amount < 0 ? 'out' : 'in'] };
    }))
  };
}

export const JOB_SCREENS = { jobs, job, bank };
export const JOB_TAPS = { take, line, unline, quit, clockin, clockout };

/* ---------- for the game ---------- */
// The job of whoever has this Steam account, and whether they're at it. null without one.
export async function jobFor(env, sid, now) {
  await settle(env, now);
  const r = await sql(env, `SELECT j.place, s.at, s.due, s.away_at FROM job_posts j JOIN characters c ON c.id = j.char_id AND c.status NOT IN ('retired', 'dead') LEFT JOIN shifts s ON s.char_id = j.char_id AND s.ended_at IS NULL
    WHERE c.steamid = ? ORDER BY (c.status = 'approved') DESC LIMIT 1`, sid).first(), p = r && placeOf(r.place);
  return p ? { id: p.id, title: p.title, roams: p.roams, on: !!r.at, away: !!r.away_at, since: r.at || null, ends: r.due || null } : null;
}
// Somebody is in the game again. A shift that was waiting for them goes on.
export async function cameBack(env, sid, now) {
  await settle(env, now);
  const s = await sql(env, 'SELECT s.* FROM shifts s JOIN characters c ON c.id = s.char_id WHERE c.steamid = ? AND s.ended_at IS NULL AND s.off_at IS NOT NULL', sid).first();
  if (s) await resumeSql(env, s, now).run();
  return !!s;
}
// Everything at once: the places, who is clocked in, and every shift that ended and that the game hasn't shown its owner yet.
export async function overview(env, now) {
  await heard(env, now);
  const S = await tidy(env, now), [on, paid] = (await env.DB.batch([
    env.DB.prepare('SELECT s.*, c.steamid FROM shifts s JOIN characters c ON c.id = s.char_id WHERE s.ended_at IS NULL ORDER BY s.at'),
    // Whoever was in the game last comes first, so nobody who just logged in waits behind people who never come back.
    sql(env, `SELECT s.id, s.place, s.pay, s.mins, c.steamid, (SELECT COALESCE(SUM(m.amount), 0) FROM money m WHERE m.ref IN ('tips:' || s.id, 'crates:' || s.id)) AS tips
      FROM shifts s JOIN characters c ON c.id = s.char_id LEFT JOIN players w ON w.steamid = c.steamid WHERE s.seen = 0 AND s.settled_at > ? ORDER BY w.last_seen DESC, s.settled_at LIMIT 200`, now - 60 * 864e5)
  ])).map(r => r.results);
  return {
    shift: RULES.shift, pay: RULES.pay,
    places: PLACES.map(p => ({ id: p.id, name: nameAt(S, p.id).name, title: p.title, district: p.district, roams: p.roams, open: S.open.has(p.id), posts: S.open.has(p.id) || S.set[p.id] !== undefined ? postsAt(S, p.id) : 0, set: S.set[p.id] !== undefined, taken: held(S, p.id), line: inLine(S, p.id).length })),
    on: on.map(s => {
      const p = placeOf(s.place) || {}, until = s.away_at || now;
      return { steamid: s.steamid, id: s.place, title: p.title || '', since: s.at, ends: s.due, away: !!s.away_at, roams: !!p.roams,
        left: Math.max(0, Math.ceil((s.due - until) / 1000)), earned: payFor(s.had, Math.max(0, Math.floor((until - s.at - s.lost) / 6e4))), back: s.away_at ? Math.max(0, Math.ceil((backBy(s) - now) / 1000)) : 0 };
    }),
    paid: paid.map(s => ({ steamid: s.steamid, id: 's' + s.id, place: s.place, title: (placeOf(s.place) || {}).title || '', amount: s.pay, minutes: s.mins, tips: s.tips }))
  };
}
// The game has shown somebody what a shift paid.
export async function sawPay(env, sid, id) {
  const n = Number(/^s(\d{1,12})$/.exec(String(id || ''))?.[1]) || 0;
  return { seen: (await sql(env, 'UPDATE shifts SET seen = 1 WHERE id = ? AND seen = 0 AND ended_at IS NOT NULL AND char_id IN (SELECT id FROM characters WHERE steamid = ?)', n, sid).run()).meta.changes > 0 };
}

/* ---------- for staff ---------- */
const staffOnly = async (env, by) => /^\d{17}$/.test(String(by || '')) && (await player(env, String(by))).staff;
// Somebody gets their shift for today back. What it paid stays paid, and a shift they're on right now just goes on.
export async function giveBack(env, by, sid, now) {
  if (!await staffOnly(env, by)) return no('Only staff can do that.', 403);
  await settle(env, now);
  const c = await sql(env, "SELECT id FROM characters WHERE steamid = ? AND status NOT IN ('retired', 'dead') ORDER BY (status = 'approved') DESC LIMIT 1", sid).first(); if (!c) return no('They have no character.', 404);
  const [r, on] = await env.DB.batch([
    sql(env, 'UPDATE shifts SET cleared = 1 WHERE char_id = ? AND day = ? AND ended_at IS NOT NULL AND cleared = 0 AND mins > 0', c.id, dayOf(now)),
    sql(env, 'SELECT 1 AS n FROM shifts WHERE char_id = ? AND ended_at IS NULL', c.id)
  ]);
  if (r.meta.changes) await staffDid(env, String(by), 'gave ' + await nameOf(env, sid) + ' today’s shift back', { about: sid });
  return { cleared: r.meta.changes, on: on.results.length > 0 };
}
// How many posts a place has. n null: back to what comes out of how many people play. Nobody loses a job over it: with fewer posts
// than people, nobody new is hired until there's room again.
export async function setPosts(env, by, id, n, now) {
  if (!await staffOnly(env, by)) return no('Only staff can do that.', 403);
  const p = placeOf(String(id || '')); if (!p) return no('There’s no job at a place called that.', 404);
  if (n !== null && !(Number.isInteger(n) && n >= 0 && n <= 99)) return no('posts is a whole number from 0 to 99, or null.', 400);
  await sql(env, "INSERT INTO site_facts (id, at, value) VALUES ('job_posts_set', ?1, json_patch('{}', ?2)) ON CONFLICT (id) DO UPDATE SET at = excluded.at, value = json_patch(COALESCE(value, '{}'), ?2)", now, JSON.stringify({ [p.id]: n })).run();
  await staffDid(env, String(by), n === null ? 'let the number of ' + p.title.toLowerCase() + ' posts go by how many people play again' : 'set the ' + p.title.toLowerCase() + ' posts to ' + n);
  const S = await tidy(env, now); return { id: p.id, posts: postsAt(S, p.id), set: n !== null, taken: held(S, p.id), line: inLine(S, p.id).length };
}
// The game server has started. It says which places are standing: [id, ...] or [{id, name}, ...]. Nobody can be at work by then, so
// the clock of everybody who was has stood still since the last game server was heard from, and they have a few minutes to get back in.
export async function started(env, list, now) {
  const open = {}, unknown = [];
  for (const x of list.slice(0, 60)) { const id = String(x && typeof x === 'object' ? x.id : x); if (placeOf(id)) open[id] = x && typeof x === 'object' ? clean(x.name, 40) : ''; else unknown.push(clean(id, 40)); }
  const ended = await settle(env, now);
  const [r] = await env.DB.batch([
    sql(env, "UPDATE shifts SET away_at = COALESCE(away_at, MAX(at, MIN(?1, COALESCE((SELECT at FROM site_facts WHERE id = 'game_heard'), ?1)))), off_at = ?1 WHERE ended_at IS NULL", now),
    sql(env, "INSERT INTO site_facts (id, at, value) VALUES ('jobs_open', ?, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at, value = excluded.value", now, JSON.stringify(open)),
    sql(env, "INSERT INTO site_facts (id, at) VALUES ('game_heard', ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at", now)
  ]);
  return { open: Object.keys(open), unknown, ended, waiting: r.meta.changes };
}
// Somebody left the game. Their clock stands still, and the shift goes on if they're back within RULES.gone minutes. If not, they're
// clocked out and paid until the moment they left. What they did today counts: they can work the rest of it later.
export async function wentOff(env, sid, now) {
  await settle(env, now);
  await sql(env, 'UPDATE shifts SET away_at = COALESCE(away_at, ?1), off_at = ?1 WHERE ended_at IS NULL AND off_at IS NULL AND char_id IN (SELECT id FROM characters WHERE steamid = ?2)', now, sid).run();
  const s = await sql(env, 'SELECT s.* FROM shifts s JOIN characters c ON c.id = s.char_id WHERE c.steamid = ? AND s.ended_at IS NULL', sid).first();
  return { ended: 0, waiting: s ? 1 : 0, back: s ? Math.max(0, Math.ceil((backBy(s) - now) / 1000)) : 0 };
}
// Somebody who's clocked in walked out of their workplace, or back in. The clock stands still while they're out,
// except for a job that's out in the city anyway: roams says there's nothing to watch.
export async function walked(env, sid, inn, now) {
  await settle(env, now);
  const s = await sql(env, 'SELECT s.* FROM shifts s JOIN characters c ON c.id = s.char_id WHERE c.steamid = ? AND s.ended_at IS NULL', sid).first(); if (!s) return { on: false };
  const roams = !!(placeOf(s.place) || {}).roams;
  if (roams) { if (!s.away_at) return { on: true, id: s.place, roams, away: false, ends: s.due }; inn = true; }
  if (!inn) await sql(env, 'UPDATE shifts SET away_at = COALESCE(away_at, ?), off_at = NULL WHERE id = ? AND ended_at IS NULL', now, s.id).run();
  else await resumeSql(env, s, now).run();
  const r = await sql(env, 'SELECT place, due, away_at FROM shifts WHERE id = ?', s.id).first();
  return { on: true, id: r.place, roams, away: !!r.away_at, ends: r.away_at ? null : r.due };
}
// Along with the game's regular calls: full shifts are paid each time, posts and lines are looked over once a minute.
export async function look(env, now) {
  await heard(env, now);
  const mine = await sql(env, "INSERT INTO site_facts (id, at) VALUES ('jobs_look', ?1) ON CONFLICT (id) DO UPDATE SET at = excluded.at WHERE at <= ?1 - 60000", now).run();
  await (mine.meta.changes ? tidy : settle)(env, now);
}
// What to pop up: somebody got a post off the line, or their shift ran its full time.
// CROSS JOIN: SQLite starts with the jobs, not with everybody who has a phone.
export const newsSql = (env, since, top, most) => [
  sql(env, `SELECT f.steamid, j.char_id, j.place, j.since AS at FROM job_posts j CROSS JOIN phones f ON f.char_id = j.char_id WHERE j.how = 'line' AND j.since > ? AND j.since <= ? ORDER BY j.since LIMIT ${most + 1}`, since, top),
  sql(env, `SELECT f.steamid, s.id, s.place, s.pay, s.settled_at AS at FROM shifts s CROSS JOIN phones f ON f.char_id = s.char_id WHERE s.settled_at > ? AND s.settled_at <= ? AND s.how = 'done' ORDER BY s.settled_at LIMIT ${most + 1}`, since, top)
];
export const newsRows = (hired, done) => hired.map(r => { const p = placeOf(r.place) || {}; return { steamid: r.steamid, app: 'jobs', id: 'j' + r.char_id + r.at, title: 'You’re hired', text: 'A post opened at ' + p.at + ', and it’s yours. Your new job: ' + String(p.title).toLowerCase() + '.', screen: 'jobs', open: 'mine', at: r.at }; })
  .concat(done.map(r => ({ steamid: r.steamid, app: 'jobs', id: 's' + r.id, title: 'Your shift is over', text: dollars(r.pay) + ' is in your bank. The next shift starts tomorrow.', screen: 'jobs', open: 'mine', at: r.at })));
