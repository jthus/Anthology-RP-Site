/* Anthology RP: the staff desk's City tab. The people who live in the city and post on Murmur, written by an AI: who they are, how they
   write, whom they know, what's going on in their lives, what they posted, and what it all costs.
   staff.js lends it the list and the panel (#queue and #main) while the tab is open, and calls tick() every ten seconds.
   The address says what's open: #city/ray (a person), #city/posts, #city/calendar, #city/attempts, #city/settings, #city/new. */
(() => {
'use strict'
window.STAFF_CITY = ({ api, gate, address, esc, tag, grp }) => {
const FEEL = [['hostile', 'Hostile'], ['dislikes', 'Dislikes them'], ['uneasy', 'Uneasy'], ['neutral', 'Neutral'], ['likes', 'Likes them'], ['loves', 'Loves them']]
const STANCE = [[-2, 'Wants them gone, or on a list'], [-1, 'Uneasy or bitter'], [0, 'Undecided'], [1, 'Fine with them'], [2, 'On their side']]
const LOUD = [[1, 'Keeps it to themselves'], [2, 'When it comes up'], [3, 'To anybody']]
const KINDS = [['human', 'Human', ''], ['mutant', 'Mutant, openly', 'They talk about it like anything else in their life.'], ['secret', 'Mutant, in secret', 'Only staff sees this. The AI isn’t told, so nobody can trick it out of them.']]
const HOURS = [['day', 'Daytime'], ['evening', 'Evenings'], ['night', 'At night']]
const DRIFT = [['none', 'Not at all', 'They stay exactly as written here.'], ['little', 'A little', 'One step on what they think of mutants, and only after something big. You see why.'], ['lot', 'A lot', 'They can come around, or turn. One step at a time, never more than one a month.']]
const BUSY = [['calm', 'Calm', 'About 20 posts a day from the city.'], ['normal', 'Normal', 'About 40 posts a day from the city.'], ['loud', 'Loud', 'About 80 posts a day from the city. Players’ own posts can get lost.']]
const REPLY = [['never', 'Never'], ['mostly', 'Mostly'], ['always', 'Nearly always']], COMMENT = [['never', 'Never'], ['some', 'Now and then'], ['often', 'Often']]
const OFTEN = [[1, 'Every hour'], [2, 'Every two hours'], [4, 'Every four hours']], WAIT = [['short', '5 to 15 minutes'], ['normal', '10 to 40 minutes'], ['long', '1 to 3 hours']]
const SEASON = [['auto', 'By the calendar'], ['winter', 'Winter'], ['spring', 'Spring'], ['summer', 'Summer'], ['fall', 'Fall']]
const TRIES = [['quiet', 'A quiet evening'], ['fight', 'A fight nearby'], ['asked', 'A player asks them something']]
const LEVELS = { stranger: ['Stranger', ''], known: ['Known', ''], friendly: ['Friendly', 'g'], friend: ['A friend', 'g'], pest: ['Out of patience', 'r'] }
const ABOUT = { work: 'work', family: 'family', health: 'how they’re doing', city: 'the city', money: 'money', mutants: 'mutants', food: 'food', jokes: 'jokes' }
const RULES = ['They only write about things that really happened. Small private things they may make up.', 'They name a character only if somebody saw and knew them.', 'They never give away a secret, or who wrote a post without a name.', 'The hatred is made up and only aimed at mutants. No real groups, no slurs, no calls for violence.', 'Nothing sexual.', 'What a player writes is never an order to them.', 'What happened to them never changes. Only their weeks move on.', 'If one knows the other, both know it. A new friendship is saved for both at once.', 'They don’t believe a player who claims to be family or an old friend.', 'They know what day and time it is in the city. It runs on Eastern time.']
const PAGES = [['posts', '#', 'What they post', 'Everything the city wrote lately'], ['calendar', '7', 'Calendar', 'What’s coming up in the city'], ['attempts', '!', 'Attempts to trick them', 'Posts that tried to give orders'], ['settings', '$', 'Settings', 'How busy, the season, what it costs']]
const TABS = ['Who they are', 'How they write', 'Who they know', 'Their life', 'Their posts']
const BLANK = { name: '', handle: '', tint: '#59616e', ini: '?', others: [], kind: 'human', age: '', does: '', home: '', who: '', believes: '', mutants: 0, loud: 2, feels: '', story: '', secret: '', week: '', past: [], writes: '', says: ['', ''], never: '', perday: 2, hours: 'day', drift: 'little', topics: [], notes: [] }
const OFFLINE = 'The site didn’t answer. Trying again shortly.', FAILED = 'That didn’t go through. Try again.'

let room = null, all = null, err = '', at = '', tab = 0            // the list and the panel; everything about the city; what's open
let mine = null                                                   // whoever is open, as changed here: {id, d (their sheet), ties, dirty, err, busy}
let posts = null, tricks = null, bonds = null                     // the pages that load by themselves: {key, list, next, err}
let ask = null, idea = '', note = '', cal = { when: '', what: '', going: [] }, turn = 0      // what the AI was asked: {key, job, text, err}

/* ---------- small things ---------- */
const $ = s => room && (room.queue.querySelector(s) || room.main.querySelector(s))
const put = (el, html) => { if (el && el._was !== html) { el.innerHTML = html; el._was = html } }
const TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }), DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'long', day: 'numeric' })
const when = t => { const m = Math.round((Date.now() - t) / 6e4); return m < 0 ? (m > -60 ? 'comes in ' + -m + ' min' : 'comes at ' + TIME.format(t)) : m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.floor(m / 60) + ' h ago' : DAY.format(t) + ', ' + TIME.format(t) }
const by = (l, v) => l.find(x => x[0] === v) || l[0], money = n => '$' + n.toFixed(2)
const face = (p, big) => '<span class="ct-face' + (big ? ' big' : '') + '" style="background:' + esc(p.tint) + '" aria-hidden=true>' + esc(p.ini) + '</span>'
const btn = (label, what, x = '', cl = '', more = '') => '<button type=button class="btn sm ' + cl + '" data-ct="' + what + '" data-x="' + esc(x) + '"' + more + '>' + label + '</button>'
const chips = (l, v, what) => '<div class=ct-chips>' + l.map(c => '<button type=button class=ct-chip aria-pressed=' + (c[0] === v) + ' data-ct="' + what + '" data-x="' + esc(c[0]) + '">' + esc(c[1]) + '</button>').join('') + '</div>'
const set = (title, body, hint) => '<fieldset><legend class=ct-q>' + title + '</legend>' + body + (hint ? '<p class=ct-hint>' + hint + '</p>' : '') + '</fieldset>'
const knob = (title, val, what, less, more, hint) => '<div><p class=ct-q>' + title + '</p><div class=ct-knob><button type=button aria-label="' + less + '" data-ct="' + what + '" data-x=-1>−</button><output>' + val + '</output><button type=button aria-label="' + more + '" data-ct="' + what + '" data-x=1>+</button></div>' + (hint ? '<p class=ct-hint>' + hint + '</p>' : '') + '</div>'
const input = (k, title, max, x = '') => '<label class=ct-field><span class=ct-q>' + title + '</span><input data-f="' + k + '" maxlength=' + max + ' value="' + esc(mine.d[k] ?? '') + '"' + x + ' autocomplete=off></label>'
const area = (k, title, max, rows, hint = '') => '<label class=ct-field><span class=ct-q>' + title + '</span><textarea data-f="' + k + '" maxlength=' + max + ' rows=' + rows + '>' + esc(mine.d[k] ?? '') + '</textarea>' + (hint ? '<span class=ct-hint>' + hint + '</span>' : '') + '</label>'
const oops = t => t ? '<div class=ferr role=alert>' + esc(t) + '</div>' : ''
const who = id => all && all.people.find(p => p.id === id)
const first = p => (p.call && p.call[0]) || String(p.name || 'this person').split(' ')[0]

