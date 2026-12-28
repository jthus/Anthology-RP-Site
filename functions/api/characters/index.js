import { json, fail, requireUser, body, shape, newId, withServerFacts, check, charName, SHEET, SEASON, MAX_BYTES, ACTIVE } from '../../../lib/server.js';
import { rulesFor } from '../../../lib/gear.js';
import { headStart, growLine, levelOf, seasonOf } from '../../../lib/grow-db.js';

// Your characters: the one you play, and the ones who retired or died.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  const { results } = await env.DB.prepare('SELECT * FROM characters WHERE steamid = ? ORDER BY updated_at DESC').bind(u.s.sid).all();
  // What a new hero would start with, for when there's room for one.
  const open = results.some(r => !['retired', 'dead'].includes(r.status)), next = open ? null : await headStart(env, u.s.sid);
  return json({ characters: results.map(r => shape(r)), next: next ? { ...next, level: levelOf(next.earned) } : null });
}

// Start a new character, optionally from a sheet made earlier on this computer. {kind:"human"} makes a human; anything else is a mutant.
// One at a time: a new one opens up only when the last has retired or died.
export async function onRequestPost({ request, env }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  let b; try { b = await body(request); } catch { return fail(413, 'That character is too big to save. Try a smaller picture.'); }
  if (b === null) return fail(400, 'That wasn’t a character.');
  const open = await env.DB.prepare(`SELECT id, name FROM characters WHERE steamid = ? AND ${ACTIVE} LIMIT 1`).bind(u.s.sid).first();
  if (open) return fail(409, `You already have a character: ${open.name || 'Unnamed'}. A new one opens up when they retire or die.`, { active: open.id });
  // Half of what the last hero earned comes along, or whatever the season has lifted everyone to.
  const head = await headStart(env, u.s.sid, await seasonOf(env));
  const row = { id: newId(), roll_total: null, earned: head.earned, kind: (b.kind || (b.data && b.data.kind)) === 'human' ? 'human' : null };
  const data = withServerFacts(row, b.data);
  SHEET.cleanNames(data.id);
  const text = JSON.stringify(data);
  if (text.length > MAX_BYTES) return fail(413, 'That character is too big to save. Try a smaller picture.');
  const c = check(data, await rulesFor(env)), now = Date.now();
  // The insert itself checks again, so two quick clicks can't make two characters.
  const r = await env.DB.prepare(
    `INSERT INTO characters (id, steamid, season, name, data, status, spent, budget, ok, issues, created_at, updated_at, earned, level_seen, kind)
     SELECT ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?
     WHERE NOT EXISTS (SELECT 1 FROM characters WHERE steamid = ? AND ${ACTIVE})`
  ).bind(row.id, u.s.sid, SEASON, charName(data), text, c.spent, c.budget, c.ok ? 1 : 0, JSON.stringify(c.issues), now, now, head.earned, levelOf(head.earned, row.kind), row.kind, u.s.sid).run();
  if (!r.meta || r.meta.changes !== 1) return fail(409, 'You already have a character. A new one opens up when they retire or die.');
  if (head.earned) await growLine(env, row.id, { at: now, delta: head.earned, total: head.earned, why: head.passed >= head.earned ? 'passed' : 'lift', note: head.passed >= head.earned ? head.from : '' });
  const saved = await env.DB.prepare('SELECT * FROM characters WHERE id = ?').bind(row.id).first();
  return json({ character: shape(saved, { data: true }) }, 201);
}
