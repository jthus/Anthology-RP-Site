// What a hero can use when no fight is on, for the bar at the bottom of the game's screen (GET /api/mod/hero/bar).
// Attacks, movement, defenses and healing come in the shapes a fight's view uses, so the game draws both with the same
// code. everyday[] is every power on the sheet that isn't an attack: what kind of use it has, who or what it's used on,
// and whether the site has something to roll for it (lib/hero-use.js does the rolling).
import { SHEET, RULES } from './server.js';
import { B, context, playerActor, turned, flawFields, modCount } from './battle-db.js';
import { rulesFor } from './gear.js';
import { heroesSql } from './things-db.js';
import { barely } from './known.js';

export const MOST = 10;      // heroes in one call

/* ---------- what kind of use each power has ---------- */
// 1a always on. 1b goes off by itself when they're hit. 2a getting around. 2b their body. 2c not being noticed.
// 2d talking and sensing far away. 2e takes on a form first. 3 works on a place or a thing. 4 Healing. 5 Mind Reading.
// Left out: attacks (they have a list of their own), powers that only answer somebody else's attack or roll (Deflect,
// Superior Deflection, Luck Control), and the two nobody can take yet (Summon, Duplication).
const KIND = {};
const put = (group, target, names) => names.split(', ').forEach(n => { KIND[n] = { group, target }; });
put('1a', 'none', 'Protection, Immunity, Regeneration, Immortality, Senses, Comprehend, Extra Limbs, Feature, Appendage Grab, Fast Healer, Scaly Tough, Matter Deflection, Energy Deflection');
put('1b', 'none', 'Energy Absorption, Damage Berserker, Damage Berserker Plus, Regenerative Absorption, Regenerative Absorption Plus, Reflexive Immunity, Improved Reflexive Immunity');
put('2a', 'self', 'Flight, Speed, Super-Speed, Swimming, Burrowing, Movement, Leaping, Teleport');
put('2b', 'self', 'Force Field, Protection Field, Enhanced Trait, Growth, Super-Dense, Shrinking, Elongation, Insubstantial, Morph, Quickness, Power-Lifting');
put('2c', 'self', 'Concealment, Invisibility, Chameleon, Shimmer, Unseen & Unheard, Superior Invisibility');
put('2d', 'none', 'Communication, Remote Sensing');
put('2e', 'self', 'Alternate Form, Shapeshift, Variable');
put('2e', 'person', 'Mimic');
put('3', 'place', 'Create, Environment, Illusion, Phantom Army of Limbs, Ink Cloud');
put('3', 'thing', 'Element Control, Move Object, Telekinesis, Transform');
put('3', 'none', 'Cold Aura');
put('4', 'person', 'Healing');
put('5', 'person', 'Mind Reading');
const ORDER = ['2a', '2b', '2c', '2d', '4', '5', '2e', '3', '1a', '1b'];
// The ones a fight plays, or already counts in the hero's numbers.
const FOUGHT = new Set(('Flight, Speed, Super-Speed, Swimming, Burrowing, Leaping, Teleport, Force Field, Protection, Protection Field, Scaly Tough, ' +
  'Enhanced Trait, Growth, Super-Dense, Healing, Regeneration, Concealment, Invisibility, Chameleon, Shimmer, Unseen & Unheard, Superior Invisibility').split(', '));
const fought = pw => FOUGHT.has(pw.n) || SHEET.wayFights(pw);

// Powers that hide somebody work in steps: [ranks, what those hide them from] (hideOf in js/sheet.js). A Check Required roll
// that gives too few ranks for one step gets them the step before it. Ink Cloud hides a whole place the same way.
const stepsOf = pw => pw.n === 'Ink Cloud' ? [[2, 'ordinary sight']] : (SHEET.hideOf(pw) || {}).steps || null;

