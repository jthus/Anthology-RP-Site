import { json, fail, makeToken, needSecret, sameText, upsertPlayer, player, STEAMID } from '../../../lib/server.js';
import { questionFor, testRound, linkState } from '../../../lib/discord.js';
import { testSite } from '../../../lib/battle-db.js';
import { jobFor } from '../../../lib/jobs-db.js';

// The game server vouches for a player and gets a short session for them (see the mod guide).
export async function onRequestPost({ request, env }) {
  if (needSecret(env) || !env.MOD_HANDOFF_SECRET) return fail(503, 'The game link isn’t switched on yet.');
  if (!sameText(request.headers.get('x-mod-key') || '', env.MOD_HANDOFF_SECRET)) return fail(401, 'Wrong mod key.');
  let b; try { b = await request.json(); } catch { return fail(400, 'Send JSON: {"steamid": "..."}'); }
  const sid = String(b && b.steamid || '');
  if (!STEAMID.test(sid)) return fail(400, 'steamid must be a SteamID64');
  await upsertPlayer(env, sid, b.name ? String(b.name).slice(0, 64) : null, null);
  if (testSite(request)) await testRound(env, sid);
  const { token, exp } = await makeToken(env, sid, 'game');
  const p = await player(env, sid), o = await env.DB.prepare('SELECT off_at FROM players WHERE steamid = ?').bind(sid).first();
  // off: staff took this account off the server, so the game shouldn't let them in (see off.js for the whole list).
  // owner: the site's owner, the only one who gets the staff list and "Who did what" (functions/api/staff/team.js and log.js).
  // discord: {id, name, tag} when somebody on Discord gave this Steam ID, so the game asks "Is this your Discord?" (see discord.js), or null.
  // link: {need, code, title, text}. need: they can't play until their Discord is linked, so show title, text and code and ask again (GET discord.js).
  // job: {id, title, roams, on, away, since, ends} when they have one. roams: their work is out in the city, so don't watch where they are. on: they're clocked in at that place, since and until when. away: but not there. Or null.
  return json({ token, expires: exp, steamid: sid, staff: p.staff, owner: !!p.owner, off: !!(o && o.off_at), discord: await questionFor(env, sid), link: await linkState(env, sid, testSite(request)), job: await jobFor(env, sid, Date.now()) });
}
