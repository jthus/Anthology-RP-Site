// City Wire: the story the server writes when a fight ends, and what the city's people say under it.
// Every fact in a story comes from the fight's own record. If no bystander was there, nobody knows who did it, so the
// story is a rumor and names no one. A hero no eye could see when they went for a bystander isn't named either.
// Before anything is written, two questions. Did anybody see them use a power? If not, neither the story nor what people say
// under it says or hints that they have any (lib/witness.js, f.powers). And is there a reason to know their name? Only when the
// sheet says their identity is public. Everybody else is what a witness would say: "a man with black hair".
// Nothing here touches the database (lib/news-db.js saves what this writes).
import { cap } from './phone.js';
import { powersSeen } from './witness.js';

/* ---------- words ---------- */
const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
export const num = n => NUM[n] || String(n);
export const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const a_ = n => (/^[aeiou]/i.test(n) ? 'an ' : 'a ') + n;
const bare = s => s.replace(/^(a|an|the) /, '');
export function plural(n) {
  const w = n.split(' '), x = w.pop();
  const y = /(^|[^u])man$/i.test(x) ? x.slice(0, -2) + 'en' : /thief$/i.test(x) ? x.slice(0, -1) + 'ves' : /[^aeiou]y$/i.test(x) ? x.slice(0, -1) + 'ies' : /(s|x|z|ch|sh)$/i.test(x) ? x + 'es' : x + 's';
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
// {name, secret, look, sheet}. secret: there's no reason to know their name. look: what they look like ({short, long}). sheet: {id, powers}.
export function facts({ st, events, zone, heroes, minutes }) {
  const all = Object.values(st.actors).filter(a => !a.pending), of = k => all.filter(a => a.kind === k), end = st.end || {};
  // A street scene (two men have stopped a cook): what counts is who went for whom. Somebody who only fought another player in it isn't in the story.
  const street = end.result === 'street', came = of('player'), stood = came.filter(a => street ? a.went && (a.went.men || a.went.bystander) : a.took || a.down || a.felled), team = street || stood.length ? stood : came;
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
    return { id: a.charId, sid: a.steamid || a.id, name, look: h.look || STRANGER, powers: powersSeen(a, events, h.sheet), ...(a.did ? { did: a.did, unseen: !!a.unseen } : {}), down: !!a.down && !a.under, dead: !!(a.inj && a.inj.dead), beat: 0, cleared: 0 };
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
  f.them = of('bystander').map(who); f.hurt = []; f.freed = []; f.grabbed = [];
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
      if (t.kind === 'bystander') f.hurt = f.hurt.filter(h => h.id !== t.id).concat({ id: t.id, who: who(t), hero: from ? from.name : '', byHero: !!from, by: from, how: e.deliberate ? 'purpose' : last.type === 'stray' ? 'stray' : last.type === 'area' ? 'area' : 'attack' });
      else if (t.kind === 'enemy' && from) put.set(t.id, from);
    } else if (e.type === 'grab' && t) { held[e.actor] = t; f.grabbed.push(who(t)); }
    else if ((e.type === 'pull_free' || e.type === 'talk_down') && e.ok && held[e.target]) { f.freed.push({ who: who(held[e.target]), hero: by ? by.name : '', by, how: e.type === 'pull_free' ? 'pull' : 'talk' }); delete held[e.target]; }
    else if (e.type === 'release' && held[e.actor]) { if (!e.why && !f.freed.some(x => x.who === who(held[e.actor])) && (street || f.result === 'won')) f.freed.push({ who: who(held[e.actor]), hero: '', how: 'won' }); delete held[e.actor]; }
    else if (e.type === 'cleared' && by) by.cleared++;
  }
  put.forEach(h => { h.beat++; });
  if (street) {
    const theirs = of('bystander').filter(b => b.group), did = (type, why) => (events || []).some(e => e.type === type && e.why === why);
    f.street = { them: theirs.map(who), ids: theirs.map(b => b.id), away: theirs.length > 0 && theirs.every(b => b.cleared), turned: did('against', 'turned'), watched: did('waits', 'watching') };
    team.forEach((a, i) => { const h = f.heroes[i], p = (end.people || {})[a.id] || {}; h.went = p.went; h.how = p.how; if (a.went.bystander && !went.has(h)) { went.add(h); if (!(a.parts || []).some(x => x.steps && x.on)) saw.add(h); } });
    const good = f.heroes.filter(h => h.went === 'men'), how = k => good.some(h => h.how === k);
    // Two players who only fought each other: nothing to write about, like nobody at all.
    f.result = !f.heroes.length ? '' : how('won') ? 'won' : how('down') ? 'lost' : 'left';
    if (f.result !== 'won') f.freed = f.freed.filter(x => x.how !== 'won');
  }
  // Someone hurt after being let go didn't walk free.
  f.freed = f.freed.filter(x => !f.hurt.some(h => h.who === x.who));
  // Heroes who went for a bystander on purpose (bad), and who they went for (prey). That is the story then.
  // unseen: a power hid them every time they did it, so nobody can say it was them. One who ends up lying there in plain sight
  // is known all the same. When others were seen at it, prey is only who those went for.
  f.bad = f.heroes.filter(h => went.has(h));
  team.forEach((a, i) => { const h = f.heroes[i]; if (went.has(h) && !saw.has(h) && !(a.down && !(a.parts || []).some(p => p.steps && p.on))) h.unseen = true; });
  // Nobody can say who it was, so the line about whoever got hurt doesn't either.
  f.hurt.forEach(x => { if (x.by && x.by.unseen) { x.hero = ''; x.how = 'attack'; x.by = null; } });
  // How the story speaks of each of them after the first time.
  const some = f.heroes.filter(h => !h.name && !h.unseen), only = (h, k) => some.filter(x => x.look[k] === h.look[k]).length === 1;
  f.heroes.forEach(h => { h.ref = h.unseen ? 'somebody' : h.name || (f.heroes.length > 3 ? 'somebody' : only(h, 'short') ? 'the ' + bare(h.look.short) : only(h, 'long') ? 'the ' + bare(h.look.long) : 'one of them'); });
  // Anybody seen using a power.
  f.powers = f.heroes.some(h => !h.unseen && h.powers.length);
  const caught = f.bad.filter(h => !h.unseen);
  f.prey = [...aimed.values()].filter(x => !caught.length || caught.some(h => x.by.has(h))).map(x => x.who);
  if (f.bad.length && !f.count) f.result = 'prey';
  // They slipped in and out and nobody ever laid a hand on anybody: nothing happened.
  if (f.result === 'left' && !blows && team.every(a => a.hid || a.left)) f.result = '';
  f.names = f.rumor ? [] : f.heroes.filter(h => h.name && !h.unseen).map(h => h.name);
  f.badNames = f.rumor ? [] : f.bad.filter(h => h.name && !h.unseen).map(h => h.name);
  // (City Wire doesn't say what they are. Some would call them heroes, and that's not for the paper to decide.)
  f.hs = f.heroes.length > 3 ? num(f.heroes.length) + ' people' : called(f.heroes);
  f.hsHead = f.heroes.length > 2 ? cap(num(f.heroes.length)) + ' people' : top(f.heroes);
  f.event = f.crime || (f.freed.length ? 'standoff' : 'fight');
  f.tags = new Set(f.bad.length && !f.rumor ? ['preyed', f.bad.every(h => h.unseen) ? 'unseen' : 'witnessed'].concat(f.hurt.length ? 'hurt' : []) : [f.result === 'duel' ? 'duel' : f.rumor ? 'rumor' : f.result].concat(
    f.result === 'duel' ? [f.fighters > 2 ? 'brawl' : 'pair'] : f.rumor ? [] : [f.hurt.length ? 'hurt' : 'clean', f.hurt.some(h => h.byHero && h.hero) ? 'heroHurt' : '', f.boss && f.result === 'won' ? 'boss' : '', f.robots ? 'robots' : '', f.ran ? 'ran' : '',
      f.freed.length ? 'hostage' : '', f.count >= 4 ? 'many' : '', f.heroes.length === 1 && f.count >= 3 ? 'solo' : '']).filter(Boolean));
  if (f.powers) f.tags.add('powers');
  return f;
}

