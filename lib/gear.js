// Gear: the builder's list plus whatever staff have added, and where each hero carries theirs.
// The rulebook leaves "how much can you carry" to the GM. Here it is two hands, one thing worn,
// three on the belt and one on the back. Anything else a hero owns is stowed: theirs, but not with them.
import { RULES } from './server.js';

export const SLOTS = [
  { id: 'back', kind: 'back', label: 'Back' },
  { id: 'worn', kind: 'worn', label: 'Worn' },
  { id: 'rh', kind: 'hand', label: 'Right hand' },
  { id: 'lh', kind: 'hand', label: 'Left hand' },
  { id: 'belt1', kind: 'belt', label: 'Belt' },
  { id: 'belt2', kind: 'belt', label: 'Belt' },
  { id: 'belt3', kind: 'belt', label: 'Belt' }
];
export const CARRY = ['hand', 'belt', 'back', 'worn'];
export const GROUPS = [...new Set(RULES.gear.map(g => g.g))];
const SLOT_KIND = Object.fromEntries(SLOTS.map(s => [s.id, s.kind]));

// Where the builder's own items ride. Small things go on the belt, long ones on the back.
const STOCK_CARRY = {
  'Brass knuckles': 'belt', 'Knife': 'belt', 'Pepper spray': 'belt', 'Stun gun': 'belt', 'Whip': 'belt', 'Spear': 'back',
  'Throwing stars': 'belt', 'Bolas': 'belt', 'Holdout pistol': 'belt', 'Pistol': 'belt', 'Heavy pistol': 'belt', 'Taser': 'belt',
  'Shotgun': 'back', 'Hunting rifle': 'back', 'Submachine gun': 'back', 'Assault rifle': 'back'
};
const GROUP_CARRY = { 'Close weapons': 'hand', 'Bows & thrown weapons': 'back', 'Guns': 'belt', 'Armor': 'worn', 'Shields': 'hand', 'Tools': 'belt' };
// Names a sheet may still hold from before two items were renamed (the calculator knows them too).
const RENAMED = { 'Chain': 'Chain armor', 'Small': 'Small shield', 'Medium': 'Medium shield', 'Large': 'Large shield' };

// A belt item is small enough to hold as well; everything else has one place.
export const fits = (carry, slot) => SLOT_KIND[slot] === carry || (carry === 'belt' && SLOT_KIND[slot] === 'hand');

/* ---------- what an item does ---------- */

// Staff-made items say what they do in `fx`. The builder's own are read from their description,
// the same way the sheet calculator reads them.
export function effectOf(it) {
  if (it.fx) return it.fx;
  const d = it.d || ''; let m;
  if (it.g === 'Armor' && (m = d.match(/^\+(\d+) Toughness( against bullets only)?/))) return { t: 'armor', r: +m[1], bullets: !!m[2] };
  if (it.g === 'Shields' && (m = d.match(/^\+(\d+) Dodge and Parry/))) return { t: 'shield', r: +m[1] };
  if ((m = d.match(/^(Damage|Affliction|Dazzle|Snare) (\d+)/))) {
    return { t: 'attack', eff: m[1], r: +m[2], ranged: it.g !== 'Close weapons' || / at range/.test(d), crit: /crits on 19/.test(d), multi: /several targets/.test(d) };
  }
  if (it.n === 'Medical kit') return { t: 'tools' };
  return { t: 'other' };
}

const int = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v)) || lo));
// What staff may make, tidied. Only effects the book prices plainly: Damage and Affliction at 1 point a
// rank (2 at range), a better crit for 1, armor at 1 a point of Toughness, a shield at 2 a point.
export function cleanFx(b) {
  const t = ['attack', 'armor', 'shield'].includes(b && b.t) ? b.t : 'other';
  if (t === 'attack') return { t, eff: b.eff === 'Affliction' ? 'Affliction' : 'Damage', r: int(b.r, 1, 8), ranged: !!b.ranged, crit: !!b.crit };
  if (t === 'armor') return { t, r: int(b.r, 1, 6) };
  if (t === 'shield') return { t, r: int(b.r, 1, 3) };
  return { t };
}
// The bill, line by line, so staff can see where the number comes from.
export function priceOf(fx) {
  if (fx.t === 'attack') {
    const lines = [{ what: fx.eff + ' ' + fx.r + (fx.ranged ? ' at range' : ''), ep: fx.r * (fx.ranged ? 2 : 1) }];
    if (fx.crit) lines.push({ what: 'Crits on 19–20', ep: 1 });
    return lines;
  }
  if (fx.t === 'armor') return [{ what: '+' + fx.r + ' Toughness', ep: fx.r }];
  if (fx.t === 'shield') return [{ what: '+' + fx.r + ' Dodge and Parry', ep: fx.r * 2 }];
  return [{ what: 'A useful item', ep: 1 }];
}
export const totalOf = fx => priceOf(fx).reduce((s, l) => s + l.ep, 0);
export function fxText(fx) {
  if (fx.t === 'attack') return fx.eff + ' ' + fx.r + (fx.ranged ? ' at range' : '') + (fx.crit ? ', crits on 19–20' : '');
  if (fx.t === 'armor') return '+' + fx.r + ' Toughness';
  if (fx.t === 'shield') return '+' + fx.r + ' Dodge and Parry';
  return '';
}

