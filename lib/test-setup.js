import { testSite } from './battle-db.js';
import { SHEET, makeToken } from './server.js';
import { onRequestPost as newSheet } from '../functions/api/characters/index.js';
import { thingsOf, makeSql, give } from './things-db.js';

// Setting up test characters while the game is being built. Only on the preview, and only for Steam IDs that can't exist.
// Nothing is deleted: what's in the way is put aside, and goes back with "back": true. It's a tap on their own phone
// (functions/api/mod/phone/index.js), because only the game's server has the key:
//   {do: "test", what: "murmur"}   their character has no Murmur account, as if they'd never opened it. Their posts stay.
//   {do: "test", what: "sheet"}    no sheet but a new draft with the budget chosen (Safe) and nothing else.
//   {do: "test", what: "things"}   a bag, food, drinks, a fish and a rifle, and at least $50. What an earlier test gave them goes away first.
//   {do: "test", what: "radio"}    radio 99 in their pockets, one open call and one that radio 4 took. The same again takes all of it away.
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
  if (b.what === 'things') {
    const v = await thingsOf(env, sid, now); if (v.error) return v.error; if (v.locked) return 'They’re in a fight.';
    const c = await sql("SELECT id FROM characters WHERE steamid = ? AND status = 'approved' ORDER BY reviewed_at DESC LIMIT 1", sid).first(), mine = "char_id = ? AND gone_at IS NULL AND json_extract(data, '$.test') = 1";
    const at = (kind, item, q, x, y) => ({ kind, item, data: { test: 1, ...(q == null ? {} : { q }) }, ...(x == null ? { spot: 'stash' } : { spot: 'pocket', box: 'pockets', x, y }) });
    const fish = lb => ({ ...at('fish', 'striped_bass'), name: `Striped bass, ${lb} lb`, data: { test: 1, lb } });
    // Only what lies in squares that are free once the old ones are gone, so nothing ever lands on top of something else.
    const kept = (await sql(`SELECT id FROM things WHERE char_id = ? AND gone_at IS NULL AND spot = 'pocket' AND COALESCE(json_extract(data, '$.test'), 0) <> 1 LIMIT 1`, c.id).first());
    const list = [at('bag', 'backpack'), at('bag', 'purse'), at('gear', 'Hunting rifle'), fish(31), fish(6), at('food', 'burger', 70), at('drink', 'mystery_cup', 20),
      ...(kept ? [at('drink', 'latte', 92), at('drink', 'gin_and_tonic', 40)] : [at('drink', 'latte', 92, 0, 0), at('drink', 'gin_and_tonic', 40, 1, 0)])];
    await env.DB.batch([sql(`UPDATE things SET gone_at = ?, gone_how = 'test' WHERE ${mine}`, now, c.id), ...list.flatMap(t => makeSql(env, c.id, t, now, 'test')), sql('UPDATE characters SET things_rev = things_rev + 1 WHERE id = ?', c.id),
      ...(v.cash < 50 ? [sql("INSERT INTO money (char_id, at, amount, kind, who, note) VALUES (?, ?, ?, 'test', 'Test', 'For a test')", c.id, now, 50 - v.cash)] : [])]);
    return '';
  }
  if (b.what === 'radio') {
    const mine = "item = 'police_radio' AND gone_at IS NULL AND json_extract(data, '$.test') = 1 AND char_id = (SELECT id FROM characters WHERE steamid = ? AND status = 'approved' ORDER BY reviewed_at DESC LIMIT 1)";
    const calls = sql("UPDATE sos_calls SET over_at = ?, over_how = 'test' WHERE test = 1 AND over_at IS NULL", now), on = await sql(`SELECT id, char_id FROM things WHERE ${mine}`, sid).first();
    if (on || b.back) {
      await env.DB.batch([calls, sql(`UPDATE things SET gone_at = ?, gone_how = 'test' WHERE ${mine}`, now, sid), ...(on ? [sql('UPDATE characters SET things_rev = things_rev + 1 WHERE id = ?', on.char_id)] : [])]);
      return '';
    }
    const call = (at, who, place, text, took) => sql('INSERT INTO sos_calls (at, dest, who, named, place, text, took_num, took_at, test) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)', at, 'police', who || 'Test', who ? 1 : 0, place, text, took || null, took ? now : null);
    const r = await give(env, sid, { kind: 'radio', item: 'police_radio', name: 'Police radio 99', data: { test: 1, num: 99 } }, now, 'test',
      async () => () => [calls, call(now - 24e4, 'Rosa Delgado', 'Boardwalk', 'Somebody broke the window of my shop and ran off.', 4), call(now - 6e4, '', 'Downtown', 'Two guys are fighting behind the bank.')]);
    return r.id ? '' : { full: 'They have no room for a radio.', fight: 'They’re in a fight.', nobody: 'They have no character.' }[r.why] || 'Something changed at the same moment. Try again.';
  }
  return 'what is "murmur", "sheet", "things" or "radio".';
}

// Steps for a test in the packed game, where nobody can send the taps above. Each runs once, by itself, and only on the preview.
const BRICK = '76561190000000902';
const STEPS = {
  // Dev Work's test of the police radio in the packed game: 902 gets radio 99 and the two calls. What an earlier test left goes away first.
  'test-radio-902': async (env, request) => (await setUp(env, request, { steamid: BRICK, what: 'radio', back: true })) || (await setUp(env, request, { steamid: BRICK, what: 'radio' })) || 'radio'
};
export async function steps(env, request) {
  if (!testSite(request)) return;
  for (const [id, go] of Object.entries(STEPS)) {
    const now = Date.now(), mine = await env.DB.prepare('INSERT OR IGNORE INTO site_facts (id, at) VALUES (?, ?)').bind(id, now).run();
    if (mine.meta.changes) await env.DB.prepare('UPDATE site_facts SET value = ? WHERE id = ?').bind(JSON.stringify(await go(env, request, now)), id).run();
  }
}
