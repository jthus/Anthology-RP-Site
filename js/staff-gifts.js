/* Anthology RP: donations on the staff desk, under People. Only the owner gets this page: it says who gave how much.
   staff-people.js opens it at #people/donations and asks for fresh numbers every half minute. */
(() => {
'use strict'
window.STAFF_GIFTS = ({ api, gate, esc, tag, day, on, changed }) => {
const OFFLINE = 'The site didn’t answer. Trying again shortly.'
const WHY = { refund: 'refunded', reversal: 'taken back by PayPal', hand: 'taken off by hand', won: 'dispute won' }
let d = null, err = '', sure = 0, once = '', busy = false, said = ''
const money = c => '$' + (c % 100 ? (c / 100).toFixed(2) : c / 100)
const sum = g => g.currency === 'USD' ? money(g.cents) : (g.cents / 100).toFixed(2) + ' ' + g.currency
const small = at => day(at).replace(/^[TY]/, c => c.toLowerCase())
const act = (label, what, x) => '<button type=button class=pl-link data-gf="' + what + '" data-id="' + esc(x) + '">' + label + '</button>'
const typing = m => m && m.contains(document.activeElement) && document.activeElement.matches('input,select')
const dirty = m => m && [...m.querySelectorAll('.gf-in')].some(i => i.value !== (i.dataset.was || ''))

function load() {
  return api('GET', '/api/staff/donations').then(r => {
    if (!gate(r)) return
    if (r.ok) { d = r.data; err = '' } else err = r.data.error || OFFLINE
    // What somebody is filling in isn't pulled away from under them.
    const m = on(); if (m && !(m._gifts && (typing(m) || dirty(m) || sure))) paint(m)
  }).catch(() => { err = OFFLINE; const m = on(); if (m && !m._gifts) paint(m) })
}
function send(body, done = '') {
  if (busy) return
  busy = true; said = ''
  return api('POST', '/api/staff/donations', body).then(r => {
    if (!gate(r)) return
    if (r.ok) { d = r.data; err = ''; sure = 0; said = done; once = ''; changed() } else err = r.data.error || 'That didn’t go through. Try again.'
    const m = on(); if (m) paint(m, !r.ok)
  }).catch(() => { err = OFFLINE; const m = on(); if (m) paint(m, true) }).finally(() => { busy = false })
}

const people = () => '<option value="">Pick a person</option>' + d.people.map(p => '<option value="' + esc(p.who) + '">' + esc(p.name + (p.tag && p.tag !== p.name ? ' (@' + p.tag + ')' : '')) + '</option>').join('')
const part = (title, n, about, inside) => '<section><h3>' + title + (n === null ? '' : ' <b>' + n + '</b>') + '</h3>' + (about ? '<p>' + about + '</p>' : '') + inside + '</section>'
const heard = (x, name) => !x ? 'Nothing from ' + name + ' yet.' : x.test ? name + '’s test message got here ' + small(x.at) + '.' : 'Last message from ' + name + ': ' + small(x.at) + '.'

// Somebody forgot their code: what they say, and the payments nobody has yet. One that fits what they say is picked already.
const cents = t => Math.round(Number(String(t).replace(/[^\d.]/g, '')) * 100), same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()
function claim(c, l) {
  const fit = l.filter(g => g.cents === cents(c.amount) && same(g.name, c.name)), was = fit.length === 1 ? fit[0].id : ''
  return '<li><p><b>' + esc(c.donor + (c.tag && c.tag !== c.donor ? ' (@' + c.tag + ')' : '') + ' forgot their code') + '</b><small>' + esc('They say: ' + c.amount + ' as “' + c.name + '”, ' + c.day) + '</small>' + (was ? '<small>One payment has that name and amount.</small>' : l.length ? '<small>No payment has exactly that name and amount.</small>' : '<small>There’s no payment without a person right now. If you find it on Ko-fi, add it by hand below.</small>') + '</p><span>' + esc(small(c.at)) + '</span>' + act('Close it', 'drop', c.id) +
    (l.length ? '<form class=gf-row data-gf-form=claim data-id="' + esc(c.who) + '"><select class=gf-in name=gift data-was="' + was + '" aria-label="Which payment was theirs"><option value="">Pick a payment</option>' + l.map(g => '<option value="' + g.id + '"' + (g.id === was ? ' selected' : '') + '>' + esc((g.name || 'No name') + ', ' + sum(g) + ', ' + small(g.at)) + '</option>').join('') + '</select><button class="btn sm go">It’s theirs</button></form>' : '') + '</li>'
}
function sorting() {
  const l = d.gifts.filter(g => !g.who && g.cents > g.off), n = l.length + d.loose.length + d.claims.length; if (!n) return ''
  return part('To sort out', n, 'The site couldn’t tell whose these are. They don’t count for anybody until you say.', '<ul>' + d.claims.map(c => claim(c, l.filter(g => g.currency === 'USD'))).join('') +
    l.map(g => '<li><p><b>' + esc((g.name || 'No name') + ', ' + sum(g)) + '</b>' + (g.said ? '<small>' + esc('They wrote: ' + g.said) + '</small>' : '<small>No message</small>') + (g.currency === 'USD' ? '' : '<small>This one isn’t in dollars. Take it off, then add it by hand in dollars.</small>') + '</p><span>' + esc(small(g.at)) + '</span>' + off(g) +
      (g.currency === 'USD' ? '<form class=gf-row data-gf-form=match data-id="' + g.id + '"><select class=gf-in name=who aria-label="Who gave this">' + people() + '<option value=none>Not on Discord, use their Ko-fi name</option></select><button class="btn sm go">It’s theirs</button></form>' : '') + '</li>').join('') +
    d.loose.map(c => '<li><p><b>' + (c.kind === 'case' ? 'A dispute on PayPal' : c.kind === 'won' ? 'PayPal settled a dispute in your favor' : 'PayPal gave back ' + money(c.cents)) + '</b><small>' + (c.kind === 'case' ? 'Answer it on PayPal.' : 'Look it up on PayPal, then ' + (c.kind === 'won' ? 'put the payment back below if it was taken off.' : 'take the right payment off below.')) + '</small></p><span>' + esc(small(c.at)) + '</span>' + act('Done', 'sorted', c.id) + '</li>').join('') + '</ul>')
}
const off = g => sure === g.id ? '<span class=pl-sure>' + act('Yes, take it off', 'off', g.id) + act('Never mind', 'keep', g.id) + '</span>' : act('Take it off', 'sure', g.id)
const donors = () => part('Donors', d.donors.filter(x => x.cents > 0).length, 'Newest first, like the list on Discord. ' + money(d.vote) + ' in total gets a say in the next chapter.', d.donors.length ? '<ul>' + d.donors.map(x =>
  '<li><p><b>' + esc(x.name) + '</b> ' + (x.cents >= d.vote ? tag('Can vote', 'b') : '') + '<small>' + esc([x.tag ? '@' + x.tag : 'Not on Discord', x.code, x.listed || x.cents <= 0 ? '' : x.hide ? 'not on the list' : 'gave privately, so not on the list'].filter(Boolean).join(' · ')) + '</small></p><span>' + esc(money(x.cents) + (x.n > 1 ? ' in ' + x.n + ' payments' : '') + ', ' + small(x.at)) + '</span>' + (x.cents <= 0 ? '' : x.listed ? act('Keep off the list', 'hide', x.who) : act('Put on the list', 'show', x.who)) + '</li>').join('') + '</ul>' : '<p>Nobody yet.</p>')
const HOW = { before: 'known by their email', kofi: 'known by their Discord on Ko-fi', hand: 'matched by hand' }
const payments = () => { const l = d.gifts.filter(g => g.who || g.cents <= g.off); return !l.length ? '' : part('Payments', l.length, l.length > 290 ? 'The newest ones.' : '', '<ul>' + l.map(g => {
  const back = String(g.kinds || '').split(',').map(k => WHY[k]).filter(Boolean).join(', '), open = String(g.kinds || '').includes('case')
  return '<li' + (g.off >= g.cents ? ' class=gf-gone' : '') + '><p><b>' + esc((g.donor || g.name || 'No name') + ', ' + sum(g)) + '</b> ' + (open ? tag('Dispute', 'y') : '') + '<small>' + esc([g.src === 'hand' ? 'added by hand' : 'Ko-fi' + (g.name && g.name !== g.donor ? ' as ' + g.name : ''), g.monthly ? 'monthly' : '', g.src === 'hand' ? '' : HOW[g.how], g.off ? (g.off < g.cents ? money(g.off) + ' ' : '') + back : back].filter(Boolean).join(' · ')) + '</small></p><span>' + esc(small(g.at)) + '</span>' +
    (g.mine > 0 ? act('Put it back', 'back', g.id) : g.off >= g.cents ? '' : '<span class=pl-sure>' + (g.src === 'hand' ? '' : sure === g.id ? '' : act('Not theirs', 'nobody', g.id)) + off(g) + '</span>') + '</li>' }).join('') + '</ul>') }
const byHand = () => part('Add one by hand', null, 'For money that didn’t come through Ko-fi.', '<form class=gf-row data-gf-form=add><select class=gf-in name=who aria-label="Who gave it">' + people() + '</select><input class="gf-in gf-sum" name=amount inputmode=decimal autocomplete=off placeholder="Dollars, like 12.50" aria-label="How much, in dollars"><button class="btn sm go">Add it</button></form>')
const setup = () => part('Setup', null, d.page ? 'Smudge’s Donate button is open and leads to your Ko-fi page.' : 'Donations are closed. Smudge’s Donate button opens once your Ko-fi page is in here.',
  '<form class=gf-row data-gf-form=page><input class=gf-in name=url value="' + esc(d.page) + '" data-was="' + esc(d.page) + '" autocomplete=off spellcheck=false placeholder="https://ko-fi.com/yourname" aria-label="Your Ko-fi page"><button class="btn sm go">Save</button>' + (d.page ? '<button type=button class="btn sm quiet" data-gf=close>Close donations</button>' : '') + '</form>' +
  '<ul><li><p><b>Address for Ko-fi</b><small>Goes on Ko-fi’s Webhooks page. ' + esc(heard(d.heard.kofi, 'Ko-fi')) + '</small></p>' + act('Copy', 'copy', 'kofi') + '</li><li><p><b>Address for PayPal</b><small>Goes in PayPal under Instant payment notifications, so refunds and disputes come off by themselves. ' + esc(heard(d.heard.paypal, 'PayPal')) + '</small></p>' + act('Copy', 'copy', 'paypal') + '</li></ul>' +
  '<p>Keep both addresses to yourself. Anybody who has them could send in made-up donations.' + (d.key ? '' : ' Smudge’s key isn’t on the website yet, so nobody gets the role by themselves.') + '</p>')

function paint(m, keep) {
  const was = keep ? [...m.querySelectorAll('.gf-in')].map(i => i.value) : null, top = m.scrollTop
  m._was = null; m._gifts = true
  m.innerHTML = '<div class=sd-kicker><span>Only you can see this</span></div><div class=pl-title><h2>Donations</h2></div>' + (err ? '<div class=ferr>' + esc(err) + '</div>' : '') + '<p class=gf-said role=status>' + esc(said) + '</p>' + (!d ? err ? '' : '<p class=sd-wait>Loading…</p>' :
    '<div class="pl-links gf"><p class=pl-door><b>' + money(d.month) + ' this month</b> of ' + money(d.goal) + '. ' + money(d.total) + ' in all. That’s what people gave, before Ko-fi’s and PayPal’s fees.</p>' + sorting() + donors() + payments() + byHand() + setup() + '</div>')
  if (was) m.querySelectorAll('.gf-in').forEach((i, n) => { if (was[n] !== undefined) i.value = was[n] })
  m.scrollTop = top
}

const focus = s => { const b = on() && on().querySelector(s); if (b) b.focus({ preventScroll: true }) }
const PRESS = {
  sure: x => { sure = Number(x); paint(on(), true); focus('[data-gf=keep]') },
  keep: x => { sure = 0; paint(on(), true); focus('[data-gf=sure][data-id="' + x + '"]') },
  off: x => send({ do: 'off', id: Number(x) }, 'Taken off.'),
  back: x => send({ do: 'back', id: Number(x) }, 'Put back.'),
  nobody: x => send({ do: 'match', id: Number(x), who: '' }, 'It’s under To sort out now.'),
  sorted: x => send({ do: 'sorted', id: Number(x) }),
  drop: x => send({ do: 'drop', id: Number(x) }, 'Closed. Smudge doesn’t tell them, so let them know yourself.'),
  hide: x => send({ do: 'list', who: x, on: false }), show: x => send({ do: 'list', who: x, on: true }),
  close: () => send({ do: 'page', url: '' }, 'Donations are closed.'),
  copy: x => { navigator.clipboard.writeText(d.addresses[x]).then(() => { said = 'Copied the address for ' + (x === 'kofi' ? 'Ko-fi.' : 'PayPal.') }, () => { said = 'Your browser didn’t let me copy it: ' + d.addresses[x] }).then(() => { const s = on() && on().querySelector('.gf-said'); if (s) s.textContent = said }) }
}
document.addEventListener('click', e => { const b = on() && e.target.closest('[data-gf]'); if (b && !busy) PRESS[b.dataset.gf](b.dataset.id) })
document.addEventListener('submit', e => {
  const f = on() && e.target.closest('[data-gf-form]'); if (!f) return
  e.preventDefault(); const v = Object.fromEntries(new FormData(f)), what = f.dataset.gfForm
  if (what === 'page') return send({ do: 'page', url: v.url }, v.url.trim() ? 'Donations are open.' : 'Donations are closed.')
  if (what === 'claim') { if (v.gift) return send({ do: 'match', id: Number(v.gift), who: f.dataset.id }, 'Matched. Smudge lets them know.'); err = 'Pick a payment first.'; paint(on(), true); return focus('[data-gf-form=claim] select') }
  if (!v.who) { err = 'Pick a person first.'; paint(on(), true); return focus('[data-gf-form=' + what + '] select') }
  if (what === 'match') return send({ do: 'match', id: Number(f.dataset.id), who: v.who }, 'Matched.')
  // The same number goes with it if it has to be sent again, so it's added once.
  once = once || String(Date.now()) + Math.random().toString(36).slice(2, 8); send({ do: 'add', who: v.who, amount: v.amount, once }, 'Added.')
})
return { load, paint: m => { if (!m._gifts || !m.querySelector('.gf')) paint(m) } }
}
})()
