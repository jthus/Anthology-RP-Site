import { modKey, json, sweepStale } from '../../../../lib/battle-db.js';

// The zones where walking in would do something: staff armed an encounter there, or a fight is on there that
// players can join. The game server asks this once every few seconds, then calls /battle/enter only for players
// standing in one of these zones, instead of asking for every player.
// Reply: {"zones":["bank_main","docks"]}
export async function onRequestGet({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  await sweepStale(env);
  const rows = await env.DB.prepare(
    `SELECT zone FROM battle_setups WHERE armed = 1
     UNION SELECT zone FROM battles WHERE status = 'running' AND source IN ('staff', 'game') AND zone <> ''`
  ).all();
  return json({ zones: (rows.results || []).map(r => r.zone).filter(Boolean).sort() });
}
