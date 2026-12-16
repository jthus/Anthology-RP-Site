import { json, fail, requireUser, body, shape, newId, withServerFacts, check, charName, SEASON, MAX_CHARACTERS, MAX_BYTES } from '../../../lib/server.js';

// Your characters.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  const { results } = await env.DB.prepare('SELECT * FROM characters WHERE steamid = ? ORDER BY updated_at DESC').bind(u.s.sid).all();
  return json({ characters: results.map(r => shape(r)) });
}

// Start a new character, optionally from a sheet made earlier on this computer.
export async function onRequestPost({ request, env }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  let b; try { b = await body(request); } catch { return fail(413, 'That character is too big to save. Try a smaller picture.'); }
  if (b === null) return fail(400, 'That wasn’t a character.');
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM characters WHERE steamid = ?').bind(u.s.sid).first();
  if (n.n >= MAX_CHARACTERS) return fail(409, `You can keep up to ${MAX_CHARACTERS} characters. Delete one you don’t need first.`);
  const row = { id: newId(), roll_total: null };
  const data = withServerFacts(row, b.data);
  const text = JSON.stringify(data);
  if (text.length > MAX_BYTES) return fail(413, 'That character is too big to save. Try a smaller picture.');
  const c = check(data), now = Date.now();
  await env.DB.prepare(
    `INSERT INTO characters (id, steamid, season, name, data, status, spent, budget, ok, issues, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`
  ).bind(row.id, u.s.sid, SEASON, charName(data), text, c.spent, c.budget, c.ok ? 1 : 0, JSON.stringify(c.issues), now, now).run();
  const saved = await env.DB.prepare('SELECT * FROM characters WHERE id = ?').bind(row.id).first();
  return json({ character: shape(saved, { data: true }) }, 201);
}
