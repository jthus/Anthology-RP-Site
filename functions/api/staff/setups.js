import { requireUser } from '../../../lib/server.js';
import { json, fail, readJson, newId } from '../../../lib/battle-db.js';

// Staff: encounters they build for a game zone. Armed, one starts when a player walks into that zone.
export async function onRequestPost({ request, env }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can do this.');
  const b = await readJson(request);
  if (!b) return fail(400, 'Send JSON.');
  const now = Date.now();

  // Just arming or disarming.
  if (b.id && Object.keys(b).length === 2 && 'armed' in b) {
    const res = await env.DB.prepare('UPDATE battle_setups SET armed = ?, updated_at = ? WHERE id = ?').bind(b.armed ? 1 : 0, now, String(b.id)).run();
    if (!res.meta.changes) return fail(404, 'No encounter here.');
    return json({ ok: true });
  }

  const name = String(b.name || '').trim().slice(0, 80);
  const zone = String(b.zone || '').trim().slice(0, 64);
  if (!name) return fail(400, 'Give the encounter a name.');
  if (!/^[A-Za-z0-9_.:-]+$/.test(zone)) return fail(400, 'Pick the game zone it happens in.');
  const spawn = (Array.isArray(b.spawn) ? b.spawn : []).slice(0, 20).map(r => ({
    npc: String(r.npc || '').trim().slice(0, 64),
    kind: r.kind === 'bystander' ? 'bystander' : 'enemy',
    count: Math.max(1, Math.min(30, Math.round(Number(r.count) || 1))),
    label: String(r.label || '').trim().slice(0, 60),
    names: (Array.isArray(r.names) ? r.names : String(r.names || '').split(',')).map(s => String(s).trim().slice(0, 60)).filter(Boolean).slice(0, 30)
  })).filter(r => /^[A-Za-z0-9_.:-]+$/.test(r.npc));
  if (!spawn.some(r => r.kind === 'enemy')) return fail(400, 'Add at least one enemy.');
  const total = spawn.reduce((n, r) => n + r.count, 0);
  if (total > 60) return fail(400, 'That’s ' + total + ' NPCs. Keep it to 60 or fewer.');
  const p = b.policy || {};
  const policy = { bystanders: ['leave', 'shields', 'ruthless'].includes(p.bystanders) ? p.bystanders : 'leave', stray: p.stray !== false };
  const armed = b.armed ? 1 : 0;

  if (b.id) {
    const res = await env.DB.prepare('UPDATE battle_setups SET name = ?, zone = ?, spawn = ?, policy = ?, armed = ?, updated_at = ? WHERE id = ?')
      .bind(name, zone, JSON.stringify(spawn), JSON.stringify(policy), armed, now, String(b.id)).run();
    if (!res.meta.changes) return fail(404, 'No encounter here.');
    return json({ ok: true, id: b.id });
  }
  const id = 's_' + newId();
  await env.DB.prepare('INSERT INTO battle_setups (id, name, zone, spawn, policy, armed, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, name, zone, JSON.stringify(spawn), JSON.stringify(policy), armed, u.s.sid, now, now).run();
  return json({ ok: true, id });
}

export async function onRequestDelete({ request, env }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can do this.');
  const id = new URL(request.url).searchParams.get('id') || '';
  await env.DB.prepare('DELETE FROM battle_setups WHERE id = ?').bind(id).run();
  return json({ ok: true });
}
