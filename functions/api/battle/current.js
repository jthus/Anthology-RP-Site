import { requireUser } from '../../../lib/server.js';
import { B, json, fightOf, runBattle, fightLog, forThem } from '../../../lib/battle-db.js';

// The player's fight, as their window shows it. ?since=N adds the log lines after event N.
// Works with the game's Bearer token or the website's sign-in cookie.
// The game's server can get the same thing for everyone in a fight at once: GET /api/mod/battle/{id}/views.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  const sid = u.s.sid;
  const f = await fightOf(env, sid, { recent: true });
  if (!f) return json({ fight: null });
  const r = await runBattle(env, f.id, null);
  if (r.error) return json({ fight: null });
  const since = Math.max(0, Number(new URL(request.url).searchParams.get('since')) || 0);
  const { log } = await fightLog(env, f.id, since);
  return json({ fight: B.view(r.st, sid, r.ctx), log: forThem(log, sid) });
}