/* ---------- who it was ---------- */
const STRANGER = { short: 'a stranger', long: 'a stranger' };
// Several people by what they look like. The same twice is "two men with black hair".
const looks = (l, k) => { const n = new Map(); l.forEach(h => { const w = (h.unseen ? STRANGER : h.look)[k]; n.set(w, (n.get(w) || 0) + 1); }); return [...n].map(([w, c]) => { if (c === 1) return w; const [x, rest] = w.split(' with '); return num(c) + ' ' + plural(bare(x)) + (rest ? ' with ' + rest : ''); }); };
// The first time in a story: the ones with a name, then the rest.
const called = (l, k = 'long') => list(l.filter(h => h.name && !h.unseen).map(h => h.name).concat(looks(l.filter(h => !h.name || h.unseen), k)));
// The next time.
const again = l => list(l.filter(h => h.name && !h.unseen).map(h => h.name).concat(looks(l.filter(h => !h.name || h.unseen), 'short').map(w => 'the ' + bare(w))));
// In a headline, short and without articles. Somebody on their own who was seen using a power is that in the headline, too.
const top = l => cap(called(l, 'short').replace(/(^|, | and )an? /g, '$1')) + (l.length === 1 && !l[0].name && !l[0].unseen && l[0].powers.length ? ' with powers' : '');
// Who used powers, and what it looked like. Nothing when nobody saw any.
function powers(f, l = f.heroes) {
  const who = l.filter(h => !h.unseen && h.powers.length), x = who[0]; if (!x) return [];
  return [cap(x.ref) + ' used powers, ' + (f.seen === 1 ? 'a witness says' : 'witnesses say') + ': ' + list(x.powers.slice(0, 3)) + '.' + (who.length > 1 ? ' So did ' + (who.length === 2 ? (who[1].ref === x.ref ? 'another one' : who[1].ref) : num(who.length - 1) + ' others') + '.' : '')];
}

