// Looking players up for staff (functions/api/staff/players.js), and the list of who is staff (functions/api/staff/team.js).
import { STEAMID, staffList, ownerId } from './server.js';
import { clean } from './phone.js';
import { staffDid, nameOf } from './staff-log.js';

const MOST = 25;                                    // players in one answer
const holes = a => a.map(() => '?').join(',');
const sql = (env, text, ...args) => env.DB.prepare(text).bind(...args);
const no = (error, status = 409) => ({ error, status });
const over = c => c.status === 'retired' || c.status === 'dead';

// Everything a list needs about these accounts, in the order they were asked for.
async function about(env, sids) {
  if (!sids.length) return [];
  const [ps, cs, ds] = (await env.DB.batch([
    sql(env, `SELECT steamid, name, staff, staff_at, off_at, hush_at, last_seen FROM players WHERE steamid IN (${holes(sids)})`, ...sids),
    sql(env, `SELECT c.id, c.steamid, c.name, c.status, json_extract(c.data, '$.id.name') AS real_name, COALESCE(a.name, f.handle) AS handle, f.number FROM characters c LEFT JOIN murmur_accounts a ON a.char_id = c.id LEFT JOIN phones f ON f.char_id = c.id
      WHERE c.steamid IN (${holes(sids)}) ORDER BY (c.status = 'approved') DESC, COALESCE(c.ended_at, c.updated_at) DESC`, ...sids),
    sql(env, `SELECT steamid, name, tag FROM discord_links WHERE state = 'yes' AND steamid IN (${holes(sids)})`, ...sids)
  ])).map(r => r.results || []);
  const set = staffList(env), boss = ownerId(env);
  return sids.map(sid => {
    const p = ps.find(x => x.steamid === sid) || {}, all = cs.filter(x => x.steamid === sid), c = all.find(x => !over(x)) || {}, d = ds.find(x => x.steamid === sid) || {};
    return {
      sid, steam: p.name || '', name: c.name || '', real_name: c.real_name || '', character: c.id || '', status: c.status || '', handle: c.handle || '', number: c.number || '',
      staff: set.includes(sid) || !!p.staff, owner: sid === boss, off: !!p.off_at, hush: !!p.hush_at, seen: p.last_seen || null, before: all.filter(over).map(x => x.name).slice(0, 5), discord: d.tag || '', discord_name: d.name || '',
      since: p.staff ? p.staff_at || null : null, set: set.includes(sid)
    };
  });
}
const row = ({ since, set, ...r }) => r;

