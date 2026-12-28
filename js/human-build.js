/* Anthology RP: making a human on the website. The first question (human or mutant), the seven pages, and the finished
   sheet. js/studio.js owns the account, the character and saving, and hands them over with open(); this file draws the
   pages. What can be answered, what's missing and what a step costs come from js/human.js and js/sheet.js, the same
   files the server checks the sheet with. */
(() => {
'use strict'
const S = window.ANTH_SHEET, H = window.ANTH_HUMAN, el = document.getElementById('human')
const esc = x => String(x ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const minus = n => String(n).replace('-', '−'), sign = n => (n < 0 ? '−' : '+') + Math.abs(n)
const GENDERS = ['Woman', 'Man', 'Nonbinary', 'Agender', 'Genderfluid']
let api = null, at = 0, cs = null, reached = 0, own = [false, false], choose = null, over = false, said = ''
// api: { ch(), set(ch), cur(), rules, locked(), save(), submit(button), unsend(), home(), rechoose() }
const ch = () => api.ch(), h = () => ch().human

const btn = (t, a, c = 'hm-plain', off = false) => '<button type=button class="' + c + '" data-hm="' + a + '"' + (off ? ' disabled' : '') + '>' + t + '</button>'
const field = (label, k, v, o = {}) => '<label class=field>' + label + (o.rows ? '<textarea data-in="' + k + '" rows=' + o.rows + ' maxlength=' + H.MAX + ' placeholder="' + esc(o.hint || '') + '">' + esc(v) + '</textarea>'
  : '<input data-in="' + k + '" maxlength=' + (o.max || 20) + ' value="' + esc(v) + '" placeholder="' + esc(o.hint || '') + '" autocomplete=off' + (o.list ? ' list=' + o.list : '') + '>') + '</label>'
const text = (label, k, rows = 2) => field(label, 'h:' + k, h()[k], { rows, hint: H.HINT[k] })
const chips = (label, k, list, v) => '<fieldset><legend class=ask>' + label + '</legend><div class=hm-chips>' + list.map(x => '<button type=button class=hm-chip data-hm="set:' + k + ':' + x[0] + '" aria-pressed=' + (v === x[0]) + '>' + esc(x[1]) + '</button>').join('') + '</div></fieldset>'
const why = r => r === 'points' ? ' No points left for more.' : r === 'human' ? ' As high as a human gets with the rest of these numbers.' : ''
function knob(key, name, v) {
  const down = H.stop(S, ch(), api.rules, cs, key, -1), up = H.stop(S, ch(), api.rules, cs, key, 1)
  return { up, html: '<div class=hm-knob><button type=button data-hm="step:' + key + ':-1" aria-label="Less ' + esc(name) + '"' + (down ? ' disabled' : '') + '>−</button><output>' + v + '</output><button type=button data-hm="step:' + key + ':1" aria-label="More ' + esc(name) + '"' + (up ? ' disabled' : '') + '>+</button></div>' }
}
const row = (n, line, k, word) => '<div class=hm-row><div><b>' + esc(n) + '</b><p>' + esc(line) + '</p></div>' + k + (word ? '<p class=word>' + esc(word) + '</p>' : '') + '</div>'

const PAGE = {
  who() {
    const id = ch().id
    return '<div class=hm-cols><div class=hm-two>' + field('First name', 'first', id.first) + field('Last name', 'last', id.last) + field('Age', 'age', id.age, { max: 12 }) + field('Gender', 'gender', id.gender, { max: 30, list: 'hmGenders' }) +
      '<datalist id=hmGenders>' + GENDERS.map(g => '<option value="' + g + '">').join('') + '</datalist></div>' + field('What do people notice first?', 'look', ch().story.look, { rows: 3, hint: H.HINT.look }) + text('Who’s waiting for them at home?', 'home', 3) + '</div>'
  },
  stats() {
    const T = cs.human
    return '<p class=sub>0 is an ordinary person. 5 is the best in the country. ' + (T.stat > T.many ? 'One stat can go to ' + T.stat + ', and the others to ' + T.many + '.' : 'Every stat can go to ' + T.stat + '.') + ' Each step costs 2 points, and going below 0 gives 2 back.</p>' +
      '<div class=hm-rows>' + S.ABIL.map(a => { const v = cs.base[a[0]], k = knob('ab:' + a[0], a[1], minus(v)); return row(a[1], H.STATS[a[0]], k.html, H.WORD[v] + (why(k.up) ? '.' + why(k.up) : '')) }).join('') + '</div>' +
      '<div><h2 class=h2>When something hits them</h2><p class=sub>These start from the stats above. Each step more costs 1 point.</p></div>' +
      '<div class=hm-rows>' + S.DEFS.map(d => { const v = minus(cs.defs[d[0]]); return row(d[1], H.DEFS[d[0]], d[0] === 'tough' ? '<div class=hm-knob><output>' + v + '</output></div>' : knob('def:' + d[0], d[1], v).html) }).join('') + '</div>'
  },
  skills() {
    const mine = H.knows(ch())
    const know = i => {
      const v = mine[i] ? mine[i].s : '', listed = H.KNOWS.includes(v), other = own[i] || (!!v && !listed), used = mine[1 - i] ? mine[1 - i].s : ''
      const opt = (k, n) => '<option value="' + esc(k) + '"' + (k === (other ? 'own' : v) ? ' selected' : '') + '>' + esc(n) + '</option>'
      return '<div class=hm-stack><label class=field>' + (i ? 'And what else?' : 'What do they know a lot about?') + '<select data-know=' + i + (i && !mine[0] ? ' disabled' : '') + '>' + opt('', 'Nothing special') + H.KNOWS.filter(k => k !== used).map(k => opt(k, k)).join('') + opt('own', 'Something else') + '</select></label>' +
        (other ? field('What is it?', 'know:' + i, listed ? '' : v, { max: 30, hint: i ? 'The subway' : 'Old films' }) : '') + '</div>'
    }
    return '<p class=sub>The number is what gets added to a roll of the 20-sided die. Two steps cost 1 point. The best a human gets here is ' + sign(cs.human.skill) + '.</p><div class=hm-cols>' + know(0) + know(1) + '</div>' +
      '<div class=hm-rows>' + H.skillRows(ch(), cs).map(s => { const k = knob(s.key, s.n, s.v), top = s.r > 0 && s.total >= (s.hit ? cs.human.hit : cs.human.skill); return row(s.n, s.line, k.html, s.word + (top ? ' As high as a human gets.' : why(k.up))) }).join('') + '</div>'
  },
  advantages() {
    return '<p class=sub>1 point each. Under every one it says what it does in the game. You can skip this page.</p><div class=hm-tiles>' + H.ADV.map(a => {
      const on = ch().adv.some(x => x.n === a[0]), off = !on && !!H.stop(S, ch(), api.rules, cs, 'adv:' + a[0], 1)
      return '<button type=button class=hm-tile data-hm="adv:' + esc(a[0]) + '" aria-pressed=' + on + (off ? ' disabled' : '') + '><b>' + esc(a[0]) + '</b><span>' + esc(a[1]) + '</span><span class=does>' + esc(a[2]) + '</span></button>'
    }).join('') + '</div>'
  },
  stand() {
    return '<div class="hm-cols three">' + chips('What do they think of mutants?', 'stance', H.STANCES, h().stance) + chips('Would they say that out loud?', 'loud', H.LOUDS, h().loud) + text('Do they know a mutant?', 'who') + text('What do they want most?', 'want') + '</div>'
  },
  think() {
    return '<p class=sub>Five situations. Pick what your character would do, not what you would do yourself.</p><div class="hm-cols three">' + H.MINDS.map(q => chips(esc(q[1]), 'mind.' + q[0], q[3], h().mind[q[0]])).join('') +
      text('What is your character scared of?', 'fear') + text('What would your character never do?', 'never') + text('What does your character lie about?', 'lie') + '</div>'
  },
  change() {
    const l = h().later
    return '<p class=sub>Some people are forty when they find out what they are, usually on the worst day of their life. Only you and staff see what you pick here.</p><div class="hm-tiles later">' + H.LATERS.map(x =>
      '<button type=button class=hm-tile data-hm="set:later:' + x[0] + '" aria-pressed=' + (l === x[0]) + '><b>' + esc(x[1]) + '</b><span>' + esc(x[2]) + '</span></button>').join('') + '</div>' +
      (l && l !== 'no' ? '<p class=hm-soon>This isn’t in the game yet. Your answer is kept, and it starts to count when it is.</p>' +
        '<div style="max-width:48em"><h2 class=ask>What happens then?</h2><p class=sub style="margin:0">' + (l === 'ask' ? 'You say when.' : 'The game picks the moment, and you won’t know when it’s coming.') + ' Your character wakes up different. The next time you open their sheet, you choose the mutation yourself, and staff look at it. Everything else about them stays the way it is.</p></div>' : '') +
      (l === 'ask' ? '<div style="max-width:48em"><h2 class=ask>In the game, when they’re knocked out, fall badly or run out of air:</h2><div class=hm-moment><p>Is this the moment?</p><p>Something in them is waking up. It can’t be undone.</p><div><span>Yes, now</span><span>Not yet</span></div></div></div>' : '')
  }
}

const miss = i => H.missing(cs.issues, H.PAGES[i].id)
const firstOpen = () => { const i = H.PAGES.findIndex((p, j) => miss(j)); return i < 0 ? 7 : i }
const nameOf = () => ch().id.name || [ch().id.first, ch().id.last].map(x => String(x || '').trim()).filter(Boolean).join(' ') || 'No name yet'
const story = () => { const t = H.story(ch(), S.ABIL); return t.length ? t : ['This fills in as you go.'] }
const best = n => H.skillRows(ch(), cs).filter(s => s.r > 0).sort((a, b) => b.total - a.total).slice(0, n)
const cap = s => s.charAt(0).toUpperCase() + s.slice(1), low = s => s.charAt(0).toLowerCase() + s.slice(1)
function file() {
  const b = best(4)
  return '<h2>' + esc(nameOf()) + '</h2>' + story().map(t => '<p>' + esc(t) + '</p>').join('') + (b.length ? '<div><h3>Best at</h3><p>' + esc(cap(b.map(s => low(s.n) + ' ' + sign(s.total)).join(', '))) + '</p></div>' : '')
}
const leftText = () => cs.left + ' of ' + cs.budget + ' points left'
function bar() {
  const m = miss(at)
  return btn('Back', 'back') + btn(at === 6 ? 'See who you’ve got' : 'Next', 'next', 'hm-go', !!m) + '<span class=hm-miss role=status>' + esc(m) + '</span><span class=hm-left>' + leftText() + '</span>'
}
function steps() {
  const open = firstOpen(), most = Math.min(reached, open)
  return H.PAGES.map((p, i) => '<button type=button class="hm-step' + (i < open && i <= reached ? ' done' : '') + '" data-hm="go:' + i + '" aria-label="' + esc(p.name) + '"' + (i === at ? ' aria-current=step' : '') + (i > most ? ' disabled' : '') + '>' + esc(p.name) + '</button>').join('')
}
function numbers() {
  const all = best(99), adv = ch().adv.filter(a => !H.HITS[a.n]).map(a => a.n + (a.r > 1 ? ' ' + a.r : ''))
  const part = (t, p) => '<div><h3>' + t + '</h3><p>' + esc(p) + '</p></div>'
  return '<dl class=hm-nums>' + S.ABIL.map(a => '<div><dt>' + a[0].toUpperCase() + '</dt><dd>' + minus(cs.base[a[0]]) + '</dd></div>').join('') + '</dl>' + part('Skills', all.map(s => s.n + ' ' + sign(s.total)).join(', ') || 'Nothing trained') +
    part('Defenses', S.DEFS.map(d => d[1] + ' ' + minus(cs.defs[d[0]])).join(', ')) + part('Advantages', adv.join(', ') || 'None') +
    part('Points', cs.spent.total + ' of ' + cs.budget + ' spent.' + (cs.left > 0 ? ' The other ' + cs.left + ' can be spent later.' : ''))
}
// What the finished sheet says next to it: whose turn it is, and what can be done.
function turn() {
  const c = api.cur(), s = c.status, box = (t, p, acts) => '<div class=hm-said role=status><h2 class=big>' + t + '</h2><p class=sub>' + p + '</p></div>' + (acts ? '<div class="hm-acts hm-said">' + acts + '</div>' : '')
  const note = said ? '<p class="hm-note hm-said" role=alert>' + esc(said) + '</p>' : ''
  if (!c.mine) return box('A player’s character', (c.owner && c.owner.name ? esc(c.owner.name) + ' plays them. ' : '') + 'You’re reading it as staff.', '<a class=deskBack href="/staff#sheets/' + encodeURIComponent(c.id) + '">Review it on the staff desk &rarr;</a>')
  if (s === 'approved') return box('Approved', 'This is who you play. The sheet is locked now. Ask staff if something needs to change.', btn('Your character', 'home'))
  if (s === 'retired' || s === 'dead') return box(s === 'dead' ? 'Died' : 'Retired', 'The sheet is kept on file and can’t be changed.', btn('Your character', 'home'))
  if (firstOpen() < 7) return note + box('Not finished yet', esc(miss(firstOpen())), btn('Go on', 'go:' + firstOpen(), 'hm-go'))
  if (s === 'submitted') return note + box('Sent to staff', 'Their answer shows up here. Until then you can still take it back and change it.', btn('Take it back', 'unsend') + btn('Your character', 'home'))
  return note + (s === 'changes' ? '<p class="hm-note hm-said"><b>Staff asked for changes:</b> ' + esc(c.note) + '</p>' : '') +
    box('That’s them', 'Read it once more. Staff read it next, and then you can play.', btn('Send to staff', 'send', 'hm-go') + btn('Change something', 'back'))
}
function done() {
  const l = h().later
  return '<div class=hm-done><div class=hm-donegrid><div class=hm-file><h1>' + esc(nameOf()) + '</h1>' + story().map(t => '<p>' + esc(t) + '</p>').join('') + (l && l !== 'no' ? '<div class=hm-secret><p><b>Only you and staff see this.</b> ' + esc(H.laterSays(ch())) + '</p></div>' : '') +
    '</div><div class=hm-scroll style="overflow:visible;padding:0">' + turn() + '<div class=hm-file style="box-shadow:none">' + numbers() + '</div></div></div></div>'
}
function paint(keep) {
  if (choose) return paintStart()
  cs = S.compute(ch(), api.rules)
  document.body.classList.add('human')
  if (at > 6) { el.innerHTML = done(); return }
  const sc = el.querySelector('.hm-scroll'), top = keep && sc ? sc.scrollTop : 0, p = H.PAGES[at]
  reached = Math.max(reached, at)
  el.innerHTML = '<div class=hm-pages><nav class=hm-steps aria-label=Steps>' + steps() + '</nav><div class=hm-work><section class=hm-scroll><h1 class=big>' + p.title + '</h1>' + PAGE[p.id]() + '</section><aside class=hm-side aria-label="Your character so far"><div class=hm-file>' + file() + '</div></aside></div><div class=hm-bar>' + bar() + '</div></div>'
  if (keep) el.querySelector('.hm-scroll').scrollTop = top; else { scrollTo(0, 0) }
}
// While somebody types, only what depends on it is drawn again, so the box keeps its cursor.
function around() {
  cs = S.compute(ch(), api.rules)
  el.querySelector('.hm-file').innerHTML = file(); el.querySelector('.hm-bar').innerHTML = bar(); el.querySelector('.hm-steps').innerHTML = steps()
}
function go(i) { at = i; said = ''; paint(); mark() }
function mark() { try { history.replaceState(null, '', location.pathname + location.search + '#' + (at > 6 ? 'sheet' : H.PAGES[at].id)) } catch {} }
function change(next) { if (!next) return; api.set(next); api.save(); paint(true) }

el.addEventListener('input', e => {
  const k = e.target.dataset.in; if (!k || api.locked()) return
  const c = ch(), v = e.target.value
  if (k.startsWith('h:')) c.human[k.slice(2)] = v
  else if (k === 'look') c.story.look = v
  else if (k.startsWith('know:')) { const i = +k.slice(5), x = H.knows(c)[i], n = H.know(c, i, v); if (!n) return; if (!v.trim() && x) x.s = ''; else api.set(n) }
  else { c.id[k] = v; if (k === 'first' || k === 'last') c.id.name = (String(c.id.first || '').trim() + ' ' + String(c.id.last || '').trim()).trim() }
  api.save(); around()
})
el.addEventListener('change', e => {
  const i = e.target.dataset.know; if (i === undefined || api.locked()) return
  const v = e.target.value
  own[i] = v === 'own'
  if (v === 'own') { const x = H.knows(ch())[i]; if (x) { x.s = ''; x.r = 0; api.save() } paint(true); const b = el.querySelector('[data-in="know:' + i + '"]'); if (b) b.focus(); return }
  if (!v && +i === 0) own = [own[1], false]
  const n = H.know(ch(), +i, v), x = n && H.knows(n)[i]; if (x) x.r = 0
  change(n)
})
el.addEventListener('click', e => {
  const b = e.target.closest('[data-hm]'); if (!b || b.disabled) return
  const a = b.dataset.hm, i = a.indexOf(':'), act = i < 0 ? a : a.slice(0, i), rest = i < 0 ? '' : a.slice(i + 1)
  if (act === 'pick') {
    if (rest === 'mutant' && over && !b.dataset.sure) { b.dataset.sure = 1; b.querySelector('em').textContent = 'Click again. This one is thrown away.'; return }
    el.querySelectorAll('.hm-half').forEach(x => { x.disabled = true }); return choose(rest)
  }
  if (act === 'home') return api.home()
  if (act === 'go') return go(+rest)
  if (act === 'back') { if (at > 6) return go(6); return at === 0 ? api.rechoose() : go(at - 1) }
  if (act === 'next') { if (!miss(at)) go(at + 1); return }
  if (act === 'send') return api.submit(b)
  if (act === 'unsend') { b.disabled = true; return api.unsend() }
  if (api.locked()) return
  if (act === 'step') { const j = rest.lastIndexOf(':'), key = rest.slice(0, j); return again(b, () => change(H.change(ch(), key, +rest.slice(j + 1)))) }
  if (act === 'adv') return again(b, () => change(H.change(ch(), 'adv:' + rest, ch().adv.some(x => x.n === rest) ? -1 : 1)))
  if (act === 'set') {
    const [k, v] = rest.split(':'), c = ch(), q = k.split('.')
    if (q[1]) c.human.mind[q[1]] = v; else c.human[k] = c.human[k] === v && k !== 'later' ? '' : v
    return again(b, () => change(c))
  }
})
// Draw again, and put the focus back on the button that was pressed.
function again(b, f) {
  const a = b.dataset.hm; f()
  const x = [...el.querySelectorAll('[data-hm]')].find(y => y.dataset.hm === a); if (x) x.focus({ preventScroll: true })
}

function paintStart() {
  document.body.classList.add('human')
  const half = (k, n, line, img) => '<button type=button class=hm-half data-hm="pick:' + k + '"><i style="background-image:linear-gradient(transparent 10%,#080e13e6 78%),url(/img/' + img + ')"></i><strong>' + n + '</strong><span>' + line + '</span><em>Play a ' + k + '</em></button>'
  el.innerHTML = '<div class=hm-start><h1 class=big>Who are you?</h1><div class=hm-halves>' +
    half('human', 'Human', 'You’ve got work in the morning, people to worry about, and an opinion on what’s happening to this city.', 'human-800.jpg') +
    half('mutant', 'Mutant', 'You were born with something. It isn’t much, but it’s enough to scare people.', 'villain-1600.jpg') + '</div></div>'
}

window.HUMAN_BUILD = {
  // The first question. picked('human' or 'mutant') makes the character. again: there already is a human, who'd be thrown away for a mutant.
  ask(picked, again) { choose = picked; over = !!again; el.hidden = false; paintStart(); scrollTo(0, 0) },
  // Draw a character. page: 'sheet', or a page's id; without one, the first page with something still to answer.
  open(from, page) {
    api = from; choose = null; said = ''; el.hidden = false
    cs = S.compute(ch(), api.rules); own = [false, false]
    const open = firstOpen(), i = H.PAGES.findIndex(p => p.id === page)
    reached = open; at = api.locked() || page === 'sheet' || api.cur().status === 'submitted' ? 7 : i >= 0 ? Math.min(i, open) : Math.min(open, 7)
    paint(); mark()
  },
  paint: () => paint(true),
  // Paper only has room for the finished sheet.
  toSheet() { if (api && at < 7) { at = 7; paint() } },
  say(msg) { said = msg; at = 7; paint() },
  close() { choose = null; api = null; el.hidden = true; el.innerHTML = ''; document.body.classList.remove('human') }
}
})()
