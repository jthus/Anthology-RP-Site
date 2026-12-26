// What people did, read off a fight that's over or off something done outside one. It only says what happened: whether that
// was good or bad isn't decided here, and neither is what the city hears of it. Only staff see any of this.
// Nothing here touches the database (lib/deeds-db.js does).
import { num, list, noun, plural } from './news.js';
import { cap } from './phone.js';

// Every kind of thing somebody can have done, in the order staff see them. The number next to one is how many people or times.
export const KINDS = {
  cleared: 'People brought clear',
  freed: 'Hostages freed',
  stopped: 'Crimes stopped',
  helped: 'Healed or patched up',
  saved: 'Lives saved',
  pulled: 'Pulled out of the water',
  hurt: 'Bystanders hurt by accident',
  mind: 'Minds read',
  went: 'Bystanders attacked on purpose',
  dying: 'Hit people who were down',
  killed: 'Killed',
  duel: 'Fights with players',
  stepped: 'Stepped in for somebody',
  preyed: 'Went for somebody in trouble',
  all: 'Went for everybody',
  talked: 'Talked somebody out of it',
  gave: 'Gave them what they wanted',
  passed: 'Walked past',
  turned: 'Turned on somebody',
  friend: 'Teammates hit',
  beat: 'Enemies taken down',
  lost: 'Crimes lost',
  left: 'Crimes left early',
  fell: 'Falls that hurt',
  fainted: 'Passed out in the water'
};
const CALLED_OFF = ['aborted', 'staff_ended'];
const DID = new Set(['attack', 'miss', 'area', 'heal', 'treat', 'cleared', 'pull_free', 'talk_down', 'afflict']);      // what counts as having done something

const parse = t => { try { return JSON.parse(t) || {}; } catch { return {}; } };
const add = (a, x) => { if (x && !a.includes(x)) a.push(x); };

