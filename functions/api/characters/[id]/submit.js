import { json, fail, requireUser, loadChar, withServerFacts, check, isEnded, endedMessage, otherActive, TWO_OPEN } from '../../../../lib/server.js';
import { rulesFor } from '../../../../lib/gear.js';

// Send a finished character to staff. The server checks the sheet itself.
export async function onRequestPost({ request, env, params }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  const row = await loadChar(env, params.id);
  if (!row || row.steamid !== u.s.sid) return fail(404, 'No character here.');
  if (isEnded(row)) return fail(409, endedMessage(row));
  if (row.status === 'approved') return fail(409, 'This character is already approved.');
  if (row.status === 'submitted') return json({ ok: true, status: 'submitted' });
  if (await otherActive(env, row)) return fail(409, TWO_OPEN);
  const c = check(withServerFacts(row, JSON.parse(row.data)), await rulesFor(env));
  if (!c.ok) return fail(422, 'There are still things to fix before staff can look at it.', { issues: c.issues });
  const now = Date.now();
  await env.DB.prepare("UPDATE characters SET status = 'submitted', submitted_at = ?, ok = 1, issues = ? WHERE id = ?")
    .bind(now, JSON.stringify(c.issues), row.id).run();
  return json({ ok: true, status: 'submitted', submitted_at: now });
}
