// The battler's link between the rules engine (lib/battle.js) and the database.
import './battle.js';
import { json, fail, sameText, SHEET, RULES, withServerFacts, charName, newId, die, STEAMID } from './server.js';

export const B = globalThis.ANTH_BATTLE;
const STALE_MS = 15 * 60 * 1000;     // a fight nobody has touched for this long is called off
const RECENT_MS = 3 * 60 * 1000;     // a finished fight stays on the player's window this long

/* ---------- who is calling ---------- */
// The game server proves itself with the mod key (X-Mod-Key), the same one /api/mod/session uses.
export function modKey(request, env) {
  if (!env.MOD_HANDOFF_SECRET) return fail(503, 'The game link isn’t switched on yet.');
  if (!sameText(request.headers.get('x-mod-key') || '', env.MOD_HANDOFF_SECRET)) return fail(401, 'Wrong mod key.');
  return null;
}
export async function readJson(request) {
  const t = await request.text();
  if (t.length > 200000) return null;
  try { return t ? JSON.parse(t) : {}; } catch { return null; }
}

/* ---------- dice and context ---------- */
// Ids the game gives NPCs (steamids for players): letters, numbers, _ . : -
export const SAFE_ID = /^[A-Za-z0-9_.:-]{1,40}$/;
export function context(pos) {
  return { now: Date.now(), pos: pos || {}, d20: () => die(20), rand: () => (die(1000000) - 1) / 1000000 };
}
function cleanPos(p) {
  if (!Array.isArray(p) || p.length < 2) return null;
  const v = [Number(p[0]), Number(p[1]), Number(p[2] || 0)];
  return v.every(n => isFinite(n) && Math.abs(n) < 1e8) ? v.map(n => Math.round(n)) : null;
}
export function mergePos(into, from) {
  const out = Object.assign({}, into || {});
  let n = 0;
  for (const k of Object.keys(from || {})) {
    if (++n > 300) break;
    const p = cleanPos(from[k]);
    if (p && k.length <= 64) out[k] = p;
  }
  return out;
}

/* ---------- NPC stat lines ---------- */
// Used when staff haven't written a line for an NPC type yet. Staff change these on the staff desk, under NPC types.
export const DEFAULT_LINES = {
  enemy: { name: 'Enemy', minion: true, init: 0, dodge: 2, parry: 2, fort: 2, will: 1, tough: 2, attacks: [{ name: 'Strike', bonus: 3, rank: 2, range: 'close' }] },
  bystander: { name: 'Bystander', minion: true, init: 0, dodge: 0, parry: 0, fort: 0, will: 0, tough: 0, attacks: [] }
};
export async function npcLines(env, ids) {
  const out = {};
  const uniq = [...new Set(ids.filter(Boolean))].slice(0, 50);
  if (!uniq.length) return out;
  const rows = await env.DB.prepare(`SELECT id, name, kind, line FROM npc_types WHERE id IN (${uniq.map(() => '?').join(',')})`).bind(...uniq).all();
  for (const r of rows.results || []) { try { out[r.id] = Object.assign({ name: r.name }, JSON.parse(r.line)); } catch { /* skip a bad row */ } }
  return out;
}
export function cleanLine(x) {
  const n = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
  const attacks = (Array.isArray(x.attacks) ? x.attacks : []).slice(0, 4).map(a => ({
    name: String(a.name || 'Attack').trim().slice(0, 40) || 'Attack',
    bonus: n(a.bonus, -5, 20), rank: n(a.rank, 0, 20),
    range: ['close', 'ranged', 'area', 'perception'].includes(a.range) ? a.range : 'close',
    radius_m: a.range === 'area' ? n(a.radius_m || 9, 1, 60) : undefined
  }));
  return {
    minion: !!x.minion, init: n(x.init, -5, 20),
    dodge: n(x.dodge, 0, 20), parry: n(x.parry, 0, 20), fort: n(x.fort, 0, 20), will: n(x.will, 0, 20), tough: n(x.tough, 0, 20),
    attacks
  };
}
// One NPC actor from what the game (or a staff setup) says: id, type, kind, name.
export function npcActor(o, lines) {
  const kind = o.kind === 'bystander' ? 'bystander' : 'enemy';
  const line = lines[o.npc] || DEFAULT_LINES[kind];
  const a = B.makeNpc({ id: String(o.id).slice(0, 40), npc: o.npc, kind, name: o.name || line.name }, line);
  if (!lines[o.npc] && kind === 'enemy') a.noLine = true;
  return a;
}

