import { modKey, readJson, json, fail, LOOK_ID } from '../../../lib/battle-db.js';

// The game server sends its zone list at startup, and with it the looks it can spawn an NPC as.
// Staff pick from both on the staff desk: a zone for an encounter, a look for a bestiary entry.
export async function onRequestPost({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const b = await readJson(request);
  if (!b || !Array.isArray(b.zones)) return fail(400, 'Send JSON: {"zones":[{"id":"bank_main","name":"First National Bank","district":"Midtown"}],"looks":[{"id":"thug_a","name":"Street thug","kind_hint":"enemy"}]}. "looks" is optional.');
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
  // Looks are only touched when the game sends them, so an older build that sends zones alone doesn't wipe the list.
  const out = { ok: true, zones: seen.length };
  if (Array.isArray(b.looks)) {
    const got = new Set();
    stmts.push(env.DB.prepare('UPDATE looks SET active = 0'));
    for (const l of b.looks.slice(0, 500)) {
      const id = String(l && l.id || '').trim();
      if (!LOOK_ID.test(id) || got.has(id)) continue;
      got.add(id);
      const kind = l.kind_hint === 'enemy' || l.kind_hint === 'bystander' ? l.kind_hint : '';
      stmts.push(env.DB.prepare(
        `INSERT INTO looks (id, name, kind, active, updated_at) VALUES (?, ?, ?, 1, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, kind = excluded.kind, active = 1, updated_at = excluded.updated_at`
      ).bind(id, String(l.name || id).trim().slice(0, 80) || id, kind, now));
    }
    out.looks = got.size;
  }
  await env.DB.batch(stmts);
  return json(out);
}
