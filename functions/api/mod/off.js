import { modKey, json } from '../../../lib/battle-db.js';

// Who staff took off the server. The game asks when it starts and every minute or so after, and doesn't let these accounts in
// (or sends them out, if they're already playing). The staff desk shows staff when the game last asked.
// Reply: {"off": ["7656...", ...]}, or one SteamID a line with ?fmt=lines.
export async function onRequestGet({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const now = Date.now(), [list] = await env.DB.batch([
    env.DB.prepare('SELECT steamid FROM players WHERE off_at IS NOT NULL ORDER BY off_at DESC LIMIT 2000'),
    // Written at most once every ten minutes.
    env.DB.prepare("INSERT INTO site_facts (id, at) VALUES ('off_asked', ?1) ON CONFLICT (id) DO UPDATE SET at = excluded.at WHERE at < excluded.at - 600000").bind(now)
  ]);
  const off = list.results.map(r => r.steamid);
  if (new URL(request.url).searchParams.get('fmt') !== 'lines') return json({ off });
  return new Response(off.join('\n') + '\n', { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}