/* ---------- players ---------- */
const TRADE_ADV = { accurate: 'Accurate Attack', power: 'Power Attack', allout: 'All-out Attack', defensive: 'Defensive Attack' };
// The only power extras and flaws a fight uses. The sheet has already turned them into range, area and to-hit.
// Every other one is paid for in the builder but makes no difference in a fight yet; those are listed in `unused`.
const FIGHT_MODS = { 'Accurate': 1, 'Inaccurate': 1, 'Increased Range': 1, 'Reduced Range': 1, 'Area': 1 };
const RANGE_WORD = { close: 'Close', ranged: 'Ranged', perception: 'Perception', area: 'Area' };
const modLabel = m => { const n = Math.max(1, Number(m.c) || 1); return m.n + (n > 1 ? ' ' + n : ''); };
// A player's fighter: their approved character, worked out by the same sheet calculator as the builder.
export async function playerActor(env, sid) {
  const row = await env.DB.prepare(`SELECT * FROM characters WHERE steamid = ? AND status = 'approved' ORDER BY reviewed_at DESC LIMIT 1`).bind(sid).first();
  if (!row) return { error: 'No approved character.' };
  const data = withServerFacts(row, JSON.parse(row.data || '{}'));
  const c = SHEET.compute(data, RULES);
  const powers = data.powers || [];
  const attacks = c.attacks.map((a, i) => {
    const range = a.area ? 'area' : a.noRoll ? 'perception' : a.ranged ? 'ranged' : 'close';
    // from: where the attack comes from, so the game can group its action bar.
    const from = a.from === 'gear' ? 'gear' : a.power ? 'power' : 'unarmed';
    const pw = a.power ? powers.find(p => p.n === a.power && (p.name || p.n) === a.name) : null;
    const mods = (pw && pw.mods) || [];
    const out = { key: 'a' + i, name: a.name, from, bonus: a.bonus, rank: a.effRank, range, radius_m: null, ok: true };
    if (a.power === 'Energy Aura') { out.ok = false; out.why = 'An aura works on its own. Play it out in the scene.'; }
    else if (a.resist !== 'Toughness') { out.ok = false; out.why = 'Resisted by ' + (a.resist || 'something else') + '. For now the battler only resolves attacks resisted by Toughness.'; }
    if (range === 'area') {
      const m = mods.find(x => x.n === 'Area');
      const count = m ? Math.max(1, Number(m.c) || 1) : 1;
      out.radius_m = B.CFG.areaM * Math.pow(2, count - 1);
    }
    // What the game needs to aim and to describe it, so it never guesses from the name.
    // range_m: how far it reaches; null means the battler sets no limit. Areas are a circle of radius_m, placed anywhere.
    out.range_m = range === 'close' ? B.CFG.reachM : null;
    out.shape = range === 'area' ? 'circle' : null;
    out.max_targets = range === 'area' ? null : 1;
    const gearUnused = from === 'gear' ? [a.crit ? 'crits on 19–20' : '', a.multi ? 'several targets' : ''].filter(Boolean) : [];
    const extras = from === 'gear'
      ? [a.item && a.item !== a.name ? a.item : '', a.hit ? '+' + a.hit + ' to hit' : '', ...gearUnused].filter(Boolean)
      : mods.map(modLabel);
    out.unused = from === 'gear' ? gearUnused : mods.filter(m => !FIGHT_MODS[m.n]).map(modLabel);
    out.summary = [RANGE_WORD[range] + (range === 'area' ? ' ' + out.radius_m + ' m' : ''), (a.eff || 'Damage') + ' ' + a.effRank, ...extras].join(' · ');
    return out;
  });
  const trades = {};
  for (const k of Object.keys(TRADE_ADV)) trades[k] = (data.adv || []).some(x => x.n === TRADE_ADV[k]);
  const moveBy = (data.adv || []).some(x => x.n === 'Move-by Action');
  let inj = null;
  if (row.injury) { try { inj = B.heal(JSON.parse(row.injury), (Date.now() - (row.injury_at || 0)) / 60000); } catch { inj = null; } }
  if (inj && inj.dead) return { error: charName(data) + ' died in a fight. Staff need to confirm it before anything else happens.' };
  if (inj && inj.out) return { error: charName(data) + ' is still out cold from the last fight. A minute’s rest brings them round.' };
  return { actor: B.makePlayer({ steamid: sid, name: charName(data), charId: row.id, init: c.init, defs: c.defs, attacks, trades, moveBy, inj }) };
}

