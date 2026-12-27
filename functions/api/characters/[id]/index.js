import { json, fail, requireUser, body, loadChar, shape, withServerFacts, check, charName, SHEET, MAX_BYTES, isEnded, endedMessage, deletable } from '../../../../lib/server.js';
import { rulesFor } from '../../../../lib/gear.js';
import { missing } from '../../../../lib/things-db.js';

// Read one character: its owner and staff can.
export async function onRequestGet({ request, env, params }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  const row = await env.DB.prepare(
    `SELECT c.*, p.name AS owner_name, r.name AS reviewer_name, e.name AS ender_name FROM characters c LEFT JOIN players p ON p.steamid = c.steamid
     LEFT JOIN players r ON r.steamid = c.reviewed_by LEFT JOIN players e ON e.steamid = c.ended_by WHERE c.id = ?`
  ).bind(params.id).first();
  if (!row || (row.steamid !== u.s.sid && !u.me.staff)) return fail(404, 'No character here.');
  return json({ character: shape(row, { data: true }), mine: row.steamid === u.s.sid });
}

// Save changes. Approved sheets are locked; editing a submitted one takes it back to a draft.
export async function onRequestPut({ request, env, params }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  const row = await loadChar(env, params.id);
  if (!row || row.steamid !== u.s.sid) return fail(404, 'No character here.');
  if (isEnded(row)) return fail(409, endedMessage(row), { status: row.status });
  if (row.status === 'approved') return fail(409, 'This character is approved, so it’s locked. Ask staff to open it for changes.', { status: row.status });
  let b; try { b = await body(request); } catch { return fail(413, 'That character is too big to save. Try a smaller picture.'); }
  if (!b || typeof b.data !== 'object') return fail(400, 'That wasn’t a character.');
  const data = withServerFacts(row, b.data);
  SHEET.cleanNames(data.id);
  const text = JSON.stringify(data);
  if (text.length > MAX_BYTES) return fail(413, 'That character is too big to save. Try a smaller picture.');
  const gone = await missing(env, row, data); if (gone) return fail(409, gone);
  const c = check(data, await rulesFor(env)), now = Date.now();
  const status = row.status === 'submitted' ? 'draft' : row.status;
  await env.DB.prepare(
    'UPDATE characters SET name = ?, data = ?, status = ?, spent = ?, budget = ?, ok = ?, issues = ?, updated_at = ? WHERE id = ?'
  ).bind(charName(data), text, status, c.spent, c.budget, c.ok ? 1 : 0, JSON.stringify(c.issues), now, row.id).run();
  return json({ ok: true, status, updated_at: now, spent: c.spent, budget: c.budget, ready: c.ok, pulledBack: status !== row.status });
}

// Throw away a character before its dice are rolled. After the roll it stays: only staff can retire it.
export async function onRequestDelete({ request, env, params }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  const row = await loadChar(env, params.id);
  if (!row || row.steamid !== u.s.sid) return fail(404, 'No character here.');
  if (isEnded(row)) return fail(409, 'Past characters are kept on file.');
  if (!deletable(row)) return fail(409, row.roll_total ? 'This character has rolled, so it stays. Ask staff to retire it.' : 'Approved characters can only be retired by staff.');
  const r = await env.DB.prepare("DELETE FROM characters WHERE id = ? AND roll_total IS NULL AND status NOT IN ('approved', 'retired', 'dead')").bind(row.id).run();
  if (!r.meta || r.meta.changes !== 1) return fail(409, 'This character has rolled, so it stays. Ask staff to retire it.');
  return json({ ok: true });
}