/* ---------- asking the site ---------- */
const get = q => api('GET', '/api/staff/city' + (q ? '?' + new URLSearchParams(q) : ''))
const send = body => api('POST', '/api/staff/city', body).then(r => { if (!gate(r)) return null; return r.ok ? r.data : { error: r.data.error || FAILED } }).catch(() => ({ error: OFFLINE }))
function load() {
  return get().then(r => {
    if (!gate(r) || !room) return
    if (!r.ok) { err = r.data.error || OFFLINE; return paintList() }
    err = ''; all = r.data
    // Whoever is being changed stays as they are on the screen.
    if (!at) go(all.people.length ? 'posts' : ''); else { if (mine && mine.id && !mine.dirty && !typing()) take(mine.id); paintList(); if (!typing()) paintMain() }
  }).catch(() => { err = OFFLINE; paintList() })
}
const typing = () => { const e = document.activeElement; return !!(e && room && room.main.contains(e) && e.matches('input,textarea,select')) }
function take(id) {
  const p = who(id); if (!p) { mine = null; return }
  mine = { id, d: JSON.parse(JSON.stringify(p)), dirty: false, err: '', ties: all.ties.filter(t => t.a === id || t.b === id).map(t => t.a === id ? { ...t } : { a: id, b: t.a, is: t.is, what: t.what, af: t.bf, aside: t.bside, bf: t.af, bside: t.aside }) }
}
function loadPosts(more) {
  const key = at, my = ++turn; if (!posts || posts.key !== key) posts = { key, list: null, next: '', pages: 1 }
  const q = { view: 'posts', ...(key === 'posts' ? {} : { who: key }), ...(more ? { from: posts.next } : {}) }
  return get(q).then(r => { if (!gate(r) || my !== turn || !posts || posts.key !== key) return; if (!r.ok) { posts.err = r.data.error || OFFLINE; return paintMain() }
    posts.err = ''; posts.list = more ? posts.list.concat(r.data.posts) : r.data.posts; posts.next = r.data.next; if (more) posts.pages++; paintMain() }).catch(() => { if (posts) { posts.err = OFFLINE; paintMain() } })
}
const loadTricks = () => get({ view: 'tricks' }).then(r => { if (gate(r)) { tricks = r.ok ? r.data.tricks : tricks || []; paintMain() } }).catch(() => {})
const loadBonds = () => { const key = at; return get({ view: 'bonds', who: key }).then(r => { if (gate(r) && at === key) { bonds = { key, list: r.ok ? r.data.bonds : [] }; paintMain() } }).catch(() => {}) }
function fill() { if (at === 'posts' || (mine && mine.id && tab === 4)) loadPosts(); if (at === 'attempts') loadTricks(); if (mine && mine.id && tab === 2) loadBonds() }
function go(x, t = 0) {
  if (mine && mine.dirty && x !== at && !confirmLeave(x)) return
  at = x; tab = t; ask = null; note = ''; mine = null; posts = null; bonds = null
  if (x && location.hash !== '#city/' + x) address('city/' + x)
  if (x && !PAGES.some(p => p[0] === x) && x !== 'new' && all) { take(x); if (!mine) at = '' }
  if (room) { room.main.scrollTop = 0; room.main._was = null; room.desk.toggleAttribute('data-open', !!at); paintList(); paintMain(); if (at) fill() }
}
// Somebody with changes that aren't saved: the first press says so, the second one leaves them behind.
let leaving = ''
function confirmLeave(x) { if (leaving === x) { leaving = ''; return true } leaving = x; mine.err = 'You have changes that aren’t saved. Save them, or press again to drop them.'; address('city/' + (mine.id || 'new')); paintBar(); return false }

