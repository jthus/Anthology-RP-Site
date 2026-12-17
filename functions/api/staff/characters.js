import { json, fail, requireUser, shape } from '../../../lib/server.js';

const OPEN = "c.status NOT IN ('retired', 'dead')";

// Staff: every character, newest first, filtered by status. "retire" lists open retirement requests.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can see this.');
  const st = new URL(request.url).searchParams.get('status') || 'submitted';
  const asks = st === 'retire';
  const where = asks ? `WHERE c.retire_requested_at IS NOT NULL AND ${OPEN}` :
    ['draft', 'submitted', 'approved', 'changes', 'retired', 'dead'].includes(st) ? 'WHERE c.status = ?' : '';
  const q = env.DB.prepare(
    `SELECT c.*, p.name AS owner_name FROM characters c LEFT JOIN players p ON p.steamid = c.steamid ${where}
     ORDER BY COALESCE(c.retire_requested_at, c.submitted_at, c.updated_at) DESC LIMIT 300`
  );
  const { results } = await (where && !asks ? q.bind(st) : q).all();
  const counts = await env.DB.prepare('SELECT status, COUNT(*) AS n FROM characters GROUP BY status').all();
  const waiting = await env.DB.prepare(`SELECT COUNT(*) AS n FROM characters c WHERE c.retire_requested_at IS NOT NULL AND ${OPEN}`).first();
  return json({
    characters: results.map(r => shape(r)),
    counts: { ...Object.fromEntries(counts.results.map(r => [r.status, r.n])), retire: waiting.n }
  });
}
