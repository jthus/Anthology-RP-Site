/* Anthology RP: the staff desk's People tab. What every character has done, newest first, and a way to cross something out.
   staff.js lends it the list and the panel (#queue and #main) while the tab is open, and calls tick() every half minute.
   The address says who's open: #people/ID. It only says what happened: nothing here is called good or bad. */
(() => {
'use strict'
window.STAFF_PEOPLE = ({ api, gate, address, esc, tag, grp, row, ownerName, staffName }) => {
const ENDINGS = ['stopped', 'lost', 'left', 'duel', 'stepped', 'preyed', 'all']      // how a whole fight went: who was around says nothing about those

let room = null                              // the list and the panel, while the tab is open
let all = null, left = 0, find = '', err = ''            // everybody, how many older fights and rolls are still to be read, the search
let id = '', one = null, show = '', oneErr = ''          // who's open, and the kind the list is narrowed to
let gifts = null                             // {n, donors}, only for the owner: donations (#people/donations, drawn by staff-gifts.js)
let links = null, minors = [], door = null, sure = 0, linkErr = '', nums = null       // whose Discord is whose (#people/discord), and the one about to be unlinked
let ask = null, busy = false                 // the one being crossed out: {id, why, all, err}
let turn = 0, readT                          // only the newest question about a person counts

/* ---------- small things ---------- */
const $ = s => room && (room.queue.querySelector(s) || room.main.querySelector(s))
const put = (el, html) => { if (el && el._was !== html) { el.innerHTML = html; el._was = html } }
const clock = at => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
function day(at) {
  const d = new Date(at), now = new Date(), ago = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5)
  return ago <= 0 ? 'Today' : ago === 1 ? 'Yesterday' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })
}
const owner = x => ownerName({ steamid: x.steamid, owner: { steamid: x.steamid, name: x.owner } })
const past = x => x.status === 'retired' || x.status === 'dead'
const list = a => a.length < 3 ? a.join(' and ') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]
const link = (label, what, x = '') => '<button type=button class=pl-link data-pl="' + what + '" data-id="' + esc(x) + '">' + label + '</button>'

const money = window.STAFF_GIFTS({ api, gate, esc, tag, day, on: () => room && id === 'donations' ? room.main : null, changed: () => loadAll() })

/* ---------- asking the site ---------- */
const OFFLINE = 'The site didn’t answer. Trying again shortly.'
const get = q => api('GET', '/api/staff/people' + q)
function loadAll() {
  return get('').then(r => {
    if (!gate(r) || !room) return
    if (!r.ok) { err = r.data.error || OFFLINE; return paintList() }
    err = ''; all = r.data.people; left = r.data.left; nums = r.data.discord; gifts = r.data.gifts || null
    // Whoever is open is brought up to date too. Somebody reading further down, or writing why, isn't disturbed.
    if (!id && all.length) open(all[0].id); else if (!ask && (!one || one.pages === 1 || oneErr)) loadOne()
    paintList()
    // Older fights are read a few at a time, for as long as somebody has this open.
    clearTimeout(readT); if (left) readT = setTimeout(() => room && loadAll(), 400)
  }).catch(() => { err = OFFLINE; paintList() })
}
function loadLinks() {
  return api('GET', '/api/staff/discord').then(r => {
    if (!gate(r) || !room) return
    gotLinks(r); paintMain()
  }).catch(() => { linkErr = OFFLINE; paintMain() })
}
const gotLinks = r => { if (r.ok) { links = r.data.links; minors = r.data.minors; door = r.data.door; linkErr = '' } else linkErr = r.data.error || OFFLINE }
const askLinks = body => api('POST', '/api/staff/discord', body).then(r => { if (gate(r)) { sure = 0; gotLinks(r); paintMain(); loadAll() } }).catch(() => { linkErr = OFFLINE; paintMain() })
function loadOne(more) {
  if (id === 'discord') return loadLinks()
  if (id === 'donations') return money.load(room && room.main)
  if (!id) return
  const mine = ++turn, pages = more ? ++one.pages : 1
  return get('?' + new URLSearchParams({ id, ...(show ? { show } : {}), ...(more ? { from: one.next } : {}) })).then(r => {
    if (mine !== turn || !gate(r) || !room) return
    if (!r.ok) { oneErr = r.data.error || OFFLINE; if (r.status === 404) one = null; return paintMain() }
    oneErr = ''
    one = more ? { ...r.data, deeds: [...one.deeds, ...r.data.deeds], fights: { ...one.fights, ...r.data.fights }, pages } : { ...r.data, pages }
    paintMain()
  }).catch(() => { if (mine === turn) { oneErr = OFFLINE; paintMain() } })
}
function open(x) {
  if (x === id && one) return
  id = x; one = null; show = ''; ask = null; oneErr = ''; sure = 0; turn++
  if (location.hash !== '#people/' + id) address('people/' + id)
  if (room) { room.main.scrollTop = 0; paintList(); paintMain() }
  loadOne()
}
function change(body) {
  if (busy) return
  busy = true
  return api('POST', '/api/staff/people', body).then(r => {
    if (!gate(r)) return
    if (!r.ok) { if (ask) ask.err = r.data.error || 'That didn’t go through. Try again.'; else oneErr = r.data.error || 'That didn’t go through. Try again.'; return paintMain() }
    const now = Object.fromEntries(r.data.deeds.map(d => [d.id, d])); ask = null; oneErr = ''
    one.deeds = one.deeds.map(d => now[d.id] || d).filter(d => show !== 'struck' || d.struck); one.counts = r.data.counts
    paintMain(); $('[data-pl=' + (body.do === 'back' ? 'ask' : 'back') + '][data-id="' + body.id + '"]')?.focus({ preventScroll: true })
  }).catch(() => { if (ask) ask.err = OFFLINE; else oneErr = OFFLINE; paintMain() }).finally(() => { busy = false })
}

