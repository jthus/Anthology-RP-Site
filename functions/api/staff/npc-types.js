import { requireUser } from '../../../lib/server.js';
import { json, fail, readJson, cleanLine, STOCK, LOOK_ID } from '../../../lib/battle-db.js';
import { staffDid } from '../../../lib/staff-log.js';

// Staff: the bestiary. Saving a stock entry keeps a changed copy under its id; a new entry gets an id made from its name.
export async function onRequestPost({ request, env }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can do this.');
  const b = await readJson(request);
  if (!b) return fail(400, 'Send JSON.');
  const name = String(b.name || '').trim().slice(0, 60);
  if (!name) return fail(400, 'Give it a name.');
  const group = ['grunt', 'villain', 'bystander'].includes(b.group) ? b.group : 'grunt';
  const kind = group === 'bystander' ? 'bystander' : 'enemy';
  const line = cleanLine(b.line || {});
  line.minion = group !== 'villain';
  if (kind === 'bystander') { line.tough = 0; line.impervious = 0; line.attacks = []; delete line.style; delete line.cares; delete line.nerve; delete line.perc; delete line.notices; }
  const look = String(b.look || '').trim();
  if (look && !LOOK_ID.test(look)) return fail(400, 'Pick the look from the list.');

  const taken = new Set(((await env.DB.prepare('SELECT id FROM npc_types').all()).results || []).map(r => r.id));
  let id = String(b.id || ''); const isNew = !id;
  if (id) {
    if (!taken.has(id) && !STOCK.some(s => s.id === id)) return fail(404, 'That entry isn’t in the bestiary any more.');
  } else {
    for (const s of STOCK) taken.add(s.id);
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'enemy';
    id = base;
    for (let n = 2; taken.has(id); n++) id = base + '_' + n;
  }
  await env.DB.prepare(
    `INSERT INTO npc_types (id, name, kind, line, look, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, kind = excluded.kind, line = excluded.line, look = excluded.look, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).bind(id, name, kind, JSON.stringify(line), look || null, Date.now(), u.s.sid).run();
  await staffDid(env, u.s.sid, isNew ? 'added ' + name + ' to the bestiary' : 'changed ' + name + ' in the bestiary', { item: 'npc:' + id });
  return json({ ok: true, type: { id, name, kind, group, look, line } });
}

// Deleting a stock entry's saved copy puts the book's numbers back. One staff made can go once no encounter uses it.
export async function onRequestDelete({ request, env }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can do this.');
  const id = new URL(request.url).searchParams.get('id') || '';
  const reset = STOCK.some(s => s.id === id);
  if (!reset) {
    const used = ((await env.DB.prepare('SELECT name, spawn FROM battle_setups').all()).results || []).filter(s => {
      try { return JSON.parse(s.spawn).some(r => r.npc === id); } catch { return false; }
    }).map(s => s.name);
    if (used.length) return fail(409, 'It’s in ' + (used.length === 1 ? 'an encounter' : used.length + ' encounters') + ': ' + used.slice(0, 5).join(', ') + '. Take it out there first.');
  }
  const old = await env.DB.prepare('DELETE FROM npc_types WHERE id = ? RETURNING name').bind(id).first();
  if (old) await staffDid(env, u.s.sid, reset ? 'reset ' + STOCK.find(s => s.id === id).name + ' in the bestiary' : 'took ' + old.name + ' out of the bestiary', { item: 'npc:' + id });
  return json({ ok: true, reset });
}