/* ---------- the story ---------- */
const pick = (r, a) => a[Math.min(a.length - 1, Math.floor(r() * a.length))];
function pickBy(r, a) { let n = r() * a.reduce((s, x) => s + x[0], 0); for (const x of a) { n -= x[0]; if (n < 0) return x[1]; } return a[a.length - 1][1]; }

export function story(f, r) {
  const at = f.place.at, one = f.heroes.length === 1, s = one ? 's' : '', H = f.hsHead, D = lasted(f.minutes), foeS = f.count === 1 ? 's' : '';
  const say = f.seen === 1 ? 'A witness says ' : 'Witnesses say ', hurt = f.hurt.length;
  if (f.rumor) return rumor(f, r);
  if (f.street && f.street.them.length && f.count) return street(f, r);
  if (f.bad.length) return preyed(f, r);
  const heads = [], leads = [], open = [], more = [];
  const people = n => num(n) + (n === 1 ? ' person' : ' people');
  if (f.result === 'won') {
    if (f.freed.length) heads.push([4, cap(bare(f.freed[0].who)) + ' walks free after ' + f.event + ' ' + at]);
    if (f.boss) heads.push([3, cap(bare(f.boss)) + ' beaten ' + at]);
    if (hurt) heads.push([4, cap(f.event) + ' ' + at + ' stopped, ' + people(hurt) + ' hurt']);
    if (f.crime) heads.push([3, H + ' stop' + s + ' ' + f.crime + ' ' + at]);
    if (f.foesHead.length < 40) heads.push([2, H + (f.ran ? ' see' + s + ' off ' : ' take' + s + ' down ') + f.foes + ' ' + at]);
    if (!hurt && f.seen > 1) heads.push([1, cap(f.event) + ' ' + at + ' ends with nobody hurt']);
    leads.push(cap(/,| and /.test(f.foes) ? num(f.count) + ' attackers' : f.foes) + ', ' + people(f.heroes.length) + ' in ' + (f.count === 1 ? 'the' : 'their') + ' way, ' + D + '.');
    if (!hurt && f.seen > 1) leads.push(cap(num(f.seen)) + ' people saw it. All of them went home.');
    if (hurt) leads.push('It took ' + D + ', and ' + (hurt < 3 ? list(f.hurt.map(h => h.who)) : people(hurt)) + (hurt === 1 ? ' was' : ' were') + ' hurt.');
    open.push(say + f.hs + ' held off ' + f.foes + ' for ' + D + '.', cap(f.foes) + ' had the run of ' + f.place.name + ' until ' + f.hs + ' turned up, ' + (f.seen === 1 ? 'a witness says' : 'witnesses say') + '.');
    if (!f.ran) open.push(say + 'it took ' + f.hs + ' ' + D + ' to put ' + f.foes + ' on the ground.');
  } else if (f.result === 'lost') {
    heads.push([3, H + ' beaten ' + at]);
    if (f.foesHead.length < 34) heads.push([2, cap(f.foesHead) + ' leave' + foeS + ' ' + (one ? called(f.heroes, 'short') : people(f.heroes.length)) + ' on the ground ' + at]);
    leads.push('It was over in ' + D + '.', cap(f.foes) + ' walked away from it.');
    open.push(say + f.hs + ' fought ' + f.foes + ' for ' + D + ' before going down.', say + f.hs + ' ' + (one ? 'was' : 'were') + ' outmatched from the start and stayed anyway. ' + cap(f.foes) + ' walked off when it was done.');
  } else {
    heads.push([3, cap(f.foesHead) + ' still out there after ' + f.event + ' ' + at], [2, H + ' back' + s + ' off ' + at]);
    leads.push(cap(f.hs) + ' left before it was over.', 'Nobody won. Nobody stayed to talk about it.');
    open.push(say + f.hs + ' fought ' + f.foes + ' for ' + D + ', then broke off and left.');
  }
  // Then what else happened, the things that matter most first.
  const them = f.count === 1 ? cap(the(f.foes, f.foes)) : 'One of them';
  f.freed.slice(0, 1).forEach(x => more.push(x.how === 'pull' && x.by ? them + ' was holding ' + x.who + ' until ' + x.by.ref + ' pulled them free.' : x.how === 'talk' && x.by ? them + ' was holding ' + x.who + '. ' + cap(x.by.ref) + ' talked them into letting go.'
    : them + ' held ' + x.who + ' as a shield for part of it.'));
  if (hurt === 1) {
    const h = f.hurt[0];
    more.push(cap(h.who) + ' was ' + hitBy(h) + ' and is expected to recover.');
  } else if (hurt) {
    const h = f.hurt.find(x => x.by);
    more.push(cap(hurt < 4 ? list(f.hurt.map(x => x.who)) : num(hurt) + ' people') + ' were hurt' + (h ? ', at least one of them by ' + (h.how === 'stray' ? 'a stray shot from ' : 'something ') + h.by.ref + (h.how === 'stray' ? '' : ' threw') : '') + '. All of them are expected to recover.');
  }
  const best = f.heroes.filter(h => h.cleared).sort((x, y) => y.cleared - x.cleared)[0];
  if (best) more.push(cap(best.ref) + ' got ' + people(best.cleared) + ' out while it was still going on.');
  if (f.result === 'won') f.heroes.filter(h => h.down).slice(0, 1).forEach(h => more.push(cap(h.ref) + ' was knocked out before the end.'));
  const star = f.heroes.filter(h => h.beat >= 3 && h.beat > f.count / 2)[0];
  if (star && !one) more.push(cap(star.ref) + ' put down ' + num(star.beat) + ' of them alone.');
  if (f.ran && f.result === 'won' && f.count > 1) more.push(cap(num(f.ran)) + ' got away and ' + (f.ran === 1 ? 'is' : 'are') + ' still out there.');
  if (!hurt && f.result === 'won') more.push(f.gentle ? 'Nobody was hurt.' : f.seen === 1 ? 'Nobody else was hurt.' : 'Nobody watching was hurt.');
  // A headline is short when there's a short one to be had.
  const brief = heads.filter(h => h[1].length <= 62), head = pickBy(r, brief.length ? brief : heads), lead = pick(r, leads);
  // The lead may already say how long it took, and then the opening line mostly shouldn't.
  const other = lead.includes(D) && r() < .7 ? open.filter(t => !t.includes(D)) : [], first = pick(r, other.length ? other : open);
  return { head, lead, text: [first].concat(powers(f), more.slice(0, 2)).join(' '), pic: 'news:' + picture(f) };
}
// A hero went for people who weren't fighting anybody. Whatever else was going on, that's what the story is about.
function preyed(f, r) {
  const known = f.bad.filter(h => !h.unseen), at = f.place.at, all = f.hurt.length, s = known.length === 1 ? 's' : '';
  const them = called(known), say = f.seen === 1 ? 'a witness says' : 'witnesses say';
  const some = !f.prey.length || f.prey.length > 2, prey = some ? (f.prey.length ? num(f.prey.length) + ' bystanders' : 'bystanders') : list(f.prey), first = some ? prey : list(f.prey.map(bare));
  const hurt = !all ? 'Nobody was hurt.' : all === 1 ? cap(the(f.hurt[0].who, 'the bystander')) + ' is expected to recover.' : cap(num(all)) + ' people were hurt. All of them are expected to recover.';
  if (!known.length) {
    const was = f.prey.length === 1 ? ' was' : ' were', others = f.names.filter(n => f.heroes.some(h => h.name === n && !h.down)), mid = f.count ? ' in the middle of the ' + f.event : '';
    const tops = [cap(first) + ' attacked ' + at + ', and nobody saw who did it', 'Nobody saw who attacked ' + prey + ' ' + at], fit = tops.filter(h => h.length <= 62);
    return {
      head: pick(r, fit.length ? fit : tops), lead: pick(r, ['Whoever it was, nobody could see them.', 'It wasn’t an accident, ' + say + '.']),
      text: [pick(r, [cap(prey) + was + ' attacked ' + at + mid + ', ' + say + ', and there was nobody there.', cap(say) + ' ' + prey + was + ' attacked ' + at + mid + (mid ? ',' : '') + ' by somebody they couldn’t see.']), hurt]
        .concat(f.count && f.result === 'won' ? (others.length ? list(others) + ' stopped the ' + f.event + '.' : 'The ' + f.event + ' was stopped.') : []).concat('City Wire doesn’t have a name.').join(' '), pic: 'news:hurt'
    };
  }
  const heads = [top(known) + ' attack' + s + ' ' + prey + (f.count ? ' during ' + f.event : '') + ' ' + at, top(known) + ' turn' + s + ' on ' + prey + ' ' + at], brief = heads.filter(h => h.length <= 62);
  const lead = pick(r, ['It wasn’t an accident, ' + say + '.', f.count ? 'It had nothing to do with the ' + f.event + '.' : 'There was no crime to stop.']);
  const open = f.count ? [cap(say) + ' ' + them + ' broke off from fighting ' + f.foes + ' and went for ' + prey + ', who had nothing to do with it.']
    : [cap(say) + ' ' + them + ' attacked ' + prey + ', who had done nothing.', cap(them) + ' went for ' + prey + ', ' + say + ', and nobody knows why.'];
  const more = [...powers(f, known), hurt];
  if (known.length < f.bad.length) more.push('Somebody else was going for people too, and nobody could see who.');
  if (f.count && f.result === 'won') more.push('The ' + f.event + ' was stopped.');
  if (!f.count && known.some(h => h.down)) more.push('People fought back, and it ended with ' + (known.length === 1 ? again(known) : 'one of them') + ' on the ground.');
  return { head: pick(r, brief.length ? brief : heads), lead, text: [pick(r, open)].concat(more).join(' '), pic: 'news:hurt' };
}

