// The battler's link between the rules engine (lib/battle.js) and the database.
import './battle.js';
import { json, fail, sameText, SHEET, RULES, withServerFacts, charName, newId, die, STEAMID } from './server.js';
import { rulesFor, effectOf } from './gear.js';
import { loadoutFor, dressed, limited } from './things-db.js';
import { award, payable, seasonOf } from './grow-db.js';
import { lift } from './known.js';
import { newsFor } from './news-db.js';
import { fromFights } from './deeds-db.js';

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
export function context(pos, walls) {
  return { now: Date.now(), pos: pos || {}, walls: walls ? Object.fromEntries((typeof walls === 'string' ? JSON.parse(walls) : walls).map(p => [p, 1])) : null, d20: () => die(20), rand: () => (die(1000000) - 1) / 1000000 };
}
// The walls the game sees, from its list of pairs: [["<id>","<id>"], ...] as ["<id> <id>", ...], each pair once and in the order
// lib/battle.js looks them up in. null when the game doesn't say anything about walls, [] when there are none.
export function wallsOf(list) {
  if (!Array.isArray(list)) return null;
  const out = new Set();
  for (const p of list.slice(0, 4000)) {
    if (!Array.isArray(p) || p.length < 2) continue;
    const a = String(p[0]), b = String(p[1]);
    if (a !== b && SAFE_ID.test(a) && SAFE_ID.test(b)) out.add(a < b ? a + ' ' + b : b + ' ' + a);
  }
  return [...out];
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

/* ---------- The bestiary: NPC stat lines ---------- */
// What an NPC fights with when the game names one the bestiary doesn't have.
export const DEFAULT_LINES = {
  enemy: { name: 'Enemy', minion: true, init: 0, dodge: 2, parry: 2, fort: 2, will: 1, tough: 2, attacks: [{ name: 'Strike', bonus: 3, rank: 2, range: 'close' }] },
  bystander: { name: 'Bystander', minion: true, init: 0, dodge: 0, parry: 0, fort: 0, will: 0, tough: 0, attacks: [] }
};
// Ready-made entries. book: the rulebook's own numbers for ordinary people, animals and robots. The rest were made for
// this season, inside the limits of the level they carry. Staff can change one on the staff desk: the changed copy is
// saved in npc_types under the same id, and deleting that row puts the numbers here back.
const stockHit = (name, bonus, rank, range = 'close') => ({ name, bonus, rank, range });
const stockEntry = (id, name, pl, minion, [init, dodge, parry, fort, will, tough], attacks, more = {}) =>
  ({ id, name, kind: 'enemy', pl, book: more.book !== false, line: { minion, init, dodge, parry, fort, will, tough, impervious: more.imp || 0, ...(more.immune ? { immune: more.immune } : {}), attacks } });
const ours = (more = {}) => Object.assign({ book: false }, more), MACHINE = ['fort', 'will'];
export const STOCK = [
  // Grunts: down on the first Toughness roll they fail.
  stockEntry('criminal', 'Criminal', 2, true, [2, 3, 3, 2, 0, 1], [stockHit('Unarmed', 1, 1), stockHit('Knife', 1, 2), stockHit('Pistol', 1, 3, 'ranged')]),
  stockEntry('thug', 'Thug', 3, true, [1, 2, 2, 4, 0, 3], [stockHit('Unarmed', 2, 2), stockHit('Pistol', 1, 3, 'ranged')]),
  stockEntry('guard_dog', 'Guard dog', 3, true, [2, 4, 4, 4, 2, 2], [stockHit('Bite', 3, 2)]),
  stockEntry('police_officer', 'Police officer', 4, true, [1, 2, 4, 4, 2, 6], [stockHit('Unarmed', 3, 2), stockHit('Tonfa', 3, 3), stockHit('Pistol', 5, 3, 'ranged')]),
  stockEntry('swat_officer', 'SWAT officer', 5, true, [2, 4, 4, 6, 3, 6], [stockHit('Unarmed', 6, 2), stockHit('Tonfa', 6, 3), stockHit('Submachine gun', 6, 4, 'ranged')]),
  stockEntry('soldier', 'Soldier', 5, true, [1, 5, 5, 5, 1, 5], [stockHit('Unarmed', 5, 1), stockHit('Assault rifle', 5, 5, 'ranged')]),
  stockEntry('robot', 'Robot', 5, true, [-1, 0, 0, 0, 0, 10], [stockHit('Metal fists', 4, 5)], { imp: 6, immune: MACHINE }),
  stockEntry('armored_trooper', 'Armored trooper', 6, true, [2, 5, 5, 6, 4, 7], [stockHit('Rifle butt', 6, 3), stockHit('Heavy rifle', 6, 6, 'ranged')], ours()),
  stockEntry('mutant_brawler', 'Mutant brawler', 6, true, [2, 4, 5, 7, 3, 7], [stockHit('Heavy fists', 5, 7)], ours()),
  stockEntry('mutant_firestarter', 'Mutant firestarter', 6, true, [3, 6, 5, 5, 4, 6], [stockHit('Burning hands', 5, 5), stockHit('Firebolt', 6, 6, 'ranged')], ours()),
  stockEntry('power_armor_trooper', 'Power armor trooper', 7, true, [3, 5, 5, 7, 5, 9], [stockHit('Gauntlet', 6, 8), stockHit('Shoulder cannon', 6, 8, 'ranged')], ours({ imp: 4 })),
  // Villains: they take injuries like heroes, and fight on until they're knocked out.
  stockEntry('gang_leader', 'Gang leader', 2, false, [2, 3, 3, 2, 0, 1], [stockHit('Unarmed', 1, 1), stockHit('Knife', 1, 2), stockHit('Pistol', 1, 3, 'ranged')]),
  stockEntry('crime_lord', 'Crime lord', 4, false, [1, 3, 3, 3, 5, 5], [stockHit('Unarmed', 2, 0), stockHit('Heavy pistol', 4, 4, 'ranged')]),
  stockEntry('mutant_enforcer', 'Mutant enforcer', 7, false, [3, 5, 6, 8, 5, 8], [stockHit('Stone fists', 6, 8)], ours()),
  stockEntry('mutant_speedster', 'Mutant speedster', 8, false, [12, 11, 11, 6, 6, 5], [stockHit('Flurry of blows', 10, 6)], ours()),
  stockEntry('mutant_blaster', 'Mutant blaster', 8, false, [4, 9, 8, 7, 7, 7], [stockHit('Charged punch', 6, 6), stockHit('Energy blast', 7, 9, 'ranged')], ours()),
  stockEntry('mutant_bruiser', 'Mutant bruiser', 8, false, [1, 4, 5, 10, 5, 11], [stockHit('Haymaker', 6, 10), stockHit('Hurled debris', 5, 9, 'ranged')], ours({ imp: 8 })),
  stockEntry('mutant_telekinetic', 'Mutant telekinetic', 8, false, [2, 9, 8, 5, 11, 7], [stockHit('Telekinetic crush', 0, 8, 'perception')], ours()),
  stockEntry('mutant_bomber', 'Mutant bomber', 8, false, [3, 8, 7, 8, 6, 8], [stockHit('Burning fists', 8, 8), Object.assign(stockHit('Detonation', 0, 8, 'area'), { radius_m: 9 })], ours()),
  stockEntry('hunter_robot', 'Hunter robot', 9, false, [4, 6, 6, 0, 0, 12], [stockHit('Crushing grip', 8, 10), stockHit('Arm cannon', 8, 10, 'ranged')], ours({ imp: 8, immune: MACHINE })),
  stockEntry('mutant_warlord', 'Mutant warlord', 10, false, [6, 10, 10, 11, 9, 10], [stockHit('Power strike', 10, 10), stockHit('Energy lance', 10, 10, 'ranged')], ours()),
  stockEntry('mutant_titan', 'Mutant titan', 11, false, [6, 8, 9, 12, 10, 13], [stockHit('Titan’s fist', 9, 13), Object.assign(stockHit('Shockwave', 0, 11, 'area'), { radius_m: 9 })], ours({ imp: 10 })),
  { id: 'bystander', name: 'Bystander', kind: 'bystander', pl: 0, book: true, line: { minion: true, init: 0, dodge: 0, parry: 0, fort: 0, will: 0, tough: 0, impervious: 0, attacks: [] } }
];
// How each ready-made enemy thinks: its fight style, how it treats bystanders (leave: leaves them alone, shield: takes a
// hostage, ruthless: doesn't care who gets hit) and whether it breaks and may run, or holds. Staff can change any of them.
const MINDS = {
  criminal: ['shooter', 'leave', 'breaks'], thug: ['pack', 'leave', 'breaks'], guard_dog: ['pack', 'leave', 'breaks'],
  police_officer: ['shooter', 'leave', 'breaks'], swat_officer: ['pack', 'leave', 'breaks'], soldier: ['shooter', 'leave', 'breaks'],
  robot: ['machine', 'leave', 'holds'], armored_trooper: ['bodyguard', 'leave', 'holds'], mutant_brawler: ['brawler', 'leave', 'breaks'],
  mutant_firestarter: ['shooter', 'ruthless', 'breaks'], power_armor_trooper: ['bodyguard', 'leave', 'holds'],
  gang_leader: ['leader', 'shield', 'holds'], crime_lord: ['leader', 'shield', 'holds'], mutant_enforcer: ['bodyguard', 'leave', 'holds'],
  mutant_speedster: ['hunter', 'leave', 'holds'], mutant_blaster: ['shooter', 'leave', 'holds'], mutant_bruiser: ['brawler', 'ruthless', 'holds'],
  mutant_telekinetic: ['shooter', 'shield', 'holds'], mutant_bomber: ['brawler', 'ruthless', 'holds'], hunter_robot: ['hunter', 'leave', 'holds'],
  mutant_warlord: ['leader', 'leave', 'holds'], mutant_titan: ['brawler', 'ruthless', 'holds']
};
const CARES = ['leave', 'shield', 'ruthless'], NERVE = ['breaks', 'holds'];
// What each one finds a hidden hero with: its Perception, and what it notices them by besides its ears (smell, heat, or "all"
// when nothing hides from it). The rulebook's people, dog and robot have the rulebook's Perception.
const SENSES = {
  criminal: [4], thug: [0], guard_dog: [5, 'smell'], police_officer: [5], swat_officer: [3], soldier: [2], robot: [0], armored_trooper: [4],
  mutant_brawler: [2], mutant_firestarter: [2], power_armor_trooper: [6, 'heat'], gang_leader: [4], crime_lord: [4], mutant_enforcer: [4],
  mutant_speedster: [6], mutant_blaster: [6], mutant_bruiser: [3], mutant_telekinetic: [8], mutant_bomber: [4], hunter_robot: [8, 'heat'],
  mutant_warlord: [10], mutant_titan: [6]
};
// A line with how it thinks and what it notices filled in: what staff saved, else the ready-made entry's own, else a guess from
// its attacks and its Will (an entry saved before these existed, or one staff made).
export function withMind(id, line) {
  if (!line) return line;
  const far = (line.attacks || []).some(a => a.range === 'ranged' || a.range === 'perception'), near = (line.attacks || []).some(a => a.range === 'close');
  const m = Object.hasOwn(MINDS, id) ? MINDS[id] : [far && !near ? 'shooter' : 'brawler', 'leave', line.minion ? 'breaks' : 'holds'];
  const s = Object.hasOwn(SENSES, id) ? SENSES[id] : [Number(line.will) || 0];
  return Object.assign({}, line, {
    style: B.STYLES.includes(line.style) ? line.style : m[0], cares: CARES.includes(line.cares) ? line.cares : m[1], nerve: NERVE.includes(line.nerve) ? line.nerve : m[2],
    perc: Number.isFinite(line.perc) ? line.perc : s[0], notices: B.NOTICES.includes(line.notices) ? line.notices : s[1] || 'ears'
  });
}
export const LOOK_ID = /^[A-Za-z0-9_.:-]{1,64}$/;
// Grunts drop on the first Toughness roll they fail; villains take injuries like heroes; bystanders don't fight.
export const groupOf = t => t.kind === 'bystander' ? 'bystander' : t.line && t.line.minion ? 'grunt' : 'villain';
// How hard one is for this season's heroes. A changed or custom entry is rated by its numbers, a ready-made one carries its level.
const levelFor = e => e.kind !== 'enemy' ? 0 : e.stock && !e.edited ? e.pl : Math.max(0, Math.round(B.levelOf(e.line)));
export const tierOf = e => e.kind !== 'enemy' ? '' : e.level <= RULES.pl - 5 ? 'pawn' : e.level <= RULES.pl - 2 ? 'easy' : e.level <= RULES.pl + 1 ? 'challenge' : 'boss';
// The whole bestiary: the stock entries (with staff's changes) first, then the ones staff made.
export function mergeBestiary(rows) {
  const saved = {};
  for (const r of rows || []) {
    try { saved[r.id] = { id: r.id, name: r.name || r.id, kind: r.kind === 'bystander' ? 'bystander' : 'enemy', line: JSON.parse(r.line), look: r.look || '', updated_at: r.updated_at || null }; } catch { /* skip a bad row */ }
  }
  const out = STOCK.map(s => { const e = saved[s.id]; delete saved[s.id]; return Object.assign({ look: '', updated_at: null }, s, e || {}, { stock: true, edited: !!e, book: s.book, pl: s.pl }); });
  for (const e of Object.values(saved).sort((a, b) => a.name.localeCompare(b.name))) out.push(Object.assign(e, { stock: false, edited: false, pl: null }));
  for (const e of out) if (e.kind === 'enemy') e.line = withMind(e.id, e.line);
  // threat: how much of a fight one of them is (lib/battle.js), for the staff desk's encounter form.
  for (const e of out) { e.group = groupOf(e); e.level = levelFor(e); e.tier = tierOf(e); e.threat = e.kind === 'enemy' ? Math.round(B.threatOf(e.line) * 1000) / 1000 : 0; }
  return out;
}
export async function bestiary(env) {
  return mergeBestiary((await env.DB.prepare('SELECT id, name, kind, line, look, updated_at FROM npc_types ORDER BY name, id').all()).results);
}
// The lines for these bestiary ids, each with its name, kind and look.
export async function npcLines(env, ids) {
  const out = Object.create(null);
  const uniq = [...new Set(ids.filter(Boolean))].slice(0, 50);
  if (!uniq.length) return out;
  for (const s of STOCK) if (uniq.includes(s.id)) out[s.id] = Object.assign({ name: s.name, kind: s.kind, look: '' }, s.line);
  const rows = await env.DB.prepare(`SELECT id, name, kind, line, look FROM npc_types WHERE id IN (${uniq.map(() => '?').join(',')})`).bind(...uniq).all();
  for (const r of rows.results || []) {
    try { out[r.id] = Object.assign({ name: r.name, kind: r.kind === 'bystander' ? 'bystander' : 'enemy', look: r.look || '' }, JSON.parse(r.line)); } catch { /* skip a bad row */ }
  }
  for (const id of Object.keys(out)) if (out[id].kind === 'enemy') out[id] = withMind(id, out[id]);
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
    // How it thinks and what it notices. Left out when it isn't one of ours, so the entry falls back to its own (withMind).
    ...(B.STYLES.includes(x.style) ? { style: x.style } : {}), ...(CARES.includes(x.cares) ? { cares: x.cares } : {}), ...(NERVE.includes(x.nerve) ? { nerve: x.nerve } : {}),
    ...(x.perc === undefined || x.perc === null || x.perc === '' ? {} : { perc: n(x.perc, -5, 20) }), ...(B.NOTICES.includes(x.notices) ? { notices: x.notices } : {}),
    dodge: n(x.dodge, 0, 20), parry: n(x.parry, 0, 20), fort: n(x.fort, 0, 20), will: n(x.will, 0, 20), tough: n(x.tough, 0, 20),
    // Impervious Toughness: hits of rank half this or less (rounded up) do nothing, unless they're Penetrating.
    impervious: Math.min(n(x.impervious, 0, 20), n(x.tough, 0, 20)),
    // Defenses nothing gets past: a robot's Fortitude and Will.
    immune: ['fort', 'will'].filter(k => Array.isArray(x.immune) && x.immune.includes(k)),
    attacks
  };
}
// Who takes a hostage in a street scene: any of the men, once it goes badly for them. They did stop somebody there. Not machines or
// dogs, not whoever would rather shoot, and not the police or soldiers. "hostage" on an NPC says otherwise: false never, true like
// the men in a street scene, in any kind of fight. "first" is for trying things out and only works on a test site: it grabs somebody
// on its first turn, or as soon as somebody is near enough.
const NO_GRAB = new Set(['guard_dog', 'police_officer', 'swat_officer', 'soldier']);
export const testSite = request => /^(accounts\.anthology-rp-site\.pages\.dev|localhost|127\.0\.0\.1)$/.test(new URL(request.url).hostname);
export function grabsOf(n, a, street, request) {
  if (a.kind !== 'enemy') return undefined;
  if (n.hostage === false) return false;
  if (n.hostage === true) return true;
  if (n.hostage === 'first' && testSite(request)) return 'first';
  return street && a.cares !== 'ruthless' && a.style !== 'machine' && !a.immune.includes('will') && a.notices !== 'smell' && !NO_GRAB.has(a.npc) || undefined;
}
// One NPC actor from what the game (or a staff setup) says: id, type, kind, name.
export function npcActor(o, lines) {
  const kind = o.kind === 'bystander' ? 'bystander' : 'enemy';
  const line = lines[o.npc] || (kind === 'enemy' ? withMind('', DEFAULT_LINES.enemy) : DEFAULT_LINES.bystander);
  const a = B.makeNpc({ id: String(o.id).slice(0, 40), npc: o.npc, kind, name: o.name || line.name, group: o.group }, line);
  // What the game should spawn for it, when staff picked a look.
  if (lines[o.npc] && lines[o.npc].look) a.look = lines[o.npc].look;
  if (!lines[o.npc] && kind === 'enemy') a.noLine = true;
  return a;
}

