import { json, fail, requireUser, STEAMID } from '../../../lib/server.js';
import { readSheet } from '../../../lib/sheet-read.js';

// Staff: one whole sheet as text, in tabs, ready to show (lib/sheet-read.js says how it's built). It only reads.
//   ?id=<character>   any sheet, whatever became of it
//   ?sid=<SteamID>    the one that player has now, or else the last one they had. Nobody at all: 404 with none: true
// {sheet: {id, name, kind, status, says, sid, player, discord, sent_at, seen, level, spent, budget, left, note},
//  problems: [], hints: [], asks: [], tabs: [{id, name, parts: [{id, title, side, rows: [{name, value, lines: [], bad}]}]}], others: [{id, name, status}]}
// says: the status as a sentence. sent_at: in milliseconds, 0 if it was never sent. seen: the same as text, to send back with the
// answer to /api/characters/<id>/review exactly as it is. note: what staff last wrote to the player. problems: what the checks
// found wrong. hints: what's only worth knowing. asks: what the player is waiting for. others: this player's other characters.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can see this.');
  const q = new URL(request.url).searchParams, id = q.get('id') || '', sid = q.get('sid') || '';
  if (!id && !STEAMID.test(sid)) return fail(400, 'Say which sheet: an id, or the player’s Steam ID.');
  const row = await env.DB.prepare(
    `SELECT c.*, p.name AS owner_name, r.name AS reviewer_name, (SELECT tag FROM discord_links WHERE steamid = c.steamid AND state = 'yes') AS owner_discord FROM characters c
     LEFT JOIN players p ON p.steamid = c.steamid LEFT JOIN players r ON r.steamid = c.reviewed_by
     WHERE ${id ? 'c.id = ?' : 'c.steamid = ?'} ORDER BY (c.status IN ('retired', 'dead')), (c.status = 'approved') DESC, COALESCE(c.ended_at, c.updated_at) DESC LIMIT 1`
  ).bind(id || sid).first();
  if (!row) return id ? fail(404, 'No character here.') : fail(404, 'This player doesn’t have a character yet.', { none: true });
  const { results } = await env.DB.prepare('SELECT id, name, status FROM characters WHERE steamid = ? AND id <> ? ORDER BY updated_at DESC LIMIT 20').bind(row.steamid, row.id).all();
  return json({ ...(await readSheet(env, row)), others: results.map(r => ({ id: r.id, name: r.name || 'Unnamed', status: r.status })) });
}
