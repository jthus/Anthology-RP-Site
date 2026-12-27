import { json, session, player, needSecret } from '../../lib/server.js';
import { testSite } from '../../lib/battle-db.js';

// Once, on the preview: Test Flint gets the sheet back that was put aside for the sheet creator's test. The test's own draft is retired.
const putBack = env => { const who = '76561190000000903', at = Date.now(), aside = "end_note LIKE 'Put aside for a test, was %'"; return env.DB.batch([
  env.DB.prepare("UPDATE characters SET status = 'retired', ended_at = ?2, end_note = 'From trying the sheet creator' WHERE steamid = ?1 AND status = 'draft' AND EXISTS (SELECT 1 FROM characters x WHERE x.steamid = ?1 AND x." + aside + ")").bind(who, at),
  env.DB.prepare("UPDATE characters SET status = substr(end_note, 27), ended_at = NULL, end_note = NULL WHERE steamid = ? AND status = 'retired' AND " + aside).bind(who)
]); };

export async function onRequestGet({ request, env }) {
  if (testSite(request)) await putBack(env);
  if (needSecret(env)) return json({ signedIn: false, available: false });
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