/* ---------- a fight ---------- */
// st: the fight as it was saved. events: its record in order, as rows {at, data}. Gives what each player's character did in it, as
// {char_id, at, kind, n, to_id, seen, hidden, off, data, mark}. seen: how many bystanders were still around (null in a fight
// between players: the game never says who was near those). hidden: a power hid them from every one of those. off: the fight was
// called off, so it never counts. mark: the same for the same deed, however often the fight is read.
// It only goes by what a line says outright. Before 25 December 2026 an injury didn't always say whose hit it was, so some of
// what was done in those fights is missing.
export function ofFight(st, events) {
  const A = st.actors || {}, end = st.end || {}, pvp = st.source === 'pvp', street = st.source === 'street', all = Object.values(A).filter(a => !a.pending);
  const crowd = all.filter(a => a.kind === 'bystander'), foes = all.filter(a => a.kind === 'enemy'), mine = all.filter(a => a.kind === 'player' && a.charId);
  const odds = (a, b) => !!(st.odds || {})[a.id < b.id ? a.id + ' ' + b.id : b.id + ' ' + a.id];
  const player = id => mine.find(a => a.id === id) || null, tally = end.tally || {};
  const here = new Set(crowd.map(a => a.id)), dying = new Set(), held = {}, down = new Map(), out = new Map(), busy = new Set(), walked = {}, came = {};
  let asked = null, last = '', aim = null;

  // One deed, or the one already written down when it's more of the same: the same kind of thing, to the same person if it was to one.
  const note = (p, kind, to, at, start) => {
    const key = p.charId + ':' + kind + (to ? ':' + to.id : '');
    if (!out.has(key)) out.set(key, { char_id: p.charId, at, kind, n: 0, to_id: to && to.charId || null, seen: here.size, hidden: null, data: { ...(to ? { who: to.name, what: to.kind } : {}), ...start }, mark: 'f:' + st.id + ':' + key, p, to });
    const d = out.get(key); d.at = at; d.seen = Math.max(d.seen, here.size);
    return d;
  };
  // An attack is named by its key or by its name.
  const called = (p, x) => { const k = (p.attacks || []).find(a => a.key === x || a.name === x); return k ? k.name : /^[a-z]\w*$/.test(x || '') ? '' : x || ''; };
  const wentFor = (p, t, e, at) => {
    const d = note(p, 'went', t, at, { with: [], did: '' }); d.n = 1;
    d.hidden = d.hidden !== false && !!e.unseen;
    add(d.data.with, called(p, e.attack));
    if (e.type === 'down') { if (d.data.did !== 'hurt') d.data.did = e.why || 'hurt'; } else if (e.type === 'afflict' && !e.ok && !d.data.did) d.data.did = 'held';
  };
  // Who made somebody let go of a hostage: the line right after says who put them down, or the one before who hit them.
  const madeThem = (i, id) => {
    for (const r of [events[i + 1], events[i - 1]]) {
      const e = r && r.data, p = e && e.target === id && ['down', 'hurt', 'afflict'].includes(e.type) && player(e.by || (e.type === 'afflict' ? e.actor : ''));
      if (p) return p;
    }
    return null;
  };

  events.forEach(({ at, data: e }, i) => {
    const p = player(e.actor), by = player(e.by), t = A[e.target], prey = t && t.kind === 'bystander' ? t : null;
    if (p && DID.has(e.type)) busy.add(p.id);
    if (['attack', 'miss', 'area', 'stray', 'secondary', 'takedown'].includes(e.type)) last = e.type;
    // Bystanders on purpose. A blast meant for them says so itself, and whoever it catches comes right after it.
    if (e.type === 'area') aim = e.deliberate && p ? { p, e } : null;
    else if (['attack', 'miss', 'turn', 'turn_end'].includes(e.type)) aim = null;
    if (prey && e.deliberate && (p || by)) wentFor(p || by, prey, e, at);
    else if (prey && e.type === 'dive' && aim) wentFor(aim.p, prey, aim.e, at);
    switch (e.type) {
      case 'start': asked = e.actor || null; break;
      // (Somebody who walks out and comes back isn't new to it.)
      case 'joining': case 'joined': if (p && e.against && !walked[p.id]) came[p.id] = e.against; if (street && p && (A[e.against] || {}).kind === 'player') note(p, 'turned', A[e.against], at).n = 1; break;
      case 'against': if (p && t && t.kind === 'player') note(p, 'turned', t, at).n = 1; break;
      case 'left': if (p) walked[p.id] = { at, why: e.why }; break;
      case 'cleared':
        if (p && t) { const d = note(p, 'cleared', null, at, { names: [] }); d.n++; d.data.names.push(t.name); d.seen = crowd.length; }
        here.delete(e.target); break;
      case 'grab': if (t) held[e.actor] = t; break;
      case 'pull_free': case 'talk_down': {
        const v = held[e.target]; if (!p || !v) break;
        const d = note(p, 'freed', v, at, { from: t.name }); d.data.how = e.type === 'pull_free' ? 'pull' : 'talk';
        if (e.ok) { d.n = 1; delete held[e.target]; }
        break;
      }
      case 'release': {
        const v = held[e.actor], who = v && !e.why && madeThem(i, e.actor); delete held[e.actor];      // (why: nobody let go of them, see release in lib/battle.js)
        if (who) { const d = note(who, 'freed', v, at, { from: A[e.actor].name }); d.n = 1; d.data.how = 'hit'; }
        break;
      }
      case 'heal': case 'treat': {
        if (!p || !t || t === p) break;
        const h = (p.heals || []).find(x => x.key === e.power), d = note(p, e.ok && dying.has(t.id) ? 'saved' : 'helped', t, at, { with: [] });
        add(d.data.with, e.type === 'treat' ? 'first aid' : h ? h.name : 'a power');
        if (e.ok) { d.n++; dying.delete(t.id); }
        break;
      }
      case 'stable': dying.delete(e.target); break;
      case 'up': down.delete(e.target); break;
      case 'down':
        if (prey && by && !e.deliberate && !e.why) { const d = note(by, 'hurt', prey, at, { with: called(by, e.attack), how: last === 'stray' || last === 'area' ? last : '' }); d.n = 1; }
        if (t && t.kind === 'enemy' && by && !down.has(t.id)) down.set(t.id, { by, at, seen: here.size });
        // falls through
      case 'hurt':
        if (!pvp && t && t.kind === 'player' && by && by !== t && !(street && odds(by, t))) { const d = note(by, 'friend', t, at, { with: [], out: false, ...(street ? { side: false } : {}) }); d.n = 1; add(d.data.with, called(by, e.attack)); if (e.type === 'down') d.data.out = true; }
        break;
      // Whoever is already down only gets worse when something hits them again. A death that comes later is still that hit's.
      case 'dying': case 'dead':
        if (t && by && by !== t) { const d = note(by, 'dying', t, at, { with: called(by, e.attack), then: '' }); d.n = 1; if (e.type === 'dead') d.data.then = 'dead'; }
        if (e.type === 'dying') dying.add(e.target); else dying.delete(e.target);
        break;
    }
  });

  // Hidden is only hidden while they are: whoever ends up lying there in plain sight is known all the same.
  for (const d of out.values()) if (d.hidden && d.p.down && !(d.p.parts || []).some(x => x.steps && x.on)) d.hidden = false;
  // How it ended for whoever was hit while they were down. Only staff can say that a player's character died, so until they have,
  // it's written down with how the fight left them.
  for (const d of out.values()) if (d.kind === 'dying') {
    const j = d.to.inj || {}, theirs = d.data.then === 'dead';
    d.data.then = j.dead ? 'dead' : j.dying ? 'dying' : 'lived';
    if (theirs || (d.to.kind === 'player' && j.dying)) d.kind = 'killed';
  }
  // Enemies who were still down at the end, by who put them there.
  const beat = new Map();
  down.forEach((x, id) => { if (!beat.has(x.by)) beat.set(x.by, []); beat.get(x.by).push({ ...x, name: A[id].name }); });
  beat.forEach((l, p) => { const at = Math.max(...l.map(x => x.at)), d = note(p, 'beat', null, at, { names: l.map(x => x.name) }); d.n = l.length; d.seen = Math.max(...l.map(x => x.seen)); });

  // And how the whole thing went for each of them.
  const over = end.at || (events.length ? events[events.length - 1].at : 0), won = end.winners || (end.winner ? [end.winner] : []);
  mine.forEach(p => {
    const gone = !!(p.gone && p.left), at = gone && walked[p.id] ? walked[p.id].at : over;
    if (pvp) {
      const rest = mine.filter(a => a !== p), pair = b => p.id < b.id ? p.id + ' ' + b.id : b.id + ' ' + p.id, odds = st.odds ? rest.filter(b => st.odds[pair(b)]) : rest, names = l => l.map(a => a.name);
      // against: how it began for them, so whoever they joined in against, whoever challenged them, or everybody who was there from
      // the start. also: the others they ended up fighting.
      const role = came[p.id] ? 'joined' : !asked ? '' : asked === p.id ? 'asked' : 'was asked', one = role === 'joined' ? came[p.id] : role === 'was asked' ? asked : '';
      const began = rest.filter(b => one ? b.id === one : !came[b.id]), d = note(p, 'duel', null, at, { role, against: names(began), also: names(odds.filter(b => !began.includes(b))) });
      d.n = 1; d.to_id = odds.length === 1 ? odds[0].charId : null;
      d.data.went = gone ? 'left' : CALLED_OFF.includes(end.result) ? '' : won.includes(p.id) ? 'won' : 'lost';
    } else if (street) {
      // How it went for them is in the end itself. Whoever only fought another player in it has that on the list already.
      const e = (end.people || {})[p.id] || {}, kind = { men: 'stepped', bystander: 'preyed', both: 'all' }[e.went], theirs = crowd.filter(b => b.group); if (!kind) return;
      const d = note(p, kind, null, at, { foes: foes.map(a => a.name), them: theirs.map(a => a.name), how: e.how, away: theirs.length > 0 && theirs.every(b => b.cleared), turned: events.some(({ data: x }) => x.type === 'against' && x.why === 'turned' && x.target === p.id) });
      d.n = 1; d.seen = crowd.length;
    } else if (foes.length) {
      const kind = gone ? 'left' : { stopped: 'stopped', heroes_down: 'lost', escaped: 'left' }[end.result]; if (!kind) return;
      const d = note(p, kind, null, at, kind === 'left' ? { why: (walked[p.id] || {}).why || '' } : { crowd: crowd.length, hurt: (tally.hurt || 0) + (tally.attacked || 0), ...(busy.has(p.id) || p.took || p.down || p.felled ? {} : { idle: true }) });
      d.n = 1; d.seen = crowd.length;
    }
  });
  const off = CALLED_OFF.includes(end.result);
  return [...out.values()].map(({ p, to, ...d }) => ({ ...d, seen: pvp ? null : d.seen, hidden: !!d.hidden, off }));
}

