import { json, fail, requireUser, loadChar, withServerFacts, SHEET, isEnded, charName } from '../../../../lib/server.js';
import { rulesFor, gives, fits, SLOTS } from '../../../../lib/gear.js';
import { loadoutFor, arrange, mark } from '../../../../lib/things-db.js';
import { activeFightOf } from '../../../../lib/battle-db.js';
import { staffDid } from '../../../../lib/staff-log.js';

// n is the key: the gear's name, or an id for gear they got from somebody. where: only for what's in their pockets.
const brief = o => ({ n: o.n, name: o.name, d: o.d, g: o.g, ep: o.ep, carry: o.carry, ...(o.where === 'pocket' ? { where: 'pocket' } : {}) });

const RACE = 'Something changed at the same moment. Try again.';

async function view(env, row, u) {
  const rules = await rulesFor(env);
  const data = withServerFacts(row, JSON.parse(row.data || '{}'));
  const lo = await loadoutFor(env, row, data, rules.gear), c = SHEET.compute(data, rules);
  // Gear from somebody else cost them no points.
  const sum = list => list.reduce((s, o) => s + (o.sheet === false ? 0 : o.ep || 0), 0);
  const on = lo.owned.filter(o => lo.carried.has(o.n));
  const other = (data.custom || []).filter(x => String(x.n || '').trim()).map(x => ({ n: String(x.n).slice(0, 60), ep: Math.max(0, Number(x.ep) || 0) }));
  const stowed = o => ({ ...brief(o), taken: lo.taken[o.n] ? { at: lo.taken[o.n].at || null, note: lo.taken[o.n].note || '' } : null, fits: lo.taken[o.n] ? [] : SLOTS.filter(s => fits(o.carry, s.id)).map(s => s.id) });
  const fight = isEnded(row) ? null : await activeFightOf(env, row.steamid);
  return {
    character: { id: row.id, name: charName(data), status: row.status }, mine: row.steamid === u.s.sid, staff: !!u.me.staff,
    locked: isEnded(row) ? 'ended' : fight ? 'fight' : null, arranged: lo.arranged,
    ep: { rank: Math.round(c.ep.have / 5), have: c.ep.have, spent: c.ep.spent, carried: sum(on), stowed: sum(lo.stowed) + sum(other) },
    slots: SLOTS.map(s => ({ ...s, item: lo.slots[s.id] ? brief(lo.by[lo.slots[s.id]]) : null })),
    // In the stash, or taken. What's in their pockets or the bag they wear is on its own: the game shows that somewhere else.
    stowed: lo.stowed.filter(o => o.where !== 'pocket').map(stowed), pocketed: lo.stowed.filter(o => o.where === 'pocket').map(stowed),
    other, gives: gives(lo)
  };
}
async function open(request, env, params, write) {
  const u = await requireUser(request, env, { write }); if (u.error) return u;
  const row = await loadChar(env, params.id);
  if (!row || (row.steamid !== u.s.sid && !u.me.staff)) return { error: fail(404, 'No character here.') };
  return { u, row };
}
const stored = row => { try { return row.loadout ? JSON.parse(row.loadout) || {} : {}; } catch { return {}; } };

// What this hero carries and what they left behind. Their owner and staff can read it.
export async function onRequestGet({ request, env, params }) {
  const o = await open(request, env, params, false); if (o.error) return o.error;
  return json(await view(env, o.row, o.u));
}

// The owner moves their gear about: {"slots": {"rh": "Club or bat", "lh": null, ...}}. Not during a fight.
export async function onRequestPut({ request, env, params }) {
  const o = await open(request, env, params, true); if (o.error) return o.error;
  const { row, u } = o;
  if (row.steamid !== u.s.sid) return fail(403, 'Only the player moves their own gear.');
  if (isEnded(row)) return fail(409, 'This character’s story is over, so their gear stays put.');
  if (await activeFightOf(env, row.steamid)) return fail(409, 'You’re in a fight. What you walked in with is what you have.', { locked: 'fight' });
  let b; try { b = await request.json(); } catch { return fail(400, 'Send JSON.'); }
  const want = b && b.slots;
  if (!want || typeof want !== 'object') return fail(400, 'Send the slots.');
  const rules = await rulesFor(env), data = withServerFacts(row, JSON.parse(row.data || '{}'));
  const lo = await loadoutFor(env, row, data, rules.gear), slots = {}, seen = new Set();
  for (const s of SLOTS) {
    const n = want[s.id] == null || want[s.id] === '' ? null : String(want[s.id]);
    slots[s.id] = n;
    if (!n) continue;
    const it = lo.by[n];
    if (!it) return fail(400, 'You don’t own ' + n.slice(0, 60) + '.');
    if (lo.taken[n]) return fail(409, it.name + ' was taken. Staff say when you have it back.');
    if (seen.has(n)) return fail(400, it.name + ' can only be in one place.');
    if (!fits(it.carry, s.id)) return fail(400, it.name + ' doesn’t go there.');
    seen.add(n);
  }
  if (lo.things) {
    if (!await arrange(env, row, slots, Date.now())) return fail(409, RACE);
    return json(await view(env, await loadChar(env, row.id), u));
  }
  const next = { ...stored(row), slots, taken: lo.taken };
  await env.DB.prepare('UPDATE characters SET loadout = ? WHERE id = ?').bind(JSON.stringify(next), row.id).run();
  return json(await view(env, { ...row, loadout: JSON.stringify(next) }, u));
}

// Staff: an item is lost or taken ({"take": "Bolas", "note": "..."}), or the hero has it again ({"give": "Bolas"}).
export async function onRequestPost({ request, env, params }) {
  const o = await open(request, env, params, true); if (o.error) return o.error;
  const { row, u } = o;
  if (!u.me.staff) return fail(403, 'Only staff can do this.');
  if (isEnded(row)) return fail(409, 'This character’s story is over.');
  let b; try { b = await request.json(); } catch { return fail(400, 'Send JSON.'); }
  const rules = await rulesFor(env), data = withServerFacts(row, JSON.parse(row.data || '{}'));
  const lo = await loadoutFor(env, row, data, rules.gear), was = stored(row);
  const n = String((b && (b.take || b.give)) || ''), it = lo.by[n];
  if (!it) return fail(404, 'They don’t own that.');
  // Keep the hero's own arrangement; if they never made one, keep what was put on for them.
  const slots = { ...lo.slots }, taken = { ...lo.taken }, change = !!b.take !== !!taken[n];
  if (b.take) {
    taken[n] = { at: Date.now(), by: u.s.sid, note: String(b.note || '').trim().slice(0, 120) };
    SLOTS.forEach(s => { if (slots[s.id] === n) slots[s.id] = null; });
  } else delete taken[n];
  const next = { ...was, slots, taken };
  if (lo.things) { if (change && !await mark(env, row, n, b.take ? taken[n] : null, Date.now())) return fail(409, RACE); }
  else await env.DB.prepare('UPDATE characters SET loadout = ? WHERE id = ?').bind(JSON.stringify(next), row.id).run();
  if (change) await staffDid(env, u.s.sid, b.take ? 'marked ' + (row.name || 'Unnamed') + '’s ' + it.name + ' as taken' : 'gave ' + (row.name || 'Unnamed') + ' back their ' + it.name, { why: b.take ? b.note : '', about: row.steamid, item: 'sheet:' + row.id });
  return json(await view(env, lo.things ? await loadChar(env, row.id) : { ...row, loadout: JSON.stringify(next) }, u));
}
