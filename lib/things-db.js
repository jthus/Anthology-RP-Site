// Things people have on them, the database part: pockets, bags, the stash, and trades between two characters.
//   things      one row for every single thing, never deleted. char_id: whose it is now. first_char: who had it first. origin: the gear's
//               name if it came from first_char's sheet. spot: a carry place (lib/gear.js SLOTS), "bag" (the bag that's worn), "pocket"
//               (with box, x, y, turn), "stash" or "taken" (staff took it). gone_at, gone_how: it's used up, thrown away or off the sheet
//   thing_log   every time one was made, moved to somebody else or went away     trades   every trade that went through
// characters.things_rev is 0 until the game asks for somebody's things the first time. Until then their gear is only on their sheet and
// in characters.loadout, as before. From then on the rows say who has what, and the sheet only says what the points were spent on.
// It goes up with every change, and a change only counts if nothing else changed in between.
import { newId, withServerFacts, SHEET } from './server.js';
import { SLOTS, fits, ownedGear, loadoutOf, wearing, effectOf, rulesFor } from './gear.js';
import { POCKETS, BAGS, STASH_ANYWHERE, defOf, areaOf, spanOf, fitsAt, findRoom, boxesFor, signOf, tasteOf } from './things.js';
import { activeFightOf, heroRow } from './battle-db.js';
import { dollars } from './jobs.js';

const sql = (env, text, ...args) => env.DB.prepare(text).bind(...args);
const no = (error, why, status = 409, more = {}) => ({ error, why, status, ...more });
const parse = t => { try { return JSON.parse(t) || {}; } catch { return {}; } };
const CARRIED = new Set(SLOTS.map(s => s.id));
const IN_FIGHT = 'You’re in a fight. What you walked in with is what you have.';
const RACE = 'Something changed at the same moment. Try again.';
// How a thing is called in a sentence. A name its owner gave it goes in quotes.
const the = t => t.own ? '“' + t.name + '”' : 'the ' + t.def.name.toLowerCase();

