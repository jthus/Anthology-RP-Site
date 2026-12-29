// A whole sheet as text, for staff to read in the game: functions/api/staff/sheet.js. The same numbers as on the staff desk, so
// worked out with everything the sheet has, whatever they carry right now. Nothing is written here.
//   tabs: [{id, name, parts: [{id, title, side, rows: [{name, value, lines: [], bad}]}]}]
// Every part has the same shape. side: beside the title, like "28 points". lines: sentences under a row, each at most PIECE long.
// bad: over a limit. A text without a name of its own is a row with only lines. A part, or a tab, with nothing in it is left out.
import { SHEET, HUMAN, withServerFacts, charName, shape } from './server.js';
import { rulesFor, SLOTS } from './gear.js';
import { loadoutFor, rowsOf } from './things-db.js';
import { defOf } from './things.js';

const PIECE = 400;
const num = v => Number(v) || 0, str = v => String(v ?? '').trim();
const sgn = n => (n < 0 ? '−' : '+') + Math.abs(n), pts = n => n + (n === 1 ? ' point' : ' points');
const row = (name, value, lines, bad) => ({ name: str(name), value: String(value ?? ''), lines: (lines || []).filter(Boolean), bad: !!bad });
const part = (id, title, rows, side) => rows.length ? { id, title, side: side || '', rows } : null;
// A long text in pieces: one for each paragraph, and a very long paragraph cut after a sentence, or between two words.
export function pieces(text) {
  const out = [];
  for (let t of str(text).split(/\s*\n\s*/)) {
    while (t.length > PIECE) {
      const bit = t.slice(0, PIECE + 1), end = Math.max(...['. ', '! ', '? ', '… '].map(x => bit.lastIndexOf(x))), at = end > PIECE / 3 ? end + 1 : bit.lastIndexOf(' ') > 0 ? bit.lastIndexOf(' ') : PIECE;
      out.push(t.slice(0, at).trim()); t = t.slice(at).trim();
    }
    if (t) out.push(t);
  }
  return out;
}
const written = (name, text) => { const lines = pieces(text); return lines.length ? [row(name, '', lines)] : []; };
// The checks talk to the player. Staff read about somebody else.
const THEY = [[/\bYou’ve\b/g, 'They’ve'], [/\byou’re\b/g, 'they’re'], [/\bYour\b/g, 'Their'], [/\byour\b/g, 'their'], [/\bYou can\b/g, 'They can'], [/\byou\b/g, 'they']];
const aboutThem = msg => THEY.reduce((t, [a, b]) => t.replace(a, b), msg);

// An attack: what it's rolled with, and what it does.
const toHit = a => a.noRoll ? 'No roll to hit' : sgn(a.bonus) + ' to hit';
const hits = a => [(a.eff || 'Damage') + ' ' + a.effRank + (a.dc ? ', ' + a.resist + ' DC ' + a.dc : '') + (a.critOn < 20 ? ', crits on ' + a.critOn + '–20' : ''), a.holds ? SHEET.holdSays(a.holds) + '.' : ''];
// A human's fighting and shooting are advantages on the sheet, and they're shown as skills. Their points go along.
const costs = (c, sheet, human) => { const n = !human ? 0 : (sheet.adv || []).filter(a => HUMAN.HITS[a.n]).reduce((s, a) => s + Math.max(1, num(a.r)), 0); return { ...c.spent, sk: c.spent.sk + n, adv: c.spent.adv - n }; };

