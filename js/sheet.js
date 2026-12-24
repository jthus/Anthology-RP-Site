/* Anthology RP: the character sheet calculator.
   Works out every cost, total and limit from a character's choices. The builder page uses it,
   and the site's API can use the same file later to check a sheet before it is saved. */
(function (root) {
  'use strict';

  var ABIL = [
    ['str', 'Strength'], ['sta', 'Stamina'], ['agl', 'Agility'], ['dex', 'Dexterity'],
    ['fgt', 'Fighting'], ['int', 'Intellect'], ['awe', 'Awareness'], ['pre', 'Presence']
  ];
  var DEFS = [
    ['dodge', 'Dodge', 'agl'], ['parry', 'Parry', 'fgt'], ['fort', 'Fortitude', 'sta'],
    ['tough', 'Toughness', 'sta'], ['will', 'Will', 'awe']
  ];
  var SPECIALIZED = { 'Close Combat': 1, 'Ranged Combat': 1, 'Expertise': 1 };
  // Highest rank an advantage can take, where the rules set one. Luck is half the power level, rounded down: see advMax.
  var ADV_MAX = { 'Evasion': 2, 'Attractive': 2, 'Takedown': 2, 'Daze': 2, 'Improved Critical': 4, 'Precise Attack': 4, 'Inspire': 5 };
  // Powers whose ranks add straight to the sheet.
  // Traits that bring a second character along. Shown in the builder but not on offer until the server has rules for followers.
  var NAME_MAX = 32;
  var PARKED = { 'Minion': 1, 'Sidekick': 1, 'Summon': 1, 'Duplication': 1 };
  var TOUGH_POWERS = { 'Protection': 1, 'Force Field': 1, 'Scaly Tough': 1, 'Protection Field': 1 };
  // Catalogue powers that are Impervious Protection already (see their "Built from").
  var IMPERVIOUS_POWERS = { 'Scaly Tough': 1, 'Protection Field': 1 };
  var BODY_POWERS = { 'Growth': 1, 'Super-Dense': 1 };

  function num(v, d) { v = Number(v); return isFinite(v) ? v : (d || 0); }
  function minus(t) { return String(t).replace(/−/g, '-'); }
  function sum(a) { var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return t; }

  /* ---------- reading the rules text into prices ---------- */

  // A power's price as the rules page states it, turned into numbers.
  function powerModel(p) {
    if (p._m) return p._m;
    var c = minus(p.cost), m, out = { kind: 'rank', pr: 1, flat: 0 };
    if ((m = c.match(/^(\d+) PP \+ (\d+) PP per rank$/))) { out.flat = +m[1]; out.pr = +m[2]; }
    else if ((m = c.match(/^(\d+) to (\d+) PP per rank$/))) { out.pr = +m[1]; out.prMin = +m[1]; out.prMax = +m[2]; }
    else if (/^1 PP per 2 ranks$/.test(c)) { out.pr = 0; }
    else if ((m = c.match(/^(\d+) PP per rank$/))) { out.pr = +m[1]; }
    else if ((m = c.match(/^(\d+)(?: or (\d+))? PP total$/))) { out = { kind: 'total', totals: m[2] ? [+m[1], +m[2]] : [+m[1]] }; }
    else if (/^Same as the trait/.test(c)) { out = { kind: 'trait' }; }
    else if (/total, minus 1 or 2/.test(c)) { out = { kind: 'form' }; }
    if (p.n === 'Powerful Bite') out.byStr = true;
    p._m = out; return out;
  }

  // An extra's or flaw's price, turned into numbers.
  function modModel(md) {
    if (md._m) return md._m;
    var c = minus(md.cost), m, sign = md.k === 'flaw' ? -1 : 1;
    var out = { per: 'flat', opts: [0], each: false, sign: sign };
    if (/per 5 pts/.test(c)) { out.per = 'per5'; out.opts = [1, 2]; }
    else {
      out.per = /\/ rank/.test(c) ? 'rank' : 'flat';
      out.each = /each/.test(c);
      if ((m = c.match(/^[+-](\d+) to [+-](\d+)/))) { out.opts = []; for (var i = +m[1]; i <= +m[2]; i++) out.opts.push(i); }
      else if ((m = c.match(/^[+-](\d+) or [+-](\d+)/))) out.opts = [+m[1], +m[2]];
      else if ((m = c.match(/^[+-](\d+)/))) out.opts = [+m[1]];
    }
    if (md.n === 'Increased Range' || md.n === 'Area') out.each = true;
    md._m = out; return out;
  }

  function index(list) { var o = {}; for (var i = 0; i < list.length; i++) o[list[i].n] = list[i]; return o; }

  /* ---------- prices ---------- */

  // What a rank costs once the per-rank price may have dropped below 1 point.
  function rankCost(per, r) { return per >= 1 ? per * r : Math.ceil(r / (2 - per)); }

  function traitPer(trait) {
    var t = String(trait || '').split(':')[0];
    return t === 'ab' ? 2 : t === 'def' ? 1 : t === 'sk' ? 0 : null;
  }

  // Price one power. Returns { cost, per, label }.
  function pricePower(pw, cat, modsIx, ab) {
    var m = powerModel(cat), r = Math.max(0, num(pw.r, 1));
    var perMods = 0, flatMods = 0, per5 = 0, accurate = 0;
    (pw.mods || []).forEach(function (x) {
      var md = modsIx[x.n]; if (!md) return;
      var mm = modModel(md), v = num(x.v, mm.opts[0]), cnt = mm.each ? Math.max(1, num(x.c, 1)) : 1;
      if (mm.per === 'per5') per5 = v;
      else if (mm.per === 'rank') perMods += mm.sign * v * cnt;
      else flatMods += mm.sign * v * cnt;
    });
    var cost, per = null;
    if (m.kind === 'total') {
      cost = num(pw.tot, m.totals[0]) + flatMods;
    } else if (m.kind === 'form') {
      cost = Math.max(0, num(pw.formPts, 0)) - (pw.act === 'std' ? 2 : 1) + flatMods;
    } else if (m.kind === 'trait') {
      var tp = traitPer(pw.trait); if (tp === null) tp = 1;
      per = tp + perMods; cost = rankCost(per, r) + flatMods;
    } else if (m.byStr) {
      var s = Math.max(0, num(ab && ab.str, 0)), low = Math.min(r, s);
      per = 1 + perMods;
      cost = rankCost(1 + perMods, low) + rankCost(2 + perMods, r - low) + flatMods;
    } else {
      var base = m.prMax ? Math.min(m.prMax, Math.max(m.prMin, num(pw.pr, m.prMin))) : m.pr;
      per = base + perMods; cost = (m.flat || 0) + rankCost(per, r) + flatMods;
    }
    if (per5) cost -= Math.floor(Math.max(0, cost) / 5) * per5;
    return { cost: Math.max(1, cost), per: per };
  }

  /* ---------- what a fight can't use yet ---------- */
  // Traits the rules give something to do in a fight, that the battler (lib/battle.js) doesn't play yet. Both
  // builders show it beside the trait, so nobody spends points on one unknowingly. It never stops a sheet.
  // Traits that only ever matter outside a fight (Contacts, Languages, Senses...) aren't listed. When the
  // battler learns one, take it off here.
  function names(s) { var o = {}; s.split(', ').forEach(function (n) { o[n] = 1; }); return o; }
  var NOFIGHT = 'Fights can’t use this yet.';
  var ADV_IDLE = names('Agile Feint, Assessment, Beginner\'s Luck, Chokehold, Daze, Extraordinary Effort, Fascinate, Fast Grab, Favored Environment, Fearless, Grabbing Finesse, Hide in Plain Sight, Improved Aim, Improved Defense, Improved Disarm, Improved Grab, Improved Hold, Improved Smash, Improved Trip, Improvised Weapon, Inspire, Interpose, Leadership, Precise Attack, Prone Fighting, Quick Draw, Redirect, Second Chance, Seize Initiative, Set-up, Startle, Taunt, Teamwork, Throwing Mastery, Ultimate Effort, Uncanny Dodge, Weapon Bind, Weapon Break');
  var POWER_IDLE = names('Affliction, Alternate Form, Appendage Grab, Chameleon, Cold Aura, Concealment, Create, Damage Berserker, Damage Berserker Plus, Dazzle, Deflect, Diseased Bite, Element Control, Elongation, Energy Absorption, Energy Aura, Energy Deflection, Entangle, Environment, Extra Limbs, Fast Healer, Illusion, Immortality, Immunity, Improved Reflexive Immunity, Ink Cloud, Insubstantial, Invisibility, Luck Control, Lull, Matter Deflection, Mimic, Mind Control, Mire, Move Object, Movement, Nullify, Paralyzing Bite, Phantom Army of Limbs, Possession, Reflexive Immunity, Regenerative Absorption, Regenerative Absorption Plus, Screech, Shapeshift, Shimmer, Shrinking, Sleep, Snare, Suffocating Spit, Suffocation, Superior Deflection, Superior Invisibility, Telekinesis, Tongue Snare, Transform, Unseen & Unheard, Variable, Weaken');
  // Extras that come inside a ready-made power (its "Built from" line and price). c: how many, or 'r' for its rank.
  var BUILT_IN = {
    'Acidic Secretions': [{ n: 'Secondary Effect' }], 'Acidic Spit': [{ n: 'Secondary Effect' }], 'Acidic Spray': [{ n: 'Secondary Effect' }],
    'Slice': [{ n: 'Accurate', c: 1 }], 'Powerful Bite': [{ n: 'Penetrating', c: 'r' }], 'Scorpion Stinger': [{ n: 'Reach', c: 2 }]
  };
  // Every extra and flaw a power has: the ones inside it and the ones bought, counts added up.
  function allMods(pw) {
    var out = (pw.mods || []).map(function (m) { return Object.assign({}, m); });
    (BUILT_IN[pw.n] || []).forEach(function (b) {
      var c = b.c === 'r' ? Math.max(1, num(pw.r, 1)) : b.c || 1, mine = out.filter(function (m) { return m.n === b.n; })[0];
      if (!mine) out.unshift({ n: b.n, c: c, v: 1 });
      else if (b.c) mine.c = Math.max(1, num(mine.c, 1)) + c;
    });
    return out;
  }
  var MOD_IDLE = names('Affects Corporeal, Affects Insubstantial, Affects Objects, Affects Others, Alternate Effect, Attack, Contagious, Diminished Range, Extended Range, Feedback, Impervious, Incurable, Indirect, Insidious, Limited, Linked, Permanent, Reaction, Removable, Resistible, Reversible, Ricochet, Sense-Dependent, Side Effect, Sleep, Subtle, Sustained, Triggered, Increased Duration, Concentration');
  // Which of those a lasting power does play.
  var MOD_LASTS = { 'Impervious': 1, 'Permanent': 1, 'Increased Duration': 1, 'Concentration': 1 };
  // These belong on an attack. On a power that isn't one they do nothing in a fight.
  var MOD_ATTACK = names('Accurate, Alternate Resistance, Area, Grab-Based, Homing, Impervious, Inaccurate, Increased Range, Multiattack, Penetrating, Reach, Reduced Range, Secondary Effect, Selective, Split');
  var MOVE_LASTS = { 'Speed': 1, 'Super-Speed': 1, 'Flight': 1, 'Swimming': 1, 'Burrowing': 1 }, MOVE_ONCE = { 'Leaping': 1, 'Teleport': 1 };
  var STOPS = 'With this, fights can’t use the power yet.';
  function advNote(n) { return ADV_IDLE[n] ? NOFIGHT : ''; }
  // pw: the power on the sheet, when it's there already.
  function powerNote(n, pw) {
    if (POWER_IDLE[n]) return NOFIGHT;
    if (n === 'Scorpion Stinger' && pw && pw.weak === 'int') return 'In a fight, losing Intellect only makes first aid harder.';
    if (n === 'Scorpion Stinger' && pw && pw.weak === 'pre') return 'In a fight, losing Presence changes almost nothing.';
    if (n === 'Tongue Lash' && !(pw && (pw.mods || []).some(function (m) { return m.n === 'Reach'; }))) return 'It hits at arm’s length until you add the Reach extra: 5 feet for each point.';
    return '';
  }
  // An extra or flaw on one power. Nothing to add when fights can't use the power at all.
  function modNote(pw, m, cat) {
    var n = m.n, isAtk = !!cat && (cat.c === 'attack' || /Attack/.test(cat.tag));
    if (POWER_IDLE[pw.n] || PARKED[pw.n]) return '';
    var lasts = !!MOVE_LASTS[pw.n] || !!TOUGH_POWERS[pw.n] || pw.n === 'Enhanced Trait';
    if (!isAtk && !lasts && !MOVE_ONCE[pw.n] && pw.n !== 'Healing' && pw.n !== 'Regeneration') return '';
    if (n === 'Secondary Effect' && BUILT_IN[pw.n]) { if (BUILT_IN[pw.n][0].n === n) return 'This power already has it.'; }
    if (n === 'Uncontrolled' && !TOUGH_POWERS[pw.n] && pw.n !== 'Enhanced Trait') return STOPS;
    if (n === 'Grab-Based' && isAtk) return STOPS;
    if (n === 'Area' && pw.n === 'Healing') return STOPS;
    if (n === 'Increased Action') {
      var v = Math.max(1, num(m.v, 1));
      if (isAtk || pw.n === 'Healing') return v > 1 ? 'Fights play the first step: it takes your whole turn.' : '';
      if (MOVE_LASTS[pw.n] || pw.n === 'Force Field' || pw.n === 'Enhanced Trait') return v > 2 ? 'Fights play the first two steps: it takes your standard action.' : '';
      return 'Fights don’t apply this yet.';
    }
    var has = function (k) { return (pw.mods || []).some(function (x) { return x.n === k; }); };
    if (isAtk) {
      var range = ((cat.dl || {}).Range || '') + ' ' + ((cat.dl || {})['Built from'] || ''), far = /Ranged|Perception/.test(range) || has('Increased Range');
      if (n === 'Selective' && !has('Area') && !/cone|burst|line|cloud|Area/i.test(range)) return 'This only does something along with Area.';
      if (n === 'Reach' && far) return 'This only helps a close attack.';
      if (n === 'Homing' && !far) return 'This only helps a ranged attack.';
    } else if (pw.n === 'Healing' && n === 'Increased Range') return '';
    else if (pw.n === 'Healing' && (n === 'Accurate' || n === 'Inaccurate')) return has('Increased Range') ? '' : 'This only matters along with Increased Range.';
    else if (MOD_ATTACK[n] && !(n === 'Impervious' && (TOUGH_POWERS[pw.n] || pw.n === 'Enhanced Trait'))) return 'Fights don’t apply this yet.';
    if (!MOD_IDLE[n] || (lasts && MOD_LASTS[n])) return '';
    return 'Fights don’t apply this yet.';
  }
  // Everything on a sheet that a fight won't use, by name.
  function fightGaps(ch, pIx) {
    var out = [];
    (ch.adv || []).forEach(function (a) { if (advNote(a.n)) out.push(a.n); });
    (ch.powers || []).forEach(function (p) {
      var label = p.name || p.n;
      if (POWER_IDLE[p.n]) out.push(label);
      (p.mods || []).forEach(function (m) { if (modNote(p, m, pIx[p.n])) out.push(m.n + ' on ' + label); });
    });
    return out;
  }

  /* ---------- growth ---------- */
  // Points a hero has earned in play (ch.pp.earned, which only the server sets) add to the budget, and every
  // so many of them (rules.growth.every) raise the power level.
  function earnedOf(ch) { return Math.max(0, Math.floor(num(ch && ch.pp && ch.pp.earned))); }
  function levelAt(earned, rules) { return (rules.pl || 8) + Math.floor(Math.max(0, num(earned)) / ((rules.growth && rules.growth.every) || 15)); }
  function advMax(n, pl) { return n === 'Luck' ? Math.floor(pl / 2) : ADV_MAX[n] || 0; }

  /* ---------- the whole sheet ---------- */

  function blank() {
    return {
      v: 1,
      id: { hero: '', first: '', last: '', name: '', player: '', identity: 'secret', gender: '', age: '', height: '', weight: '', eyes: '', hair: '', group: '', base: '' },
      story: { mutation: '', shows: '', look: '', personality: '', backstory: '', motivation: { n: '', note: '' }, complications: [], people: [], art: '' },
      pp: { mode: '', roll: null, earned: 0 },
      ab: { str: 0, sta: 0, agl: 0, dex: 0, fgt: 0, int: 0, awe: 0, pre: 0 },
      def: { dodge: 0, parry: 0, fort: 0, will: 0 },
      sk: {}, spec: [], adv: [], powers: [], gear: [], custom: [], unarmed: '', notes: ''
    };
  }

  // Gear that used to share a name. A saved "Chain" was always priced as the armor.
  var GEAR_RENAMED = { 'Chain': 'Chain armor', 'Small': 'Small shield', 'Medium': 'Medium shield', 'Large': 'Large shield' };

  function compute(ch, rules) {
    var PL = levelAt(earnedOf(ch), rules), CAP = PL * 2;
    if (root.ANTH_RANKS_AT) root.ANTH_RANKS_AT(PL);   // some powers go as high as the hero's own level
    var pIx = index(rules.powers), mIx = index(rules.mods), aIx = index(rules.advantages), sIx = index(rules.skills), gIx = index(rules.gear);
    var ranks = root.ANTH_RANKS || {};
    var issues = [];
    function issue(lvl, step, msg, key) { var o = { lvl: lvl, step: step, msg: msg }; if (key) o.key = key; issues.push(o); }

    /* abilities, before and after powers */
    var base = {}, eff = {};
    ABIL.forEach(function (a) { base[a[0]] = num(ch.ab[a[0]]); eff[a[0]] = base[a[0]]; });
    var advR = {}; (ch.adv || []).forEach(function (a) { advR[a.n] = (advR[a.n] || 0) + Math.max(1, num(a.r, 1)); });
    (ch.adv || []).forEach(function (a) { if (PARKED[a.n]) issue('err', 'adv', a.n + ' isn’t available yet. Take it off your sheet.', 'parked'); });
    (ch.powers || []).forEach(function (p) { if (PARKED[p.n]) issue('err', 'powers', p.n + ' isn’t available yet. Take it off your sheet.', 'parked'); });

    var defBonus = { dodge: 0, parry: 0, fort: 0, will: 0, tough: 0 }, skBonus = {}, prot = 0, stealthMod = 0, toughNotes = [], quick = 0;
    // Powers that add to a defense, kept apart so a fight can switch one off (Activation, Unreliable, and so on).
    var defParts = [];
    function hasMod(pw, n) { return (pw.mods || []).some(function (x) { return x.n === n; }); }

    /* powers */
    var powers = (ch.powers || []).map(function (pw, j) {
      var cat = pIx[pw.n], id = String(pw.id || 'i' + j);                // the same id the builders use (lib/builder.js)
      if (!cat) return { pw: pw, id: id, cost: 0, missing: true };
      var pr = pricePower(pw, cat, mIx, base), r = num(pw.r, 1), m = powerModel(cat), label = pw.name || pw.n;
      if (pw.n === 'Enhanced Trait' && pw.trait) {
        var t = pw.trait.split(':');
        if (t[0] === 'ab' && eff[t[1]] !== undefined) eff[t[1]] += r;
        else if (t[0] === 'def' && defBonus[t[1]] !== undefined) {
          defBonus[t[1]] += r;
          defParts.push({ id: id, name: label, power: pw.n, def: t[1], r: r, prot: false, imp: t[1] === 'tough' && hasMod(pw, 'Impervious'), mods: pw.mods || [] });
        }
        // The skill's whole name, which for Close Combat, Ranged Combat and Expertise has its own colon ("Close Combat: Swords").
        else if (t[0] === 'sk') { var sk = pw.trait.slice(3); skBonus[sk] = (skBonus[sk] || 0) + r; }
      }
      if (pw.n === 'Scorpion Stinger' && !pw.weak) issue('todo', 'powers', label + ': choose which ability its poison weakens.');
      if ((pw.n === 'Enhanced Trait' || pw.n === 'Energy Absorption') && !pw.trait) issue('err', 'powers', label + ': choose which trait it boosts.');
      (pw.mods || []).forEach(function (x) {
        if (x.n === 'Alternate Resistance' && !x.def) issue('todo', 'powers', label + ': choose which defense resists it (Alternate Resistance).');
        if (x.n === 'Check Required' && !x.skill) issue('todo', 'powers', label + ': choose what you roll for Check Required.');
      });
      if (pw.n === 'Super-Speed') quick += 4 * r;                      // quicker to act: +4 initiative a rank
      if (BODY_POWERS[pw.n]) { eff.str += r; eff.sta += r; if (pw.n === 'Growth') { defBonus.dodge -= Math.ceil(r / 2); defBonus.parry -= Math.ceil(r / 2); stealthMod -= r; } }
      if (TOUGH_POWERS[pw.n]) {
        prot += r;
        defParts.push({ id: id, name: label, power: pw.n, def: 'tough', r: r, prot: true, imp: !!IMPERVIOUS_POWERS[pw.n] || hasMod(pw, 'Impervious'), mods: pw.mods || [] });
      }
      if (m.kind === 'form' && !num(pw.formPts)) issue('todo', 'powers', (pw.name || pw.n) + ': add up the points of the powers in your form.');
      var def = ranks[pw.n], max = def && def.max ? def.max : def && def.steps ? def.steps[def.steps.length - 1] : 20;
      if (m.kind !== 'total' && m.kind !== 'form' && r > max) issue('err', 'powers', (pw.name || pw.n) + ' only goes up to rank ' + max + '.', 'max');
      return { pw: pw, id: id, cat: cat, cost: pr.cost, per: pr.per, model: m };
    });

    /* gear */
    var epHave = 5 * (advR['Equipment'] || 0), epSpent = 0, armor = 0, armorBullets = 0, shield = 0, gearAtk = [];
    (ch.gear || []).forEach(function (g) {
      var it = gIx[g.n] || gIx[GEAR_RENAMED[g.n]]; if (!it) return;
      epSpent += it.ep;
      var m, fx = it.fx;
      // An item staff added says what it does outright.
      if (fx) {
        if (fx.t === 'armor') armor = Math.max(armor, num(fx.r));
        else if (fx.t === 'shield') shield = Math.max(shield, num(fx.r));
        else if (fx.t === 'attack') gearAtk.push({ name: g.note || it.n, eff: fx.eff, r: num(fx.r), ranged: !!fx.ranged, str: fx.eff === 'Damage' && !fx.ranged, hit: 0, crit: !!fx.crit, multi: false, from: 'gear', item: it.n });
        return;
      }
      if (it.g === 'Armor' && (m = it.d.match(/^\+(\d+) Toughness( against bullets only)?/))) {
        if (m[2]) armorBullets = Math.max(armorBullets, +m[1]); else armor = Math.max(armor, +m[1]);
      } else if (it.g === 'Shields' && (m = it.d.match(/^\+(\d+) Dodge and Parry/))) {
        shield = Math.max(shield, +m[1]);
      } else if ((m = it.d.match(/^(Damage|Affliction|Dazzle|Snare) (\d+)/))) {
        var ranged = it.g !== 'Close weapons' || / at range/.test(it.d);
        var str = m[1] === 'Damage' && (it.g === 'Close weapons' || it.n === 'Javelin');
        gearAtk.push({ name: g.note || it.n, eff: m[1], r: +m[2], ranged: ranged, str: str, hit: /\+2 to hit/.test(it.d) ? 2 : 0, crit: /crits on 19/.test(it.d), multi: /several targets/.test(it.d), from: 'gear', item: it.n });
      }
    });
    (ch.custom || []).forEach(function (c) { epSpent += Math.max(0, num(c.ep)); });
    if (epSpent > epHave) issue('err', 'gear', 'Your gear costs ' + epSpent + ' equipment points, but you have ' + epHave + '. Each rank of the Equipment advantage gives 5.');

    /* defenses */
    var defs = {};
    DEFS.forEach(function (d) {
      var bought = d[0] === 'tough' ? 0 : num(ch.def[d[0]]);
      defs[d[0]] = eff[d[2]] + bought + defBonus[d[0]];
    });
    defs.dodge += shield; defs.parry += shield;
    defs.tough += (advR['Defensive Roll'] || 0) + Math.max(prot, armor);
    if (armor && prot) toughNotes.push('Armor doesn’t stack with Protection, so only the higher counts.');
    if (armorBullets > Math.max(prot, armor)) toughNotes.push('+' + (armorBullets - Math.max(prot, armor)) + ' more against bullets.');
    // Impervious Toughness: the ranks bought with Impervious, never more than the Toughness itself.
    var imp = Math.min(defs.tough, sum(defParts.filter(function (p) { return p.def === 'tough' && p.imp; }).map(function (p) { return p.r; })));
    if (imp > 0) toughNotes.push('Impervious ' + imp + ': an attack of rank ' + Math.ceil(imp / 2) + ' or less can’t hurt you.');
    var toughCap = defs.tough + (armorBullets > Math.max(prot, armor) ? armorBullets - Math.max(prot, armor) : 0);
    var tl = toughCap > defs.tough ? toughCap + ' (with your vest, against bullets)' : toughCap;
    if (defs.dodge + toughCap > CAP) issue('err', 'def', 'Dodge ' + defs.dodge + ' + Toughness ' + tl + ' is ' + (defs.dodge + toughCap) + '. At PL ' + PL + ' it can’t go over ' + CAP + '.', 'cap:dodge');
    if (defs.parry + toughCap > CAP) issue('err', 'def', 'Parry ' + defs.parry + ' + Toughness ' + tl + ' is ' + (defs.parry + toughCap) + '. At PL ' + PL + ' it can’t go over ' + CAP + '.', 'cap:parry');
    if (defs.fort + defs.will > CAP) issue('err', 'def', 'Fortitude ' + defs.fort + ' + Will ' + defs.will + ' is ' + (defs.fort + defs.will) + '. At PL ' + PL + ' it can’t go over ' + CAP + '.', 'cap:will');

    /* skills */
    var skills = [], skRanks = 0;
    rules.skills.forEach(function (s) {
      if (SPECIALIZED[s.n]) return;
      var r = Math.max(0, num(ch.sk[s.n])), other = (skBonus[s.n] || 0) + (s.n === 'Stealth' ? stealthMod : 0);
      skRanks += r;
      skills.push({ n: s.n, ab: s.ab, abv: eff[s.ab], r: r, other: other, total: eff[s.ab] + r + other, trained: s.trained, has: r > 0 || other !== 0 });
    });
    (ch.spec || []).forEach(function (x) {
      var s = sIx[x.n]; if (!s) return;
      var r = Math.max(0, num(x.r)), key = x.n + ': ' + (x.s || '');
      skRanks += r;
      skills.push({ n: x.n, s: x.s || '', ab: s.ab, abv: eff[s.ab], r: r, other: skBonus[key] || 0, total: eff[s.ab] + r + (skBonus[key] || 0), trained: s.trained, has: true });
    });
    skills.forEach(function (s) {
      if (s.r && s.total > PL + 10) issue('err', 'skills', (s.s ? s.n + ' (' + s.s + ')' : s.n) + ' totals +' + s.total + '. At PL ' + PL + ' a skill can’t go over +' + (PL + 10) + '.', 'cap:sk:' + s.n + (s.s ? ': ' + s.s : ''));
      if (s.r && SPECIALIZED[s.n] && !s.s) issue('todo', 'skills', s.n + ': name what it covers.');
    });

    /* advantages */
    (ch.adv || []).forEach(function (a) {
      var c = aIx[a.n]; if (!c) return;
      var r = Math.max(1, num(a.r, 1));
      var top = advMax(a.n, PL);
      if (top && r > top) issue('err', 'adv', a.n + ' only goes up to rank ' + top + ' at PL ' + PL + '.', a.n === 'Luck' ? 'cap:luck' : 'max');
    });

    /* attacks */
    function combatBonus(kind, spec) {
      var skill = kind === 'close' ? 'Close Combat' : 'Ranged Combat', r = 0;
      (ch.spec || []).forEach(function (x) { if (x.n === skill && spec && x.s === spec) r = Math.max(r, num(x.r)); });
      var base = kind === 'close' ? eff.fgt + (advR['Close Attack'] || 0) : eff.dex + (advR['Ranged Attack'] || 0);
      return base + r + (spec ? skBonus[skill + ': ' + spec] || 0 : 0);
    }
    var attacks = [];
    // Improved Critical widens the critical range of one attack, named in the builder.
    var icAdv = (ch.adv || []).filter(function (x) { return x.n === 'Improved Critical'; })[0];
    var icR = icAdv ? Math.max(1, num(icAdv.r, 1)) : 0, icAtk = icAdv ? String(icAdv.atk || '') : '';
    function addAttack(a) {
      a.noRoll = !!a.noRoll;
      a.bonus = a.noRoll ? null : combatBonus(a.ranged ? 'ranged' : 'close', a.spec) + (a.hit || 0);
      a.effRank = a.r + (a.str ? eff.str : 0);
      if (a.resist === undefined) a.resist = a.eff === 'Damage' ? 'Toughness' : a.eff === 'Snare' ? 'Dodge' : a.eff === 'Dazzle' ? 'Fortitude or Will' : 'Fortitude';
      // dmg: it injures like Damage (DC 15 + rank), even when Alternate Resistance has another defense resist it.
      if (a.dmg === undefined) a.dmg = a.resist === 'Toughness';
      a.dc = a.resist ? (a.dmg ? 15 : 10) + a.effRank : null;
      a.critOn = 20 - (a.crit ? 1 : 0) - (icAtk && icAtk === a.name ? icR : 0);
      if (a.noRoll) { if (a.effRank > PL) issue('err', a.step, a.name + ': attacks with no roll to hit stop at rank ' + PL + ' (this one is ' + a.effRank + ').', 'cap:atk:' + a.name); }
      else if (a.bonus + a.effRank > CAP) issue('err', a.step, a.name + ': +' + a.bonus + ' to hit with rank ' + a.effRank + ' is ' + (a.bonus + a.effRank) + '. At PL ' + PL + ' it can’t go over ' + CAP + '.', 'cap:atk:' + a.name);
      attacks.push(a);
    }
    addAttack({ name: 'Unarmed', eff: 'Damage', r: 0, str: true, ranged: false, spec: ch.unarmed || '', step: 'abil', resist: 'Toughness' });
    powers.forEach(function (p) {
      if (!p.cat) return;
      var c = p.cat, isAtk = c.c === 'attack' || /Attack/.test(c.tag);
      if (!isAtk) return;
      var pw = p.pw, range = (c.dl.Range || '') + ' ' + (c.dl['Built from'] || ''), mods = {};
      allMods(pw).forEach(function (x) { mods[x.n] = x; });
      var ranged = /Ranged|Perception/.test(range), perception = /Perception/.test(range);
      if (mods['Increased Range']) { var n = Math.max(1, num(mods['Increased Range'].c, 1)); if (n >= 2 || ranged) perception = true; ranged = true; }
      if (mods['Reduced Range'] && ranged && !perception) ranged = false;
      var area = !!mods['Area'] || /cone|burst|line|cloud|Area/i.test(range);
      var def = ranks[pw.n], text = '';
      try { var f = def && (typeof def === 'function' ? def : def.f); text = f ? f(Math.max(1, num(pw.r, 1)))[0] : ''; } catch (e) { text = ''; }
      var res = c.dl['Resisted by'] || ((text.match(/(Toughness|Fortitude or Will|Fortitude|Will|Dodge)/) || [])[1]) || '';
      // Mental Blast is Damage that Will resists.
      var dmg = res === 'Toughness' || pw.n === 'Mental Blast';
      if (mods['Alternate Resistance'] && mods['Alternate Resistance'].def) res = mods['Alternate Resistance'].def;
      var str = pw.n === 'Damage' ? (pw.str !== false && !ranged) : /your Strength/.test(text);
      var hit = 0;
      if (mods['Accurate']) hit += 2 * Math.max(1, num(mods['Accurate'].c, 1));
      if (mods['Inaccurate']) hit -= 2 * Math.max(1, num(mods['Inaccurate'].c, 1));
      addAttack({ id: p.id, name: pw.name || pw.n, power: pw.n, eff: pw.n, r: Math.max(1, num(pw.r, 1)), str: str, ranged: ranged, noRoll: perception || area || pw.n === 'Energy Aura', area: area, hit: hit, spec: pw.spec || '', resist: res, dmg: dmg, step: 'powers' });
    });
    gearAtk.forEach(function (g) { g.step = 'gear'; g.spec = (ch.gearSpec || {})[g.item] || ''; addAttack(g); });
    if (icAdv && !attacks.some(function (a) { return a.name === icAtk; })) issue('todo', 'adv', 'Improved Critical: choose which attack it’s for.');

    /* points */
    var spent = {
      ab: 2 * sum(ABIL.map(function (a) { return base[a[0]]; })),
      pw: sum(powers.map(function (p) { return p.cost; })),
      adv: sum((ch.adv || []).map(function (a) { return Math.max(1, num(a.r, 1)); })),
      sk: Math.ceil(skRanks / 2),
      def: sum(['dodge', 'parry', 'fort', 'will'].map(function (k) { return num(ch.def[k]); }))
    };
    spent.total = spent.ab + spent.pw + spent.adv + spent.sk + spent.def;
    var budget = ch.pp.mode === 'gamble' ? (ch.pp.roll ? num(rules.gamble) + num(ch.pp.roll.a) + num(ch.pp.roll.b) : rules.safe) : rules.safe;
    var start = budget; budget += earnedOf(ch);
    var left = budget - spent.total;
    if (left < 0) issue('err', 'points', 'You’ve spent ' + spent.total + ' of ' + budget + ' points: ' + (-left) + ' too many.');
    else if (left > 0 && spent.total > 0) issue('warn', 'points', left + (left === 1 ? ' point' : ' points') + ' left to spend.');

    /* the story */
    var st = ch.story || {};
    // The real name is what the character goes by in the city, so it's required; the hero name is optional.
    var nm = namesOf(ch.id), heroName = String(ch.id.hero == null ? '' : ch.id.hero).trim(), bad;
    [['first', 'first name'], ['last', 'last name']].forEach(function (p) {
      if (!nm[p[0]]) issue('todo', 'who', 'Give your character a ' + p[1] + '.', 'name');
      else if ((bad = nameProblem(nm[p[0]], 2))) issue('err', 'who', 'Their ' + p[1] + ' ' + bad, 'name');
    });
    if (heroName && (bad = nameProblem(heroName, 2))) issue('err', 'who', 'Their hero name ' + bad, 'name');
    // The game shows the real name, and its names stop at 32 characters: first name, a space, last name.
    var whole = tidyName(nm.first) + ' ' + tidyName(nm.last);
    if (nm.first && nm.last && whole.length > NAME_MAX) issue('err', 'who', 'Their first and last name come to ' + whole.length + ' characters with the space between. The most is ' + NAME_MAX + '.', 'name');
    if (!String(st.mutation).trim()) issue('todo', 'story', 'Describe your mutation.');
    if (!st.motivation || !st.motivation.n) issue('err', 'story', 'Choose a motivation.');
    if (!(st.complications || []).filter(function (c) { return c.n; }).length) issue('err', 'story', 'Add at least one complication besides your motivation.');
    if (!ch.pp.mode) issue('todo', 'points', 'Choose Safe or Gamble.');
    else if (ch.pp.mode === 'gamble' && !ch.pp.roll) issue('todo', 'points', 'Make your Gamble roll. Until then you’re planning on ' + rules.safe + '.');

    var gaps = fightGaps(ch, pIx);
    if (gaps.length) issue('warn', 'review', 'Fights can’t use everything on this sheet yet: ' + gaps.join(', ') + '. You can keep them, and they still count in roleplay.', 'fights');

    var init = eff.agl + 4 * (advR['Improved Initiative'] || 0) + quick;
    var order = { err: 0, todo: 1, warn: 2, note: 3 };
    issues.sort(function (a, b) { return order[a.lvl] - order[b.lvl]; });

    return {
      pl: PL, budget: budget, start: start, earned: earnedOf(ch), spent: spent, left: left, base: base, ab: eff, defs: defs, toughNotes: toughNotes,
      prot: prot, armor: armor, bullets: toughCap - defs.tough, imp: imp, defParts: defParts,
      init: init, skills: skills, skRanks: skRanks, attacks: attacks, powers: powers,
      ep: { have: epHave, spent: epSpent }, issues: issues,
      ok: !issues.some(function (i) { return i.lvl === 'err' || i.lvl === 'todo'; })
    };
  }

  // One line describing a power, the way a sheet writes it.
  function powerLine(p, rules) {
    var pw = p.pw, c = p.cat; if (!c) return pw.n;
    var m = p.model, bits = [];
    var core = m.kind === 'total' ? pw.n : m.kind === 'form' ? pw.n + ' (' + num(pw.formPts) + ' points of powers)' : pw.n + ' ' + num(pw.r, 1);
    if (pw.trait) core += ' (' + traitLabel(pw.trait) + ')';
    if (pw.n === 'Scorpion Stinger' && pw.weak) core += ' (weakens ' + traitLabel('ab:' + pw.weak) + ')';
    (pw.mods || []).forEach(function (x) {
      var md = index(rules.mods)[x.n]; if (!md) return;
      var mm = modModel(md), cnt = mm.each && num(x.c, 1) > 1 ? ' ' + num(x.c, 1) : '';
      var pick = x.n === 'Alternate Resistance' && x.def ? ' (' + x.def + ')' : x.n === 'Check Required' && x.skill ? ' (' + x.skill + ')' : '';
      bits.push((md.k === 'flaw' ? '− ' : '+ ') + x.n + cnt + pick + (x.note ? ': ' + x.note : ''));
    });
    return core + (bits.length ? '; ' + bits.join(', ') : '');
  }

  function traitLabel(t) {
    var p = String(t).split(':'), k = p[1];
    if (p[0] === 'ab') { for (var i = 0; i < ABIL.length; i++) if (ABIL[i][0] === k) return ABIL[i][1]; }
    if (p[0] === 'def') { for (var j = 0; j < DEFS.length; j++) if (DEFS[j][0] === k) return DEFS[j][1]; }
    return k;
  }

  /* ---------- names ----------
     A real name is a first and a last name; the hero name is one box. Letters, spaces, hyphens and apostrophes.
     Only lazy typing is tidied: all small letters or ALL CAPITALS gets proper capitals. Mixed capitals are left alone. */
  var LETTER = /\p{L}/u, NAME_OK = /^[\p{L}\p{M} '’-]*$/u;
  function tidyName(s) {
    s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    if (!LETTER.test(s)) return s;
    if (s !== s.toLowerCase() && s !== s.toUpperCase()) return s;
    return s.toLowerCase().replace(/(^|[ '’-])(\p{L})/gu, function (m, a, b) { return a + b.toUpperCase(); });
  }
  // What's wrong with a name, as the end of a sentence, or '' when it's fine.
  function nameProblem(s, min) {
    s = String(s == null ? '' : s);
    if (!NAME_OK.test(s)) return 'can only have letters, spaces, hyphens and apostrophes.';
    if ((s.match(/\p{L}/gu) || []).length < min) return 'needs at least ' + min + ' letters.';
    return '';
  }
  // First and last name. A sheet from before there were two boxes has one name: it splits at its first space.
  function namesOf(id) {
    id = id || {};
    var f = String(id.first == null ? '' : id.first).trim(), l = String(id.last == null ? '' : id.last).trim();
    if (!f && !l && id.name) { var n = String(id.name).replace(/\s+/g, ' ').trim(), i = n.indexOf(' '); f = i < 0 ? n : n.slice(0, i); l = i < 0 ? '' : n.slice(i + 1); }
    return { first: f, last: l };
  }
  // Put a sheet's names in order: both boxes filled from an old single name, tidied, and id.name kept as the two together.
  function cleanNames(id, tidy) {
    if (!id || typeof id !== 'object') return id;
    var n = namesOf(id);
    id.first = tidy === false ? n.first : tidyName(n.first);
    id.last = tidy === false ? n.last : tidyName(n.last);
    if (tidy !== false) id.hero = tidyName(id.hero);
    id.name = (id.first + ' ' + id.last).trim();
    return id;
  }

  root.ANTH_SHEET = {
    tidyName: tidyName, nameProblem: nameProblem, namesOf: namesOf, cleanNames: cleanNames,
    ABIL: ABIL, DEFS: DEFS, SPECIALIZED: SPECIALIZED, PARKED: PARKED, advMax: advMax, levelAt: levelAt,
    allMods: allMods, advNote: advNote, powerNote: powerNote, modNote: modNote,
    blank: blank, compute: compute, powerModel: powerModel, modModel: modModel,
    pricePower: pricePower, powerLine: powerLine, traitLabel: traitLabel, index: index
  };
})(typeof self !== 'undefined' ? self : globalThis);
