// A human in the game's character creator: the same pages as on the website (js/human-build.js), handed over as rows like
// every other step (lib/builder.js). What can be answered and what a step costs come from js/human.js and js/sheet.js.
//
// Kinds of row only these pages use (the rest are the builder's own):
//   note   words to read, with nothing to press: title is a heading (or empty), note the text
//   chips  a question whose answers are all in view: like a pick, with its choices as buttons side by side
//   tile   a card that is on or off: note says who they are, extra what it does
// A step row here has a second line in extra (what the number is worth), and a text row its example in a "hint:" flag.
import { SHEET, HUMAN as H, isEnded } from './server.js';

export const STEPS = [...H.PAGES.map(p => p.id), 'review'];
export const NAMES = [...H.PAGES.map(p => p.name), 'Review'];
const GENDERS = ['Woman', 'Man', 'Nonbinary', 'Agender', 'Genderfluid'];
const sgn = n => (n < 0 ? '-' : '+') + Math.abs(n);
const WHY = { points: ' No points left for more.', human: ' As high as a human gets with the rest of these numbers.' };

// done: nothing is missing on it. open: it can be gone to, which is everything up to the first page with something missing.
export function stepLines(cs) {
  const miss = H.PAGES.map(p => H.missing(cs.issues, p.id)), first = miss.findIndex(Boolean), stop = first < 0 ? H.PAGES.length : first;
  return STEPS.map((id, i) => ({ id, name: NAMES[i], done: i < H.PAGES.length && !miss[i], open: i <= stop }));
}
export const firstOpen = cs => (stepLines(cs).filter(s => s.open).pop() || { id: 'who' }).id;

