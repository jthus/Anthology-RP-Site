/* Anthology RP: playing a human. The pages a player goes through, the answers they can give, and what's still missing.
   Shared by the website (js/human-build.js), the staff desk and the server (the checks, and the creator in the game).
   The numbers a human has to stay inside are the season's (rules.human) and are worked out in js/sheet.js, which asks this
   file what isn't answered yet.

   A human's sheet is an ordinary sheet with kind:'human' and their answers in ch.human:
   { home, stance, loud, who, want, mind: {bus, friend, police, wallet, fright}, fear, never, lie, later } */
(function (root) {
  'use strict';
  var MAX = 200;
  var PAGES = [
    { id: 'who', name: 'Who they are', title: 'Who are they?' },
    { id: 'stats', name: 'Stats', title: 'Their stats' },
    { id: 'skills', name: 'Skills', title: 'Their skills' },
    { id: 'advantages', name: 'Advantages', title: 'What sets them apart?' },
    { id: 'stand', name: 'Where they stand', title: 'Where do they stand?' },
    { id: 'think', name: 'How they think', title: 'How do they think?' },
    { id: 'change', name: 'Could it happen?', title: 'Could it happen to them?' }
  ];
  // Where each of the sheet's own checks is fixed.
  var PAGE_OF = { who: 'who', points: 'stats', abil: 'stats', def: 'stats', skills: 'skills', adv: 'advantages', powers: 'advantages', gear: 'advantages' };

  var STATS = {
    str: 'Lifting, carrying, hitting.', sta: 'Staying on your feet, shaking off a hit.', agl: 'Balance, dodging, being first.', dex: 'Steady hands, aim, driving.',
    fgt: 'Knowing what to do in a brawl.', int: 'Learning, reasoning, fixing.', awe: 'Noticing, sensing, keeping your head.', pre: 'Getting people to listen.'
  };
  var WORD = { '-2': 'A real weakness', '-1': 'Below most people', 0: 'Like most people', 1: 'Better than most', 2: 'People notice', 3: 'Gifted', 4: 'Exceptional', 5: 'The best in the country' };
  var DEFS = {
    dodge: 'Getting out of the way.', parry: 'Blocking what’s right in front of them.', fort: 'Poison, cold, holding their breath.',
    will: 'Fear, lies, somebody in their head.', tough: 'Comes from Stamina and what they wear.'
  };
  // [key, what it's called, what it's for]. The two called hits are the Close Attack and Ranged Attack advantages: 1 point a
  // step, and they count for whatever is in the character's hands. The rest are the sheet's skills: 2 steps a point.
  var SKILLS = [
    ['Acrobatics', 'Acrobatics', 'Flips, balance, landing well.'], ['Athletics', 'Athletics', 'Running, climbing, jumping, swimming.'],
    ['Close Attack', 'Fighting up close', 'With fists, a bat, anything. 1 point a step.'], ['Ranged Attack', 'Shooting', 'With anything that shoots. 1 point a step.'],
    ['Deception', 'Deception', 'Lying, bluffing, disguises.'], ['Insight', 'Insight', 'Reading people, catching a lie.'], ['Intimidation', 'Intimidation', 'Making somebody back down.'],
    ['Investigation', 'Investigation', 'Finding evidence, asking around.'], ['Perception', 'Perception', 'Noticing what’s going on.'], ['Persuasion', 'Persuasion', 'Getting a yes.'],
    ['Sleight of Hand', 'Sleight of Hand', 'Pickpocketing, palming, slipping out.'], ['Stealth', 'Stealth', 'Hiding, following somebody unseen.'], ['Technology', 'Technology', 'Building, fixing, breaking into machines.'],
    ['Treatment', 'Treatment', 'First aid, keeping somebody alive.'], ['Vehicles', 'Vehicles', 'Driving, and flying.']
  ];
  var HITS = { 'Close Attack': 'fgt', 'Ranged Attack': 'dex' };
  var KNOWS = ['Art', 'Building', 'Business', 'Cooking', 'Crime', 'Fashion', 'History', 'Law', 'Medicine', 'Music', 'News', 'Police work', 'Politics', 'Religion', 'Science', 'Ships', 'Sports', 'Teaching', 'The streets'];
  // Only advantages the game runs by itself, each with what it does today. One that needs somebody to remember it, or that
  // isn't built yet, doesn't belong here: add it once it works.
  var ADV = [
    ['Animal Empathy', 'Animals trust them.', 'You can calm or scare an animal with a skill roll, the way you would a person. Everybody else gets −10 on that.'],
    ['Assessment', 'Can tell how good somebody is in a fight.', 'When it’s your turn in a fight, you size up everybody you’re up against: your Insight against their Deception. If you win, you learn whether they hit and defend better or worse than you.'],
    ['Attractive', 'People like the look of them.', '+2 on Deception and Persuasion with anybody who’s drawn to your character.'],
    ['Beginner\'s Luck', 'Picks things up fast.', 'Spend a Hero Point, and a skill your character barely knows counts as 5 steps of training for an hour.'],
    ['Contacts', 'Knows who to ask.', 'Somebody in your phone asks around for you. Text them a name, and a minute later you get what people know, if your Investigation roll is good enough.'],
    ['Diehard', 'Doesn’t die easily.', 'When your character is dying, they stop getting worse the next round, without a roll. Another hit can still kill them.'],
    ['Evasion', 'Quick to get out of the way.', '+2 to Dodge against explosions and anything else that hits a whole area.'],
    ['Great Endurance', 'Keeps going when others stop.', '+5 on rolls to hold your breath.'],
    ['Improved Initiative', 'Reacts before others do.', '+4 on the roll for who goes first in a fight.'],
    ['Improvised Tools', 'Works with whatever’s there.', 'You can give first aid in a fight without a medical kit.'],
    ['Instant Up', 'Never stays down for long.', 'When your character is knocked over, getting up again costs none of your turn.'],
    ['Luck', 'Things tend to go right for them.', 'Once a day you can roll again. If the second roll is 10 or less, 10 is added to it.'],
    ['Well-informed', 'Has heard of everybody.', 'The first time somebody gives you their number, you roll to see whether your character has heard of them, and what.']
  ];
  // [what's saved, the answer, how the sentence on the sheet puts it]
  var STANCES = [
    ['same', 'People like anybody else', 'thinks mutants are people like anybody else'], ['quiet', 'Fine, if they keep it to themselves', 'is fine with mutants who keep it to themselves'],
    ['scared', 'Scared of them', 'is scared of mutants'], ['out', 'They don’t belong here', 'thinks mutants don’t belong here'], ['open', 'No idea yet', 'hasn’t made up their mind about mutants']
  ];
  var LOUDS = [['any', 'To anybody', 'tells anybody who asks'], ['few', 'Only to people they trust', 'only tells people they trust'], ['never', 'Never', 'never says it out loud']];
  var LATERS = [
    ['no', 'No', 'They’re human, and they stay human.'], ['ask', 'Yes, and I’ll say when', 'When something terrible happens to them, you’re asked if this is the moment.'],
    ['chance', 'Yes, surprise me', 'Every terrible moment makes it more likely, and one day it happens. It never takes longer than four months.']
  ];
  // [key, question, how the sentence starts (% is their name), [what's saved, the answer, how the sentence ends]]
  var MINDS = [
    ['bus', 'Your character is on the bus. Somebody is pushing a mutant around. What does your character do?', 'If somebody pushed a mutant around on the bus, % would ',
      [['between', 'Get in between', 'get in between'], ['driver', 'Tell the driver', 'tell the driver'], ['film', 'Film it', 'film it'], ['window', 'Look out of the window', 'look out of the window'], ['join', 'Join in', 'join in']]],
    ['friend', 'An old friend tells your character that they’re a mutant. How does your character react?', 'If an old friend turned out to be a mutant, % would ',
      [['same', 'Treat them the same', 'treat them the same'], ['secret', 'Keep the secret, and some distance', 'keep the secret, and some distance'], ['time', 'Need time', 'need time'], ['tell', 'Tell somebody', 'tell somebody'], ['gone', 'Never see them again', 'never see them again']]],
    ['police', 'The police ask your character about a neighbor. What does your character do?', 'If the police asked about a neighbor, % would ',
      [['all', 'Tell them everything', 'tell them everything'], ['little', 'Say as little as possible', 'say as little as possible'], ['lie', 'Lie', 'lie'], ['trade', 'Ask for something in return', 'ask for something in return'], ['warn', 'Warn the neighbor', 'warn the neighbor']]],
    ['wallet', 'Your character finds a wallet with $500 in it. What do they do with it?', 'If there was a wallet on the sidewalk, % would ',
      [['back', 'Bring it back', 'bring it back'], ['some', 'Take some money and bring it back', 'take some of the money and bring the wallet back'], ['keep', 'Keep it', 'keep it'], ['leave', 'Leave it there', 'leave it there']]],
    ['fright', 'Your character is scared. How do they react?', 'When scared, % would ',
      [['loud', 'Get loud', 'get loud'], ['quiet', 'Go quiet', 'go quiet'], ['jokes', 'Make jokes', 'make jokes'], ['run', 'Run', 'run'], ['hit', 'Hit first', 'hit first']]]
  ];
  var TEXTS = ['home', 'who', 'want', 'fear', 'never', 'lie'];
  var HINT = {
    look: 'Paint on their hands. Always the same green coat.', home: 'Two boys and a dog. Nobody, since March.', who: 'Their brother. They haven’t talked since.',
    want: 'Enough money to stop worrying.', fear: 'That somebody finds out about the fire.', never: 'Go back to their father’s house.', lie: 'How much they drink.'
  };

  function str(v) { return String(v == null ? '' : v); }
  function known(list, v) { return list.some(function (x) { return x[0] === v; }) ? v : ''; }
  function find(list, v, at) { var x = list.filter(function (y) { return y[0] === v; })[0]; return x ? x[at] : ''; }
  // Their answers with nothing in them that isn't an answer.
  function clean(h) {
    h = h && typeof h === 'object' && !Array.isArray(h) ? h : {};
    var out = { mind: {} }, m = h.mind && typeof h.mind === 'object' ? h.mind : {};
    TEXTS.forEach(function (k) { out[k] = str(h[k]).slice(0, MAX); });
    out.stance = known(STANCES, h.stance); out.loud = known(LOUDS, h.loud); out.later = known(LATERS, h.later);
    MINDS.forEach(function (q) { out.mind[q[0]] = known(q[3], m[q[0]]); });
    return out;
  }
  var allowed = {}; ADV.forEach(function (a) { allowed[a[0]] = 1; }); allowed['Close Attack'] = allowed['Ranged Attack'] = 1;

  // What the sheet's checks have to say about a human's answers. The numbers are checked in js/sheet.js.
  function check(ch, issue) {
    var h = clean(ch.human), blank = function (k) { return !h[k].trim(); };
    (ch.adv || []).forEach(function (a) { if (!allowed[a.n]) issue('err', 'adv', a.n + ' isn’t something a human can pick here. Take it off the sheet.'); });
    if ((ch.spec || []).some(function (x) { return x.n !== 'Expertise'; })) issue('err', 'skills', 'A human’s fighting and shooting are the same with every weapon.');
    if ((ch.powers || []).length) issue('err', 'powers', 'Humans don’t have powers.');
    if (!h.stance) issue('todo', 'stand', 'Say what they think of mutants.');
    if (blank('want')) issue('todo', 'stand', 'Say what they want most.');
    if (MINDS.some(function (q) { return !h.mind[q[0]]; })) issue('todo', 'think', 'Pick an answer to each of the five.');
    if (blank('fear')) issue('todo', 'think', 'Say what your character is scared of.');
    if (!h.later) issue('todo', 'change', 'Pick one of the three.');
  }
  // What stops somebody on one page, or ''. issues: what the sheet's checks said.
  function missing(issues, page) {
    var x = (issues || []).filter(function (i) { return (i.lvl === 'err' || i.lvl === 'todo') && (PAGE_OF[i.step] || i.step) === page; })[0];
    return x ? x.msg : '';
  }

  function list(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  function low(s) { return s.charAt(0).toLowerCase() + s.slice(1); }
  function end(s) { s = s.trim(); return !s || /[.!?…]$/.test(s) ? s : s + '.'; }
  // The character in sentences, from what's been answered. abil: [key, name] of every ability.
  function story(ch, abil) {
    var id = ch.id || {}, h = clean(ch.human), out = [], first = str(id.first).trim(), many = !first, who = first || 'They', ab = ch.ab || {}, look = str((ch.story || {}).look);
    var they = function (t) { return many ? t.replace(/^is /, 'are ').replace(/^thinks /, 'think ').replace(/^hasn’t /, 'haven’t ').replace(/^(only )?tells /, '$1tell ').replace(/^never says /, 'never say ') : t; };
    if (str(id.age).trim()) out.push(end((many ? 'Age ' : who + ', ') + str(id.age).trim()));
    if (look.trim()) out.push(end(look));
    if (h.home.trim()) out.push('At home: ' + end(low(h.home.trim())));
    var hi = [], lo = [];
    (abil || []).forEach(function (a) { var v = Number(ab[a[0]]) || 0; if (v >= 2) hi.push(low(a[1])); else if (v < 0) lo.push(low(a[1])); });
    if (hi.length || lo.length) out.push([hi.length ? 'Well above average: ' + list(hi) + '.' : '', lo.length ? 'Below average: ' + list(lo) + '.' : ''].filter(Boolean).join(' '));
    if (h.stance) out.push(who + ' ' + they(find(STANCES, h.stance, 2)) + (h.loud ? ', and ' + they(find(LOUDS, h.loud, 2)) : '') + '.');
    if (h.who.trim()) out.push('Knows a mutant? ' + end(h.who));
    var said = MINDS.filter(function (q) { return h.mind[q[0]]; }).map(function (q) { return q[2].replace('%', many ? 'they' : who) + find(q[3], h.mind[q[0]], 2) + '.'; });
    if (said.length) out.push(said.join(' '));
    [['never', 'Would never: '], ['lie', 'Lies about: '], ['want', 'Wants most: '], ['fear', 'Scared of: ']].forEach(function (x) { if (h[x[0]].trim()) out.push(x[1] + end(low(h[x[0]].trim()))); });
    return out;
  }
  function laterSays(ch) { return { no: 'They stay human.', ask: 'It could happen, and they say when.', chance: 'It could happen, and they won’t see it coming.' }[clean(ch.human).later] || ''; }

  /* ---------- the numbers, one step at a time ---------- */
  // cs is the sheet worked out (js/sheet.js). Each change gives back a new sheet, so a page can try one before it offers it.
  function copy(ch) { return JSON.parse(JSON.stringify(ch)); }
  function num(v) { v = Number(v); return isFinite(v) ? v : 0; }
  function advOf(ch, n) { return (ch.adv || []).filter(function (a) { return a.n === n; })[0]; }
  function ranks(ch, key) {
    var m = /^know:(\d+)$/.exec(key), x;
    if (m) { x = knows(ch)[+m[1]]; return x ? Math.max(0, num(x.r)) : 0; }
    if (HITS[key]) { x = advOf(ch, key); return x ? Math.max(1, num(x.r)) : 0; }
    return Math.max(0, num((ch.sk || {})[key]));
  }
  function knows(ch) { return (ch.spec || []).filter(function (x) { return x.n === 'Expertise'; }); }
  // key: ab:str, def:dodge, sk:Stealth (or a hit), know:0, adv:Luck. by: +1 or -1.
  function change(ch, key, by) {
    var c = copy(ch), i = key.indexOf(':'), t = key.slice(0, i), k = key.slice(i + 1), x;
    if (t === 'ab') c.ab[k] = num(c.ab[k]) + by;
    else if (t === 'def') c.def[k] = num(c.def[k]) + by;
    else if (t === 'know') { x = knows(c)[+k]; if (!x) return null; x.r = num(x.r) + by; }
    else if (t === 'sk' && HITS[k]) { x = advOf(c, k); if (x) { x.r = num(x.r) + by; if (x.r < 1) c.adv.splice(c.adv.indexOf(x), 1); } else if (by > 0) c.adv.push({ n: k, r: 1, note: '' }); else return null; }
    else if (t === 'sk') { c.sk[k] = num(c.sk[k]) + by; if (!c.sk[k]) delete c.sk[k]; }
    else if (t === 'adv') { x = advOf(c, k); if (by > 0) { if (x) return null; c.adv.push({ n: k, r: 1, note: '' }); } else { if (!x) return null; c.adv.splice(c.adv.indexOf(x), 1); } }
    else return null;
    return c;
  }
  // Whether a step can be taken: '' or why not ('points', 'human', or 'end' at the end of the scale).
  function stop(S, ch, rules, cs, key, by) {
    var i = key.indexOf(':'), t = key.slice(0, i), k = key.slice(i + 1), top = cs.human;
    if (t === 'ab') { if (by > 0 ? cs.base[k] >= top.stat : cs.base[k] <= top.min) return 'end'; }
    else if (t === 'def') { if (by < 0 && !(num(ch.def[k]) > 0)) return 'end'; }
    else if (t !== 'adv' && by < 0 && !ranks(ch, t === 'know' ? key : k)) return 'end';
    var c = change(ch, key, by); if (!c) return 'end';
    var now = S.compute(c, rules), had = {};
    if (now.left < 0 && now.spent.total > cs.spent.total) return 'points';
    cs.issues.forEach(function (x) { had[x.msg] = 1; });
    return now.issues.some(function (x) { return x.lvl === 'err' && x.step !== 'points' && !had[x.msg]; }) ? 'human' : '';
  }
  // What they know a lot about: up to two, each a skill of its own. at: 0 or 1. what: '' for nothing.
  function know(ch, at, what) {
    var c = copy(ch), all = knows(c), x = all[at];
    what = str(what).trim().slice(0, 30);
    if (!what) { if (x) c.spec.splice(c.spec.indexOf(x), 1); return c; }
    if (all.some(function (y, j) { return j !== at && str(y.s).toLowerCase() === what.toLowerCase(); })) return null;
    if (x) x.s = what; else c.spec.push({ n: 'Expertise', s: what, r: 0 });
    return c;
  }
  // Every skill as a page shows it: what it comes to, and what that's worth.
  function skillRows(ch, cs) {
    var out = [], sign = function (n) { return (n < 0 ? '−' : '+') + Math.abs(n); };
    knows(ch).slice(0, 2).forEach(function (x, j) { var t = cs.ab.int + Math.max(0, num(x.r)); out.push({ key: 'know:' + j, n: str(x.s) || 'Something else', line: 'What they know about it.', r: num(x.r), total: t, usable: true }); });
    SKILLS.forEach(function (s) {
      if (HITS[s[0]]) { var r = ranks(ch, s[0]); out.push({ key: 'sk:' + s[0], n: s[1], line: s[2], r: r, total: cs.ab[HITS[s[0]]] + r, usable: true, hit: true }); return; }
      var y = cs.skills.filter(function (z) { return z.n === s[0] && z.s === undefined; })[0]; if (!y) return;
      out.push({ key: 'sk:' + s[0], n: s[1], line: s[2], r: y.r, total: y.total, usable: y.r > 0 || !y.trained });
    });
    out.forEach(function (o) {
      o.v = o.usable ? sign(o.total) : '–';
      o.word = o.hit ? 'Hits an ordinary person ' + Math.max(5, Math.min(95, (11 + o.total) * 5)) + '% of the time.' : o.usable ? 'Something tricky works ' + Math.max(0, Math.min(100, (6 + o.total) * 5)) + '% of the time.' : 'Can’t be done without training.';
    });
    return out;
  }

  root.ANTH_HUMAN = {
    MAX: MAX, PAGES: PAGES, PAGE_OF: PAGE_OF, STATS: STATS, WORD: WORD, DEFS: DEFS, SKILLS: SKILLS, HITS: HITS, KNOWS: KNOWS, ADV: ADV, STANCES: STANCES, LOUDS: LOUDS, LATERS: LATERS, MINDS: MINDS, HINT: HINT,
    clean: clean, check: check, missing: missing, story: story, laterSays: laterSays, find: find, knows: knows, ranks: ranks, change: change, stop: stop, know: know, skillRows: skillRows
  };
})(typeof self !== 'undefined' ? self : globalThis);
