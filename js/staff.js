/* Anthology RP: the staff desk.
   Sheets to approve or send back, fights on the server, encounters staff build for a game zone, and the bestiary they pick enemies from.
   The Phone tab lives in staff-phone.js, the People tab in staff-people.js, the City tab in staff-city.js.
   The address says what's open: #sheets/ID, #people/ID, #fights/f:ID (a fight), #fights/d:ID (a death), #encounters/ID, #bestiary/ID, #gear/ID, #phone/PAGE, #city/ID. */
(() => {
'use strict'
const $ = id => document.getElementById(id)
const esc = x => String(x ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const sgn = n => (n >= 0 ? '+' : '−') + Math.abs(n)
const S = window.ANTH_SHEET
const TABS = [['sheets', 'Sheets'], ['people', 'People'], ['fights', 'Fights'], ['encounters', 'Encounters'], ['bestiary', 'Bestiary'], ['gear', 'Gear'], ['season', 'Season'], ['phone', 'Phone'], ['city', 'City']]
const HEAD = { sheets: ['Sheets', 'Waiting on you'], fights: ['Fights', 'On the server'], encounters: ['Encounters', 'Ready to run'], bestiary: ['Enemies &amp; bystanders', 'Bestiary'], gear: ['What heroes can own', 'Gear'], season: ['This season', 'Mutants'] }
// The bestiary's groups: key, name, heading, tag colour, and what the group means in a fight.
const GROUPS = [
  ['grunt', 'Grunt', 'Grunts', 'y', 'A grunt is out of the fight on the first Toughness roll they fail.'],
  ['villain', 'Villain', 'Villains', 'r', 'A villain takes Bruised, Dazed and Staggered like a hero, and fights on until they’re knocked out.'],
  ['bystander', 'Bystander', 'Bystanders', 'g', 'A bystander doesn’t fight and has Toughness 0: one failed roll and they’re down.']
]
const POLICY = {
  shields: ['As in the bestiary', 'Each enemy treats bystanders its own way. Some take hostages.'],
  leave: ['No hostages', 'Nobody takes a hostage in this fight. The rest stays as the bestiary has it.'],
  ruthless: ['Ruthless', 'Enemies sometimes attack a bystander instead of a hero, and none of them care who a blast hits.']
}
// How an enemy thinks: what each choice does in a fight.
const STYLES = {
  brawler: ['Brawler', 'Goes for whoever hit it last, or whoever is closest. Swings hard and forgets to guard.'],
  shooter: ['Shooter', 'Hangs back and picks the easiest hero to hit. Backs away when one gets close.'],
  pack: ['Pack', 'Joins in on a hero its side is already fighting.'],
  hunter: ['Hunter', 'Goes for the hero who is hurt the worst, and stays on them.'],
  bodyguard: ['Bodyguard', 'Goes for whoever last hit the leader. With no leader around, whoever is closest.'],
  leader: ['Leader', 'Goes for the hero who has hurt its side the most.'],
  machine: ['Machine', 'Picks one hero and stays on them until they’re down.']
}
const CARES = {
  leave: ['Leaves them alone', 'Won’t aim a blast where a bystander would tip the balance.'],
  shield: ['Takes a hostage', 'Grabs one bystander a fight. A Leader does it as soon as one is in reach, the others once the fight turns against them.'],
  ruthless: ['Doesn’t care', 'Aims a blast wherever it hits the most heroes, bystanders or not.']
}
const NERVE = {
  breaks: ['May run', 'Once half its side or its leader is down, it rolls Will against 10 each turn. If it fails, it runs and counts as beaten.'],
  holds: ['Never runs', 'Fights to the end.']
}
// What it finds a hero with when a power hides them.
const NOTICES = {
  ears: ['By ear', 'It has to hear them: Perception against their Stealth.'],
  smell: ['Keen nose', 'It smells where they are, so they can’t get lost. It still can’t see them, which makes them 5 harder to hit.'],
  heat: ['Heat vision', 'It sees them plainly, unless their power hides them from every kind of sight.'],
  all: ['Sees everything', 'Nothing hides from it.']
}
const RESULT = { stopped: 'Heroes won', escaped: 'Heroes left', heroes_down: 'Heroes fell', pvp: 'PvP settled', bystanders: 'Bystanders attacked', street: 'Street scene over', aborted: 'Called off', staff_ended: 'Ended by staff' }
const SOURCE = { game: 'Game crime', staff: 'Staff', pvp: 'PvP', street: 'Street scene' }
const RANGES = [['close', 'Close'], ['ranged', 'Ranged'], ['area', 'Area'], ['perception', 'Perception']]
const TONE = { Dead: 'r', Dying: 'r', Down: 'r', Staggered: 'y', Held: 'y', Leaving: 'y', 'Got clear': 'g', Joining: 'b', Hidden: 'b' }

let me = null, rules = null
let tab = 'sheets', sel = ''              // from the address
let chars = null, sheetErr = ''           // every character past the draft stage
const full = {}                           // whole characters, with their sheets, by id
let fights = null, fightErr = ''          // fights, deaths, encounters and the bestiary
let note = '', flash = '', actErr = ''    // the note being typed, and what the last button did
let ownAsk = ''                           // the character whose "your own sheet?" question is showing
let sure = '', sureT                      // a two-click confirm in progress
let setup = null, type = null             // the forms being edited
let gear = null, gearErr = '', item = null, gearOpen = ''   // the gear list, the item being edited, and the group folded open
const heroes = {}                         // Hero Points and their record, by character id
const growth = {}                         // earned points, the change waiting and the record, by character id
let growWhy = ''                          // the reason being typed for giving or taking a point
let season = null, seasonErr = '', pace = null   // how the season stands, and its settings being edited
let heroWhy = ''                          // the reason being typed for giving or taking one
let shown = ''                            // what the main panel shows now

function api(method, url, body) {
  const o = { method, credentials: 'same-origin', headers: {} }
  if (body !== undefined) { o.headers['content-type'] = 'application/json'; o.body = JSON.stringify(body) }
  return fetch(url, o).then(r => r.json().catch(() => ({})).then(j => ({ ok: r.ok, status: r.status, data: j })))
}
function when(ms) {
  if (!ms) return ''
  const d = new Date(ms), now = new Date(), mins = Math.round((now - d) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return mins + ' min ago'
  if (mins < 360) return Math.round(mins / 60) + ' h ago'
  return d.toDateString() === now.toDateString() ? 'today at ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}
const btn = (label, act, cl = '') => '<button type=button class="btn ' + cl + '" data-act="' + esc(act) + '">' + label + '</button>'
// Two clicks for anything that can't be undone: the first asks, a second within 4 seconds does it.
const sureBtn = (label, act, cl = '') => btn(sure === act ? 'Sure? ' + label : label, act, cl + (sure === act ? ' danger sure' : /\bgo\b/.test(cl) ? '' : ' danger'))
const tag = (text, tone) => '<span class="sd-tag' + (tone ? ' ' + tone : '') + '">' + esc(text) + '</span>'
const tile = (lab, val, cl = '') => '<div class="sd-tile ' + cl + '"><div class=sd-lab>' + lab + '</div><div class=sd-val>' + val + '</div></div>'

/* ---------- characters ---------- */
const isEnded = c => c.status === 'retired' || c.status === 'dead'
const hasChange = c => c.status === 'approved' && !!c.change_asked_at
const openAsk = c => !!c.retire_requested_at && !isEnded(c)
const ownerId = c => c.steamid || (c.owner && c.owner.steamid) || ''
const isMine = c => !!me && ownerId(c) === me.steamid
// A player who has never signed in on the site (a test account from the game, say) has no name here: show their Steam ID.
const ownerName = c => isMine(c) ? 'You' : (c.owner && (c.owner.name || (c.owner.steamid && 'Steam ID ' + c.owner.steamid))) || 'Unknown player'
const staffName = p => !p ? 'staff' : me && p.steamid === me.steamid ? 'you' : p.name || 'staff'
function approvedLine(c) {
  if (c.own_review) return isMine(c) ? 'you approved it yourself' : 'approved their own sheet'
  return 'approved by ' + staffName(c.reviewer)
}
function groups() {
  const by = (test, k, dir) => chars.filter(test).sort((a, b) => dir * ((a[k] || 0) - (b[k] || 0)))
  return [
    ['New sheets', by(c => c.status === 'submitted', 'submitted_at', 1), c => 'sent ' + when(c.submitted_at)],
    ['Changes to check', by(c => hasChange(c) && !openAsk(c), 'change_asked_at', 1), c => 'asked ' + when(c.change_asked_at)],
    ['Retirement requests', by(openAsk, 'retire_requested_at', 1), c => 'asked ' + when(c.retire_requested_at)],
    ['Sent back', by(c => c.status === 'changes' && !openAsk(c), 'reviewed_at', -1), c => 'sent back ' + when(c.reviewed_at)],
    ['Approved', by(c => c.status === 'approved' && !openAsk(c) && !hasChange(c), 'reviewed_at', -1), approvedLine],
    ['Past characters', by(isEnded, 'ended_at', -1), c => (c.status === 'dead' ? 'died ' : 'retired ') + when(c.ended_at)]
  ]
}
function counts() {
  const d = (me && me.desk) || {}
  const sheets = chars ? chars.filter(c => c.status === 'submitted' || openAsk(c) || hasChange(c)).length : (d.sheets || 0) + (d.changes || 0) + (d.retire || 0)
  const fightsN = fights ? fights.running.length + fights.deaths.length : (d.fights || 0) + (d.deaths || 0)
  return { sheets, fights: fightsN, phone: d.phone || 0 }
}

/* ---------- the address ---------- */
function route() {
  const h = decodeURIComponent(location.hash.slice(1)), i = h.indexOf('/'), was = i < 0 ? h : h.slice(0, i)
  const t = was === 'types' ? 'bestiary' : was   // the tab's old name, in case of a saved link
  tab = TABS.some(x => x[0] === t) ? t : 'sheets'
  sel = i < 0 ? '' : h.slice(i + 1)
}
// What players write on the phone in the game. It draws its own room and keeps itself up to date.
const phone = window.STAFF_PHONE({
  api, gate: r => gateFor(r),
  address: h => { try { history.replaceState(null, '', '#' + h) } catch {} route() },
  waiting: n => { if (me && me.desk && me.desk.phone !== n) { me.desk.phone = n; paintBand() } }
})
// What every character has done. It draws the list and the panel itself.
const people = window.STAFF_PEOPLE({
  api, esc, tag, grp, row, ownerName, staffName, gate: r => gateFor(r), address: h => { try { history.replaceState(null, '', '#' + h) } catch {} route() }
})
// The city's own people on Murmur, written by an AI. Same shape: it draws the list and the panel itself.
const city = window.STAFF_CITY({ api, esc, tag, grp, gate: r => gateFor(r), address: h => { try { history.replaceState(null, '', '#' + h) } catch {} route() } })
function pick(s) { try { history.replaceState(null, '', '#' + tab + (s ? '/' + s : '')) } catch {} sel = s }
window.addEventListener('hashchange', () => {
  const there = phone.on()
  route(); note = ''; flash = ''; actErr = ''; ownAsk = ''; sure = ''
  forms(); paint()
  if (tab === 'phone' && there) phone.open(sel)
  if (tab === 'sheets' && sel) { loadFull(sel, true); if (growth[sel]) loadGrowth(sel, true) }
  if (tab === 'season') loadSeason()
})

/* ---------- loading ---------- */
function loadSheets() {
  return api('GET', '/api/staff/characters?status=desk').then(r => {
    if (!gateFor(r)) return
    if (!r.ok) { sheetErr = r.data.error || 'The sheets didn’t load. Trying again shortly.'; return paint() }
    sheetErr = ''; chars = r.data.characters; paint()
  }).catch(() => { sheetErr = 'The site didn’t answer. Trying again shortly.'; paint() })
}
const fetching = {}
function loadFull(id, again) {
  if ((!again && full[id]) || fetching[id]) return fetching[id] || Promise.resolve()
  return fetching[id] = api('GET', '/api/characters/' + encodeURIComponent(id)).then(r => {
    if (!gateFor(r)) return
    full[id] = r.ok ? r.data.character : { missing: r.data.error || 'That character couldn’t be opened.' }
    paint()
  }).catch(() => {}).finally(() => { delete fetching[id] })
}
function loadHero(id, again) {
  if (heroes[id] && !again) return
  if (!heroes[id]) heroes[id] = { wait: true }
  return api('GET', '/api/characters/' + encodeURIComponent(id) + '/hero').then(r => { heroes[id] = r.ok ? r.data : { err: r.data.error || 'The Hero Points couldn’t be loaded.' }; paintMain() })
    .catch(() => { heroes[id] = { err: 'The Hero Points couldn’t be loaded.' }; paintMain() })
}
function loadGrowth(id, again) {
  if (growth[id] && !again) return
  if (!growth[id]) growth[id] = { wait: true }
  return api('GET', '/api/characters/' + encodeURIComponent(id) + '/growth').then(r => { growth[id] = r.ok ? r.data.growth : { err: r.data.error || 'Their points couldn’t be loaded.' }; paintMain() })
    .catch(() => { growth[id] = { err: 'Their points couldn’t be loaded.' }; paintMain() })
}
function loadSeason() {
  return api('GET', '/api/staff/season').then(r => {
    if (!r.ok) { seasonErr = r.data.error || 'The season didn’t load. Trying again shortly.'; return paint() }
    seasonErr = ''; season = r.data; if (!pace) pace = paceOf(season); if (tab === 'season') paint()
  }).catch(() => { seasonErr = 'The site didn’t answer. Trying again shortly.'; if (tab === 'season') paint() })
}
const paceOf = s => ({ week: s.season.week, top: s.season.top, pass: s.season.pass })
function loadFights() {
  return api('GET', '/api/staff/battles').then(r => {
    if (!gateFor(r)) return
    if (!r.ok) { fightErr = r.data.error || 'The fights didn’t load. Trying again shortly.'; return paint() }
    fightErr = ''; fights = r.data; forms(); paint()
  }).catch(() => { fightErr = 'The site didn’t answer. Trying again shortly.'; paint() })
}
function loadGear() {
  return api('GET', '/api/staff/gear').then(r => {
    if (!gateFor(r)) return
    if (!r.ok) { gearErr = r.data.error || 'The gear list didn’t load. Trying again shortly.'; return paint() }
    gearErr = ''; gear = r.data; withGear(); forms(); paint()
  }).catch(() => { gearErr = 'The site didn’t answer. Trying again shortly.'; paint() })
}
// Sheets are worked out with today's gear list, so an item staff added counts on them.
function withGear() { if (rules && gear) rules.gear = gear.gear }
// The sheet list keeps the counts right on every tab; fights, encounters and the bestiary share one load.
function load(quiet) {
  const jobs = [loadSheets(), loadFights(), loadGear(), loadSeason()]
  if (tab === 'sheets' && sel && chars) jobs.push(loadFull(sel, !quiet))
  return Promise.all(jobs)
}
function gateFor(r) {
  if (r.status === 401) { gate('Staff only', 'Sign in with the Steam account staff know you by.', true); return false }
  if (r.status === 403) { gate('Staff only', 'The staff desk is for the people who run the server.', false); return false }
  return true
}

/* ---------- painting ---------- */
function paintAcct() {
  $('acct').innerHTML = me && me.signedIn
    ? (me.staff ? '<a class="deskLink on" href="/staff" aria-current=page>Staff desk</a>' : '') +
      (me.avatar ? '<img src="' + esc(me.avatar) + '" alt="">' : '') + '<span class=who>' + esc(me.name || 'Signed in') + '</span><button type=button class=lnk data-act=signout>Sign out</button>'
    : ''
}
function gate(title, text, signin) {
  phone.leave(); people.leave(); city.leave()
  $('band').innerHTML = '<b>Staff desk</b>'
  shown = ''
  $('desk').innerHTML = '<div class=sd-gate><h2>' + esc(title) + '</h2><p>' + esc(text) + '</p>' +
    (signin ? '<a class="btn go" href="/api/auth/steam/login?next=%2Fstaff">Sign in through Steam</a>' : '<a class=btn href="/builder">Your character</a>') + '</div>'
}
function paintBand() {
  const n = counts()
  $('band').innerHTML = '<b>Staff desk</b>' + TABS.map(([k, label]) => '<a href="#' + k + '"' + (tab === k ? ' class=on aria-current=page' : '') + '>' + label +
    (n[k] ? ' <span>' + n[k] + '</span>' : '') + '</a>').join('') + '<a class=out href="/builder">Back to your character &rarr;</a>'
}
function paint(force) {
  if (!me || !me.staff) return
  paintBand()
  if (tab !== 'people') people.leave()
  if (tab !== 'city') city.leave()
  if (tab === 'phone') return phone.enter($('desk'), sel)
  phone.leave()
  if (!$('queue')) { $('desk').innerHTML = '<section class=sd-q id=queue></section><section class=sd-main id=main></section>'; shown = '' }
  if (tab === 'people') { shown = ''; return people.enter($('queue'), $('main'), sel) }
  if (tab === 'city') { shown = ''; return city.enter($('queue'), $('main'), sel) }
  paintQueue()
  paintMain(force)
}
function qhead() {
  const [k, h] = HEAD[tab]
  return '<div class=sd-qhead><small>■ ' + k + '</small><h1>' + h + '</h1></div>'
}
function grp(title, n, last) { return '<div class="sd-grp' + (last ? ' last' : '') + '">' + esc(title) + ' <span>' + n + '</span></div>' }
function row(href, on, name, small, right) {
  return '<a class="sd-row' + (on ? ' sel' : '') + '" href="' + esc(href) + '"><div><b>' + esc(name) + '</b><small>' + small + '</small></div>' + (right || '<span class=sd-open>Open</span>') + '</a>'
}
function paintQueue() {
  let h = qhead()
  if (tab === 'sheets') {
    if (!chars) h += '<p class=sd-wait>' + esc(sheetErr || 'Loading…') + '</p>'
    else groups().forEach(([title, list, line], gi, all) => {
      h += grp(title, list.length, gi === all.length - 1)
      list.forEach(c => {
        const right = hasChange(c) && !openAsk(c) ? tag(isMine(c) ? 'Yours' : c.change_kind === 'power' ? 'New power' : 'New extra', 'p') : isMine(c) && (c.status === 'submitted' || c.status === 'changes') ? tag('Yours', 'p')
          : c.status === 'approved' && c.own_review ? tag('Own sheet', 'y')
          : c.status === 'dead' ? tag('Dead', 'r') : c.status === 'retired' ? tag('Retired') : ''
        h += row('#sheets/' + c.id, sel === c.id, c.name || 'Unnamed', esc(ownerName(c) + ' · ' + line(c)), right)
      })
    })
  } else if (tab === 'season') {
    h += season ? seasonSide() : '<p class=sd-wait>' + esc(seasonErr || 'Loading…') + '</p>'
  } else if (tab === 'gear') {
    h += gear ? gearQueue() : '<p class=sd-wait>' + esc(gearErr || 'Loading…') + '</p>'
  } else if (!fights) {
    h += '<p class=sd-wait>' + esc(fightErr || 'Loading…') + '</p>'
  } else if (tab === 'fights') {
    h += grp('On now', fights.running.length)
    fights.running.forEach(f => { h += row('#fights/f:' + f.id, sel === 'f:' + f.id, f.name || 'A fight', esc((SOURCE[f.source] || f.source) + (f.status === 'waiting' ? ' · spawning' : ' · round ' + f.round))) })
    h += grp('Deaths to confirm', fights.deaths.length)
    fights.deaths.forEach(d => { h += row('#fights/d:' + d.id, sel === 'd:' + d.id, d.name || 'Unnamed', esc((d.owner || d.steamid) + ' · ' + when(d.death.at)), tag(d.death.state === 'dead' ? 'Died' : 'Dying', 'r')) })
    h += grp('Ended', fights.ended.length, true)
    fights.ended.forEach(f => { h += row('#fights/e:' + f.id, sel === 'e:' + f.id, f.name || 'A fight', esc((RESULT[f.result] || 'Over') + ' · ' + when(f.ended_at))) })
  } else if (tab === 'encounters') {
    h += '<div class=sd-qacts>' + btn('New encounter', 'new', 'sm go') + '</div>'
    const armed = fights.setups.filter(s => s.armed), idle = fights.setups.filter(s => !s.armed)
    h += grp('Armed', armed.length)
    armed.forEach(s => { h += row('#encounters/' + s.id, sel === s.id, s.name, esc(zoneName(s.zone) + ' · ' + POLICY[s.policy.bystanders][0]), tag('Armed', 'p')) })
    h += grp('Not armed', idle.length, true)
    idle.forEach(s => { h += row('#encounters/' + s.id, sel === s.id, s.name, esc(zoneName(s.zone) + (s.used_at ? ' · last ran ' + when(s.used_at) : ' · not run yet'))) })
  } else if (tab === 'bestiary') {
    h += '<div class=sd-qacts>' + btn('New enemy', 'new', 'sm go') + '</div>'
    GROUPS.forEach(([g, , plural], gi) => {
      const list = fights.npcTypes.filter(t => t.group === g)
      h += grp(plural, list.length, gi === GROUPS.length - 1)
      list.forEach(t => { h += row('#bestiary/' + t.id, sel === t.id, t.name, esc(shortLine(t)), originTag(t)) })
    })
  }
  $('queue').innerHTML = h
}
function zoneName(id) { const z = fights && fights.zones.find(x => x.id === id); return z ? z.name : id }

// The main panel repaints only when what it shows has changed, so a refresh never wipes a note being typed.
function paintMain(force) {
  if (tab === 'phone' || tab === 'people' || tab === 'city') return
  const parts = [tab, sel, flash, actErr, ownAsk, sure, sheetErr, fightErr]
  if (tab === 'sheets') { const c = chars && chars.find(x => x.id === sel), f = full[sel]; parts.push(JSON.stringify([chars && chars.map(x => x.id + x.status + (x.retire_requested_at || '') + (x.change_asked_at || '')).join(), c, f && (f.status + f.updated_at + f.reviewed_at + (f.retire_requested_at || '')), !!rules, heroes[sel], growth[sel]])) }
  else if (tab === 'fights') parts.push(JSON.stringify(fights && [fights.running, fights.deaths, fights.ended]))
  else if (tab === 'season') parts.push(JSON.stringify([season && season.season, pace]), seasonErr)
  else if (tab === 'gear') parts.push(!!gear)
  else parts.push(!!fights)
  const key = parts.join('|')
  if (!force && key === shown) return
  shown = key
  const at = document.activeElement && ['sdNote', 'sdHeroWhy', 'sdGrowWhy'].includes(document.activeElement.id) ? document.activeElement.id : ''
  $('main').innerHTML = tab === 'sheets' ? sheetPanel() : tab === 'fights' ? fightPanel() : tab === 'encounters' ? setupPanel() : tab === 'gear' ? gearPanel() : tab === 'season' ? seasonPanel() : entryPanel()
  if (at && $(at)) { const t = $(at); t.focus(); t.setSelectionRange(t.value.length, t.value.length) }
}
const wait = text => '<p class=sd-wait>' + esc(text) + '</p>'
const empty = (title, text, act) => '<div class=sd-empty><h2>' + esc(title) + '</h2><p>' + esc(text) + '</p>' + (act || '') + '</div>'
const msgs = () => (flash ? '<p class=sd-flash>' + esc(flash) + '</p>' : '') + (actErr ? '<div class=ferr>' + esc(actErr) + '</div>' : '')

/* ---------- Sheets: one character, read-only, with what staff can do ---------- */
function sheetPanel() {
  if (!chars) return wait(sheetErr || 'Loading…')
  if (!sel) {
    const g = groups(), first = g[0][1][0] || g[1][1][0] || g[2][1][0]
    if (!first) return empty('Nothing waiting', 'New sheets, changes to a sheet and retirement requests land here. Pick any character on the left to read their sheet.')
    pick(first.id); paintQueue()
  }
  const f = full[sel]
  if (!f) { loadFull(sel); return wait('Loading the sheet…') }
  if (f.missing) return empty('Not found', f.missing)
  if (!rules) return wait('Loading the rules…')
  const d = merge(S.blank(), f.data), cs = S.compute(d, rules), nm = d.id.hero || d.id.name || f.name || 'Unnamed'
  const c = chars.find(x => x.id === f.id) || f, s = f.status
  // How many characters this player had before.
  const before = chars.filter(x => ownerId(x) === ownerId(f) && isEnded(x) && x.id !== f.id).length
  const nth = before ? 'after ' + before + ' past character' + (before > 1 ? 's' : '') : 'first character'
  const head = openAsk(f) ? [tag('Retirement request', 'y'), 'Asked ' + when(f.retire_requested_at)]
    : s === 'submitted' ? [tag('New sheet', 'p'), 'Sent ' + when(f.submitted_at) + ' · ' + nth]
    : s === 'changes' ? [tag('Sent back', 'y'), 'Sent back ' + when(f.reviewed_at) + ' by ' + staffName(f.reviewer)]
    : s === 'approved' ? [tag('Approved', 'g'), cap(approvedLine(c)) + ' · ' + when(f.reviewed_at)]
    : s === 'dead' ? [tag('Dead', 'r'), 'Died ' + when(f.ended_at)]
    : s === 'retired' ? [tag('Retired'), 'Retired ' + when(f.ended_at)]
    : [tag('Draft'), 'Not sent to staff yet']
  // Names follow a rule newer than some sheets: a hero already approved, retired or dead keeps the name they have.
  const problems = cs.issues.filter(i => (i.lvl === 'err' || i.lvl === 'todo') && !((i.key === 'name' || i.key === 'parked') && ['approved', 'retired', 'dead'].includes(s)))
  const who = [d.id.hero && d.id.name ? d.id.name : '', 'played by ' + (isMine(f) ? 'you' : ownerName(c)), c.owner && c.owner.discord ? 'Discord @' + c.owner.discord : ''].filter(Boolean).join(' · ')
  const gr = s === 'approved' ? growth[f.id] : null
  if (s === 'approved' && !gr) loadGrowth(f.id)
  // A change to an approved sheet takes the panel over; the sheet itself is a click away.
  if (hasChange(c) && !openAsk(c) && gr && gr.change && gr.change.state === 'waiting') return split(changePanel(f, c, d, gr, nm), growthSide(f, gr))
  const human = d.kind === 'human', H = window.ANTH_HUMAN
  let h = '<div class=sd-top><div class=sd-id><div class=sd-kicker>' + head[0] + '<span>' + esc(head[1]) + '</span></div>' +
    '<div class=sd-name>' + esc(nm) + '</div><div class=sd-who>' + esc(who) + '</div>' +
    (d.gear.length ? '<p class=sd-gearlink><a href="/loadout?c=' + encodeURIComponent(f.id) + '">Gear and loadout &rarr;</a></p>' : '') +
    (s === 'approved' || isEnded(f) ? '<p class=sd-gearlink><a href="#people/' + esc(f.id) + '">What they did &rarr;</a></p>' : '') + '</div>' +
    '<div class=sd-tiles>' +
      tile('Budget', (human ? 'Human' : f.roll ? 'Gamble' : 'Safe') + ' · ' + cs.budget + ' PP') +
      tile('Spent', cs.spent.total + ' of ' + cs.budget) +
      tile('Checks', problems.length ? problems.length + ' to fix' : 'All pass', problems.length ? 'bad' : '') +
      tile('Left over', cs.left + ' PP') +
    '</div></div>'
  h += '<div class=sd-stats><div class="sd-tile sd-abil"><div class=sd-lab>Abilities</div><div class=sd-ab>' +
    S.ABIL.map(([k]) => '<div><div class=sd-lab>' + cap(k) + '</div><b>' + cs.ab[k] + '</b></div>').join('') + '</div></div>' +
    '<div class=sd-tile><div class=sd-lab>Defenses</div><div class=sd-defs>' +
    [['dodge', 'Dodge'], ['parry', 'Parry'], ['fort', 'Fortitude'], ['will', 'Will'], ['tough', 'Toughness']].map(([k, l]) => '<span>' + l + '</span><b>' + cs.defs[k] + '</b>').join('') + '</div></div>' +
    '<div class=sd-tile>' + (human ? '<div class=sd-lab>Best at</div><div class=sd-val>' + esc(H.skillRows(d, cs).filter(k => k.r > 0).sort((a, b) => b.total - a.total).map(k => k.n + ' ' + sgn(k.total)).join(' · ') || 'Nothing trained') : '<div class=sd-lab>Powers</div><div class=sd-pw>' +
    (cs.powers.length ? cs.powers.map(p => '<div><b>' + esc(p.pw.name || p.pw.n) + '</b> <span>· ' + esc(S.powerLine(p, rules)) + ' · ' + p.cost + ' PP</span></div>').join('') : '<div><span>No powers.</span></div>')) +
    '</div><div class=sd-lab style="margin-top:14px">Advantages</div><div class=sd-val>' +
    esc((d.adv || []).filter(a => !human || !H.HITS[a.n]).map(a => a.n + (a.r ? ' ' + a.r : '') + (a.note ? ' (' + a.note + ')' : '')).join(' · ') || 'None') + '</div></div></div>'
  // A human answered questions instead: they read as sentences.
  h += '<div class=sd-story>' + (human ? '<div class=sd-tile style="grid-column:1/-1"><div class=sd-lab>Who they are</div>' + H.story(d, S.ABIL).map(t => '<p style="margin:.35em 0 0">' + esc(t) + '</p>').join('') + '</div>' +
      tile('Could it happen to them?', esc(H.laterSays(d) || 'Not answered')) :
    tile('Motivation', esc(d.story.motivation.n || 'Not chosen')) +
    tile('Complication' + (d.story.complications.length > 1 ? 's' : ''), esc(d.story.complications.map(x => x.n).join(', ') || 'None'))) +
    '<div class="sd-tile sd-full"><a href="/builder?c=' + encodeURIComponent(f.id) + '#sheet" target=_blank rel=noopener>Full sheet ↗</a></div></div>'
  if (problems.length) h += '<div class=sd-issues><div class=sd-lab>The checks say</div><ul>' + problems.map(i => '<li>' + esc(i.msg) + '</li>').join('') + '</ul></div>'
  h += '<div class=sd-acts>' + msgs() + sheetActs(f, c, nm) + '</div>'
  return s === 'approved' ? split(h, growthSide(f, gr)) : h
}
const split = (main, side) => '<div class=sd-split><div class=sd-col>' + main + '</div>' + side + '</div>'
const pts = n => n + (n === 1 ? ' point' : ' points')

/* ---------- a change to an approved sheet, and a hero's points ---------- */
function changePanel(f, c, d, g, nm) {
  const ch = g.change, n = esc(nm), G = window.ANTH_GROW, have = g.left + g.held, t = G.buy(d, ch.ops || [], rules)
  const what = ch.lines.length > 1 ? ch.lines.length + ' things' : c.change_kind === 'power' ? 'a new power' : 'an extra on a power'
  let h = '<div class=sd-id><div class=sd-kicker>' + tag('Change to an approved sheet', 'p') + '<span>Asked ' + esc(when(ch.at)) + '</span></div><div class=sd-name>' + n + '</div><div class=sd-who>wants to spend ' + pts(ch.cost) + ' on ' + what + '</div></div>'
  h += (ch.power || []).map(p => '<article class=sd-change><div><h2>' + esc(p.kind === 'extra' ? p.name + ': ' + p.extra : p.name) + '</h2><span>' + pts(p.cost) + '</span></div><p><b>' + (p.kind === 'extra' ? 'With it: ' : '') + esc(p.line) + '</b></p>' + (p.look ? '<p>' + esc(p.look) + '</p>' : '<p class=dim>They didn’t say what it looks like.</p>') + '</article>').join('')
  const checks = t.error ? [[false, t.error]] : [[t.cost <= have, 'Costs ' + pts(t.cost) + ', and ' + nm + ' has ' + have], [true, 'Inside every level ' + g.level + ' limit'], [true, 'Nothing else on the sheet changes']]
  h += '<ul class=sd-checks>' + checks.map(x => '<li class=' + (x[0] ? 'ok' : 'bad') + '><b aria-hidden=true>' + (x[0] ? '✓' : '✗') + '</b><span>' + esc(x[1]) + '</span></li>').join('') + '</ul>'
  h += '<div class=sd-acts>' + msgs()
  if (ownAsk === f.id) h += '<div class=sd-ask><div class=sd-mono>Approve your own change?</div><p class=sd-big>' + n + ' is yours. Another staff member should really check it.</p><p>If you go ahead, the record shows that you approved it yourself.</p><div class=sd-row-acts>' + btn('Yes, approve it', 'change:approve:own', 'go') + btn('Leave it for another staff member', 'leave-own') + '</div></div>'
  else h += noteBox('Note to the player (they see this)', 'Needed if you send it back: say what to change.') + '<div class=sd-row-acts>' + btn('Approve change', 'change:approve', 'go') + btn('Send it back', 'change:back') +
    '<a class=btn href="/builder?c=' + encodeURIComponent(f.id) + '#sheet" target=_blank rel=noopener>Read full sheet ↗</a></div>'
  return h + '<p class=sd-hint>' + n + ' stays approved and can keep playing while this waits.</p></div>'
}
const GROW_WHY = { time: 'Time around other players', lift: 'Everyone was lifted', passed: 'Passed on from their last hero' }
function growthSide(f, g) {
  let h = '<aside class=sd-grow><h2>Growth</h2>'
  if (!g || g.wait) return h + '<p>Loading…</p></aside>'
  if (g.err) return h + '<p>' + esc(g.err) + '</p></aside>'
  const into = g.every - g.to_next
  h += '<p>Level ' + g.level + '. ' + pts(g.earned) + ' earned' + (g.left > 0 ? ', ' + g.left + ' ready to spend' : g.earned ? ', all of them spent' : '') + (g.held ? ', ' + g.held + ' held for the change' : '') + '.</p>' +
    '<div class=sd-cells role=img aria-label="' + (g.full ? 'At the top level' : into + ' of ' + g.every + ' to level ' + g.next_level) + '">' + Array.from({ length: g.every }, (_, i) => '<i' + (g.full || i < into ? ' class=on' : '') + '></i>').join('') + '</div>' +
    '<p class=dim>' + (g.full ? 'At the top level for the season.' : g.to_next + ' more to level ' + g.next_level + '. ' + g.week.got + ' of ' + g.week.of + ' earned this week.') + '</p>'
  if (g.log.length) h += '<ol>' + g.log.slice(0, 8).map(l => '<li><span>' + esc(new Date(l.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })) + '</span><p>' + esc(GROW_WHY[l.why] || l.note || 'A real fight') + (l.by ? ' <em>' + esc(l.why === 'spent' ? 'approved by ' + staffName(l.by) : 'by ' + staffName(l.by)) + '</em>' : '') + '</p><b' + (l.delta > 0 ? ' class=up' : '') + '>' + sgn(l.delta) + '</b></li>').join('') + '</ol>'
  return h + '<h3>Give or take a point</h3><label>Reason, shown to the player<input id=sdGrowWhy maxlength=200 value="' + esc(growWhy) + '"></label><div class=sd-row-acts>' + (g.full ? '' : btn('Give one', 'point:give', 'sm')) + (g.earned && g.left > 0 ? btn('Take one', 'point:take', 'sm') : '') + '</div>' + heroPanel(f) + '</aside>'
}

/* ---------- the season ---------- */
function seasonSide() {
  const s = season.season, most = Math.max(1, ...season.levels.map(l => l.heroes)), L = season.lead
  let say = L ? L.name + ' is in front with ' + pts(L.earned) + (L.earned >= s.cap ? ', at level ' + s.top + '.' : ', about ' + L.weeks + (L.weeks === 1 ? ' week' : ' weeks') + ' from level ' + s.top + '.') : 'Nobody has earned a point yet.'
  if (s.lift > s.floor) say += ' ' + (L ? 'That will lift' : 'The first hero to reach level ' + s.top + ' lifts') + ' everyone under ' + s.lift + ' points to ' + s.lift + '.'
  else if (s.floor) say += ' Everyone was lifted to ' + s.floor + ' points' + (s.lifted_at ? ' ' + when(s.lifted_at) : '') + ', and new heroes start there.'
  return '<div class=sd-season>' + '<h2>Heroes at each level</h2>' + season.levels.map(l => '<div class=sd-lv><b>Level ' + l.level + '</b><span><i style="width:' + Math.round(l.heroes / most * 100) + '%"></i></span><strong>' + l.heroes + '</strong></div>').join('') +
    '<p>' + esc(say) + '</p>' + (s.lift > s.floor ? '<div class=sd-row-acts>' + sureBtn('Lift everyone now', 'lift') + '</div><p class=sd-hint>' + (season.below ? season.below + (season.below === 1 ? ' hero is' : ' heroes are') + ' under ' + s.lift + ' points today. This can’t be undone.' : 'Nobody in play is under ' + s.lift + ' points, but new heroes would start there.') + '</p>' : '') + '</div>'
}
function seasonPanel() {
  if (!season || !pace) return wait(seasonErr || 'Loading…')
  const pick3 = (k, label, say) => '<fieldset class=sd-pace><legend>' + label + '</legend><div class=segs>' + season.choices[k].map(v => '<button type=button data-act="pace:' + k + ':' + v + '" aria-pressed=' + (pace[k] === v) + '>' + say(v) + '</button>').join('') + '</div></fieldset>'
  const same = JSON.stringify(pace) === JSON.stringify(paceOf(season))
  return '<h2 class=sd-h>How fast heroes grow</h2>' + pick3('week', 'Most points in a week', v => v) + pick3('top', 'Top level this season', v => v) + pick3('pass', 'Passed on after a death', v => ({ 0: 'None', 50: 'Half', 100: 'All' })[v]) +
    '<p class=sd-info>Changes count from now on. Points already earned stay earned.</p><div class=sd-row-acts>' + (same ? '<button type=button class=btn disabled>Saved</button>' : btn('Save', 'savepace', 'go') + btn('Undo', 'resetpace')) + '</div><div>' + msgs() + '</div>'
}
// Hero Points: how many they hold, why they last changed, and giving or taking one.
const HERO_WHY = { win: 'Beat a real threat, nobody hurt', setback: 'Knocked out by a real threat', spent: 'Spent' }
function heroPanel(f) {
  const x = heroes[f.id]
  if (!x) loadHero(f.id)
  let h = '<div class="sd-tile sd-hero"><div class=sd-lab>Hero Points</div>'
  if (!x || x.wait) return h + '<div class=sd-val>Loading…</div></div>'
  if (x.err) return h + '<div class=sd-val>' + esc(x.err) + '</div></div>'
  h += '<div class=sd-hero-row><b>' + x.points + ' of ' + x.max + '</b><input id=sdHeroWhy maxlength=200 value="' + esc(heroWhy) + '" placeholder="Why, for the record" aria-label="Why you’re giving or taking a Hero Point">' +
    (x.points < x.max ? btn('Give one', 'hero:give', 'sm') : '') + (x.points > 0 ? btn('Take one', 'hero:take', 'sm') : '') + '</div>'
  if (x.log.length) h += '<ol>' + x.log.slice(0, 5).map(l => '<li><b>' + sgn(l.delta) + '</b> ' + esc(l.why === 'staff' ? (l.note || 'No reason given') + ' · ' + (l.by ? (me && l.by.steamid === me.steamid ? 'you' : l.by.name || 'staff') : 'staff') : HERO_WHY[l.why] + (l.note ? ' · ' + l.note : '')) + ' <span>' + esc(when(l.at)) + '</span></li>').join('') + '</ol>'
  return h + '</div>'
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1)
// Older sheets may miss fields the calculator expects: fill them from a blank one.
function merge(base, x) {
  if (!x || typeof x !== 'object') return base
  Object.keys(x).forEach(k => {
    if (base[k] && typeof base[k] === 'object' && !Array.isArray(base[k]) && x[k] && typeof x[k] === 'object') merge(base[k], x[k])
    else if (x[k] !== undefined) base[k] = x[k]
  })
  return base
}
const noteBox = (label, ph) => '<label class=sd-note><span>' + label + '</span><textarea id=sdNote rows=2 maxlength=2000 placeholder="' + esc(ph) + '">' + esc(note) + '</textarea></label>'
function sheetActs(f, c, nm) {
  const s = f.status, n = esc(nm)
  if (ownAsk === f.id) {
    return '<div class=sd-ask><div class=sd-mono>Approve your own sheet?</div>' +
      '<p class=sd-big>' + n + ' is yours. Another staff member should really check it before it goes into play.</p>' +
      '<p>If you go ahead, the sheet and the Approved list show that you approved it yourself.</p>' +
      '<div class=sd-row-acts>' + btn('Yes, approve it', 'approve-own', 'go') + btn('Leave it for another staff member', 'leave-own') + '</div></div>'
  }
  if (isEnded(f)) {
    return '<p class=sd-info>' + (s === 'dead' ? 'Died ' : 'Retired ') + esc(when(f.ended_at)) + (f.ender ? ', marked by ' + esc(staffName(f.ender)) : '') + '.' +
      (f.end_note ? ' <i>“' + esc(f.end_note) + '”</i>' : '') + ' The sheet is kept on file and can’t be changed.</p>'
  }
  if (s === 'draft') return '<p class=sd-info>The player hasn’t sent this to staff yet.</p>'
  if (openAsk(f)) {
    return '<p class=sd-info><b>' + esc(ownerName(c)) + ' asked ' + esc(when(f.retire_requested_at)) + ':</b> <i>“' + esc(f.retire_reason) + '”</i></p>' +
      noteBox('Note to the player (they see this)', 'Needed if you keep them active: say why.') +
      '<div class=sd-row-acts>' + sureBtn('Retire ' + n, 'end:retire', 'go') + btn('Keep them active', 'end:keep') + sureBtn('Mark dead', 'end:dead') + '</div>'
  }
  if (s === 'submitted') {
    return noteBox('Note to the player (they see this)', 'Needed when you send it back: say what to change.') +
      '<div class=sd-row-acts>' + btn('Approve ' + n, 'approve', 'go') + btn('Send it back', 'sendback') + '</div>'
  }
  if (s === 'changes') {
    return '<p class=sd-info><b>Sent back ' + esc(when(f.reviewed_at)) + ' by ' + esc(staffName(f.reviewer)) + ':</b> <i>“' + esc(f.staff_note) + '”</i> It comes back here when the player sends it again.</p>'
  }
  // Approved and in play.
  return (f.staff_note ? '<p class=sd-info><b>Note with the approval:</b> <i>“' + esc(f.staff_note) + '”</i></p>' : '') +
    noteBox('Note to the player (they see this)', 'Say what needs to change, or how their story ended.') +
    '<div class=sd-row-acts>' + btn('Open it for changes', 'reopen') + sureBtn('Retire ' + n, 'end:retire') + sureBtn('Mark dead', 'end:dead') + '</div>' +
    '<p class=sd-hint>Opening it for changes unlocks the sheet for the player and moves it to Sent back. Retiring or marking it dead moves it to Past characters for good.</p>'
}

/* ---------- Fights ---------- */
function fightPanel() {
  if (!fights) return wait(fightErr || 'Loading…')
  if (!sel) {
    const f = fights.running[0], d = fights.deaths[0]
    if (!f && !d) return empty('No fights on', 'Fights the game starts, the ones staff arm, and PvP all show up here while they run. Ended fights are kept on the left.')
    pick(f ? 'f:' + f.id : 'd:' + d.id); paintQueue()
  }
  const k = sel.slice(0, 1), id = sel.slice(2)
  if (k === 'd') {
    const d = fights.deaths.find(x => x.id === id)
    if (!d) return empty('Settled', 'That death has been dealt with.')
    const dead = d.death.state === 'dead'
    return '<div class=sd-top><div class=sd-id><div class=sd-kicker>' + tag(dead ? 'Died' : 'Dying', 'r') + '<span>' + esc(d.death.name || 'A fight') + ' · ' + esc(when(d.death.at)) + '</span></div>' +
      '<div class=sd-name>' + esc(d.name || 'Unnamed') + '</div><div class=sd-who>played by ' + esc(d.owner || d.steamid) + '</div></div></div>' +
      '<p class=sd-lede>' + (dead ? 'Died in ' + esc(d.death.name || 'a fight') + '.' : 'Was still dying when ' + esc(d.death.name || 'the fight') + ' ended.') +
      ' Nothing changes on the character until you decide. If they live, they wake up out of the fight and heal as usual.</p>' +
      '<div class=sd-acts>' + msgs() + '<div class=sd-row-acts>' + sureBtn('Confirm the death', 'dead:' + d.id) + btn('They live', 'lives:' + d.id) +
      '<a class=btn href="/builder?c=' + encodeURIComponent(d.id) + '#sheet" target=_blank rel=noopener>Their sheet ↗</a></div></div>'
  }
  if (k === 'e') {
    const f = fights.ended.find(x => x.id === id)
    if (!f) return empty('Not on the list', 'Only the last 25 fights are kept here.')
    const t = f.tally
    return '<div class=sd-top><div class=sd-id><div class=sd-kicker>' + tag(RESULT[f.result] || 'Over') + '<span>' + esc((SOURCE[f.source] || f.source) + (f.zone ? ' · zone ' + f.zone : '') + ' · ended ' + when(f.ended_at)) + '</span></div>' +
      '<div class=sd-name>' + esc(f.name || 'A fight') + '</div></div>' +
      (t ? '<div class=sd-tiles>' + tile('Bystanders safe', t.safe) + tile('Got clear', t.clear) + tile('Hurt', t.hurt, t.hurt ? 'bad' : '') + (t.attackers ? tile('Hurt on purpose', t.attacked, t.attacked ? 'bad' : '') + tile('Attacked by', t.attackers.map(esc).join(', ')) : '') + tile('Ended by', esc(f.ended_by === 'game' ? 'the game' : f.ended_by && me && f.ended_by === me.steamid ? 'you' : f.ended_by ? 'staff' : 'the fight')) + '</div>' : '') + '</div>'
  }
  const f = fights.running.find(x => x.id === id)
  if (!f) return empty('That fight is over', 'It’s under Ended on the left now.')
  const pol = f.policy ? (f.source === 'pvp' ? 'PvP: no bystanders' : f.source === 'street' ? 'Everybody has their own list of who they’re against · ' + (f.policy.bystanders === 'shields' ? 'hostages possible' : 'no hostages') + (f.policy.stray ? ' · stray shots on' : ' · stray shots off') : 'Bystanders: ' + POLICY[f.policy.bystanders][0] + (f.policy.stray ? ' · stray shots on' : ' · stray shots off')) : ''
  const col = (title, list) => '<div class=sd-tile><div class=sd-lab>' + title + '</div><div class=sd-who-list>' +
    (list.length ? list.map(a => '<span>' + esc(a.name) + '</span>' + (a.acting ? tag('Acting', 'p') : tag(a.state === 'Up' ? (a.kind === 'bystander' ? 'In the area' : 'Unhurt') : a.state, TONE[a.state.split(',')[0]] || (/^(Asleep|Incapacitated|Paralyzed|Unaware|Controlled)/.test(a.state) ? 'r' : /^(Bruised|Dazed|Stunned|Entranced|Compelled|Hindered|Immobile|Vulnerable|Defenseless|Impaired|Disabled|Fatigued|Exhausted|Dazzled|Nearly|Half|Blind|Deaf|Nose)/.test(a.state) ? 'y' : '')))).join('') : '<span class=sd-none>None</span><span></span>') + '</div></div>'
  const heroes = f.actors.filter(a => a.kind === 'player'), foes = f.actors.filter(a => a.kind === 'enemy'), bys = f.actors.filter(a => a.kind === 'bystander')
  let h = '<div class=sd-top><div class=sd-id><div class=sd-kicker>' + tag(f.status === 'waiting' ? 'Spawning' : 'Round ' + f.round, 'g') +
    '<span>' + esc((SOURCE[f.source] || f.source) + (f.zone ? ' · zone ' + f.zone : '') + ' · started ' + when(f.created_at)) + '</span></div>' +
    '<div class=sd-name>' + esc(f.name || 'A fight') + '</div><div class=sd-who>' + esc(pol) + '</div></div>' +
    '<div class="sd-tiles two">' + tile('Turn', esc(f.turn || 'Nobody yet')) + tile('Time left', f.turn_ends_s === null ? '–' : f.turn_ends_s + ' s') +
    tile('Waiting on', esc(f.waitingOn.length ? f.waitingOn.join(', ') + ': Toughness roll' : 'Nobody'), 'wide') + '</div></div>'
  h += '<div class="sd-stats three">' + col(f.source === 'pvp' ? 'Fighters' : f.source === 'street' ? 'Players' : 'Heroes', heroes) + (f.source === 'pvp' ? '' : col('Enemies', foes) + col('Bystanders', bys)) + '</div>'
  if (f.noLine.length) h += '<p class=sd-hint>The game named ' + f.noLine.map(esc).join(', ') + ', which isn’t in the bestiary, so they fight with the default line.</p>'
  h += '<div class="sd-tile sd-log"><div class=sd-lab>Last moves</div>' + (f.log.length ? '<ol>' + f.log.slice().reverse().map(t => '<li>' + esc(t) + '</li>').join('') + '</ol>' : '<p>Nothing yet.</p>') + '</div>'
  return h + '<div class=sd-acts>' + msgs() + '<div class=sd-row-acts>' + sureBtn('End the fight', 'stop:' + f.id) +
    '<span class=sd-hint>Stops it now and files it under Ended as “Ended by staff”.</span></div></div>'
}

/* ---------- Encounters ---------- */
function blankSetup() { return { id: '', name: '', zone: '', policy: { bystanders: 'shields', stray: true }, armed: false, spawn: [{ npc: 'thug', count: 3, names: '' }, { npc: 'bystander', count: 4, names: '' }] } }
function blankType() { return { id: '', name: '', group: 'grunt', look: '', line: { minion: true, init: 0, dodge: 2, parry: 2, fort: 2, will: 1, tough: 2, impervious: 0, style: 'brawler', cares: 'leave', nerve: 'breaks', perc: 1, notices: 'ears', attacks: [{ name: 'Strike', bonus: 3, rank: 2, range: 'close' }] } } }
// The form follows the address: a fresh copy when you open something else, kept while you type.
function forms() {
  if (tab === 'encounters' && (!setup || setup.key !== sel)) {
    if (sel === 'new') setup = Object.assign(blankSetup(), { key: 'new' })
    else if (sel && fights) {
      const s = fights.setups.find(z => z.id === sel)
      setup = s ? Object.assign(JSON.parse(JSON.stringify(s)), { key: sel }) : null
      if (setup) setup.spawn.forEach(r => { r.names = r.names.join(', ') })
    } else setup = null
  }
  if (tab === 'bestiary' && (!type || type.key !== sel)) {
    if (sel === 'new') type = Object.assign(blankType(), { key: 'new' })
    else if (sel && fights) {
      const t = entry(sel)
      type = t ? Object.assign(JSON.parse(JSON.stringify(t)), { key: sel, existing: true }) : null
      if (type && type.kind === 'bystander') type.line = Object.assign(blankType().line, { attacks: [] })
    } else type = null
  }
  if (tab === 'gear' && (!item || item.key !== sel)) {
    if (sel === 'new') item = Object.assign(blankItem(), { key: 'new' })
    else if (sel && gear) {
      const g = gear.gear.find(x => gearKey(x) === sel)
      item = g ? Object.assign(blankItem(), JSON.parse(JSON.stringify(g)), { key: sel, existing: true, note: g.note || '' }) : null
      if (item && !item.fx) item.fx = { t: 'other' }
    } else item = null
    gearOpen = ''
  }
}
/* ---------- Gear: the builder's list, and what staff add to it ---------- */
const CARRY_WORD = { hand: 'In a hand', belt: 'On the belt', back: 'On the back', worn: 'Worn' }
const FX_KIND = [['attack', 'Attack'], ['armor', 'Armor'], ['shield', 'Shield'], ['other', 'Other']]
const gearKey = g => g.stock ? 's:' + g.n : g.id
const blankItem = () => ({ id: '', n: '', g: 'Close weapons', carry: 'hand', note: '', offered: true, stock: false, fx: { t: 'attack', eff: 'Damage', r: 2, ranged: false, crit: false } })
// The same sums the server does, so the price moves as the form changes.
function gearBill(fx) {
  const r = Math.max(1, Number(fx.r) || 1)
  if (fx.t === 'attack') return [[fx.eff + ' ' + r + (fx.ranged ? ' at range' : ''), r * (fx.ranged ? 2 : 1)]].concat(fx.crit ? [['Crits on 19–20', 1]] : [])
  if (fx.t === 'armor') return [['+' + r + ' Toughness', r]]
  if (fx.t === 'shield') return [['+' + r + ' Dodge and Parry', r * 2]]
  return [['A useful item', 1]]
}
function gearSays(fx) {
  const r = Math.max(1, Number(fx.r) || 1)
  return fx.t === 'attack' ? fx.eff + ' ' + r + (fx.ranged ? ' at range' : '') + (fx.crit ? ' · crits on 19–20' : '') : fx.t === 'armor' ? '+' + r + ' Toughness' : fx.t === 'shield' ? '+' + r + ' Dodge and Parry' : 'A useful item'
}
const firstBit = d => String(d || '').split('. ')[0].replace(/\.$/, '')
function gearQueue() {
  let h = '<div class=sd-qacts>' + btn('New item', 'new', 'sm go') + '</div>'
  const cur = item && item.g
  gear.groups.forEach((g, gi) => {
    const list = gear.gear.filter(x => x.g === g), off = list.filter(x => !x.offered).length, open = gearOpen ? gearOpen === g : cur ? cur === g : gi === 0
    h += '<button type=button class="sd-grp sd-fold' + (gi === gear.groups.length - 1 && !open ? ' last' : '') + '" data-act="ggrp:' + esc(g) + '" aria-expanded="' + open + '">' + esc(g) +
      ' <span>' + list.length + (off ? ' · ' + off + ' off' : '') + '</span></button>'
    if (open) list.forEach(x => {
      h += row('#gear/' + encodeURIComponent(gearKey(x)), sel === gearKey(x), x.n, esc(firstBit(x.d) + ' · ' + x.ep + ' EP'), !x.offered ? tag('Off', 'r') : x.stock ? tag('Stock') : tag('Custom', 'p'))
    })
  })
  return h
}
function gearPanel() {
  if (!gear) return wait(gearErr || 'Loading…')
  if (!item) return empty(sel ? 'Not found' : 'Pick an item', sel ? 'That item was taken off the list.' : 'Pick one on the left to see it or switch it off, or add something the list doesn’t have.', btn('New item', 'new', 'go'))
  const saved = item.existing ? gear.gear.find(x => gearKey(x) === item.key) : null, st = item.stock, fx = item.fx
  const bill = st ? null : gearBill(fx), total = st ? item.ep : bill.reduce((s, l) => s + l[1], 0)
  const says = st ? firstBit(item.d) : gearSays(fx), own = (saved && saved.owners) || []
  const from = !saved ? 'Not saved yet' : st ? 'From the builder’s list' : 'Added' + (saved.by_name ? ' by ' + saved.by_name : '') + (saved.at ? ' · ' + when(saved.at) : '')
  const dis = st ? ' disabled' : ''
  let h = '<div class=sd-top><div class=sd-id><div class=sd-kicker>' + tag(item.g, 'y') + (st ? tag('Stock') : tag('Custom', 'p')) + (item.offered ? '' : tag('Off', 'r')) + '<span>' + esc(from) + '</span></div>' +
    '<div class=sd-name>' + esc(item.n || 'New item') + '</div><div class=sd-who>' + esc(says + ' · ' + total + ' equipment point' + (total === 1 ? '' : 's')) + '</div></div>' +
    '<div class=sd-side>' + tile('Owned by', own.length ? own.slice(0, 4).map(esc).join('<br>') + (own.length > 4 ? '<br>and ' + (own.length - 4) + ' more' : '') : 'No hero yet') +
    (saved && !st ? '<div class=sd-row-acts>' + sureBtn('Delete', 'delitem:' + saved.id) + '</div>' : '') + '</div></div>' + msgs() +
    '<div class="form two"><div class=fcol><label><span>Name</span><input data-g="n" value="' + esc(item.n) + '" placeholder="Nail bat" maxlength=40' + dis + '></label>' +
    '<div class=rows><label><span>Group</span><select data-g="g"' + dis + '>' + gear.groups.map(g => '<option' + (item.g === g ? ' selected' : '') + '>' + esc(g) + '</option>').join('') + '</select></label></div>' +
    '<div class=rows><span class=k>Carried</span><div class=seg>' + gear.carry.map(c => '<button type=button data-act="gcarry:' + c + '" class="' + (item.carry === c ? 'on' : '') + '"' + dis + '>' + CARRY_WORD[c] + '</button>').join('') + '</div>' +
    '<p class=hint>Where it sits on a hero’s loadout.' + (item.carry === 'belt' ? ' Something on the belt can be held in a hand too.' : '') + '</p></div>' +
    (st ? '' : '<div class=rows><label><span>What players read</span><input data-g="note" value="' + esc(item.note) + '" placeholder="A bat with nails through the end." maxlength=160></label></div>') +
    '<label class=check><input type=checkbox data-g="offered"' + (item.offered ? ' checked' : '') + '>Heroes can buy it in the builder</label>' +
    (item.offered ? '' : '<p class=hint>Heroes who already own one keep it.</p>') + '</div><div class=fcol>'
  if (st) h += '<span class=k>What it does</span><p class=sd-gearsays>' + esc(item.d) + '</p><p class=hint>The builder’s own items keep the book’s numbers. You can stop offering one.</p>'
  else {
    h += '<span class=k>What it does</span><div class=seg>' + FX_KIND.map(k => '<button type=button data-act="gkind:' + k[0] + '" class="' + (fx.t === k[0] ? 'on' : '') + '">' + k[1] + '</button>').join('') + '</div>'
    if (fx.t === 'attack') h += '<div class="fgrid four rows"><label><span>Effect</span><select data-g="fx.eff"><option' + (fx.eff === 'Damage' ? ' selected' : '') + '>Damage</option><option' + (fx.eff === 'Affliction' ? ' selected' : '') + '>Affliction</option></select></label>' +
      '<label><span>Rank</span><input type=number min=1 max=8 data-g="fx.r" value="' + esc(fx.r) + '"></label>' +
      '<label><span>Range</span><select data-g="fx.ranged"><option value=""' + (fx.ranged ? '' : ' selected') + '>Close</option><option value="1"' + (fx.ranged ? ' selected' : '') + '>Ranged</option></select></label>' +
      '<label><span>Crits on</span><select data-g="fx.crit"><option value=""' + (fx.crit ? '' : ' selected') + '>20</option><option value="1"' + (fx.crit ? ' selected' : '') + '>19–20</option></select></label></div>' +
      (fx.eff === 'Affliction' ? '<p class=hint>It works like the stun gun: whoever it hits resists with Fortitude, or ends up Dazed, then Stunned, then out cold.</p>' : '')
    else if (fx.t === 'armor') h += '<div class="fgrid four rows"><label><span>Toughness</span><input type=number min=1 max=6 data-g="fx.r" value="' + esc(fx.r) + '"></label></div><p class=hint>Only the best armor a hero wears counts, and it doesn’t add to Protection.</p>'
    else if (fx.t === 'shield') h += '<div class="fgrid four rows"><label><span>Dodge &amp; Parry</span><input type=number min=1 max=3 data-g="fx.r" value="' + esc(fx.r) + '"></label></div>'
    else h += '<p class=hint>It does nothing in a fight. Say what it’s for under “What players read”.</p>'
  }
  h += '<div class=rows><span class=k>Cost</span><div class=sd-price><strong>' + total + ' EP</strong>' + (bill ? '<ul>' + bill.map(l => '<li>' + esc(l[0]) + ' <span>' + l[1] + '</span></li>').join('') + '</ul>' : '<ul><li>The book’s price <span>' + total + '</span></li></ul>') + '</div>' +
    (st ? '' : '<p class=hint>Worked out from what it does, the same way the book’s own gear is priced.</p>') + '</div>' +
    (item.err ? '<div class=ferr>' + esc(item.err) + '</div>' : '') +
    '<div class=formActs>' + btn(saved ? 'Save changes' : 'Add it', 'saveitem', 'go') + (st ? '' : btn('Undo', 'resetitem', 'quiet')) + '</div></div></div>'
  return h
}

function spawnText(s) {
  return s.spawn.map(r => {
    const t = entry(r.npc), name = t ? t.name : r.npc
    return r.count + ' × ' + name + ((t ? t.kind : r.kind) === 'bystander' && !/bystander/i.test(name) ? ', bystanders' : '')
  }).join(' · ')
}
function setupPanel() {
  if (!fights) return wait(fightErr || 'Loading…')
  if (!setup) return empty(sel ? 'Not found' : 'Pick an encounter', sel ? 'That encounter was deleted.' : 'Pick one on the left to change it or arm it, or build a new one for a game zone.', btn('New encounter', 'new', 'go'))
  const saved = setup.id && fights.setups.find(z => z.id === setup.id)
  let h = '<div class=sd-top><div class=sd-id><div class=sd-kicker>' + (saved ? (saved.armed ? tag('Armed', 'p') : tag('Not armed')) : tag('New', 'p')) +
    '<span>' + esc(saved ? zoneName(saved.zone) + (saved.used_at ? ' · last ran ' + when(saved.used_at) : ' · not run yet') : 'Not saved yet') + '</span></div>' +
    '<div class=sd-name>' + esc(setup.name || (saved ? saved.name : 'New encounter')) + '</div>' +
    (saved ? '<div class=sd-who>' + esc(spawnText(saved)) + '</div>' : '') + '</div>' +
    (saved ? '<div class=sd-row-acts>' + (saved.armed ? btn('Disarm', 'arm:' + saved.id + ':0') : btn('Arm it', 'arm:' + saved.id + ':1', 'go')) + sureBtn('Delete', 'delsetup:' + saved.id) + '</div>' : '') + '</div>'
  return h + msgs() + setupForm()
}
// Who spawns: picked from the bestiary, never typed.
function whoSelect(r, i) {
  let h = '<select data-r="' + i + ':npc" aria-label="Who"><option value="">Pick who</option>'
  GROUPS.forEach(([g, , plural]) => {
    const list = fights.npcTypes.filter(t => t.group === g)
    if (list.length) h += '<optgroup label="' + plural + '">' + list.map(t => '<option value="' + esc(t.id) + '"' + (t.id === r.npc ? ' selected' : '') + '>' +
      esc(t.name + (t.kind === 'bystander' ? '' : ' · ' + (TIERS[t.tier] || 'Tough ' + t.line.tough))) + '</option>').join('') + '</optgroup>'
  })
  // A row saved before the bestiary, or one whose entry has been deleted since.
  if (r.npc && !entry(r.npc)) h += '<option value="' + esc(r.npc) + '" selected>' + esc(r.npc) + ' (not in the bestiary)</option>'
  return h + '</select>'
}
// Zones the game has now, plus the one this encounter already has if the game dropped it.
const zonesNow = () => fights.zones.filter(z => z.active || (setup && z.id === setup.zone))
function zoneSelect() {
  const zs = zonesNow()
  if (!zs.length && !setup.zone) return '<select data-f="zone" disabled><option value="">No zones from the game yet</option></select>'
  return '<select data-f="zone"><option value="">Pick a zone</option>' +
    zs.map(z => '<option value="' + esc(z.id) + '"' + (z.id === setup.zone ? ' selected' : '') + '>' + esc(z.name + (z.district ? ' · ' + z.district : '') + (z.active ? '' : ' (gone from the game)')) + '</option>').join('') +
    (setup.zone && !zs.some(z => z.id === setup.zone) ? '<option value="' + esc(setup.zone) + '" selected>' + esc(setup.zone) + ' (not in the game’s list)</option>' : '') + '</select>'
}
// How many heroes this encounter is a real threat to, which decides whether it can earn them a Hero Point. And whether anybody
// in it finds a hidden hero without listening for them.
function threatText() {
  const foes = setup.spawn.map(r => entry(r.npc)).filter(t => t && t.kind !== 'bystander')
  const deaf = foes.length && foes.every(t => !NOTICES[t.line.notices] || t.line.notices === 'ears') ? ' Nobody in it has a keen nose or heat vision, so it can only find a hidden hero by ear.' : ''
  const sum = setup.spawn.reduce((n, r) => { const t = entry(r.npc); return n + (t ? t.threat || 0 : 0) * Math.max(1, Math.min(30, Math.round(Number(r.count) || 1))) }, 0)
  const n = Math.floor(sum / fights.threat_need + 1e-6)
  return (n < 1 ? 'Too easy to earn anyone a Hero Point.' : 'Strong enough to earn Hero Points for ' + (n === 1 ? 'one hero. Two or more would find it too easy.' : 'up to ' + n + ' heroes.')) + deaf
}
function threatLive() { const el = $('sdThreat'); if (el) el.textContent = threatText() }
function setupForm() {
  let h = '<div class="form two wide"><div class=fcol><div class=fgrid><label><span>Name</span><input data-f="name" value="' + esc(setup.name) + '" maxlength=80 placeholder="First National hold-up"></label>' +
    '<label><span>Zone</span>' + zoneSelect() + '</label></div>' +
    (fights.zones.some(z => z.active) ? '' : '<p class=hint>The game sends its zones when the server starts. A new encounter can’t be saved until it has.</p>') +
    '<div class=rows><div class="rowhead s"><span>Who</span><span>How many</span><span>Names, comma-separated (optional)</span><span></span></div>'
  setup.spawn.forEach((r, i) => {
    const t = entry(r.npc)
    h += '<div class=srow>' + whoSelect(r, i) +
      '<input type=number min=1 max=30 data-r="' + i + ':count" value="' + esc(r.count) + '" aria-label="How many">' +
      '<input data-r="' + i + ':names" value="' + esc(r.names) + '" placeholder="' + (t && t.kind === 'bystander' ? 'Ms. Ortiz, the teller' : 'Benny, Sal') + '" aria-label="Names">' +
      '<button type=button class=x data-act="rmrow:' + i + '" title="Remove">×</button></div>'
  })
  h += '<div class=formActs>' + btn('+ Add a row', 'addrow', 'sm quiet') + '</div></div><p class=hint id=sdThreat>' + esc(threatText()) + '</p></div>' +
    '<div class=fcol><span class=k>Bystanders</span><div class=seg>' + Object.keys(POLICY).map(k => '<button type=button data-act="policy:' + k + '" class="' + (setup.policy.bystanders === k ? 'on' : '') + '">' + POLICY[k][0] + '</button>').join('') + '</div>' +
    '<p class=hint>' + esc(POLICY[setup.policy.bystanders][1]) + '</p>' +
    '<label class=check><input type=checkbox data-f="stray"' + (setup.policy.stray ? ' checked' : '') + '>Stray shots: a ranged miss by 5 or more hits a bystander within 2 m</label>' +
    '<label class=check><input type=checkbox data-f="armed"' + (setup.armed ? ' checked' : '') + '>Armed: starts when a player walks into the zone</label>' +
    (setup.err ? '<div class=ferr>' + esc(setup.err) + '</div>' : '') +
    '<div class=formActs>' + btn(setup.id ? 'Save changes' : 'Save', 'savesetup', 'go') + (setup.id ? btn('Undo changes', 'resetsetup', 'quiet') : '') + '</div></div></div>'
  return h
}

/* ---------- Bestiary ---------- */
const entry = id => fights ? fights.npcTypes.find(t => t.id === id) : undefined
const originTag = t => t.stock ? tag(t.edited ? 'Stock, edited' : 'Stock') : tag('Custom', 'p')
const noRoll = a => a.range === 'area' || a.range === 'perception'
function lineText(l, kind) {
  if (kind === 'bystander') return 'Minion · Toughness 0 · no attacks'
  return (l.minion ? 'Minion · ' : '') + 'Tough ' + l.tough + (l.impervious ? ' (Impervious ' + l.impervious + ')' : '') + ' · Dodge ' + l.dodge + ' · Parry ' + l.parry + (l.attacks.length ? ' · ' + l.attacks.map(a => a.name + ' ' + sgn(a.bonus) + '/' + a.rank).join(', ') : ' · no attacks')
}
// One line for the list: how tough they are and the attack that hits hardest.
const TIERS = { pawn: 'Pawn', easy: 'Easy', challenge: 'Challenge', boss: 'Boss' }
function shortLine(t) {
  if (t.kind === 'bystander') return 'Toughness 0 · no attacks'
  const a = t.line.attacks.reduce((best, x) => (!best || x.rank >= best.rank ? x : best), null)
  return (TIERS[t.tier] ? TIERS[t.tier] + ' · ' : '') + (STYLES[t.line.style] ? STYLES[t.line.style][0] + ' · ' : '') + 'Tough ' + t.line.tough + (a ? ' · ' + a.name + (noRoll(a) ? '' : ' ' + sgn(a.bonus)) + ', rank ' + a.rank : ' · no attacks')
}
const headWho = () => type.group === 'bystander' ? 'Toughness 0 · no attacks' : ['Toughness', 'Dodge', 'Parry'].map((w, i) => w + ' ' + (Number(type.line[['tough', 'dodge', 'parry'][i]]) || 0)).join(' · ')
// The big name and the line under it follow what's being typed.
function headLive() {
  if ($('sdName')) $('sdName').textContent = type.name || 'New enemy'
  if ($('sdWho')) $('sdWho').textContent = headWho()
}
function lookSelect() {
  const cur = type.look || '', ls = fights.looks.filter(l => l.active || l.id === cur)
  if (!ls.length && !cur) return '<select data-t="look" disabled><option value="">No looks from the game yet</option></select>'
  const opt = l => '<option value="' + esc(l.id) + '"' + (l.id === cur ? ' selected' : '') + '>' + esc(l.name + (l.active ? '' : ' (gone from the game)')) + '</option>'
  const part = (label, list) => list.length ? '<optgroup label="' + label + '">' + list.map(opt).join('') + '</optgroup>' : ''
  return '<select data-t="look"><option value="">None picked</option>' +
    part('Enemies', ls.filter(l => l.kind === 'enemy')) + part('Bystanders', ls.filter(l => l.kind === 'bystander')) + part('Others', ls.filter(l => l.kind !== 'enemy' && l.kind !== 'bystander')) +
    (cur && !ls.some(l => l.id === cur) ? '<option value="' + esc(cur) + '" selected>' + esc(cur) + ' (not in the game’s list)</option>' : '') + '</select>'
}
// One choice about how it thinks: the buttons, and what the one that's on does. A machine shrugs off fear, whatever is picked.
function mindRow(k, label, list) {
  const on = list[type.line[k]] ? type.line[k] : Object.keys(list)[0], bot = k === 'nerve' && (type.line.immune || []).includes('will')
  return '<div class=rows><span class=k>' + label + '</span><div class=seg>' + Object.keys(list).map(x => '<button type=button data-act="mind:' + k + ':' + x + '" class="' + (on === x ? 'on' : '') + '" aria-pressed=' + (on === x) + (bot && x === 'breaks' ? ' disabled' : '') + '>' + list[x][0] + '</button>').join('') + '</div>' +
    '<p class=hint>' + esc(bot ? 'It’s a machine, so it never runs.' : list[on][1]) + '</p></div>'
}
function entryPanel() {
  if (!fights) return wait(fightErr || 'Loading…')
  const def = '<p class=sd-hint>An enemy the game spawns that isn’t in the bestiary fights as: ' + esc(lineText(fights.defaults.enemy, 'enemy')) + '.</p>'
  if (!type) return empty(sel ? 'Not found' : 'Pick an entry', sel ? 'That entry was deleted.' : 'Pick one on the left to see its numbers or change them, or make a new enemy.', btn('New enemy', 'new', 'go')) + def
  const saved = type.existing ? entry(type.id) : null
  const G = GROUPS.find(g => g[0] === type.group) || GROUPS[0], by = type.group === 'bystander', l = type.line
  const num = (k, lab) => '<label><span>' + lab + '</span><input type=number min=0 max=20 data-l="' + k + '" value="' + esc(l[k] == null ? 0 : l[k]) + '"></label>'
  const used = saved ? fights.setups.filter(s => s.spawn.some(r => r.npc === saved.id)).map(s => s.name) : []
  const from = !saved ? 'Not saved yet'
    : saved.stock ? (saved.book ? 'From the rulebook' : 'Ready-made') + (saved.edited ? ', changed ' + when(saved.updated_at) : '') + ' · power level ' + saved.level
    : 'Changed ' + when(saved.updated_at) + (saved.level ? ' · power level ' + saved.level : '')
  let h = '<div class=sd-top><div class=sd-id><div class=sd-kicker>' + tag(G[1], G[3]) + (saved ? originTag(saved) : tag('Custom', 'p')) + '<span>' + esc(from) + '</span></div>' +
    '<div class=sd-name id=sdName>' + esc(type.name || 'New enemy') + '</div><div class=sd-who id=sdWho>' + esc(headWho()) + '</div></div>' +
    '<div class=sd-side>' + (used.length ? tile('In ' + (used.length === 1 ? '1 encounter' : used.length + ' encounters'), used.slice(0, 4).map(esc).join('<br>') + (used.length > 4 ? '<br>and ' + (used.length - 4) + ' more' : '')) : '') +
    (saved && !saved.stock ? '<div class=sd-row-acts>' + sureBtn('Delete', 'deltype:' + saved.id) + '</div>' : '') + '</div></div>' + msgs() +
    '<div class="form two"><div class=fcol><label><span>Name</span><input data-t="name" value="' + esc(type.name) + '" placeholder="Vic Lomax" maxlength=60></label>' +
    '<div class=rows><span class=k>Group</span><div class=seg>' + GROUPS.map(g => '<button type=button data-act="group:' + g[0] + '" class="' + (type.group === g[0] ? 'on' : '') + '">' + g[1] + '</button>').join('') + '</div>' +
    '<p class=hint>' + esc(G[4]) + '</p></div>' +
    '<div class=rows><label><span>Looks like</span>' + lookSelect() + '</label>' +
    '<p class=hint>' + (fights.looks.some(l => l.active) ? 'What the game spawns for this entry. With none picked, it uses a stand-in.' : 'The game sends its list of looks when the server starts.') + '</p></div>' + '</div><div class=fcol>'
  if (by) h += '<p class=hint>Bystanders have no numbers to set.</p>'
  else {
    h += '<div class="fgrid four">' + num('init', 'Init') + num('dodge', 'Dodge') + num('parry', 'Parry') + num('fort', 'Fort') + num('will', 'Will') + num('tough', 'Tough') + num('impervious', 'Impervious') + num('perc', 'Perception') + '</div>' +
      '<p class=hint>Impervious: a hit of half this rank or less (rounded up) does nothing, unless it’s Penetrating.' + ((l.immune || []).length ? ' It’s a machine, so anything resisted by Fortitude or Will does nothing to it.' : '') + '</p>' +
      '<div class=rows><div class="rowhead a"><span>Attack</span><span>To hit</span><span>Rank</span><span>Range</span><span>Radius m</span><span></span></div>'
    l.attacks.forEach((a, i) => {
      h += '<div class=arow><input data-a="' + i + ':name" value="' + esc(a.name) + '" maxlength=40 aria-label="Attack name">' +
        '<input type=number min=-5 max=20 data-a="' + i + ':bonus" value="' + esc(noRoll(a) ? '' : a.bonus) + '" aria-label="To hit"' + (noRoll(a) ? ' disabled title="Area and Perception attacks don’t roll to hit"' : '') + '>' +
        '<input type=number min=0 max=20 data-a="' + i + ':rank" value="' + esc(a.rank) + '" aria-label="Rank">' +
        '<select data-a="' + i + ':range" aria-label="Range">' + RANGES.map(([k, t]) => '<option value=' + k + (a.range === k ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>' +
        '<input type=number min=1 max=60 data-a="' + i + ':radius_m" value="' + esc(a.range === 'area' ? (a.radius_m || 9) : '') + '" aria-label="Radius in metres"' + (a.range === 'area' ? '' : ' disabled') + '>' +
        '<button type=button class=x data-act="rmatk:' + i + '" title="Remove">×</button></div>'
    })
    h += (l.attacks.length < 4 ? '<div class=formActs>' + btn('+ Add an attack', 'addatk', 'sm quiet') + '</div>' : '') + '</div>'
  }
  if (!by) h += '<div class=mind><h3>How it thinks</h3>' + mindRow('style', 'Fight style', STYLES) + mindRow('cares', 'Around bystanders', CARES) + mindRow('nerve', 'When it goes badly', NERVE) + mindRow('notices', 'Finding a hidden hero', NOTICES) + '</div>'
  return h + (type.err ? '<div class=ferr>' + esc(type.err) + '</div>' : '') +
    '<div class=formActs>' + btn(type.existing ? 'Save changes' : 'Save', 'savetype', 'go') + (type.existing ? btn('Undo changes', 'resettype', 'quiet') : '') +
    (saved && saved.stock && saved.edited ? sureBtn(saved.book ? 'Back to the book’s numbers' : 'Back to its first numbers', 'resetstock:' + saved.id, 'quiet') : '') + '</div></div></div>' + def
}

/* ---------- typing ---------- */
document.addEventListener('input', e => { readField(e.target) })
document.addEventListener('change', e => {
  const t = e.target
  readField(t)
  if ((t.dataset.r && t.dataset.r.endsWith(':npc')) || (t.dataset.a && t.dataset.a.endsWith(':range'))) paintMain(true)
  if (t.dataset.g && t.dataset.g !== 'n' && t.dataset.g !== 'note') { paintMain(true); if (t.dataset.g === 'g') paintQueue() }
})
function readField(t) {
  const d = t.dataset, v = t.type === 'checkbox' ? t.checked : t.value
  if (t.id === 'sdNote') note = t.value
  if (t.id === 'sdHeroWhy') heroWhy = t.value
  if (t.id === 'sdGrowWhy') growWhy = t.value
  if (d.f && setup) { if (d.f === 'stray') setup.policy.stray = v; else setup[d.f] = v }
  if (d.r && setup) { const [i, k] = d.r.split(':'); setup.spawn[i][k] = v; threatLive() }
  if (d.t && type) type[d.t] = v
  if (d.g && item) {
    if (d.g.startsWith('fx.')) { const k = d.g.slice(3); item.fx[k] = k === 'r' ? Number(v) : k === 'eff' ? v : !!v }
    else item[d.g] = v
    if (item.err) { item.err = ''; document.querySelector('#main .form .ferr')?.remove() }
  }
  if (d.l && type) type.line[d.l] = t.type === 'checkbox' ? v : Number(v)
  if (d.a && type) { const [i, k] = d.a.split(':'); type.line.attacks[i][k] = k === 'name' || k === 'range' ? v : Number(v) }
  if (type && (d.t === 'name' || d.l)) headLive()
  // A form's complaint goes once the form is being fixed.
  const f = (d.f || d.r) ? setup : (d.t || d.l || d.a) ? type : null
  if (f && f.err) { f.err = ''; document.querySelector('#main .form .ferr')?.remove() }
}

/* ---------- buttons ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]')
  if (!b || b.disabled) return
  const act = b.dataset.act, [a, x, y] = act.split(':')
  if (['end', 'stop', 'dead', 'delsetup', 'deltype', 'resetstock', 'delitem', 'lift'].includes(a) && !(a === 'end' && x === 'keep') && sure !== act) {
    sure = act; clearTimeout(sureT); sureT = setTimeout(() => { sure = ''; paintMain(); if (tab === 'season') paintQueue() }, 4000); paintMain(); if (tab === 'season') paintQueue(); return
  }
  sure = ''; clearTimeout(sureT)
  run(a, x, y, b)
})
// After a button: say what happened, or what went wrong, and reload.
function done(r, msg, then) {
  if (r.status === 401) { load(); return false }
  if (!r.ok) { actErr = r.data.error || 'That didn’t go through. Try again.'; paintMain(true); return false }
  actErr = ''; flash = msg || ''; note = ''
  if (then) then()
  load(true); paintMain(true)
  return true
}
function busy(el) { el.disabled = true; el.closest('.sd-acts, .sd-row-acts, .formActs')?.querySelectorAll('button').forEach(z => { z.disabled = true }) }
function review(decision, own, el, reopen) {
  const id = sel, nm = full[id] ? (full[id].data.id.hero || full[id].name) : 'It'
  if (decision === 'changes' && !note.trim()) { actErr = 'Say what needs changing first. The player sees this note.'; paintMain(true); $('sdNote')?.focus(); return }
  busy(el)
  return api('POST', '/api/characters/' + encodeURIComponent(id) + '/review', { decision, note, own, reopen, seen: full[id] && full[id].submitted_at }).then(r => {
    if (r.status === 409 && r.data.own) { ownAsk = id; actErr = ''; return paintMain(true) }
    ownAsk = ''
    // Somebody else was faster, or the player took it back: show the sheet as it is now, with what happened above it.
    if (r.status === 409) { loadFull(id, true); load(true) }
    done(r, decision === 'approve' ? nm + ' is approved and ready to play.' : 'Sent back to the player with your note.', () => loadFull(id, true))
  })
}
function run(a, x, y, el) {
  if (a === 'signout') return api('POST', '/api/auth/logout').then(() => { me = { signedIn: false }; paintAcct(); gate('Signed out', 'Sign in again to use the staff desk.', true) })
  // Sheets
  if (a === 'approve') return review('approve', false, el)
  if (a === 'approve-own') return review('approve', true, el)
  if (a === 'leave-own') { ownAsk = ''; flash = 'Left for another staff member.'; return paintMain(true) }
  if (a === 'sendback' || a === 'reopen') return review('changes', false, el, a === 'reopen')
  if (a === 'end') {
    const id = sel
    if (x === 'keep' && !note.trim()) { actErr = 'Tell the player why they’re staying. They see this note.'; paintMain(true); $('sdNote')?.focus(); return }
    busy(el)
    return api('POST', '/api/characters/' + encodeURIComponent(id) + '/end', { decision: x, note }).then(r =>
      done(r, x === 'keep' ? 'They stay active. The player sees your note.' : x === 'dead' ? 'Marked dead. The sheet is under Past characters now.' : 'Retired. The sheet is under Past characters now.', () => loadFull(id, true)))
  }
  if (a === 'hero') {
    const id = sel
    if (!heroWhy.trim()) { actErr = 'Say why first. It goes in the record.'; paintMain(true); $('sdHeroWhy')?.focus(); return }
    busy(el)
    return api('POST', '/api/characters/' + encodeURIComponent(id) + '/hero', { do: x, note: heroWhy }).then(r =>
      done(r, x === 'give' ? 'Hero Point given.' : 'Hero Point taken.', () => { heroWhy = ''; heroes[id] = r.data }))
  }
  // A change to an approved sheet, and points
  if (a === 'change') {
    const id = sel
    if (x === 'back' && !note.trim()) { actErr = 'Say what needs changing first. The player sees this note.'; paintMain(true); $('sdNote')?.focus(); return }
    busy(el)
    return api('POST', '/api/characters/' + encodeURIComponent(id) + '/growth', { do: x, note, own: y === 'own' }).then(r => {
      if (r.status === 409 && r.data.own) { ownAsk = id; actErr = ''; return paintMain(true) }
      ownAsk = ''
      if (!r.ok) loadGrowth(id, true)
      done(r, x === 'approve' ? 'Approved. It’s on their sheet now.' : 'Sent back to the player with your note.', () => { growth[id] = r.data.growth; const c = chars.find(z => z.id === id); if (c) c.change_asked_at = null; loadFull(id, true) })
    })
  }
  if (a === 'point') {
    const id = sel
    if (!growWhy.trim()) { actErr = 'Give a reason first. The player sees it.'; paintMain(true); $('sdGrowWhy')?.focus(); return }
    busy(el)
    return api('POST', '/api/characters/' + encodeURIComponent(id) + '/growth', { do: x, note: growWhy }).then(r =>
      done(r, x === 'give' ? 'Point given.' : 'Point taken.', () => { growWhy = ''; growth[id] = r.data.growth; loadFull(id, true) }))
  }
  if (a === 'pace') { pace[x] = Number(y); flash = ''; actErr = ''; return paintMain(true) }
  if (a === 'resetpace') { pace = paceOf(season); return paintMain(true) }
  if (a === 'savepace' || a === 'lift') {
    busy(el)
    return api('POST', '/api/staff/season', a === 'lift' ? { do: 'lift' } : pace).then(r => {
      if (!r.ok) { actErr = r.data.error || 'Not saved.'; return paint(true) }
      const keep = a === 'lift' && pace
      season = r.data; pace = keep || paceOf(season); actErr = ''; flash = a === 'lift' ? 'Everyone in play has at least ' + season.season.floor + ' points now.' : 'Saved.'
      Object.keys(growth).forEach(k => { delete growth[k] }); paint(true)
    })
  }
  // Fights
  if (a === 'stop') { busy(el); return api('POST', '/api/staff/battles', { do: 'end', id: x }).then(r => done(r, 'Fight ended. It’s under Ended now.')) }
  if (a === 'lives') { busy(el); return api('POST', '/api/staff/battles', { do: 'lives', charId: x }).then(r => done(r, 'They live. The character can play again once they’ve healed.')) }
  if (a === 'dead') {
    const d = fights.deaths.find(z => z.id === x)
    busy(el)
    return api('POST', '/api/characters/' + encodeURIComponent(x) + '/end', { decision: 'dead', note: 'Died in a fight' + (d && d.death.name ? ': ' + d.death.name : '') + '.' })
      .then(r => done(r, 'Death confirmed. The sheet is under Past characters now.'))
  }
  // Encounters and the bestiary
  if (a === 'new') { location.hash = tab + '/new'; return }
  if (a === 'arm') { busy(el); return api('POST', '/api/staff/setups', { id: x, armed: y === '1' }).then(r => done(r, y === '1' ? 'Armed. It starts when a player walks into the zone.' : 'Disarmed.', () => { if (setup) setup.armed = y === '1' })) }
  if (a === 'delsetup') return fetch('/api/staff/setups?id=' + encodeURIComponent(x), { method: 'DELETE', credentials: 'same-origin' }).then(() => { setup = null; location.hash = 'encounters' })
  if (a === 'addrow') { setup.spawn.push({ npc: '', count: 1, names: '' }); return paintMain(true) }
  if (a === 'rmrow') { setup.spawn.splice(Number(x), 1); return paintMain(true) }
  if (a === 'policy') { setup.policy.bystanders = x; return paintMain(true) }
  if (a === 'resetsetup') { setup = null; forms(); return paintMain(true) }
  if (a === 'savesetup') {
    const body = { name: setup.name, zone: setup.zone, policy: setup.policy, armed: !!setup.armed, spawn: setup.spawn.map(r => ({ npc: r.npc, count: Number(r.count) || 1, names: String(r.names || '') })) }
    if (setup.id) body.id = setup.id
    busy(el)
    return api('POST', '/api/staff/setups', body).then(r => {
      if (!r.ok) { setup.err = r.data.error || 'Not saved.'; return paintMain(true) }
      const id = r.data.id || setup.id
      setup = null; flash = 'Saved.'
      return loadFights().then(() => { if (sel !== id) location.hash = 'encounters/' + id; else { forms(); paintMain(true) } })
    })
  }
  // Gear
  if (a === 'ggrp') { gearOpen = gearOpen === x ? '' : x; return paintQueue() }
  if (a === 'gcarry' && item) { item.carry = x; if (x === 'worn') item.fx = { t: 'armor', r: item.fx.t === 'armor' ? item.fx.r : 1 }; else if (item.fx.t === 'armor') item.fx = { t: 'other' }; return paintMain(true) }
  if (a === 'gkind' && item) {
    item.fx = x === 'attack' ? { t: x, eff: 'Damage', r: 2, ranged: false, crit: false } : x === 'armor' || x === 'shield' ? { t: x, r: 1 } : { t: 'other' }
    if (x === 'armor') item.carry = 'worn'; else if (item.carry === 'worn') item.carry = x === 'shield' ? 'hand' : 'belt'
    return paintMain(true)
  }
  if (a === 'resetitem') { item = null; forms(); return paintMain(true) }
  if (a === 'saveitem' && item) {
    busy(el)
    const body = item.stock ? { stock: item.n, offered: !!item.offered } : { name: item.n, grp: item.g, carry: item.carry, descr: item.note, fx: item.fx, offered: !!item.offered }
    if (!item.stock && item.existing) body.id = item.id
    return api('POST', '/api/staff/gear', body).then(r => {
      if (!r.ok) { item.err = r.data.error || 'Not saved.'; return paintMain(true) }
      const id = item.stock ? item.key : r.data.item.id
      item = null; flash = 'Saved.'
      return loadGear().then(() => { if (sel !== id) location.hash = 'gear/' + encodeURIComponent(id); else { forms(); paint(true) } })
    })
  }
  if (a === 'delitem') {
    busy(el)
    return api('DELETE', '/api/staff/gear?id=' + encodeURIComponent(x)).then(r => {
      if (!r.ok) { actErr = r.data.error || 'That didn’t go through. Try again.'; return paintMain(true) }
      item = null; actErr = ''; location.hash = 'gear'
      return loadGear()
    })
  }
  if (a === 'group') {
    type.group = x
    if (x !== 'bystander' && !type.line.attacks.length) type.line.attacks.push({ name: 'Strike', bonus: 3, rank: 2, range: 'close' })
    return paintMain(true)
  }
  if (a === 'mind') { type.line[x] = y; return paintMain(true) }
  if (a === 'addatk') { type.line.attacks.push({ name: 'Attack', bonus: 3, rank: 2, range: 'close' }); return paintMain(true) }
  if (a === 'rmatk') { type.line.attacks.splice(Number(x), 1); return paintMain(true) }
  if (a === 'resettype') { type = null; forms(); return paintMain(true) }
  if (a === 'savetype') {
    busy(el)
    const body = { name: type.name, group: type.group, look: type.look || '', line: type.line }
    if (type.existing) body.id = type.id
    return api('POST', '/api/staff/npc-types', body).then(r => {
      if (!r.ok) { type.err = r.data.error || 'Not saved.'; return paintMain(true) }
      const id = r.data.type.id
      type = null; flash = 'Saved.'
      return loadFights().then(() => { if (sel !== id) location.hash = 'bestiary/' + id; else { forms(); paintMain(true) } })
    })
  }
  // Deleting one staff made is refused while an encounter still uses it. For a stock entry it puts the book's numbers back.
  if (a === 'deltype' || a === 'resetstock') {
    busy(el)
    return api('DELETE', '/api/staff/npc-types?id=' + encodeURIComponent(x)).then(r => {
      if (!r.ok) { actErr = r.data.error || 'That didn’t go through. Try again.'; return paintMain(true) }
      type = null; actErr = ''
      if (a === 'deltype') { location.hash = 'bestiary'; return loadFights() }
      flash = 'Back to the book’s numbers.'
      return loadFights().then(() => { forms(); paintMain(true) })
    })
  }
}

/* ---------- start ---------- */
route()
fetch('/data/rules.json').then(r => r.json()).then(j => { rules = j; withGear(); paint() }).catch(() => {})
fetch('/api/me', { credentials: 'same-origin' }).then(r => r.json()).catch(() => ({ signedIn: false, available: false })).then(m => {
  me = m; paintAcct()
  if (!m.available) return gate('Not open yet', 'Sign-in isn’t switched on for this site yet.', false)
  if (!m.signedIn) return gate('Staff only', 'Sign in with the Steam account staff know you by.', true)
  if (!m.staff) return gate('Staff only', 'The staff desk is for the people who run the server.', false)
  paint(); load(true)
  // Fights move fast; sheets less so.
  let ticks = 0
  setInterval(() => {
    if (document.hidden || !me.staff) return
    ticks++
    if (tab === 'city') city.tick()
    if (tab === 'phone') phone.tick(); else if (ticks % 3 === 0) phone.peek()
    if (!['sheets', 'phone', 'people', 'city'].includes(tab) || ticks % 3 === 0) loadFights()
    if (ticks % 3 === 0) { loadSheets(); people.tick(); if (tab === 'season') loadSeason() }
  }, 10000)
})
})()