export function view(c, step, row, choices) {
  const { row: r, ch, cs, rules } = c, h = ch.human, i = STEPS.indexOf(step), T = cs.human, left = cs.left + ' of ' + cs.budget + ' points left';
  const text = (id, title, v, max, hint) => row(id, 'text', title, { value: v, extra: max, flags: hint ? ['hint:' + hint] : [] });
  const mine = (k, title) => text(k, title, h[k], H.MAX, H.HINT[k]);
  const chips = (id, title, list, v) => row(id, 'chips', title, { value: v, options: choices(list.map(x => [x[0], x[1]])) });
  const why = {};
  const flags = key => { const d = H.stop(SHEET, ch, rules, cs, key, -1), u = H.stop(SHEET, ch, rules, cs, key, 1); why[key] = WHY[u] || ''; return [d ? '' : '-', u ? '' : '+'].filter(Boolean); };
  const head = (title, sub, info) => ({ title, sub: sub || '', chips: [left, ''], info: info || '', total: 0, from: 0, sel: '' });
  if (step === 'review') {
    const todo = H.PAGES.map((p, j) => [p, j, H.missing(cs.issues, p.id)]).filter(x => x[2]), all = H.skillRows(ch, cs).filter(s => s.r > 0).sort((a, b) => b.total - a.total);
    const no = r.status === 'submitted' ? ['no:Already with staff'] : r.status === 'approved' ? ['no:Already approved'] : todo.length ? ['no:' + todo.length + ' to finish first'] : [];
    const say = r.status === 'submitted' ? 'Sent to staff. Until they answer you can still change something, and it comes back to you.' : r.status === 'changes' && r.staff_note ? 'Staff sent it back: ' + r.staff_note : 'Read it once more. Staff read it next, and then you can play.';
    return { head: head(todo.length ? 'Not finished yet' : 'That’s them', say), rows: [
      ...todo.map(x => row('go:' + x[1], 'drop', x[0].name, { note: x[2], extra: 'Go there' })),
      row('', 'note', 'Skills', { note: all.map(s => s.n + ' ' + sgn(s.total)).join(', ') || 'Nothing trained' }),
      row('', 'note', 'Advantages', { note: ch.adv.filter(a => !H.HITS[a.n]).map(a => a.n).join(', ') || 'None' }),
      row('', 'note', 'Points', { note: cs.spent.total + ' of ' + cs.budget + ' spent.' + (cs.left > 0 ? ' The other ' + cs.left + ' can be spent later.' : '') }),
      ...(h.later && h.later !== 'no' ? [row('', 'note', 'Only you and staff see this', { note: H.laterSays(ch) })] : []),
      row('send', 'add', 'Send to staff', { note: todo.length ? 'Finish what’s listed first.' : 'Ready to send.', flags: no })
    ] };
  }
  const p = H.PAGES[i], out = ({
    who: () => ['', [text('first', 'First name', ch.id.first || '', 20), text('last', 'Last name', ch.id.last || '', 20), text('age', 'Age', ch.id.age || '', 12),
      row('gender', 'pick', 'Gender', { value: ch.id.gender || '', options: choices([['', 'Not given'], ...GENDERS], ch.id.gender), flags: ['own'], extra: 30 }),
      text('look', 'What do people notice first?', ch.story.look || '', H.MAX, H.HINT.look), mine('home', 'Who’s waiting for them at home?')]],
    stats: () => ['0 is an ordinary person. 5 is the best in the country. ' + (T.stat > T.many ? 'One stat can go to ' + T.stat + ', and the others to ' + T.many + '.' : 'Every stat can go to ' + T.stat + '.') + ' Each step costs 2 points, and going below 0 gives 2 back.', [
      ...SHEET.ABIL.map(a => { const f = flags('ab:' + a[0]); return row('ab:' + a[0], 'step', a[1], { note: H.STATS[a[0]], value: cs.base[a[0]], flags: f, extra: H.WORD[cs.base[a[0]]] + (why['ab:' + a[0]] ? '.' + why['ab:' + a[0]] : '') }); }),
      row('', 'head', 'When something hits them', { note: 'These start from the stats above. Each step more costs 1 point.' }),
      ...SHEET.DEFS.map(d => d[0] === 'tough' ? row('', 'step', d[1], { note: H.DEFS.tough, value: cs.defs.tough }) : row('def:' + d[0], 'step', d[1], { note: H.DEFS[d[0]], value: cs.defs[d[0]], flags: flags('def:' + d[0]) }))]],
    skills: () => {
      const k = H.knows(ch), know = (j, title) => row('what:' + j, 'pick', title, { value: k[j] ? k[j].s : '', options: choices([['', 'Nothing special'], ...H.KNOWS.filter(x => !(k[1 - j] && k[1 - j].s === x))], k[j] && k[j].s), flags: ['own'], extra: 30 });
      return ['The number is what gets added to a roll of the 20-sided die. Two steps cost 1 point. The best a human gets here is ' + sgn(T.skill) + '.', [
        know(0, 'What do they know a lot about?'), ...(k[0] ? [know(1, 'And what else?')] : []),
        ...H.skillRows(ch, cs).map(s => { const f = flags(s.key), top = s.r > 0 && s.total >= (s.hit ? T.hit : T.skill); return row(s.key, 'step', s.n, { note: s.line, value: s.usable ? sgn(s.total) : '-', flags: f, extra: s.word + (top ? ' As high as a human gets.' : why[s.key]) }); })]];
    },
    advantages: () => ['1 point each. Under every one it says what it does in the game. You can skip this page.', H.ADV.map(a => {
      const on = ch.adv.some(x => x.n === a[0]), no = on ? '' : H.stop(SHEET, ch, rules, cs, 'adv:' + a[0], 1);
      return row('adv:' + a[0], 'tile', a[0], { note: a[1], value: on ? 1 : 0, cost: '1 point', extra: a[2], flags: no ? ['no:' + (WHY[no] || ' Not with the rest of these numbers.').trim()] : [] });
    })],
    stand: () => ['', [chips('stance', 'What do they think of mutants?', H.STANCES, h.stance), chips('loud', 'Would they say that out loud?', H.LOUDS, h.loud), mine('who', 'Do they know a mutant?'), mine('want', 'What do they want most?')]],
    think: () => ['Five situations. Pick what your character would do, not what you would do yourself.', [...H.MINDS.map(q => chips('mind.' + q[0], q[1], q[3], h.mind[q[0]])),
      mine('fear', 'What is your character scared of?'), mine('never', 'What would your character never do?'), mine('lie', 'What does your character lie about?')]],
    change: () => ['Some people are forty when they find out what they are, usually on the worst day of their life. Only you and staff see what you pick here.', [
      ...H.LATERS.map(x => row('later:' + x[0], 'tile', x[1], { note: x[2], value: h.later === x[0] ? 1 : 0 })),
      ...(h.later && h.later !== 'no' ? [row('', 'note', '', { note: 'This isn’t in the game yet. Your answer is kept, and it starts to count when it is.' }),
        row('', 'note', 'What happens then?', { note: (h.later === 'ask' ? 'You say when.' : 'The game picks the moment, and you won’t know when it’s coming.') + ' Your character wakes up different. The next time you open their sheet, you choose the mutation yourself, and staff look at it. Everything else about them stays the way it is.' })] : [])]]
  })[p.id]();
  return { head: head(p.title, out[0], H.missing(cs.issues, p.id)), rows: out[1] };
}

