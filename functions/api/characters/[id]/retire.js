import { json, fail, requireUser, body, loadChar, isEnded, endedMessage, deletable } from '../../../../lib/server.js';

// A player asks staff to retire their character, or takes the request back.
export async function onRequestPost({ request, env, params }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  const row = await loadChar(env, params.id);
  if (!row || row.steamid !== u.s.sid) return fail(404, 'No character here.');
  if (isEnded(row)) return fail(409, endedMessage(row));
  const b = await body(request).catch(() => null);
  if (b && b.cancel) {
    await env.DB.prepare('UPDATE characters SET retire_requested_at = NULL WHERE id = ?').bind(row.id).run();
    return json({ ok: true, retire_requested_at: null });
  }
  if (deletable(row)) return fail(409, 'This character hasn’t rolled yet, so you can delete it yourself.');
  const reason = String((b && b.reason) || '').trim().slice(0, 2000);
  if (!reason) return fail(400, 'Say why they’re leaving, so staff can plan it.');
  const now = Date.now();
  await env.DB.prepare('UPDATE characters SET retire_reason = ?, retire_requested_at = ?, end_note = NULL WHERE id = ?').bind(reason, now, row.id).run();
  return json({ ok: true, retire_reason: reason, retire_requested_at: now });
}
