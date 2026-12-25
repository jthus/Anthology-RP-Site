import { json, fail, requireUser, body, loadChar, isEnded, endedMessage } from '../../../../lib/server.js';
import { B, activeFightOf } from '../../../../lib/battle-db.js';
import { staffDid } from '../../../../lib/staff-log.js';

const MAX = B.CFG.heroMax;

async function view(env, id) {
  const row = await env.DB.prepare('SELECT hero_points, hero_award_at FROM characters WHERE id = ?').bind(id).first();
  const { results } = await env.DB.prepare(
    `SELECT h.at, h.delta, h.total, h.why, h.note, h.by_id, p.name AS by_name FROM hero_log h LEFT JOIN players p ON p.steamid = h.by_id
     WHERE h.char_id = ? ORDER BY h.id DESC LIMIT 20`
  ).bind(id).all();
  const next = row.hero_award_at ? row.hero_award_at + B.CFG.heroEveryMs : 0;
  return {
    points: row.hero_points ?? 1, max: MAX, next_at: next > Date.now() ? next : null,   // when a fight can pay them again
    log: (results || []).map(r => ({ at: r.at, delta: r.delta, total: r.total, why: r.why, note: r.note || '', by: r.by_id ? { steamid: r.by_id, name: r.by_name || null } : null }))
  };
}

// A hero's Hero Points and the last changes to them. Their owner and staff can read it.
export async function onRequestGet({ request, env, params }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  const row = await loadChar(env, params.id);
  if (!row || (row.steamid !== u.s.sid && !u.me.staff)) return fail(404, 'No character here.');
  return json(await view(env, row.id));
}

// Staff: give a point or take one, with the reason: {"do": "give" | "take", "note": "..."}. Not during a fight.
export async function onRequestPost({ request, env, params }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can do this.');
  const row = await loadChar(env, params.id);
  if (!row) return fail(404, 'No character here.');
  if (isEnded(row)) return fail(409, endedMessage(row));
  if (row.status !== 'approved') return fail(409, 'Hero Points start once the sheet is approved.');
  const b = await body(request).catch(() => null), what = b && b.do, note = String((b && b.note) || '').trim().slice(0, 200);
  if (what !== 'give' && what !== 'take') return fail(400, 'Choose give or take.');
  if (!note) return fail(400, 'Say why. It goes in the record.');
  if (await activeFightOf(env, row.steamid)) return fail(409, 'They’re in a fight. Change it once it’s over.');
  const d = what === 'give' ? 1 : -1, now = Date.now();
  const res = await env.DB.prepare('UPDATE characters SET hero_points = hero_points + ? WHERE id = ? AND hero_points + ? BETWEEN 0 AND ?').bind(d, row.id, d, MAX).run();
  if (!res.meta.changes) return fail(409, d > 0 ? 'They already hold ' + MAX + ', the most anyone can.' : 'They have none to take.');
  await env.DB.prepare(
    `INSERT INTO hero_log (char_id, at, delta, total, why, note, battle_id, by_id) SELECT id, ?, ?, hero_points, 'staff', ?, NULL, ? FROM characters WHERE id = ?`
  ).bind(now, d, note, u.s.sid, row.id).run();
  const name = row.name || 'Unnamed';
  await staffDid(env, u.s.sid, d > 0 ? 'gave ' + name + ' a Hero Point' : 'took a Hero Point from ' + name, { why: note, about: row.steamid, item: 'sheet:' + row.id });
  return json({ ok: true, ...(await view(env, row.id)) });
}
