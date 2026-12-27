import { json, fail, requireUser, body } from '../../lib/server.js';
import { questionFor, linkedTo, answer } from '../../lib/discord.js';
import { tellStaff } from '../../lib/discord-bot.js';

// "Is this your Discord?" on the website (connect.html). Whoever is signed in here has proved it's their Steam account, so an
// answer counts just like one in the game, and the game doesn't ask again.
//   GET             {"steam": their Steam name, "steamid", "ask": {id, name, tag} or null, "linked": {name, tag} or null}
//   POST {id, yes}  the answer. {"ok": true, "yes": true or false} and the same again, with the next question if there is one.
const state = async (env, u) => ({ steam: u.me.name || '', steamid: u.s.sid, ask: await questionFor(env, u.s.sid), linked: await linkedTo(env, u.s.sid) });
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  return json(await state(env, u));
}
export async function onRequestPost({ request, env, waitUntil }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  const b = await body(request).catch(() => null);
  if (!b || !Number.isSafeInteger(b.id) || typeof b.yes !== 'boolean') return fail(400, 'Send JSON: {"id": 12, "yes": true}');
  const r = await answer(env, u.s.sid, b.id, b.yes, 'on the website');
  if (r.error) return fail(r.status, r.error, await state(env, u));
  if (r.tell) waitUntil(tellStaff(env, r.tell));
  return json({ ok: true, yes: r.linked, ...await state(env, u) });
}