const others = f => f.count === 1 ? the(f.foes, f.foes) : /^(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+) [^,]*$/.test(f.foes) && !/ and /.test(f.foes) ? 'the ' + f.foes : f.foes.replace(/(^|, | and )an? /g, '$1the ');
// How somebody who wasn't fighting got hurt, as far as it's known.
const hitBy = h => h.byHero && h.how === 'stray' ? 'hit by a stray shot from ' + (h.by ? h.by.ref : 'one of them') : h.byHero && h.how === 'area' ? 'caught in a blast from ' + (h.by ? h.by.ref : 'one of them') : 'hurt';
const short = heads => { const fit = heads.filter(h => h.length <= 62); return fit.length ? fit : heads; };
// Somebody walked in on two men who had stopped a cook, and went for the men, for the cook, or for all of them.
function street(f, r) {
  const S = f.street, at = f.place.at, say = f.seen === 1 ? 'a witness says' : 'witnesses say', them = list(S.them), one = S.them.length === 1, cook = one ? the(S.them[0], 'the bystander') : 'they', men = others(f);
  const good = f.heroes.filter(h => h.went === 'men'), bad = f.bad, all = bad.length > 0 && bad.every(h => h.went === 'both'), s = l => l.length === 1 ? 's' : '', open = cap(f.foes) + ' had stopped ' + them + ' ' + at;
  // How it went for the one they had stopped. Somebody hurt who had nothing to do with any of it comes with them.
  const hurt = f.hurt.length > 2 ? cap(num(f.hurt.length)) + ' people were hurt. All of them are expected to recover.' : f.hurt.length ? cap(list(f.hurt.map(h => the(h.who, 'a bystander')))) + (f.hurt.length === 1 ? ' was ' + hitBy(f.hurt[0]) + ' and is' : ' were hurt and are') + ' expected to recover.' : '';
  // Somebody was held as a shield, and maybe one of those who stepped in got them out of it.
  const got = f.freed.find(x => x.how !== 'won'), held = got ? got.who : f.grabbed[0], T = held && the(held, 'the bystander'), saver = got && (got.by ? got.by.ref : f.heroes.length === 1 ? f.heroes[0].ref : 'somebody');
  const one_ = f.count === 1 ? cap(men) : /^the (two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+) /.test(men) ? 'One of ' + men : 'One of the attackers';
  const shield = !held ? [] : [!got ? one_ + ' held ' + T + ' as a shield for part of it.' : one_ + ' grabbed ' + T + ', and ' + saver + (got.how === 'pull' ? ' pulled ' + T + ' free.' : ' talked them into letting go.')];
  const fate = hurt || cap(one ? cook : list(S.them.map(w => the(w, 'the bystander')))) + (S.away ? ' got away.' : one ? ' wasn’t hurt.' : ' weren’t hurt.');
  if (bad.length) {
    const seen = bad.filter(h => !h.unseen), X = called(seen);
    const heads = !seen.length ? [cap(list(S.them.map(bare))) + ' attacked ' + at + ', and nobody saw who did it'] : all ? [top(seen) + ' go' + (bad.length === 1 ? 'es' : '') + ' for everybody ' + at, top(seen) + ' attack' + s(seen) + ' ' + them + ' and ' + f.foes + ' ' + at] : [top(seen) + ' attack' + s(seen) + ' ' + them + ' ' + at, top(seen) + ' go' + (seen.length === 1 ? 'es' : '') + ' for ' + them + ' ' + at];
    const text = [open + ', ' + say + '. Then ' + (seen.length ? X + ' came' : 'somebody nobody could see came') + ' and went for ' + (all ? 'all of them' : cook === 'they' ? 'them' : cook) + (all ? '.' : ' as well.')];
    if (S.turned) text.push(cap(men) + ' turned on ' + (X && seen.length === bad.length ? again(seen) : 'them') + ' for it.'); else if (S.watched && !all && !good.length && !bad.some(h => h.went === 'both')) text.push(cap(men) + ' stood by and let it happen.');
    const also = good.concat(all ? [] : seen.filter(h => h.went === 'both'));
    if (also.length) text.push(cap(also.every(h => seen.includes(h)) ? again(also) : called(also)) + ' went for ' + men + '.');
    text.push(...powers(f, seen.concat(good)), ...shield);
    return { head: pick(r, short(heads)), lead: pick(r, ['It wasn’t an accident, ' + say + '.', cap(cook) + ' had done nothing to ' + (bad.length === 1 && seen.length ? 'them' : 'anybody') + '.']), text: text.concat(fate).join(' '), pic: 'news:street' };
  }
  const X = called(good), H = top(good), D = lasted(f.minutes), both = f.count === 1 ? cap(men) : f.count === 2 ? 'Both of them' : 'All of them';
  // Whoever hit the one they came for didn't help them, even if it was an accident.
  const own = f.hurt.filter(h => h.byHero && S.ids.includes(h.id)), took = H + ' take' + s(good) + ' on ' + f.foes + ' ' + at;
  const heads = f.result === 'won' ? [own.length ? cap(list(own.map(h => bare(h.who)))) + ' hurt as ' + called(good, 'short') + ' take' + s(good) + ' on ' + f.foes + ' ' + at : H + ' help' + s(good) + ' ' + them + ' ' + at, took] : f.result === 'lost' ? [H + ' beaten ' + at].concat(own.length ? [] : H + ' go' + (good.length === 1 ? 'es' : '') + ' down helping ' + them + ' ' + at) : [H + ' leave' + s(good) + ' ' + them + ' with ' + f.foes + ' ' + at, H + ' walk' + s(good) + ' away from fight ' + at];
  const end = f.result === 'won' ? (f.ran >= f.count ? both + ' ran.' : f.ran ? 'Some of them went down and the rest ran.' : both + ' ended up on the ground.') : f.result === 'lost' ? cap(again(good)) + ' went down, and ' + men + ' walked away.' : cap(again(good)) + ' left before it was over, and nobody won.';
  return { head: pick(r, short(heads)), lead: f.result === 'won' ? 'It was over in ' + D + '.' : f.result === 'lost' ? cap(men) + ' walked away from it.' : 'Nobody won.', text: [open + ' when ' + X + ' stepped in, ' + say + '.', ...powers(f, good), ...shield, end, fate].join(' '), pic: 'news:street' };
}
// The same scene without a fight. h.did: "walked" past it, "talked" them out of it, or "gave" them what they wanted. Without anybody
// who saw it there's no story, and somebody who was hidden wasn't there as far as anybody knows.
export function scene(f, r) {
  const here = f.heroes.filter(h => !h.unseen), did = k => here.filter(h => h.did === k), at = f.place.at, one = f.them.length === 1, them = list(f.them), cook = one ? the(f.them[0], 'the bystander') : them ? 'they' : '', men = others(f);
  const say = f.seen === 1 ? 'a witness says' : 'witnesses say', talked = did('talked'), gave = did('gave'), walked = did('walked');
  if (!f.seen || !here.length || !f.count) return null;
  const past = walked.length ? ' ' + cap(called(walked)) + ' saw it and walked on.' : '';
  if (talked.length || gave.length) {
    const l = talked.length ? talked : gave, X = called(l), s = l.length === 1 ? 's' : '', open = cap(f.foes) + ' had stopped ' + (them || 'somebody') + ' ' + at + ' when ' + X + ' came by, ' + say + '. ';
    if (talked.length) return { head: pick(r, short([top(l) + ' talk' + s + ' ' + f.foes + ' down ' + at, f.foesHead.length < 30 ? cap(f.foesHead) + ' back' + (f.count === 1 ? 's' : '') + ' off ' + at : cap(f.foesHead) + ' back' + (f.count === 1 ? 's' : '') + ' off'])), lead: 'Nobody threw a punch.', text: open + cap(again(l)) + ' talked to ' + men + ' until they left.' + past + (cook ? ' ' + cap(cook) + (one ? ' wasn’t hurt.' : ' weren’t hurt.') : ' Nobody was hurt.'), pic: 'news:street' };
    return { head: pick(r, short([top(l) + ' robbed ' + at, cap(f.foesHead) + ' rob' + (f.count === 1 ? 's' : '') + ' ' + called(l, 'short') + ' ' + at])), lead: 'Nobody was hurt.', text: (them ? open : cap(f.foes) + ' stopped ' + X + ' ' + at + ', ' + say + '. ') + cap(again(l)) + ' gave them what they wanted, and they left.' + past, pic: 'news:street' };
  }
  const X = called(walked), what = f.crime ? cap(f.crime) : 'Trouble';
  return { head: pick(r, short([what + ' ' + at + ', and nobody stepped in', cap(them ? list(f.them.map(bare)) : 'Somebody') + ' stopped by ' + f.foes + ' ' + at])), lead: cap(X) + ' saw it and walked on.', text: cap(f.foes) + ' stopped ' + (them || 'somebody') + ' ' + at + '. ' + (one && f.seen === 1 ? cap(cook) + ' says ' : cap(say) + ' ') + X + ' saw it and walked on. Nobody else came.', pic: 'news:street' };
}
const picture = f => f.rumor ? 'rumor' : f.robots ? 'robots' : f.freed.length ? 'hostage' : f.hurt.length ? 'hurt' : f.crime === 'robbery' || f.crime === 'holdup' ? 'robbery' : f.result === 'won' ? 'win' : 'loss';

