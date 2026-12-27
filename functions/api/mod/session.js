import { json, fail, makeToken, needSecret, sameText, upsertPlayer, player, STEAMID } from '../../../lib/server.js';
import { testRound, linkState } from '../../../lib/discord.js';
import { testSite } from '../../../lib/battle-db.js';
import { jobFor } from '../../../lib/jobs-db.js';

// On the preview only: Test Flint plays somebody new while the game's sheet creator is being tried. The sheet they had is put aside as retired at
// sign-in, with what it was in the note, so it can go back. A sheet made since then stays.
const AS_NEW = '76561190000000903';
const putAside = env => env.DB.prepare("UPDATE characters SET end_note = 'Put aside for a test, was ' || status, status = 'retired', ended_at = ? WHERE steamid = ? AND created_at < ? AND status NOT IN ('retired', 'dead')")
  .bind(Date.now(), AS_NEW, Date.UTC(2026, 11, 27)).run();

// The game server vouches for a player and gets a short session for them (see the mod guide).
export async function onRequestPost({ request, env }) {
  if (needSecret(env) || !env.MOD_HANDOFF_SECRET) return fail(503, 'The game link isn’t switched on yet.');
  if (!sameText(request.headers.get('x-mod-key') || '', env.MOD_HANDOFF_SECRET)) return fail(401, 'Wrong mod key.');
  let b; try { b = await request.json(); } catch { return fail(400, 'Send JSON: {"steamid": "..."}'); }
  const sid = String(b && b.steamid || '');
  if (!STEAMID.test(sid)) return fail(400, 'steamid must be a SteamID64');
  await upsertPlayer(env, sid, b.name ? String(b.name).slice(0, 64) : null, null);
  if (testSite(request)) { await testRound(env, sid); if (sid === AS_NEW) await putAside(env); }
  const { token, exp } = await makeToken(env, sid, 'game');
  const p = await player(env, sid), o = await env.DB.prepare('SELECT off_at FROM players WHERE steamid = ?').bind(sid).first();
  // off: staff took this account off the server, so the game shouldn't let them in (see off.js for the whole list).
  // owner: the site's owner, the only one who gets the staff list and "Who did what" (functions/api/staff/team.js and log.js).
  // link: {need, code, title, text}. need: they can't play until their Discord is linked, so show title, text and code and ask again (GET discord.js).
  // job: {id, title, roams, on, away, since, ends} when they have one. roams: their work is out in the city, so don't watch where they are. on: they're clocked in at that place, since and until when. away: but not there. Or null.
  return json({ token, expires: exp, steamid: sid, staff: p.staff, owner: !!p.owner, off: !!(o && o.off_at), link: await linkState(env, sid, testSite(request)), job: await jobFor(env, sid, Date.now()) });
}