/* ---------- players ---------- */
const TRADE_ADV = { accurate: 'Accurate Attack', power: 'Power Attack', allout: 'All-out Attack', defensive: 'Defensive Attack' };
const RANGE_WORD = { close: 'Close', ranged: 'Ranged', perception: 'Perception', area: 'Area' };
const DEF_KEY = { Toughness: 'tough', Fortitude: 'fort', Will: 'will', Dodge: 'dodge' };
// Super-Speed is Speed at its rank, with quicker reactions on top (js/sheet.js adds those to initiative).
const MOVE_MODE = { Speed: 'ground', 'Super-Speed': 'ground', Flight: 'fly', Leaping: 'leap', Teleport: 'teleport', Swimming: 'swim', Burrowing: 'burrow', Movement: 'special' };
export const modCount = (M, n) => M[n] ? Math.max(1, Number(M[n].c) || 1) : 0;
// A power that isn't an attack, bought with the Attack extra (p: one of the sheet calculator's powers).
export const turned = p => !!p.cat && p.cat.c !== 'attack' && !/Attack/.test(p.cat.tag) && (p.pw.mods || []).some(m => m.n === 'Attack');
const modLabel = m => {
  const n = Math.max(1, Number(m.c) || 1);
  const pick = m.n === 'Alternate Resistance' && m.def ? ' (' + m.def + ')' : m.n === 'Check Required' && m.skill ? ' (' + m.skill + ')' : '';
  return m.n + (n > 1 ? ' ' + n : '') + pick;
};
// What a Check Required roll adds: a skill's total, or an ability.
function rollBonus(c, name) {
  if (!name) return 0;
  const s = (c.skills || []).find(x => (x.s ? x.n + ': ' + x.s : x.n) === name);
  if (s) return s.total;
  const ab = SHEET.ABIL.find(x => x[1] === name);
  return ab ? (c.ab[ab[0]] || 0) : 0;
}
// Flaws that work the same way on an attack and on a lasting power (see lib/battle.js for how each plays).
// Each one named here counts in a fight; `used` collects them so `unused` lists only the rest.
export function flawFields(M, c, used) {
  const f = {};
  if (M['Activation']) { f.act = Number(M['Activation'].v) === 2 ? 2 : 1; used.Activation = 1; }
  if (M['Unreliable']) { f.unreliable = true; used.Unreliable = 1; }
  if (M['Tiring']) { f.tiring = true; used.Tiring = 1; }
  if (M['Fades']) { f.fades = true; used.Fades = 1; }
  if (M['Distracting']) { f.distracting = true; used.Distracting = 1; }
  if (M['Check Required']) {
    const skill = String(M['Check Required'].skill || '');
    f.check = { skill: skill || null, dc: 10 + modCount(M, 'Check Required'), bonus: rollBonus(c, skill) };
    const by = (c.skills || []).find(x => (x.s ? x.n + ': ' + x.s : x.n) === skill) || {}, own = SHEET.ABIL.find(x => x[1] === skill);
    if (by.ab || own) f.check.ab = by.ab || own[0];          // the ability it uses, which poison can lower
    used['Check Required'] = 1;
  }
  return f;
}
// Increased Action. An attack or a Healing power already takes the standard action, so one step slower is the
// whole turn. A power switched on for free takes the move action at one step and the standard action at two.
// Steps beyond that have nothing slower to go to, so they stay listed as unused.
const slowSteps = M => M['Increased Action'] ? Math.max(1, Number(M['Increased Action'].v) || 1) : 0;
function slowUse(M, out, used) {
  if (!slowSteps(M)) return;
  out.slow = true;
  if (slowSteps(M) === 1) used['Increased Action'] = 1;
}
function slowStart(M, f, used) {
  if (!slowSteps(M)) return;
  f.act = Math.max(f.act || 0, Math.min(2, slowSteps(M)));
  if (slowSteps(M) <= 2) used['Increased Action'] = 1;
}
// A hero's injuries this minute: what the last fight, or a power used since, left on them, less the rest they've had.
// Damage mends from injury_at. Being tired and faded ranks go by a clock of their own (tired_at, inside the injury) once
// one of the two has moved without the other. lit: Fades powers left on outside a fight, and since when; they wear down a
// rank a round until they're switched off. caps: how many ranks a power that's on has, when its Check Required roll didn't
// give all of them. slow: the injuries a fall outside a fight left, which take an hour each and have a clock of their own as
// well. Rest mends nothing on a hero a fight left dying: a friend or staff have to step in. Nor on one who passed out in the
// water (wet), until they're out of it.
export function injuryNow(row, now = Date.now()) {
  let j = null, death = null;
  try { j = row.injury ? JSON.parse(row.injury) : null; } catch { j = null; }
  try { death = row.fight_death ? JSON.parse(row.fight_death) : null; } catch { death = null; }
  if (!j && !death) return null;
  j = j || {};
  const at = row.injury_at || 0, worn = Object.assign({}, j.fades), dying = !!death && death.state === 'dying' && !j.dead;
  for (const k of Object.keys(j.lit || {})) worn[k] = (worn[k] || 0) + Math.max(0, Math.floor((now - j.lit[k]) / B.CFG.roundMs));
  const slow = B.CFG.slowMs, from = (j.slow || {}).at || at, hours = dying || j.wet || !slow ? 0 : Math.max(0, Math.floor((now - from) / slow));
  const out = B.heal({ ...j, fades: worn }, dying ? 0 : (now - at) / 60000, (now - (j.tired_at || at)) / 60000, hours);
  if (out.slow) out.slow.at = from + hours * slow;
  delete out.tired_at; delete out.lit; delete out.caps;
  if (dying) out.dying = out.out = true;
  return out;
}
// The hero somebody plays, or null.
export const heroRow = (env, sid) => env.DB.prepare(`SELECT * FROM characters WHERE steamid = ? AND status = 'approved' ORDER BY reviewed_at DESC LIMIT 1`).bind(sid).first();
// A player's fighter: their approved character, worked out by the same sheet calculator as the builder.
// Every extra and flaw the builder sells is either used here or listed in `unused`, so nobody pays for
// something a fight quietly ignores without the game being able to say so.
// on: ids of the powers they already have switched on, so a fight starts with those running.
// calm: read them for something outside a fight. That works out cold and dying too (why then says what stops them), and
// leaves out what only a fight needs: the gear they left behind, and whether a fight could pay them a point.
// row, rules, inj, things: what the caller has read already. The answer has the row, the worked-out sheet (data, c), the
// injuries they came with (inj) and the caps (see injuryNow) beside the actor.
export async function playerActor(env, sid, { on = [], calm = false, ...had } = {}) {
  const row = had.row || await heroRow(env, sid);
  if (!row) return { error: 'No approved character.' };
  // Only what they carry counts: the rest of their gear is stowed (lib/gear.js) and stays out of the fight.
  const rules = had.rules || await rulesFor(env);
  const sheet = withServerFacts(row, JSON.parse(row.data || '{}'));
  const lo = await loadoutFor(env, row, sheet, rules.gear, had.things);
  const worn = dressed(sheet, rules, lo, lo.carried), data = worn.data;
  const c = lift(limited(SHEET.compute(data, worn.rules), lo), row);
  const powers = data.powers || [];
  const toAttack = (c, a, i) => {
    const range = a.area ? 'area' : a.noRoll ? 'perception' : a.ranged ? 'ranged' : 'close';
    const rolls = range === 'close' || range === 'ranged';
    // from: where the attack comes from, so the game can group its action bar.
    const from = a.from === 'gear' ? 'gear' : a.power ? 'power' : 'unarmed';
    const pw = a.power ? powers.find((p, j) => String(p.id || 'i' + j) === a.id) : null;
    const mods = pw ? SHEET.allMods(pw) : [];      // the ones built into a ready-made power count too
    const M = {}; mods.forEach(m => { M[m.n] = m; });
    // The sheet already turned these into range, area and to-hit.
    const used = { 'Accurate': 1, 'Inaccurate': 1, 'Increased Range': 1, 'Reduced Range': 1, 'Area': 1 };
    const out = { key: 'a' + i, ...(pw ? { id: a.id } : {}), name: a.name, from, bonus: a.bonus, rank: a.effRank, range, radius_m: null, ok: true };
    out.resist = DEF_KEY[a.resist] || null;
    // It leaves a condition instead of an injury (holdsOf in js/sheet.js). lib/battle.js wants the defense that resists it, what
    // shakes it off afterwards ("break": getting out of something that holds them), and each step with its words.
    const h = a.holds;
    if (h) out.fx = { first: out.resist, later: h.later === 'break' ? 'break' : DEF_KEY[h.later], steps: h.steps, says: h.steps.map((s, n) => SHEET.stepSays(h, n)), sense: h.sense, more: h.more, ...(h.air ? { air: true } : {}) };
    if (a.str) { out.str = true; out.own = a.r; }   // Strength is in its rank, so losing Strength weakens it. own: the power's own ranks
    // Scorpion Stinger: Damage linked to a Weaken on the ability the player chose.
    if (a.power === 'Scorpion Stinger' && pw && pw.weak) out.poison = { ab: pw.weak, rank: Math.max(1, Number(pw.r) || 1) };
    if (M['Alternate Resistance'] && M['Alternate Resistance'].def) used['Alternate Resistance'] = 1;
    if (a.power === 'Energy Aura') { out.ok = false; out.why = 'An aura works on its own. Play it out in the scene.'; }
    else if (pw && SHEET.asksOf(pw).some(q => q.todo) && !a.dmg) { out.ok = false; out.why = 'Nobody has chosen what this does yet. That’s picked in the builder.'; }
    else if (!h && (!a.dmg || !out.resist)) { out.ok = false; out.why = 'Resisted by ' + (a.resist || 'something else') + '. Fights can’t play what it does yet.'; }
    else if (M['Grab-Based']) { out.ok = false; out.why = 'Grab-Based: it only works on someone you’re holding, and fights don’t have grabs yet.'; }
    else if (M['Uncontrolled']) { out.ok = false; out.why = 'Uncontrolled: staff decide when it goes off. Play it out with them.'; }
    if (M['Grab-Based']) used['Grab-Based'] = 1;
    if (M['Uncontrolled']) used.Uncontrolled = 1;
    if (range === 'area') {
      // A close area starts at its user; with Increased Range it can be put down anywhere.
      out.origin = a.ranged ? 'spot' : 'self';
      out.radius_m = B.CFG.areaM * Math.pow(2, Math.max(1, modCount(M, 'Area')) - 1);
    }
    // What the game needs to aim and to describe it, so it never guesses from the name.
    // range_m: how far it reaches; null means the battler sets no limit. Areas are a circle of radius_m, placed anywhere.
    // Reach adds 5 ft (1.5 m) per rank to a close attack.
    const reach = range === 'close' ? modCount(M, 'Reach') : 0;
    if (reach) used.Reach = 1;
    out.range_m = range === 'close' ? B.CFG.reachM + 1.5 * reach : null;
    out.shape = range === 'area' ? 'circle' : null;
    // Multiattack (gear: "several targets") sprays one attack over several targets; Split shares the rank between them.
    out.spray = rolls && (from === 'gear' ? !!a.multi : !!M['Multiattack']);
    if (out.spray && from !== 'gear') used.Multiattack = 1;
    out.split_max = range !== 'area' && M['Split'] ? modCount(M, 'Split') + 1 : 0;
    if (out.split_max) used.Split = 1;
    out.max_targets = range === 'area' ? null : Math.max(out.spray ? B.CFG.sprayMax : 1, out.split_max || 1);
    out.homing = range === 'ranged' ? modCount(M, 'Homing') : 0;
    if (out.homing) used.Homing = 1;
    // Indirect: it comes from somewhere else, so walls don't stop it (they do hide who's behind them).
    // A mental attack has to find its target first, so there it does nothing.
    out.indirect = (range === 'ranged' || (range === 'area' && out.origin !== 'self')) && !!M['Indirect'];
    if (out.indirect) used.Indirect = 1;
    out.secondary = !!M['Secondary Effect'];
    if (out.secondary) used['Secondary Effect'] = 1;
    out.selective = range === 'area' && !!M['Selective'];
    if (out.selective) used.Selective = 1;
    out.pen = h ? 0 : Math.min(modCount(M, 'Penetrating'), a.effRank);     // (Impervious only ever stops injuries)
    if (M['Penetrating'] && !h) used.Penetrating = 1;
    out.crit_on = rolls ? (a.critOn || 20) : null;
    Object.assign(out, flawFields(M, c, used));
    slowUse(M, out, used);
    const gearBits = from === 'gear' ? [a.crit ? 'crits on 19–20' : '', a.multi ? 'several targets' : ''].filter(Boolean) : [];
    const extras = from === 'gear'
      ? [a.item && a.item !== a.name ? a.item : '', a.hit ? '+' + a.hit + ' to hit' : '', ...gearBits].filter(Boolean)
      : mods.filter(m => !(m.n === 'Area' && range === 'area')).map(modLabel);
    if (out.poison) extras.push('poison: ' + SHEET.traitLabel('ab:' + out.poison.ab));
    if (h) extras.unshift(SHEET.holdSays(h));
    if (out.crit_on && out.crit_on < 20 && from !== 'gear') extras.push('crits on ' + out.crit_on + '–20');
    out.unused = from === 'gear' ? [] : mods.filter(m => !used[m.n]).map(modLabel);
    out.summary = [RANGE_WORD[range] + (range === 'area' ? ' ' + out.radius_m + ' m' : ''), (a.eff || 'Damage') + ' ' + a.effRank, ...extras].join(' · ');
    return out;
  };
  // Cold Aura changes the air around its owner instead of hitting anyone, so it isn't one of the attacks.
  const attacks = c.attacks.map((a, i) => toAttack(c, a, i)).filter((a, i) => c.attacks[i].power !== 'Cold Aura');
  // The Attack extra turns a power that works on its owner into one used on somebody else. Fights have no rules for those yet.
  c.powers.forEach(p => {
    if (!p.cat || !turned(p)) return;
    const far = modCount(Object.fromEntries((p.pw.mods || []).map(m => [m.n, m])), 'Increased Range'), range = far >= 2 ? 'perception' : far ? 'ranged' : 'close';
    attacks.push({ key: 'x' + p.id, id: p.id, name: p.pw.name || p.pw.n, from: 'power', bonus: 0, rank: Math.max(1, Number(p.pw.r) || 1), range, range_m: range === 'close' ? B.CFG.reachM : null, radius_m: null, resist: null, crit_on: null,
      ok: false, why: 'Fights can’t use ' + p.pw.n + ' as an attack yet.', unused: [], summary: [RANGE_WORD[range], p.pw.n + ' ' + Math.max(1, Number(p.pw.r) || 1), ...(p.pw.mods || []).map(modLabel)].join(' · ') });
  });
  // What a Hero Point could still bring out: each stowed item, with what it would add on top of what's carried.
  const stowed = calm ? [] : lo.stowed.filter(o => !lo.taken[o.n]).map((o, si) => {
    const more = dressed(sheet, rules, lo, new Set([...lo.carried, o.n])), c2 = limited(SHEET.compute(more.data, more.rules), lo);
    const defs = {};
    Object.keys(c.defs).forEach(k => { const d = (Number(c2.defs[k]) || 0) - (Number(c.defs[k]) || 0); if (d > 0) defs[k] = d; });
    return {
      key: 's' + si, item: o.item.n, name: o.name, summary: o.d, defs, armor: Math.max(0, (c2.armor || 0) - (c.armor || 0)),
      tools: effectOf(o.item).t === 'tools',
      attacks: c2.attacks.map((a, i) => [a, i]).filter(([a]) => a.from === 'gear' && a.item === o.item.n).map(([a, i], j) => ({ ...toAttack(c2, a, i), key: 'g' + si + '_' + j }))
    };
  });
  // Powers that add to a defense and have something a fight has to track: Impervious, or a flaw that can
  // switch them off or wear them down. The rest are already in the defenses the sheet worked out.
  const parts = [];
  (c.defParts || []).forEach((p, i) => {
    const M = {}; p.mods.forEach(m => { M[m.n] = m; });
    const used = {};
    const f = flawFields(M, c, used);
    if (M['Concentration']) { f.conc = true; used.Concentration = 1; }
    if (p.imp) used.Impervious = 1;
    // Sustained: it ends when its owner can't keep it up. Increased Duration (Continuous) or Permanent keeps it going.
    if (M['Increased Duration']) used['Increased Duration'] = 1;
    if ((p.power === 'Force Field' || p.power === 'Enhanced Trait') && !M['Increased Duration'] && !M['Permanent']) f.sustained = true;
    if ((p.power === 'Force Field' || p.power === 'Enhanced Trait') && !M['Permanent']) slowStart(M, f, used);
    if (!p.imp && !Object.keys(f).length) return;
    parts.push(Object.assign({ key: 'd' + i, id: p.id, name: p.name, def: p.def, r: p.r, prot: !!p.prot, imp: !!p.imp,
      unused: p.mods.filter(m => !used[m.n]).map(modLabel) }, f));
  });
  // Powers that hide them. Each works in steps (hideOf in js/sheet.js), and lib/battle.js plays what those are worth. One that
  // only works on somebody else hides nobody here, and staff decide when an Uncontrolled one works.
  c.powers.forEach((p, i) => {
    const h = p.cat && !turned(p) ? SHEET.hideOf(p.pw) : null, M = {};
    if (!h) return;
    (p.pw.mods || []).forEach(m => { M[m.n] = m; });
    if (M['Uncontrolled'] || (M['Affects Others'] && !(Number(M['Affects Others'].v) > 0))) return;
    const used = {}, f = flawFields(M, c, used);
    if (M['Concentration']) { f.conc = true; used.Concentration = 1; }
    if (M['Increased Duration']) used['Increased Duration'] = 1;
    if (M['Permanent']) { f.permanent = true; used.Permanent = 1; } else { if (!M['Increased Duration']) f.sustained = true; slowStart(M, f, used); }
    parts.push({ key: 'd' + ((c.defParts || []).length + i), id: p.id, name: p.pw.name || p.pw.n, power: p.pw.n, r: h.steps[h.steps.length - 1][0], steps: h.steps, hazy: !!h.hazy, blend: !!h.blend,
      unused: (p.pw.mods || []).filter(m => !used[m.n]).map(modLabel), ...f });
  });
  // Senses that show somebody hidden, when they're always on. (Fights have no way to switch one on.)
  const sharp = {};
  c.powers.forEach(p => {
    if (!p.cat || p.pw.n !== 'Senses' || (p.pw.mods || []).some(m => SHEET.modNote(p.pw, m, p.cat))) return;
    Object.assign(sharp, SHEET.findsOf(p.pw));
  });
  // Movement powers. Speed is ground speed; Flight, Swimming and Burrowing are speeds of their own; a leap and
  // a teleport are distances. lib/battle.js turns each rank into metres and plays the flaws.
  // Increased Duration makes a sustained power Continuous: it stays up when its owner can't keep it up.
  const moves = [];
  powers.forEach((pw, j) => {
    const mode = MOVE_MODE[pw.n];
    if (!mode || turned(c.powers[j])) return;
    const mods = pw.mods || [], M = {}; mods.forEach(m => { M[m.n] = m; });
    const used = {}, instant = mode === 'leap' || mode === 'teleport';
    const out = { key: 'm' + moves.length, id: c.powers[j].id, mode, name: pw.name || pw.n, power: pw.n, r: Math.max(0, Number(pw.r) || 0), ok: true, instant };
    Object.assign(out, flawFields(M, c, used));
    // Movement: each way to get around they picked, [key, ranks, name, whether fights play it].
    if (mode === 'special') out.ways = Object.entries(SHEET.waysAt(pw)).map(([k, n]) => [k, n, SHEET.LISTS.Movement.of.find(w => w[0] === k)[1], SHEET.wayFights({ n: pw.n, ways: { [k]: n } })]);
    if (out.ways && !SHEET.wayFights(pw)) { out.ok = false; out.why = out.ways.length ? 'Fights don’t use ' + SHEET.sensesOf(pw).join(' or ') + '. Staff rule on it in the scene.' : 'The sheet doesn’t say which kind of Movement this is, so staff rule on it in the scene.'; }
    else if (M['Uncontrolled']) { out.ok = false; out.why = 'Uncontrolled: staff decide when it works. Play it out with them.'; used.Uncontrolled = 1; }
    if (!instant && (!out.ways || out.ok)) {
      if (M['Concentration']) { out.conc = true; used.Concentration = 1; }
      if (M['Increased Duration']) { out.continuous = true; used['Increased Duration'] = 1; }
      if (M['Permanent']) { out.permanent = true; used.Permanent = 1; }
      else slowStart(M, out, used);
    }
    out.unused = mods.filter(m => !used[m.n]).map(modLabel);
    moves.push(out);
  });
  // Healing powers. A touch, unless Increased Range makes it ranged (a roll to reach them) or, taken twice,
  // anything in sight. The check is the power's rank against 10. Area Healing isn't played yet.
  const heals = [];
  const advRank = n => (data.adv || []).filter(x => x.n === n).reduce((s, x) => s + Math.max(1, Number(x.r) || 1), 0);
  powers.forEach((pw, j) => {
    if (pw.n !== 'Healing') return;
    const mods = pw.mods || [], M = {}; mods.forEach(m => { M[m.n] = m; });
    const used = {}, far = modCount(M, 'Increased Range');
    const out = { key: 'h' + heals.length, id: c.powers[j].id, name: pw.name || pw.n, rank: Math.max(1, Number(pw.r) || 1), range: far >= 2 ? 'perception' : far === 1 ? 'ranged' : 'close', ok: true };
    if (far) used['Increased Range'] = 1;
    if (out.range === 'ranged') {
      out.bonus = (c.ab.dex || 0) + advRank('Ranged Attack') + 2 * modCount(M, 'Accurate') - 2 * modCount(M, 'Inaccurate');
      if (M['Accurate']) used.Accurate = 1;
      if (M['Inaccurate']) used.Inaccurate = 1;
    }
    Object.assign(out, flawFields(M, c, used));
    slowUse(M, out, used);
    if (M['Area']) { out.ok = false; out.why = 'Area Healing isn’t in fights yet. Staff rule on it in the scene.'; }
    else if (M['Uncontrolled']) { out.ok = false; out.why = 'Uncontrolled: staff decide when it works. Play it out with them.'; used.Uncontrolled = 1; }
    out.unused = mods.filter(m => !used[m.n]).map(modLabel);
    heals.push(out);
  });
  // First aid takes training in Treatment. Regeneration mends by itself, its rank in injuries a minute.
  const trSkill = (c.skills || []).find(x => x.n === 'Treatment' && !x.s);
  const treat = trSkill && (trSkill.r > 0 || trSkill.other > 0) ? trSkill.total : null;
  // Treatment needs tools: a medical kit from the gear list, or the Improvised Tools advantage, which makes do.
  const tools = lo.owned.some(o => lo.carried.has(o.n) && effectOf(o.item).t === 'tools') || (data.adv || []).some(x => x.n === 'Improvised Tools');
  const regen = powers.filter(pw => pw.n === 'Regeneration').reduce((s, pw) => s + Math.max(0, Number(pw.r) || 0), 0);
  // What an Immunity keeps from them.
  const proof = {};
  c.powers.forEach(p => { if (p.cat) Object.assign(proof, SHEET.proofOf(p.pw)); });
  // Acrobatics breaks a fall and gets you off the ground fast; it takes training.
  const trained = name => { const s = (c.skills || []).find(x => x.n === name && !x.s); return s && (s.r > 0 || s.other > 0) ? s.total : null; };
  const acro = trained('Acrobatics');
  // Strength or Sleight of Hand gets them out of a Snare. The second takes training.
  const sleight = trained('Sleight of Hand');
  // Getting a hostage back: Athletics, or Intimidation or Persuasion. All three can be tried without training.
  const untrained = (name, ability) => { const s = (c.skills || []).find(x => x.n === name && !x.s); return s ? s.total : rollBonus(c, ability); };
  const athletics = untrained('Athletics', 'Strength'), talk = { Intimidation: untrained('Intimidation', 'Presence'), Persuasion: untrained('Persuasion', 'Presence') };
  // Assessment is Insight against the other one's Deception. Teamwork: 5 better at helping.
  const assess = advRank('Assessment') ? untrained('Insight', 'Awareness') : null, sly = untrained('Deception', 'Presence');
  const trades = {};
  for (const k of Object.keys(TRADE_ADV)) trades[k] = (data.adv || []).some(x => x.n === TRADE_ADV[k]);
  const moveBy = (data.adv || []).some(x => x.n === 'Move-by Action');
  // Precise Attack: what each rank ignores is picked in the builder.
  const aims = SHEET.preciseOf((data.adv || []).find(x => x.n === 'Precise Attack'));
  const precise = { close: aims.includes('Close • concealment'), ranged: aims.includes('Ranged • concealment'), cover: aims.includes('Ranged • cover') };
  const droll = (data.adv || []).filter(x => x.n === 'Defensive Roll').reduce((n, x) => n + Math.max(1, Number(x.r) || 1), 0);
  const now = Date.now(), inj = had.inj || injuryNow(row, now), who = charName(data);
  let caps = {};
  try { caps = JSON.parse(row.injury || '{}').caps || {}; } catch { /* nothing on record */ }
  const why = inj && inj.dead ? who + ' died in a fight. Staff need to confirm it before anything else happens.'
    // Left dying when their last fight ended: resting doesn't settle that.
    : row.fight_death ? who + ' was left dying when their last fight ended. A friend can still save them with Healing or first aid, until staff decide.'
    : inj && inj.wet ? who + ' passed out in the water. Somebody has to pull them out, or they wake up at the hospital.'
    : inj && inj.out ? who + ' is out cold. A minute’s rest brings them round.' : null;
  if (why && !calm) return { error: why };
  const luckOn = (row.luck_at || 0) > now - B.CFG.luckEveryMs;    // used in the last day, so not all back yet
  return { why, row, data, c, rules, inj, caps, actor: B.makePlayer({ droll, on, caps, calm,
    assess, sly, lead: !!advRank('Leadership'), helper: advRank('Teamwork') ? 5 : 0, evasion: advRank('Evasion'), takedown: advRank('Takedown'), diehard: !!advRank('Diehard'), instantUp: !!advRank('Instant Up'),
    luck: Math.min(advRank('Luck'), SHEET.advMax('Luck', c.pl)), luckUsed: luckOn ? row.luck_used || 0 : 0, luckBack: luckOn ? row.luck_at + B.CFG.luckEveryMs : 0, steamid: sid, name: charName(data), charId: row.id, init: c.init, defs: c.defs, attacks, parts, moves, heals, treat, tools, stowed, regen, acro, proof, str: c.ab.str, sleight, athletics, talk, sharp, precise,
    stealth: untrained('Stealth', 'Agility'), slips: !!advRank('Hide in Plain Sight'), prot: c.prot, armor: c.armor, trades, moveBy, inj,
    pl: c.pl, grow: calm ? null : payable(row, await seasonOf(env)),
    hero: row.hero_points, heroNext: row.hero_award_at ? row.hero_award_at + B.CFG.heroEveryMs : 0 }) };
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
    const st = B.load(row.state), ctx = Object.assign(context(JSON.parse(row.pos || '{}'), row.walls), { wallsAt: row.walls_at || 0 });
    const wasOpen = st.status !== 'ended';
    const spentWas = {}, luckWas = {};
    for (const a of Object.values(st.actors)) if (a.kind === 'player') { spentWas[a.id] = a.heroSpent || 0; luckWas[a.id] = a.luckSpent || 0; }
    const out = fn ? fn(st, ctx, row) : null;
    // needs: what the same request has to say as well to go through ("deliberate", for an attack on a bystander).
    if (out && out.error) return { error: fail(out.status || 409, out.error, out.needs ? { needs: out.needs, targets: out.targets } : out.blocked ? { blocked: out.blocked } : undefined), st, ctx, row };
    B.tick(st, ctx);
    const events = B.drain(st), after = B.save(st);
    if (after === row.state && !events.length) return { st, ctx, row, out };
    // Enemies the engine walked somewhere: keep their new spot until the game reports it.
    const moved = Object.keys(ctx.pos).filter(k => JSON.stringify(ctx.pos[k]) !== JSON.stringify(was[k]) && SAFE_ID.test(k));
    const saved = await saveBattle(env, row, st, after, events, moved.map(k => [k, ctx.pos[k]]),
      Object.values(st.actors).filter(a => a.kind === 'player' && a.charId)
        .map(a => ({ charId: a.charId, n: (a.heroSpent || 0) - (spentWas[a.id] || 0), luck: (a.luckSpent || 0) - (luckWas[a.id] || 0) }))
        .filter(s => s.n > 0 || s.luck > 0));
    if (saved) {
      if (wasOpen && st.status === 'ended') await afterEnd(env, st);
      return { st, ctx, row, out, events, saved };
    }
  }
  return { error: fail(409, 'The fight changed at the same moment. Try again.') };
}

