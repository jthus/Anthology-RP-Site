import { json, session, player, needSecret } from '../../lib/server.js';
import { steps } from '../../lib/test-setup.js';

export async function onRequestGet({ request, env }) {
  if (needSecret(env)) return json({ signedIn: false, available: false });
  await steps(env, request).catch(() => {});     // only on the preview, for tests in the game
  const s = await session(request, env);
  if (!s) return json({ signedIn: false, available: true });
  const p = await player(env, s.sid);
  if (!p.staff) return json({ signedIn: true, available: true, ...p });
  // Staff: what's waiting on the staff desk, for the count by its link.
  const d = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM characters WHERE status = 'submitted') AS sheets,
            (SELECT COUNT(*) FROM characters WHERE growth_asked_at IS NOT NULL AND status = 'approved') AS changes,
            (SELECT COUNT(*) FROM characters WHERE retire_requested_at IS NOT NULL AND status NOT IN ('retired', 'dead')) AS retire,
            (SELECT COUNT(*) FROM characters WHERE fight_death IS NOT NULL AND status NOT IN ('retired', 'dead')) AS deaths,
            (SELECT COUNT(*) FROM battles WHERE status = 'running') AS fights,
            (SELECT COUNT(DISTINCT kind || item) FROM phone_reports WHERE done_at IS NULL) AS phone`
  ).first();
  const desk = { sheets: d.sheets, changes: d.changes, retire: d.retire, deaths: d.deaths, fights: d.fights, phone: d.phone, waiting: d.sheets + d.changes + d.retire + d.deaths + d.phone };
  return json({ signedIn: true, available: true, ...p, desk });
}
