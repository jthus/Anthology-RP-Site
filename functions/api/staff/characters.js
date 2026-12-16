import { json, fail, requireUser, shape } from '../../../lib/server.js';

// Staff: every character, newest first, filtered by status.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can see this.');
  const st = new URL(request.url).searchParams.get('status') || 'submitted';
  const where = ['draft', 'submitted', 'approved', 'changes'].includes(st) ? 'WHERE c.status = ?' : '';
  const q = env.DB.prepare(
    `SELECT c.*, p.name AS owner_name FROM characters c LEFT JOIN players p ON p.steamid = c.steamid ${where}
     ORDER BY COALESCE(c.submitted_at, c.updated_at) DESC LIMIT 300`
  );
  const { results } = await (where ? q.bind(st) : q).all();
  const counts = await env.DB.prepare('SELECT status, COUNT(*) AS n FROM characters GROUP BY status').all();
  return json({ characters: results.map(r => shape(r)), counts: Object.fromEntries(counts.results.map(r => [r.status, r.n])) });
}
