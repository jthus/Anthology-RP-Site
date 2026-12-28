/* Anthology RP: spending the points a hero earns in play.
   A purchase is a list of steps ("ops"). Every step only ever adds to an approved sheet; nothing on it moves or
   comes off. The page (js/grow.js) uses this file to show what fits, and the site's API uses it to do it.

   {t:'ab', k:'fgt', n:1}            ranks of an ability
   {t:'def', k:'dodge', n:1}         ranks of a defense
   {t:'sk', n:'Stealth', r:2}        ranks of a skill
   {t:'spec', n:'Expertise', s:'Law', r:2}   ranks of a skill that names what it covers; new or already there
   {t:'adv', n:'Evasion', r:1, note, atk}    a new advantage, or more ranks of one. For Precise Attack note says what the rank ignores
   {t:'gear', n:'Knife'}             an item. The Equipment advantage goes up when it's needed
   {t:'pow', id, n:1}                ranks of a power already on the sheet
   {t:'extra', id, n:'Subtle', v, c, def}    an extra on one of those powers       -> staff read it first
   {t:'pick', id, k:'infra', n:1, note}      one more sense for Senses, one more way to move for Movement, or one more thing for
                                             Concealment to hide from -> staff read it first
   {t:'new', p:{n, name, look, r, ...}}      a brand-new power, like the builder's -> staff read it first */