/* ---------- loading and saving a fight ---------- */
export async function loadBattle(env, id) {
  return env.DB.prepare('SELECT * FROM battles WHERE id = ?').bind(String(id || '')).first();
}

// Run a change on a fight and save it, retrying if someone else saved first.
// fn(st, ctx, row) may return { error, status } to refuse; anything else is passed back.
export async function runBattle(env, id, fn) {
  for (let tries = 0; tries < 4; tries++) {
    const row = await loadBattle(env, id);
    if (!row) return { error: fail(404, 'No fight here.') };
    const was = JSON.parse(row.pos || '{}');
    const st = B.load(row.state), ctx = context(JSON.parse(row.pos || '{}'));
    const wasOpen = st.status !== 'ended';
    const out = fn ? fn(st, ctx, row) : null;
    if (out && out.error) return { error: fail(out.status || 409, out.error), st, ctx, row };
    B.tick(st, ctx);
    const events = B.drain(st), after = B.save(st);
    if (after === row.state && !events.length) return { st, ctx, row, out };
    // Enemies the engine walked somewhere: keep their new spot until the game reports it.
    const moved = Object.keys(ctx.pos).filter(k => JSON.stringify(ctx.pos[k]) !== JSON.stringify(was[k]) && SAFE_ID.test(k));
    if (await saveBattle(env, row, st, after, events, moved.map(k => [k, ctx.pos[k]]))) {
      if (wasOpen && st.status === 'ended') await afterEnd(env, st);
      return { st, ctx, row, out, events };
    }
  }
  return { error: fail(409, 'The fight changed at the same moment. Try again.') };
}

async function saveBattle(env, row, st, state, events, moved = []) {
  const rev = newId(), now = Date.now(), ended = st.status === 'ended';
  const stmts = [env.DB.prepare(
    `UPDATE battles SET state = ?, rev = ?, seq = ?, status = ?, updated_at = ?, result = ?, tally = ?, ended_at = COALESCE(ended_at, ?), ended_by = COALESCE(ended_by, ?)
     WHERE id = ? AND rev = ?`
  ).bind(state, rev, st.seq, ended ? 'ended' : 'running', now, st.end ? st.end.result : null, st.end ? JSON.stringify(st.end.tally) : null,
    ended ? now : null, st.end ? st.end.by || null : null, row.id, row.rev)];
  for (const [k, p] of moved) {
    stmts.push(env.DB.prepare(`UPDATE battles SET pos = json_set(COALESCE(pos, '{}'), ?, json(?)) WHERE id = ? AND rev = ?`).bind('$."' + k + '"', JSON.stringify(p), row.id, rev));
  }
  for (const e of events) {
    stmts.push(env.DB.prepare(
      'INSERT OR IGNORE INTO battle_events (battle_id, seq, at, type, data) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM battles WHERE id = ? AND rev = ?)'
    ).bind(row.id, e.seq, typeof e.at === 'number' ? e.at : now, e.type, JSON.stringify(e), row.id, rev));
  }
  const res = await env.DB.batch(stmts);
  return res[0].meta.changes === 1;
}

