import { modKey, readJson, json, fail } from '../../../lib/battle-db.js';
import { trade } from '../../../lib/things-db.js';

// A whole trade in one step, or nothing at all. The game's server makes sure they stand together, were asked, and both agreed.
// POST {"id": "one for each trade window", "a": {"steamid", "things": [ids], "money": 0}, "b": {"steamid", "things": [ids], "money": 25}}
//      Good: {ok, a, b}, each like GET /api/mod/things. The same id again gives the same answer and trades nothing twice.
//      Refused: 409 {error, other, who, why}. who: "a", "b" or "". error is the sentence for that one, other the one for the other side.
//      why: "fight", "gone", "not_here" (it's in the stash), "bag" (it isn't empty), "money", "full", "busy", "nobody"
// "check": true (no id needed) answers the same way and moves nothing. Ask whenever what's in the trade changes, so people hear that
// there's no room before they agree.
export async function onRequestPost({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const r = await trade(env, await readJson(request) || {}, Date.now());
  return r.error ? fail(r.status, r.error, { why: r.why, who: r.who || '', other: r.other || '' }) : json({ ok: true, ...r });
}
