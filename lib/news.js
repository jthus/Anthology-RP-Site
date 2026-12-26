// City Wire: the story the server writes when a fight ends, and what the city's people say under it.
// Every fact in a story comes from the fight's own record. If no bystander was there, nobody knows who did it, so the
// story is a rumor and names no one. A hero no eye could see when they went for a bystander isn't named either.
// Nothing here touches the database (lib/news-db.js saves what this writes).
import { cap } from './phone.js';

/* ---------- words ---------- */
const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
export const num = n => NUM[n] || String(n);
export const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const a_ = n => (/^[aeiou]/i.test(n) ? 'an ' : 'a ') + n;
const bare = s => s.replace(/^(a|an|the) /, '');
export function plural(n) {
  const w = n.split(' '), x = w.pop();
  const y = /[^u]man$/i.test(x) ? x.slice(0, -2) + 'en' : /thief$/i.test(x) ? x.slice(0, -1) + 'ves' : /[^aeiou]y$/i.test(x) ? x.slice(0, -1) + 'ies' : /(s|x|z|ch|sh)$/i.test(x) ? x + 'es' : x + 's';
  return w.concat(y).join(' ');
}
// Words that say what somebody does, so "Bank teller" or "Thug 2" reads as "a bank teller" and "a thug", and "Vic Lomax" stays a name.
const ROLES = new Set(('thug criminal robber gunman gunwoman guard teller clerk vendor driver nurse cop officer soldier trooper robot dog drone turret boss leader lieutenant bystander civilian customer shopper ' +
  'tourist kid courier waiter waitress cook barista student hostage worker brawler sniper enemy goon henchman lookout hacker scientist doctor janitor cashier manager punk biker dealer smuggler mercenary ' +
  'assassin ninja cultist zombie bouncer bandit raider looter mugger burglar arsonist enforcer speedster blaster bruiser telekinetic bomber warlord titan firestarter lord commuter jogger reporter guest ' +
  'passenger patient teacher resident neighbor pedestrian attendant mechanic bartender receptionist librarian fisherman dockworker operator pilot captain sergeant agent').split(' '));