/* ---------- reading ---------- */
const rowsSql = (env, id) => sql(env, 'SELECT * FROM things WHERE (char_id = ?1 AND gone_at IS NULL) OR (first_char = ?1 AND origin IS NOT NULL)', id);
export const rowsOf = async (env, id) => (await rowsSql(env, id).all()).results;
// The heroes many players have, and all their things, as two statements for a batch: what playerActor takes as row and things.
export const heroesSql = (env, sids) => {
  const marks = sids.map(() => '?').join(',');
  return [sql(env, `SELECT * FROM characters WHERE steamid IN (${marks}) AND status = 'approved' ORDER BY reviewed_at DESC`, ...sids),
    sql(env, `WITH c AS (SELECT id FROM characters WHERE steamid IN (${marks}) AND status = 'approved' AND things_rev > 0)
      SELECT * FROM things WHERE char_id IN (SELECT id FROM c) AND gone_at IS NULL UNION SELECT * FROM things WHERE first_char IN (SELECT id FROM c) AND origin IS NOT NULL`, ...sids)];
};
// The rows beside the sheet as it is today. held: what they have. make: gear on the sheet that has no row yet. drop: gear that isn't on
// the sheet anymore. back: gear that was off the sheet once and is on it again.
function read(row, data, gear, rows) {
  const want = new Map(ownedGear(data, gear).map(o => [o.n, o])), first = new Map(rows.filter(r => r.first_char === row.id && r.origin).map(r => [r.origin, r]));
  const make = [...want.values()].filter(o => !first.has(o.n)), here = r => r.char_id === row.id;
  const drop = [...first.values()].filter(r => here(r) && !r.gone_at && !want.has(r.origin));
  const back = [...first.values()].filter(r => here(r) && r.gone_how === 'sheet' && want.has(r.origin));
  const held = rows.filter(r => here(r) && !r.gone_at && !drop.includes(r)).concat(back.map(r => ({ ...r, spot: 'stash' })), make.map(o => ({ id: '', char_id: row.id, first_char: row.id, kind: 'gear', item: o.n, origin: o.n, spot: 'stash' })));
  return { make, drop, back, held: held.map(r => {
    const data = parse(r.data), def = defOf(r.kind, r.item, gear, data), sheet = r.first_char === row.id && r.origin ? want.get(r.origin) : null, own = r.kind === 'gear' && !!(sheet ? sheet.name !== sheet.n : r.name);
    return def && { ...r, def, data, sheet: !!sheet, own, name: (sheet ? sheet.name : r.name) || def.name };
  }).filter(Boolean) };
}
// The same shape as loadoutOf in lib/gear.js, so fights, the card and the loadout page read both the same way. Gear from their own
// sheet has its name as the key, as before. Gear they got from somebody has its id, so two of the same can't be mixed up.
function loadoutFrom(row, held) {
  const list = held.filter(t => t.kind === 'gear').sort((a, b) => b.sheet - a.sheet);
  const owned = list.map(t => ({ n: t.sheet ? t.origin : t.id, id: t.id, name: t.name, d: t.def.text, g: t.def.gear.g, ep: t.def.gear.ep, carry: t.def.carry, item: t.def.gear, sheet: t.sheet, where: t.spot }));
  const by = {}, slots = {}, taken = {}, carried = new Set(); owned.forEach(o => { by[o.n] = o; });
  SLOTS.forEach(s => { const o = owned.find(x => x.where === s.id && fits(x.carry, s.id)); slots[s.id] = o ? o.n : null; if (o) carried.add(o.n); });
  list.forEach((t, i) => { if (t.spot === 'taken') taken[owned[i].n] = t.data.taken || {}; });
  return { owned, by, slots, carried, stowed: owned.filter(o => !carried.has(o.n)), taken, arranged: true, things: true };
}
// rows: their things, if the caller has read them already. They may have other people's among them.
export async function loadoutFor(env, row, data, gear, rows) {
  if (!row.things_rev) return loadoutOf(row, data, gear);
  return loadoutFrom(row, read(row, data, gear, rows || await rowsOf(env, row.id)).held);
}
// The sheet with only the gear in `keys` on it, and the rules to work it out with. Gear from somebody else is added to it. Armor or a
// shield that would put them over their level's limits only counts as far as there's room.
export function dressed(sheet, rules, lo, keys) {
  if (!lo.things) return { data: wearing(sheet, rules.gear, keys), rules };
  const on = lo.owned.filter(o => keys.has(o.n)), own = new Set(on.filter(o => o.sheet).map(o => o.item.n)), had = new Set(own);
  let data = wearing(sheet, rules.gear, own), use = rules;
  for (const o of on.filter(x => !x.sheet)) {
    if (had.has(o.item.n)) continue;     // two of the same are worth as much as one
    had.add(o.item.n); data = { ...data, gear: [...data.gear, { n: o.item.n, note: o.name === o.item.n ? '' : o.name }] };
    const fx = effectOf(o.item); if (fx.t !== 'armor' && fx.t !== 'shield') continue;
    const over = r => SHEET.compute(data, r).issues.some(i => i.key === 'cap:dodge' || i.key === 'cap:parry');
    const base = use, at = k => ({ ...base, gear: base.gear.map(g => g.n !== o.item.n ? g : { ...g, fx: undefined, g: fx.t === 'armor' ? 'Armor' : 'Shields', d: '+' + k + (fx.t === 'armor' ? ' Toughness' + (fx.bullets ? ' against bullets only' : '') : ' Dodge and Parry') }) });
    for (let k = fx.r - 1; k >= 0 && over(use); k--) use = at(k);
  }
  return { data, rules: use };
}
// A weapon from somebody else hits no better than their level allows. What's on the sheet was checked when it was approved.
export function limited(c, lo) {
  if (!lo.things) return c;
  const own = new Set(lo.owned.filter(o => o.sheet).map(o => o.item.n));
  c.attacks.forEach(a => { if (a.from === 'gear' && !own.has(a.item) && !a.noRoll) a.bonus = Math.min(a.bonus, 2 * c.pl - a.effRank); });
  return c;
}