(function (root) {
  'use strict';
  var S = root.ANTH_SHEET;
  var MAX_OPS = 40;

  function num(v, d) { v = Number(v); return isFinite(v) ? v : (d || 0); }
  function int(v, lo, hi) { return Math.max(lo, Math.min(hi, Math.floor(num(v, lo)))); }
  function text(v, n) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n); }
  function find(list, n) { return (list || []).filter(function (x) { return x.n === n; })[0]; }
  function copy(x) { return JSON.parse(JSON.stringify(x)); }
  function ranksOf(n) { return (root.ANTH_RANKS || {})[n]; }
  function rankMax(n) { var d = ranksOf(n); return (d && (d.max || (d.steps && d.steps[d.steps.length - 1]))) || 20; }
  function firstRank(n) { var d = ranksOf(n); return d && d.steps ? d.steps[0] : 1; }
  // The rank after this one: a few powers only come in set steps. 0 when there's nothing higher.
  function nextRank(n, r) {
    var d = ranksOf(n), s = d && d.steps;
    if (s) return s.filter(function (k) { return k > r; })[0] || 0;
    return r + 1 <= rankMax(n) ? r + 1 : 0;
  }
  function pid(p, j) { return String(p.id || 'i' + j); }
  function powerBy(ch, id) { return (ch.powers || []).filter(function (p, j) { return pid(p, j) === String(id); })[0]; }
  var labelOf = function (p) { return p.name || p.n; };
  var needsStaff = function (o) { return o.t === 'extra' || o.t === 'new' || o.t === 'pick'; };
  function no(msg) { throw { no: msg }; }

  // An extra or flaw from outside, checked against the season's list.
  function cleanMod(m, rules, kinds) {
    var md = find(rules.mods, m && m.n);
    if (!md || kinds.indexOf(md.k) < 0) no('There’s no ' + (kinds.length > 1 ? 'extra or flaw' : 'extra') + ' called that.');
    var mm = S.modModel(md), v = num(m.v, mm.opts[0]);
    if (mm.opts.indexOf(v) < 0) no(md.n + ' doesn’t come in that size.');
    var out = { n: md.n, v: v, c: mm.each ? int(m.c, 1, 20) : 1, note: text(m.note, 60) };
    if (md.n === 'Alternate Resistance') out.def = ['Dodge', 'Fortitude', 'Will', 'Toughness'].indexOf(m.def) >= 0 ? m.def : '';
    if (md.n === 'Check Required') out.skill = text(m.skill, 60);
    return out;
  }
  // Everything Enhanced Trait can boost, as [key, name].
  function traits(ch, rules) {
    return S.ABIL.map(function (a) { return ['ab:' + a[0], a[1]]; })
      .concat(S.DEFS.filter(function (d) { return d[0] !== 'tough'; }).map(function (d) { return ['def:' + d[0], d[1]]; }))
      .concat(rules.skills.filter(function (s) { return !S.SPECIALIZED[s.n]; }).map(function (s) { return ['sk:' + s.n, s.n]; }))
      .concat((ch.spec || []).filter(function (s) { return s.s; }).map(function (s) { return ['sk:' + s.n + ': ' + s.s, s.n + ': ' + s.s]; }));
  }
  // A combat skill bought for an attack by name is used with that attack, unless it already uses another.
  function link(ch, rules, skill, s) {
    var far = skill === 'Ranged Combat';
    S.compute(ch, rules).attacks.forEach(function (a) {
      if (a.noRoll || !!a.ranged !== far || a.name.toLowerCase() !== s.toLowerCase()) return;
      if (a.name === 'Unarmed' && !a.item && !a.power) { if (!ch.unarmed) ch.unarmed = s; return; }
      if (a.item) { ch.gearSpec = ch.gearSpec || {}; if (!ch.gearSpec[a.item]) ch.gearSpec[a.item] = s; return; }
      ch.powers.forEach(function (p) { if (p.n === a.power && labelOf(p) === a.name && !p.spec) p.spec = s; });
    });
  }
  function fixedPrice(kind) { return kind === 'form' || kind === 'total'; }
  // A brand-new power, field by field, the way the builder would have made it.
  function cleanPower(p, ch, rules) {
    var x = find(rules.powers, p && p.n);
    if (!x) no('There’s no power called that.');
    if (S.PARKED[x.n]) no(x.n + ' isn’t available yet.');
    var m = S.powerModel(x), out = { id: '', n: x.n, name: text(p.name, 32), look: text(p.look, 300), r: 1, mods: [] }, d = ranksOf(x.n);
    if (!fixedPrice(m.kind)) {
      out.r = int(p.r, 1, rankMax(x.n));
      if (d && d.steps && !S.byPicks(x.n) && d.steps.indexOf(out.r) < 0) no(x.n + ' doesn’t come at that rank.');
    }
    if (m.prMax && !m.byStr) out.pr = int(p.pr, m.prMin, m.prMax);
    if (m.totals && m.totals.length > 1) out.tot = m.totals.indexOf(num(p.tot)) >= 0 ? num(p.tot) : m.totals[0];
    if (m.kind === 'trait' || x.n === 'Energy Absorption') {
      out.trait = text(p.trait, 80);
      if (!traits(ch, rules).some(function (t) { return t[0] === out.trait; })) no('Choose which trait ' + x.n + ' boosts.');
    }
    if (m.kind === 'form') { out.formPts = int(p.formPts, 0, 150); out.act = p.act === 'std' ? 'std' : 'move'; }
    S.asksOf(p).forEach(function (a) { out[a.k] = a.value; });         // what some attacks have to be told first (a wrong answer counts as none)
    if (S.byPicks(x.n)) {                                              // its rank follows what's picked for it
      S.picksOf(p).forEach(function (y) { if (!y.now) return; S.setPick(out, y.k, y.now); if (y.ask) S.setNote(out, y.k, text(y.note, 60)); });
      out.r = Math.max(1, S.pickRanks(out));
    }
    if (x.n === 'Damage') out.str = p.str !== false;
    if (p.spec) out.spec = text(p.spec, 60);
    (Array.isArray(p.mods) ? p.mods.slice(0, 12) : []).forEach(function (y) {
      var c = cleanMod(y, rules, ['extra', 'flaw']);
      if (find(out.mods, c.n)) no(c.n + ' is on it twice.');
      if (fixedPrice(m.kind) && S.modModel(find(rules.mods, c.n)).per === 'rank') no(x.n + ' has a set price, so ' + c.n + ' can’t go on it.');
      out.mods.push(c);
    });
    // Attacks are told apart by name, so two powers can't share one.
    var nm = labelOf(out).toLowerCase();
    if ((ch.powers || []).some(function (q) { return labelOf(q).toLowerCase() === nm; })) no('You already have a power called ' + labelOf(out) + '. Give this one its own name.');
    var used = {}; (ch.powers || []).forEach(function (q, j) { used[pid(q, j)] = 1; });
    var k = 1; while (used['g' + k]) k++;
    out.id = 'g' + k;
    return out;
  }

  // The advantages open to a human: the ones their pages offer, and fighting and shooting.
  function humanCan(n) { var H = root.ANTH_HUMAN; return !!H && (!!H.HITS[n] || H.ADV.some(function (a) { return a[0] === n; })); }
  // One step, done to the sheet in place. Answers with how the log puts it.
  function step(ch, o, rules) {
    var i, x, a, r, was, k;
    if (ch.kind === 'human') {
      if (o.t === 'pow' || needsStaff(o)) no('Humans don’t have powers.');
      if (o.t === 'gear') no('Your character gets what they carry in the city, not with points.');
      if (o.t === 'adv' && !humanCan(o.n)) no(o.n + ' isn’t something a human can pick.');
      if (o.t === 'spec' && o.n !== 'Expertise') no('A human’s fighting and shooting go up with Close Attack and Ranged Attack.');
    }
    if (o.t === 'ab') {
      a = S.ABIL.filter(function (b) { return b[0] === o.k; })[0]; if (!a) no('There’s no ability called that.');
      was = num(ch.ab[o.k]); ch.ab[o.k] = was + int(o.n, 1, 20);
      return a[1] + ' ' + was + ' to ' + ch.ab[o.k];
    }
    if (o.t === 'def') {
      a = S.DEFS.filter(function (b) { return b[0] === o.k && b[0] !== 'tough'; })[0]; if (!a) no('There’s no defense called that to buy.');
      was = S.compute(ch, rules).defs[o.k]; r = int(o.n, 1, 20); ch.def[o.k] = num(ch.def[o.k]) + r;
      return a[1] + ' ' + was + ' to ' + (was + r);
    }
    if (o.t === 'sk' || o.t === 'spec') {
      x = find(rules.skills, o.n); if (!x || !!S.SPECIALIZED[o.n] !== (o.t === 'spec')) no('There’s no skill called that.');
      r = int(o.r, 1, 40);
      if (o.t === 'sk') ch.sk[o.n] = Math.max(0, num(ch.sk[o.n])) + r;
      else {
        k = text(o.s, 40); if (!k) no('Name what the ' + o.n + ' covers.');
        a = ch.spec.filter(function (y) { return y.n === o.n && String(y.s || '').toLowerCase() === k.toLowerCase(); })[0];
        if (a) { a.r = Math.max(0, num(a.r)) + r; k = a.s; } else { ch.spec.push({ n: o.n, s: k, r: r }); if (o.n !== 'Expertise') link(ch, rules, o.n, k); }
      }
      a = S.compute(ch, rules).skills.filter(function (y) { return y.n === o.n && (o.t === 'sk' ? y.s === undefined : y.s === k); })[0];
      was = o.n + (o.t === 'spec' ? ' (' + k + ')' : '');
      return a.r === r ? was + ', trained: ' + sign(a.total) : was + ' ' + sign(a.total - r) + ' to ' + sign(a.total);
    }
    if (o.t === 'adv') {
      x = find(rules.advantages, o.n); if (!x) no('There’s no advantage called that.');
      if (S.PARKED[o.n]) no(o.n + ' isn’t available yet.');
      if (o.n === 'Equipment') no('Pick the gear you want, and Equipment is added for you.');
      a = find(ch.adv, o.n); r = x.ranked ? int(o.r, 1, 20) : 1;
      if (a && !x.ranked) no('You already have ' + o.n + '.');
      k = o.n === 'Precise Attack' ? text(o.note, 60) : '';            // each rank of it ignores something of its own
      if (k && S.preciseOf(a).indexOf(k) >= 0) no('Your Precise Attack already ignores that.');
      if (a) {
        was = Math.max(1, num(a.r, 1)); a.r = was + r; if (o.atk && !a.atk) a.atk = text(o.atk, 60);
        if (k) a.note = [a.note, k].filter(Boolean).join(', ');
        return o.n + ' ' + was + ' to ' + a.r + (k ? ': ' + k : '');
      }
      a = { n: o.n, r: r, note: text(o.note, 60) }; if (o.atk) a.atk = text(o.atk, 60);
      ch.adv.push(a);
      return o.n + (r > 1 ? ' ' + r : '') + (k ? ': ' + k : '');
    }
    if (o.t === 'gear') {
      x = find(rules.gear, o.n); if (!x) no('There’s no gear called that.');
      if (x.offered === false) no('Staff aren’t offering ' + o.n + ' any more.');
      if (find(ch.gear, o.n)) no('You already have that.');
      ch.gear.push({ n: o.n, note: '' });
      r = Math.ceil(S.compute(ch, rules).ep.spent / 5); a = find(ch.adv, 'Equipment');
      if (a) a.r = Math.max(num(a.r, 1), r); else if (r) ch.adv.push({ n: 'Equipment', r: r, note: '' });
      return o.n;
    }
    if (o.t === 'pow') {
      a = powerBy(ch, o.id); if (!a) no('That power isn’t on your sheet.');
      x = find(rules.powers, a.n); if (!x || fixedPrice(S.powerModel(x).kind)) no(labelOf(a) + ' has a set price, not ranks.');
      if (S.byPicks(a.n)) no((S.LISTS[a.n] ? S.LISTS[a.n].more : 'To hide from more') + ', choose “An extra” below.');
      was = num(a.r, 1);
      for (i = int(o.n, 1, 20); i > 0; i--) { r = nextRank(a.n, num(a.r, 1)); if (!r) no(labelOf(a) + ' can’t go any higher.'); a.r = r; }
      return labelOf(a) + ', rank ' + was + ' to ' + a.r;
    }
    if (o.t === 'extra') {
      a = powerBy(ch, o.id); if (!a) no('That power isn’t on your sheet.');
      k = cleanMod(o, rules, ['extra']); x = find(rules.powers, a.n);
      var mm = S.modModel(find(rules.mods, k.n)); a.mods = a.mods || []; r = find(a.mods, k.n);
      if (x && fixedPrice(S.powerModel(x).kind) && mm.per === 'rank') no(labelOf(a) + ' has a set price, so ' + k.n + ' can’t go on it.');
      if (r && mm.each) r.c = Math.max(1, num(r.c, 1)) + k.c;
      else if (r && k.v > num(r.v, mm.opts[0])) r.v = k.v;
      else if (r) no(labelOf(a) + ' already has ' + k.n + '.');
      else a.mods.push(k);
      return labelOf(a) + ': ' + k.n + (r && mm.each ? ' ' + r.c : k.c > 1 ? ' ' + k.c : '');
    }
    if (o.t === 'pick') {
      a = powerBy(ch, o.id); if (!a) no('That power isn’t on your sheet.');
      x = S.byPicks(a.n) ? S.picksOf(a).filter(function (y) { return y.k === o.k; })[0] : null; if (!x) no('There’s nothing called that to add to ' + labelOf(a) + '.');
      // One from before its ranks were picked one by one says only how many there are.
      if (!S.pickRanks(a)) no('Your ' + labelOf(a) + ' doesn’t say what its ranks are for yet. Ask staff to open your sheet, and pick them in the builder.');
      r = int(o.n, 1, 20); if (x.now + r > x.most) no(labelOf(a) + (x.now ? ' already has that.' : ' can’t have that many.'));
      S.setPick(a, o.k, x.now + r);
      k = S.picksOf(a).filter(function (y) { return y.k === o.k; })[0];
      if (k.ask) {
        var words = text(o.note, 60);
        if (!words) no(o.k === 'other' ? 'Say what the sense is.' : 'Fill in “' + k.ask + '” first.');
        // Somewhere to travel to is written anew, because another rank reaches further. The rest add up: places, senses, trails.
        S.setNote(a, o.k, (o.k === 'dimension' || o.k === 'time' ? [words] : [k.note, words]).filter(Boolean).join(', '));
      }
      return labelOf(a) + ': ' + (a.n === 'Concealment' ? 'hides you from ' + k.says : o.k === 'other' ? text(o.note, 60) + (r > 1 ? ' (' + r + ' ranks)' : '') : k.n + (k.now > 1 ? ' ' + k.now : '') + (k.ask ? ' (' + text(o.note, 60) + ')' : ''));
    }
    if (o.t === 'new') {
      k = cleanPower(o.p, ch, rules); ch.powers.push(k);
      return labelOf(k) + (k.name ? ' (' + k.n + (fixedPrice(S.powerModel(find(rules.powers, k.n)).kind) ? '' : ' ' + k.r) + ')' : fixedPrice(S.powerModel(find(rules.powers, k.n)).kind) ? '' : ' ' + k.r);
    }
    no('That isn’t something points can buy.');
  }
  function sign(n) { return (n < 0 ? '−' : '+') + Math.abs(n); }

  // What a sheet would get wrong that it doesn't get wrong now. Points are counted apart.
  function broken(before, after) {
    var had = {}; before.issues.forEach(function (i) { had[i.msg] = 1; });
    return after.issues.filter(function (i) { return (i.lvl === 'err' || i.lvl === 'todo') && i.step !== 'points' && !had[i.msg]; });
  }

  /* Try a purchase. Gives { sheet, lines:[{t, cost, staff, op}], cost, cs } or { error, key }.
     The sheet that comes in isn't touched. */
  function buy(sheet, ops, rules) {
    if (!Array.isArray(ops) || !ops.length) return { error: 'Pick something first.' };
    if (ops.length > MAX_OPS) return { error: 'That’s too much at once.' };
    var ch = copy(sheet), was = S.compute(ch, rules), first = was, lines = [], bad;
    ['spec', 'adv', 'powers', 'gear'].forEach(function (k) { if (!Array.isArray(ch[k])) ch[k] = []; });
    ['ab', 'def', 'sk'].forEach(function (k) { if (!ch[k] || typeof ch[k] !== 'object') ch[k] = {}; });
    try {
      ops.forEach(function (o) {
        if (!o || typeof o !== 'object') no('That isn’t something points can buy.');
        var t = step(ch, o, rules), now = S.compute(ch, rules);
        lines.push({ t: t, cost: now.spent.total - was.spent.total, staff: needsStaff(o), op: o, pid: o.t === 'new' ? ch.powers[ch.powers.length - 1].id : o.id });
        was = now;
      });
    } catch (e) { if (e && e.no) return { error: e.no }; throw e; }
    bad = broken(first, was)[0];
    if (bad) return { error: bad.msg, key: bad.key || '' };
    if (was.spent.total < first.spent.total) return { error: 'That would give points back, and spent points stay spent.' };
    return { sheet: ch, lines: lines, cost: was.spent.total - first.spent.total, cs: was };
  }

  // The limit a purchase ran into, for the player.
  var CAPS = { 'cap:dodge': 'Dodge and Toughness are', 'cap:parry': 'Parry and Toughness are', 'cap:will': 'Fortitude and Will are' };
  function whyFull(res, own, level, top) {
    var k = String(res.key || ''), more = level < top ? ' There’s room again at level ' + (level + 1) + '.' : '';
    if (!k) return res.error;
    if (k === 'max') return 'This is as high as it goes.';
    if (k === own) return 'Full.' + (more || ' That’s the top this season.');
    if (CAPS[k]) return CAPS[k] + ' full.' + more;
    if (k.indexOf('cap:atk:') === 0) return k.slice(8) + ' is full.' + more;
    if (k.indexOf('cap:sk:') === 0) return k.slice(7) + ' is full.' + more;
    return 'Full.' + more;
  }

  /* Everything on a sheet that can go up, one click at a time. `sheet` already holds what has been picked so far.
     Each row: { id, group, n, price, now, next, cost, op, ok, why, note }. */
  function rows(sheet, rules, left, level, top) {
    var cs = S.compute(sheet, rules), CAP = cs.pl * 2, out = [], d = cs.defs, tough = d.tough + cs.bullets;
    function add(id, group, n, price, now, op, own, say, nextOf) {
      var t = buy(sheet, [op], rules), row = { id: id, group: group, n: n, price: price, now: now, op: op, cost: t.error ? 0 : t.cost, ok: false, full: false, note: say };
      if (t.error) { row.full = true; row.note = whyFull(t, own, level, top); }
      else { row.next = nextOf(t.cs, t.sheet); row.ok = t.cost <= left; row.short = !row.ok; }
      out.push(row);
    }
    (sheet.powers || []).forEach(function (p, j) {
      var x = find(rules.powers, p.n); if (!x || fixedPrice(S.powerModel(x).kind)) return;
      var a = cs.attacks.filter(function (y) { return y.power === p.n && y.name === labelOf(p); })[0], r = num(p.r, 1), pr = cs.powers[j];
      var say = a ? (a.noRoll ? 'Never misses: rank ' + a.effRank + ' of ' + cs.pl : 'Accuracy and power: ' + (a.bonus + a.effRank) + ' of ' + CAP) : p.name ? p.n : '';
      add('pow:' + pid(p, j), 'Powers', labelOf(p), pr && pr.per >= 1 ? points(pr.per) + ' a rank' : 'Several ranks a point', r, { t: 'pow', id: pid(p, j), n: 1 }, a ? 'cap:atk:' + a.name : '', say, function (c, s) { return s.powers[j].r; });
    });
    S.DEFS.forEach(function (b) {
      if (b[0] === 'tough') return;
      var pair = b[0] === 'dodge' ? 'Dodge and Toughness: ' + (d.dodge + tough) : b[0] === 'parry' ? 'Parry and Toughness: ' + (d.parry + tough) : 'Fortitude and Will: ' + (d.fort + d.will);
      add('def:' + b[0], 'Defenses', b[1], '1 point a rank', d[b[0]], { t: 'def', k: b[0], n: 1 }, b[0] === 'dodge' ? 'cap:dodge' : b[0] === 'parry' ? 'cap:parry' : 'cap:will', pair + ' of ' + CAP, function (c) { return c.defs[b[0]]; });
    });
    S.ABIL.forEach(function (b) {
      add('ab:' + b[0], 'Abilities', b[1], '2 points a rank', cs.ab[b[0]], { t: 'ab', k: b[0], n: 1 }, '', ABIL_NOTE[b[0]], function (c) { return c.ab[b[0]]; });
    });
    cs.skills.forEach(function (s) {
      if (!(s.r > 0)) return;
      var spec = s.s !== undefined, room = cs.skTop - s.total, op = spec ? { t: 'spec', n: s.n, s: s.s, r: 2 } : { t: 'sk', n: s.n, r: 2 };
      if (spec && !s.s) return;
      if (room === 1) op.r = 1;
      add('sk:' + s.n + (spec ? ': ' + s.s : ''), 'Skills', s.n + (spec ? ': ' + s.s : ''), '1 point for +2', sign(s.total), op, 'cap:sk:' + s.n + (spec ? ': ' + s.s : ''), 'Skills go up to +' + cs.skTop, function (c) {
        return sign(c.skills.filter(function (y) { return y.n === s.n && y.s === s.s; })[0].total);
      });
    });
    (sheet.adv || []).forEach(function (a) {
      var x = find(rules.advantages, a.n); if (!x || !x.ranked || a.n === 'Equipment' || S.PARKED[a.n]) return;
      var r = Math.max(1, num(a.r, 1)), m = S.advMax(a.n, cs.pl);
      if (a.n === 'Precise Attack' && r < m) {                         // a row for each thing it could ignore next
        S.PRECISE.forEach(function (p) {
          if (S.preciseOf(a).indexOf(p) < 0) add('adv:' + a.n + ':' + p, 'Advantages', a.n + ': ' + p, '1 point a rank', r, { t: 'adv', n: a.n, r: 1, note: p }, '', 'Up to rank ' + m, function () { return r + 1; });
        });
        return;
      }
      add('adv:' + a.n, 'Advantages', a.n, '1 point a rank', r, { t: 'adv', n: a.n, r: 1 }, a.n === 'Luck' ? 'cap:luck' : '', m ? 'Up to rank ' + m : x.d, function () { return r + 1; });
    });
    return out;
  }
  function points(n) { return n + (n === 1 ? ' point' : ' points'); }
  var ABIL_NOTE = {
    str: 'Close damage, lifting', sta: 'Toughness and Fortitude', agl: 'Dodge and initiative', dex: 'Ranged attacks',
    fgt: 'Parry and close attacks', int: 'Investigation, technology', awe: 'Will and perception', pre: 'Persuasion, deception'
  };

  // Steps that say the same thing become one, so a purchase reads "rank 6 to 8" and not two lines.
  function merge(ops) {
    var out = [];
    ops.forEach(function (o) {
      var same = out.filter(function (x) {
        return x.t === o.t && !needsStaff(o) && o.t !== 'gear' && !(o.n === 'Precise Attack' && o.note !== x.note) && x.k === o.k && x.n === (o.t === 'ab' || o.t === 'def' || o.t === 'pow' ? x.n : o.n) && x.id === o.id && String(x.s || '') === String(o.s || '');
      })[0];
      if (!same) { out.push(Object.assign({}, o)); return; }
      if (o.t === 'ab' || o.t === 'def' || o.t === 'pow') same.n = num(same.n, 1) + num(o.n, 1); else same.r = num(same.r, 1) + num(o.r, 1);
    });
    return out;
  }

  root.ANTH_GROW = { buy: buy, rows: rows, merge: merge, needsStaff: needsStaff, nextRank: nextRank, rankMax: rankMax, firstRank: firstRank, pid: pid, points: points, humanCan: humanCan, fixedPrice: fixedPrice, traits: traits, copy: copy };
})(typeof self !== 'undefined' ? self : globalThis);