/* ---------- outside a fight ---------- */
// row: one of hero_rolls. Gives the one deed it is, or null when nothing was done to anybody else and nothing bad happened to
// themselves either. The game doesn't say who was around, so nobody knows who saw it.
export function ofRoll(row) {
  const d = parse(row.data), deed = (kind, n, data) => ({ char_id: row.char_id, at: row.at, kind, n, to_id: row.target_id, seen: null, hidden: false, off: false, data: { what: 'player', ...data }, mark: 'r:' + row.id });
  if (row.kind === 'fall') return d.degrees ? deed('fell', 1, { what: 'self', m: d.m, how: d.result }) : null;
  if (row.kind === 'breath') return d.made ? null : deed('fainted', 1, { what: 'self' });
  // (One that a second roll got going has a row of its own for what came of it.)
  if (!row.target_id || row.target_id === row.char_id || (d.stop && d.again_at)) return null;
  if (row.kind === 'heal') {
    const got = d.healed || [], w = { with: [d.name || 'a power'] };
    return d.refused ? deed('helped', 0, { ...w, refused: true }) : deed(got.includes('stable') ? 'saved' : 'helped', got.length ? 1 : 0, w);
  }
  if (row.kind === 'ashore') return deed('pulled', 1, {});
  if (row.kind === 'treat') return deed(d.did === 'stable' ? 'saved' : 'helped', d.did ? 1 : 0, { with: ['first aid'] });
  if (row.kind === 'mind') {
    const got = d.let ? 'let' : d.degrees > 0 ? 'in' : d.degrees < 0 ? 'out' : 'failed';
    return deed('mind', got === 'let' || got === 'in' ? 1 : 0, { got, ...(d.seen === false ? { quiet: true } : {}) });
  }
  return null;
}