/* ---------- writing ---------- */
// Counts only if nothing changed since it was read: otherwise the whole batch is undone, because things_rev can't be empty.
const guard = (env, row) => sql(env, 'UPDATE characters SET things_rev = CASE WHEN things_rev = ? THEN things_rev + 1 END WHERE id = ?', row.things_rev || 0, row.id);
const logged = (env, id, now, did, from, to, ref) => sql(env, 'INSERT INTO thing_log (thing, at, did, from_char, to_char, ref) VALUES (?, ?, ?, ?, ?, ?)', id, now, did, from, to, ref || null);
async function commit(env, list) {
  try { await env.DB.batch(list); return true; } catch (e) { if (/constraint/i.test(String(e))) return false; throw e; }
}
const put = (env, id, to) => sql(env, 'UPDATE things SET spot = ?, box = ?, x = ?, y = ?, turn = ? WHERE id = ?', to.spot, to.box || null, to.x ?? null, to.y ?? null, to.turn || 0, id);
export const makeSql = (env, char, t, now, why) => { const id = t.id || newId(); return [
  sql(env, 'INSERT INTO things (id, char_id, kind, item, name, data, spot, box, x, y, turn, first_char, origin, made_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', id, char, t.kind, t.item, t.name || null, t.data ? JSON.stringify(t.data) : null, t.spot, t.box || null, t.x ?? null, t.y ?? null, t.turn || 0, char, t.origin || null, now),
  logged(env, id, now, why, null, char)]; };
// Everything somebody has, with a row for each piece of gear on their sheet. The first time, what they carry stays where it is.
async function fetched(env, row, now, had) {
  const rules = had || await rulesFor(env), data = withServerFacts(row, JSON.parse(row.data || '{}'));
  for (let i = 0; i < 4; i++) {
    const [rows, sum] = (await env.DB.batch([rowsSql(env, row.id), sql(env, 'SELECT COALESCE(SUM(amount), 0) AS n FROM money WHERE char_id = ?', row.id)])).map(x => x.results), r = read(row, data, rules.gear, rows);
    if (row.things_rev && !r.make.length && !r.drop.length && !r.back.length) return { row, data, rules, held: r.held, cash: sum[0].n };
    const lo = row.things_rev ? null : loadoutOf(row, data, rules.gear), at = n => lo ? (lo.taken[n] ? 'taken' : Object.keys(lo.slots).find(s => lo.slots[s] === n) || 'stash') : 'stash';
    await commit(env, [guard(env, row),
      ...r.make.flatMap(o => makeSql(env, row.id, { kind: 'gear', item: o.n, origin: o.n, spot: at(o.n), data: at(o.n) === 'taken' ? { taken: lo.taken[o.n] } : null }, now, 'sheet')),
      ...r.drop.flatMap(t => [sql(env, "UPDATE things SET gone_at = ?, gone_how = 'sheet' WHERE id = ?", now, t.id), logged(env, t.id, now, 'off the sheet', row.id, null)]),
      ...r.back.flatMap(t => [sql(env, "UPDATE things SET gone_at = NULL, gone_how = NULL, spot = 'stash' WHERE id = ?", t.id), logged(env, t.id, now, 'sheet', null, row.id)])]);
    row = await sql(env, 'SELECT * FROM characters WHERE id = ?', row.id).first();
  }
  throw new Error('things of ' + row.id + ' kept changing');
}
async function open(env, sid, now, rules) {
  const row = await heroRow(env, sid); if (!row) return null;
  const o = await fetched(env, row, now, rules);
  o.fight = !!await activeFightOf(env, sid);
  return o;
}

