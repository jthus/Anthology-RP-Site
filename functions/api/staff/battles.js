import { requireUser } from '../../../lib/server.js';
import { B, json, fail, readJson, runBattle, sweepStale, DEFAULT_LINES } from '../../../lib/battle-db.js';

// Staff: everything the encounters page shows in one go.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can see this.');
  await sweepStale(env);
  const [zones, types, setups, running, ended, deaths] = await env.DB.batch([
    env.DB.prepare('SELECT id, name, district, active FROM zones ORDER BY active DESC, name'),
    env.DB.prepare('SELECT id, name, kind, line, updated_at FROM npc_types ORDER BY kind, id'),
    env.DB.prepare('SELECT * FROM battle_setups ORDER BY armed DESC, updated_at DESC LIMIT 100'),
    env.DB.prepare(`SELECT id, source, zone, name, scenario, state, created_at, updated_at FROM battles WHERE status = 'running' ORDER BY created_at DESC LIMIT 30`),
    env.DB.prepare(`SELECT id, source, zone, name, scenario, result, tally, created_at, ended_at, ended_by FROM battles WHERE status = 'ended' ORDER BY ended_at DESC LIMIT 25`),
    env.DB.prepare(`SELECT c.id, c.name, c.steamid, c.fight_death, p.name AS owner FROM characters c LEFT JOIN players p ON p.steamid = c.steamid
                    WHERE c.fight_death IS NOT NULL AND c.status NOT IN ('retired', 'dead') LIMIT 50`)
  ]);
  return json({
    zones: zones.results,
    npcTypes: types.results.map(t => ({ id: t.id, name: t.name, kind: t.kind, line: JSON.parse(t.line), updated_at: t.updated_at })),
    defaults: DEFAULT_LINES,
    setups: setups.results.map(s => ({ id: s.id, name: s.name, zone: s.zone, spawn: JSON.parse(s.spawn), policy: JSON.parse(s.policy), armed: !!s.armed, updated_at: s.updated_at, used_at: s.used_at })),
    running: running.results.map(r => {
      const st = JSON.parse(r.state), list = Object.values(st.actors);
      const n = (k, f) => list.filter(a => a.kind === k && (!f || f(a))).length;
      return {
        id: r.id, source: r.source, zone: r.zone, name: r.name, scenario: r.scenario, status: st.status, round: st.round, created_at: r.created_at, updated_at: r.updated_at,
        turn: st.turn && st.actors[st.turn.id] ? st.actors[st.turn.id].name : null,
        players: list.filter(a => a.kind === 'player').map(a => ({ steamid: a.steamid, name: a.name, down: !!a.down, gone: !!a.gone })),
        enemies: { standing: n('enemy', a => !a.down && !a.gone), total: n('enemy') },
        bystanders: { standing: n('bystander', a => !a.down && !a.cleared), hurt: n('bystander', a => a.down), clear: n('bystander', a => a.cleared) },
        noLine: [...new Set(list.filter(a => a.noLine).map(a => a.npc))]
      };
    }),
    ended: ended.results.map(r => ({ id: r.id, source: r.source, zone: r.zone, name: r.name, result: r.result, tally: r.tally ? JSON.parse(r.tally) : null, ended_at: r.ended_at, ended_by: r.ended_by })),
    deaths: deaths.results.map(d => ({ id: d.id, name: d.name, steamid: d.steamid, owner: d.owner, death: JSON.parse(d.fight_death) }))
  });
}

// Staff: end a fight, or clear a death flag after deciding the character lives.
export async function onRequestPost({ request, env }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can do this.');
  const b = await readJson(request);
  if (!b) return fail(400, 'Send JSON.');
  if (b.do === 'end') {
    const r = await runBattle(env, String(b.id || ''), (st, ctx) => {
      if (st.status === 'ended') return { error: 'That fight is already over.', status: 409 };
      B.stop(st, 'staff_ended', u.s.sid, ctx);
    });
    if (r.error) return r.error;
    return json({ ok: true });
  }
  if (b.do === 'lives') {
    const res = await env.DB.prepare('UPDATE characters SET fight_death = NULL, injury = ?, injury_at = ? WHERE id = ? AND fight_death IS NOT NULL')
      .bind(JSON.stringify({ out: true }), Date.now(), String(b.charId || '')).run();
    if (!res.meta.changes) return fail(404, 'No death to clear there.');
    return json({ ok: true });
  }
  return fail(400, 'Unknown request.');
}