function numbers(c, human, spent) {
  const cap = c.pl * 2, tough = c.defs.tough + c.bullets, two = (name, a, b) => row(name, a + b + ' of ' + cap, [], a + b > cap);
  return [
    part('points', 'Points', [row('Abilities', spent.ab), row('Defenses', spent.def), row('Skills', spent.sk), row('Advantages', spent.adv), ...(human ? [] : [row('Powers', c.spent.pw)]),
      row('Spent', c.spent.total + ' of ' + c.budget, c.earned ? [pts(c.earned) + ' of these were earned by playing.'] : [], c.left < 0)], c.left < 0 ? pts(-c.left) + ' too many' : pts(c.left) + ' left'),
    part('abilities', 'Abilities', SHEET.ABIL.map(([k, name]) => row(name, c.ab[k], [human ? HUMAN.WORD[Math.max(-2, Math.min(5, c.ab[k]))] : '', c.ab[k] !== c.base[k] ? c.base[k] + ' without powers' : ''], human && (c.base[k] > c.human.stat || c.base[k] < c.human.min))), pts(c.spent.ab)),
    part('defenses', 'Defenses', [...SHEET.DEFS.map(([k, name]) => row(name, c.defs[k], k === 'tough' ? c.toughNotes : [])), row('Initiative', sgn(c.init))], pts(c.spent.def)),
    part('attacks', 'Attacks', c.attacks.map(a => row(a.name, toHit(a), hits(a), a.noRoll ? a.effRank > c.pl : a.bonus + a.effRank > cap))),
    part('limits', 'Limits at level ' + c.pl, [
      two('Dodge + Toughness', c.defs.dodge, tough), two('Parry + Toughness', c.defs.parry, tough), two('Fortitude + Will', c.defs.fort, c.defs.will),
      ...c.attacks.map(a => a.noRoll ? row(a.name + ': rank', a.effRank + ' of ' + c.pl, [], a.effRank > c.pl) : two(a.name + ': to hit + rank', a.bonus, a.effRank)),
      ...[c.skills.filter(s => s.r > 0).sort((a, b) => b.total - a.total)[0]].filter(Boolean).map(s => row('Highest skill', sgn(s.total) + ' of ' + sgn(c.skTop), [], s.total > c.skTop))])
  ];
}
function skills(c, sheet, rules, human, spent) {
  const named = s => s.n + (s.s !== undefined ? ': ' + (str(s.s) || 'not named yet') : ''), abil = Object.fromEntries(SHEET.ABIL), steps = n => n + (n === 1 ? ' rank' : ' ranks');
  const all = human ? HUMAN.skillRows(sheet, c).map(s => ({ name: s.n, r: s.r, has: s.r > 0, total: s.total, usable: s.usable, line: steps(s.r) }))
    : c.skills.map(s => ({ name: named(s), r: s.r, has: s.has, total: s.total, usable: s.r > 0 || !s.trained, line: abil[s.ab] + ' ' + s.abv + ', ' + steps(s.r) + (s.other ? ', ' + sgn(s.other) + ' from powers' : '') }));
  const show = (s, line) => row(s.name, s.usable ? sgn(s.total) : '–', line, s.r > 0 && s.total > c.skTop), has = all.filter(s => s.has).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const adv = (sheet.adv || []).filter(a => !human || !HUMAN.HITS[a.n]).map(a => {
    const x = rules.advantages.find(y => y.n === a.n) || {}, says = human && HUMAN.ADV.find(y => y[0] === a.n);
    return row(a.n, x.ranked ? 'Rank ' + Math.max(1, num(a.r) || 1) : '', [str(a.note), a.n === 'Improved Critical' && str(a.atk) ? 'For ' + str(a.atk) + '.' : '', says ? says[2] : x.d, SHEET.advNote(a.n, a)]);
  });
  return [part('skills', 'Skills', has.map(s => show(s, [s.line])), pts(spent.sk)), part('advantages', 'Advantages', adv, pts(spent.adv)),
    part('untrained', 'Without training', all.filter(s => !s.has).map(s => show(s, s.usable ? [] : ['Can’t be used without training.'])))];
}
function powers(c, rules) {
  const R = globalThis.ANTH_RANKS || {}, does = p => { const f = typeof R[p.pw.n] === 'function' ? R[p.pw.n] : (R[p.pw.n] || {}).f; try { return f ? f(Math.max(1, num(p.pw.r) || 1), p.pw)[0] : p.cat.d; } catch { return p.cat.d; } };
  // The list of ranks speaks of any attack. What this one comes to has been worked out.
  const says = p => { const a = c.attacks.find(x => x.id === p.id); return a ? [toHit(a) + '. ' + hits(a)[0] + '.', hits(a)[1]] : [does(p)]; };
  return [part('powers', 'Powers', c.powers.map(p => p.missing ? row(p.pw.name || p.pw.n, '', ['This power isn’t on the list anymore.'], true)
    : row(p.pw.name || p.pw.n, pts(p.cost), [SHEET.powerLine(p, rules), ...says(p), str(p.pw.look) ? 'What it looks like: ' + str(p.pw.look) : '', SHEET.powerNote(p.pw.n, p.pw)])), pts(c.spent.pw))];
}
async function gear(env, r, sheet, rules, c) {
  const rows = r.things_rev ? await rowsOf(env, r.id) : null, lo = await loadoutFor(env, r, sheet, rules.gear, rows);
  const things = (rows || []).filter(t => t.char_id === r.id && !t.gone_at && t.kind !== 'gear').map(t => { let data = {}; try { data = JSON.parse(t.data) || {}; } catch { /* nothing kept about it */ } return { t, def: defOf(t.kind, t.item, rules.gear, data) }; }).filter(x => x.def);
  const label = Object.fromEntries(SLOTS.map(s => [s.id, s.label])), own = o => row(o.name, '', [o.name !== o.item.n ? o.item.n : '', o.d, o.sheet === false ? 'They got it from somebody.' : '']), other = x => row(x.t.name || x.def.name, '', [x.def.text]);
  const on = SLOTS.filter(s => lo.slots[s.id]).map(s => ({ ...own(lo.by[lo.slots[s.id]]), value: label[s.id] })), rest = lo.stowed.filter(o => !lo.taken[o.n]), spot = s => things.filter(x => x.t.spot === s);
  return [
    part('carried', 'Carried', on.concat(spot('bag').map(x => ({ ...other(x), value: 'Bag' })))),
    part('pockets', 'In their pockets', rest.filter(o => o.where === 'pocket').map(own).concat(spot('pocket').map(other))),
    part('stash', 'In the stash', rest.filter(o => o.where !== 'pocket').map(own).concat(spot('stash').map(other))),
    part('taken', 'Taken from them by staff', lo.stowed.filter(o => lo.taken[o.n]).map(o => { const x = own(o); x.lines.push(...pieces(lo.taken[o.n].note)); return x; })),
    part('special', 'Not on the gear list', (sheet.custom || []).filter(x => str(x.n)).map(x => row(x.n, num(x.ep) + ' equipment points', pieces(x.note)))),
    c.ep.have || c.ep.spent ? part('equipment', 'Equipment points', [row('Spent', c.ep.spent + ' of ' + c.ep.have, [], c.ep.spent > c.ep.have)]) : null
  ];
}
const TELL = { no: 'No. They pass for anyone else on the street.', sometimes: 'Sometimes: when the power is working, or up close.', yes: 'Yes, at a glance.' };
function story(sheet, human) {
  const st = sheet.story, mo = st.motivation || {}, kinds = (st.complications || []).filter(k => k && k.n);
  return [
    ...(human ? [part('who', 'Who they are', written('', HUMAN.story(sheet, SHEET.ABIL).join('\n'))), part('later', 'Could it happen to them?', [row('', '', [HUMAN.laterSays(sheet) || 'Not answered.'])])] : [
      part('origin', 'Where it comes from', written('', st.mutation)), part('shows', 'Can people tell?', TELL[st.shows] ? [row('', '', [TELL[st.shows]])] : []), part('look', 'How they look', written('', st.look))]),
    part('motivation', 'Motivation', str(mo.n) ? [row(mo.n, '', pieces(mo.note))] : []), part('complications', 'Complications', kinds.map(k => row(k.n, '', pieces(k.note)))),
    part('personality', 'Personality', written('', st.personality)), part('people', 'People in their life', (st.people || []).filter(p => p && (str(p.name) || str(p.who))).map(p => row(str(p.name) || 'Somebody', '', pieces(p.who)))),
    part('backstory', 'Backstory', written('', st.backstory)), part('notes', 'Notes', written('', sheet.notes))
  ];
}
function profile(r, sheet, human) {
  const id = sheet.id, nm = SHEET.namesOf(id), some = list => list.filter(x => str(x[1])).map(x => row(x[0], str(x[1])));
  return [
    part('names', 'Names', some([['First name', nm.first], ['Last name', nm.last], ['Alias', id.hero], ...(human ? [] : [['Identity', id.identity === 'public' ? 'Everybody knows who they are' : 'Secret']])])),
    part('details', 'Details', some([['Gender', id.gender], ['Age', id.age], ['Height', id.height], ['Weight', id.weight], ['Eye color', id.eyes], ['Hair', id.hair], ['Affiliation', id.group], ['Home base', id.base], ['Picture', str(sheet.story.art) ? 'On the website' : '']])),
    part('player', 'Player', some([['Steam name', r.owner_name], ['Steam ID', r.steamid], ['Discord', r.owner_discord ? '@' + r.owner_discord : ''], ['Name on the sheet', id.player]]))
  ];
}