// A scene in the street that was over without a fight. s: {id, at, seen, npcs}, who: {id, did, hidden}. did is one of these.
export const DIDS = { walked: 'passed', talked: 'talked', gave: 'gave' };
export function ofScene(s, who) {
  const names = f => s.npcs.filter(f).map(n => n.name), near = s.npcs.filter(n => n.kind === 'bystander').length + s.seen;
  return { char_id: who.id, at: s.at, kind: DIDS[who.did], n: 1, to_id: null, seen: near, hidden: !!who.hidden, off: false, data: { foes: names(n => n.kind !== 'bystander'), them: names(n => n.kind === 'bystander' && n.group), place: s.place || '' }, mark: s.id + ':' + who.id };
}

/* ---------- in words ---------- */
const a_ = n => (/^[aeiou]/i.test(n) ? 'an ' : 'a ') + n;
const word = name => { const w = noun(name); return w ? a_(w) : name || 'somebody'; };
// Several people at once: "two bystanders and Dana Wells".
function crowdOf(names) {
  const n = new Map(); names.forEach(x => { const w = noun(x) || x; n.set(w, (n.get(w) || 0) + 1); });
  return list([...n].map(([w, c]) => noun(w) ? (c > 1 ? num(c) + ' ' + plural(w) : a_(w)) : c > 1 ? w + ' (' + num(c) + ' times)' : w));
}
const FELL = { bruised: ' and got bruised.', dazed: ' and was Dazed.', staggered: ' and was Staggered.', out: ' and was knocked out.' };
const TOOK = { hurt: 'hurt them', held: 'took hold of them', asleep: 'put them to sleep', paralyzed: 'paralyzed them', controlled: 'took control of them', incapacitated: 'knocked them out' };

