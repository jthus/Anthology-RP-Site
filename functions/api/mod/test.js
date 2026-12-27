import { modKey, json, fail, STEAMID, testSite } from '../../../lib/battle-db.js';
import { SHEET, makeToken } from '../../../lib/server.js';
import { onRequestPost as newSheet } from '../characters/index.js';

// Setting up test characters while the game is being built. Only on the preview, and only for Steam IDs that can't exist.
// Nothing is deleted: what's in the way is put aside, and goes back with "back": true.
//   POST {steamid, do: "murmur"}   their character has no Murmur account, as if they'd never opened it. Their posts stay.
//   POST {steamid, do: "sheet"}    no sheet but a new draft with the budget chosen (Safe) and nothing else.
//   POST {steamid, do: ..., back: true}   the old one is back, and what was made in between is put aside.
const ASIDE = 'Put aside for a test, was ', OPEN = "status NOT IN ('retired', 'dead')";
export async function onRequestPost({ request, env }) {
  if (!testSite(request)) return fail(404, 'No such API route.');
  const bad = modKey(request, env); if (bad) return bad;
  let b; try { b = await request.json(); } catch { b = null; }
  const sid = String(b && b.steamid || ''), sql = (q, ...a) => env.DB.prepare(q).bind(...a), now = Date.now();
  if (!STEAMID.test(sid) || sid >= '76561197960265728') return fail(400, 'Only for test characters.');
  if (b.do === 'murmur') {
    const c = await sql(`SELECT id FROM characters WHERE steamid = ? AND ${OPEN} LIMIT 1`, sid).first(); if (!c) return fail(404, 'They have no character.');
    const old = await sql("SELECT id FROM murmur_accounts WHERE char_id LIKE ? ORDER BY substr(char_id, 7, 13) DESC LIMIT 1", 'aside:%:' + c.id).first();
    if (b.back && !old) return fail(409, 'No account was put aside.');
    const away = sql("UPDATE murmur_accounts SET char_id = 'aside:' || ? || ':' || char_id WHERE char_id = ?", now, c.id);
    const [r] = await env.DB.batch(b.back ? [away, sql('UPDATE murmur_accounts SET char_id = ? WHERE id = ?', c.id, old.id)] : [away]);
    return b.back || r.meta.changes ? json({ ok: true }) : fail(409, 'They have no account.');
  }
  if (b.do === 'sheet') {
    const old = await sql("SELECT id FROM characters WHERE steamid = ? AND status = 'retired' AND end_note LIKE ? ORDER BY ended_at DESC LIMIT 1", sid, ASIDE + '%').first();
    if (b.back) {
      if (!old) return fail(409, 'No sheet was put aside.');
      await env.DB.batch([sql(`UPDATE characters SET status = 'retired', ended_at = ?, end_note = 'From a test' WHERE steamid = ? AND ${OPEN}`, now, sid),
        sql(`UPDATE characters SET status = substr(end_note, ${ASIDE.length + 1}), ended_at = NULL, end_note = NULL WHERE id = ?`, old.id)]);
      return json({ ok: true });
    }
    // The real sheet is only put aside once. A draft from an earlier test just ends.
    await sql(`UPDATE characters SET end_note = ${old ? "'From a test'" : `'${ASIDE}' || status`}, status = 'retired', ended_at = ? WHERE steamid = ? AND ${OPEN}`, now, sid).run();
    const data = SHEET.blank(); data.pp.mode = 'safe';
    const { token } = await makeToken(env, sid, 'game'), url = new URL('/api/characters', request.url);
    return newSheet({ env, request: new Request(url, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ data }) }) });
  }
  return fail(400, 'do is "murmur" or "sheet".');
}
