/* Anthology RP: the battler's rules engine.
   A fight is one plain object. Every action takes it, changes it, and lists what happened as events.
   The site's API keeps it in the database and runs it; the rules are the ones in /mutants sections 7 and 8.
   Nothing here touches the network or the database, so it can be tested on its own. */
(function (root) {
  'use strict';

  // Table numbers. The rules text sets the dice; these set distances and timers.
  var CFG = {
    reachM: 2.5,      // a close attack needs the target this near
    freshMs: 5000,    // how long to wait for the walls around somebody who came in late
    strayM: 2,        // a stray shot hits a bystander this near the target
    strayMiss: 5,     // ...when a ranged attack misses by at least this much
    clearM: 5,        // Get people clear: bystanders this near you
    clearMax: 2,      // ...up to this many a turn
    npcMoveM: 9,      // how far an enemy or a bystander walks in one move
    keepM: 5,         // a shooter backs away from a hero this near
    nerveDC: 10,      // Will against this, or a grunt who may run does
    ranOffM: 25,      // an enemy running off is gone once every hero is this far away
    safeM: 20,        // a bystander running is clear once every enemy is this far away
    runTo: 11,        // a bystander's die: up to this they run...
    freezeTo: 16,     // ...up to this they freeze, and above it they fight
    walkM: 10,        // how far a hero walks in one move (half when Staggered or tired); the game draws the same ring
    walkSlackM: 1,    // ...plus this much, for a step the game reports late
    hopM: 2,          // height a jump gives, on top of what stairs would over the same ground: that much isn't climbing
    areaM: 9,         // a burst's radius; each extra Area doubles it
    ruthless: 0.25,   // a ruthless enemy's chance to shoot a bystander instead
    turnMs: 90000,    // a player's turn ends on its own after this
    promptMs: 45000,  // a Toughness roll rolls itself after this
    stepMs: 2500,     // enemies take their turns one after the other, in steps this long (see newFight, pace)
    leastFall: [[36, 4], [18, 3], [9, 2]],  // what a fall from so many metres does at least, to somebody it's too much for (see leastOfFall)
    heroPoints: 1,    // Hero Points a new hero starts with; after that they are kept on the character
    heroMax: 3,       // ...and this many is the most anyone holds
    heroEveryMs: 24 * 3600 * 1000,  // fights pay a hero at most one point in this long
    luckEveryMs: 24 * 3600 * 1000,  // Luck comes back this long after it was first used
    evasion: [0, 2, 5],             // Evasion's bonus to Dodge against an area, by rank
    threatPL: 8,      // the level a threat of 1 is measured at, and what a hero counts as if theirs isn't given
    threatNeed: 0.75, // threat per hero for a fight to count as a real one (see threatOf): one villain of their level is 1
    levelEvery: 15,   // earned power points in a level (data/rules.json, growth.every)
    offerMs: 20000,   // a failed roll of your own waits this long for a Hero Point
    restRounds: 10,   // a minute, in rounds: rest brings someone knocked out round after it
    healWaitRounds: 10, // a Healing check that failed can't be tried again for a minute (or at once with Extra Effort)
    calmTen: true,      // outside a fight a check counts the die as 10 when that is enough (the rulebook's routine check)
    calmWaitMs: 60000,  // a Healing check that fails outside a fight waits the same minute, by the clock
    slowMs: 3600000,    // how long each injury from a fall outside a fight takes to heal. 0: a minute, like any other
    enduring: 5,        // what Great Endurance adds to holding your breath
    roundMs: 6000,      // how long a round is, for a Fades power left on outside a fight
    quietRounds: 2,     // an attack on bystanders is over once this many rounds pass without another one
    hiddenMod: 5,       // an attack on somebody you can't see is this much harder
    hazyMod: 2,         // ...and on somebody who is only hazy, this much
    hearM: 3,           // listening for somebody is 1 harder for every so many metres between you
    awayM: 3,           // a hidden hero this far from where they were last known has slipped away
    hurryMod: 5,        // moving more than half your distance makes Stealth this much harder
    lostRounds: 3,      // rounds without anybody finding a hero before they've got away and the fight is over
    noToolsPenalty: 5,  // Treatment without medical tools
    sprayMax: 10      // most targets one Multiattack sprays over (each roll is −1 per target anyway)
  };
  var TRADES = { accurate: 'Accurate Attack', power: 'Power Attack', allout: 'All-out Attack', defensive: 'Defensive Attack' };
  var DEF_NAME = { tough: 'Toughness', fort: 'Fortitude', will: 'Will', dodge: 'Dodge', parry: 'Parry' };

  /* ---------- small helpers ---------- */
  function num(v, d) { v = Number(v); return isFinite(v) ? v : (d || 0); }
  function metres(a, b) {
    if (!a || !b) return null;
    var dx = (a[0] - b[0]) / 100, dy = (a[1] - b[1]) / 100, dz = (num(a[2]) - num(b[2])) / 100;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  function r1(n) { return Math.round(n * 10) / 10; }
  function signed(n) { return (n < 0 ? '−' : '+') + Math.abs(n); }
  function up(a) { return a && !a.gone && !a.down && !a.pending; }
  function present(a) { return a && !a.gone; }
  function each(st, test) { var out = []; for (var k in st.actors) if (test(st.actors[k])) out.push(st.actors[k]); return out; }
  function posOf(ctx, a) { return (ctx.pos || {})[a.id] || null; }
  // Walls. Only the game can see them: ctx.walls has every two people with something solid between them, and is null when the
  // game doesn't say. That's total cover: neither can go for the other, close by or from afar, and a mental attack has to find
  // them too. An Indirect attack comes from somewhere else, so it gets around.
  // Somebody who came in late without a list of walls: until the game's next one (ctx.wallsAt), or for a few seconds, nobody knows
  // what's between them and the others. Meanwhile nobody can go for them, they can't go for anybody, and enemies hold their turn.
  function justCame(ctx, x) { return !!x && !!x.fresh && !!ctx.walls && ctx.now < x.fresh + CFG.freshMs && !(ctx.wallsAt > x.fresh); }
  function wallThere(ctx, a, x) { return !!ctx.walls && !!a && !!x && ctx.walls[pairOf(a.id, x.id)] === 1; }
  function walled(ctx, a, x) { return wallThere(ctx, a, x) || (!!a && !!x && (justCame(ctx, a) || justCame(ctx, x))); }
  function cutOff(ctx, a, x, atk) { return justCame(ctx, a) || justCame(ctx, x) || (!(atk && atk.indirect) && walled(ctx, a, x)); }
  function inTheOpen(ctx, a, list) { return ctx.walls ? list.filter(function (x) { return !walled(ctx, a, x); }) : list; }
  function wallFail(them, a, ctx) { var late = them.filter(function (x) { return justCame(ctx, x); }); return Object.assign(fail(justCame(ctx, a) ? 'You just got here. Try again in a moment.' : late.length ? people(late) + ' just got here. Try again in a moment.' : 'There’s a wall between you and ' + people(them) + '.'), { blocked: them.map(function (x) { return x.id; }) }); }
  // Distance along the ground, so stairs and jumps don't count against a walk.
  function flat(a, b) { var dx = (a[0] - b[0]) / 100, dy = (a[1] - b[1]) / 100; return Math.sqrt(dx * dx + dy * dy); }

  /* ---------- how far a move goes ---------- */
  // The rulebook's distance ranks in feet: rank 0 is 30 ft and each rank roughly doubles it.
  var RANK_FT = [30, 60, 120, 250, 500, 900, 1800, 2640, 5280];
  // One move at a speed or distance rank, in metres. Rank 0 is the ordinary walk; each rank below halves it.
  function rankM(r) {
    r = Math.floor(num(r));
    if (r <= 0) return CFG.walkM * Math.pow(2, Math.max(r, -4));
    var top = RANK_FT.length - 1, ft = r <= top ? RANK_FT[r] : RANK_FT[top] * Math.pow(2, Math.min(r, 20) - top);
    return Math.round(ft * 0.3048);
  }
  // A movement power's rank this moment: nothing while it's off, failing its Unreliable roll or faded out, and no more
  // than its check gave.
  function moveRank(m) { return m.ok !== false && m.on && m.works !== false ? ranksLeft(m, m.cap) : 0; }
  function movesOf(a) { return a.moves || []; }
  // Speed gives a ground speed rank; without it everyone walks at rank 0.
  function groundRank(a) { var g = 0; movesOf(a).forEach(function (m) { if (m.mode === 'ground') g = Math.max(g, moveRank(m)); }); return g; }
  // The ways to get around that a Movement power gives them this moment, {wall: 2, fall: 1}. Ranks it has lost, or that its
  // check didn't give, come off the end of its list (waysAt in js/sheet.js does the same). Fights play three of them:
  // wall (Wall-crawling), fall (Safe fall) and slither (Slithering).
  function waysOf(a) {
    var got = {};
    movesOf(a).forEach(function (m) {
      var left = m.ways ? moveRank(m) : 0;
      (m.ways || []).forEach(function (w) { var v = Math.min(w[1], Math.max(0, left)); left -= w[1]; if (v > (got[w[0]] || 0)) got[w[0]] = v; });
    });
    return got;
  }
  function climbRank(a) { return waysOf(a).wall || 0; }
  // Off the ground by a power: flying, or holding on to a wall (the game says who's on one).
  function aloft(a) { return flying(a) || (!!a.onWall && climbRank(a) > 0); }
  // Hindered: Staggered, tired or prone. One speed rank slower. Lying down doesn't slow somebody who slithers.
  function hindered(a) { return !!(a.inj.staggered || a.inj.fatigue >= 1 || (a.prone && !waysOf(a).slither) || condsOf(a).hindered); }
  // Flying: a Flight power that is on and working. The game keeps the fighter in the air; the site says who may be.
  function flying(a) { return movesOf(a).some(function (m) { return m.mode === 'fly' && moveRank(m) > 0; }); }
  // How far one move goes with a movement power, at a rank. Speed, Flight, Swimming and Burrowing are speeds,
  // so being Hindered slows them; a leap or a teleport is a distance and isn't slowed.
  function moveM(m, rank, slow) {
    var s = slow ? 1 : 0;
    if (m.mode === 'ground' || m.mode === 'fly') return rankM(rank - s);
    if (m.mode === 'swim') return rankM(rank - 2 - s);
    if (m.mode === 'burrow') return rankM(rank - 5 - s);
    if (m.mode === 'leap') return rankM(rank - 2);
    if (m.mode === 'teleport') return rankM(rank);
    return 0;
  }
  // A fall's distance rank: the last rank it reaches (6 ft is rank −2, 15 ft is −1, 30 ft is 0...).
  function fallRank(m) {
    var ft = num(m) / 0.3048, steps = [6, 15].concat(RANK_FT), r = -3;
    for (var i = 0; i < steps.length; i++) if (ft >= steps[i] - 0.5) r = i - 2;
    return r;
  }

  /* ---------- conditions ---------- */
  // What attacks that don't injure leave behind (Affliction, and the powers made out of it: see HOLDS in js/sheet.js). a.fx is
  // a list, one for each attack that got through to them: {id, key, name, by, byName, deg, steps, says, sense, first, later,
  // rank, more, until}. deg is the step they're on, and steps[deg - 1] the conditions that is. A worse step takes the place of a
  // lighter one. until: the round a third step wears off in. Nobody takes any of it home from a fight.
  // COMES_TO: what each condition means to a fight. out: they're out of it for as long as it lasts.
  var COMES_TO = {
    dazed: ['one'], entranced: ['lost', 'entranced'], fatigued: ['hindered', 'tired'], hindered: ['hindered'], impaired: ['impaired'], vulnerable: ['vulnerable'],
    compelled: ['one', 'turned'], defenseless: ['defenseless'], disabled: ['disabled'], exhausted: ['hindered', 'impaired', 'tired'], immobile: ['stuck'], stunned: ['lost'],
    asleep: ['out'], controlled: ['turned'], incapacitated: ['out'], paralyzed: ['out'], unaware: ['out']
  };
  function stepOf(e) { return e.steps[e.deg - 1] || []; }
  // Everything they're under this moment, together. dull: how far each sense is gone, 1 to 3. Without eyes they're slow and open.
  function condsOf(a) {
    var c = { dull: {} };
    (a.fx || []).forEach(function (e) {
      if (e.sense) { c.dull[e.sense] = Math.max(c.dull[e.sense] || 0, e.deg); if (e.sense === 'sight' && e.deg >= 3) c.hindered = c.vulnerable = true; return; }
      stepOf(e).forEach(function (k) { (COMES_TO[k] || []).forEach(function (m) { c[m] = c[m] || e; }); });
    });
    return c;
  }
  function dulled(a, sense) { return condsOf(a).dull[sense] || 0; }
  // Whoever has them doing what they're told, or null. An enemy like that goes for its own side (see turnedTurn).
  function turnedBy(a) { var e = condsOf(a).turned; return e ? e.by : null; }
  // Under somebody's control for good: the fight counts them as beaten.
  function controlled(a) { return (a.fx || []).some(function (e) { return stepOf(e).indexOf('controlled') >= 0; }); }
  // Out of the fight without being hurt (a.under), so a blast still gets to them. spent: nothing more to do to this one.
  function spent(x) { return !!x.down && !x.under && (x.minion || x.kind === 'bystander'); }

  function emit(st, type, data, text) {
    var e = { seq: ++st.seq, type: type, at: st.now || 0 };
    for (var k in data) e[k] = data[k];
    if (text) e.text = text;
    st._events.push(e);
    return e;
  }

  /* ---------- making the people in a fight ---------- */
  // fades: ranks a Fades power has lost, by 'a:<attack>' or 'd:<power>'; they come back with an hour's rest.
  // Two more are only there when they mean something. slow: the part of these injuries that heals by the hour and not by the
  // minute, {at, bruises, staggered} (see calmFall). wet: they passed out in the water, and until they're out of it nothing heals.
  function blankInj() { return { bruises: 0, dazedNext: false, staggered: false, out: false, dying: false, fails: 0, dead: false, fatigue: 0, fades: {} }; }

  // A player, from their approved sheet (the API works the numbers out with the sheet calculator).
  // attacks: what they can attack with, extras and flaws already read off the sheet (see lib/battle-db.js).
  // parts: powers that add to a defense and can be switched off or worn down (Activation, Unreliable, Fades...),
  // or that are Impervious. prot and armor are the sheet's Protection total and its best armor, which don't stack.
  function makePlayer(o) {
    var inj = Object.assign(blankInj(), o.inj || {});
    inj.dazedNext = false;
    inj.fades = Object.assign({}, inj.fades || {});
    if (inj.slow) inj.slow = Object.assign({}, inj.slow);
    // on: what they already had switched on when the fight began, by each power's own id. It starts on, and whatever
    // switching it on costs was paid then. caps: the ranks its Check Required roll gave, where that wasn't all of them, by
    // 'm:<power>', 'd:<power>' or 'p:<power>' (one no fight uses; those go home as they came). Outside a fight (calm)
    // nobody says what is on, and having a cap means it is.
    var lit = {}, caps = o.caps || {}, idle = {}; (o.on || []).forEach(function (id) { lit[id] = true; });
    Object.keys(caps).forEach(function (k) { if (k.slice(0, 2) === 'p:') idle[k] = caps[k]; });
    function capped(x, slot) { if (x.check && caps[slot + x.name] > 0 && (o.calm || lit[x.id])) x.cap = caps[slot + x.name]; return x; }
    return {
      id: String(o.steamid), kind: 'player', name: o.name || 'Unnamed', steamid: String(o.steamid), charId: o.charId || null,
      minion: false, initBonus: num(o.init), defs: o.defs, trades: o.trades || {}, moveBy: !!o.moveBy,
      attacks: (o.attacks || []).map(function (k) { var x = Object.assign({}, k); x.on = !x.act || !!lit[x.id]; x.lost = inj.fades['a:' + x.name] || 0; return x; }),
      // One that hides them (it has steps, see "hiding" below) is switched on by hand like Flight, unless it's Permanent.
      parts: (o.parts || []).map(function (p) {
        var x = Object.assign({}, p);
        x.lost = inj.fades['d:' + x.name] || 0; x.works = true; x.started = !!x.steps || !!lit[x.id];
        x.on = x.steps ? (!!x.permanent || !!lit[x.id]) && !fadedOut(x) : !x.act || !!lit[x.id];
        return capped(x, 'd:');
      }),
      // moves: movement powers (see lib/battle-db.js). One with nothing to pay is simply there; Flight, and any
      // with a flaw that costs something each use, starts off and is switched on. acro: the Acrobatics bonus, if trained.
      moves: (o.moves || []).map(function (m) {
        var x = Object.assign({}, m);
        x.lost = inj.fades['m:' + x.name] || 0; x.works = true; x.started = true;
        x.on = x.ok !== false && (!!x.permanent || (!!lit[x.id] && !x.instant && !(x.fades && x.lost >= x.r)) || !(x.act || x.check || x.unreliable || x.tiring || x.fades || x.distracting || x.mode === 'fly'));
        return capped(x, 'm:');
      }),
      caps: idle,
      athletics: num(o.athletics), talk: o.talk || {},
      // assess: the Insight bonus of somebody with Assessment, null without it. sly: what they have against it, their Deception bonus.
      // sized: what they made of whom (see sizeUp). lead: Leadership. helper: what Teamwork adds when they help. aided: help they got.
      assess: o.assess === undefined || o.assess === null ? null : num(o.assess), sly: num(o.sly), lead: !!o.lead, helper: num(o.helper),
      // stealth: the Stealth bonus. slips: Hide in Plain Sight. sharp: senses that find somebody hidden, {heat, ears, nose, all}.
      // precise: Precise Attack. {close, ranged}: against somebody hidden; cover: ranged attacks past whoever they hold in front of them.
      stealth: num(o.stealth), slips: !!o.slips, sharp: o.sharp || {}, precise: o.precise || {},
      acro: o.acro === undefined || o.acro === null ? null : num(o.acro), prone: false,
      // proof: what an Immunity keeps from them, {fall: true, air: true, ...} (proofOf in js/sheet.js).
      proof: o.proof || {},
      // str and sleight (the Sleight of Hand bonus, if trained) get them out of what holds them. fx: the conditions on them.
      str: num(o.str), sleight: o.sleight === undefined || o.sleight === null ? null : num(o.sleight), fx: [], under: null,
      prot: num(o.prot), armor: num(o.armor), droll: Math.max(0, num(o.droll)), homing: [], later: [], vuln: false,
      // heals: Healing powers (see lib/battle-db.js). treat: the Treatment bonus, if trained; tools: carrying
      // medical gear (the builder sells none yet, so the check takes the rulebook's penalty). regen: Regeneration ranks.
      heals: (o.heals || []).map(function (h) { var x = Object.assign({}, h); x.on = !x.act || !!lit[x.id]; x.lost = inj.fades['a:' + x.name] || 0; x.waitUntil = 0; return x; }),
      treat: o.treat === undefined || o.treat === null ? null : num(o.treat), tools: !!o.tools, regen: Math.max(0, num(o.regen)), regenAcc: 0,
      breather: 0, restFrom: null,
      // stowed: gear they own but left behind (see lib/gear.js). A Hero Point has one on hand for the fight
      // (the "on-hand" action); each says what it would add. onHand: the ones already brought out.
      stowed: (o.stowed || []).map(function (s) { return Object.assign({}, s); }), onHand: [], handDefs: {},
      inj: inj, hero: o.hero === undefined || o.hero === null ? CFG.heroPoints : Math.max(0, Math.min(CFG.heroMax, num(o.hero))),
      // heroSpent: points used in this fight. heroNext: when a fight may pay them again. took: they used a
      // standard action. felled: an enemy knocked them out.
      // pl: the hero's own power level. grow: their earned points, and whether a fight could pay another (lib/grow-db.js).
      pl: num(o.pl) || CFG.threatPL, grow: o.grow || null,
      heroSpent: 0, heroNext: num(o.heroNext), took: false, felled: false, recovered: false, down: !!(inj.out || inj.dead), gone: false,
      // evasion, takedown and luck are ranks of those advantages. luckUsed: Luck already used since it last came
      // back (kept on the character, like Hero Points), luckSpent: how much of that was in this fight.
      evasion: Math.max(0, Math.min(2, num(o.evasion))), takedown: Math.max(0, Math.min(2, num(o.takedown))), diehard: !!o.diehard, instantUp: !!o.instantUp,
      luck: Math.max(0, num(o.luck)), luckUsed: Math.max(0, num(o.luckUsed)), luckBack: num(o.luckBack), luckSpent: 0, luckRound: 0,
      tradeDef: 0, holding: null, heldBy: null
    };
  }
  // An enemy or a bystander, from the stat line staff set for its NPC type.
  function makeNpc(o, line) {
    var by = o.kind === 'bystander';
    line = line || {};
    // group: whoever belongs together in a street scene (see pickFight).
    return Object.assign(o.group ? { group: String(o.group).slice(0, 40) } : {}, {
      id: String(o.id), kind: by ? 'bystander' : 'enemy', npc: String(o.npc || ''), name: String(o.name || line.name || (by ? 'Bystander' : 'Enemy')).slice(0, 60),
      minion: by ? true : !!line.minion, initBonus: num(line.init),
      defs: { dodge: num(line.dodge), parry: num(line.parry), fort: num(line.fort), will: num(line.will), tough: by ? 0 : num(line.tough) },
      imp: by ? 0 : Math.min(num(line.impervious), num(line.tough)), immune: by ? [] : (line.immune || []).slice(),
      attacks: by ? [] : (line.attacks || []).map(function (x, i) {
        var range = ['close', 'ranged', 'area', 'perception'].indexOf(x.range) >= 0 ? x.range : 'close';
        return { key: 'a' + i, name: String(x.name || 'Attack').slice(0, 40), bonus: num(x.bonus), rank: Math.max(0, num(x.rank)), range: range,
          radius_m: range === 'area' ? num(x.radius_m, CFG.areaM) : null, ok: true };
      }),
      // How it thinks: its fight style (STYLE), how it treats bystanders ('leave', 'shield' or 'ruthless') and whether it 'breaks' and runs.
      style: !by && STYLE[line.style] ? line.style : null, cares: !by && line.cares || 'leave', nerve: !by && line.nerve || 'holds',
      // perc: Perception. notices: what it finds somebody hidden with besides its ears ("smell" or "heat"), or "all" when nothing hides from it.
      perc: by ? 0 : num(line.perc, num(line.will)), notices: !by && NOTICES.indexOf(line.notices) >= 0 ? line.notices : 'ears',
      trades: {}, inj: blankInj(), fx: [], under: null, hero: 0, down: false, gone: false, tradeDef: 0, holding: null, heldBy: null
    });
  }

  /* ---------- starting, turns and rounds ---------- */
  function newFight(o, ctx) {
    var st = {
      v: 1, id: o.id, source: o.source, zone: o.zone || '', name: o.name || '', status: 'waiting', round: 1, seq: 0,
      policy: { bystanders: (o.policy && o.policy.bystanders) || 'leave', stray: !(o.policy && o.policy.stray === false) },
      actors: {}, order: [], turnIdx: 0, turn: null, prompts: {}, pid: 0, started: ctx.now, end: null, _events: []
    };
    if (['leave', 'shields', 'ruthless'].indexOf(st.policy.bystanders) < 0) st.policy.bystanders = 'leave';
    if (st.source === 'pvp') st.policy = { bystanders: 'leave', stray: false };
    if (st.source === 'street') { if (st.policy.bystanders === 'ruthless') st.policy.bystanders = 'shields'; st.odds = {}; }      // (nobody shoots at bystanders for the fun of it there)
    st.now = ctx.now;
    (o.actors || []).forEach(function (a) { st.actors[a.id] = a; });
    // prey: heroes went for bystanders and there's nobody else here to fight. The crowd runs from them (see crowd).
    if (o.prey) { st.prey = true; each(st, function (a) { return a.kind === 'player'; }).forEach(function (a) { a.menace = true; }); }
    if (o.rerolls) st.offers = true;          // the game can show a Hero Point offer from the first roll on (see offers)
    // pace: milliseconds between the steps of an enemy's turn, so people can follow it: its turn starts, then it acts, then the next
    // one's turn starts. Each step waits for the game to ask again. Without it, everybody up to the next player acts in one go.
    if (num(o.pace) > 0) st.pace = num(o.pace);
    emit(st, 'start', Object.assign({ source: st.source, zone: st.zone }, o.by ? { actor: o.by } : {}), (st.name || 'A fight') + ' starts.');      // by: whoever challenged the other, in a duel
    if (o.targets) Object.keys(o.targets).forEach(function (id) { o.targets[id].forEach(function (t) { if (st.actors[id] && st.actors[t]) pickFight(st, st.actors[id], st.actors[t], {}, ctx); }); });
    if (o.wait) {
      // The game still has to spawn everyone: the first turn waits for that (or a short while).
      st.status = 'waiting';
      st.waitUntil = ctx.now + (o.wait === true ? 20000 : o.wait);
      return st;
    }
    begin(st, ctx);
    return st;
  }
  function begin(st, ctx) {
    if (st.status !== 'waiting') return st;
    st.status = 'running';
    st.now = ctx.now;
    each(st, inQueue).forEach(function (a) { a.pending = false; rollInit(st, a, ctx); });
    each(st, up).forEach(function (a) { cover(st, a, ctx, true); });
    buildOrder(st);
    st.turnIdx = -1;
    st.turn = null;
    nextTurn(st, ctx);
    tick(st, ctx);
    return st;
  }

  // Bystanders have no turn of their own and all move together when a round ends (see crowd). Whoever belongs to a street scene
  // has one, like everybody else in it.
  function inQueue(a) { return a.kind !== 'bystander' || !!a.group; }
  function rollInit(st, a, ctx) {
    var d = ctx.d20();
    a.initRoll = d + a.initBonus;
    a.initDie = d;
  }
  function byInit(a, b) {
    return (b.initRoll - a.initRoll) || (b.initBonus - a.initBonus) || ((a.kind === 'player' ? 0 : 1) - (b.kind === 'player' ? 0 : 1)) || (a.id < b.id ? -1 : 1);
  }
  function buildOrder(st) {
    st.order = each(st, function (a) { return inQueue(a) && !a.gone && !a.pending; }).sort(byInit).map(function (a) { return a.id; });
  }
  // Somebody comes into a fight that's going on. The rulebook has them roll initiative there and then, and act when their
  // number comes up, so still this round if it hasn't yet. foe: who they went for, in a fight between players.
  function slipIn(st, a, foe, ctx) {
    var i = 0, back = !!a.initDie;
    a.pending = false; rollInit(st, a, ctx);
    while (i < st.order.length && byInit(st.actors[st.order[i]], a) < 0) i++;
    st.order.splice(i, 0, a.id);
    var soon = i > st.turnIdx;
    if (!soon) st.turnIdx++;
    emit(st, 'joined', Object.assign({ actor: a.id, initiative: a.initRoll, acts: soon ? 'this_round' : 'next_round' }, foe ? { against: foe.id } : {}),
      a.name + (foe ? ' goes for ' + foe.name + ' and' : '') + (back ? ' is back in the fight' : ' joins the fight') + ', with initiative ' + a.initRoll + (soon ? '.' : ': their turn comes next round.'));
    delete a.hid; cover(st, a, ctx, true);
  }

  function nextTurn(st, ctx) {
    var t = st.turn;
    if (t && t.id && st.actors[t.id]) endTurn(st, st.actors[t.id], t, ctx);
    if (t && t.begun) emit(st, 'turn_end', { actor: t.id }, null);
    st.turnIdx++;
    if (st.turnIdx >= st.order.length) endRound(st, ctx);
    st.turn = { id: st.order[st.turnIdx] || null, begun: false, standard: true, move: true, one: false, done: false, startPos: null, deadline: 0,
      moveFrom: null, moved: false, acted: false, double: false, moveBy: false };
  }

  function endRound(st, ctx) {
    if (st.turn && gotAway(st, ctx)) { st.turnIdx = 0; return; }
    if (st.turn) st.round++;
    if ((st.prey || st.source === 'street') && st.turn) { st.quiet = st.struck ? 0 : (st.quiet || 0) + 1; st.struck = false; }
    each(st, function (a) { return a.leaving && !a.gone; }).forEach(function (a) {
      settleOpen(st, a, ctx);
      a.gone = true; a.left = true; delete a.hid; release(st, a);
      a.fx = []; if (a.under) { a.under = null; a.down = false; }
      emit(st, 'left', { actor: a.id }, a.name + ' leaves the fight.');
    });
    // (Only a fight saved before people came in at once still has somebody waiting for this.)
    each(st, function (a) { return a.pending; }).forEach(function (a) { st.turnIdx = -1; slipIn(st, a, null, ctx); });
    if (st.round > 1) {
      each(st, function (b) { return !inQueue(b) && present(b) && (b.fx || []).length; }).forEach(function (b) { wearOff(st, b, ctx); fightFx(st, b, ctx); });
      crowd(st, ctx);
    }
    buildOrder(st);
    st.turnIdx = 0;
    if (st.round > 1) emit(st, 'round', { round: st.round }, 'Round ' + st.round + '.');
  }

  function beginTurn(st, a, ctx) {
    var t = st.turn;
    t.begun = true;
    t.startPos = posOf(ctx, a);
    t.moveFrom = t.startPos;
    t.deadline = ctx.now + CFG.turnMs;
    a.tradeDef = 0;                                    // a trade lasts until your next turn
    a.breather = 0;                                    // and so does the +2 from catching your breath
    var c = condsOf(a);
    if (a.inj.dazedNext || a.inj.staggered || c.one) t.one = true;
    t.dazed = !!a.inj.dazedNext;                        // shown as Dazed until this turn ends
    t.moveBy = !!a.moveBy && !t.one;
    a.inj.dazedNext = false;
    var slow = hindered(a);
    t.slow = slow;                                     // fixed for the turn, like the ring the game draws from it
    t.walkM = rankM(groundRank(a) - (slow ? 1 : 0));
    a.vuln = false;                                    // a Distracting attack leaves you open until now
    delete a.showing;                                  // and whoever blends in and moved too far is hard to see again
    cover(st, a, ctx);
    if (a.hid) { a.hid.out = false; if (a.hid.known) a.hid.at = t.startPos; }
    // The rolls their powers need this round are in by now (see lastingPowers), so this says how far a flyer may go.
    if (c.stuck) stayPut(a, t, c.stuck);
    if (c.lost || (c.turned && a.kind === 'player')) { t.lost = t.done = true; t.standard = t.move = false; t.pinned = t.pinned || t.startPos; }
    emit(st, 'turn', Object.assign({ actor: a.id, move: t.move, one: t.one, moveBy: t.moveBy, speed: slow ? 'half' : 'full', walk_m: t.pinned ? 0 : t.walkM, flying: flying(a), fly_m: flying(a) ? (t.pinned ? 0 : flyLimit(a, t)) : null, climb_m: climbNow(a, t) }, t.lost ? { lost: true } : {}), null);
    if (t.lost) emit(st, 'lost_turn', { actor: a.id, attack: (c.lost || c.turned).key, by: (c.lost || c.turned).by, conditions: stepOf(c.lost || c.turned).slice() },
      a.name + (c.lost ? (c.entranced === c.lost ? ' just stares, and loses their turn (' : ' loses their turn (') + saysOf(c.lost) + ').' : ' does what ' + c.turned.byName + ' wants, and loses their turn.'));
    if (t.lost && st.pace && a.kind !== 'player') t.nextAt = ctx.now + st.pace;
    if (a.kind === 'player') { sizeUp(st, a, ctx); if (t.flew) grounded(st, a, 'unreliable'); homingShots(st, a, ctx); }
  }

  /* ---------- sizing somebody up, and helping each other ---------- */
  // Assessment costs no action, so whoever has it does it by themself, at the start of their turn: Insight against Deception, once for
  // everybody they're up against and can see. An NPC's Deception is its Will, and a machine has none. Grunts of one name are sized
  // up together. Winning says how they hit and defend next to the hero, the second degree their attack bonus, the third their
  // defense. Only the hero hears about it: the event says who it's for, and nobody else gets the line (fightLog in lib/battle-db.js).
  function bestHit(x) { return x.attacks.reduce(function (n, k) { return k.ok !== false && rolled(k) ? Math.max(n, num(k.bonus) - weakHit(x, k)) : n; }, -99); }
  function guardOf(x) { return Math.max(defNow(x, 'dodge'), defNow(x, 'parry')); }
  function slyOf(x) { return x.kind === 'player' ? num(x.sly) - weakRanks(x, 'pre') : immuneTo(x, 'will') ? 0 : num(x.defs.will); }
  function sizeUp(st, a, ctx) {
    if (a.assess === null || a.assess === undefined || !up(a) || condsOf(a).lost) return;
    var done = a.sized || {}, now = {}, said = [], who = [];
    each(st, function (x) { return x.id !== a.id && x.kind !== 'bystander' && up(x) && !(x.id in done) && foe(st, a, x) && !walled(ctx, a, x) && veil(a, x) !== CFG.hiddenMod && !blind(a, x); }).forEach(function (x) {
      var k = x.minion ? 'n:' + x.name : x.id, mine = bestHit(a), g = guardOf(a);
      if (!now[k]) {
        var i = ctx.d20(), s = ctx.d20(), over = i + a.assess - weakRanks(a, 'awe') - rollPenalty(a) - s - slyOf(x), deg = over > 0 ? 1 + Math.floor(over / 5) : 0;
        var hit = bestHit(x), side = function (n, m) { return n > m ? 'better' : n < m ? 'worse' : 'same'; };
        now[k] = { x: x, n: 0, got: deg ? { hits: hit === -99 || mine === -99 ? null : side(hit, mine), defends: side(guardOf(x), g), hit: deg > 1 && hit !== -99 ? hit : null, defense: deg > 2 ? guardOf(x) : null } : false };
        said.push(k);
      }
      now[k].n++; done[x.id] = now[k].got; who.push(x.id);
    });
    if (!who.length) return;
    a.sized = done;
    var words = { better: 'better than you', worse: 'worse than you', same: 'as well as you' };
    var text = said.map(function (k) {
      var g = now[k].got, many = now[k].n > 1, name = now[k].x.name + (many ? ' ×' + now[k].n : ''), s = many ? '' : 's';
      if (!g) return name + ': you can’t tell.';
      if (g.hits === g.defends && g.hit === null && g.defense === null) return name + ': hit' + s + ' and defend' + s + ' ' + words[g.hits] + '.';
      return name + ': ' + (g.hits ? 'hit' + s + ' ' + words[g.hits] + (g.hit !== null ? ' (' + signed(g.hit) + ')' : '') + ', ' : '') + 'defend' + s + ' ' + words[g.defends] + (g.defense !== null ? ' (' + signed(g.defense) + ')' : '') + '.';
    }).join(' ');
    emit(st, 'assess', { actor: a.id, 'for': a.id, targets: who }, 'You size them up. ' + text);
  }

  // Shakes something off somebody: "dazed", "stunned" or "fatigue". A Hero Point does it for oneself (hero-recover), and with
  // Leadership for somebody else. Returns what it was in words, or null when there was nothing like it.
  function shakeOne(st, x, wh, ctx) {
    var j = x.inj, t = st.turn, mine = !!(t && t.id === x.id && t.begun), daze = having(x, 'dazed'), stun = stunning(x), worn = having(x, 'exhausted')[0] || having(x, 'fatigued')[0];
    var off = function (e) { endFx(st, x, e, { quiet: true, why: 'hero' }, ctx); };
    if (wh === 'dazed') {
      if (!j.dazedNext && !(mine && t.dazed) && !daze.length) return null;
      j.dazedNext = false; daze.forEach(off);
      if (mine && t.dazed) { t.dazed = false; wholeAgain(x, t, ctx); }
      return 'being Dazed';
    }
    if (wh === 'stunned') {
      if (!stun.length) return null;
      var how = 'being ' + saysOf(stun[0]);
      stun.forEach(off);
      openPrompts(st).forEach(function (q) { if (q.type === 'stunned' && q.target === x.id) closePrompt(st, q, ctx); });
      return how;
    }
    if (worn && !(j.fatigue >= 1)) {
      // Exhausted comes down to Fatigued, and Fatigued is gone.
      if (stepOf(worn).indexOf('exhausted') < 0) { off(worn); return 'their tiredness'; }
      if (worn.deg > 1 && worn.steps[0].indexOf('fatigued') >= 0) worn.deg = 1;
      else { worn.steps = worn.steps.slice(); worn.says = worn.says.slice(); worn.steps[worn.deg - 1] = ['fatigued']; worn.says[worn.deg - 1] = 'Fatigued'; }
      return 'the worst of their exhaustion';
    }
    if (!(j.fatigue >= 1)) return null;
    var was = j.fatigue; j.fatigue--;
    if (mine) { t.slow = hindered(x); t.walkM = rankM(groundRank(x) - (t.slow ? 1 : 0)); }
    return was >= 2 ? 'the worst of their exhaustion' : 'their fatigue';
  }
  // Somebody on this hero's side that Leadership can reach, with what it could take off them, worst first.
  function leadable(st, a, x) { return !a.lead || !x || x.id === a.id || x.kind !== 'player' || !up(x) || x.pending || against(st, a, x) ? [] : canShake(st, x, st.turn || {}); }

  // Helping a friend against somebody (the rulebook's Aid): an attack roll against 10, with whatever they could hit that enemy with
  // from here. It gives the friend 2, or 5 with three degrees, to hit that enemy or on the defense against them, until the end of
  // the friend's next turn. Teamwork makes the helper's roll 5 better.
  function aidOn(x, foeId, what) { var h = x && x.aided; return h && h.foe === foeId && h.what === what ? h.n : 0; }
  function helpWith(st, a, body, ctx) {
    var x = st.actors[String(body.target || '')], e = st.actors[String(body.against || '')], what = body.what === 'defense' ? 'defense' : 'attack';
    if (!x || x.id === a.id || x.kind !== 'player' || !up(x) || x.pending || against(st, a, x)) return fail('Pick somebody on your side.', 400);
    if (!e || !up(e) || e.pending || !foe(st, a, e)) return fail('Pick who you’re helping them against.', 400);
    if (cutOff(ctx, a, e)) return wallFail([e], a, ctx);
    var d = metres(posOf(ctx, a), posOf(ctx, e));
    var k = a.attacks.filter(function (y) { return y.ok && rolled(y) && !(y.act && !y.on) && !fadedOut(y) && !flawsOf(y).length && !y.tiring && !y.fades && (y.range !== 'close' || d === null || d <= (y.range_m || CFG.reachM) + 0.01); })
      .sort(function (y, z) { return num(z.bonus) - num(y.bonus); })[0];
    if (!k) return fail(e.name + ' is out of reach. You have to be able to attack them to help with that.', 400);
    return { x: x, e: e, k: k, what: what };
  }
  function lendHand(st, a, h, ctx) {
    var r = ctx.d20(), bonus = num(h.k.bonus) + a.helper - rollPenalty(a) - weakHit(a, h.k) + aimMod(a, h.e, h.k.range !== 'close'), total = r + bonus, deg = total >= 10 ? 1 + Math.floor((total - 10) / 5) : 0, n = deg > 2 ? 5 : deg ? 2 : 0;
    // The better help counts, and it doesn't add up. left: the turns of theirs it lasts for, this one if it's running.
    if (n && !(h.x.aided && h.x.aided.foe === h.e.id && h.x.aided.what === h.what && h.x.aided.n > n)) h.x.aided = { foe: h.e.id, what: h.what, n: n, by: a.id };
    emit(st, 'aid', { actor: a.id, target: h.x.id, foe: h.e.id, what: h.what, bonus: n, ok: n > 0 }, a.name + ' helps ' + h.x.name + ' against ' + h.e.name + ': ' + r + ' ' + signed(bonus) + ' = ' + total + ' against 10. ' +
      (n ? h.x.name + (h.what === 'attack' ? ' has +' + n + ' to hit ' + h.e.name : ' is +' + n + ' harder for ' + h.e.name + ' to hit') + ' until the end of their next turn.' : 'It doesn’t help.'));
    return { helped: n > 0, bonus: n, what: h.what, roll: { d20: r, bonus: bonus, total: total, dc: 10 } };
  }

  /* ---------- powers that need a roll before they work ---------- */
  // Check Required is a check against 10 + its rank. It gives one rank of the power for each point it comes to over that
  // number, so only matching it does nothing, and a natural 1 always fails it. Unreliable takes an 11 or more, once for each
  // round the power is used or kept up, and is all or nothing. The action is spent whatever comes up. With Luck or a Hero
  // Point in hand, a roll that falls short waits (see offers), and what the power was for waits with it. That is the job,
  // kept in the prompt: {do, needs, cap}. needs: the flaws still to get past, in order. cap: the ranks its check gave. do:
  // what happens then (goAhead), or if one stops it (stopped).
  function flawsOf(x) { return (x.check ? ['check'] : []).concat(x.unreliable ? ['unreliable'] : []); }
  function powerOf(a, key) { return a.attacks.concat(a.heals || [], a.parts || [], movesOf(a)).filter(function (x) { return x.key === key; })[0]; }
  // A power's own ranks (own: a Strength-based attack hits at more than those), and how many there are to use: what Fades
  // has worn off is gone, and a check may give only some of the rest (cap).
  function ranksOf(x) { return num(x.r !== undefined ? x.r : x.own !== undefined ? x.own : x.rank); }
  function ranksLeft(x, cap) { var n = Math.max(0, ranksOf(x) - (x.lost || 0)); return cap === undefined ? n : Math.min(n, cap); }
  // x.steps: a power that comes in steps instead of rank by rank, each of them [ranks, what those hide them from] (see
  // lib/hero-bar.js). Ranks between two steps count as the lower one. leastOf: the fewest that do anything.
  function inSteps(x, n) { return x.steps ? x.steps.reduce(function (got, s) { return n >= s[0] ? s[0] : got; }, 0) : n; }
  function leastOf(x) { return x.steps ? x.steps[0][0] : 1; }
  function checkBonus(a, c) { return num(c.bonus) - (c.ab ? weakRanks(a, c.ab) : 0) - rollPenalty(a); }
  function flawRoll(st, a, x, flaw, ctx) {
    var c = flaw === 'check' ? x.check : null, b = c ? checkBonus(a, c) : 0;
    var d = c ? dieFor(st, b, c.dc + leastOf(x), ctx) : ctx.d20();
    return { d20: d, bonus: b, total: d + b, dc: c ? c.dc : 11 };
  }
  // How many ranks this die gets them: 0 when the power doesn't work. r: the roll, for its bonus and its number. cap: what a
  // check before this roll gave. A natural 20 is a degree better, so one that falls only a degree short still gets the power
  // going.
  function flawGives(flaw, x, d, r, cap) {
    var has = ranksLeft(x, cap), n = d + r.bonus - r.dc;
    if (flaw !== 'check') return n >= 0 ? Math.max(1, inSteps(x, has)) : 0;
    if (d === 1) return 0;
    if (d === 20 && !degreesOf(d + r.bonus, r.dc, true)) n = Math.max(n, leastOf(x));
    return inSteps(x, Math.max(0, Math.min(n, has)));
  }
  // What another try would do for a roll: {now, least, ask}. The second die never counts as less than 11 and the better of
  // the two stands, so least is what it leaves them with at worst. ask: whether to offer it. That is when the power doesn't
  // work but could, or works in part and should come out a rank better or more (on average).
  function flawAgain(flaw, x, r, cap) {
    var now = flawGives(flaw, x, r.d20, r, cap), least = Infinity, more = 0;
    for (var d = 11; d <= 20; d++) { var n = Math.max(now, flawGives(flaw, x, d, r, cap)); least = Math.min(least, n); more += n - now; }
    return { now: now, least: least, ask: more >= (now ? 10 : 1) };
  }
  // n: the ranks it gives them.
  function flawSays(st, a, x, job, r, n) {
    var over = r.total - r.dc;
    if (job.needs[0] === 'check') emit(st, 'check', { actor: a.id, power: x.key, ok: n > 0, rank: n }, a.name + ' rolls ' + (x.check.skill || 'a check') + ' for ' + x.name + ': ' + dieText(st, r.d20) + ' ' + signed(r.bonus) + ' = ' + r.total + ' against ' + r.dc + '. ' +
      ((r.d20 === 1 && over >= 0) || (r.d20 === 20 && n && over < leastOf(x)) ? 'A natural ' + r.d20 + '. ' : n || over < 0 ? '' : over ? 'That’s one short. ' : 'A tie isn’t enough. ') + worksAt(x, n));
    else emit(st, 'unreliable', { actor: a.id, power: x.key, works: n > 0 }, a.name + '’s ' + x.name + ' is Unreliable: ' + r.d20 + '. ' + (job.do === 'keep' ? (n ? 'It holds this round.' : 'It doesn’t work this round.') : n ? 'It works.' : 'Nothing happens.'));
  }
  function worksAt(x, n) {
    var step = (x.steps || []).filter(function (s) { return s[0] === n; })[0];
    return !n ? 'It doesn’t work.' : step ? (step === x.steps[x.steps.length - 1] ? 'It works.' : 'It only hides them from ' + step[1] + '.') : n < ranksLeft(x) ? 'It works at ' + n + ' of ' + ranksLeft(x) + ' ranks.' : 'It works.';
  }
  // Makes the rolls a power still needs and then does its job. Gives back the action's result.
  // r: the first of those rolls, if it's already made: it waited, and may have been rerolled.
  // Outside a fight nothing waits. The result has the roll instead, for the site to offer another try: the one that stopped
  // it (roll, with the cap from a check before it), or for a power that was only switched on, the check just made (die).
  function tryPower(st, a, x, job, ctx, r) {
    while (job.needs.length) {
      var flaw = job.needs[0], n;
      if (!r) {
        r = flawRoll(st, a, x, flaw, ctx);
        if (offers(st, a) && flawAgain(flaw, x, r, job.cap).ask) {
          var p = askReroll(st, a, 'check', { kind: 'power', attack: x.name, power: x.key, flaw: flaw, roll: r, job: job }, ctx);
          return Object.assign(job.do === 'on' || job.do === 'ready' ? switched(a, x, job) : {}, { pending: true, prompt: p.id, roll: r, canReroll: true });
        }
        if (st.calm && flaw === 'check' && !st.took10) job.die = r;
      }
      n = flawGives(flaw, x, r.d20, r, job.cap);
      flawSays(st, a, x, job, r, n);
      if (!n) return Object.assign(stopped(st, a, x, job), st.calm ? { roll: r, cap: job.cap } : {});
      if (flaw === 'check') job.cap = n;
      job.needs.shift(); r = null;
    }
    return goAhead(st, a, x, job, ctx);
  }
  // rank: how many ranks of it work now, 0 while it's off.
  function switched(a, x, job) {
    var out = { activated: x.key, on: !!x.on, cost: job.cost, rank: x.mode ? moveRank(x) : partNow(x) };
    if (x.mode && !x.instant) out.flying = flying(a);
    return out;
  }
  // It works, with no more ranks than its check gave (job.cap). For something used once that goes along with it; a power that
  // stays on keeps it until it's switched on again (x.cap).
  function goAhead(st, a, x, job, ctx) {
    var res, cap = job.cap;
    if (job.do === 'attack') {
      if (cap !== undefined) { job.plan.cap = cap; if (job.plan.mode === 'split') fitShares(st, a, x, job.plan); }
      job.plan.off = ambush(st, a, job.plan.targets, ctx);
      if (job.plan.mode === 'split' && !job.plan.dice.length) job.plan.dice = [ctx.d20()];       // Split: one roll for all of them
      return launch(st, a, x, job.plan, ctx);
    }
    if (job.do === 'area') {
      var hit = caughtIn(st, job.at, x.radius_m || CFG.areaM, ctx, job.way).inside.map(function (row) { return row.id; }).filter(function (id) { return !spares(st, a, x, id); });
      res = blast(st, a, x, job.at, { way: job.way, effort: job.effort, deliberate: job.deliberate, cap: cap, off: ambush(st, a, hit, ctx) }, ctx);
      afterUse(st, a, x);
      return res;
    }
    if (job.do === 'heal') return healNow(st, a, x, st.actors[job.subject], cap, ctx);
    if (job.do === 'mind') return mindNow(st, a, x, st.actors[job.subject], job.let, cap, ctx);
    if (job.do === 'use') { res = { works: true, rank: inSteps(x, ranksLeft(x, cap)), die: job.die || null }; emit(st, 'power_on', { actor: a.id, power: x.key }, a.name + ' uses ' + x.name + '.'); afterUse(st, a, x); return res; }
    if (job.do === 'keep') { x.works = true; return { power: x.key, works: true }; }
    if (cap < ranksLeft(x)) x.cap = cap; else delete x.cap;       // nothing to remember when that's all it has
    if (job.do === 'on') { switchOn(st, a, x); if (x.steps) cover(st, a, ctx); } else readied(st, a, x);
    return switched(a, x, job);
  }
  // It doesn't.
  function stopped(st, a, x, job) {
    var t = st.turn;
    if (job.do === 'keep') { x.works = false; return { power: x.key, works: false }; }
    if (job.do === 'on') { x.on = false; x.failed = true; return switched(a, x, job); }
    if (job.do === 'ready') {
      // Teleporting is a move action, so a try that fails spends the move all the same: they stay where they made it.
      if (job.move && t.one) { t.standard = false; t.move = false; t.acted = true; }
      else if (job.move) { t.move = false; t.pinned = job.move.at; t.pinWord = 'on a teleport that didn’t work'; }
      return switched(a, x, job);
    }
    return Object.assign({ fizzled: true, flaw: job.needs[0] }, job.plan && job.plan.mode === 'one' ? { target: job.plan.targets[0] } : {});
  }

  /* ---------- powers that last: defenses with flaws ---------- */
  // A lasting power is "used" every round it's up, as the rulebook says for Fades. So: Unreliable rolls when it's
  // switched on and then once a round, Fades loses a rank at the end of each of your turns, and Distracting leaves
  // you open while it's up. Switching one on is when Check Required rolls and Tiring tires you; one with no
  // Activation switches itself on at your first turn (and tries again each turn if its check failed).
  // This runs just before the hero's turn begins, and a roll that waits for Luck or a Hero Point holds the turn up:
  // then it returns true, and is called again once that's settled. t.step is how far it got, two steps to a power
  // (switching itself on, then this round's roll). t.flew: they were in the air before any of it.
  function lastingPowers(st, a, t, ctx) {
    var list = (a.parts || []).concat(movesOf(a).filter(function (m) { return !m.instant; })), r = null;
    if (t.step === undefined) { t.step = 0; t.flew = aloft(a); }
    while (up(a) && t.step < list.length * 2 && !(r && r.pending)) {
      var p = list[Math.floor(t.step / 2)], upkeep = t.step++ % 2 === 1, first = !p.started;
      p.started = true;
      if (!ranksLeft(p)) r = null;                // faded out: nothing left to roll for
      else if (upkeep) r = p.on && p.unreliable ? tryPower(st, a, p, { do: 'keep', needs: ['unreliable'], cap: p.cap }, ctx) : null;
      else r = (first ? p.on && (p.check || p.tiring) : !p.on && p.failed && !p.act && !p.conc && !p.mode && !p.steps) ? tryPower(st, a, p, { do: 'on', needs: p.check ? ['check'] : [] }, ctx) : null;
    }
    return !!(r && r.pending);
  }
  // Someone who was flying, or holding on to a wall, and no longer is: the game finds the ground under them and reports the drop.
  function grounded(st, a, why) {
    if (aloft(a)) return;
    // No line in the log: the site can't tell whether they were off the ground. The line before it already
    // says why the power stopped, and a real drop gets its own line when the game reports it.
    emit(st, 'falls', { actor: a.id, why: why }, null);
  }
  // A movement power coming on says how far it takes them for the rest of this turn (nothing if the move
  // went on switching it on), and for Flight the same number as fly_m.
  function reachNow(st, a, p, e) {
    var t = st.turn || {};
    if (t.id !== a.id) return e;
    e.move_m = t.pinned ? 0 : moveLimit(a, t, p);
    if (p.mode === 'fly') e.fly_m = t.pinned ? 0 : flyLimit(a, t);
    if (p.mode === 'special') e.climb_m = climbNow(a, t);
    return e;
  }
  function switchOn(st, a, p) {
    p.on = true; p.failed = false; p.works = true;
    emit(st, 'power_on', p.mode ? reachNow(st, a, p, { actor: a.id, power: p.key, mode: p.mode }) : { actor: a.id, power: p.key }, a.name + '’s ' + p.name + ' is on.');
    if (p.tiring) tire(st, a, p.name);
  }
  function tire(st, a, what) {
    a.inj.fatigue++;
    emit(st, 'tired', { actor: a.id }, what + ' wears ' + a.name + ' out (Tiring). ' + ['', 'Fatigued.', 'Exhausted.', 'They drop.'][Math.min(3, a.inj.fatigue)]);
    if (a.inj.fatigue >= 3) knockOut(st, a);
  }
  // A Concentration power that is up drops when its owner's turn ends if the standard action went on something
  // else, or (on a one-action turn) if walking used the action, or if there was no action to take. The view shows the same
  // answer as "drops".
  function concDrops(p, t) { return !!p.conc && !!p.on && !!(t.lost || (t.acted && t.stdOn !== p.key) || (t.one && t.moved && !t.acted)); }
  // The end of someone's turn: Concentration powers drop if the standard action went on something else,
  // Fades powers lose a rank, and Secondary Effects from last round land again.
  function endTurn(st, a, t, ctx) {
    if (a.weak) shakeOff(st, a);
    delete a.aided;                                    // help from a friend lasts until here
    if (t.begun && a.kind === 'player' && up(a)) {
      var was = aloft(a);
      (a.parts || []).concat(movesOf(a)).forEach(function (p) {
        if (!p.on) return;
        // A leap or a teleport with a flaw is switched on for one turn at a time; its flaws were paid then.
        if (p.instant) { if (p.act || p.check || p.unreliable || p.tiring || p.fades || p.distracting) p.on = false; return; }
        if (concDrops(p, t)) {
          p.on = false;
          emit(st, 'power_off', p.mode ? { actor: a.id, power: p.key, mode: p.mode } : { actor: a.id, power: p.key }, a.name + '’s ' + p.name + ' drops: keeping it up takes their standard action (Concentration).');
          return;
        }
        if (p.fades && p.lost < p.r) {
          var had = inSteps(p, ranksLeft(p, p.cap)), left;
          p.lost++; a.inj.fades[(p.mode ? 'm:' : 'd:') + p.name] = p.lost; left = inSteps(p, ranksLeft(p, p.cap));
          // Nothing to say while it still has every rank its check gave.
          emit(st, 'fades', { actor: a.id, power: p.key }, left === had ? null : a.name + '’s ' + p.name + (!left ? ' is spent until they rest.' : p.steps ? ' fades. ' + worksAt(p, left) : ' fades to rank ' + left + '.'));
          if ((p.mode && p.lost >= p.r) || (p.steps && !left)) p.on = false;
        }
      });
      if (was) grounded(st, a, 'power');
      cover(st, a, ctx);
      slip(st, a, t, ctx);
    }
    fightFx(st, a, ctx);
    var due = (a.later || []).filter(function (s) { return s.due <= st.round; });
    if (!due.length) return;
    a.later = a.later.filter(function (s) { return s.due > st.round; });
    due.forEach(function (s) {
      var x = st.actors[s.target];
      if (!x || x.gone || x.pending || x.inj.dead || spent(x) || (s.fx && x.down)) return;
      emit(st, 'secondary', { actor: a.id, target: x.id }, s.attack + ' hits ' + x.name + ' again (Secondary Effect).');
      resist(st, x, s.rank, ctx, { from: a.id, fromName: a.name, attack: s.attack, key: s.key, fx: s.fx, def: s.def, pen: s.pen, deliberate: s.deliberate, unseen: s.unseen, help: s.help });
    });
  }
  // Secondary Effect: the hit lands once more at the end of the attacker's turn next round.
  // Hitting the same target again with it doesn't stack; it puts the second hit off another round.
  function later(st, a, atk, target, rank, how) {
    if (!atk.secondary || !a.later) return;
    a.later = a.later.filter(function (s) { return !(s.key === atk.key && s.target === target.id); });
    a.later.push({ key: atk.key, attack: atk.name, fx: atk.fx || undefined, target: target.id, rank: rank, def: atk.resist || 'tough', pen: atk.pen || 0, due: st.round + 1, deliberate: how.deliberate, unseen: how.unseen, help: how.help || 0 });
  }
  // Homing: a ranged attack that missed tries again at the start of your next turn, once per rank.
  // It loses its lock if the target is gone or down, or if a miss hits someone else (a stray shot).
  function homingShots(st, a, ctx) {
    var shots = a.homing || [];
    a.homing = [];
    shots.forEach(function (h) {
      var atk = a.attacks.filter(function (k) { return k.key === h.key; })[0], x = st.actors[h.target];
      if (!atk || !x || !up(x)) { emit(st, 'homing_lost', { actor: a.id, attack: h.key, target: h.target }, a.name + '’s ' + (atk ? atk.name : 'attack') + ' loses its target.'); return; }
      if (cutOff(ctx, a, x, atk)) {
        h.left--;
        if (h.left > 0) { a.homing.push(h); emit(st, 'homing', { actor: a.id, attack: h.key, target: x.id }, a.name + '’s ' + atk.name + ' can’t get past the wall to ' + x.name + ' yet.'); }
        else emit(st, 'homing_lost', { actor: a.id, attack: h.key, target: x.id }, a.name + '’s ' + atk.name + ' runs out of tries: there’s a wall in the way.');
        return;
      }
      var r = strike(st, a, atk, x, { homing: true, bonus: h.bonus, rank: h.rank, deliberate: h.deliberate, unseen: h.unseen }, ctx);
      if (r.roll && !r.roll.hit && !r.stray) {
        h.left--;
        if (h.left > 0) a.homing.push(h);
        else emit(st, 'homing_lost', { actor: a.id, attack: h.key, target: h.target }, a.name + '’s ' + atk.name + ' runs out of tries.');
      }
    });
  }
  // How far from where the turn began the hero may be: their walk, twice that after Keep moving.
  // Set when the turn begins, so Extra Effort's fatigue mid-turn doesn't shrink a ring the game already drew.
  function slowOf(a, t) { return t.slow !== undefined ? !!t.slow : hindered(a); }
  function walkLimit(a, t) {
    var w = rankM(groundRank(a) - (slowOf(a, t) ? 1 : 0));
    return t.double ? w * 2 : w;
  }
  // Going up a wall. Climbing is slower than walking by the rulebook's speed ranks: one with a rank of Wall-crawling, two
  // without it. So each metre up takes 2 or 4 metres of the walk, and with both ranks just 1. Coming down is free.
  function climbCost(a) { return [4, 2, 1][Math.min(2, climbRank(a))]; }
  // How far up the whole walk takes somebody with Wall-crawling (null without it).
  function climbNow(a, t) { return !climbRank(a) ? null : t.pinned ? 0 : r1(walkLimit(a, t) / climbCost(a)); }
  // How much of the way to a spot was a climb. The site only sees where people stand, so height that stairs or a jump could
  // give over the same ground is none, unless the game says they're on a wall (a fourth number in their position).
  function climbed(q, from) { var high = (num(q[2]) - num(from[2])) / 100; return Math.max(0, q[3] ? high : high - flat(q, from) - CFG.hopM); }
  // How far one of the hero's movement powers takes them this turn (twice that after Keep moving).
  function moveLimit(a, t, m) {
    var rank = moveRank(m);
    if (!rank || m.mode === 'special') return 0;
    var d = moveM(m, rank, slowOf(a, t));
    return t.double ? d * 2 : d;
  }
  // The furthest any of them reaches through the air (or water, or the ground): flying, a leap, a teleport.
  // These are measured in a straight line, height included; walking is measured along the ground, plus what was climbed.
  function lineLimit(a, t) {
    var best = 0;
    movesOf(a).forEach(function (m) { if (m.mode !== 'ground') best = Math.max(best, moveLimit(a, t, m)); });
    return best;
  }

  // The game reports where people stand and keeps heroes inside their ring; this checks it again,
  // in case a client gets around the game. While the fight runs, a hero stays put off their turn
  // and walks no further than their ring on it. Someone still joining or walking out isn't held.
  // Takes the spots the game sent and the ones the site has; gives back the spots to save, and for
  // anyone too far, the spot the site keeps instead (the last good one) and why, worded for that player.
  // Inside the turn's reach: within the walk, or within a flight, leap or teleport in a straight line. per: how much of the walk
  // a metre of climbing takes.
  function within(from, limit, line, per) {
    return function (q) { return flat(q, from) + per * climbed(q, from) <= limit + CFG.walkSlackM || (line > 0 && metres(q, from) <= line + CFG.walkSlackM); };
  }
  function checkWalk(st, sent, had) {
    var keep = {}, back = {}, why = {}, t = st.turn || {};
    for (var id in sent) {
      var p = sent[id], a = st.actors[id], was = had[id] || null;
      if (!a || a.kind !== 'player' || st.status !== 'running' || a.gone || a.pending || a.leaving || !was) { keep[id] = p; continue; }
      var wall = p[3] ? [1] : [], low = Math.min(num(p[2]), num(was[2])), rose = (num(p[2]) - num(was[2])) / 100;
      if (!(t.id === id && t.begun && up(a))) {
        // Small slips aren't saved either, so they can't add up to a walk or a climb.
        if (flat(p, was) > CFG.walkSlackM || rose > CFG.hopM) { back[id] = was; why[id] = 'You moved ' + r1(metres(p, was)) + ' m when it wasn’t your turn. You stay put until it is.'; }
        // Coming down is the game's to say: someone knocked out of the air comes down where they were.
        else if (low !== num(was[2]) || !p[3] !== !was[3]) keep[id] = [was[0], was[1], low].concat(wall);
        continue;
      }
      // A move spent switching a power on (Activation) holds the hero where they did it.
      var from = t.pinned || t.startPos, limit = t.pinned ? 0 : walkLimit(a, t), line = t.pinned ? 0 : lineLimit(a, t), per = climbCost(a);
      var inside = within(from, limit, line, per);
      if (!from || inside(p)) { keep[id] = p; continue; }
      // Their reach shrank under them: Flight ended mid-turn after they had flown past their walk. The spot
      // they had reached still stands. They go no further along the ground, but they can come down.
      var beyond = !inside(was);
      if (beyond && flat(p, was) <= CFG.walkSlackM && rose <= CFG.walkSlackM) { keep[id] = [was[0], was[1], low].concat(wall); continue; }
      back[id] = beyond ? [was[0], was[1], low] : was;
      why[id] = beyond ? 'You’ve gone as far as you can this turn, so you stay where you are.'
        : t.stuck ? t.stuck.name + ' holds you where you are.'
        : t.lost ? 'You lose this turn, so you stay where you are.'
        : t.done ? 'Your turn is over, so you stay where you are.'
        : t.pinned ? 'You spent your move ' + (t.pinWord || 'switching a power on') + ', so you stay where you did it.'
        : line > limit ? 'You went ' + r1(metres(p, from)) + ' m from where your turn began. You can go ' + line + ' m' + (t.double ? ' (two moves)' : '') + '.'
        : climbed(p, from) && flat(p, from) <= limit + CFG.walkSlackM ? 'You climbed ' + r1(climbed(p, from)) + ' m' + (flat(p, from) >= 1 ? ' and walked ' + r1(flat(p, from)) + ' m' : '') + '. This turn takes you ' + r1(limit / per) + ' m up at most' + (t.double ? ' (two moves)' : '') + ', and less if you walk too.'
        : 'You went ' + r1(flat(p, from)) + ' m from where your turn began. You can go ' + limit + ' m' + (t.double ? ' (twice your walk)' : '') + '.';
    }
    for (var b in back) back[b] = back[b].slice(0, 3);
    return { keep: keep, back: back, why: why };
  }

  // Run the fight forward: enemy turns, timeouts, joiners and the end. Stops when a player has to act.
  function tick(st, ctx) {
    if (st.status === 'waiting' && ctx.now >= st.waitUntil) return begin(st, ctx);
    if (st.status !== 'running') return st;
    st.now = ctx.now;
    each(st, function (a) { return a.kind === 'player'; }).forEach(function (a) { var p = posOf(ctx, a); if (p && p[3]) a.onWall = true; else delete a.onWall; });
    each(st, function (a) { return !!a.fresh; }).forEach(function (a) { if (!justCame(ctx, a)) delete a.fresh; });
    for (var guard = 0; guard < 400; guard++) {
      expirePrompts(st, ctx);
      // Someone who has just started dying rolls Fortitude there and then, and again on each of their turns.
      each(st, function (x) { return x.inj && x.inj.dyingNew; }).forEach(function (x) { delete x.inj.dyingNew; if (x.inj.dying && !x.inj.dead) dyingRoll(st, x, ctx, true); });
      if (openPrompts(st).length) {
        // A roll is waiting (say, the Toughness roll for a fall on their own turn). The hero whose turn it
        // is may still step back meanwhile, so what the view says about their move stays true.
        var pt = st.turn, pa = pt && pt.begun && st.actors[pt.id];
        if (pa && pa.kind === 'player' && up(pa)) trackMove(st, pa, ctx);
        return st;
      }
      if (checkEnd(st, ctx)) return st;
      var t = st.turn, a = t && st.actors[t.id];
      if (!t || !t.id) { nextTurn(st, ctx); continue; }
      if (!t.begun) {
        if (!a || a.gone || a.pending || a.inj.dead) { nextTurn(st, ctx); continue; }
        if (a.effortDue) {
          // With a Hero Point in hand (and a game that can show the offer) the turn waits for the choice.
          if (offers(st, a, 'effort') && up(a) && !t.effortAsked) { t.effortAsked = true; askReroll(st, a, 'effort', { attack: 'Extra Effort', roll: { effort: true } }, ctx); continue; }
          settleEffort(st, a);
        }
        if (!t.mended) { t.mended = true; mend(st, a); wearOff(st, a, ctx); }
        if (a.down) { if (a.inj.dying) dyingRoll(st, a, ctx); nextTurn(st, ctx); continue; }
        var gone = condsOf(a).lost;
        // About to lose the turn with a Hero Point in hand, which shakes that off: the turn waits for the choice.
        if (gone && offers(st, a, 'stunned') && !t.stunAsked) { t.stunAsked = true; askReroll(st, a, 'stunned', { attack: gone.name, fromName: gone.byName, effect: saysOf(gone), roll: { stunned: true } }, ctx); continue; }
        if (a.kind === 'player' && !gone && lastingPowers(st, a, t, ctx)) continue;       // one of their powers waits for Luck or a Hero Point
        if (up(a)) beginTurn(st, a, ctx); else nextTurn(st, ctx);                  // (a Tiring one can be the last straw)
        continue;
      }
      if (!up(a)) { nextTurn(st, ctx); continue; }
      if (a.kind !== 'player') {
        if (!t.done && each(st, function (x) { return justCame(ctx, x); }).length) return st;      // the game is still looking at where the walls are
        if (!t.done) {
          // (somebody who only stands by has nothing to wait for)
          if (st.pace && a.kind === 'enemy' && !(st.source === 'street' && a.idle && !each(st, function (p) { return p.kind === 'player' && against(st, a, p); }).length)) {
            if (!t.actAt) t.actAt = ctx.now + st.pace;
            if (ctx.now < t.actAt) return st;
          }
          var was = st.seq;
          t.done = true; if (a.kind === 'enemy') npcTurn(st, a, ctx); else sceneTurn(st, a, ctx);
          if (st.pace && st.seq > was) t.nextAt = ctx.now + st.pace;
          continue;
        }
        if (st.pace && t.nextAt && ctx.now < t.nextAt) return st;
        if (t.grabs) { var mark = st.actors[t.grabs]; delete t.grabs; if (inReach(a, mark, ctx)) { seize(st, a, mark); t.nextAt = ctx.now + st.pace; continue; } }
        if (t.goes) { delete t.goes; away(st, a); }
        nextTurn(st, ctx); continue;
      }
      trackMove(st, a, ctx);
      if (t.done || (!t.standard && !t.move && !t.takedown)) { nextTurn(st, ctx); continue; }
      if (ctx.now > t.deadline) { emit(st, 'timeout', { actor: a.id }, a.name + ' ran out of time.'); nextTurn(st, ctx); continue; }
      return st;
    }
    return st;
  }

  // The game reports where people stand, and keeps the walk inside the hero's speed.
  // A move only counts once it's settled: walk back to where it started and it never happened.
  // It's spent for good when the standard action comes after it (rulebook: one move, before or
  // after the action, not split), unless the hero has Move-by Action. With one action (Dazed or
  // Staggered), walking is that action until they step back.
  function trackMove(st, a, ctx) {
    var t = st.turn, p = posOf(ctx, a);
    if (!p) return;
    if (!t.startPos) t.startPos = p;
    if ((t.stuck || t.lost) && !t.pinned) t.pinned = t.startPos;
    if (!t.moveFrom) t.moveFrom = t.startPos;
    t.moved = !!t.settled || metres(p, t.moveFrom) > 1;
    if (t.one && !t.acted && !t.done) t.standard = !t.moved;
    // Whoever blends in shows while they're further than half their distance from where the turn began (see hiding).
    if (hiders(a).some(function (x) { return x.blend; })) { if (hurried(a, t, p)) a.showing = true; else delete a.showing; }
  }

  function checkEnd(st, ctx) {
    var players = each(st, function (a) { return a.kind === 'player' && present(a); });
    var onFeet = function (a) { return a && !a.gone && !a.down && !(a.kind === 'enemy' && controlled(a)); };
    var standingP = players.filter(onFeet);
    var enemies = each(st, function (a) { return a.kind === 'enemy' && present(a); });
    var result = null;
    if (st.source === 'street') { if (!stillOn(st, onFeet)) result = 'street'; }
    else if (st.source === 'pvp') { if (!standingP.some(function (a) { return standingP.some(function (b) { return atOdds(st, a.id, b.id); }); })) result = 'pvp'; }
    else if (st.prey && !enemies.length) {
      // Only bystanders to fight: it goes on until none of them is left standing, or the heroes leave or stop.
      if (!players.length || (st.quiet || 0) >= CFG.quietRounds || !each(st, function (b) { return b.kind === 'bystander' && up(b); }).length) result = 'bystanders';
      else if (!standingP.length) result = 'heroes_down';
    }
    else if (!enemies.filter(onFeet).length) result = 'stopped';
    else if (!players.length) result = 'escaped';
    else if (!standingP.length) result = 'heroes_down';
    if (!result) return false;
    finish(st, result, ctx, null);
    return true;
  }

  /* ---------- Hero Points: kept on the character, earned in fights ---------- */
  function spendHero(a) { a.hero--; a.heroSpent = (a.heroSpent || 0) + 1; }
  // Luck rerolls a die the way a Hero Point does, once a round, as many times as its rank until it comes back.
  function luckLeft(a) { return Math.max(0, num(a.luck) - num(a.luckUsed)); }
  function luckReady(st, a) { return luckLeft(a) > 0 && a.luckRound !== st.round; }
  // Can they pay for this prompt? Shaking off Extra Effort isn't a reroll, so only a Hero Point does that.
  function canSpend(st, a, type) { return a.hero > 0 || (!heroOnly(type) && luckReady(st, a)); }
  function heroOnly(type) { return type === 'effort' || type === 'stunned'; }
  // Pay for a reroll: Luck first when there is some, unless the player asks for one or the other ("use").
  function payReroll(st, a, p, use) {
    var ready = !heroOnly(p.type) && luckReady(st, a);
    if (use === 'luck' && !ready) return fail(heroOnly(p.type) ? 'Luck can’t shake off ' + (p.type === 'effort' ? 'Extra Effort' : 'being ' + p.effect) + '. That takes a Hero Point.' : luckLeft(a) ? 'You’ve already used Luck this round.' : 'You have no Luck left.');
    if (ready && use !== 'hero') {
      if (!num(a.luckUsed)) a.luckBack = (st.now || 0) + CFG.luckEveryMs;
      a.luckUsed = num(a.luckUsed) + 1; a.luckSpent = num(a.luckSpent) + 1; a.luckRound = st.round; p.use = 'luck';
      return null;
    }
    if (a.hero < 1) return fail('You have no Hero Points left.');
    spendHero(a); p.use = 'hero';
    return null;
  }
  function paidWith(p) { return p.use === 'luck' ? ' uses Luck: ' : ' spends a Hero Point: '; }
  // How much of a fight one enemy is: 1 for a villain of the heroes' own level, double for every two levels
  // above, half for every two below, and a quarter of that for a minion. Its level is worked out from its
  // numbers, so an enemy staff made or changed is rated by what it can do.
  function levelOf(x) {
    var d = x.defs || x, atk = 0;
    if (!(x.attacks || []).length) return 0;
    x.attacks.forEach(function (k) { atk = Math.max(atk, k.range === 'area' || k.range === 'perception' ? num(k.rank) : (num(k.bonus) + num(k.rank)) / 2); });
    return (atk + ((num(d.dodge) + num(d.parry)) / 2 + num(d.tough)) / 2) / 2;
  }
  function threatOf(x) {
    return (x.attacks || []).length ? Math.pow(2, (levelOf(x) - CFG.threatPL) / 2) * (x.minion ? 0.25 : 1) : 0;
  }
  // A real threat: enough of it for everyone who came to the fight. A hero two levels up takes twice as much.
  // to: one hero, in a street scene. Then it's only the ones who were against them, for everybody who had those against them.
  function realThreat(st, to) {
    var sum = 0, heroes = 0, theirs = to && each(st, function (x) { return x.kind === 'enemy' && against(st, to, x); });
    if (to) {
      each(st, function (a) { return a.kind === 'player' && theirs.some(function (x) { return against(st, a, x); }); }).forEach(function (a) { heroes += Math.pow(2, ((a.pl || CFG.threatPL) - CFG.threatPL) / 2); });
      theirs.forEach(function (x) { sum += threatOf(x); });
      return heroes > 0 && sum + 1e-9 >= CFG.threatNeed * heroes;
    }
    each(st, function (a) { return a.kind === 'player'; }).forEach(function (a) { heroes += Math.pow(2, ((a.pl || CFG.threatPL) - CFG.threatPL) / 2); });
    each(st, function (a) { return a.kind === 'enemy'; }).forEach(function (a) { sum += threatOf(a); });
    return heroes > 0 && sum + 1e-9 >= CFG.threatNeed * heroes;
  }
  // Beating a real threat with no bystander hurt pays everyone still in it who did something, except a hero who went
  // for a bystander themselves. So does being knocked out by one, won or lost. One point a fight, one a day, and never
  // past the most they can hold.
  function payHeroes(st, result, tally, ctx) {
    var paid = {}, street = result === 'street';
    if (!street && (st.source === 'pvp' || ['stopped', 'heroes_down', 'escaped'].indexOf(result) < 0 || !realThreat(st))) return paid;
    each(st, function (a) { return a.kind === 'player' && !a.gone && !a.pending && a.took && !a.inj.dead; }).forEach(function (a) {
      // (In a street scene nobody answers for what somebody else did.)
      var why = (street ? endedFor(st, a) === 'won' : result === 'stopped' && !tally.attacked) && !tally.hurt && !a.menace ? 'win' : a.felled ? 'setback' : null;
      if (!why || (street && !realThreat(st, a))) return;
      if (a.hero >= CFG.heroMax) { emit(st, 'hero_limit', { actor: a.id, what: 'full' }, a.name + ' already holds ' + CFG.heroMax + ' Hero Points, the most anyone can.'); return; }
      if (num(a.heroNext) > ctx.now) { emit(st, 'hero_limit', { actor: a.id, what: 'day' }, a.name + ' already earned a Hero Point in the last day.'); return; }
      a.hero++; paid[a.id] = why;
      emit(st, 'hero_earned', { actor: a.id, what: why }, a.name + ' earns a Hero Point: ' + (why === 'win' ? 'a real threat stopped, and no bystander hurt.' : 'knocked out standing up to a real threat.'));
    });
    return paid;
  }

  // Standing in a real fight earns a power point too, won or lost. The site keeps the count: it pays at most one a day
  // and so many a week, so this only says who stood, and tells the ones it will pay.
  function payGrowth(st, result, ctx) {
    var stood = [], street = result === 'street';
    if (!street && (st.source === 'pvp' || ['stopped', 'heroes_down', 'escaped'].indexOf(result) < 0 || !realThreat(st))) return stood;
    each(st, function (a) { return a.kind === 'player' && !a.gone && !a.pending && a.took && !a.inj.dead; }).forEach(function (a) {
      if (street && !realThreat(st, a)) return;
      stood.push(a.id);
      var g = a.grow; if (!g || g.full || num(g.next) > ctx.now) return;
      var up = (num(g.earned) + 1) % CFG.levelEvery === 0, lvl = a.pl + 1;
      emit(st, 'point_earned', up ? { actor: a.id, level: lvl } : { actor: a.id }, a.name + ' earns a power point' + (up ? ' and reaches level ' + lvl + '!' : '.'));
    });
    return stood;
  }

  function finish(st, result, ctx, by) {
    if (st.status !== 'running' && st.status !== 'waiting') return;
    st.status = 'ended';
    for (var k in st.prompts) st.prompts[k].open = false;
    each(st, function (a) { return !!a.holding; }).forEach(function (a) { release(st, a, 'end'); });
    var by_ = each(st, function (a) { return a.kind === 'bystander'; });
    // attacked: hurt by a hero on purpose. hurt: everyone else who was (stray shots, blasts, the enemy). attackers: who
    // went for a bystander on purpose, whether or not they hit; only there when somebody did.
    var tally = { safe: 0, clear: 0, hurt: 0, attacked: 0 };
    // Somebody an attack on them left asleep or stuck in a net was attacked too. One it caught by accident is none the worse.
    by_.forEach(function (b) { if (b.onPurpose) tally.attacked++; else if (b.down && !b.under) tally.hurt++; else if (b.cleared) tally.clear++; else tally.safe++; });
    var went = each(st, function (a) { return !!a.wentFor; }).map(function (a) { return a.name; });
    if (went.length) tally.attackers = went;
    // Between players, whoever is still standing has won: none of them is against another any more.
    var won = result === 'pvp' ? each(st, function (a) { return a.kind === 'player' && up(a); }) : [], winner = won.length === 1 ? won[0].id : null;
    var players = {};
    each(st, function (a) { return a.kind === 'player'; }).forEach(function (a) {
      var j = a.inj;
      // Extra Effort not yet paid for goes home with them.
      if (a.effortDue) { j.fatigue = Math.min(3, j.fatigue + a.effortDue); a.effortDue = 0; if (j.fatigue >= 3) j.out = true; }
      // Diehard would have made them stable next round, so nobody with it goes home dying.
      if (a.diehard && j.dying && !j.dead) steady(st, a);
      players[a.id] = { charId: a.charId, inj: { bruises: j.bruises, staggered: j.staggered, out: j.out, dying: j.dying, dead: j.dead, fatigue: j.fatigue, fades: j.fades || {} } };
      if (slowLeft(j)) players[a.id].inj.slow = j.slow;
      // A power that's still on goes on with the ranks its check gave (see makePlayer).
      var caps = Object.assign({}, a.caps);
      (a.parts || []).concat(movesOf(a)).forEach(function (p) { if (p.on && p.cap && !p.instant) caps[(p.mode ? 'm:' : 'd:') + p.name] = p.cap; });
      if (Object.keys(caps).length) players[a.id].inj.caps = caps;
    });
    var paid = payHeroes(st, result, tally, ctx);
    Object.keys(paid).forEach(function (id) { players[id].earned = paid[id]; });
    payGrowth(st, result, ctx).forEach(function (id) { players[id].stood = true; });
    st.end = { result: result, tally: tally, winner: winner, by: by || null, at: ctx.now, players: players };
    if (result === 'pvp') st.end.winners = won.map(function (a) { return a.id; });
    if (st.source === 'street') { st.end.people = {}; each(st, function (a) { return a.kind === 'player'; }).forEach(function (a) { st.end.people[a.id] = { went: wentAt(a), how: endedFor(st, a) }; }); }
    var words = { stopped: 'Your side won.', escaped: 'Everyone on your side is gone, and the others get away.', heroes_down: 'Everyone on your side is down.',
      pvp: winner ? won[0].name + ' is the last one standing.' : won.length ? people(won) + ' are the last ones standing.' : 'Nobody is left standing.', bystanders: 'The attack on bystanders is over.',
      street: 'It’s over.', staff_ended: 'Staff ended the fight.', aborted: 'The fight was called off.' };
    emit(st, 'end', Object.assign({ result: result, tally: tally, winner: winner, winners: st.end.winners }, st.end.people ? { people: st.end.people } : {}),
      (words[result] || 'The fight is over.') + (by_.length ? ' Bystanders: ' + tally.safe + ' safe, ' + tally.clear + ' got clear, ' + tally.hurt + ' hurt' + (tally.attacked ? ', ' + tally.attacked + ' attacked on purpose' : '') + '.' : ''));
  }

  /* ---------- rolls ---------- */
  // With nobody pressing them (outside a fight) a check counts the die as 10 when that is enough, which is the
  // rulebook's routine check. Otherwise, and always in a fight, they roll.
  function dieFor(st, bonus, dc, ctx) {
    if (!st.calm) return ctx.d20();
    st.took10 = CFG.calmTen && !st.insist && 10 + bonus >= dc;
    return st.took10 ? 10 : ctx.d20();
  }
  function dieText(st, d) { return (st.took10 ? 'no need to roll, ' : '') + d; }
  // What a lasting power adds right now: nothing while it's off or failing its Unreliable roll, less once it fades or when
  // its check gave only part of it.
  function partNow(p) { return p.on && p.works !== false ? inSteps(p, ranksLeft(p, p.cap)) : 0; }
  // A defense as it stands this moment, after any of the hero's powers that are off or faded.
  // Protection and armor don't stack, so switching Protection off can leave the armor counting.
  function defNow(a, k) {
    var d = num(a.defs && a.defs[k]), protOff = 0, otherOff = 0;
    (a.parts || []).forEach(function (p) {
      if (p.def !== k) return;
      var off = p.r - partNow(p);
      if (p.prot) protOff += off; else otherOff += off;
    });
    if (protOff) d = d - Math.max(a.prot, a.armor) + Math.max(a.prot - protOff, a.armor);
    return d - otherOff - weakDef(a, k);
  }
  // Poison (Scorpion Stinger) weakens one ability. It takes power points, and a rank costs 2, so a rank is gone
  // for every 2 points lost. What a fight reads off each ability goes down with it: Stamina is in Toughness and
  // Fortitude, Agility in Dodge, Fighting in Parry and close attacks, Dexterity in ranged attacks, Awareness in
  // Will, and Strength in the rank of attacks that use it (an enemy's close attacks).
  var WEAK_DEF = { tough: 'sta', fort: 'sta', dodge: 'agl', parry: 'fgt', will: 'awe' };
  var ABILITY = { str: 'Strength', sta: 'Stamina', agl: 'Agility', dex: 'Dexterity', fgt: 'Fighting', int: 'Intellect', awe: 'Awareness', pre: 'Presence' };
  function weakRanks(a, ab) { return a && a.weak && a.weak[ab] ? Math.floor(a.weak[ab] / 2) : 0; }
  function weakDef(a, k) { return weakRanks(a, WEAK_DEF[k]); }
  function weakHit(a, atk) { return atk.range === 'close' ? weakRanks(a, 'fgt') : atk.range === 'ranged' ? weakRanks(a, 'dex') : 0; }
  function weakRank(a, atk) { return atk.str || (a.kind !== 'player' && atk.range === 'close') ? weakRanks(a, 'str') : 0; }
  // Vulnerable (Distracting): Dodge and Parry are halved, rounding up.
  // Holding someone leaves an enemy vulnerable too (the rulebook's grab), and so does climbing without both ranks of Wall-crawling.
  function vulnerable(a) { return !!a.vuln || !!a.holding || (!!a.onWall && climbRank(a) < 2) || (a.parts || []).concat(movesOf(a)).some(function (p) { return p.distracting && p.on && !p.instant; }) || !!condsOf(a).vulnerable; }
  // Defenseless: Dodge and Parry are nothing at all. Anybody can hit them without rolling, and a hit somebody does roll for is a
  // critical. It goes for whoever is out of the fight too.
  function helpless(a) { return !!a.down || !!condsOf(a).defenseless; }
  // Prone: −5 to your own close attacks (not for somebody who slithers); close attacks against you get +5 and ranged ones −5.
  // Someone held in front of the target is partial cover: −2 to ranged attacks, unless Precise Attack ignores it.
  // Hidden: −5 against somebody you can't see, −2 when they're only hazy (see unseen).
  function aimMod(a, target, ranged) { return (a.prone && !ranged && !waysOf(a).slither ? -5 : 0) + (target.prone ? (ranged ? -5 : 5) : 0) + (ranged && target.holding && !(a.precise || {}).cover ? -2 : 0) - unseen(a, target, ranged); }
  // off: the attack comes from somebody they haven't found. That halves Dodge and Parry the way being vulnerable does.
  function activeDef(a, k, off) { var d = defNow(a, k) + (a.tradeDef || 0) + (a.breather || 0); return condsOf(a).defenseless ? 0 : off || vulnerable(a) ? Math.ceil(d / 2) : d; }
  // Impervious Toughness right now: never more than the Toughness itself.
  function impNow(a) {
    if (a.kind !== 'player') return num(a.imp);
    var t = 0;
    (a.parts || []).forEach(function (p) { if (p.imp && p.def === 'tough') t += partNow(p); });
    return Math.max(0, Math.min(t, defNow(a, 'tough')));
  }
  // Defensive Roll is an active defense: it is gone while they are vulnerable or can't defend themselves at all.
  function toughBonus(a) { return defNow(a, 'tough') - (a.droll && (helpless(a) || vulnerable(a)) ? a.droll : 0) - a.inj.bruises - rollPenalty(a); }
  // An injury roll with another defense (Alternate Resistance) takes the same penalties as Toughness.
  function resistBonus(a, k) { return !k || k === 'tough' ? toughBonus(a) : defNow(a, k) - a.inj.bruises - rollPenalty(a); }
  // What being worn out takes off every roll: 2 when Exhausted or Impaired, 5 when Disabled.
  function rollPenalty(a) { var c = condsOf(a); return c.disabled ? 5 : a.inj.fatigue >= 2 || c.impaired ? 2 : 0; }
  // Each 5 you miss by is one more degree of failure; a natural 20 counts one degree better.
  function degreesOf(total, dc, nat20) {
    var d = total >= dc ? 0 : 1 + Math.floor((dc - total) / 5);
    if (nat20 && d > 0) d--;
    return d;
  }
  function defenceOf(target, ranged, off) { return activeDef(target, ranged ? 'dodge' : 'parry', off); }
  // What a d20 needs to show for this attack to land: 2 to 20 (a 1 always misses, a 20 always hits).
  function needToHit(a, atk, target, o) {
    var aim = aimAt(a, atk, target, o || {});
    return Math.max(2, Math.min(20, aim.dc - aim.bonus));
  }

  /* ---------- injuries ---------- */
  // Every "grab" gets its "release", so the game always knows when to let go. why: nobody let go of anybody, "down" (the hostage
  // is out of it) or "end" (the fight is over). Those have no line of their own.
  function release(st, a, why) {
    if (a.holding && st.actors[a.holding]) {
      var h = st.actors[a.holding]; h.heldBy = null;
      emit(st, 'release', Object.assign({ actor: a.id, target: h.id }, why ? { why: why } : {}), why ? null : a.name + ' lets go of ' + h.name + '.');
    }
    a.holding = null;
    if (a.heldBy && st.actors[a.heldBy]) { st.actors[a.heldBy].holding = null; emit(st, 'release', { actor: a.heldBy, target: a.id, why: 'down' }, null); }
    a.heldBy = null;
  }
  // For the lines that say somebody is hurt, out, dying or dead: whose hit it was and with what (o, see resist). Nobody's
  // when they fell, or wore themselves out.
  function doneBy(st, data, o) {
    if (o && o.from && st.actors[o.from]) { data.by = o.from; data.attack = o.attack; }
    return data;
  }
  function knockOut(st, a, why, o) {
    var was = aloft(a);
    a.down = true; a.inj.out = true; a.restFrom = st.round; a.fx = []; a.under = null; release(st, a);
    delete a.hid;                                       // whoever is lying there isn't hidden from anybody
    emit(st, 'down', doneBy(st, { target: a.id }, o), a.name + (st.calm ? ' passes out.' : ' is out of the fight.') + (why ? ' ' + why : ''));
    dropPowers(st, a, ' drops with them.');
    if (was) grounded(st, a, 'out');
  }
  // Sustained powers end when you can't keep them up. A Continuous (or Permanent) one carries on.
  function dropPowers(st, a, words) {
    movesOf(a).forEach(function (m) { if (m.on && !m.instant && !m.continuous && !m.permanent) m.on = false; });
    (a.parts || []).forEach(function (p) {
      if (!p.sustained || !p.on) return;
      p.on = false; p.dropped = !p.steps;               // a power that hid them has to be switched on again, like Flight
      emit(st, 'power_off', { actor: a.id, power: p.key }, a.name + '’s ' + p.name + words);
    });
  }
  // Able to again: a sustained defense that dropped comes back as a free action, unless switching it on costs an action. One that
  // takes a check is rolled for again as their next turn begins (see lastingPowers).
  function bringBack(a) { (a.parts || []).forEach(function (p) { if (p.dropped) { p.dropped = false; if (!p.act) { if (p.check) p.failed = true; else p.on = true; } } }); }
  // Apply a failed (or passed) Toughness roll. o: where the hit came from (see resist). A hurt bystander's event also says
  // whether it was on purpose.
  function injure(st, a, deg, o) {
    if (!deg) { emit(st, 'shrug', { target: a.id }, a.name + ' shrugs it off.'); return 'none'; }
    if (a.kind === 'bystander') {
      a.down = true; a.hurt = true; a.fx = []; a.under = null; release(st, a);
      var ev = emit(st, 'down', doneBy(st, { target: a.id, bystander: true }, o), a.name + ' is hurt.');
      if (o && o.deliberate) { ev.deliberate = true; a.onPurpose = true; if (o.unseen) ev.unseen = true; }
      return 'hurt';
    }
    if (a.minion) { var lay = a.down; a.down = true; a.fx = []; a.under = null; release(st, a); emit(st, 'down', doneBy(st, { target: a.id }, o), a.name + (lay ? ' won’t be getting up again.' : ' goes down.')); return 'out'; }
    var j = a.inj;
    if (j.dying) { j.dead = true; a.down = true; emit(st, 'dead', doneBy(st, { target: a.id }, o), a.name + ' dies.'); return 'dead'; }
    // wound: what left them dying, so a death that comes later still says whose doing it was.
    if (j.out) { j.dying = true; j.fails = 0; j.dyingNew = true; a.wound = o ? { from: o.from, attack: o.attack } : null; emit(st, 'dying', doneBy(st, { target: a.id }, o), a.name + ' is dying.'); return 'dying'; }
    j.bruises++;
    if (deg >= 4) { knockOut(st, a, '', o); return 'incapacitated'; }
    if (deg === 3) {
      if (j.staggered) { knockOut(st, a, 'A second Staggered takes them down.', o); return 'incapacitated'; }
      j.staggered = true;
      emit(st, 'hurt', doneBy(st, { target: a.id, result: 'staggered' }, o), a.name + ' is Staggered.');
      if (a.holding) release(st, a);
      return 'staggered';
    }
    if (deg === 2) { j.dazedNext = true; emit(st, 'hurt', doneBy(st, { target: a.id, result: 'dazed' }, o), a.name + ' is Dazed.'); if (a.holding) release(st, a); return 'dazed'; }
    emit(st, 'hurt', doneBy(st, { target: a.id, result: 'bruised' }, o), a.name + ' is Bruised (×' + j.bruises + ').');
    return 'bruised';
  }
  // Dying: Fortitude against 15 at the start of each of your turns.
  // With Diehard there is no roll: they are stable the round after. Another hit before that still kills.
  function steady(st, a) {
    a.inj.dying = false; a.inj.fails = 0; a.restFrom = st.round;
    emit(st, 'stable', { target: a.id }, a.name + ' is stable (Diehard).');
  }
  function dyingRoll(st, a, ctx, fresh) {
    if (a.diehard) {
      if (fresh) { a.dyingRound = st.round; emit(st, 'dying', { target: a.id, fails: 0 }, a.name + ' won’t let go (Diehard): stable next round.'); }
      else if (st.round > num(a.dyingRound)) steady(st, a);
      return;
    }
    var fort = defNow(a, 'fort') - rollPenalty(a), d = ctx.d20();
    // Short of stable, and they still hold a Hero Point: the roll waits for it.
    if (offers(st, a) && d + fort < 20) { askReroll(st, a, 'dying', { attack: 'Dying', roll: { d20: d, bonus: fort, total: d + fort, dc: 15 } }, ctx); return; }
    applyDying(st, a, d, fort);
  }
  function applyDying(st, a, d, fort) {
    var total = d + fort;
    var text = a.name + ' fights to stay alive: ' + d + ' ' + signed(fort) + ' = ' + total + ' against 15. ';
    // Two degrees of success make them stable; each degree of failure counts toward three. A natural 20 is one degree better.
    var nat = d === 20, deg = degreesOf(total, 15, nat);
    if (total >= 20 || (nat && total >= 15)) { a.inj.dying = false; a.restFrom = st.round; emit(st, 'stable', { target: a.id }, text + 'Stable.'); return; }
    if (!deg) { emit(st, 'dying', { target: a.id, fails: a.inj.fails }, text + 'Holding on.'); return; }
    a.inj.fails += deg;
    if (a.inj.fails >= 3) { a.inj.dead = true; a.inj.dying = false; emit(st, 'dead', doneBy(st, { target: a.id }, a.wound), text + a.name + ' dies.'); return; }
    emit(st, 'dying', { target: a.id, fails: a.inj.fails }, text + 'Failures: ' + a.inj.fails + ' of 3.');
  }

  /* ---------- Toughness rolls the player makes ---------- */
  function openPrompts(st) { var out = []; for (var k in st.prompts) if (st.prompts[k].open) out.push(st.prompts[k]); return out; }
  function askToughness(st, target, o, ctx) {
    var id = 'p' + (++st.pid);
    st.prompts[id] = {
      id: id, type: 'toughness', def: o.def || 'tough', target: target.id, from: o.from, fromName: o.fromName, attack: o.attack, rank: o.rank, dc: 15 + o.rank,
      dodged: !!o.dodged, roll: null, rerolled: false, deadline: ctx.now + CFG.promptMs, open: true
    };
    if (o.help) st.prompts[id].help = o.help;           // easier to resist, because whoever did it can't see them
    if (o.least) st.prompts[id].least = o.least;        // a long way down: it does this much whatever they roll
    return st.prompts[id];
  }
  function promptBonus(a, p) { return resistBonus(a, p.def) + num(p.help); }
  function rollPrompt(st, p, ctx) {
    var a = st.actors[p.target], d = ctx.d20(), b = promptBonus(a, p), total = d + b;
    var deg = degreesOf(total, p.dc, d === 20);
    p.roll = { d20: d, bonus: b, total: total, dc: p.dc, degrees: Math.max(deg, num(p.least)) };
    emit(st, 'tough', { target: a.id, defense: p.def || 'tough' }, a.name + ' rolls ' + DEF_NAME[p.def || 'tough'] + ': ' + d + ' ' + signed(b) + ' = ' + total + ' against ' + p.dc + '.' + leastSays(p.least, deg));
  }
  function closePrompt(st, p, ctx) {
    p.open = false;
    var a = st.actors[p.target];
    if (a && p.type === 'attack') p.result = resolveAttack(st, a, p.plan, ctx);
    else if (a && p.type === 'dying') applyDying(st, a, p.roll.d20, p.roll.bonus);
    else if (a && p.type === 'check') p.result = settleCheck(st, a, p, ctx);
    else if (a && p.type === 'effort') { if (p.spent) a.effortDue = 0; else settleEffort(st, a); p.result = { fatigue: a.inj.fatigue, spent: !!p.spent }; }
    else if (a && p.type === 'stunned') { if (p.spent) stunning(a).forEach(function (e) { endFx(st, a, e, null, ctx); }); p.result = { spent: !!p.spent }; }
    else if (a) {
      var stood = !a.down, by = st.actors[p.from];
      injure(st, a, p.roll.degrees, { from: p.from, attack: p.attack });
      if (stood && a.down && by && by.kind === 'enemy') a.felled = true;
      if (p.poison) poison(st, a, p.poison, ctx);
    }
    // Whoever's turn it is shouldn't lose it while someone else was rolling.
    if (st.turn && st.turn.begun) st.turn.deadline = Math.max(st.turn.deadline, (st.now || 0) + 20000);
    if (st.pace && st.turn && st.turn.nextAt) st.turn.nextAt = Math.max(st.turn.nextAt, (st.now || 0) + st.pace);
  }
  function expirePrompts(st, ctx) {
    openPrompts(st).forEach(function (p) {
      if (ctx.now <= p.deadline) return;
      if (!p.roll) rollPrompt(st, p, ctx);
      closePrompt(st, p, ctx);
    });
  }
  // Somebody on their way out of the fight: what they rolled counts as it is, so nobody waits for an answer from them.
  function settleOpen(st, a, ctx) {
    openPrompts(st).forEach(function (p) { if (p.target === a.id) { if (!p.roll) rollPrompt(st, p, ctx); closePrompt(st, p, ctx); } });
  }

  /* ---------- Hero Points on your own rolls ---------- */
  // A Hero Point rerolls any roll you make, before its outcome is settled. The site rolls for you, so when a
  // roll of yours comes up short and you still hold a point, the roll waits: "reroll" spends the point,
  // "accept" (or the clock) lets it stand. Attack rolls, the Fortitude roll when dying, Healing and Treatment
  // checks, springing up with Acrobatics and the rolls a power needs before it works (tryPower) wait like this.
  // It only happens in a fight where the game has said it can show the offer ("rerolls": true when a hero enters
  // the fight or on any player action); otherwise every roll settles at once.
  function offers(st, a, type) { return !!st.offers && !!a && a.kind === 'player' && canSpend(st, a, type); }
  function askReroll(st, a, type, data, ctx) {
    var id = 'p' + (++st.pid);
    st.prompts[id] = Object.assign({ id: id, type: type, target: a.id, rerolled: false, deadline: ctx.now + CFG.offerMs, open: true }, data);
    return st.prompts[id];
  }
  // The second roll: 1 to 10 counts as 11 to 20, and the better of the two stands.
  function rerollOwn(st, a, p, body, ctx) {
    var d = ctx.d20(), shown = d <= 10 ? d + 10 : d;
    emit(st, 'reroll', { target: a.id, use: p.use }, a.name + paidWith(p) + d + (d <= 10 ? ' counts as ' + shown : '') + '.');
    if (p.type === 'attack') {
      // One die for a Split; otherwise one per target, and the point goes on the one named (or the first miss).
      var i = Math.floor(num(body.index, -1));
      if (!(i >= 0 && i < p.rolls.length)) { i = 0; for (var k = 0; k < p.rolls.length; k++) if (!p.rolls[k].hit) { i = k; break; } }
      var di = p.plan.mode === 'split' ? 0 : i;
      if (shown > p.plan.dice[di]) p.plan.dice[di] = shown;
    } else if (shown > p.roll.d20) {
      p.roll = { d20: shown, bonus: p.roll.bonus, total: shown + p.roll.bonus, dc: p.roll.dc, rerolled: true };
    }
  }
  function ownResult(a, p) { return { prompt: p.id, type: p.type, roll: p.roll, result: p.result || null, use: p.use || null, heroPoints: a.hero, luck: luckLeft(a) }; }
  // A check of the hero's own. Short of its number with a Hero Point in hand, it waits; otherwise it settles now.
  function ownCheck(st, a, kind, data, d, bonus, dc, label, ctx) {
    var roll = { d20: d, bonus: bonus, total: d + bonus, dc: dc };
    if (offers(st, a) && roll.total < dc && !(kind === 'resist' && !degreesOf(roll.total, dc, d === 20))) {
      var p = askReroll(st, a, 'check', Object.assign({ kind: kind, attack: label, roll: roll }, data), ctx);
      return { pending: true, prompt: p.id, roll: roll, canReroll: true };
    }
    return settleCheck(st, a, Object.assign({ kind: kind, roll: roll }, data), ctx);
  }
  function settleCheck(st, a, p, ctx) {
    var r = p.roll, x = st.actors[p.subject];
    if (p.kind === 'heal' || p.kind === 'treat') {
      var done = p.kind === 'heal' ? finishHeal(st, a, p.power, p.subject, r.d20, r.bonus, false, p.aid, ctx) : finishTreat(st, a, p.subject, p.what, r.d20, r.bonus, p.aid, ctx);
      if (x && !x.hid) cover(st, x, ctx);              // (a Permanent power went on hiding them while they were out)
      return done;
    }
    if (p.kind === 'stand') return finishStand(st, a, r.d20);
    if (p.kind === 'poison') return finishPoison(st, a, p);
    if (p.kind === 'resist') return p.again ? finishFight(st, a, p, ctx) : finishHold(st, a, p, ctx);
    if (p.kind === 'pull' || p.kind === 'talk') return finishFree(st, a, p);
    if (p.kind === 'power') return up(a) ? tryPower(st, a, powerOf(a, p.power), p.job, ctx, r) : stopped(st, a, powerOf(a, p.power), p.job);
    return null;
  }

  /* ---------- getting better during a fight ---------- */
  // One injury less, whatever took it away. One that would have needed an hour goes first.
  function easeBruise(j) { j.bruises--; if (j.slow && j.slow.bruises > 0) j.slow.bruises--; }
  function easeStagger(j) { j.staggered = false; if (j.slow) j.slow.staggered = false; }
  function slowLeft(j) { return !!j.slow && (!!j.slow.staggered || j.slow.bruises > 0); }
  // Awake again: on the ground where they fell, and back in the fight from their next turn.
  function standUp(a) {
    a.inj.out = false; a.down = false; a.restFrom = null;
    bringBack(a);
    if (!flying(a)) a.prone = true;
  }
  function rouse(st, a, why, text) { standUp(a); emit(st, 'up', { target: a.id, why: why }, text || null); }
  // The start of everyone's place in the order, down or not. Regeneration works by itself: its rank in injuries
  // a minute, spread over the ten rounds, the penalties to Toughness first and then the worst condition. And
  // rest: a living fighter who has lain knocked out for a minute comes round. Neither helps the dying, and
  // someone who dropped from exhaustion needs more than a minute.
  function mend(st, a) {
    var j = a.inj;
    if (!j || j.dead || a.minion) return;
    var asleep = function () { return j.out && !j.dying && j.fatigue < 3; };
    if (a.regen > 0 && !j.dying) {
      if (!(j.bruises > 0 || asleep() || j.staggered)) a.regenAcc = 0;
      else {
        a.regenAcc = (a.regenAcc || 0) + a.regen;
        while (a.regenAcc >= CFG.restRounds) {
          a.regenAcc -= CFG.restRounds;
          if (j.bruises > 0) { easeBruise(j); emit(st, 'regen', { target: a.id, what: 'bruise' }, a.name + ' regenerates: ' + (j.bruises ? 'Bruised ×' + j.bruises + ' now.' : 'the last bruise is gone.')); }
          else if (asleep()) rouse(st, a, 'regeneration', a.name + ' regenerates and comes round.');
          else if (j.staggered) { easeStagger(j); emit(st, 'regen', { target: a.id, what: 'staggered' }, a.name + ' regenerates: no longer Staggered.'); }
          else { a.regenAcc = 0; break; }
        }
      }
    }
    if (asleep() && a.restFrom !== null && a.restFrom !== undefined && st.round - a.restFrom >= CFG.restRounds) rouse(st, a, 'rest', a.name + ' comes round.');
  }
  function healable(x) {
    if (!x || x.gone || x.pending) return false;
    if (x.kind === 'bystander') return !!x.hurt && !!x.down;
    var j = x.inj;
    return !j.dead && !!(j.dying || (j.out && j.fatigue < 3) || j.staggered || j.dazedNext || j.bruises > 0);
  }
  // Healing: each degree lifts one injury, the worst first. For the dying, the first degree makes them stable.
  function mendDamage(st, x, n) {
    var j = x.inj, got = [], bruises = 0;
    if (x.kind === 'bystander') { if (x.hurt) { x.hurt = false; x.down = false; x.onPurpose = false; got.push('back on their feet'); } return got; }
    while (n > 0) {
      if (j.dying) { j.dying = false; j.fails = 0; x.restFrom = st.round; got.push('stable'); }
      else if (j.out && j.fatigue < 3) { standUp(x); got.woke = true; got.push('awake again'); }
      else if (j.staggered) { easeStagger(j); got.push('no longer Staggered'); }
      else if (j.dazedNext) { j.dazedNext = false; got.push('no longer Dazed'); }
      else if (j.bruises > 0) { easeBruise(j); bruises++; }
      else break;
      n--;
    }
    if (bruises) got.push(bruises === 1 ? 'a bruise gone' : bruises + ' bruises gone');
    return got;
  }
  // The power has gone off: Healing takes a check against 10.
  function healNow(st, a, h, x, cap, ctx) {
    var b = num(h.bonus) - rollPenalty(a);
    if (h.range === 'ranged' && x.id !== a.id && !st.calm) {
      // Ranged Healing has to reach them: a roll against their Dodge (nothing to beat if they're out cold).
      var d = ctx.d20(), dc = 10 + (x.down ? 0 : activeDef(x, 'dodge')), hit = lands(d, b, dc);
      emit(st, 'reach', { actor: a.id, target: x.id, power: h.key, hit: hit }, a.name + ' sends ' + h.name + ' at ' + x.name + ': ' + d + ' ' + signed(b) + ' = ' + (d + b) + ' against ' + dc + '. ' + (hit ? 'It reaches them.' : 'It misses.'));
      if (!hit) { afterUse(st, a, h); return { missed: true, roll: { d20: d, bonus: b, total: d + b, dc: dc } }; }
    }
    b = rankNow(h, null, cap) - rollPenalty(a);
    var e = lasting(x), hdc = 10 + (e ? e.rank : 0);
    return ownCheck(st, a, 'heal', { power: h.key, subject: x.id, aid: e ? e.id : undefined }, dieFor(st, b, hdc, ctx), b, hdc, h.name, ctx);
  }
  // A Healing check against 10. A miss means a minute's wait before that power can try again.
  // again: a second roll for the same healing, outside a fight. What the power costs was taken the first time.
  // aid: the third step of an attack that leaves a condition, which goes before any injury. That one takes 10 + its rank.
  function finishHeal(st, a, key, subId, d, bonus, again, aid, ctx) {
    var h = (a.heals || []).filter(function (x) { return x.key === key; })[0], x = st.actors[subId], total = d + bonus;
    if (!h || !x) return { healed: [], degrees: 0 };
    var e = aid ? fxOf(x, aid) : null, dc = 10 + (e ? e.rank : 0), deg = total >= dc ? 1 + Math.floor((total - dc) / 5) + (d === 20 ? 1 : 0) : 0, got = [];
    var line = a.name + ' uses ' + h.name + ' on ' + (x.id === a.id ? 'themselves' : x.name) + ': ' + dieText(st, d) + ' ' + signed(bonus) + ' = ' + total + ' against ' + dc + '. ';
    if (deg && e) {
      got = ['no longer ' + saysOf(e)];
      emit(st, 'heal', { actor: a.id, target: x.id, power: h.key, ok: true, degrees: deg }, line.trim());
      endFx(st, x, e, { actor: a.id, why: 'healing' }, ctx);
    } else if (!deg) {
      h.waitUntil = st.round + CFG.healWaitRounds;
      emit(st, 'heal', { actor: a.id, target: x.id, power: h.key, ok: false }, line + 'It doesn’t take.');
    } else {
      got = mendDamage(st, x, deg);
      emit(st, 'heal', { actor: a.id, target: x.id, power: h.key, ok: true, degrees: deg }, line + (got.length ? x.name + ': ' + got.join(', ') + '.' : 'Nothing left to heal.'));
      if (got.woke) emit(st, 'up', { target: x.id, why: 'healing' }, null);
    }
    if (!again) afterUse(st, a, h);
    return { healed: got.slice(), degrees: deg, roll: { d20: d, bonus: bonus, total: total, dc: dc } };
  }
  // First aid with the Treatment skill, against 15: make the dying stable, or bring someone round. Whoever is
  // brought round from being knocked out is still Staggered (still Exhausted, if exhaustion dropped them).
  // aid: a condition it's meant to bring them out of instead, against 15 or, for the third step of one, 10 + its rank.
  function finishTreat(st, a, subId, what, d, bonus, aid, ctx) {
    var x = st.actors[subId], e = x && aid ? fxOf(x, aid) : null, dc = e && e.until ? 10 + e.rank : 15, total = d + bonus, ok = total >= dc;
    if (!x) return { ok: false };
    var j = x.inj, did = null;
    var line = a.name + ' gives ' + x.name + ' first aid (Treatment): ' + dieText(st, d) + ' ' + signed(bonus) + ' = ' + total + ' against ' + dc + '. ';
    if (aid) {
      emit(st, 'treat', { actor: a.id, target: x.id, what: what, ok: ok && !!e }, (line + (!ok ? 'No luck.' : e ? '' : 'Nothing to do.')).trim());
      if (ok && e) endFx(st, x, e, { actor: a.id, why: 'treatment' }, ctx);
      return { ok: ok && !!e, did: ok && e ? 'clear' : null, roll: { d20: d, bonus: bonus, total: total, dc: dc } };
    }
    if (ok && what === 'stabilize' && j.dying) { j.dying = false; j.fails = 0; x.restFrom = st.round; did = 'stable'; }
    else if (ok && what === 'revive' && j.out && !j.dying && !j.dead) {
      if (j.fatigue >= 3) j.fatigue = 2; else j.staggered = true;
      standUp(x); did = 'awake';
    } else if (ok && what === 'revive' && j.dazedNext) { j.dazedNext = false; did = 'clear'; }
    var said = !ok ? 'No luck.' : did === 'stable' ? x.name + ' is stable.' : did === 'awake' ? x.name + ' comes round, ' + (j.staggered ? 'Staggered.' : 'Exhausted.') : did === 'clear' ? x.name + ' is no longer Dazed.' : 'Nothing to do.';
    emit(st, 'treat', { actor: a.id, target: x.id, what: what, ok: !!did }, line + said);
    if (did === 'awake') emit(st, 'up', { target: x.id, why: 'treatment' }, null);
    return { ok: !!did, did: did, roll: { d20: d, bonus: bonus, total: total, dc: 15 } };
  }
  // Off the ground: no longer Hindered by it, so the rest of this turn's walk is at full speed again.
  function onFeet(a, t) {
    a.prone = false;
    if (t && t.id === a.id && t.begun) { t.slow = hindered(a); t.walkM = rankM(groundRank(a) - (t.slow ? 1 : 0)); }
  }
  function ringNow(a, t) { return { walk_m: t.pinned ? 0 : walkLimit(a, t), fly_m: flying(a) ? (t.pinned ? 0 : flyLimit(a, t)) : null, climb_m: climbNow(a, t) }; }
  function finishStand(st, a, d) {
    var total = d + acroNow(a) - rollPenalty(a), made = total >= 20;
    if (made) onFeet(a, st.turn);
    emit(st, 'stand', Object.assign({ actor: a.id, quick: true, ok: made }, made ? ringNow(a, st.turn) : {}), a.name + ' rolls Acrobatics to spring up: ' + d + ' ' + signed(acroNow(a)) + ' = ' + total + ' against 20. ' + (made ? 'On their feet.' : 'Still down.'));
    return { stood: made, cost: 'free', roll: { d20: d, bonus: acroNow(a), total: total, dc: 20 } };
  }
  // What an attack roll adds and what it has to reach, against one target.
  function aimAt(a, atk, target, o) {
    var ranged = atk.range !== 'close', tr = tradeOf(a, o.trade, atk, o.cap), spray = o.count > 1 ? o.count : 0;
    var bonus = (o.bonus !== undefined ? o.bonus : atk.bonus + tr.hit + (o.effort ? 2 : 0) - rollPenalty(a) - weakHit(a, atk)) - spray + aimMod(a, target, ranged) - (o.wall ? blindShot(a, target, ranged) : 0) + (o.bonus !== undefined ? 0 : aidOn(a, target.id, 'attack'));
    return { bonus: bonus, dc: 10 + defenceOf(target, ranged, o.off) + (helpless(target) ? 0 : aidOn(target, a.id, 'defense')) };
  }
  // An Indirect attack around a wall is aimed at somebody they can't see. Precise Attack can ignore that too.
  function blindShot(a, target, ranged) { return (a.precise || {})[ranged ? 'ranged' : 'close'] ? 0 : Math.max(0, CFG.hiddenMod - unseen(a, target, ranged)); }
  function offGuard(plan, x) { return (plan.off || []).indexOf(x.id) >= 0; }
  function lands(d, bonus, dc) { return d === 20 || (d !== 1 && d + bonus >= dc); }
  // Make an attack whose plan is settled. With a Hero Point (or Luck) in hand the dice are rolled first: a miss
  // waits for the reroll before anything lands. Otherwise it's carried out at once.
  function launch(st, a, atk, plan, ctx) {
    var targets = plan.targets.map(function (id) { return st.actors[id]; }), rolls = null, miss = null;
    if (offers(st, a) && atk.range !== 'perception' && !plan.routine) {
      if (plan.mode !== 'split') plan.dice = targets.map(function () { return ctx.d20(); });
      rolls = targets.map(function (x, n) {
        var aim = aimAt(a, atk, x, { trade: plan.trade, effort: plan.effort, cap: plan.cap, off: offGuard(plan, x), wall: walled(ctx, a, x), count: plan.mode === 'spray' ? targets.length : 0 }), dd = plan.dice[plan.mode === 'split' ? 0 : n];
        return { target: x.id, name: x.name, d20: dd, bonus: aim.bonus, total: dd + aim.bonus, dc: aim.dc, hit: lands(dd, aim.bonus, aim.dc) };
      });
      miss = rolls.filter(function (r) { return !r.hit; })[0] || null;
    }
    if (!miss) return resolveAttack(st, a, plan, ctx);
    var ap = askReroll(st, a, 'attack', { attack: atk.name, plan: plan, rolls: rolls, roll: miss }, ctx);
    return { pending: true, prompt: ap.id, rolls: rolls, canReroll: true };
  }

  /* ---------- Takedown ---------- */
  // An attack that drops a minion is followed at once by another with the same attack and the same bonus, on a
  // minion next to the one that fell (rank 1) or on any the attack can reach (rank 2), until one misses or
  // nobody is left. It costs no action. The site picks the nearest and carries on by itself, except when the
  // player has something to decide: an attack that costs something each time (Tiring, Fades), or rank 2 with
  // nobody in reach but someone close enough to walk to. Then t.takedown holds the free attack open.
  function nextMinions(st, a, atk, from, ctx) {
    var me = posOf(ctx, a), reach = (atk.range_m || CFG.reachM) + 0.01;
    return each(st, function (x) {
      var p = posOf(ctx, x);
      if (x.kind !== 'enemy' || !x.minion || !up(x) || !p || controlled(x) || !against(st, a, x) || cutOff(ctx, a, x, atk)) return false;
      if (atk.range === 'close' && !(me && metres(me, p) <= reach)) return false;
      return a.takedown >= 2 || (!!from && metres(from, p) <= CFG.reachM + 0.01);
    }).sort(function (x, y) { return from ? metres(from, posOf(ctx, x)) - metres(from, posOf(ctx, y)) : 0; });
  }
  // Rank 2: is there a minion left this hero could still walk (or fly, or leap) up to this turn?
  function minionsAhead(st, a, atk, t, ctx) {
    if (a.takedown < 2 || atk.range !== 'close' || t.one || t.pinned || !t.startPos) return false;
    var more = (atk.range_m || CFG.reachM) - CFG.walkSlackM, line = lineLimit(a, t), near = within(t.startPos, walkLimit(a, t) + more, line && line + more, climbCost(a));
    return each(st, function (x) { var p = posOf(ctx, x); return x.kind === 'enemy' && x.minion && up(x) && !controlled(x) && against(st, a, x) && !!p && near(p); }).length > 0;
  }
  function followUp(st, a, atk, plan, fell, res, ctx) {
    var t = st.turn;
    if (!a.takedown || !rolled(atk) || fell.kind !== 'enemy' || !fell.minion || !fell.down || !up(a) || fadedOut(atk) || !t || t.id !== a.id) return;
    var from = posOf(ctx, fell), next = nextMinions(st, a, atk, from, ctx);
    var again = { key: atk.key, trade: plan.trade, effort: !!plan.effort, routine: !!plan.routine, from: from, at: posOf(ctx, a) };
    if (next.length && !atk.tiring && !atk.fades) { res.takedown = strikeOn(st, a, atk, again, next[0], ctx); return; }
    if (!next.length && !minionsAhead(st, a, atk, t, ctx)) return;
    t.takedown = again;
    emit(st, 'takedown_ready', { actor: a.id, attack: atk.key }, a.name + ' can go on to another minion with ' + atk.name + ' (Takedown).');
  }
  function strikeOn(st, a, atk, td, x, ctx) {
    emit(st, 'takedown', { actor: a.id, target: x.id, attack: atk.key }, a.name + ' goes straight on to ' + x.name + ' (Takedown).');
    var plan = { atk: atk.key, mode: 'one', targets: [x.id], shares: null, trade: td.trade, effort: td.effort, routine: td.routine, dice: td.routine ? [10] : [] };
    return tryPower(st, a, atk, { do: 'attack', needs: flawsOf(atk), plan: plan }, ctx);
  }
  // The player takes the free attack that was held open.
  function takeOpening(st, a, t, body, ctx) {
    var td = t.takedown, atk = a.attacks.filter(function (k) { return k.key === td.key; })[0];
    var x = st.actors[String((Array.isArray(body.targets) && body.targets[0]) || body.target || '')], me = posOf(ctx, a);
    if (!x || !up(x) || x.kind !== 'enemy' || !x.minion) return fail('Takedown goes on to another minion.', 400);
    if (a.takedown < 2 && metres(me, td.at) > 1) return fail('Takedown 1 doesn’t let you move first. Go back to where you attacked from.', 400);
    if (cutOff(ctx, a, x, atk)) return wallFail([x], a, ctx);
    if (nextMinions(st, a, atk, td.from, ctx).indexOf(x) < 0) return fail(x.name + (atk.range === 'close' && metres(me, posOf(ctx, x)) > (atk.range_m || CFG.reachM) ? ' is out of reach.' : ' isn’t next to the one you dropped.'), 400);
    t.takedown = null;
    if (t.moved && !t.moveBy) t.move = false;
    return strikeOn(st, a, atk, td, x, ctx);
  }
  // Carry an attack out. plan.dice holds any rolls already made (all of them when a Hero Point was on offer).
  function resolveAttack(st, a, plan, ctx) {
    var atk = a.attacks.filter(function (k) { return k.key === plan.atk; })[0], opts = { trade: plan.trade, effort: !!plan.effort, deliberate: !!plan.deliberate, routine: !!plan.routine, cap: plan.cap }, res;
    var targets = plan.targets.map(function (id) { return st.actors[id]; });
    if (plan.mode === 'one') res = strike(st, a, atk, targets[0], Object.assign({ single: true, d20: plan.dice[0], off: offGuard(plan, targets[0]) }, opts), ctx);
    else res = { mode: plan.mode, results: targets.map(function (x, n) {
      return strike(st, a, atk, x, Object.assign({ off: offGuard(plan, x) }, opts, plan.mode === 'split' ? { d20: plan.dice[0], rank: plan.shares[n], split: true } : { count: targets.length, d20: plan.dice[n] }), ctx);
    }) };
    afterUse(st, a, atk);
    if (plan.mode === 'one') followUp(st, a, atk, plan, targets[0], res, ctx);
    return res;
  }

  /* ---------- attacks ---------- */
  // Resist a hit: players roll for themselves, everyone else rolls now.
  // o.fx: it leaves a condition instead of an injury (see afflict). What came of that is in o.got afterwards.
  // o.def: the defense that resists it (Toughness unless the attack has Alternate Resistance).
  // o.base: the rank before a critical or Multiattack raised it, which is what Impervious looks at;
  // o.pen: the attack's Penetrating rank, the part of it that still gets through Impervious.
  // Machines, by the defense that would resist it, and heroes by what their Immunity is for.
  function immuneTo(x, k) { return (!!x.immune && x.immune.indexOf(k) >= 0) || !!(x.proof || {})[k]; }
  function resist(st, target, rank, ctx, o) {
    struckBy(st, target, o.from, null);
    wakeUp(st, target, { why: 'hit', text: target.name + ' wakes with a start.' }, ctx);
    threatened(st, target, o.from, o.key, ctx);
    var k = o.fx ? o.fx.first : o.def || 'tough', base = o.base !== undefined ? o.base : rank, imp = k === 'tough' ? impNow(target) : 0;
    if (imp && base <= Math.ceil(imp / 2)) {
      if (!o.pen) {
        emit(st, 'impervious', { target: target.id, pen: false }, target.name + '’s Impervious Toughness turns ' + o.attack + ' aside.');
        return null;
      }
      rank = Math.min(o.pen, base) + (rank - base);
      emit(st, 'impervious', { target: target.id, pen: true }, o.attack + ' is Penetrating: ' + target.name + ' still has to resist rank ' + rank + '.');
    }
    var not = [k].concat(o.fx ? [o.fx.later, o.fx.air && 'choke', o.fx.later === 'break' && 'held', o.fx.sense && 'senses'] : []).filter(function (w) { return w && immuneTo(target, w); })[0];
    if (not) { emit(st, 'impervious', { target: target.id, pen: false, immune: not }, target.name + (target.kind === 'player' ? ' is immune: ' : ' is a machine: ') + o.attack + ' does nothing.'); return null; }
    if (o.fx) { o.got = afflict(st, target, rank, ctx, o); return o.got.pending ? st.prompts[o.got.prompt] : null; }
    if (target.kind === 'player') return askToughness(st, target, { from: o.from, fromName: o.fromName, attack: o.attack, rank: rank, dodged: o.dodged, def: k, help: o.help, least: o.least }, ctx);
    var d = ctx.d20(), b = resistBonus(target, k), total = d + b, dc = 15 + rank;
    var deg = degreesOf(total, dc, d === 20);
    emit(st, 'tough', { target: target.id, defense: k }, target.name + ' rolls ' + DEF_NAME[k] + ': ' + d + ' ' + signed(b) + ' = ' + total + ' against ' + dc + '.' + leastSays(o.least, deg));
    deg = Math.max(deg, num(o.least));
    injure(st, target, deg, o);
    struckBy(st, target, o.from, deg);
    return null;
  }
  // The rank an attack or a Healing power works at now. cap: what its check gave this time. Both that and Fades go for the
  // power's own ranks. The Strength behind a Strength-based attack comes on top, until the power itself is spent.
  function rankNow(atk, a, cap) { return fadedOut(atk) ? 0 : Math.max(0, ranksLeft(atk, cap) + num(atk.rank) - ranksOf(atk) - (a ? weakRank(a, atk) : 0)); }
  function fadedOut(atk) { return !!atk.fades && ranksOf(atk) > 0 && !inSteps(atk, ranksLeft(atk)); }
  /* ---------- who is against whom ---------- */
  // Everything that wants to know if one of them is against another asks here. In a crime it's every hero against every enemy.
  // Between players, and in a street scene, it goes by pairs (st.odds): a street scene starts without any, and only gets one when
  // somebody goes for somebody (see pickFight).
  function against(st, a, x) {
    if (!a || !x || a.id === x.id) return false;
    if (st.source === 'street') return !!st.odds[pairOf(a.id, x.id)];
    if (st.source === 'pvp') return a.kind === 'player' && x.kind === 'player' && atOdds(st, a.id, x.id);
    return (a.kind === 'player' && x.kind === 'enemy') || (a.kind === 'enemy' && x.kind === 'player');
  }
  // Whoever somebody still has to beat, for Selective areas and the like.
  function foe(st, a, x) { return against(st, a, x) && !(x.kind === 'enemy' && controlled(x)); }
  // Where players can go for each other.
  function byPair(st) { return st.source === 'pvp' || st.source === 'street'; }
  // The others on an enemy's side: all the enemies there are, or those of its own group in a street scene.
  function mates(st, a, x) { return x.kind === 'enemy' && (st.source !== 'street' || (x.group || '') === (a.group || '')); }

  /* ---------- a street scene ---------- */
  // Two men have stopped a cook in a courtyard, and somebody walks in and goes for one of them, or for the cook, or for all of
  // them. The men are enemies with the same group. The cook is a bystander who belongs to the scene too (any group), so he has a
  // turn: he runs, freezes or fights back. Whoever goes for a man has his whole group against them. Whoever goes for the cook
  // has only him against them, and one roll for the whole scene (st.answer, which nothing shows) says whether the men mind.
  // If they do, they turn on them when their next turn comes. If one of them gets hit after all, even by accident, they do anyway.
  // Players in the same scene are nothing to each other until one goes for the other.
  // o.chance: x got caught in something that wasn't meant for them. o.quiet: the line for it has been written already.
  function pickFight(st, a, x, o, ctx) {
    var fresh = goFor(st, a, x);
    // (two players can go for each other at the same moment: that's the first thing the second one did, though the pair is there)
    if ((fresh || !a.went) && !o.chance) { a.went = a.went || {}; a.went[x.kind === 'enemy' ? 'men' : x.kind === 'bystander' ? 'bystander' : 'player'] = true; }
    if (fresh && o.chance) emit(st, 'against', { actor: x.id, target: a.id, why: 'hit' }, x.name + ' turns on ' + a.name + '.');
    else if (fresh && !o.quiet) emit(st, 'against', { actor: a.id, target: x.id }, a.name + ' goes for ' + x.name + '.');
    if (x.kind === 'enemy') rally(st, x, a, 'friend');
    if (x.kind === 'bystander') {
      goneFor(st, a);
      if (x.group) { a.wronged = true; if (st.answer === undefined) st.answer = ctx.d20() > 10; }
    }
  }
  // The rest of its group has this hero against them as well.
  function rally(st, x, a, why) {
    each(st, function (m) { return mates(st, x, m) && m.id !== x.id && present(m); }).forEach(function (m) {
      if (goFor(st, a, m) && up(m) && !controlled(m)) emit(st, 'against', { actor: m.id, target: a.id, why: why }, m.name + (why === 'turned' ? ' turns on ' + a.name + ' too.' : ' sides with ' + x.name + '.'));
    });
  }
  // One of the men has his turn, and somebody went for the cook. True when he has nobody to go for and only stands by.
  function standsBy(st, a, ctx) {
    if (st.answer) each(st, function (p) { return p.kind === 'player' && up(p) && p.wronged && !against(st, a, p); }).forEach(function (p) {
      goFor(st, a, p);
      emit(st, 'against', { actor: a.id, target: p.id, why: 'turned' }, a.name + ' turns on ' + p.name + '.');
      rally(st, a, p, 'turned');
    });
    if (each(st, function (p) { return p.kind === 'player' && up(p) && against(st, a, p); }).length) return false;
    var pest = pestOf(st, a, ctx), blows = a.attacks.filter(function (k) { return k.range === 'close'; });
    if (pest && blows.length && a.style !== 'machine') strike(st, a, best(blows), pest, {}, ctx);
    else if (!a.idle && !each(st, function (p) { return p.kind === 'player' && against(st, a, p); }).length) { a.idle = true; emit(st, 'waits', { actor: a.id, why: 'watching' }, a.name + ' stays out of it.'); }
    return true;
  }
  // It goes on while somebody on their feet is against somebody else who is, and one of the two is a player (nobody else has
  // pairs). Going for a bystander is over when that has stopped for a while, but not before the men have had their say.
  function stillOn(st, onFeet) {
    var on = each(st, onFeet), heroes = on.filter(function (a) { return a.kind === 'player'; });
    var any = function (test) { return heroes.some(function (a) { return on.some(function (x) { return test(a, x); }); }); };
    if (any(function (a, x) { return x.kind !== 'bystander' && against(st, a, x); })) return true;
    if (num(st.quiet) >= CFG.quietRounds) return false;
    return any(function (a, x) { return x.kind === 'bystander' ? against(st, a, x) : !!st.answer && !!a.wronged && x.kind === 'enemy'; });
  }
  // Who a player went for by themselves: "men", "bystander" (the cook), "both", or only another "player".
  function wentAt(a) { var w = a.went || {}; return w.men && w.bystander ? 'both' : w.men ? 'men' : w.bystander ? 'bystander' : w.player ? 'player' : null; }
  // And how it ended for them: "left", "down", "won" (everybody who could fight back is beaten, or the one they went for is), or
  // "over" when it just stopped, because the cook got away for one.
  function endedFor(st, a) {
    if (a.down) return 'down';
    if (a.gone) return 'left';
    var them = each(st, function (x) { return against(st, a, x); }), men = them.filter(function (x) { return x.kind !== 'bystander'; });
    var beaten = function (x) { return !!x.down || (x.kind !== 'bystander' && !!x.gone) || (x.kind === 'enemy' && controlled(x)); };
    return them.length && (men.length ? men : them).every(beaten) ? 'won' : 'over';
  }
  // The men a blast is plainly meant for: it catches them, and nobody its owner is against.
  function newFoes(st, a, atk, centre, ctx, way) {
    if (st.source !== 'street') return [];
    var rows = caughtIn(st, centre, atk.radius_m || CFG.areaM, ctx, way).inside.map(function (row) { return st.actors[row.id]; }).filter(function (x) { return up(x) && x.id !== a.id; });
    return rows.some(function (x) { return foe(st, a, x); }) ? [] : rows.filter(function (x) { return x.kind === 'enemy' && !controlled(x); });
  }

  /* ---------- a fight between players ---------- */
  // Who is against whom. Everybody in it from the start is against everybody else. Somebody who joins is only against the one
  // they went for, and going for somebody else on purpose adds those two. It's over when no two people still standing are
  // against each other. st.odds has the pairs, once somebody has joined; until then there's nothing to tell apart.
  function pairOf(a, b) { return a < b ? a + ' ' + b : b + ' ' + a; }
  function atOdds(st, a, b) { return a !== b && (!st.odds || !!st.odds[pairOf(a, b)]); }
  function countSides(st) {
    if (st.odds) return;
    var ids = each(st, function (a) { return a.kind === 'player'; }).map(function (a) { return a.id; }), odds = {};
    ids.forEach(function (a) { ids.forEach(function (b) { if (a < b) odds[pairOf(a, b)] = 1; }); });
    st.odds = odds;
  }
  function goFor(st, a, x) {
    if (a.id === x.id || atOdds(st, a.id, x.id)) return false;
    st.odds[pairOf(a.id, x.id)] = 1;
    return true;
  }
  // They were in it already, and now they go for somebody new. The log says so once.
  function turnOn(st, a, list) { list.forEach(function (x) { if (goFor(st, a, x)) emit(st, 'against', { actor: a.id, target: x.id }, a.name + ' goes for ' + x.name + ' now.'); }); }
  // Flaws that cost something once an attack has gone off.
  function afterUse(st, a, atk) {
    if (atk.fades) {
      atk.lost = (atk.lost || 0) + 1; a.inj.fades[(atk.slot || 'a:') + atk.name] = atk.lost;
      emit(st, 'fades', { actor: a.id, power: atk.key }, atk.name + (rankNow(atk) ? ' fades to rank ' + rankNow(atk) + '.' : ' is spent until ' + a.name + ' rests.'));
    }
    if (atk.distracting && !st.calm) { a.vuln = true; emit(st, 'vulnerable', { actor: a.id }, a.name + ' is wide open until their next turn (Distracting).'); }
    if (atk.tiring) tire(st, a, atk.name);
  }

  // A trade moves numbers to or from the attack roll, so an attack with no roll (an area, a perception attack) has none.
  function rolled(atk) { return atk.range === 'close' || atk.range === 'ranged'; }
  // With the attack given, the rulebook's limits apply: nothing traded away goes below +0, and nothing gained more than doubles.
  // cap: the ranks its check gave.
  function tradeOf(a, trade, atk, cap) {
    var out = { hit: 0, rank: 0, def: 0, label: '' };
    if (!trade || !TRADES[trade.type]) return out;
    var max = a.trades && a.trades[trade.type] ? 5 : 2, p = Math.max(0, Math.min(max, Math.floor(num(trade.points))));
    if (atk) {
      var hitB = Math.max(0, num(atk.bonus) - weakHit(a, atk)), other = trade.type === 'accurate' || trade.type === 'power' ? rankNow(atk, a, cap) : Math.max(0, Math.min(defNow(a, 'dodge'), defNow(a, 'parry')));
      p = Math.min(p, hitB, other);
    }
    if (!p) return out;
    if (trade.type === 'accurate') { out.hit = p; out.rank = -p; }
    if (trade.type === 'power') { out.hit = -p; out.rank = p; }
    if (trade.type === 'allout') { out.hit = p; out.def = -p; }
    if (trade.type === 'defensive') { out.hit = -p; out.def = p; }
    out.label = TRADES[trade.type] + ' ' + p;
    return out;
  }

  // One attack roll against one target. Returns what happened. Its "attack" and "miss" events say which
  // attack it was and its range (close, ranged or perception), for heroes and enemies alike; a blast's
  // event is "area". The game picks its animation from that.
  // o.single: the only target (Multiattack's bonus for beating the defense by 5 or 10 applies);
  // o.count: how many targets a Multiattack sprays over (−1 per target to each roll);
  // o.d20 and o.rank: Split's one roll and this target's share of the rank;
  // o.homing with o.bonus and o.rank: a Homing attack trying again with its first roll's numbers;
  // o.cap: the ranks its check gave, for a power with Check Required.
  // Going for bystanders has to be on purpose: "deliberate": true, which the game sends once the player has said they're
  // sure. Without it nothing happens, and this is the answer.
  function askSure(text, them) { return Object.assign(fail(text), { needs: 'deliberate', targets: them.map(function (x) { return x.id; }) }); }
  // From here on people run from this hero or fight back (see crowd), and the end of the fight names them.
  function goneFor(st, a) { a.wentFor = true; a.menace = true; st.struck = true; }
  // o.deliberate: a hero going for a bystander on purpose. The attack or miss says so, and so does the hurt. unseen: nobody
  // could see who it was (City Wire goes by that).
  // o.off: it catches the target off guard (see ambush).
  function strike(st, a, atk, target, o, ctx) {
    var ranged = atk.range !== 'close', tr = tradeOf(a, rolled(atk) ? o.trade : null, atk, o.cap);
    var rank = o.rank !== undefined ? o.rank : Math.max(0, rankNow(atk, a, o.cap) + tr.rank), effort = o.effort ? 2 : 0;
    if (tr.def) a.tradeDef = tr.def;
    var res = { target: target.id, attack: atk.name }, onPurpose = !!o.deliberate && target.kind === 'bystander';
    var how = { from: a.id, fromName: a.name, attack: atk.name, key: atk.key, fx: atk.fx, off: !!o.off, def: atk.resist || 'tough', pen: atk.pen || 0, deliberate: onPurpose, unseen: onPurpose && (!!o.unseen || coverOf(a).sight > 0) };
    threatened(st, target, a.id, atk.key, ctx);
    var mark = function (e) { if (onPurpose) e.deliberate = true; if (how.unseen) e.unseen = true; if (o.off) e.off_guard = true; };
    if (atk.range === 'perception') {
      // It only works on somebody they can find. If they can't see them, those are 5 better at resisting it.
      var dim = veil(a, target) === CFG.hiddenMod || blind(a, target) ? CFG.hiddenMod : 0;
      mark(emit(st, 'attack', { actor: a.id, target: target.id, hit: true, attack: atk.key, range: atk.range }, a.name + ' uses ' + atk.name + ' on ' + target.name + (o.split ? ' (rank ' + rank + ')' : '') + '. No roll needed: it lands.' + (dim ? ' ' + target.name + ' is hard to pin down: +' + dim + ' to resist it.' : '')));
      how.help = dim;
      res.hit = true; res.rank = rank; res.prompt = resist(st, target, rank, ctx, how);
      if (how.got) res.effect = how.got;
      if (atk.poison) dose(st, atk, target, res.prompt, false, false, o.cap, ctx);
      later(st, a, atk, target, rank, how);
      return res;
    }
    var spray = o.count > 1 ? o.count : 0;
    var d = o.d20 !== undefined ? o.d20 : ctx.d20();
    var aim = aimAt(a, atk, target, walled(ctx, a, target) ? Object.assign({}, o, { wall: true }) : o), bonus = aim.bonus, total = d + bonus, dc = aim.dc;
    // A natural 20 always hits; a critical needs the total to reach the defense too, and Improved Critical
    // or a weapon's 19–20 widens the range. A minion never scores one on someone who isn't a minion.
    // Somebody defenseless has nothing to stop a rolled hit from being one.
    var open = helpless(target) && !o.routine;
    var hit = d === 20 || (d !== 1 && total >= dc), crit = hit && total >= dc && (open || d >= (atk.crit_on || 20)) && !(a.minion && !target.minion) && !immuneTo(target, 'crit');
    var base = rank, multi = 0;
    if (hit && o.single && atk.spray) multi = total - dc >= 10 ? 5 : total - dc >= 5 ? 2 : 0;
    rank = base + (crit ? 5 : 0) + multi;
    var line = a.name + (o.homing ? '’s ' + atk.name + ' comes around again at ' : ' ' + (ranged ? 'fires ' : 'swings ') + atk.name + ' at ') + target.name +
      (o.off ? ' (off guard)' : '') + (helpless(target) ? ' (defenseless)' : '') + (tr.label ? ' (' + tr.label + ')' : '') + (spray ? ' (Multiattack, ' + spray + ' targets: ' + signed(-spray) + ')' : '') + (o.split ? ' (Split: rank ' + base + ')' : '') + ': ' +
      d + ' ' + signed(bonus) + ' = ' + total + ' against ' + dc + '. ';
    res.roll = { d20: d, bonus: bonus, total: total, dc: dc, hit: hit, crit: crit, multi: multi };
    if (hit) {
      var said = crit ? 'Critical hit' : 'Hit';
      if (multi) said += (crit ? ', and ' : ': ') + 'Multiattack +' + multi;
      mark(emit(st, 'attack', { actor: a.id, target: target.id, hit: true, crit: crit, multi: multi, attack: atk.key, range: atk.range }, line + said + (rank !== base ? (multi && !crit ? ', rank ' : ': rank ') + rank : '') + '.'));
      res.rank = rank;                                 // what the target resists (its share, for Split)
      if (crit && !atk.fx && target.minion && target.kind === 'enemy') { emit(st, 'down', doneBy(st, { target: target.id }, how), 'A critical hit on a minion: ' + target.name + ' goes down.'); target.down = true; target.fx = []; release(st, target); struckBy(st, target, a.id, 1); res.prompt = null; }
      else {
        var blow = Object.assign({ base: base, sure: crit && !!target.minion }, how);
        res.prompt = resist(st, target, rank, ctx, blow);
        if (blow.got) res.effect = blow.got;
      }
      if (atk.poison) {
        // Linked: the same hit, resisted on its own, once the wound has been settled.
        dose(st, atk, target, res.prompt, crit, false, o.cap, ctx);
      }
      later(st, a, atk, target, base, how);
    } else {
      mark(emit(st, 'miss', { actor: a.id, target: target.id, attack: atk.key, range: atk.range }, line + (d === 1 ? 'A natural 1: miss.' : 'Miss.')));
      if (ranged && st.policy.stray && dc - total >= CFG.strayMiss) res.stray = stray(st, a, atk, target, base, ctx);
      if (atk.homing && atk.range === 'ranged' && !o.homing && !spray && !o.split && !res.stray && a.homing) {
        // (how hard the target is to hit is worked out again when it comes around, see aimAt)
        a.homing.push({ key: atk.key, target: target.id, left: atk.homing, bonus: bonus - aimMod(a, target, ranged) + (walled(ctx, a, target) ? blindShot(a, target, ranged) : 0), rank: base, deliberate: onPurpose, unseen: how.unseen });
        emit(st, 'homing', { actor: a.id, attack: atk.key, target: target.id }, atk.name + ' is Homing: it tries again at the start of ' + a.name + '’s next turn.');
      }
    }
    return res;
  }

  // The poison: Fortitude against 10 + its rank. Every point short is a power point off the ability, never more
  // than its rank in all. A point comes back at the end of each of the target's turns.
  // prompt: the Toughness roll they still have to make, if any. half: they dived clear of an area. cap: the ranks its check gave.
  function dose(st, atk, x, prompt, crit, half, cap, ctx) {
    var r = Math.max(1, Math.min(atk.poison.rank - (atk.lost || 0), cap === undefined ? Infinity : cap)); if (half) r = Math.max(1, Math.floor(r / 2));
    var d = { ab: atk.poison.ab, rank: r, dc: 10 + r + (crit ? 5 : 0) };
    if (prompt) prompt.poison = d; else poison(st, x, d, ctx);
  }
  function poison(st, x, d, ctx) {
    if (!up(x) || x.kind === 'bystander' || immuneTo(x, 'fort') || immuneTo(x, 'poison')) return null;
    return ownCheck(st, x, 'poison', { dose: d }, ctx.d20(), defNow(x, 'fort') - rollPenalty(x), d.dc, 'Fortitude', ctx);
  }
  // Acrobatics and Treatment add Agility and Intellect.
  function acroNow(a) { return a.acro - weakRanks(a, 'agl'); }
  function treatNow(a) { return a.treat - weakRanks(a, 'int'); }
  function finishPoison(st, x, p) {
    var r = p.roll, d = p.dose, short = Math.max(0, r.dc - r.total), had = (x.weak && x.weak[d.ab]) || 0, now = Math.max(had, Math.min(d.rank, had + short));
    var line = x.name + ' rolls Fortitude against the poison: ' + r.d20 + ' ' + signed(r.bonus) + ' = ' + r.total + ' against ' + r.dc + '. ', was = weakRanks(x, d.ab);
    if (short) { x.weak = x.weak || {}; x.weak[d.ab] = now; }
    var ranks = weakRanks(x, d.ab);
    emit(st, 'poison', { target: x.id, what: d.ab, ok: !short, rank: ranks }, line + (!short ? 'They fight it off.'
      : now === had ? 'It can’t weaken them any further.'
      : ranks > was ? 'Their ' + ABILITY[d.ab] + ' drops by ' + (ranks - was) + '.' : 'It stings, but their ' + ABILITY[d.ab] + ' holds for now.'));
    return { weakened: d.ab, points: now, ranks: ranks };
  }
  function shakeOff(st, x) {
    Object.keys(x.weak || {}).forEach(function (k) {
      var was = weakRanks(x, k);
      if (--x.weak[k] <= 0) delete x.weak[k];
      if (weakRanks(x, k) < was) emit(st, 'poison_fades', { target: x.id, what: k, rank: weakRanks(x, k) }, x.name + ' gets a rank of ' + ABILITY[k] + ' back.');
    });
  }
  /* ---------- attacks that leave a condition ---------- */
  // Affliction and its kind. The target resists against 10 + rank, and how badly they fail is the step they end up on (minions
  // and bystanders go straight to the last one). The first two steps get another roll at the end of each of their turns. The
  // third lasts a minute, except for a sense, which always gets that roll. Three rules are our own, because the rulebook
  // leaves them to a game master: whoever is asleep, out cold, paralyzed or unaware counts as out of the fight; an enemy under
  // control goes for its own side by itself; and nobody plays another player's hero (in a duel they lose the turn, or the duel).
  var ENDS = { asleep: ' wakes up.', incapacitated: ' comes round.', paralyzed: ' can move again.', unaware: ' notices the world again.', controlled: ' is back in control of themselves.' };
  function fxOf(a, id) { return (a.fx || []).filter(function (e) { return e.id === id; })[0] || null; }
  function saysOf(e) { return e.says[e.deg - 1]; }
  // What they resist it or get out of it with: a defense, or for something that holds them ("break") the best of their
  // Strength, an attack that would tear or burn through it, and slipping out with Sleight of Hand. off: caught off guard.
  function wayOut(x, k, off) {
    if (k !== 'break') return { name: DEF_NAME[k], bonus: k === 'dodge' ? dodgeRoll(x, off) : defNow(x, k) - rollPenalty(x) };
    var ways = [{ name: 'Strength', bonus: num(x.str) - weakRanks(x, 'str') }];
    x.attacks.forEach(function (w) {
      if (w.fx || !w.ok || (w.resist || 'tough') !== 'tough' || !(w.range === 'close' || (w.range === 'ranged' && w.from === 'power')) || (w.act && !w.on)) return;
      ways.push({ name: w.name, bonus: rankNow(w, x) });
    });
    if (x.sleight !== null && x.sleight !== undefined) ways.push({ name: 'Sleight of Hand', bonus: x.sleight - weakRanks(x, 'dex') });
    var top = ways.reduce(function (m, w) { return w.bonus > m.bonus ? w : m; });
    return { name: top.name, bonus: top.bonus - rollPenalty(x) };
  }
  // It got to them. rank: with what a critical or a Multiattack adds, which only counts for this first roll. o: see resist.
  function afflict(st, x, rank, ctx, o) {
    var h = o.fx, w = wayOut(x, h.first, o.off), data = { defense: w.name, fromName: o.fromName, attack: o.attack, hold: {
      key: o.key, name: o.attack, by: o.from, byName: o.fromName, steps: h.steps, says: h.says, sense: h.sense || null, later: h.later, more: h.more || null,
      rank: o.base !== undefined ? o.base : rank, deliberate: !!o.deliberate, unseen: !!o.unseen } };
    if (o.sure) return finishHold(st, x, data, ctx);
    return ownCheck(st, x, 'resist', data, ctx.d20(), w.bonus + num(o.help), 10 + rank, o.attack, ctx);
  }
  // How far a roll puts them: 0 when they resisted, and never past the last step.
  function stepFor(x, h, r) {
    var n = r ? degreesOf(r.total, r.dc, r.d20 === 20) : h.steps.length;
    return n && (x.minion || x.kind === 'bystander') ? h.steps.length : Math.min(n, h.steps.length);
  }
  function sameFx(x, h) { return (x.fx || []).filter(function (e) { return e.by === h.by && e.key === h.key; })[0] || null; }
  // Where that leaves them, with what this attack did to them before.
  function wouldBe(x, h, n) { var had = sameFx(x, h), was = had ? had.deg : 0; return !n ? was : Math.min(h.steps.length, h.more === 'cumulative' ? was + n : Math.max(was, n)); }
  function rollSays(who, what, r) { return who + ' rolls ' + what + ': ' + r.d20 + ' ' + signed(r.bonus) + ' = ' + r.total + ' against ' + r.dc + '. '; }
  // A teammate, or a player they aren't against, caught in the area of something that takes over whoever it gets: they let go
  // of them at once.
  function letGo(st, x, by, step) { return x.kind === 'player' && !(byPair(st) && atOdds(st, by, x.id)) && (step.indexOf('compelled') >= 0 || step.indexOf('controlled') >= 0); }
  function finishHold(st, x, p, ctx) {
    var h = p.hold, r = p.roll || null, n = stepFor(x, h, r), had = sameFx(x, h), was = had ? had.deg : 0, now = wouldBe(x, h, n), step = h.steps[now - 1] || [];
    var line = r ? rollSays(x.name, p.defense + ' against ' + h.name, r) : 'A critical hit on ' + x.name + '. ';
    var said = function (more, text) {
      var e = emit(st, 'afflict', Object.assign({ actor: h.by, target: x.id, attack: h.key }, more), line + text);
      if (x.kind === 'bystander') e.bystander = true;
      if (h.deliberate) { e.deliberate = true; if (h.unseen) e.unseen = true; }
    };
    if (!n || !present(x) || (x.down && !x.under)) { said({ ok: true, degrees: 0 }, 'It does nothing.'); return { ok: true, degrees: 0 }; }
    if (x.kind === 'bystander' && h.deliberate) x.onPurpose = true;
    struckBy(st, x, h.by, Math.max(1, now - was));
    if (letGo(st, x, h.by, step)) {
      said({ ok: true, degrees: 0, why: 'friend' }, h.byName + ' lets go of them at once.');
      if (had) endFx(st, x, had, { quiet: true }, ctx);
      return { ok: true, degrees: 0 };
    }
    if (step.indexOf('prone') >= 0) {
      // Being knocked down is over once they've got up: there is nothing left to shake off.
      if (had) endFx(st, x, had, { quiet: true }, ctx);
      var air = flying(x); if (!air) x.prone = true;
      said({ ok: air, degrees: now, conditions: step.slice() }, air ? 'It knocks them about, but they’re in the air.' : 'Knocked to the ground.');
      return { ok: air, degrees: now, conditions: step.slice(), name: h.says[now - 1] };
    }
    var e = had || { id: 'f' + (st.fid = num(st.fid) + 1) };
    Object.assign(e, { key: h.key, name: h.name, by: h.by, byName: h.byName, steps: h.steps, says: h.says, sense: h.sense, later: h.later, more: h.more, rank: Math.max(h.rank, had ? had.rank : 0), deg: now });
    if (!had) (x.fx = x.fx || []).push(e);
    said({ ok: false, degrees: now, conditions: step.slice(), sense: h.sense || undefined }, now > was ? saysOf(e) + '.' : 'They’re ' + saysOf(e).toLowerCase() + ' already.');
    takesHold(st, x, e, now > was, ctx, h);
    return { ok: false, degrees: now, conditions: step.slice(), name: saysOf(e) };
  }
  // Everything that follows from the step an effect has just reached. fresh: they weren't there yet. h: how it was done, when an
  // attack has just got through (see afflict).
  function takesHold(st, x, e, fresh, ctx, h) {
    var step = stepOf(e), c = condsOf(x), t = st.turn, has = function (k) { return step.indexOf(k) >= 0; }, was = aloft(x);
    if (e.deg === 3 && !e.sense) e.until = st.round + CFG.restRounds; else delete e.until;
    if (x.holding && (c.lost || c.one || c.turned || c.out || c.defenseless)) release(st, x);
    // (without one of their senses they're still in it)
    var out = !e.sense && (has('controlled') ? x.kind === 'player' : (COMES_TO[step[0]] || []).indexOf('out') >= 0);
    if (out && !x.under) {
      x.under = e.id; x.down = true; delete x.hid; release(st, x);
      var said = { target: x.id, why: step[0], by: e.by, attack: e.key, conditions: step.slice() };
      if (x.kind === 'bystander') said.bystander = true;
      if (h && h.deliberate) { said.deliberate = true; if (h.unseen) said.unseen = true; }
      emit(st, 'down', said, x.name + (has('asleep') ? ' falls asleep.' : has('incapacitated') ? ' drops, out cold.' : has('paralyzed') ? ' can’t move a muscle.' : has('controlled') ? ' is under ' + e.byName + '’s control, and out of this.' : ' doesn’t notice anything any more.'));
    }
    if (x.kind === 'player' && (out || c.lost)) { dropPowers(st, x, out ? ' drops with them.' : ' drops: they can’t keep it up.'); if (was) grounded(st, x, 'out'); if (!out) cover(st, x, ctx); }
    if (c.turned === e && !out && fresh && x.kind !== 'player') emit(st, 'turned', { actor: x.id, by: e.by, conditions: step.slice() }, x.kind === 'bystander' ? x.name + ' stands and waits for ' + e.byName + '.' : has('controlled') ? x.name + ' fights for ' + e.byName + ' now.' : x.name + ' has to do what ' + e.byName + ' wants.');
    if (t && t.id === x.id && t.begun) {
      if (c.lost || (c.turned && x.kind === 'player')) { t.done = true; t.standard = t.move = false; t.pinned = t.pinned || posOf(ctx, x) || t.startPos; }
      else if (c.stuck && !t.stuck) stayPut(x, t, c.stuck, posOf(ctx, x));
    }
  }
  // Immobile: they stay where they are this turn. A move action is still good for anything else that takes one.
  function stayPut(a, t, e, at) {
    var use = a.prone || a.attacks.concat(a.heals || [], a.parts || [], movesOf(a)).some(function (x) { return x.act === 1 && !x.on; });
    t.stuck = { name: e.name, move: t.move };
    t.pinned = t.pinned || at || t.startPos;
    if (!use) t.move = false;
  }
  // An effect is over. o: text (or quiet, for none) and why they're back up, if it had them out of the fight.
  function endFx(st, a, e, o, ctx) {
    if (!e || (a.fx || []).indexOf(e) < 0) return;
    o = o || {};
    var before = condsOf(a), last = e.deg === 3 && !e.sense ? stepOf(e)[0] : null, t = st.turn;
    var text = o.quiet ? null : o.text || a.name + (last && ENDS[last] || ' is no longer ' + saysOf(e).toLowerCase() + '.');
    a.fx = a.fx.filter(function (x) { return x !== e; });
    var c = condsOf(a);
    if (a.under === e.id) {
      // (something else may have them out of it as well)
      var still = c.out || (a.kind === 'player' && having(a, 'controlled')[0]) || null;
      a.under = still ? still.id : null;
      if (!a.under) {
        a.down = false;
        if ((last === 'asleep' || last === 'incapacitated') && !flying(a)) a.prone = true;
        emit(st, 'up', { target: a.id, actor: o.actor, why: o.why || 'wears_off' }, text);
        bringBack(a);
      }
    } else {
      emit(st, 'shake_off', { target: a.id, actor: o.actor, attack: e.key, ok: true, why: o.why || undefined }, text);
      if (before.lost && !c.lost) bringBack(a);
    }
    if (!t || t.id !== a.id || !t.begun) return;
    // On their own turn: whatever it kept them from is theirs again.
    if (t.stuck && !c.stuck) { if (t.stuck.move) { t.move = true; t.pinned = null; t.moveFrom = posOf(ctx, a) || t.moveFrom; t.moved = false; } t.stuck = null; }
    t.slow = hindered(a); t.walkM = rankM(groundRank(a) - (t.slow ? 1 : 0));
    wholeAgain(a, t, ctx);
  }
  // Whatever kept them to one action is gone, so the turn is a whole one. If the one action is spent, the other kind comes back.
  function wholeAgain(a, t, ctx) {
    if (!t.one || t.dazed || a.inj.staggered || condsOf(a).one) return;
    t.one = false; t.moveBy = !!a.moveBy;
    if (!t.acted || t.oneWas === 'move') t.standard = true;
    else { t.move = !(t.stuck && !t.stuck.move); t.moveFrom = posOf(ctx, a) || t.moveFrom; t.moved = false; }
  }
  // Another roll against something that already has them. extra: one they paid for, which can't make it any worse.
  function tryOff(st, a, e, extra, ctx) {
    var w = wayOut(a, e.later);
    return ownCheck(st, a, 'resist', { again: true, fxid: e.id, defense: w.name, fromName: e.byName, extra: !!extra }, ctx.d20(), w.bonus, 10 + e.rank, e.name, ctx);
  }
  function finishFight(st, a, p, ctx) {
    var e = fxOf(a, p.fxid), r = p.roll;
    if (!e) return { ok: true };
    var line = rollSays(a.name, p.defense + (e.later === 'break' ? ' to get out of ' : ' to shake off ') + e.name, r);
    if (!degreesOf(r.total, r.dc, r.d20 === 20)) { endFx(st, a, e, { text: line + (e.later === 'break' ? 'They’re free.' : 'It’s over.'), why: 'resisted' }, ctx); return { ok: true }; }
    var worse = e.more === 'progressive' && !p.extra && e.deg < e.steps.length;
    if (worse) e.deg++;
    emit(st, 'shake_off', { target: a.id, attack: e.key, ok: false, degrees: e.deg, conditions: stepOf(e).slice(), sense: e.sense || undefined }, line + (worse ? 'It gets worse: ' + saysOf(e).toLowerCase() + '.' : 'Still ' + saysOf(e).toLowerCase() + '.'));
    if (worse) takesHold(st, a, e, true, ctx);
    return { ok: false, degrees: e.deg, conditions: stepOf(e).slice(), name: saysOf(e) };
  }
  // The end of somebody's turn.
  function fightFx(st, a, ctx) {
    if (!present(a) || (a.inj && a.inj.dead)) return;
    (a.fx || []).slice().forEach(function (e) { if (!e.until && a.fx.indexOf(e) >= 0) tryOff(st, a, e, false, ctx); });
  }
  // The start of their place in the order: a minute is up.
  function wearOff(st, a, ctx) {
    (a.fx || []).slice().forEach(function (e) { if (e.until && st.round >= e.until) endFx(st, a, e, { why: 'wears_off' }, ctx); });
  }
  // Somebody asleep is woken by anything they'd have to resist, and a trance is broken by anybody who goes for them (unless
  // it's the attack that put them in it).
  function having(x, k) { return (x.fx || []).filter(function (e) { return stepOf(e).indexOf(k) >= 0; }); }
  function wakeUp(st, x, o, ctx) { having(x, 'asleep').forEach(function (e) { endFx(st, x, e, o, ctx); }); }
  function threatened(st, x, by, key, ctx) {
    having(x, 'entranced').forEach(function (e) { if (e.by !== by || e.key !== key) endFx(st, x, e, { text: x.name + ' snaps out of it.', why: 'threat' }, ctx); });
  }
  // Whatever loses them their turns, which a Hero Point shakes off all at once.
  function stunning(x) { return having(x, 'stunned').concat(having(x, 'entranced')); }

  // A ranged miss by 5 or more hits a bystander near the target. Someone held as a shield is hit first.
  function stray(st, a, atk, target, rank, ctx) {
    var tp = posOf(ctx, target), pick = null;
    if (target.holding && up(st.actors[target.holding])) pick = st.actors[target.holding];
    else if (tp) {
      var near = each(st, function (b) { var bp = posOf(ctx, b); return b.kind === 'bystander' && b.id !== target.id && up(b) && bp && metres(bp, tp) <= CFG.strayM && !walled(ctx, target, b); });
      if (near.length) pick = near[Math.floor(ctx.rand() * near.length)];
    }
    if (!pick) return null;
    emit(st, 'stray', { actor: a.id, target: pick.id }, 'Stray shot: ' + a.name + '’s ' + atk.name + ' hits ' + pick.name + '.');
    resist(st, pick, rank, ctx, { from: a.id, fromName: a.name, attack: atk.name, key: atk.key, fx: atk.fx, def: atk.resist || 'tough', pen: atk.pen || 0 });
    return pick.id;
  }

  // Dodge when it's rolled: out of a blast's way, or away from a net. off: caught off guard.
  function dodgeRoll(x, off) { return (helpless(x) ? 0 : off || vulnerable(x) ? Math.ceil(defNow(x, 'dodge') / 2) : defNow(x, 'dodge')) - rollPenalty(x); }
  // Everyone within the blast: a Dodge roll against 10 + rank dives clear for half, then Toughness.
  // way.mid: whoever is in the middle of it, so a wall between the two keeps somebody out of it. way.behind: for a spot on the
  // ground, whoever the game says has a wall in between (it only counts when the game sends walls at all). walled: those people.
  function caughtIn(st, centre, radius, ctx, way) {
    var inside = [], outside = [], safe = [], mid = way && way.mid && st.actors[way.mid], behind = ctx.walls && way && way.behind || [];
    each(st, function (x) { return present(x) && !x.pending; }).forEach(function (x) {
      var p = posOf(ctx, x); if (!p) return;
      var d = metres(p, centre);
      if (d <= radius && ((mid && walled(ctx, mid, x)) || behind.indexOf(x.id) >= 0)) safe.push({ id: x.id, name: x.name, kind: x.kind, dist_m: r1(d) });
      else if (d <= radius) inside.push({ id: x.id, name: x.name, kind: x.kind, dist_m: r1(d), down: !!x.down });
      else if (d <= radius + 3) outside.push({ id: x.id, name: x.name, kind: x.kind, dist_m: r1(d) });
    });
    return { inside: inside, outside: outside, walled: safe };
  }
  // Selective: the attacker picks who it hits, so only their foes are caught.
  function spares(st, a, atk, id) { return !!atk.selective && !foe(st, a, st.actors[id]); }
  // Who a hero's blast is meant for besides their foes: the bystanders it catches, or the players they aren't against, when none
  // of their foes still standing is in it. With a foe in it, whoever else gets caught is an accident.
  function meantFor(st, a, atk, centre, ctx, way) {
    if (a.kind !== 'player') return [];
    var rows = caughtIn(st, centre, atk.radius_m || CFG.areaM, ctx, way).inside.map(function (row) { return st.actors[row.id]; }).filter(up);
    if (rows.some(function (x) { return foe(st, a, x); })) return [];
    return rows.filter(function (x) { return (x.kind === 'bystander' || (byPair(st) && x.kind === 'player')) && x.id !== a.id && !spares(st, a, atk, x.id); });
  }
  // o.deliberate: it's meant for bystanders (see meantFor). o.cap: the ranks its check gave. o.off: who it catches off guard.
  function blast(st, a, atk, centre, o, ctx) {
    var rank = Math.max(0, rankNow(atk, a, o.cap) + (o.effort ? 1 : 0));
    var radius = atk.radius_m || CFG.areaM, c = caughtIn(st, centre, radius, ctx, o.way);
    if (atk.origin === 'self') c.inside = c.inside.filter(function (row) { return row.id !== a.id; });   // a close area starts at its user and leaves them out
    var how = { from: a.id, fromName: a.name, attack: atk.name, key: atk.key, fx: atk.fx, def: atk.resist || 'tough', pen: atk.pen || 0, deliberate: !!o.deliberate, unseen: !!o.deliberate && coverOf(a).sight > 0 };
    var spared = c.inside.filter(function (row) { return spares(st, a, atk, row.id); });
    var boom = emit(st, 'area', { actor: a.id, at: centre, radius_m: radius, attack: atk.key, range: 'area' }, a.name + ' unleashes ' + atk.name + ' (rank ' + rank + ', ' + radius + ' m).');
    if (how.deliberate) boom.deliberate = true;
    if (how.unseen) boom.unseen = true;
    if (spared.length) emit(st, 'spared', { actor: a.id, ids: spared.map(function (r) { return r.id; }) }, 'Selective: it leaves ' + spared.map(function (r) { return r.name; }).join(', ') + ' alone.');
    var dry = c.walled.map(function (row) { return st.actors[row.id]; }).filter(function (x) { return up(x) && x.id !== a.id; });
    if (dry.length) emit(st, 'spared', { actor: a.id, ids: dry.map(function (x) { return x.id; }), why: 'wall' }, 'There’s a wall between it and ' + people(dry) + '.');
    c.inside.forEach(function (row) {
      var x = st.actors[row.id];
      if (!x || x.gone || x.pending || x.inj.dead) return;
      if (spares(st, a, atk, x.id)) return;
      if (spent(x) || (atk.fx && x.down)) return;                   // already out of it
      if (st.source === 'street' && a.kind === 'player' && x.kind === 'enemy' && !x.down) pickFight(st, a, x, { chance: true }, ctx);
      threatened(st, x, a.id, atk.key, ctx);
      if (x.down) {
        // Someone already down can't dive clear: the blast hits them at full rank.
        emit(st, 'dive', { target: x.id, clear: false }, x.name + ' is down and can’t dive clear.');
        resist(st, x, rank, ctx, Object.assign({ dodged: false }, how));
        later(st, a, atk, x, rank, how);
        return;
      }
      var open = helpless(x), evade = open ? 0 : CFG.evasion[num(x.evasion)] || 0, off = offGuard(o, x);
      var dodge = dodgeRoll(x, off) + evade;
      // Diving clear halves it, but never to nothing.
      var d = ctx.d20(), total = d + dodge, dc = 10 + rank, dodged = total >= dc, r = dodged ? Math.min(rank, Math.max(1, Math.floor(rank / 2))) : rank;
      emit(st, 'dive', off ? { target: x.id, clear: dodged, off_guard: true } : { target: x.id, clear: dodged }, x.name + (dodged ? ' dives clear (' + total + ' against ' + dc + '): half, rank ' + r + '.' : ' is caught (' + total + ' against ' + dc + ').') + (off ? ' Off guard.' : '') + (evade ? ' Evasion +' + evade + '.' : ''));
      var asked = resist(st, x, r, ctx, Object.assign({ dodged: dodged, off: off }, how));
      if (atk.poison) dose(st, atk, x, asked, false, dodged, o.cap, ctx);
      later(st, a, atk, x, r, how);
    });
    return { caught: c.inside.filter(function (r) { return !spares(st, a, atk, r.id); }).map(function (r) { return r.id; }), spared: spared.map(function (r) { return r.id; }) };
  }

  /* ---------- hiding ---------- */
  // A power that hides a hero is one of their parts with steps: [ranks, words, what]. what says how much of each sense that
  // many ranks fool, {sight, hear, smell}: 1 the ordinary kind, 2 every kind (see hideOf in js/sheet.js). hazy: they can be
  // seen, only not clearly. blend: it stops while they move more than half their distance (a.showing).
  // The rulebook says what being unseen is worth: 5 off attacks against you, and catching people off guard. How enemies lose
  // somebody and find them again is our own rule, because the rulebook leaves that to a game master.
  // What an enemy finds a hidden hero with. Everybody has ears. A nose tells it where they are, "heat" sees them unless the
  // power fools every kind of sight, and "all" sees them whatever they do.
  var NOTICES = ['ears', 'smell', 'heat', 'all'];
  function hiders(a) { return (a.parts || []).filter(function (p) { return p.steps; }); }
  function stepNow(p) { var n = partNow(p); return n ? p.steps.filter(function (s) { return s[0] === n; })[0] : null; }
  // What hides them right now, all their powers together: how much of each sense it fools. hazy: how much of sight only blurs.
  function coverOf(a) {
    var c = { sight: 0, hear: 0, smell: 0, hazy: 0 };
    hiders(a).forEach(function (p) {
      var s = p.blend && a.showing ? null : stepNow(p);
      if (!s) return;
      if (p.hazy) c.hazy = Math.max(c.hazy, num(s[2].sight));
      else ['sight', 'hear', 'smell'].forEach(function (k) { c[k] = Math.max(c[k], num(s[2][k])); });
    });
    return c;
  }
  // How the game draws them for whoever may still see them: "outline", "hazy", or null for nothing special.
  function lookOf(a) { var c = coverOf(a); return c.sight ? 'outline' : c.hazy ? 'hazy' : null; }
  // The same in the eyes of one hero, whose own senses may show them plainly.
  function looksTo(x, a) { var v = x ? veil(x, a) : 0; return !x ? lookOf(a) : v === CFG.hiddenMod ? 'outline' : v ? 'hazy' : null; }
  // Does this one see them as clearly as ever? An enemy by what it notices with, a hero by the senses they bought (sharp).
  // level: how much of sight is fooled, 1 or 2. A sense that's gone (Dazzle) shows nobody anything, and heat is seen too.
  function seesThrough(x, c, level) { return othersTell(x, c) || ((x.notices === 'heat' || !!(x.sharp || {}).heat) && level < 2 && dulled(x, 'sight') < 3); }
  function othersTell(x, c) {
    var s = x.sharp || {}, d = condsOf(x).dull;
    return x.notices === 'all' || !!s.all || (!!s.ears && !c.hear && !(d.hear >= 3)) || (!!s.nose && !c.smell && !(d.smell >= 3));
  }
  // What it costs somebody whose eyes were got at to aim at this one, unless another sense does as well.
  function glare(x, a) { var n = dulled(x, 'sight'); return n && !othersTell(x, coverOf(a)) ? DULL[n] : 0; }
  function blind(x, a) { return dulled(x, 'sight') >= 3 && glare(x, a) > 0; }
  var DULL = [0, 2, 5, 5];
  // How much harder they are to make out for this one: 5 when it can't see them, 2 when they're hazy.
  function veil(x, a) {
    var c = coverOf(a);
    return c.sight && !seesThrough(x, c, c.sight) ? CFG.hiddenMod : c.hazy && !seesThrough(x, c, c.hazy) ? CFG.hazyMod : 0;
  }
  // The same as a penalty to hit, which Precise Attack can ignore. Being blind comes to the same thing. Eyes that are only
  // dazzled are worse at everything, whatever they've learned.
  function unseen(a, target, ranged) {
    var g = glare(a, target), dark = blind(a, target);
    return Math.max((a.precise || {})[ranged ? 'ranged' : 'close'] ? 0 : Math.max(veil(a, target), dark ? g : 0), dark ? 0 : g);
  }

  // a.hid is there while ordinary eyes can't see a hero, in a fight with enemies (players against each other always see an
  // outline, so nobody has to be found). known: the enemies know where they are all the same. at: where that was. out: an attack
  // gave them away until their next turn begins. roll: their Stealth. stir: they've moved since anybody last listened. why and
  // by: how they were found, and who by.
  // cover brings it in line with their powers. fresh: they've only just come into the fight, and nobody has noticed them.
  function cover(st, a, ctx, fresh) {
    if (a.kind !== 'player' || st.source === 'pvp' || st.calm || !up(a) || !coverOf(a).sight) {
      if (a.hid && a.showing && up(a)) emit(st, 'found', { actor: a.id, target: a.id, why: 'moved' }, a.name + ' moves too fast to blend in.');
      delete a.hid; return;
    }
    if (a.hid) return;
    var t = st.turn || {};
    a.hid = { known: true, out: t.id === a.id && !!t.loud, at: posOf(ctx, a), roll: 0, stir: true, why: 'seen', by: null };
    if (fresh) { a.hid.at = null; sneak(st, a, ctx, 'Nobody has noticed ' + a.name + '.'); }
  }
  // Out of everybody's sight: a Stealth roll for whoever listens for them.
  function sneak(st, a, ctx, text) {
    var h = a.hid, t = st.turn || {}, fast = t.id === a.id && !a.slips && hurried(a, t, posOf(ctx, a));
    var d = ctx.d20(), b = num(a.stealth) - weakRanks(a, 'agl') - rollPenalty(a) - (fast ? CFG.hurryMod : 0);
    h.known = false; h.why = h.by = null; h.roll = d + b;
    if (text) emit(st, 'hidden', { actor: a.id }, text + (coverOf(a).hear ? '' : ' Stealth: ' + d + ' ' + signed(b) + ' = ' + h.roll + (fast ? ', with ' + CFG.hurryMod + ' off for hurrying.' : '.')));
  }
  // Further than half of what their move gives them: too fast to go quietly.
  function hurried(a, t, p) {
    var from = t.pinned || t.startPos;
    return !!(from && p) && !within(from, walkLimit(a, t) / 2, lineLimit(a, t) / 2, climbCost(a))(p);
  }
  // Where a hidden hero's turn leaves them, or where they've got to when they attack. 3 m from where they were last known is
  // enough to be lost, and wherever they go they roll Stealth again.
  function slip(st, a, t, ctx) {
    var h = a.hid, p = posOf(ctx, a);
    if (!h || h.out || !p) return;
    if (!h.known) { if (walked(t, p)) { h.stir = true; sneak(st, a, ctx, null); } return; }
    st.spotted = true;                                 // (they were known about this round, see gotAway)
    if (!h.at || metres(p, h.at) < CFG.awayM) return;
    var foes = each(st, function (x) { return x.kind === 'enemy' && up(x) && (st.source !== 'street' || against(st, a, x)); });
    h.stir = true;
    sneak(st, a, ctx, (foes.length === 1 ? foes[0].name + ' loses' : 'They lose') + ' track of ' + a.name + '.');
  }
  function walked(t, p) { return !!(t.startPos && p) && metres(p, t.startPos) > 1; }
  // Found, by an enemy: it tells its side, so they all know until the hero gets away from them again.
  function find(st, a, x, why, text, ctx) {
    var h = a.hid, more = each(st, function (e) { return e.kind === 'enemy' && up(e); }).length > 1;
    h.known = true; h.at = posOf(ctx, a) || h.at; h.why = why; h.by = x.id; h.stir = false; st.spotted = true;
    emit(st, 'found', { actor: x.id, target: a.id, why: why }, text + (more ? ' Now they all know where.' : ''));
  }
  // An attack, or talking to somebody, gives them away until their next turn begins, wherever they go after it.
  function giveAway(st, a, text, ctx) {
    var h = a.hid, t = st.turn || {};
    if (t.id === a.id) t.loud = true;                  // (hiding after this comes too late for this turn, see cover)
    if (!h) return;
    if (!h.known) emit(st, 'found', { actor: a.id, target: a.id, why: 'attack' }, text);
    h.known = h.out = true; h.at = posOf(ctx, a) || h.at; h.why = 'attack'; h.by = null; h.stir = false; st.spotted = true;
  }
  // Listening for somebody: Perception, 1 harder for every 3 m, against their Stealth. A natural 20 is a degree better. d: the
  // die. Gives back {heard, says}.
  function percOf(x) { return num(x.perc, num(x.defs && x.defs.will)) - weakRanks(x, 'awe') - rollPenalty(x); }
  function hears(x, a, d, ctx) {
    var b = percOf(x) - DULL[dulled(x, 'hear')] - Math.floor(num(metres(posOf(ctx, x), posOf(ctx, a))) / CFG.hearM), total = d + b, short = a.hid.roll - total;
    return { heard: !degreesOf(total, a.hid.roll, d === 20), says: ' Perception: ' + d + ' ' + signed(b) + ' = ' + total + ' against ' + a.hid.roll + '.' + (short > 0 && short < 5 && d === 20 ? ' A natural 20.' : '') };
  }
  // Would its nose or its eyes notice them anyway, without listening?
  function sensed(x, c) { return seesThrough(x, c, c.sight) ? (x.notices === 'heat' ? 'heat' : 'all') : x.notices === 'smell' && !c.smell && dulled(x, 'smell') < 3 ? 'smell' : null; }
  function deaf(x) { return dulled(x, 'hear') >= 3; }
  // An enemy tries to find the heroes its side has lost. One roll is for all of them. aloud: say so when it finds nobody.
  function seek(st, x, lost, ctx, aloud) {
    var d = 0, got = false, says = '';
    lost.forEach(function (a) {
      var c = coverOf(a), how = sensed(x, c), r;
      if (how && how !== 'smell' && wallThere(ctx, x, a)) how = x.notices === 'smell' && !c.smell && dulled(x, 'smell') < 3 ? 'smell' : null;     // (nobody sees through a wall)
      if (how) find(st, a, x, how, x.name + (how === 'smell' ? ' picks up ' + a.name + '’s scent.' : how === 'heat' ? ' sees ' + a.name + '’s heat.' : ' sees ' + a.name + ' plainly.'), ctx);
      else if (!c.hear && !deaf(x)) {
        r = hears(x, a, d = d || ctx.d20(), ctx); a.hid.stir = false;
        if (r.heard) find(st, a, x, 'ears', x.name + ' hears ' + a.name + '.' + r.says, ctx); else { says = r.says; return; }
      } else return;
      got = true;
    });
    if (!got && aloud) emit(st, 'search', { actor: x.id }, x.name + (deaf(x) ? ' can’t hear a thing, and finds nobody.' : ' listens for ' + whom(lost) + ' and hears nothing.' + (lost.length === 1 ? says : '')));
    return got;
  }
  function whom(lost) { return lost.length === 1 ? lost[0].name : 'whoever is out there'; }
  // An attack by a hidden hero. Gives back who it catches off guard: whoever it's aimed at that hadn't found them (their own
  // side always sees them). When they've moved since anybody last listened, each of those gets one chance to hear them coming.
  function ambush(st, a, ids, ctx) {
    if (a.kind !== 'player') return [];
    var t = st.turn || {}, off = [], mine = t.id === a.id;
    cover(st, a, ctx);                                 // (one who blends in and came running is in plain sight)
    if (mine) slip(st, a, t, ctx);
    var h = a.hid, c = h && coverOf(a), near = h && !c.hear && (h.stir || (mine && walked(t, posOf(ctx, a))));
    if (h && !h.known) off = ids.filter(function (id) {
      var x = st.actors[id], r;
      if (!up(x) || x.kind === 'player' || sensed(x, c)) return false;
      if (!near || x.kind !== 'enemy' || deaf(x)) return true;
      r = hears(x, a, ctx.d20(), ctx);
      if (r.heard) emit(st, 'found', { actor: x.id, target: a.id, why: 'ears' }, x.name + ' hears ' + a.name + ' coming.' + r.says);
      return !r.heard;
    });
    giveAway(st, a, a.name + (off.length ? ' attacks out of nowhere.' : ' attacks from hiding.'), ctx);
    return off;
  }
  // The same before they've done it, for the player's screen: "yes", "maybe" (they'd have that one chance to hear them), or null.
  function offGuardNow(a, x, t, ctx) {
    var h = a.hid, c = coverOf(a), p = posOf(ctx, a), mine = t.id === a.id;
    if (!h || h.out || !c.sight || x.kind === 'player' || !up(x) || sensed(x, c)) return null;
    var lost = !h.known || (mine && !!p && !!h.at && metres(p, h.at) >= CFG.awayM);
    return !lost ? null : x.kind === 'enemy' && !c.hear && !deaf(x) && (h.stir || h.known || (mine && walked(t, p))) ? 'maybe' : 'yes';
  }
  // The heroes nobody can find, when that is every one still standing.
  function allLost(st) {
    var here = each(st, function (a) { return a.kind === 'player' && up(a); });
    if (st.source === 'street' && !each(st, function (x) { return x.kind === 'enemy' && up(x) && here.some(function (a) { return against(st, a, x); }); }).length) return null;
    return here.length && st.source !== 'pvp' && !st.prey && here.every(function (a) { return a.hid && !a.hid.known; }) && !each(st, function (a) { return a.kind === 'player' && a.pending; }).length ? here : null;
  }
  // The end of a round. Three in a row in which nobody knew of any hero and none of them attacked, and they've got away: the same
  // as walking out of the fight. st.spotted: somebody was known about or found this round.
  function gotAway(st, ctx) {
    var here = st.spotted ? null : allLost(st);
    delete st.spotted;
    if (!here) { delete st.unseen; return false; }
    st.unseen = num(st.unseen) + 1;
    if (st.unseen < CFG.lostRounds) return false;
    here.forEach(function (a) { settleOpen(st, a, ctx); });
    if (!(here = allLost(st))) return false;           // (that roll can be the one that puts them down)
    here.forEach(function (a) { a.gone = true; a.left = true; a.fx = []; delete a.hid; emit(st, 'left', { actor: a.id, why: 'hidden' }, a.name + ' gets away. Nobody saw them go.'); });
    return true;
  }
  // An enemy that can find nobody. One with a blast fires it where a hero was last known, once for each place, unless its own
  // side or (when it cares) a bystander is there. One with only its fists goes to that place with one move and listens there
  // with the other. A shooter listens first, and can still shoot if that finds somebody.
  // o: acts (how many actions it has), step (metres in one move), far (it has a shot), area (its best blast).
  // Gives back whether it has found somebody and can still act.
  function hunt(st, a, lost, o, ctx) {
    var me = posOf(ctx, a), to = null, shut = false;
    lost.forEach(function (h) { var p = h.hid.at; if (me && p && (!to || metres(me, p) < metres(me, to))) { to = p; shut = walled(ctx, a, h); } });
    if (to && o.area && !shut && a.fired !== String(to) && !inTheWay(st, a, o.area, to, ctx)) {
      a.fired = String(to);
      emit(st, 'search', { actor: a.id, why: 'blast' }, a.name + ' fires where ' + (lost.length === 1 ? lost[0].name : 'somebody') + ' was last.');
      blast(st, a, o.area, to, {}, ctx);
      return false;
    }
    var walk = to && o.step && flat(me, to) > 1 ? landing(me, to, o.step, 0) : null;
    if (walk && !o.far) {
      walkTo(st, a, walk.to, a.name + ' goes to look for ' + whom(lost) + '.', ctx);
      if (o.acts > 1) seek(st, a, lost, ctx, true);
      return false;
    }
    if (seek(st, a, lost, ctx, true)) return o.acts > 1;
    if (walk && o.acts > 1) walkTo(st, a, walk.to, null, ctx);
    return false;
  }
  function inTheWay(st, a, atk, at, ctx) {
    var r = atk.radius_m || CFG.areaM, soft = caresOf(st, a) !== 'ruthless';
    return each(st, up).some(function (x) { var p = posOf(ctx, x); return (x.kind === 'enemy' || (soft && (x.kind === 'bystander' || (st.source === 'street' && !against(st, a, x))))) && !!p && metres(p, at) <= r; });
  }
  // What a hidden hero's own screen shows (you.hiding), or null when nothing hides them. look: how to draw them. from: what
  // they're hidden from. known, why, by: whether the enemies know where they are, how ("seen", "ears", "smell", "heat", "all"
  // or "attack") and who found them. until_turn: an attack gave them away until their next turn. stealth: the roll that has to
  // be beaten to hear them. On their own turn: quiet_m and quiet_fly_m, how far they can go without hurrying; hurried, that
  // they've gone further; lose_in_m, how much further from where they're known to be before they're lost (0: far enough).
  // away_in: how many more rounds like this one before they've got away. A round in which they were known about doesn't count.
  function hidingView(st, a, t, ctx) {
    var c = coverOf(a), h = a.hid, mine = t.id === a.id && !!t.begun, p = posOf(ctx, a), all = allLost(st);
    if (!hiders(a).some(function (x) { return partNow(x) > 0; })) return null;
    // Somebody who isn't in the fight yet (it hasn't begun, or they join when the round ends) comes in unnoticed, see cover.
    var early = (st.status === 'waiting' || a.pending) && st.source !== 'pvp' && c.sight > 0;
    // Hide in Plain Sight: hurrying costs nothing, so all of their move is quiet. Blending in still takes going slowly.
    var free = a.slips && !hiders(a).some(function (x) { return x.blend && partNow(x) > 0; }), part = free ? 1 : 2, hurry = mine && !free && hurried(a, t, p);
    var from = [[c.sight || c.hazy, 'ordinary sight', 'every kind of sight'], [c.hear, 'ordinary hearing', 'every kind of hearing'], [c.smell, 'smell', 'smell']]
      .filter(function (r) { return r[0]; }).map(function (r) { return r[r[0]]; });
    return {
      look: lookOf(a), from: from, known: h ? h.known : !early, why: h ? h.why : null, by: h && st.actors[h.by] ? st.actors[h.by].name : null,
      until_turn: !!h && h.out, stealth: h && !h.known && !c.hear ? h.roll : null,
      quiet_m: mine ? (t.pinned ? 0 : walkLimit(a, t) / part) : null, quiet_fly_m: mine && lineLimit(a, t) ? (t.pinned ? 0 : lineLimit(a, t) / part) : null, hurried: hurry,
      lose_in_m: mine && h && h.known && !h.out && h.at && p ? r1(Math.max(0, CFG.awayM - metres(p, h.at))) : null,
      away_in: all ? CFG.lostRounds - (st.spotted ? 0 : num(st.unseen)) : null
    };
  }

  /* ---------- what enemies do on their turn ---------- */
  // How a fight style weighs the heroes it could go for. near: for every 9 m of distance (taken off);
  // grudge: whoever hit it last; stick: whoever it went for last; hurt: the injured; easy: the ones it is likely
  // to hit; mates: someone its own side is already on; threat: whoever has hurt its side the most; ward: whoever
  // last hit its leader. keep: it hangs back and shoots. An enemy with no style goes for the nearest.
  var STYLE = {
    brawler:   { near: 3, grudge: 3, stick: 1.5, hurt: 0, easy: 0, mates: 0, threat: 0, ward: 0 },
    shooter:   { near: 0.4, grudge: 1, stick: 1, hurt: 0, easy: 5, mates: 0, threat: 0, ward: 0, keep: true },
    pack:      { near: 1.5, grudge: 0, stick: 1, hurt: 0.5, easy: 0, mates: 2.5, threat: 0, ward: 0 },
    hunter:    { near: 0.8, grudge: 0, stick: 2, hurt: 4, easy: 1, mates: 0, threat: 0, ward: 0 },
    bodyguard: { near: 1.5, grudge: 0.5, stick: 0, hurt: 0, easy: 0, mates: 0, threat: 0, ward: 5 },
    leader:    { near: 0.6, grudge: 1.5, stick: 0.5, hurt: 0, easy: 0, mates: 0, threat: 4, ward: 0 },
    machine:   { near: 0.5, grudge: 0, stick: 20, hurt: 0, easy: 0, mates: 0, threat: 0, ward: 0 }
  };
  // What the enemies as a side remember. on: how many went for each hero this round; done: how much each hero has hurt them.
  function sideMind(st) {
    var m = st.ai || (st.ai = { round: 0, on: {}, done: {} });
    if (m.round !== st.round) { m.round = st.round; m.on = {}; }
    return m;
  }
  // An enemy was hit (deg null), and then how badly it was hurt.
  function struckBy(st, x, from, deg) {
    var h = st.actors[from];
    if (x.kind !== 'enemy' || !h || h.kind !== 'player') return;
    if (deg === null) x.grudge = h.id;
    else if (deg > 0) { var m = sideMind(st); m.done[h.id] = (m.done[h.id] || 0) + deg; }
  }
  // Half the side is out of it, or its leader is.
  function losing(st, a) {
    var side = each(st, function (x) { return mates(st, a, x); }), out = side.filter(function (x) { return x.down || x.gone || controlled(x); });
    return { half: side.length > 1 && out.length * 2 >= side.length, leader: out.filter(function (x) { return x.style === 'leader'; })[0] || null };
  }
  // How it treats bystanders in this fight: the encounter can rule hostages out, or make everyone ruthless.
  // a.grabs: the game or the scene has said whether this one takes hostages, whatever its type does (see grabsOf in lib/battle-db.js).
  function caresOf(st, a) {
    var p = st.policy.bystanders, c = a.grabs ? 'shield' : a.grabs === false && a.cares === 'shield' ? 'leave' : a.cares || 'leave';
    return p === 'ruthless' ? 'ruthless' : p === 'leave' && c === 'shield' ? 'leave' : c;
  }
  // Whether holding this bystander does anything for it. In a street scene that takes somebody standing who is against it and
  // isn't after the bystander themselves.
  function worthHolding(st, a, b) {
    return st.source !== 'street' || each(st, function (p) { return p.kind === 'player' && up(p) && against(st, a, p) && !against(st, p, b); }).length > 0;
  }
  function nearest(st, a, list, ctx) {
    var me = posOf(ctx, a), best = null, bd = Infinity;
    list.forEach(function (x) { var p = posOf(ctx, x), d = me && p ? metres(me, p) : 1e6; if (d < bd) { bd = d; best = x; } });
    return best ? { who: best, d: me && posOf(ctx, best) ? bd : null } : null;
  }
  // Walking is along the ground: the site can't see slopes or stairs, so whoever walks keeps their own height, and
  // the game puts them on the ground and reports where they ended up. That is why someone flying or on a roof is
  // safe from fists. landing: where a walk of at most `max` m toward tp ends, `gap` m short of it.
  function landing(me, tp, max, gap) {
    var across = flat(me, tp), step = Math.max(0, Math.min(max, across - gap)), f = across > 0 ? step / across : 0;
    var to = [me[0] + (tp[0] - me[0]) * f, me[1] + (tp[1] - me[1]) * f, num(me[2])].map(Math.round);
    return { to: to, step: step, d: metres(to, tp) };
  }
  function walkTo(st, a, to, text, ctx) { ctx.pos[a.id] = to; emit(st, 'move', { actor: a.id, to: to }, text || null); }
  // Toward somebody behind a wall. The site can't tell the way round, so the event says where to and how far they may walk (m),
  // and the game leads them there and reports how far they got. Until then they're where they were. stop: a shooter only has to
  // get into sight, the others within reach.
  function goAround(st, a, x, m, shoots, ctx) {
    var p = posOf(ctx, x);
    if (!p || !(m > 0)) return;
    emit(st, 'move', { actor: a.id, target: x.id, to: p.slice(0, 3), around: true, m: r1(m), stop: shoots ? 'sight' : 'reach' }, a.name + ' looks for a way around to ' + x.name + '.');
  }
  // Straight away from someone.
  function backOff(st, a, from, m, text, ctx) {
    var me = posOf(ctx, a), p = posOf(ctx, from);
    if (!me || !p || !(m > 0)) return;
    var across = flat(me, p), dx = across > 0.01 ? (me[0] - p[0]) / across : 100, dy = across > 0.01 ? (me[1] - p[1]) / across : 0;
    walkTo(st, a, [me[0] + dx * m, me[1] + dy * m, num(me[2])].map(Math.round), text, ctx);
  }
  // With several heroes standing, only so many enemies go for the same one in a round.
  function crowdCap(st, a, heroes) {
    var n = each(st, function (x) { return mates(st, a, x) && up(x); }).length;
    return Math.max(2, Math.ceil(n / Math.max(1, heroes.length)) + 1);
  }
  // Who it goes for, and why: { who, why, say }. It only uses what it could see from where it stands.
  function chooseTarget(st, a, heroes, ctx) {
    var w = STYLE[a.style];
    if (!w) return { who: nearest(st, a, heroes, ctx).who, why: null, say: null };
    var m = sideMind(st), cap = crowdCap(st, a, heroes), me = posOf(ctx, a);
    var rollers = a.attacks.filter(rolled), atk = rollers.length ? best(rollers) : null;
    var pool = heroes.filter(function (h) { return (m.on[h.id] || 0) < cap; });
    if (!pool.length) pool = heroes;
    // Nothing but fists: someone up in the air isn't worth picking while anyone else is standing.
    if (me && a.attacks.length && a.attacks.every(function (k) { return k.range === 'close'; })) {
      var level = pool.filter(function (h) { var p = posOf(ctx, h); return !p || Math.abs(num(p[2]) - num(me[2])) / 100 <= CFG.reachM; });
      if (level.length) pool = level;
    }
    var most = 0; for (var k in m.done) if (heroes.some(function (h) { return h.id === k; })) most = Math.max(most, m.done[k]);
    var ward = a.style === 'bodyguard' ? each(st, function (x) { return mates(st, a, x) && up(x) && x.style === 'leader'; })[0] : null;
    var rows = pool.map(function (h) {
      var p = posOf(ctx, h), d = me && p ? metres(me, p) : 20, s = {
        near: -w.near * d / 9,
        grudge: a.grudge === h.id ? w.grudge : 0,
        hurt: w.hurt * (h.inj.staggered ? 1 : Math.min(1, h.inj.bruises * 0.3)),
        easy: atk ? w.easy * (21 - needToHit(a, atk, h)) / 20 : 0,
        mates: w.mates * Math.min(1, m.on[h.id] || 0),
        threat: most && m.done[h.id] === most ? w.threat : 0,
        ward: ward && ward.grudge === h.id ? w.ward : 0
      }, sum = a.last === h.id ? w.stick : 0;
      for (var q in s) sum += s[q];
      return { h: h, s: s, sum: sum + ctx.rand() * 0.8 };       // a little luck, so it isn't the same every time
    }).sort(function (x, y) { return y.sum - x.sum; });
    var top = rows[0], why = null, edge = 0.15;
    // The reason it gives: what sets this one apart the most from the rest, as long as it is plainly true.
    if (rows.length > 1) Object.keys(top.s).forEach(function (q) {
      var sum = 0, high = -Infinity;
      rows.forEach(function (r) { sum += r.s[q]; high = Math.max(high, r.s[q]); });
      var over = top.s[q] - sum / rows.length;
      if (top.s[q] >= high && over > edge) { edge = over; why = q; }
    });
    var words = { near: 'who is closest', grudge: 'who hit them last', hurt: 'who is hurt the worst', easy: 'who is the easiest to hit', mates: 'who the others are already on',
      threat: 'who has hurt their side the most', ward: 'who hit ' + (ward ? ward.name : 'their leader') };
    return { who: top.h, why: why, say: why ? words[why] : null };
  }
  // Where an area attack does the most good: heroes count for it, its own side against it, and bystanders against it
  // unless it doesn't care. It needs more than one hero's worth, unless an area is all it has.
  function areaSpot(st, a, atk, heroes, need, ctx) {
    var r = atk.radius_m || CFG.areaM, top = need, at = null, soft = caresOf(st, a) === 'ruthless' ? 0 : 1;
    heroes.forEach(function (h) {
      var c = posOf(ctx, h), n = 0;
      if (!c) return;
      each(st, up).forEach(function (x) {
        var p = posOf(ctx, x);
        if (p && metres(p, c) <= r && !walled(ctx, h, x)) n += x.kind === 'player' ? (heroes.indexOf(x) >= 0 ? 1 : st.source === 'street' && !against(st, a, x) ? -soft : 0) : x.kind === 'enemy' ? -1 : -soft;      // (a hero it can't find doesn't count)
      });
      if (n > top) { top = n; at = h; }
    });
    return at;
  }
  // It has had enough: Will against 10, once half its side or its leader is out of it. Machines don't scare.
  function bolts(st, a, ctx) {
    if (a.nerve !== 'breaks' || immuneTo(a, 'will')) return false;
    var l = losing(st, a);
    if (!l.half && !l.leader) return false;
    var d = ctx.d20(), b = defNow(a, 'will') - rollPenalty(a), total = d + b, ok = total >= CFG.nerveDC;
    var roll = d + ' ' + signed(b) + ' = ' + total + ' against ' + CFG.nerveDC + '.';
    if (!ok) emit(st, 'nerve', { actor: a.id, ok: false }, a.name + ' loses their nerve and runs. Will: ' + roll);
    else { emit(st, 'nerve', { actor: a.id, ok: true }, a.nerved ? null : a.name + ' holds their nerve. Will: ' + roll); a.nerved = true; }
    return !ok;
  }
  // Running off: the whole turn, straight away from the nearest hero. Far enough, or a round later, they're gone,
  // and the fight counts them as beaten.
  // Running takes at least two of their turns, however fast they are, so everybody sees them go and can still do something about it.
  function away(st, a) { a.gone = true; a.fx = []; emit(st, 'left', { actor: a.id, why: 'ran' }, a.name + ' gets away. They’re out of the fight.'); }
  function runOff(st, a, heroes, one, ctx) {
    var first = !a.fled, moves = one ? 1 : 2, stepM = CFG.npcMoveM * (hindered(a) ? 0.5 : 1);
    a.fled = true;
    release(st, a);
    if (a.prone) { a.prone = false; moves--; emit(st, 'stand', { actor: a.id }, a.name + ' gets back up.'); }
    var n = nearest(st, a, heroes, ctx);
    if (n && moves) backOff(st, a, n.who, moves * stepM, null, ctx);
    if (first) return;
    if (st.pace && st.turn && st.turn.id === a.id) st.turn.goes = true; else away(st, a);      // (once the game has shown the last of it)
  }
  // Close enough to lay hands on, by where the game last said they both are.
  function inReach(a, b, ctx) { var d = b && up(a) && up(b) && !b.heldBy && !walled(ctx, a, b) ? metres(posOf(ctx, a), posOf(ctx, b)) : null; return d !== null && d <= CFG.reachM; }
  function seize(st, a, b) {
    a.holding = b.id; a.grabbed = true; b.heldBy = a.id;
    emit(st, 'grab', { actor: a.id, target: b.id }, a.name + ' grabs ' + b.name + ' and holds them close.');
  }
  // Taking a hostage: one within a move, once a fight. A leader does it as soon as they can, the others when it is
  // going badly. It takes the whole turn, and from then on they stay where they are. grabs "first" is one who doesn't wait for
  // that, so the game's side can be tried out without waiting for luck.
  function takesHostage(st, a, canWalk, ctx) {
    if (caresOf(st, a) !== 'shield' || a.holding || a.grabbed) return false;
    var l = losing(st, a);
    if (a.style !== 'leader' && a.grabs !== 'first' && !a.inj.bruises && !a.inj.staggered && !l.half && !l.leader) return false;
    var g = nearest(st, a, each(st, function (b) { return b.kind === 'bystander' && up(b) && !b.heldBy && !walled(ctx, a, b) && worthHolding(st, a, b); }), ctx);
    if (!g || g.d === null) return false;
    var spot = landing(posOf(ctx, a), posOf(ctx, g.who), canWalk, 1);
    if (g.d > CFG.reachM && spot.d > CFG.reachM) return false;
    if (g.d > CFG.reachM) {
      walkTo(st, a, spot.to, null, ctx);
      if (st.pace && st.turn && st.turn.id === a.id) { st.turn.grabs = g.who.id; return true; }      // they have to get there first (see tick)
    }
    seize(st, a, g.who);
    return true;
  }
  // One of the villains on its side was put to sleep: it goes and shakes them awake, when it can get there this turn. Nobody
  // bothers for a grunt, and a machine doesn't think of it.
  function wakesMate(st, a, canWalk, ctx) {
    if (a.style === 'machine') return false;
    var g = nearest(st, a, each(st, function (x) { return mates(st, a, x) && !x.minion && !x.gone && !!x.under && !walled(ctx, a, x) && having(x, 'asleep').length > 0; }), ctx);
    if (!g) return false;
    if (g.d !== null && g.d > CFG.reachM) {
      var spot = landing(posOf(ctx, a), posOf(ctx, g.who), canWalk, 1);
      if (spot.d > CFG.reachM) return false;
      walkTo(st, a, spot.to, null, ctx);
    }
    wakeUp(st, g.who, { actor: a.id, why: 'shaken', text: a.name + ' shakes ' + g.who.name + ' awake.' }, ctx);
    return true;
  }
  // Somebody has it doing what they want: it goes for the nearest of its own side who isn't under control too. foe: who it's on,
  // so that one can hit back.
  function turnedTurn(st, a, one, ctx) {
    var shots = a.attacks.filter(function (x) { return x.range === 'ranged' || x.range === 'perception'; }), blows = a.attacks.filter(function (x) { return x.range === 'close'; });
    var them = each(st, function (x) { return x.kind === 'enemy' && x.id !== a.id && up(x) && !controlled(x); }), open = inTheOpen(ctx, a, them);
    var n = nearest(st, a, open.length ? open : them, ctx), rose = a.prone;
    a.foe = null;
    if (!n || !(shots.length || blows.length)) { emit(st, 'waits', { actor: a.id, by: turnedBy(a) }, a.name + ' has nobody to go for, and waits.'); return; }
    if (rose) { a.prone = false; emit(st, 'stand', { actor: a.id }, a.name + ' gets back up.'); if (one) return; }
    var step = rose || condsOf(a).stuck ? 0 : CFG.npcMoveM * (hindered(a) ? 0.5 : 1), gap = CFG.reachM - 0.5, atk = null;
    if (!open.length) { goAround(st, a, n.who, one ? step : step * 2, shots.length > 0, ctx); return; }
    if (blows.length && (n.d === null || n.d <= CFG.reachM)) atk = best(blows);
    else if (shots.length) atk = best(shots);
    else if (blows.length && step) {
      var me = posOf(ctx, a), tp = posOf(ctx, n.who), spot = landing(me, tp, step, gap);
      if (!one && spot.d <= CFG.reachM) atk = best(blows); else if (!one) spot = landing(me, tp, step * 2, gap);
      if (spot.step > 0.05) walkTo(st, a, spot.to, a.name + ' moves toward ' + n.who.name + '.', ctx);
    }
    if (!atk) return;
    a.foe = n.who.id;
    strike(st, a, atk, n.who, {}, ctx);
  }
  // Whoever swings at it without being a hero: a bystander, or one of its own side under somebody's control.
  function pestOf(st, a, ctx) {
    return each(st, function (b) { return ((b.kind === 'bystander' && b.mood === 'fight') || (b.kind === 'enemy' && !!turnedBy(b))) && up(b) && !b.heldBy && b.foe === a.id && posOf(ctx, b) && posOf(ctx, a) && metres(posOf(ctx, b), posOf(ctx, a)) <= CFG.reachM && !walled(ctx, a, b); })[0];
  }
  function npcTurn(st, a, ctx) {
    ctx.pos = ctx.pos || {};
    // Dazed or Staggered: one action this turn, the same as a hero. Getting up or closing in uses it.
    var one = !!(st.turn && st.turn.id === a.id && st.turn.one), m = sideMind(st), w = STYLE[a.style] || {}, held = !!condsOf(a).stuck;
    if (turnedBy(a)) { turnedTurn(st, a, one, ctx); return; }
    if (a.holding && !worthHolding(st, a, st.actors[a.holding])) release(st, a);
    if (st.source === 'street' && standsBy(st, a, ctx)) return;
    var all = each(st, function (x) { return x.kind === 'player' && up(x) && against(st, a, x); });
    if (!all.length) return;
    if (!held && (a.fled || bolts(st, a, ctx))) { runOff(st, a, all, one, ctx); return; }
    if (a.fled) return;                                // (it was running, and something has it stuck where it is)
    // It listens for the heroes its side has lost, and only goes for the ones they know about (see hiding).
    var lost = all.filter(function (h) { return h.hid && !h.hid.known; });
    if (lost.length) seek(st, a, lost, ctx);
    var known = function (h) { return !h.hid || h.hid.known; }, heroes = all.filter(known);
    // Getting up from prone is the enemy's move this turn.
    var stoodUp = false;
    if (a.prone) { a.prone = false; stoodUp = true; emit(st, 'stand', { actor: a.id }, a.name + ' gets back up.'); if (one) return; }
    var stepM = a.holding || stoodUp || held ? 0 : CFG.npcMoveM * (hindered(a) ? 0.5 : 1);
    if (takesHostage(st, a, one ? 0 : stepM, ctx) || wakesMate(st, a, one ? 0 : stepM, ctx)) return;

    var ranged = a.attacks.filter(function (x) { return x.range === 'ranged' || x.range === 'perception'; });
    var close = a.attacks.filter(function (x) { return x.range === 'close'; });
    var areas = a.attacks.filter(function (x) { return x.range === 'area'; });
    var shot = ranged.length ? best(ranged) : null, blow = close.length ? best(close) : null;

    // A bystander, or one of its own side under somebody's control, is swinging at it and no hero is within reach: it hits back.
    if (blow && a.style !== 'machine') {
      var hn = nearest(st, a, inTheOpen(ctx, a, heroes), ctx);
      var pest = pestOf(st, a, ctx);
      if (pest && (!hn || (hn.d !== null && hn.d > CFG.reachM))) { strike(st, a, blow, pest, {}, ctx); return; }
    }
    if (!heroes.length) {
      if (!hunt(st, a, lost, { acts: one || stoodUp ? 1 : 2, step: stepM, far: !!shot, area: areas.length ? best(areas) : null }, ctx)) return;
      heroes = all.filter(known); stepM = 0;           // its move went on listening
    }
    // A ruthless encounter: now and then it goes for a bystander instead of a hero.
    var target = null;
    if (st.policy.bystanders === 'ruthless' && ctx.rand() < CFG.ruthless) {
      var nb = nearest(st, a, each(st, function (b) { return b.kind === 'bystander' && up(b) && b.heldBy !== a.id && !walled(ctx, a, b); }), ctx);
      if (nb) target = nb.who;
    }
    // Whoever is behind a wall can't be gone for. With nobody else about, its turn goes on finding a way around to them.
    var open = inTheOpen(ctx, a, heroes);
    if (!target && !open.length) {
      var after = chooseTarget(st, a, heroes, ctx).who;
      a.last = after.id;
      m.on[after.id] = (m.on[after.id] || 0) + 1;
      goAround(st, a, after, one ? stepM : stepM * 2, !!shot || (areas.length > 0 && !(a.style && blow)), ctx);
      return;
    }
    heroes = open;
    if (!target && areas.length && a.style) {
      var spot = areaSpot(st, a, best(areas), heroes, shot || blow ? 1 : -1e9, ctx);
      if (spot) { blast(st, a, best(areas), posOf(ctx, spot), { way: { mid: spot.id } }, ctx); return; }
    }
    if (!target) {
      var pick = chooseTarget(st, a, heroes, ctx);
      target = pick.who;
      if (a.last !== target.id && a.style && heroes.length > 1) emit(st, 'target', { actor: a.id, target: target.id, why: pick.why }, a.name + ' goes for ' + target.name + (pick.say ? ', ' + pick.say : '') + '.');
      a.last = target.id;
      m.on[target.id] = (m.on[target.id] || 0) + 1;
    }

    var me = posOf(ctx, a), tp = posOf(ctx, target), dist = me && tp ? metres(me, tp) : null, gap = CFG.reachM - 0.5, atk = null;
    if (w.keep && shot) {
      // Someone is in its face: it gives ground, then fires.
      var by = nearest(st, a, heroes, ctx);
      if (by && by.d !== null && by.d < CFG.keepM && !one && stepM) backOff(st, a, by.who, stepM, a.name + ' backs away from ' + by.who.name + '.', ctx);
      atk = shot;
    } else {
      var inReach = dist !== null && dist <= CFG.reachM, spot1 = dist !== null && !inReach && stepM ? landing(me, tp, stepM, gap) : null;
      var gets = inReach || (!!spot1 && !one && spot1.d <= CFG.reachM);
      // Closing in is worth it when the blow is at least as good as the shot. A brawler likes it better anyway.
      var rather = !shot || (a.style ? blow && blow.rank + blow.bonus >= shot.rank + shot.bonus - (a.style === 'brawler' ? 2 : 0) : inReach);
      if (blow && gets && rather) {
        if (!inReach) walkTo(st, a, spot1.to, a.name + ' moves toward ' + target.name + '.', ctx);
        atk = blow;
      } else if (shot) atk = shot;
      else if (areas.length && tp && !(a.style && blow)) { blast(st, a, best(areas), tp, { way: { mid: target.id } }, ctx); return; }
      else if (blow && dist === null) atk = blow;
      else if (blow) {
        // It can't get there this turn. It takes a swing at whoever is in reach instead, or keeps coming with both moves.
        var other = nearest(st, a, heroes, ctx);
        if (other && other.d <= CFG.reachM && other.who !== target && target.kind === 'player') { target = other.who; atk = blow; }
        else {
          if (!spot1) return;
          var far = one ? spot1 : landing(me, tp, stepM * 2, gap);
          if (far.step > 0.05) walkTo(st, a, far.to, a.name + ' moves toward ' + target.name + '.', ctx);
          return;
        }
      }
    }
    if (!atk) return;
    var o = {};
    if (a.style === 'brawler' && rolled(atk)) {
      // It swings hard, and forgets to guard when it is hard put to hit at all.
      var need = needToHit(a, atk, target);
      if (need >= 12) o.trade = { type: 'allout', points: 2 }; else if (need <= 7) o.trade = { type: 'power', points: 2 };
    }
    strike(st, a, atk, target, o, ctx);
  }
  function best(list) { return list.slice().sort(function (x, y) { return (y.rank + y.bonus) - (x.rank + x.bonus); })[0]; }

  /* ---------- bystanders ---------- */
  // Our own rule (the rulebook leaves bystanders to a game master). At the end of each round everyone nobody is
  // holding rolls a die: 1 to 11 they run, 12 to 16 they freeze and roll again next round, 17 to 20 they fight.
  // Runners and fighters stick with it. They all act together, so a crowd doesn't slow the fight down.
  // They run from, or swing at, the enemy, and any hero who has gone for a bystander on purpose.
  var FISTS = { key: 'fists', name: 'their bare hands', bonus: 0, rank: 0, range: 'close', ok: true };
  // Whoever belongs to a street scene does the same by themselves, on their own turn.
  function crowd(st, ctx) { flee(st, each(st, function (b) { return !inQueue(b); }), ctx); }
  function sceneTurn(st, b, ctx) { ctx.pos = ctx.pos || {}; flee(st, [b], ctx); }
  function flee(st, who, ctx) {
    var foes = function () { return each(st, function (x) { return ((x.kind === 'enemy' && !turnedBy(x)) || x.menace) && up(x) && posOf(ctx, x); }); };
    // (somebody under control just stands there)
    var all = who.filter(function (b) { return up(b) && !b.heldBy && posOf(ctx, b) && !turnedBy(b); }), rolls = { run: [], freeze: [], fight: [] };
    if (!all.length || !foes().length) return;
    all.forEach(function (b) {
      if (b.mood === 'run' || b.mood === 'fight') return;
      var d = ctx.d20(), was = b.mood;
      b.mood = d <= CFG.runTo ? 'run' : d <= CFG.freezeTo ? 'freeze' : 'fight';
      if (b.mood !== was) rolls[b.mood].push(b);
    });
    if (rolls.run.length + rolls.freeze.length + rolls.fight.length) {
      var ids = function (l) { return l.map(function (b) { return b.id; }); }, say = [];
      [['run', 'runs for it', 'run for it'], ['freeze', 'freezes', 'freeze'], ['fight', 'fights back', 'fight back']].forEach(function (k) {
        var l = rolls[k[0]]; if (l.length) say.push(people(l) + ' ' + (l.length === 1 ? k[1] : k[2]));
      });
      var line = say.join('; ') + '.';
      emit(st, 'crowd', { run: ids(rolls.run), freeze: ids(rolls.freeze), fight: ids(rolls.fight) }, line.charAt(0).toUpperCase() + line.slice(1));
    }
    all.forEach(function (b) {
      // (they can run from somebody they can't see, but not swing at them)
      var those = foes().filter(function (x) { return b.mood !== 'fight' || !x.hid || x.hid.known; }), free = b.mood === 'fight' ? inTheOpen(ctx, b, those) : those;
      var n = nearest(st, b, free.length ? free : those, ctx);
      if (!n || !up(b)) return;
      var held = !!condsOf(b).stuck, stepM = CFG.npcMoveM * (hindered(b) ? 0.5 : 1);
      if (b.mood === 'run') {
        if (held) return;
        backOff(st, b, n.who, stepM, null, ctx);
        n = nearest(st, b, foes(), ctx);
        if (n.d >= CFG.safeM) { b.gone = true; b.cleared = true; b.fx = []; emit(st, 'cleared', { actor: b.id, target: b.id, why: 'ran' }, b.name + ' gets away.'); }
      } else if (b.mood === 'fight') {
        b.foe = n.who.id;
        if (!free.length) { if (!held) goAround(st, b, n.who, stepM, false, ctx); return; }
        if (n.d > CFG.reachM && !held) { var to = landing(posOf(ctx, b), posOf(ctx, n.who), stepM, 1); if (to.step > 0.05) walkTo(st, b, to.to, null, ctx); }
        if (metres(posOf(ctx, b), posOf(ctx, n.who)) <= CFG.reachM) strike(st, b, FISTS, n.who, {}, ctx);
      }
    });
  }
  // "Ms. Ortiz, Teller and 2 bystanders"
  function people(list) {
    var names = [], n = {};
    list.forEach(function (b) { if (!n[b.name]) names.push(b.name); n[b.name] = (n[b.name] || 0) + 1; });
    names = names.map(function (k) { return k === 'Bystander' ? (n[k] > 1 ? n[k] + ' bystanders' : 'a bystander') : k + (n[k] > 1 ? ' ×' + n[k] : ''); });
    return names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0];
  }

  /* ---------- getting a hostage back ---------- */
  // Our own rules, built on the rulebook's grab and Intimidation. Any hit that leaves the holder Dazed, Staggered or
  // out makes them let go (injure). Pulling the hostage loose is Athletics against 10 and the rank of the holder's
  // close attack; talking the holder down is Intimidation or Persuasion against their Will, one try each a fight.
  function pullDC(x) {
    var list = x.attacks.filter(function (k) { return k.range === 'close'; });
    if (!list.length) list = x.attacks;
    return 10 + list.reduce(function (n, k) { return Math.max(n, rankNow(k, x)); }, 0);
  }
  function talkDC(x) { return immuneTo(x, 'will') || deaf(x) ? null : 10 + defNow(x, 'will'); }
  function pullBonus(a) { return num(a.athletics) - weakRanks(a, 'str'); }
  function talkSkill(a, want) {
    var t = a.talk || {}, k = want === 'Intimidation' || want === 'Persuasion' ? want : num(t.Persuasion) > num(t.Intimidation) ? 'Persuasion' : 'Intimidation';
    return { skill: k, bonus: num(t[k]) - weakRanks(a, 'pre') };
  }
  function freeHostage(st, a, t, action, body, ctx) {
    var x = st.actors[String(body.target || '')];
    if (x && x.kind === 'bystander') x = st.actors[x.heldBy];
    if (!x && !body.target) x = (nearest(st, a, each(st, function (e) { return e.kind === 'enemy' && up(e) && e.holding; }), ctx) || {}).who;
    if (!x || x.kind !== 'enemy' || !up(x) || !x.holding) return fail('They aren’t holding anyone.', 400);
    if (action === 'pull-free') {
      var d = metres(posOf(ctx, a), posOf(ctx, x)), h = metres(posOf(ctx, a), posOf(ctx, st.actors[x.holding]));
      if (d !== null && h !== null) d = Math.min(d, h);
      if (d !== null && d > CFG.reachM + 0.01) return fail(x.name + ' is ' + r1(d) + ' m away. Get within ' + CFG.reachM + ' m to pull them free.', 400);
      if (walled(ctx, a, x) && walled(ctx, a, st.actors[x.holding])) return wallFail([x], a, ctx);
      useStandard(t, a, ctx);
      giveAway(st, a, 'That gives ' + a.name + ' away.', ctx);
      // (laying hands on one of the men is going for him; talking to him isn't)
      if (st.source === 'street') pickFight(st, a, x, {}, ctx);
      return ownCheck(st, a, 'pull', { subject: x.id }, ctx.d20(), pullBonus(a) - rollPenalty(a), pullDC(x), 'Athletics', ctx);
    }
    if (talkDC(x) === null) return fail(immuneTo(x, 'will') ? 'Machines don’t listen.' : x.name + ' can’t hear you.', 400);
    if (a.talked) return fail('You’ve already tried to talk someone down this fight.');
    var s = talkSkill(a, body.skill);
    a.talked = true;
    useStandard(t, a, ctx);
    giveAway(st, a, 'That gives ' + a.name + ' away.', ctx);
    return ownCheck(st, a, 'talk', { subject: x.id, skill: s.skill }, ctx.d20(), s.bonus - rollPenalty(a), talkDC(x), s.skill, ctx);
  }
  function finishFree(st, a, p) {
    var x = st.actors[p.subject], r = p.roll, ok = r.total >= r.dc, held = x && x.holding && st.actors[x.holding];
    if (!held) return { freed: null, roll: r };
    emit(st, p.kind === 'pull' ? 'pull_free' : 'talk_down', { actor: a.id, target: x.id, ok: ok },
      a.name + (p.kind === 'pull' ? ' tries to pull ' + held.name + ' free' : ' tries to talk ' + x.name + ' down') + '. ' + (p.kind === 'pull' ? 'Athletics' : p.skill) + ': ' +
      r.d20 + ' ' + signed(r.bonus) + ' = ' + r.total + ' against ' + r.dc + '. ' + (ok ? 'It works.' : x.name + ' holds on.'));
    if (ok) release(st, x);
    return { freed: ok ? held.id : null, roll: r };
  }

  /* ---------- what players do ---------- */
  function fail(msg, status) { return { error: msg, status: status || 409 }; }

  // One player action. Returns { result } or { error, status }; the fight runs forward afterwards.
  function act(st, who, action, body, ctx) {
    st.now = ctx.now;
    body = body || {};
    if (st.status === 'waiting') return fail('The fight is about to start.');
    if (st.status !== 'running') return fail('This fight is over.');
    var a = st.actors[who];
    if (!a || a.gone) return fail('You’re not in this fight.', 403);
    if (body.rerolls === true) st.offers = true;          // the game can show a Hero Point offer (see offers)

    // Rolling Toughness answers a prompt, whoever's turn it is.
    if (action === 'toughness' || action === 'reroll' || action === 'accept') {
      var p = st.prompts[body.prompt] || openPrompts(st).filter(function (x) { return x.target === who; })[0];
      if (!p || !p.open || p.target !== who) return fail('Nothing to roll right now.');
      if (action === 'toughness') {
        if (p.roll) return fail('You already rolled.');
        rollPrompt(st, p, ctx);
        if (p.roll.degrees <= num(p.least) || !canSpend(st, a)) closePrompt(st, p, ctx);      // (a better roll wouldn't change it)
      } else if (action === 'reroll') {
        if (!p.roll) return fail('Roll first.');
        if (p.rerolled) return fail('You already rerolled this one.');
        var noPay = payReroll(st, a, p, body.use);
        if (noPay) return noPay;
        p.rerolled = true;
        if (p.type === 'effort') {
          p.spent = true;
          emit(st, 'hero_point', { actor: a.id, what: 'effort' }, a.name + ' spends a Hero Point: the Extra Effort costs them nothing.');
          closePrompt(st, p, ctx); tick(st, ctx); return { result: ownResult(a, p) };
        }
        if (p.type === 'stunned') {
          p.spent = true;
          emit(st, 'hero_point', { actor: a.id, what: 'stunned' }, a.name + ' spends a Hero Point and won’t lose the turn.');
          closePrompt(st, p, ctx); tick(st, ctx); return { result: ownResult(a, p) };
        }
        if (p.type !== 'toughness') { rerollOwn(st, a, p, body, ctx); closePrompt(st, p, ctx); tick(st, ctx); return { result: ownResult(a, p) }; }
        var d = ctx.d20(), shown = d <= 10 ? d + 10 : d, b = promptBonus(a, p), total = shown + b;
        emit(st, 'reroll', { target: a.id, use: p.use }, a.name + paidWith(p) + d + (d <= 10 ? ' counts as ' + shown : '') + ' ' + signed(b) + ' = ' + total + '.');
        if (total > p.roll.total) p.roll = { d20: shown, bonus: b, total: total, dc: p.dc, degrees: Math.max(degreesOf(total, p.dc, shown === 20), num(p.least)), rerolled: true };
        closePrompt(st, p, ctx);
      } else {
        if (!p.roll) rollPrompt(st, p, ctx);
        closePrompt(st, p, ctx);
      }
      tick(st, ctx);
      return { result: p.type !== 'toughness' ? ownResult(a, p) : { prompt: p.id, roll: p.roll, outcome: outcomeOf(a, p), canReroll: canReroll(st, a, p), use: p.use || null } };
    }

    // A Hero Point shakes off being Dazed, being Stunned or a level of fatigue on the spot, wherever it came from: no action, and
    // not only on your turn.
    if (action === 'hero-recover') {
      if (a.down || a.pending) return fail('You can’t act right now.');
      if (a.hero < 1) return fail('You have no Hero Points left.');
      var hj = a.inj, ht = st.turn, mine = !!(ht && ht.id === who && ht.begun);
      var dazedNow = !!hj.dazedNext || (mine && !!ht.dazed), daze = having(a, 'dazed'), stun = stunning(a), worn = having(a, 'exhausted')[0] || having(a, 'fatigued')[0];
      var wh = ['dazed', 'stunned', 'fatigue'].indexOf(body.what) >= 0 ? body.what : stun.length ? 'stunned' : dazedNow || daze.length ? 'dazed' : 'fatigue';
      if (wh === 'dazed' && !dazedNow && !daze.length) return fail('You aren’t Dazed.', 400);
      if (wh === 'stunned' && !stun.length) return fail('You aren’t Stunned.', 400);
      if (wh === 'fatigue' && !(hj.fatigue >= 1) && !worn) return fail('You aren’t tired.', 400);
      spendHero(a);
      var shook = shakeOne(st, a, wh, ctx);
      cover(st, a, ctx);
      emit(st, 'hero_point', Object.assign({ actor: a.id, what: wh }, mine ? ringNow(a, ht) : { walk_m: null, fly_m: null }), a.name + ' spends a Hero Point and shakes off ' + shook + '.');
      tick(st, ctx);
      return { result: { recovered: wh, heroPoints: a.hero } };
    }

    // A Hero Point has something you left behind on hand after all, for the rest of the fight: no action.
    if (action === 'on-hand') {
      if (a.down || a.pending) return fail('You can’t act right now.');
      var si = (a.stowed || []).filter(function (s) { return s.key === body.item || s.item === body.item; })[0];
      if (!si) return fail('That isn’t something you left behind.', 400);
      if (a.hero < 1) return fail('You have no Hero Points left.');
      spendHero(a);
      a.stowed = a.stowed.filter(function (s) { return s !== si; });
      (si.attacks || []).forEach(function (k) { var x = Object.assign({}, k); x.on = !x.act; x.lost = 0; a.attacks.push(x); });
      // Armor and shields don't stack: of everything brought out, only the best addition to each defense counts.
      a.handDefs = a.handDefs || {};
      Object.keys(si.defs || {}).forEach(function (k) {
        var was = num(a.handDefs[k]), now = Math.max(was, num(si.defs[k]));
        a.defs[k] = num(a.defs[k]) + now - was; a.handDefs[k] = now;
      });
      if (si.armor) { var wasA = num(a.handDefs.armor), nowA = Math.max(wasA, num(si.armor)); a.armor = num(a.armor) + nowA - wasA; a.handDefs.armor = nowA; }
      if (si.tools) a.tools = true;
      (a.onHand = a.onHand || []).push(si.name);
      emit(st, 'hero_point', { actor: a.id, what: 'on_hand', item: si.name, walk_m: null, fly_m: null }, a.name + ' spends a Hero Point and has their ' + si.name + ' on hand after all.');
      tick(st, ctx);
      return { result: { on_hand: si.name, heroPoints: a.hero } };
    }

    if (openPrompts(st).length) return fail(openPrompts(st)[0].type === 'toughness' ? 'Waiting for a Toughness roll.' : 'Waiting for a roll.');
    // A turn ends by itself once nothing is left in it (walk, then attack). A request that says which round
    // it was meant for is refused if that turn is already over, so a late end-turn can't eat the next one.
    if (body.round !== undefined && body.round !== null && Number(body.round) !== st.round) return fail('That turn is already over. It’s round ' + st.round + ' now.');
    var t = st.turn;
    if (!t || t.id !== who || !t.begun) return fail('It isn’t your turn.');
    if (!up(a)) return fail('You can’t act right now.');
    trackMove(st, a, ctx);

    if (action === 'end-turn') { t.done = true; tick(st, ctx); return { result: { ended: true } }; }
    if (action === 'activate' || action === 'deactivate' || action === 'stand') {
      var r0 = action === 'activate' ? activate(st, a, t, body, ctx) : action === 'deactivate' ? deactivate(st, a, body, ctx) : stand(st, a, t, body, ctx);
      if (r0.error) return r0;
      tick(st, ctx);
      if (st.turn !== t) r0.turn_over = true;
      return { result: r0 };
    }
    if (action === 'attack' && !t.standard && t.takedown && body.attack === t.takedown.key) {
      var go = takeOpening(st, a, t, body, ctx);
      if (go.error) return go;
      tick(st, ctx);
      if (st.turn !== t) go.turn_over = true;
      return { result: go };
    }
    // Extra Effort buys another roll against something that has them, at once and without an action. It can't make it worse.
    if (action === 'recover' && body.what === 'resist' && body.effort) {
      var gx = gripOn(a, body.effect);
      if (!gx) return fail('There’s nothing on you to shake off.', 400);
      if (a.effortRound === st.round) return fail('You’ve already used Extra Effort this turn.');
      spendEffort(st, a);
      var tried = tryOff(st, a, gx, true, ctx);
      tick(st, ctx);
      if (st.turn !== t) tried.turn_over = true;
      return { result: tried };
    }
    if (!t.standard) {
      if (t.one && t.moved && !t.acted) return fail('Moving used your one action this turn. Go back to where you started to act instead.');
      return fail(t.one ? 'You’ve used your one action this turn.' : 'You’ve used your standard action this turn.');
    }

    var res;
    if (action === 'attack' || action === 'area') {
      var atk = a.attacks.filter(function (x) { return x.key === body.attack; })[0];
      if (!atk) return fail('Pick one of your attacks.', 400);
      if (!atk.ok) return fail(atk.why || 'The battler can’t resolve that attack yet.', 400);
      if (atk.act && !atk.on) return fail('Switch ' + atk.name + ' on first. That takes ' + (atk.act === 2 ? 'your standard action.' : 'a move action.'));
      if (fadedOut(atk)) return fail(atk.name + ' has faded out. It comes back after an hour’s rest.');
      if (body.effort && a.effortRound === st.round) return fail('You’ve already used Extra Effort this turn.');
      var asked = tradeOf(a, body.trade);
      if (asked.label && !rolled(atk)) return fail(TRADES[body.trade.type] + ' trades against the attack roll, and ' + atk.name + ' has none.', 400);
      if (atk.range === 'area' || action === 'area') {
        if (atk.range !== 'area') return fail('That isn’t an area attack.', 400);
        var centre = atk.origin === 'self' ? posOf(ctx, a) : centreOf(st, a, body, ctx);
        if (!centre) return fail('Aim it at someone, or wait for the game to send positions.', 400);
        // way: how walls count. Around the hero, around whoever it's aimed at, or, for a spot, whoever the game says is behind one.
        var aimed = atk.origin === 'self' ? null : st.actors[body.center] || null;
        var way = atk.origin === 'self' ? { mid: a.id } : aimed ? { mid: aimed.id } : { behind: (Array.isArray(body.behind) ? body.behind : []).slice(0, 60).map(String) };
        if (aimed && cutOff(ctx, a, aimed, atk)) return wallFail([aimed], a, ctx);
        var crowd_ = meantFor(st, a, atk, centre, ctx, way), among = byPair(st), men = newFoes(st, a, atk, centre, ctx, way);
        if (!body.confirm) {
          var look = caughtIn(st, centre, atk.radius_m || CFG.areaM, ctx, way);
          if (atk.origin === 'self') look.inside = look.inside.filter(function (row) { return row.id !== a.id; });
          look.inside.forEach(function (row) { if (spares(st, a, atk, row.id) && men.indexOf(st.actors[row.id]) < 0) row.spared = true; });
          return { result: Object.assign({ preview: true, radius_m: atk.radius_m || CFG.areaM, caught: look.inside, outside: look.outside, walled: look.walled }, crowd_.length ? { needs: 'deliberate' } : {}) };
        }
        var slowA = wholeTurn(t, atk);
        if (slowA) return slowA;
        if (crowd_.length && body.deliberate !== true) return askSure(among ? 'Nobody you’re fighting is in that blast. Set it off anyway?' : 'Only bystanders are in that blast. Set it off anyway?', crowd_);
        var soft = crowd_.concat(st.source === 'street' ? caughtIn(st, centre, atk.radius_m || CFG.areaM, ctx, way).inside.map(function (row) { return st.actors[row.id]; }).filter(function (x) { return up(x) && against(st, a, x); }) : []).filter(function (x) { return x.kind === 'bystander'; });
        if (st.source === 'street') { crowd_.concat(men).forEach(function (x) { pickFight(st, a, x, {}, ctx); }); if (soft.length) goneFor(st, a); }
        else if (among) turnOn(st, a, crowd_); else if (crowd_.length) goneFor(st, a);
        useTurn(t, a, atk, ctx);
        if (body.effort) spendEffort(st, a);
        res = tryPower(st, a, atk, { do: 'area', needs: flawsOf(atk), at: centre, way: way, effort: !!body.effort, deliberate: soft.length > 0 }, ctx);
      } else {
        // One target, or several: Multiattack sprays over them (−1 per target to each roll), Split shares the rank.
        var ids = (Array.isArray(body.targets) && body.targets.length ? body.targets : [body.target]).map(String)
          .filter(function (v, i, all) { return v && v !== 'undefined' && all.indexOf(v) === i; });
        if (!ids.length) return fail('Pick someone who’s still standing.', 400);
        var mode = ids.length < 2 ? 'one' : atk.split_max && (body.mode === 'split' || !atk.spray) ? 'split' : atk.spray ? 'spray' : null;
        if (!mode) return fail(atk.name + ' hits one target at a time.', 400);
        var most = mode === 'split' ? atk.split_max : mode === 'spray' ? CFG.sprayMax : 1;
        if (ids.length > most) return fail(atk.name + ' can take ' + most + ' targets at most.', 400);
        var targets = [], reach = atk.range_m || CFG.reachM;
        for (var i = 0; i < ids.length; i++) {
          var target = st.actors[ids[i]];
          if (!target || !up(target)) return fail('Pick someone who’s still standing.', 400);
          if (target.id === a.id) return fail('Pick someone else.', 400);
          if (target.kind === 'player' && !byPair(st)) return fail('That’s a teammate.', 400);
          if (atk.range === 'close') {
            var d = metres(posOf(ctx, a), posOf(ctx, target));
            if (d !== null && d > reach + 0.01) return fail(target.name + ' is ' + r1(d) + ' m away. Get within ' + reach + ' m for ' + atk.name + '.', 400);
          }
          targets.push(target);
        }
        var shut = targets.filter(function (x) { return cutOff(ctx, a, x, atk); });
        if (shut.length) return wallFail(shut, a, ctx);
        var prey = targets.filter(function (x) { return x.kind === 'bystander'; });
        // In a street scene that's asked once for each: from then on they're against each other.
        var calm_ = st.source === 'street' ? targets.filter(function (x) { return x.kind !== 'enemy' && !against(st, a, x); }) : [];
        if (calm_.length && body.deliberate !== true) return askSure('You’re not fighting ' + people(calm_) + '. Attack them anyway?', calm_);
        if (prey.length && st.source !== 'street' && body.deliberate !== true) {
          var who_ = people(prey);
          return askSure(who_.charAt(0).toUpperCase() + who_.slice(1) + (prey.length === 1 ? ' isn’t' : ' aren’t') + ' part of this fight. Attack them anyway?', prey);
        }
        // Between players: somebody they aren't against, a friend most likely.
        var pals = st.source === 'pvp' ? targets.filter(function (x) { return !atOdds(st, a.id, x.id); }) : [];
        if (pals.length && body.deliberate !== true) return askSure('You’re not fighting ' + people(pals) + '. Attack them anyway?', pals);
        // Against minions a hero may take the attack as a routine check: no roll, the die counts as 10.
        if (body.routine) {
          if (!rolled(atk)) return fail(atk.name + ' has no attack roll to take as routine.', 400);
          if (targets.some(function (x) { return !x.minion && !helpless(x); })) return fail('Only minions, and people who can’t defend themselves, can be attacked without rolling.', 400);
        }
        var shares = null;
        if (mode === 'split') {
          var whole = Math.max(0, rankNow(atk, a) + tradeOf(a, body.trade, atk).rank);
          shares = splitShares(whole, targets.length, body.split);
          if (!shares) return fail('Split shares rank ' + whole + ' between ' + targets.length + ' targets, at least 1 each, adding up to no more than ' + whole + '.', 400);
        }
        var slowK = wholeTurn(t, atk);
        if (slowK) return slowK;
        useTurn(t, a, atk, ctx);
        if (body.effort) spendEffort(st, a);
        if (prey.length) goneFor(st, a);
        turnOn(st, a, pals);
        if (st.source === 'street') targets.forEach(function (x) { pickFight(st, a, x, {}, ctx); });
        // Only the trade and Extra Effort come from the player; everything else about the roll is the site's.
        var plan = { atk: atk.key, mode: mode, targets: targets.map(function (x) { return x.id; }), shares: shares, trade: body.trade, effort: !!body.effort, routine: !!body.routine, deliberate: prey.length > 0, dice: body.routine ? targets.map(function () { return 10; }) : [] };
        res = tryPower(st, a, atk, { do: 'attack', needs: flawsOf(atk), plan: plan }, ctx);
      }
    } else if (action === 'heal') {
      // A Healing power on someone hurt (or on yourself, with no target): the standard action and a check against 10.
      var hs = a.heals || [], h = hs.filter(function (x) { return x.key === body.power; })[0] || (hs.length === 1 && !body.power ? hs[0] : null);
      if (!h) return fail(hs.length ? 'Pick one of your healing powers.' : 'You have no Healing power.', 400);
      if (!h.ok) return fail(h.why || 'The battler can’t resolve that power yet.', 400);
      if (h.act && !h.on) return fail('Switch ' + h.name + ' on first. That takes ' + (h.act === 2 ? 'your standard action.' : 'a move action.'));
      if (fadedOut(h)) return fail(h.name + ' has faded out. It comes back after an hour’s rest.');
      var sub = st.actors[String(body.target === undefined || body.target === null || body.target === '' ? a.id : body.target)];
      if (!sub || sub.gone || sub.pending) return fail('Pick someone in the fight.', 400);
      if (sub.kind === 'enemy') return fail('That’s an enemy.', 400);
      if (sub.inj && sub.inj.dead) return fail(sub.name + ' is beyond healing.', 400);
      if (!healable(sub) && !lasting(sub)) return fail((sub.id === a.id ? 'You have' : sub.name + ' has') + ' nothing to heal.', 400);
      if (body.effort && a.effortRound === st.round) return fail('You’ve already used Extra Effort this turn.');
      var waitR = (h.waitUntil || 0) - st.round;
      if (waitR > 0 && !body.effort) return fail(h.name + ' didn’t take last time. Try again in ' + waitR + (waitR === 1 ? ' round' : ' rounds') + ', or now with Extra Effort.');
      if (h.range === 'close' && sub.id !== a.id) {
        var hd = metres(posOf(ctx, a), posOf(ctx, sub));
        if (hd !== null && hd > CFG.reachM + 0.01) return fail(sub.name + ' is ' + r1(hd) + ' m away. Get within ' + CFG.reachM + ' m to touch them.', 400);
      }
      if (walled(ctx, a, sub)) return wallFail([sub], a, ctx);
      var slowH = wholeTurn(t, h);
      if (slowH) return slowH;
      useTurn(t, a, h, ctx);
      if (body.effort) spendEffort(st, a);
      res = tryPower(st, a, h, { do: 'heal', needs: flawsOf(h), subject: sub.id }, ctx);
    } else if (action === 'treat') {
      // First aid (the Treatment skill, trained only): {"do":"stabilize"} for the dying, {"do":"revive"} to bring
      // round someone knocked out or Dazed. Without "do" it's whichever they need. Not on yourself.
      if (a.treat === null || a.treat === undefined) return fail('First aid takes training in Treatment.', 400);
      var pt = st.actors[String(body.target || '')];
      if (!pt || pt.gone || pt.pending || pt.kind === 'bystander') return fail('Pick someone in the fight.', 400);
      if (pt.id === a.id) return fail('You can’t give yourself first aid in a fight.', 400);
      if (pt.kind === 'enemy') return fail('That’s an enemy.', 400);
      var pj = pt.inj, todo = body.do === 'stabilize' || body.do === 'revive' ? body.do : pj.dying ? 'stabilize' : 'revive';
      if (pj.dead) return fail(pt.name + ' is beyond help.', 400);
      if (todo === 'stabilize' && !pj.dying) return fail(pt.name + ' isn’t dying.', 400);
      if (todo === 'revive' && pj.dying) return fail(pt.name + ' is dying. Make them stable first.', 400);
      var aid = todo === 'revive' && !pj.out && !pj.dazedNext ? aidable(pt) : null;
      if (todo === 'revive' && !pj.out && !pj.dazedNext && !aid) return fail(pt.name + ' doesn’t need bringing round.', 400);
      var td = metres(posOf(ctx, a), posOf(ctx, pt));
      if (td !== null && td > CFG.reachM + 0.01) return fail(pt.name + ' is ' + r1(td) + ' m away. Get within ' + CFG.reachM + ' m to help them.', 400);
      if (walled(ctx, a, pt)) return wallFail([pt], a, ctx);
      useStandard(t, a, ctx);
      res = ownCheck(st, a, 'treat', { subject: pt.id, what: todo, aid: aid ? aid.id : undefined }, ctx.d20(), treatNow(a) - (a.tools ? 0 : CFG.noToolsPenalty) - rollPenalty(a), aid && aid.until ? 10 + aid.rank : 15, 'Treatment', ctx);
    } else if (action === 'aid') {
      // Help somebody with their fight: {"target":"<who>","against":"<the enemy>","what":"attack" or "defense"} (see helpWith).
      var hand = helpWith(st, a, body, ctx);
      if (hand.error) return hand;
      useStandard(t, a, ctx);
      giveAway(st, a, 'That gives ' + a.name + ' away.', ctx);
      res = lendHand(st, a, hand, ctx);
    } else if (action === 'lead') {
      // Leadership: a Hero Point and the standard action, and somebody on your side stops being Stunned, Dazed or tired.
      // {"target":"<who>","what":"stunned", "dazed" or "fatigue"}; without "what" the worst of them.
      if (!a.lead) return fail('That takes the Leadership advantage.', 400);
      var mate = st.actors[String(body.target || '')], ails = leadable(st, a, mate), ail = body.what ? ails.filter(function (k) { return k === body.what; })[0] : ails[0];
      if (!mate || mate.id === a.id || mate.kind !== 'player' || !up(mate) || against(st, a, mate)) return fail('Pick somebody on your side who’s still up.', 400);
      if (!ail) return fail(mate.name + ' isn’t dazed, stunned or tired.', 400);
      if (a.hero < 1) return fail('You have no Hero Points left.');
      useStandard(t, a, ctx);
      spendHero(a);
      var gone_ = shakeOne(st, mate, ail, ctx);
      cover(st, mate, ctx);
      emit(st, 'lead', { actor: a.id, target: mate.id, what: ail }, a.name + ' spends a Hero Point and gets ' + mate.name + ' going again. ' + mate.name + ' shakes off ' + gone_ + '.');
      res = { helped: mate.id, what: ail, heroPoints: a.hero };
    } else if (action === 'wake') {
      // Shaking somebody out of their sleep or a trance: the standard action, in reach, and no roll.
      var nap = st.actors[String(body.target || '')], ne = nap && nap.kind !== 'enemy' && nap.id !== a.id && present(nap) ? shakable(nap) : null;
      if (!ne) return fail('Nobody there needs shaking awake.', 400);
      var nd = metres(posOf(ctx, a), posOf(ctx, nap));
      if (nd !== null && nd > CFG.reachM + 0.01) return fail(nap.name + ' is ' + r1(nd) + ' m away. Get within ' + CFG.reachM + ' m to shake them awake.', 400);
      if (walled(ctx, a, nap)) return wallFail([nap], a, ctx);
      useStandard(t, a, ctx);
      endFx(st, nap, ne, { actor: a.id, why: 'shaken', text: a.name + ' shakes ' + nap.name + (nap.under ? ' awake.' : ' out of it.') }, ctx);
      res = { woke: nap.id };
    } else if (action === 'clear') {
      var me = posOf(ctx, a);
      if (!me) return fail('Waiting for the game to send positions.', 400);
      var near = each(st, function (b) { var p = posOf(ctx, b); return b.kind === 'bystander' && up(b) && !b.heldBy && !against(st, a, b) && !condsOf(b).stuck && p && metres(p, me) <= CFG.clearM && !walled(ctx, a, b); })
        .sort(function (x, y) { return metres(posOf(ctx, x), me) - metres(posOf(ctx, y), me); }).slice(0, CFG.clearMax);
      if (!near.length) return fail('No one free within ' + CFG.clearM + ' m to get clear.', 400);
      useStandard(t, a, ctx);
      near.forEach(function (b) { b.gone = true; b.cleared = true; b.fx = []; emit(st, 'cleared', { actor: a.id, target: b.id }, a.name + ' gets ' + b.name + ' clear of the fight.'); });
      res = { cleared: near.map(function (b) { return b.id; }) };
    } else if (action === 'pull-free' || action === 'talk-down') {
      res = freeHostage(st, a, t, action, body, ctx);
      if (res.error) return res;
    } else if (action === 'recover') {
      // Catching your breath, once a fight: the worst level of damage or of fatigue goes ({"what":"fatigue"}
      // picks fatigue), and Dodge and Parry are 2 better until your next turn.
      // {"what":"resist"} makes it another roll against something that has them, instead ("effect" says which).
      if (a.recovered) return fail('You’ve already caught your breath this fight.');
      var j = a.inj, grip = gripOn(a, body.effect);
      if (body.what === 'resist' || (!body.what && grip && !j.staggered && !j.bruises && !j.fatigue)) {
        if (!grip) return fail('There’s nothing on you to shake off.', 400);
        useStandard(t, a, ctx);
        a.recovered = true; a.breather = 2;
        emit(st, 'recover', { actor: a.id, what: 'resist' }, a.name + ' catches their breath and fights ' + grip.name + '.');
        res = Object.assign({ what: 'resist', defense_bonus: 2 }, tryOff(st, a, grip, true, ctx));
        tick(st, ctx);
        if (st.turn !== t) res.turn_over = true;
        return { result: res };
      }
      var want = body.what === 'fatigue' || body.what === 'damage' ? body.what : j.staggered || j.bruises || !j.fatigue ? 'damage' : 'fatigue';
      var what = want === 'fatigue' ? (j.fatigue >= 2 ? 'the worst of their exhaustion' : j.fatigue === 1 ? 'their fatigue' : null) : j.staggered ? 'Staggered' : j.bruises ? 'a bruise' : null;
      if (!what) return fail(want === 'fatigue' ? 'You aren’t tired.' : 'You have nothing to recover from.', 400);
      useStandard(t, a, ctx);
      a.recovered = true; a.breather = 2;
      if (want === 'fatigue') j.fatigue--; else if (j.staggered) easeStagger(j); else easeBruise(j);
      emit(st, 'recover', { actor: a.id, what: want }, a.name + ' catches their breath and shakes off ' + what + '.');
      res = { recovered: what, what: want, defense_bonus: 2 };
    } else if (action === 'double-move') {
      // The rulebook lets you take a second move in place of your standard action: twice your speed this turn.
      if (t.one) return fail('You only get one action this turn.');
      if (t.stuck) return fail(t.stuck.name + ' holds you where you are.');
      t.standard = false; t.acted = true;
      // If the first move went on switching a power on, this is the only walk left: from where they did it.
      if (t.pinned) { t.startPos = t.pinned; t.moveFrom = t.pinned; t.pinned = null; } else t.double = true;
      emit(st, 'double_move', Object.assign({ actor: a.id }, ringNow(a, t)), a.name + ' gives up their action to keep moving.');
      res = { double: true };
    } else {
      return fail('Unknown action.', 400);
    }
    tick(st, ctx);
    // turn_over: nothing was left to do, so the turn ended with this action.
    if (res && typeof res === 'object' && st.turn !== t) res.turn_over = true;
    return { result: res };
  }
  // The effect they mean (by its id), or else the worst one that another roll could end.
  function gripOn(a, id) { return id ? fxOf(a, id) : (a.fx || []).slice().sort(function (x, y) { return y.deg - x.deg; })[0] || null; }
  // What first aid can bring them out of: being Dazed or Stunned, or (against 10 + its rank) the third step of anything.
  function aidable(x) { return (x.fx || []).filter(function (e) { return !e.sense && (e.until || stepOf(e).indexOf('dazed') >= 0 || stepOf(e).indexOf('stunned') >= 0); }).sort(function (y, z) { return z.deg - y.deg; })[0] || null; }
  // What a good shake brings them out of.
  function shakable(x) { return having(x, 'asleep').concat(having(x, 'entranced'))[0] || null; }
  // The third step of something, which only a minute, first aid or a Healing power ends.
  function lasting(x) { return (x.fx || []).filter(function (e) { return !!e.until; }).sort(function (y, z) { return (z.id === x.under) - (y.id === x.under); })[0] || null; }
  // What would get somebody out of it: a good shake ("wake"), and what first aid and a Healing power have to reach (null: no use).
  // me: whoever would do it. Nobody helps up the one they're fighting.
  function waysBack(st, x, me) {
    var s = shakable(x), f = x.kind === 'player' ? aidable(x) : null, h = lasting(x);
    if (x.kind === 'enemy' || (x.kind === 'player' && st.source === 'pvp') || (st.source === 'street' && against(st, me, x)) || !(s || f || h)) return undefined;
    return { wake: !!s, treat_dc: f ? (f.until ? 10 + f.rank : 15) : null, heal_dc: h ? 10 + h.rank : null };
  }
  // Acting after a settled move spends that move for good (no split moves), unless the hero has Move-by
  // Action. Acting first keeps the whole move, and it counts from where they acted.
  function useStandard(t, a, ctx) {
    t.standard = false; t.acted = true; a.took = true;
    if (t.one) t.oneWas = 'standard';
    if (t.one || (t.moved && !t.moveBy)) { t.move = false; return; }
    t.moveFrom = posOf(ctx, a) || t.moveFrom;
    t.moved = false;
  }
  // Increased Action on something that already takes the standard action: it takes the whole turn, move included.
  function wholeTurn(t, x) {
    if (!x.slow) return null;
    var takes = x.name + ' takes your whole turn (Increased Action)';
    if (t.one) return fail(takes + ', and you only have one action.');
    if (t.moved && t.move && !t.settled) return fail(takes + '. Go back to where you started to use it.');
    if (!t.move || t.moved) return fail(takes + ', and you’ve used your move.');
    return null;
  }
  function useTurn(t, a, x, ctx) {
    useStandard(t, a, ctx);
    if (x.slow) { t.move = false; t.pinned = posOf(ctx, a) || t.startPos; t.pinWord = 'on ' + x.name; }
  }
  // Activation: switching a power on takes a move action (the −1 flaw) or the standard action (−2).
  // A Concentration power that dropped comes back on with the standard action.
  // Spend what something costs this turn: a move action, the standard action, or nothing (a free action).
  // what: how the refusal words it. Returns a refusal, or null once it's paid.
  function pay(t, a, cost, key, what, ctx) {
    if (cost === 'move' && t.one) {
      if (!t.standard) return fail(t.moved && !t.acted ? 'Moving used your one action this turn.' : 'You’ve used your one action this turn.');
      t.standard = false; t.move = false; t.acted = true; t.oneWas = 'move';
    } else if (cost === 'move') {
      if (!t.move) return fail('You’ve used your move this turn.');
      if (t.moved) return fail('You’ve already moved this turn, and ' + what + ' takes your move.');
      t.move = false; t.pinned = posOf(ctx, a) || t.startPos; t.pinWord = /^switching/.test(what) ? 'switching a power on' : what;
      if (t.stuck) t.stuck.move = false;
    } else if (cost === 'standard') {
      if (!t.standard) return fail(t.one ? 'You’ve used your one action this turn.' : 'You’ve used your standard action this turn.');
      useStandard(t, a, ctx); t.stdOn = key;
    }
    return null;
  }
  function activate(st, a, t, body, ctx) {
    var key = String(body.power || body.attack || '');
    var x = a.attacks.concat(a.heals || []).filter(function (k) { return k.key === key; })[0] || (a.parts || []).concat(movesOf(a)).filter(function (p) { return p.key === key; })[0];
    if (!x) return fail('Pick one of your powers.', 400);
    if (x.on) return fail(x.name + ' is already on.');
    if (x.mode) return activateMove(st, a, t, x, ctx);
    if (fadedOut(x)) return fail(x.name + ' has faded out. It comes back after an hour’s rest.');
    var lasting = key.charAt(0) === 'd', hides = !!x.steps;
    if (!hides && !x.act && !(lasting && x.conc)) return fail(x.name + (lasting && x.failed ? ' tries again by itself at the start of your turn.' : ' doesn’t need switching on.'), 400);
    if (hides && t.tried && t.tried[x.key]) return fail('You’ve already tried ' + x.name + ' this turn.');
    var cost = hides ? moveCost(x) : x.act === 1 ? 'move' : 'standard';
    var no = pay(t, a, cost, x.key, 'switching ' + x.name + ' on', ctx);
    if (no) return no;
    if (hides) { t.tried = t.tried || {}; t.tried[x.key] = true; }
    if (lasting) return tryPower(st, a, x, { do: 'on', needs: flawsOf(x), cost: cost }, ctx);
    x.on = true;
    emit(st, 'power_on', { actor: a.id, power: x.key }, a.name + ' switches ' + x.name + ' on.');
    return { activated: x.key, on: true, cost: cost };
  }
  // What switching a movement power on costs, or one that hides them: its Activation, the standard action for a Concentration
  // one, otherwise nothing (the rulebook makes it a free action).
  function moveCost(m) { return m.act === 1 ? 'move' : m.act === 2 || m.conc ? 'standard' : 'free'; }
  // Switching a movement power on. Its check and its Unreliable roll happen here. Flight and the other lasting
  // ones stay on until they're switched off or can't be kept up. A leap or a teleport with a flaw is switched on
  // for this turn only: that is its "use" (see readied).
  function activateMove(st, a, t, x, ctx) {
    if (x.ok === false) return fail(x.why || 'The battler can’t resolve that power yet.', 400);
    if (x.fades && (x.lost || 0) >= x.r) return fail(x.name + ' has faded out. It comes back after an hour’s rest.');
    if (x.instant && t.stuck) return fail(t.stuck.name + ' holds you where you are.');
    t.tried = t.tried || {};
    if (t.tried[x.key]) return fail('You’ve already tried ' + x.name + ' this turn.');
    var cost = moveCost(x), no = pay(t, a, cost, x.key, 'switching ' + x.name + ' on', ctx);
    if (no) return no;
    t.tried[x.key] = true;
    // move: where they stand, for a teleport that would spend their move if it doesn't work (see stopped).
    var tele = x.mode === 'teleport' && cost === 'free' && (t.one || (t.move && !t.moved));
    return tryPower(st, a, x, { do: x.instant ? 'ready' : 'on', needs: flawsOf(x), cost: cost, move: tele ? { at: posOf(ctx, a) || t.startPos } : null }, ctx);
  }
  // A leap or a teleport with a flaw, there to use until the turn ends. Tiring, Fades and Distracting are paid now.
  function readied(st, a, x) {
    x.on = true;
    emit(st, 'power_on', reachNow(st, a, x, { actor: a.id, power: x.key, mode: x.mode }), a.name + ' readies ' + x.name + '.');
    if (x.fades) {
      x.lost = (x.lost || 0) + 1; a.inj.fades['m:' + x.name] = x.lost;
      emit(st, 'fades', { actor: a.id, power: x.key }, x.name + (x.r - x.lost ? ' fades to rank ' + (x.r - x.lost) + ' after this.' : ' is spent after this, until ' + a.name + ' rests.'));
    }
    if (x.distracting) { a.vuln = true; emit(st, 'vulnerable', { actor: a.id }, a.name + ' is wide open until their next turn (Distracting).'); }
    if (x.tiring) tire(st, a, x.name);
  }
  // Switching off a lasting movement power, or one that hides them, is free. Someone who stops flying in the air falls.
  function deactivate(st, a, body, ctx) {
    var key = String(body.power || ''), x = movesOf(a).concat(hiders(a)).filter(function (m) { return m.key === key; })[0];
    if (!x) return fail('Pick a movement power, or one that hides you.', 400);
    if (x.instant) return fail(x.name + ' doesn’t stay on.', 400);
    if (!x.on) return fail(x.name + ' is already off.');
    if (x.permanent) return fail(x.name + ' is Permanent. It can’t be switched off.');
    var was = aloft(a);
    x.on = false;
    emit(st, 'power_off', x.mode ? { actor: a.id, power: x.key, mode: x.mode } : { actor: a.id, power: x.key }, a.name + ' switches ' + x.name + ' off.');
    if (was) grounded(st, a, 'choice');
    cover(st, a, ctx);
    return x.mode ? { deactivated: x.key, on: false, flying: flying(a) } : { deactivated: x.key, on: false };
  }
  // Getting up from prone takes the move action. With Acrobatics, {"quick":true} tries it as a free action
  // (a roll against 20); a miss leaves them prone, and they can still get up the slow way.
  function stand(st, a, t, body, ctx) {
    if (!a.prone) return fail('You’re already on your feet.', 400);
    // Instant Up: a free action, no roll.
    if (a.instantUp) {
      onFeet(a, t);
      emit(st, 'stand', Object.assign({ actor: a.id, quick: true, ok: true }, ringNow(a, t)), a.name + ' is back on their feet at once (Instant Up).');
      return { stood: true, cost: 'free' };
    }
    if (body.quick) {
      if (a.acro === null || a.acro === undefined) return fail('Getting up in one motion takes training in Acrobatics.', 400);
      t.tried = t.tried || {};
      if (t.tried.stand) return fail('You’ve already tried that this turn.');
      t.tried.stand = true;
      return ownCheck(st, a, 'stand', {}, ctx.d20(), acroNow(a) - rollPenalty(a), 20, 'Acrobatics', ctx);
    }
    var no = pay(t, a, 'move', null, 'getting up', ctx);
    if (no) return no;
    onFeet(a, t);
    emit(st, 'stand', { actor: a.id }, a.name + ' gets back up.');
    return { stood: true, cost: 'move' };
  }
  // How hard a fall hits: its Damage rank, or 0 when it does nothing to them. Damage rank 4 plus twice the distance rank
  // fallen, 16 at most; 6 ft or less does nothing. Someone trained in Acrobatics rolls against 5 and takes 1 off per degree.
  // able: they can do something about it. o.acro is that roll, when there was one.
  // The owner's rule on top of the book's: a long fall always hurts somebody it's too much for, whatever they roll. Somebody as tough
  // as the fall hits hard only has their roll. An Acrobatics roll that worked makes it one step better. acro: {d20, bonus, dc}.
  function leastOfFall(a, m, acro) {
    if (defNow(a, 'tough') >= Math.min(16, 4 + 2 * fallRank(m))) return 0;
    var l = CFG.leastFall.filter(function (x) { return m >= x[0]; })[0];
    return l ? l[1] - (acro && acro.d20 + acro.bonus >= acro.dc ? 1 : 0) : 0;
  }
  function leastSays(least, deg) { return num(least) > num(deg) ? ' Nobody walks away from a fall like that: it’s ' + ['', 'a bruise', 'Dazed', 'Staggered', 'out cold'][least] + ' at least.' : ''; }
  function impactOf(st, a, m, able, ctx, o) {
    var soft = (a.proof || {}).fall ? ' m, and no fall can hurt them (Immunity).' : able && waysOf(a).fall ? ' m and lands safely (Safe fall).' : '';
    if (soft) { emit(st, 'fall', { target: a.id, m: m, rank: 0 }, a.name + ' drops ' + m + soft); return 0; }
    var rank = Math.max(0, Math.min(16, 4 + 2 * fallRank(m)));
    if (rank > 0 && able && a.acro !== null && a.acro !== undefined) {
      var ab = acroNow(a) - rollPenalty(a), d = ctx.d20(), total = d + ab, off = total >= 5 ? 1 + Math.floor((total - 5) / 5) : 0;
      var acro = { d20: d, bonus: ab, dc: 5 };
      rank = Math.max(leastOfFall(a, m, acro) ? 1 : 0, rank - off);
      if (o) o.acro = acro;
      emit(st, 'tumble', { target: a.id, off: off }, a.name + ' rolls Acrobatics to break the fall: ' + d + ' ' + signed(ab) + ' = ' + total + ' against 5. ' + (off ? 'It takes ' + off + ' off.' : 'No help.'));
    }
    emit(st, 'fall', { target: a.id, m: m, rank: rank }, a.name + (rank ? ' falls ' + m + ' m: Damage rank ' + rank + '.' : ' drops ' + m + ' m and lands on their feet.'));
    return rank;
  }
  // A fall. The game says how far (only it knows where the ground is), whoever's turn it is. They end up prone unless it did
  // no damage.
  function fall(st, id, m, ctx) {
    st.now = ctx.now;
    if (st.status !== 'running') return fail('This fight isn’t running.');
    var a = st.actors[id];
    if (!a || a.gone) return fail('They’re not in this fight.', 404);
    m = r1(Math.max(0, num(m)));
    if (flying(a) && up(a)) return { fell: false, flying: true };
    if (a.inj.dead || spent(a)) return { fell: false };
    var at = posOf(ctx, a);
    if (at && at[3]) ctx.pos[a.id] = at.slice(0, 3);     // whoever fell isn't on a wall any more
    delete a.onWall;
    var how = {}, rank = impactOf(st, a, m, up(a) && !condsOf(a).lost, ctx, how);      // (Stunned: they can't do anything about it)
    if (!rank) return { fell: true, m: m, rank: 0, prone: !!a.prone };
    if (!a.down) a.prone = true;
    // A fall that hurts on their own turn settles the move: going back to where the turn began no longer
    // takes it back. With one action this turn, that move was the action.
    var t = st.turn;
    if (t && t.id === a.id && t.begun) { t.settled = true; t.moved = true; if (t.one && !t.acted) t.standard = false; }
    var p = resist(st, a, rank, ctx, { from: null, fromName: 'The fall', attack: 'the fall', def: 'tough', least: leastOfFall(a, m, how.acro) });
    return { fell: true, m: m, rank: rank, prone: !!a.prone, prompt: p ? p.id : null };
  }
  // Split: the rank shared between targets as the player asked, or as evenly as it goes.
  function splitShares(whole, n, given) {
    if (whole < n) return null;
    if (Array.isArray(given) && given.length === n) {
      var s = given.map(function (v) { return Math.floor(num(v)); }), total = 0;
      for (var i = 0; i < s.length; i++) { if (s[i] < 1) return null; total += s[i]; }
      return total <= whole ? s : null;
    }
    var out = [];
    for (var j = 0; j < n; j++) out.push(Math.floor(whole / n) + (j < whole % n ? 1 : 0));
    return out;
  }
  // A check gave only part of a Split attack: the shares shrink to fit, in proportion. When there aren't enough ranks to go
  // round, the last ones named are left out.
  function fitShares(st, a, x, plan) {
    var whole = Math.max(0, rankNow(x, a, plan.cap) + tradeOf(a, plan.trade, x, plan.cap).rank), sum = function (l) { return l.reduce(function (n, v) { return n + v; }, 0); };
    var was = plan.shares, total = sum(was);
    if (total <= whole) return;
    if (whole < was.length) {
      plan.targets = plan.targets.slice(0, Math.max(1, whole)); plan.shares = plan.targets.map(function () { return Math.min(1, whole); });
      emit(st, 'split', { actor: a.id, attack: x.key, rank: whole }, 'That’s only enough for ' + plan.targets.map(function (id) { return st.actors[id].name; }).join(' and ') + '.');
      return;
    }
    var now = was.map(function (s) { return Math.max(1, Math.floor(s * whole / total)); }), off = whole - sum(now);
    for (; off; off -= Math.sign(off)) {
      // A rank left over goes to whoever is furthest below their share, and one too many comes off the biggest.
      var i = now.reduce(function (b, s, n) { return (off > 0 ? was[n] * whole / total - s > was[b] * whole / total - now[b] : s > now[b]) ? n : b; }, 0);
      now[i] += Math.sign(off);
    }
    plan.shares = now;
  }
  function spendEffort(st, a) {
    a.effortRound = st.round;
    a.effortDue = (a.effortDue || 0) + 1;
    emit(st, 'effort', { actor: a.id }, a.name + ' pushes past their limits (Extra Effort). It catches up with them at the start of their next turn.');
  }
  // The start of the turn after: a level of fatigue, unless a Hero Point went on shaking it off.
  function settleEffort(st, a) {
    var n = a.effortDue || 0; a.effortDue = 0;
    for (; n > 0; n--) {
      a.inj.fatigue++;
      emit(st, 'effort_cost', { actor: a.id, fatigue: Math.min(3, a.inj.fatigue) }, 'The Extra Effort catches up with ' + a.name + '. ' + ['', 'Fatigued.', 'Exhausted.', 'They drop.'][Math.min(3, a.inj.fatigue)]);
      if (a.inj.fatigue >= 3 && !a.down) knockOut(st, a);
    }
  }
  // Where a blast lands: on someone, or a spot given in metres east and north of you. A third number is
  // how far up (or, below zero, down) that spot is from where you stand: without it the blast is centred
  // at your own height, which misses the street from a rooftop.
  function centreOf(st, a, body, ctx) {
    if (body.center && st.actors[body.center]) return posOf(ctx, st.actors[body.center]);
    var me = posOf(ctx, a);
    if (me && Array.isArray(body.at) && body.at.length >= 2) return [me[0] + num(body.at[1]) * 100, me[1] + num(body.at[0]) * 100, num(me[2]) + num(body.at[2]) * 100];
    return null;
  }
  // After a failed roll the player may spend a Hero Point (or Luck) once, while the prompt is still open.
  function canReroll(st, a, p) { return !!(p.open && p.roll && !p.rerolled && a && canSpend(st, a, p.type)); }
  function outcomeOf(a, p) {
    if (p.open) return null;
    var deg = p.roll.degrees;
    if (!deg) return 'none';
    var j = a.inj;
    if (j.dead) return 'dead';
    if (j.dying) return 'dying';
    if (a.down) return 'incapacitated';
    return ['none', 'bruised', 'dazed', 'staggered', 'incapacitated'][Math.min(4, deg)];
  }

  /* ---------- the outside world ---------- */
  // Somebody comes in after the fight was made: before the first turn they roll with everybody else, later see slipIn.
  // against: the id of the one they went for, which is how somebody comes into a fight between players.
  function join(st, actor, ctx, against) {
    st.now = ctx.now;
    var had = st.actors[actor.id], x = against && st.actors[against] || null;
    if (had && !had.gone) { stay(st, had.id, ctx); return had; }
    if (st.source === 'pvp') countSides(st);
    if (had && had.left) {
      // Back again: same injuries as when they walked out.
      had.gone = false; had.left = false; had.leaving = false;
      // Their Hero Points are kept on the character, so what they hold now is what they came back with.
      had.hero = actor.hero; had.heroNext = actor.heroNext;
      had.luck = actor.luck; had.luckUsed = actor.luckUsed; had.luckBack = actor.luckBack;
      actor = had;
    }
    st.actors[actor.id] = actor;
    if (ctx.walls && !ctx.wallsNow) actor.fresh = ctx.now; else delete actor.fresh;
    if (x && st.source === 'pvp') goFor(st, actor, x);
    arrive(st, actor, x, ctx);
    if (x && st.source === 'street') pickFight(st, actor, x, { quiet: true }, ctx);
    return actor;
  }
  function arrive(st, a, foe, ctx) {
    if (st.status === 'waiting') { a.pending = true; emit(st, 'joining', foe ? { actor: a.id, against: foe.id } : { actor: a.id }, a.name + ' arrives.'); } else slipIn(st, a, foe, ctx);
  }
  function leave(st, id, ctx) {
    st.now = ctx.now;
    var a = st.actors[id];
    if (!a || a.gone) return false;
    if (a.pending) { a.gone = true; a.pending = false; return true; }
    a.leaving = true;
    emit(st, 'leaving', { actor: id }, a.name + ' is leaving; they’re gone at the end of the round.');
    return true;
  }
  // They turned round before the round was over, so they never left.
  function stay(st, id, ctx) {
    st.now = ctx.now;
    var a = st.actors[id];
    if (!a || a.gone || !a.leaving) return false;
    a.leaving = false;
    emit(st, 'staying', { actor: id }, a.name + ' stays in the fight.');
    return true;
  }
  function addNpc(st, actor, ctx) {
    st.now = ctx.now;
    if (st.actors[actor.id]) return st.actors[actor.id];
    st.actors[actor.id] = actor;
    if (inQueue(actor)) arrive(st, actor, null, ctx);
    // One more of the men: whoever has the others against them has this one too.
    if (st.source === 'street' && actor.kind === 'enemy') each(st, function (p) { return p.kind === 'player' && each(st, function (m) { return m.id !== actor.id && mates(st, actor, m) && against(st, p, m); }).length > 0; }).forEach(function (p) {
      goFor(st, p, actor); emit(st, 'against', { actor: actor.id, target: p.id, why: 'friend' }, actor.name + ' goes for ' + p.name + '.');
    });
    return actor;
  }
  function stop(st, result, by, ctx) { st.now = ctx.now; finish(st, result, ctx, by); }

  function flyLimit(a, t) {
    var best = 0;
    movesOf(a).forEach(function (m) { if (m.mode === 'fly') best = Math.max(best, moveLimit(a, t, m)); });
    return best;
  }
  function waysView(a, m, n) {
    var left = m.ok === false ? 0 : n;
    return m.ways.map(function (w) { var v = Math.min(w[1], Math.max(0, left)); left -= w[1]; return { key: w[0], name: w[2], rank: w[1], rank_now: v, in_fight: !!w[3] }; });
  }
  // The ways this hero can move, for the game to draw and to hold them to. The first is always walking, with
  // Speed already counted in. move_m is how far it takes them this turn (0 once the move is spent on
  // something else); if_on_m is what a power that's off would give. measure says how to measure it:
  // "flat" along the ground (what they climb comes off it, see climbCost), or "line" in a straight line, height included.
  function movesView(st, me, t) {
    var mine = t.id === me.id && !!t.begun, tt = mine ? t : {}, pinned = mine && !!t.pinned;
    var out = [{ key: 'walk', mode: 'walk', name: 'Walk', power: null, rank: groundRank(me), rank_now: groundRank(me), on: true, ready: true, why: null,
      move_m: pinned ? 0 : walkLimit(me, tt), if_on_m: null, measure: 'flat', activate: null, sustained: false }];
    movesOf(me).forEach(function (m) {
      var cost = moveCost(m), now = ranksLeft(m, m.on || st.calm ? m.cap : undefined), faded = !!m.fades && now <= 0;
      var why = m.ok === false ? m.why || null : faded ? 'Faded out. It comes back after an hour’s rest.'
        : !m.on && !st.calm ? 'Switch it on first' + (cost === 'free' ? '.' : ': ' + (cost === 'move' ? 'a move action.' : 'your standard action.'))
        : m.works === false ? 'Unreliable: it isn’t working this round.' : null;
      var full = m.ok === false || faded ? 0 : moveM(m, now, slowOf(me, tt)) * (tt.double ? 2 : 1);
      out.push({
        key: m.key, id: m.id || null, mode: m.mode, name: m.name, power: m.power, rank: m.r, rank_now: m.ok === false ? 0 : now, on: !!m.on, ready: !why, why: why,
        move_m: why || pinned || !m.on ? 0 : full, if_on_m: m.on || m.ok === false ? null : full, measure: m.mode === 'ground' ? 'flat' : 'line',
        // ways: what a Movement power gives, [{key, name, rank, rank_now, in_fight}]. in_fight: a fight plays that one.
        ways: m.ways ? waysView(me, m, now) : undefined,
        activate: m.ok === false || m.on ? null : cost, sustained: !m.instant, continuous: !!m.continuous, permanent: !!m.permanent,
        concentration: !!m.conc, drops: mine && up(me) && concDrops(m, t), check: m.check || null, unreliable: !!m.unreliable, tiring: !!m.tiring,
        fades: !!m.fades, distracting: !!m.distracting, unused: m.unused || []
      });
    });
    return out;
  }

  // Every condition on somebody, once each, for the game to draw. A dulled sense says which one and how far: "sight 3" is blind.
  function condKeys(x) {
    var out = [];
    (x.fx || []).forEach(function (e) { (e.sense ? [e.sense + ' ' + e.deg] : stepOf(e)).forEach(function (k) { if (out.indexOf(k) < 0) out.push(k); }); });
    return out;
  }
  function roundsLeft(st, e) { return e.until ? Math.max(0, e.until - st.round) : null; }
  // What has them out of the fight without being hurt: "asleep", "incapacitated", "paralyzed", "unaware" or "controlled".
  function outOf(x) { var e = x.under ? fxOf(x, x.under) : null; return e ? stepOf(e)[0] : null; }
  function effectView(k, a) {
    var h = k.fx; if (!h) return null;
    return { resist: DEF_NAME[h.first], later: h.later === 'break' ? null : DEF_NAME[h.later], sense: h.sense || null, builds: h.more || null, dc: 10 + rankNow(k, a),
      steps: h.steps.map(function (s, i) { return { name: h.says[i], conditions: s.slice() }; }) };
  }
  // The conditions on the hero who's looking: what each is, who did it, and what it takes to be rid of it.
  function fxView(st, a) {
    return (a.fx || []).map(function (e) {
      var w = wayOut(a, e.later);
      return { id: e.id, attack: e.key, name: e.name, by: e.by, by_name: e.byName, step: e.deg, steps: e.steps.length, says: saysOf(e), conditions: stepOf(e).slice(), sense: e.sense || null,
        worsens: e.more === 'progressive' && !e.until, rounds_left: roundsLeft(st, e), roll: e.until ? null : { name: w.name, bonus: w.bonus, dc: 10 + e.rank } };
    });
  }
  // What a Hero Point would shake off them right now ("hero-recover").
  function canShake(st, a, t) {
    if (a.down) return [];
    return [stunning(a).length ? 'stunned' : 0, a.inj.dazedNext || (t.id === a.id && t.begun && t.dazed) || having(a, 'dazed').length ? 'dazed' : 0, a.inj.fatigue >= 1 || having(a, 'fatigued').concat(having(a, 'exhausted')).length ? 'fatigue' : 0].filter(Boolean);
  }
  // What a roll against one of these attacks leaves them with if it stands: null when that's nothing.
  function atStake(st, a, p) {
    var e = p.again ? fxOf(a, p.fxid) : null, h = p.again ? e : p.hold;
    if (!h) return null;
    var n = p.again ? Math.min(h.steps.length, h.deg + (h.more === 'progressive' && !p.extra ? 1 : 0)) : wouldBe(a, h, stepFor(a, h, p.roll));
    return n && !letGo(st, a, h.by, h.steps[n - 1]) ? { step: n, name: h.says[n - 1], conditions: h.steps[n - 1].slice(), sense: h.sense || null } : null;
  }

  // What the player's window shows. Distances in metres; xy is [east, north] from the viewer.
  function view(st, who, ctx) {
    var me = st.actors[who], mp = me ? posOf(ctx, me) : null, t = st.turn || {};
    function rel(x) {
      var p = posOf(ctx, x); if (!mp || !p) return null;
      return [r1((p[1] - mp[1]) / 100), r1((p[0] - mp[0]) / 100)];
    }
    // against: whether you're against each other. Attacking somebody you aren't against has to be meant, unless it's an enemy.
    function against_(x) { return me && x.id !== who ? against(st, me, x) : undefined; }
    var order = st.order.map(function (id) {
      var a = st.actors[id];
      return { id: id, name: a.name, kind: a.kind, minion: a.minion, init: a.initRoll, down: !!a.down, gone: !!a.gone, you: id === who, against: against_(a) };
    });
    // A Takedown that waits for its next target goes on with the first attack's trade and Extra Effort.
    var td = t.id === who && !t.standard && t.takedown || {};
    var near = each(st, function (x) { return inQueue(x) && x.id !== who && present(x) && !x.pending; }).map(function (x) {
      var d = mp && posOf(ctx, x) ? r1(metres(mp, posOf(ctx, x))) : null, toHit = {}, off = me ? offGuardNow(me, x, t, ctx) : null, wall = !!me && walled(ctx, me, x);
      if (me && up(x)) me.attacks.forEach(function (k) { if (k.ok && rolled(k) && !(wall && !k.indirect)) toHit[k.key] = needToHit(me, k, x, td.key === k.key ? { off: off === 'yes', wall: wall, trade: td.trade, effort: td.effort } : { off: off === 'yes', wall: wall }); });
      return { id: x.id, name: x.name, kind: x.kind, minion: x.minion, dist_m: d, xy: rel(x), down: !!x.down, flying: flying(x), prone: !!x.prone, holding: x.holding, toHit: toHit,
        // opponent, in a fight between players: whether the two of them are against each other. Attacking one who isn't has to be meant.
        opponent: me && st.source === 'pvp' ? atOdds(st, who, x.id) : undefined, against: against_(x),
        // blocked: the game says there's a wall between you. toHit only has the attacks that get around it (indirect).
        blocked: wall || undefined,
        // off_guard: an attack from you now catches them unaware ("yes", already counted in toHit), or may ("maybe": they get
        // one chance to hear you coming, and toHit is for when they do). hidden: a hero you can hardly see, "outline" or "hazy",
        // with that counted in toHit. found: the enemies know where that hero is.
        off_guard: off || undefined, hidden: looksTo(me, x) || undefined, found: x.hid ? x.hid.known : undefined,
        // conditions: what's on them (condKeys). helpless: they can't defend themselves, so an attack may skip its roll. turned:
        // an enemy doing what a hero wants, by the hero's id. out: beaten without being hurt, and for how many more rounds.
        conditions: condKeys(x), helpless: up(x) && helpless(x), turned: x.kind === 'enemy' && turnedBy(x) || undefined,
        out: outOf(x) ? { why: outOf(x), rounds_left: roundsLeft(st, fxOf(x, x.under)) } : undefined,
        // Another hero you could help out of it (see waysBack). Bystanders have it in radar.
        aid: waysBack(st, x, me),
        // sized: what Assessment told this hero about them. {hits, defends} "better", "worse" or "same" next to the hero, hit and defense
        // the numbers when they got those; false: they couldn't tell. lead: what this hero's Leadership could take off them now.
        sized: me && me.sized ? me.sized[x.id] : undefined, lead: me && me.lead && x.kind === 'player' ? leadable(st, me, x) : undefined,
        // helped: help they have, {against, what, bonus} (the "aid" action).
        helped: x.aided ? { against: x.aided.foe, what: x.aided.what, bonus: x.aided.n } : undefined,
        // Holding a hostage: what pulling them loose and talking the holder down have to beat (null: a machine).
        hostage: x.holding && up(x) ? { name: st.actors[x.holding].name, pull_dc: pullDC(x), talk_dc: talkDC(x) } : null, running: !!x.fled,
        // A hero's injuries, so a healer can see who needs what.
        injury: x.kind === 'player' ? { bruises: x.inj.bruises, dazed: !!x.inj.dazedNext, staggered: !!x.inj.staggered, out: !!x.inj.out, dying: !!x.inj.dying, dead: !!x.inj.dead, fatigue: x.inj.fatigue } : undefined };
    }).sort(function (x, y) { return (x.dist_m === null ? 1e6 : x.dist_m) - (y.dist_m === null ? 1e6 : y.dist_m); });
    var bys = each(st, function (b) { return b.kind === 'bystander'; });
    var radar = each(st, function (x) { return present(x) && !x.pending; }).map(function (x) {
      return { id: x.id, kind: x.kind, name: x.kind === 'bystander' ? x.name : undefined, against: against_(x), xy: rel(x), blocked: !!me && walled(ctx, me, x) || undefined, down: !!x.down, flying: flying(x), prone: !!x.prone, held: !!x.heldBy, conditions: condKeys(x), turned: x.kind === 'enemy' && turnedBy(x) || undefined, aid: x.kind === 'bystander' ? waysBack(st, x, me) : undefined, mood: x.kind === 'bystander' ? x.mood || null : undefined, running: !!x.fled, hidden: (x.id === who ? lookOf(x) : looksTo(me, x)) || undefined, you: x.id === who };
    }).filter(function (x) { return x.xy; });
    var prompt = openPrompts(st).filter(function (p) { return p.target === who; })[0] || null;
    var again = prompt && prompt.kind === 'power' ? flawAgain(prompt.flaw, powerOf(me, prompt.power), prompt.roll, prompt.job.cap) : null;
    var out = {
      id: st.id, name: st.name, source: st.source, zone: st.zone, status: st.status, round: st.round, seq: st.seq,
      policy: st.policy,
      turn: t.id ? { id: t.id, name: st.actors[t.id] ? st.actors[t.id].name : '', you: t.id === who && !!t.begun, standard: !!t.standard, move: !!t.move, one: !!t.one, lost: !!t.lost, stuck: t.stuck ? t.stuck.name : null, moved: !!t.moved, move_locked: !!t.settled, moveBy: !!t.moveBy, double: !!t.double, takedown: t.id === who && t.takedown ? t.takedown.key : null, walk_m: t.begun && st.actors[t.id] ? (t.pinned ? 0 : walkLimit(st.actors[t.id], t)) : null, fly_m: t.begun && st.actors[t.id] && flying(st.actors[t.id]) ? (t.pinned ? 0 : flyLimit(st.actors[t.id], t)) : null, climb_m: t.begun && st.actors[t.id] ? climbNow(st.actors[t.id], t) : null, ends_in_s: t.begun ? Math.max(0, Math.round((t.deadline - ctx.now) / 1000)) : null, limit_s: t.begun ? CFG.turnMs / 1000 : null } : null,
      waiting: openPrompts(st).length ? openPrompts(st)[0].type : null,
      waitingOn: openPrompts(st).map(function (p) { return p.target; })
        .filter(function (id, i, all) { return st.actors[id] && all.indexOf(id) === i; })
        .map(function (id) { return { id: id, name: st.actors[id].name, you: id === who }; }),
      order: order, near: near, radar: radar,
      // out: the ones who aren't hurt, only asleep or stuck in place by an attack that wasn't meant for them.
      bystanders: { standing: bys.filter(up).length, hurt: bys.filter(function (b) { return b.down && (!b.under || b.onPurpose); }).length, out: bys.filter(function (b) { return b.down && b.under && !b.onPurpose; }).length, clear: bys.filter(function (b) { return b.cleared; }).length, held: bys.filter(function (b) { return b.heldBy && up(b); }).length },
      // type: "toughness" is a hit to resist. The others are a roll of the hero's own that came up short while
      // they hold a Hero Point ("attack", "dying", or "check" with kind heal, treat, stand, poison, resist, pull, talk or power):
      // already rolled, so only "reroll" or "accept" answer it. "stunned" is no roll: they're about to lose their turn, and
      // "reroll" spends the point to be rid of what does that. kind resist: against an attack that leaves a condition, or (again)
      // to shake one off; defense says what they roll and stakes what they're left with if it stands. rolls: an attack's roll against each target. kind power: one
      // of their powers needs this roll before it works. power is its key and flaw says why, "unreliable" or "check"; it can
      // come before their turn begins. sure: a check whose reroll can't fail, because it never counts as less than 11. For a
      // power that is one certain to come out better: rank is how many ranks the power has, rank_now what this roll gives
      // (0: it doesn't work) and rank_least what a reroll would leave them with at worst.
      prompt: prompt ? (prompt.type === 'toughness'
        ? { id: prompt.id, type: prompt.type, defense: DEF_NAME[prompt.def || 'tough'], from: prompt.fromName, attack: prompt.attack, rank: prompt.rank, dc: prompt.dc, bonus: promptBonus(me, prompt), dodged: prompt.dodged, roll: prompt.roll, canReroll: canReroll(st, me, prompt), use: !canReroll(st, me, prompt) ? null : !heroOnly(prompt.type) && luckReady(st, me) ? 'luck' : 'hero', heroPoints: me.hero, luck: luckLeft(me), ends_in_s: Math.max(0, Math.round((prompt.deadline - ctx.now) / 1000)) }
        : { id: prompt.id, type: prompt.type, kind: prompt.kind || null, power: prompt.power || null, flaw: prompt.flaw || null, sure: again ? again.least > again.now : prompt.type === 'check' && 11 + prompt.roll.bonus >= prompt.roll.dc, defense: prompt.type === 'dying' ? 'Fortitude' : prompt.defense || null, from: prompt.fromName || null, attack: prompt.attack,
          again: prompt.kind === 'resist' ? !!prompt.again : undefined, stakes: prompt.kind === 'resist' ? atStake(st, me, prompt) : prompt.type === 'stunned' ? { step: null, name: prompt.effect, conditions: ['stunned'], sense: null } : undefined,
          rank: again ? ranksLeft(powerOf(me, prompt.power)) : null, rank_now: again ? again.now : null, rank_least: again ? again.least : null, dc: prompt.roll.dc, bonus: prompt.roll.bonus, dodged: false, roll: prompt.roll, rolls: prompt.rolls || null, canReroll: canReroll(st, me, prompt), use: !canReroll(st, me, prompt) ? null : !heroOnly(prompt.type) && luckReady(st, me) ? 'luck' : 'hero', heroPoints: me.hero, luck: luckLeft(me), ends_in_s: Math.max(0, Math.round((prompt.deadline - ctx.now) / 1000)) }) : null,
      end: st.end ? { result: st.end.result, tally: st.end.tally, winner: st.end.winner, winners: st.end.winners, people: st.end.people } : null
    };
    if (me) {
      var j = me.inj;
      out.you = {
        id: me.id, name: me.name, kind: me.kind, down: !!me.down, pending: !!me.pending, leaving: !!me.leaving,
        injury: { bruises: j.bruises, dazed: !!j.dazedNext || !!(t.id === me.id && t.begun && t.dazed), staggered: !!j.staggered, out: !!j.out, dying: !!j.dying, fails: j.fails, dead: !!j.dead, fatigue: j.fatigue },
        defs: { dodge: defenceOf(me, true), parry: defenceOf(me, false), fort: defNow(me, 'fort'), will: defNow(me, 'will'), tough: toughBonus(me) },
        // weakened: abilities a poison has lowered, already counted in defs, rank_now and toHit.
        weakened: Object.keys(me.weak || {}).map(function (k) { return { ability: ABILITY[k], points: me.weak[k], ranks: weakRanks(me, k) }; }),
        impervious: impNow(me), vulnerable: vulnerable(me),
        // conditions: what attacks like Affliction, Dazzle and Snare have left on them, already counted in everything here. says is
        // the step they're on in words. roll: what they roll at the end of each of their turns to be rid of it. rounds_left: a third
        // step has no roll, and wears off by itself. shake_off: what a Hero Point is good for this moment ("hero-recover").
        conditions: fxView(st, me), helpless: helpless(me), shake_off: canShake(st, me, t),
        // flying: a Flight power is on and working. prone: on the ground after a fall; "stand" gets them up.
        flying: flying(me), prone: !!me.prone, acrobatics: me.acro !== null && me.acro !== undefined,
        // climb: the ranks of Wall-crawling they can use this moment, 0 to 2. turn.climb_m is how far up a wall the whole walk
        // takes them. on_wall: the game last said they're on one.
        climb: climbRank(me), on_wall: !!me.onWall,
        moves: movesView(st, me, t),
        // hiding: what a power that hides them does for them right now, null when none is on (see hidingView).
        hiding: hidingView(st, me, t, ctx),
        // luck: rerolls left of how many, whether one can be used this round, and when they come back (null: none used).
        luck: me.luck ? { left: luckLeft(me), max: me.luck, ready: luckReady(st, me), back_at: me.luckUsed ? me.luckBack || null : null } : null,
        // Advantages a fight plays by itself, for the game to show. instant_up: "stand" is free and needs no roll.
        evasion: CFG.evasion[num(me.evasion)] || 0, takedown: me.takedown || 0, diehard: !!me.diehard, instant_up: !!me.instantUp,
        // assess, lead and helper: Assessment, Leadership, and the 5 Teamwork adds to a roll that helps somebody.
        assess: me.assess !== null && me.assess !== undefined, lead: !!me.lead, helper: num(me.helper), helped: me.aided ? { against: me.aided.foe, what: me.aided.what, bonus: me.aided.n } : null,
        heroPoints: me.hero, recovered: !!me.recovered, effortUsed: me.effortRound === st.round, effort_due: !!me.effortDue,
        // defense_bonus: the +2 to Dodge and Parry from catching your breath, already in defs, until your next turn.
        // rest_rounds: knocked out and resting, how many rounds until they come round by themselves (null otherwise).
        defense_bonus: me.breather || 0, regeneration: me.regen || 0,
        rest_rounds: me.under && fxOf(me, me.under) ? roundsLeft(st, fxOf(me, me.under)) : j.out && !j.dying && !j.dead && j.fatigue < 3 && me.restFrom !== null && me.restFrom !== undefined ? Math.max(0, CFG.restRounds - (st.round - me.restFrom)) : null,
        // heals: Healing powers, used with the "heal" action. wait_rounds: a check that failed, and how long
        // before it can be tried again without Extra Effort. treatment: first aid with the "treat" action, if trained.
        heals: (me.heals || []).map(function (h) {
          var hw = !h.ok ? h.why || null : h.act && !h.on && !st.calm ? 'Switch it on first: ' + (h.act === 2 ? 'your standard action.' : 'a move action.') : fadedOut(h) ? 'Faded out. It comes back after an hour’s rest.' : null;
          return {
            key: h.key, id: h.id || null, name: h.name, rank: h.rank, rank_now: rankNow(h), range: h.range, range_m: h.range === 'close' ? CFG.reachM : null,
            bonus: h.range === 'ranged' ? num(h.bonus) : null, dc: 10, wait_rounds: Math.max(0, (h.waitUntil || 0) - st.round),
            activate: h.act ? (h.act === 2 ? 'standard' : 'move') : null, on: h.act ? !!h.on : true,
            check: h.check || null, unreliable: !!h.unreliable, tiring: !!h.tiring, fades: !!h.fades, distracting: !!h.distracting,
            full_turn: !!h.slow, unused: h.unused || [], ok: h.ok, ready: !hw, why: hw
          };
        }),
        // rescue: "pull-free" (Athletics, in reach) and "talk-down" (their better of Intimidation and Persuasion, once a fight).
        rescue: { athletics: pullBonus(me) - rollPenalty(me), talk: talkSkill(me).skill, talk_bonus: talkSkill(me).bonus - rollPenalty(me), talked: !!me.talked },
        treatment: me.treat === null || me.treat === undefined ? null : { bonus: treatNow(me) - (me.tools ? 0 : CFG.noToolsPenalty), tools: !!me.tools, dc: 15 },
        // stowed: gear left behind that a Hero Point can still bring out ("on-hand" with its key). on_hand: already brought out.
        stowed: (me.stowed || []).map(function (s) { return { key: s.key, item: s.item, name: s.name, summary: s.summary || '', ok: me.hero >= 1 && !me.down }; }),
        on_hand: (me.onHand || []).slice(),
        // ready: it can be used right now. If not, why says what's stopping it (not built for fights yet,
        // switched off, or faded out). See the attack route's notes for what each field means.
        attacks: me.attacks.map(function (k) {
          var why = !k.ok ? k.why || null : k.act && !k.on && !st.calm ? 'Switch it on first: ' + (k.act === 2 ? 'your standard action.' : 'a move action.') : fadedOut(k) ? 'Faded out. It comes back after an hour’s rest.' : null;
          return {
            key: k.key, id: k.id || null, name: k.name, from: k.from || null, summary: k.summary || null, bonus: k.bonus, rank: k.rank, rank_now: rankNow(k, me), range: k.range,
            range_m: k.range_m !== undefined ? k.range_m : k.range === 'close' ? CFG.reachM : null,
            shape: k.shape || (k.range === 'area' ? 'circle' : null), radius_m: k.radius_m, origin: k.range === 'area' ? k.origin || 'spot' : null,
            max_targets: k.max_targets !== undefined ? k.max_targets : k.range === 'area' ? null : 1,
            spray: !!k.spray, split_max: k.split_max || 0, homing: k.homing || 0, indirect: !!k.indirect, secondary: !!k.secondary, selective: !!k.selective, trade: rolled(k),
            pen: k.pen || 0, crit_on: k.crit_on !== undefined ? k.crit_on : k.range === 'area' || k.range === 'perception' ? null : 20,
            // effect: it leaves a condition instead of an injury (null for the rest): what resists the hit, what they shake it off
            // with later (null: by breaking loose), the steps in order, and whether another hit adds up ("cumulative") or it gets
            // worse by itself ("progressive").
            resist: DEF_NAME[k.resist || 'tough'], effect: effectView(k, me), activate: k.act ? (k.act === 2 ? 'standard' : 'move') : null, on: k.act ? !!k.on : true,
            check: k.check || null, unreliable: !!k.unreliable, tiring: !!k.tiring, fades: !!k.fades, distracting: !!k.distracting,
            full_turn: !!k.slow, unused: k.unused || [], ok: k.ok, ready: !why, why: why
          };
        }),
        // Lasting powers a fight tracks: defenses with Impervious or a flaw, and the ones that hide them. rank_now is what it
        // adds this moment. drops: it is up now and will switch off when this turn ends (Concentration, and the action went
        // elsewhere). hides: what one that hides them keeps them hidden from while it works, null for a defense. Those are
        // switched on and off by hand, like Flight: activate is "free", "move" or "standard" while it's off.
        powers: (me.parts || []).map(function (p) {
          return {
            key: p.key, id: p.id || null, name: p.name, defense: p.steps ? null : DEF_NAME[p.def], hides: p.steps ? (p.steps.filter(function (s) { return s[0] === inSteps(p, ranksLeft(p, p.on ? p.cap : undefined)); })[0] || [0, ''])[1] : null,
            rank: p.r, rank_now: partNow(p), on: !!p.on, works: p.works !== false, permanent: p.steps ? !!p.permanent : undefined,
            impervious: !!p.imp, activate: p.steps ? (p.on ? null : moveCost(p)) : p.act ? (p.act === 2 ? 'standard' : 'move') : p.conc && !p.on ? 'standard' : null,
            concentration: !!p.conc, drops: t.id === me.id && !!t.begun && up(me) && concDrops(p, t), check: p.check || null, unreliable: !!p.unreliable, tiring: !!p.tiring, fades: !!p.fades, distracting: !!p.distracting,
            unused: p.unused || []
          };
        }),
        homing: (me.homing || []).map(function (h) { var x = st.actors[h.target]; return { attack: h.key, target: h.target, name: x ? x.name : '', tries_left: h.left }; }),
        trades: { accurate: me.trades.accurate ? 5 : 2, power: me.trades.power ? 5 : 2, allout: me.trades.allout ? 5 : 2, defensive: me.trades.defensive ? 5 : 2 }
      };
    }
    return out;
  }

  // Take out the events made since the last save.
  function drain(st) { var e = st._events || []; st._events = []; return e; }
  function load(json) { var st = typeof json === 'string' ? JSON.parse(json) : json; st._events = []; return st; }
  // The clock isn't kept: each call sets it, so a poll where nothing happens saves nothing.
  function save(st) { var e = st._events, n = st.now; delete st._events; delete st.now; var s = JSON.stringify(st); st._events = e; st.now = n; return s; }

  // Rest heals one injury a minute, worst first (section 8). Fatigue goes after an hour. tired: how many minutes
  // they've rested from that, when it isn't the same (something wore them out since, or somebody healed the rest).
  // hours: how many injuries of the slow kind (see blankInj) have had their time by now. Those don't hold up the others.
  function heal(inj, minutes, tired, hours) {
    var j = Object.assign(blankInj(), inj || {});
    if (j.dead || (j.wet && j.out)) return j;
    delete j.wet;
    var n = Math.max(0, Math.floor(minutes)), s = { bruises: 0, staggered: false };
    if (CFG.slowMs && j.slow) j.slow = Object.assign(s, j.slow); else delete j.slow;
    if ((tired === undefined ? minutes : tired) >= 60) { j.fatigue = 0; j.fades = {}; }        // and faded powers recover (Fades: an hour's rest)
    j.dying = false; j.fails = 0;
    for (var h = Math.floor(num(hours)); h > 0 && slowLeft(j); h--) { if (s.staggered) easeStagger(j); else easeBruise(j); }
    while (n > 0 && (j.out || (j.staggered && !s.staggered) || j.bruises > s.bruises)) {
      if (j.out) comeRound(j); else if (j.staggered && !s.staggered) j.staggered = false; else j.bruises--;
      n--;
    }
    if (!slowLeft(j)) delete j.slow;
    return j;
  }
  // Out cold no longer. Whoever dropped from exhaustion, or for want of air, is still Exhausted.
  function comeRound(j) { j.out = false; if (j.fatigue >= 3) j.fatigue = 2; }

  /* ---------- outside a fight ---------- */
  // Powers and skills used with nobody pressing the hero: the same people and the same rules, in a throwaway fight that
  // has no turns. Nothing here takes an action and nobody reacts. A check is only rolled when a 10 wouldn't do (dieFor),
  // unless the player asks to roll (st.insist). The server makes one of these for each thing a hero does (lib/hero-use.js)
  // and saves what it changed on them.
  function calm(actors, ctx) {
    var st = { v: 1, id: '', seq: 0, pid: 0, round: 1, status: 'running', source: 'calm', calm: true, turn: null, order: [], actors: {}, prompts: {}, policy: { bystanders: 'leave', stray: false }, now: ctx.now, _events: [] };
    (actors || []).forEach(function (a) { st.actors[a.id] = a; });
    return st;
  }
  // Extra Effort outside a fight has no next turn to wait for, so the fatigue lands at once.
  function calmEffort(st, a) {
    emit(st, 'effort', { actor: a.id }, a.name + ' pushes past their limits (Extra Effort).');
    a.effortDue = 1; settleEffort(st, a);
  }
  // Healing someone, or yourself. o.effort: again after a check that failed, without waiting out the minute.
  function calmHeal(st, who, key, subId, o, ctx) {
    var a = st.actors[who], x = st.actors[subId], h = (a.heals || []).filter(function (k) { return k.key === key; })[0];
    if (!h) return fail('Pick one of your healing powers.', 400);
    if (!h.ok) return fail(h.why || 'That power can’t be used yet.', 400);
    if (fadedOut(h)) return fail(h.name + ' has faded out. It comes back after an hour’s rest.');
    if (x.inj.dead) return fail(x.name + ' is beyond healing.');
    if (!healable(x)) return fail((x.id === a.id ? 'You have' : x.name + ' has') + (x.inj.wet ? ' no injuries. They have to get out of the water.' : x.inj.out ? ' no injuries. First aid or a minute’s rest brings them round.' : x.inj.fatigue ? ' no injuries. Only rest helps with being tired.' : ' nothing to heal.'));
    if (o && o.effort) calmEffort(st, a);
    return up(a) ? tryPower(st, a, h, { do: 'heal', needs: flawsOf(h), subject: x.id }, ctx) : { fizzled: true };
  }
  // First aid on someone else who is dying or out cold.
  function aidFor(x) { return x.inj.dead ? null : x.inj.dying ? 'stabilize' : x.inj.out ? 'revive' : null; }
  function calmTreat(st, who, subId, ctx) {
    var a = st.actors[who], x = st.actors[subId];
    if (a.treat === null || a.treat === undefined) return fail('First aid takes training in Treatment.', 400);
    if (x.id === a.id) return fail('You can’t give yourself first aid.', 400);
    if (x.inj.dead) return fail(x.name + ' is beyond help.');
    if (x.inj.wet) return fail('Get them out of the water first.');
    var what = aidFor(x);
    if (!what) return fail(x.name + ' doesn’t need first aid. Rest or a Healing power takes care of the rest.');
    var b = treatNow(a) - (a.tools ? 0 : CFG.noToolsPenalty) - rollPenalty(a);
    return Object.assign(finishTreat(st, a, x.id, what, dieFor(st, b, 15, ctx), b), { what: what });
  }
  // A plain skill roll. There's no number to beat, so it always rolls, unless they take their time (easy).
  function calmSkill(st, who, name, bonus, easy, ctx) {
    var a = st.actors[who], d = easy ? 10 : ctx.d20();
    return skillSays(st, a, name, d, bonus - rollPenalty(a), easy, d === 20);
  }
  function skillSays(st, a, name, d, b, easy, natural) {
    var total = d + b;
    emit(st, 'skill', { actor: a.id, skill: name, d20: d, total: total, easy: !!easy }, a.name + (easy ? ' takes their time with ' : ' rolls ') + name + ': ' + d + ' ' + signed(b) + ' = ' + total + '.' + (natural ? ' A natural 20.' : ''));
    return { roll: { d20: d, bonus: b, total: total } };
  }
  // A power whose flaws cost something each time it's used: the check it needs, its Unreliable roll, then what Tiring
  // and Fades take. x: {key, name, rank, lost, slot} and the flaws, as lib/battle-db.js reads them off the sheet. The result's
  // rank is how many ranks of it work.
  function calmUse(st, who, x, ctx) {
    if (fadedOut(x)) return fail(x.name + ' has faded out. It comes back after an hour’s rest.');
    return tryPower(st, st.actors[who], x, { do: 'use', needs: flawsOf(x) }, ctx);
  }
  // Two checks against each other. The better total wins; on a tie the better bonus does, then a die. degrees: how far
  // the first one won by (1 or more) or lost by (-1 or less). A natural 20 is worth one degree to whoever rolled it.
  function opposed(r, t, ctx) {
    var a = r.d20 + r.bonus, b = t.d20 + t.bonus;
    var won = a !== b ? a > b : r.bonus !== t.bonus ? r.bonus > t.bonus : (r.coin = r.coin || ctx.d20()) <= 10;
    var step = won ? Math.floor((a - b) / 5) : -Math.max(1, degreesOf(a, b, false));
    step += (r.d20 === 20 ? 1 : 0) - (t.d20 === 20 ? 1 : 0);
    return { won: step >= 0, degrees: step >= 0 ? step + 1 : step };
  }
  // Reaching into someone's mind. let: they allow it, so there's nothing to roll and only the power's own flaws count.
  // Otherwise the power's rank against their Will. A mind they have to touch, or a power that has to be aimed, needs an
  // attack roll first when the other one doesn't want it.
  // p: {key, name, rank, lost, range ("close", "ranged" or "perception"), bonus (to hit)} and its flaws.
  function calmMind(st, who, p, subId, o, ctx) {
    var a = st.actors[who], x = st.actors[subId];
    if (fadedOut(p)) return fail(p.name + ' has faded out. It comes back after an hour’s rest.');
    if (o && o.effort) calmEffort(st, a);
    return up(a) ? tryPower(st, a, p, { do: 'mind', needs: flawsOf(p), subject: x.id, let: !!(o && o.let) }, ctx) : { fizzled: true };
  }
  // The power has gone off: into their mind, or not. cap: the ranks its check gave.
  function mindNow(st, a, p, x, allowed, cap, ctx) {
    if (allowed) { emit(st, 'mind', { actor: a.id, target: x.id, let: true }, x.name + ' lets ' + a.name + ' into their mind.'); afterUse(st, a, p); return { let: true }; }
    if (p.range !== 'perception') {
      var hd = ctx.d20(), hb = num(p.bonus) - rollPenalty(a), dc = 10 + activeDef(x, p.range === 'close' ? 'parry' : 'dodge'), hit = lands(hd, hb, dc);
      emit(st, 'reach', { actor: a.id, target: x.id, power: p.key, hit: hit }, a.name + ' reaches for ' + x.name + '’s mind: ' + hd + ' ' + signed(hb) + ' = ' + (hd + hb) + ' against ' + dc + '. ' + (hit ? 'It connects.' : 'It misses.'));
      if (!hit) { afterUse(st, a, p); return { missed: true, roll: { d20: hd, bonus: hb, total: hd + hb, dc: dc } }; }
    }
    var r = { d20: ctx.d20(), bonus: rankNow(p, null, cap) - rollPenalty(a) }, t = { d20: ctx.d20(), bonus: defNow(x, 'will') - rollPenalty(x) };
    afterUse(st, a, p);
    return Object.assign({ reader: r, target: t }, mindSays(st, a, x, r, t, ctx));
  }
  function mindSays(st, a, x, r, t, ctx) {
    var o = opposed(r, t, ctx), n = Math.abs(o.degrees);
    emit(st, 'mind', { actor: a.id, target: x.id, ok: o.won, degrees: o.degrees }, a.name + ' reaches into ' + x.name + '’s mind: ' + r.d20 + ' ' + signed(r.bonus) + ' = ' + (r.d20 + r.bonus) + ' against ' + x.name + '’s Will, ' + t.d20 + ' ' + signed(t.bonus) + ' = ' + (t.d20 + t.bonus) + '. ' +
      (o.won ? a.name + ' gets in (' + n + (n === 1 ? ' degree).' : ' degrees).') : x.name + ' keeps them out.'));
    return o;
  }
  // The better of a roll and its reroll stands, and a 1 to 10 on the second counts as 11 to 20. Luck pays before a Hero Point.
  function calmReroll(st, who, roll, use, ctx) {
    var a = st.actors[who], p = { type: 'calm' }, no = payReroll(st, a, p, use);
    if (no) return no;
    var d = ctx.d20(), shown = d <= 10 ? d + 10 : d, better = shown > roll.d20;
    emit(st, 'reroll', { target: a.id, use: p.use }, a.name + paidWith(p) + d + (d <= 10 ? ' counts as ' + shown : '') + '.' + (better ? '' : ' The first roll stands.'));
    if (better) roll.d20 = shown;
    roll.rerolled = p.use;
    return { use: p.use, natural: better && d === 20 };
  }
  // The same healing, first aid or skill roll once more, paid for with Luck or a Hero Point. The better die decides what
  // happens now. o: {kind: "heal", key} or {kind: "treat", what} or {kind: "skill", name}, each with its roll: {d20, bonus}.
  function calmAgain(st, who, subId, o, use, ctx) {
    var a = st.actors[who], x = subId ? st.actors[subId] : null;
    if (o.kind === 'heal' && !healable(x)) return fail('There’s nothing left to heal.');
    if (o.kind === 'treat' && aidFor(x) !== o.what) return fail(x.name + ' doesn’t need it any more.');
    var paid = calmReroll(st, who, o.roll, use, ctx);
    if (paid.error) return paid;
    if (o.kind === 'heal') return finishHeal(st, a, o.key, x.id, o.roll.d20, o.roll.bonus, true);
    if (o.kind === 'treat') return finishTreat(st, a, x.id, o.what, o.roll.d20, o.roll.bonus);
    return skillSays(st, a, o.name, o.roll.d20, o.roll.bonus, false, paid.natural);
  }
  // A power that didn't work because of a flaw: the roll that stopped it once more, paid for the same way. If the better die
  // gets past it, the power goes on with what it was for. x: the power. o: {do: "heal", "use" or "mind", flaw, roll: {d20,
  // bonus, dc}, cap, subject, let}. cap: what a check before that roll gave. Extra Effort was paid the first time. Can come
  // back stopped again, by the power's other flaw.
  function calmRetry(st, who, x, o, use, ctx) {
    var a = st.actors[who], needs = flawsOf(x).slice(flawsOf(x).indexOf(o.flaw));
    if (o.do === 'heal' && !healable(st.actors[o.subject])) return fail('There’s nothing left to heal.');
    var paid = calmReroll(st, who, o.roll, use, ctx);
    if (paid.error) return paid;
    return tryPower(st, a, x, { do: o.do, needs: needs, cap: o.cap, subject: o.subject, let: o.let }, ctx, Object.assign({}, o.roll, { total: o.roll.d20 + o.roll.bonus }));
  }
  // The check for a power that's on already, once more: a better one gives it more ranks. What the power costs isn't taken
  // again. Gives {rank}.
  function calmMore(st, who, x, roll, use, ctx) {
    var a = st.actors[who], paid = calmReroll(st, who, roll, use, ctx), n;
    if (paid.error) return paid;
    n = flawGives('check', x, roll.d20, roll);
    flawSays(st, a, x, { needs: ['check'] }, Object.assign({}, roll, { total: roll.d20 + roll.bonus }), n);
    return { rank: n };
  }
  // A fall outside a fight. It hits as hard as in one, but it's all over at once, and one fall never does worse than knock them
  // out. What it does to them heals by the hour, unless their body mends by itself (o.mends). Gives {m, rank, acro, roll,
  // degrees, result}: the rolls it took (null for none), and "none", "bruised", "dazed", "staggered" or "out".
  function calmFall(st, who, m, o, ctx) {
    var a = st.actors[who], r = { m: r1(Math.max(0, num(m))), rank: 0, acro: null, roll: null, degrees: 0, result: 'none' }, imp = impNow(a);
    r.rank = impactOf(st, a, r.m, true, ctx, r);
    if (r.rank && imp && r.rank <= Math.ceil(imp / 2)) emit(st, 'impervious', { target: a.id, pen: false }, a.name + '’s Impervious Toughness turns the fall aside.');
    else if (r.rank) landed(st, a, r, { d20: ctx.d20(), bonus: toughBonus(a), dc: 15 + r.rank }, o);
    return r;
  }
  // natural: whether a 20 on the second roll was a real one.
  function landed(st, a, r, roll, o, natural) {
    var total = roll.d20 + roll.bonus, j = a.inj, had = j.slow || {};
    var deg = Math.min(4, degreesOf(total, roll.dc, natural === undefined ? roll.d20 === 20 : natural)), least = leastOfFall(a, r.m, r.acro);
    r.roll = roll; r.degrees = Math.max(deg, least); r.least = least;
    emit(st, 'tough', { target: a.id, defense: 'tough' }, a.name + ' rolls Toughness: ' + roll.d20 + ' ' + signed(roll.bonus) + ' = ' + total + ' against ' + roll.dc + '.' + leastSays(least, deg));
    r.result = injure(st, a, r.degrees, { attack: 'the fall' });
    if (r.result === 'incapacitated') r.result = 'out';
    if (r.degrees >= 3) j.staggered = true;             // whoever it knocks out comes round Staggered
    if (r.degrees && CFG.slowMs && !o.mends) j.slow = { at: st.now, bruises: num(had.bruises) + 1, staggered: !!had.staggered || r.degrees >= 3 };
    return r;
  }
  // Six more seconds without air: Fortitude against 10, and 1 more for every time they've made it already (o.held). When it
  // fails they pass out in the water. That's exhaustion and not an injury, so Healing does nothing for it. o.enduring: they
  // have Great Endurance. Gives {ok, held, roll}, held being how often they've made it by now.
  function calmBreath(st, who, o, ctx) {
    var a = st.actors[who];
    return heldOn(st, a, o.held, { d20: ctx.d20(), bonus: defNow(a, 'fort') - rollPenalty(a) + (o.enduring ? CFG.enduring : 0), dc: 10 + o.held });
  }
  function heldOn(st, a, held, roll, natural) {
    var total = roll.d20 + roll.bonus, ok = !degreesOf(total, roll.dc, natural === undefined ? roll.d20 === 20 : natural);
    emit(st, 'breath', { target: a.id, ok: ok }, a.name + ' tries to hold their breath (Fortitude): ' + roll.d20 + ' ' + signed(roll.bonus) + ' = ' + total + ' against ' + roll.dc + '.' + (ok ? ' They hold on.' : ''));
    if (!ok) { a.inj.fatigue = 3; a.inj.wet = true; knockOut(st, a); }
    return { ok: ok, held: held + (ok ? 1 : 0), roll: roll };
  }
  // A fall or a breath once more, paid for with Luck or a Hero Point. By now the first roll has done its work, so whoever calls
  // this gives them as they were before it. o: {kind: "fall", m, rank, acro, mends} or {kind: "breath", held}, with the roll.
  function calmUndo(st, who, o, use, ctx) {
    var a = st.actors[who], paid = calmReroll(st, who, o.roll, use, ctx);
    if (paid.error) return paid;
    return o.kind === 'fall' ? landed(st, a, { m: o.m, rank: o.rank, acro: o.acro }, o.roll, o, paid.natural) : heldOn(st, a, o.held, o.roll, paid.natural);
  }
  // Out of the water, still out cold. Their minute starts now. by: the name of whoever pulled them out, if a player did.
  function calmAshore(st, who, by) {
    var a = st.actors[who];
    delete a.inj.wet;
    emit(st, 'ashore', { target: a.id }, by ? by + ' pulls ' + a.name + ' out of the water.' : a.name + ' is washed ashore.');
  }
  // They wake up at the hospital instead of waiting.
  function calmWake(st, who) {
    var a = st.actors[who], j = a.inj;
    delete j.wet; comeRound(j); a.down = false;
    emit(st, 'up', { target: a.id, why: 'hospital' }, a.name + ' wakes up at the hospital' + (j.staggered ? ', Staggered.' : j.fatigue >= 2 ? ', Exhausted.' : '.'));
  }
  // How many ranks they get without rolling, by counting the die as a 10. 0: they have to roll.
  function tenGives(a, x) { return CFG.calmTen && x.check ? flawGives('check', x, 10, { bonus: checkBonus(a, x.check), dc: x.check.dc }) : 0; }

  root.ANTH_BATTLE = {
    CFG: CFG, TRADES: TRADES, makePlayer: makePlayer, makeNpc: makeNpc, newFight: newFight, tick: tick, act: act,
    calm: calm, calmHeal: calmHeal, calmTreat: calmTreat, calmSkill: calmSkill, calmUse: calmUse, calmMind: calmMind, mindSays: mindSays, calmReroll: calmReroll, calmAgain: calmAgain, calmRetry: calmRetry, calmMore: calmMore, calmFall: calmFall, calmBreath: calmBreath, calmUndo: calmUndo, calmAshore: calmAshore, calmWake: calmWake, flawAgain: flawAgain, tenGives: tenGives, inSteps: inSteps, leastOf: leastOf, opposed: opposed,
    canSpend: canSpend, luckReady: luckReady, reachOf: function (m, rank, a) { return moveM(m, rank, !!a && hindered(a)); },
    begin: begin, join: join, leave: leave, stay: stay, addNpc: addNpc, stop: stop, view: view, drain: drain, load: load, save: save, heal: heal,
    lookOf: lookOf, NOTICES: NOTICES, condKeys: condKeys, outOf: outOf, turnedBy: turnedBy,
    degreesOf: degreesOf, needToHit: needToHit, metres: metres, checkWalk: checkWalk, fall: fall, rankM: rankM, flying: flying, threatOf: threatOf, levelOf: levelOf, STYLES: Object.keys(STYLE)
  };
})(typeof self !== 'undefined' ? self : globalThis);