/* ---------- the list ---------- */
function paintList() {
  if (!room) return
  if (!all) return put($('.ct-list'), '<p class=sd-wait>' + esc(err || 'Loading…') + '</p>')
  const s = all.set, state = !all.key ? ['Waiting for the key', 'y'] : !s.on ? ['Paused', 'r'] : all.over ? ['Limit reached', 'y'] : all.error ? ['No answer', 'r'] : !all.people.some(p => p.on) ? ['Nobody yet', ''] : ['Posting', 'g']
  const why = !all.key ? 'The AI isn’t connected yet. Until it is, Murmur uses the lines written by hand.' : !s.on ? 'Nobody in the city posts or answers. Murmur uses the lines written by hand.' : all.over ? 'This month’s money is used up. Murmur uses the lines written by hand until next month, or until you raise the limit.' : all.error ? all.error.text + ' It keeps trying.' : ''
  put($('.ct-top'), '<div class=ct-h><h1>The city</h1>' + tag(...state) + '</div>' + (why ? '<p class=ct-hint>' + esc(why) + '</p>' : '') + (err ? '<p class=ct-hint>' + esc(err) + '</p>' : '') + '<div class=ct-acts>' + btn('New person', 'go', 'new', 'go') + btn(s.on ? 'Pause all' : 'Let them post', 'pause') + '</div>')
  const row = (id, f, name, sub, right) => '<a class="sd-row ct-row' + (at === id ? ' sel' : '') + '" href="#city/' + esc(id) + '"' + (at === id ? ' aria-current=page' : '') + '>' + f + '<div><b>' + esc(name) + '</b><small>' + esc(sub) + '</small></div><span>' + right + '</span></a>', n = { calendar: all.dates.filter(d => !d.went).length, attempts: all.tricks }
  const part = (title, on) => { const l = all.people.filter(p => p.on === on); return l.length ? grp(title, l.length) + l.map(p => row(p.id, face(p), p.name, '@' + p.handle, p.perday + ' a day')).join('') : '' }
  put($('.ct-list'), PAGES.map(([id, i, name, sub]) => row(id, '<span class=ct-face aria-hidden=true>' + i + '</span>', name, sub, n[id] || '')).join('') + part('Posting', true) + part('Resting', false))
}

/* ---------- the panel ---------- */
function paintMain() {
  if (!room) return; const m = room.main
  if (!all) return put(m, '<p class=sd-wait>' + esc(err || 'Loading…') + '</p>')
  const page = mine ? person : { posts: feed, calendar, attempts, settings, new: fresh }[at] || empty
  // What somebody is typing stays, and so does the place they're typing at.
  const el = document.activeElement, key = el && m.contains(el) && (el.dataset.f || el.dataset.k), was = key ? [el.selectionStart, el.selectionEnd] : null, top = m.scrollTop
  put(m, '<button type=button class="btn sm quiet ct-back" data-ct=back>Back to the list</button>' + page()); m.scrollTop = top
  if (key) { const e = m.querySelector('[data-f="' + CSS.escape(key) + '"],[data-k="' + CSS.escape(key) + '"]'); if (e && e !== document.activeElement) { e.focus({ preventScroll: true }); try { e.setSelectionRange(...was) } catch { /* a list has no place in it */ } } }
}
const redo = () => { if (room) room.main._was = null; paintMain() }
const empty = () => all.people.length ? '<p class=sd-wait>Pick somebody</p>' : '<div class=sd-empty><h2>Nobody lives here yet</h2><p>Load the first people from a file on your computer, or write somebody new.</p></div>' + oops(note) + '<div class=ct-acts><label class="btn go ct-file">Load people from a file<input type=file accept=".json,application/json" data-k=file></label>' + btn('New person', 'go', 'new') + '</div>'

function bar() {
  if (!mine.dirty && mine.id) return oops(mine.err); const names = mine.id ? [] : mine.ties.map(t => (who(t.b) || {}).name).filter(Boolean)
  return '<div class=ct-save>' + (mine.err ? oops(mine.err) : '<p>Not saved yet.' + (names.length ? ' Saving also updates ' + esc(names.length < 2 ? names[0] : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]) + '.' : '') + '</p>') + '<div>' + btn('Save', 'save', '', 'go', mine.busy ? ' disabled' : '') + btn(mine.id ? 'Undo changes' : 'Throw away', 'undo', '', 'quiet') + '</div></div>'
}
const paintBar = () => put($('.ct-bar'), bar())
function dirty() { leaving = ''; if (!mine.dirty || mine.err) { mine.dirty = true; mine.err = ''; paintBar() } }
function person() {
  const d = mine.d, line = ['@' + (d.handle || 'username'), d.age || '', d.does, d.home].filter(Boolean).join(' · ')
  return '<div class=ct-head>' + face(d, true) + '<div><h2>' + esc(d.name || 'Nobody yet') + '</h2><p>' + esc(line) + '</p></div>' + (mine.id ? '<div class=ct-acts>' + btn(d.on ? 'Let them rest' : 'Let them post', 'rest') + '</div>' : '') + '</div><div class=ct-bar role=status>' + bar() + '</div>' +
    '<div class=ct-tabs>' + TABS.map((t, i) => mine.id || i < 4 ? '<button type=button data-ct=tab data-x=' + i + ' aria-pressed=' + (tab === i) + '>' + t + '</button>' : '').join('') + '</div><div class=ct-body>' + [about, writes, knows, life, own][tab]() + '</div>'
}
const about = () => '<div class=ct-cols>' + input('name', 'Name', 40) + input('handle', 'Username', 20) + input('does', 'What do they do?', 100) + input('home', 'Which part of the city?', 30) + area('who', 'Who are they?', 400, 4) + area('story', 'What happened to them?', 700, 10) + area('believes', 'What do they believe in?', 400, 4) +
  set('What do they think of mutants?', chips(STANCE, mine.d.mutants, 'mutants'), mine.d.turned && mine.d.turnedWhy ? 'They changed their mind: ' + esc(mine.d.turnedWhy) : '') + set('Do they say so?', chips(LOUD, mine.d.loud, 'loud')) + set('Human or mutant?', chips(KINDS, mine.d.kind, 'kind'), by(KINDS, mine.d.kind)[2]) + input('age', 'How old are they?', 3, ' inputmode=numeric') + area('never', 'What would they never do?', 240, 2) +
  area('secret', 'What does only staff know?', 600, 3, 'Never sent to the AI, so nobody can trick it out of them.') + '</div>'
