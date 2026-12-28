/* Anthology RP: spending the points a hero earned by playing.
   js/grow-rules.js says what a point can buy and what it costs; the server checks the whole purchase again.
   What raises something goes straight onto the sheet. A new power, or an extra on one, waits for staff.
   /grow is your own hero; /grow?c=ID a particular one. */
(() => {
'use strict'
const $ = id => document.getElementById(id)
const esc = x => String(x ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const S = window.ANTH_SHEET, G = window.ANTH_GROW
const find = (list, n) => (list || []).find(x => x.n === n)
const pts = G.points, CAPS = s => s.toUpperCase()

let me = null, rules = null, id = '', name = '', base = null, grow = null
let ops = []                     // what's been picked, one click each
let adding = '', q = '', cat = '', draft = null, target = '', form = {}   // the "add something new" picker
let busy = false, err = '', said = ''

function api(method, url, body) {
  const o = { method, credentials: 'same-origin', headers: {} }
  if (body !== undefined) { o.headers['content-type'] = 'application/json'; o.body = JSON.stringify(body) }
  return fetch(url, o).then(r => r.json().catch(() => ({})).then(j => ({ ok: r.ok, status: r.status, data: j })))
}
const btn = (label, act, cl = '', off = false, aria = '') => '<button type=button class="btn ' + cl + '" data-act="' + esc(act) + '"' + (aria ? ' aria-label="' + esc(aria) + '"' : '') + (busy || off ? ' disabled' : '') + '>' + label + '</button>'

/* ---------- the purchase so far ---------- */
const waiting = () => (grow.change && grow.change.state === 'waiting' ? grow.change.ops || [] : [])
// The same order the server uses: what goes straight on, then what staff read (with anything they're reading already).
function tally(list) {
  const all = G.merge(list), now = all.filter(o => !G.needsStaff(o)), later = all.filter(G.needsStaff), held = waiting()
  const a = now.length ? G.buy(base, now, rules) : { sheet: base, lines: [], cost: 0 }
  if (a.error) return a
  const w = held.length ? G.buy(a.sheet, held, rules) : { sheet: a.sheet, cost: 0 }
  if (w.error) return { error: 'That clashes with the change staff are reading. ' + w.error, key: w.key }
  const b = later.length ? G.buy(w.sheet, later, rules) : { sheet: w.sheet, lines: [], cost: 0 }
  if (b.error) return b
  return { sheet: b.sheet, now: a.lines, later: b.lines, cost: a.cost + b.cost, left: grow.left - a.cost - b.cost }
}
const same = (a, b) => a.t === b.t && a.k === b.k && a.id === b.id && a.n === b.n && String(a.s || '') === String(b.s || '') && (a.n !== 'Precise Attack' || a.note === b.note)
const sameRow = (a, b) => (['ab', 'def', 'pow'].includes(a.t) ? a.t === b.t && a.k === b.k && a.id === b.id : same(a, b))
// What a set of picks would do, or why it can't. Used for every "add" button.
function attempt(more) {
  const now = tally(ops), t = tally(ops.concat(more))
  if (t.error) return { error: t.error }
  return { cost: t.cost - now.cost, short: t.left < 0 }
}

/* ---------- drawing ---------- */
function paintAcct() {
  $('acct').innerHTML = me && me.signedIn
    ? (me.staff ? '<a class=deskLink href="/staff">Staff desk</a>' : '') + (me.avatar ? '<img src="' + esc(me.avatar) + '" alt="">' : '') +
      '<span class=who>' + esc(me.name || 'Signed in') + '</span><button type=button class=lnk data-act=signout>Sign out</button>'
    : ''
}
function gate(title, text, link) { base = null; $('gr').innerHTML = '<section class=lo-gate><h1>' + title + '</h1><p>' + text + '</p>' + link + '</section>' }

function rowsHtml(t) {
  const start = {}; G.rows(base, rules, 0, grow.level, grow.top).forEach(r => { start[r.id] = r })
  const own = {}; base.powers.forEach((p, j) => { own['pow:' + G.pid(p, j)] = 1 })
  let h = '', group = ''
  G.rows(t.sheet, rules, t.left, grow.level, grow.top).forEach(r => {
    if (r.group === 'Powers' && !own[r.id]) return          // a power staff haven't read yet
    if (r.group !== group) { h += (group ? '</div></section>' : '') + '<section class=gr-group><h2>' + r.group + '</h2><div class=gr-rows>'; group = r.group }
    const was = start[r.id], moved = !was || was.now !== r.now, mine = ops.some(o => !G.needsStaff(o) && sameRow(o, r.op))
    h += '<div class="gr-row' + (mine ? ' on' : '') + '"><div class=gr-what><b>' + esc(r.n) + '</b><span>' + esc(r.price) + '</span><p' + (r.full ? ' class=full' : '') + '>' + esc(r.note || '') + '</p></div>' +
      '<div class=gr-val>' + (was ? esc(was.now) : 'New') + (moved ? ' <i>→ ' + esc(r.now) + '</i>' : '') + '</div>' +
      '<div class=gr-knob>' + btn('−', 'down:' + r.id, '', !mine, 'Lower ' + r.n) + btn('+', 'up:' + r.id, r.ok ? 'plus' : '', !r.ok, 'Raise ' + r.n + (r.ok ? ', ' + pts(r.cost) : '')) + '</div></div>'
  })
  return h + '</div></section>'
}

const KINDS = [
  ['pow', 'A power', 'Brand new', true], ['extra', 'An extra', 'For a power you have', true],
  ['adv', 'An advantage', 'One you don’t have yet', false], ['sk', 'A skill', 'Two ranks a point', false], ['gear', 'Gear', 'Equipment is added for you', false]
]
// A human has no powers, and gets what they carry in the city.
const isHuman = () => base.kind === 'human'
const kinds = () => (isHuman() ? KINDS.filter(k => k[0] === 'adv' || k[0] === 'sk') : KINDS)
function tiles() {
  return '<div class=gr-new><h2>Add something new</h2><div class=gr-kinds>' + kinds().map(k => '<button type=button data-act="add:' + k[0] + '"><b>' + k[1] + '</b><span>' + k[2] + '</span><em class="' + (k[3] ? 'staff' : '') + '">' + (k[3] ? 'Staff read it first' : 'Goes straight on') + '</em></button>').join('') + '</div></div>'
}

/* ---------- the picker ---------- */
const catOf = x => ({ move: 'Movement', sense: 'Senses' }[x.c]) || (x.c ? x.c[0].toUpperCase() + x.c.slice(1) : x.g || '')
const cost = x => (x.error ? '' : x.cost ? pts(x.cost) : 'Free')
const select = (label, key, opts, v) => '<label>' + label + '<select data-form="' + key + '">' + opts.map(o => { const [k, t] = Array.isArray(o) ? o : [o, o]; return '<option value="' + esc(k) + '"' + (String(k) === String(v ?? '') ? ' selected' : '') + '>' + esc(t) + '</option>' }).join('') + '</select></label>'
const input = (label, key, v, max, hint = '') => '<label>' + label + '<input type=text data-form="' + key + '" maxlength=' + max + ' value="' + esc(v || '') + '" placeholder="' + esc(hint) + '"></label>'
function item(n, price, d, act, x, extra = '', note = '', label = 'Add') {
  const no = x && (x.error || x.short)
  return '<div class="gr-item' + (no ? ' cant' : '') + '"><div class=gr-what><b>' + esc(n) + '</b><span>' + esc(price) + '</span><p>' + esc(d) + '</p>' + (note ? '<p class=idle>' + esc(note) + '</p>' : '') + (x && x.error && !x.ask ? '<p class=full>' + esc(x.error) + '</p>' : '') + extra + '</div>' +
    btn(x && x.short ? 'Too much' : label, act, no ? '' : 'plus', !!no, label + ' ' + n) + '</div>'
}
const DETAIL = ['Languages', 'Contacts', 'Benefit', 'Favored Foe', 'Favored Environment', 'Skill Mastery', 'Second Chance', 'Connected', 'Well-informed', 'Artificer', 'Ritualist']
const RECALC = 'Checked when you add it'
function pickList(t) {
  const hit = x => (!cat || catOf(x) === cat) && (x.n + ' ' + x.d + ' ' + catOf(x)).toLowerCase().includes(q.toLowerCase())
  if (adding === 'adv') return rules.advantages.filter(a => a.n !== 'Equipment' && !S.PARKED[a.n] && !find(t.sheet.adv, a.n) && (!isHuman() || G.humanCan(a.n)) && hit(a)).map(a => {
    // (tried with some answer to the question it asks, so a missing answer doesn't make it look out of reach)
    const op = { t: 'adv', n: a.n, r: 1 }, atks = a.n === 'Improved Critical' ? S.compute(t.sheet, rules).attacks.map(k => k.name) : []
    if (atks.length) op.atk = form.atk || atks[0]
    if (a.n === 'Precise Attack') op.note = form['note:' + a.n] || S.PRECISE[0]
    const x = attempt([op])
    let extra = ''
    if (a.n === 'Improved Critical') extra = select('With which attack', 'atk', [['', 'Choose an attack'], ...atks], form.atk)
    else if (a.n === 'Precise Attack') extra = select('What it ignores', 'note:' + a.n, [['', 'Choose'], ...S.PRECISE], form['note:' + a.n])
    else if (DETAIL.includes(a.n)) extra = input('Details', 'note:' + a.n, form['note:' + a.n], 60)
    return item(a.n, a.ranked ? '1 point a rank' : '1 point', a.d, 'take:adv:' + a.n, x, x.error ? '' : extra, S.advNote(a.n))
  }).join('')
  if (adding === 'sk') return rules.skills.filter(s => hit(s) && !(isHuman() && S.SPECIALIZED[s.n] && s.n !== 'Expertise')).map(s => {
    if (!S.SPECIALIZED[s.n]) {
      if (t.sheet.sk[s.n] > 0) return ''
      return item(s.n, '1 point for +2', s.d, 'take:sk:' + s.n, attempt([{ t: 'sk', n: s.n, r: 2 }]))
    }
    const atks = s.n === 'Expertise' ? [] : S.compute(t.sheet, rules).attacks.filter(a => !a.noRoll && !!a.ranged === (s.n === 'Ranged Combat')).map(a => a.name), k = 's:' + s.n
    return item(s.n, '1 point for +2', s.d, 'take:spec:' + s.n, t.left < 1 ? { short: true } : null, s.n === 'Expertise' ? input('Field of expertise', k, form[k], 40, 'Law, medicine, engineering') :
      select('With which attack', k, [['', 'Choose an attack'], ...new Set(atks)], form[k]))
  }).join('')
  if (adding === 'gear') return rules.gear.filter(g => g.offered !== false && !find(t.sheet.gear, g.n) && hit(g)).map(g => {
    const x = attempt([{ t: 'gear', n: g.n }])
    return item(g.n, x.error ? g.ep + ' EP' : cost(x) + ' · ' + g.ep + ' EP', g.d, 'take:gear:' + g.n, x)
  }).join('')
  if (adding === 'extra') {
    const mine = base.powers.map((p, j) => [G.pid(p, j), p])
    if (!mine.length) return '<p class=gr-none>You don’t have a power to put one on yet.</p>'
    if (!mine.some(m => m[0] === target)) target = mine[0][0]
    const p = t.sheet.powers.find((x, j) => G.pid(x, j) === target), px = find(rules.powers, p.n)
    return '<div class=gr-seg role=group aria-label="Which power">' + mine.map(m => '<button type=button data-act="target:' + esc(m[0]) + '" aria-pressed="' + (m[0] === target) + '">' + esc(m[1].name || m[1].n) + '</button>').join('') + '</div>' + picksHtml(p, hit) +
      rules.mods.filter(m => m.k === 'extra' && hit(m)).map(m => {
        const mm = S.modModel(m), have = find(p.mods, m.n), k = m.n + ':', op = extraOp(m, mm), need = modNeeds(m.n, op), x = need ? { error: need, ask: true } : attempt([op])
        let ex = ''
        if (!(x.error && !x.ask)) {
          if (mm.opts.length > 1) ex += select('Size', k + 'v', mm.opts, form[k + 'v'])
          ex += modPick(m.n, k, t.sheet, form)
        }
        if (have && !mm.each && mm.opts.length < 2) return ''
        return item(m.n, x.ask ? RECALC : x.error ? m.cost : cost(x), m.d + (have && mm.each ? ' You have ' + (have.c || 1) + '.' : ''), 'take:extra:' + m.n, x.ask ? null : x, ex, S.modNote(p, { n: m.n, v: op.v }, px))
      }).join('')
  }
  return rules.powers.filter(p => !S.PARKED[p.n] && hit(p)).map(p => item(p.n, p.cost, p.d, 'draft:' + p.n, null, '', S.powerNote(p.n), 'Choose')).join('')
}
// One more pick off its list for Senses, Movement or Immunity, or one more thing for Concealment to hide you from.
const upper = s => s[0].toUpperCase() + s.slice(1), ranksOf = n => n + (n === 1 ? ' rank' : ' ranks')
const pickOp = k => ({ t: 'pick', id: target, k: k.k, n: 1, ...(k.asks ? { note: (form['pick:' + k.k] || '').trim() } : {}) })
function picksHtml(p, hit) {
  if (!S.byPicks(p.n)) return ''
  if (!S.pickRanks(p)) return '<p class=gr-none>' + esc(attempt([{ t: 'pick', id: target, k: S.picksOf(p)[0].k, n: 1 }]).error || '') + '</p>'   // from before ranks were picked one by one
  const list = S.picksOf(p).filter(k => k.now < k.most).map(k => ({ ...k, title: p.n === 'Concealment' ? 'Hide from ' + k.next : k.n + (k.now ? ' ' + (k.now + 1) : '') }))
  const h = list.filter(k => hit({ n: k.title, d: k.d })).map(k => {
    const op = pickOp(k); if (k.asks && !op.note) op.note = '?'
    return item(k.title, ranksOf(k.ranks), k.d || (k.now ? 'Now: ' + k.says + '.' : ''), 'take:pick:' + k.k, attempt([op]), k.asks ? input(k.asks, 'pick:' + k.k, form['pick:' + k.k], 60) : '', k.idle)
  }).join('')
  return h ? '<h3 class=gr-sub>' + (S.LISTS[p.n] ? S.LISTS[p.n].tab : 'What it hides you from') + '</h3>' + h + '<h3 class=gr-sub>Extras</h3>' : ''
}
function extraOp(m, mm) {
  const k = m.n + ':', o = { t: 'extra', id: target, n: m.n, v: Number(form[k + 'v'] || mm.opts[0]), c: 1 }
  if (m.n === 'Alternate Resistance') o.def = form[k + 'def'] || ''
  if (m.n === 'Check Required') o.skill = form[k + 'skill'] || ''
  return o
}
const modNeeds = (n, m) => (n === 'Alternate Resistance' && !m.def ? 'Choose a defense first.' : n === 'Check Required' && !m.skill ? 'Choose a roll first.' : '')
function modPick(n, k, sheet, v) {
  if (n === 'Alternate Resistance') return select('Resisted by', k + 'def', [['', 'Choose a defense'], 'Dodge', 'Fortitude', 'Will', 'Toughness'], v[k + 'def'])
  if (n === 'Check Required') return select('Roll', k + 'skill', [['', 'Choose a roll'], ...G.traits(sheet, rules).filter(x => !x[0].startsWith('def:')).map(x => x[1])], v[k + 'skill'])
  return ''
}

/* ---------- a brand-new power ---------- */
function startDraft(n) {
  const x = find(rules.powers, n), m = S.powerModel(x)
  draft = { n, name: '', look: '', r: G.firstRank(n), mods: [] }
  if (m.prMax && !m.byStr) draft.pr = m.prMin
  if (m.totals) draft.tot = m.totals[0]
  if (m.kind === 'form') { draft.formPts = 5; draft.act = 'move' }
  if (n === 'Damage') draft.str = true
  S.firstPicks(draft)
}
function draftHtml(t) {
  const x = find(rules.powers, draft.n), m = S.powerModel(x), fixed = G.fixedPrice(m.kind), d = draft, res = attempt([{ t: 'new', p: d }])
  let info = ''; try { const f = window.ANTH_RANKS[d.n], fn = typeof f === 'function' ? f : f && f.f; info = fn && !fixed ? fn(d.r, d)[0] : '' } catch { info = '' }
  let h = '<div class=gr-draft><div class=gr-dh><div><h3>' + esc(d.n) + '</h3><p>' + esc(x.d) + '</p></div><span>' + esc(x.cost) + '</span></div>'
  const note = S.powerNote(d.n, d); if (note) h += '<p class=idle>' + esc(note) + '</p>'
  if (S.byPicks(d.n)) h += '<div class=gr-rank><div><b>Rank ' + d.r + '</b><p>' + esc(S.pickSays(d)) + '</p></div></div>'
  else if (!fixed) {
    const lower = (() => { let r = G.firstRank(d.n), p = 0; while (r && r < d.r) { p = r; r = G.nextRank(d.n, r) } return p })()
    h += '<div class=gr-rank><div><b>Rank ' + d.r + '</b><p>' + esc(info) + '</p></div><div class=gr-knob>' + btn('−', 'rank:' + lower, '', !lower, 'Lower the rank') + btn('+', 'rank:' + G.nextRank(d.n, d.r), 'plus', !G.nextRank(d.n, d.r), 'Raise the rank') + '</div></div>'
  }
  h += '<div class=gr-pair>' + input('What you call it', 'd.name', d.name, 32) + input('What it looks like', 'd.look', d.look, 300, 'Staff and other players read this') + '</div>'
  let opt = ''
  if (m.prMax && !m.byStr) opt += select('Version', 'd.pr', Array.from({ length: m.prMax - m.prMin + 1 }, (_, k) => [m.prMin + k, pts(m.prMin + k) + ' a rank']), d.pr)
  if (m.totals && m.totals.length > 1) opt += select('Version', 'd.tot', m.totals.map(v => [v, S.versionName(d.n, v)]), d.tot)
  if (m.kind === 'trait' || d.n === 'Energy Absorption') opt += select('Which trait it boosts', 'd.trait', [['', 'Choose one'], ...G.traits(t.sheet, rules)], d.trait)
  opt += S.asksOf(d).map(a => select(a.n, 'd.' + a.k, a.options, a.value)).join('')
  if (d.n === 'Damage') opt += select('Strength', 'd.str', [['true', 'Add your Strength'], ['false', 'Stands on its own']], d.str)
  if (m.kind === 'form') opt += '<label>Points in the powers of this form<input type=number min=1 max=150 data-form="d.formPts" value="' + (d.formPts || 1) + '"></label>' + select('Changing takes', 'd.act', [['move', 'A move action'], ['std', 'Your standard action']], d.act)
  if (d.n === 'Concealment') opt += S.HIDE_FROM.map(k => select(k[1], 'd.' + k[0], [[0, 'Not hidden'], ...k[2].map((l, v) => [v + 1, upper(l[0]) + ' · ' + ranksOf(l[1])])], d[k[0]] || 0)).join('')
  if (opt) h += '<div class=gr-pair>' + opt + '</div>'
  if (S.LISTS[d.n]) {
    const all = S.picksOf(d), of = S.LISTS[d.n]
    h += '<div class=gr-mods><label>' + of.head + '<select data-form="d.pick"><option value="">' + of.add + '</option>' + all.filter(k => !k.now).map(k => '<option value="' + k.k + '">' + esc(k.n + ' · ' + ranksOf(k.ranks) + (k.idle ? ' · not in fights yet' : '')) + '</option>').join('') + '</select></label>' +
      all.filter(k => k.now).map(k => '<div class=gr-mod><div class=gr-what><b>' + esc(k.n) + (k.now > 1 ? ' ' + k.now : '') + '</b><p>' + esc(k.d) + '</p>' + (k.idle ? '<p class=idle>' + esc(k.idle) + '</p>' : '') + (k.ask ? input(k.ask, 'd.note.' + k.k, k.note, 60) : '') + '</div><div class=gr-knob>' +
        (k.most > 1 ? btn('−', 'pk:' + k.k + ':-1', '', k.now < 2, 'Fewer') + btn('+', 'pk:' + k.k + ':1', '', k.now >= k.most, 'More') : '') + btn('×', 'pk:' + k.k + ':0', '', false, 'Take ' + k.n + ' off') + '</div></div>').join('') + '</div>'
  }
  h += '<div class=gr-mods><label>Extras and flaws<select data-form="d.mod"><option value="">Add one</option>' + rules.mods.filter(v => !find(d.mods, v.n) && !(fixed && S.modModel(v).per === 'rank')).map(v => '<option value="' + esc(v.n) + '">' + esc(v.n + ' · ' + v.cost) + '</option>').join('') + '</select></label>' +
    d.mods.map((a, i) => {
      const md = find(rules.mods, a.n), mm = S.modModel(md), v = {}; v['m.' + i + '.def'] = a.def; v['m.' + i + '.skill'] = a.skill
      const nt = S.modNote(d, a, x)
      return '<div class=gr-mod><div class=gr-what><b>' + esc(a.n) + (mm.each && a.c > 1 ? ' ' + a.c : '') + '</b><span>' + esc(md.cost) + '</span><p>' + esc(md.d) + '</p>' + (nt ? '<p class=idle>' + esc(nt) + '</p>' : '') +
        (mm.opts.length > 1 ? select('Size', 'm.' + i + '.v', mm.opts, a.v) : '') + modPick(a.n, 'm.' + i + '.', t.sheet, v) + '</div><div class=gr-knob>' +
        (mm.each ? btn('−', 'mc:' + i + ':-1', '', (a.c || 1) < 2, 'Fewer') + btn('+', 'mc:' + i + ':1', '', false, 'More') : '') + btn('×', 'mx:' + i, '', false, 'Take ' + a.n + ' off') + '</div></div>'
    }).join('') + '</div>'
  h += '<div class=gr-dfoot><div id=draftCost>' + draftCost(res) + '</div>' + btn('Add it', 'keep', 'go', !!(res.error || res.short)) + '</div></div>'
  return h
}
const draftCost = r => (r.error ? '<p class=full>' + esc(r.error) + '</p>' : '<b>' + pts(r.cost) + '</b>' + (r.short ? '<p class=full>That’s more than you have.</p>' : ''))

function picker(t) {
  const k = KINDS.find(x => x[0] === adding), list = { pow: rules.powers, adv: rules.advantages, gear: rules.gear }[adding]
  const head = '<div class=gr-ph>' + btn(draft ? 'Back to powers' : 'Back to your sheet', draft ? 'undraft' : 'add:', 'sm') + '<h2>' + (draft ? 'A new power' : k[1]) + '</h2><em class="' + (k[3] ? 'staff' : '') + '">' + (k[3] ? 'Staff read it first' : 'Goes straight on') + '</em>'
  if (draft) return head + '</div><div class=gr-scroll id=grScroll>' + draftHtml(t) + '</div>'
  if (k[3] && waiting().length) return head + '</div><div class=gr-scroll id=grScroll><p class=gr-none>Staff are still reading your last change. You can send another once they answer, or take that one back.</p></div>'
  return head + '<div class=gr-find><input type=search id=grFind placeholder="Search" aria-label="Search" value="' + esc(q) + '">' +
    (list ? '<select id=grCat aria-label="Category"><option value="">All</option>' + [...new Set(list.map(catOf))].map(c => '<option' + (c === cat ? ' selected' : '') + '>' + esc(c) + '</option>').join('') + '</select>' : '') + '</div></div>' +
    '<div class=gr-scroll id=grScroll>' + (pickList(t) || '<p class=gr-none>Nothing matches.</p>') + '</div>'
}

/* ---------- the receipt ---------- */
function receipt(t) {
  const any = t.now.length + t.later.length > 0, c = grow.change
  const line = l => '<li><span>' + esc(l.t) + '</span><b>' + l.cost + '</b>' + btn('×', 'drop:' + JSON.stringify(l.op), 'x', false, 'Take off ' + l.t) + '</li>'
  let h = '<aside class=gr-bill id=bill><div class=gr-left><b>' + t.left + '</b><span>' + (t.left === 1 ? 'point left' : 'points left') + '</span></div>'
  if (said) h += '<p class=gr-said role=status>' + esc(said) + '</p>'
  if (err) h += '<p class=gr-err role=alert>' + esc(err) + '</p>'
  if (t.now.length) h += '<div><h2>Goes straight on</h2><ul>' + t.now.map(line).join('') + '</ul></div>'
  if (t.later.length) h += '<div><h2>Staff read it first</h2><ul>' + t.later.map(line).join('') + '</ul><p>You keep playing as you are until they answer.</p></div>'
  if (!any && !said) h += '<p>' + (grow.left > 0 ? 'Nothing picked. You can save your points for later.' : 'You have no points to spend right now.') + '</p>'
  if (any) h += btn(t.later.length && !t.now.length ? 'Send to staff' : t.later.length ? 'Spend and send' : 'Put it on my sheet', 'spend', 'ink')
  if (c && c.state === 'waiting') h += '<div class=gr-wait><h2>Staff are reading</h2><ul>' + c.lines.map(l => '<li><span>' + esc(l.t) + '</span><b>' + l.cost + '</b></li>').join('') + '</ul>' + btn('Take it back', 'cancel', 'line') + '</div>'
  if (c && c.state === 'back') h += '<div class=gr-wait><h2>Staff sent this back</h2><ul>' + c.lines.map(l => '<li><span>' + esc(l.t) + '</span><b>' + l.cost + '</b></li>').join('') + '</ul><p class=gr-quote>“' + esc(c.note) + '”</p>' + btn('Change it', 'redo', 'line') + ' ' + btn('Drop it', 'cancel', 'line') + '</div>'
  return h + '<p class=gr-foot>' + (any && t.left ? 'What you don’t spend is kept. ' : '') + 'Points can’t be moved once they’re spent.</p></aside>'
}
function paint() {
  if (!base) return
  const t = tally(ops), keep = $('grScroll') ? $('grScroll').scrollTop : 0
  $('gr').innerHTML = '<section class=gr-main><div class=gr-head><div><a href="/builder">■ ' + esc(name) + ' · Level ' + grow.level + '</a><h1>Spend your points</h1></div><p>You can raise what you have or add something new. What’s already on your sheet stays as it is.</p></div>' +
    (adding ? picker(t) : '<div class=gr-scroll id=grScroll>' + rowsHtml(t) + '</div>' + tiles()) + '</section>' + receipt(t) +
    '<a class=gr-bar href="#bill"><b>' + t.left + '</b> ' + (t.left === 1 ? 'point left' : 'points left') + '<span>See what you’ve picked</span></a>'
  $('grScroll').scrollTop = paint.top === undefined ? keep : paint.top; paint.top = undefined
}

/* ---------- doing things ---------- */
function put(op) {
  const t = tally(ops.concat(op)); said = ''
  if (t.error || t.left < 0) { err = t.error || 'You don’t have the points for that.'; return paint() }
  err = ''; ops.push(op); paint()
}
// Take picks off, last first, and anything that no longer works without them.
function lift(test, all) {
  const out = []
  for (let i = ops.length - 1; i >= 0; i--) { if (test(ops[i]) && (all || !out.length)) out.push(ops.splice(i, 1)[0]) }
  while (ops.length && tally(ops).error) ops.pop()
  said = ''; err = ''; paint()
}
function took(r, msg) {
  busy = false
  if (!r.ok) { err = r.data.error || 'That didn’t save. Try again.'; return paint() }
  err = ''; return load(msg)
}
function spend() {
  const t = tally(ops), msg = !t.now.length ? 'Sent. Staff will read it.' : t.later.length ? 'The first part is on your sheet. Staff will read the rest.' : 'Done. It’s on your sheet.'
  busy = true; paint()
  api('POST', '/api/characters/' + encodeURIComponent(id) + '/growth', { do: 'spend', ops }).then(r => took(r, msg)).catch(() => took({ data: {} }))
}
function take(kind, n) {
  if (kind === 'sk') return put({ t: 'sk', n, r: 2 })
  if (kind === 'gear') return put({ t: 'gear', n })
  if (kind === 'spec') { const s = (form['s:' + n] || '').trim(); if (!s) { err = n === 'Expertise' ? 'Name the field first.' : 'Choose the attack first.'; return paint() } form['s:' + n] = ''; return put({ t: 'spec', n, s, r: 2 }) }
  if (kind === 'adv') {
    const op = { t: 'adv', n, r: 1 }
    if (n === 'Improved Critical') { if (!form.atk) { err = 'Choose the attack first.'; return paint() } op.atk = form.atk }
    if (n === 'Precise Attack' && !form['note:' + n]) { err = 'Choose what it ignores first.'; return paint() }
    if (form['note:' + n]) op.note = form['note:' + n]
    return put(op)
  }
  if (kind === 'pick') {
    const k = S.picksOf(tally(ops).sheet.powers.find((p, j) => G.pid(p, j) === target)).find(y => y.k === n), op = pickOp(k)
    if (k.asks && !op.note) { err = n === 'other' ? 'Say what the sense is first.' : 'Fill in “' + k.asks + '” first.'; return paint() }
    form['pick:' + n] = ''; return put(op)
  }
  const m = find(rules.mods, n), op = extraOp(m, S.modModel(m)), need = modNeeds(n, op)
  if (need) { err = need; return paint() }
  put(op)
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b || busy) return
  const [a, ...rest] = b.dataset.act.split(':'), x = rest.join(':')
  if (a === 'signout') return api('POST', '/api/auth/logout').then(() => { location.href = '/builder' })
  if (!base) return
  if (a === 'up' || a === 'down') {
    const t = tally(ops), r = G.rows(t.sheet, rules, t.left, grow.level, grow.top).find(y => y.id === x); if (!r) return
    const act = b.dataset.act
    if (a === 'up') put(r.op); else lift(o => !G.needsStaff(o) && sameRow(o, r.op))
    const again = document.querySelector('[data-act="' + CSS.escape(act) + '"]'); if (again && !again.disabled) again.focus()
    return
  }
  if (a === 'add') { adding = x; q = ''; cat = ''; draft = null; form = {}; err = ''; said = ''; paint.top = 0; return paint() }
  if (a === 'target') { target = x; return paint() }
  if (a === 'take') { const i = x.indexOf(':'); return take(x.slice(0, i), x.slice(i + 1)) }
  if (a === 'drop') { const op = JSON.parse(x); return lift(o => (G.needsStaff(op) ? JSON.stringify(o) === JSON.stringify(op) : sameRow(o, op)), !G.needsStaff(op)) }
  if (a === 'draft') { startDraft(x); err = ''; paint.top = 0; return paint() }
  if (a === 'undraft') { draft = null; err = ''; paint.top = 0; return paint() }
  if (a === 'rank') { draft.r = Number(x); return paint() }
  if (a === 'mc') { const [i, d] = x.split(':').map(Number); draft.mods[i].c = Math.max(1, (draft.mods[i].c || 1) + d); return paint() }
  if (a === 'mx') { draft.mods.splice(Number(x), 1); return paint() }
  if (a === 'pk') { const [k, d] = x.split(':'); S.setPick(draft, k, Number(d) ? draft[S.LISTS[draft.n].at][k] + Number(d) : 0); return paint() }
  if (a === 'keep') { const op = { t: 'new', p: draft }, t = tally(ops.concat(op)); if (t.error || t.left < 0) return paint(); draft = null; adding = ''; paint.top = 0; return put(op) }
  if (a === 'spend') return spend()
  if (a === 'cancel') { busy = true; paint(); return api('POST', '/api/characters/' + encodeURIComponent(id) + '/growth', { do: 'cancel' }).then(r => took(r, '')).catch(() => took({ data: {} })) }
  if (a === 'redo') {   // pick up what staff sent back where it was left
    const back = grow.change.ops || [], one = back.length === 1 && back[0].t === 'new' ? back[0].p : null
    if (one) { draft = G.copy(one); draft.mods = draft.mods || []; adding = 'pow'; paint.top = 0; err = ''; return paint() }
    const t = tally(ops.concat(back)); if (!t.error && t.left >= 0) ops = ops.concat(back); else err = t.error || 'You don’t have the points for that any more.'
    return paint()
  }
})
// Typing in the picker and the new-power form. Text keeps its focus; a choice redraws.
function field(el, redraw) {
  const k = el.dataset.form, v = el.value
  if (k.startsWith('d.')) {
    const f = k.slice(2)
    if (f === 'mod') { if (v) { const mm = S.modModel(find(rules.mods, v)); draft.mods.push({ n: v, v: mm.opts[0], c: 1 }) } }
    else if (f === 'pick') { if (v) S.setPick(draft, v, 1) }
    else if (f.startsWith('note.')) S.setNote(draft, f.slice(5), v)
    else if (['sight', 'hear', 'smell'].includes(f)) S.setPick(draft, f, Number(v))
    else draft[f] = f === 'str' ? v === 'true' : ['pr', 'tot', 'formPts'].includes(f) ? Number(v) : v
  } else if (k.startsWith('m.')) { const [, i, f] = k.split('.'); draft.mods[Number(i)][f] = f === 'v' ? Number(v) : v }
  else form[k] = v
  if (redraw) return paint()
  if (draft && $('draftCost')) { const r = attempt([{ t: 'new', p: draft }]); $('draftCost').innerHTML = draftCost(r); document.querySelector('[data-act=keep]').disabled = !!(r.error || r.short) }
}
document.addEventListener('input', e => {
  const el = e.target; if (!base) return
  if (el.id === 'grFind') { q = el.value; $('grScroll').innerHTML = pickList(tally(ops)) || '<p class=gr-none>Nothing matches.</p>'; return }
  if (el.dataset.form && el.tagName === 'INPUT') field(el, false)
})
document.addEventListener('change', e => {
  const el = e.target; if (!base) return
  if (el.id === 'grCat') { cat = el.value; paint.top = 0; return paint() }
  if (el.dataset.form && el.tagName === 'SELECT') field(el, true)
})

/* ---------- start ---------- */
function load(msg) {
  return Promise.all([api('GET', '/api/characters/' + encodeURIComponent(id)), api('GET', '/api/characters/' + encodeURIComponent(id) + '/growth')]).then(([c, g]) => {
    if (!c.ok || !g.ok) return gate('Nothing to spend here', esc(c.data.error || g.data.error || 'That character couldn’t be opened.'), '<a class=btn href="/builder">Your character</a>')
    const d = c.data.character
    if (!c.data.mine) return gate('Only their player can do this', 'Points are spent by the person who plays ' + esc(d.name) + '. Staff can give, take and check them at the staff desk.', '<a class=btn href="/staff#sheets">Staff desk</a>')
    if (d.status !== 'approved') return gate('Not approved yet', 'Until staff approve ' + esc(d.name) + ', you spend points in the builder.', '<a class="btn go" href="/builder">Open the builder</a>')
    base = d.data; name = d.name; grow = g.data.growth; ops = []; adding = ''; draft = null; said = msg || ''
    if (base.story) base.story.art = ''                    // the portrait isn't needed for the sums
    ;['spec', 'adv', 'powers', 'gear'].forEach(k => { if (!Array.isArray(base[k])) base[k] = [] })
    window.ANTH_RANKS_AT(grow.level); paint.top = 0; paint()
  })
}
Promise.all([
  api('GET', '/api/me'), fetch('/data/rules.json').then(r => r.json()), fetch('/api/gear').then(r => (r.ok ? r.json() : null)).catch(() => null)
]).then(([m, r, g]) => {
  me = m.data || {}; rules = r; if (g && g.gear) rules.gear = g.gear
  paintAcct()
  if (!me.available) return gate('Not open yet', 'Accounts aren’t switched on, so there are no points to spend.', '<a class=btn href="/mutants">Back to Mutants</a>')
  if (!me.signedIn) return gate('Sign in first', 'Your points are kept with your character, on your Steam account.', '<a class="btn go" href="/api/auth/steam/login?next=%2Fgrow">Sign in through Steam</a>')
  id = new URLSearchParams(location.search).get('c') || ''
  if (id) return load()
  return api('GET', '/api/characters').then(x => {
    const c = (x.data.characters || []).find(y => y.status !== 'retired' && y.status !== 'dead')
    if (!c) return gate('No character yet', 'Make a character first. The points they earn show up here.', '<a class="btn go" href="/builder">Open the builder</a>')
    id = c.id; return load()
  })
}).catch(() => gate('That didn’t load', 'Refresh the page to try again.', ''))
})()
