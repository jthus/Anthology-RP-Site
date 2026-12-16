import { json, fail, makeToken, needSecret, sameText, upsertPlayer, player, STEAMID } from '../../../lib/server.js';

// The game server vouches for a player and gets a short session for them (see the mod guide).
export async function onRequestPost({ request, env }) {
  if (needSecret(env) || !env.MOD_HANDOFF_SECRET) return fail(503, 'The game link isn’t switched on yet.');
  if (!sameText(request.headers.get('x-mod-key') || '', env.MOD_HANDOFF_SECRET)) return fail(401, 'Wrong mod key.');
  let b; try { b = await request.json(); } catch { return fail(400, 'Send JSON: {"steamid": "..."}'); }
  const sid = String(b && b.steamid || '');
  if (!STEAMID.test(sid)) return fail(400, 'steamid must be a SteamID64');
  await upsertPlayer(env, sid, b.name ? String(b.name).slice(0, 64) : null, null);
  const { token, exp } = await makeToken(env, sid, 'game');
  const p = await player(env, sid);
  return json({ token, expires: exp, steamid: sid, staff: p.staff });
}
