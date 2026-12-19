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
    heroPoints: 1     // Hero Points at the start of a fight
  };
  var TRADES = { accurate: 'Accurate Attack', power: 'Power Attack', allout: 'All-out Attack', defensive: 'Defensive Attack' };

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
  function blankInj() { return { bruises: 0, dazedNext: false, staggered: false, out: false, dying: false, fails: 0, dead: false, fatigue: 0 }; }

  // A player, from their approved sheet (the API works the numbers out with the sheet calculator).
  function makePlayer(o) {
    var inj = Object.assign(blankInj(), o.inj || {});
    inj.dazedNext = false;
    return {
      id: String(o.steamid), kind: 'player', name: o.name || 'Hero', steamid: String(o.steamid), charId: o.charId || null,
      minion: false, initBonus: num(o.init), defs: o.defs, attacks: o.attacks || [], trades: o.trades || {}, moveBy: !!o.moveBy,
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
    t.moveBy = !!a.moveBy && !t.one;
    a.inj.dazedNext = false;
    var slow = a.inj.staggered || a.inj.fatigue >= 1;
    t.walkM = slow ? CFG.walkM / 2 : CFG.walkM;
    emit(st, 'turn', { actor: a.id, move: true, one: t.one, moveBy: t.moveBy, speed: slow ? 'half' : 'full', walk_m: t.walkM }, null);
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
      var from = t.startPos, limit = walkLimit(a, t);
      if (!from || flat(p, from) <= limit + CFG.walkSlackM) { keep[id] = p; continue; }
      back[id] = flat(was, from) <= limit + CFG.walkSlackM ? was : from;
      why[id] = 'You went ' + r1(flat(p, from)) + ' m from where your turn began. You can go ' + limit + ' m' + (t.double ? ' (twice your walk)' : '') + '.';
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
      players[a.id] = { charId: a.charId, inj: { bruises: j.bruises, staggered: j.staggered, out: j.out, dying: j.dying, dead: j.dead, fatigue: j.fatigue } };
    });
    st.end = { result: result, tally: tally, winner: winner, by: by || null, at: ctx.now, players: players };
    var words = { stopped: 'The villains are stopped.', escaped: 'The heroes are gone; the villains get away.', heroes_down: 'Every hero is down.',
      pvp: winner ? st.actors[winner].name + ' is the last one standing.' : 'Nobody is left standing.', staff_ended: 'Staff ended the fight.', aborted: 'The fight was called off.' };
    emit(st, 'end', { result: result, tally: tally, winner: winner },
      (words[result] || 'The fight is over.') + (by_.length ? ' Bystanders: ' + tally.safe + ' safe, ' + tally.clear + ' got clear, ' + tally.hurt + ' hurt.' : ''));
  }

  /* ---------- rolls ---------- */
  function toughBonus(a) { return a.defs.tough - a.inj.bruises - (a.inj.fatigue >= 2 ? 2 : 0); }
  function rollPenalty(a) { return a.inj.fatigue >= 2 ? 2 : 0; }
  // Each 5 you miss by is one more degree of failure; a natural 20 counts one degree better.
  function degreesOf(total, dc, nat20) {
    var d = total >= dc ? 0 : 1 + Math.floor((dc - total) / 5);
    if (nat20 && d > 0) d--;
    return d;
  }
  function defenceOf(target, ranged) {
    var d = ranged ? target.defs.dodge : target.defs.parry;
    return d + (target.tradeDef || 0);
  }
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
    var d = ctx.d20(), total = d + a.defs.fort;
    var text = a.name + ' fights to stay alive: ' + d + ' ' + signed(a.defs.fort) + ' = ' + total + ' against 15. ';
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
      id: id, type: 'toughness', target: target.id, from: o.from, fromName: o.fromName, attack: o.attack, rank: o.rank, dc: 15 + o.rank,
      dodged: !!o.dodged, roll: null, rerolled: false, deadline: ctx.now + CFG.promptMs, open: true
    };
    return st.prompts[id];
  }
  function rollPrompt(st, p, ctx) {
    var a = st.actors[p.target], d = ctx.d20(), b = toughBonus(a), total = d + b;
    p.roll = { d20: d, bonus: b, total: total, dc: p.dc, degrees: degreesOf(total, p.dc, d === 20) };
    emit(st, 'tough', { target: a.id }, a.name + ' rolls Toughness: ' + d + ' ' + signed(b) + ' = ' + total + ' against ' + p.dc + '.');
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
  function resist(st, target, rank, ctx, o) {
    if (target.kind === 'player') return askToughness(st, target, { from: o.from, fromName: o.fromName, attack: o.attack, rank: rank, dodged: o.dodged }, ctx);
    var d = ctx.d20(), b = toughBonus(target), total = d + b, dc = 15 + rank;
    emit(st, 'tough', { target: target.id }, target.name + ' rolls Toughness: ' + d + ' ' + signed(b) + ' = ' + total + ' against ' + dc + '.');
    injure(st, target, degreesOf(total, dc, d === 20));
    return null;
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

  // One attack against one target. Returns what happened, or { error }.
  function strike(st, a, atk, target, o, ctx) {
    var ranged = atk.range !== 'close', tr = tradeOf(a, o.trade);
    var rank = Math.max(0, atk.rank + tr.rank), effort = o.effort ? 2 : 0;
    if (tr.def) a.tradeDef = tr.def;
    var res = { target: target.id, attack: atk.name };
    if (atk.range === 'perception') {
      emit(st, 'attack', { actor: a.id, target: target.id, hit: true }, a.name + ' uses ' + atk.name + ' on ' + target.name + '. No roll needed: it lands.');
      res.hit = true; res.prompt = resist(st, target, rank, ctx, { from: a.id, fromName: a.name, attack: atk.name }); return res;
    }
    var d = ctx.d20(), bonus = atk.bonus + tr.hit + effort - rollPenalty(a), total = d + bonus;
    var dc = 10 + defenceOf(target, ranged);
    var hit = d === 20 || (d !== 1 && total >= dc), crit = d === 20 && total >= dc;
    if (crit) rank += 5;
    var line = a.name + ' ' + (ranged ? 'fires ' : 'swings ') + atk.name + ' at ' + target.name + (tr.label ? ' (' + tr.label + ')' : '') + ': ' +
      d + ' ' + signed(bonus) + ' = ' + total + ' against ' + dc + '. ';
    res.roll = { d20: d, bonus: bonus, total: total, dc: dc, hit: hit, crit: crit };
    if (hit) {
      emit(st, 'attack', { actor: a.id, target: target.id, hit: true, crit: crit }, line + (crit ? 'Critical hit: rank ' + rank + '.' : 'Hit.'));
      res.prompt = resist(st, target, rank, ctx, { from: a.id, fromName: a.name, attack: atk.name });
    } else {
      emit(st, 'miss', { actor: a.id, target: target.id }, line + (d === 1 ? 'A natural 1: miss.' : 'Miss.'));
      if (ranged && st.policy.stray && dc - total >= CFG.strayMiss) res.stray = stray(st, a, atk, target, rank, ctx);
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
    resist(st, pick, rank, ctx, { from: a.id, fromName: a.name, attack: atk.name });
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
  function blast(st, a, atk, centre, o, ctx) {
    var tr = tradeOf(a, o.trade), rank = Math.max(0, atk.rank + tr.rank + (o.effort ? 1 : 0));
    var radius = atk.radius_m || CFG.areaM, c = caughtIn(st, centre, radius, ctx);
    emit(st, 'area', { actor: a.id, at: centre, radius_m: radius }, a.name + ' unleashes ' + atk.name + ' (rank ' + rank + ', ' + radius + ' m).');
    c.inside.forEach(function (row) {
      var x = st.actors[row.id];
      if (!x || x.gone || x.pending || x.inj.dead) return;
      if (x.down && (x.minion || x.kind === 'bystander')) return;   // already out of it
      if (x.down) {
        // Someone already down can't dive clear: the blast hits them at full rank.
        emit(st, 'dive', { target: x.id, clear: false }, x.name + ' is down and can’t dive clear.');
        resist(st, x, rank, ctx, { from: a.id, fromName: a.name, attack: atk.name, dodged: false });
        return;
      }
      var d = ctx.d20(), total = d + x.defs.dodge, dc = 10 + rank, dodged = total >= dc, r = dodged ? Math.floor(rank / 2) : rank;
      emit(st, 'dive', { target: x.id, clear: dodged }, x.name + (dodged ? ' dives clear (' + total + ' against ' + dc + '): half, rank ' + r + '.' : ' is caught (' + total + ' against ' + dc + ').'));
      resist(st, x, r, ctx, { from: a.id, fromName: a.name, attack: atk.name, dodged: dodged });
    });
    return { caught: c.inside.map(function (r) { return r.id; }) };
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
        var d = ctx.d20(), shown = d <= 10 ? d + 10 : d, b = toughBonus(a), total = shown + b;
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
    var t = st.turn;
    if (!t || t.id !== who || !t.begun) return fail('It isn’t your turn.');
    if (!up(a)) return fail('You can’t act right now.');
    trackMove(st, a, ctx);

    if (action === 'end-turn') { t.done = true; tick(st, ctx); return { result: { ended: true } }; }
    if (!t.standard) {
      if (t.one && t.moved && !t.acted) return fail('Walking used your one action this turn. Step back to where you started to act instead.');
      return fail(t.one ? 'You’ve used your one action this turn.' : 'You’ve used your standard action this turn.');
    }

    var res;
    if (action === 'attack' || action === 'area') {
      var atk = a.attacks.filter(function (x) { return x.key === body.attack; })[0];
      if (!atk) return fail('Pick one of your attacks.', 400);
      if (!atk.ok) return fail(atk.why || 'The battler can’t resolve that attack yet.', 400);
      if (body.effort && a.effortRound === st.round) return fail('You’ve already used Extra Effort this turn.');
      if (atk.range === 'area' || action === 'area') {
        if (atk.range !== 'area') return fail('That isn’t an area attack.', 400);
        var centre = centreOf(st, a, body, ctx);
        if (!centre) return fail('Aim it at someone, or wait for the game to send positions.', 400);
        if (!body.confirm) return { result: { preview: true, radius_m: atk.radius_m || CFG.areaM, caught: caughtIn(st, centre, atk.radius_m || CFG.areaM, ctx).inside, outside: caughtIn(st, centre, atk.radius_m || CFG.areaM, ctx).outside } };
        useStandard(t, a, ctx);
        if (body.effort) spendEffort(st, a);
        res = blast(st, a, atk, centre, body, ctx);
      } else {
        var target = st.actors[body.target];
        if (!target || !up(target)) return fail('Pick someone who’s still standing.', 400);
        if (target.id === a.id) return fail('Pick someone else.', 400);
        if (target.kind === 'bystander') return fail('You can’t attack bystanders.', 400);
        if (target.kind === 'player' && st.source !== 'pvp') return fail('That’s a teammate.', 400);
        if (atk.range === 'close') {
          var d = metres(posOf(ctx, a), posOf(ctx, target));
          if (d !== null && d > CFG.reachM) return fail(target.name + ' is ' + r1(d) + ' m away. Get within ' + CFG.reachM + ' m for a close attack.', 400);
        }
        useStandard(t, a, ctx);
        if (body.effort) spendEffort(st, a);
        res = strike(st, a, atk, target, body, ctx);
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
      t.standard = false; t.acted = true; t.double = true;
      emit(st, 'double_move', { actor: a.id }, a.name + ' gives up their action to keep moving.');
      res = { double: true };
    } else {
      return fail('Unknown action.', 400);
    }
    tick(st, ctx);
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
  function spendEffort(st, a) {
    a.effortRound = st.round;
    a.inj.fatigue++;
    emit(st, 'effort', { actor: a.id }, a.name + ' pushes past their limits (Extra Effort). ' + ['', 'Fatigued.', 'Exhausted.', 'They drop.'][Math.min(3, a.inj.fatigue)]);
    if (a.inj.fatigue >= 3) knockOut(st, a);
  }
  // Where a blast lands: on someone, or a spot given in metres east and north of you.
  function centreOf(st, a, body, ctx) {
    if (body.center && st.actors[body.center]) return posOf(ctx, st.actors[body.center]);
    var me = posOf(ctx, a);
    if (me && Array.isArray(body.at) && body.at.length >= 2) return [me[0] + num(body.at[1]) * 100, me[1] + num(body.at[0]) * 100, num(me[2])];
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
      if (me && up(x)) me.attacks.forEach(function (k) { if (k.ok && k.range !== 'area' && k.range !== 'perception') toHit[k.key] = needToHit(k.bonus, x, k.range !== 'close'); });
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
      turn: t.id ? { id: t.id, name: st.actors[t.id] ? st.actors[t.id].name : '', you: t.id === who && !!t.begun, standard: !!t.standard, move: !!t.move, one: !!t.one, moved: !!t.moved, moveBy: !!t.moveBy, double: !!t.double, walk_m: t.begun && st.actors[t.id] ? walkLimit(st.actors[t.id], t) : null, ends_in_s: t.begun ? Math.max(0, Math.round((t.deadline - ctx.now) / 1000)) : null } : null,
      waiting: openPrompts(st).length ? 'toughness' : null,
      waitingOn: openPrompts(st).map(function (p) { return p.target; })
        .filter(function (id, i, all) { return st.actors[id] && all.indexOf(id) === i; })
        .map(function (id) { return { id: id, name: st.actors[id].name, you: id === who }; }),
      order: order, near: near, radar: radar,
      bystanders: { standing: bys.filter(up).length, hurt: bys.filter(function (b) { return b.down; }).length, clear: bys.filter(function (b) { return b.cleared; }).length, held: bys.filter(function (b) { return b.heldBy && up(b); }).length },
      prompt: prompt ? { id: prompt.id, type: prompt.type, from: prompt.fromName, attack: prompt.attack, rank: prompt.rank, dc: prompt.dc, bonus: toughBonus(me), dodged: prompt.dodged, roll: prompt.roll, canReroll: canReroll(me, prompt), heroPoints: me.hero, ends_in_s: Math.max(0, Math.round((prompt.deadline - ctx.now) / 1000)) } : null,
      end: st.end ? { result: st.end.result, tally: st.end.tally, winner: st.end.winner } : null
    };
    if (me) {
      var j = me.inj;
      out.you = {
        id: me.id, name: me.name, kind: me.kind, down: !!me.down, pending: !!me.pending, leaving: !!me.leaving,
        injury: { bruises: j.bruises, dazed: !!j.dazedNext, staggered: !!j.staggered, out: !!j.out, dying: !!j.dying, fails: j.fails, dead: !!j.dead, fatigue: j.fatigue },
        defs: { dodge: me.defs.dodge + (me.tradeDef || 0), parry: me.defs.parry + (me.tradeDef || 0), fort: me.defs.fort, will: me.defs.will, tough: toughBonus(me) },
        heroPoints: me.hero, recovered: !!me.recovered, effortUsed: me.effortRound === st.round,
        attacks: me.attacks.map(function (k) { return {
          key: k.key, name: k.name, from: k.from || null, summary: k.summary || null, bonus: k.bonus, rank: k.rank, range: k.range, range_m: k.range_m !== undefined ? k.range_m : k.range === 'close' ? CFG.reachM : null,
          shape: k.shape || (k.range === 'area' ? 'circle' : null), radius_m: k.radius_m, max_targets: k.max_targets !== undefined ? k.max_targets : k.range === 'area' ? null : 1, unused: k.unused || [], ok: k.ok, why: k.why || null
        }; }),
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
    if (minutes >= 60) j.fatigue = 0;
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
