/* Anthology RP: the staff encounters page.
   Fights on now (end one, confirm a death), encounters staff build for a game zone, and the stat line for each NPC type. */
(() => {
'use strict'
const $ = id => document.getElementById(id)
const esc = x => String(x ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const sgn = n => (n >= 0 ? '+' : '−') + Math.abs(n)
const POLICY = {
  leave: ['Left alone', 'Enemies ignore bystanders. Only stray shots and blasts can hurt them.'],
  shields: ['Hostages', 'A named enemy grabs the nearest bystander and hides behind them. Strays hit the hostage first.'],
  ruthless: ['Ruthless', 'Enemies sometimes shoot a bystander instead of a hero.']
}
const RESULT = { stopped: 'Heroes won', escaped: 'Heroes left', heroes_down: 'Heroes fell', pvp: 'PvP settled', aborted: 'Called off', staff_ended: 'Ended by staff' }
const SOURCE = { game: 'Game crime', staff: 'Staff', pvp: 'PvP' }
const RANGES = [['close', 'Close'], ['ranged', 'Ranged'], ['area', 'Area'], ['perception', 'Perception']]

let me = null, data = null, err = ''
let setup = null, type = null          // the forms being edited
let sure = null, sureT                  // a two-click confirm in progress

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
  return d.toDateString() === now.toDateString() ? 'today at ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}
const btn = (label, act, cl = '') => '<button type=button class="btn ' + cl + '" data-act="' + esc(act) + '">' + label + '</button>'
function sureBtn(label, act, cl) {
  return sure === act ? btn('Sure? ' + label, act, cl + ' danger sure') : btn(label, act, cl + ' danger')
}

/* ---------- the header and the gate ---------- */
function paintAcct() {
  $('acct').innerHTML = me && me.signedIn
    ? (me.avatar ? '<img src="' + esc(me.avatar) + '" alt="">' : '') + '<span class="who">' + esc(me.name || 'Signed in') + '</span><button type=button class=lnk data-act=signout>Sign out</button>'
    : ''
}
function gate(title, text, signin) {
  $('encNote').textContent = ''
  $('encBody').innerHTML = '<div class=encGate><h2>' + esc(title) + '</h2><p>' + esc(text) + '</p>' +
    (signin ? '<a class="btn go" href="/api/auth/steam/login?next=%2Fencounters">Sign in through Steam</a>' : '<a class="btn" href="/builder">Character studio</a>') + '</div>'
}

/* ---------- loading ---------- */
function load() {
  return api('GET', '/api/staff/battles').then(r => {
    if (r.status === 401) return gate('Staff only', 'Sign in with the Steam account staff know you by.', true)
    if (r.status === 403) return gate('Staff only', 'This page is for the people who run the server.', false)
    if (!r.ok) { err = r.data.error || 'The site didn’t answer. Trying again shortly.'; return paint() }
    err = ''; data = r.data; paint()
  }).catch(() => { err = 'The site didn’t answer. Trying again shortly.'; paint() })
}

/* ---------- painting ---------- */
function paint() {
  if (!data) { $('encBody').innerHTML = '<p class=encWait>' + esc(err || 'Loading…') + '</p>'; return }
  const armed = data.setups.filter(s => s.armed).length
  $('encNote').textContent = (data.running.length ? data.running.length + (data.running.length === 1 ? ' fight' : ' fights') + ' on now' : 'No fights on') +
    ' · ' + (armed ? armed + ' armed' : 'nothing armed') + (data.deaths.length ? ' · ' + data.deaths.length + ' to confirm' : '')
  if (!$('colLive')) {
    $('encBody').innerHTML = '<div class=encGrid>' +
      '<section class=col id=colLive></section>' +
      '<section class="col main"><div id=setupList></div><div id=setupForm></div></section>' +
      '<section class=col><div id=typeList></div><div id=typeForm></div></section></div>'
  }
  paintLive(); paintSetups(); paintTypes()
  if (!$('setupForm').dataset.done) paintSetupForm()
  if (!$('typeForm').dataset.done) paintTypeForm()
}

function paintLive() {
  let h = err ? '<div class=ferr>' + esc(err) + '</div>' : ''
  h += '<div class=blk><div class=sec><h2>On now</h2></div>'
  if (!data.running.length) h += '<p class=empty>No fights going on.</p>'
  for (const f of data.running) {
    h += '<div class="ec live"><div class=top><h3>' + esc(f.name || 'A fight') + '</h3><span class="tag ' + (f.status === 'waiting' ? 'b' : 'g') + '">' + (f.status === 'waiting' ? 'Spawning' : 'Round ' + f.round) + '</span></div>' +
      '<div class=meta>' + esc(SOURCE[f.source] || f.source) + (f.zone ? ' · <b>' + esc(f.zone) + '</b>' : '') + (f.turn ? ' · turn: <b>' + esc(f.turn) + '</b>' : '') + ' · ' + esc(when(f.created_at)) + '</div>' +
      '<div class=chips>' + f.players.map(p => '<span class="chip' + (p.down || p.gone ? ' down' : '') + '">' + esc(p.name) + '</span>').join('') + '</div>'
    if (f.source !== 'pvp') {
      h += '<p>Enemies standing: ' + f.enemies.standing + ' of ' + f.enemies.total +
        (f.bystanders.standing + f.bystanders.hurt + f.bystanders.clear ? '. Bystanders: ' + f.bystanders.standing + ' in danger, ' + f.bystanders.clear + ' clear, ' + f.bystanders.hurt + ' hurt.' : '.') + '</p>'
    }
    if (f.noLine.length) h += '<p>No stat line yet for ' + f.noLine.map(esc).join(', ') + ', so they fight with the default.</p>'
    h += '<div class=acts>' + sureBtn('End this fight', 'end:' + f.id, 'sm') + '</div></div>'
  }
  h += '</div>'
  if (data.deaths.length) {
    h += '<div class=blk><div class=sec><h2>Deaths to confirm</h2></div>'
    for (const d of data.deaths) {
      const dead = d.death.state === 'dead'
      h += '<div class="ec warn"><div class=top><h3>' + esc(d.name || 'Unnamed') + '</h3><span class="tag r">' + (dead ? 'Died' : 'Dying') + '</span></div>' +
        '<div class=meta>' + esc(d.owner || d.steamid) + ' · ' + esc(when(d.death.at)) + '</div>' +
        '<p>' + (dead ? 'Died in ' : 'Was still dying when this ended: ') + esc(d.death.name || 'a fight') + '. Nothing changes on the character until you decide.</p>' +
        '<div class=acts>' + sureBtn('Confirm the death', 'dead:' + d.id, 'sm') + btn('They live', 'lives:' + d.id, 'sm') + '</div></div>'
    }
    h += '</div>'
  }
  h += '<div class=blk><div class=sec><h2>Ended</h2></div>'
  if (!data.ended.length) h += '<p class=empty>No fights yet.</p>'
  for (const f of data.ended) {
    const t = f.tally
    h += '<div class=ec><div class=top><h3>' + esc(f.name || 'A fight') + '</h3><span class=tag>' + esc(RESULT[f.result] || f.result || 'Over') + '</span></div>' +
      '<div class=meta>' + esc(SOURCE[f.source] || f.source) + (f.zone ? ' · ' + esc(f.zone) : '') + ' · ' + esc(when(f.ended_at)) + '</div>' +
      (t && (t.safe || t.clear || t.hurt) ? '<p>Bystanders: ' + t.safe + ' safe, ' + t.clear + ' got clear, ' + t.hurt + ' hurt.</p>' : '') + '</div>'
  }
  $('colLive').innerHTML = h + '</div>'
}

// "3 × Gunman · 6 × Civilian, bystanders (Ms. Ortiz, the teller…)"
function spawnText(s) {
  return s.spawn.map(r => {
    const t = data.npcTypes.find(x => x.id === r.npc), name = t ? t.name : r.npc
    const names = r.names.filter(n => n !== name)
    return r.count + ' × ' + name + (r.kind === 'bystander' ? ', bystanders' : '') +
      (names.length ? ' (' + names.slice(0, 3).join(', ') + (names.length > 3 || names.length < r.count ? '…' : '') + ')' : '')
  }).join(' · ')
}
function paintSetups() {
  let h = '<div class=blk><div class=sec><h2>Encounters</h2>' + btn('New encounter', 'newsetup', 'sm go') + '</div>'
  if (!data.setups.length) h += '<p class=empty>None built yet.</p>'
  for (const s of data.setups) {
    const z = data.zones.find(x => x.id === s.zone)
    h += '<div class="ec' + (s.armed ? ' armed' : '') + '"><div class=top><h3>' + esc(s.name) + '</h3>' + (s.armed ? '<span class="tag y">Armed</span>' : '<span class=tag>Not armed</span>') + '</div>' +
      '<div class=meta><b>' + esc(z ? z.name : s.zone) + '</b>' + (z && z.district ? ' · ' + esc(z.district) : '') + ' · ' + esc(POLICY[s.policy.bystanders][0]) + (s.policy.stray ? ' · stray shots' : '') +
      (s.used_at ? ' · last ran ' + esc(when(s.used_at)) : '') + '</div>' +
      '<p>' + esc(spawnText(s)) + '</p>' +
      '<div class=acts>' + (s.armed ? btn('Disarm', 'arm:' + s.id + ':0', 'sm') : btn('Arm', 'arm:' + s.id + ':1', 'sm go')) +
      btn('Edit', 'editsetup:' + s.id, 'sm quiet') + sureBtn('Delete', 'delsetup:' + s.id, 'sm') + '</div></div>'
  }
  $('setupList').innerHTML = h + '</div>'
}

/* ---------- the encounter form ---------- */
function blankSetup() { return { id: '', name: '', zone: '', policy: { bystanders: 'shields', stray: true }, armed: false, spawn: [{ npc: '', kind: 'enemy', count: 3, names: '' }, { npc: '', kind: 'bystander', count: 4, names: '' }] } }
function paintSetupForm() {
  const el = $('setupForm')
  el.dataset.done = '1'
  if (!setup) { el.innerHTML = ''; return }
  const ids = data.npcTypes.map(t => t.id)
  const zoneField = data.zones.length
    ? '<select data-f="zone"><option value="">Pick a zone</option>' + data.zones.map(z => '<option value="' + esc(z.id) + '"' + (z.id === setup.zone ? ' selected' : '') + '>' + esc(z.name + (z.district ? ' · ' + z.district : '') + (z.active ? '' : ' (gone from the game)')) + '</option>').join('') + '</select>'
    : '<input data-f="zone" value="' + esc(setup.zone) + '" placeholder="bank_main">'
  let h = '<div class=form><h3>' + (setup.id ? 'Edit encounter' : 'New encounter') + '</h3>' +
    '<div class=fgrid><label><span>Name</span><input data-f="name" value="' + esc(setup.name) + '" maxlength=80 placeholder="First National hold-up"></label>' +
    '<label><span>Zone</span>' + zoneField + '</label></div>' +
    (data.zones.length ? '' : '<p class=hint>The game sends its zone list when the server starts. Until then, type the zone id the game uses.</p>') +
    '<div class=rows><div class="rowhead s"><span>NPC type</span><span>Who</span><span>How many</span><span>Names, comma-separated (optional)</span><span></span></div>'
  setup.spawn.forEach((r, i) => {
    h += '<div class=srow><input list=npcIds data-r="' + i + ':npc" value="' + esc(r.npc) + '" placeholder="npc_thug">' +
      '<select data-r="' + i + ':kind"><option value=enemy' + (r.kind === 'enemy' ? ' selected' : '') + '>Enemies</option><option value=bystander' + (r.kind === 'bystander' ? ' selected' : '') + '>Bystanders</option></select>' +
      '<input type=number min=1 max=30 data-r="' + i + ':count" value="' + esc(r.count) + '">' +
      '<input data-r="' + i + ':names" value="' + esc(Array.isArray(r.names) ? r.names.join(', ') : r.names) + '" placeholder="' + (r.kind === 'bystander' ? 'Ms. Ortiz, the teller' : 'Vic Lomax') + '">' +
      '<button type=button class=x data-act="rmrow:' + i + '" title="Remove">×</button></div>'
  })
  h += '<datalist id=npcIds>' + ids.map(x => '<option value="' + esc(x) + '">').join('') + '</datalist>' +
    '<div class=formActs>' + btn('+ Add a row', 'addrow', 'sm quiet') + '</div></div>' +
    '<div class=rows><span class=k>Bystanders</span><div class=seg>' + Object.keys(POLICY).map(k => '<button type=button data-act="policy:' + k + '" class="' + (setup.policy.bystanders === k ? 'on' : '') + '">' + POLICY[k][0] + '</button>').join('') + '</div>' +
    '<p class=hint>' + esc(POLICY[setup.policy.bystanders][1]) + '</p>' +
    '<label class=check><input type=checkbox data-f="stray"' + (setup.policy.stray ? ' checked' : '') + '>Stray shots: a ranged miss by 5 or more hits a bystander within 2 m</label>' +
    '<label class=check><input type=checkbox data-f="armed"' + (setup.armed ? ' checked' : '') + '>Armed: starts when a player walks into the zone</label></div>' +
    (setup.err ? '<div class=ferr>' + esc(setup.err) + '</div>' : '') +
    '<div class=formActs>' + btn('Save', 'savesetup', 'go') + btn('Cancel', 'cancelsetup', 'quiet') + '</div></div>'
  el.innerHTML = h
}

/* ---------- NPC types ---------- */
function lineText(l, kind) {
  if (kind === 'bystander') return 'Minion · Toughness 0 · no attacks'
  return (l.minion ? 'Minion · ' : '') + 'Tough ' + l.tough + ' · Dodge ' + l.dodge + ' · Parry ' + l.parry + (l.attacks.length ? ' · ' + l.attacks.map(a => a.name + ' ' + sgn(a.bonus) + '/' + a.rank).join(', ') : ' · no attacks')
}
function paintTypes() {
  const d = data.defaults.enemy
  let h = '<div class=blk><div class=sec><h2>NPC types</h2>' + btn('New type', 'newtype', 'sm go') + '</div>' +
    '<p class=hint>A type with no line here fights as: ' + esc(lineText(d, 'enemy')) + '.</p>'
  if (!data.npcTypes.length) h += '<p class=empty>None yet.</p>'
  for (const t of data.npcTypes) {
    h += '<div class="trow' + (type && type.id === t.id && type.existing ? ' on' : '') + '" data-act="edittype:' + esc(t.id) + '"><div><b>' + esc(t.name) + '</b> <code>' + esc(t.id) + '</code></div><div class=sum>' + esc(lineText(t.line, t.kind)) + '</div></div>'
  }
  $('typeList').innerHTML = h + '</div>'
}
function blankType() { return { id: '', name: '', kind: 'enemy', line: { minion: true, init: 0, dodge: 2, parry: 2, fort: 2, will: 1, tough: 2, attacks: [{ name: 'Strike', bonus: 3, rank: 2, range: 'close' }] } } }
function paintTypeForm() {
  const el = $('typeForm')
  el.dataset.done = '1'
  if (!type) { el.innerHTML = ''; return }
  const l = type.line, num = (k, lab) => '<label><span>' + lab + '</span><input type=number min=0 max=20 data-l="' + k + '" value="' + esc(l[k]) + '"></label>'
  let h = '<div class=form><h3>' + (type.existing ? 'Edit type' : 'New type') + '</h3>' +
    '<div class=fgrid><label><span>Game id</span><input data-t="id" value="' + esc(type.id) + '" placeholder="npc_thug"' + (type.existing ? ' readonly' : '') + '></label>' +
    '<label><span>Shown as</span><input data-t="name" value="' + esc(type.name) + '" placeholder="Thug" maxlength=60></label></div>' +
    '<div class=rows><span class=k>Who</span><div class=seg>' +
    '<button type=button data-act="kind:enemy" class="' + (type.kind === 'enemy' ? 'on' : '') + '">Enemy</button><button type=button data-act="kind:bystander" class="' + (type.kind === 'bystander' ? 'on' : '') + '">Bystander</button></div></div>'
  if (type.kind === 'bystander') {
    h += '<p class=hint>Bystanders are always minions with Toughness 0: one failed roll and they’re down.</p>'
  } else {
    h += '<div class="fgrid six rows">' + num('init', 'Init') + num('dodge', 'Dodge') + num('parry', 'Parry') + num('fort', 'Fort') + num('will', 'Will') + num('tough', 'Tough') + '</div>' +
      '<label class=check><input type=checkbox data-l="minion"' + (l.minion ? ' checked' : '') + '>Minion: any failed Toughness roll takes them out</label>' +
      '<div class=rows><div class="rowhead a"><span>Attack</span><span>Bonus</span><span>Rank</span><span>Range</span><span>Radius m</span><span></span></div>'
    l.attacks.forEach((a, i) => {
      h += '<div class=arow><input data-a="' + i + ':name" value="' + esc(a.name) + '" maxlength=40>' +
        '<input type=number min=-5 max=20 data-a="' + i + ':bonus" value="' + esc(a.bonus) + '">' +
        '<input type=number min=0 max=20 data-a="' + i + ':rank" value="' + esc(a.rank) + '">' +
        '<select data-a="' + i + ':range">' + RANGES.map(([k, t]) => '<option value=' + k + (a.range === k ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>' +
        '<input type=number min=1 max=60 data-a="' + i + ':radius_m" value="' + esc(a.range === 'area' ? (a.radius_m || 9) : '') + '"' + (a.range === 'area' ? '' : ' disabled') + '>' +
        '<button type=button class=x data-act="rmatk:' + i + '" title="Remove">×</button></div>'
    })
    h += (l.attacks.length < 4 ? '<div class=formActs>' + btn('+ Add an attack', 'addatk', 'sm quiet') + '</div>' : '') + '</div>'
  }
  h += (type.err ? '<div class=ferr>' + esc(type.err) + '</div>' : '') +
    '<div class=formActs>' + btn('Save', 'savetype', 'go') + btn('Cancel', 'canceltype', 'quiet') +
    (type.existing ? sureBtn('Delete', 'deltype:' + type.id, '') : '') + '</div></div>'
  el.innerHTML = h
}

/* ---------- typing into the forms ---------- */
document.addEventListener('input', e => { readField(e.target) })
document.addEventListener('change', e => {
  const t = e.target
  readField(t)
  if (t.dataset.r && t.dataset.r.endsWith(':kind')) paintSetupForm()
  if (t.dataset.a && t.dataset.a.endsWith(':range')) paintTypeForm()
})
function readField(t) {
  const d = t.dataset, v = t.type === 'checkbox' ? t.checked : t.value
  if (d.f && setup) { if (d.f === 'stray') setup.policy.stray = v; else setup[d.f] = v }
  if (d.r && setup) { const [i, k] = d.r.split(':'); setup.spawn[i][k] = v }
  if (d.t && type) type[d.t] = v
  if (d.l && type) type.line[d.l] = t.type === 'checkbox' ? v : Number(v)
  if (d.a && type) { const [i, k] = d.a.split(':'); type.line.attacks[i][k] = k === 'name' || k === 'range' ? v : Number(v) }
}

/* ---------- buttons ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]')
  if (!b) return
  const [a, x, y] = b.dataset.act.split(':')
  // A two-click confirm: the first click asks, a second within 4 seconds does it.
  if (['end', 'dead', 'delsetup', 'deltype'].includes(a) && sure !== b.dataset.act) {
    sure = b.dataset.act; clearTimeout(sureT); sureT = setTimeout(() => { sure = null; repaint() }, 4000); repaint(); return
  }
  sure = null
  run(a, x, y)
})
function repaint() { if (data) { paintLive(); paintSetups(); if (type) paintTypeForm() } }
function after(r) {
  if (r.status === 401) { load(); return false }
  if (!r.ok) { err = r.data.error || 'That didn’t work.'; paint(); return false }
  err = ''; return true
}
function run(a, x, y) {
  if (a === 'signout') return api('POST', '/api/auth/logout').then(() => { me = { signedIn: false }; paintAcct(); gate('Signed out', 'Sign in again to run encounters.', true) })
  if (a === 'end') return api('POST', '/api/staff/battles', { do: 'end', id: x }).then(r => after(r) && load())
  if (a === 'lives') return api('POST', '/api/staff/battles', { do: 'lives', charId: x }).then(r => after(r) && load())
  if (a === 'dead') {
    const d = data.deaths.find(z => z.id === x)
    return api('POST', '/api/characters/' + encodeURIComponent(x) + '/end', { decision: 'dead', note: 'Died in a fight' + (d && d.death.name ? ': ' + d.death.name : '') + '.' }).then(r => after(r) && load())
  }
  if (a === 'arm') return api('POST', '/api/staff/setups', { id: x, armed: y === '1' }).then(r => after(r) && load())
  if (a === 'delsetup') return fetch('/api/staff/setups?id=' + encodeURIComponent(x), { method: 'DELETE', credentials: 'same-origin' }).then(() => { if (setup && setup.id === x) setup = null; paintSetupForm(); load() })
  if (a === 'newsetup') { setup = blankSetup(); return paintSetupForm() }
  if (a === 'editsetup') {
    const s = data.setups.find(z => z.id === x); if (!s) return
    setup = JSON.parse(JSON.stringify(s)); setup.spawn.forEach(r => { r.names = r.names.join(', ') })
    paintSetupForm(); return $('setupForm').scrollIntoView({ block: 'nearest' })
  }
  if (a === 'cancelsetup') { setup = null; return paintSetupForm() }
  if (a === 'addrow') { setup.spawn.push({ npc: '', kind: 'enemy', count: 1, names: '' }); return paintSetupForm() }
  if (a === 'rmrow') { setup.spawn.splice(Number(x), 1); return paintSetupForm() }
  if (a === 'policy') { setup.policy.bystanders = x; return paintSetupForm() }
  if (a === 'savesetup') {
    const body = { name: setup.name, zone: setup.zone, policy: setup.policy, armed: !!setup.armed, spawn: setup.spawn.map(r => ({ npc: String(r.npc).trim(), kind: r.kind, count: Number(r.count) || 1, names: String(r.names || '') })) }
    if (setup.id) body.id = setup.id
    return api('POST', '/api/staff/setups', body).then(r => {
      if (!r.ok) { setup.err = r.data.error || 'Not saved.'; return paintSetupForm() }
      setup = null; paintSetupForm(); load()
    })
  }
  if (a === 'newtype') { type = blankType(); paintTypes(); return paintTypeForm() }
  if (a === 'edittype') {
    const t = data.npcTypes.find(z => z.id === x); if (!t) return
    type = JSON.parse(JSON.stringify(t)); type.existing = true
    if (type.kind === 'bystander') type.line = Object.assign(blankType().line, { attacks: [] })
    paintTypes(); return paintTypeForm()
  }
  if (a === 'canceltype') { type = null; paintTypes(); return paintTypeForm() }
  if (a === 'kind') {
    type.kind = x
    if (x === 'enemy' && !type.line.attacks.length) type.line.attacks.push({ name: 'Strike', bonus: 3, rank: 2, range: 'close' })
    return paintTypeForm()
  }
  if (a === 'addatk') { type.line.attacks.push({ name: 'Attack', bonus: 3, rank: 2, range: 'close' }); return paintTypeForm() }
  if (a === 'rmatk') { type.line.attacks.splice(Number(x), 1); return paintTypeForm() }
  if (a === 'savetype') {
    return api('POST', '/api/staff/npc-types', { id: String(type.id).trim(), name: type.name, kind: type.kind, line: type.line }).then(r => {
      if (!r.ok) { type.err = r.data.error || 'Not saved.'; return paintTypeForm() }
      type = null; paintTypeForm(); load()
    })
  }
  if (a === 'deltype') return fetch('/api/staff/npc-types?id=' + encodeURIComponent(x), { method: 'DELETE', credentials: 'same-origin' }).then(() => { type = null; paintTypeForm(); load() })
}

/* ---------- start ---------- */
fetch('/api/me', { credentials: 'same-origin' }).then(r => r.json()).catch(() => ({ signedIn: false, available: false })).then(m => {
  me = m; paintAcct()
  if (!m.available) return gate('Not open yet', 'Sign-in isn’t switched on for this site yet.', false)
  if (!m.signedIn) return gate('Staff only', 'Sign in with the Steam account staff know you by.', true)
  if (!m.staff) return gate('Staff only', 'This page is for the people who run the server.', false)
  load()
  setInterval(() => { if (!document.hidden && data) load() }, 10000)
})
})()