// A number that goes up every time the fight is saved or someone's position changes: the game asks for the
// players' views again only when it has moved. It is the time of the last change, never the same twice.
export const stampAfter = row => Math.max(Date.now(), (row.updated_at || 0) + 1, (row.pos_at || 0) + 1);
export const changeMark = r => Math.max(r.saved || 0, r.row.updated_at || 0, r.row.pos_at || 0);

// The fight's log lines after event `since` (or the last 15 without one), as the player's window gets them.
// A line is {seq, type, text} plus whichever of LOG_FIELDS the event has: who did it ("actor"), who it
// landed on ("target"), an attack's "range" (close, ranged, perception or area) and the rest. The game's
// overlay picks its animations from those. A blast's centre is "center", [x, y, z] in the game's cm.
const LOG_FIELDS = ['actor', 'target', 'around', 'stop', 'attack', 'range', 'hit', 'crit', 'multi', 'power', 'mode', 'why', 'm', 'rank',
  'off', 'quick', 'ok', 'clear', 'result', 'works', 'radius_m', 'to', 'bystander', 'round', 'walk_m', 'fly_m', 'climb_m', 'move_m',
  'what', 'level', 'degrees', 'conditions', 'sense', 'item', 'use', 'run', 'freeze', 'fight', 'by', 'deliberate', 'off_guard',
  'initiative', 'acts', 'against'];
