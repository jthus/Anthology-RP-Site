// Saves City Wire's stories (lib/news.js writes them): one when a fight ends for real, with the city's replies landing over
// the next half hour, and one when staff confirm a hero died. A fight never fails because its story did.
import { die, newId, charName } from './server.js';
import { facts, scene, story, replies, aftermath, obituary, fans, placeOf } from './news.js';
import { lookOf } from './witness.js';
import { givePhones } from './phone-db.js';
import { loadCity } from './city-db.js';

const roll = () => (die(1e6) - 1) / 1e6;
const REAL = ['stopped', 'heroes_down', 'escaped', 'pvp', 'bystanders', 'street'];       // not one that was called off, or that staff stopped
const parse = t => { try { return JSON.parse(t) || {}; } catch { return {}; } };
// Nobody knows who somebody in the street is, unless their identity is public. Then it's what they look like.
const known = (id, powers) => ({ name: charName({ id }), secret: id.identity !== 'public', look: lookOf(id), sheet: { id, powers: powers || [] } });
// A newspaper needs a while: somebody has to go there, ask around and write it. In minutes.
const WRITES = [10, 25], later = now => now + Math.round((WRITES[0] + (WRITES[1] - WRITES[0]) * roll()) * 6e4);
// The lines the city's people have used lately, so they don't repeat themselves.
const lately = env => env.DB.prepare('SELECT line FROM posts WHERE id > (SELECT COALESCE(MAX(id), 0) FROM posts) - 1500 AND line IS NOT NULL ORDER BY id DESC LIMIT 80');