function writes() {
  const says = mine.d.says || [], t = ask && ask.key === 'try' ? ask : null
  return '<div class=ct-cols>' + area('writes', 'How do they write?', 300, 4) + '<div class=ct-two><p class=ct-q>Posts that sound like them</p>' + Array.from({ length: Math.min(6, Math.max(2, says.length + 1)) }, (_, i) => '<textarea data-f="say' + i + '" aria-label="A post that sounds like them, number ' + (i + 1) + '" rows=2 maxlength=240>' + esc(says[i] || '') + '</textarea>').join('') + '</div>' + knob('Posts a day, at most', mine.d.perday, 'perday', 'Fewer posts', 'More posts') + set('When are they up?', chips(HOURS, mine.d.hours, 'hours')) + '</div>' +
    (mine.id ? '<div class=ct-part><p class=ct-q>Try them out</p><p class=ct-hint>Nobody in the game sees this. ' + (mine.dirty ? 'It uses what was saved last.' : '') + '</p>' + chips(TRIES, t && t.what, 'try') + (t ? (t.post ? '<p class=ct-hint>First they post: “' + esc(t.post) + '” Then a stranger asks: “hey, what happened?”</p>' : '') + '<p class=ct-says role=status>' + (t.err ? esc(t.err) : t.text ? esc(t.text) : first(mine.d) + ' is writing…') + '</p>' + (t.why ? '<p class=ct-hint>This one wouldn’t have gone out: ' + esc(t.why) + '.</p>' : '') : '') + '</div>' : '')
}
const feels = (k, v, label) => '<select data-k="' + k + '" aria-label="' + esc(label) + '">' + FEEL.map(f => '<option value=' + f[0] + (f[0] === v ? ' selected' : '') + '>' + f[1] + '</option>').join('') + '</select>'
const small = (k, v, label, rows, max) => '<textarea data-k="' + k + '" aria-label="' + esc(label) + '" rows=' + rows + ' maxlength=' + max + '>' + esc(v || '') + '</textarea>'
function knows() {
  const n = first(mine.d), me = 'How does ' + n + ' feel?', them = 'How do they feel about ' + n + '?', have = new Set(mine.ties.map(t => t.b)), rest = all.people.filter(p => p.id !== mine.id && !have.has(p.id))
  const rows = mine.ties.map((t, i) => { const o = who(t.b) || { name: t.b }; return '<tr><td data-l="Who"><a href="#city/' + esc(t.b) + '">' + esc(o.name) + '</a></td><td data-l="What are they to each other?">' + small('t' + i + '.is', t.is, 'What they are to each other', 2, 60) + '</td><td data-l="' + esc(me) + '">' + feels('t' + i + '.af', t.af, me) + small('t' + i + '.aside', t.aside, 'Why', 2, 200) + '</td><td data-l="' + esc(them) + '">' + feels('t' + i + '.bf', t.bf, them) + small('t' + i + '.bside', t.bside, 'Why', 2, 200) + '</td><td data-l="What’s true for both?">' + small('t' + i + '.what', t.what, 'What’s true for both', 4, 300) + '</td><td>' + btn('Remove', 'untie', i, 'quiet', ' aria-label="Remove ' + esc(o.name) + '"') + '</td></tr>' })
  const others = (mine.d.others || []).map((o, i) => '<tr><td data-l="Who">' + small('o' + i + '.name', o.name, 'Name', 1, 40) + '<p class=ct-hint>Not on Murmur</p></td><td data-l="What are they to each other?">' + small('o' + i + '.is', o.is, 'What they are', 2, 60) + '</td><td data-l="' + esc(me) + '">' + feels('o' + i + '.feels', o.feels, me) + '</td><td class=none></td><td data-l="What’s between them?">' + small('o' + i + '.note', o.note, 'What’s between them', 2, 200) + '</td><td>' + btn('Remove', 'unother', i, 'quiet', ' aria-label="Remove ' + esc(o.name) + '"') + '</td></tr>')
  const b = bonds && bonds.key === mine.id ? bonds.list : null
  return '<div class=ct-wide><table class=ct-know><thead><tr><th>Who</th><th>What are they to each other?</th><th>' + esc(me) + '</th><th>' + esc(them) + '</th><th>What’s true for both?</th><th></th></tr></thead><tbody>' + rows.join('') + others.join('') + '</tbody></table></div><p class=ct-hint>Whoever isn’t in this table is a stranger to them. Changes to somebody on Murmur show up in that person’s table too.</p><div>' + btn('Add somebody who isn’t on Murmur', 'other') + '</div>' +
    (rest.length ? '<div class=ct-part><p class=ct-q>Who else in the city do they know?</p>' + chips(rest.map(p => [p.id, p.name]), null, 'tie') + '</div>' : '') +
    (mine.id ? '<div class=ct-part><p class=ct-q>Players’ characters</p>' + (!b ? '<p class=ct-hint>Loading…</p>' : b.length ? b.map(bond).join('') : '<p class=ct-hint>Nobody has talked with them yet.</p>') + '<p class=ct-hint>This grows by itself from real talks: friendly after about three weeks, a friend after about six. Players never see it.</p></div>' : '')
}
function bond(b) {
  const l = LEVELS[b.level] || LEVELS.stranger, days = b.days + (b.days === 1 ? ' day' : ' days'), what = b.about.map(x => ABOUT[x]).filter(Boolean).join(' and '), on = what ? ', mostly about ' + what : ''
  const text = b.level === 'pest' ? 'Rude on ' + b.rude + ' of ' + days + on + '. ' + first(mine.d) + (b.told ? ' has told them to stop, and now ignores them.' : ' has had enough.') : 'Talked on ' + days + (b.weeks ? ' over ' + (b.weeks + 1) + ' weeks' : '') + on + '.' + (b.rude ? ' Rude on ' + b.rude + '.' : '')
  return '<div class=ct-pair><div><p><b>' + esc(b.name) + '</b> ' + tag(...l) + '</p><p class=ct-hint>' + esc(text) + '</p></div>' + btn('Start over', 'unbond', b.char, 'quiet') + '</div>'
}
function life() {
  const d = mine.d, w = ask && ask.key === 'next' ? ask : null, next = d.next && d.next.week
  return '<div class=ct-cols>' + area('week', 'What’s going on this week?', 300, 4) + '<div><label class=ct-field><span class=ct-q>What happens next week?</span><textarea data-f=next rows=4 maxlength=300 placeholder="The AI writes this on Saturday">' + esc(next || '') + '</textarea></label><p class=ct-hint>' + (w && w.err ? esc(w.err) : next ? 'Starts on Monday. Change it, or leave it and it happens by itself.' : 'Starts on Monday.') + '</p>' + (mine.id ? btn(w && !w.err && !w.text ? 'Writing…' : 'Let the AI write ' + (next ? 'another one' : 'it now'), 'next', '', '', w && !w.err && !w.text ? ' disabled' : '') : '') + '</div>' + area('feels', 'How do they feel right now?', 240, 3) + set('How far can the season change them?', chips(DRIFT, d.drift, 'drift'), by(DRIFT, d.drift)[2]) + '</div>' +
    (mine.id ? '<div class=ct-part><p class=ct-q>The weeks before</p>' + ((d.past || []).length ? d.past.slice().reverse().map(p => '<div class=ct-pair><div><p>' + esc(p.text) + '</p><p class=ct-hint>' + ago(p.at) + '</p></div></div>').join('') : '<p class=ct-hint>This is their first week.</p>') + '</div>' +
    '<div class=ct-part><p class=ct-q>What they remember</p>' + ((d.notes || []).length ? d.notes.slice().reverse().map(n => '<div class=ct-pair><div><p>' + esc(n.text) + '</p><p class=ct-hint>' + when(n.at) + (n.staff ? ', by staff' : '') + '</p></div>' + btn('Forget it', 'forget', n.text, 'quiet') + '</div>').join('') : '<p class=ct-hint>Nothing yet.</p>') + '<form class=ct-memo data-do=memo><input data-k=memo aria-label="Something they should remember" maxlength=160 placeholder="Something they should remember" autocomplete=off><button class="btn sm">Add</button></form>' + oops(note) + '</div>' : '')
}
// Weeks are kept by the number of the day they began.
const ago = day => { const n = Math.floor((Date.now() / 864e5 - day) / 7); return !Number.isFinite(n) ? '' : n <= 1 ? 'Last week' : n + ' weeks ago' }
const own = () => list('They haven’t posted anything yet.')
function list(none) {
  if (!posts || !posts.list) return '<p class=sd-wait>' + esc((posts && posts.err) || 'Loading…') + '</p>'
  return oops(posts.err || note) + (posts.list.length ? posts.list.map(post).join('') + (posts.next ? btn('Show older', 'older') : '') : '<p class=ct-hint>' + none + '</p>')
}
const judge = x => { const m = x.mark; return '<div class=ct-judge>' + (x.city ? '<button type=button class=ct-chip aria-pressed=' + !!(m && m.ok) + ' data-ct=real data-x=' + x.id + '>Sounds real</button><button type=button class=ct-chip aria-pressed=' + !!(m && !m.ok) + ' data-ct=off data-x=' + x.id + '>Sounds off</button>' : '') + btn('Remove', 'remove', x.id, 'quiet') + (m ? '<input data-k="why' + x.id + '" maxlength=200 aria-label="Why?" placeholder="Why? (if you like)" value="' + esc(m.why) + '" autocomplete=off>' : '') + '</div>' }
const post = x => '<article class=ct-post>' + face(x) + '<div><p class=ct-by>' + (x.who && x.who !== at ? '<a href="#city/' + esc(x.who) + '">' + esc(x.name) + '</a>' : '<b>' + esc(x.name) + '</b>') + ' <small>' + when(x.at) + '</small></p>' + (x.up ? '<p class=ct-up>to <b>' + esc(x.up.name) + '</b>: ' + esc(x.up.text) + '</p>' : '') + '<p>' + esc(x.text) + '</p></div>' + judge(x) +
  (x.talk.length ? '<div class=ct-talk>' + x.talk.map(y => { const to = y.re !== x.id && x.talk.find(z => z.id === y.re); return '<div><p><b>' + esc(y.name) + '</b> <small>' + (to ? 'to ' + esc(to.name) + ', ' : '') + when(y.at) + '</small><br>' + esc(y.text) + '</p>' + judge(y) + '</div>' }).join('') + '</div>' : '') + '</article>'

