// Growth: the points a hero earns by playing. Settings for the season, paying points out, lifting everyone
// when the first hero reaches the top, and what a hero's growth looks like to the pages.
// The rulebook sets the pace of levels (15 points each); how points are earned is this server's own rule.
import './../js/grow-rules.js';
import { RULES, SHEET, SEASON } from './server.js';

export const GROW = globalThis.ANTH_GROW;
export const EVERY = (RULES.growth && RULES.growth.every) || 15;
export const NEAR_MIN = 90;                       // minutes near other players that earn a point
export const CHOICES = { week: [1, 2, 3], top: [9, 10, 11], pass: [0, 50, 100] };
const SEASON_START = { week: 2, top: 10, pass: 50, floor: 0, lifted_at: null };

/* ---------- the clock ---------- */
// A new day starts at midnight, US Eastern (the owner's choice).
// Days and weeks are numbered; a week starts on Monday.
const TZ = 'America/New_York', DAY = 86400e3;
const parts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
function offset(now) {
  const p = {}; parts.formatToParts(new Date(now)).forEach(x => { p[x.type] = Number(x.value); });
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(now / 1000) * 1000;
}
export function clock(now) {
  const off = offset(now), day = Math.floor((now + off) / DAY), week = Math.floor((day + 3) / 7);
  // The clocks may change before then, so each midnight uses its own distance from UTC.
  const midnight = d => { const t = d * DAY - off; return d * DAY - offset(t); };
  return { day, week, tomorrow: midnight(day + 1), monday: midnight((week + 1) * 7 - 3) };
}

/* ---------- the season ---------- */
export async function seasonOf(env) {
  const r = await env.DB.prepare('SELECT * FROM seasons WHERE id = ?').bind(SEASON).first();
  return shapeSeason(r);
}
function shapeSeason(r) {
  const s = Object.assign({}, SEASON_START, r || {});
  s.cap = (s.top - RULES.pl) * EVERY;             // earned points stop here
  s.lift = Math.max(0, s.cap - EVERY);            // where everyone is lifted to once someone reaches it
  return s;
}
// `kind` is the character's: a human starts from a lower level and earns their way up the same way.
export const levelOf = (earned, kind) => SHEET.levelAt(earned || 0, SHEET.rulesOf({ kind }, RULES));

// Nobody in play stays below `floor` earned points, and new heroes start there.
export async function liftAll(env, floor, by) {
  if (!(floor > 0)) return;
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO seasons (id, floor, lifted_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET floor = MAX(seasons.floor, excluded.floor), lifted_at = excluded.lifted_at').bind(SEASON, floor, now),
    env.DB.prepare(`INSERT INTO grow_log (char_id, at, delta, total, why, note, battle_id, by_id)
       SELECT id, ?, ? - earned, ?, 'lift', NULL, NULL, ? FROM characters WHERE season = ? AND earned < ? AND status NOT IN ('retired', 'dead')`).bind(now, floor, floor, by || null, SEASON, floor),
    env.DB.prepare(`UPDATE characters SET earned = ? WHERE season = ? AND earned < ? AND status NOT IN ('retired', 'dead')`).bind(floor, SEASON, floor)
  ]);
}
// After someone's points went up: if they are the first at the top, everyone else is lifted.
async function liftIfTop(env, s, ids) {
  if (!ids.length || !(s.lift > s.floor)) return;
  const r = await env.DB.prepare(`SELECT MAX(earned) AS best FROM characters WHERE season = ? AND status = 'approved'`).bind(SEASON).first();
  if (r && r.best >= s.cap) await liftAll(env, s.lift, null);
}

/* ---------- earning ---------- */
// A point each for these heroes: [{id, why, note, battle}]. One a day, so many a week, and never past the season's
// top level. The database checks every limit itself, so the same fight or minute can't pay twice. Gives who got one.
export async function award(env, list, s, now = Date.now()) {
  if (!list.length) return [];
  s = s || await seasonOf(env);
  const c = clock(now), stmts = [];
  list.forEach(x => {
    stmts.push(env.DB.prepare(
      `UPDATE characters SET earned = earned + 1, grow_at = ?, grow_count = CASE WHEN grow_week = ? THEN grow_count + 1 ELSE 1 END, grow_week = ?, grow_day = ?
       WHERE id = ? AND status NOT IN ('retired', 'dead') AND earned < ? AND (grow_day IS NULL OR grow_day <> ?) AND (grow_week IS NULL OR grow_week <> ? OR grow_count < ?)`
    ).bind(now, c.week, c.week, c.day, x.id, s.cap, c.day, c.week, s.week));
    stmts.push(env.DB.prepare(
      `INSERT INTO grow_log (char_id, at, delta, total, why, note, battle_id, by_id) SELECT id, ?, 1, earned, ?, ?, ?, NULL FROM characters
       WHERE id = ? AND grow_at = ? AND NOT EXISTS (SELECT 1 FROM grow_log WHERE char_id = ? AND at = ? AND why IN ('fight', 'time'))`
    ).bind(now, x.why, x.note || '', x.battle || null, x.id, now, x.id, now));
  });
  const res = await env.DB.batch(stmts);
  const got = list.filter((x, i) => res[i * 2].meta.changes === 1).map(x => x.id);
  await liftIfTop(env, s, got);
  return got;
}
// Whether a fight ending now could pay this hero, for the fight's own log. next: when it can again.
export function payable(row, s, now = Date.now()) {
  const c = clock(now), full = (row.earned || 0) >= s.cap;
  const weekDone = row.grow_week === c.week && (row.grow_count || 0) >= s.week;
  return { earned: row.earned || 0, full, next: weekDone ? c.monday : row.grow_day === c.day ? c.tomorrow : 0 };
}