/* ---------- what the game sees ---------- */
const bagOf = held => held.find(t => t.spot === 'bag') || null;
const boxesOf = held => { const b = bagOf(held); return { pockets: POCKETS, ...(b && BAGS[b.item] ? { bag: BAGS[b.item] } : {}) }; };
const inPockets = held => held.filter(t => t.spot === 'pocket');
function show(t, held) {
  const [w, h] = [t.def.w, t.def.h], places = SLOTS.filter(s => fits(t.def.carry, s.id)).map(s => s.id), can = [];
  if (CARRIED.has(t.spot)) can.push('stow', 'throw', 'trade');
  else if (t.spot === 'bag') can.push('bag_off', 'throw', 'trade');
  else if (t.spot === 'pocket' || t.spot === 'stash') {
    if (places.length) can.push('carry');
    if (t.kind === 'bag' && !bagOf(held)) can.push('bag_on');
    if (t.kind === 'drink' || t.kind === 'food') can.push('use');
    can.push('move'); if (t.spot === 'pocket') can.push('throw', 'trade');
  }
  return { id: t.id, item: t.item, name: t.name, text: t.data.dead ? 'It doesn’t work anymore.' : t.def.text, pic: t.def.pic, kind: t.kind, spot: t.spot, w, h, ...(t.spot === 'pocket' ? { box: t.box, x: t.x, y: t.y, turn: t.turn } : {}), sign: signOf(t.item, t.data.q), ...(t.data.num ? { num: t.data.num, dead: t.data.dead ? 1 : 0 } : {}), can, fits: places };
}
export function view(o) {
  const b = bagOf(o.held), at = f => o.held.filter(f).map(t => show(t, o.held));
  return {
    pockets: { ...POCKETS, things: at(t => t.spot === 'pocket' && t.box === 'pockets') },
    bag: b && BAGS[b.item] ? { ...BAGS[b.item], ...show(b, o.held), w: BAGS[b.item].w, h: BAGS[b.item].h, things: at(t => t.spot === 'pocket' && t.box === 'bag') } : null,
    carried: SLOTS.flatMap(s => at(t => t.spot === s.id)), stash: { open: STASH_ANYWHERE, things: STASH_ANYWHERE ? at(t => t.spot === 'stash') : [] },
    cash: o.cash, shown: dollars(o.cash), locked: o.fight ? 'fight' : ''
  };
}
export async function thingsOf(env, sid, now) { const o = await open(env, sid, now); return o ? view(o) : no('They have no character.', 'nobody', 404); }