/* ---------- the list ---------- */
function paintList() {
  if (!room) return
  put($('.pl-older'), left ? 'Reading older fights: ' + left + ' to go' : '')
  if (!all) return put($('.pl-all'), '<p class=sd-wait>' + esc(err || 'Loading…') + '</p>')
  const f = find.trim().toLowerCase(), hit = all.filter(x => (x.name + ' ' + (x.owner || '') + ' ' + (x.discord ? '@' + x.discord : '')).toLowerCase().includes(f)), part = (title, l, last) => l.length || !f ? grp(title, l.length, last) + l.map(line).join('') : ''
  put($('.pl-all'), (err ? '<p class=sd-wait>' + esc(err) + '</p>' : '') + (f ? '' : discordRow() + giftRow()) + (hit.length || !f ? part('In play', hit.filter(x => !past(x))) + part('Past characters', hit.filter(past), true) : '<p class=sd-wait>Nobody by that name</p>'))
}
const discordRow = () => row('#people/discord', id === 'discord', 'Discord links', esc(nums ? nums.yes + ' linked · ' + nums.asked + ' waiting' : 'Whose Discord is whose'), nums && nums.no ? tag(nums.no + ' said no', 'y') : '')
const giftRow = () => gifts ? row('#people/donations', id === 'donations', 'Donations', esc(gifts.donors === 1 ? '1 person has donated' : gifts.donors + ' people have donated'), gifts.n ? tag(gifts.n + ' to sort out', 'y') : '') : ''
const line = x => row('#people/' + x.id, x.id === id, x.name || 'Unnamed', esc(owner(x) + ' · ' + (x.last ? 'last ' + day(x.last) : 'nothing yet')), x.status === 'dead' ? tag('Dead', 'r') : x.status === 'retired' ? tag('Retired') : '')

