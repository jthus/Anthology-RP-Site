import { requireUser } from '../../../lib/server.js';
import { B, json, fail, readJson, runBattle, sweepStale, DEFAULT_LINES, mergeBestiary } from '../../../lib/battle-db.js';
import { staffDid } from '../../../lib/staff-log.js';

// Staff: everything the staff desk shows about fights, encounters and the bestiary.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can see this.');
  await sweepStale(env);
  const now = Date.now();
  const [zones, types, looks, setups, running, ended, deaths, recent] = await env.DB.batch([
    env.DB.prepare('SELECT id, name, district, active FROM zones ORDER BY active DESC, name'),
    env.DB.prepare('SELECT id, name, kind, line, look, updated_at FROM npc_types ORDER BY name, id'),
    env.DB.prepare('SELECT id, name, kind, active FROM looks ORDER BY active DESC, name'),
    env.DB.prepare('SELECT * FROM battle_setups ORDER BY armed DESC, updated_at DESC LIMIT 100'),
    env.DB.prepare(`SELECT id, source, zone, name, scenario, state, created_at, updated_at FROM battles WHERE status = 'running' ORDER BY created_at DESC LIMIT 30`),
    env.DB.prepare(`SELECT id, source, zone, name, scenario, result, tally, created_at, ended_at, ended_by FROM battles WHERE status = 'ended' ORDER BY ended_at DESC LIMIT 25`),
    env.DB.prepare(`SELECT c.id, c.name, c.steamid, c.fight_death, p.name AS owner FROM characters c LEFT JOIN players p ON p.steamid = c.steamid
                    WHERE c.fight_death IS NOT NULL AND c.status NOT IN ('retired', 'dead') LIMIT 50`),
    // The last few moves of each running fight.
    env.DB.prepare(`SELECT battle_id, data FROM (SELECT battle_id, seq, data, ROW_NUMBER() OVER (PARTITION BY battle_id ORDER BY seq DESC) AS rn
                    FROM battle_events WHERE battle_id IN (SELECT id FROM battles WHERE status = 'running') AND type <> 'assess') WHERE rn <= 6 ORDER BY battle_id, seq`)
  ]);
  const log = {};
  for (const e of recent.results) { const d = JSON.parse(e.data); if (d.text) (log[e.battle_id] = log[e.battle_id] || []).push(d.text); }
  return json({
    zones: zones.results,
    looks: looks.results,
    npcTypes: mergeBestiary(types.results),
    defaults: DEFAULT_LINES,
    threat_need: B.CFG.threatNeed,
    setups: setups.results.map(s => ({ id: s.id, name: s.name, zone: s.zone, spawn: JSON.parse(s.spawn), policy: JSON.parse(s.policy), armed: !!s.armed, updated_at: s.updated_at, used_at: s.used_at })),
    running: running.results.map(r => {
      const st = JSON.parse(r.state), list = Object.values(st.actors);
      const n = (k, f) => list.filter(a => a.kind === k && (!f || f(a))).length;
      return {
        id: r.id, source: r.source, zone: r.zone, name: r.name, scenario: r.scenario, status: st.status, round: st.round, policy: st.policy || null, created_at: r.created_at, updated_at: r.updated_at,
        turn: st.turn && st.actors[st.turn.id] ? st.actors[st.turn.id].name : null,
        players: list.filter(a => a.kind === 'player').map(a => ({ steamid: a.steamid, name: a.name, down: !!a.down, gone: !!a.gone })),
        enemies: { standing: n('enemy', a => !a.down && !a.gone), total: n('enemy') },
        bystanders: { standing: n('bystander', a => !a.down && !a.cleared), hurt: n('bystander', a => a.down && (!a.under || a.onPurpose)), clear: n('bystander', a => a.cleared) },
        noLine: [...new Set(list.filter(a => a.noLine).map(a => a.npc))],
        actors: list.map(a => ({ id: a.id, name: a.name, kind: a.kind, minion: !!a.minion, state: stateOf(a), acting: !!(st.turn && st.turn.id === a.id) })),
        turn_ends_s: st.turn && st.turn.begun && st.turn.deadline ? Math.max(0, Math.round((st.turn.deadline - now) / 1000)) : null,
        waitingOn: [...new Set(Object.values(st.prompts || {}).filter(p => p.open && st.actors[p.target]).map(p => st.actors[p.target].name))],
        log: log[r.id] || []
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
    const f = await env.DB.prepare('SELECT b.id, b.name, z.name AS place FROM battles b LEFT JOIN zones z ON z.id = b.zone WHERE b.id = ?').bind(String(b.id)).first() || {};
    await staffDid(env, u.s.sid, 'ended ' + (f.name ? 'the fight “' + f.name + '”' : 'a fight') + (f.place ? ' at ' + f.place : ''), { item: 'fight:' + f.id });
    return json({ ok: true });
  }
  if (b.do === 'lives') {
    const res = await env.DB.prepare('UPDATE characters SET fight_death = NULL, injury = ?, injury_at = ? WHERE id = ? AND fight_death IS NOT NULL')
      .bind(JSON.stringify({ out: true }), Date.now(), String(b.charId || '')).run();
    if (!res.meta.changes) return fail(404, 'No death to clear there.');
    const c = await env.DB.prepare('SELECT name, steamid FROM characters WHERE id = ?').bind(String(b.charId)).first();
    await staffDid(env, u.s.sid, 'decided that ' + (c.name || 'Unnamed') + ' lives', { about: c.steamid, item: 'sheet:' + b.charId });
    return json({ ok: true });
  }
  return fail(400, 'Unknown request.');
}

// One word or two for how someone in a fight is doing, for the staff desk.
function stateOf(a) {
  const j = a.inj || {};
  if (a.pending) return 'Joining';
  if (j.dead) return 'Dead';
  if (j.dying) return 'Dying';
  if (a.cleared) return 'Got clear';
  if (a.gone) return a.fled ? 'Ran off' : 'Left';
  const on = (a.fx || []).map(e => e.says[e.deg - 1]), out = a.under && a.fx.findIndex(e => e.id === a.under);
  if (a.under && on[out]) return on[out];                // asleep, paralyzed or the like, not hurt
  if (a.down || j.out) return 'Down';
  if (a.heldBy) return 'Held';
  if (a.fled) return 'Running';
  if (a.kind === 'bystander' && a.mood) return a.mood === 'run' ? 'Running' : a.mood === 'freeze' ? 'Frozen' : 'Fighting back';
  if (a.leaving) return 'Leaving';
  // Injured, under something like a Snare, or hidden by a power with the enemies not knowing where they are.
  const all = [j.staggered ? 'Staggered' : j.bruises ? 'Bruised ' + j.bruises : '', ...on, a.hid && !a.hid.known ? 'Hidden' : ''].filter(Boolean);
  return all.length ? all.map((w, i) => i ? w.toLowerCase() : w).join(', ') : 'Up';
}
