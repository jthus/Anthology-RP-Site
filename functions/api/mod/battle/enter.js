import { B, modKey, readJson, json, fail, newId, STEAMID, npcLines, npcActor, playerActor, createBattle, comeIn, stillIn, activeFightOf, switchedOn, mergePos, context, summary, sweepStale } from '../../../../lib/battle-db.js';

// The game server saw a player walk into a zone.
// A fight already going on there: they roll initiative and are in it at once, and "joins" says when their first turn comes,
// "this_round" or "next_round". A staff encounter armed there: it starts now ("joins":"now", with who to spawn in "spawn").
// Still in a fight: "already". Somebody who walked out of this zone and is back before the round is over stays in it.
// Send where they stand in pos, and hold them there: they can be hit from now on, and until their turn they stay put.
// Fights between players don't count here. Somebody gets into one with POST /api/mod/battle/:id/join.
// on: ids of the powers they already have switched on (see GET /api/mod/hero/bar), so those stay on. One that hides them brings
// them in unnoticed.
// "rerolls":true: the game can offer a hero Luck or a Hero Point on a roll of theirs, as in /api/mod/battle/start.
export async function onRequestPost({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const b = await readJson(request);
  const sid = String(b && b.steamid || ''), zone = String(b && b.zone || '').trim().slice(0, 64), on = switchedOn(b && b.on);
  if (!STEAMID.test(sid)) return fail(400, 'steamid must be a SteamID64');
  if (!zone) return fail(400, 'Send the zone id.');
  await sweepStale(env);

  const mine = await activeFightOf(env, sid);
  if (mine) return mine.zone === zone ? stillIn(env, mine, sid) : json({ encounter: summary(mine), joins: 'already' });

  for (let tries = 0; tries < 3; tries++) {
    // 1. A fight already running in this zone (not PvP).
    const running = await env.DB.prepare(`SELECT * FROM battles WHERE status = 'running' AND zone = ? AND source IN ('staff', 'game') ORDER BY created_at DESC LIMIT 1`).bind(zone).first();
    if (running) return comeIn(env, running.id, sid, b);

    // 2. An encounter staff armed for this zone.
    const setup = await env.DB.prepare('SELECT * FROM battle_setups WHERE zone = ? AND armed = 1 ORDER BY updated_at DESC LIMIT 1').bind(zone).first();
    if (!setup) return fail(404, 'No armed encounter here.');
    const pa = await playerActor(env, sid, { on });
    if (pa.error) return fail(409, pa.error);
    // Claim it, so two players walking in together start one fight, not two.
    const claim = await env.DB.prepare('UPDATE battle_setups SET armed = 0, used_at = ? WHERE id = ? AND armed = 1').bind(Date.now(), setup.id).run();
    if (!claim.meta.changes) continue;

    const spawnRows = JSON.parse(setup.spawn || '[]'), policy = JSON.parse(setup.policy || '{}');
    const lines = await npcLines(env, spawnRows.map(r => r.npc));
    const actors = [pa.actor], spawn = [], counts = {};
    for (const row of spawnRows) {
      const names = Array.isArray(row.names) ? row.names : [];
      for (let i = 0; i < Math.min(30, Math.max(0, Number(row.count) || 0)); i++) {
        const base = String(row.npc || 'npc').replace(/^npc_/, '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 24) || 'npc';
        counts[base] = (counts[base] || 0) + 1;
        const id = base + '_' + counts[base];
        // The bestiary says whether they fight, in case staff moved the entry since the encounter was saved.
        const a = npcActor({ id, npc: row.npc, kind: (lines[row.npc] && lines[row.npc].kind) || row.kind, name: names[i] || row.label || '' }, lines);
        actors.push(a);
        spawn.push({ id, npc: row.npc, kind: a.kind, name: a.name, look: a.look || null });
      }
    }
    const pos = b.pos ? mergePos({}, { [sid]: b.pos }) : {};
    const st = B.newFight({ id: 'b_' + newId(), source: 'staff', zone, name: setup.name, policy, actors, wait: true, rerolls: b.rerolls === true, pace: b.pace === 0 ? 0 : B.CFG.stepMs }, context(pos));
    await createBattle(env, st, { pos, setupId: setup.id });
    return json({ encounter: { id: st.id, status: st.status, round: st.round, source: 'staff', zone, name: setup.name }, joins: 'now', spawn });
  }
  return fail(409, 'Someone else started the fight at the same moment. Try again.');
}