function logLine(e) {
  const o = { seq: e.seq, type: e.type, text: e.text, ...(e.for ? { for: e.for } : {}) };
  for (const k of LOG_FIELDS) if (e[k] !== undefined && e[k] !== null) o[k] = e[k];
  if (e.type === 'area' && Array.isArray(e.at)) o.center = e.at;
  return o;
}
// Gives { log, last, more }: last is the newest event read (lines without text included), more says the page was full.
// sid: whose log it is. A line that's only for somebody ("for", like what Assessment told them) is in nobody else's.
export const forThem = (log, sid) => log.filter(e => !e.for || e.for === sid);
export async function fightLog(env, id, since, limit = 60) {
  const rows = since
    ? await env.DB.prepare('SELECT data FROM battle_events WHERE battle_id = ? AND seq > ? ORDER BY seq LIMIT ' + limit).bind(id, since).all()
    : await env.DB.prepare('SELECT data FROM battle_events WHERE battle_id = ? ORDER BY seq DESC LIMIT 15').bind(id).all();
  const all = (rows.results || []).map(x => JSON.parse(x.data)).sort((a, b) => a.seq - b.seq);
  return { log: all.filter(e => e.text).map(logLine), last: all.length ? all[all.length - 1].seq : since || 0, more: !!since && all.length >= limit };
}

