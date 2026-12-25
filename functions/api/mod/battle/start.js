import { B, modKey, readJson, json, fail, newId, STEAMID, SAFE_ID, npcLines, npcActor, playerActor, createBattle, activeFightOf, switchedOn, mergePos, context, sweepStale } from '../../../../lib/battle-db.js';

// The game server starts a fight itself: a crime it made up ("game"), or a PvP challenge both players accepted ("pvp").
// players: ["7656..."] or [{"steamid":"7656...","pos":[x,y,z],"on":["<power id>"]}]. on: the powers they already have
// switched on (ids from GET /api/mod/hero/bar), so somebody in the air stays there. Each goes on with the ranks its check
// gave it, if it needed one. With one that hides them among those, they start hidden and nobody has noticed them.
// npcs: [{"id","npc","kind","name","pos"}].
// "challenger":"7656..." (optional, PvP): who started it. The fight's "start" event keeps it as "actor".
// "rerolls":true: the game can offer a hero Luck or a Hero Point on a roll of theirs (see /api/battle/:id/:action). Without it
// here, nothing waits before a player's first action, and a power that needs a roll can fail on their first turn.
// A game fight with only bystanders in it is heroes going for them on purpose. It needs "deliberate":true; without it the
// answer is 409 with "needs":"deliberate", and the game asks whether they're sure.
export async function onRequestPost({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const b = await readJson(request);
  if (!b) return fail(400, 'Send JSON.');
  const source = b.source;
  if (source !== 'game' && source !== 'pvp') return fail(400, 'source must be "game" or "pvp". Staff fights start through /api/mod/battle/enter.');
  const people = (Array.isArray(b.players) ? b.players : []).slice(0, 12)
    .map(p => typeof p === 'object' && p ? { sid: String(p.steamid || ''), pos: p.pos, on: switchedOn(p.on) } : { sid: String(p), pos: null, on: [] });
  const npcs = (Array.isArray(b.npcs) ? b.npcs : []).slice(0, 60).filter(n => n && typeof n === 'object');
  if (source === 'pvp' && npcs.length) return fail(400, 'A PvP fight has no NPCs or bystanders.');
  if (source === 'pvp' && people.length < 2) return fail(400, 'A PvP fight needs at least two players.');
  if (source === 'game' && !npcs.length) return fail(400, 'A crime needs at least one enemy.');
  const prey = source === 'game' && npcs.every(n => n.kind === 'bystander');
  if (prey && b.deliberate !== true) return fail(409, 'Only bystanders are here. Attack them anyway?', { needs: 'deliberate', targets: npcs.map(n => String(n.id || '')).filter(Boolean) });
  // A fight the game server walked away from (crash, restart) would otherwise keep its players "in a fight".
  await sweepStale(env);

  // Players: each needs an approved character and can't already be in a fight.
  const actors = [], skipped = [], seen = new Set();
  let pos = {};
  for (const p of people) {
    if (!STEAMID.test(p.sid)) { skipped.push({ steamid: p.sid, reason: 'Not a SteamID64.' }); continue; }
    if (seen.has(p.sid)) continue;
    seen.add(p.sid);
    if (await activeFightOf(env, p.sid)) { skipped.push({ steamid: p.sid, reason: 'Already in a fight.' }); continue; }
    const pa = await playerActor(env, p.sid, { on: p.on });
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
    const a = npcActor({ id, npc: String(n.npc || ''), kind: n.kind, name: n.name ? String(n.name).slice(0, 60) : '' }, lines);
    if (a.noLine) warnings.push('No bestiary entry with the id "' + (n.npc || '?') + '", so it uses the default line. GET /api/mod/bestiary lists the ids.');
    actors.push(a);
    if (n.pos) pos[id] = n.pos;
  }
  pos = mergePos({}, pos);

  const want = b.policy || {};
  const policy = source === 'game'
    ? { bystanders: ['leave', 'shields', 'ruthless'].includes(want.bystanders) ? want.bystanders : 'shields', stray: want.stray !== false }
    : null;
  const first = String(b.challenger || '');
  const st = B.newFight({
    id: 'b_' + newId(), source, zone: String(b.zone || '').slice(0, 64), by: source === 'pvp' && actors.some(a => a.id === first) ? first : null,
    name: String(b.name || (source === 'pvp' ? 'A fight' : prey ? 'An attack on bystanders' : 'A crime')).slice(0, 80), policy, actors, prey, rerolls: b.rerolls === true
  }, context(pos));
  await createBattle(env, st, { scenario: b.scenario ? String(b.scenario).slice(0, 64) : null, pos });
  return json({
    encounter: { id: st.id, status: st.status, round: st.round, source },
    actors: Object.values(st.actors).map(a => ({ id: a.id, kind: a.kind, name: a.name })),
    skipped, warnings
  });
}
