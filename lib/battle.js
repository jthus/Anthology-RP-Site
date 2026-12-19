/* Anthology RP: the battler's rules engine.
   A fight is one plain object. Every action takes it, changes it, and lists what happened as events.
   The site's API keeps it in the database and runs it; the rules are the ones in /mutants sections 7 and 8.
   Nothing here touches the network or the database, so it can be tested on its own. */
(function (root) {
  'use strict';

  // Table numbers. The rules text sets the dice; these set distances and timers.
  var CFG = {
    reachM: 2.5,      // a close attack needs the target this near
    strayM: 2,        // a stray shot hits a bystander this near the target
    strayMiss: 5,     // ...when a ranged attack misses by at least this much
    clearM: 5,        // Get people clear: bystanders this near you
    clearMax: 2,      // ...up to this many a turn
    grabM: 5,         // an enemy grabs a bystander this near
    npcMoveM: 9,      // how far an enemy steps toward someone on its turn
    walkM: 10,        // how far a hero walks in one move (half when Staggered or tired); the game draws the same ring
    walkSlackM: 1,    // ...plus this much, for a step the game reports late
    areaM: 9,         // a burst's radius; each extra Area doubles it
    ruthless: 0.25,   // a ruthless enemy's chance to shoot a bystander instead
    turnMs: 90000,    // a player's turn ends on its own after this
    promptMs: 45000,  // a Toughness roll rolls itself after this
    heroPoints: 1,    // Hero Points at the start of a fight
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
  // Distance along the ground, so stairs and jumps don't count against a walk.
  function flat(a, b) { var dx = (a[0] - b[0]) / 100, dy = (a[1] - b[1]) / 100; return Math.sqrt(dx * dx + dy * dy); }

  function emit(st, type, data, text) {
    var e = { seq: ++st.seq, type: type, at: st.now || 0 };
    for (var k in data) e[k] = data[k];
    if (text) e.text = text;
    st._events.push(e);
    return e;
  }

  /* ---------- making the people in a fight ---------- */
  // fades: ranks a Fades power has lost, by 'a:<attack>' or 'd:<power>'; they come back with an hour's rest.
  function blankInj() { return { bruises: 0, dazedNext: false, staggered: false, out: false, dying: false, fails: 0, dead: false, fatigue: 0, fades: {} }; }

  // A player, from their approved sheet (the API works the numbers out with the sheet calculator).
  // attacks: what they can attack with, extras and flaws already read off the sheet (see lib/battle-db.js).
  // parts: powers that add to a defense and can be switched off or worn down (Activation, Unreliable, Fades...),
  // or that are Impervious. prot and armor are the sheet's Protection total and its best armor, which don't stack.
  function makePlayer(o) {
    var inj = Object.assign(blankInj(), o.inj || {});
    inj.dazedNext = false;
    inj.fades = Object.assign({}, inj.fades || {});
    return {
      id: String(o.steamid), kind: 'player', name: o.name || 'Hero', steamid: String(o.steamid), charId: o.charId || null,
      minion: false, initBonus: num(o.init), defs: o.defs, trades: o.trades || {}, moveBy: !!o.moveBy,
      attacks: (o.attacks || []).map(function (k) { var x = Object.assign({}, k); x.on = !x.act; x.lost = inj.fades['a:' + x.name] || 0; return x; }),
      parts: (o.parts || []).map(function (p) { var x = Object.assign({}, p); x.on = !x.act; x.works = true; x.started = false; x.lost = inj.fades['d:' + x.name] || 0; return x; }),
      prot: num(o.prot), armor: num(o.armor), homing: [], later: [], vuln: false,
      inj: inj, hero: CFG.heroPoints, recovered: false, down: !!(inj.out || inj.dead), gone: false,
      tradeDef: 0, holding: null, heldBy: null
    };
  }
  // An enemy or a bystander, from the stat line staff set for its NPC type.
  function makeNpc(o, line) {
    var by = o.kind === 'bystander';
    line = line || {};
    return {
      id: String(o.id), kind: by ? 'bystander' : 'enemy', npc: String(o.npc || ''), name: String(o.name || line.name || (by ? 'Bystander' : 'Enemy')).slice(0, 60),
      minion: by ? true : !!line.minion, initBonus: num(line.init),
      defs: { dodge: num(line.dodge), parry: num(line.parry), fort: num(line.fort), will: num(line.will), tough: by ? 0 : num(line.tough) },
      imp: by ? 0 : Math.min(num(line.impervious), num(line.tough)),
      attacks: by ? [] : (line.attacks || []).map(function (x, i) {
        var range = ['close', 'ranged', 'area', 'perception'].indexOf(x.range) >= 0 ? x.range : 'close';
        return { key: 'a' + i, name: String(x.name || 'Attack').slice(0, 40), bonus: num(x.bonus), rank: Math.max(0, num(x.rank)), range: range,
          radius_m: range === 'area' ? num(x.radius_m, CFG.areaM) : null, ok: true };
      }),
      trades: {}, inj: blankInj(), hero: 0, down: false, gone: false, tradeDef: 0, holding: null, heldBy: null
    };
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
    st.now = ctx.now;
    (o.actors || []).forEach(function (a) { st.actors[a.id] = a; });
    emit(st, 'start', { source: st.source, zone: st.zone }, (st.name || 'A fight') + ' starts.');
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
    each(st, function (a) { return a.kind !== 'bystander'; }).forEach(function (a) { a.pending = false; rollInit(st, a, ctx); });
    buildOrder(st);
    st.turnIdx = -1;
    st.turn = null;
    nextTurn(st, ctx);
    tick(st, ctx);
    return st;
  }

  function rollInit(st, a, ctx) {
    var d = ctx.d20();
    a.initRoll = d + a.initBonus;
    a.initDie = d;
  }
  function buildOrder(st) {
    st.order = each(st, function (a) { return a.kind !== 'bystander' && !a.gone && !a.pending; })
      .sort(function (a, b) {
        return (b.initRoll - a.initRoll) || (b.initBonus - a.initBonus) || ((a.kind === 'player' ? 0 : 1) - (b.kind === 'player' ? 0 : 1)) || (a.id < b.id ? -1 : 1);
      })
      .map(function (a) { return a.id; });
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
    if (st.turn) st.round++;
    each(st, function (a) { return a.leaving && !a.gone; }).forEach(function (a) {
      a.gone = true; a.left = true; release(st, a);
      emit(st, 'left', { actor: a.id }, a.name + ' leaves the fight.');
    });
    each(st, function (a) { return a.pending; }).forEach(function (a) {
      a.pending = false; rollInit(st, a, ctx);
      emit(st, 'joined', { actor: a.id }, a.name + ' joins the fight.');
    });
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
    if (a.inj.dazedNext || a.inj.staggered) t.one = true;
    t.dazed = !!a.inj.dazedNext;                        // shown as Dazed until this turn ends
    t.moveBy = !!a.moveBy && !t.one;
    a.inj.dazedNext = false;
    var slow = a.inj.staggered || a.inj.fatigue >= 1;
    t.walkM = slow ? CFG.walkM / 2 : CFG.walkM;
    a.vuln = false;                                    // a Distracting attack leaves you open until now
    emit(st, 'turn', { actor: a.id, move: true, one: t.one, moveBy: t.moveBy, speed: slow ? 'half' : 'full', walk_m: t.walkM }, null);
    if (a.kind === 'player') { lastingPowers(st, a, ctx); homingShots(st, a, ctx); }
  }

  /* ---------- powers that last: defenses with flaws ---------- */
  // A lasting power is "used" every round it's up, as the rulebook says for Fades. So: Unreliable rolls at
  // the start of each of your turns, Fades loses a rank at the end of each, and Distracting leaves you open
  // while it's up. Switching one on is when Check Required rolls and Tiring tires you; one with no
  // Activation switches itself on at your first turn (and tries again each turn if its check failed).
  function lastingPowers(st, a, ctx) {
    (a.parts || []).forEach(function (p) {
      if (!p.started) { p.started = true; if (p.on && (p.check || p.tiring)) switchOn(st, a, p, ctx); }
      else if (!p.on && p.failed && !p.act && !p.conc) switchOn(st, a, p, ctx);
      if (p.on && p.unreliable) {
        var d = ctx.d20();
        p.works = d >= 11;
        emit(st, 'unreliable', { actor: a.id, power: p.key, works: p.works }, a.name + '’s ' + p.name + ' is Unreliable: ' + d + '. ' + (p.works ? 'It holds this round.' : 'It doesn’t work this round.'));
      }
    });
  }
  function switchOn(st, a, p, ctx) {
    if (p.check && !checkRoll(st, a, p, ctx)) { p.on = false; p.failed = true; return false; }
    p.on = true; p.failed = false;
    emit(st, 'power_on', { actor: a.id, power: p.key }, a.name + '’s ' + p.name + ' is on.');
    if (p.tiring) tire(st, a, p.name);
    return true;
  }
  // Check Required: a roll against 10 + its rank before the power works.
  function checkRoll(st, a, x, ctx) {
    var c = x.check, d = ctx.d20(), b = num(c.bonus), total = d + b, ok = total >= c.dc;
    emit(st, 'check', { actor: a.id, power: x.key, ok: ok }, a.name + ' rolls ' + (c.skill || 'a check') + ' for ' + x.name + ': ' + d + ' ' + signed(b) + ' = ' + total + ' against ' + c.dc + '. ' + (ok ? 'It works.' : 'It doesn’t work.'));
    return ok;
  }
  function tire(st, a, what) {
    a.inj.fatigue++;
    emit(st, 'tired', { actor: a.id }, what + ' wears ' + a.name + ' out (Tiring). ' + ['', 'Fatigued.', 'Exhausted.', 'They drop.'][Math.min(3, a.inj.fatigue)]);
    if (a.inj.fatigue >= 3) knockOut(st, a);
  }
  // A Concentration power that is up drops when its owner's turn ends if the standard action went on something
  // else, or (on a one-action turn) if walking used the action. The view shows the same answer as "drops".
  function concDrops(p, t) { return !!p.conc && !!p.on && !!((t.acted && t.stdOn !== p.key) || (t.one && t.moved && !t.acted)); }
  // The end of someone's turn: Concentration powers drop if the standard action went on something else,
  // Fades powers lose a rank, and Secondary Effects from last round land again.
  function endTurn(st, a, t, ctx) {
    if (t.begun && a.kind === 'player' && up(a)) {
      (a.parts || []).forEach(function (p) {
        if (!p.on) return;
        if (concDrops(p, t)) {
          p.on = false;
          emit(st, 'power_off', { actor: a.id, power: p.key }, a.name + '’s ' + p.name + ' drops: keeping it up takes their standard action (Concentration).');
          return;
        }
        if (p.fades && p.lost < p.r) {
          p.lost++; a.inj.fades['d:' + p.name] = p.lost;
          emit(st, 'fades', { actor: a.id, power: p.key }, a.name + '’s ' + p.name + ' fades to rank ' + (p.r - p.lost) + '.');
        }
      });
    }
    var due = (a.later || []).filter(function (s) { return s.due <= st.round; });
    if (!due.length) return;
    a.later = a.later.filter(function (s) { return s.due > st.round; });
    due.forEach(function (s) {
      var x = st.actors[s.target];
      if (!x || x.gone || x.pending || x.inj.dead || (x.down && (x.minion || x.kind === 'bystander'))) return;
      emit(st, 'secondary', { actor: a.id, target: x.id }, s.attack + ' hits ' + x.name + ' again (Secondary Effect).');
      resist(st, x, s.rank, ctx, { from: a.id, fromName: a.name, attack: s.attack, def: s.def, pen: s.pen });
    });
  }
  // Secondary Effect: the hit lands once more at the end of the attacker's turn next round.
  // Hitting the same target again with it doesn't stack; it puts the second hit off another round.
  function later(st, a, atk, target, rank) {
    if (!atk.secondary || !a.later) return;
    a.later = a.later.filter(function (s) { return !(s.key === atk.key && s.target === target.id); });
    a.later.push({ key: atk.key, attack: atk.name, target: target.id, rank: rank, def: atk.resist || 'tough', pen: atk.pen || 0, due: st.round + 1 });
  }
  // Homing: a ranged attack that missed tries again at the start of your next turn, once per rank.
  // It loses its lock if the target is gone or down, or if a miss hits someone else (a stray shot).
  function homingShots(st, a, ctx) {
    var shots = a.homing || [];
    a.homing = [];
    shots.forEach(function (h) {
      var atk = a.attacks.filter(function (k) { return k.key === h.key; })[0], x = st.actors[h.target];
      if (!atk || !x || !up(x)) { emit(st, 'homing_lost', { actor: a.id, attack: h.key, target: h.target }, a.name + '’s ' + (atk ? atk.name : 'attack') + ' loses its target.'); return; }
      var r = strike(st, a, atk, x, { homing: true, bonus: h.bonus, rank: h.rank }, ctx);
      if (r.roll && !r.roll.hit && !r.stray) {
        h.left--;
        if (h.left > 0) a.homing.push(h);
        else emit(st, 'homing_lost', { actor: a.id, attack: h.key, target: h.target }, a.name + '’s ' + atk.name + ' runs out of tries.');
      }
    });
  }
  // How far from where the turn began the hero may be: their walk, twice that after Keep moving.
  // Set when the turn begins, so Extra Effort's fatigue mid-turn doesn't shrink a ring the game already drew.
  function walkLimit(a, t) {
    var w = t.walkM || (a.inj.staggered || a.inj.fatigue >= 1 ? CFG.walkM / 2 : CFG.walkM);
    return t.double ? w * 2 : w;
  }

  // The game reports where people stand and keeps heroes inside their ring; this checks it again,
  // in case a client gets around the game. While the fight runs, a hero stays put off their turn
  // and walks no further than their ring on it. Someone still joining or walking out isn't held.
  // Takes the spots the game sent and the ones the site has; gives back the spots to save, and for
  // anyone too far, the spot the site keeps instead (the last good one) and why, worded for that player.
  function checkWalk(st, sent, had) {
    var keep = {}, back = {}, why = {}, t = st.turn || {};
    for (var id in sent) {
      var p = sent[id], a = st.actors[id], was = had[id] || null;
      if (!a || a.kind !== 'player' || st.status !== 'running' || a.gone || a.pending || a.leaving || !was) { keep[id] = p; continue; }
      if (!(t.id === id && t.begun && up(a))) {
        // Small slips aren't saved either, so they can't add up to a walk.
        if (flat(p, was) > CFG.walkSlackM) { back[id] = was; why[id] = 'You moved ' + r1(flat(p, was)) + ' m when it wasn’t your turn. You stay put until it is.'; }
        continue;
      }
      // A move spent switching a power on (Activation) holds the hero where they did it.
      var from = t.pinned || t.startPos, limit = t.pinned ? 0 : walkLimit(a, t);
      if (!from || flat(p, from) <= limit + CFG.walkSlackM) { keep[id] = p; continue; }
      back[id] = flat(was, from) <= limit + CFG.walkSlackM ? was : from;
      why[id] = t.pinned ? 'You spent your move switching a power on, so you stay where you did it.'
        : 'You went ' + r1(flat(p, from)) + ' m from where your turn began. You can go ' + limit + ' m' + (t.double ? ' (twice your walk)' : '') + '.';
    }
    return { keep: keep, back: back, why: why };
  }

  // Run the fight forward: enemy turns, timeouts, joiners and the end. Stops when a player has to act.
  function tick(st, ctx) {
    if (st.status === 'waiting' && ctx.now >= st.waitUntil) return begin(st, ctx);
    if (st.status !== 'running') return st;
    st.now = ctx.now;
    for (var guard = 0; guard < 400; guard++) {
      expirePrompts(st, ctx);
      if (openPrompts(st).length) return st;
      if (checkEnd(st, ctx)) return st;
      var t = st.turn, a = t && st.actors[t.id];
      if (!t || !t.id) { nextTurn(st, ctx); continue; }
      if (!t.begun) {
        if (!a || a.gone || a.pending || a.inj.dead) { nextTurn(st, ctx); continue; }
        if (a.down) { if (a.inj.dying) dyingRoll(st, a, ctx); nextTurn(st, ctx); continue; }
        beginTurn(st, a, ctx);
        continue;
      }
      if (!up(a)) { nextTurn(st, ctx); continue; }
      if (a.kind === 'enemy') {
        if (!t.done) { t.done = true; npcTurn(st, a, ctx); continue; }
        nextTurn(st, ctx); continue;
      }
      trackMove(st, a, ctx);
      if (t.done || (!t.standard && !t.move)) { nextTurn(st, ctx); continue; }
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
    if (!t.moveFrom) t.moveFrom = t.startPos;
    t.moved = metres(p, t.moveFrom) > 1;
    if (t.one && !t.acted) t.standard = !t.moved;
  }

  function checkEnd(st, ctx) {
    var players = each(st, function (a) { return a.kind === 'player' && present(a); });
    var standingP = players.filter(up);
    var enemies = each(st, function (a) { return a.kind === 'enemy' && present(a); });
    var result = null;
    if (st.source === 'pvp') { if (standingP.length <= 1) result = 'pvp'; }
    else if (!enemies.filter(up).length) result = 'stopped';
    else if (!players.length) result = 'escaped';
    else if (!standingP.length) result = 'heroes_down';
    if (!result) return false;
    finish(st, result, ctx, null);
    return true;
  }

  function finish(st, result, ctx, by) {
    if (st.status !== 'running' && st.status !== 'waiting') return;
    st.status = 'ended';
    for (var k in st.prompts) st.prompts[k].open = false;
    var by_ = each(st, function (a) { return a.kind === 'bystander'; });
    var tally = { safe: 0, clear: 0, hurt: 0 };
    by_.forEach(function (b) { if (b.down) tally.hurt++; else if (b.cleared) tally.clear++; else tally.safe++; });
    var winner = null;
    if (result === 'pvp') { var w = each(st, function (a) { return a.kind === 'player' && up(a); })[0]; winner = w ? w.id : null; }
    var players = {};
    each(st, function (a) { return a.kind === 'player'; }).forEach(function (a) {
      var j = a.inj;
      players[a.id] = { charId: a.charId, inj: { bruises: j.bruises, staggered: j.staggered, out: j.out, dying: j.dying, dead: j.dead, fatigue: j.fatigue, fades: j.fades || {} } };
    });
    st.end = { result: result, tally: tally, winner: winner, by: by || null, at: ctx.now, players: players };
    var words = { stopped: 'The villains are stopped.', escaped: 'The heroes are gone; the villains get away.', heroes_down: 'Every hero is down.',
      pvp: winner ? st.actors[winner].name + ' is the last one standing.' : 'Nobody is left standing.', staff_ended: 'Staff ended the fight.', aborted: 'The fight was called off.' };
    emit(st, 'end', { result: result, tally: tally, winner: winner },
      (words[result] || 'The fight is over.') + (by_.length ? ' Bystanders: ' + tally.safe + ' safe, ' + tally.clear + ' got clear, ' + tally.hurt + ' hurt.' : ''));
  }

  /* ---------- rolls ---------- */
  // What a lasting power adds right now: nothing while it's off or failing its Unreliable roll, less once it fades.
  function partNow(p) { return p.on && p.works !== false ? Math.max(0, p.r - (p.lost || 0)) : 0; }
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
    return d - otherOff;
  }
  // Vulnerable (Distracting): Dodge and Parry are halved, rounding up.
  function vulnerable(a) { return !!a.vuln || (a.parts || []).some(function (p) { return p.distracting && p.on; }); }
  function activeDef(a, k) { var d = defNow(a, k) + (a.tradeDef || 0); return vulnerable(a) ? Math.ceil(d / 2) : d; }
  // Impervious Toughness right now: never more than the Toughness itself.
  function impNow(a) {
    if (a.kind !== 'player') return num(a.imp);
    var t = 0;
    (a.parts || []).forEach(function (p) { if (p.imp && p.def === 'tough') t += partNow(p); });
    return Math.max(0, Math.min(t, defNow(a, 'tough')));
  }
  function toughBonus(a) { return defNow(a, 'tough') - a.inj.bruises - (a.inj.fatigue >= 2 ? 2 : 0); }
  // An injury roll with another defense (Alternate Resistance) takes the same penalties as Toughness.
  function resistBonus(a, k) { return !k || k === 'tough' ? toughBonus(a) : defNow(a, k) - a.inj.bruises - (a.inj.fatigue >= 2 ? 2 : 0); }
  function rollPenalty(a) { return a.inj.fatigue >= 2 ? 2 : 0; }
  // Each 5 you miss by is one more degree of failure; a natural 20 counts one degree better.
  function degreesOf(total, dc, nat20) {
    var d = total >= dc ? 0 : 1 + Math.floor((dc - total) / 5);
    if (nat20 && d > 0) d--;
    return d;
  }
  function defenceOf(target, ranged) { return activeDef(target, ranged ? 'dodge' : 'parry'); }
  // What a d20 needs to show for this attack to land: 2 to 20 (a 1 always misses, a 20 always hits).
  function needToHit(bonus, target, ranged) {
    var need = 10 + defenceOf(target, ranged) - bonus;
    return Math.max(2, Math.min(20, need));
  }

  /* ---------- injuries ---------- */
  function release(st, a) {
    if (a.holding && st.actors[a.holding]) {
      var h = st.actors[a.holding]; h.heldBy = null;
      emit(st, 'release', { actor: a.id, target: h.id }, a.name + ' lets go of ' + h.name + '.');
    }
    a.holding = null;
    if (a.heldBy && st.actors[a.heldBy]) st.actors[a.heldBy].holding = null;
    a.heldBy = null;
  }
  function knockOut(st, a, why) {
    a.down = true; a.inj.out = true; release(st, a);
    emit(st, 'down', { target: a.id }, a.name + ' is out of the fight.' + (why ? ' ' + why : ''));
  }
  // Apply a failed (or passed) Toughness roll.
  function injure(st, a, deg) {
    if (!deg) { emit(st, 'shrug', { target: a.id }, a.name + ' shrugs it off.'); return 'none'; }
    if (a.kind === 'bystander') {
      a.down = true; a.hurt = true; release(st, a);
      emit(st, 'down', { target: a.id, bystander: true }, a.name + ' is hurt.');
      return 'hurt';
    }
    if (a.minion) { a.down = true; release(st, a); emit(st, 'down', { target: a.id }, a.name + ' goes down.'); return 'out'; }
    var j = a.inj;
    if (j.dying) { j.dead = true; a.down = true; emit(st, 'dead', { target: a.id }, a.name + ' dies.'); return 'dead'; }
    if (j.out) { j.dying = true; j.fails = 0; emit(st, 'dying', { target: a.id }, a.name + ' is dying.'); return 'dying'; }
    j.bruises++;
    if (deg >= 4) { knockOut(st, a); return 'incapacitated'; }
    if (deg === 3) {
      if (j.staggered) { knockOut(st, a, 'A second Staggered takes them down.'); return 'incapacitated'; }
      j.staggered = true;
      emit(st, 'hurt', { target: a.id, result: 'staggered' }, a.name + ' is Staggered.');
      return 'staggered';
    }
    if (deg === 2) { j.dazedNext = true; emit(st, 'hurt', { target: a.id, result: 'dazed' }, a.name + ' is Dazed.'); return 'dazed'; }
    emit(st, 'hurt', { target: a.id, result: 'bruised' }, a.name + ' is Bruised (×' + j.bruises + ').');
    return 'bruised';
  }
  // Dying: Fortitude against 15 at the start of each of your turns.
  function dyingRoll(st, a, ctx) {
    var fort = defNow(a, 'fort'), d = ctx.d20(), total = d + fort;
    var text = a.name + ' fights to stay alive: ' + d + ' ' + signed(fort) + ' = ' + total + ' against 15. ';
    if (total >= 20) { a.inj.dying = false; emit(st, 'stable', { target: a.id }, text + 'Stable.'); return; }
    if (total >= 15) { emit(st, 'dying', { target: a.id, fails: a.inj.fails }, text + 'Holding on.'); return; }
    a.inj.fails += (15 - total >= 5) ? 2 : 1;
    if (a.inj.fails >= 3) { a.inj.dead = true; a.inj.dying = false; emit(st, 'dead', { target: a.id }, text + a.name + ' dies.'); return; }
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
    return st.prompts[id];
  }
  function rollPrompt(st, p, ctx) {
    var a = st.actors[p.target], d = ctx.d20(), b = resistBonus(a, p.def), total = d + b;
    p.roll = { d20: d, bonus: b, total: total, dc: p.dc, degrees: degreesOf(total, p.dc, d === 20) };
    emit(st, 'tough', { target: a.id, defense: p.def || 'tough' }, a.name + ' rolls ' + DEF_NAME[p.def || 'tough'] + ': ' + d + ' ' + signed(b) + ' = ' + total + ' against ' + p.dc + '.');
  }
  function closePrompt(st, p) {
    p.open = false;
    var a = st.actors[p.target];
    if (a) injure(st, a, p.roll.degrees);
    // Whoever's turn it is shouldn't lose it while someone else was rolling.
    if (st.turn && st.turn.begun) st.turn.deadline = Math.max(st.turn.deadline, (st.now || 0) + 20000);
  }
  function expirePrompts(st, ctx) {
    openPrompts(st).forEach(function (p) {
      if (ctx.now <= p.deadline) return;
      if (!p.roll) rollPrompt(st, p, ctx);
      closePrompt(st, p);
    });
  }

  /* ---------- attacks ---------- */
  // Resist a hit: players roll for themselves, everyone else rolls now.
  // o.def: the defense that resists it (Toughness unless the attack has Alternate Resistance).
  // o.base: the rank before a critical or Multiattack raised it, which is what Impervious looks at;
  // o.pen: the attack's Penetrating rank, the part of it that still gets through Impervious.
  function resist(st, target, rank, ctx, o) {
    var k = o.def || 'tough', base = o.base !== undefined ? o.base : rank, imp = k === 'tough' ? impNow(target) : 0;
    if (imp && base <= Math.ceil(imp / 2)) {
      if (!o.pen) {
        emit(st, 'impervious', { target: target.id, pen: false }, target.name + '’s Impervious Toughness turns ' + o.attack + ' aside.');
        return null;
      }
      rank = Math.min(o.pen, base) + (rank - base);
      emit(st, 'impervious', { target: target.id, pen: true }, o.attack + ' is Penetrating: ' + target.name + ' still has to resist rank ' + rank + '.');
    }
    if (target.kind === 'player') return askToughness(st, target, { from: o.from, fromName: o.fromName, attack: o.attack, rank: rank, dodged: o.dodged, def: k }, ctx);
    var d = ctx.d20(), b = resistBonus(target, k), total = d + b, dc = 15 + rank;
    emit(st, 'tough', { target: target.id, defense: k }, target.name + ' rolls ' + DEF_NAME[k] + ': ' + d + ' ' + signed(b) + ' = ' + total + ' against ' + dc + '.');
    injure(st, target, degreesOf(total, dc, d === 20));
    return null;
  }
  function rankNow(atk) { return Math.max(0, atk.rank - (atk.lost || 0)); }
  function fadedOut(atk) { return !!atk.fades && (atk.lost || 0) >= atk.rank && atk.rank > 0; }
  // Whose side someone is on, for Selective areas: in PvP everyone else; otherwise the other side.
  function foe(st, a, x) {
    if (!x || x.id === a.id || x.kind === 'bystander') return false;
    if (st.source === 'pvp') return x.kind === 'player';
    return a.kind === 'player' ? x.kind === 'enemy' : x.kind === 'player';
  }
  // Flaws that can stop an attack as it's used (Check Required, Unreliable). The action is spent either way.
  function goesOff(st, a, atk, ctx) {
    if (atk.check && !checkRoll(st, a, atk, ctx)) return false;
    if (atk.unreliable) {
      var d = ctx.d20();
      emit(st, 'unreliable', { actor: a.id, power: atk.key, works: d >= 11 }, a.name + '’s ' + atk.name + ' is Unreliable: ' + d + '. ' + (d >= 11 ? 'It works.' : 'Nothing happens.'));
      if (d < 11) return false;
    }
    return true;
  }
  // Flaws that cost something once an attack has gone off.
  function afterUse(st, a, atk) {
    if (atk.fades) {
      atk.lost = (atk.lost || 0) + 1; a.inj.fades['a:' + atk.name] = atk.lost;
      emit(st, 'fades', { actor: a.id, power: atk.key }, atk.name + (rankNow(atk) ? ' fades to rank ' + rankNow(atk) + '.' : ' is spent until ' + a.name + ' rests.'));
    }
    if (atk.distracting) { a.vuln = true; emit(st, 'vulnerable', { actor: a.id }, a.name + ' is wide open until their next turn (Distracting).'); }
    if (atk.tiring) tire(st, a, atk.name);
  }

  function tradeOf(a, trade) {
    var out = { hit: 0, rank: 0, def: 0, label: '' };
    if (!trade || !TRADES[trade.type]) return out;
    var max = a.trades && a.trades[trade.type] ? 5 : 2, p = Math.max(0, Math.min(max, Math.floor(num(trade.points))));
    if (!p) return out;
    if (trade.type === 'accurate') { out.hit = p; out.rank = -p; }
    if (trade.type === 'power') { out.hit = -p; out.rank = p; }
    if (trade.type === 'allout') { out.hit = p; out.def = -p; }
    if (trade.type === 'defensive') { out.hit = -p; out.def = p; }
    out.label = TRADES[trade.type] + ' ' + p;
    return out;
  }

  // One attack roll against one target. Returns what happened.
  // o.single: the only target (Multiattack's bonus for beating the defense by 5 or 10 applies);
  // o.count: how many targets a Multiattack sprays over (−1 per target to each roll);
  // o.d20 and o.rank: Split's one roll and this target's share of the rank;
  // o.homing with o.bonus and o.rank: a Homing attack trying again with its first roll's numbers.
  function strike(st, a, atk, target, o, ctx) {
    var ranged = atk.range !== 'close', tr = tradeOf(a, o.trade);
    var rank = o.rank !== undefined ? o.rank : Math.max(0, rankNow(atk) + tr.rank), effort = o.effort ? 2 : 0;
    if (tr.def) a.tradeDef = tr.def;
    var res = { target: target.id, attack: atk.name };
    var how = { from: a.id, fromName: a.name, attack: atk.name, def: atk.resist || 'tough', pen: atk.pen || 0 };
    if (atk.range === 'perception') {
      emit(st, 'attack', { actor: a.id, target: target.id, hit: true }, a.name + ' uses ' + atk.name + ' on ' + target.name + (o.split ? ' (rank ' + rank + ')' : '') + '. No roll needed: it lands.');
      res.hit = true; res.rank = rank; res.prompt = resist(st, target, rank, ctx, how);
      later(st, a, atk, target, rank);
      return res;
    }
    var spray = o.count > 1 ? o.count : 0;
    var d = o.d20 !== undefined ? o.d20 : ctx.d20();
    var bonus = (o.bonus !== undefined ? o.bonus : atk.bonus + tr.hit + effort - rollPenalty(a)) - spray, total = d + bonus;
    var dc = 10 + defenceOf(target, ranged);
    // A natural 20 always hits; a critical needs the total to reach the defense too, and Improved Critical
    // or a weapon's 19–20 widens the range.
    var hit = d === 20 || (d !== 1 && total >= dc), crit = hit && total >= dc && d >= (atk.crit_on || 20);
    var base = rank, multi = 0;
    if (hit && o.single && atk.spray) multi = total - dc >= 10 ? 5 : total - dc >= 5 ? 2 : 0;
    rank = base + (crit ? 5 : 0) + multi;
    var line = a.name + (o.homing ? '’s ' + atk.name + ' comes around again at ' : ' ' + (ranged ? 'fires ' : 'swings ') + atk.name + ' at ') + target.name +
      (tr.label ? ' (' + tr.label + ')' : '') + (spray ? ' (Multiattack, ' + spray + ' targets: ' + signed(-spray) + ')' : '') + (o.split ? ' (Split: rank ' + base + ')' : '') + ': ' +
      d + ' ' + signed(bonus) + ' = ' + total + ' against ' + dc + '. ';
    res.roll = { d20: d, bonus: bonus, total: total, dc: dc, hit: hit, crit: crit, multi: multi };
    if (hit) {
      var said = crit ? 'Critical hit' : 'Hit';
      if (multi) said += (crit ? ', and ' : ': ') + 'Multiattack +' + multi;
      emit(st, 'attack', { actor: a.id, target: target.id, hit: true, crit: crit, multi: multi }, line + said + (rank !== base ? (multi && !crit ? ', rank ' : ': rank ') + rank : '') + '.');
      res.rank = rank;                                 // what the target resists (its share, for Split)
      res.prompt = resist(st, target, rank, ctx, Object.assign({ base: base }, how));
      later(st, a, atk, target, base);
    } else {
      emit(st, 'miss', { actor: a.id, target: target.id }, line + (d === 1 ? 'A natural 1: miss.' : 'Miss.'));
      if (ranged && st.policy.stray && dc - total >= CFG.strayMiss) res.stray = stray(st, a, atk, target, base, ctx);
      if (atk.homing && atk.range === 'ranged' && !o.homing && !spray && !o.split && !res.stray && a.homing) {
        a.homing.push({ key: atk.key, target: target.id, left: atk.homing, bonus: bonus, rank: base });
        emit(st, 'homing', { actor: a.id, attack: atk.key, target: target.id }, atk.name + ' is Homing: it tries again at the start of ' + a.name + '’s next turn.');
      }
    }
    return res;
  }

  // A ranged miss by 5 or more hits a bystander near the target. Someone held as a shield is hit first.
  function stray(st, a, atk, target, rank, ctx) {
    var tp = posOf(ctx, target), pick = null;
    if (target.holding && up(st.actors[target.holding])) pick = st.actors[target.holding];
    else if (tp) {
      var near = each(st, function (b) { var bp = posOf(ctx, b); return b.kind === 'bystander' && up(b) && bp && metres(bp, tp) <= CFG.strayM; });
      if (near.length) pick = near[Math.floor(ctx.rand() * near.length)];
    }
    if (!pick) return null;
    emit(st, 'stray', { actor: a.id, target: pick.id }, 'Stray shot: ' + a.name + '’s ' + atk.name + ' hits ' + pick.name + '.');
    resist(st, pick, rank, ctx, { from: a.id, fromName: a.name, attack: atk.name, def: atk.resist || 'tough', pen: atk.pen || 0 });
    return pick.id;
  }

  // Everyone within the blast: a Dodge roll against 10 + rank dives clear for half, then Toughness.
  function caughtIn(st, centre, radius, ctx) {
    var inside = [], outside = [];
    each(st, function (x) { return present(x) && !x.pending; }).forEach(function (x) {
      var p = posOf(ctx, x); if (!p) return;
      var d = metres(p, centre);
      if (d <= radius) inside.push({ id: x.id, name: x.name, kind: x.kind, dist_m: r1(d), down: !!x.down });
      else if (d <= radius + 3) outside.push({ id: x.id, name: x.name, kind: x.kind, dist_m: r1(d) });
    });
    return { inside: inside, outside: outside };
  }
  // Selective: the attacker picks who it hits, so only their foes are caught.
  function spares(st, a, atk, id) { return !!atk.selective && !foe(st, a, st.actors[id]); }
  function blast(st, a, atk, centre, o, ctx) {
    var tr = tradeOf(a, o.trade), rank = Math.max(0, rankNow(atk) + tr.rank + (o.effort ? 1 : 0));
    var radius = atk.radius_m || CFG.areaM, c = caughtIn(st, centre, radius, ctx);
    var how = { from: a.id, fromName: a.name, attack: atk.name, def: atk.resist || 'tough', pen: atk.pen || 0 };
    var spared = c.inside.filter(function (row) { return spares(st, a, atk, row.id); });
    emit(st, 'area', { actor: a.id, at: centre, radius_m: radius }, a.name + ' unleashes ' + atk.name + ' (rank ' + rank + ', ' + radius + ' m).');
    if (spared.length) emit(st, 'spared', { actor: a.id, ids: spared.map(function (r) { return r.id; }) }, 'Selective: it leaves ' + spared.map(function (r) { return r.name; }).join(', ') + ' alone.');
    c.inside.forEach(function (row) {
      var x = st.actors[row.id];
      if (!x || x.gone || x.pending || x.inj.dead) return;
      if (spares(st, a, atk, x.id)) return;
      if (x.down && (x.minion || x.kind === 'bystander')) return;   // already out of it
      if (x.down) {
        // Someone already down can't dive clear: the blast hits them at full rank.
        emit(st, 'dive', { target: x.id, clear: false }, x.name + ' is down and can’t dive clear.');
        resist(st, x, rank, ctx, Object.assign({ dodged: false }, how));
        later(st, a, atk, x, rank);
        return;
      }
      var dodge = vulnerable(x) ? Math.ceil(defNow(x, 'dodge') / 2) : defNow(x, 'dodge');
      var d = ctx.d20(), total = d + dodge, dc = 10 + rank, dodged = total >= dc, r = dodged ? Math.floor(rank / 2) : rank;
      emit(st, 'dive', { target: x.id, clear: dodged }, x.name + (dodged ? ' dives clear (' + total + ' against ' + dc + '): half, rank ' + r + '.' : ' is caught (' + total + ' against ' + dc + ').'));
      resist(st, x, r, ctx, Object.assign({ dodged: dodged }, how));
      later(st, a, atk, x, r);
    });
    return { caught: c.inside.filter(function (r) { return !spares(st, a, atk, r.id); }).map(function (r) { return r.id; }), spared: spared.map(function (r) { return r.id; }) };
  }

  /* ---------- what enemies do on their turn ---------- */
  function nearest(st, a, list, ctx) {
    var me = posOf(ctx, a), best = null, bd = Infinity;
    list.forEach(function (x) { var p = posOf(ctx, x), d = me && p ? metres(me, p) : 1e6; if (d < bd) { bd = d; best = x; } });
    return best ? { who: best, d: me && posOf(ctx, best) ? bd : null } : null;
  }
  function npcTurn(st, a, ctx) {
    var pos = ctx.pos || (ctx.pos = {});
    // Holding people as shields: a named enemy grabs the nearest free bystander first.
    if (st.policy.bystanders === 'shields' && !a.holding && !a.minion) {
      var free = each(st, function (b) { return b.kind === 'bystander' && up(b) && !b.heldBy; });
      var g = nearest(st, a, free, ctx);
      if (g && g.d !== null && g.d <= CFG.grabM) {
        a.holding = g.who.id; g.who.heldBy = a.id;
        emit(st, 'grab', { actor: a.id, target: g.who.id }, a.name + ' grabs ' + g.who.name + ' and holds them close.');
        return;
      }
    }
    var heroes = each(st, function (x) { return x.kind === 'player' && up(x); });
    var pick = nearest(st, a, heroes, ctx);
    if (!pick) return;
    var target = pick.who, dist = pick.d;
    if (st.policy.bystanders === 'ruthless' && ctx.rand() < CFG.ruthless) {
      var bys = each(st, function (b) { return b.kind === 'bystander' && up(b) && b.heldBy !== a.id; });
      var nb = nearest(st, a, bys, ctx);
      if (nb) { target = nb.who; dist = nb.d; }
    }
    var ranged = a.attacks.filter(function (x) { return x.range === 'ranged' || x.range === 'perception'; });
    var close = a.attacks.filter(function (x) { return x.range === 'close'; });
    var areas = a.attacks.filter(function (x) { return x.range === 'area'; });
    var atk = null;
    if (dist !== null && dist <= CFG.reachM && close.length) atk = best(close);
    else if (ranged.length) atk = best(ranged);
    else if (areas.length && posOf(ctx, target)) { blast(st, a, best(areas), posOf(ctx, target), {}, ctx); return; }
    else if (close.length) {
      atk = best(close);
      if (dist !== null && dist > CFG.reachM) {
        var me = posOf(ctx, a), tp = posOf(ctx, target), step = Math.min(CFG.npcMoveM, dist - CFG.reachM + 0.5), f = step / dist;
        var to = [me[0] + (tp[0] - me[0]) * f, me[1] + (tp[1] - me[1]) * f, num(me[2]) + (num(tp[2]) - num(me[2])) * f].map(Math.round);
        pos[a.id] = to;
        emit(st, 'move', { actor: a.id, to: to }, a.name + ' moves toward ' + target.name + '.');
        if (dist - step > CFG.reachM) return;
      }
    }
    if (!atk) return;
    strike(st, a, atk, target, {}, ctx);
  }
  function best(list) { return list.slice().sort(function (x, y) { return (y.rank + y.bonus) - (x.rank + x.bonus); })[0]; }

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

    // Rolling Toughness answers a prompt, whoever's turn it is.
    if (action === 'toughness' || action === 'reroll' || action === 'accept') {
      var p = st.prompts[body.prompt] || openPrompts(st).filter(function (x) { return x.target === who; })[0];
      if (!p || !p.open || p.target !== who) return fail('Nothing to roll right now.');
      if (action === 'toughness') {
        if (p.roll) return fail('You already rolled.');
        rollPrompt(st, p, ctx);
        if (!p.roll.degrees || a.hero < 1) closePrompt(st, p);
      } else if (action === 'reroll') {
        if (!p.roll) return fail('Roll first.');
        if (p.rerolled) return fail('You already rerolled this one.');
        if (a.hero < 1) return fail('You have no Hero Points left.');
        a.hero--; p.rerolled = true;
        var d = ctx.d20(), shown = d <= 10 ? d + 10 : d, b = resistBonus(a, p.def), total = shown + b;
        emit(st, 'reroll', { target: a.id }, a.name + ' spends a Hero Point: ' + d + (d <= 10 ? ' counts as ' + shown : '') + ' ' + signed(b) + ' = ' + total + '.');
        if (total > p.roll.total) p.roll = { d20: shown, bonus: b, total: total, dc: p.dc, degrees: degreesOf(total, p.dc, shown === 20), rerolled: true };
        closePrompt(st, p);
      } else {
        if (!p.roll) rollPrompt(st, p, ctx);
        closePrompt(st, p);
      }
      tick(st, ctx);
      return { result: { prompt: p.id, roll: p.roll, outcome: outcomeOf(a, p), canReroll: canReroll(a, p) } };
    }

    if (openPrompts(st).length) return fail('Waiting for a Toughness roll.');
    // A turn ends by itself once nothing is left in it (walk, then attack). A request that says which round
    // it was meant for is refused if that turn is already over, so a late end-turn can't eat the next one.
    if (body.round !== undefined && body.round !== null && Number(body.round) !== st.round) return fail('That turn is already over. It’s round ' + st.round + ' now.');
    var t = st.turn;
    if (!t || t.id !== who || !t.begun) return fail('It isn’t your turn.');
    if (!up(a)) return fail('You can’t act right now.');
    trackMove(st, a, ctx);

    if (action === 'end-turn') { t.done = true; tick(st, ctx); return { result: { ended: true } }; }
    if (action === 'activate') {
      var r0 = activate(st, a, t, body, ctx);
      if (r0.error) return r0;
      tick(st, ctx);
      if (st.turn !== t) r0.turn_over = true;
      return { result: r0 };
    }
    if (!t.standard) {
      if (t.one && t.moved && !t.acted) return fail('Walking used your one action this turn. Step back to where you started to act instead.');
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
      if (atk.range === 'area' || action === 'area') {
        if (atk.range !== 'area') return fail('That isn’t an area attack.', 400);
        var centre = centreOf(st, a, body, ctx);
        if (!centre) return fail('Aim it at someone, or wait for the game to send positions.', 400);
        if (!body.confirm) {
          var look = caughtIn(st, centre, atk.radius_m || CFG.areaM, ctx);
          look.inside.forEach(function (row) { if (spares(st, a, atk, row.id)) row.spared = true; });
          return { result: { preview: true, radius_m: atk.radius_m || CFG.areaM, caught: look.inside, outside: look.outside } };
        }
        useStandard(t, a, ctx);
        if (body.effort) spendEffort(st, a);
        if (!goesOff(st, a, atk, ctx)) res = { fizzled: true };
        else { res = blast(st, a, atk, centre, { trade: body.trade, effort: !!body.effort }, ctx); afterUse(st, a, atk); }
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
          if (target.kind === 'bystander') return fail('You can’t attack bystanders.', 400);
          if (target.kind === 'player' && st.source !== 'pvp') return fail('That’s a teammate.', 400);
          if (atk.range === 'close') {
            var d = metres(posOf(ctx, a), posOf(ctx, target));
            if (d !== null && d > reach + 0.01) return fail(target.name + ' is ' + r1(d) + ' m away. Get within ' + reach + ' m for ' + atk.name + '.', 400);
          }
          targets.push(target);
        }
        var shares = null;
        if (mode === 'split') {
          var whole = Math.max(0, rankNow(atk) + tradeOf(a, body.trade).rank);
          shares = splitShares(whole, targets.length, body.split);
          if (!shares) return fail('Split shares rank ' + whole + ' between ' + targets.length + ' targets, at least 1 each, adding up to no more than ' + whole + '.', 400);
        }
        useStandard(t, a, ctx);
        if (body.effort) spendEffort(st, a);
        if (!goesOff(st, a, atk, ctx)) res = { fizzled: true };
        else {
          // Only the trade and Extra Effort come from the player; everything else about the roll is the site's.
          var opts = { trade: body.trade, effort: !!body.effort };
          if (mode === 'one') res = strike(st, a, atk, targets[0], Object.assign({ single: true }, opts), ctx);
          else {
            var roll = mode === 'split' ? ctx.d20() : undefined;
            res = { mode: mode, results: targets.map(function (x, n) {
              return strike(st, a, atk, x, Object.assign({}, opts, mode === 'split' ? { d20: roll, rank: shares[n], split: true } : { count: targets.length }), ctx);
            }) };
          }
          afterUse(st, a, atk);
        }
      }
    } else if (action === 'clear') {
      var me = posOf(ctx, a);
      if (!me) return fail('Waiting for the game to send positions.', 400);
      var near = each(st, function (b) { var p = posOf(ctx, b); return b.kind === 'bystander' && up(b) && !b.heldBy && p && metres(p, me) <= CFG.clearM; })
        .sort(function (x, y) { return metres(posOf(ctx, x), me) - metres(posOf(ctx, y), me); }).slice(0, CFG.clearMax);
      if (!near.length) return fail('No one free within ' + CFG.clearM + ' m to get clear.', 400);
      useStandard(t, a, ctx);
      near.forEach(function (b) { b.gone = true; b.cleared = true; emit(st, 'cleared', { actor: a.id, target: b.id }, a.name + ' gets ' + b.name + ' clear of the fight.'); });
      res = { cleared: near.map(function (b) { return b.id; }) };
    } else if (action === 'recover') {
      if (a.recovered) return fail('You’ve already caught your breath this fight.');
      var j = a.inj, what = j.staggered ? 'Staggered' : j.bruises ? 'a bruise' : null;
      if (!what) return fail('You have nothing to recover from.', 400);
      useStandard(t, a, ctx);
      a.recovered = true;
      if (j.staggered) j.staggered = false; else j.bruises--;
      emit(st, 'recover', { actor: a.id }, a.name + ' catches their breath and shakes off ' + what + '.');
      res = { recovered: what };
    } else if (action === 'double-move') {
      // The rulebook lets you take a second move in place of your standard action: twice your speed this turn.
      if (t.one) return fail('You only get one action this turn.');
      t.standard = false; t.acted = true;
      // If the first move went on switching a power on, this is the only walk left: from where they did it.
      if (t.pinned) { t.startPos = t.pinned; t.moveFrom = t.pinned; t.pinned = null; } else t.double = true;
      emit(st, 'double_move', { actor: a.id }, a.name + ' gives up their action to keep moving.');
      res = { double: true };
    } else {
      return fail('Unknown action.', 400);
    }
    tick(st, ctx);
    // turn_over: nothing was left to do, so the turn ended with this action.
    if (res && typeof res === 'object' && st.turn !== t) res.turn_over = true;
    return { result: res };
  }
  // Acting after a settled move spends that move for good (no split moves), unless the hero has Move-by
  // Action. Acting first keeps the whole move, and it counts from where they acted.
  function useStandard(t, a, ctx) {
    t.standard = false; t.acted = true;
    if (t.one || (t.moved && !t.moveBy)) { t.move = false; return; }
    t.moveFrom = posOf(ctx, a) || t.moveFrom;
    t.moved = false;
  }
  // Activation: switching a power on takes a move action (the −1 flaw) or the standard action (−2).
  // A Concentration power that dropped comes back on with the standard action.
  function activate(st, a, t, body, ctx) {
    var key = String(body.power || body.attack || '');
    var x = a.attacks.filter(function (k) { return k.key === key; })[0] || (a.parts || []).filter(function (p) { return p.key === key; })[0];
    if (!x) return fail('Pick one of your powers.', 400);
    if (x.on) return fail(x.name + ' is already on.');
    var lasting = key.charAt(0) === 'd';
    if (!x.act && !(lasting && x.conc)) return fail(x.name + (lasting && x.failed ? ' tries again by itself at the start of your turn.' : ' doesn’t need switching on.'), 400);
    var cost = x.act === 1 ? 'move' : 'standard';
    if (cost === 'move' && t.one) {
      if (!t.standard) return fail(t.moved && !t.acted ? 'Walking used your one action this turn.' : 'You’ve used your one action this turn.');
      t.standard = false; t.move = false; t.acted = true;
    } else if (cost === 'move') {
      if (!t.move) return fail('You’ve used your move this turn.');
      if (t.moved) return fail('You’ve already walked this turn, and switching ' + x.name + ' on takes your move.');
      t.move = false; t.pinned = posOf(ctx, a) || t.startPos;
    } else {
      if (!t.standard) return fail(t.one ? 'You’ve used your one action this turn.' : 'You’ve used your standard action this turn.');
      useStandard(t, a, ctx); t.stdOn = x.key;
    }
    if (lasting) switchOn(st, a, x, ctx);
    else { x.on = true; emit(st, 'power_on', { actor: a.id, power: x.key }, a.name + ' switches ' + x.name + ' on.'); }
    return { activated: x.key, on: !!x.on, cost: cost };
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
  function spendEffort(st, a) {
    a.effortRound = st.round;
    a.inj.fatigue++;
    emit(st, 'effort', { actor: a.id }, a.name + ' pushes past their limits (Extra Effort). ' + ['', 'Fatigued.', 'Exhausted.', 'They drop.'][Math.min(3, a.inj.fatigue)]);
    if (a.inj.fatigue >= 3) knockOut(st, a);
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
  // After a failed roll the player may spend a Hero Point once, while the prompt is still open.
  function canReroll(a, p) { return !!(p.open && p.roll && !p.rerolled && a && a.hero > 0); }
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
  // Someone walks in after the fight started: they join at the end of the round.
  function join(st, actor, ctx) {
    st.now = ctx.now;
    var had = st.actors[actor.id];
    if (had && !had.gone) { had.leaving = false; return had; }
    if (had && had.left) {
      // Back again: same injuries as when they walked out.
      had.gone = false; had.left = false; had.leaving = false; had.pending = true;
      emit(st, 'joining', { actor: had.id }, had.name + ' is back and joins at the end of the round.');
      return had;
    }
    actor.pending = true;
    st.actors[actor.id] = actor;
    emit(st, 'joining', { actor: actor.id }, actor.name + ' arrives and joins at the end of the round.');
    return actor;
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
  function addNpc(st, actor, ctx) {
    st.now = ctx.now;
    if (st.actors[actor.id]) return st.actors[actor.id];
    st.actors[actor.id] = actor;
    if (actor.kind !== 'bystander') { actor.pending = true; emit(st, 'joining', { actor: actor.id }, actor.name + ' arrives.'); }
    return actor;
  }
  function stop(st, result, by, ctx) { st.now = ctx.now; finish(st, result, ctx, by); }

  // What the player's window shows. Distances in metres; xy is [east, north] from the viewer.
  function view(st, who, ctx) {
    var me = st.actors[who], mp = me ? posOf(ctx, me) : null, t = st.turn || {};
    function rel(x) {
      var p = posOf(ctx, x); if (!mp || !p) return null;
      return [r1((p[1] - mp[1]) / 100), r1((p[0] - mp[0]) / 100)];
    }
    var order = st.order.map(function (id) {
      var a = st.actors[id];
      return { id: id, name: a.name, kind: a.kind, minion: a.minion, init: a.initRoll, down: !!a.down, gone: !!a.gone, you: id === who };
    });
    var near = each(st, function (x) { return x.kind !== 'bystander' && x.id !== who && present(x) && !x.pending; }).map(function (x) {
      var d = mp && posOf(ctx, x) ? r1(metres(mp, posOf(ctx, x))) : null, toHit = {};
      if (me && up(x)) me.attacks.forEach(function (k) { if (k.ok && k.range !== 'area' && k.range !== 'perception') toHit[k.key] = needToHit(k.bonus - rollPenalty(me), x, k.range !== 'close'); });
      return { id: x.id, name: x.name, kind: x.kind, minion: x.minion, dist_m: d, xy: rel(x), down: !!x.down, holding: x.holding, toHit: toHit };
    }).sort(function (x, y) { return (x.dist_m === null ? 1e6 : x.dist_m) - (y.dist_m === null ? 1e6 : y.dist_m); });
    var bys = each(st, function (b) { return b.kind === 'bystander'; });
    var radar = each(st, function (x) { return present(x) && !x.pending; }).map(function (x) {
      return { id: x.id, kind: x.kind, xy: rel(x), down: !!x.down, held: !!x.heldBy, you: x.id === who };
    }).filter(function (x) { return x.xy; });
    var prompt = openPrompts(st).filter(function (p) { return p.target === who; })[0] || null;
    var out = {
      id: st.id, name: st.name, source: st.source, zone: st.zone, status: st.status, round: st.round, seq: st.seq,
      policy: st.policy,
      turn: t.id ? { id: t.id, name: st.actors[t.id] ? st.actors[t.id].name : '', you: t.id === who && !!t.begun, standard: !!t.standard, move: !!t.move, one: !!t.one, moved: !!t.moved, moveBy: !!t.moveBy, double: !!t.double, walk_m: t.begun && st.actors[t.id] ? (t.pinned ? 0 : walkLimit(st.actors[t.id], t)) : null, ends_in_s: t.begun ? Math.max(0, Math.round((t.deadline - ctx.now) / 1000)) : null, limit_s: t.begun ? CFG.turnMs / 1000 : null } : null,
      waiting: openPrompts(st).length ? 'toughness' : null,
      waitingOn: openPrompts(st).map(function (p) { return p.target; })
        .filter(function (id, i, all) { return st.actors[id] && all.indexOf(id) === i; })
        .map(function (id) { return { id: id, name: st.actors[id].name, you: id === who }; }),
      order: order, near: near, radar: radar,
      bystanders: { standing: bys.filter(up).length, hurt: bys.filter(function (b) { return b.down; }).length, clear: bys.filter(function (b) { return b.cleared; }).length, held: bys.filter(function (b) { return b.heldBy && up(b); }).length },
      prompt: prompt ? { id: prompt.id, type: prompt.type, defense: DEF_NAME[prompt.def || 'tough'], from: prompt.fromName, attack: prompt.attack, rank: prompt.rank, dc: prompt.dc, bonus: resistBonus(me, prompt.def), dodged: prompt.dodged, roll: prompt.roll, canReroll: canReroll(me, prompt), heroPoints: me.hero, ends_in_s: Math.max(0, Math.round((prompt.deadline - ctx.now) / 1000)) } : null,
      end: st.end ? { result: st.end.result, tally: st.end.tally, winner: st.end.winner } : null
    };
    if (me) {
      var j = me.inj;
      out.you = {
        id: me.id, name: me.name, kind: me.kind, down: !!me.down, pending: !!me.pending, leaving: !!me.leaving,
        injury: { bruises: j.bruises, dazed: !!j.dazedNext || !!(t.id === me.id && t.begun && t.dazed), staggered: !!j.staggered, out: !!j.out, dying: !!j.dying, fails: j.fails, dead: !!j.dead, fatigue: j.fatigue },
        defs: { dodge: defenceOf(me, true), parry: defenceOf(me, false), fort: defNow(me, 'fort'), will: defNow(me, 'will'), tough: toughBonus(me) },
        impervious: impNow(me), vulnerable: vulnerable(me),
        heroPoints: me.hero, recovered: !!me.recovered, effortUsed: me.effortRound === st.round,
        // ready: it can be used right now. If not, why says what's stopping it (not built for fights yet,
        // switched off, or faded out). See the attack route's notes for what each field means.
        attacks: me.attacks.map(function (k) {
          var why = !k.ok ? k.why || null : k.act && !k.on ? 'Switch it on first: ' + (k.act === 2 ? 'your standard action.' : 'a move action.') : fadedOut(k) ? 'Faded out. It comes back after an hour’s rest.' : null;
          return {
            key: k.key, name: k.name, from: k.from || null, summary: k.summary || null, bonus: k.bonus, rank: k.rank, rank_now: rankNow(k), range: k.range,
            range_m: k.range_m !== undefined ? k.range_m : k.range === 'close' ? CFG.reachM : null,
            shape: k.shape || (k.range === 'area' ? 'circle' : null), radius_m: k.radius_m,
            max_targets: k.max_targets !== undefined ? k.max_targets : k.range === 'area' ? null : 1,
            spray: !!k.spray, split_max: k.split_max || 0, homing: k.homing || 0, secondary: !!k.secondary, selective: !!k.selective,
            pen: k.pen || 0, crit_on: k.crit_on !== undefined ? k.crit_on : k.range === 'area' || k.range === 'perception' ? null : 20,
            resist: DEF_NAME[k.resist || 'tough'], activate: k.act ? (k.act === 2 ? 'standard' : 'move') : null, on: k.act ? !!k.on : true,
            check: k.check || null, unreliable: !!k.unreliable, tiring: !!k.tiring, fades: !!k.fades, distracting: !!k.distracting,
            unused: k.unused || [], ok: k.ok, ready: !why, why: why
          };
        }),
        // Lasting powers a fight tracks (defenses with Impervious or a flaw). rank_now is what it adds this moment.
        // drops: it is up now and will switch off when this turn ends (Concentration, and the action went elsewhere).
        powers: (me.parts || []).map(function (p) {
          return {
            key: p.key, name: p.name, defense: DEF_NAME[p.def], rank: p.r, rank_now: partNow(p), on: !!p.on, works: p.works !== false,
            impervious: !!p.imp, activate: p.act ? (p.act === 2 ? 'standard' : 'move') : p.conc && !p.on ? 'standard' : null,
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

  // Rest heals one injury a minute, worst first (section 8). Fatigue goes after an hour.
  function heal(inj, minutes) {
    var j = Object.assign(blankInj(), inj || {});
    if (j.dead) return j;
    var n = Math.max(0, Math.floor(minutes));
    if (minutes >= 60) { j.fatigue = 0; j.fades = {}; }        // and faded powers recover (Fades: an hour's rest)
    j.dying = false; j.fails = 0;
    while (n > 0 && (j.out || j.staggered || j.bruises > 0)) {
      if (j.out) j.out = false; else if (j.staggered) j.staggered = false; else j.bruises--;
      n--;
    }
    return j;
  }

  root.ANTH_BATTLE = {
    CFG: CFG, TRADES: TRADES, makePlayer: makePlayer, makeNpc: makeNpc, newFight: newFight, tick: tick, act: act,
    begin: begin, join: join, leave: leave, addNpc: addNpc, stop: stop, view: view, drain: drain, load: load, save: save, heal: heal,
    degreesOf: degreesOf, needToHit: needToHit, metres: metres, checkWalk: checkWalk
  };
})(typeof self !== 'undefined' ? self : globalThis);