// The statements that take spent Hero Points (n) and Luck off a character ({charId, n, luck}). Each one only runs if
// `guard` holds, a condition with its own values. Luck comes back a day after the first of it was used.
export function takeSpent(env, s, now, note, battle, guard, values) {
  const out = [], day = now - B.CFG.luckEveryMs;
  if (s.luck > 0) out.push(env.DB.prepare(
    `UPDATE characters SET luck_used = CASE WHEN luck_at > ? THEN luck_used + ? ELSE ? END, luck_at = CASE WHEN luck_at > ? THEN luck_at ELSE ? END
         WHERE id = ? AND ${guard}`).bind(day, s.luck, s.luck, day, now, s.charId, ...values));
  if (!(s.n > 0)) return out;
  out.push(env.DB.prepare(`UPDATE characters SET hero_points = MAX(0, hero_points - ?) WHERE id = ? AND ${guard}`).bind(s.n, s.charId, ...values));
  out.push(env.DB.prepare(
    `INSERT INTO hero_log (char_id, at, delta, total, why, note, battle_id, by_id)
       SELECT id, ?, ?, hero_points, 'spent', ?, ?, NULL FROM characters WHERE id = ? AND ${guard}`).bind(now, -s.n, note, battle, s.charId, ...values));
  return out;
}
// spent: Hero Points and Luck used in this change (see takeSpent). They come off in the same step that saves the fight.
async function saveBattle(env, row, st, state, events, moved = [], spent = []) {
  const rev = newId(), now = stampAfter(row), ended = st.status === 'ended';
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
  for (const s of spent) stmts.push(...takeSpent(env, s, now, st.name || '', row.id, 'EXISTS (SELECT 1 FROM battles WHERE id = ? AND rev = ?)', [row.id, rev]));
  const res = await env.DB.batch(stmts);
  return res[0].meta.changes === 1 ? now : 0;
}