/* ---------- one person ---------- */
function paintMain() {
  if (!room) return
  const m = room.main, p = one && one.person
  if (id === 'discord') return paintLinks(m)
  if (id === 'donations') { m._on = ''; return money.paint(m) }
  if (!one) { m._on = ''; return put(m, oneErr ? '<p class=sd-wait>' + esc(oneErr) + '</p>' : id || !all ? '<p class=sd-wait>Loading…</p>' : '<div class=sd-empty><h2>Nobody yet</h2><p>Once a character is approved, everything they do is listed here.</p></div>') }
  if (m._on !== id) { m._on = id; m._was = null; m.innerHTML = '<div class=pl-head></div><div class=pl-split><div class=pl-time></div><aside class=pl-side aria-label="So far"></aside></div>' }
  put($('.pl-head'), '<div class=sd-kicker><span>Played by ' + esc(owner(p) + (p.discord ? ' · Discord @' + p.discord : '')) + '</span>' + (p.status === 'dead' ? tag('Dead', 'r') : p.status === 'retired' ? tag('Retired') : '') + '</div><div class=pl-title><h2>' + esc(p.name || 'Unnamed') + '</h2><a href="#sheets/' + esc(p.id) + '">Read their sheet &rarr;</a></div>')
  // (What somebody is typing stays, and so does the place they're typing at.)
  const t = document.activeElement, at = t && t.matches('.pl-why') ? t.selectionStart : null
  put($('.pl-side'), side()); put($('.pl-time'), (oneErr ? '<div class=ferr>' + esc(oneErr) + '</div>' : '') + timeline())
  const i = $('.pl-why'); if (i && i.value !== ask.why) i.value = ask.why
  if (i && at !== null && document.activeElement !== i) { i.focus({ preventScroll: true }); i.setSelectionRange(at, at) }
}
// Whose Discord is whose: said No first, since those may need a look, then the ones that wait, then everybody linked.
function paintLinks(m) {
  m._on = ''
  const f = s => links.filter(x => x.state === s), name = x => x.name === x.tag ? '@' + x.tag : x.name + ' (@' + x.tag + ')'
  const said = { yes: 'Linked', asked: 'Asked', no: 'Said no' }
  const li = x => '<li><p><b>' + esc(name(x)) + '</b><small>' + esc([x.steam ? 'Steam ' + x.steam : '', x.sid, x.plays ? 'plays ' + x.plays : ''].filter(Boolean).join(' · ')) + '</small>' + (x.call ? '<small>' + esc('Call them ' + x.call + (x.found ? '. Found us: ' + x.found : '')) + '</small>' : '') + '</p><span>' + esc(said[x.state] + ' ' + day(x.at).replace(/^[TY]/, c => c.toLowerCase()) + (x.noes > 1 ? ', ' + x.noes + ' times No' : '')) + '</span>' +
    (x.state === 'no' ? '' : sure === x.id ? '<span class=pl-sure>' + link(x.state === 'yes' ? 'Yes, unlink' : 'Yes, drop it', 'unlink', x.id) + link('Never mind', 'keep', x.id) + '</span>' : link(x.state === 'yes' ? 'Unlink' : 'Drop it', 'sure', x.id)) + '</li>'
  const young = x => '<li><p><b>' + esc(name(x)) + '</b></p><span>' + esc('Answered ' + day(x.at).replace(/^[TY]/, c => c.toLowerCase())) + '</span>' + link('Let them answer again', 'again', x.discord) + '</li>'
  const rule = !door ? '' : '<p class=pl-door><b>' + (door.on ? 'The 3-day rule is on.' : 'The 3-day rule is off.') + '</b> ' + (door.on ? 'Smudge reminds newcomers after a day and takes them out after three if they haven’t connected their Steam.' : 'Nobody is taken out for not connecting their Steam.') + (door.key ? '' : ' Smudge’s key isn’t on the website yet, so nobody gets the role by themselves either.') +
    (door.owner && (door.on || door.key) ? ' ' + link(door.on ? 'Turn it off' : 'Turn it on', 'door', door.on ? 'off' : 'on') : '') + '</p><p class=pl-door><b>' + (door.play ? 'People have to link their Discord to play.' : 'People can play without linking their Discord.') + '</b> ' + (door.play ? 'The game shows whoever isn’t linked a code to type to Smudge.' : 'Turn it back on once Discord and Smudge are working again.') + (door.owner ? ' ' + link(door.play ? 'Turn it off' : 'Turn it on', 'play', door.play ? 'off' : 'on') : '') + '</p>'
  const part = (title, about, l) => l.length ? '<section><h3>' + title + ' <b>' + l.length + '</b></h3><p>' + about + '</p><ul>' + l.map(x => x.state ? li(x) : young(x)).join('') + '</ul></section>' : ''
  put(m, '<div class=sd-kicker><span>Only staff can see this</span></div><div class=pl-title><h2>Discord links</h2></div>' + (linkErr ? '<div class=ferr>' + esc(linkErr) + '</div>' : '') +
    (!links ? linkErr ? '' : '<p class=sd-wait>Loading…</p>' : '<div class=pl-links>' + rule + (links.length || minors.length ? part('Under 18', 'They gave an age under 18, so Smudge didn’t let them in.', minors) + part('Said no', 'They were asked, and said this Discord isn’t theirs. It can be a slip, and they can try again.', f('no')) +
      part('Waiting', 'They gave this Steam ID on Discord. They still have to confirm it, in the game or on the website.', f('asked')) + part('Linked', 'They confirmed it in the game or on the website, or typed the code from the game.', f('yes')) : '<p class=pl-none>Nobody yet. People press “Connect your Steam” on Discord and answer Smudge’s questions. Later they confirm it, in the game or on the website.</p>') + '</div>'))
}
function side() {
  const c = one.counts, item = (key, label, n) => '<button type=button data-pl=show data-id="' + key + '" aria-pressed=' + (show === key) + '><span>' + esc(label) + '</span><b>' + n + '</b></button>'
  return '<h3>So far</h3>' + (c.all ? '<div class=pl-counts>' + item('', 'Everything', '') + c.kinds.map(k => item(k.kind, k.label, k.n)).join('') + (c.struck ? item('struck', 'Crossed out', c.struck) : '') + '</div><p class=sd-hint>What’s crossed out or called off isn’t counted. A player’s character counts as killed once staff confirm the death.</p>' : '<p class=sd-hint>Nothing yet.</p>') +
    (one.skills.length ? '<h3>Skill rolls outside fights</h3><dl>' + one.skills.map(s => '<dt>' + esc(s.name || 'Unnamed') + '</dt><dd>' + s.n + '</dd>').join('') + '</dl>' : '')
}
// One block for each fight, and one for each day outside fights.
function timeline() {
  if (!one.deeds.length) return '<p class=pl-none>' + (one.counts.all ? 'Nothing here.' : 'Nothing yet. What they do in a fight lands here when it’s over. So does healing somebody, reading a mind, a fall that hurt or passing out in the water.') + '</p>'
  const blocks = []
  one.deeds.forEach(d => { const key = d.fight || day(d.at), last = blocks[blocks.length - 1]; if (last && last.key === key) last.deeds.push(d); else blocks.push({ key, fight: d.fight, at: d.at, deeds: [d] }) })
  return blocks.map(b => b.fight ? fightBlock(b, one.fights[b.fight] || {}) : block(day(b.at), '', 'Outside a fight', '', 'Only a scene in the street says where it was and who was around.', b.deeds.map(d => deed(d, clock(d.at))))).join('') +
    (one.next ? '<button type=button class="btn pl-more" data-pl=more>Show older</button>' : '')
}
const block = (when, time, title, tags, about, rows) => '<section class=pl-block><div class=pl-when><b>' + when + '</b>' + time + '</div><div class=pl-what><h3>' + title + tags + '</h3><p>' + about + '</p><ul>' + rows.join('') + '</ul></div></section>'
function fightBlock(b, f) {
  const duel = f.source === 'pvp', off = { aborted: 'Called off', staff_ended: 'Ended by staff' }[f.result], at = f.at || b.at, others = (f.others || []).map(o => '<a href="#people/' + esc(o.id) + '">' + esc(o.name || 'Unnamed') + '</a>')
  const about = [[f.place, f.district].filter(Boolean).map(esc).join(', '), others.length ? (duel ? 'Also in it: ' : 'With ') + list(others) : duel ? '' : 'On their own', duel ? 'The game doesn’t say who else was around' : f.crowd ? f.crowd + (f.crowd === 1 ? ' bystander' : ' bystanders') + (f.hurt ? ', ' + f.hurt + ' hurt' : '') : 'No bystanders', off ? 'Nothing in it counts' : ''].filter(Boolean).map(x => x + '.').join(' ')
  return block(day(at), clock(at), esc(f.name || (duel ? 'Fight between players' : 'A fight')), (duel && f.name ? tag('Between players', 'b') : '') + (off ? tag(off, 'y') : ''), about, b.deeds.map(d => deed(d, '')))
}
function deed(d, time) {
  const n = d.seen, saw = n === null || ENDINGS.includes(d.kind) ? '' : !n ? 'No bystanders around' : d.hidden ? 'Hidden from ' + (n === 1 ? 'the one bystander' : 'all ' + n + ' bystanders') : n === 1 ? '1 bystander around' : n + ' bystanders around'
  const s = d.struck, open_ = ask && ask.id === d.id, more = d.fight && one.deeds.filter(x => x.fight === d.fight && !x.struck).length > 1
  return '<li' + (s ? ' class=out' : '') + '>' + (time ? '<time>' + time + '</time>' : '') + '<p>' + (s ? '<s>' + esc(d.text) + '</s>' : esc(d.text)) + '</p><span>' + saw + '</span>' + (s ? link('Put it back', 'back', d.id) : open_ ? '' : link('Cross out', 'ask', d.id)) +
    (s ? '<small>Crossed out by ' + esc(staffName({ steamid: s.by, name: s.name })) + (s.own ? ', who plays them' : '') + ', ' + day(s.at) + ' ' + clock(s.at) + ': ' + esc(s.why) + '</small>' : '') +
    (open_ ? '<form class=pl-ask><label>Why doesn’t this count?<input class=pl-why maxlength=300 autocomplete=off placeholder="A bug, or a scene both sides agreed on"></label>' + (more ? '<label class=check><input type=checkbox class=pl-whole' + (ask.all ? ' checked' : '') + '>Everything they did in this fight</label>' : '') +
      (ask.err ? '<div class=ferr>' + esc(ask.err) + '</div>' : '') + '<div class=pl-acts><button class="btn sm go">Cross out</button><button type=button class="btn sm quiet" data-pl=never>Never mind</button></div></form>' : '') + '</li>'
}