// One click, done to the sheet in place. no(msg) refuses it with a sentence for the player.
export function click(row0, ch, rules, b, no) {
  const id = String(b.row == null ? '' : b.row), d = String(b.do || ''), v = String(b.v == null ? '' : b.v), at = id.indexOf(':'), t = at < 0 ? id : id.slice(0, at), k = at < 0 ? '' : id.slice(at + 1);
  if (isEnded(row0)) no('This sheet is locked.');
  const said = max => { if (d !== 'set' && d !== 'pick') no('Use set to change this.'); if (v.length > max) no('That’s too long: ' + max + ' characters at most.'); return v; };
  const one = list => { if (d !== 'pick' && d !== 'set') no('Use pick to choose.'); if (v !== '' && !list.some(x => x[0] === v)) no('That isn’t one of the choices.'); return v; };
  const put = next => { if (!next) no('That can’t be changed.'); Object.assign(ch, next); };
  if (id === 'first' || id === 'last' || id === 'age' || id === 'gender') { ch.id[id] = said({ age: 12, gender: 30 }[id] || 20); if (id === 'first' || id === 'last') delete ch.id.name; }
  else if (id === 'look') ch.story.look = said(H.MAX);
  else if (['home', 'who', 'want', 'fear', 'never', 'lie'].includes(id)) ch.human[id] = said(H.MAX);
  else if (id === 'stance') ch.human.stance = one(H.STANCES);
  else if (id === 'loud') ch.human.loud = one(H.LOUDS);
  else if (id.startsWith('mind.') && H.MINDS.some(q => q[0] === id.slice(5))) ch.human.mind[id.slice(5)] = one(H.MINDS.find(q => q[0] === id.slice(5))[3]);
  else if (t === 'later' && H.LATERS.some(x => x[0] === k)) ch.human.later = k;
  else if (t === 'what' && (k === '0' || k === '1')) {
    const next = H.know(ch, +k, said(30)); if (!next) no('They already have that one.');
    if (k === '1' && !H.knows(ch)[0]) no('Fill in the first one first.');
    const x = H.knows(next)[+k]; if (x && v.trim() !== (H.knows(ch)[+k] || {}).s) x.r = 0;
    put(next);
  }
  else if (t === 'adv' && H.ADV.some(a => a[0] === k)) {
    const on = ch.adv.some(a => a.n === k), want = d === 'add' ? true : d === 'drop' ? false : d === 'set' ? v === '1' || v === 'true' : !on;
    if (want !== on) { const s = want ? H.stop(SHEET, ch, rules, SHEET.compute(ch, rules), 'adv:' + k, 1) : ''; if (s) no((WHY[s] || ' That doesn’t fit.').trim()); put(H.change(ch, 'adv:' + k, want ? 1 : -1)); }
  }
  else if (['ab', 'def', 'sk', 'know'].includes(t)) {
    if (d !== 'inc' && d !== 'dec') no('Use inc or dec on this.');
    if (!(t === 'ab' ? SHEET.ABIL : t === 'def' ? SHEET.DEFS.filter(x => x[0] !== 'tough') : t === 'sk' ? H.SKILLS : H.knows(ch).map((x, j) => [String(j)])).some(x => x[0] === k)) no('Nothing here by that name. Read the step again.');
    const by = d === 'inc' ? 1 : -1, s = H.stop(SHEET, ch, rules, SHEET.compute(ch, rules), id, by);
    if (s) no((WHY[s] || (by > 0 ? ' That’s as high as it goes.' : ' That’s as low as it goes.')).trim());
    put(H.change(ch, id, by));
  }
  else if (id === 'send') { if (d !== 'send' && d !== 'add') no('Use send to send it to staff.'); return { send: true }; }
  else no('Nothing here by that name. Read the step again.');
  return {};
}