// A new fight goes into the database with its first events.
export async function createBattle(env, st, extra) {
  const id = st.id, now = Date.now(), events = B.drain(st), state = B.save(st), rev = newId();
  const stmts = [env.DB.prepare(
    `INSERT INTO battles (id, source, zone, name, scenario, status, state, rev, seq, pos, walls, pos_at, setup_id, created_at, updated_at, result, tally, ended_at, ended_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, st.source, st.zone || null, st.name || null, extra.scenario || null, st.status === 'ended' ? 'ended' : 'running', state, rev, st.seq,
    JSON.stringify(extra.pos || {}), extra.walls ? JSON.stringify(extra.walls) : null, extra.pos ? now : null, extra.setupId || null, now, now,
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
    // A Hero Point the fight paid them. The limits are checked again here, on the character itself.
    if (p.earned) {
      stmts.push(env.DB.prepare('UPDATE characters SET hero_points = hero_points + 1, hero_award_at = ? WHERE id = ? AND hero_points < ? AND (hero_award_at IS NULL OR hero_award_at <= ?)')
        .bind(now, p.charId, B.CFG.heroMax, now - B.CFG.heroEveryMs));
      stmts.push(env.DB.prepare(
        `INSERT INTO hero_log (char_id, at, delta, total, why, note, battle_id, by_id)
         SELECT id, ?, 1, hero_points, ?, ?, ?, NULL FROM characters WHERE id = ? AND hero_award_at = ?`
      ).bind(now, p.earned, st.name || '', st.id, p.charId, now));
    }
  }
  await env.DB.batch(stmts);
  // Everyone who stood in a real fight earns a power point, win or lose (lib/grow-db.js checks the day and the week).
  const due = Object.values(players).filter(p => p.charId && p.stood).map(p => ({ id: p.charId, why: 'fight', note: st.name || '', battle: st.id }));
  if (due.length) await award(env, due, null, now);
  // And City Wire writes it up for the phone in the game.
  try { await newsFor(env, st, now); } catch (e) { console.error('No story for fight ' + st.id, e); }
  // What everybody did in it goes on the list staff can look up. If that goes wrong, it's caught up on later.
  try { await fromFights(env, st); } catch (e) { console.error('Nothing written down about fight ' + st.id, e); }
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
// What the game says is already switched on when somebody starts or joins a fight: the powers' own ids.
export const switchedOn = v => (Array.isArray(v) ? v : []).slice(0, 40).map(x => String(x).slice(0, 60));
// A running fight a player is actually still in (not walked out of).
export async function activeFightOf(env, sid) {
  const f = await fightOf(env, sid);
  if (!f || f.status !== 'running') return null;
  const row = await loadBattle(env, f.id);
  const st = row && B.load(row.state);
  const a = st && st.actors[sid];
  return a && !a.gone ? row : null;
}
// A player comes into a fight that's going on, or that waits for the game to put everyone in place. b: what the game sent
// (pos, on, rerolls). no(st): why they can't, in words for the player, or nothing (or everything the answer should say). against:
// who they went for, in a fight between players or a street scene. The answer: the fight, and in "joins" when their first turn comes, "this_round" or "next_round".
export async function comeIn(env, id, sid, b, no, against) {
  const pa = await playerActor(env, sid, { on: switchedOn(b.on) });
  if (pa.error) return fail(409, pa.error);
  const at = b.pos ? mergePos({}, { [sid]: b.pos })[sid] : null, walls = wallsOf(b.blocked);
  if (walls) await env.DB.prepare('UPDATE battles SET walls = ?, walls_at = ? WHERE id = ?').bind(JSON.stringify(walls), Date.now(), id).run();
  const r = await runBattle(env, id, (st, ctx) => {
    const why = st.status === 'ended' ? 'That fight just ended.' : no && no(st);
    if (why) return typeof why === 'string' ? { error: why } : why;
    if (b.rerolls === true) st.offers = true;
    ctx.wallsNow = !!walls;           // without a list, the walls around them aren't known until the next one
    if (at) ctx.pos[sid] = at;        // from here on they can be hit, so where they stand is saved along with them
    B.join(st, pa.actor, ctx, against);
  });
  if (r.error) return r.error;
  await env.DB.prepare('INSERT INTO battle_players (battle_id, steamid, char_id, joined_at) VALUES (?, ?, ?, ?) ON CONFLICT(battle_id, steamid) DO UPDATE SET done = 0')
    .bind(id, sid, pa.actor.charId, Date.now()).run();
  const came = (r.events || []).find(e => e.type === 'joined' && e.actor === sid);
  return json({ encounter: summary(r.row), joins: came ? came.acts : 'this_round' });
}
// They're in this fight already. If they were on their way out of it, they stay.
export async function stillIn(env, row, sid) {
  if (B.load(row.state).actors[sid].leaving) await runBattle(env, row.id, (st, ctx) => { B.stay(st, sid, ctx); });
  return json({ encounter: summary(row), joins: 'already' });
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