/* ---------- one thing ---------- */
const room = (held, list) => findRoom(boxesOf(held), inPockets(held).map(areaOf), list.map(t => ({ id: t.id, w: t.def.w, h: t.def.h, kind: t.kind })));
const noRoom = (list, held) => 'You don’t have room for ' + (list.length === 1 ? the(list[0]) : 'all of it') + (list.some(t => t.kind === 'bag') && bagOf(held) ? '. A bag only goes in your pockets.' : '. Make some space first.');
const pocketed = at => ({ spot: 'pocket', ...at });
const reachable = t => t.spot !== 'taken' && (t.spot !== 'stash' || STASH_ANYWHERE);
// Each of these gives back what to write: moves [[thing, where to], ...] and gone (how it went away), or a refusal.
const DO = {
  stow(o, t) {
    if (t.spot === 'pocket') return { moves: [] };
    if (t.spot === 'bag') return DO.bag_off(o, t);
    const at = room(o.held, [t]); return at ? { moves: [[t, pocketed(at[t.id])]] } : no(noRoom([t], o.held), 'full');
  },
  carry(o, t, b) {
    const places = SLOTS.filter(s => fits(t.def.carry, s.id)).map(s => s.id), full = s => o.held.find(x => x.spot === s && x !== t);
    const to = b.to ? String(b.to) : places.find(s => !full(s)) || places[0];
    if (!places.includes(to)) return no(places.length ? 'It doesn’t go there.' : 'You can’t carry that anywhere but in your pockets.', 'place');
    if (t.spot === to) return { moves: [] };
    // Whatever is there makes way: to where this one came from if it goes there, and into the pockets otherwise.
    const was = full(to); if (!was) return { moves: [[t, { spot: to }]] };
    if (CARRIED.has(t.spot) && fits(was.def.carry, t.spot)) return { moves: [[t, { spot: to }], [was, { spot: t.spot }]] };
    const at = room(o.held.filter(x => x !== t), [was]);
    return at ? { moves: [[t, { spot: to }], [was, pocketed(at[was.id])]] } : no('You don’t have room to put ' + the(was) + ' away.', 'full');
  },
  move(o, t, b) {
    if (t.spot === 'bag') return DO.bag_off(o, t);
    const turn = Number(b.turn) ? 1 : 0, box = String(b.box || 'pockets'), [w, h] = spanOf({ def: t.def, turn }), x = Number(b.x), y = Number(b.y);
    if (!Number.isInteger(x) || !Number.isInteger(y)) return no('Send box, x, y and turn.', 'place', 400);
    if (box === 'bag' && !boxesFor(t.kind).includes(box)) return no('A bag doesn’t go into another bag.', 'place');
    if (!fitsAt(boxesOf(o.held), inPockets(o.held).filter(k => k !== t).map(areaOf), { box, x, y, w, h })) return no('It doesn’t fit there.', 'place');
    return { moves: [[t, pocketed({ box, x, y, turn })]] };
  },
  bag_on(o, t) {
    if (t.kind !== 'bag') return no('That isn’t a bag.', 'place');
    if (t.spot === 'bag') return { moves: [] };
    return bagOf(o.held) ? no('You already have a bag on. Take it off first.', 'bag') : { moves: [[t, { spot: 'bag' }]] };
  },
  bag_off(o, t) {
    const b = bagOf(o.held); if (!b || (t && t !== b)) return no('You don’t have a bag on.', 'bag');
    if (inPockets(o.held).some(x => x.box === 'bag')) return no('Empty ' + the(b) + ' first.', 'bag');
    const at = room(o.held.filter(x => x !== b), [b]); return at ? { moves: [[b, pocketed(at[b.id])]] } : no(noRoom([b], o.held.filter(x => x !== b)), 'full');
  },
  use(o, t) {
    if (t.kind !== 'drink' && t.kind !== 'food') return no('You can’t eat or drink that.', 'place');
    return { gone: t, how: 'used', says: tasteOf(t.item, t.name, t.data.q) };
  },
  throw(o, t) {
    if (t.spot === 'bag' && inPockets(o.held).some(x => x.box === 'bag')) return no('Empty ' + the(t) + ' first.', 'bag');
    return { gone: t, how: 'thrown' };
  }
};
export const ACTS = Object.keys(DO);
export async function act(env, sid, b, now) {
  const rules = await rulesFor(env);
  for (let i = 0; i < 4; i++) {
    const o = await open(env, sid, now, rules); if (!o) return no('They have no character.', 'nobody', 404);
    if (o.fight) return no(IN_FIGHT, 'fight');
    const t = b.do === 'bag_off' && !b.thing ? null : o.held.find(x => x.id === String(b.thing || ''));
    if (t === undefined || (t && !reachable(t))) return no('You don’t have that anymore.', 'gone');
    const r = DO[b.do](o, t, b); if (r.error) return r;
    if (!r.gone && !r.moves.length) return view(o);
    const done = await commit(env, [guard(env, o.row), ...(r.gone ? [sql(env, 'UPDATE things SET gone_at = ?, gone_how = ? WHERE id = ?', now, r.how, t.id), logged(env, t.id, now, r.how, o.row.id, null)] : r.moves.map(([x, to]) => put(env, x.id, to)))]);
    if (done) return { ...view(await open(env, sid, now, rules)), ...(r.says ? { says: r.says } : {}) };
  }
  return no(RACE, 'busy');
}

// Puts something new into somebody's pockets or bag: {id}, or {why} it didn't happen ("full", "fight", "nobody" or "no").
// also(row) is asked right before: null calls it off, and a function gets the new thing's id and gives back what to write along with it.
export async function give(env, sid, t, now, why, also) {
  const rules = await rulesFor(env);
  for (let i = 0; i < 4; i++) {
    const o = await open(env, sid, now, rules); if (!o) return { why: 'nobody' };
    const more = await also(o.row); if (!more) return { why: 'no' };
    if (o.fight) return { why: 'fight' };
    const id = newId(), at = room(o.held, [{ id, kind: t.kind, def: defOf(t.kind, t.item, rules.gear, t.data) }]); if (!at) return { why: 'full' };
    if (await commit(env, [guard(env, o.row), ...makeSql(env, o.row.id, { ...t, id, ...pocketed(at[id]) }, now, why), ...more(id)])) return { id };
  }
  return { why: 'busy' };
}

