import { requireUser } from '../../../lib/server.js';
import { json, fail, readJson, cleanLine } from '../../../lib/battle-db.js';

// Staff: the stat line for each NPC type the game spawns (npc_thug, npc_gunman...).
export async function onRequestPost({ request, env }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can do this.');
  const b = await readJson(request);
  const id = String(b && b.id || '').trim().slice(0, 64);
  if (!/^[A-Za-z0-9_.:-]+$/.test(id)) return fail(400, 'The type id is the name the game uses, like npc_thug: letters, numbers and _ only.');
  const kind = b.kind === 'bystander' ? 'bystander' : 'enemy';
  const line = cleanLine(b.line || {});
  if (kind === 'bystander') { line.minion = true; line.tough = 0; line.impervious = 0; line.attacks = []; }
  const name = String(b.name || id).trim().slice(0, 60) || id;
  await env.DB.prepare(
    `INSERT INTO npc_types (id, name, kind, line, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, kind = excluded.kind, line = excluded.line, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).bind(id, name, kind, JSON.stringify(line), Date.now(), u.s.sid).run();
  return json({ ok: true, type: { id, name, kind, line } });
}

export async function onRequestDelete({ request, env }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can do this.');
  const id = new URL(request.url).searchParams.get('id') || '';
  await env.DB.prepare('DELETE FROM npc_types WHERE id = ?').bind(id).run();
  return json({ ok: true });
}