// Staff give a point or take one back, outside the day and week limits.
export async function adjust(env, row, d, note, by, s) {
  const now = Date.now(), was = row.earned || 0, to = was + d;
  const r = await env.DB.prepare('UPDATE characters SET earned = ? WHERE id = ? AND earned = ?').bind(to, row.id, was).run();
  if (r.meta.changes !== 1) return false;
  await growLine(env, row.id, { at: now, delta: d, total: to, why: 'staff', note, by });
  if (d > 0) await liftIfTop(env, s, [row.id]);
  return true;
}
export async function growLine(env, id, l) {
  await env.DB.prepare('INSERT INTO grow_log (char_id, at, delta, total, why, note, battle_id, by_id) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)')
    .bind(id, l.at || Date.now(), l.delta, l.total, l.why, l.note || '', l.by || null).run();
}

/* ---------- the next hero ---------- */
// What a player's next hero starts with: a share of what the last one earned, and never less than the season's floor.
export async function headStart(env, sid, s) {
  s = s || await seasonOf(env);
  const last = await env.DB.prepare(
    `SELECT name, earned FROM characters WHERE steamid = ? AND season = ? AND status IN ('retired', 'dead') ORDER BY ended_at DESC LIMIT 1`
  ).bind(sid, SEASON).first();
  const had = last ? last.earned || 0 : 0, passed = Math.min(s.cap, Math.floor(had * s.pass / 100));
  return { earned: Math.max(s.floor, passed), passed, had, from: last ? last.name : '', floor: s.floor, share: s.pass };
}

/* ---------- what the pages show ---------- */
export function changeOf(row) { try { return row.growth_change ? JSON.parse(row.growth_change) : null; } catch { return null; } }
// Points a change waiting for staff has spoken for.
export function heldBy(row) { const c = changeOf(row); return c && c.state === 'waiting' ? c.cost : 0; }

export async function growthView(env, row, cs, s) {
  s = s || await seasonOf(env);
  const now = Date.now(), c = clock(now), earned = row.earned || 0, level = levelOf(earned, row.kind), first = levelOf(0, row.kind), held = heldBy(row), ch = changeOf(row);
  const { results } = await env.DB.prepare(
    `SELECT g.at, g.delta, g.total, g.why, g.note, g.by_id, p.name AS by_name FROM grow_log g LEFT JOIN players p ON p.steamid = g.by_id
     WHERE g.char_id = ? ORDER BY g.id DESC LIMIT 30`
  ).bind(row.id).all();
  const top = earned >= s.cap, got = row.grow_week === c.week ? row.grow_count || 0 : 0, pay = payable(row, s, now);
  return {
    level, earned, every: EVERY, start: first, top: first + s.top - RULES.pl, cap: s.cap, full: top,
    next_level: top ? null : level + 1, to_next: top ? 0 : (level + 1 - first) * EVERY - earned,
    budget: cs.budget, base: cs.start, spent: cs.spent.total, held, left: cs.budget - cs.spent.total - held,
    week: { got: Math.min(got, s.week), of: s.week, resets_at: c.monday }, next_at: top ? null : pay.next || null,
    near: { minutes: row.near_day === c.day ? Math.min(NEAR_MIN, Math.floor(row.near_min || 0)) : 0, need: NEAR_MIN },
    pass: s.pass, floor: s.floor,
    new_level: row.status === 'approved' && level > (row.level_seen || first),
    change: ch ? { state: ch.state, lines: ch.lines, cost: ch.cost, at: ch.at, note: ch.note || '', by: ch.by || null, power: ch.power || null, ops: ch.ops } : null,
    log: (results || []).map(l => ({ at: l.at, delta: l.delta, total: l.total, why: l.why, note: l.note || '', by: l.by_id ? { steamid: l.by_id, name: l.by_name || null } : null }))
  };
}