/* ---------- pressing things ---------- */
const PRESS = {
  sure: x => { sure = Number(x); paintMain(); $('[data-pl=keep]')?.focus({ preventScroll: true }) },
  keep: x => { sure = 0; paintMain(); $('[data-pl=sure][data-id="' + x + '"]')?.focus({ preventScroll: true }) },
  unlink: x => askLinks({ do: 'unlink', id: Number(x) }),
  again: x => askLinks({ do: 'again', discord: x }),
  door: x => askLinks({ do: 'door', on: x === 'on' }),
  play: x => askLinks({ do: 'play', on: x === 'on' }),
  show: x => { show = x; ask = null; return loadOne() },
  more: () => loadOne(true),
  ask: x => { ask = { id: Number(x), why: '', all: false, err: '' }; paintMain(); $('.pl-why')?.focus({ preventScroll: true }) },
  never: () => { const x = ask.id; ask = null; paintMain(); $('[data-pl=ask][data-id="' + x + '"]')?.focus({ preventScroll: true }) },
  back: x => change({ do: 'back', id: Number(x) })
}
// A button that's waiting for the site can't be pressed twice.
document.addEventListener('click', e => {
  const b = room && e.target.closest('[data-pl]'); if (!b || b.getAttribute('aria-busy')) return
  const r = PRESS[b.dataset.pl](b.dataset.id); if (r && r.finally) { b.setAttribute('aria-busy', 'true'); r.finally(() => b.removeAttribute('aria-busy')) }
})
document.addEventListener('input', e => {
  if (!room) return
  if (e.target.matches('.pl-find')) { find = e.target.value; paintList() }
  if (ask && e.target.matches('.pl-why')) ask.why = e.target.value
  if (ask && e.target.matches('.pl-whole')) ask.all = e.target.checked
})
document.addEventListener('submit', e => {
  if (!room || !ask || !e.target.matches('.pl-ask')) return
  e.preventDefault(); if (!ask.why.trim()) { ask.err = 'Say why first.'; paintMain(); return $('.pl-why').focus() }
  change({ do: 'strike', id: ask.id, why: ask.why.trim(), all: ask.all })
})
document.addEventListener('keydown', e => { if (room && ask && e.key === 'Escape') PRESS.never() })

/* ---------- coming and going ---------- */
function enter(queue, main, x) {
  if (!room) {
    room = { queue, main }; main._on = main._was = null
    queue.innerHTML = '<div class=sd-qhead><small>■ People</small><h1>What they did</h1></div><div class=pl-search><input class=pl-find type=search aria-label="Find a character or player" placeholder="Find a character or player"></div><p class=pl-older role=status></p><div class=pl-all></div>'
    queue.scrollTop = main.scrollTop = 0; $('.pl-find').value = find; if (x) { id = ''; open(x) } else if (id) { address('people/' + id); loadOne() }
    paintList(); paintMain(); loadAll()
  } else if (x && x !== id) open(x)
}
const leave = () => { if (room) { room = null; ask = null } }
const tick = () => { if (room) loadAll() }
return { enter, leave, tick }
}
})()
