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

  /* ---------- hiding, and what finds it ---------- */
  // What a power that hides its owner keeps them hidden from, a step at a time: [ranks, words, what]. what says how much of each
  // sense that many ranks fool, {sight, hear, smell}: 1 the ordinary kind, 2 every kind. hazy: people see them, only not clearly.
  // blend: it stops while they move fast. A fight (lib/battle.js) and the bar in the game (lib/hero-bar.js) play the steps.
  var SIGHT = [2, 'ordinary sight', { sight: 1 }], EYES = [4, 'every kind of sight', { sight: 2 }];
  var HIDES = {
    'Shimmer': { steps: [SIGHT, EYES], hazy: true }, 'Chameleon': { steps: [SIGHT, EYES], blend: true }, 'Invisibility': { steps: [SIGHT, EYES] },
    'Unseen & Unheard': { steps: [SIGHT, [3, 'ordinary sight and hearing', { sight: 1, hear: 1 }]] },
    'Superior Invisibility': { steps: [SIGHT, EYES, [6, 'every kind of sight and hearing', { sight: 2, hear: 2 }]] }
  };
  // Concealment hides its owner from what the player picks: [key, name, [[words, ranks] for each level]].
  var HIDE_FROM = [
    ['sight', 'Sight', [['ordinary sight', 2], ['every kind of sight', 4]]],
    ['hear', 'Hearing', [['ordinary hearing', 1], ['every kind of hearing', 2]]],
    ['smell', 'Smell', [['smell', 2]]]
  ];
  // What the Senses power can add: [key, name, ranks, how many times at most, what it does]. The prices are the rulebook's.
  var SENSES = [
    ['lowlight', 'Low-light vision', 1, 1, 'Dim light is as good as daylight to you.'],
    ['dark', 'Darkvision', 2, 1, 'See in complete darkness.'],
    ['infra', 'Infravision', 1, 1, 'See heat. Someone hidden from ordinary sight still shows up.'],
    ['ultra', 'Ultravision', 1, 1, 'See ultraviolet light. Starlight is enough, and someone hidden from ordinary sight still shows up.'],
    ['xray', 'X-ray vision', 4, 1, 'See through walls and whatever else is in the way.'],
    ['radius', 'All-around sight', 1, 1, 'See behind you as well as in front.'],
    ['farsight', 'Extended sight', 1, 5, 'See ten times as far, each time you take it.'],
    ['micro', 'Microscopic vision', 1, 4, 'See dust up close, then cells, then molecules, then atoms.'],
    ['rapid', 'Rapid sight', 1, 5, 'Read and take things in ten times as fast, each time you take it.'],
    ['aimhear', 'Accurate hearing', 2, 1, 'Know exactly where a sound comes from. You can fight someone you only hear.'],
    ['farhear', 'Extended hearing', 1, 5, 'Hear ten times as far, each time you take it.'],
    ['ultrahear', 'Ultra-hearing', 1, 1, 'Hear dog whistles, ultrasound and other sounds nobody else can.'],
    ['radio', 'Radio hearing', 1, 1, 'Listen in on radio, television and phone signals.'],
    ['scent', 'Acute smell', 1, 1, 'Tell people and things apart by scent.'],
    ['aimsmell', 'Accurate smell', 2, 1, 'Know exactly where a scent comes from. You can fight someone you only smell.'],
    ['track', 'Tracking', 1, 2, 'Follow a trail with one of your senses. Take it twice to do it at full speed.'],
    ['danger', 'Danger sense', 1, 1, 'Feel it coming just before something bad happens to you.'],
    ['detect', 'Detect', 1, 2, 'Sense one kind of thing up close, like metal or mutants. Take it twice to sense it from afar.'],
    ['aware', 'Awareness', 1, 1, 'Sense it when one kind of power is used near you.'],
    ['analyze', 'Analytical sense', 1, 2, 'Read exact details with one sense, like what something is made of. Take it twice for all of sight, hearing or smell.'],
    ['direction', 'Direction sense', 1, 1, 'Always know which way is north, and the way back.'],
    ['distance', 'Distance sense', 1, 1, 'Judge any distance exactly.'],
    ['time', 'Time sense', 1, 1, 'Always know what time it is, to the second.'],
    ['link', 'Communication link', 1, 5, 'Talk mind to mind with one person, however far away. Take it again for another person.'],
    ['illusion', 'See through illusions', 2, 1, 'One of your senses isn’t fooled by illusions.'],
    ['reveal', 'See the hidden', 5, 1, 'Nobody can hide from you with a power.'],
    ['past', 'Postcognition', 4, 1, 'See what happened in a place before you got there.'],
    ['future', 'Precognition', 4, 1, 'Catch glimpses of what may happen.'],
    ['other', 'Something else', 1, 20, 'A sense that isn’t listed. Say what it is, and staff check how many ranks it takes.', 'What it is']
  ];
  // The ways to get around the Movement power can add, the same way. Some need a word from the player: the last part is the
  // question, for every rank of it or by rank. The prices are the rulebook's.
  var WAYS = [
    ['wall', 'Wall-crawling', 1, 2, 'Climb walls and ceilings without a roll, at half your walking speed. You’re easier to hit up there. Take it twice to climb at full speed and be no easier to hit.'],
    ['fall', 'Safe fall', 1, 1, 'Land unhurt from any height, as long as you can still act.'],
    ['slither', 'Slithering', 1, 1, 'Crawl as fast as you walk, and fight just as well lying down.'],
    ['swing', 'Swinging', 1, 1, 'Swing through the air on a line as fast as you run, wherever there’s something to hang from.'],
    ['water', 'Water-walking', 1, 2, 'Walk on water as if it were solid. Fall over and you sink. Take it twice to lie down on it too.'],
    ['sure', 'Sure-footed', 1, 4, 'Rubble, crowds and other rough ground slow you down one step less, each time you take it.'],
    ['permeate', 'Permeate', 1, 3, 'Pass through walls and other solid things at a quarter of your speed, holding your breath inside. Take it twice for half speed, three times for full speed.'],
    ['adapt', 'Environmental adaptation', 1, 5, 'Move and act normally in one kind of place, like underwater or weightless. It doesn’t let you breathe there. Take it again for another place.', 'Which places'],
    ['track', 'Trackless', 1, 6, 'Leave no trail anyone could see. Take it again to hide your trail from another sense, like smell.', { 2: 'Which sense besides sight', 3: 'Which senses besides sight', 4: 'Which senses besides sight', 5: 'Which senses besides sight', 6: 'Which senses besides sight' }],
    ['space', 'Space travel', 1, 3, 'Fly from planet to planet. Take it twice to reach other stars, three times for the far ones. Staff decide what’s out there.'],
    ['dimension', 'Dimension travel', 1, 3, 'Step into one other dimension and back. Take it twice for a whole group of them, three times for any. Staff decide what’s there.', { 1: 'Which one', 2: 'Which group' }],
    ['time', 'Time travel', 1, 3, 'Travel between now and one other time. Take it twice for all of the past or all of the future, three times for any time. Staff decide when it works.', { 1: 'Which time', 2: 'The past or the future' }]
  ];
  // What an Immunity can be against, the same way. The prices are the rulebook's.
  var IMMUNE = [
    ['drown', 'Drowning', 1, 1, 'Breathe under water as if it were air.'],
    ['breathe', 'Suffocation', 2, 1, 'You never need to breathe, under water or anywhere else. An attack that takes people’s air does nothing to you.'],
    ['cold', 'Cold weather', 1, 1, 'Freezing places don’t bother you. An attack made of ice still hurts.'],
    ['heat', 'Hot weather', 1, 1, 'Burning hot places don’t bother you. An attack made of fire still hurts.'],
    ['pressure', 'High pressure', 1, 1, 'The weight of the deep sea doesn’t bother you.'],
    ['radiation', 'Radiation', 1, 1, 'Places full of radiation don’t make you sick. An attack made of it still hurts.'],
    ['vacuum', 'Vacuum', 1, 1, 'Empty space doesn’t harm you. It has no air, though.'],
    ['poison', 'Poison', 1, 1, 'Poison does nothing to you.'],
    ['disease', 'Disease', 1, 1, 'You never get sick.'],
    ['hunger', 'Hunger and thirst', 1, 1, 'You never need to eat or drink.'],
    ['sleep', 'Sleep', 1, 1, 'You never need to sleep. A power can still put you to sleep.'],
    ['aging', 'Aging', 1, 1, 'You don’t get any older.'],
    ['life', 'Life support', 10, 1, 'All of these in one: suffocation, cold, heat, high pressure, radiation, vacuum, poison, disease, hunger and thirst.'],
    ['fall', 'Falling', 5, 1, 'No fall hurts you, from any height.'],
    ['damage', 'One kind of damage', 5, 4, 'Damage of one kind does nothing to you, like fire, electricity or bullets. Take it again for another kind.', 'Which kinds of damage'],
    ['crit', 'Critical hits', 2, 1, 'A critical hit on you is only an ordinary hit.'],
    ['held', 'Being held', 5, 1, 'Nobody can grab you, tie you up or snare you.'],
    ['senses', 'Attacks on your senses', 5, 1, 'Nothing can blind or deafen you.'],
    ['tired', 'Being tired out', 5, 1, 'No power can wear you out.'],
    ['emotion', 'Emotion powers', 5, 1, 'No power can make you feel something, like fear or love.'],
    ['changed', 'Being transformed', 5, 1, 'No power can turn you into something else.'],
    ['talk', 'Being talked round', 5, 1, 'Lies, threats and sweet talk don’t work on you.'],
    ['rare', 'Something rare', 1, 5, 'Nothing about one rare thing can harm you, like the powers of your own family. Take it again for another.', 'What it is'],
    ['uncommon', 'Something uncommon', 2, 5, 'Nothing about one uncommon thing can harm you, like chemicals or gravity. Take it again for another.', 'What it is'],
    ['common', 'Something common', 10, 3, 'Nothing about one common thing can harm you, like cold or electricity, whatever somebody does with it. Take it again for another.', 'What it is'],
    ['vast', 'Something very common', 20, 2, 'Nothing about one very common thing can harm you, like every kind of energy or every blunt hit. Take it again for another.', 'What it is'],
    ['fort', 'Everything Fortitude resists', 30, 1, 'Nothing you’d roll Fortitude against does anything to you.'],
    ['will', 'Everything Will resists', 30, 1, 'Nothing you’d roll Will against does anything to you.']
  ];
  // What the game plays of those: fall (falls), air (running out of it under water), and in fights choke (an attack that takes
  // it), poison, crit, held (whatever they'd have to break out of), senses and fort (whatever that resists).
  var PROOF = { drown: ['air'], breathe: ['air', 'choke'], poison: ['poison'], life: ['air', 'choke', 'poison'], fall: ['fall'], crit: ['crit'], held: ['held'], senses: ['senses'], fort: ['fort', 'air'] };
  // The powers made of picks off a list. of: the list. at: where a sheet keeps them, and notes: what the player wrote down for
  // them. head, tab and add: what the builders call it. none, more and miss: nothing picked yet, how growth adds one, and no
  // such thing on the list. fights: 1 a fight plays it, 0 it can't yet. The rest never matter in one.
  var LISTS = {
    'Senses': { of: SENSES, at: 'senses', head: 'What you can sense', tab: 'Senses', add: 'Add a sense', none: 'Choose what you can sense.', more: 'To add a sense', miss: 'There’s no sense called that.' },
    'Movement': { of: WAYS, at: 'ways', notes: 'wayNotes', head: 'How you get around', tab: 'Ways to move', add: 'Add a way to move', none: 'Choose how you get around.', more: 'To add another way to move', miss: 'There’s no way to move called that.',
      fights: { wall: 1, fall: 1, slither: 1, swing: 0, water: 0, sure: 0, permeate: 0, adapt: 0 } },
    'Immunity': { of: IMMUNE, at: 'immune', notes: 'immuneNotes', head: 'What can’t hurt you', tab: 'Immunities', add: 'Add an immunity', none: 'Choose what can’t hurt you.', more: 'To add another immunity', miss: 'There’s no immunity called that.',
      fights: { fall: 1, breathe: 1, life: 1, poison: 1, crit: 1, held: 1, senses: 1, fort: 1, damage: 0, tired: 0, emotion: 0, changed: 0, talk: 0, rare: 0, uncommon: 0, common: 0, vast: 0, will: 0 } }
  };
  // Powers whose rank is what the player picked for them.
  function byPicks(n) { return n === 'Concealment' || !!LISTS[n]; }
  function levelOf(v, top) { return Math.max(0, Math.min(top, Math.floor(num(v)))); }
  // The ranks those picks come to. 0 when nothing is picked yet.
  function pickRanks(pw) {
    if (pw.n === 'Concealment') return sum(HIDE_FROM.map(function (k) { var v = levelOf(pw[k[0]], k[2].length); return v ? k[2][v - 1][1] : 0; }));
    var list = LISTS[pw.n]; return sum(list.of.map(function (s) { return s[2] * levelOf((pw[list.at] || {})[s[0]], s[3]); }));
  }
  // What a player writes down for one pick: where the sheet keeps it, as a path, and the words.
  function noteAt(pw, k) { return pw.n === 'Senses' ? 'senseNote' : LISTS[pw.n].notes + '/' + k; }
  function noteOf(pw, k) { return String((pw.n === 'Senses' ? k === 'other' && pw.senseNote : (pw[LISTS[pw.n].notes] || {})[k]) || ''); }
  function setNote(pw, k, text) { var at = LISTS[pw.n].notes; if (!at) pw.senseNote = text; else { pw[at] = Object.assign({}, pw[at]); pw[at][k] = text; } }
  // Those picks for the builders: [{k, n, d, now, most, says, next, ranks}]. now: how many times it's taken, or how far it goes.
  // says: what it gives now. next and ranks: what one more would give and cost, 0 ranks when there's no more. From a list also
  // each (ranks a time), ask (what to write down for it, at what it's at now), asks (the same after one more), at and note
  // (where that's kept, and what it says) and idle (what fights can't do with it).
  function picksOf(pw) {
    if (pw.n === 'Concealment') return HIDE_FROM.map(function (k) {
      var v = levelOf(pw[k[0]], k[2].length), had = v ? k[2][v - 1] : ['', 0], more = k[2][v];
      return { k: k[0], n: k[1], d: '', now: v, most: k[2].length, says: had[0], next: more ? more[0] : '', ranks: more ? more[1] - had[1] : 0 };
    });
    var list = LISTS[pw.n], asked = function (s, v) { return !v || !s[5] ? '' : typeof s[5] === 'string' ? s[5] : s[5][v] || ''; };
    return list.of.map(function (s) {
      var v = levelOf((pw[list.at] || {})[s[0]], s[3]);
      return { k: s[0], n: s[1], d: s[4], now: v, most: s[3], says: v ? s[1] : '', next: v < s[3] ? s[1] : '', ranks: v < s[3] ? s[2] : 0,
        each: s[2], ask: asked(s, v), asks: v < s[3] ? asked(s, v + 1) : '', at: noteAt(pw, s[0]), note: noteOf(pw, s[0]), idle: (list.fights || {})[s[0]] === 0 ? NOFIGHT : '' };
    });
  }
  // Set one of them. The power's rank follows.
  function setPick(pw, k, v) {
    var x = picksOf(pw).filter(function (y) { return y.k === k; })[0], list = LISTS[pw.n]; if (!x) return;
    v = levelOf(v, x.most);
    if (!list) pw[k] = v;
    else {
      pw[list.at] = Object.assign({}, pw[list.at]); if (v) pw[list.at][k] = v; else delete pw[list.at][k];
      if (pw.n === 'Senses') { if (k === 'other' && !v) delete pw.senseNote; }
      else { pw[list.notes] = Object.assign({}, pw[list.notes]); if (!picksOf(pw).filter(function (y) { return y.k === k; })[0].ask) delete pw[list.notes][k]; }
    }
    pw.r = Math.max(1, pickRanks(pw));
  }
  // One line on what those picks come to.
  function pickSays(pw) {
    if (!pickRanks(pw)) return pw.n === 'Concealment' ? 'Choose what it hides you from.' : LISTS[pw.n].none;
    if (pw.n === 'Movement' || pw.n === 'Immunity') { var w = sensesOf(pw).join(', '); return w[0].toUpperCase() + w.slice(1) + '.'; }
    if (pw.n !== 'Concealment') return pickRanks(pw) + (pickRanks(pw) === 1 ? ' rank' : ' ranks') + ' of extra senses.';
    var s = hideOf(pw).steps; return 'Hides you from ' + s[s.length - 1][1] + '.';
  }
  // The ways a Movement power gives with so many ranks of it: {wall: 2, fall: 1}. With fewer ranks than were bought, the ones
  // furthest down the list go first. n left out: all of them.
  function waysAt(pw, n) {
    var out = {}, left = n === undefined ? Infinity : num(n);
    if (pw.n === 'Movement') picksOf(pw).forEach(function (x) { var v = Math.min(x.now, Math.max(0, left)); left -= x.now; if (v > 0) out[x.k] = v; });
    return out;
  }
  // Does a fight play any of the picks on a power?
  function wayFights(pw) { var plays = (LISTS[pw.n] || {}).fights; return !!plays && picksOf(pw).some(function (x) { return x.now && plays[x.k] === 1; }); }
  // What an Immunity keeps from its owner that the game plays: {fall, air, ...} (see PROOF). It has to be on all the time, so
  // one with a flaw that means switching it on, or that's only for others, keeps nothing from them yet.
  function heldBack(m) { return !!NEEDS_SWITCH[m.n] || (m.n === 'Affects Others' && !num(m.v)); }
  function proofOf(pw) {
    var out = {};
    if (pw.n === 'Immunity' && !(pw.mods || []).some(heldBack)) picksOf(pw).forEach(function (x) { if (x.now) (PROOF[x.k] || []).forEach(function (k) { out[k] = true; }); });
    return out;
  }
  // What a version of a power is called in a list: its price, and for a hiding power what that price hides them from.
  function versionName(n, tot) { var h = hideOf({ n: n, tot: tot }); return tot + ' PP' + (h ? ', from ' + h.steps[h.steps.length - 1][1] : ''); }
  // How a new one starts, before the player picks: Concealment hides from ordinary sight.
  function firstPicks(pw) { if (pw.n === 'Concealment') setPick(pw, 'sight', 1); else if (LISTS[pw.n]) { pw[LISTS[pw.n].at] = {}; pw.r = 1; } return pw; }
  // What a Concealment hides its owner from. A sheet from before there were picks has only its ranks: sight comes first.
  function hidFrom(pw) {
    var p = {}, r = num(pw.r, 1), any = pickRanks(pw) > 0;
    HIDE_FROM.forEach(function (k) {
      var v = any ? levelOf(pw[k[0]], k[2].length) : k[2].filter(function (l) { return l[1] <= r; }).length;
      p[k[0]] = v; if (!any && v) r -= k[2][v - 1][1];
    });
    return p;
  }
  function listed(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  // The steps of a power that hides its owner (see HIDES), or null for any other power.
  function hideOf(pw) {
    if (pw.n !== 'Concealment') return !HIDES[pw.n] ? null : pw.n === 'Invisibility' && num(pw.tot) !== 8 ? { steps: [SIGHT] } : HIDES[pw.n];
    var p = hidFrom(pw), steps = [], n = 0, words = [], what = {};
    HIDE_FROM.forEach(function (k) {
      for (var v = 1; v <= p[k[0]]; v++) {
        what = Object.assign({}, what); what[k[0]] = v;
        steps.push([n + k[2][v - 1][1], listed(words.concat(k[2][v - 1][0])), what]);
      }
      if (p[k[0]]) { n += k[2][p[k[0]] - 1][1]; words = words.concat(k[2][p[k[0]] - 1][0]); }
    });
    return steps.length ? { steps: steps } : null;
  }
  // What was picked off a power's list, in words: the senses, the ways to get around or the immunities it gives.
  function sensesOf(pw) {
    return picksOf(pw).filter(function (x) { return x.now; }).map(function (x) {
      var note = x.note.trim();
      return x.k === 'other' ? note || 'something else' : (/^X-/.test(x.n) ? x.n : x.n[0].toLowerCase() + x.n.slice(1)) + (x.now > 1 ? ' ' + x.now : '') + (x.ask && note ? ' (' + note + ')' : '');
    });
  }
  // The senses that show their owner somebody hidden, in a fight against another player.
  var FINDERS = { infra: 'heat', ultra: 'heat', aimhear: 'ears', aimsmell: 'nose', reveal: 'all' };
  function findsOf(pw) {
    var out = {}, got = (pw.n === 'Senses' && pw.senses) || {};
    Object.keys(FINDERS).forEach(function (k) { if (num(got[k]) > 0) out[FINDERS[k]] = true; });
    return out;
  }
  // Precise Attack: each rank ignores one of these, and four ranks ignore them all. The advantage's note lists the picks.
  var PRECISE = ['Close • cover', 'Close • concealment', 'Ranged • cover', 'Ranged • concealment'];
  function preciseOf(a) {
    var r = Math.max(1, num(a && a.r, 1)), said = String((a && a.note) || '').toLowerCase();
    return r >= 4 ? PRECISE.slice() : PRECISE.filter(function (p) { return said.indexOf(p.toLowerCase()) >= 0; }).slice(0, r);
  }
  // Every way to pick for so many ranks, as the note would say it. Four ranks leave nothing to pick.
  function preciseSets(r) {
    var sets = [[]];
    PRECISE.forEach(function (p) { sets = sets.concat(sets.map(function (s) { return s.concat(p); })); });
    return r >= 4 ? [] : sets.filter(function (s) { return s.length === r; }).map(function (s) { return s.join(', '); });
  }

  /* ---------- attacks that leave a condition instead of an injury ---------- */
  // The rulebook's Affliction, and the powers made out of it. Each has two or three steps, every one worse than the last, and a
  // step is one condition or two. What they do in a fight is in lib/battle.js; here is what they're called and how to say it.
  var CONDS = {
    dazed: ['Dazed', 'one action a turn'], entranced: ['Entranced', 'they just stare, until somebody threatens them'], fatigued: ['Fatigued', 'half speed'],
    hindered: ['Hindered', 'half speed'], impaired: ['Impaired', '−2 on every roll'], vulnerable: ['Vulnerable', 'easier to hit: Dodge and Parry halved'],
    compelled: ['Compelled', 'one action, against their own side'], defenseless: ['Defenseless', 'anybody can hit them'], disabled: ['Disabled', '−5 on every roll'],
    exhausted: ['Exhausted', 'half speed and −2 on every roll'], immobile: ['Immobile', 'stuck on the spot'], prone: ['Prone', 'knocked to the ground'], stunned: ['Stunned', 'they lose their turns'],
    asleep: ['Asleep', 'out until something wakes them'], controlled: ['Controlled', 'they fight for you'], incapacitated: ['Incapacitated', 'out cold'],
    paralyzed: ['Paralyzed', 'can’t move a muscle'], unaware: ['Unaware', 'they notice nothing around them']
  };
  // The same three steps when they go for one sense.
  var DULLED = { sight: ['Dazzled', 'Nearly blind', 'Blind'], hear: ['Half deaf', 'Nearly deaf', 'Deaf'], smell: ['Half nose-blind', 'Nearly nose-blind', 'Nose-blind'] };
  var SENSE_NAMES = [['sight', 'Sight'], ['hear', 'Hearing'], ['smell', 'Smell']];
  // first: the defense that resists the hit. later: what they shake it off with afterwards, when that's another one ("break": by
  // breaking loose or slipping out). more: "cumulative" (another hit adds up) or "progressive" (it gets worse every time they
  // fail to shake it off). ask: what the player picks when they buy it.
  var SAPPED = [['impaired'], ['disabled'], ['unaware']], BOUND = [['hindered', 'vulnerable'], ['immobile', 'defenseless']], CHOKED = [['dazed'], ['stunned'], ['incapacitated']], RULED = [['dazed'], ['compelled'], ['controlled']];
  var HOLDS = {
    'Affliction': { ask: ['resist', 'step1', 'step2', 'step3'] },
    'Dazzle': { ask: ['sense', 'resist'], steps: SAPPED, more: 'cumulative' },
    'Snare': { first: 'Dodge', later: 'break', steps: BOUND, more: 'cumulative' },
    'Sleep': { first: 'Fortitude', steps: [['fatigued'], ['exhausted'], ['asleep']] },
    'Suffocation': { first: 'Fortitude', steps: CHOKED, more: 'progressive', air: true },
    'Mind Control': { first: 'Will', steps: RULED, more: 'cumulative' },
    'Paralyzing Bite': { first: 'Fortitude', steps: [['hindered'], ['immobile'], ['paralyzed']], more: 'cumulative' },
    'Entangle': { first: 'Dodge', later: 'break', steps: BOUND, more: 'cumulative' },
    'Mire': { first: 'Dodge', later: 'break', steps: BOUND, more: 'cumulative' },
    'Lull': { first: 'Will', steps: CHOKED },
    'Screech': { first: 'Fortitude', steps: SAPPED, sense: 'hear', more: 'cumulative' },
    'Suffocating Spit': { first: 'Dodge', later: 'Fortitude', steps: CHOKED, more: 'progressive', air: true },
    'Possession': { first: 'Will', steps: RULED, more: 'cumulative' }
  };
  // Gear of the same kinds: pepper spray goes for the eyes, and a shock dazes, then stuns, then knocks out.
  var GEAR_HOLDS = { 'Dazzle': { sense: 'sight', resist: 'Fortitude' }, 'Affliction': { resist: 'Fortitude', step1: 'dazed', step2: 'stunned', step3: 'incapacitated' }, 'Snare': {} };
  // The choices some attacks need before a fight can play them, and where the sheet keeps each: what the builders call it, the
  // options, and what's still to do without it.
  function condPicks(s) { return s.split(' ').map(function (k) { return [k, CONDS[k][0] + ' · ' + CONDS[k][1]]; }); }
  var ASKS = {
    weak: { n: 'The poison weakens', none: 'Choose an ability', todo: 'choose which ability its poison weakens.', of: ABIL },
    sense: { n: 'The sense it goes for', none: 'Choose a sense', todo: 'choose which sense it goes for.', of: SENSE_NAMES },
    resist: { n: 'They resist it with', none: 'Choose a defense', todo: 'choose which defense resists it.', of: [['Fortitude', 'Fortitude'], ['Will', 'Will']] },
    step1: { n: 'First step', none: 'Choose what it does', todo: 'choose what its first step does.', of: condPicks('dazed entranced fatigued hindered impaired vulnerable') },
    step2: { n: 'Second step', none: 'Choose what it does', todo: 'choose what its second step does.', of: condPicks('compelled defenseless disabled exhausted immobile prone stunned') },
    step3: { n: 'Third step', none: 'Choose what it does', todo: 'choose what its third step does.', of: condPicks('asleep controlled incapacitated paralyzed unaware') }
  };
  // Those choices for one power: [{k, n, options, value, todo}]. value and todo: what's picked, or what still has to be said.
  function asksOf(pw) {
    return (pw.n === 'Scorpion Stinger' ? ['weak'] : (HOLDS[pw.n] || {}).ask || []).map(function (k) {
      var a = ASKS[k], v = a.of.some(function (o) { return o[0] === pw[k]; }) ? pw[k] : '';
      return { k: k, n: a.n, options: [['', a.none]].concat(a.of), value: v, todo: v ? '' : a.todo };
    });
  }
  // What an attack leaves behind: {first, later, steps, more, sense, air (it takes theirs)}, the defenses by name. Null for one that injures, and for one
  // whose player hasn't picked everything yet. Alternate Resistance only changes the first roll.
  function holdsOf(pw) {
    var h = HOLDS[pw.n]; if (!h || asksOf(pw).some(function (a) { return a.todo; })) return null;
    var alt = (pw.mods || []).filter(function (m) { return m.n === 'Alternate Resistance' && m.def; })[0], own = h.first || pw.resist;
    return { first: alt ? alt.def : own, later: h.later || own, steps: h.steps || [[pw.step1], [pw.step2], [pw.step3]], more: h.more || null, sense: h.sense || pw.sense || null, air: !!h.air };
  }
  // One step in words: "Immobile and Defenseless", or "Nearly blind".
  function stepSays(h, i) { return h.sense ? DULLED[h.sense][i] : listed(h.steps[i].map(function (c) { return CONDS[c][0]; })); }
  function holdSays(h) { return h.steps.map(function (s, i) { return i ? stepSays(h, i).toLowerCase() : stepSays(h, i); }).join(', then '); }

  /* ---------- what a fight can't use yet ---------- */
  // Traits the rules give something to do in a fight, that the battler (lib/battle.js) doesn't play yet. Both
  // builders show it beside the trait, so nobody spends points on one unknowingly. It never stops a sheet.
  // Traits that only ever matter outside a fight (Contacts, Languages, Senses...) aren't listed. When the
  // battler learns one, take it off here. Leadership and Teamwork: the fight code has them ("lead" and
  // "aid"), but the game has no button for either yet. Take them off when it does.
  function names(s) { var o = {}; s.split(', ').forEach(function (n) { o[n] = 1; }); return o; }
  var NOFIGHT = 'Fights can’t use this yet.';
  var ADV_IDLE = names('Agile Feint, Chokehold, Daze, Extraordinary Effort, Fascinate, Fast Grab, Favored Environment, Fearless, Grabbing Finesse, Improved Aim, Improved Defense, Improved Disarm, Improved Grab, Improved Hold, Improved Smash, Improved Trip, Improvised Weapon, Inspire, Interpose, Leadership, Prone Fighting, Quick Draw, Redirect, Second Chance, Seize Initiative, Set-up, Startle, Taunt, Teamwork, Throwing Mastery, Ultimate Effort, Uncanny Dodge, Weapon Bind, Weapon Break');
  var POWER_IDLE = names('Alternate Form, Appendage Grab, Cold Aura, Create, Damage Berserker, Damage Berserker Plus, Deflect, Diseased Bite, Element Control, Elongation, Energy Absorption, Energy Aura, Energy Deflection, Environment, Extra Limbs, Fast Healer, Illusion, Immortality, Improved Reflexive Immunity, Ink Cloud, Insubstantial, Luck Control, Matter Deflection, Mimic, Move Object, Nullify, Phantom Army of Limbs, Reflexive Immunity, Regenerative Absorption, Regenerative Absorption Plus, Shapeshift, Shrinking, Superior Deflection, Telekinesis, Tongue Snare, Transform, Variable, Weaken');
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
  var MOVE_LASTS = { 'Speed': 1, 'Super-Speed': 1, 'Flight': 1, 'Swimming': 1, 'Burrowing': 1, 'Movement': 1 }, MOVE_ONCE = { 'Leaping': 1, 'Teleport': 1 };
  var NEEDS_SWITCH = names('Activation, Attack, Check Required, Concentration, Distracting, Fades, Tiring, Uncontrolled, Unreliable');
  var STOPS = 'With this, fights can’t use the power yet.', STOPS_IT = 'With this, the game can’t use the power yet.';
  // a: the advantage on the sheet, when it's there already.
  function advNote(n, a) {
    if (ADV_IDLE[n]) return NOFIGHT;
    if (n !== 'Precise Attack' || !a) return '';
    var on = preciseOf(a);
    return on.length === 1 && on[0] === 'Close • cover' ? 'Fights have no cover against close attacks yet.' : '';
  }
  // pw: the power on the sheet, when it's there already.
  function powerNote(n, pw) {
    if (POWER_IDLE[n]) return NOFIGHT;
    if (n === 'Scorpion Stinger' && pw && pw.weak === 'int') return 'In a fight, losing Intellect only makes first aid harder.';
    if (n === 'Scorpion Stinger' && pw && pw.weak === 'pre') return 'In a fight, losing Presence changes almost nothing.';
    if (n === 'Screech' || (n === 'Dazzle' && pw && pw.sense === 'hear')) return 'In a fight, hearing only matters to somebody listening for someone who’s hiding.';
    if (n === 'Dazzle' && pw && pw.sense === 'smell') return 'In a fight, smell only matters to the few enemies that find people by it.';
    if (n === 'Mire') return 'Fights can’t tell what’s underfoot, so it works anywhere.';
    if (n === 'Possession') return 'In a fight it works like Mind Control: your own body stays where it is.';
    if (n === 'Tongue Lash' && !(pw && (pw.mods || []).some(function (m) { return m.n === 'Reach'; }))) return 'It hits at arm’s length until you add the Reach extra: 5 feet for each point.';
    if (n === 'Concealment' && pw && pickRanks(pw) && !hidFrom(pw).sight) return 'On its own this does nothing in a fight: people can still see you.';
    return '';
  }
  // An extra or flaw on one power. Nothing to add when fights can't use the power at all.
  function modNote(pw, m, cat) {
    var n = m.n, isAtk = !!cat && (cat.c === 'attack' || /Attack/.test(cat.tag));
    if (POWER_IDLE[pw.n] || PARKED[pw.n] || (pw.n === 'Movement' && !wayFights(pw))) return '';
    var hides = !!hideOf(pw), lasts = !!MOVE_LASTS[pw.n] || !!TOUGH_POWERS[pw.n] || pw.n === 'Enhanced Trait' || hides;
    // Fights have no way to switch extra senses on, and falls and water none for an immunity.
    if (pw.n === 'Senses') return Object.keys(findsOf(pw)).length && heldBack(m) ? STOPS : '';
    if (pw.n === 'Immunity') return !Object.keys(proofOf(Object.assign({}, pw, { mods: [] }))).length ? '' : heldBack(m) ? STOPS_IT : MOD_IDLE[n] ? 'Fights don’t apply this yet.' : '';
    if (!isAtk && !lasts && !MOVE_ONCE[pw.n] && pw.n !== 'Healing' && pw.n !== 'Regeneration') return '';
    if (n === 'Secondary Effect' && BUILT_IN[pw.n]) { if (BUILT_IN[pw.n][0].n === n) return 'This power already has it.'; }
    if (n === 'Uncontrolled' && !TOUGH_POWERS[pw.n] && pw.n !== 'Enhanced Trait') return STOPS;
    if (n === 'Penetrating' && HOLDS[pw.n]) return 'This only helps an attack that injures.';
    if (hides && (n === 'Attack' || (n === 'Affects Others' && !num(m.v)))) return STOPS;
    if (n === 'Grab-Based' && isAtk) return STOPS;
    if (n === 'Area' && pw.n === 'Healing') return STOPS;
    if (n === 'Increased Action') {
      var v = Math.max(1, num(m.v, 1));
      if (isAtk || pw.n === 'Healing') return v > 1 ? 'Fights play the first step: it takes your whole turn.' : '';
      if (MOVE_LASTS[pw.n] || pw.n === 'Force Field' || pw.n === 'Enhanced Trait' || hides) return v > 2 ? 'Fights play the first two steps: it takes your standard action.' : '';
      return 'Fights don’t apply this yet.';
    }
    var has = function (k) { return (pw.mods || []).some(function (x) { return x.n === k; }); };
    if (isAtk) {
      var range = ((cat.dl || {}).Range || '') + ' ' + ((cat.dl || {})['Built from'] || ''), far = /Ranged|Perception/.test(range) || has('Increased Range');
      if (n === 'Selective' && !has('Area') && !/cone|burst|line|cloud|Area/i.test(range)) return 'This only does something along with Area.';
      if (n === 'Reach' && far) return 'This only helps a close attack.';
      if (n === 'Homing' && !far) return 'This only helps a ranged attack.';
      if (n === 'Indirect') return far && !(/Perception/.test(range) || (/Ranged/.test(range) && has('Increased Range'))) ? '' : 'This only helps a ranged attack.';
    } else if (pw.n === 'Healing' && n === 'Increased Range') return '';
    else if (pw.n === 'Healing' && (n === 'Accurate' || n === 'Inaccurate')) return has('Increased Range') ? '' : 'This only matters along with Increased Range.';
    else if (MOD_ATTACK[n] && !(n === 'Impervious' && (TOUGH_POWERS[pw.n] || pw.n === 'Enhanced Trait'))) return 'Fights don’t apply this yet.';
    if (!MOD_IDLE[n] || (lasts && MOD_LASTS[n])) return '';
    return 'Fights don’t apply this yet.';
  }
  // Everything on a sheet that a fight won't use, by name.
  function fightGaps(ch, pIx) {
    var out = [];
    (ch.adv || []).forEach(function (a) { if (advNote(a.n, a)) out.push(a.n); });
    (ch.powers || []).forEach(function (p) {
      var label = p.name || p.n;
      if (POWER_IDLE[p.n]) out.push(label);
      if (LISTS[p.n]) picksOf(p).forEach(function (x) { if (x.now && x.idle) out.push(x.n + ' on ' + label); });
      (p.mods || []).forEach(function (m) { if (modNote(p, m, pIx[p.n])) out.push(m.n + ' on ' + label); });
    });
    return out;
  }

  /* ---------- growth ---------- */
  // Points a hero has earned in play (ch.pp.earned, which only the server sets) add to the budget, and every
  // so many of them (rules.growth.every) raise the power level.
  function earnedOf(ch) { return Math.max(0, Math.floor(num(ch && ch.pp && ch.pp.earned))); }
  function levelAt(earned, rules) { return (rules.pl || 8) + Math.floor(Math.max(0, num(earned)) / ((rules.growth && rules.growth.every) || 15)); }
  // A human's sheet (kind 'human') runs on the same rules from a lower start: rules.human has the level, the points and the
  // limits only a human has. Works for a character's row too, which has the same kind.
  function rulesOf(ch, rules) { return ch && ch.kind === 'human' && rules.human ? Object.assign({}, rules, { pl: rules.human.pl, safe: rules.human.safe }) : rules; }
  // What a human can go up to at this level: each level above the first makes room for one more. No stat ever goes past 5.
  function humanTop(rules, pl) {
    var h = rules.human, up = Math.max(0, pl - h.pl);
    return { stat: Math.min(5, h.stat + up), many: Math.min(4, h.many + up), min: h.min, skill: h.skill + up, hit: h.hit + up };
  }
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
    rules = rulesOf(ch, rules);
    var PL = levelAt(earnedOf(ch), rules), CAP = PL * 2, human = ch.kind === 'human' && rules.human ? humanTop(rules, PL) : null, skTop = human ? human.skill : PL + 10;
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
      asksOf(pw).forEach(function (a) { if (a.todo) issue('todo', 'powers', label + ': ' + a.todo); });
      if (byPicks(pw.n)) {
        var want = pickRanks(pw);
        if (!want) issue('todo', 'powers', label + ': ' + pickSays(pw).replace(/^C/, 'c'));
        else if (want !== r) issue('err', 'powers', label + ': what you picked comes to ' + want + (want === 1 ? ' rank' : ' ranks') + ', but it’s down as rank ' + r + '.');
        picksOf(pw).forEach(function (x) { if (x.ask && !x.note.trim()) issue('todo', 'powers', label + (x.k === 'other' ? ': say what the sense that isn’t listed is.' : ': fill in “' + x.ask + '” for ' + x.n + '.')); });
      }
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
      if (s.r && s.total > skTop) issue('err', 'skills', (s.s ? s.n + ' (' + s.s + ')' : s.n) + ' totals +' + s.total + '. ' + (human ? 'For a human' : 'At PL ' + PL) + ' a skill can’t go over +' + skTop + '.', 'cap:sk:' + s.n + (s.s ? ': ' + s.s : ''));
      if (s.r && SPECIALIZED[s.n] && !s.s) issue('todo', 'skills', human ? 'Fill in what it is they know a lot about.' : s.n + ': name what it covers.');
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
      // holds: what it leaves behind instead of an injury (holdsOf). A piece of gear has its own.
      if (a.holds === undefined) a.holds = GEAR_HOLDS[a.eff] ? holdsOf(Object.assign({ n: a.eff }, GEAR_HOLDS[a.eff])) : null;
      if (a.resist === undefined) a.resist = a.holds ? a.holds.first : 'Toughness';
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
      var holds = holdsOf(pw), hold = HOLDS[pw.n];
      if (hold) res = holds ? holds.first : hold.first || pw.resist || 'Fortitude or Will';
      if (mods['Alternate Resistance'] && mods['Alternate Resistance'].def) res = mods['Alternate Resistance'].def;
      var str = pw.n === 'Damage' ? (pw.str !== false && !ranged) : /your Strength/.test(text);
      var hit = 0;
      if (mods['Accurate']) hit += 2 * Math.max(1, num(mods['Accurate'].c, 1));
      if (mods['Inaccurate']) hit -= 2 * Math.max(1, num(mods['Inaccurate'].c, 1));
      addAttack({ id: p.id, name: pw.name || pw.n, power: pw.n, eff: pw.n, r: Math.max(1, num(pw.r, 1)), str: str, ranged: ranged, noRoll: perception || area || pw.n === 'Energy Aura', area: area, hit: hit, spec: pw.spec || '', resist: res, dmg: dmg, holds: holds, step: 'powers' });
    });
    gearAtk.forEach(function (g) { g.step = 'gear'; g.spec = (ch.gearSpec || {})[g.item] || ''; addAttack(g); });
    if (icAdv && !attacks.some(function (a) { return a.name === icAtk; })) issue('todo', 'adv', 'Improved Critical: choose which attack it’s for.');
    (ch.adv || []).forEach(function (a) {
      var r = Math.max(1, num(a.r, 1));
      if (a.n === 'Precise Attack' && preciseOf(a).length < Math.min(4, r)) issue('todo', 'adv', 'Precise Attack: choose what ' + (r > 1 ? 'your ' + r + ' ranks ignore.' : 'it ignores.'));
    });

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

    /* what only a human's sheet is held to */
    if (human) {
      var high = ABIL.filter(function (a) { return base[a[0]] > human.many; });
      ABIL.forEach(function (a) {
        var v = base[a[0]];
        if (v > human.stat) issue('err', 'abil', a[1] + ' is ' + v + '. A human can’t go over ' + human.stat + ' yet.', 'cap:ab:' + a[0]);
        else if (v < human.min) issue('err', 'abil', a[1] + ' can’t go below ' + human.min + '.', 'cap:ab:' + a[0]);
      });
      if (human.stat > human.many && high.length > 1) issue('err', 'abil', high.map(function (a) { return a[1]; }).join(' and ') + ' are over ' + human.many + '. Only one stat can be.', 'cap:ab');
      [['Close Attack', 'fgt', 'Fighting up close'], ['Ranged Attack', 'dex', 'Shooting']].forEach(function (x) {
        var r = advR[x[0]] || 0;
        if (r && eff[x[1]] + r > human.hit) issue('err', 'skills', x[2] + ' is +' + (eff[x[1]] + r) + '. A human can’t go over +' + human.hit + ' yet.', 'cap:hit:' + x[0]);
      });
      root.ANTH_HUMAN.check(ch, issue);
    }

    /* the story */
    var st = ch.story || {};
    // The real name is what the character goes by in the city, so it's required; the alias is optional.
    var nm = namesOf(ch.id), heroName = String(ch.id.hero == null ? '' : ch.id.hero).trim(), bad;
    [['first', 'first name'], ['last', 'last name']].forEach(function (p) {
      if (!nm[p[0]]) issue('todo', 'who', 'Give your character a ' + p[1] + '.', 'name');
      else if ((bad = nameProblem(nm[p[0]], 2))) issue('err', 'who', 'Their ' + p[1] + ' ' + bad, 'name');
    });
    if (heroName && (bad = nameProblem(heroName, 2))) issue('err', 'who', 'Their alias ' + bad, 'name');
    // The game shows the real name, and its names stop at 32 characters: first name, a space, last name.
    var whole = tidyName(nm.first) + ' ' + tidyName(nm.last);
    if (nm.first && nm.last && whole.length > NAME_MAX) issue('err', 'who', 'Their first and last name come to ' + whole.length + ' characters with the space between. The most is ' + NAME_MAX + '.', 'name');
    if (!human) {
      if (!String(st.mutation).trim()) issue('todo', 'story', 'Describe your mutation.');
      if (!st.motivation || !st.motivation.n) issue('err', 'story', 'Choose a motivation.');
      if (!(st.complications || []).filter(function (c) { return c.n; }).length) issue('err', 'story', 'Add at least one complication besides your motivation.');
    }
    if (!ch.pp.mode) issue('todo', 'points', 'Choose Safe or Gamble.');
    else if (ch.pp.mode === 'gamble' && !ch.pp.roll) issue('todo', 'points', 'Make your Gamble roll. Until then you’re planning on ' + rules.safe + '.');

    var gaps = fightGaps(ch, pIx);
    if (gaps.length) issue('warn', 'review', 'Fights can’t use everything on this sheet yet: ' + gaps.join(', ') + '. You can keep them, and they still count in roleplay.', 'fights');

    var init = eff.agl + 4 * (advR['Improved Initiative'] || 0) + quick;
    var order = { err: 0, todo: 1, warn: 2, note: 3 };
    issues.sort(function (a, b) { return order[a.lvl] - order[b.lvl]; });

    return {
      pl: PL, human: human, skTop: skTop, budget: budget, start: start, earned: earnedOf(ch), spent: spent, left: left, base: base, ab: eff, defs: defs, toughNotes: toughNotes,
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
    var holds = asksOf(pw).length && holdsOf(pw); if (holds) core += ' (' + holdSays(holds) + '; resisted by ' + holds.later + ')';
    if (pw.n === 'Concealment' || pw.n === 'Invisibility') { var hid = hideOf(pw); if (hid) core += ' (from ' + hid.steps[hid.steps.length - 1][1] + ')'; }
    if (LISTS[pw.n] && pickRanks(pw)) core += ' (' + sensesOf(pw).join(', ') + ')';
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
     A real name is a first and a last name; the alias is one box. Letters, spaces, hyphens and apostrophes.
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
    ABIL: ABIL, DEFS: DEFS, SPECIALIZED: SPECIALIZED, PARKED: PARKED, advMax: advMax, levelAt: levelAt, rulesOf: rulesOf, humanTop: humanTop,
    allMods: allMods, advNote: advNote, powerNote: powerNote, modNote: modNote,
    blank: blank, compute: compute, powerModel: powerModel, modModel: modModel,
    pricePower: pricePower, powerLine: powerLine, traitLabel: traitLabel, index: index,
    hideOf: hideOf, findsOf: findsOf, sensesOf: sensesOf, HIDE_FROM: HIDE_FROM, LISTS: LISTS, waysAt: waysAt, wayFights: wayFights, proofOf: proofOf, setNote: setNote, byPicks: byPicks, pickRanks: pickRanks, picksOf: picksOf, setPick: setPick, firstPicks: firstPicks, versionName: versionName, pickSays: pickSays, hidFrom: hidFrom,
    preciseOf: preciseOf, preciseSets: preciseSets, PRECISE: PRECISE,
    asksOf: asksOf, holdsOf: holdsOf, holdSays: holdSays, stepSays: stepSays, CONDS: CONDS, DULLED: DULLED
  };
})(typeof self !== 'undefined' ? self : globalThis);
