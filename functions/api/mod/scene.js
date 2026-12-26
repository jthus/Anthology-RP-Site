import { modKey, readJson, json, fail, STEAMID, SAFE_ID } from '../../../lib/battle-db.js';
import { clean } from '../../../lib/phone.js';
import { DIDS } from '../../../lib/deeds.js';
import { fromScene } from '../../../lib/deeds-db.js';
import { placeOf } from '../../../lib/news.js';
import { sceneNews } from '../../../lib/news-db.js';

// A scene in the street that was over without a fight: somebody walked past two men and a cook, talked the men out of it, or gave
// them what they wanted. It goes on the staff's list of what people did, and City Wire writes about it if anybody saw it.
// One that turned into a fight goes to POST /api/mod/battle/start ("street") instead, and writes itself down when it's over.
//   id       your own id for the scene (letters, digits, _ . : -, 40 at most). Sent again with the same id, nothing happens twice
//   zone     the zone's id, name: what it was ("A mugging"), at: when it was over, in Unix seconds or milliseconds (without it, now)
//   players  [{"steamid","did","hidden"}]. did: "walked", "talked" or "gave". hidden (optional): a power hid them the whole time.
//            Only the ones who were near enough to see what was going on.
//   npcs     [{"id","kind","name","group"}], as in battle/start: the men are enemies, the cook a bystander with a group
//   seen     how many other bystanders could have seen it. The cook counts by himself, so without anybody else it's 0
// Reply: {"ok":true,"known":false,"story":true,"skipped":[{"steamid","reason"}]}. known: this id was here before.
export async function onRequestPost({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const b = await readJson(request), now = Date.now();
  if (!b) return fail(400, 'Send JSON.');
  const id = String(b.id || ''); if (!SAFE_ID.test(id)) return fail(400, 'id must be your own id for the scene: letters, digits, _ . : - and 40 at most.');
  const npcs = (Array.isArray(b.npcs) ? b.npcs : []).slice(0, 60).filter(n => n && typeof n === 'object' && SAFE_ID.test(String(n.id || '')))
    .map(n => ({ id: String(n.id), kind: n.kind === 'bystander' ? 'bystander' : 'enemy', name: clean(n.name, 60) || (n.kind === 'bystander' ? 'Bystander' : 'Criminal'), ...(n.group ? { group: clean(n.group, 40) } : {}) }));
  if (!npcs.some(n => n.kind === 'enemy')) return fail(400, 'npcs must have the men in it.');
  const people = (Array.isArray(b.players) ? b.players : []).slice(0, 30).filter(p => p && typeof p === 'object').map(p => ({ steamid: String(p.steamid || ''), did: String(p.did || ''), hidden: p.hidden === true }));
  const odd = people.find(p => !STEAMID.test(p.steamid) || !Object.hasOwn(DIDS, p.did));
  if (!people.length || odd) return fail(400, 'players must be a list of {"steamid", "did"}, with did "walked", "talked" or "gave".');
  const at = Number(b.at) > 0 ? Math.min(now, Number(b.at) < 1e11 ? Number(b.at) * 1000 : Number(b.at)) : now, ids = [...new Set(people.map(p => p.steamid))];

  const [chars, zones, had] = (await env.DB.batch([
    env.DB.prepare(`SELECT id, steamid, data FROM characters WHERE status = 'approved' AND steamid IN (${ids.map(() => '?').join(',')})`).bind(...ids),
    env.DB.prepare('SELECT NULLIF(name, id) AS name, district FROM zones WHERE id = ?').bind(String(b.zone || '').slice(0, 64)),
    env.DB.prepare('SELECT id FROM scenes WHERE id = ?').bind('s:' + id)
  ])).map(r => r.results || []);
  if (had.length) return json({ ok: true, known: true, story: false, skipped: [] });
  const s = { id: 's:' + id, at, zone: String(b.zone || '').slice(0, 64), name: clean(b.name, 80), seen: Math.max(0, Math.min(200, Math.floor(Number(b.seen) || 0))), npcs, place: zones[0] && (zones[0].name || zones[0].district) ? placeOf(zones[0]).at : '' };
  const who = ids.map(sid => ({ ...people.find(p => p.steamid === sid), ...chars.find(c => c.steamid === sid) })).filter(w => w.id);
  const skipped = ids.filter(sid => !who.some(w => w.steamid === sid)).map(sid => ({ steamid: sid, reason: 'No approved character.' }));
  if (!who.length) return fail(409, 'Nobody in it has an approved character.', { skipped });
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO scenes (id, at, zone, name, data) VALUES (?, ?, ?, ?, ?)').bind(s.id, at, s.zone || null, s.name || null, JSON.stringify({ players: who.map(({ steamid, id, did, hidden }) => ({ steamid, char_id: id, did, hidden })), npcs, seen: s.seen })),
    ...fromScene(env, s, who)
  ]);
  // The record is what counts. Without a story it's still there.
  let story = false; try { story = await sceneNews(env, s, who, now); } catch (e) { console.error('No story for scene ' + id, e); }
  return json({ ok: true, known: false, story, skipped });
}