/* ---------- the loadout page and the calls today's game uses ---------- */
// slots: {place: key or null}, already checked. Whatever leaves its place and has no other goes to the stash, as it always did there.
export async function arrange(env, row, slots, now) {
  const o = await fetched(env, row, now), lo = loadoutFrom(o.row, o.held), moves = [];
  for (const s of SLOTS) { const x = lo.by[slots[s.id]]; if (x && x.where !== s.id) moves.push(put(env, x.id, { spot: s.id })); }
  // The page only knows about gear. Something else that's in the way, like a radio on the belt, goes into their pockets.
  let held = o.held; for (const k of held.filter(t => t.kind !== 'gear' && CARRIED.has(t.spot) && lo.by[slots[t.spot]])) {
    const at = room(held.filter(t => t !== k), [k]), to = at ? pocketed(at[k.id]) : { spot: 'stash' };
    moves.push(put(env, k.id, to)); held = held.map(t => t === k ? { ...t, ...to } : t);
  }
  const kept = new Set(Object.values(slots).filter(Boolean));
  lo.owned.filter(x => CARRIED.has(x.where) && !kept.has(x.n)).forEach(x => moves.push(put(env, x.id, { spot: 'stash' })));
  return !moves.length || commit(env, [guard(env, o.row), ...moves]);
}
// Staff took something, or gave it back. note null: it's given back.
export async function mark(env, row, key, taken, now) {
  const o = await fetched(env, row, now), t = o.held.find(x => x.kind === 'gear' && (x.sheet ? x.origin : x.id) === key); if (!t) return false;
  const data = { ...t.data }; delete data.taken; if (taken) data.taken = taken;
  return commit(env, [guard(env, o.row), sql(env, 'UPDATE things SET spot = ?, box = NULL, x = NULL, y = NULL, turn = 0, data = ? WHERE id = ?', taken ? 'taken' : 'stash', JSON.stringify(data), t.id), logged(env, t.id, now, taken ? 'taken' : 'given back', row.id, row.id)]);
}
// Gear that was given or thrown away stays on the sheet: taking it off would give the points back for something that's still around.
export async function missing(env, row, data) {
  if (!row.things_rev) return '';
  const rules = await rulesFor(env), have = new Set(ownedGear(data, rules.gear).map(o => o.n));
  const was = new Set(ownedGear(withServerFacts(row, JSON.parse(row.data || '{}')), rules.gear).map(o => o.n));
  const r = (await rowsOf(env, row.id)).find(x => x.first_char === row.id && x.origin && was.has(x.origin) && !have.has(x.origin) && (x.char_id !== row.id || (x.gone_at && x.gone_how !== 'sheet')));
  return r ? 'You don’t have the ' + r.item.toLowerCase() + ' anymore, but its points are spent. It has to stay on the sheet.' : '';
}