const COMBAT = new Set(['Close Combat', 'Ranged Combat']);      // an attack rolls with these, never a skill roll
// What a Check Required roll takes, in words.
function checkLine(c, steps) {
  const roll = c.skill ? (/^[aeiou]/i.test(c.skill) ? 'an ' : 'a ') + c.skill + ' roll' : 'a check';
  if (!steps) return 'Needs ' + roll + ': one rank for each point over ' + c.dc + '.';
  if (steps.length < 2) return 'Needs ' + roll + ' of ' + (c.dc + steps[0][0]) + ' or more.';
  return 'Needs ' + roll + ': ' + steps.map(([n, from], i) => c.dc + n + (i ? ' from ' : ' hides them from ') + from).join(', ') + '.';
}

// Every power on the sheet that isn't an attack. x is what the engine needs to use it: its rank, the ranks it has lost
// to Fades, where those are kept (slot) and the flaws that cost something each time. goes(n): how many metres one move with
// it takes them at n ranks. climbs(n): the ranks of Wall-crawling a Movement power has at n of its ranks.
export function powersOf(pa, now = Date.now()) {
  const a = pa.actor, own = (list, id) => (list || []).find(k => k.id === id), out = [];
  pa.c.powers.forEach((p, i) => {
    const pw = p.pw, k = p.cat && KIND[pw.n];
    if (!k || turned(p)) return;
    const M = {}; (pw.mods || []).forEach(m => { M[m.n] = m; });
    const move = own(a.moves, p.id), part = own(a.parts, p.id), heal = own(a.heals, p.id), mine = move || part || heal;
    const steps = stepsOf(pw), hide = SHEET.hideOf(pw), name = pw.name || pw.n, rank = steps ? steps[steps.length - 1][0] : Math.max(1, Number(pw.r) || 1), flaws = flawFields(M, pa.c, {});
    // Extras move a power to another group: Permanent never switches off, Sustained makes an always-on one switchable,
    // and Affects Others gives it to somebody else, which takes a touch.
    const others = M['Affects Others'];
    let group = k.group, target = k.target, reach = null;
    if (group[0] === '2' && M['Permanent'] && !others) group = '1a';
    if (group === '1a' && (M['Sustained'] || others)) group = '2b';
    if (group[0] === '1') target = 'none';
    else if (k.group[0] === '1' && !others) target = 'self';
    let range = heal ? heal.range : null, bonus = 0;
    if (group === '5') {
      range = !M['Reduced Range'] ? 'perception' : Number(M['Reduced Range'].v) >= 2 ? 'close' : 'ranged';
      const adv = n => (pa.data.adv || []).filter(x => x.n === n).reduce((s, x) => s + Math.max(1, Number(x.r) || 1), 0);
      bonus = (range === 'close' ? (pa.c.ab.fgt || 0) + adv('Close Attack') : (pa.c.ab.dex || 0) + adv('Ranged Attack')) + 2 * modCount(M, 'Accurate') - 2 * modCount(M, 'Inaccurate');
    } else if (others && group[0] === '2') {
      target = 'person';
      range = modCount(M, 'Increased Range') >= 2 ? 'perception' : modCount(M, 'Increased Range') ? 'ranged' : 'close';
    }
    const once = !!(move && move.instant), lasting = /^2[a-d]$/.test(group) && !once, always = group[0] === '1';
    // Senses count in a fight when one of them shows somebody hidden (sharp in lib/battle-db.js goes by the same).
    const finds = Object.keys(SHEET.findsOf(pw)).length > 0 && !(pw.mods || []).some(m => SHEET.modNote(pw, m, p.cat));
    const slot = move ? 'm:' : part ? 'd:' : heal ? 'a:' : 'p:', lost = a.inj.fades[slot + name] || 0, has = Math.max(0, rank - lost);
    const x = { key: mine ? mine.key : 'e' + i, name, rank, lost, slot, range, bonus, ...(steps ? { steps } : {}), ...flaws };
    // What a check gave it when it was switched on, if that wasn't all of it.
    const cap = lasting && flaws.check && pa.caps[slot + name] || Infinity, goes = move && move.ok && !move.ways ? n => B.reachOf(move, n, a) : null;
    const climbs = pw.n === 'Movement' ? n => SHEET.waysAt(pw, n).wall || 0 : null;
    if (range === 'close') reach = B.CFG.reachM;
    if (once && target !== 'person') reach = B.reachOf(move, has);

    // Why it can't be used right now, in full and in at most 25 letters.
    const wait = (pa.rolls || []).find(r => r.kind === 'heal' && r.until > now && r.data.power === p.id), left = wait ? Math.ceil((wait.until - now) / 1000) : 0;
    const no = M['Uncontrolled'] ? ['Uncontrolled: staff decide when it works. Play it out with them.', 'Staff decide when']
      : heal && !heal.ok ? ['Healing a whole area isn’t ready yet. Staff rule on it in the scene.', 'Not ready yet']
      : flaws.fades && has < B.leastOf(x) ? ['Faded out. It comes back after an hour’s rest.', 'Faded: needs an hour']
      : wait ? ['It didn’t take last time. Try again in ' + left + (left === 1 ? ' second.' : ' seconds.'), 'Wait ' + left + ' s', left] : null;
    const cost = [
      flaws.check ? checkLine(flaws.check, steps) : '',
      flaws.unreliable ? 'It works about half the time.' : '',
      flaws.tiring ? 'Each use tires them out.' : '',
      flaws.fades ? (lasting ? 'It fades a rank every ' + B.CFG.roundMs / 1000 + ' seconds it’s on.' : 'It fades a rank each time.') : ''
    ].filter(Boolean);
    out.push({
      key: mine ? mine.key : 'e' + i, id: p.id, name, power: pw.n,
      line: SHEET.powerLine({ ...p, pw: { ...pw, mods: [] } }, pa.rules) + ': ' + p.cat.d + (cost.length && !always ? ' ' + cost.join(' ') : ''),
      group, target, or_self: group === '4' || (target === 'person' && !!others && Number(others.v) > 0), reach_m: reach,
      // at_10: how many ranks they get without rolling, when it takes a check (0: they have to roll).
      rank, rank_now: B.inSteps(x, Math.min(has, cap)), at_10: flaws.check && !always ? B.tenGives(a, x) : null,
      // One that costs something starts off: it's paid for when they switch it on, here or on their first turn in a fight. So
      // does one that hides them.
      on: always ? true : lasting ? !cost.length && (move ? !!move.on : part ? !!part.on : fought(pw) && k.group !== '2c' && !M['Activation']) : null,
      ready: !no, why: no ? no[0] : null, short: no ? no[1] : '',
      settles: group === '4' || group === '5' || (!always && cost.length) ? 1 : 0,
      look: String(pw.look || ''),
      // How other players see whoever it's on. Sight is always the first step, so every rank that works gives the same.
      // only_slow: it stops while they go faster than a walk.
      hidden: !hide || !hide.steps[0][2].sight ? null : hide.hazy ? 'hazy' : 'outline', only_slow: !!hide && !!hide.blend,
      // climb: on Movement, the ranks of Wall-crawling it gives while it's on.
      climb: climbs ? climbs(Math.min(has, cap)) : undefined,
      in_fight: !fought(pw) && !finds ? 'Fights can’t use this yet.' : k.group !== '2c' || part ? '' : others ? 'Fights can’t hide somebody else yet.' : 'Staff decide when it works.',
      lasting, wait_s: no && no[2] || 0, x, goes, climbs,
      // Mind Reading: how hard it is to notice, and whether it stops at what somebody is thinking right now.
      subtle: M['Subtle'] ? Math.max(1, Number(M['Subtle'].v) || 1) : 0, surface: !!M['Limited'] && /surface/i.test(String(M['Limited'].note || ''))
    });
  });
  return out.map((o, i) => [o, i]).sort((p, q) => ORDER.indexOf(p[0].group) - ORDER.indexOf(q[0].group) || p[1] - q[1]).map(p => p[0]);
}
// The skills this hero may roll. Some can't be tried without training. of: the skill a row belongs to. The rows at the end are
// ways to use one that come with an advantage. Everybody around sees a row's name above their head, so it stays short.
//   (looks)   Attractive: 2 better with somebody who likes how they look, 5 with the second rank
//   an animal Persuasion and Intimidation on an animal: 10 worse, except with Animal Empathy
//   (luck)    Beginner's Luck: a Hero Point (spends), and a skill they barely know counts as 5 steps for a while
const ANIMAL = { Persuasion: 'Calm an animal', Intimidation: 'Scare an animal' };
export function skillsOf(pa) {
  const adv = n => ((pa.data && pa.data.adv) || []).filter(a => a.n === n).reduce((s, a) => s + Math.max(1, Number(a.r) || 1), 0);
  const looks = adv('Attractive') ? adv('Attractive') > 1 ? 5 : 2 : 0, wild = adv('Animal Empathy') ? 0 : -10, all = pa.c.skills || [];
  const own = all.filter(s => !COMBAT.has(s.n) && (!s.trained || s.r > 0 || s.other > 0)).map(s => { const name = s.s ? s.n + ': ' + s.s : s.n; return { key: name, name, bonus: s.total, of: name }; });
  const at = n => own.find(s => s.key === n);
  return own.flatMap(s => looks && (s.key === 'Deception' || s.key === 'Persuasion') ? [s, { key: s.key + '+looks', name: s.name + ' (looks)', bonus: s.bonus + looks, of: s.key }] : [s])
    .concat(Object.keys(ANIMAL).filter(at).map(n => ({ key: n + '+animal', name: ANIMAL[n], bonus: at(n).bonus + wild, of: n })))
    .concat(adv("Beginner's Luck") && pa.actor.hero >= 1 ? barely(all).map(s => ({ key: s.key + '+luck', name: s.name + ' (luck)', bonus: s.bonus, of: s.key, spends: true })) : []);
}

