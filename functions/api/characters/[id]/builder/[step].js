import { json, fail, requireUser, loadChar, body, withServerFacts, check, charName, isEnded, endedMessage, otherActive, TWO_OPEN, MAX_BYTES, SHEET, die } from '../../../../../lib/server.js';
import { rulesFor } from '../../../../../lib/gear.js';
import { missing } from '../../../../../lib/things-db.js';
import { BUILDER } from '../../../../../lib/builder.js';

// The game's character creator. GET .../builder/{step} reads one step, worked out; POST .../builder/act makes one click
// and answers with the step after it. ?fmt=lines answers in plain lines (see lib/builder.js); anything else is JSON.
// Humans have steps of their own, for a game that asks with paths=1. Then the step "start" is the one to go on with.
// The sheet's owner only, signed in on the website or with a game token.

function linesOut(status, text) {
  return new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}
// A view, in the format asked for.
function answer(fmt, v) { return fmt === 'lines' ? linesOut(200, BUILDER.lines(v)) : json(v); }
// An error, in the format asked for: as lines it is one E line.
async function refuse(fmt, res) {
  if (fmt !== 'lines') return res;
  let msg = ''; try { msg = (await res.clone().json()).error; } catch (e) { msg = ''; }
  return linesOut(res.status, BUILDER.errorLine(msg));
}
const sheetOf = row => withServerFacts(row, JSON.parse(row.data || '{}'));

export async function onRequestGet({ request, env, params }) {
  const url = new URL(request.url), fmt = url.searchParams.get('fmt');
  const u = await requireUser(request, env); if (u.error) return refuse(fmt, u.error);
  const row = await loadChar(env, params.id), o = BUILDER.opts(url.searchParams);
  if (!row || row.steamid !== u.s.sid) return refuse(fmt, fail(404, 'No character here.'));
  const data = sheetOf(row), rules = await rulesFor(env), steps = BUILDER.stepsOf(data, o), step = o.paths && params.step === 'start' ? BUILDER.firstStep(data, rules) : params.step;
  if (!steps.includes(step)) return refuse(fmt, fail(404, 'There’s no step called that. The steps are ' + steps.join(', ') + '.'));
  return answer(fmt, BUILDER.view(row, data, rules, step, o));
}

export async function onRequestPost({ request, env, params }) {
  const url = new URL(request.url);
  let b; try { b = await body(request); } catch (e) { b = null; }
  const fmt = url.searchParams.get('fmt') || (b && b.fmt);
  if (params.step !== 'act') return refuse(fmt, fail(405, 'Send clicks to .../builder/act.'));
  const u = await requireUser(request, env, { write: true }); if (u.error) return refuse(fmt, u.error);
  if (!b || typeof b !== 'object') return refuse(fmt, fail(400, 'That wasn’t a click.'));
  const row = await loadChar(env, params.id);
  if (!row || row.steamid !== u.s.sid) return refuse(fmt, fail(404, 'No character here.'));
  const steps = BUILDER.stepsOf(row, BUILDER.opts(b));
  if (!steps.includes(b.step)) return refuse(fmt, fail(400, 'Say which step to answer with: ' + steps.join(', ') + '.'));
  // A plain read, sent as a click so search text needn't go in the address. Changes nothing, so any sheet can be read.
  if (b.do === 'view') return answer(fmt, BUILDER.view(row, sheetOf(row), await rulesFor(env), b.step, BUILDER.opts(b)));
  if (isEnded(row)) return refuse(fmt, fail(409, endedMessage(row)));
  if (row.status === 'approved') return refuse(fmt, fail(409, 'This character is approved, so it’s locked. Ask staff to open it for changes.'));

  const rules = await rulesFor(env), o = BUILDER.opts(b);
  // A refused click answers with the step as it was, and a sentence for the player.
  const unchanged = msg => answer(fmt, BUILDER.view(row, sheetOf(row), rules, b.step, o, msg));
  let data = sheetOf(row);
  // Start over: an unsent draft goes back to an empty sheet. A Gamble roll stays, so starting over can't reroll.
  let r = {};
  if (b.do === 'reset') {
    if (String(b.row || '') !== 'reset') return unchanged('Start over is the row "reset".');
    if (row.kind === 'human' && !o.paths) return unchanged(BUILDER.ELSEWHERE);
    if (row.status !== 'draft') return unchanged(row.status === 'submitted' ? 'This sheet is with staff, so it can’t start over.' : 'Staff have looked at this sheet, so it can’t start over. Change it step by step instead.');
    data = withServerFacts(row, {});
  } else {
    r = BUILDER.act(row, data, rules, b);
    if (r.error) return unchanged(r.error);
  }

  // Sending to staff: the same checks as .../submit.
  if (r.send) {
    if (row.status === 'submitted') return answer(fmt, BUILDER.view(row, data, rules, b.step, o));
    if (await otherActive(env, row)) return unchanged(TWO_OPEN);
    const c = check(data, rules);
    if (!c.ok) return unchanged('There are still things to fix before staff can look at it.');
    const now = Date.now();
    await env.DB.prepare("UPDATE characters SET status = 'submitted', submitted_at = ?, ok = 1, issues = ? WHERE id = ?")
      .bind(now, JSON.stringify(c.issues), row.id).run();
    row.status = 'submitted'; row.submitted_at = now;
    return answer(fmt, BUILDER.view(row, data, rules, b.step, o));
  }

  // The Gamble: the same roll as .../roll, once, here, and kept.
  if (r.roll) {
    if (await otherActive(env, row)) return unchanged(TWO_OPEN);
    const a = die(10), bb = die(10), total = a + bb + rules.gamble, now = Date.now();
    const w = await env.DB.prepare(
      'UPDATE characters SET roll_a = ?, roll_b = ?, roll_total = ?, rolled_at = ?, updated_at = ? WHERE id = ? AND roll_total IS NULL'
    ).bind(a, bb, total, now, now, row.id).run();
    if (!w.meta || w.meta.changes !== 1) return unchanged('This character has already rolled.');
    Object.assign(row, { roll_a: a, roll_b: bb, roll_total: total, rolled_at: now });
  }

  // Save it the way the website's save does.
  data = withServerFacts(row, data);
  const gone = await missing(env, row, data); if (gone) return unchanged(gone);
  SHEET.cleanNames(data.id);
  const text = JSON.stringify(data);
  if (text.length > MAX_BYTES) return unchanged('That’s too much to save.');
  const c = check(data, rules), now = Date.now(), status = row.status === 'submitted' ? 'draft' : row.status;
  await env.DB.prepare(
    'UPDATE characters SET name = ?, data = ?, status = ?, spent = ?, budget = ?, ok = ?, issues = ?, updated_at = ? WHERE id = ?'
  ).bind(charName(data), text, status, c.spent, c.budget, c.ok ? 1 : 0, JSON.stringify(c.issues), now, row.id).run();
  const pulled = status !== row.status;
  row.status = status;
  return answer(fmt, BUILDER.view(row, data, rules, b.step, Object.assign({}, o, r.sel !== undefined ? { sel: r.sel } : {}), '',
    pulled ? 'That change took the sheet back out of the staff queue. Send it again when you’re done.' : ''));
}
