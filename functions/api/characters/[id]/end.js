import { json, fail, requireUser, body, loadChar, isEnded, endedMessage } from '../../../../lib/server.js';
import { deathNews } from '../../../../lib/news-db.js';
import { staffDid } from '../../../../lib/staff-log.js';

// Staff: retire a character, mark it dead, or keep it active and answer the player's request.
export async function onRequestPost({ request, env, params }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can do this.');
  const row = await loadChar(env, params.id);
  if (!row) return fail(404, 'No character here.');
  if (isEnded(row)) return fail(409, endedMessage(row));
  const b = await body(request).catch(() => null);
  const decision = b && b.decision, note = String((b && b.note) || '').trim().slice(0, 2000), now = Date.now();
  const name = row.name || 'Unnamed', about = { why: note, about: row.steamid, item: 'sheet:' + row.id };
  if (decision === 'keep') {
    if (!row.retire_requested_at) return fail(409, 'There’s no retirement request to answer.');
    if (!note) return fail(400, 'Tell the player why they’re staying.');
    await env.DB.prepare('UPDATE characters SET retire_requested_at = NULL, end_note = ?, ended_by = ? WHERE id = ?').bind(note, u.s.sid, row.id).run();
    await staffDid(env, u.s.sid, 'kept ' + name + ' active', about);
    return json({ ok: true, status: row.status, end_note: note });
  }
  if (decision !== 'retire' && decision !== 'dead') return fail(400, 'Choose retire, dead or keep.');
  const status = decision === 'dead' ? 'dead' : 'retired';
  await env.DB.prepare('UPDATE characters SET status = ?, ended_at = ?, ended_by = ?, end_note = ?, retire_requested_at = NULL WHERE id = ?')
    .bind(status, now, u.s.sid, note, row.id).run();
  await staffDid(env, u.s.sid, status === 'dead' ? 'marked ' + name + ' dead' : 'retired ' + name, about);
  if (status === 'dead') { try { await deathNews(env, row, now); } catch (e) { console.error('No story for ' + row.id, e); } }
  return json({ ok: true, status, ended_at: now, end_note: note });
}