/* ---------- reading heroes ---------- */
export const parse = t => { try { return JSON.parse(t) || {}; } catch { return {}; } };
// The heroes these players have, read for use outside a fight: {steamid: what playerActor gives, or {error}}, each with
//   fight   the running fight they're in, {id, gone}. gone: they walked out, and what it left on them isn't settled yet.
//   rolls   what still holds them back from an earlier roll (a healing that failed, a mind that threw them out)
//   since   when they last started resting (injury_at)
// on: ids of the powers they have switched on, for what a fall or their breath is rolled with. before: {steamid: {injury,
// injury_at}} reads somebody as they were then. now stays what the database really had (saved), so a change can check it.
export async function heroesOf(env, ids, now = Date.now(), { on, before = {} } = {}) {
  const marks = ids.map(() => '?').join(','), q = (text, ...args) => env.DB.prepare(text).bind(...args);
  const [rows, things, fights, rolls] = (await env.DB.batch([
    ...heroesSql(env, ids),
    q(`SELECT p.steamid, b.id, b.state FROM battle_players p JOIN battles b ON b.id = p.battle_id WHERE p.steamid IN (${marks}) AND b.status = 'running' ORDER BY p.joined_at`, ...ids),
    q(`SELECT id, kind, char_id, target_id, until, data FROM hero_rolls WHERE until > ? AND char_id IN (SELECT id FROM characters WHERE steamid IN (${marks}) AND status = 'approved')`, now, ...ids)
  ])).map(r => r.results || []);
  const rules = rows.length ? await rulesFor(env) : RULES, out = {};
  for (const sid of ids) {
    const row = rows.find(r => r.steamid === sid);
    const at = fights.filter(f => f.steamid === sid).map(f => { const a = (parse(f.state).actors || {})[sid]; return a ? { id: f.id, gone: !!a.gone, inj: a.inj } : null; }).filter(Boolean);
    const fight = at.find(f => !f.gone) || at.pop() || null;
    // While a fight runs, its own copy of their injuries is the true one.
    out[sid] = row ? await playerActor(env, sid, { calm: true, on, row: { ...row, ...before[sid] }, rules, things, inj: fight ? fight.inj : null }) : { error: 'No approved character yet.' };
    Object.assign(out[sid], { sid, fight, saved: row, since: (before[sid] || row || {}).injury_at || 0, rolls: rolls.filter(r => row && r.char_id === row.id).map(r => ({ ...r, data: parse(r.data) })) });
  }
  return out;
}

