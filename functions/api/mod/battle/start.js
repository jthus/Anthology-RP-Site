import { B, modKey, readJson, json, fail, newId, STEAMID, SAFE_ID, npcLines, npcActor, playerActor, createBattle, activeFightOf, switchedOn, grabsOf, testSite, mergePos, wallsOf, context, sweepStale } from '../../../../lib/battle-db.js';
import { rulesFor } from '../../../../lib/gear.js';
import { heroesSql } from '../../../../lib/things-db.js';

// The game server starts a fight itself: a crime it made up ("game"), a PvP challenge both players accepted ("pvp"), or a scene in
// the street that turned into one ("street").
// players: ["7656..."] or [{"steamid":"7656...","pos":[x,y,z],"on":["<power id>"]}]. on: the powers they already have
// switched on (ids from GET /api/mod/hero/bar), so somebody in the air stays there. Each goes on with the ranks its check
// gave it, if it needed one. With one that hides them among those, they start hidden and nobody has noticed them.
// npcs: [{"id","npc","kind","name","pos"}].
// "challenger":"7656..." (optional, PvP): who started it. The fight's "start" event keeps it as "actor".
// "rerolls":true: the game can offer a hero Luck or a Hero Point on a roll of theirs (see /api/battle/:id/:action). Without it
// here, nothing waits before a player's first action, and a power that needs a roll can fail on their first turn.
// A game fight with only bystanders in it is heroes going for them on purpose. It needs "deliberate":true; without it the
// answer is 409 with "needs":"deliberate", and the game asks whether they're sure.
// "wait":true: nobody acts until POST /api/mod/battle/:id/spawned, so the first turn knows where everybody really is and what's a wall.
// Send it for every source, with "npcs":[] when there's nobody left to put in the world. The fight's status is "waiting" until then. If
// it never comes, the fight begins by itself after 20 seconds, with what was known.
// "pace":0 (optional): enemies do everything up to the next player's turn in one go. Without it their turns come in steps: one's "turn"
// event, about 3 seconds later what it does, and about 3 seconds after that the next one's turn. Each step comes with the next time the
// game asks for the views. Whoever is out, or does nothing, isn't waited for. Somebody who has to walk to a hostage walks first and
// grabs in the next step, if the game's positions say they're within 2.5 m by then. Somebody running away is gone ("left") at the end
// of their second turn of it, never in the turn they start.
// "hostage" on an enemy (optional): false, it never takes a hostage; true, it does once it's hurt or half its side is out, even if its
// type doesn't. "first", on the preview only (elsewhere it does nothing and "warnings" says so): it grabs a bystander on its first turn.
// Put the bystander within 2 m of it, so they're still in reach when they run first. policy.bystanders "leave" rules it all out.
// "street": two men have stopped a cook, and somebody used a power on one of them. That first use isn't carried out: it starts this.
//   players: only the ones who went for somebody, each with "target": the id of whoever it was, or a list of ids.
//   npcs: the men are enemies, the cook is a bystander. "group" says who belongs together, and any group at all puts somebody in the
//   scene: the cook needs one of his own to have a turn. A bystander without a group is only somebody nearby.
//   Going for a man is going for his whole group. A bystander or another player as target needs "deliberate":true, for the whole call or
//   on that player; without it the answer is the same 409, with the ids in "targets".
//   The men take hostages like anybody of a type that does, unless "hostage" says no: once a fight each, when they're hurt or half of
//   them are out, a bystander within one move. Police, soldiers, dogs and machines don't. Nobody grabs a bystander when everybody
//   they're fighting is after that bystander too, and they let go of one when it comes to that. Pulling a hostage out of somebody's
//   hands is going for that somebody; talking to them isn't.
//   Who is against whom is "against" in every view, and how it ended for each player is "people" in the end (see GET events). A scene
//   that ends without a fight goes to POST /api/mod/scene.
export async function onRequestPost({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const b = await readJson(request);
  if (!b) return fail(400, 'Send JSON.');
  const source = b.source;
  if (source !== 'game' && source !== 'pvp' && source !== 'street') return fail(400, 'source must be "game", "pvp" or "street". Staff fights start through /api/mod/battle/enter.');
  const people = (Array.isArray(b.players) ? b.players : []).slice(0, 12)
    .map(p => typeof p === 'object' && p ? { sid: String(p.steamid || ''), pos: p.pos, on: switchedOn(p.on), sure: p.deliberate === true, went: [...new Set([].concat(p.target ?? []).map(String))].slice(0, 20) } : { sid: String(p), pos: null, on: [], went: [] });
  const npcs = (Array.isArray(b.npcs) ? b.npcs : []).slice(0, 60).filter(n => n && typeof n === 'object');
  if (source === 'pvp' && npcs.length) return fail(400, 'A PvP fight has no NPCs or bystanders.');
  if (source === 'pvp' && people.length < 2) return fail(400, 'A PvP fight needs at least two players.');
  if (source === 'game' && !npcs.length) return fail(400, 'A crime needs at least one enemy.');
  const prey = source === 'game' && npcs.every(n => n.kind === 'bystander');
  if (prey && b.deliberate !== true) return fail(409, 'Only bystanders are here. Attack them anyway?', { needs: 'deliberate', targets: npcs.map(n => String(n.id || '')).filter(Boolean) });
  const street = source === 'street';
  if (street) {
    if (!npcs.length) return fail(400, 'A street scene needs the people in it: npcs.');
    const kind = new Map(npcs.map(n => [String(n.id || '').trim(), n.kind === 'bystander' ? 'bystander' : 'enemy'])); people.forEach(p => { if (!kind.has(p.sid)) kind.set(p.sid, 'player'); });
    const lost = people.find(p => !p.went.length || p.went.some(t => !kind.has(t) || t === p.sid));
    if (!people.length || lost) return fail(400, 'Each player needs "target": the id of whoever they went for in this scene.' + (lost ? ' ' + lost.sid + ' has ' + (lost.went.length ? lost.went.join(', ').slice(0, 200) : 'none') + '.' : ''));
    const soft = [...new Set(people.filter(p => !p.sure && b.deliberate !== true).flatMap(p => p.went.filter(t => kind.get(t) !== 'enemy')))];
    if (soft.length) return fail(409, 'They aren’t fighting you. Attack them anyway?', { needs: 'deliberate', targets: soft });
  }
  // A fight the game server walked away from (crash, restart) would otherwise keep its players "in a fight".
  await sweepStale(env);

  // Players: each needs an approved character and can't already be in a fight.
  const actors = [], skipped = [], seen = new Set(), rules = await rulesFor(env), ids = people.map(p => p.sid).filter(s => STEAMID.test(s));
  const [heroes, things] = ids.length ? (await env.DB.batch(heroesSql(env, ids))).map(r => r.results) : [[], []];
  let pos = {};
  for (const p of people) {
    if (!STEAMID.test(p.sid)) { skipped.push({ steamid: p.sid, reason: 'Not a SteamID64.' }); continue; }
    if (seen.has(p.sid)) continue;
    seen.add(p.sid);
    if (await activeFightOf(env, p.sid)) { skipped.push({ steamid: p.sid, reason: 'Already in a fight.' }); continue; }
    const pa = await playerActor(env, p.sid, { on: p.on, rules, row: heroes.find(r => r.steamid === p.sid), things });
    if (pa.error) { skipped.push({ steamid: p.sid, reason: pa.error }); continue; }
    actors.push(pa.actor);
    if (p.pos) pos[p.sid] = p.pos;
  }
  if (!actors.length || (source === 'pvp' && actors.length < 2)) return fail(409, 'Not enough players can fight.', { skipped });

  // NPCs: "npc" names a bestiary entry, which gives the stat line.
  const lines = await npcLines(env, npcs.map(n => String(n.npc || '')));
  const warnings = [];
  for (const n of npcs) {
    const id = String(n.id || '').trim();
    if (!SAFE_ID.test(id) || seen.has(id)) { warnings.push('Skipped an NPC whose id is missing, repeated or not letters, numbers and _ . : -: "' + id.slice(0, 40) + '".'); continue; }
    seen.add(id);
    const a = npcActor({ id, npc: String(n.npc || ''), kind: n.kind, name: n.name ? String(n.name).slice(0, 60) : '', group: street ? n.group : '' }, lines);
    const grabs = grabsOf(n, a, street, request); if (grabs !== undefined) a.grabs = grabs;
    if (n.hostage === 'first' && !testSite(request)) warnings.push('"hostage":"first" only works on the preview.');
    if (a.noLine) warnings.push('No bestiary entry with the id "' + (n.npc || '?') + '", so it uses the default line. GET /api/mod/bestiary lists the ids.');
    actors.push(a);
    if (n.pos) pos[id] = n.pos;
  }
  pos = mergePos({}, pos);
  const walls = wallsOf(b.blocked);

  const want = b.policy || {};
  const policy = source !== 'pvp'
    ? { bystanders: ['leave', 'shields', 'ruthless'].includes(want.bystanders) ? want.bystanders : 'shields', stray: want.stray !== false }
    : null;
  const targets = street ? Object.fromEntries(people.filter(p => actors.some(a => a.id === p.sid)).map(p => [p.sid, p.went])) : null;
  // Whoever they went for can't be in it, so there's nobody they're against.
  for (let out; street && (out = Object.keys(targets).filter(sid => !(targets[sid] = targets[sid].filter(t => actors.some(a => a.id === t))).length)).length;) out.forEach(sid => { delete targets[sid]; actors.splice(actors.findIndex(a => a.id === sid), 1); skipped.push({ steamid: sid, reason: 'Nobody they went for can be in this fight.' }); });
  if (street && !Object.keys(targets).length) return fail(409, 'Nobody they went for can be in this fight.', { skipped, warnings });
  const first = String(b.challenger || '');
  const st = B.newFight({
    id: 'b_' + newId(), source, zone: String(b.zone || '').slice(0, 64), by: source === 'pvp' && actors.some(a => a.id === first) ? first : null,
    name: String(b.name || (source === 'pvp' ? 'A fight' : street ? 'A fight in the street' : prey ? 'An attack on bystanders' : 'A crime')).slice(0, 80), policy, actors, prey, targets, wait: b.wait === true, rerolls: b.rerolls === true, pace: b.pace === 0 ? 0 : B.CFG.stepMs
  }, context(pos, walls));
  await createBattle(env, st, { walls, scenario: b.scenario ? String(b.scenario).slice(0, 64) : null, pos });
  return json({
    encounter: { id: st.id, status: st.status, round: st.round, source },
    actors: Object.values(st.actors).map(a => ({ id: a.id, kind: a.kind, name: a.name, group: a.group })),
    skipped, warnings
  });
}
