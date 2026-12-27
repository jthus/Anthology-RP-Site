import { testSite } from './battle-db.js';
import { SHEET, makeToken } from './server.js';
import { JOB_TAPS } from './jobs-db.js';
import { onRequestPost as newSheet } from '../functions/api/characters/index.js';

// Setting up test characters while the game is being built. Only on the preview, and only for Steam IDs that can't exist.
// Nothing is deleted: what's in the way is put aside, and goes back with "back": true. It's a tap on their own phone
// (functions/api/mod/phone/index.js), because only the game's server has the key:
//   {do: "test", what: "murmur"}   their character has no Murmur account, as if they'd never opened it. Their posts stay.
//   {do: "test", what: "sheet"}    no sheet but a new draft with the budget chosen (Safe) and nothing else.
//   {do: "test", what: ..., back: true}   the old one is back, and what was made in between is put aside.
const ASIDE = 'Put aside for a test, was ', OPEN = "status NOT IN ('retired', 'dead')";
export const forTests = (request, b) => b.do === 'test' && testSite(request) && String(b.steamid) < '76561197960265728';
// Gives back what went wrong, or nothing.
export async function setUp(env, request, b) {
  const sid = String(b.steamid), sql = (q, ...a) => env.DB.prepare(q).bind(...a), now = Date.now();
  if (b.what === 'murmur') {
    const c = await sql(`SELECT id FROM characters WHERE steamid = ? AND ${OPEN} LIMIT 1`, sid).first(); if (!c) return 'They have no character.';
    // The first account they ever had is the one that goes back, however many were made since.
    const old = await sql("SELECT id, char_id FROM murmur_accounts WHERE char_id = ?1 OR char_id LIKE 'aside:%:' || ?1 ORDER BY accepted_at LIMIT 1", c.id).first();
    if (b.back && (!old || old.char_id === c.id)) return 'No account was put aside.';
    const away = sql("UPDATE murmur_accounts SET char_id = 'aside:' || ? || ':' || char_id WHERE char_id = ?", now, c.id);
    const [r] = await env.DB.batch(b.back ? [away, sql('UPDATE murmur_accounts SET char_id = ? WHERE id = ?', c.id, old.id)] : [away]);
    return b.back || r.meta.changes ? '' : 'They have no account.';
  }
  if (b.what === 'sheet') {
    const old = await sql("SELECT id FROM characters WHERE steamid = ? AND status = 'retired' AND end_note LIKE ? ORDER BY ended_at DESC LIMIT 1", sid, ASIDE + '%').first();
    if (b.back) {
      if (!old) return 'No sheet was put aside.';
      await env.DB.batch([sql(`UPDATE characters SET status = 'retired', ended_at = ?, end_note = 'From a test' WHERE steamid = ? AND ${OPEN}`, now, sid),
        sql(`UPDATE characters SET status = substr(end_note, ${ASIDE.length + 1}), ended_at = NULL, end_note = NULL WHERE id = ?`, old.id)]);
      return '';
    }
    // The real sheet is only put aside once. A draft from an earlier test just ends.
    await sql(`UPDATE characters SET end_note = ${old ? "'From a test'" : `'${ASIDE}' || status`}, status = 'retired', ended_at = ? WHERE steamid = ? AND ${OPEN}`, now, sid).run();
    const data = SHEET.blank(); data.pp.mode = 'safe';
    const { token } = await makeToken(env, sid, 'game'), url = new URL('/api/characters', request.url);
    const r = await newSheet({ env, request: new Request(url, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ data }) }) });
    return r.status === 201 ? '' : (await r.json()).error;
  }
  return 'what is "murmur" or "sheet".';
}

// Steps for a test in the packed game, where nobody can send the taps above. Each runs once, by itself, and only on the preview.
const BRICK = '76561190000000902';
const STEPS = {
  // Dev Work's test of UI build aj: 902 starts without a Murmur account, a job or a shift.
  'test-aj-start': async (env, request, now) => {
    const no = await setUp(env, request, { steamid: BRICK, what: 'murmur' }), c = await env.DB.prepare(`SELECT id FROM characters WHERE steamid = ? AND ${OPEN} LIMIT 1`).bind(BRICK).first();
    if (c) { await JOB_TAPS.quit(env, { id: c.id }, {}, now); await JOB_TAPS.unline(env, { id: c.id }, {}, now); }
    return (no || 'account aside') + ', ' + (c ? 'no job' : 'no character');
  }
};
export async function steps(env, request) {
  if (!testSite(request)) return;
  for (const [id, go] of Object.entries(STEPS)) {
    const now = Date.now(), mine = await env.DB.prepare('INSERT OR IGNORE INTO site_facts (id, at) VALUES (?, ?)').bind(id, now).run();
    if (mine.meta.changes) await env.DB.prepare('UPDATE site_facts SET value = ? WHERE id = ?').bind(JSON.stringify(await go(env, request, now)), id).run();
  }
}
