import { json, fail, requireUser, loadChar, die, withServerFacts, check, isEnded, endedMessage, otherActive, TWO_OPEN, RULES, rollOf } from '../../../../lib/server.js';
import { rulesFor } from '../../../../lib/gear.js';

// The Gamble: 2d10 + the season’s base points, rolled once, here, and kept.
export async function onRequestPost({ request, env, params }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  const row = await loadChar(env, params.id);
  if (!row || row.steamid !== u.s.sid) return fail(404, 'No character here.');
  if (row.roll_total) return fail(409, 'This character has already rolled.', { roll: rollOf(row) });
  if (isEnded(row)) return fail(409, endedMessage(row));
  if (row.kind === 'human') return fail(409, 'Humans all start with the same points, so there’s nothing to roll.');
  if (row.status === 'approved') return fail(409, 'This character is already approved.');
  // Accounts from before the one-at-a-time rule can't roll for two characters and keep the better one.
  if (await otherActive(env, row)) return fail(409, TWO_OPEN);
  const a = die(10), b = die(10), total = a + b + RULES.gamble, now = Date.now();
  // Only the first roll can land, even if two requests race.
  const r = await env.DB.prepare(
    'UPDATE characters SET roll_a = ?, roll_b = ?, roll_total = ?, rolled_at = ?, updated_at = ? WHERE id = ? AND roll_total IS NULL'
  ).bind(a, b, total, now, now, row.id).run();
  if (!r.meta || r.meta.changes !== 1) return fail(409, 'This character has already rolled.');
  const fresh = await loadChar(env, row.id);
  const data = withServerFacts(fresh, JSON.parse(fresh.data));
  const c = check(data, await rulesFor(env));
  await env.DB.prepare('UPDATE characters SET data = ?, budget = ?, spent = ?, ok = ?, issues = ? WHERE id = ?')
    .bind(JSON.stringify(data), c.budget, c.spent, c.ok ? 1 : 0, JSON.stringify(c.issues), row.id).run();
  return json({ roll: { a, b, total } });
}