const lower = n => n.split(' ').map(w => /^[A-Z]{2,}$/.test(w) ? w : w.toLowerCase()).join(' ');
// The plain word for somebody, or '' when it's their own name.
export function noun(name) {
  const n = String(name || '').replace(/\s*[#(]?\b(\d{1,3}|[A-H])\)?$/, '').trim() || String(name || ''), w = n.split(/\s+/), last = w[w.length - 1].toLowerCase();
  if (ROLES.has(last) || ROLES.has(last.replace(/s$/, ''))) return lower(n);
  return w.length > 1 && w.slice(1).every(x => /^[a-z(]/.test(x)) ? lower(n) : '';
}
export function lasted(min) {
  return min < 2 ? 'about a minute' : min <= 12 ? 'about ' + num(Math.round(min)) + ' minutes' : min <= 17 ? 'about fifteen minutes' : min <= 25 ? 'about twenty minutes'
    : min <= 40 ? 'about half an hour' : min <= 75 ? 'the better part of an hour' : 'over an hour';
}
const ON = /\b(street|st|avenue|ave|road|rd|lane|boulevard|blvd|drive|highway|bridge|row|rooftops?|roof|stairs|steps|tracks|platform)\.?$/i;
const IN = /\b(park|square|plaza|alley|district|quarter|town|downtown|midtown|uptown|slums?|yards?|tunnels?|sewers?|lot|courtyard|gardens?|arcade|lobby|zone|subway|market)$/i;
// "the Old Tunnels", "the Courthouse Roof", but "Ferry Street" and "Harbor Storage".
const THE = /\b(tunnels?|sewers?|slums?|docks|roof|rooftops?|yards?|lot|courtyard|lobby|zone|stairs|steps|tracks|platform|alley|warehouse|library|museum|courthouse|arcade|mall|garage|bridge|waterfront|market|district|quarter|laundromat|diner|subway|harbor|gardens?)$/i;
export function placeOf(zone) {
  const raw = String(zone && zone.name || '').trim().replace(/^the /i, '');
  if (!raw) { const d = String(zone && zone.district || '').trim(); return d ? { name: d, raw: d, at: 'in ' + d } : { name: 'the city', raw: '', at: 'in the city' }; }
  const n = (THE.test(raw) || /^the /i.test(String(zone.name).trim()) ? 'the ' : '') + raw;
  return { name: n, raw, at: (ON.test(n) ? 'on ' : IN.test(n) ? 'in ' : 'at ') + n };
}
const CRIMES = [[/hostage|stand-?off/i, 'standoff'], [/hold-?up|stick-?up/i, 'holdup'], [/rob|heist|vault|bank job/i, 'robbery'], [/mugg/i, 'mugging'], [/break-?in|burgl/i, 'break-in'], [/ambush/i, 'ambush'],
  [/riot/i, 'riot'], [/kidnap|abduct/i, 'kidnapping'], [/carjack/i, 'carjacking'], [/shoot-?out|shooting/i, 'shootout'], [/arson/i, 'arson'], [/loot/i, 'looting'], [/raid/i, 'raid']];

/* ---------- what happened ---------- */
// st: the fight as it was saved. events: its record, in order. heroes: what the sheets say, by character id:
// {name, secret} with secret on when there's no hero name to print and the identity is one to keep.
export function facts({ st, events, zone, heroes, minutes }) {
  const all = Object.values(st.actors).filter(a => !a.pending), of = k => all.filter(a => a.kind === k), end = st.end || {};
  const came = of('player'), stood = came.filter(a => a.took || a.down || a.felled), team = (stood.length ? stood : came);
  const f = { result: { stopped: 'won', heroes_down: 'lost', escaped: 'left', pvp: 'duel' }[end.result] || '', minutes: Math.max(1, minutes || 1), place: placeOf(zone) };
  f.seen = of('bystander').length;
  f.rumor = !f.seen || f.result === 'duel';
  // Between players: how many of them there were, and how many were still standing at the end.
  f.fighters = came.length;
  f.stands = (end.winners || (end.winner ? [end.winner] : [])).length;
  const crime = CRIMES.find(c => c[0].test((st.name || '') + ' ' + (st.scenario || '')));
  f.crime = crime ? crime[1] : '';
  // The heroes, and what each did.
  f.heroes = team.map(a => {
    const h = (heroes || {})[a.charId] || {}, name = h.secret ? '' : h.name || a.name;
    return { id: a.charId, sid: a.steamid || a.id, name, down: !!a.down && !a.under, dead: !!(a.inj && a.inj.dead), beat: 0, cleared: 0 };
  });
  const byId = {}; team.forEach((a, i) => { byId[a.id] = f.heroes[i]; });
  // The other side.
  const foes = of('enemy'), names = [], groups = {}, same = {};
  foes.forEach(a => { same[a.name] = (same[a.name] || 0) + 1; });
  const word = a => noun(a.name) || (same[a.name] > 1 ? lower(a.name) : '');
  foes.forEach(a => { const w = word(a); if (w) groups[w] = (groups[w] || 0) + 1; else names.push(a.name); });
  f.count = foes.length;
  const kinds = Object.entries(groups).sort((x, y) => y[1] - x[1]).map(([w, n]) => n === 1 ? a_(w) : num(n) + ' ' + plural(w));
  const parts = names.length > 2 ? names.slice(0, 1).concat(num(foes.length - 1) + ' others') : names.concat(kinds);
  f.foes = !foes.length ? 'somebody' : parts.length <= 3 ? list(parts) : num(foes.length) + ' attackers';
  f.foesHead = parts.length === 1 && foes.length === 1 ? bare(f.foes) : f.foes;
  f.robots = foes.length > 0 && foes.every(a => /robot|drone|turret/i.test(a.name) || (a.immune || []).includes('fort'));
  const boss = foes.filter(a => !a.minion && a.down).sort((x, y) => (y.defs ? y.defs.tough : 0) - (x.defs ? x.defs.tough : 0))[0];
  f.boss = boss ? word(boss) || boss.name : '';
  f.guns = foes.some(a => (a.attacks || []).some(k => k.range === 'ranged' && /pistol|rifle|gun|shot|revolver/i.test(k.name)));
  f.ran = foes.filter(a => a.fled && a.gone).length;
  // Nobody on either side has an injury to show for it: they were put to sleep, held or the like.
  f.gentle = foes.concat(team).every(a => !(a.down && !a.under) && !(a.inj && (a.inj.bruises || a.inj.staggered || a.inj.out)));
  // Bystanders by the plain word for them, or their name.
  const who = a => { const w = noun(a.name); return w === 'bystander' ? 'a bystander' : w ? a_(w) : a.name; };
  f.hurt = []; f.freed = [];
  let last = {}, blows = 0; const held = {}, went = new Set(), saw = new Set(), aimed = new Map(), put = new Map();
  for (const e of events || []) {
    const t = st.actors[e.target], by = byId[e.actor];
    if (e.deliberate) { const h = by || byId[e.by]; if (h) { went.add(h); if (!e.unseen) saw.add(h); } if (t && t.kind === 'bystander') { if (!aimed.has(t.id)) aimed.set(t.id, { who: who(t), by: new Set() }); aimed.get(t.id).by.add(h); } }
    if (['attack', 'miss', 'area', 'down'].includes(e.type)) blows++;
    if (['attack', 'area', 'stray', 'secondary', 'takedown'].includes(e.type)) last = e;
    // Back up again: whoever put that one down has it to do over.
    else if (e.type === 'up') put.delete(e.target);
    // Somebody an attack only put to sleep or the like (why) isn't hurt, unless it was done to them on purpose.
    else if (e.type === 'down' && t && !(t.kind === 'bystander' && e.why && !e.deliberate)) {
      // A hurt bystander's own line says who did it. Before it did, the line above it was the best guess.
      const from = byId[(t.kind === 'bystander' || e.why) && e.by || last.actor];
      if (t.kind === 'bystander') f.hurt = f.hurt.filter(h => h.id !== t.id).concat({ id: t.id, who: who(t), hero: from ? from.name : '', byHero: !!from, how: e.deliberate ? 'purpose' : last.type === 'stray' ? 'stray' : last.type === 'area' ? 'area' : 'attack' });
      else if (t.kind === 'enemy' && from) put.set(t.id, from);
    } else if (e.type === 'grab' && t) held[e.actor] = t;
    else if ((e.type === 'pull_free' || e.type === 'talk_down') && e.ok && held[e.target]) { f.freed.push({ who: who(held[e.target]), hero: by ? by.name : '', how: e.type === 'pull_free' ? 'pull' : 'talk' }); delete held[e.target]; }
    else if (e.type === 'release' && held[e.actor]) { if (!f.freed.some(x => x.who === who(held[e.actor])) && f.result === 'won') f.freed.push({ who: who(held[e.actor]), hero: '', how: 'won' }); delete held[e.actor]; }
    else if (e.type === 'cleared' && by) by.cleared++;
  }
  put.forEach(h => { h.beat++; });
  // Someone hurt after being let go didn't walk free.
  f.freed = f.freed.filter(x => !f.hurt.some(h => h.who === x.who));
  // Heroes who went for a bystander on purpose (bad), and who they went for (prey). That is the story then.
  // unseen: a power hid them every time they did it, so nobody can say it was them. One who ends up lying there in plain sight
  // is known all the same. When others were seen at it, prey is only who those went for.
  f.bad = f.heroes.filter(h => went.has(h));
  team.forEach((a, i) => { const h = f.heroes[i]; if (went.has(h) && !saw.has(h) && !(a.down && !(a.parts || []).some(p => p.steps && p.on))) h.unseen = true; });
  const caught = f.bad.filter(h => !h.unseen);
  f.prey = [...aimed.values()].filter(x => !caught.length || caught.some(h => x.by.has(h))).map(x => x.who);
  if (f.bad.length && !f.count) f.result = 'prey';
  // They slipped in and out and nobody ever laid a hand on anybody: nothing happened.
  if (f.result === 'left' && !blows && team.every(a => a.hid || a.left)) f.result = '';
  const known = f.heroes.filter(h => h.name).map(h => h.name), lost = f.heroes.length - known.length;
  f.names = f.rumor ? [] : f.heroes.filter(h => h.name && !h.unseen).map(h => h.name);
  f.badNames = f.rumor ? [] : f.bad.filter(h => h.name && !h.unseen).map(h => h.name);
  const some = known.concat(lost ? [lost === 1 ? 'a stranger' : num(lost) + ' strangers'] : []);
  // (City Wire doesn't say what they are. Some would call them heroes, and that's not for the paper to decide.)
  f.hs = f.heroes.length > 3 ? num(f.heroes.length) + ' people' : list(some);
  f.hsHead = f.heroes.length > 2 ? cap(num(f.heroes.length)) + ' people' : cap(bare(list(some)));
  f.event = f.crime || (f.freed.length ? 'standoff' : 'fight');
  f.tags = new Set(f.bad.length && !f.rumor ? ['preyed', f.bad.every(h => h.unseen) ? 'unseen' : 'witnessed'].concat(f.hurt.length ? 'hurt' : []) : [f.result === 'duel' ? 'duel' : f.rumor ? 'rumor' : f.result].concat(
    f.result === 'duel' ? [f.fighters > 2 ? 'brawl' : 'pair'] : f.rumor ? [] : [f.hurt.length ? 'hurt' : 'clean', f.hurt.some(h => h.byHero && h.hero) ? 'heroHurt' : '', f.boss && f.result === 'won' ? 'boss' : '', f.robots ? 'robots' : '', f.ran ? 'ran' : '',
      f.freed.length ? 'hostage' : '', f.count >= 4 ? 'many' : '', f.heroes.length === 1 && f.count >= 3 ? 'solo' : '']).filter(Boolean));
  return f;
}

/* ---------- the story ---------- */
const pick = (r, a) => a[Math.min(a.length - 1, Math.floor(r() * a.length))];
function pickBy(r, a) { let n = r() * a.reduce((s, x) => s + x[0], 0); for (const x of a) { n -= x[0]; if (n < 0) return x[1]; } return a[a.length - 1][1]; }

export function story(f, r) {
  const at = f.place.at, one = f.heroes.length === 1, s = one ? 's' : '', H = f.hsHead, D = lasted(f.minutes), foeS = f.count === 1 ? 's' : '';
  const say = f.seen === 1 ? 'A witness says ' : 'Witnesses say ', hurt = f.hurt.length;
  if (f.rumor) return rumor(f, r);
  if (f.bad.length) return preyed(f, r);
  const heads = [], leads = [], open = [], more = [];
  const people = n => num(n) + (n === 1 ? ' person' : ' people');
  if (f.result === 'won') {
    if (f.freed.length) heads.push([4, cap(bare(f.freed[0].who)) + ' walks free after ' + f.event + ' ' + at]);
    if (f.boss) heads.push([3, cap(bare(f.boss)) + ' beaten ' + at]);
    if (hurt) heads.push([4, cap(f.event) + ' ' + at + ' stopped, ' + people(hurt) + ' hurt']);
    if (f.crime) heads.push([3, H + ' stop' + s + ' ' + f.crime + ' ' + at]);
    if (f.foesHead.length < 40) heads.push([2, H + (f.ran ? ' see' + s + ' off ' : ' take' + s + ' down ') + f.foesHead + ' ' + at]);
    if (!hurt && f.seen > 1) heads.push([1, cap(f.event) + ' ' + at + ' ends with nobody hurt']);
    leads.push(cap(/,| and /.test(f.foes) ? num(f.count) + ' attackers' : f.foes) + ', ' + people(f.heroes.length) + ' in ' + (f.count === 1 ? 'the' : 'their') + ' way, ' + D + '.');
    if (!hurt && f.seen > 1) leads.push(cap(num(f.seen)) + ' people saw it. All of them went home.');
    if (hurt) leads.push('It took ' + D + ', and ' + (hurt < 3 ? list(f.hurt.map(h => h.who)) : people(hurt)) + (hurt === 1 ? ' was' : ' were') + ' hurt.');
    open.push(say + f.hs + ' held off ' + f.foes + ' for ' + D + '.', cap(f.foes) + ' had the run of ' + f.place.name + ' until ' + f.hs + ' turned up, ' + (f.seen === 1 ? 'a witness says' : 'witnesses say') + '.');
    if (!f.ran) open.push(say + 'it took ' + f.hs + ' ' + D + ' to put ' + f.foes + ' on the ground.');
  } else if (f.result === 'lost') {
    heads.push([3, H + ' beaten ' + at]);
    if (f.foesHead.length < 34) heads.push([2, cap(f.foesHead) + ' leave' + foeS + ' ' + (one ? H : people(f.heroes.length)) + ' on the ground ' + at]);
    leads.push('It was over in ' + D + '.', cap(f.foes) + ' walked away from it.');
    open.push(say + f.hs + ' fought ' + f.foes + ' for ' + D + ' before going down.', say + f.hs + ' ' + (one ? 'was' : 'were') + ' outmatched from the start and stayed anyway. ' + cap(f.foes) + ' walked off when it was done.');
  } else {
    heads.push([3, cap(f.foesHead) + ' still out there after ' + f.event + ' ' + at], [2, H + ' back' + s + ' off ' + at]);
    leads.push(cap(f.hs) + ' left before it was over.', 'Nobody won. Nobody stayed to talk about it.');
    open.push(say + f.hs + ' fought ' + f.foes + ' for ' + D + ', then broke off and left.');
  }
  // Then what else happened, the things that matter most first.
  const them = f.count === 1 ? cap(the(f.foes, f.foes)) : 'One of them';
  f.freed.slice(0, 1).forEach(x => more.push(x.how === 'pull' && x.hero ? them + ' was holding ' + x.who + ' until ' + x.hero + ' pulled them free.' : x.how === 'talk' && x.hero ? them + ' was holding ' + x.who + '. ' + x.hero + ' talked them into letting go.'
    : them + ' held ' + x.who + ' as a shield for part of it.'));
  if (hurt === 1) {
    const h = f.hurt[0];
    more.push(cap(h.who) + ' was ' + (h.byHero && h.how === 'stray' ? 'hit by a stray shot from ' + (h.hero || 'one of them') : h.byHero && h.how === 'area' ? 'caught in a blast from ' + (h.hero || 'one of them') : 'hurt') + ' and is expected to recover.');
  } else if (hurt) {
    const h = f.hurt.find(x => x.byHero && x.hero);
    more.push(cap(hurt < 4 ? list(f.hurt.map(x => x.who)) : num(hurt) + ' people') + ' were hurt' + (h ? ', at least one of them by ' + (h.how === 'stray' ? 'a stray shot from ' : 'something ') + h.hero + (h.how === 'stray' ? '' : ' threw') : '') + '. All of them are expected to recover.');
  }
  const best = f.heroes.filter(h => h.name && h.cleared).sort((x, y) => y.cleared - x.cleared)[0];
  if (best) more.push(best.name + ' got ' + people(best.cleared) + ' out while it was still going on.');
  if (f.result === 'won') f.heroes.filter(h => h.name && h.down).slice(0, 1).forEach(h => more.push(h.name + ' was knocked out before the end.'));
  const star = f.heroes.filter(h => h.name && h.beat >= 3 && h.beat > f.count / 2)[0];
  if (star && !one) more.push(star.name + ' put down ' + num(star.beat) + ' of them alone.');
  if (f.ran && f.result === 'won' && f.count > 1) more.push(cap(num(f.ran)) + ' got away and ' + (f.ran === 1 ? 'is' : 'are') + ' still out there.');
  if (!hurt && f.result === 'won') more.push(f.gentle ? 'Nobody was hurt.' : f.seen === 1 ? 'Nobody else was hurt.' : 'Nobody watching was hurt.');
  // A headline is short when there's a short one to be had.
  const brief = heads.filter(h => h[1].length <= 62), head = pickBy(r, brief.length ? brief : heads), lead = pick(r, leads);
  // The lead may already say how long it took, and then the opening line mostly shouldn't.
  const other = lead.includes(D) && r() < .7 ? open.filter(t => !t.includes(D)) : [], first = pick(r, other.length ? other : open);
  return { head, lead, text: [first].concat(more.slice(0, 2)).join(' '), pic: 'news:' + picture(f) };
}
// A hero went for people who weren't fighting anybody. Whatever else was going on, that's what the story is about.
function preyed(f, r) {
  const known = f.bad.filter(h => !h.unseen), at = f.place.at, lost = known.length - f.badNames.length, all = f.hurt.length, s = known.length === 1 ? 's' : '';
  const them = list(f.badNames.concat(lost ? [lost === 1 ? 'a stranger' : num(lost) + ' strangers'] : [])), say = f.seen === 1 ? 'a witness says' : 'witnesses say';
  const some = !f.prey.length || f.prey.length > 2, prey = some ? (f.prey.length ? num(f.prey.length) + ' bystanders' : 'bystanders') : list(f.prey), short = some ? prey : list(f.prey.map(bare));
  const hurt = !all ? 'Nobody was hurt.' : all === 1 ? cap(the(f.hurt[0].who, 'the bystander')) + ' is expected to recover.' : cap(num(all)) + ' people were hurt. All of them are expected to recover.';
  if (!known.length) {
    const was = f.prey.length === 1 ? ' was' : ' were', others = f.names.filter(n => f.heroes.some(h => h.name === n && !h.down)), mid = f.count ? ' in the middle of the ' + f.event : '';
    const tops = [cap(short) + ' attacked ' + at + ', and nobody saw who did it', 'Nobody saw who attacked ' + short + ' ' + at], fit = tops.filter(h => h.length <= 62);
    return {
      head: pick(r, fit.length ? fit : tops), lead: pick(r, ['Whoever it was, nobody could see them.', 'It wasn’t an accident, ' + say + '.']),
      text: [pick(r, [cap(prey) + was + ' attacked ' + at + mid + ', ' + say + ', and there was nobody there.', cap(say) + ' ' + prey + was + ' attacked ' + at + mid + (mid ? ',' : '') + ' by somebody they couldn’t see.']), hurt]
        .concat(f.count && f.result === 'won' ? (others.length ? list(others) + ' stopped the ' + f.event + '.' : 'The ' + f.event + ' was stopped.') : []).concat('City Wire doesn’t have a name.').join(' '), pic: 'news:hurt'
    };
  }
  const heads = [cap(bare(them)) + ' attack' + s + ' ' + short + (f.count ? ' during ' + f.event : '') + ' ' + at, cap(bare(them)) + ' turn' + s + ' on ' + short + ' ' + at], brief = heads.filter(h => h.length <= 62);
  const lead = pick(r, ['It wasn’t an accident, ' + say + '.', f.count ? 'It had nothing to do with the ' + f.event + '.' : 'There was no crime to stop.']);
  const open = f.count ? [cap(say) + ' ' + them + ' broke off from fighting ' + f.foes + ' and went for ' + prey + ', who had nothing to do with it.']
    : [cap(say) + ' ' + them + ' attacked ' + prey + ', who had done nothing.', cap(them) + ' went for ' + prey + ', ' + say + ', and nobody knows why.'];
  const more = [hurt];
  if (known.length < f.bad.length) more.push('Somebody else was going for people too, and nobody could see who.');
  if (f.count && f.result === 'won') more.push('The ' + f.event + ' was stopped.');
  if (!f.count && known.some(h => h.down)) more.push('People fought back, and it ended with ' + (known.length === 1 ? them : 'one of them') + ' on the ground.');
  return { head: pick(r, brief.length ? brief : heads), lead, text: [pick(r, open)].concat(more).join(' '), pic: 'news:hurt' };
}
const picture = f => f.rumor ? 'rumor' : f.robots ? 'robots' : f.freed.length ? 'hostage' : f.hurt.length ? 'hurt' : f.crime === 'robbery' || f.crime === 'holdup' ? 'robbery' : f.result === 'won' ? 'win' : 'loss';

function rumor(f, r) {
  const at = f.place.at, noise = f.guns ? pick(r, ['shots', 'shots, and then a lot of shouting']) : pick(r, ['shouting and something heavy hitting a wall', 'glass breaking, over and over', 'a noise like a truck being dropped']);
  if (f.result === 'duel') return {
    head: pick(r, [cap(num(f.fighters)) + ' people seen fighting ' + at, 'Callers report a fight ' + at]), lead: (f.fighters > 2 ? 'All' : 'Both') + ' of them had powers. Nobody got a name.',
    text: 'Callers heard ' + noise + '. ' + pick(r, ['By the time anyone went to look, there was nobody to ask.'].concat(f.stands ? cap(num(f.stands)) + ' of them walked away, and nobody wanted to be the one to stop them.' : [])) + ' City Wire has not confirmed who they were.', pic: 'news:rumor'
  };
  const down = f.count - f.ran;
  const after = f.result === 'won' && down ? 'By the time anyone went to look, ' + (f.ran ? num(down) + (down === 1 ? ' person was' : ' people were') : f.foes + (f.count === 1 ? ' was' : ' were')) + ' on the ground and whoever did it was gone.'
    : f.result === 'lost' ? 'By the time anyone went to look, somebody had been dragged a long way and there was nobody to ask.' : 'By the time anyone went to look, whoever it was had gone.';
  return {
    head: pick(r, ['Callers report a fight ' + at, 'Something happened ' + at + ', and nobody saw it', 'Broken glass and no answers ' + at]), lead: 'Nobody got a clear look.',
    text: 'Callers heard ' + noise + '. ' + after + ' City Wire has not confirmed who was there.', pic: 'news:rumor'
  };
}
// Staff confirmed a hero died.
export function obituary(name, place) {
  return {
    head: name + ' is dead', lead: place ? name + ' died ' + place.at + '.' : 'The city has lost ' + name + '.',
    text: 'City Wire has confirmed that ' + name + ' has died. Their wall on Murmur stays up, and people have started leaving candles there.', pic: 'news:memorial'
  };
}

/* ---------- what people say ---------- */
// id, who says it, when it fits (every word has to be true of the fight), the line, and sometimes someone's answer to it.
// {h} a hero, {v} who was hurt, {host} the hostage, {foes}, {n} and {N} how many, {place}, {at}.
const D = 'city:dolores', M = 'city:marv', T = 'city:truth', P = 'city:priya';
export const SAID = [
  ['d1', D, 'won', 'Is {h} all right? Does anybody know them?', M, 'They come in sometimes. They’re fine I think.'],
  ['d2', D, 'won', 'I heard it through the window and called my sister'],
  ['d3', D, 'won clean', 'Thank God nobody got hurt'],
  ['d4', D, 'won', 'My niece lives two doors down from there. She’s still shaking.'],
  ['d5', D, 'won many', '{N} of them? Where do they all come from?'],
  ['d6', D, 'won', '{h}, did you drop a glove? I have it here.'],
  ['d7', D, 'won solo', 'All by yourself, {h}? Please be careful.'],
  ['d8', D, 'won clean', 'I walk past {place} every morning. I’m glad it’s over.'],
  ['d9', D, 'won', 'The whole building was out on the stairs to look'],
  ['d10', D, 'won', 'My neighbor says it was {h}. She was very sure.'],
  ['d11', D, 'heroHurt', '{h}, you hurt {v}. You should go and see them.'],
  ['d12', D, 'won hurt', 'How is {v} doing? Does anybody know?'],
  ['d13', D, 'hurt', 'Does {v} have family here? I can bring soup.'],
  ['d14', D, 'won hostage', 'Is {host} home yet? What a terrible thing.'],
  ['d15', D, 'boss', 'I know that one’s mother. She must be so ashamed.'],
  ['d16', D, 'won robots', 'Robots? In our street?'],
  ['d17', D, 'won ran', 'One of them ran past my building. I’ve locked the door.'],
  ['d18', D, 'lost', 'Is somebody with {h}? They shouldn’t be alone tonight.'],
  ['d19', D, 'lost', 'They looked so young lying there'],
  ['d20', D, 'lost', 'I left soup outside for {h}. I don’t know if they’ll find it.'],
  ['d21', D, 'left', 'I would have run too'],
  ['d22', D, 'rumor', 'I heard it too. I thought it was the pipes.'],
  ['d23', D, 'rumor', 'My super says it was the boiler. I don’t think it was the boiler.'],
  ['d24', D, 'rumor', 'Somebody left a shoe on our steps. Whose is it?'],
  ['d25', D, 'duel pair', 'Two grown people fighting in the street. Shame on both of you.'],
  ['d26', D, 'dead', '{h} carried my groceries up once. I can’t believe it.'],
  ['d27', D, 'preyed', 'What is wrong with you, {h}?'],
  ['d28', D, 'preyed witnessed', 'I saw it from my window. That was no accident.'],
  ['d29', D, 'preyed', 'Please don’t walk home alone tonight, any of you'],
  ['d30', D, 'preyed hurt', '{v} never did anything to you, {h}'],
  ['d31', D, 'preyed unseen', 'I was looking right at it and there was nobody there. I’m scared.'],
  ['d32', D, 'duel brawl', 'How many of them were fighting? I stopped counting.'],
  ['m1', M, 'won', '{h} can come by for a plate. No charge.'],
  ['m2', M, 'won clean', 'Window’s still in one piece. Good day.'],
  ['m3', M, 'won', 'If {h} comes in, breakfast is on me'],
  ['m4', M, 'won many', '{N} of them? I’d have locked up and gone home.'],
  ['m5', M, 'won', '{h}, you did all right. Come eat something.'],
  ['m6', M, 'won', 'Coffee’s free for {h} today'],
  ['m7', M, 'won', 'Saw the whole thing from the counter. Burned everything on the grill.'],
  ['m8', M, 'won clean', 'Nobody hurt and nothing broken. That doesn’t happen a lot around here.'],
  ['m9', M, 'won solo', 'One against {foes}. I wouldn’t have done it.'],
  ['m10', M, 'heroHurt', '{v} got hurt too. Nobody’s talking about that.'],
  ['m11', M, 'hurt', 'If {v} needs a meal this week, come in. Don’t worry about the money.'],
  ['m12', M, 'boss', 'That guy used to eat here. Never tipped.'],
  ['m13', M, 'won robots', 'There’s a robot arm in my alley. Somebody come and get it.'],
  ['m14', M, 'won ran', 'One of them ran straight through my kitchen. I’ve got soup all over the floor.'],
  ['m15', M, 'won hostage', '{host} can eat here for free this week. Tell them.'],
  ['m16', M, 'lost', 'Kitchen’s open if {h} needs something. Use the back door.'],
  ['m17', M, 'lost', 'Didn’t think {h} would lose that one'],
  ['m18', M, 'left', 'I don’t blame them for leaving'],
  ['m19', M, 'rumor', 'Everything on my shelf fell down. What was that?'],
  ['m20', M, 'rumor', 'Does anybody know what happened? I’m sitting here with the lights off.'],
  ['m21', M, 'duel', 'Not in front of my place please'],
  ['m22', M, 'dead', '{h} used to sit in booth four. I’m leaving it empty tonight.'],
  ['m23', M, 'preyed', '{h} doesn’t eat here anymore'],
  ['m24', M, 'preyed', 'I had {h} in here last week. Would have thrown them out if I’d known.'],
  ['m25', M, 'preyed', 'If you need to get off the street come in. We’re open.'],
  ['m26', M, 'preyed hurt', '{v} can have whatever they want here. {h} can stay out.'],
  ['m27', M, 'preyed unseen', 'If somebody’s standing in here and I can’t see them, get out'],
  ['t1', T, 'won', 'why is it always {h}. every time'],
  ['t2', T, 'won many', '{foes} just show up out of nowhere? ok'],
  ['t3', T, 'won', 'who’s paying for all that. we are'],
  ['t4', T, 'won', 'i was there. i saw the whole thing', M, 'You were behind my trash cans.'],
  ['t5', T, 'won', 'everybody’s looking at {place} now. what else happened today'],
  ['t6', T, 'won', 'thats the third one this month. im writing them all down'],
  ['t7', T, 'won clean', 'nobody hurt? who counted'],
  ['t8', T, 'won', 'there’s a camera right there. where’s the video'],
  ['t9', T, 'won', 'so now we’re supposed to say thank you'],
  ['t10', T, 'heroHurt', '{v} got hurt and nobody’s asking about it'],
  ['t11', T, 'boss', 'take one down and the next one’s already here'],
  ['t12', T, 'robots', 'who built those things. seriously who'],
  ['t13', T, 'won ran', 'some of them got away and they’re not telling us'],
  ['t14', T, 'won hostage', 'did anybody actually see the hostage', D, 'They live on my floor. Leave them alone.'],
  ['t15', T, 'lost', '{h} lost. didn’t think that could happen'],
  ['t16', T, 'lost', 'so who’s next'],
  ['t17', T, 'left', 'why did they just leave. who told them to'],
  ['t18', T, 'rumor', '{at} and nobody saw anything? come on'],
  ['t19', T, 'rumor', 'i said this would happen. nobody listened'],
  ['t20', T, 'rumor', 'it was them. i know it was', D, 'You were at my place until ten.'],
  ['t21', T, 'duel pair', 'now they’re fighting each other. great'],
  ['t22', T, 'dead', 'i said some things about {h}. i’m sorry'],
  ['t23', T, 'preyed', 'and who are we supposed to call when it’s one of them'],
  ['t24', T, 'preyed', 'i told you about {h}. i told all of you'],
  ['t25', T, 'preyed', 'i didn’t want to be right about this one'],
  ['t26', T, 'preyed unseen', 'you can’t even see them. how is nobody talking about this'],
  ['t27', T, 'duel brawl', 'that was more than two people. who were the others'],
  ['p1', P, 'won', 'I was on the 14 when it started. The driver took the long way around.'],
  ['p2', P, 'won', 'I was two doors down with my dog. We just stood there. Thank you {h}'],
  ['p3', P, 'won many', 'I counted {n}. Then I hid under a table.'],
  ['p4', P, 'won', 'People were clapping. I just wanted to go home.'],
  ['p5', P, 'won', 'My dog slept through all of it. He’s scared of plastic bags.'],
  ['p6', P, 'won clean', 'I kept checking if anybody got hurt. Nobody did!'],
  ['p7', P, 'won', 'I live right there. I’m glad somebody did something.'],
  ['p8', P, 'won solo', '{h} was on their own in there. Did anybody ask if they’re ok?'],
  ['p9', P, 'boss', 'I was close enough to see {h}’s hands shaking'],
  ['p10', P, 'hurt', 'I sat with {v} until somebody came. My coat’s ruined, I don’t care.'],
  ['p11', P, 'won hostage', 'I just saw {host}. A bit shaky but ok.'],
  ['p12', P, 'robots', 'One of the robots looked right at me. I can’t sleep.'],
  ['p13', P, 'won ran', 'One of them got on my bus after. I got off at the next stop.'],
  ['p14', P, 'lost', 'I saw {h} go down. I didn’t know what to do so I held their hand.'],
  ['p15', P, 'lost', 'Does anybody know how {h} is doing?'],
  ['p16', P, 'left', 'They ran right past me. I would have run too.'],
  ['p17', P, 'rumor', 'Was that {at}? I felt it on the bus.'],
  ['p18', P, 'rumor', 'My dog won’t walk past {place} anymore'],
  ['p19', P, 'duel pair', 'Are they both ok?'],
  ['p20', P, 'dead', 'I never said thank you. I should have.'],
  ['p21', P, 'preyed', 'I saw {h} on the street today and crossed over'],
  ['p22', P, 'preyed', 'They weren’t even fighting anybody. They were just standing there.'],
  ['p23', P, 'preyed', 'Why would {h} do that? I don’t get it.'],
  ['p24', P, 'preyed unseen', 'They could be standing next to me right now and I wouldn’t know'],
  ['p25', P, 'duel brawl', 'Is everybody ok? I heard so many voices.']
];
// Now and then somebody posts something of their own afterwards.
export const AFTER = [
  ['x1', M, 'won', 'Half price pie if you were {at} today. You look like you need it.'],
  ['x2', M, '', 'Please don’t fight in front of the diner. I just paid for that window.'],
  ['x3', M, '', 'Somebody left a boot here. It’s behind the register.'],
  ['x4', M, '', 'Half the plates are broken so lunch is on paper today'],
  ['x5', M, '', 'Somebody left four dollars and a tooth on the counter. Come get the tooth.'],
  ['x6', M, 'hurt', 'If you’re bleeding go to the hospital first. Then come eat.'],
  ['x7', D, '', 'Who do I call about a broken sidewalk?'],
  ['x8', D, '', 'Something was walking around on my roof last night. Please don’t.'],
  ['x9', D, '', 'Who is humming in the stairwell? It’s eleven at night.'],
  ['x10', D, 'won', 'Somebody helped me with my cart today and left before I could say thank you'],
  ['x11', P, '', 'I lost a blue umbrella {at}. If you find it please write me.'],
  ['x12', P, '', 'The 14 is running again'],
  ['x13', P, 'won', 'My dog’s still hiding under the bed'],
  ['x14', T, '', 'didn’t hear a single siren. not one'],
  ['x15', T, '', 'anybody else still up'],
  ['x16', T, '', 'new guy next door asked what i’m always writing down. why does he want to know']
];

// Whose name a line can use: anyone's who was there, but only an attacker's in a line about going for bystanders.
const about = (f, l) => (/\bpreyed\b/.test(l[2]) ? f.badNames : f.names) || [];
// used: the lines said lately, newest first. One said in the last couple of dozen isn't said again, and an older one is less likely.
function choose(bank, f, r, used, taken) {
  const fits = bank.map(l => {
    const on = l[2].split(' ').filter(Boolean), i = used.indexOf(l[0]);
    if (taken.has(l[1]) || !on.every(t => f.tags.has(t)) || (i >= 0 && i < 26) || (/\{h\}/.test(l[3] + (l[5] || '')) && !about(f, l).length)) return null;
    return [on.length * on.length + 1 - (i < 0 ? 0 : (1 + on.length) * (1 - i / used.length) * .9), l];
  }).filter(Boolean);
  return fits.length ? pickBy(r, fits) : null;
}
const the = (s, plain) => s === 'a bystander' ? plain : /^(a|an) /.test(s) ? 'the ' + bare(s) : s;
function fill(text, f, h) {
  const v = f.hurt.find(x => x.byHero && x.hero === h) || f.hurt[0], map = { h, v: v ? the(v.who, 'the one who got hurt') : '', host: f.freed[0] ? the(f.freed[0].who, 'the hostage') : '', foes: f.foes, n: num(f.count), N: cap(num(f.count)), place: f.place.name, at: f.place.at };
  return cap1(text, text.replace(/\{(\w+)\}/g, (_, k) => map[k]));
}
// A line that opened with a filled-in word gets its capital; the one who never uses capitals doesn't.
const cap1 = (was, now) => was.startsWith('{') ? cap(now) : now;
// The replies under a story, in order: {who, line, text, mins (after the story), about (whose name came up)}.
export function replies(f, r, used = []) {
  const n = f.tags.has('dead') ? 4 : f.rumor ? 2 + Math.floor(r() * 2) : Math.min(4, 2 + Math.floor(r() * 2) + (f.seen > 4 || f.count > 4 ? 1 : 0)), out = [], taken = new Set();
  let at = 0;
  for (let i = 0; i < n; i++) {
    const l = choose(SAID, f, r, used, taken); if (!l) break;
    taken.add(l[1]);
    const guilty = /heroHurt/.test(l[2]) && f.hurt.find(x => x.byHero && x.hero), h = guilty ? guilty.hero : about(f, l).length ? pick(r, about(f, l)) : '';
    at += 1 + r() * (i ? 9 : 3);
    const say = (who, line, text) => out.push({ who, line, text: who === T ? fill(text, f, h).replace(/^./, c => c.toLowerCase()) : fill(text, f, h), mins: at, about: /\{h\}/.test(text) ? h : '' });
    say(l[1], l[0], l[3]);
    if (l[4]) { at += .5 + r() * 2; say(l[4], l[0] + 'b', l[5]); }
  }
  return out;
}
export function aftermath(f, r, used = []) {
  const l = choose(AFTER, f, r, used, new Set());
  return l ? { who: l[1], line: l[0], text: fill(l[3], f, ''), mins: 25 + r() * 110 } : null;
}

/* ---------- followers ---------- */
// How many of the city start following a hero after a story. Being seen, winning and nobody getting hurt are what count.
export function fans(f, h, r) {
  if (f.rumor || !h.name || (f.bad || []).includes(h)) return 0;
  const size = 24 * Math.min(12, f.count) + (f.boss ? 90 : 0), crowd = Math.min(1.6, .6 + f.seen / 10);
  const how = f.result === 'won' ? (f.hurt.some(x => x.byHero && x.hero === h.name) ? .3 : f.hurt.length ? .6 : 1) : f.result === 'lost' ? .25 : .1;
  return Math.round(size * crowd * how * (.8 + r() * .4));
}