/* ---------- searching ---------- */
// Capital letters don't matter. (The database only knows that about plain letters, so a name in others is also tried with
// a capital in front.) Curly and straight apostrophes are the same.
const has = x => `(instr(replace(lower(${x}), '’', ''''), ?1) > 0 OR instr(${x}, ?2) > 0 OR instr(${x}, ?3) > 0)`;
const first = x => `instr(replace(lower(${x}), '’', ''''), ?1) = 1`;
// How well a player fits, best first: the whole name, how one starts, how a word in one starts, or somewhere inside.
function fit(p, low) {
  const at = low.replace(/^@/, ''), say = [p.name, p.real_name, p.steam, p.discord, p.discord_name, ...p.before].map(x => String(x).toLowerCase().replace(/’/g, "'")).concat(p.handle);
  return Math.min(...say.filter(Boolean).map(x => x === low || x === at ? 0 : x.startsWith(low) || x.startsWith(at) ? 1 : x.includes(' ' + low) ? 2 : 3), 4);
}
export async function findPlayers(env, q) {
  const typed = clean(q, 80).replace(/[‘’]/g, "'"), id = /7656119\d{10}/.exec(typed);
  if (id) return { players: (await about(env, [id[0]])).filter(p => p.steam || p.name || p.before.length || p.seen).map(row), more: false };
  if (!typed) {
    const { results } = await sql(env, 'SELECT steamid FROM players ORDER BY COALESCE(last_seen, 0) DESC, steamid LIMIT ?', MOST + 1).all();
    return { players: (await about(env, results.slice(0, MOST).map(r => r.steamid))).map(row), more: results.length > MOST };
  }
  const low = typed.toLowerCase(), up = low.replace(/(^|\s)\S/gu, m => m.toUpperCase());
  // An @name has plain small letters and digits only, so what was typed is brought down to that. A number goes by its digits.
  const at = low.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]/g, '') || null, digits = /^[\d\s()+.-]+$/.test(typed) ? typed.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '') : '';
  const got = await env.DB.batch([
    sql(env, `SELECT steamid FROM phones WHERE ${has('name')} OR instr(handle, ?4) > 0 OR char_id IN (SELECT char_id FROM murmur_accounts WHERE instr(name, ?4) > 0) OR (length(?5) > 2 AND instr(replace(replace(replace(replace(number, '(', ''), ')', ''), ' ', ''), '-', ''), ?5) > 0)
      GROUP BY steamid ORDER BY MAX(${first('name')}) DESC, MIN(lower(name)) LIMIT ${MOST + 1}`, low, typed, up, at, digits),
    sql(env, `WITH c AS MATERIALIZED (SELECT steamid, name, json_extract(data, '$.id.name') AS real FROM characters) SELECT steamid FROM c WHERE ${has('name')} OR ${has('real')}
      GROUP BY steamid ORDER BY MAX(COALESCE(${first('name')}, 0), COALESCE(${first('real')}, 0)) DESC, MIN(lower(name)) LIMIT ${MOST + 1}`, low, typed, up),
    sql(env, `SELECT steamid FROM players WHERE ${has('name')} OR (length(?5) > 7 AND instr(steamid, ?5) > 0) ORDER BY ${first('name')} DESC, lower(name) LIMIT ${MOST + 1}`, low, typed, up, null, digits),
    sql(env, `SELECT steamid FROM discord_links WHERE state = 'yes' AND (${has('name')} OR instr(tag, ltrim(?1, '@')) > 0) LIMIT ${MOST + 1}`, low, typed, up)
  ]);
  const sids = [...new Set(got.flatMap(r => (r.results || []).map(x => x.steamid)))], found = await about(env, sids);
  const by = found.map(p => [fit(p, low), p]).sort((a, b) => a[0] - b[0] || (a[1].name || a[1].steam).localeCompare(b[1].name || b[1].steam));
  return { players: by.slice(0, MOST).map(x => row(x[1])), more: sids.length > MOST };
}

/* ---------- who is staff ---------- */
// The owner first, then the ones in the site's own setting (set: only a change there takes them off), then whoever was added, oldest first.
export async function team(env) {
  const { results } = await env.DB.prepare('SELECT steamid FROM players WHERE staff = 1 ORDER BY staff_at LIMIT 80').all();
  const sids = [...new Set([...staffList(env).slice(0, 15), ...results.map(r => r.steamid)])].filter(s => STEAMID.test(s));
  return (await about(env, sids)).map(p => ({ sid: p.sid, name: p.name || p.steam || p.sid, steam: p.steam, owner: p.owner, since: p.since, set: p.set, seen: p.seen }));
}
export async function setStaff(env, me, sid, on) {
  if (!STEAMID.test(sid)) return no('Which player?', 400);
  const set = staffList(env).includes(sid), p = await sql(env, 'SELECT staff, off_at FROM players WHERE steamid = ?', sid).first();
  if (!p && !set) return no('Nobody with that Steam account has been here yet.', 404);
  if (on) {
    if (set || p.staff) return no('They’re staff already.');
    if (p.off_at) return no('They’re off the server. Let them back on first.');
  } else {
    if (sid === ownerId(env)) return no('That’s the owner.');
    if (set) return no('They’re staff by the website’s own settings, so only a change there takes them off.');
    if (!p.staff) return no('They aren’t staff.');
  }
  const r = await sql(env, 'UPDATE players SET staff = ?, staff_at = ?, staff_by = ? WHERE steamid = ? AND staff = ?', on ? 1 : 0, on ? Date.now() : null, me, sid, on ? 0 : 1).run();
  if (!r.meta.changes) return no(on ? 'They’re staff already.' : 'They aren’t staff.');
  const name = await nameOf(env, sid);
  await staffDid(env, me, on ? 'made ' + name + ' staff' : 'took ' + name + ' off the staff', { about: sid });
  return { ok: true, staff: await team(env) };
}