// r: the character's row, with owner_name, owner_discord and reviewer_name beside it.
const WAITS = { draft: 'Not sent in. The player is still working on it.', submitted: 'Waiting for an answer.', retired: 'Retired.', dead: 'Dead.' };
export async function readSheet(env, r) {
  const rules = await rulesFor(env), sheet = withServerFacts(r, JSON.parse(r.data || '{}')), human = sheet.kind === 'human', c = SHEET.compute(sheet, rules), s = shape(r), spent = costs(c, sheet, human);
  const by = r.reviewed_by === r.steamid ? 'by the player themselves' : 'by ' + (r.reviewer_name || 'staff'), settled = ['approved', 'retired', 'dead'].includes(r.status);
  const tab = (id, name, parts) => { const p = parts.filter(Boolean); return p.length ? [{ id, name, parts: p }] : []; };
  const checks = c.issues.filter(i => !(settled && (i.key === 'name' || i.key === 'parked'))), says = f => checks.filter(f).map(i => i.key === 'fights' ? i.msg.slice(0, i.msg.lastIndexOf(' You can keep')) : aboutThem(i.msg));
  return {
    sheet: {
      id: r.id, name: charName(sheet), kind: human ? 'human' : 'mutant', status: r.status, says: r.status === 'approved' ? 'Approved ' + by + '.' : r.status === 'changes' ? 'Sent back ' + by + '. It’s with the player.' : WAITS[r.status],
      sid: r.steamid, player: r.owner_name || '', discord: r.owner_discord || '', sent_at: r.submitted_at || 0, seen: String(r.submitted_at || ''), level: c.pl, spent: c.spent.total, budget: c.budget, left: c.left, note: s.staff_note
    },
    // What stops it from being right, then what's only worth knowing.
    problems: says(i => i.lvl === 'err' || i.lvl === 'todo'), hints: says(i => i.lvl !== 'err' && i.lvl !== 'todo'),
    asks: settled && r.status !== 'approved' ? [] : [s.retire_requested_at ? 'They asked to retire this character.' + (s.retire_reason ? ' Why: ' + s.retire_reason : '') : '', s.change_asked_at ? 'They want to add ' + (s.change_kind === 'power' ? 'a new power' : 'an extra to a power') + '. Staff answer that on the website.' : ''].filter(Boolean),
    tabs: [...tab('numbers', 'Numbers', numbers(c, human, spent)), ...tab('skills', 'Skills and advantages', skills(c, sheet, rules, human, spent)), ...tab('powers', 'Powers', powers(c, rules)),
      ...tab('gear', 'Gear', await gear(env, r, sheet, rules, c)), ...tab('story', 'Story', story(sheet, human)), ...tab('profile', 'Profile', profile(r, sheet, human))]
  };
}