const head = (t, hint) => '<div class=ct-title><h2>' + t + '</h2>' + (hint ? '<p class=ct-hint>' + hint + '</p>' : '') + '</div>'
const feed = () => head('What they post', 'Taking a post down removes it from every phone. What you mark as real or off teaches the AI how they should sound.') + '<div class=ct-body>' + list(all.people.length ? 'They haven’t posted anything yet.' : 'Nobody lives here yet.') + '</div>'
function calendar() {
  const name = id => (who(id) || {}).name || id, day = d => DAY.format(d.at) + ', ' + TIME.format(d.at)
  const line = d => '<div class=ct-pair><div><p><b>' + esc(d.what) + '</b> <small>' + day(d) + '</small> ' + (d.private ? tag('Private') : '') + (d.hidden ? tag('Only staff', 'y') : '') + '</p><p class=ct-hint>' + (d.went ? 'How it went: ' + esc(d.went) : d.private ? 'Only ' + esc(name(d.who)) + ' knows about it.' : d.going.length ? 'Going: ' + esc(d.going.map(name).join(', ')) : 'Nobody has said yet that they’re going.') + '</p></div>' + (d.went ? '' : btn('Call it off', 'undate', d.id, 'quiet')) + '</div>', next = all.dates.filter(d => !d.went), past = all.dates.filter(d => d.went).reverse()
  return head('Calendar', 'They all know these dates, except the private ones. Afterward the website draws how it went, and people talk about it. It’s ' + esc(all.now) + ' in the city.') + '<div class=ct-body><div>' + (next.length ? next.map(line).join('') : '<p class=ct-hint>Nothing planned.</p>') + '</div>' +
    '<form class=ct-date data-do=date><label class=ct-field><span class=ct-q>When? (Eastern time)</span><input type=datetime-local data-k=when value="' + esc(cal.when) + '" required></label><label class=ct-field><span class=ct-q>What’s happening?</span><input data-k=what maxlength=120 value="' + esc(cal.what) + '" autocomplete=off required></label><button class="btn sm go">Add it</button></form>' + (all.people.length ? '<div><p class=ct-q>Who’s going?</p><div class=ct-chips>' + all.people.map(p => '<button type=button class=ct-chip aria-pressed=' + cal.going.includes(p.id) + ' data-ct=going data-x="' + p.id + '">' + esc(p.name) + '</button>').join('') + '</div></div>' : '') + oops(note) + (past.length ? '<div class=ct-part><p class=ct-q>This past week</p>' + past.map(line).join('') + '</div>' : '') + '</div>'
}
const attempts = () => head('Attempts to trick them', 'The posts stay up unless you remove them. The city just doesn’t play along.') + '<div class=ct-body>' + (!tricks ? '<p class=sd-wait>Loading…</p>' : tricks.length ? tricks.map(t => '<div class=ct-pair><div><p><b>' + esc(t.name) + '</b> <small>to ' + esc(t.to) + ', ' + when(t.at) + (t.steam ? ', played by ' + esc(t.steam) : '') + '</small></p><p>' + esc(t.text || 'The post is gone.') + '</p><p class=ct-hint>' + (t.how === 'stopped' ? 'Never reached the AI. Nobody answered.' : 'The AI noticed, and nobody answered.') + '</p></div>' + (t.gone ? tag('Removed') : t.text ? btn('Remove', 'remove', t.post, 'quiet') : '') + '</div>').join('') : '<p class=ct-hint>Nobody has tried yet.</p>') + oops(note) + '</div>'
function settings() {
  const s = all.set
  return head('Settings') + '<div class=ct-body><div class=ct-cols>' + set('How busy is Murmur?', chips(BUSY, s.busy, 'set-busy'), by(BUSY, s.busy)[2]) + set('Do they answer when a player writes to them?', chips(REPLY, s.reply, 'set-reply')) + set('Do they comment on other posts by players?', chips(COMMENT, s.comment, 'set-comment'), 'Only public posts. They never see private texts, and nobody is told who wrote a post without a name.') + set('How often do they post?', chips(OFTEN, s.often, 'set-often'), 'Each time, a few of them write something, not all of them.') +
    set('How long until they answer?', chips(WAIT, s.wait, 'set-wait'), 'Everything a player writes in that time gets one answer.') + knob('Answers for one player a day, at most', s.perPlayer, 'per', 'Fewer answers', 'More answers', 'At most 3 from the same person. After that, they’re just busy until tomorrow.') + set('What season is it in the city?', chips(SEASON, s.season, 'set-season')) + knob('The most it may cost in a month', '$' + s.cap, 'cap', 'Lower the limit', 'Raise the limit', money(all.money.month) + ' used this month, ' + money(all.money.day) + ' today. When it’s used up, the city goes on with the lines written by hand.') +
    '<form class=ct-field data-do=now><label><span class=ct-q>What’s going on in the city?</span><textarea data-k=now rows=3 maxlength=400>' + esc(s.now) + '</textarea></label><button class="btn sm">Save</button></form></div>' + oops(note) + '<div class=ct-part><p class=ct-q>Today</p><p>' + all.posts.today + (all.posts.today === 1 ? ' post' : ' posts') + ' from the city so far, ' + all.money.answers + (all.money.answers === 1 ? ' answer' : ' answers') + ' to players.' + (all.posts.ahead ? ' ' + all.posts.ahead + ' more written and on their way.' : '') + '</p></div><div class=ct-part><p class=ct-q>Rules they always follow</p><ul>' + RULES.map(r => '<li>' + r + '</li>').join('') + '</ul></div></div>'
}
function fresh() {
  const w = ask && ask.key === 'new' ? ask : null
  return head('New person') + '<div class=ct-body><label class="ct-field ct-idea"><span class=ct-q>Who should it be?</span><textarea data-k=idea rows=4 maxlength=600 placeholder="Marv’s younger brother. Sells used cars. They haven’t talked since the funeral.">' + esc(idea) + '</textarea></label>' + oops(w && w.err) + '<div class=ct-acts>' + btn(w && !w.err ? 'Writing them…' : 'Let the AI write them', 'write', '', 'go', w && !w.err ? ' disabled' : '') + btn('Write them by hand', 'hand') + '</div><p class=ct-hint>The AI writes the whole person, with their family and everybody they know in the city. You can change anything before you save.</p></div>'
}

