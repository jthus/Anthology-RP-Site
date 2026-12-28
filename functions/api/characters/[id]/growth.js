import { json, fail, requireUser, body, loadChar, isEnded, endedMessage, withServerFacts, check, SHEET, MAX_BYTES } from '../../../../lib/server.js';
import { rulesFor } from '../../../../lib/gear.js';
import { GROW, seasonOf, growthView, changeOf, heldBy, adjust, growLine, levelOf } from '../../../../lib/grow-db.js';
import { staffDid } from '../../../../lib/staff-log.js';

const sheetOf = row => withServerFacts(row, JSON.parse(row.data || '{}'));
const RACE = 'The sheet changed at the same moment. Look at it again and try once more.';

async function show(env, id, rules, s, extra) {
  const row = await loadChar(env, id);
  return json({ ok: true, ...(extra || {}), growth: await growthView(env, row, SHEET.compute(sheetOf(row), rules), s) });
}
// Put a bought sheet on the character. Only lands if nothing else touched it since it was read.
async function save(env, row, data, change, rules) {
  const text = JSON.stringify(data);
  if (text.length > MAX_BYTES) return false;
  const c = check(data, rules), now = Math.max(Date.now(), (row.updated_at || 0) + 1), waiting = change && change.state === 'waiting';
  const r = await env.DB.prepare(
    `UPDATE characters SET data = ?, spent = ?, budget = ?, ok = ?, issues = ?, growth_change = ?, growth_asked_at = ?, updated_at = ?
     WHERE id = ? AND status = 'approved' AND COALESCE(updated_at, 0) = ? AND earned >= ?`
  ).bind(text, c.spent, c.budget, c.ok ? 1 : 0, JSON.stringify(c.issues), change ? JSON.stringify(change) : null, waiting ? change.at : null, now, row.id, row.updated_at || 0, row.earned || 0).run();
  return r.meta.changes === 1;
}
const lineOf = l => ({ t: l.t, cost: l.cost });
// The new power, or the extra or the sense, as it would sit on the sheet, so staff read what they're approving.
function powerOf(res, rules) {
  const out = [];
  res.lines.filter(l => l.staff).forEach(l => {
    const o = l.op, i = res.sheet.powers.findIndex((q, j) => GROW.pid(q, j) === String(l.pid)), p = res.sheet.powers[i], pr = res.cs.powers[i];
    if (pr) out.push({ kind: o.t === 'pick' ? 'extra' : o.t, name: p.name || p.n, line: SHEET.powerLine(pr, rules), look: p.look || '', cost: l.cost, extra: o.t === 'extra' ? o.n : o.t === 'pick' ? l.t.slice((p.name || p.n).length + 2) : '' });
  });
  return out;
}

// A hero's growth: level, points, the change waiting for staff, and the last things that earned or spent a point.
export async function onRequestGet({ request, env, params }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  const row = await loadChar(env, params.id);
  if (!row || (row.steamid !== u.s.sid && !u.me.staff)) return fail(404, 'No character here.');
  return show(env, row.id, await rulesFor(env));
}