// A new fight goes into the database with its first events.
export async function createBattle(env, st, extra) {
  const id = st.id, now = Date.now(), events = B.drain(st), state = B.save(st), rev = newId();
  const stmts = [env.DB.prepare(
    `INSERT INTO battles (id, source, zone, name, scenario, status, state, rev, seq, pos, pos_at, setup_id, created_at, updated_at, result, tally, ended_at, ended_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, st.source, st.zone || null, st.name || null, extra.scenario || null, st.status === 'ended' ? 'ended' : 'running', state, rev, st.seq,
    JSON.stringify(extra.pos || {}), extra.pos ? now : null, extra.setupId || null, now, now,
    st.end ? st.end.result : null, st.end ? JSON.stringify(st.end.tally) : null, st.status === 'ended' ? now : null, st.end ? st.end.by || null : null)];
  for (const a of Object.values(st.actors)) {
    if (a.kind === 'player') stmts.push(env.DB.prepare('INSERT OR IGNORE INTO battle_players (battle_id, steamid, char_id, joined_at) VALUES (?, ?, ?, ?)').bind(id, a.steamid, a.charId, now));
  }
  for (const e of events) stmts.push(env.DB.prepare('INSERT INTO battle_events (battle_id, seq, at, type, data) VALUES (?, ?, ?, ?, ?)').bind(id, e.seq, typeof e.at === 'number' ? e.at : now, e.type, JSON.stringify(e)));
  await env.DB.batch(stmts);
  if (st.status === 'ended') await afterEnd(env, st);
}

// When a fight ends: injuries go back on the characters, and a death waits for staff.
async function afterEnd(env, st) {
  const now = Date.now(), stmts = [env.DB.prepare('UPDATE battle_players SET done = 1 WHERE battle_id = ?').bind(st.id)];
  const players = (st.end && st.end.players) || {};
  for (const sid of Object.keys(players)) {
    const p = players[sid]; if (!p.charId) continue;
    const death = p.inj.dead || p.inj.dying ? JSON.stringify({ battle: st.id, name: st.name || '', at: now, state: p.inj.dead ? 'dead' : 'dying' }) : null;
    stmts.push(env.DB.prepare('UPDATE characters SET injury = ?, injury_at = ?, fight_death = COALESCE(?, fight_death) WHERE id = ?')
      .bind(JSON.stringify(p.inj), now, death, p.charId));
  }
  await env.DB.batch(stmts);
}

/* ---------- finding fights ---------- */
// The fight a player is in now, or the one that just ended (so the window can show how it went).
export async function fightOf(env, sid, { recent = false } = {}) {
  const row = await env.DB.prepare(
    `SELECT b.id, b.status, b.ended_at FROM battle_players p JOIN battles b ON b.id = p.battle_id
     WHERE p.steamid = ? AND (b.status = 'running' OR b.ended_at > ?) ORDER BY (b.status = 'running') DESC, p.joined_at DESC LIMIT 1`
  ).bind(sid, recent ? Date.now() - RECENT_MS : Date.now() + 1).first();
  return row || null;
}
// A running fight a player is actually still in (not walked out of).
export async function activeFightOf(env, sid) {
  const f = await fightOf(env, sid);
  if (!f || f.status !== 'running') return null;
  const row = await loadBattle(env, f.id);
  const st = row && B.load(row.state);
  const a = st && st.actors[sid];
  return a && !a.gone ? row : null;
}
// Fights nobody has touched for a long time (the game server went away) are called off.
export async function sweepStale(env) {
  const cutoff = Date.now() - STALE_MS;
  const rows = await env.DB.prepare(`SELECT id FROM battles WHERE status = 'running' AND MAX(COALESCE(pos_at, 0), updated_at) < ? LIMIT 5`).bind(cutoff).all();
  for (const r of rows.results || []) await runBattle(env, r.id, (st, ctx) => { B.stop(st, 'aborted', 'timeout', ctx); });
}

export function summary(row) {
  return { id: row.id, source: row.source, zone: row.zone || '', name: row.name || '', status: row.status, round: (() => { try { return JSON.parse(row.state).round; } catch { return null; } })() };
}
export { json, fail, newId, STEAMID };
