import { modKey, readJson, json, fail } from '../../../lib/battle-db.js';

// The game server sends its zone list at startup. Staff pick from it when they set up an encounter.
export async function onRequestPost({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const b = await readJson(request);
  if (!b || !Array.isArray(b.zones)) return fail(400, 'Send JSON: {"zones":[{"id":"bank_main","name":"First National Bank","district":"Midtown"}]}');
  const now = Date.now(), seen = [];
  const stmts = [env.DB.prepare('UPDATE zones SET active = 0')];
  for (const z of b.zones.slice(0, 500)) {
    const id = String(z && z.id || '').trim().slice(0, 64);
    if (!/^[A-Za-z0-9_.:-]+$/.test(id)) continue;
    seen.push(id);
    const arr = v => Array.isArray(v) ? JSON.stringify(v.slice(0, 3).map(n => Number(n) || 0)) : null;
    stmts.push(env.DB.prepare(
      `INSERT INTO zones (id, name, district, centre, size, active, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, district = excluded.district, centre = excluded.centre, size = excluded.size, active = 1, updated_at = excluded.updated_at`
    ).bind(id, String(z.name || id).slice(0, 80), String(z.district || '').slice(0, 80), arr(z.centre), arr(z.size), now));
  }
  await env.DB.batch(stmts);
  return json({ ok: true, zones: seen.length });
}
