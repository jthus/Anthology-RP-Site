import { json, fail, requireUser, body, loadChar, isEnded, endedMessage } from '../../../../lib/server.js';

// Staff: approve a character, or send it back with a note.
// Staff may approve their own sheet, but only after saying they're sure ("own": true): another
// staff member should really check it, and the sheet shows who approved it either way.
export async function onRequestPost({ request, env, params }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can review characters.');
  const row = await loadChar(env, params.id);
  if (!row) return fail(404, 'No character here.');
  if (isEnded(row)) return fail(409, endedMessage(row));
  const b = await body(request).catch(() => null);
  const decision = b && b.decision, note = String((b && b.note) || '').slice(0, 2000);
  if (decision !== 'approve' && decision !== 'changes') return fail(400, 'Choose approve or changes.');
  if (decision === 'changes' && !note.trim()) return fail(400, 'Say what needs changing.');
  const own = row.steamid === u.s.sid;
  if (own && decision === 'approve' && b.own !== true) {
    return fail(409, 'This is your own sheet. Another staff member should really check it.', { own: true });
  }
  const status = decision === 'approve' ? 'approved' : 'changes', now = Date.now();
  // Opening a sheet drops any change that was waiting on it: the player can make it themselves now.
  await env.DB.prepare('UPDATE characters SET status = ?, staff_note = ?, reviewed_by = ?, reviewed_at = ?, growth_change = NULL, growth_asked_at = NULL WHERE id = ?')
    .bind(status, note, u.s.sid, now, row.id).run();
  return json({ ok: true, status, staff_note: note, reviewed_at: now, reviewer: { steamid: u.s.sid, name: u.me.name }, own_review: own });
}
