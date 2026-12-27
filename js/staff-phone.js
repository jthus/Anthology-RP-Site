/* Anthology RP: the staff desk's Phone tab. Everything players write on the phone in the game, who really wrote it, and a way to take it down.
   staff.js lends it the room (#desk) while the tab is open and calls tick() every ten seconds.
   The address says what's open: #phone, #phone/texts/CHAT, #phone/reports/post-12, #phone/removed, #phone/words. */
(() => {
'use strict'
window.STAFF_PHONE = ({ api, gate, address, waiting }) => {
const esc = x => String(x ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const NAV = [['feed', 'Murmur'], ['texts', 'Texts'], ['reports', 'Reports'], ['removed', 'Removed']]
const SHOWS = [['all', 'Everything'], ['people', 'Players'], ['anon', 'No name'], ['hot', 'Reported'], ['server', 'City characters']]
const WHY = ['Real-life info', 'Threat', 'Hate', 'Sexual', 'Spam']
const KEPT = 4                               // replies shown under a post before "Show all"

let room = null                              // the room, while the tab is open
let view = 'feed', show = 'all', by = null, q = ''      // the page, and what narrows it: by is {key, name}
let feed = null, side = null, chats = null, chat = null, reps = null, rep = null, gone = null, words = null
let who = '', person = null, sure = '', toast = null, toastT
let marks = {}, waits = 0, fresh = false, err = '', turn = {}, typeT
let chatId = ''                              // the chat that's open, or on its way
const seen = {}, asked = {}, whole = {}      // covered things staff chose to read, things just removed (which ask why), posts unfolded all the way

/* ---------- small things ---------- */
const DAY = { weekday: 'long' }, DATE = { month: 'short', day: 'numeric' }, CLOCK = { hour: 'numeric', minute: '2-digit' }
const daysAgo = at => Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5)
function when(at) {
  const m = Math.floor((Date.now() - at) / 6e4), d = daysAgo(at)
  return m < 1 ? 'Now' : m < 60 ? m + ' min' : m < 360 || d <= 0 ? Math.floor(m / 60) + ' h' : d === 1 ? 'Yesterday' : new Date(at).toLocaleDateString('en-US', d < 7 ? DAY : DATE)
}
const past = at => { const w = when(at); return w === 'Now' ? 'just now' : / (min|h)$/.test(w) ? w + ' ago' : w }
const clock = at => new Date(at).toLocaleTimeString('en-US', CLOCK)
const moment = at => { const d = daysAgo(at); return (d <= 0 ? 'Today' : d === 1 ? 'Yesterday' : new Date(at).toLocaleDateString('en-US', d < 7 ? DAY : DATE)) + ' ' + clock(at) }
const things = n => n === 1 ? '1 thing' : n.toLocaleString('en-US') + ' things'
const NOBODY = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden=true><circle cx="12" cy="9" r="4.4"/><path d="M3.6 21c.7-4.6 4-7 8.4-7s7.700 2.400 8.400 7z"/></svg>'
const TICK = '<svg class=sp-ok viewBox="0 0 24 24" aria-label="Verified" role=img><circle cx="12" cy="12" r="11" fill="#4aa3ff"/><path d="M7 12.400l3.400 3.400L17.200 9" fill="none" stroke="#0d0d0f" stroke-width="2.800" stroke-linecap="round" stroke-linejoin="round"/></svg>'
const NEXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.400" stroke-linecap="round" stroke-linejoin="round" aria-hidden=true><path d="M9 5l7 7-7 7"/></svg>'
const face = (x, size, anon) => '<span class="sp-face' + (x.who === 'city:wire' || x.who === 'city:marv' ? ' box' : '') + '" aria-hidden=true style="--s:' + size + 'px;background:' + (anon ? '#34343b' : esc(x.tint)) + '">' + (anon ? NOBODY : esc(x.ini)) + '</span>'
const refOf = x => (x.kind === 'text' ? 'text' : 'post') + ':' + x.id
const steam = x => x.steam || (x.sid ? 'Steam ID ' + x.sid : '')
const $ = s => room && room.querySelector(s)
// Writes a part of the page only when it changed, and keeps the button somebody was on.
const put = (el, html) => {
  if (!el || el._was === html) return
  const f = el.contains(document.activeElement) && document.activeElement.dataset, at = f && f.p && '[data-p="' + f.p + '"]' + ['v', 'key', 'id', 'ref'].map(k => f[k] === undefined ? '' : '[data-' + k + '="' + CSS.escape(f[k]) + '"]').join('')
  el.innerHTML = html; el._was = html
  if (at) el.querySelector(at)?.focus({ preventScroll: true })
}

/* ---------- asking the site ---------- */
const get = (v, x = {}) => api('GET', '/api/staff/phone?' + new URLSearchParams(Object.entries({ view: v, ...x }).filter(e => e[1]))).then(r => {
  if (!gate(r)) throw { quiet: true }
  if (!r.ok) throw { text: r.data.error || 'That didn’t load. Trying again shortly.', status: r.status }
  return r.data
})
const oops = e => { if (e && e.quiet) return; err = e && e.text || 'The site didn’t answer. Trying again shortly.'; paintMain() }
// Only the newest question of its kind counts: a slow answer to an older one is dropped.
const only = (k, p) => {
  const n = turn[k] = (turn[k] || 0) + 1, late = () => n !== turn[k]
  return p.then(d => { if (late()) throw { quiet: true }; err = ''; return d }, e => { throw late() ? { quiet: true } : e })
}
function count(mark) { waits = mark.reports; waiting(waits) }
function took(d, v) { marks[v] = d.mark; count(d.mark); return d }

// `light`: only posts are new, so the list of players is left out.
function loadFeed(more, light) {
  return only('feed', get('feed', { show: show === 'all' ? '' : show, by: by && by.key, q, from: more ? feed.next : '', people: light && side && side.people ? '0' : '' })).then(d => {
    if (d.side && !d.side.people) d.side.people = side.people
    took(d, 'feed')
    if (more) { const have = new Set(feed.threads.map(t => t.id)), got = d.threads.filter(t => !have.has(t.id)); feed.threads.push(...got); feed.next = d.next; feed.more = true; if (!got.length && d.next) return loadFeed(true) }
    else { feed = d; side = d.side || side; fresh = false }
    if (!who) { const all = feed.threads.flatMap(t => t.rows), x = all.find(r => r.hot) || all.find(r => r.sid) || all[0]; if (x) choose(x.sid || x.who) }
    if (view === 'feed') { paintSide(); paintMain() }
  }).catch(oops)
}
function loadChats(more) {
  return only('chats', get('texts', { by: by && by.key, q, from: more ? chats.next : '' })).then(d => {
    took(d, 'texts'); if (more) { const have = new Set(chats.chats.map(c => c.id)); chats.chats.push(...d.chats.filter(c => !have.has(c.id))); chats.next = d.next; chats.more = true }
    else { if (chats && chats.more) { const have = new Set(d.chats.map(c => c.id)); d.chats.push(...chats.chats.filter(c => !have.has(c.id))); d.next = chats.next; d.more = true } chats = d }
    if (view !== 'texts') return
    paintSide(); const first = chats.chats[0]
    if (!chatId && first) return openChat(first.id, { near: first.near }); paintMain()
  }).catch(oops)
}
// A chat, newest page first. `older` puts the page before it on top, `near` opens it around one text, and `again` only brings it up to date:
// both keep the reader where they were.
function openChat(id, { older, near, again } = {}) {
  chatId = id
  return only('chat', get('chat', { id, from: older ? chat.next : '', near })).then(d => {
    marks.chat = d.mark; if (view !== 'texts') return
    const box = $('.sp-room'), from = box ? box.scrollHeight - box.scrollTop : 0, low = !box || from - box.clientHeight < 80, same = chat && chat.chat.id === id
    if (older) { chat.lines = d.lines.concat(chat.lines); chat.next = d.next } else {
      const i = same && again && d.lines.length ? chat.lines.findIndex(l => l.id === d.lines[0].id) : -1
      if (i > 0) { d.lines = chat.lines.slice(0, i).concat(d.lines); d.next = chat.next }
      chat = { ...d, near }
      if (!same) { const x = d.lines.find(l => l.id === near) || d.lines.find(l => l.hot) || d.chat.who.find(p => p.sid); if (x) choose(x.sid || x.who) }
    }
    address('phone/texts/' + id); paintSide(); paintMain(); const now = $('.sp-room'); if (!now) return
    if (older) now.scrollTop = now.scrollHeight - from
    else if (near && !again) $('.sp-row.mark')?.scrollIntoView({ block: 'center' })
    else if (!near && (!again || low)) now.scrollTop = now.scrollHeight
  }).catch(e => {
    if (!e || e.status !== 404 || view !== 'texts') return oops(e)
    chat = null; chatId = ''; address('phone/texts'); const to = chats && chats.chats.find(c => c.id !== id); if (to) return openChat(to.id, { near: to.near }); paintMain()
  })
}
const rechat = () => chat && view === 'texts' && openChat(chat.chat.id, { near: chat.near, again: true })
function loadReports(go) {
  return only('reports', get('reports')).then(d => {
    took(d, 'reports'); reps = d; paintSide(); if (view !== 'reports') return
    const at = go || (rep && rep.id), r = reps.reports.find(x => x.id === at) || reps.reports[0]
    if (!r) { rep = null; return paintMain() }
    if (!rep || rep.id !== r.id || rep.state !== r.state) return openReport(r)
    rep = { ...r, rows: rep.rows }; paintMain()
  }).catch(oops)
}
function openReport(r) {
  rep = { ...r, rows: rep && rep.id === r.id ? rep.rows : null }; address('phone/reports/' + r.id); if (r.sid || r.who) choose(r.sid || r.who); paintSide(); paintMain()
  return only('report', r.kind === 'text' ? get('chat', { id: r.chat, near: r.item }).then(d => d.lines) : get('thread', { id: r.root }).then(d => around(d.thread.rows, r.item)))
    .then(rows => { if (rep && rep.id === r.id) { rep.rows = rows; if (view === 'reports') { paintMain(); $('.sp-row.mark')?.scrollIntoView({ block: 'nearest' }) } } }).catch(oops)
}
// A long thread is cut to the post, and what was said around the thing that was reported.
const around = (rows, id) => { const i = rows.findIndex(x => x.id === id); return rows.length < 26 ? rows : [rows[0], ...rows.slice(Math.max(1, i - 12), i + 10)] }
function loadRemoved(more) {
  return only('removed', get('removed', { q, from: more ? gone.next : '' })).then(d => { took(d, 'removed'); if (more) { gone.rows.push(...d.rows); gone.next = d.next } else { gone = d; fresh = false } if (view === 'removed') paintMain() }).catch(oops)
}
const loadWords = () => only('words', get('words')).then(d => { words = d.words; if (view === 'words') paintMain() }).catch(oops)
function choose(key) { if (who !== key) { who = key; person = null; sure = '' } return loadPerson() }
const loadPerson = () => only('person', get('person', { key: who })).then(d => { person = d.person; paintWho() }).catch(e => { if (e && e.quiet) return; person = { key: who, missing: e && e.text || 'That didn’t load.' }; paintWho() })
const LOAD = { feed: loadFeed, texts: loadChats, reports: loadReports, removed: loadRemoved, words: () => Promise.all([loadWords(), loadReports()]) }

/* ---------- the frame ---------- */
// Another page: whatever narrowed the last one stays behind, along with its lists.
function turnTo(to, one) {
  if (q || by) feed = chats = gone = null
  view = to; q = ''; by = one || null; fresh = false; err = ''; sure = ''; for (const k in asked) delete asked[k]
}
function open(sel) {
  const [v, id] = String(sel || '').split(/\/(.*)/s), to = LOAD[v] ? v : 'feed'
  if (to !== view) turnTo(to)
  if (to === 'texts') { if (id && id !== chatId) { chat = null; chatId = id } frame(); loadChats(); return chatId ? openChat(chatId) : null }
  frame(); return LOAD[to](to === 'reports' ? id : false)
}
function enter(el, sel) { if (room === el) return; room = el; el.className = 'sp'; el.innerHTML = '<aside class=sp-side></aside><main class=sp-main></main><aside class=sp-who aria-live=polite></aside><div class=sp-toast role=status hidden></div>'; open(sel) }
function leave() { if (room) { clearTimeout(typeT); room.className = ''; room.innerHTML = ''; room = null; toast = null } }
function frame() {
  if (!room) return
  room.classList.toggle('two', view === 'removed' || view === 'words')
  $('.sp-side').innerHTML = '<nav class=sp-nav aria-label=Phone></nav>' + (view === 'reports' || view === 'words' ? '' : '<div class=sp-find><input type=search aria-label=Search placeholder="Words, hero or Steam name" maxlength=60 value="' + esc(q) + '"></div><div class=sp-only></div>') + '<div class="sp-scr sp-list"></div>'
  $('.sp-main').innerHTML = ''; paintSide(); paintMain(); paintWho(); paintToast()
}
function paintSide() {
  if (!room) return
  put($('.sp-nav'), NAV.map(([k, t]) => { const on = view === k || (k === 'reports' && view === 'words'); return '<button type=button data-p=view data-v=' + k + (on ? ' aria-current=page' : '') + '>' + t + (k === 'reports' && waits ? '<span>' + waits + '</span>' : '') + '</button>' }).join(''))
  put($('.sp-only'), by ? '<button type=button data-p=only aria-label="Show everyone again">Only ' + esc(by.name) + '<svg viewBox="0 0 24 24" fill=none stroke=currentColor stroke-width=2.6 stroke-linecap=round aria-hidden=true><path d="M6 6l12 12M18 6L6 18"/></svg></button>' : '')
  const L = $('.sp-list'), wait = '<p class=sp-dim>' + (err ? '' : 'Loading…') + '</p>'
  if (view === 'feed') put(L, !side ? wait : '<p class=sp-lab>Show</p>' + SHOWS.map(([k, t]) => '<button type=button class=sp-show data-p=show data-v=' + k + ' aria-pressed=' + (show === k) + '>' + t + '<span>' + side.shows[k].toLocaleString('en-US') + '</span></button>').join('') +
    '<p class=sp-lab>Players</p>' + (side.people.map(p => '<button type=button class=sp-man data-p=who data-key="' + esc(p.sid) + '" aria-pressed=' + (who === p.sid) + '>' + face(p, 34) + '<b>' + esc(p.name) + '</b>' + (p.hot ? '<span class=hot>Reported</span>' : p.off ? '<span>Off the server</span>' : p.hush ? '<span>Can’t post</span>' : p.ended ? '<span>' + p.ended + '</span>' : '') + '</button>').join('') || '<p class=sp-dim>Nobody has a phone yet. A hero gets one the first time their player opens it in the game.</p>'))
  if (view === 'texts') put(L, !chats ? wait : (chats.chats.map(c => '<button type=button class=sp-chat data-p=chat data-id="' + esc(c.id) + '"' + (chatId === c.id ? ' aria-current=true' : '') + '><span class=sp-two>' + c.who.slice(0, 2).map((p, i) => face(p, i ? 30 : 32)).join('') + '</span><span class=grow><span class=top><b>' + esc(c.name) + '</b><time>' + when(c.at) + '</time></span><span class=last>' + esc(c.last) + '</span>' + (c.hot ? '<span class=hot>Reported</span>' : '') + '</span></button>').join('') || '<p class=sp-dim>' + (q || by ? 'Nothing here matches that.' : 'No texts yet.') + '</p>') +
    (chats.next ? '<button type=button class=sp-more data-p=more>Show more chats</button>' : ''))
  if (view === 'reports' || view === 'words') put(L, !reps ? wait : (reps.reports.map(r => '<button type=button class=sp-rep data-p=report data-id="' + r.id + '"' + (view === 'reports' && rep && rep.id === r.id ? ' aria-current=true' : '') + '><span class=top><b>' + esc(r.by) + '</b><span class="' + (r.state ? '' : 'hot') + '">' + (r.state || 'New') + '</span></span><span class=last>' + esc(r.why) + ', ' + past(r.at) + '</span></button>').join('') || '<p class=sp-dim>Nothing has been reported.</p>') +
    '<button type=button class=sp-words-go data-p=view data-v=words' + (view === 'words' ? ' aria-current=page' : '') + '><span><b>Your word list</b><span>' + (reps.words ? reps.words + (reps.words === 1 ? ' word is' : ' words are') + ' caught before anyone reads them' : 'Empty, so nothing is held back') + '</span></span>' + NEXT + '</button>')
}

/* ---------- posts and texts ---------- */
const cover = x => x.held && !x.gone && !seen[refOf(x)]
const covered = x => '<span class=sp-cover><span>Covered by your word list</span><button type=button data-p=read data-ref="' + refOf(x) + '">Read it</button></span>'
function rail(x) {
  const ref = refOf(x), key = x.sid || x.who
  return '<div class=sp-rail><button type=button class=sp-writer data-p=who data-key="' + esc(key) + '"><b>' + (x.city ? 'The server' : esc(x.name)) + '</b><span' + (x.city ? ' class=plain>Nobody plays them' : '>' + esc(steam(x))) + '</span></button>' +
    (x.deleted && !x.gone ? '' : '<button type=button class="sp-kill' + (x.gone ? ' back' : '') + '" data-p=' + (x.gone ? 'back' : 'kill') + ' data-ref="' + ref + '">' + (x.gone ? 'Put back' : 'Remove') + '</button>') + '</div>'
}
const HELD = 'Nobody else has seen this. It’s waiting under Reports.'
const readIt = x => seen[refOf(x)] ? '' : ' <button type=button data-p=read data-ref="' + refOf(x) + '">Read it</button>'
const whys = x => x.gone && asked[refOf(x)] ? '<div class=sp-why><b>Why?</b>' + WHY.map(w => '<button type=button data-p=why data-ref="' + refOf(x) + '" data-v="' + w + '" aria-pressed=' + (x.gone.why === w) + '>' + w + '</button>').join('') + '</div>' : ''
function postRow(x, mark) {
  const all = (x.head ? '<b class=sp-headline>' + esc(x.head) + '</b>' : '') + '<span class=sp-words>' + esc(x.text) + '</span>'
  const what = x.gone ? '<span class=sp-gone>Staff removed this ' + x.kind + '.' + readIt(x) + '</span>' + (seen[refOf(x)] ? all : '') : cover(x) ? covered(x) : all + (x.deleted ? '<span class=sp-gone>They deleted this ' + x.kind + ' themselves.</span>' : x.held ? '<span class=sp-gone>' + HELD + '</span>' : '')
  return '<div class="sp-row' + (x.hot ? ' hot' : '') + (mark ? ' mark' : '') + '"><div class="sp-app' + (x.kind === 'reply' ? ' re' : '') + '">' + face({ ...x, ...x.shown }, 42, x.anon) + '<div class=grow><div class=sp-by><b>' + (x.anon ? 'No name' : esc(x.shown ? x.handle : x.name)) + '</b>' + (x.ok ? TICK : '') + '<span>' + esc([x.anon || x.shown ? '' : x.handle && '@' + x.handle, when(x.at), x.place].filter(Boolean).join(' · ')) + '</span></div>' + what + '</div></div>' + rail(x) + '</div>' + whys(x)
}
function textRow(x, mine, mark) {
  const what = x.gone ? '<div class=sp-say><p class="sp-bub gone">Staff removed this text.' + readIt(x) + '</p>' + (seen[refOf(x)] ? '<p class=sp-bub>' + esc(x.text) + '</p>' : '') + '</div>' : cover(x) ? '<div class="sp-bub dark">' + covered(x) + '</div>' : '<div class=sp-say><p class=sp-bub>' + esc(x.text) + '</p>' + (x.lost ? '<span>This never reached them.</span>' : x.held ? '<span>' + HELD + '</span>' : '') + '</div>'
  return '<div class="sp-row' + (x.hot ? ' hot' : '') + (mark ? ' mark' : '') + '"><div class="sp-text' + (mine ? ' mine' : '') + '">' + face(x, 34) + what + '</div>' + rail(x) + '</div>' + whys(x)
}
// Texts with the time between them, whenever the talk paused for an hour. Between two people, one of them is on the right.
function talk(lines, id, markId) {
  const right = id.startsWith('d:') ? id.split(':')[2] : ''; let last = 0
  return lines.map(x => { const t = x.at - last > 36e5 ? '<p class=sp-time>' + moment(x.at) + '</p>' : ''; last = x.at; return t + textRow(x, x.who === right, x.id === markId) }).join('')
}
// What a filter is looking for, so a long thread can stay folded around it.
const fits = x => (show === 'all' || (show === 'people' && x.sid) || (show === 'anon' && x.anon) || (show === 'hot' && x.hot) || (show === 'server' && !x.sid)) && (!by || by.key === (x.sid || x.who)) &&
  (!q || [x.text, x.head, x.name, x.handle, x.steam, x.sid].join(' ').toLowerCase().replaceAll('’', '\'').includes(q.toLowerCase().replace(/^@/, '').replaceAll('’', '\'')))
function threadHtml(t) {
  const narrow = show !== 'all' || by || q, [top, ...re] = t.rows, shown = whole[t.id] ? re : re.filter((x, i) => narrow ? fits(x) || asked[refOf(x)] : i >= re.length - KEPT || x.hot || cover(x) || asked[refOf(x)]), left = re.length + t.earlier - shown.length
  return postRow(top) + (left > 0 ? '<button type=button class=sp-all data-p=whole data-id=' + t.id + '>' + (left === 1 ? 'Show 1 more reply' : 'Show ' + left + ' more replies') + '</button>' : '') + shown.map(x => postRow(x)).join('')
}
// The feed runs in as many columns as fit. Each post goes under the shortest one, so a long thread leaves no hole beside it.
let cols = 0
const fit = () => { const m = $('.sp-main'); return m ? Math.max(1, Math.floor((m.clientWidth - 48 + 22) / 722)) : 1 }
function columns() {
  cols = fit(); const w = ($('.sp-main').clientWidth - 48 - 22 * (cols - 1)) / cols, chars = Math.max(20, (w - 396) / 7.4), out = Array.from({ length: cols }, () => ({ h: 0, html: '' }))
  feed.threads.forEach(t => {
    const html = threadHtml(t), rows = html.split('class="sp-row').length - 1, c = out.reduce((a, b) => b.h < a.h - 1 ? b : a)
    c.html += '<article data-t=' + t.id + '>' + html + '</article>'; c.h += 14 + rows * 52 + t.rows.slice(0, rows).reduce((n, x) => n + 23 * Math.ceil(((x.gone ? '' : x.text) + (x.head || '')).length / chars), 0)
  })
  return out.map(c => '<div class=sp-col>' + c.html + '</div>').join('')
}

/* ---------- the middle ---------- */
// A search looks through the newest so many, and says so once there are more than that.
const none = (d, what) => d.reach ? 'Nothing in the newest ' + d.reach.toLocaleString('en-US') + ' ' + what + ' matches that.' : 'Nothing here matches that.'
function paintMain() {
  const m = $('.sp-main'); if (!m) return
  const bad = err ? '<p class=sp-err>' + esc(err) + '</p>' : '', part = (cls, html) => { let e = m.querySelector('.' + cls); if (!e) { m.innerHTML = '<div class=sp-top></div><div class="sp-scr ' + cls + '"></div>'; e = m.querySelector('.' + cls) } put(e, html); return e }, top = html => put(m.querySelector('.sp-top'), html)
  const heads = n => '<div class=sp-heads aria-hidden=true style="grid-template-columns:repeat(' + n + ',minmax(0,1fr))">' + '<div><span>What players see</span><span>Who wrote it</span></div>'.repeat(n) + '</div>'
  if (view === 'feed') {
    if (!feed) { part('sp-room', bad || '<p class=sp-dim>Loading…</p>'); return top('') }
    const body = feed.threads.length ? '<div class=sp-cols>' + columns() + '</div>' + (feed.next ? '<button type=button class=sp-more data-p=more>Show older posts</button>' : '') : '<p class=sp-none>' + (show !== 'all' || by || q ? none(feed, 'posts') : 'Nobody has posted anything yet.') + '</p>'
    part('sp-room', bad + body); top((feed.threads.length ? heads(cols) : '') + (fresh ? '<button type=button class=sp-fresh data-p=fresh>Show what’s new</button>' : ''))
  } else if (view === 'texts') {
    const c = chat && chat.chat
    part('sp-room', bad + (c ? '<div class=sp-one>' + (chat.next ? '<button type=button class=sp-more data-p=older>Show earlier texts</button>' : '') + (talk(chat.lines, c.id, chat.near) || '<p class=sp-none>Nobody has written anything in this chat yet.</p>') + (chat.later ? '<button type=button class=sp-more data-p=newest>Go to the newest texts</button>' : '') + '</div>' : '<p class=sp-none>' + (!chats || chatId ? 'Loading…' : chats.chats.length ? 'Pick a chat.' : q || by ? none(chats, 'texts') : 'Nobody has texted anyone yet.') + '</p>'))
    top(c ? '<div class=sp-h><h1>' + esc(c.name) + '</h1>' + (c.group ? '<span>' + esc(c.who.map(p => p.name + (p.left ? ' (left)' : '')).join(', ')) + '</span>' + (c.who.slice(0, 3).map(p => p.name).join(', ') + (c.who.length > 3 ? ' and more' : '') === c.name ? '' : '<button type=button data-p=title>Remove this name</button>') : '') + '</div>' + '<div class=sp-one>' + heads(1) + '</div>' : '')
  } else if (view === 'reports') {
    const r = rep
    part('sp-room', bad + (!reps ? '<p class=sp-dim>Loading…</p>' : !r ? '<p class=sp-none>Nothing has been reported. When a player reports a post or a text, it shows up here with everything around it.</p>' : '<div class="sp-one sp-case"><h1>' + esc(r.by) + (r.list ? ' caught this ' + r.what + '.' + (r.state || !r.held ? '' : ' Nobody has seen it.') : ' reported this ' + r.what) + '</h1><p class=sp-sub>' + esc(r.why) + ', ' + past(r.at) + '</p>' +
      (r.rows ? r.kind === 'text' ? talk(r.rows, r.chat, r.item) : r.rows.map(x => postRow(x, x.id === r.item)).join('') : '<p class=sp-dim>Loading…</p>') +
      (r.state ? '<div class=sp-did><span>' + esc(said(r)) + '</span><button type=button data-p=change>Change that</button>' + reads(r) + '</div>' : '<div class=sp-decide><button type=button class=yes data-p=yes>Remove it</button><button type=button data-p=no>' + (r.held ? 'Let it through' : 'Leave it up') + '</button></div>' + (reads(r) ? '<div class=sp-did>' + reads(r) + '</div>' : '')) + '</div>'))
    top('')
  } else if (view === 'removed') {
    part('sp-room', bad + (!gone ? '<p class=sp-dim>Loading…</p>' : gone.rows.map(x => '<div class=sp-line><span><span class=sp-what>' + esc(x.head ? x.head + '. ' + x.text : x.text) + '</span><span class=sp-kind>' + esc(x.where || { post: 'Post', reply: 'Reply', text: 'Text' }[x.kind] + (x.anon ? ' with no name' : '')) + '</span></span><span><b>' + esc(x.name) + '</b><small>' + (x.city ? 'The server' : esc(steam(x))) + '</small></span><span>' + esc(x.gone.why || 'No reason given') + '</span><span><b>' + esc(x.gone.by) + '</b><small>' + past(x.gone.at) + '</small></span><button type=button data-p=unback data-ref="' + refOf(x) + '">Put back</button></div>').join('') || '<p class=sp-none>' + (q ? 'Nothing here matches that.' : 'Nothing has been removed.') + '</p>') +
      (gone && gone.next ? '<button type=button class=sp-more data-p=more>Show older ones</button>' : ''))
    top(gone && gone.rows.length ? '<div class="sp-line sp-lineh" aria-hidden=true><span>What it said</span><span>Who wrote it</span><span>Why</span><span>Removed by</span><span></span></div>' : '')
  } else {
    if (!m.querySelector('.sp-list-edit')) m.innerHTML = '<div class="sp-scr sp-room sp-list-edit"><h1>Your word list</h1><p class=sp-sub>A post or a text with one of these words in it waits under Reports until you’ve read it. Nobody else sees it before then.</p><form class=sp-add><input aria-label="A word to catch" placeholder="A word or a few words" maxlength=40 autocomplete=off><button type=submit>Add</button></form><div class=sp-bad></div><p class=sp-tip>Capitals, accents and swapped letters are caught too, like 3 for e. Put a * at the end to catch longer words as well: spam* also catches spammer.</p><div class=sp-tags></div></div>'
    put(m.querySelector('.sp-bad'), bad)
    put(m.querySelector('.sp-tags'), !words ? '' : words.map(w => '<span>' + esc(w) + '<button type=button data-p=unword data-v="' + esc(w) + '" aria-label="Take ' + esc(w) + ' off the list"><svg viewBox="0 0 24 24" fill=none stroke=currentColor stroke-width=2.6 stroke-linecap=round aria-hidden=true><path d="M6 6l12 12M18 6L6 18"/></svg></button></span>').join('') || '<p class=sp-none>There are no words on it yet, so nothing is held back.</p>')
  }
}
const said = r => (r.done_by || 'Staff') + { Removed: ' removed it.', 'Left up': ' left it up.', 'Let through': ' let it through.', 'Put back': ' put it back.' }[r.state]
const reads = r => r.kind === 'text' ? '<button type=button data-p=wholechat>Read the whole chat</button>' : ''

/* ---------- the person ---------- */
function paintWho() {
  const w = $('.sp-who'); if (!w) return
  const p = person; if (!who || view === 'removed' || view === 'words') return put(w, '')
  if (!p) return put(w, '<p class=sp-dim>Loading…</p>')
  if (p.missing) return put(w, '<p class=sp-dim>' + esc(p.missing) + '</p>')
  const go = (act, text) => '<button type=button class=sp-go data-p=' + act + '><span>' + text + '</span>' + NEXT + '</button>'
  const S = sure === 'off' ? ['Take ' + p.name + ' off the server?', 'Their Steam account won’t be able to join. Everything they wrote is removed too.' + (p.asked > Date.now() - 864e5 ? '' : ' The game doesn’t check this list yet, so until it does they can still join, but their phone stops working.'), 'Take them off'] : sure === 'wipe' ? ['Remove all ' + p.up + '?', 'You can put any of it back later.', 'Remove them'] : null
  put(w, '<div class=sp-id>' + face({ ...p, who: p.city ? p.key : p.who }, 84) + '<span class=grow><b>' + esc(p.name) + '</b>' + (p.city ? '' : '<small>' + esc(p.steam || 'No Steam name') + '<br>' + esc(p.sid) + '</small>') + '</span></div>' +
    (p.off ? '<p class=sp-flag>Off the server</p>' : p.hush ? '<p class=sp-flag>Can’t post or text</p>' : p.ended ? '<p class="sp-flag quiet">' + p.ended + '</p>' : '') +
    (p.city ? '<p class=sp-say2>Nobody plays them. The server writes everything they say.</p>' : '') +
    (!p.user ? '' : sure === 'user' ? '<form class=sp-user><label>Another username for ' + esc(p.name) + '<input maxlength=20 autocomplete=off autocapitalize=none spellcheck=false value="' + esc(p.user) + '"></label><p>Their posts stay, and show the new one. Nobody can ever take the old one again.</p><p class=sp-err role=alert hidden></p><div><button type=submit class=yes>Give them this one</button><button type=button data-p=nosure>Never mind</button></div></form>'
      : '<div class=sp-bio><span>On Murmur they’re <b>@' + esc(p.user) + '</b></span><button type=button class=quiet data-p=user>Change</button></div>') +
    (p.bio ? '<div class=sp-bio><span>' + esc(p.bio) + '</span><button type=button data-p=bio>Remove</button></div>' : '') +
    (p.before && p.before.length ? '<p class=sp-say2>Played before: ' + esc(p.before.join(', ')) + '</p>' : '') +
    '<div class=sp-nums>' + [[p.posts, 'posts and replies'], [p.texts, 'texts'], [p.reported, 'reported'], [p.removed, 'removed']].filter((n, i) => !p.city || i === 0 || i === 3).map(n => '<div><b>' + n[0].toLocaleString('en-US') + '</b><span>' + n[1] + '</span></div>').join('') + '</div>' +
    '<div class=sp-gos>' + go('posts', 'See their posts') + (p.city ? '' : go('mails', 'See their texts')) + '</div>' +
    (p.city ? '' : S ? '<div class=sp-sure role=alertdialog aria-label="' + esc(S[0]) + '"><b>' + esc(S[0]) + '</b><p>' + S[1] + '</p><div><button type=button class=yes data-p=sure>' + S[2] + '</button><button type=button data-p=nosure>Never mind</button></div></div>'
      : '<div class=sp-acts><button type=button data-p=hush>' + (p.hush ? 'Let them post and text again' : 'Stop them posting and texting') + '</button>' + (p.up > 1 ? '<button type=button class=red data-p=wipe>Remove all ' + things(p.up) + ' they wrote</button>' : '') + ((p.me || p.staff) && !p.off ? '' : '<button type=button class=red data-p=off>' + (p.off ? 'Let them back on the server' : 'Take them off the server') + '</button>') + '</div>'))
}
function paintToast() {
  const t = $('.sp-toast'); if (!t) return
  t.hidden = !toast; if (toast) t.innerHTML = '<span>' + esc(toast.t) + '</span>' + (toast.undo ? '<button type=button data-p=undo>Undo</button>' : '')
}
function say(t, undo) { clearTimeout(toastT); toast = { t, undo }; paintToast(); toastT = setTimeout(() => { toast = null; paintToast() }, 7000) }

/* ---------- buttons ---------- */
// Every copy of one post or text on the page: in the feed, in a chat and in a report.
const copies = ref => [...(feed ? feed.threads.flatMap(t => t.rows) : []), ...(chat ? chat.lines : []), ...(rep && rep.rows || []), ...(gone ? gone.rows : [])].filter(x => refOf(x) === ref)
const split = ref => { const [kind, id] = ref.split(':'); return { kind, id: Number(id) } }
const act = (what, x) => api('POST', '/api/staff/phone', { do: what, ...x }).then(r => {
  if (!gate(r)) throw { quiet: true }
  if (!r.ok) throw { text: r.data.error || 'That didn’t go through. Try again.' }
  // This desk already shows what it just did, so that alone isn't news to it.
  get('mark').then(d => { for (const k in marks) marks[k] = { ...marks[k], s: d.mark.s, r: d.mark.r }; count(d.mark); paintSide() }).catch(() => {})
  return r.data
})
const failed = e => { if (!(e && e.quiet)) { say(e && e.text || 'The site didn’t answer. Try again.'); LOAD[view]() } }
const NAMES = { post: 'Post', reply: 'Reply', text: 'Text' }
function again(ref) {
  if (view === 'feed' && ref && feed) { const t = feed.threads.find(x => x.rows.some(r => refOf(r) === ref)), el = t && $('article[data-t="' + t.id + '"]'); if (el) { el.innerHTML = threadHtml(t); const r = $('.sp-room'); if (r) r._was = null } } else paintMain()
  paintSide(); if (ref) $('[data-p=kill][data-ref="' + ref + '"], [data-p=back][data-ref="' + ref + '"]')?.focus({ preventScroll: true })
}
const bump = (x, n) => { if (!side || x.kind === 'text') return; const s = side.shows; s.all += n; if (x.sid) s.people += n; else s.server += n; if (x.anon) s.anon += n; if (n < 0 ? x.hot : x.was) s.hot = Math.max(0, s.hot + n) }
const taken = why => ({ at: Date.now(), why, by: 'You', mine: true })
function kill(ref) {
  return act('remove', split(ref)).then(() => {
    const list = copies(ref), x = list.find(c => !c.gone) || list[0]; if (x && !x.gone) bump(x, -1)
    asked[ref] = true; delete seen[ref]; list.forEach(c => { c.gone = taken(''); c.was = c.hot; c.hot = false }); again(ref); loadPerson(); if (view === 'reports' || view === 'texts') LOAD[view]()
    say((x ? NAMES[x.kind] : 'It') + ' removed.', () => back(ref, true))
  }).catch(failed)
}
// `undo`: a change of mind, so a report about it is open again. Without it, staff have settled it.
function back(ref, undo) {
  return act('restore', { ...split(ref), again: !!undo }).then(() => {
    const list = copies(ref), x = list.find(c => c.gone); if (x) bump(x, 1)
    delete asked[ref]; list.forEach(c => { c.gone = null; if (undo) c.hot = !!c.was; else c.held = '' }); toast = null; paintToast()
    if (gone && !undo) gone.rows = gone.rows.filter(r => refOf(r) !== ref)
    again(ref); loadPerson(); if (view === 'reports' || view === 'texts' || view === 'removed' && undo) LOAD[view]()
    if (!undo && x) say(NAMES[x.kind] + ' put back.')
  }).catch(failed)
}
const nextUp = () => { const L = reps.reports.filter(r => !r.state && r.id !== rep.id); return L.length ? L[0].id : rep.id }
const nowOff = () => $('.sp-sure .yes')?.focus()
const PRESS = {
  view: b => { const v = b.dataset.v; address('phone' + (v === 'feed' ? '' : '/' + v)); open(v); $('[data-p=view][data-v=' + v + ']')?.focus({ preventScroll: true }) },
  show: b => { show = b.dataset.v; if (show === 'all') by = null; feed = null; top0(); paintSide(); paintMain(); loadFeed() },
  only: () => { by = null; if (view === 'feed') feed = null; else chats = null; top0(); paintSide(); paintMain(); LOAD[view]() },
  who: b => { choose(b.dataset.key); paintSide(); paintWho(); if (matchMedia('(max-width:1100px)').matches) $('.sp-who').scrollIntoView({ behavior: 'smooth' }) },
  chat: b => { const c = chats.chats.find(x => x.id === b.dataset.id); openChat(c.id, { near: c.near }); paintSide() },
  report: b => { if (view !== 'reports') { turnTo('reports'); frame() } openReport(reps.reports.find(r => r.id === b.dataset.id)) },
  more: () => LOAD[view](true),
  older: () => openChat(chat.chat.id, { older: true }), newest: () => openChat(chat.chat.id),
  fresh: () => { for (const k in asked) delete asked[k]; fresh = false; top0(); return LOAD[view]() },
  whole: b => {
    const id = Number(b.dataset.id), open = t => { whole[id] = true; const el = $('article[data-t="' + id + '"]'); if (el) { el.innerHTML = threadHtml(t); $('.sp-room')._was = null } }, t = feed.threads.find(x => x.id === id)
    return t.earlier ? get('thread', { id }).then(d => { const now = feed && feed.threads.find(x => x.id === id); if (now) { Object.assign(now, d.thread); open(now) } }).catch(failed) : open(t)
  },
  read: b => { seen[b.dataset.ref] = true; again(b.dataset.ref) },
  kill: b => kill(b.dataset.ref), back: b => back(b.dataset.ref, !!asked[b.dataset.ref]), unback: b => back(b.dataset.ref),
  why: b => { const ref = b.dataset.ref, v = b.dataset.v, w = copies(ref)[0].gone.why === v ? '' : v; return act('why', { ...split(ref), why: w }).then(() => { copies(ref).forEach(c => { if (c.gone) c.gone.why = w }); again(ref); $('[data-p=why][data-ref="' + ref + '"][data-v="' + v + '"]')?.focus({ preventScroll: true }) }).catch(failed) },
  yes: () => { const r = rep, ref = r.kind + ':' + r.item, to = nextUp(), why = WHY.includes(r.why) ? r.why : ''; return act('remove', { kind: r.kind, id: r.item, why }).then(() => { copies(ref).forEach(c => { c.gone = taken(why); c.was = c.hot; c.hot = false }); say(NAMES[r.what] + ' removed.', () => back(ref, true)); return loadReports(to) }).catch(failed) },
  no: () => {
    const r = rep, to = nextUp(), undo = () => act('reopen', { kind: r.kind, id: r.item }).then(() => { toast = null; paintToast(); if (view === 'reports') loadReports(r.id) }).catch(failed)
    return act('leave', { kind: r.kind, id: r.item }).then(() => { say(NAMES[r.what] + (!r.held ? ' left up.' : r.kind === 'text' ? ' let through. It’s been delivered now.' : ' let through. Everyone can read it now.'), undo); return loadReports(to) }).catch(failed)
  },
  change: () => { const r = rep; return act(r.state === 'Removed' ? 'restore' : 'reopen', { kind: r.kind, id: r.item, again: true }).then(() => { rep = null; return loadReports(r.id) }).catch(failed) },
  wholechat: () => { const id = rep.chat; chat = null; chatId = ''; address('phone/texts/' + id); open('texts/' + id) },
  title: () => act('title', { chat: chat.chat.id }).then(() => { loadChats(); return rechat() }).catch(failed),
  posts: () => { turnTo('feed', { key: person.key, name: person.name }); show = 'all'; feed = null; address('phone'); frame(); loadFeed() },
  mails: () => { turnTo('texts', { key: person.key, name: person.name }); chats = chat = null; chatId = ''; address('phone/texts'); frame(); loadChats() },
  hush: () => { const p = person, on = !p.hush; return act('hush', { sid: p.sid, on }).then(() => { loadPerson(); if (view === 'feed') loadFeed(); say(p.name + (on ? ' can’t post or text now.' : ' can post and text again.')) }).catch(failed) },
  wipe: () => { sure = 'wipe'; paintWho(); nowOff() },
  off: () => { const p = person; if (!p.off) { sure = 'off'; paintWho(); return nowOff() } return act('off', { sid: p.sid, on: false }).then(() => { loadPerson(); LOAD[view](); say(p.name + ' can join again.') }).catch(failed) },
  user: () => { sure = 'user'; paintWho(); const i = $('.sp-user input'); if (i) { i.focus(); i.select() } },
  nosure: () => { sure = ''; paintWho() },
  sure: () => {
    const p = person, what = sure, all = () => { loadPerson(); LOAD[view](); rechat() }
    return act(what, { sid: p.sid }).then(r => { sure = ''; all(); say(what === 'off' ? p.name + ' is off the server.' : 'Removed ' + things(r.n) + ' ' + p.name + ' wrote.', () => act('undo', { sid: p.sid, stamp: r.stamp }).then(() => { toast = null; paintToast(); all() }).catch(failed)) }).catch(e => { sure = ''; paintWho(); failed(e) })
  },
  bio: () => { const p = person; return act('bio', { sid: p.sid }).then(() => { loadPerson(); say('The line on their profile is gone.') }).catch(failed) },
  undo: () => toast && toast.undo && toast.undo(),
  unword: b => act('word', { word: b.dataset.v, on: false }).then(listed).catch(failed)
}
const listed = d => { words = d.words; err = ''; if (reps) reps.words = words.length; paintMain(); paintSide() }
const top0 = () => { const r = $('.sp-room'); if (r) r.scrollTop = 0 }
// A button that's waiting for the site can't be pressed twice.
document.addEventListener('click', e => {
  const b = e.target.closest('[data-p]'); if (!room || !b || !room.contains(b) || b.getAttribute('aria-busy')) return
  const r = PRESS[b.dataset.p](b); if (r && r.finally) { b.setAttribute('aria-busy', 'true'); r.finally(() => b.removeAttribute('aria-busy')) }
})
document.addEventListener('input', e => {
  if (!room || !e.target.matches('.sp-find input')) return
  clearTimeout(typeT); typeT = setTimeout(() => search(e.target.value), 700)
})
document.addEventListener('keydown', e => { if (room && e.key === 'Enter' && e.target.matches('.sp-find input')) { clearTimeout(typeT); search(e.target.value) } if (room && e.key === 'Escape' && sure) PRESS.nosure() })
document.addEventListener('submit', e => {
  if (!room || !e.target.matches('.sp-user')) return
  e.preventDefault(); const p = person, name = e.target.querySelector('input').value.trim(), bad = e.target.querySelector('.sp-err')
  act('username', { sid: p.sid, name }).then(r => { sure = ''; loadPerson(); if (view === 'feed') loadFeed(); say(p.name + ' is @' + r.name + ' on Murmur now.') }).catch(x => { if (!x.quiet) { bad.textContent = x.text; bad.hidden = false } })
})
document.addEventListener('submit', e => {
  if (!room || !e.target.matches('.sp-add')) return
  e.preventDefault(); const i = e.target.querySelector('input'), w = i.value.trim(); if (!w) return
  act('word', { word: w }).then(d => { i.value = ''; listed(d) }).catch(x => { if (!x.quiet) { err = x.text; paintMain() } })
})
// One letter finds everything, so a search starts at two. An empty box is the whole list again.
function search(v) { v = v.trim(); if (v.length === 1 || v === q) return; q = v; if (view === 'feed') feed = null; if (view === 'texts') { chats = null; if (q) { chat = null; chatId = '' } } if (view === 'removed') gone = null; top0(); paintMain(); if (view !== 'removed') paintSide(); LOAD[view]() }
let sizeT
addEventListener('resize', () => { clearTimeout(sizeT); sizeT = setTimeout(() => { if (room && view === 'feed' && feed && fit() !== cols) paintMain() }, 150) })

/* ---------- keeping up ---------- */
// Every ten seconds: ask only whether anything changed. Then the list is refreshed, unless somebody is reading further down.
const CARES = { feed: 'prs', texts: 'trs', reports: 'rs', removed: 's', words: 'rs' }
function tick() {
  if (!room) return
  return get('mark').then(({ mark }) => {
    count(mark); paintSide(); if (err) { rechat(); return LOAD[view]() }
    const was = marks[view === 'words' ? 'reports' : view], moved = was && [...CARES[view]].some(k => was[k] !== mark[k]), box = $('.sp-room'), busy = box && box.scrollTop > 40 || $('.sp-why')
    if (view === 'texts' && chat && !chat.near && marks.chat && [...'ts'].some(k => marks.chat[k] !== mark[k])) rechat()
    if (moved && view === 'feed' && (busy || feed && feed.more)) fresh = fresh || was.p !== mark.p
    else if (moved && !(view === 'removed' && busy)) return LOAD[view](false, was.r === mark.r && was.s === mark.s)
    if (!String(getSelection())) paintMain()      // "4 min" becomes "5 min", unless somebody is copying something
  }).catch(() => {})
}
// On the desk's other tabs: only how many reports are waiting, for the number on this one.
const peek = () => get('mark').then(d => count(d.mark)).catch(() => {})
return { enter, leave, open, tick, peek, on: () => !!room }
}
})()
