/* Anthology RP: "Is this your Discord?" for whoever gave this Steam account on Discord. The game asks the same thing, and one answer
   is enough: once it's given here the game doesn't ask any more, and the other way round. */
(() => {
'use strict'
const $ = id => document.getElementById(id), esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';')
const api = (m, u, b) => fetch(u, { method: m, credentials: 'same-origin', headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }).then(r => r.json().catch(() => ({})).then(data => ({ ok: r.ok, status: r.status, data })))
const LOGIN = '/api/auth/steam/login?next=%2Fconnect'
let me = {}, d = null, busy = false

const show = (title, html, acts = '') => { $('lo').innerHTML = '<section class="lo-gate cn"><h1 tabindex=-1>' + title + '</h1>' + html + (acts ? '<div class=cn-acts>' + acts + '</div>' : '') + '</section>' }
const act = (label, what, go) => '<button type=button class="btn' + (go ? ' go' : '') + '" data-act=' + what + '>' + label + '</button>'
const discord = x => '<b>' + esc(x.name) + '</b>' + (x.tag && x.tag !== x.name ? ' (@' + esc(x.tag) + ')' : '')
const steam = () => '<b>' + esc(d.steam || d.steamid) + '</b>'
const other = () => act('Use another Steam account', 'signout')
function paint(note = '') {
  const said = note ? '<p>' + note + '</p>' : ''
  if (d.ask) return show('Is this your Discord?', said + '<p>' + discord(d.ask) + ' says this Steam account is theirs. You’re signed in as ' + steam() + '.</p>' +
    (d.linked ? '<p>If you press Yes, it takes the place of ' + discord(d.linked) + '.</p>' : '') + '<p>Press No if you don’t know them. Either way, you won’t be asked about this one again in the game.</p>', act('Yes, that’s me', 'yes', true) + act('No', 'no'))
  if (d.linked) return show('You’re connected', said + '<p>Your Steam account ' + steam() + ' is connected to ' + discord(d.linked) + ' on Discord. There’s nothing else to do.</p>', '<a class="btn go" href="/builder">Your character</a>')
  show(note ? 'All right' : 'Nothing to confirm', said + (note ? '' : '<p>Nobody on Discord has given this Steam account, ' + steam() + '. Press “Connect your Steam” on our Discord first. If you gave a different Steam account there, sign in with that one.</p>'), '<a class="btn go" href="/builder">Your character</a>' + (note ? '' : other()))
}
function signIn() {
  const why = new URLSearchParams(location.search).get('signin')
  show('Connect your Discord', (why === 'cancelled' ? '<p>You came back from Steam without signing in.</p>' : why ? '<p>Steam didn’t confirm the sign-in. Try again.</p>' : '') + '<p>Sign in with the Steam account you gave on Discord. That shows us it’s really yours. You sign in on Steam’s own page, so we never see your password.</p>', '<a class="btn go" href="' + LOGIN + '">Sign in through Steam</a>')
}
const load = () => api('GET', '/api/discord-link').then(r => { if (r.status === 401) return signIn(); if (!r.ok) throw r; d = r.data; paint() })
const down = () => show('That didn’t load', '<p>The site didn’t answer. Try again in a minute.</p>', act('Try again', 'again', true))

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b || busy) return
  const a = b.dataset.act
  if (a === 'again') return location.reload()
  if (a === 'signout') return api('POST', '/api/auth/logout').then(() => { location.href = '/connect' })
  busy = true
  const who = discord(d.ask)
  api('POST', '/api/discord-link', { id: d.ask.id, yes: a === 'yes' }).then(r => {
    if (r.status === 401) return signIn()
    if (!r.data || !('ask' in r.data)) throw r
    d = r.data
    // Answered in the game in the meantime, or taken back on Discord: just say how it stands now.
    paint(!r.ok ? 'That question was already over.' : r.data.yes ? '' : 'Thanks. We didn’t connect ' + who + '. If that was a slip, press “Connect your Steam” on Discord again.')
    $('lo').querySelector('h1').focus({ preventScroll: true })
  }).catch(down).finally(() => { busy = false })
})
fetch('/api/me', { credentials: 'same-origin' }).then(r => r.json()).then(m => {
  me = m
  if (me.signedIn) $('acct').innerHTML = (me.staff ? '<a class=deskLink href="/staff">Staff desk</a>' : '') + (me.avatar ? '<img src="' + esc(me.avatar) + '" alt="">' : '') + '<span class=who>' + esc(me.name || 'Signed in') + '</span><button type=button class=lnk data-act=signout>Sign out</button>'
  if (!me.available) return show('Not open yet', '<p>Accounts aren’t switched on yet.</p>', '<a class=btn href="/mutants">Back to Mutants</a>')
  return me.signedIn ? load() : signIn()
}).catch(down)
})()