/* ---------- the list ---------- */

// The builder's items, then staff's. A stock item staff switched off stays on the list (heroes who own
// one keep it) but the builder stops offering it.
export function mergeGear(rows) {
  const off = new Set((rows || []).filter(r => r.stock && !r.offered).map(r => r.name));
  const out = RULES.gear.map(g => ({ ...g, carry: STOCK_CARRY[g.n] || GROUP_CARRY[g.g] || 'belt', stock: true, offered: !off.has(g.n) }));
  (rows || []).filter(r => !r.stock).forEach(r => {
    let fx; try { fx = cleanFx(JSON.parse(r.fx || '{}')); } catch { fx = { t: 'other' }; }
    const say = fxText(fx), note = String(r.descr || '');
    out.push({ id: r.id, n: r.name, g: GROUPS.includes(r.grp) ? r.grp : 'Tools', d: [say, note].filter(Boolean).join('. ') || 'A useful item.',
      note, ep: r.ep, carry: CARRY.includes(r.carry) ? r.carry : 'belt', fx, stock: false, offered: !!r.offered, by: r.created_by || null, at: r.created_at || null });
  });
  return out;
}
export async function gearList(env) {
  const { results } = await env.DB.prepare('SELECT * FROM gear_items').all();
  return mergeGear(results || []);
}
// The rules the sheet calculator should use: the season's, with the gear list as it stands today.
export async function rulesFor(env) { return { ...RULES, gear: await gearList(env) }; }

/* ---------- a hero's loadout ---------- */

// What a hero owns that can be carried, once each, in sheet order.
export function ownedGear(data, gear) {
  const ix = {}; gear.forEach(g => { ix[g.n] = g; });
  const seen = new Set(), out = [];
  ((data && data.gear) || []).forEach(g => {
    const it = ix[g.n] || ix[RENAMED[g.n]];
    if (!it || seen.has(it.n)) return;
    seen.add(it.n);
    out.push({ n: it.n, name: String(g.note || '').trim() || it.n, d: it.d, g: it.g, ep: it.ep, carry: it.carry, item: it });
  });
  return out;
}
// Where everything is. A hero who has never arranged their gear gets it put on for them, in sheet order.
// `row.loadout` holds {slots, taken}; anything in it that no longer makes sense is dropped quietly.
export function loadoutOf(row, data, gear) {
  let saved = null; try { saved = row.loadout ? JSON.parse(row.loadout) : null; } catch { saved = null; }
  const owned = ownedGear(data, gear), by = {}; owned.forEach(o => { by[o.n] = o; });
  const taken = {};
  Object.keys((saved && saved.taken) || {}).forEach(n => { if (by[n]) taken[n] = saved.taken[n]; });
  const slots = {}, placed = new Set();
  SLOTS.forEach(s => { slots[s.id] = null; });
  const put = (id, n) => { slots[id] = n; placed.add(n); };
  if (saved && saved.slots) {
    SLOTS.forEach(s => { const n = saved.slots[s.id]; if (n && by[n] && !taken[n] && !placed.has(n) && fits(by[n].carry, s.id)) put(s.id, n); });
  } else {
    const free = owned.filter(o => !taken[o.n]);
    free.forEach(o => { const s = SLOTS.find(x => x.kind === o.carry && !slots[x.id]); if (s) put(s.id, o.n); });
    free.forEach(o => { if (placed.has(o.n)) return; const s = SLOTS.find(x => !slots[x.id] && fits(o.carry, x.id)); if (s) put(s.id, o.n); });
  }
  return { owned, by, slots, carried: placed, stowed: owned.filter(o => !placed.has(o.n)), taken, arranged: !!(saved && saved.slots) };
}
// The sheet with only the gear in `names` on it: what the calculator should see for a fight.
export function wearing(data, gear, names) {
  const ix = {}; gear.forEach(g => { ix[g.n] = g; });
  return { ...data, gear: ((data && data.gear) || []).filter(g => { const it = ix[g.n] || ix[RENAMED[g.n]]; return it && names.has(it.n); }) };
}
// What the carried gear adds in a fight, for the page to spell out. Only the best armor and the best shield count.
export function gives(lo) {
  const out = { tough: null, bullets: null, shield: null, attacks: [], tools: null };
  const best = (k, r, from) => { if (!out[k] || r > out[k].r) out[k] = { r, from }; };
  lo.owned.filter(o => lo.carried.has(o.n)).forEach(o => {
    const fx = effectOf(o.item);
    if (fx.t === 'armor') best(fx.bullets ? 'bullets' : 'tough', fx.r, o.name);
    else if (fx.t === 'shield') best('shield', fx.r, o.name);
    else if (fx.t === 'attack') out.attacks.push({ name: o.name, eff: fx.eff, r: fx.r, ranged: !!fx.ranged, crit: !!fx.crit, multi: !!fx.multi });
    else if (fx.t === 'tools') out.tools = o.name;
  });
  return out;
}
