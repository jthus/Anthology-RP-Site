import { json, fail, requireUser, body, loadChar, isEnded, endedMessage } from '../../../../lib/server.js';
import { staffDid } from '../../../../lib/staff-log.js';
import { castSoon } from '../../../../lib/discord-roles.js';

// Staff answer a sheet: {decision: "approve"} or {decision: "changes", note}, which sends it back to the player.
// Only a sheet that's waiting takes an answer. Two staff members, or the staff desk and the panel in the game, can't both give
// one: whoever comes second gets a 409 that says what happened to it, with its status.
//   seen    the submitted_at of the sheet they read. If the player has sent it again since, they're asked to read it again.
//   reopen  true opens an approved sheet for changes. It has to be said, so nobody does it with a "Send back" that came too late.
//   own     true approves their own sheet. Without it they're asked if they're sure, because another staff member should really
//           check it. The sheet shows who approved it either way.
export async function onRequestPost(ctx) {
  const { request, env, params } = ctx;
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can review characters.');
  const row = await loadChar(env, params.id);
  if (!row) return fail(404, 'No character here.');
  if (isEnded(row)) return fail(409, endedMessage(row));
  const b = await body(request).catch(() => null);
  const decision = b && b.decision, note = String((b && b.note) || '').slice(0, 2000), reopen = decision === 'changes' && b.reopen === true;
  if (decision !== 'approve' && decision !== 'changes') return fail(400, 'Choose approve or changes.');
  if (decision === 'changes' && !note.trim()) return fail(400, 'Say what needs changing.');
  if (row.status !== (reopen ? 'approved' : 'submitted')) return answered(env, row, u.s.sid);
  if (!reopen && b.seen && Number(b.seen) !== row.submitted_at) return fail(409, 'The player has sent this sheet again since you opened it. Read it once more first.', { status: row.status, submitted_at: row.submitted_at });
  const own = row.steamid === u.s.sid;
  if (own && decision === 'approve' && b.own !== true) {
    return fail(409, 'This is your own sheet. Another staff member should really check it.', { own: true });
  }
  const status = decision === 'approve' ? 'approved' : 'changes', now = Date.now();
  // Opening a sheet drops any change that was waiting on it: the player can make it themselves now.
  const r = await env.DB.prepare(`UPDATE characters SET status = ?, staff_note = ?, reviewed_by = ?, reviewed_at = ?, growth_change = NULL, growth_asked_at = NULL
     WHERE id = ? AND status = ? AND COALESCE(submitted_at, 0) = ?`).bind(status, note, u.s.sid, now, row.id, row.status, row.submitted_at || 0).run();
  if (!r.meta.changes) return answered(env, await loadChar(env, row.id), u.s.sid);
  const name = row.name || 'Unnamed', sheet = own ? 'their own sheet (' + name + ')' : name + '’s sheet';
  await staffDid(env, u.s.sid, reopen ? 'opened ' + sheet + ' for changes' : decision === 'approve' ? 'approved ' + sheet : 'sent ' + sheet + ' back', { why: note, about: row.steamid, item: 'sheet:' + row.id });
  if (decision === 'approve') castSoon(ctx, row.steamid);
  return json({ ok: true, status, staff_note: note, reviewed_at: now, reviewer: { steamid: u.s.sid, name: u.me.name }, own_review: own });
}
// Too late: what has become of the sheet, and who did that.
async function answered(env, row, me) {
  if (!row) return fail(404, 'No character here.');
  if (isEnded(row)) return fail(409, endedMessage(row));
  const by = row.reviewed_by, p = by ? await env.DB.prepare('SELECT name FROM players WHERE steamid = ?').bind(by).first() : null;
  const who = by === me ? 'You’ve' : ((p && p.name) || 'Another staff member') + ' has';
  const says = row.status === 'approved' ? who + ' already approved this sheet.' : row.status === 'changes' ? who + ' already sent this sheet back. It’s with the player now.'
    : row.status === 'submitted' ? 'This sheet is waiting for an answer again. Read it once more first.' : 'This sheet isn’t waiting for staff. The player is still working on it.';
  return fail(409, says, { status: row.status, ...(row.status !== 'draft' && by ? { reviewer: { steamid: by, name: (p && p.name) || null }, reviewed_at: row.reviewed_at } : {}) });
}
