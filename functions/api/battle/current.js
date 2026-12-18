import { requireUser } from '../../../lib/server.js';
import { B, json, fightOf, runBattle } from '../../../lib/battle-db.js';

// The player's fight, as their window shows it. ?since=N adds the log lines after event N.
// Works with the game's Bearer token or the website's sign-in cookie.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  const sid = u.s.sid;
  const f = await fightOf(env, sid, { recent: true });
  if (!f) return json({ fight: null });
  const r = await runBattle(env, f.id, null);
  if (r.error) return json({ fight: null });
  const since = Math.max(0, Number(new URL(request.url).searchParams.get('since')) || 0);
  const rows = since
    ? await env.DB.prepare('SELECT data FROM battle_events WHERE battle_id = ? AND seq > ? ORDER BY seq LIMIT 60').bind(f.id, since).all()
    : await env.DB.prepare('SELECT data FROM battle_events WHERE battle_id = ? ORDER BY seq DESC LIMIT 15').bind(f.id).all();
  const log = (rows.results || []).map(x => JSON.parse(x.data)).filter(e => e.text).sort((a, b) => a.seq - b.seq)
    .map(e => ({ seq: e.seq, type: e.type, text: e.text }));
  return json({ fight: B.view(r.st, sid, r.ctx), log });
}
