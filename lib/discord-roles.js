// The roles Smudge hands out by itself (the one that opens the server is in discord-door.js, the donors' in donations.js).
//   Cast of Mutants   whoever has an approved character this season and a linked Discord. They keep it when the character dies or
//                     retires and when the season is over, so nothing here ever takes it away.
//   the pings         three buttons under the start page. One press gives the role, the next one takes it away.
// discord_people.cast_role is the cast role somebody got last, cast_at when Smudge last tried.
import { SEASON } from './server.js';
import { SERVER, bot, hasKey } from './discord-bot.js';
import { say } from './discord.js';

const CAST = { mutants: '1587302654994813020' }[SEASON];                                   // a new season gets a role of its own
const PINGS = {
  'ping:news': { role: '1587302657750597724', name: 'Season News', when: 'there’s news about the season' },
  'ping:events': { role: '1587302660133097604', name: 'Events', when: 'an event is coming up' },
  'ping:scene': { role: '1587302663450787941', name: 'Looking for a Scene', when: 'somebody’s looking for people to play with' }
};
const TRY = 6 * 36e5, LOOK = 6e5;                                                          // again after 6 hours, and a look every 10 minutes
const sql = (env, text, ...args) => env.DB.prepare(text).bind(...args);
const role = (env, how, who, id, why) => bot(env, how, `/guilds/${SERVER}/members/${who}/roles/${id}`, null, why).then(r => r.ok);
// The preview has characters of its own, and they don't count on the real Discord.
const preview = request => /\.pages\.dev$/.test(new URL(request.url).hostname);

/* ---------- the cast ---------- */
const APPROVED = "EXISTS (SELECT 1 FROM characters c WHERE c.steamid = l.steamid AND c.season = ? AND c.status = 'approved')";
// By Discord account or by Steam account. back: they left the server and came in again, so the role is gone even if they had it.
export async function castFor(env, { discord, sid, back }) {
  if (!CAST || !hasKey(env)) return false;
  try {
    const r = await sql(env, `SELECT l.discord, d.cast_role FROM discord_links l LEFT JOIN discord_people d ON d.discord = l.discord
      WHERE l.state = 'yes' AND ${discord ? 'l.discord' : 'l.steamid'} = ? AND (${APPROVED} OR d.cast_role = ?)`, discord || sid, SEASON, CAST).first();
    return !!r && (back || r.cast_role !== CAST) && await give(env, r.discord);
  } catch (e) { console.error('The cast role went wrong', e); return false; }
}
async function give(env, who) {
  const ok = await role(env, 'PUT', who, CAST, 'Has an approved character this season');
  await sql(env, 'UPDATE discord_people SET cast_at = ?, cast_role = CASE WHEN ? THEN ? ELSE cast_role END WHERE discord = ?', Date.now(), ok ? 1 : 0, CAST, who).run();
  return ok;
}
// Staff approved a sheet.
export function castSoon(ctx, sid) { if (hasKey(ctx.env) && ctx.waitUntil && !preview(ctx.request)) ctx.waitUntil(castFor(ctx.env, { sid })); }
// Whoever still misses it: approved before there was a role, or Discord didn't answer. On a call the game makes every minute or so.
export async function missing(env, now = Date.now()) {
  if (!CAST || !hasKey(env)) return null;
  const mine = await sql(env, "INSERT INTO site_facts (id, at) VALUES ('cast_look', ?1) ON CONFLICT (id) DO UPDATE SET at = excluded.at WHERE at <= ?1 - ?2", now, LOOK).run();
  if (!mine.meta.changes) return null;
  const { results } = await sql(env, `SELECT l.discord FROM discord_links l JOIN discord_people d ON d.discord = l.discord
    WHERE l.state = 'yes' AND COALESCE(d.cast_role, '') <> ? AND COALESCE(d.cast_at, 0) <= ? AND ${APPROVED} ORDER BY COALESCE(d.cast_at, 0), l.id LIMIT 5`, CAST, now - TRY, SEASON).all();
  let n = 0; for (const r of results) if (await give(env, r.discord)) n++;
  return n;
}
export function mindCast(ctx) { if (hasKey(ctx.env) && ctx.waitUntil && !preview(ctx.request)) ctx.waitUntil(missing(ctx.env).catch(e => console.error('Looking for the cast went wrong', e))); }

/* ---------- the pings ---------- */
export const isPing = id => Object.hasOwn(PINGS, id || '');
// Somebody who only picked what they're pinged for still has to answer Smudge's questions.
export const onlyPings = roles => (roles || []).every(id => Object.values(PINGS).some(p => p.role === id));
export async function onPing(env, u, has, id) {
  const p = PINGS[id], had = (has || []).includes(p.role);
  if (!await role(env, had ? 'DELETE' : 'PUT', u.id, p.role, 'Pressed the button')) return say('That didn’t work just now. Try again in a minute.');
  return say(had ? 'You won’t be pinged for **' + p.name + '** any more. Press the button again if you change your mind.'
    : 'You have **' + p.name + '** now. You’ll be pinged when ' + p.when + '. Press the button again to stop.');
}