function rumor(f, r) {
  const at = f.place.at, noise = f.guns ? pick(r, ['shots', 'shots, and then a lot of shouting']) : pick(r, ['shouting and something heavy hitting a wall', 'glass breaking, over and over'].concat(f.powers ? 'a noise like a truck being dropped' : []));
  if (f.result === 'duel') return {
    head: pick(r, [cap(num(f.fighters)) + ' people seen fighting ' + at, 'Callers report a fight ' + at]), lead: 'Nobody got a name.',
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
    text: 'City Wire has confirmed that ' + name + ' has died. People have started leaving candles.', pic: 'news:memorial'
  };
}

/* ---------- what people say ---------- */
// id, who says it, when it fits (every word has to be true of the fight), the line, and sometimes someone's answer to it.
// "powers" stands in every line that only makes sense about people with powers: nobody says those when nobody used any.
// {h} a hero whose name people know, {v} who was hurt, {host} the hostage, {foes}, {n} and {N} how many, {place}, {at}.
const E = 'city:elaine', M = 'city:marv', T = 'city:truth', J = 'city:june';
export const SAID = [
  ['d1', E, 'won', 'Is {h} all right? Does anybody know them?', M, 'They come in sometimes. They’re fine I think.'],
  ['d2', E, 'won', 'I heard it through the window and called my sister'],
  ['d3', E, 'won clean', 'Thank God nobody got hurt'],
  ['d4', E, 'won', 'A former student of mine lives two doors down from there. She’s still shaking.'],
  ['d5', E, 'won many', '{N} of them? Where do they all come from?'],
  ['d6', E, 'won', '{h}, did you drop a glove? I have it here.'],
  ['d7', E, 'won solo', 'All by yourself, {h}? Please be careful.'],
  ['d8', E, 'won clean', 'I walk past {place} every morning. I’m glad it’s over.'],
  ['d9', E, 'won', 'The whole building was out on the stairs to look'],
  ['d10', E, 'won', 'My neighbor says it was {h}. She was very sure.'],
  ['d11', E, 'heroHurt', '{h}, you hurt {v}. You should go and see them.'],
  ['d12', E, 'won hurt', 'How is {v} doing? Does anybody know?'],
  ['d13', E, 'hurt', 'Does {v} have family here? I can bring something over.'],
  ['d14', E, 'won hostage', 'Is {host} home yet? What a terrible thing.'],
  ['d15', E, 'boss', 'I think that one sat in my class once. I’m not sure.'],
  ['d16', E, 'won robots', 'Robots? In our street?'],
  ['d17', E, 'won ran', 'One of them ran past my building. I’ve locked the door.'],
  ['d18', E, 'lost', 'Is somebody with {h}? They shouldn’t be alone right now.'],
  ['d19', E, 'lost', 'They looked so young lying there'],
  ['d20', E, 'lost', 'I hope somebody is looking after {h}'],
  ['d21', E, 'left', 'I would have run too'],
  ['d22', E, 'rumor', 'I heard it too. I thought it was the pipes.'],
  ['d23', E, 'rumor', 'My super says it was the boiler. I don’t think it was the boiler.'],
  ['d24', E, 'rumor', 'Somebody left a shoe on our steps. Whose is it?'],
  ['d25', E, 'duel pair', 'Two grown people fighting in the street'],
  ['d26', E, 'dead', '{h} carried my groceries up once. I can’t believe it.'],
  ['d27', E, 'preyed', 'Why, {h}?'],
  ['d28', E, 'preyed witnessed', 'I saw it from my window. That was no accident.'],
  ['d29', E, 'preyed', 'Please don’t walk home alone, any of you'],
  ['d30', E, 'preyed hurt', '{v} never did anything to you, {h}'],
  ['d31', E, 'preyed unseen', 'I was looking right at it and there was nobody there. I’m scared.'],
  ['d32', E, 'duel brawl', 'How many of them were fighting? I stopped counting.'],
  ['m1', M, 'won', '{h} can come by for a plate. No charge.'],
  ['m2', M, 'won clean', 'Window’s still in one piece. Good day.'],
  ['m3', M, 'won', 'If {h} comes in, the food’s on me'],
  ['m4', M, 'won many', '{N} of them? I’d have locked up and gone home.'],
  ['m5', M, 'won', '{h}, you did all right. Come eat something.'],
  ['m6', M, 'won', 'Coffee’s free for {h}'],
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
  ['m19', M, 'rumor powers', 'Everything on my shelf fell down. What was that?'],
  ['m20', M, 'rumor', 'Does anybody know what happened? I’m sitting here with the lights off.'],
  ['m21', M, 'duel', 'Not in front of my place please'],
  ['m22', M, 'dead', '{h} used to sit in booth four. I’m leaving it empty.'],
  ['m23', M, 'preyed', '{h} doesn’t eat here anymore'],
  ['m24', M, 'preyed', 'I had {h} in here last week. Would have thrown them out if I’d known.'],
  ['m25', M, 'preyed', 'If you need to get off the street come in. We’re open.'],
  ['m26', M, 'preyed hurt', '{v} can have whatever they want here. {h} can stay out.'],
  ['m27', M, 'preyed unseen', 'If somebody’s standing in here and I can’t see them, get out'],
  ['t1', T, 'won', 'why is it always {h}. every time'],
  ['t2', T, 'won many', '{foes} just show up out of nowhere? ok'],
  ['t3', T, 'won', 'who’s paying for all that. we are'],
  ['t4', T, 'won', 'i was there. i saw the whole thing', M, 'You were behind my trash cans.'],
  ['t5', T, 'won', 'everybody’s looking at {place} now. what else happened that nobody’s telling us'],
  ['t6', T, 'won', 'thats the third one this month. im writing them all down'],
  ['t7', T, 'won clean', 'nobody hurt? who counted'],
  ['t8', T, 'won', 'there’s a camera right there. where’s the video'],
  ['t9', T, 'won powers', 'so now we’re supposed to say thank you'],
  ['t10', T, 'heroHurt', '{v} got hurt and nobody’s asking about it'],
  ['t11', T, 'boss', 'take one down and the next one’s already here'],
  ['t12', T, 'robots', 'who built those things. seriously who'],
  ['t13', T, 'won ran', 'some of them got away and they’re not telling us'],
  ['t14', T, 'won hostage', 'did anybody actually see the hostage', E, 'They live on my floor. Leave them alone.'],
  ['t15', T, 'lost', '{h} lost. didn’t think that could happen'],
  ['t16', T, 'lost powers', 'so who’s next'],
  ['t17', T, 'left', 'why did they just leave. who told them to'],
  ['t18', T, 'rumor', '{at} and nobody saw anything? come on'],
  ['t19', T, 'rumor powers', 'i said this would happen. nobody listened'],
  ['t20', T, 'rumor powers', 'it was them. i know it was', M, 'You were in my place until ten.'],
  ['t21', T, 'duel pair powers', 'now they’re fighting each other. great'],
  ['t22', T, 'dead', 'i said some things about {h}. i’m sorry'],
  ['t23', T, 'preyed powers', 'and who are we supposed to call when it’s one of them'],
  ['t24', T, 'preyed', 'i told you about {h}. i told all of you'],
  ['t25', T, 'preyed powers', 'i didn’t want to be right about this one'],
  ['t26', T, 'preyed unseen', 'you can’t even see them. how is nobody talking about this'],
  ['t27', T, 'duel brawl', 'that was more than two people. who were the others'],
  ['p1', J, 'won', 'i was on the 14 when it started omg. driver took the long way around'],
  ['p2', J, 'won', 'i was two doors down and just stood there. thank you {h}'],
  ['p3', J, 'won many', 'i counted {n}. then i hid under a table lol'],
  ['p4', J, 'won', 'people were clapping?? i just wanted to go home'],
  ['p5', J, 'won', 'my friend slept through ALL of it'],
  ['p6', J, 'won clean', 'kept checking if anybody got hurt. nobody did!!'],
  ['p7', J, 'won', 'that’s so close to my place. glad somebody did something'],
  ['p8', J, 'won solo', 'was {h} on their own in there?? did anybody ask if they’re ok'],
  ['p9', J, 'boss', 'i was close enough to see {h}’s hands shaking'],
  ['p10', J, 'hurt', 'sat with {v} until somebody came. my jacket’s ruined, don’t care'],
  ['p11', J, 'won hostage', 'just saw {host}. bit shaky but ok'],
  ['p12', J, 'robots', 'one of the robots looked right at me. never sleeping again'],
  ['p13', J, 'won ran', 'one of them got on my bus after?? i got off at the next stop'],
  ['p14', J, 'lost', 'i saw {h} go down. didn’t know what to do so i held their hand'],
  ['p15', J, 'lost', 'does anybody know how {h} is doing??'],
  ['p16', J, 'left', 'they ran right past me. i would’ve run too'],
  ['p17', J, 'rumor powers', 'was that {at}?? felt it on the bus'],
  ['p18', J, 'rumor', 'not walking past {place} anymore sorry'],
  ['p19', J, 'duel pair', 'are they both ok??'],
  ['p20', J, 'dead', 'i never said thank you. should have'],
  ['p21', J, 'preyed', 'saw {h} on the street and crossed over'],
  ['p22', J, 'preyed', 'they weren’t even fighting anybody. they were just standing there'],
  ['p23', J, 'preyed', 'why would {h} do that?? i don’t get it'],
  ['p24', J, 'preyed unseen', 'they could be standing next to me rn and i wouldn’t know'],
  ['p25', J, 'duel brawl', 'is everybody ok?? so many voices']
];
// Now and then somebody posts something of their own afterwards.
export const AFTER = [
  ['x1', M, 'won', 'Half price pie if you were {at}. You look like you need it.'],
  ['x2', M, '', 'Please don’t fight in front of the diner. I just paid for that window.'],
  ['x3', M, '', 'Somebody left a boot here. It’s behind the register.'],
  ['x4', M, '', 'Half the plates are broken so you’re eating off paper'],
  ['x5', M, '', 'Somebody left four dollars and a tooth on the counter. Come get the tooth.'],
  ['x6', M, 'hurt', 'If you’re bleeding go to the hospital first. Then come eat.'],
  ['x7', E, '', 'Who do I call about a broken sidewalk?'],
  ['x8', E, '', 'Somebody was walking around on my roof again. Please don’t.'],
  ['x9', E, '', 'Who keeps humming in the stairwell?'],
  ['x10', E, 'won', 'Somebody helped me with my cart and left before I could say thank you'],
  ['x11', J, '', 'lost a blue umbrella {at}, pls write me if you find it'],
  ['x12', J, '', 'the 14 is running again'],
  ['x13', J, 'won', 'i have so much footage of this and i don’t even want to look at it'],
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
