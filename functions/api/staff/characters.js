import { json, fail, requireUser, shape } from '../../../lib/server.js';

const OPEN = "c.status NOT IN ('retired', 'dead')";
const NAMES = `SELECT c.*, p.name AS owner_name, r.name AS reviewer_name, e.name AS ender_name,
  (SELECT tag FROM discord_links WHERE steamid = c.steamid AND state = 'yes') AS owner_discord FROM characters c
  LEFT JOIN players p ON p.steamid = c.steamid LEFT JOIN players r ON r.steamid = c.reviewed_by LEFT JOIN players e ON e.steamid = c.ended_by`;

// Staff: characters, newest first, filtered by status. "retire" lists open retirement requests;
// "desk" is everything past the draft stage, for the staff desk to sort into its groups.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can see this.');
  const st = new URL(request.url).searchParams.get('status') || 'submitted';
  const asks = st === 'retire', desk = st === 'desk';
  const where = asks ? `WHERE c.retire_requested_at IS NOT NULL AND ${OPEN}` :
    desk ? "WHERE c.status <> 'draft'" :
    ['draft', 'submitted', 'approved', 'changes', 'retired', 'dead'].includes(st) ? 'WHERE c.status = ?' : '';
  const q = env.DB.prepare(
    `${NAMES} ${where}
     ORDER BY COALESCE(c.retire_requested_at, c.submitted_at, c.updated_at) DESC LIMIT ${desk ? 500 : 300}`
  );
  const { results } = await (where && !asks && !desk ? q.bind(st) : q).all();
  const counts = await env.DB.prepare('SELECT status, COUNT(*) AS n FROM characters GROUP BY status').all();
  const waiting = await env.DB.prepare(`SELECT COUNT(*) AS n FROM characters c WHERE c.retire_requested_at IS NOT NULL AND ${OPEN}`).first();
  return json({
    characters: results.map(r => shape(r)),
    counts: { ...Object.fromEntries(counts.results.map(r => [r.status, r.n])), retire: waiting.n }
  });
}