// The hero's player: {do:"spend", ops:[...]} (js/grow-rules.js says what a step looks like), {do:"cancel"} takes a
// change back from staff, {do:"seen"} puts the new-level notice away.
// Staff: {do:"give"|"take", note} moves one point; {do:"approve"|"back", note, own} answers a change.
export async function onRequestPost({ request, env, params }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  const row = await loadChar(env, params.id), mine = !!row && row.steamid === u.s.sid;
  if (!row || (!mine && !u.me.staff)) return fail(404, 'No character here.');
  if (isEnded(row)) return fail(409, endedMessage(row));
  const b = await body(request).catch(() => null), what = b && b.do, note = String((b && b.note) || '').trim();
  const player = ['spend', 'cancel', 'seen'].includes(what), staff = ['give', 'take', 'approve', 'back'].includes(what);
  if (!player && !staff) return fail(400, 'Choose spend, cancel, seen, give, take, approve or back.');
  if (player && !mine) return fail(403, 'Only the player can do this.');
  if (staff && !u.me.staff) return fail(403, 'Only staff can do this.');
  if (row.status !== 'approved') return fail(409, 'Points are spent here once the sheet is approved. Until then, spend them in the builder.');
  const rules = await rulesFor(env), s = await seasonOf(env), waiting = changeOf(row);
  const name = row.name || 'Unnamed', did = text => staffDid(env, u.s.sid, text, { why: note, about: row.steamid, item: 'sheet:' + row.id });

  if (what === 'seen') {
    await env.DB.prepare('UPDATE characters SET level_seen = ? WHERE id = ?').bind(levelOf(row.earned, row.kind), row.id).run();
    return show(env, row.id, rules, s);
  }

  if (what === 'spend') {
    const ops = GROW.merge(Array.isArray(b.ops) ? b.ops.slice(0, 60).filter(o => o && typeof o === 'object') : []);
    const now = ops.filter(o => !GROW.needsStaff(o)), later = ops.filter(GROW.needsStaff);
    if (!ops.length) return fail(400, 'Pick something first.');
    if (later.length && waiting && waiting.state === 'waiting') return fail(409, 'Staff are still reading your last change. Wait for their answer, or take it back first.');
    const sheet = sheetOf(row), have = SHEET.compute(sheet, rules);
    const first = now.length ? GROW.buy(sheet, now, rules) : { sheet, lines: [], cost: 0 };
    if (first.error) return fail(422, first.error);
    // Whatever staff have to read is tried on top, so the two can't clash once it's approved.
    const ask = later.length ? later : waiting && waiting.state === 'waiting' ? waiting.ops : [];
    const second = ask.length ? GROW.buy(first.sheet, ask, rules) : { lines: [], cost: 0 };
    if (second.error) return fail(422, later.length ? second.error : 'That clashes with the change staff are reading. ' + second.error);
    const left = have.budget - have.spent.total;
    if (first.cost + second.cost > left) return fail(422, 'That costs ' + GROW.points(first.cost + second.cost) + (later.length || !ask.length ? '' : ', counting the change staff are reading') + ', and you have ' + Math.max(0, left) + '.');
    let change = waiting;
    if (ask.length) change = { state: 'waiting', ops: ask, lines: second.lines.map(lineOf), cost: second.cost, at: later.length ? Date.now() : waiting.at, power: powerOf(second, rules) };
    if (!await save(env, row, first.sheet, change, rules)) return fail(409, RACE);
    for (const l of first.lines) await growLine(env, row.id, { delta: -l.cost, total: row.earned || 0, why: 'spent', note: l.t });
    return show(env, row.id, rules, s, { spent: first.lines.map(lineOf), sent: later.length ? second.lines.map(lineOf) : [] });
  }

  if (what === 'cancel') {
    if (!waiting) return fail(409, 'There’s nothing to take back.');
    if (!await save(env, row, sheetOf(row), null, rules)) return fail(409, RACE);
    return show(env, row.id, rules, s);
  }

  if (what === 'give' || what === 'take') {
    if (!note) return fail(400, 'Say why. The player sees it.');
    const d = what === 'give' ? 1 : -1, was = row.earned || 0;
    if (d > 0 && was >= s.cap) return fail(409, 'They’re at the top level for the season, so there’s no room for another point.');
    if (d < 0) {
      if (!was) return fail(409, 'They haven’t earned any points to take.');
      const now = SHEET.compute(sheetOf(row), rules), then = SHEET.compute(sheetOf(Object.assign({}, row, { earned: was - 1 })), rules);
      if (then.budget < then.spent.total + heldBy(row)) return fail(409, 'They’ve spent every point they have, so there’s none to take.');
      if (then.pl < now.pl && then.issues.some(i => i.lvl === 'err' && !now.issues.some(j => j.msg === i.msg))) return fail(409, 'That would drop them to level ' + then.pl + ', and their sheet already uses the room level ' + now.pl + ' gave them.');
    }
    if (!await adjust(env, row, d, note.slice(0, 200), u.s.sid, s)) return fail(409, RACE);
    await did(d > 0 ? 'gave ' + name + ' a power point' : 'took a power point from ' + name);
    return show(env, row.id, rules, s);
  }

  // Staff answer a change.
  if (!waiting || waiting.state !== 'waiting') return fail(409, 'There’s no change waiting on this sheet. The player may have taken it back.');
  if (what === 'back') {
    if (!note) return fail(400, 'Say why you’re sending it back. The player sees it.');
    const change = Object.assign({}, waiting, { state: 'back', note: note.slice(0, 2000), by: { steamid: u.s.sid, name: u.me.name }, at: Date.now() });
    if (!await save(env, row, sheetOf(row), change, rules)) return fail(409, RACE);
    await did('sent back a change to ' + (mine ? 'their own sheet (' + name + ')' : name + '’s sheet'));
    return show(env, row.id, rules, s);
  }
  // As on a new sheet: staff can approve their own, but they're asked first, and the record says who did.
  if (mine && b.own !== true) return fail(409, 'This is your own sheet. Another staff member should really check it.', { own: true });
  const sheet = sheetOf(row), have = SHEET.compute(sheet, rules), done = GROW.buy(sheet, waiting.ops, rules);
  if (done.error) return fail(409, 'It doesn’t fit the sheet any more: ' + done.error);
  if (done.cost > have.budget - have.spent.total) return fail(409, 'They don’t have the points for it any more.');
  if (!await save(env, row, done.sheet, null, rules)) return fail(409, RACE);
  for (const l of done.lines) await growLine(env, row.id, { delta: -l.cost, total: row.earned || 0, why: 'spent', note: l.t + (note ? '. Staff: ' + note.slice(0, 160) : ''), by: u.s.sid });
  await did('approved a change to ' + (mine ? 'their own sheet (' + name + ')' : name + '’s sheet'));
  return show(env, row.id, rules, s);
}
