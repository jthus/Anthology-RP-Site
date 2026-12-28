import { json, fail, requireUser, body, SEASON, RULES } from '../../../lib/server.js';
import { seasonOf, liftAll, levelOf, CHOICES, EVERY } from '../../../lib/grow-db.js';
import { staffDid } from '../../../lib/staff-log.js';

async function view(env) {
  const s = await seasonOf(env);
  const { results } = await env.DB.prepare(`SELECT id, name, earned, kind FROM characters WHERE season = ? AND status = 'approved' ORDER BY earned DESC, name`).bind(SEASON).all();
  const list = results || [], levels = [];
  // (Humans start lower. Their levels are only listed once somebody plays one.)
  const at = list.map(c => levelOf(c.earned, c.kind)), high = Math.max(s.top, ...at);
  for (let l = Math.min(RULES.pl, ...at); l <= high; l++) levels.push({ level: l, heroes: at.filter(x => x === l).length });
  const lead = list[0] && list[0].earned > 0 ? { id: list[0].id, name: list[0].name, earned: list[0].earned, weeks: Math.max(0, Math.ceil((s.cap - list[0].earned) / s.week)) } : null;
  return {
    season: { name: 'Mutants', week: s.week, top: s.top, pass: s.pass, floor: s.floor, floor_level: levelOf(s.floor), cap: s.cap, lift: s.lift, lifted_at: s.lifted_at || null, every: EVERY, start: RULES.pl },
    choices: CHOICES, levels, heroes: list.length, lead, below: list.filter(c => (c.earned || 0) < s.lift).length
  };
}

// Staff: how fast heroes grow this season, and how far they've come.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can see this.');
  return json(await view(env));
}
// {week, top, pass} saves the settings, which count from now on; {do:"lift"} lifts everyone without waiting for the first hero at the top.
export async function onRequestPost({ request, env }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can do this.');
  const b = await body(request).catch(() => null); if (!b) return fail(400, 'That wasn’t a setting.');
  const s = await seasonOf(env);
  if (b.do === 'lift') {
    if (!(s.lift > s.floor)) return fail(409, s.lift > 0 ? 'Everyone has already been lifted to ' + s.lift + ' points.' : 'With level ' + s.top + ' as the top, there’s nothing to lift anyone to.');
    await liftAll(env, s.lift, u.s.sid);
    await staffDid(env, u.s.sid, 'lifted everyone to at least ' + s.lift + ' points', { item: 'season' });
    return json({ ok: true, ...(await view(env)) });
  }
  const v = {};
  for (const k of ['week', 'top', 'pass']) { v[k] = Number(b[k]); if (!CHOICES[k].includes(v[k])) return fail(400, 'Pick one of the choices for every setting.'); }
  await env.DB.prepare(
    `INSERT INTO seasons (id, week, top, pass, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET week = excluded.week, top = excluded.top, pass = excluded.pass, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).bind(SEASON, v.week, v.top, v.pass, Date.now(), u.s.sid).run();
  const now = [v.week !== s.week && v.week + (v.week === 1 ? ' point' : ' points') + ' a week', v.top !== s.top && 'level ' + v.top + ' at the top', v.pass !== s.pass && v.pass + '% for the next character'].filter(Boolean);
  if (now.length) await staffDid(env, u.s.sid, 'changed the season’s settings: ' + now.join(', '), { item: 'season' });
  return json({ ok: true, ...(await view(env)) });
}
