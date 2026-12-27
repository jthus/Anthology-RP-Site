import { modKey, json, fail, STEAMID, testSite } from '../../../lib/battle-db.js';
import { questions, questionFor, answer, testQuestion, linkState } from '../../../lib/discord.js';
import { tellStaff } from '../../../lib/discord-bot.js';

// Players can answer on the website too (../discord-link.js). Then the question is gone from here, so nobody is asked twice.
// "Is this your Discord?" Somebody on Discord gave this player's Steam ID, and only the game knows who is really playing on it.
//   GET                     {"asks": [{steamid, id, name, tag}]}: every question that waits. (POST /api/mod/session has a player's own
//                           one as "discord" too, so asking for this list is only needed for people already in the game.)
//   GET ?steamid=...        {"discord": their question or null, "link": {need, code, title, text}}, to ask every few seconds while they link their Discord.
//                           need true: they can't play yet. With a question in "discord", show that first. Otherwise show title, text and code.
//                           Always show the newest code: one lasts a day, and works once.
//   POST {steamid, id, yes: true or false}
//                           the answer to question id. {"ok": true, "linked": true or false, "next": another question or null, "link": the same as above}.
//                           404 or 409: the question is gone (answered on the website, or taken back on Discord), so just close the window.
//   POST {steamid, test: true}
//                           only on the preview: a made-up question for this player, to try the window with. {"ok": true, "discord": the question}
// name is what they're called on Discord, tag their Discord username. Leaving without an answer sends nothing: it's asked again next time.
export async function onRequestGet({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const sid = new URL(request.url).searchParams.get('steamid');
  if (sid !== null) return STEAMID.test(sid) ? json({ discord: await questionFor(env, sid), link: await linkState(env, sid, testSite(request)) }) : fail(400, 'steamid must be a SteamID64');
  return json({ asks: await questions(env) });
}
export async function onRequestPost({ request, env, waitUntil }) {
  const bad = modKey(request, env); if (bad) return bad;
  let b; try { b = await request.json(); } catch { b = null; }
  const sid = String(b && b.steamid || '');
  if (b && b.test === true && STEAMID.test(sid) && testSite(request)) { await testQuestion(env, sid); return json({ ok: true, discord: await questionFor(env, sid), link: await linkState(env, sid, true) }); }
  if (!b || !STEAMID.test(sid) || !Number.isSafeInteger(b.id) || typeof b.yes !== 'boolean') return fail(400, 'Send JSON: {"steamid": "7656...", "id": 12, "yes": true}');
  const r = await answer(env, sid, b.id, b.yes);
  if (r.error) return fail(r.status, r.error);
  if (r.tell) { const told = tellStaff(env, r.tell); if (waitUntil) waitUntil(told); else await told; }
  return json({ ok: true, linked: r.linked, next: await questionFor(env, sid), link: await linkState(env, sid, testSite(request)) });
}