/* ---------- air, and being out cold ---------- */
// How many seconds they can hold their breath: ten rounds and two more for each rank of Stamina, a round being six seconds.
// null: an Immunity means they don't need to.
export const airOf = pa => (pa.actor.proof.air ? null : Math.max(0, 10 + 2 * (pa.c.ab.sta || 0)) * B.CFG.roundMs / 1000);
// How somebody who's out cold comes round. wakes_s: the seconds until they do by themselves, which on land takes a minute. In
// the water (in_water) they don't, and neither does somebody a fight left dying: then it's null. (A fight counts in rounds.)
export function downFor(pa, now) {
  const j = pa.actor.inj, wet = !!(j.out && j.wet), rests = j.out && !wet && !j.dying && !j.dead && !pa.row.fight_death && !pa.fight;
  return { in_water: wet, wakes_s: rests ? Math.max(1, Math.ceil((pa.since + 60000 - now) / 1000)) : null };
}

/* ---------- the bar ---------- */
const SHOWN = ['key', 'id', 'name', 'power', 'line', 'group', 'target', 'or_self', 'rank', 'rank_now', 'at_10', 'reach_m', 'on', 'ready', 'why', 'short', 'settles', 'look', 'hidden', 'only_slow', 'climb', 'in_fight'];
// One hero's bar. Someone with nothing to show gets a ready-made sentence instead (why). A hero who is out cold, dying or
// dead also sends down, their injuries and how they come round (downFor). climb: the ranks of Wall-crawling they have without switching anything on (0 to 2).
// A power that starts off says its own in everyday[].climb, and the answer to switching it on says how many that gave.
export function barOf(pa, now = Date.now()) {
  if (pa.error) return { why: pa.error };
  const ctx = Object.assign(context({}), { now }), you = B.view(B.calm([pa.actor], ctx), pa.sid, ctx).you, powers = powersOf(pa, now);
  // languages: the ones the Languages advantage gives them, besides English.
  const languages = ((pa.data && pa.data.adv) || []).filter(a => a.n === 'Languages').flatMap(a => String(a.note || '').split(/[,;]/)).map(s => s.trim().slice(0, 24)).filter(Boolean).slice(0, 8);
  const head = { hero: pa.actor.name, languages, climb: Math.max(0, ...powers.map(p => p.on && p.ready && p.climb || 0)), air_s: airOf(pa), injury: you.injury, heroPoints: you.heroPoints };
  if (pa.why) return { ...head, down: true, why: pa.why, ...downFor(pa, now) };
  const tired = you.injury.fatigue >= 2 ? 2 : 0;       // Exhausted: 2 off every check
  return {
    ...head, luck: you.luck, attacks: you.attacks, moves: you.moves, powers: you.powers, heals: you.heals, treatment: you.treatment,
    everyday: powers.map(p => Object.fromEntries(SHOWN.map(k => [k, p[k]]))),
    skills: skillsOf(pa).map(s => ({ key: s.key, name: s.name, bonus: s.bonus - tired })),
    // Teamwork: how much better they roll when they help somebody ("help").
    helper: pa.actor.helper || 0
  };
}
export async function barsOf(env, ids) {
  const now = Date.now(), all = await heroesOf(env, ids, now);
  return Object.fromEntries(ids.map(sid => [sid, barOf(all[sid], now)]));
}