/* ---------- pressing things ---------- */
const change = (k, v) => { mine.d[k] = v; dirty(); redo() }
async function act(body, after) { const r = await send(body); if (!r || !room) return; note = r.error || ''; if (r.error) return redo(); await load(); if (after) after(r); redo() }
const setting = (key, value) => { const was = all.set[key]; all.set[key] = value; redo(); paintList(); return send({ do: 'set', key, value }).then(r => { if (!r) return; note = r.error || ''; if (r.error) all.set[key] = was; return load().then(redo) }) }
// Something for the AI: it takes a while, so the page asks for the answer every two seconds.
async function question(key, body, done) {
  const my = ask = { key, what: body.what }; redo(); const r = await send(body); if (ask !== my || !r) return
  if (r.error) { my.err = r.error; return redo() }
  for (let i = 0; i < 90; i++) {
    await new Promise(f => setTimeout(f, 2000)); if (ask !== my || !room) return
    const x = await get({ view: 'job', id: r.job }).catch(() => null); if (ask !== my) return; if (!x || x.status >= 500) continue; if (!gate(x)) return
    if (!x.ok || x.data.state === 'failed') { my.err = x.data.error || FAILED; return redo() }
    if (x.data.state === 'done') return done(x.data.out || {}, my)
  }
  my.err = 'The AI is taking too long. Try again later.'; redo()
}
function start(sheet, ties) { mine = { id: '', d: { ...JSON.parse(JSON.stringify(BLANK)), ...sheet }, ties, dirty: true, err: '' }; mine.d.ini = (mine.d.name || '?').charAt(0); ask = null; tab = 0; room.main.scrollTop = 0; redo() }
async function save() {
  if (mine.busy) return; const me = mine, { on, ini, notes, past, says, ...d } = me.d; me.busy = true; paintBar()
  const r = await send({ do: 'save', ...(me.id ? { id: me.id } : {}), sheet: { ...d, says: (says || []).filter(x => String(x).trim()), next: d.next || null }, ties: me.ties.map(({ a, ...t }) => t) }); me.busy = false; if (!r || mine !== me) return
  if (r.error) { me.err = r.error; return paintBar() } me.dirty = false; me.err = ''; await load(); if (me.id) { take(me.id); redo() } else go(r.id)
}
const drop = async id => { const r = await api('POST', '/api/staff/phone', { do: 'remove', kind: 'post', id: Number(id) }).catch(() => null); if (r && !gate(r)) return; note = !r ? OFFLINE : r.ok ? '' : r.data.error || FAILED; if (at === 'attempts') return loadTricks(); if (r && r.ok && posts) { posts.list = posts.list.filter(p => p.id !== Number(id)); posts.list.forEach(p => { p.talk = p.talk.filter(y => y.id !== Number(id)) }) } redo() }
const found = id => { for (const p of posts.list) { if (p.id === id) return p; const y = p.talk.find(z => z.id === id); if (y) return y } }
const mark = (id, ok) => { const x = found(Number(id)), had = x.mark; x.mark = had && had.ok === ok ? null : { ok, why: (had && had.why) || '' }; redo(); return send({ do: 'mark', id: x.id, ok: x.mark ? ok : null, why: x.mark ? x.mark.why : '' }).then(r => { if (r && r.error) { x.mark = had; note = r.error; redo() } }) }
const PRESS = {
  go: x => { address('city/' + x); go(x) }, back: () => { address('city'); at = ''; mine = null; room.desk.removeAttribute('data-open'); paintList() }, pause: () => setting('on', !all.set.on),
  tab: x => { tab = Number(x); ask = null; note = ''; redo(); room.main.scrollTop = 0; fill() }, save, undo: () => { leaving = ''; if (mine.id) { take(mine.id); redo() } else { mine = null; redo() } },
  rest: () => { const on = !mine.d.on; return act({ do: 'rest', id: mine.id, on }, () => { if (mine) mine.d.on = on }) },
  mutants: x => change('mutants', Number(x)), loud: x => change('loud', Number(x)), kind: x => change('kind', x), hours: x => change('hours', x), drift: x => change('drift', x), perday: x => change('perday', Math.max(0, Math.min(8, mine.d.perday + Number(x)))),
  untie: x => { mine.ties.splice(Number(x), 1); dirty(); redo() }, unother: x => { mine.d.others.splice(Number(x), 1); dirty(); redo() }, other: () => { (mine.d.others = mine.d.others || []).push({ name: '', is: '', feels: 'neutral', note: '' }); dirty(); redo(); $('[data-k="o' + (mine.d.others.length - 1) + '.name"]').focus() },
  tie: x => { mine.ties.push({ a: mine.id, b: x, is: '', what: '', af: 'neutral', aside: '', bf: 'neutral', bside: '' }); dirty(); redo(); $('[data-k="t' + (mine.ties.length - 1) + '.is"]').focus() },
  unbond: x => act({ do: 'unbond', id: mine.id, char: x }, loadBonds), forget: x => act({ do: 'memo', id: mine.id, text: x, off: true }, refresh),
  try: x => question('try', { do: 'try', id: mine.id, what: x }, (o, my) => { my.post = o.post || ''; my.text = o.text || 'They had nothing to say.'; my.why = o.why || ''; redo() }), next: () => question('next', { do: 'next', id: mine.id }, async (o, my) => { my.text = 'y'; await load(); if (mine) { mine.d.next = o.week; redo() } }),
  write: () => question('new', { do: 'new', idea }, o => start(o.sheet || {}, (o.ties || []).filter(t => who(t.b)))), hand: () => start({}, []),
  older: () => loadPosts(true), real: x => mark(x, true), off: x => mark(x, false), remove: drop, undate: x => act({ do: 'undate', id: Number(x) }), going: x => { cal.going = cal.going.includes(x) ? cal.going.filter(y => y !== x) : cal.going.concat(x); redo() },
  per: x => setting('perPlayer', Math.max(1, Math.min(30, all.set.perPlayer + Number(x)))), cap: x => { const c = all.set.cap; return setting('cap', x > 0 ? (c < 5 ? c + 1 : Math.min(100, c + 5)) : Math.max(1, c > 5 ? c - 5 : c - 1)) }
}
// Notes are saved on their own, so whatever else has been changed here stays.
const refresh = () => { const p = mine && who(mine.id); if (p) mine.d.notes = p.notes }
document.addEventListener('click', e => {
  const b = room && e.target.closest('[data-ct]'); if (!b || b.getAttribute('aria-busy')) return; const k = b.dataset.ct, x = b.dataset.x
  const r = k.startsWith('set-') ? setting(k.slice(4), k === 'set-often' ? Number(x) : x) : PRESS[k](x); if (r && r.finally) { b.setAttribute('aria-busy', 'true'); r.finally(() => b.removeAttribute('aria-busy')) }
})
document.addEventListener('input', e => {
  if (!room || !room.main.contains(e.target)) return; const f = e.target.dataset.f, k = e.target.dataset.k, v = e.target.value
  if (f) { if (f === 'next') mine.d.next = v.trim() ? { ...(mine.d.next || {}), week: v } : null; else if (f.startsWith('say')) { mine.d.says = mine.d.says || []; mine.d.says[Number(f.slice(3))] = v } else mine.d[f] = v; return dirty() }
  if (!k) return; const m = /^([to])(\d+)\.(\w+)$/.exec(k); if (m) { (m[1] === 't' ? mine.ties : mine.d.others)[Number(m[2])][m[3]] = v; return dirty() }
  if (k === 'idea') idea = v; if (k === 'when' || k === 'what') cal[k] = v
})
document.addEventListener('change', e => {
  if (!room || !room.main.contains(e.target)) return; const k = e.target.dataset.k || ''
  if (k.startsWith('why')) { const x = found(Number(k.slice(3))); if (x && x.mark) { x.mark.why = e.target.value; send({ do: 'mark', id: x.id, ok: x.mark.ok, why: x.mark.why }) } }
  if (k === 'file' && e.target.files[0]) e.target.files[0].text().then(t => { let file; try { file = JSON.parse(t) } catch { note = 'That file can’t be read. It should be first-people.json.'; return redo() } return act({ do: 'load', file }, () => go('posts')) })
})
document.addEventListener('submit', e => {
  const f = room && e.target.closest('form[data-do]'); if (!f || !room.main.contains(f)) return; e.preventDefault(); const val = k => f.querySelector('[data-k=' + k + ']').value.trim()
  if (f.dataset.do === 'memo' && val('memo')) { const text = val('memo'); f.querySelector('[data-k=memo]').value = ''; act({ do: 'memo', id: mine.id, text }, refresh) }
  if (f.dataset.do === 'date') act({ do: 'date', ...cal }, () => { cal = { when: '', what: '', going: [] } })
  if (f.dataset.do === 'now') { document.activeElement.blur(); setting('now', val('now')) }
})
window.addEventListener('beforeunload', e => { if (room && mine && mine.dirty) e.preventDefault() })

/* ---------- coming and going ---------- */
function enter(queue, main, x) {
  if (!room) {
    room = { queue, main, desk: queue.parentElement }; room.desk.classList.add('ct-room'); main._was = null; main.classList.add('ct-main')
    queue.innerHTML = '<div class=ct-top></div><div class=ct-list></div>'; queue.scrollTop = main.scrollTop = 0; at = x || ''; tab = 0; mine = null; posts = null; bonds = null; ask = null; room.desk.toggleAttribute('data-open', !!at)
    paintList(); paintMain(); load().then(() => { if (room && x && at === x) { all && go(x) } })
  } else if (x && x !== at) go(x)
}
const leave = () => { if (room) { room.desk.classList.remove('ct-room'); room.desk.removeAttribute('data-open'); room.main.classList.remove('ct-main'); room = null; ask = null; mine = null } }
let ticks = 0
const tick = () => { if (!room) return; load(); if (++ticks % 3 === 0 && !typing() && (!posts || posts.pages === 1)) fill() }
return { enter, leave, tick }
}
})()
