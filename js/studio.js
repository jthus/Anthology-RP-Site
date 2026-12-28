/* Anthology RP: the character studio.
   Every character lives on the player's Steam account: the page loads it, saves each change back,
   and asks the server for the Gamble roll. The sheet maths is shared with the server (sheet.js). */
(() => {
'use strict'
const S = window.ANTH_SHEET, R = window.ANTH_RANKS || {}
const $ = id => document.getElementById(id)
const KEY = 'anthology.mutants.character', SEED = 'anthology.mutants.seed'
const IDS = ['points', 'abil', 'def', 'skills', 'adv', 'powers', 'gear', 'story', 'who', 'sheet']
const types = ['Budget', 'Abilities', 'Defenses', 'Skills', 'Advantages', 'Powers', 'Gear', 'Story', 'Profile', 'Review']
const costs = ['', 'ab', 'def', 'sk', 'adv', 'pw', '', '', '']
const GEAR_RENAMED = { Chain: 'Chain armor', Small: 'Small shield', Medium: 'Medium shield', Large: 'Large shield' }
const STATUS = { draft: 'Draft', submitted: 'With staff', changes: 'Sent back', approved: 'Approved', retired: 'Retired', dead: 'Dead' }
const ENDED = ['retired', 'dead']
let rules, ch, cs, step = 0, sub = '', owned = false, traits = []

/* ---------- small helpers ---------- */
const esc = x => String(x ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const adv = n => ch.adv.find(a => a.n === n), obj = (a, n) => a.find(x => x.n === n), sign = n => n > 0 ? '+' + n : String(n)
const sgn = n => n == null ? '—' : (n >= 0 ? '+' : '−') + Math.abs(n)
const pts = n => n + (n === 1 ? ' point' : ' points')
const uid = () => Math.random().toString(36).slice(2, 9)
const btn = (label, a, cl = '', off = false) => '<button type=button data-act="' + a + '" class="' + cl + '" ' + (off ? 'disabled' : '') + '>' + label + '</button>'
const navto = (i, t) => btn(esc(t), 'step:' + i, i === step ? 'active' : '')
function knob(a, n, lo = 0, hi = 20) { return '<div class=knob>' + btn('−', 'down:' + a, '', n <= lo) + '<strong>' + n + '</strong>' + btn('+', 'up:' + a, 'up', n >= hi) + '</div>' }
const select = (label, path, opts, v) => '<label>' + label + '<select data-path="' + path + '">' + opts.map(o => { let [k, t] = Array.isArray(o) ? o : [o, o]; return '<option value="' + esc(k) + '" ' + (String(k) === String(v) ? 'selected' : '') + '>' + esc(t) + '</option>' }).join('') + '</select></label>'
const path = x => x.split('/').reduce((v, k) => v[k], ch)
function put(x, v) { let a = x.split('/'), k = a.pop(); path(a.join('/'))[k] = v }
const bill = (k, v) => '<div class=bill><span>' + esc(k) + '</span><strong>' + esc(v) + '</strong></div>'
function part(n, t) { return '<div class="part"><small>' + n + '</small><h3>' + esc(t) + '</h3></div>' }
function when(ms) {
  if (!ms) return ''
  let d = new Date(ms), now = new Date()
  return d.toDateString() === now.toDateString() ? 'today at ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) :
    d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
}

/* ---------- the account, and saving to it ---------- */
let me = null, cur = null, locked = false, dirty = false, inflight = null, saveT, retryT
function api(method, url, data) {
  let o = { method, credentials: 'same-origin', headers: {} }
  if (data !== undefined) { o.headers['content-type'] = 'application/json'; o.body = JSON.stringify(data) }
  return fetch(url, o).then(r => r.json().catch(() => ({})).then(j => ({ ok: r.ok, status: r.status, data: j })))
}
function setSaved(msg, bad) { let el = $('saved'); if (el) { el.textContent = msg; el.className = 'saved' + (bad ? ' bad' : '') } }
function save() {
  if (!cur || locked) return
  dirty = true; setSaved('Saving…')
  clearTimeout(saveT); saveT = setTimeout(flush, 900)
}
// Send the latest version now. Resolves true once nothing is waiting to be saved.
function flush() {
  clearTimeout(saveT); clearTimeout(retryT)
  if (inflight) return inflight.then(flush)
  if (!cur || !dirty || locked) return Promise.resolve(!dirty)
  dirty = false
  let id = cur.id
  inflight = api('PUT', '/api/characters/' + encodeURIComponent(id), { data: ch }).then(r => {
    inflight = null
    if (r.ok) {
      if (cur && cur.id === id && cur.status !== r.data.status) { cur.status = r.data.status; isHuman(cur) ? HUMAN_BUILD.paint() : summary() }
      if (!dirty) setSaved('Saved')
      return true
    }
    if (r.status === 401) { showGate('signin'); return false }
    if (r.status === 409) { openChar(id, IDS[step]); return false }
    if (r.status >= 500 || r.status === 429) throw new Error(r.status)
    dirty = true; setSaved(r.data.error || 'Not saved', true); return false
  }).catch(() => {
    inflight = null; dirty = true; setSaved('Not saved yet. Trying again…', true)
    retryT = setTimeout(flush, 5000); return false
  })
  return inflight
}
function paintAcct() {
  $('acct').innerHTML = me && me.signedIn ? deskLink() + (cur ? '<span class="saved" id="saved"></span>' + btn('Your character', 'roster', 'lnk') : '') +
    (me.avatar ? '<img src="' + esc(me.avatar) + '" alt="">' : '') + '<span class="who">' + esc(me.name || 'Signed in') + '</span>' + btn('Sign out', 'signout', 'lnk') : ''
}
// Staff only: the way into the staff desk, with what's waiting there.
function deskLink() {
  if (!me.staff) return ''
  let n = me.desk ? me.desk.waiting : 0
  return '<a class="deskLink" href="/staff">Staff desk' + (n ? ' <i>' + n + '</i>' : '') + '</a>'
}
function enterGate() {
  HUMAN_BUILD.close()
  cur = null; locked = false; dirty = false
  document.body.classList.add('gate-mode'); document.body.classList.remove('locked'); $('gate').classList.remove('home')
  $('studio').hidden = true; $('gate').hidden = false; $('headActs').innerHTML = ''
  paintAcct()
}
function ribbon(icon, label, title) { return '<div class="ribbon">' + ink(icon) + '<div><small>' + label + '</small><h3>' + title + '</h3></div></div>' }
function showGate(kind) {
  enterGate()
  let q = new URLSearchParams(location.search), why = q.get('signin'), h
  if (kind === 'closed') {
    h = ribbon('mask', 'Character studio', 'Not open yet') + '<p>Characters are kept on your Steam account, and that part of the site is still being switched on. Check back soon, or ask in the Discord.</p>'
  } else {
    let back = '/builder' + (q.get('c') ? '?c=' + encodeURIComponent(q.get('c')) : '')
    h = ribbon('mask', 'Character studio', 'Sign in to make a character') +
      '<p>Every character is kept on your Steam account. That way staff can read it, you can pick it up on any computer, and it follows you into the game.</p>' +
      (why === 'cancelled' ? '<p class="note">You came back from Steam without signing in.</p>' : why ? '<p class="note">Steam didn’t confirm the sign-in. Try again.</p>' : '') +
      '<a class="cta steam" href="/api/auth/steam/login?next=' + encodeURIComponent(back) + '">Sign in through Steam</a>' +
      '<p class="fileHint">You sign in on Steam’s own page, so we never see your password. We get your Steam ID, your Steam name and your profile picture.</p>'
  }
  $('gate').innerHTML = h
}
function fatal(msg) { enterGate(); $('gate').innerHTML = ribbon('mask', 'Character studio', 'Something went wrong') + '<p>' + esc(msg) + '</p>' }
function localDraft() {
  let x; try { x = JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null }
  if (!x || typeof x !== 'object') return null
  let named = x.id && (x.id.hero || x.id.name), busy = (x.powers || []).length || (x.story && x.story.mutation)
  return named || busy ? x : null
}
function pendingSeed() { try { return JSON.parse(localStorage.getItem(SEED) || 'null') } catch { return null } }
/* ---------- your character: one at a time ---------- */
const isEnded = c => ENDED.includes(c.status), isHuman = c => !!c && c.kind === 'human'
const canDelete = c => !c.rolled && c.status !== 'approved' && !isEnded(c)
const nameOf = c => (c && c.name && c.name !== 'Unnamed') ? c.name : 'your character'
function budgetLine(c, d) { return budgetText(c, d) + (c.earned ? '<small>And ' + pts(c.earned) + ' earned in play</small>' : '') }
function budgetText(c, d) {
  if (isHuman(c)) return '<div class="dice"><strong>' + rules.human.safe + ' PP</strong></div><small>What every human starts with</small>'
  if (c.roll) return '<div class="dice"><b>' + c.roll.a + '</b><b>' + c.roll.b + '</b><strong>' + c.roll.total + ' PP</strong></div><small>Gamble rolled · kept with ' + esc(nameOf(c)) + '</small>'
  if (d && d.pp && d.pp.mode === 'safe') return '<div class="dice"><strong>' + rules.safe + ' PP</strong></div><small>Safe budget</small>'
  return '<div class="dice"><strong>—</strong></div><small>Budget not chosen yet</small>'
}
function statusLine(c) {
  if (c.status === 'draft') return c.ok ? 'Not sent to staff yet. Everything checks out.' : 'Not sent to staff yet. ' + (n => n === 1 ? 'One check left before you can.' : n ? n + ' checks left before you can.' : 'Some checks are left before you can.')((c.issues || []).filter(x => x.lvl !== 'warn').length)
  if (c.status === 'submitted') return 'Sent to staff ' + when(c.submitted_at) + '. They’ll approve it or send it back with a note.'
  if (c.status === 'changes') return 'Staff sent it back ' + when(c.reviewed_at) + '. Make the changes, then send it again.'
  return 'Approved ' + when(c.reviewed_at) + '. This is who you play.'
}
function activePanel(c, d, g) {
  let id = (d && d.id) || {}, story = (d && d.story) || {}, pw = (d && d.powers) || []
  let art = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(story.art || '') ? '<img alt="Portrait of ' + esc(c.name) + '" src="' + story.art + '">' : '<div class="ph">' + ink(isHuman(c) ? 'file' : 'mask') + '</div>'
  let human = isHuman(c), H = window.ANTH_HUMAN, sub = human ? 'Human' : [id.hero && id.name, id.identity === 'public' ? 'Public identity' : 'Secret identity'].filter(Boolean).join(' · ')
  let check = (c.issues || []).find(x => x.lvl !== 'warn'), playing = c.status === 'approved' && g
  // (a power with a set price has no rank to show)
  let rank = p => { let x = obj(rules.powers, p.n); return p.n + (x && ['total', 'form'].includes(S.powerModel(x).kind) ? '' : ' ' + p.r) }
  let facts = '<div class="facts">' + (playing ? '' : '<div><small>Points</small><p>' + c.spent + ' of ' + c.budget + ' spent</p></div>' + (human ? '<div><small>Wants most</small><p>' + esc((d && d.human && d.human.want) || 'Not said yet') + '</p></div>' : '<div><small>Motivation</small><p>' + esc((story.motivation && story.motivation.n) || 'Not chosen yet') + '</p></div>')) +
    '<div class="wide"><small>' + (human ? 'Best at' : 'Powers') + '</small><p>' + (human ? esc(bestAt(d)) : pw.length ? esc(pw.map(p => (p.name ? p.name + ' (' + rank(p) + ')' : rank(p))).join(' · ')) : 'None yet') + '</p></div>' +
    (playing && g.change && g.change.state === 'back' ? '<div class="wide flag"><small>Staff sent your change back</small><p>' + esc(g.change.note) + '</p></div>' : '') +
    (c.status === 'approved' ? '<div class="wide"><small>Hero Points</small><p>' + c.hero_points + ' of 3.<span class="more"> Stop a real threat with no bystander hurt, or get knocked out by one, to earn another. Once a day at most.</span></p></div>' : '') +
    (c.status === 'changes' && c.staff_note ? '<div class="wide flag"><small>Staff</small><p>' + esc(c.staff_note) + '</p></div>' :
      c.status !== 'approved' && check ? '<div class="wide flag"><small>Check</small><p>' + esc(check.msg) + '</p></div>' : '') + '</div>'
  let start = human ? 'Started with ' + rules.human.safe + ' points' : c.roll ? 'Rolled ' + c.roll.total + ' points with the Gamble' : 'Safe start of ' + rules.safe + ' points'
  return '<section class="mine st-' + c.status + (playing ? ' playing' : '') + '"><div class="pic">' + art + (playing ? '' : '<div class="budget"><small>Budget</small>' + budgetLine(c, d) + '</div>') + '</div>' +
    '<div class="file"><span class="chip">File · ' + (c.status === 'approved' ? 'Active' : 'In progress') + '</span><h3>' + esc(c.name) + '</h3><p class="sub">' + esc(sub) + '</p>' +
    '<div class="state"><span class="stamp st-' + c.status + '">' + STATUS[c.status] + '</span><p>' + (playing ? start + (g.earned ? ', and ' + g.earned + ' earned since.' : '.') : statusLine(c)) + '</p></div>' + facts +
    (playing ? '</div>' + growthBlock(g) : '') +
    '<div class="go">' + (playing ? btn(g.left > 0 ? 'Spend ' + pts(g.left) : 'Spend points', 'grow:' + c.id, 'yes') : '') +
    btn(c.status === 'approved' ? 'Read the sheet' : 'Open the builder', 'open:' + c.id, playing ? '' : 'yes') + btn('Print sheet', 'printchar:' + c.id) +
    (d && d.gear && d.gear.length ? btn('Loadout', 'loadout:' + c.id) : '') +
    (canDelete(c) ? btn('Throw it away', 'delchar:' + c.id, 'quiet') : '') + '</div>' + (playing ? '' : '</div>') + '</section>'
}
function bestAt(d) {
  if (!d) return ''
  let x = tidy(merge(S.blank(), d)), l = ANTH_HUMAN.skillRows(x, S.compute(x, rules)).filter(s => s.r > 0).sort((a, b) => b.total - a.total).slice(0, 5)
  return l.map(s => s.n + ' ' + sgn(s.total)).join(' · ') || 'Nothing trained yet'
}
/* ---------- growth: points earned in play (lib/grow-db.js) ---------- */
function growthBlock(g) {
  let into = g.every - g.to_next, waiting = g.change && g.change.state === 'waiting'
  let next = g.next_at ? (g.week.got >= g.week.of ? 'Starts over on Monday' : 'The next can come tomorrow') : g.full ? 'Nothing more to earn' : 'Starts over on Monday'
  let tile = (k, v, s) => '<div><small>' + k + '</small><b>' + v + '</b><p>' + s + '</p></div>'
  return '<div class="growth"><div class="growTop"><div class="growLevel"><small>Power level</small><b>' + g.level + '</b></div><div class="growBar"><div class="growHead"><h4>' +
    (g.full ? 'Top level for the season' : g.to_next + ' more ' + (g.to_next === 1 ? 'point' : 'points') + ' to level ' + g.next_level) + '</h4><span>' + (g.full ? pts(g.earned) + ' earned' : into + ' of ' + g.every + ' earned') + '</span></div>' +
    '<div class="growCells" role="img" aria-label="' + (g.full ? 'Full' : into + ' of ' + g.every) + '">' + Array.from({ length: g.every }, (_, i) => '<i' + (g.full || i < into ? ' class="on"' : '') + '></i>').join('') + '</div></div></div>' +
    '<div class="growTiles">' + tile('This week', g.week.got + ' of ' + g.week.of + ' earned', next) +
    tile('Ready to spend', pts(Math.max(0, g.left)), waiting ? g.held + ' more held for a change staff are reading' : g.spent > g.base ? 'You’ve spent ' + (g.spent - g.base) + ' so far' : 'Saved until you spend them') +
    tile('Top this season', 'Level ' + g.top, 'At ' + g.cap + ' earned points') + '</div></div>'
}
const growWhy = l => ({ time: 'Time spent around other players', lift: 'Everyone was lifted to ' + l.total + ' points', passed: 'Passed on from ' + (l.note || 'your last hero') })[l.why] || l.note || (l.why === 'fight' ? 'A real fight' : 'Staff')
function growthCards(g) {
  let list = g.log || []
  return '<div class="card points"><small>■ Points earned and spent</small>' + (list.length ? '<ul>' + list.map(l => '<li><span>' + esc(shortDay(l.at)) + '</span><p>' + esc(growWhy(l)) + (l.why === 'staff' ? ' <em>From staff</em>' : '') + '</p><b class="' + (l.delta > 0 ? 'up' : '') + '">' + (l.delta > 0 ? '+' : '−') + Math.abs(l.delta) + '</b></li>').join('') + '</ul>' : '<p class="empty">Nothing yet. Your first point shows up here.</p>') + '</div>' +
    '<div class="card"><small>■ What earns a point</small><ul class="earns"><li>Standing in a real fight, win or lose</li><li>Playing near other people for ' + g.near.need + ' minutes' + (g.near.minutes && !g.full ? '. You have ' + g.near.minutes + ' today' : '') + '</li></ul>' +
    '<p class="foot">One a day, ' + ({ 1: 'one', 2: 'two', 3: 'three' }[g.week.of] || g.week.of) + ' a week. Easy fights and fights with other players don’t count.</p></div>'
}
const shortDay = ms => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
// The first look at the page after reaching a level.
function levelDialog(c, g) {
  let dlg = $('levelBox'); if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'levelBox'; $('builder').appendChild(dlg) }
  let L = g.level, was = L - 1, skill = n => '+' + (isHuman(c) ? S.humanTop(rules, n).skill : n + 10), row = (t, a, b) => '<li><span>' + t + '</span><s>' + a + '</s><i aria-hidden="true">→</i><b>' + b + '</b></li>'
  dlg.innerHTML = '<div class="lvNum"><small>' + esc(c.name) + ' reached</small><h3>Level</h3><b>' + L + '</b></div><div class="lvTell"><h4>Your limits just went up</h4><p>Going up a level gives you room, not free ranks. Spend points to fill it.</p><ul>' +
    row('Accuracy and power together', was * 2, L * 2) + row('Dodge or Parry with Toughness', was * 2, L * 2) + row('Fortitude and Will together', was * 2, L * 2) + (isHuman(c) ? '' : row('Attacks that can’t miss, rank', was, L)) + row('Any one skill', skill(was), skill(L)) + '</ul>' +
    '<div class="go">' + (g.left > 0 ? btn('Spend ' + pts(g.left), 'grow:' + c.id, 'yes') : '') + btn('Close', 'closelevel') + '<span>' + (g.full ? 'That’s the top for this season' : g.to_next + ' more to level ' + (L + 1)) + '</span></div></div>'
  dlg.showModal()
  api('POST', '/api/characters/' + encodeURIComponent(c.id) + '/growth', { do: 'seen' }).catch(() => {})
}
function emptyPanel(past, next) {
  let last = past[0], extra = next && next.earned || 0, old = localDraft(), seed = pendingSeed()
  let h = '<section class="mine none"><div class="file"><span class="chip">File · Open</span><h3>' + (last ? 'No one in the suit' : 'Who are you playing?') + '</h3>' +
    '<p class="lede">' + (last ? esc(nameOf(last)) + (last.status === 'dead' ? ' died ' : ' was retired ') + when(last.ended_at) + '. The city is waiting for someone new.' :
      'You play one character at a time, kept on your Steam account from the first thing you choose.') + '</p>' +
    (extra ? nextHero(next, last) : '<div class="facts"><div><small>Human</small><p>Level ' + rules.human.pl + ', ' + rules.human.safe + ' points</p></div><div><small>Mutant</small><p>Level ' + rules.pl + ', ' + rules.safe + ' points, or Gamble 2d10 + ' + rules.gamble + '</p></div></div>')
  if (seed) h += '<p class="note">Your lead from the prologue, ' + esc(seed.motivation) + ' and ' + esc(seed.complication) + ', goes on the character you make.</p>'
  if (old) h += '<p class="note">You started <b>' + esc(old.id.hero || old.id.name || 'a character') + '</b> on this computer before characters were kept on accounts. ' +
    btn('Save it to my account', 'import-local', 'yes') + ' ' + btn('Throw it away', 'discard-local') + '</p>'
  return h + '<div class="go">' + btn('Make a new character', 'new', 'yes') + btn('Bring in a downloaded copy', 'load') + '</div></div></section>'
}
// What carries over to a new hero, and what they'd start with either way.
function nextHero(n, last) {
  let every = rules.growth.every, more = every - n.earned % every, carried = n.passed >= n.earned && n.passed > 0
  let why = carried ? ({ 100: 'Everything ', 50: 'Half of what ' }[n.share] || n.share + '% of what ') + esc(n.from || 'your last hero') + ' earned carries over.' : 'Everyone starts this far along now, so you won’t be behind.'
  let opt = (t, a, b, s) => '<div><h5>' + t + '</h5><small>' + a + ' and your ' + n.earned + '</small><b>' + b + '</b><p>' + s + '</p></div>'
  return '<div class="nextHero"><h4>Your next hero gets ' + n.earned + ' extra</h4><p>' + why + ' Your new hero is level ' + n.level + ', with ' + more + ' more ' + (more === 1 ? 'point' : 'points') + ' to level ' + (n.level + 1) + '.</p><div class="nextOpts">' +
    opt('Safe', rules.safe, (rules.safe + n.earned) + ' points', 'Nothing left to chance.') + opt('Gamble', (rules.gamble + 2) + ' to ' + (rules.gamble + 20), (rules.gamble + 2 + n.earned) + ' to ' + (rules.gamble + 20 + n.earned), last ? 'A new hero gets a new roll.' : 'Two dice decide.') + '</div></div>'
}
function rulesCard(c) {
  let n = c ? esc(nameOf(c)) : 'Your character'
  let h = '<div class="card rule"><small>■ One character at a time</small><ul>' +
    '<li>' + (c ? n + ' is the character you play this season.' : 'You play one character this season.') + '</li>' +
    (isHuman(c) ? '' : '<li>The Gamble roll can’t be redone. It stays with the character who rolled it.</li>') +
    '<li>A new character opens up when ' + (c ? n : 'yours') + ' dies or staff retire them.</li></ul>'
  if (!c) return h + '</div>'
  if (canDelete(c)) return h + '<p>' + n + (isHuman(c) ? ' isn’t approved yet' : ' hasn’t rolled yet') + ', so you can still throw them away and start again.</p></div>'
  if (c.retire_requested_at) return '<div class="card rule"><small>■ One character at a time</small><p class="asked"><b>You asked staff to retire ' + n + ' ' + when(c.retire_requested_at) + '.</b> They’ll answer here. Until then, ' + n + ' stays your character.</p>' + btn('Take the request back', 'unretire:' + c.id) + '</div>'
  if (c.end_note) h += '<p class="asked"><b>Staff kept ' + n + ' active:</b> ' + esc(c.end_note) + '</p>'
  return h + btn('Request retirement', 'askretire:' + c.id) + '</div>'
}
function pastCard(list) {
  let h = '<div class="card past"><small>■ Past characters</small>'
  if (!list.length) return h + '<p class="empty">None yet. Characters who die or retire are kept here, sheet and all.</p></div>'
  return h + list.map(c => '<article class="gone"><div><b>' + esc(c.name) + '</b><p class="meta">' + (c.roll ? 'Gamble ' + c.roll.total : c.budget) + ' PP' +
    (c.reviewed_at && c.status !== 'draft' ? ' · approved ' + when(c.reviewed_at) : '') + ' · ' + (c.status === 'dead' ? 'died ' : 'retired ') + when(c.ended_at) + '</p>' +
    (c.end_note ? '<p class="why">' + esc(c.end_note) + '</p>' : '') + '</div><span class="stamp st-' + c.status + '">' + STATUS[c.status] + '</span>' + btn('Read sheet', 'open:' + c.id) + '</article>').join('') +
    '<p class="foot">Past sheets are locked. You can read and print them, and staff can still see them.</p></div>'
}
function roster(msg) {
  return flush().then(() => Promise.all([api('GET', '/api/characters'), api('GET', '/api/me')])).then(x => {
    let r = x[0]; if (x[1].ok && x[1].data.signedIn) me = x[1].data
    if (r.status === 401) return showGate('signin')
    if (!r.ok) throw new Error(r.status)
    let list = r.data.characters, open = list.filter(c => !isEnded(c)), past = list.filter(isEnded).sort((a, b) => (b.ended_at || 0) - (a.ended_at || 0))
    let main = open.find(c => c.rolled || c.status === 'approved') || open[0]
    let one = main && '/api/characters/' + encodeURIComponent(main.id)
    return Promise.all([main ? api('GET', one) : null, main && main.status === 'approved' ? api('GET', one + '/growth').catch(() => null) : null]).then(([full, gr]) => {
      let g = gr && gr.ok ? gr.data.growth : null
      let d = full && full.ok ? full.data.character : null
      if (d) main = Object.assign({}, main, { issues: d.issues })
      enterGate(); $('gate').classList.add('home')
      try { history.replaceState(null, '', '/builder') } catch {}
      let h = '<div class="homeHead"><small>■ Your character</small><span>Mutants &nbsp;/&nbsp; One at a time</span></div>'
      if (msg) h += '<p class="note">' + esc(msg) + '</p>'
      h += '<div class="homeGrid"><div class="homeMain">' + (main ? activePanel(main, d && d.data, g) : emptyPanel(past, r.data.next))
      let extra = open.filter(c => c !== main && c.id !== main.id)
      if (extra.length) h += '<div class="card extra"><p class="note bad">You have more than one character open from before the one-at-a-time rule. Keep one: throw away the drafts you don’t need, or ask staff to retire one that has rolled.</p>' +
        extra.map(c => '<article class="gone"><div><b>' + esc(c.name) + '</b><p class="meta">' + STATUS[c.status] + ' · ' + c.spent + ' of ' + c.budget + ' PP' + (c.rolled ? ' · rolled' : '') + '</p></div>' +
          btn('Open', 'open:' + c.id) + (canDelete(c) ? btn('Throw it away', 'delchar:' + c.id, 'quiet') : btn('Request retirement', 'askretire:' + c.id)) + '</article>').join('') + '</div>'
      h += '</div><aside class="homeSide">' + (g ? growthCards(g) : '') + rulesCard(main) + pastCard(past) + '</aside>' + '</div>'
      $('gate').innerHTML = h
      rosterCache = list
      paintAcct()
      if (g && g.new_level) levelDialog(main, g)
    })
  }).catch(() => fatal('Your characters didn’t load. Refresh the page to try again.'))
}
let rosterCache = []
function retireDialog(id) {
  let c = rosterCache.find(x => x.id === id), n = esc(nameOf(c))
  let dlg = $('retireBox'); if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'retireBox'; $('builder').appendChild(dlg) }
  dlg.innerHTML = '<form method="dialog"><small>■ Retirement request</small><h3>Retire ' + n + '?</h3><p class="lede">Staff read every request. Until they answer, ' + n + ' stays your character.</p>' +
    '<label>Why is ' + n + ' leaving the city?<textarea id="retireWhy" rows="4" maxlength="2000" placeholder="How their story ends, and when you’d like to play it out"></textarea></label>' +
    '<div class="tiles"><div><small>If staff agree</small><p>' + n + ' is locked and moves to your past characters.</p></div><div><small>Then</small><p>You can start a new character, with a new budget.</p></div><div><small>If they don’t</small><p>' + n + ' stays yours, with a note saying why.</p></div></div>' +
    '<p class="err" id="retireErr" role="alert"></p><div class="go">' + btn('Cancel', 'closedlg') + btn('Send to staff', 'sendretire:' + id, 'yes') + '</div></form>'
  dlg.showModal(); $('retireWhy').focus()
}
function created(r) {
  if (r.ok) { useChar(r.data.character, true, 'points'); return true }
  if (r.status === 401) { showGate('signin'); return false }
  roster(r.data.error || 'That didn’t work. Try again.'); return false
}
function openChar(id, st) {
  return flush().then(() => api('GET', '/api/characters/' + encodeURIComponent(id))).then(r => {
    if (r.status === 401) return showGate('signin')
    if (!r.ok) return roster(r.data.error || 'That character couldn’t be opened.')
    useChar(r.data.character, r.data.mine, st)
  }).catch(() => fatal('That character didn’t load. Refresh the page to try again.'))
}
function merge(base, x) {
  if (!x || typeof x !== 'object') return base
  Object.keys(base).forEach(k => {
    if (x[k] === undefined) return
    if (base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) base[k] = merge(base[k], x[k])
    else base[k] = x[k]
  })
  Object.keys(x).forEach(k => { if (base[k] === undefined) base[k] = x[k] })
  return base
}
// Older characters: names that changed, and fields this page expects.
function tidy(x) {
  x.gear.forEach(g => { if (GEAR_RENAMED[g.n]) g.n = GEAR_RENAMED[g.n] })
  if (!x.gearSpec || typeof x.gearSpec !== 'object') x.gearSpec = {}
  for (let k in GEAR_RENAMED) if (k in x.gearSpec) { x.gearSpec[GEAR_RENAMED[k]] = x.gearSpec[k]; delete x.gearSpec[k] }
  if (x.reserve == null) { let e = x.adv.find(a => a.n === 'Equipment'); x.reserve = e ? e.r || 1 : 0 }
  x.powers.forEach(p => { if (!p.mods) p.mods = []; if (!p.id) p.id = uid() })
  if (!x.story.people) x.story.people = []
  if (!x.custom) x.custom = []
  S.cleanNames(x.id, false)   // a sheet from before first and last name were separate boxes
  return x
}
function useChar(c, mine, st) {
  cur = { id: c.id, kind: c.kind, status: c.status, note: c.staff_note, mine, owner: c.owner, submitted_at: c.submitted_at, reviewed_at: c.reviewed_at, reviewer: c.reviewer, own_review: c.own_review,
    retire_reason: c.retire_reason, retire_requested_at: c.retire_requested_at, ended_at: c.ended_at, end_note: c.end_note }
  ch = tidy(merge(S.blank(), c.data)); dirty = false
  if (mine && ['draft', 'changes', 'submitted'].includes(c.status)) S.cleanNames(ch.id)   // as the next save will store them
  locked = !mine || c.status === 'approved' || isEnded(c)
  document.body.classList.remove('gate-mode'); document.body.classList.toggle('locked', locked)
  $('gate').hidden = true; $('studio').hidden = false
  HUMAN_BUILD.close()
  if (isHuman(c)) return openHuman(st)
  step = IDS.indexOf(st); if (step < 0) step = mine ? 0 : 9
  sub = ''; owned = false; $('lookup').value = ''
  try { history.replaceState(null, '', '/builder?c=' + encodeURIComponent(c.id) + '#' + IDS[step]) } catch {}
  $('headActs').innerHTML = btn('Print or save as PDF', 'print')
  paintAcct(); render(); scrollTop()
  setSaved(locked ? (mine ? 'Locked' : 'Reading only') : 'Saved')
}
// A human has pages of their own (js/human-build.js). The account and the saving stay here.
function openHuman(st) {
  $('studio').hidden = true
  try { history.replaceState(null, '', '/builder?c=' + encodeURIComponent(cur.id) + (location.hash || '')) } catch {}
  paintAcct()
  HUMAN_BUILD.open({
    ch: () => ch, set: x => { ch = x }, cur: () => cur, rules, locked: () => locked, save, submit, home: () => roster(), rechoose,
    unsend: () => { dirty = true; flush().then(ok => { if (!ok) HUMAN_BUILD.say('That didn’t go through. Try again.'); else { cur.status = 'draft'; HUMAN_BUILD.paint() } }) }
  }, st === null || st === undefined ? '' : st)
  setSaved(locked ? (cur.mine ? 'Locked' : 'Reading only') : 'Saved')
}
// Back to human or mutant. Only a draft can still change its mind.
function rechoose() {
  if (cur.status !== 'draft' || locked) return roster()
  let id = cur.id
  HUMAN_BUILD.ask(k => k === 'human' ? openChar(id, 'who') : flush().then(() => api('DELETE', '/api/characters/' + encodeURIComponent(id))).then(r => r.ok ? make('mutant') : roster(r.data.error)), true)
}
// The first question, then the character.
function firstQuestion() {
  enterGate(); $('gate').hidden = true
  HUMAN_BUILD.ask(make)
}
function make(kind) {
  let nb = S.blank(), seed = kind === 'mutant' && pendingSeed(); nb.id.player = (me && me.name) || ''
  if (seed && seed.motivation) { nb.story.motivation = { n: seed.motivation, note: seed.note || '' }; if (seed.complication) nb.story.complications.push({ n: seed.complication, note: seed.detail || '' }) }
  return api('POST', '/api/characters', { kind, data: nb }).then(r => { if (created(r) && seed) try { localStorage.removeItem(SEED) } catch {} }).catch(() => roster('That didn’t work. Try again.'))
}
// " by Ana", " by you, on your own sheet": staff can approve their own, and the sheet says so.
function approver() {
  let r = cur.reviewer; if (!r) return ''
  if (cur.own_review) return cur.mine ? ' by you, on your own sheet' : ' by its owner, on their own sheet'
  return ' by ' + esc(me && r.steamid === me.steamid ? 'you' : r.name || 'staff')
}
function statusBox() {
  if (!cur) return ''
  let s = cur.status, h = '<div class="status keep st-' + s + '"><span class="stt">' + STATUS[s] + '</span>'
  if (!cur.mine) h += '<p>' + esc((cur.owner && cur.owner.name) || 'A player') + '’s character.' + (cur.submitted_at ? ' Sent ' + when(cur.submitted_at) + '.' : '') + '</p>'
  else if (s === 'draft') h += '<p>' + (cs.ok ? 'Everything checks out. Send it to staff when you’re happy with it.' : 'Not ready to send yet. The checks below say what’s left.') + '</p>'
  else if (s === 'submitted') h += '<p>Sent ' + when(cur.submitted_at) + '. If you change anything now, it comes back to you as a draft and you’ll need to send it again.</p>'
  else if (s === 'changes') h += '<p><b>Staff asked for changes:</b> ' + esc(cur.note) + '</p><p>Make them, then send it again.</p>'
  else if (s === 'approved') h += '<p>Approved ' + when(cur.reviewed_at) + approver() + '. The sheet is locked now. Ask staff if something needs to change.</p>' + (cur.note ? '<p>' + esc(cur.note) + '</p>' : '')
  else if (isEnded(cur)) h += '<p>' + (s === 'dead' ? 'Died ' : 'Retired ') + when(cur.ended_at) + '. The sheet is kept on file and can’t be changed.</p>' + (cur.end_note ? '<p>' + esc(cur.end_note) + '</p>' : '')
  if (cur.mine && (s === 'draft' || s === 'changes') && cs.ok) h += btn('Send to staff', 'submit', 'yes')
  // Staff reading someone else's sheet: the decisions are made on the staff desk.
  if (!cur.mine && me && me.staff) h += '<p><a class="deskBack" href="/staff#sheets/' + encodeURIComponent(cur.id) + '">Review it on the staff desk &rarr;</a></p>'
  return h + '</div>'
}
function submit(el) {
  el.disabled = true
  flush().then(ok => {
    if (!ok) { el.disabled = false; alertBox('Your latest changes haven’t saved yet. Wait a moment and try again.'); return }
    return api('POST', '/api/characters/' + encodeURIComponent(cur.id) + '/submit').then(r => {
      if (r.ok) { cur.status = 'submitted'; cur.submitted_at = r.data.submitted_at || Date.now(); isHuman(cur) ? HUMAN_BUILD.paint() : render(); return }
      el.disabled = false; alertBox(r.data.error || 'That didn’t go through. Try again.')
    })
  })
}
function sendRetire(id, el) {
  let why = $('retireWhy'), err = $('retireErr')
  if (!why.value.trim()) { err.textContent = 'Say why they’re leaving, so staff can plan it.'; why.focus(); return }
  el.disabled = true
  api('POST', '/api/characters/' + encodeURIComponent(id) + '/retire', { reason: why.value }).then(r => {
    if (!r.ok) { el.disabled = false; err.textContent = r.data.error || 'That didn’t go through. Try again.'; return }
    $('retireBox').close(); roster('Sent. Staff will answer on this page.')
  })
}
function twice(el, again) {
  if (el.dataset.sure) return true
  el.dataset.sure = '1'; let o = el.textContent; el.textContent = again
  setTimeout(() => { if (el.isConnected) { delete el.dataset.sure; el.textContent = o } }, 4000)
  return false
}
function alertBox(msg) { if (isHuman(cur)) return HUMAN_BUILD.say(msg); $('choices').insertAdjacentHTML('afterbegin', '<p class="note bad">' + esc(msg) + '</p>'); scrollTop() }

/* ---------- the numbers ---------- */
function calc() {
  if (!locked) {
    // Gear is paid for with the Equipment advantage: keep enough ranks to cover it.
    let ep = ch.gear.reduce((v, x) => v + (obj(rules.gear, x.n)?.ep || 0), 0) + ch.custom.reduce((v, c) => v + Math.max(0, +c.ep || 0), 0)
    let need = Math.max(Math.ceil(ep / 5), ch.reserve || 0), e = adv('Equipment')
    if (need) { if (e) e.r = need; else ch.adv.push({ n: 'Equipment', r: need, note: '' }) }
    else if (e) ch.adv.splice(ch.adv.indexOf(e), 1)
  }
  cs = S.compute(ch, rules)
  if (window.ANTH_RANKS_AT) ANTH_RANKS_AT(cs.pl)   // the rank tables quote this hero’s limits
}
function rankInfo(n, r, pw) { let d = R[n], f = typeof d === 'function' ? d : d?.f; try { return f ? f(r, pw)[0] : '' } catch { return '' } }

/* ---------- profile ---------- */
const identityLabels = { hero: 'Alias', first: 'First name', last: 'Last name', name: 'Civilian name', identity: 'Identity', player: 'Player name', gender: 'Gender', age: 'Age', height: 'Height', weight: 'Weight', eyes: 'Eye color', hair: 'Hair', group: 'Affiliation', base: 'Home base' }
const bioFields = [['Origin, mutation or training', 'story/mutation'], ['Look', 'story/look'], ['Personality', 'story/personality'], ['Backstory', 'story/backstory'], ['Notes', 'notes']]
function textInput(label, k, long = false) {
  const name = k.split('/')[1], id = 'hint-' + k.replace(/[^a-z0-9]/gi, '-')
  const options = { gender: ['Woman', 'Man', 'Nonbinary', 'Agender', 'Genderfluid', 'Unknown'], eyes: ['Amber', 'Black', 'Blue', 'Brown', 'Gray', 'Green', 'Hazel', 'Violet', 'White', 'Varies'], hair: ['Black', 'Brown', 'Blond', 'Auburn', 'Red', 'Gray', 'White', 'Bald', 'Varies'], group: ['Independent', 'Unaffiliated'], base: ['Mobile', 'Unknown', 'None'] }
  const hints = { player: 'Your player name or handle', group: 'Team, organization or independent', base: 'Neighborhood, hideout or mobile', height: 'e.g. 175 cm or 5 ft 9 in', weight: 'e.g. 70 kg or 154 lb', age: 'Years or unknown', hero: 'What the city calls them', first: 'Off duty, they’re…', last: 'Family name', name: 'Who they are off duty', mutation: 'Where did their abilities come from?', look: 'Silhouette, costume, distinguishing marks…', personality: 'What do they do under pressure?', backstory: 'What changed their life?', notes: 'Reminders, connections or scene ideas…' }
  let opts = k.startsWith('id/') ? options[name] : null
  if (k.startsWith('adv/')) {
    let n = ch.adv[+name].n
    let skills = rules.skills.map(x => x.n)
    opts = ({ 'Improved Critical': cs.attacks.map(x => x.name), 'Skill Mastery': skills, 'Fascinate': skills, 'Ultimate Effort': [...skills, ...cs.attacks.map(x => x.name)], 'Daze': ['Deception', 'Intimidation'], 'Favored Environment': ['Urban', 'Underwater', 'Airborne', 'Underground'], 'Benefit': ['Wealth', 'Status', 'Security clearance', 'Alternate identity'] })[n]
    if (opts) label = n === 'Improved Critical' ? 'Attack' : n === 'Favored Environment' ? 'Environment' : 'Choose or type a detail'
  }
  const attrs = ' data-path="' + k + '" autocomplete="off" placeholder="' + esc(hints[name] || hints[k] || (opts ? 'Choose or type your own' : '')) + '"'
  return '<label>' + label + (long ? '<textarea rows="3" spellcheck="true"' + attrs + '>' + esc(path(k)) + '</textarea>' : '<input ' + (opts ? 'list="' + id + '" ' : '') + attrs + ' value="' + esc(path(k)) + '">' + (opts ? '<datalist id="' + id + '">' + [...new Set(opts)].map(v => '<option value="' + esc(v) + '"></option>').join('') + '</datalist>' : '')) + '</label>'
}
function portraitControl() {
  const pic = portrait()
  return `<div class="photoSlot"><label class="photoDrop" for="uploadArt">${pic || '<svg width="94" height="100" viewBox="0 0 100 100" aria-hidden="true"><path fill="#50425e" d="M5 99L9 80Q10 74 35 64L39 58L33 48L30 25Q35 9 50 9T70 25L67 48L61 58L65 64Q90 74 91 80L95 99Z"/><path fill="#fbd24a" d="M29 32L50 36L71 32L64 44L50 41L36 44Z"/><path fill="#261931" d="M36 36L46 39L38 39ZM64 36L54 39L62 39Z"/><path fill="none" stroke="#c6afcd" stroke-width="2" d="M2 18V2H18M82 2H98V18M2 82V98H18M82 98H98V82"/></svg>'}<span>${pic ? 'Change portrait' : '+ Add portrait'}</span><input type=file id=uploadArt aria-label="Choose character portrait" accept="image/png,image/jpeg,image/webp"></label>${pic ? btn('Remove portrait', 'removeArt') : '<div class="fileHint">A screenshot from the game works well. JPG, PNG or WebP.</div>'}</div>`
}
const prompts = [
  ['When did they first realize what they could do?', 'Who taught them control, and what did it cost?', 'Which part of their training do they still rely on?'],
  ['What would a witness remember about them?', 'What can’t they hide, even out of costume?', 'Which detail on their outfit has a story?'],
  ['What makes them break their own rules?', 'How do they treat someone who fears them?', 'What always makes them laugh?'],
  ['What did they leave behind?', 'Who would recognize them on a crowded train?', 'What promise have they still not kept?'],
  ['Who could pull them into their first scene?', 'Which threads should you revisit after a session?', 'What would you like to explore in play?']]
function suggestions(i) {
  let list = prompts[i].slice(), power = ch.powers[0], mot = ch.story.motivation.n, problem = ch.story.complications[0]?.n
  if (i === 0 && power) list.unshift('Who saw them use ' + (power.name || power.n) + ' for the first time?')
  if (i === 2 && mot) list.unshift('What does pursuing “' + mot + '” cost them on a bad day?')
  if (i === 3 && problem) list.unshift('When did “' + problem + '” first complicate their life?')
  return list
}
function radios(legend, name, list, v) { return '<fieldset><legend>' + legend + '</legend>' + list.map(([k, t]) => '<label><input type="radio" name="' + name + '" value="' + k + '" ' + (v === k ? 'checked' : '') + '><span>' + t + '</span></label>').join('') + '</fieldset>' }
// Under the name boxes: what's wrong with a name, or the rule when nothing is.
function nameHint() {
  let bad = cs && cs.issues.find(i => i.key === 'name' && i.lvl === 'err')
  return esc(bad ? bad.msg : 'Letters, spaces, hyphens and apostrophes. A name typed all in small letters or capitals is tidied for you.')
}
function profile() {
  let labels = (...keys) => keys.map(k => textInput(identityLabels[k], 'id/' + k)).join('')
  let people = ch.story.people.map((p, i) => '<div class="person">' + textInput('Name', 'story/people/' + i + '/name') + textInput('Who they are to them', 'story/people/' + i + '/who') + btn('Remove', 'delPerson:' + i) + '</div>').join('')
  return `<div class="dossier"><div class="idPanel">${portraitControl()}<div class="idMain"><div class="idTitle">ANTHOLOGY RP &nbsp; / &nbsp; IDENTITY <i></i></div>${labels('hero')}<div class="pair names">${labels('first', 'last')}</div><p class="fileHint" id="nameHelp">${nameHint()}</p>${radios('Identity', 'visibility', [['secret', 'Secret'], ['public', 'Public']], ch.id.identity === 'public' ? 'public' : 'secret')}<div id="identityHelp">${identityHint()}</div>${radios('Can people tell by looking?', 'shows', [['no', 'No'], ['sometimes', 'Sometimes'], ['yes', 'Yes']], ch.story.shows)}</div></div>
<div class="part"><small>01</small><h3>Personal details</h3></div>
<div class="bioGrid">${labels('age', 'gender', 'height', 'weight', 'eyes', 'hair')}</div>
<div class="part"><small>02</small><h3>Connections</h3></div><div class="bioGrid">${labels('group', 'base')}</div>${labels('player')}
<h4>People in their life</h4>${people}${btn('+ Add someone', 'addPerson')}
<div class="part"><small>03</small><h3>Character story</h3></div>
${bioFields.map(([name, k], i) => '<div class="writing">' + textInput(name, k, true) + '<div class="prompt"><span aria-live="polite">' + esc(suggestions(i)[0]) + '</span><button type="button" data-cue="' + i + '" data-turn="0">↻ New prompt</button></div></div>').join('')}
<p class="fileHint">Prompts are optional. Your sheet includes the text you write, including Notes.</p></div>`
}
function identityHint() { return ch.id.identity === 'public' ? 'Their civilian identity is public knowledge.' : 'The public doesn’t know their civilian identity.' }
function liveProfile() {
  const id = ch.id, tr = [id.age, id.gender, id.height, id.weight].filter(Boolean)
  return '<div class="badge"><small>Mutants &nbsp; / &nbsp; PL ' + cs.pl + '</small>' + portrait() + '<h3>' + esc(id.hero || id.name || 'Alias pending') + '</h3><div>' + esc([id.hero ? id.name : '', id.identity === 'public' ? 'Public identity' : 'Secret identity'].filter(Boolean).join(' · ')) + '</div></div>' + (tr.length ? '<p>' + esc(tr.join(' · ')) + '</p>' : '') + [['Eyes', id.eyes], ['Hair', id.hair], ['Affiliation', id.group], ['Home base', id.base], ['Motivation', ch.story.motivation.n], ['Powers', ch.powers.map(p => p.name || p.n).join(', ')]].filter(a => a[1]).map(([k, v]) => bill(k, v)).join('')
}
function troubleIcon(i) {
  let paths = [
    'M12 3L2 21h20ZM12 9v5m0 3v1', 'M5 19a5 5 0 010-7l7-7a5 5 0 017 7l-7 7a5 5 0 01-7 0M8 9l7 7',
    'M12 3v2m0 3v6h6l3 6M12 10H7m3 2a5 5 0 105 5', 'M4 4l16 16M4 20L20 4M3 16l5 5M16 21l5-5',
    'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z', 'M12 22C1 19 5 11 8 8l1 5q6-5 3-11 15 14 0 20Z',
    'M12 2l9 4v6q-1 6-9 10-8-4-9-10V6ZM8 12l3 3 5-6', 'M2 8q10-4 20 0l-2 8q-4 4-8-1-4 5-8 1ZM6 11l3 1m6 0 3-1',
    'M12 3a9 9 0 100 18 9 9 0 100-18M12 7a5 5 0 100 10 5 5 0 100-10M12 11v2', 'M2 12Q12-2 22 12 12 26 2 12ZM12 9a3 3 0 100 6 3 3 0 100-6',
    'M15 2L4 14h7l-1 8 11-13h-8ZM3 3l18 18', 'M3 12h18M12 3a9 9 0 100 18 9 9 0 100-18',
    'M12 2v20M2 12h20M5 5l14 14M5 19L19 5', 'M12 20C3 14 1 10 3 6Q7 1 12 7Q17 1 21 6C23 10 21 14 12 20Z',
    'M3 9h5l12-5v16L8 15H3ZM7 15l2 6h3l-2-5', 'M5 5h14v17H5ZM9 3h6v4H9ZM8 14l3 3 5-6',
    'M3 6h16l-4-4M21 18H5l4 4M19 6l-4 4M5 18l4-4', 'M5 10h14v11H5ZM8 10V7a4 4 0 018 0v3M12 14v3',
    'M9 14V5a3 3 0 016 0v9a5 5 0 11-6 0M12 9v8', 'M12 2l9 4v6q-1 6-9 10-8-4-9-10V6ZM13 3l-3 6 4 2-4 5 2 5']
  return '<svg aria-hidden="true" class=troubleIcon viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="' + (paths[i] || paths[4]) + '"/></svg>'
}
function fitWriting(field) { field.style.height = 'auto'; field.style.height = Math.max(100, field.scrollHeight + 6) + 'px' }

/* ---------- rows and catalogs ---------- */
// note: what a fight can't do with it yet (see sheet.js), said under the price.
const idle = t => t ? '<small class="nofight">' + esc(t) + '</small>' : ''
function row(n, d, amount, control, selected = false, extra = '', icon = '', note = '') {
  let logo = step === 7 ? '' : '<span class="rowSymbol">' + ink(icon || symbolFor(n)) + '</span>'
  return '<div class="itemrow ' + (selected ? 'onfile' : '') + '"><div class=sl><div>' + logo + '<b>' + esc(n) + '</b><p>' + esc(d) + '</p><em>' + esc(amount) + '</em>' + idle(note) + '</div>' + control + '</div>' + (extra ? '<div class=tune>' + extra + '</div>' : '') + '</div>'
}
const tags = ['Pick your starting Power Points. You can decide who your character is after you’ve chosen their abilities and powers.', 'Each rank costs 2 PP. Changes flow into your attacks, defenses and skills.', 'Buy additional ranks for 1 PP each. Toughness comes from Stamina, armor, powers and Defensive Roll.', 'Two skill ranks cost 1 PP across all skills. An odd rank rounds up.', 'Each rank costs 1 PP. Buying gear includes the necessary Equipment ranks automatically.', 'Choose a power, adjust its rank, then add extras or flaws. The price updates here and on your sheet.', 'Choose items directly. Every 5 equipment points (EP) or fraction used costs one Equipment rank.', 'Pick a motivation and at least one complication. Add details to make them your own.', 'Give the city a face to remember and decide who lives behind the mask.', 'Check the sheet over, then send it to staff. Print it or keep a copy if you like.']
function story() {
  return motives() + textInput('Why it matters', 'story/motivation/note', true) + '<h3>Complications</h3>' + rules.complications.map((x, i) => { let a = ch.story.complications.indexOf(obj(ch.story.complications, x.n)); return row(x.n, x.d, '', btn(a < 0 ? 'Add' : 'Remove', 'trouble:' + i), a >= 0, a >= 0 ? textInput('Details', 'story/complications/' + a + '/note', true) : '').replace('<b>', troubleIcon(i) + '<b>') }).join('')
}
function specSelect(k, v, kind) { return select('Combat specialization', k, [['', 'None'], ...ch.spec.filter(s => s.s && (!kind || s.n === kind)).map(s => s.s)], v) }
function defaultRank(x) { let d = R[x.n]; return d?.steps ? d.steps[0] : Math.min(rankMax(x.n), (x.c === 'attack' || /Attack/.test(x.tag)) ? 4 : 2) }
function rankMax(n) { let d = R[n]; return d?.max || d?.steps?.at(-1) || 20 }
function powerRow(x, i, p) {
  let m = S.powerModel(x)
  if (!p) return row(x.n, x.d, x.tag + ' · ' + x.cost, btn('Add +', 'add:' + i), false, detailPower(x, i), '', S.powerNote(x.n))
  let j = ch.powers.indexOf(p), pre = 'powers/' + j + '/', fixed = ['form', 'total'].includes(m.kind), max = rankMax(x.n), c = cs.powers[j]
  let extra = fixed ? '' : '<p>' + esc(S.byPicks(x.n) ? S.pickSays(p) : rankInfo(x.n, p.r, p)) + '</p>'
  if (m.prMax && !m.byStr) extra += select('Choose the listed tier', pre + 'pr', Array.from({ length: m.prMax - m.prMin + 1 }, (_, k) => [k + m.prMin, (k + m.prMin) + ' PP / rank']), p.pr)
  if (m.totals?.length > 1) extra += select('Version', pre + 'tot', m.totals.map(t => [t, S.versionName(x.n, t)]), p.tot)
  if (m.kind === 'trait') extra += select('Boosted trait', pre + 'trait', [['', 'Select a trait'], ...traits, ...ch.spec.filter(a => a.s).map(a => ['sk:' + a.n + ': ' + a.s, a.n + ': ' + a.s])], p.trait)
  if (m.kind === 'form') extra += '<div class="pair"><label>Points in the powers of this form<input type=number data-num min=0 max=150 data-path="' + pre + 'formPts" value="' + (+p.formPts || 0) + '"></label>' + select('Changing takes', pre + 'act', [['move', 'A move action (−1)'], ['std', 'Your standard action (−2)']], p.act === 'std' ? 'std' : 'move') + '</div>'
  if (S.byPicks(x.n)) extra += picks(p, j, pre)
  extra += S.asksOf(p).map(a => select(a.n, pre + a.k, a.options, a.value)).join('')
  if (x.n === 'Damage') extra += select('Strength', pre + 'str', [['true', 'Add Strength'], ['false', 'Standalone damage']], p.str !== false)
  let atk = cs.attacks.find(a => a.power === x.n && a.name === (p.name || p.n))
  if (atk) extra += '<div class=combatLine>' + bill(atk.noRoll ? 'No attack roll' : sign(atk.bonus) + ' to hit', atk.dc ? atk.resist + ' DC ' + atk.dc : 'Effect rank ' + atk.effRank) + '</div>'
  if (atk && !atk.noRoll) extra += specSelect(pre + 'spec', p.spec, atk.ranged ? 'Ranged Combat' : 'Close Combat')
  extra += '<div class="pair">' + textInput('Power name (optional)', pre + 'name') + textInput('What it looks like', pre + 'look') + '</div>'
  extra += '<label>Extras & flaws<select data-mod="' + j + '"><option value="">Add a modifier…</option>' + rules.mods.map((v, k) => obj(p.mods, v.n) || fixed && S.modModel(v).per === 'rank' ? '' : '<option value="' + k + '">' + esc(v.n + ' · ' + v.cost + (/^Fights don|(fights|game) can/.test(S.modNote(p, { n: v.n, v: 1 }, x)) ? ' · not in fights yet' : '')) + '</option>').join('') + '</select></label>'
  p.mods.forEach((a, k) => { let md = obj(rules.mods, a.n); if (!md) return; let mm = S.modModel(md); extra += '<div class=modrow><b>' + esc(md.n + ' · ' + md.cost) + '</b>' + (mm.opts.length > 1 ? select('Magnitude', pre + 'mods/' + k + '/v', mm.opts, a.v) : '') + (mm.each ? knob('mod:' + j + ':' + k, a.c || 1, 1) : '') + modPick(a, pre + 'mods/' + k + '/') + btn('Remove', 'removeMod:' + j + ':' + k) + '<p>' + esc(md.d) + '</p>' + idle(S.modNote(p, a, x)) + '</div>' })
  let set = fixed || S.byPicks(x.n)
  return row(p.name ? p.name + ' (' + x.n + ')' : x.n, x.d, x.cost + ' · ' + (c ? c.cost : 0) + ' PP', set ? btn('Remove', 'drop:' + j) : knob('power:' + j, p.r, 1, max), true, extra + (set ? '' : btn('Remove power', 'drop:' + j)), symbolFor(x.n), S.powerNote(x.n, p))
}
// Concealment, Senses, Movement and Immunity are made of what you pick for them, and their rank follows.
const ranksOf = n => n + (n === 1 ? ' rank' : ' ranks'), upper = s => s[0].toUpperCase() + s.slice(1)
function picks(p, j, pre) {
  if (p.n === 'Concealment') return S.HIDE_FROM.map(k => select(k[1], pre + k[0], [[0, 'Not hidden'], ...k[2].map((l, v) => [v + 1, upper(l[0]) + ' · ' + ranksOf(l[1])])], p[k[0]] || 0)).join('')
  let list = S.picksOf(p), of = S.LISTS[p.n]
  return '<label>' + of.head + '<select data-pick="' + j + '"><option value="">' + of.add + '…</option>' + list.filter(s => !s.now).map(s => '<option value="' + s.k + '">' + esc(s.n + ' · ' + ranksOf(s.ranks) + (s.idle ? ' · not in fights yet' : '')) + '</option>').join('') + '</select></label>' +
    list.filter(s => s.now).map(s => '<div class=modrow><b>' + esc(s.n) + '</b>' + (s.most > 1 ? knob('pick:' + j + ':' + s.k, s.now, 1, s.most) : '') + btn('Remove', 'removePick:' + j + ':' + s.k) + '<p>' + esc(s.d) + '</p>' + idle(s.idle) + (s.ask ? textInput(s.ask, pre + s.at) : '') + '</div>').join('')
}
// Precise Attack ignores one thing for each rank, and at four ranks everything.
function preciseSelect(a) {
  let sets = S.preciseSets(a.r || 1)
  return sets.length ? select('What it ignores', 'adv/' + ch.adv.indexOf(a) + '/note', [['', 'Choose'], ...sets], sets.includes(a.note) ? a.note : '') : '<p>It ignores cover and concealment with every attack you make.</p>'
}
// The two modifiers that need one more choice before a fight can use them.
function modPick(a, path) {
  if (a.n === 'Alternate Resistance') return select('Resisted by', path + 'def', [['', 'Choose a defense'], 'Dodge', 'Fortitude', 'Will', 'Toughness'], a.def || '')
  if (a.n === 'Check Required') return select('Roll', path + 'skill', [['', 'Choose a roll'], ...rules.skills.filter(s => !S.SPECIALIZED[s.n]).map(s => s.n), ...ch.spec.filter(s => s.s).map(s => s.n + ': ' + s.s), ...S.ABIL.map(b => b[1])], a.skill || '')
  return ''
}
function catLabel(x) { return x.g || ({ move: 'Movement', sense: 'Senses' }[x.c]) || (x.c ? x.c[0].toUpperCase() + x.c.slice(1) : x.ab.toUpperCase()) }
function catalog() {
  let arr = [rules.skills, rules.advantages, rules.powers, rules.gear][step - 3]
  $('subgroup').innerHTML = '<option value="">All categories</option>' + [...new Set(arr.map(catLabel))].map(g => '<option>' + esc(g) + '</option>').join('')
  $('subgroup').value = sub
  let query = $('lookup').value.trim().toLowerCase()
  let out = arr.map((x, i) => {
    let n = x.n, selected = step === 3 ? ch.sk[n] || obj(ch.spec, n) : step === 4 ? adv(n) : step === 5 ? obj(ch.powers, n) : obj(ch.gear, n)
    if (step === 6 && x.offered === false && !selected) return ''   // staff stopped offering it; whoever has one keeps it
    if (owned && !selected || sub && catLabel(x) !== sub || !(n + ' ' + x.d + ' ' + catLabel(x)).toLowerCase().includes(query)) return ''
    if ((step === 4 || step === 5) && S.PARKED[n] && !selected) return row(n, x.d, 'Not available yet', '', false).replace('class="itemrow ', 'class="itemrow parked ')
    if (step === 5) { let mine = ch.powers.filter(p => p.n === n); return mine.length ? mine.map(p => powerRow(x, i, p)).join('') : powerRow(x, i) }
    if (step === 3) {
      if (S.SPECIALIZED[n]) return row(n, x.d, x.ab.toUpperCase(), btn('Add specialty', 'spec:' + i), !!selected, ch.spec.map((a, j) => a.n !== n ? '' : '<div class="specline">' + specialty(a, j) + knob('specRank:' + j, a.r || 0, 0, 20) + ' Total ' + sign(cs.ab[x.ab] + (a.r || 0)) + '</div>').join(''))
      let t = cs.skills.find(s => s.n === n && s.s === undefined)
      return row(n, x.d, x.ab.toUpperCase() + ' · ' + (x.trained ? 'Trained · ' : '') + (x.trained && !t.has ? 'Training required' : 'Total ' + sign(t.total)), knob('skill:' + i, ch.sk[n] || 0), !!selected)
    }
    if (step === 4) {
      let a = adv(n), r = a?.r || 0, eq = n === 'Equipment'
      return row(n, x.d, eq ? 'Automatic minimum ' + Math.ceil(cs.ep.spent / 5) + ' · ' + cs.ep.have + ' EP available' : (r || 1) + ' PP' + (!r && x.ranked ? ' per rank' : ''), x.ranked || eq ? knob('adv:' + i, r, eq ? Math.ceil(cs.ep.spent / 5) : 0, S.advMax(n, cs.pl) || 20) : btn(a ? 'Remove' : 'Add +', 'up:adv:' + i), !!a, a && !eq ? (n === 'Improved Critical' ? select('With which attack', 'adv/' + ch.adv.indexOf(a) + '/atk', [['', 'Choose an attack'], ...cs.attacks.map(k => [k.name, k.name])], a.atk || '') : '') + (n === 'Precise Attack' ? preciseSelect(a) : textInput('Details (optional)', 'adv/' + ch.adv.indexOf(a) + '/note')) : '', '', S.advNote(n, a))
    }
    let hit = cs.attacks.find(a => a.item === n), g = selected ? ch.gear.indexOf(selected) : -1, count = ch.gear.filter(y => y.n === n).length
    return row(n, x.d, x.g + ' · ' + x.ep + ' EP' + (selected ? ' · Equipped' + (count > 1 ? ' ×' + count : '') : ' · +' + Math.max(0, Math.ceil((cs.ep.spent + x.ep - cs.ep.have) / 5)) + ' PP'), btn(selected ? 'Remove' : 'Add +', 'gear:' + i), !!selected,
      selected ? '<div class="pair">' + textInput('Your name for it (optional)', 'gear/' + g + '/note') + (hit ? specSelect('gearSpec/' + n, ch.gearSpec[n], hit.ranged ? 'Ranged Combat' : 'Close Combat') : '') + '</div>' : '')
  }).join('')
  if (step === 6 && !owned && !sub && !query) out += customGear()
  return out ? '<div class="rows">' + out + '</div>' : '<p>No matches. Clear your search or change the filter.</p>'
}
function customGear() {
  return '<div class="itemrow customs' + (ch.custom.length ? ' onfile' : '') + '"><div class="sl"><div><span class="rowSymbol">' + ink('bag') + '</span><b>Something not on the lists</b><p>A car, a hideout, a phone tap or special kit. Staff confirm the price.</p><em>' + ch.custom.reduce((v, c) => v + (+c.ep || 0), 0) + ' EP</em></div>' + btn('Add +', 'addCustom') + '</div>' +
    (ch.custom.length ? '<div class="tune">' + ch.custom.map((c, i) => '<div class="custom">' + textInput('Item', 'custom/' + i + '/n') + '<label>EP<input type=number data-num min=0 max=40 data-path="custom/' + i + '/ep" value="' + (+c.ep || 0) + '"></label>' + textInput('What it is and what it does', 'custom/' + i + '/note') + btn('Remove', 'delCustom:' + i) + '</div>').join('') + '</div>' : '') + '</div>'
}
function motives() {
  const paths = [
    'M12 20C3 14 1 10 3 6Q7 1 12 7Q17 1 21 6C23 10 21 14 12 20ZM6 11h4l2-3 2 6 2-3h2',
    'M12 2v4M4 4l3 3M20 4l-3 3M2 12h5l3 3h5q2-3-2-3l-4-2H6M15 15l5-4q3 0 1 3l-7 6H8l-6-3',
    'M3 9l4-5h10l4 5-9 12ZM3 9h18M7 4l5 17 5-17M9 9l3-5 3 5',
    'M12 3v17M6 21h12M3 6h18M6 6l-4 9h8ZM18 6l-4 9h8ZM2 15q4 6 8 0M14 15q4 6 8 0',
    'M12 2l9 4v6q-1 6-9 10-8-4-9-10V6ZM8 12l3 3 5-6',
    'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z',
    'M8 16l-5-5v6l6 5M16 16l5-5v6l-6 5M12 15a6 6 0 1 0 0-12 6 6 0 1 0 0 12M6 9h12M12 3q-5 6 0 12 5-6 0-12',
    'M14 2L4 14h7l-1 8L21 9h-8Z']
  let active = ch.story.motivation.n
  return '<h3>Motivation</h3><div class=motives role=group aria-label="Motivation">' + rules.motivations.map((m, i) => '<button type=button title="' + esc(m.d) + '" aria-pressed="' + (m.n === active) + '" data-act="motive:' + i + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + (paths[i] || paths[5]) + '"/></svg>' + esc(m.n) + '</button>').join('') + '</div><p class=fact aria-live=polite>' + esc(obj(rules.motivations, active)?.d || 'Choose what drives your character.') + '</p>'
}
function specialty(a, j) {
  let expert = a.n === 'Expertise', r = a.n === 'Ranged Combat'
  let list = expert ? ['Law', 'Medicine', 'Streetwise', 'Science', 'Journalism', 'Occult', 'Engineering', 'History', 'Criminology'] : r ? ['Pistol', 'Bow', 'Rifle', 'Blast', 'Throwing stars'] : ['Unarmed', 'Sword', 'Knife', 'Staff', 'Claws']
  let active = expert ? [] : cs.attacks.filter(t => !t.noRoll && !!t.ranged === r).map(t => t.name)
  let choices = [...new Set([...active, ...list])], v = a.custom || a.s && !choices.includes(a.s) ? '_custom' : a.s
  return '<label>' + (expert ? 'Field of expertise' : 'Attack type') + '<select data-special="' + j + '"><option value="">Choose a specialty…</option>' + choices.map(n => '<option value="' + esc(n) + '" ' + (v === n ? 'selected' : '') + '>' + esc(n) + (active.includes(n) ? ' · on sheet' : '') + '</option>').join('') + '<option value="_custom" ' + (v === '_custom' ? 'selected' : '') + '>Custom…</option></select></label>' + (v === '_custom' ? textInput(expert ? 'Name the field' : 'Name the attack', 'spec/' + j + '/s') : '')
}
// Naming a combat specialty also points the matching attacks at it.
function linkSpecial(j, n) {
  let a = ch.spec[j], r = a.n === 'Ranged Combat', old = a.s
  a.s = n
  if (a.n === 'Expertise') return
  const match = (k, view) => old && k === old || !k && n && view === n
  if (!r && match(ch.unarmed, 'Unarmed')) ch.unarmed = n
  cs.attacks.filter(t => !t.noRoll && !!t.ranged === r).forEach(t => {
    if (t.item && match(ch.gearSpec[t.item], t.name)) ch.gearSpec[t.item] = n
    let p = ch.powers.find(q => q.n === t.power && (q.name || q.n) === t.name)
    if (p && match(p.spec, t.name)) p.spec = n
  })
}
function portrait() {
  return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(ch.story.art) ? '<img class=avatar alt="Character portrait" src="' + ch.story.art + '">' : ''
}
async function upload(file) {
  if (!file || !cur || locked) return
  let url = URL.createObjectURL(file)
  try {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw Error()
    let img = new Image(); img.src = url; await img.decode()
    let canvas = document.createElement('canvas'), scale = Math.min(1, 900 / Math.max(img.width, img.height))
    canvas.width = Math.max(1, Math.round(img.width * scale)); canvas.height = Math.max(1, Math.round(img.height * scale))
    let ctx = canvas.getContext('2d'); ctx.fillStyle = '#20182b'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    ch.story.art = canvas.toDataURL('image/jpeg', .82); save(); render()
  } catch { alertBox('That picture couldn’t be read. Choose a JPG, PNG or WebP file.') } finally { URL.revokeObjectURL(url) }
}

/* ---------- icons ---------- */
function ink(key) {
  const paths = {
    dice: 'M5 3h14l2 2v14l-2 2H5l-2-2V5ZM7 7h1v1H7ZM16 7h1v1h-1ZM12 12h.5v.5H12ZM7 16h1v1H7ZM16 16h1v1h-1Z',
    shield: 'M12 2l9 4v6q-1 6-9 10-8-4-9-10V6ZM8 12l3 3 5-6',
    str: 'M3 17l3-13h6l1 4-4 1v5c6-7 12-2 12 2 0 6-15 6-18 1ZM9 14l-1 2',
    sta: 'M12 21C-6 10 5-1 12 7 19-1 30 10 12 21ZM4 12h5l2-3 2 6 2-3h5',
    agl: 'M3 6h9M1 12h7M4 18h6M13 3l8 9-8 9M10 8l4 4-4 4',
    dex: 'M12 2v6m0 8v6M2 12h6m8 0h6M12 4a8 8 0 100 16 8 8 0 100-16M12 12h.1',
    fgt: 'M5 16V7a2 2 0 014 0v4-6a2 2 0 014 0v6-5a2 2 0 014 0v6-3a2 2 0 014 0v5l-4 7H9l-6-8a2 2 0 013-2l3 3h5l-3-3',
    int: 'M9 18v-2a7 7 0 116 0v2ZM10 21h4M12 17v-6M9 9l3 2 3-2',
    awe: 'M1 12Q12-4 23 12 12 28 1 12ZM12 8a4 4 0 100 8 4 4 0 100-8',
    pre: 'M3 9h5l12-5v16L8 15H3ZM7 15l2 6h3l-2-5M8 9v6',
    power: 'M14 2L4 14h7l-1 8L21 9h-8Z',
    story: 'M3 5Q8 3 12 6q4-3 9-1v15q-4-2-9 1-4-3-9-1ZM12 6v15M6 9l3 1M6 13l3 1M15 10l3-1M15 14l3-1',
    bag: 'M3 7h18v13H3ZM8 7V4h8v3M3 12h7m4 0h7M10 11h4v3h-4Z',
    star: 'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z',
    skill: 'M4 21v-7h4v7ZM10 21V9h4v12ZM16 21V4h4v17Z',
    mask: 'M2 7Q9 9 12 8q3 1 10-1l-2 9q-5 4-8-1-3 5-8 1ZM6 11l3 1m6 0 3-1',
    file: 'M5 2h10l4 4v16H5ZM14 2v5h5M8 11h8M8 15h8M8 19h4',
    control: 'M3 6h4m4 0h10M3 12h11m4 0h3M3 18h6m4 0h8M7 4h4v4H7ZM14 10h4v4h-4ZM9 16h4v4H9Z',
    armor: 'M3 5l5-3q4 8 8 0l5 3-2 6-2-1v11H7V10l-2 1ZM7 14h10M12 7v14',
    supernatural: 'M12 2l2 8 8 2-8 2-2 8-2-8-8-2 8-2ZM5 2v4M3 4h4M19 18v4M17 20h4'
  }
  return '<svg aria-hidden="true" class="sigil" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="' + (paths[key] || paths.star) + '"/></svg>'
}
function navIcon(i) { return ink(['dice', 'str', 'shield', 'skill', 'star', 'power', 'bag', 'story', 'mask', 'file'][i]) }
function symbolFor(n) {
  let item = obj([[], [], [], rules.skills, rules.advantages, rules.powers, rules.gear][step] || [], n) || {}
  let k = item.g || item.c || item.ab
  return ({ 'Close weapons': 'fgt', 'Bows & thrown weapons': 'dex', Guns: 'dex', Shields: 'shield', Armor: 'armor', Tools: 'bag', combat: 'fgt', fortune: 'dice', skill: 'skill', attack: 'power', defense: 'shield', move: 'agl', sense: 'awe', general: 'star' })[k] || k || 'star'
}

/* ---------- steps ---------- */
function budgetCards() {
  const g = ch.pp.mode === 'gamble', roll = ch.pp.roll
  function option(action, icon, name, big, subline, active) { return '<button type="button" class="bid" data-act="' + action + '" aria-pressed="' + active + '" ' + (roll && !active ? 'disabled' : '') + '>' + ink(icon) + '<span>' + name + '</span><strong>' + big + '</strong><span>' + subline + '</span><i>' + (active ? '✓ Selected' : 'Choose ' + name) + '</i></button>' }
  const mid = rules.safe, LO = rules.gamble + 2, HI = rules.gamble + 20
  let hist = Array.from({ length: 19 }, (_, i) => { let p = 10 - Math.abs(9 - i); return '<i class="' + (roll?.total === LO + i ? 'myroll' : '') + '" style="height:' + p * 10 + '%" title="' + (LO + i) + ' PP · ' + p + '%"></i>' }).join('')
  return '<div class="bids">' + option('safe', 'shield', 'Safe', mid + ' PP', 'A fixed budget from the start.', ch.pp.mode === 'safe') + option('gamble', 'dice', 'Gamble', roll ? roll.total + ' PP' : (rules.gamble + 2) + '–' + (rules.gamble + 20) + ' PP', roll ? 'Rolled. It stays with this character.' : g ? 'Selected. Press Roll Dice below when ready.' : 'Choose first, then roll 2d10 + ' + rules.gamble + '.', g) + '</div>' +
    (g ? throwPanel(roll) : '') +
    part('01', 'The odds') + '<p>Both choices average ' + mid + ' points. The roll changes your budget. Your power level stays at ' + cs.pl + '.' + (cs.earned ? ' The ' + pts(cs.earned) + ' you’ve earned ' + (cs.earned === 1 ? 'is' : 'are') + ' added to either one.' : '') + '</p><div class="odds"><div class="hist" role="img" aria-label="Gamble probability peaks at ' + mid + ' points with a 10 percent chance. Each extreme has a one percent chance.' + (roll ? ' Yours is ' + roll.total + '.' : '') + '">' + hist + '</div><div class="scale"><span>' + LO + ' PP</span><b>' + mid + ' PP</b><span>' + HI + ' PP</span></div><div class="trio"><div><b>45%</b> below ' + mid + '</div><div><b>10%</b> exactly ' + mid + '</div><div><b>45%</b> above ' + mid + '</div></div></div>'
}
function abilitiesPanel() {
  let impact = ['Unarmed damage', 'Toughness & Fortitude', 'Dodge & initiative', 'Ranged attacks', 'Parry & close attacks', 'Investigation & technology', 'Will & perception', 'Persuasion & deception']
  return '<div class="statdeck">' + S.ABIL.map(([k, n], i) => '<div class="statcard ' + (ch.ab[k] ? 'invested' : '') + '"><div class="statname">' + ink(k) + '<b>' + n + '</b><small>' + k + '</small></div><p>' + impact[i] + '</p><div class="sl">' + knob('ab:' + k, ch.ab[k] || 0, -5, 12) + '<em>' + (ch.ab[k] || 0) * 2 + ' PP</em></div><div class="effective">Effective ' + sign(cs.ab[k]) + (cs.ab[k] !== (ch.ab[k] || 0) ? ' · modified' : '') + '</div></div>').join('') + '</div>' + part('01', 'Unarmed combat') + specSelect('unarmed', ch.unarmed, 'Close Combat') + '<p class="fileHint">Add a Close Combat specialty in Skills to improve a specific attack.</p>'
}
function caps() {
  const cap = cs.pl * 2, d = cs.defs, t = d.tough + cs.bullets
  return '<div class="capBars">' + [['Dodge', d.dodge, 'Toughness', t], ['Parry', d.parry, 'Toughness', t], ['Fortitude', d.fort, 'Will', d.will]].map(([a, x, b, y]) => {
    const used = x + y, first = Math.max(0, Math.min(cap, x)), fill = Math.max(0, Math.min(cap, used)), room = cap - used
    return '<div class="' + (room < 0 ? 'over' : room ? '' : 'full') + '"><p><b>' + a + ' ' + x + ' + ' + b + ' ' + y + '</b><span>' + (room < 0 ? -room + ' over' : room ? room + ' left' : 'Full') + '</span></p><div class="cells" aria-hidden="true" style="grid-template-columns:repeat(' + cap + ',minmax(0,1fr))">' + Array.from({ length: cap }, (_, i) => '<i' + (i < Math.min(first, fill) ? ' class="a"' : i < fill ? ' class="b"' : '') + '></i>').join('') + '</div></div>'
  }).join('') + (cs.bullets ? '<small>Toughness here includes your vest’s ' + cs.bullets + ' against bullets.</small>' : '') + '</div>'
}
function defensesPanel() {
  return part('01', 'Defense ranks') + '<div class="defRows">' + S.DEFS.map(([k, n, b], i) => row(n, ['Evade ranged attacks', 'Block close attacks', 'Resist physical effects', 'Resist damage', 'Resist mental effects'][i] + ' · ' + b.toUpperCase() + ' ' + sign(cs.ab[b]), (ch.def[k] || 0) + ' PP · total ' + sign(cs.defs[k]), k === 'tough' ? '<small>Automatic</small>' : knob('def:' + k, ch.def[k] || 0, 0, 15), false, '', b)).join('') + '</div>' + part('02', 'Your limits') + caps() + btn('Choose armor →', 'step:6') + ' ' + btn('Browse powers →', 'step:5')
}
function chip(value, label) { return '<div><b>' + esc(value) + '</b>' + esc(label) + '</div>' }
function counterStrip() {
  let items = {
    3: [chip(cs.skRanks, 'Ranks'), chip(cs.spent.sk, 'PP spent'), chip(cs.skills.filter(x => x.r).length, 'Skills')],
    4: [chip(ch.adv.length, 'Advantages'), chip(cs.spent.adv, 'PP spent'), chip(ch.adv.filter(a => a.r > 1).length, 'Multi-rank')],
    5: [chip(ch.powers.length, 'Powers'), chip(cs.spent.pw, 'PP spent'), chip(ch.powers.reduce((a, p) => a + p.mods.length, 0), 'Modifiers')],
    6: [chip(cs.ep.spent, 'EP used'), chip(cs.ep.have - cs.ep.spent, 'EP free'), chip(adv('Equipment')?.r || 0, 'PP invested')]
  }
  if (!items[step]) return ''
  let free = cs.ep.have - cs.ep.spent
  let note = step === 3 ? (cs.skRanks % 2 ? 'Your next skill rank is already paid for.' : 'The next point buys two ranks.') : step === 4 ? 'Choose a category or search by what you want to do.' : step === 5 ? 'Open Power details for a preview. Add a power to customize it.' : free ? 'You can spend another ' + free + ' EP without increasing your budget.' : 'Your next item will add Equipment ranks automatically.'
  return '<div class="trio">' + items[step].join('') + '</div><p class="guideNote">' + note + '</p>'
}
function detailPower(x) {
  const m = S.powerModel(x), desc = rankInfo(x.n, 1)
  return '<details class="moreInfo"><summary>Power details</summary><div class="facts">' + Object.entries(x.dl || {}).map(([k, v]) => bill(k, v)).join('') + '</div>' + (desc && m.kind === 'rank' ? '<p><b>At rank 1</b> ' + esc(desc) + '</p>' : '') + '</details>'
}
function some(list, n = innerHeight < 960 ? 3 : 6) { return list.slice(0, n).join('') + (list.length > n ? '<p>And ' + (list.length - n) + ' more on your sheet.</p>' : '') }
function sideContext() {
  let content = ['<p>Start with abilities, or pick a signature power and build around it.</p>' + btn('Explore powers →', 'step:5'),
    some(cs.attacks.map(a => bill(a.name, (a.noRoll ? 'No roll' : sign(a.bonus) + ' to hit') + (a.dc ? ' · DC ' + a.dc : ' · rank ' + a.effRank)))),
    '',
    some(cs.skills.filter(x => x.r).map(x => bill(x.n + (x.s ? ' · ' + x.s : ''), sign(x.total)))),
    some(ch.adv.map(x => bill(x.n, (x.r || 1) + ' PP'))),
    some(cs.powers.map(x => bill(x.pw.name || x.pw.n, x.cost + ' PP'))),
    some(ch.gear.map(x => bill(x.note || x.n, (obj(rules.gear, x.n)?.ep || 0) + ' EP')).concat(ch.custom.map(c => bill(c.n || 'Unnamed item', (+c.ep || 0) + ' EP')))),
    bill('Motivation', ch.story.motivation.n || 'Choose one') + some(ch.story.complications.map(x => bill('Complication', x.n)), 4)][step]
  if (step === 2) return ''
  return '<div class="sideContext"><small>' + ['First move', 'Combat preview', '', 'Skill bonuses', 'Your advantages', 'Your powers', 'Loadout', 'Story threads'][step] + '</small>' + (content || '<p>Your selections will appear here.</p>') + '</div>'
}
function stepBanner() {
  let title = ['Choose your budget', 'Abilities', 'Defenses', 'Skills', 'Advantages', 'Powers', 'Gear', 'Story', 'Profile', 'Character sheet'][step]
  return '<div class="ribbon">' + navIcon(step) + '<div><small>' + (step === 9 ? 'Review' : 'Step 0' + (step + 1) + ' / 09') + '</small><h3>' + title + '</h3></div></div><p>' + esc(tags[step]) + '</p>' + counterStrip()
}
function storyPanel() {
  let lead = ch.story.motivation.n, list = ch.story.complications
  return '<div class="storyLead"><small>Your character’s dilemma</small><p>' + esc(lead ? ('Driven by ' + lead.toLowerCase() + (list.length ? ', they must contend with ' + list.map(x => x.n.toLowerCase()).join(', ') + '.' : '. What gets in the way?')) : 'What would make them risk their life?') + '</p></div>' + story().replace('<h3>Motivation</h3>', part('01', 'Motivation')).replace('<h3>Complications</h3>', part('02', 'Complications') + '<p>Add as many as fit. Describe how each could change a scene.</p>')
}
function finalPanel() {
  return '<div class="proof"><div class="sheetFace">' + (portrait() || ink('mask')) + '<div><small>Anthology RP &nbsp; • &nbsp; Mutants</small><h3>' + esc(ch.id.hero || ch.id.name || 'Unnamed character') + '</h3><p>' + esc([ch.id.hero && ch.id.name, ch.id.group, ch.id.identity === 'public' ? 'Public identity' : 'Secret identity'].filter(Boolean).join(' · ')) + '</p>' + (locked ? '' : btn('Edit profile', 'step:8')) + '</div></div>' +
    statusBox() + '<h3>Checks</h3>' + issues() + cs.issues.filter(i => i.key === 'fights').map(i => '<p class="nofight">' + esc(i.msg) + '</p>').join('') + caps() +
    '<div class="sheet-tools">' + btn('Print or save as PDF', 'print', 'yes') + btn('Copy as text', 'copy') + btn('Download a copy', 'download') + '</div>' +
    '<div class="sheets"><div class="pages">' + sheetPages().replace('<section class="page" aria-label="Sheet, page 1">', '$&' + (cur ? '<div class="stamp st-' + cur.status + '" aria-hidden="true">' + STATUS[cur.status] + '</div>' : '')) + '</div></div></div>'
}
function quickInfo() {
  let csn = step === 3 ? 'skill' : step === 4 ? 'advantage' : step === 5 ? 'power' : 'item'
  let count = $('choices').querySelectorAll('.itemrow:not(.customs)').length
  $('lookup').placeholder = step === 4 ? 'Find an advantage or effect…' : step === 6 ? 'Find gear or an effect…' : 'Find a ' + csn + ' or effect…'
  $('owned').textContent = owned ? 'Show all' : 'Selected only'
  $('owned').setAttribute('aria-pressed', String(owned))
  $('filterCount').textContent = count + ' ' + csn + (count === 1 ? '' : 's')
}
function enhance() {
  $('choices').querySelectorAll('.statcard').forEach(el => el.querySelectorAll('button').forEach(b => b.setAttribute('aria-label', (b.textContent === '+' ? 'Increase ' : 'Decrease ') + el.querySelector('b').textContent)))
  $('choices').querySelectorAll('.itemrow').forEach(el => {
    let n = el.querySelector('.sl b')?.textContent, c = el.querySelector('.knob')
    el.querySelectorAll('.sl button').forEach(b => { if (!b.closest('.knob')) b.setAttribute('aria-label', b.textContent + ' ' + n) })
    if (c) c.querySelectorAll('button').forEach(b => b.setAttribute('aria-label', (b.textContent === '+' ? 'Increase ' : 'Decrease ') + n))
  })
  if (step >= 3 && step <= 6) quickInfo()
}

/* ---------- the Gamble: the server rolls, the dice act it out ---------- */
function faceDie(v, i) {
  return '<div class="tenDie d' + i + '"><svg viewBox="0 0 120 126" aria-hidden="true"><path d="M60 4L108 30 117 74 85 111 60 122 35 111 3 74 12 30Z" fill="var(--edge)" stroke="#0c071a" stroke-width="5"/><path d="M60 4L23 48 3 74 12 30ZM60 4L97 48 117 74 108 30Z" fill="var(--light)"/><path d="M3 74L23 48 60 102 35 111ZM117 74L97 48 60 102 85 111Z" fill="var(--mid)"/><path d="M60 4L97 48 60 102 23 48Z" fill="var(--face)"/><path d="M12 30L23 48 60 4 97 48 108 30M3 74L23 48 60 102 97 48 117 74M35 111L60 102 85 111M60 102V122" fill="none" stroke="#271333" stroke-width="2.5"/></svg><strong>' + v + '</strong></div>'
}
function throwPanel(r) {
  let delta = r ? r.total - rules.safe : 0
  let verdict = !r ? 'Ready to roll?' : r.total === rules.gamble + 20 ? 'Maximum roll!' : r.total === rules.gamble + 2 ? 'Against the odds' : delta > 0 ? 'Above the line!' : delta === 0 ? 'Right on the money' : 'Underdog origin'
  return '<div id="diceStage" class="' + (r ? 'settled' : 'ready') + '"><div class="rollLabel">MUTANTS &nbsp; / &nbsp; ' + (r ? 'ROLLED · KEPT' : 'AWAITING YOUR ROLL') + '</div><h3 id="verdict">' + verdict + '</h3><div class="dicePair" aria-hidden="true">' + faceDie(r ? r.a : '?', 0) + faceDie(r ? r.b : '?', 1) + '</div><div id="sumline">' + (r ? rules.gamble + ' + ' + r.a + ' + ' + r.b : rules.gamble + ' + 2d10') + '</div><div id="sumtotal" aria-live="polite">' + (r ? r.total + ' PP' : (rules.gamble + 2) + '–' + (rules.gamble + 20) + ' PP') + '</div><div id="rollfoot">' +
    (r ? '<b>' + (delta === 0 ? 'Same budget as Safe' : Math.abs(delta) + ' PP ' + (delta > 0 ? 'above' : 'below') + ' Safe') + '</b><p>Kept on your account. Power Level stays at ' + cs.pl + '.</p>' :
      '<p>No dice rolled yet. You can still choose Safe.<br>The roll happens once, on our side, and stays with this character. No rerolls.</p>' + (locked ? '' : btn('Roll Dice', 'roll', 'yes') + '<button type="button" id="clacks" aria-pressed="false">Sound off</button>')) + '</div></div>'
}
function rollOnce(b) {
  if (ch.pp.mode !== 'gamble' || ch.pp.roll || locked) return
  if (!b.dataset.sure) {
    b.dataset.sure = '1'; b.textContent = 'Sure? Click to roll'
    setTimeout(() => { if (b.isConnected && !b.disabled) { delete b.dataset.sure; b.textContent = 'Roll Dice' } }, 5000)
    return
  }
  let stage = $('diceStage'), dice = null, failed = null, id = cur.id
  let sound
  if ($('clacks').getAttribute('aria-pressed') === 'true' && window.AudioContext) try { sound = new window.AudioContext() } catch {}
  function note(hz, duration = .04) {
    if (!sound) return
    let src = sound.createOscillator(), gain = sound.createGain(), t = sound.currentTime
    src.frequency.value = hz; gain.gain.setValueAtTime(.07, t); gain.gain.exponentialRampToValueAtTime(.0001, t + duration)
    src.connect(gain); gain.connect(sound.destination); src.start(t); src.stop(t + duration)
  }
  flush().then(() => api('POST', '/api/characters/' + encodeURIComponent(id) + '/roll')).then(r => {
    let roll = r.data && r.data.roll
    if (roll) { ch.pp.mode = 'gamble'; ch.pp.roll = roll; dice = [roll.a, roll.b] }
    else failed = r.data.error || 'The roll didn’t go through. Try again.'
  }).catch(() => { failed = 'The roll didn’t go through. Try again.' })
  let immediate = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  let start = performance.now(), firstAt = 0, secondAt = 0, last = 0
  stage.className = 'rolling'
  $('verdict').textContent = 'Rolling…'
  $('rollfoot').innerHTML = '<p>Rolling both dice…</p>'
  $('sumtotal').textContent = rules.gamble + ' + ? + ?'
  $('sumline').textContent = 'Starting budget'
  $('choices').querySelectorAll('.bid').forEach(x => x.disabled = true)
  let ds = [...stage.querySelectorAll('.tenDie')]
  function land(i) { ds[i].querySelector('strong').textContent = dice[i]; ds[i].classList.add('landed'); note(115, .21) }
  function spin() {
    let t = performance.now() - start
    if ($('diceStage') !== stage || !cur || cur.id !== id) { sound?.close(); return }
    if (failed) { sound?.close(); render(); alertBox(failed); return }
    if (dice && (immediate || secondAt && t >= secondAt + 420)) {
      render()
      let final = $('diceStage')
      if (!immediate) { final.classList.add('burst'); note(523, .45); setTimeout(() => note(659, .36), 90); setTimeout(() => note(784, .54), 180) }
      final.setAttribute('tabindex', '-1'); final.focus({ preventScroll: true })
      if (sound) setTimeout(() => sound.close(), 900)
      return
    }
    if (t - last > 72) { ds.forEach(d => { if (!d.classList.contains('landed')) d.querySelector('strong').textContent = 1 + Math.floor(Math.random() * 10) }); last = t; if (!secondAt) note(200 + Math.random() * 165) }
    if (dice && !firstAt && t >= 940) { firstAt = t; land(0); $('sumtotal').textContent = (rules.gamble + dice[0]) + ' + ?'; $('sumline').textContent = rules.gamble + ' + ' + dice[0] + ' + ?' }
    if (dice && firstAt && !secondAt && t >= Math.max(1780, firstAt + 600)) { secondAt = t; land(1); $('sumline').textContent = rules.gamble + ' + ' + dice.join(' + '); $('sumtotal').textContent = (rules.gamble + dice[0] + dice[1]) + ' PP' }
    requestAnimationFrame(spin)
  }
  spin()
}

/* ---------- the receipt and the checks ---------- */
function totals() { return costs.map((k, i) => k ? bill(types[i], cs.spent[k] + ' PP').replace('class=bill', 'class="bill' + (i === step ? ' on' : '') + '"') : '').join('') + bill('Gear', cs.ep.spent + ' / ' + cs.ep.have + ' EP').replace('class=bill', 'class="bill' + (step === 6 ? ' on' : '') + '"') }
// What each step has cost so far, shown beside it in the step list.
function stepTag(i) { return i === 0 ? (ch.pp.mode === 'gamble' && !ch.pp.roll ? '' : cs.budget + ' PP') : costs[i] ? cs.spent[costs[i]] + ' PP' : i === 6 && cs.ep.spent ? cs.ep.spent + ' EP' : '' }
function defenses() { return S.DEFS.map(([k, n]) => bill(n, sign(cs.defs[k]))).join('') + bill('Initiative', sign(cs.init)) }
function visibleIssues() { return cs.issues.filter(x => x.lvl !== 'warn' && !((x.key === 'name' || x.key === 'parked') && cur && ['approved', 'retired', 'dead'].includes(cur.status)) && (step >= 8 || !(x.step === 'who' || x.msg.includes('Describe your mutation')))) }
function issueStep(x) { return x.msg.includes('Describe your mutation') ? 8 : { who: 8, points: 0, abil: 1, def: 2, skills: 3, adv: 4, powers: 5, gear: 6, story: 7 }[x.step] ?? 9 }
function issues(max) {
  let list = visibleIssues(), shown = max ? list.slice(0, max) : list
  return shown.map(x => btn(esc(x.msg), 'step:' + issueStep(x), x.lvl === 'err' ? 'danger' : '')).join('') + (list.length > shown.length ? btn('And ' + (list.length - shown.length) + ' more →', 'step:9') : '') || '<p>No outstanding checks.</p>'
}
function summary() {
  $('progress').innerHTML = '<strong class="' + (cs.left < 0 ? 'danger' : '') + '">' + cs.left + ' PP left</strong><meter min=0 max=' + cs.budget + ' value=' + Math.max(0, cs.spent.total) + '></meter><b>' + cs.spent.total + ' / ' + cs.budget + ' PP</b>' + (ch.pp.mode === 'gamble' && !ch.pp.roll ? '<span class="hint">Counting on ' + cs.budget + ' until you roll</span>' : '') + btn('Review (' + visibleIssues().length + ')', 'step:9')
  let head = '<div class="stt st-' + cur.status + '">' + STATUS[cur.status] + (cur.mine ? '' : ' · ' + esc((cur.owner && cur.owner.name) || 'another player')) + '</div>'
  $('receipt').innerHTML = head + (step === 8 ? liveProfile() : '<small>Live sheet &nbsp; / &nbsp; PL ' + cs.pl + '</small><h3 class=nm>' + esc(ch.id.hero || ch.id.name || 'New character') + '</h3>' + (step < 8 ? sideContext() : '') + '<div class="twoBills">' + totals() + '</div>' + '<div class="minis" aria-label="Defenses">' + [['dodge', 'DOD'], ['parry', 'PAR'], ['fort', 'FOR'], ['tough', 'TOU'], ['will', 'WIL']].map(([k, n]) => '<div><b>' + sign(cs.defs[k]) + '</b><small>' + n + '</small></div>').join('') + '<div><b>' + sign(cs.init) + '</b><small>INI</small></div></div>') + (step === 9 ? '' : '<h3 class=chk>Checks</h3>' + issues(innerHeight < 960 ? 1 : 3))
}
function showChoices() {
  $('choices').innerHTML = step === 0 ? budgetCards() : step === 1 ? abilitiesPanel() : step === 2 ? defensesPanel() : step < 7 ? catalog() : step === 7 ? storyPanel() : step === 8 ? profile() : finalPanel()
  enhance(); lockStage()
}
// A sheet you can only read: switch off everything that would change it.
function lockStage() {
  if (!locked) return
  const free = /^(step|print|copy|download)/
  $('choices').querySelectorAll('input,select,textarea,button').forEach(x => {
    if (x.closest('.keep') || x.dataset.cue != null || x.tagName === 'BUTTON' && free.test(x.dataset.act || '')) return
    if (x.tagName === 'SUMMARY') return
    x.disabled = true
  })
}
function render() {
  calc(); summary()
  $('steps').innerHTML = types.slice(0, 9).map((s, i) => '<button type=button data-act="step:' + i + '"' + (i === step ? ' class="active" aria-current="step"' : '') + '><span>' + String(i + 1).padStart(2, '0') + ' · ' + s + '</span><em>' + stepTag(i) + '</em></button>' + (i === step && step < 8 ? '<div class="stepCtx">' + sideContext() + '</div>' : '')).join('')
  $('lead').innerHTML = stepBanner()
  $('builder').dataset.page = step
  $('picker').hidden = step < 3 || step > 6; $('owned').className = owned ? 'yes' : ''
  showChoices()
  requestAnimationFrame(() => document.querySelectorAll('#choices textarea').forEach(fitWriting))
  $('pager').innerHTML = (step ? btn('← ' + types[step - 1], 'step:' + (step - 1)) : '<span></span>') + (step < 9 ? btn(types[step + 1] + ' →', 'step:' + (step + 1), 'yes') : btn('Print or save as PDF', 'print', 'yes'))
  if (window.SMUDGE) SMUDGE.update({ id: cur.id, step, rules, cs, locked: locked || cur.mine === false })
}
// On a wide screen the paper scrolls inside the window; on a phone the page itself scrolls.
function box() { let s = document.querySelector('#studio .sheet'); return s && getComputedStyle(s).overflowY === 'auto' ? s : null }
function scrollTop() { let s = box(); if (s) s.scrollTop = 0; scrollTo(0, 0) }
function nudge(d) { let s = box(); if (s) s.scrollTop += d; else scrollBy(0, d) }
function go(s) {
  step = s; sub = ''; owned = false; $('lookup').value = ''; render(); scrollTop()
  try { history.replaceState(null, '', location.pathname + location.search + '#' + IDS[step]) } catch {}
}
function addPower(i) {
  let x = rules.powers[i], m = S.powerModel(x)
  let p = { id: uid(), n: x.n, name: '', r: defaultRank(x), mods: [], look: '' }
  if (m.kind === 'total') p.tot = m.totals[0]
  if (m.prMax) p.pr = m.prMin
  if (m.kind === 'form') { p.formPts = 0; p.act = 'move' }
  S.firstPicks(p)
  ch.powers.push(p)
  return p
}

/* ---------- the printable sheet ---------- */
function sheetMast(c, big) {
  let id = ch.id, name = id.hero || id.name || 'Unnamed', sb = []
  if (id.hero && id.name) sb.push(esc(id.name))
  sb.push(id.identity === 'public' ? 'Public identity' : 'Secret identity')
  if (id.player) sb.push('Played by ' + esc(id.player))
  return '<header class="mast' + (big ? '' : ' small') + '"><div><b class="nm">' + esc(name) + '</b>' + (big ? '<span class="sub">' + sb.join(' &middot; ') + '</span>' : '') + '</div>' +
    '<div class="brand"><small>Anthology</small>Mutants' + (big ? '<span>Power level ' + c.pl + ' &middot; ' + c.budget + ' points</span>' : '') + '</div></header>'
}
function statCell(label, v, base) { return '<div class="stat"><small>' + label + '</small><b>' + v + '</b>' + (base != null && base !== v ? '<i>' + base + ' without powers</i>' : '') + '</div>' }
function attackRows(max) {
  return cs.attacks.slice(0, max).map(a => {
    let eff = (a.eff === a.name ? '' : a.eff + ' ') + a.effRank + (a.str && a.r ? ' (Str ' + cs.ab.str + ' + ' + a.r + ')' : '')
    return '<tr><td><b>' + esc(a.name) + '</b></td><td class="r">' + (a.noRoll ? 'No roll' : sgn(a.bonus)) + '</td><td>' + esc(eff) + '</td><td class="r">' + (a.dc ? esc(a.resist) + ' DC ' + a.dc : '') + '</td></tr>'
  }).join('')
}
function sheetPages() {
  let id = ch.id, c = cs, st = ch.story
  let facts = [['Gender', id.gender], ['Age', id.age], ['Height', id.height], ['Weight', id.weight], ['Eyes', id.eyes], ['Hair', id.hair], ['Group', id.group], ['Base', id.base]].filter(f => String(f[1] || '').trim())
  let p1 = '<section class="page" aria-label="Sheet, page 1">' + sheetMast(c, true) +
    (facts.length ? '<p class="facts">' + facts.map(f => '<span><b>' + f[0] + '</b>' + esc(f[1]) + '</span>').join('') + '</p>' : '') +
    '<div><h4>Abilities <small>' + pts(c.spent.ab) + '</small></h4><div class="stats eight">' + S.ABIL.map(a => statCell(a[1], c.ab[a[0]], c.base[a[0]])).join('') + '</div></div>' +
    '<div><h4>Defenses <small>' + pts(c.spent.def) + '</small></h4><div class="stats six">' + [['dodge', 'Dodge'], ['parry', 'Parry'], ['fort', 'Fortitude'], ['tough', 'Toughness'], ['will', 'Will']].map(d => statCell(d[1], c.defs[d[0]])).join('') + statCell('Initiative', sgn(c.init)) + '</div>' +
    (c.toughNotes.length ? '<p class="small-note">' + esc(c.toughNotes.join(' ')) + '</p>' : '') + '</div>' +
    '<div><h4>Attacks</h4><table class="tbl atk"><colgroup><col class="nm"><col class="n"><col><col class="dc"></colgroup><thead><tr><th>Attack</th><th class="r">To hit</th><th>Effect</th><th class="r">Resisted by</th></tr></thead><tbody>' + attackRows(8) + '</tbody></table></div>' +
    '<div class="grow"><h4>Powers <small>' + pts(c.spent.pw) + '</small></h4>' + (c.powers.length ? '<ul class="pw">' + c.powers.map(p => '<li><div class="pwh"><b>' + esc(p.pw.name || p.pw.n) + '</b><span>' + pts(p.cost) + '</span></div><p>' + esc(S.powerLine(p, rules)) + '</p>' + (p.pw.look ? '<p class="look">' + esc(p.pw.look) + '</p>' : '') + '</li>').join('') + '</ul>' : '<p class="none">No powers yet.</p>') + '</div>' +
    '<footer class="tally">' + [['Abilities', c.spent.ab], ['Defenses', c.spent.def], ['Skills', c.spent.sk], ['Advantages', c.spent.adv], ['Powers', c.spent.pw]].map(x => '<span>' + x[0] + '<b>' + x[1] + '</b></span>').join('') + '<span class="tot">Spent<b>' + c.spent.total + ' / ' + c.budget + '</b></span></footer></section>'
  let rows = '', trainedOnly = false
  rules.skills.forEach(s => {
    let abl = s.ab.toUpperCase()
    if (S.SPECIALIZED[s.n]) {
      let subs = c.skills.filter(x => x.n === s.n && x.s !== undefined)
      rows += '<tr class="grp' + (subs.length ? '' : ' nil') + '"><td>' + esc(s.n) + '</td><td class="r">' + abl + ' ' + c.ab[s.ab] + '</td><td></td><td class="r tt">' + (subs.length ? '' : '&mdash;') + '</td></tr>'
      subs.forEach(x => { rows += '<tr class="sub"><td>' + esc(x.s || '(not named yet)') + '</td><td></td><td class="r">' + x.r + (x.other ? ' +' + x.other : '') + '</td><td class="r tt">' + sgn(x.total) + '</td></tr>' })
    } else {
      let x = c.skills.find(y => y.n === s.n && y.s === undefined), usable = x.r > 0 || !s.trained
      if (s.trained) trainedOnly = true
      rows += '<tr' + (x.has ? '' : ' class="nil"') + '><td>' + esc(s.n) + (s.trained ? '<span class="trn" title="Needs ranks to use">&dagger;</span>' : '') + '</td><td class="r">' + abl + ' ' + x.abv + '</td><td class="r">' + (x.r ? x.r + (x.other ? ' +' + x.other : '') : x.other ? '+' + x.other : '') + '</td><td class="r tt">' + (usable ? sgn(x.total) : '&mdash;') + '</td></tr>'
    }
  })
  let p2 = '<section class="page" aria-label="Sheet, page 2">' + sheetMast(c, false) + '<div class="two"><div>' +
    '<div><h4>Skills <small>' + pts(c.spent.sk) + '</small></h4><table class="tbl skills"><colgroup><col><col class="ab"><col class="rk"><col class="tt"></colgroup><thead><tr><th>Skill</th><th class="r">Ability</th><th class="r">Ranks</th><th class="r">Total</th></tr></thead><tbody>' + rows + '</tbody></table>' +
    (trainedOnly ? '<p class="foot">&dagger; Can&rsquo;t be used at all without ranks.</p>' : '') + '</div></div><div>' +
    '<div><h4>Advantages <small>' + pts(c.spent.adv) + '</small></h4>' + (ch.adv.length ? '<ul class="adv">' + ch.adv.map(a => { let cat = obj(rules.advantages, a.n) || {}; return '<li><b>' + esc(a.n) + (cat.ranked ? ' ' + (a.r || 1) : '') + '</b>' + (a.note ? ' <span>' + esc(a.note) + '</span>' : '') + '</li>' }).join('') + '</ul>' : '<p class="none">None.</p>') + '</div>' +
    '<div><h4>Motivation &amp; complications</h4>' + (st.motivation.n || st.complications.length ? '<ul class="lines">' + (st.motivation.n ? '<li><b>' + esc(st.motivation.n) + '.</b> <span>' + esc(st.motivation.note || '') + '</span></li>' : '') + st.complications.map(x => '<li><b>' + esc(x.n) + '.</b> <span>' + esc(x.note || '') + '</span></li>').join('') + '</ul>' : '<p class="none">None yet.</p>') + '</div>' +
    '<div><h4>Gear' + (c.ep.have ? ' <small>' + c.ep.spent + ' of ' + c.ep.have + ' equipment points</small>' : '') + '</h4>' + (ch.gear.length || ch.custom.length ? '<table class="tbl gear"><colgroup><col><col class="ep"></colgroup><tbody>' +
      ch.gear.map(g => { let it = obj(rules.gear, g.n) || {}; return '<tr><td><b>' + esc(g.note || g.n) + '</b>' + (g.note ? ' (' + esc(g.n) + ')' : '') + '<small>' + esc(it.d || '') + '</small></td><td class="r">' + (it.ep || 0) + '</td></tr>' }).join('') +
      ch.custom.map(x => '<tr><td><b>' + esc(x.n || 'Unnamed') + '</b>' + (x.note ? '<small>' + esc(x.note) + '</small>' : '') + '</td><td class="r">' + (x.ep || 0) + '</td></tr>').join('') + '</tbody></table>' : '<p class="none">None.</p>') + '</div>' +
    (ch.notes ? '<div><h4>Notes</h4><p class="prose">' + esc(ch.notes) + '</p></div>' : '') + '</div></div></section>'
  let q = (label, v) => v ? '<section><h4>' + label + '</h4><p class="prose">' + esc(v) + '</p></section>' : ''
  let shows = { no: 'No. They pass for anyone else on the street.', sometimes: 'Sometimes: when the power is working, or up close.', yes: 'Yes, at a glance.' }[st.shows]
  let body = q('The mutation', st.mutation) + q('Can people tell?', shows) + q('How they look', st.look) + q('Personality', st.personality) +
    (st.people.length ? '<section><h4>People in their life</h4><ul class="lines">' + st.people.map(p => '<li><b>' + esc(p.name || 'Someone') + '</b>' + (p.who ? ' <span>' + esc(p.who) + '</span>' : '') + '</li>').join('') + '</ul></section>' : '') + q('Backstory', st.backstory)
  let p3 = '<section class="page" aria-label="Sheet, page 3: story">' + sheetMast(c, false) + '<div class="story">' + (portrait() ? '<img class="portrait" src="' + ch.story.art + '" alt="">' : '') + (body || '<p class="none">Nothing written yet. It comes from the Profile step.</p>') + '</div></section>'
  return p1 + p2 + p3
}
function plain() {
  let c = cs, id = ch.id, st = ch.story, L = []
  L.push((id.hero || id.name || 'Unnamed') + (id.hero && id.name ? ' (' + id.name + ', ' + (id.identity === 'public' ? 'public identity' : 'secret identity') + ')' : ''))
  L.push('Anthology: Mutants. PL ' + c.pl + ', ' + c.spent.total + '/' + c.budget + ' PP (Abilities ' + c.spent.ab + ', Powers ' + c.spent.pw + ', Advantages ' + c.spent.adv + ', Skills ' + c.spent.sk + ', Defenses ' + c.spent.def + ')')
  if (id.player) L.push('Player: ' + id.player)
  L.push('')
  L.push('ABILITIES: ' + S.ABIL.map(a => a[0].toUpperCase() + ' ' + c.ab[a[0]]).join(', '))
  L.push('DEFENSES: Dodge ' + c.defs.dodge + ', Parry ' + c.defs.parry + ', Fortitude ' + c.defs.fort + ', Toughness ' + c.defs.tough + ', Will ' + c.defs.will)
  L.push('OFFENSE: Initiative ' + sgn(c.init) + '; ' + c.attacks.map(a => a.name + ' ' + (a.noRoll ? '(no roll)' : sgn(a.bonus)) + (a.dc ? ', ' + a.resist + ' DC ' + a.dc : '')).join('; '))
  if (c.powers.length) { L.push('POWERS:'); c.powers.forEach(p => L.push('- ' + (p.pw.name || p.pw.n) + ': ' + S.powerLine(p, rules) + ' [' + p.cost + ' PP]' + (p.pw.look ? ' (' + p.pw.look + ')' : ''))) }
  if (ch.adv.length) L.push('ADVANTAGES: ' + ch.adv.map(a => { let cat = obj(rules.advantages, a.n) || {}; return a.n + (cat.ranked ? ' ' + (a.r || 1) : '') + (a.note ? ' (' + a.note + ')' : '') }).join(', '))
  let sk = c.skills.filter(s => s.r > 0)
  if (sk.length) L.push('SKILLS: ' + sk.map(s => s.n + (s.s ? ': ' + s.s : '') + ' ' + s.r + ' (' + sgn(s.total) + ')').join(', '))
  if (ch.gear.length || ch.custom.length) L.push('GEAR: ' + ch.gear.map(g => g.note ? g.note + ' (' + g.n + ')' : g.n).concat(ch.custom.map(x => x.n)).join(', '))
  L.push('COMPLICATIONS: ' + [st.motivation.n ? 'Motivation: ' + st.motivation.n + (st.motivation.note ? ' (' + st.motivation.note + ')' : '') : ''].concat(st.complications.map(x => x.n + (x.note ? ' (' + x.note + ')' : ''))).filter(Boolean).join('; '))
  if (st.mutation) { L.push(''); L.push('MUTATION: ' + st.mutation) }
  if (st.look) L.push('LOOK: ' + st.look)
  if (st.personality) L.push('PERSONALITY: ' + st.personality)
  if (st.backstory) { L.push(''); L.push('BACKSTORY: ' + st.backstory) }
  return L.join('\n')
}
function copyText(b) {
  let t = plain()
  ;(navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => {
    let o = b.textContent; b.textContent = 'Copied'; setTimeout(() => { b.textContent = o }, 1800)
  }).catch(() => { let ta = document.createElement('textarea'); ta.value = t; ta.rows = 12; b.parentNode.after(ta); ta.select() })
}
function fileName(ext) { return ((ch.id.hero || ch.id.name || 'character').replace(/[^\w\- ]+/g, '').trim() || 'character') + ext }
function download() {
  let url = URL.createObjectURL(new Blob([JSON.stringify(ch, null, 2)], { type: 'application/json' })), a = document.createElement('a')
  a.href = url; a.download = fileName('.json'); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/* ---------- events ---------- */
$('lookup').oninput = showChoices
$('subgroup').onchange = e => { sub = e.target.value; showChoices() }
$('owned').onclick = () => { owned = !owned; render() }
document.addEventListener('input', e => {
  let b = e.target, k = b.dataset.path
  if (!b.closest('#choices')) return
  if (b.tagName === 'TEXTAREA') fitWriting(b)
  if (!k || b.tagName === 'SELECT' || b.type === 'radio' || !cur || locked) return
  let v = b.value
  if (b.dataset.num !== undefined) { if (v === '' || v === '-') return; v = Math.max(+b.min || 0, Math.min(+b.max || 999, Math.round(+v) || 0)) }
  if (k.startsWith('spec/')) linkSpecial(+k.split('/')[1], v); else put(k, v)
  if (k === 'id/first' || k === 'id/last') S.cleanNames(ch.id, false)
  save(); calc(); summary()
  if (k.startsWith('id/') && $('nameHelp')) $('nameHelp').innerHTML = nameHint()
})
// Leaving a name box tidies lazy typing: all small letters or all capitals get proper capitals.
document.addEventListener('focusout', e => {
  let b = e.target, k = b.dataset && b.dataset.path
  if (!cur || locked || !b.closest('#choices') || !['id/first', 'id/last', 'id/hero'].includes(k)) return
  let v = S.tidyName(b.value)
  if (v === b.value) return
  b.value = v; put(k, v); S.cleanNames(ch.id, false)
  save(); calc(); summary()
  if ($('nameHelp')) $('nameHelp').innerHTML = nameHint()
})
document.addEventListener('change', e => {
  let b = e.target, k = b.dataset.path
  if (b.id === 'load-file') return
  if (!b.closest('#choices') || !cur) return
  if (b.id === 'uploadArt') return upload(b.files[0])
  if (locked) return
  if (b.name === 'visibility') { ch.id.identity = b.value; $('identityHelp').textContent = identityHint(); save(); calc(); summary(); return }
  if (b.name === 'shows') { ch.story.shows = b.value; save(); return }
  if (b.dataset.num !== undefined) return render()
  if (b.dataset.special !== undefined) { let j = Number(b.dataset.special); ch.spec[j].custom = b.value === '_custom'; linkSpecial(j, ch.spec[j].custom ? '' : b.value); save(); render(); return }
  if (b.dataset.pick !== undefined) { if (b.value) { S.setPick(ch.powers[b.dataset.pick], b.value, 1); save(); render() } return }
  let hide = k && k.match(/^powers\/(\d+)\/(sight|hear|smell)$/)
  if (hide) { S.setPick(ch.powers[hide[1]], hide[2], +b.value); save(); render(); return }
  if (b.tagName === 'SELECT' && k) { put(k, k.endsWith('/str') ? b.value === 'true' : /\/(tot|pr|v)$/.test(k) ? +b.value : b.value); save(); render(); return }
  if (b.dataset.mod !== undefined && b.value !== '') { let m = rules.mods[b.value]; ch.powers[b.dataset.mod].mods.push({ n: m.n, v: S.modModel(m).opts[0], c: 1, note: '' }); save(); render() }
})
for (const kind of ['dragover', 'dragleave', 'drop']) document.addEventListener(kind, e => {
  let drop = e.target.closest && e.target.closest('.photoDrop'); if (!drop) return; e.preventDefault()
  drop.classList.toggle('hovering', kind === 'dragover')
  if (kind === 'drop') upload(e.dataTransfer.files[0])
})
document.addEventListener('click', e => {
  if (e.target.id === 'clacks') { let on = e.target.getAttribute('aria-pressed') !== 'true'; e.target.setAttribute('aria-pressed', String(on)); e.target.textContent = on ? 'Sound on' : 'Sound off'; return }
  let cue = e.target.closest('[data-cue]')
  if (cue) { let list = suggestions(+cue.dataset.cue); cue.dataset.turn = (+cue.dataset.turn + 1) % list.length; cue.previousElementSibling.textContent = list[cue.dataset.turn]; return }
  let b = e.target.closest('[data-act]'); if (!b || b.disabled) return
  let [a, i, j, k] = b.dataset.act.split(':'), delta = a === 'up' ? 1 : -1, top = b.getBoundingClientRect().top
  // the account
  if (a === 'roster') return roster()
  if (a === 'signout') return flush().then(() => api('POST', '/api/auth/logout')).then(() => { me = { signedIn: false, available: true }; try { history.replaceState(null, '', '/builder') } catch {}; showGate('signin') })
  if (a === 'open') return openChar(i, j)
  if (a === 'printchar') return openChar(i, 'sheet').then(() => setTimeout(() => print(), 300))
  if (a === 'loadout') { location.href = '/loadout?c=' + encodeURIComponent(i); return }
  if (a === 'grow') { location.href = '/grow?c=' + encodeURIComponent(i); return }
  if (a === 'closelevel') return $('levelBox').close()
  if (a === 'askretire') return retireDialog(i)
  if (a === 'sendretire') { e.preventDefault(); return sendRetire(i, b) }
  if (a === 'closedlg') { e.preventDefault(); return $('retireBox').close() }
  if (a === 'unretire') { b.disabled = true; return api('POST', '/api/characters/' + encodeURIComponent(i) + '/retire', { cancel: true }).then(r => roster(r.ok ? 'Request taken back.' : r.data.error)) }
  if (a === 'new') return firstQuestion()
  if (a === 'delchar') { if (!twice(b, 'Click again to delete it for good')) return; return api('DELETE', '/api/characters/' + encodeURIComponent(i)).then(r => roster(r.ok ? 'Deleted.' : r.data.error)) }
  if (a === 'load') return $('load-file').click()
  if (a === 'import-local') { b.disabled = true; return api('POST', '/api/characters', { data: localDraft() }).then(r => { if (r.ok) try { localStorage.removeItem(KEY) } catch {}; created(r) }) }
  if (a === 'discard-local') { if (!twice(b, 'Click again to throw it away')) return; try { localStorage.removeItem(KEY) } catch {}; return roster() }
  if (!cur) return
  if (a === 'step') return go(+i)
  if (a === 'resetFilter') return go(step)
  if (a === 'print') { if (step !== 9) go(9); return setTimeout(() => print(), 50) }
  if (a === 'copy') return copyText(b)
  if (a === 'download') return download()
  if (a === 'submit') return submit(b)
  if (locked) return
  if (a === 'roll') return rollOnce(b)
  if (a === 'safe' || a === 'gamble') { if (ch.pp.roll) return; ch.pp.mode = a }
  if (a === 'removeArt') ch.story.art = ''
  if (a === 'motive') ch.story.motivation.n = rules.motivations[i].n
  if (a === 'add') addPower(i)
  if (a === 'drop') ch.powers.splice(i, 1)
  if (a === 'removeMod') ch.powers[i].mods.splice(j, 1)
  if (a === 'removePick') S.setPick(ch.powers[i], j, 0)
  if (a === 'spec') ch.spec.push({ n: rules.skills[i].n, r: 2, s: '' })
  if (a === 'addPerson') ch.story.people.push({ name: '', who: '' })
  if (a === 'delPerson') ch.story.people.splice(i, 1)
  if (a === 'addCustom') ch.custom.push({ n: '', ep: 1, note: '' })
  if (a === 'delCustom') ch.custom.splice(i, 1)
  if (a === 'trouble') { let n = rules.complications[i].n, x = obj(ch.story.complications, n); if (x) ch.story.complications.splice(ch.story.complications.indexOf(x), 1); else ch.story.complications.push({ n, note: '' }) }
  if (a === 'gear') {
    let n = rules.gear[i].n, x = ch.gear.filter(g => g.n === n).pop()
    if (x) { ch.gear.splice(ch.gear.lastIndexOf(x), 1); if (!obj(ch.gear, n)) delete ch.gearSpec[n] } else ch.gear.push({ n, note: '' })
  }
  if (i === 'ab' || i === 'def') ch[i][j] = (ch[i][j] || 0) + delta
  if (i === 'mod') ch.powers[j].mods[k].c = (ch.powers[j].mods[k].c || 1) + delta
  if (i === 'pick') { let p = ch.powers[j]; S.setPick(p, k, (p[S.LISTS[p.n].at][k] || 0) + delta) }
  if (i === 'power') { let p = ch.powers[j], steps = R[p.n]?.steps; p.r = steps ? (delta > 0 ? steps.find(v => v > p.r) : steps.filter(v => v < p.r).pop()) || p.r : p.r + delta }
  if (i === 'skill') { let n = rules.skills[j].n; ch.sk[n] = (ch.sk[n] || 0) + delta; if (!ch.sk[n]) delete ch.sk[n] }
  if (i === 'specRank') { ch.spec[j].r = (ch.spec[j].r || 0) + delta; if (!ch.spec[j].r) { linkSpecial(j, ''); ch.spec.splice(j, 1) } }
  if (i === 'adv') {
    let x = rules.advantages[j], n = x.n, z = adv(n)
    if (n === 'Equipment') ch.reserve = Math.max(0, (z?.r || 0) + delta)
    else if (z) { if (!x.ranked || !(z.r = (z.r || 1) + delta)) ch.adv.splice(ch.adv.indexOf(z), 1) }
    else ch.adv.push({ n, r: 1, note: '' })
  }
  save(); render()
  if (a === 'add') { let card = [...$('choices').querySelectorAll('[data-act^="drop:"]')].pop()?.closest('.onfile'); if (card) { card.scrollIntoView({ block: 'nearest' }); return } }
  let match = [...$('choices').querySelectorAll('[data-act]')].find(el => el.dataset.act === b.dataset.act)
  if (match) { match.focus({ preventScroll: true }); let d = match.getBoundingClientRect().top - top; if (Math.abs(d) > 40) nudge(d) }
})
$('load-file').addEventListener('change', function () {
  let f = this.files[0]; if (!f) return
  f.text().then(t => api('POST', '/api/characters', { data: JSON.parse(t) })).then(created).catch(() => roster('That file isn’t a character from this builder.'))
  this.value = ''
})
addEventListener('hashchange', () => { let h = IDS.indexOf(location.hash.slice(1)); if (rules && cur && !isHuman(cur) && h >= 0 && h !== step) go(h) })
addEventListener('beforeprint', () => { if (isHuman(cur)) HUMAN_BUILD.toSheet(); else if (cur && step !== 9) go(9) })
addEventListener('beforeunload', e => { if (dirty || inflight) { flush(); e.preventDefault(); e.returnValue = '' } })
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush() })

