import { modKey, readJson, json, fail, STEAMID } from '../../../lib/battle-db.js';
import { radios, take, dispatch } from '../../../lib/radio-db.js';

// What's on the police radios, for the game's server. One question for everybody, not one for each player.
// GET ?v=<the last v>                      {v, radios: [{steamid, num}], calls: [{id, where, text, who, at, took}]}, or {same: true} if nothing changed.
//                                          radios: only those that work and are on somebody (pockets or bag), not in a stash. Newest call first, at in
//                                          seconds since 1970. took: "" or the number of the radio that took it. Nobody hears here who made a
//                                          call without a name, or that there are calls for the hospital.
// POST {"do":"take","steamid","id"}        that player goes there. "num" says which radio, if they have several on them. Answers like GET, or 409
//                                          {error, why}: "taken", "gone" (it's over) or "no_radio". Sent twice it's still theirs.
// POST {"do":"dispatch","where","text"}    the game reports something itself. It's from "Dispatch".
const answer = r => r.error ? fail(r.status, r.error, r.why ? { why: r.why } : undefined) : json({ ok: true, ...r });
export async function onRequestGet({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  return answer(await radios(env, Date.now(), new URL(request.url).searchParams.get('v')));
}
export async function onRequestPost({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const b = await readJson(request) || {}, now = Date.now();
  if (b.do === 'dispatch') return answer(await dispatch(env, b, now));
  if (b.do !== 'take') return fail(400, 'do is "take" or "dispatch".');
  return STEAMID.test(String(b.steamid || '')) ? answer(await take(env, String(b.steamid), b, now)) : fail(400, 'steamid must be a SteamID64');
}
