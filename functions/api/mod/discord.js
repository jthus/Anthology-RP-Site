import { modKey, json, fail, STEAMID, testSite } from '../../../lib/battle-db.js';
import { linkState, tryCode } from '../../../lib/discord.js';

// Nobody plays without a linked Discord. Whoever isn't linked sees a code in the game and types it to Smudge on Discord (lib/discord.js).
//   GET ?steamid=...        {"link": {need, code, title, text}}, to ask every few seconds while the code is on the screen. need true: they can't
//                           play yet, so show title, text and code. Always the newest code: one lasts a day, and works once.
//                           POST /api/mod/session has the same "link", for when somebody joins.
//   POST {steamid, test: true}
//                           only on the preview, and only for test characters: they need a code now, and a minute later they count as linked.
export async function onRequestGet({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const sid = new URL(request.url).searchParams.get('steamid') || '';
  return STEAMID.test(sid) ? json({ link: await linkState(env, sid, testSite(request)) }) : fail(400, 'Add ?steamid= with a SteamID64.');
}
export async function onRequestPost({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  let b; try { b = await request.json(); } catch { b = null; }
  const sid = String(b && b.steamid || '');
  if (!testSite(request) || !b || b.test !== true || !STEAMID.test(sid)) return fail(400, 'There’s nothing to send here. Ask with GET ?steamid=...');
  await tryCode(env, sid);
  return json({ ok: true, link: await linkState(env, sid, true) });
}