/* ---------- start ---------- */
Promise.all([
  fetch('/data/rules.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json() }),
  fetch('/api/me', { credentials: 'same-origin' }).then(r => r.json()).catch(() => ({ signedIn: false, available: false })),
  // The gear list as it stands today: the season's own, plus what staff have added or stopped offering.
  fetch('/api/gear').then(r => r.ok ? r.json() : null).catch(() => null)
]).then(([r, m, g]) => {
  rules = r; me = m || {}
  if (g && Array.isArray(g.gear) && g.gear.length) rules.gear = g.gear
  traits = [...S.ABIL.map(([k, n]) => ['ab:' + k, n]), ...S.DEFS.filter(d => d[0] !== 'tough').map(([k, n]) => ['def:' + k, n]), ...rules.skills.filter(x => !S.SPECIALIZED[x.n]).map(x => ['sk:' + x.n, x.n])]
  let q = new URLSearchParams(location.search), h = location.hash.slice(1)
  if (!me.available) return showGate('closed')
  if (!me.signedIn) return showGate('signin')
  if (q.get('c')) return openChar(q.get('c'), IDS.includes(h) || ANTH_HUMAN.PAGES.some(p => p.id === h) ? h : null)
  roster()
}).catch(() => fatal('The rules didn’t load. Refresh the page to try again.'))
})()