/* ---------- a trade ---------- */
const MOST = 14, TRADE_ID = /^[A-Za-z0-9_-]{8,64}$/, STEAM = /^\d{17}$/;
const side = s => s && typeof s === 'object' ? { sid: String(s.steamid || ''), ids: Array.isArray(s.things) ? s.things.map(String) : [], money: s.money == null ? 0 : Number(s.money) } : null;
// What stands in the way, or where everything goes: {a: [[thing, place], ...], b: ...} with what each of them gets.
function settle(A, B) {
  const stop = (s, why, error, other) => no(error, why, 409, { who: s.key, other }), both = [A, B];
  for (const s of both) if (s.o.fight) return stop(s, 'fight', 'You’re in a fight, so you can’t trade.', 'They’re in a fight, so they can’t trade.');
  for (const s of both) {
    s.gives = s.ids.map(id => s.o.held.find(t => t.id === id));
    if (s.gives.some(t => !t)) return stop(s, 'gone', 'You don’t have everything in the trade anymore.', 'They don’t have everything in the trade anymore.');
    const far = s.gives.find(t => t.spot === 'stash' || t.spot === 'taken');
    if (far) return stop(s, 'not_here', 'You don’t have ' + the(far) + ' with you.', 'They don’t have ' + the(far) + ' with them.');
    const bag = s.gives.find(t => t.spot === 'bag');
    if (bag && inPockets(s.o.held).some(t => t.box === 'bag' && !s.gives.includes(t))) return stop(s, 'bag', 'There are still things in ' + the(bag) + '. Empty it first.', 'There are still things in ' + the(bag) + '.');
    if (s.money > s.o.cash) return stop(s, 'money', 'You only have ' + dollars(s.o.cash) + '.', 'They don’t have that much money.');
  }
  const out = {};
  for (const [s, from] of [[A, B], [B, A]]) {
    // What they give away in the same trade makes room.
    const keeps = s.o.held.filter(t => !s.gives.includes(t)), at = room(keeps, from.gives);
    if (!at) return stop(s, 'full', noRoom(from.gives, keeps), 'They don’t have room for ' + (from.gives.length === 1 ? the(from.gives[0]) : 'all of it') + '.');
    out[s.key] = from.gives.map(t => [t, at[t.id]]);
  }
  return out;
}
export async function trade(env, b, now) {
  const A = side(b.a), B = side(b.b), id = String(b.id || ''), bad = m => no(m, 'bad', 400);
  if (!A || !B || !STEAM.test(A.sid) || !STEAM.test(B.sid)) return bad('Send a and b, each with steamid, things and money.');
  if (A.sid === B.sid) return bad('Nobody can trade with themselves.');
  if (!b.check && !TRADE_ID.test(id)) return bad('id must be 8 to 64 letters, numbers, - or _.');
  for (const s of [A, B]) if (!Number.isInteger(s.money) || s.money < 0 || s.money > 1e6 || new Set(s.ids).size !== s.ids.length || s.ids.length > MOST) return bad('money is whole dollars, and things is a list of up to ' + MOST + ' different ids.');
  A.key = 'a'; B.key = 'b';
  const what = JSON.stringify([A, B].map(s => ({ steamid: s.sid, things: [...s.ids].sort(), money: s.money })));
  const rules = await rulesFor(env), both = async () => { A.o = await open(env, A.sid, now, rules); B.o = await open(env, B.sid, now, rules); return A.o && B.o; }, shown = () => ({ a: view(A.o), b: view(B.o) });
  for (let i = 0; i < 4; i++) {
    if (!await both()) return no('You don’t have a character.', 'nobody', 404, { who: A.o ? 'b' : 'a', other: 'They don’t have a character.' });
    // Sent again because the answer got lost: it already happened, and only once.
    const had = b.check ? null : await sql(env, 'SELECT what FROM trades WHERE id = ?', id).first();
    if (had) return had.what === what ? { again: true, ...shown() } : bad('That id belongs to another trade.');
    if (!b.check && !A.ids.length && !B.ids.length && !A.money && !B.money) return bad('There’s nothing in this trade.');
    const r = settle(A, B); if (r.error) return r;
    if (b.check) return { check: true, ...shown() };
    const list = [guard(env, A.o.row), guard(env, B.o.row),
      // ok can't be empty, so without enough money nothing in here happens.
      sql(env, `INSERT INTO trades (id, at, a_char, b_char, what, ok) SELECT ?1, ?2, ?3, ?4, ?5, CASE WHEN (SELECT COALESCE(SUM(amount), 0) FROM money WHERE char_id = ?3) >= ?6 AND (SELECT COALESCE(SUM(amount), 0) FROM money WHERE char_id = ?4) >= ?7 THEN 1 END`, id, now, A.o.row.id, B.o.row.id, what, A.money, B.money)];
    for (const [to, from] of [[A, B], [B, A]]) for (const [t, at] of r[to.key]) list.push(
      sql(env, "UPDATE things SET char_id = ?, name = ?, spot = 'pocket', box = ?, x = ?, y = ?, turn = ? WHERE id = ?", to.o.row.id, t.name === t.def.name ? null : t.name, at.box, at.x, at.y, at.turn, t.id),
      logged(env, t.id, now, 'traded', from.o.row.id, to.o.row.id, id));
    for (const [from, to] of [[A, B], [B, A]]) if (from.money) {
      const note = to.gives.length ? 'For ' + to.gives.map(t => t.name).join(', ').slice(0, 100) : '', line = (s, n) => sql(env, "INSERT INTO money (char_id, at, amount, kind, who, note, ref) VALUES (?, ?, ?, 'trade', 'Trade', ?, ?)", s.o.row.id, now, n, note, 'trade:' + id + ':' + from.key + (n < 0 ? ':out' : ':in'));
      list.push(line(from, -from.money), line(to, from.money));
    }
    if (await commit(env, list)) { await both(); return shown(); }
  }
  return no(RACE, 'busy', 409, { who: '', other: RACE });
}
