import { modKey, json, summary, sweepStale } from '../../../../lib/battle-db.js';

// Every fight that's on, so the game server learns about ones it didn't start (staff ones, for example),
// and which players are still in each.
export async function onRequestGet({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  await sweepStale(env);
  const rows = await env.DB.prepare(`SELECT * FROM battles WHERE status = 'running' ORDER BY created_at DESC LIMIT 50`).all();
  return json({
    encounters: (rows.results || []).map(r => {
      let players = [];
      try { players = Object.values(JSON.parse(r.state).actors).filter(a => a.kind === 'player' && !a.gone).map(a => a.steamid); } catch { /* skip */ }
      return Object.assign(summary(r), { players });
    })
  });
}
