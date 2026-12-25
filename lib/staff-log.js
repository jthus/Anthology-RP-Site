// "Who did what": a line for everything staff change, which only the owner can read (functions/api/staff/log.js). The site
// writes down what goes through it, and the game sends in what staff do in the game itself (functions/api/mod/log.js).
// did: what they did, as it reads after their name and without a full stop: "approved Ozone’s sheet". why: the reason they gave.
// about: the player it was done to. item: the thing, like "post:12", so a reason given a moment later finds its line.
import { clean } from './phone.js';

const PAGE = 40, DID = 160, WHY = 300;
const OPEN = "status NOT IN ('retired', 'dead')";
// plays: the character they have at the time. It's kept with the line, so an old one still says who it was.
const plays = n => `(SELECT name FROM characters WHERE steamid = ${n} AND ${OPEN} ORDER BY (status = 'approved') DESC, updated_at DESC LIMIT 1)`;
const ADD = `INSERT INTO staff_log (at, by_id, plays, did, why, about, item, game, tap) VALUES (?1, ?2, ${plays('?2')}, ?3, ?4, ?5, ?6, ?7, ?8)
  ON CONFLICT (tap) WHERE tap IS NOT NULL DO NOTHING`;
const addSql = (env, l) => env.DB.prepare(ADD).bind(l.at, l.by || null, clean(l.did, DID), clean(l.why, WHY) || null, l.about || null, l.item || null, l.game ? 1 : 0, l.tap || null);

// One line from the site, once the change itself has gone through. By then nothing can be taken back, so a line that can't be
// written doesn't make the button fail.
export async function staffDid(env, by, did, { why, about, item, at } = {}) {
  try { await addSql(env, { at: at || Date.now(), by, did, why, about, item }).run(); } catch (e) { console.error('Not on the list of what staff did: ' + did, e); }
}
// A reason that comes after the line it belongs to. Says whether there was one.
export async function staffWhy(env, by, item, at, why) {
  try { return (await env.DB.prepare('UPDATE staff_log SET why = ? WHERE item = ? AND by_id = ? AND at = ?').bind(clean(why, WHY) || null, item, by, at || 0).run()).meta.changes > 0; } catch (e) { console.error('No reason written down for ' + item, e); return false; }
}
// What to call a player there: the character they have now, or else their Steam name.
export async function nameOf(env, sid) {
  const r = await env.DB.prepare(`SELECT COALESCE(${plays('?1')}, (SELECT name FROM players WHERE steamid = ?1)) AS name`).bind(sid).first();
  return (r && r.name) || sid;
}

// Lines from the game. tap: the game's own id for a line, so sending one again doesn't add it twice. Gives how many are new.
export async function addLines(env, lines) {
  const r = await env.DB.batch(lines.map(l => addSql(env, { ...l, game: true })));
  return r.reduce((n, x) => n + (x.meta.changes ? 1 : 0), 0);
}

// Newest first. from: where the page before ended.
export async function staffLines(env, { from, n } = {}) {
  const c = /^(\d{10,16})\.(\d{1,12})$/.exec(String(from || '')), many = Math.min(100, Math.max(1, Math.round(Number(n)) || PAGE));
  const { results } = await env.DB.prepare(`SELECT l.id, l.at, l.by_id, l.plays, l.did, l.why, l.about, l.game, p.name AS steam FROM staff_log l LEFT JOIN players p ON p.steamid = l.by_id
    ${c ? 'WHERE (l.at, l.id) < (?, ?)' : ''} ORDER BY l.at DESC, l.id DESC LIMIT ?`).bind(...(c ? [Number(c[1]), Number(c[2])] : []), many + 1).all();
  const page = results.slice(0, many), end = page[page.length - 1];
  return {
    lines: page.map(r => {
      const name = r.by_id ? r.plays || r.steam || r.by_id : 'The game';
      return { id: r.id, at: r.at, by: r.by_id || '', name, steam: r.steam || '', did: r.did, text: name + ' ' + r.did, why: r.why || '', about: r.about || '', game: !!r.game };
    }),
    next: results.length > many ? end.at + '.' + end.id : ''
  };
}