export async function newsFor(env, st, now) {
  const ids = Object.values(st.actors).filter(a => a.kind === 'player' && a.charId).map(a => a.charId).slice(0, 50);
  if (!st.end || !REAL.includes(st.end.result) || !ids.length) return;
  const q = (text, ...args) => env.DB.prepare(text).bind(...args);
  const [fight, events, chars, lines] = (await env.DB.batch([
    // A place the game hasn't named is listed under its own id, which isn't something a newspaper would print.
    q('SELECT b.created_at, NULLIF(z.name, z.id) AS name, z.district FROM battles b LEFT JOIN zones z ON z.id = b.zone WHERE b.id = ?', st.id),
    q("SELECT data FROM battle_events WHERE battle_id = ? ORDER BY seq", st.id),
    q(`SELECT id, steamid, json_extract(data, '$.id') AS ident, json_extract(data, '$.powers') AS powers FROM characters WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids),
    lately(env)
  ])).map(r => r.results || []);
  const b = fight[0] || {}, heroes = {}; chars.forEach(c => { heroes[c.id] = known(parse(c.ident), [].concat(parse(c.powers))); });
  const f = facts({ st, events: events.map(e => parse(e.data)), zone: b, heroes, minutes: b.created_at ? ((st.end.at || now) - b.created_at) / 60000 : 1 });
  if (!f.result) return;       // nothing happened that anybody could write about
  const s = story(f, roll), at = later(now), used = lines.map(l => l.line);
  const named = f.rumor ? [] : f.heroes.filter(h => h.name && h.id && !h.unseen);      // (nothing on the wall of one nobody saw)
  if (named.length) await givePhones(env, named.map(h => ({ id: h.id, steamid: (chars.find(c => c.id === h.id) || {}).steamid || h.sid, name: heroes[h.id].name })), now);
  const pop = Math.round((90 + 45 * Math.min(12, f.count) + (f.boss ? 120 : 0)) * (.7 + .6 * roll()) * (f.rumor ? .4 : 1));
  // With the AI writing for the city (lib/city-db.js), its people say something about it themselves within the hour. Without, these lines do.
  const { writes } = await loadCity(env, now);
  await save(env, { ...s, place: f.place.raw, district: b.district, seen: f.rumor ? 0 : f.seen, pop, key: st.id }, named.map(h => ({ id: h.id, name: h.name, fans: fans(f, h, roll) })), writes ? [] : replies(f, roll, used), !writes && roll() < .4 ? aftermath(f, roll, used) : null, at);
}

// A scene in the street that was over without a fight (functions/api/mod/scene.js). who: the characters in it, as {id, steamid, sid,
// data, did, hidden}. The answer: whether there's a story about it.
export async function sceneNews(env, s, who, now) {
  const [zones] = (await env.DB.batch([env.DB.prepare('SELECT NULLIF(name, id) AS name, district FROM zones WHERE id = ?').bind(s.zone)])).map(r => r.results || []);
  const heroes = {}, actors = {}; who.forEach(c => { heroes[c.id] = known(parse(c.data).id || {}); actors[c.steamid] = { id: c.steamid, kind: 'player', steamid: c.steamid, charId: c.id, name: heroes[c.id].name, did: c.did, unseen: c.hidden, took: true }; });
  s.npcs.forEach(n => { actors[n.id] = { ...n }; });
  const f = facts({ st: { name: s.name, actors, end: {} }, events: [], zone: zones[0], heroes, minutes: 1 }), theirs = s.npcs.filter(n => n.kind === 'bystander' && n.group);
  f.seen = Math.max(f.seen, theirs.length) + s.seen; f.them = facts({ st: { actors: Object.fromEntries(theirs.map(n => [n.id, n])), end: {} }, zone: null }).them;
  const t = scene(f, roll); if (!t) return false;
  const named = f.heroes.filter(h => h.name && !h.unseen);
  if (named.length) await givePhones(env, named.map(h => ({ id: h.id, steamid: h.sid, name: h.name })), now);
  await save(env, { ...t, place: f.place.raw, district: (zones[0] || {}).district, seen: f.seen, pop: Math.round((40 + 10 * f.count) * (.7 + .6 * roll())), key: s.id }, named.map(h => ({ id: h.id, name: h.name, fans: 0 })), [], null, later(now));
  return true;
}

// Staff confirmed a hero died. Whoever finds somebody finds out who they are, so this one has a name in it. Without a hero name,
// somebody who kept their identity to themself goes without a story.
export async function deathNews(env, row, now) {
  const id = parse(row.data).id || {}, h = known(id); if (h.secret && !String(id.hero || '').trim()) return;
  const fight = parse(row.fight_death).battle || '';
  const [zone, lines] = (await env.DB.batch([env.DB.prepare('SELECT NULLIF(z.name, z.id) AS name, z.district FROM battles b JOIN zones z ON z.id = b.zone WHERE b.id = ?').bind(fight), lately(env)])).map(r => r.results || []);
  await givePhones(env, [{ id: row.id, steamid: row.steamid, name: h.name }], now);
  const place = zone[0] ? placeOf(zone[0]) : null;
  const f = { tags: new Set(['dead']), names: [h.name], hurt: [], freed: [], foes: '', count: 0, seen: 0, rumor: false, place: place || placeOf(null) };
  await save(env, { ...obituary(h.name, place), place: place ? place.raw : '', district: zone[0] ? zone[0].district : null, seen: null, pop: 260 + Math.round(200 * roll()), key: 'dead:' + row.id }, [{ id: row.id, name: h.name, fans: 0 }], (await loadCity(env, now)).writes ? [] : replies(f, roll, lines.map(l => l.line)), null, now);
}

// Everything hangs off the story's own row, found again by `tap`: a second try for the same fight finds the story there and adds nothing.
// now: when it's in the paper. Nobody sees it before that (every list of posts asks for the time).
async function save(env, s, heroes, said, later, now) {
  const tap = newId(), q = (text, ...args) => env.DB.prepare(text).bind(...args), mine = "FROM posts WHERE who = 'city:wire' AND tap = ?";
  const who = Object.fromEntries(heroes.map(h => [h.name, h.id]));
  await env.DB.batch([
    q("INSERT OR IGNORE INTO posts (who, at, text, head, lead, pic, place, district, seen, pop, battle_id, tap) VALUES ('city:wire', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", now, s.text, s.head, s.lead, s.pic, s.place || null, s.district || null, s.seen, s.pop, s.key, tap),
    ...heroes.map(h => q(`INSERT OR IGNORE INTO post_tags (who, post_id, kind, at, fans) SELECT ?, id, 'story', at, ? ${mine}`, h.id, h.fans, tap)),
    ...said.flatMap((r, i) => [
      q(`INSERT INTO posts (parent, who, at, text, pop, line, tap) SELECT id, ?, at + ?, ?, ?, ?, ? ${mine}`, r.who, Math.round(r.mins * 6e4), r.text, 2 + Math.round(40 * roll() ** 2), r.line, tap + i, tap),
      r.about && who[r.about] ? q("INSERT OR IGNORE INTO post_tags (who, post_id, kind, at) SELECT ?, id, 'talk', at FROM posts WHERE who = ? AND tap = ?", who[r.about], r.who, tap + i) : null
    ]).filter(Boolean),
    ...(later ? [q(`INSERT INTO posts (who, at, text, pop, line, tap) SELECT ?, at + ?, ?, ?, ?, ? ${mine}`, later.who, Math.round(later.mins * 6e4), later.text, 20 + Math.round(120 * roll()), later.line, tap + 'x', tap)] : [])
  ]);
}