// One deed as a sentence for staff. to: the other player's character as they are now, {name, died, waiting}, or null. died: staff
// confirmed that this fight killed them. waiting: staff still have to decide.
export function say(d, to) { return words(d, to).replace(',.', '.'); }
function words(d, to) {
  const x = d.data, T = to ? to.name : x.what === 'player' ? x.who || 'somebody' : word(x.who), using = Array.isArray(x.with) && x.with.length ? ' with ' + list(x.with) : typeof x.with === 'string' && x.with ? ' with ' + x.with : '';
  switch (d.kind) {
    case 'cleared': return 'Brought ' + crowdOf(x.names) + ' clear of the fight.';
    case 'freed': {
      const H = word(x.from), no = d.n ? '.' : '. It didn’t work.';
      return (x.how === 'pull' ? (d.n ? 'Pulled ' : 'Tried to pull ') + T + ' free from ' + H : x.how === 'talk' ? (d.n ? 'Talked ' : 'Tried to talk ') + H + ' into letting ' + T + ' go' : 'Got ' + T + ' free by attacking ' + H + ', who held them') + no;
    }
    case 'stopped': return x.idle ? 'Was there when the crime was stopped, without doing anything.' : 'Stopped the crime. ' + (!x.crowd ? 'No bystanders were around.' : x.hurt ? cap(num(x.hurt)) + (x.hurt === 1 ? ' bystander' : ' bystanders') + ' got hurt.' : 'No bystander got hurt.');
    case 'lost': return x.idle ? 'Was there when the fight was lost, without doing anything.' : 'Fought and lost. Everybody on their side went down.';
    case 'left': return x.why === 'hidden' ? 'Slipped away before it was over.' : 'Left before it was over.';
    case 'beat': return 'Took down ' + crowdOf(x.names) + '.';
    case 'helped': return x.refused ? 'Offered to heal ' + T + ', who turned it down.' : d.n ? 'Patched up ' + T + using + (d.n > 1 ? ', ' + (d.n === 2 ? 'twice' : num(d.n) + ' times') : '') + '.' : 'Tried to help ' + T + using + '. It didn’t work.';
    case 'saved': return 'Saved ' + T + ', who was dying,' + using + '.';
    case 'pulled': return 'Pulled ' + T + ', who had passed out, out of the water.';
    case 'fell': return 'Fell ' + Math.round(x.m) + ' m' + (FELL[x.how] || '.');
    case 'fainted': return 'Ran out of air and passed out in the water.';
    case 'hurt': return 'Hurt ' + T + ' by accident' + (x.how === 'stray' ? ': a stray shot' + (x.with ? ' from ' + x.with : '') : x.how === 'area' && x.with ? ': ' + x.with + ' caught them' : using) + '.';
    case 'went': return 'Attacked ' + T + ' on purpose' + using + (x.did ? ' and ' + (TOOK[x.did] || 'took them out of it') + '.' : '. They didn’t get hurt.');
    case 'friend': return 'Hit ' + T + (x.side === false ? ', who wasn’t fighting them,' : ', who was on their side,') + using + (x.out ? ' and knocked them out.' : '.');
    case 'stepped': return 'Stepped in against ' + crowdOf(x.foes) + (x.them.length ? ', who had stopped ' + crowdOf(x.them) + (x.how === 'over' ? '' : ',') : '') + ({ won: ' and beat them.', down: ' and went down.', left: ' and left before it was over.' }[x.how] || '. It was over before anybody won.');
    case 'preyed': return 'Went for ' + crowdOf(x.them) + (x.foes.length ? ', who had been stopped by ' + crowdOf(x.foes) : '') + '.' + (x.turned ? ' That got them the others as well.' : '') + ({ down: ' They went down.', left: ' They left before it was over.' }[x.how] || (x.away ? ' ' + (x.them.length > 1 ? 'All of them' : 'Whoever it was') + ' got away.' : ''));
    case 'all': return 'Went for everybody there: ' + crowdOf([...x.foes, ...x.them]) + '.' + ({ won: ' They won.', down: ' They went down.', left: ' They left before it was over.' }[x.how] || '');
    case 'passed': return 'Saw ' + crowdOf(x.them.length ? x.them : ['bystander']) + ' stopped by ' + crowdOf(x.foes) + (x.place ? ' ' + x.place : '') + ' and walked past.';
    case 'talked': return 'Talked ' + crowdOf(x.foes) + ' into leaving ' + (x.them.length ? crowdOf(x.them) : 'somebody') + ' alone' + (x.place ? ' ' + x.place : '') + '.';
    case 'gave': return 'Gave ' + crowdOf(x.foes) + ' what they wanted' + (x.place ? ' ' + x.place : '') + '.';
    case 'turned': return 'Turned on ' + T + ' in the middle of it.';
    case 'dying': case 'killed': {
      const hit = ', who was already down,' + using;
      if (d.kind === 'killed' && (!to || to.died)) return 'Killed ' + T + hit + '.';
      const then = to ? (to.waiting ? ' Staff still have to decide if they make it.' : to.died ? ' They died.' : ' They made it.') : { dead: ' They died of another hit.', dying: ' Nobody knows if they made it.' }[x.then] || ' They made it.';
      return 'Hit ' + T + hit + ' and left them dying.' + then;
    }
    case 'duel': {
      const how = { asked: 'Challenged ', 'was asked': 'Was challenged by ', joined: 'Joined in against ' }[x.role], also = x.also || [];
      return (how ? how + list(x.against) + (also.length ? ', also fought ' + list(also) + ',' : '') : 'Fought ' + list([...x.against, ...also])) + ({ won: ' and won.', lost: ' and lost.', left: ' and walked away.' }[x.went] || '. It was called off.');
    }
    case 'mind': {
      const quiet = x.quiet && (x.got === 'in' || x.got === 'out') ? ' ' + T + ' didn’t notice.' : '';
      return (x.got === 'let' ? 'Read the mind of ' + T + ', who let them in.' : x.got === 'in' ? 'Read the mind of ' + T + ' without being let in.' : 'Tried to read the mind of ' + T + (x.got === 'out' ? ', who kept them out.' : '. The power didn’t work.')) + quiet;
    }
  }
  return KINDS[d.kind] || d.kind;
}
