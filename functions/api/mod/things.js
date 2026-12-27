import { modKey, readJson, json, fail, STEAMID } from '../../../lib/battle-db.js';
import { thingsOf, act, ACTS } from '../../../lib/things-db.js';

// What somebody has on them: a grid of pockets, a bag, what they carry, and their stash.
// GET ?steamid=...            {pockets: {w, h, things}, bag: null or {id, name, w, h, things, ...}, carried, stash: {open, things}, cash, shown, locked}
//                             thing: {id, item, name, text, pic, kind, spot, w, h, sign, can, fits} and in the pockets also {box, x, y, turn}.
//                             w and h are the thing's own size. turn: 1 means it lies the other way, so h across and w down.
// POST {"do", "steamid", "thing"}   answers with all of that again, or 409 {error, why} with a sentence for the player
//   stow       from where it's carried into the first free squares      carry   {"to": "belt1"}, or the first place that's free
//   move       {"box": "pockets" or "bag", "x", "y", "turn"}            bag_on, bag_off   (bag_off needs no thing)
//   use        eat or drink it. The answer also has says                throw   it's gone
// why: "fight", "full", "gone", "place" (it doesn't go there), "bag" (there's one on, or it isn't empty), "busy", "nobody"
const answer = r => r.error ? fail(r.status, r.error, { why: r.why }) : json({ ok: true, ...r });
export async function onRequestGet({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const sid = new URL(request.url).searchParams.get('steamid') || '';
  return STEAMID.test(sid) ? answer(await thingsOf(env, sid, Date.now())) : fail(400, 'steamid must be a SteamID64');
}
export async function onRequestPost({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const b = await readJson(request) || {};
  if (!STEAMID.test(String(b.steamid || ''))) return fail(400, 'steamid must be a SteamID64');
  if (!ACTS.includes(b.do)) return fail(400, 'do is one of ' + ACTS.join(', ') + '.');
  return answer(await act(env, String(b.steamid), b, Date.now()));
}
