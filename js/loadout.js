/* Anthology RP: the loadout.
   What a hero carries (two hands, one thing worn, three on the belt, one on the back) and what they left stowed.
   The server keeps it and checks every move; this page draws it on a figure and sends the whole arrangement back.
   /loadout shows your own character; /loadout?c=ID a particular one (staff can read anyone's, and mark gear taken). */
(() => {
'use strict'
const $ = id => document.getElementById(id)
const esc = x => String(x ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const low = s => String(s || '').toLowerCase()

let me = null, L = null          // who is signed in, and the loadout as the server gave it
// This page shows what's in their pockets among the rest of what isn't in a slot.
const got = d => ({ ...d, stowed: [...d.stowed, ...d.pocketed] })
let pick = null                  // {slot} a spot on the figure is chosen; {item} a stowed thing is waiting for a spot
let busy = false, err = ''

function api(method, url, body) {
  const o = { method, credentials: 'same-origin', headers: {} }
  if (body !== undefined) { o.headers['content-type'] = 'application/json'; o.body = JSON.stringify(body) }
  return fetch(url, o).then(r => r.json().catch(() => ({})).then(j => ({ ok: r.ok, status: r.status, data: j })))
}
const btn = (label, act, cl = '') => '<button type=button class="btn ' + cl + '" data-act="' + esc(act) + '"' + (busy ? ' disabled' : '') + '>' + label + '</button>'

/* ---------- drawing ---------- */
const G = {
  bat: '<path d="m4 20 3-3M6 16.5 15.5 6a2.6 2.6 0 0 1 3.8 3.5L8.5 19z"/>',
  blade: '<path d="m4 20 4-4M7 17 17 4c2 3 1 7-2 10l-4 4z"/>',
  bow: '<path d="M7 3c8 2 8 16 0 18M7 3v18M4 12h14M15 9l3 3-3 3"/>',
  gun: '<path d="M3 7h17v4h-9l-1 3H7l-1 6H3z"/>',
  vest: '<path d="M8 3 5 6v14h14V6l-3-3-1.5 3h-5zM12 9v11"/>',
  shield: '<path d="m12 3 7 2.5v6c0 4.5-3 7.5-7 9.5-4-2-7-5-7-9.5v-6z"/>',
  kit: '<path d="M4 8h16v11H4zM9 8V5h6v3M12 11v5M9.5 13.5h5"/>',
  spray: '<path d="M8 9h8v11H8zM10 9V6h4v3M14 6h2.5M19 4v.01M21 6.5v.01M19 9v.01"/>',
  bolas: '<circle cx="6" cy="7" r="2.5"/><circle cx="18" cy="7" r="2.5"/><circle cx="12" cy="19" r="2.5"/><path d="m8 8.5 4 4 4-4M12 12.5v4"/>',
  fist: '<path d="M4 10h16v6a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3zM8 10V7M12 10V6M16 10V7"/>',
  star: '<path d="m12 3 2.2 6.3L21 12l-6.8 2.7L12 21l-2.2-6.3L3 12l6.8-2.7z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>'
}
const BY_NAME = { 'Knife': 'blade', 'Sword': 'blade', 'Pepper spray': 'spray', 'Bolas': 'bolas', 'Brass knuckles': 'fist', 'Throwing stars': 'star', 'Bow': 'bow', 'Crossbow': 'bow' }
const BY_GROUP = { 'Close weapons': 'bat', 'Bows & thrown weapons': 'bow', 'Guns': 'gun', 'Armor': 'vest', 'Shields': 'shield', 'Tools': 'kit' }
const ico = (it, k) => '<span class=lo-ico><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  G[k || (it && (BY_NAME[it.n] || BY_GROUP[it.g])) || 'kit'] + '</svg></span>'
const first = d => String(d || '').split('. ')[0].replace(/\.$/, '')

const slotOf = id => L.slots.find(s => s.id === id)
const goes = (carry, s) => s.kind === carry || (carry === 'belt' && s.kind === 'hand')
const editable = () => !!(L && L.mine && !L.locked)
// The thing being moved, if any: a stowed item waiting for a spot, or whatever is in the chosen spot.
function held() {
  if (!pick) return null
  if (pick.item) return L.stowed.find(o => o.n === pick.item) || null
  const s = slotOf(pick.slot)
  return s && s.item
}
// on: something is there. ask: it's the spot being filled. off: empty.
function state(id) {
  const s = slotOf(id), h = held()
  if (pick && pick.slot === id) return s.item ? 'on' : 'ask'
  if (h && editable() && goes(h.carry, s) && !(s.item && s.item.n === h.n)) return s.item ? 'on' : 'ask'
  return s.item ? 'on' : 'off'
}

const WHERE = { back: [40, 150, 'r'], worn: [850, 150, ''], rh: [40, 462, 'r'], lh: [850, 462, ''], belt1: [204, 690, 'b'], belt2: [470, 690, 'b'], belt3: [736, 690, 'b'] }
const LINE = { back: 'M340 212h118l50 28', worn: 'M850 212H738l-96 148', rh: 'M340 524h62l48 32', lh: 'M850 524h-62l-48 32', belt1: 'M552 548v76L329 690', belt2: 'M595 548v142', belt3: 'M638 548v76l223 66' }
const DOT = { back: [508, 240], worn: [642, 360], rh: [452, 557], lh: [738, 557] }
const HAND = {
  rh: 'M440 508C434 530 434 556 440 572C446 584 462 584 468 572C474 556 474 530 472 512Z',
  lh: 'M750 508C756 530 756 556 750 572C744 584 728 584 722 572C716 556 716 530 718 512Z'
}
const POUCH = { belt1: 'M542 510h20v24h-20z', belt2: 'M585 510h20v24h-20z', belt3: 'M628 510h20v24h-20z' }
const BODY = 'M595 170C577 170 565 186 565 208C565 228 573 242 582 248L580 264C560 272 530 276 508 284C488 290 476 304 472 324L452 412L440 508C434 530 434 556 440 572C446 584 462 584 468 572C474 556 474 530 472 512L486 424L508 336C512 380 522 430 530 470C526 500 520 520 518 540L508 650L588 650L593 566L597 566L602 650L682 650L672 540C670 520 664 500 660 470C668 430 678 380 682 336L704 424L718 512C716 530 716 556 722 572C728 584 744 584 750 572C756 556 756 530 750 508L738 412L718 324C714 304 702 290 682 284C660 276 630 272 610 264L608 248C617 242 625 228 625 208C625 186 613 170 595 170Z'
const VEST = 'M528 284L562 274C572 292 618 292 628 274L662 284L680 336C676 380 668 430 660 470L656 500L534 500L530 470C522 430 514 380 510 336Z'

function figure() {
  const st = {}; L.slots.forEach(s => { st[s.id] = state(s.id) })
  let g = ''
  if (st.back === 'on') g += '<path d="M506 226l40 70" fill="none" stroke="#ffcd43" stroke-width="5" stroke-linecap="round"/>'
  g += '<path d="' + BODY + '" fill="url(#lofade)" stroke="url(#loline)" stroke-width="1.5" stroke-linejoin="round"/>' +
    '<path d="M569 200Q595 192 621 200L619 214Q595 221 571 214Z" fill="#0d1219" stroke="#ffcd43" stroke-width="2" stroke-linejoin="round"/>'
  if (st.worn === 'on') g += '<path d="' + VEST + '" fill="#ffcd4326" stroke="#ffcd43" stroke-width="2" stroke-linejoin="round"/><path d="M595 288V500" fill="none" stroke="#ffcd43" stroke-width="1.5" opacity=".5"/>'
  else if (st.worn === 'ask') g += '<path d="' + VEST + '" class="ask" style="fill:none"/>'
  if (st.back !== 'off') g += '<path d="M530 284L550 278L662 474L646 488Z" class="' + (st.back === 'on' ? '' : 'ask') + '"' + (st.back === 'on' ? ' fill="#0d1219" stroke="#ffcd43" stroke-width="2" stroke-linejoin="round"' : '') + '/>'
  g += '<path d="M523 506H667L672 538H518Z" fill="#0d1219" stroke="#ffffff66" stroke-width="1.5" stroke-linejoin="round"/>'
  Object.keys(POUCH).forEach(id => { g += '<path d="' + POUCH[id] + '" class="' + st[id] + '"/>' })
  Object.keys(HAND).forEach(id => { if (st[id] !== 'off') g += '<path d="' + HAND[id] + '" class="' + st[id] + '"/>' })
  let lines = '', dots = ''
  Object.keys(LINE).forEach(id => { lines += '<path d="' + LINE[id] + '" class="ln ' + (st[id] === 'off' ? '' : st[id]) + '"/>' })
  Object.keys(DOT).forEach(id => { dots += '<circle cx="' + DOT[id][0] + '" cy="' + DOT[id][1] + '" r="5.5" class="dot ' + (st[id] === 'off' ? '' : st[id]) + '"/>' })
  return '<svg class=lo-fig width="1190" height="870" viewBox="0 0 1190 870" role="img" aria-label="A figure with a line to each place gear is carried: back, body, both hands and three belt pouches">' +
    '<defs><pattern id="lodots" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.3" fill="#626080"/></pattern>' +
    '<linearGradient id="lofade" x1="0" y1="560" x2="0" y2="650" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#1f2c3b"/><stop offset="1" stop-color="#1f2c3b" stop-opacity="0"/></linearGradient>' +
    '<linearGradient id="loline" x1="0" y1="560" x2="0" y2="650" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff" stop-opacity=".3"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>' +
    '<circle cx="595" cy="412" r="240" fill="url(#lodots)" opacity=".5"/><g transform="translate(0 12)">' + g + '</g>' + lines + dots + '</svg>'
}
function slotCard(s) {
  const w = WHERE[s.id], it = s.item, h = held(), sel = pick && pick.slot === s.id
  const can = !sel && h && editable() && goes(h.carry, s) && !(it && it.n === h.n)
  const cl = 'lo-slot ' + w[2] + (it ? '' : ' none') + (sel ? ' sel' : '') + (can ? ' can' : '')
  return '<button type=button class="' + cl + '" style="left:' + w[0] + 'px;top:' + w[1] + 'px" data-slot="' + s.id + '" aria-pressed="' + !!sel + '">' +
    ico(it, it ? '' : 'plus') + '<span><span class=lo-sl>' + s.label + '</span><span class=lo-nm>' + esc(it ? it.name : 'Empty') + '</span>' +
    '<span class=lo-fx>' + esc(it ? first(it.d) : can ? 'Put it here' : editable() && L.stowed.some(o => !o.taken && goes(o.carry, s)) ? 'Pick from what’s stowed' : 'Nothing here') + '</span></span>' +
    (it ? '<span class=lo-ep>' + it.ep + ' EP</span>' : '') + '</button>'
}
function meter() {
  const e = L.ep, free = Math.max(0, e.have - e.spent), n = Math.max(e.have, e.spent)
  let pips = ''
  if (n && n <= 60) for (let i = 0; i < n; i++) pips += '<i' + (i < e.carried ? '' : i < e.spent ? ' class=s' : ' class=f') + '></i>'
  return '<div class=lo-meter><div class=r><span>Equipment ' + e.rank + '</span><b>' + e.spent + ' of ' + e.have + ' points</b></div>' +
    (pips ? '<div class=lo-pips aria-hidden=true>' + pips + '</div>' : '') +
    '<div class=lo-key><span><i></i>' + e.carried + ' on you</span><span><i class=s></i>' + e.stowed + ' stowed</span>' + (free ? '<span><i class=f></i>' + free + ' unspent</span>' : '') + '</div></div>'
}

/* ---------- beside the figure ---------- */
function when(ms) { return ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '' }
function row(o, acts, hot) {
  const t = o.taken
  const sub = t ? first(o.d) + ' · ' + o.ep + ' EP · taken ' + when(t.at) + (t.note ? ': ' + t.note : '') : o.d + ' · ' + o.ep + ' EP' + (o.where === 'pocket' ? ' · in ' + (L.mine ? 'your' : 'their') + ' pockets' : '')
  return '<div class="lo-row' + (hot ? ' hot' : '') + (t ? ' gone' : '') + '">' + ico(o) + '<div><b>' + esc(o.name) + '</b><small>' + esc(sub) + '</small></div><div class=lo-acts>' + acts + '</div></div>'
}
const takenTag = '<span class=lo-tag>Taken</span>'
function staffActs(o) { return L.staff && !L.mine && L.locked !== 'ended' ? (o.taken ? btn('Give it back', 'give:' + o.n, 'sm') : btn('Mark it taken', 'take:' + o.n, 'sm')) : '' }
function lead() {
  const can = editable(), open = L.stowed.filter(o => !o.taken), sumOf = list => list.reduce((s, o) => s + o.ep, 0)
  const s = pick && pick.slot ? slotOf(pick.slot) : null
  let h = '', note = ''
  if (pick && pick.item) {
    const o = held()
    h = '<h2>■ Where does it go?</h2><div class=lo-rows>' + row(o, btn('Never mind', 'clear', 'sm'), true) + '</div>'
    note = 'Pick a lit spot on the figure. Whatever is there now goes back in the stash.'
  } else if (s && s.item) {
    const swaps = open.filter(o => goes(o.carry, s))
    h = '<h2>■ ' + s.label + ' <span>' + s.item.ep + ' EP</span></h2><div class=lo-rows>' + row(s.item, (can ? btn('Stow it', 'stow', 'go sm') : '') + staffActs(s.item), true) +
      (can ? swaps.map(o => row(o, btn('Swap in', 'carry:' + o.n, 'sm'))).join('') : '') + '</div>'
    if (can) note = 'To move it, pick another lit spot on the figure.'
  } else if (s) {
    const fit = open.filter(o => goes(o.carry, s))
    h = '<h2>■ For your ' + low(s.label) + ' <span>Stowed · ' + sumOf(L.stowed) + ' EP</span></h2><div class=lo-rows>' +
      fit.map((o, i) => row(o, can ? btn('Carry', 'carry:' + o.n, i ? 'sm' : 'go sm') : '', !i)).join('') + '</div>'
    if (!fit.length) note = open.length ? 'Nothing you’ve stowed goes there.' : 'There’s nothing stowed to put there.'
    else if (open.length > fit.length) note = s.kind === 'hand' ? 'Armor is worn and long weapons ride on your back, so they aren’t offered for a hand.' : 'Only gear that goes there is offered.'
  } else {
    h = '<h2>■ Stowed <span>' + L.ep.stowed + ' EP</span></h2><div class=lo-rows>' +
      L.stowed.map(o => row(o, o.taken ? takenTag + staffActs(o) : (can ? btn('Carry', 'carry:' + o.n, 'sm') : '') + staffActs(o))).join('') +
      L.other.map(o => '<div class="lo-row gone">' + ico(null, 'star') + '<div><b>' + esc(o.n) + '</b><small>' + o.ep + ' EP · not something you carry</small></div><div></div></div>').join('') + '</div>'
    if (!L.stowed.length && !L.other.length) note = L.slots.some(x => x.item) ? 'Everything ' + (L.mine ? 'you own is on you.' : 'they own is on them.') : (L.mine ? 'You don’t own any gear yet.' : 'No gear on this sheet.')
    else {
      const bits = []
      if (L.stowed.some(o => o.taken)) bits.push('Staff say when taken gear is replaced.')
      if (open.length && L.mine) bits.push('Caught short in a fight? A Hero Point puts one stowed item in your hands for the rest of it.')
      note = bits.join(' ')
    }
  }
  return '<section class="lo-card lead">' + h + (note ? '<p class=lo-note>' + note + '</p>' : '') + (err ? '<p class="lo-note bad" role=alert>' + esc(err) + '</p>' : '') + '</section>'
}
function givesCard() {
  const g = L.gives, li = []
  const tough = []
  if (g.tough) tough.push('+' + g.tough.r + ' <em>· ' + esc(low(g.tough.from)) + '</em>')
  if (g.bullets && (!g.tough || g.bullets.r > g.tough.r)) tough.push('+' + g.bullets.r + ' against bullets <em>· ' + esc(low(g.bullets.from)) + '</em>')
  if (tough.length) li.push(['Toughness', tough.join('<br>')])
  if (g.shield) li.push(['Dodge · Parry', '+' + g.shield.r + ' each <em>· ' + esc(low(g.shield.from)) + '</em>'])
  if (g.attacks.length) li.push(['Attacks', g.attacks.map(a => esc(a.name) + ', ' + a.eff + ' ' + a.r + (a.ranged ? ' at range' : '') + (a.crit ? ', crits on 19–20' : '') + (a.multi ? ', several targets' : '')).join('<br>')])
  if (g.tools) li.push(['First aid', 'No −5 for missing tools <em>· ' + esc(low(g.tools)) + '</em>'])
  return '<section class=lo-card><h2>■ In a fight, this gives ' + (L.mine ? 'you' : 'them') + '</h2>' +
    (li.length ? '<ul class=lo-give>' + li.map(x => '<li><span>' + x[0] + '</span><div>' + x[1] + '</div></li>').join('') + '</ul>' : '<p class=lo-note>Nothing yet. What’s carried shows up here.</p>') + '</section>'
}
function gearCard() {
  if (!L.mine || L.locked === 'ended') return ''
  return '<section class=lo-card><h2>■ New gear</h2><p class=lo-note>Buying or dropping gear changes your sheet, so staff look it over. Moving what you own between you and the stash is yours to do, any time you’re not in a fight.</p>' +
    '<p class=lo-note><a class=btn href="/builder?c=' + encodeURIComponent(L.character.id) + '#gear">Open the builder</a></p></section>'
}

/* ---------- the page ---------- */
function paintAcct() {
  $('acct').innerHTML = me && me.signedIn
    ? (me.staff ? '<a class=deskLink href="/staff">Staff desk</a>' : '') + (me.avatar ? '<img src="' + esc(me.avatar) + '" alt="">' : '') +
      '<span class=who>' + esc(me.name || 'Signed in') + '</span><button type=button class=lnk data-act=signout>Sign out</button>'
    : ''
}
function gate(title, text, link) {
  L = null
  $('lo').innerHTML = '<section class=lo-gate><h1>' + title + '</h1><p>' + text + '</p>' + link + '</section>'
}
function paint() {
  if (!L) return
  const c = L.character, lock = L.locked === 'fight' ? 'In a fight: gear stays as it is' : L.locked === 'ended' ? 'On file' : !L.mine ? 'Reading only' : ''
  const keep = $('side') ? $('side').scrollTop : 0
  $('lo').innerHTML = '<div class=lo-main><div class=lo-crumb id=crumb><a href="/builder">■ ' + (L.mine ? 'Your character' : 'Character') + '</a><span>/</span><span>' + esc(c.name) + '</span><span>/</span><span>Loadout</span>' +
    (lock ? '<span class=lock>' + lock + '</span>' : '') + '</div>' +
    '<section class=lo-plate id=plate><div class=lo-stage id=stage><div class=lo-head><h1>Loadout</h1><div class=lo-who>What ' + esc(c.name) + ' walks out the door with</div></div>' +
    meter() + figure() + L.slots.map(slotCard).join('') + '</div></section></div>' +
    '<aside class=lo-side id=side>' + lead() + givesCard() + gearCard() + '</aside>'
  $('side').scrollTop = keep
  fit()
}
// Scale the plate as one piece so it fills what the window leaves it.
function fit() {
  const plate = $('plate'), stage = $('stage'), lo = $('lo')
  if (!plate) return
  if (innerWidth <= 1000) { plate.style.width = plate.style.height = ''; stage.style.transform = ''; return }
  const cs = getComputedStyle(lo), px = v => parseFloat(v) || 0
  const w = lo.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight) - $('side').offsetWidth - px(cs.columnGap) - 12
  let k = w / 1190
  if (matchMedia('(min-height:560px)').matches) {
    const h = lo.clientHeight - px(cs.paddingTop) - px(cs.paddingBottom) - $('crumb').offsetHeight - px(getComputedStyle($('crumb')).marginBottom) - 18
    k = Math.min(k, h / 870)
  } else k = Math.min(k, 1)
  k = Math.max(.42, Math.min(k, 1.7))
  plate.style.width = Math.floor(1190 * k) + 'px'; plate.style.height = Math.floor(870 * k) + 'px'
  stage.style.transform = 'scale(' + k + ')'
}

/* ---------- moving things ---------- */
const now = () => Object.fromEntries(L.slots.map(s => [s.id, s.item ? s.item.n : null]))
function send(slots) {
  busy = true; err = ''; paint()
  return api('PUT', '/api/characters/' + encodeURIComponent(L.character.id) + '/loadout', { slots }).then(r => {
    busy = false
    if (r.ok) { L = got(r.data); pick = null }
    else { err = r.data.error || 'That didn’t save. Try again.'; if (r.data.locked) L.locked = r.data.locked }
    paint()
  }).catch(() => { busy = false; err = 'That didn’t save. Check your connection and try again.'; paint() })
}
// Put item n in spot `to`. Whatever was there swaps back to where n came from if it fits, or goes to the stash.
function place(n, to) {
  const cur = now(), from = Object.keys(cur).find(k => cur[k] === n) || null, was = cur[to]
  if (from) cur[from] = null
  cur[to] = n
  if (was && was !== n && from) { const back = L.slots.find(s => s.id === to).item; if (back && goes(back.carry, slotOf(from))) cur[from] = was }
  return send(cur)
}
function carry(n) {
  const o = L.stowed.find(x => x.n === n); if (!o || o.taken) return
  if (pick && pick.slot && goes(o.carry, slotOf(pick.slot))) return place(n, pick.slot)
  const free = L.slots.find(s => !s.item && s.kind === o.carry) || L.slots.find(s => !s.item && goes(o.carry, s))
  if (free) return place(n, free.id)
  pick = { item: n }; err = ''; paint()
}
function onSlot(id) {
  const s = slotOf(id), h = held()
  if (!editable()) { pick = pick && pick.slot === id ? null : { slot: id }; return paint() }
  if (h && !(pick.slot === id) && goes(h.carry, s) && !(s.item && s.item.n === h.n)) return place(h.n, id)
  pick = pick && pick.slot === id ? null : { slot: id }; err = ''
  paint()
}
function staffMark(what, n) {
  let body = { [what]: n }
  if (what === 'take') { const note = prompt('What happened to it? (The player sees this.)', ''); if (note === null) return; body.note = note }
  busy = true; err = ''; paint()
  api('POST', '/api/characters/' + encodeURIComponent(L.character.id) + '/loadout', body).then(r => {
    busy = false
    if (r.ok) { L = got(r.data); pick = null } else err = r.data.error || 'That didn’t save.'
    paint()
  })
}
document.addEventListener('click', e => {
  const sl = e.target.closest('[data-slot]')
  if (sl && L && !busy) return onSlot(sl.dataset.slot)
  const b = e.target.closest('[data-act]'); if (!b || busy) return
  const [a, ...rest] = b.dataset.act.split(':'), x = rest.join(':')
  if (a === 'signout') return api('POST', '/api/auth/logout').then(() => { location.href = '/builder' })
  if (!L) return
  if (a === 'clear') { pick = null; return paint() }
  if (a === 'carry') return carry(x)
  if (a === 'stow' && pick && pick.slot) { const cur = now(); cur[pick.slot] = null; return send(cur) }
  if (a === 'take' || a === 'give') return staffMark(a, x)
})
addEventListener('resize', fit)
if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit)

/* ---------- start ---------- */
function load(id) {
  return api('GET', '/api/characters/' + encodeURIComponent(id) + '/loadout').then(r => {
    if (!r.ok) return gate('No loadout here', esc(r.data.error || 'That character couldn’t be opened.'), '<a class=btn href="/builder">Your character</a>')
    L = got(r.data); paint()
  })
}
fetch('/api/me', { credentials: 'same-origin' }).then(r => r.json()).catch(() => ({ signedIn: false, available: false })).then(m => {
  me = m || {}; paintAcct()
  if (!me.available) return gate('Not open yet', 'Accounts aren’t switched on, so there’s no gear to show.', '<a class=btn href="/mutants">Back to Mutants</a>')
  if (!me.signedIn) return gate('Sign in first', 'Your gear is kept with your character, on your Steam account.', '<a class="btn go" href="/api/auth/steam/login?next=%2Floadout">Sign in through Steam</a>')
  const want = new URLSearchParams(location.search).get('c')
  if (want) return load(want)
  return api('GET', '/api/characters').then(r => {
    const list = (r.data.characters || []), c = list.find(x => x.status !== 'retired' && x.status !== 'dead')
    if (!c) return gate('No character yet', 'Make a character first. Their gear shows up here.', '<a class="btn go" href="/builder">Open the builder</a>')
    return load(c.id)
  })
})
})()
