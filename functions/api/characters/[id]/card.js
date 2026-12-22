import { json, fail, requireUser, loadChar, withServerFacts, SHEET, isEnded, charName } from '../../../../lib/server.js';
import { rulesFor, loadoutOf, wearing } from '../../../../lib/gear.js';
import { heldBy } from '../../../../lib/grow-db.js';
import { B, activeFightOf } from '../../../../lib/battle-db.js';

const signed = n => (n >= 0 ? '+' : '−') + Math.abs(n);

// A hero's worked-out numbers when they are not in a fight: what a sheet shows once powers, advantages and the
// gear they carry are counted. Read-only. Their owner and staff can read it.
export async function onRequestGet({ request, env, params }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  const row = await loadChar(env, params.id);
  if (!row || (row.steamid !== u.s.sid && !u.me.staff)) return fail(404, 'No character here.');

  const rules = await rulesFor(env);
  const sheet = withServerFacts(row, JSON.parse(row.data || '{}'));
  const lo = loadoutOf(row, sheet, rules.gear);
  const c = SHEET.compute(wearing(sheet, rules.gear, lo.carried), rules);   // only carried gear counts, as in a fight
  const all = SHEET.compute(sheet, rules);                                   // points are for everything they own

  const attackLine = a => a.name + ', ' + (a.eff || 'Damage') + ' ' + a.effRank + ', ' + (a.noRoll ? 'no roll to hit' : signed(a.bonus) + ' to hit') +
    (a.critOn && a.critOn < 20 ? ', crits on ' + a.critOn + '–20' : '');
  const powers = c.powers.filter(p => !p.missing).map(p => {
    const name = p.pw.name || p.pw.n, hit = c.attacks.find(a => a.power === p.pw.n && a.name === name);
    return { name, power: p.pw.n, rank: Number(p.pw.r) || 0, line: (name !== p.pw.n ? name + ': ' : '') + SHEET.powerLine(p, rules) + (hit && !hit.noRoll ? ', ' + signed(hit.bonus) + ' to hit' : '') };
  });

  // What they still carry from their last fight, after the rest they have had since.
  let inj = null;
  if (row.injury) { try { inj = B.heal(JSON.parse(row.injury), (Date.now() - (row.injury_at || 0)) / 60000); } catch { inj = null; } }
  let death = null; try { death = row.fight_death ? JSON.parse(row.fight_death) : null; } catch { death = null; }
  const state = isEnded(row) ? row.status
    : death ? (death.state === 'dead' ? 'dead' : 'dying')
    : inj && inj.out ? 'out' : inj && inj.staggered ? 'staggered' : inj && inj.bruises > 0 ? 'bruised' : 'unhurt';
  const fight = isEnded(row) ? null : await activeFightOf(env, row.steamid);

  return json({
    character: { id: row.id, name: charName(sheet), real_name: (sheet.id && sheet.id.name) || '', hero: (sheet.id && sheet.id.hero) || '', status: row.status },
    mine: row.steamid === u.s.sid,
    pl: c.pl, spent: all.spent.total, spent_on: all.spent, budget: all.budget,
    // Points earned in play are part of the budget. left: what they could still spend, minus a change staff are reading.
    earned: all.earned, left: all.left - heldBy(row),
    abilities: SHEET.ABIL.map(([key, name]) => ({ key, name, rank: c.ab[key] })),
    defenses: SHEET.DEFS.map(([key, name]) => ({ key, name, total: c.defs[key] })),
    initiative: c.init,
    attacks: c.attacks.map(a => ({ name: a.name, from: a.from === 'gear' ? 'gear' : a.power ? 'power' : 'unarmed', line: attackLine(a) })),
    powers,
    // waiting: a death or a dying hero is with staff. bruises and fatigue are what they would walk into a fight with.
    condition: { state, waiting: !!death && !isEnded(row), bruises: inj ? inj.bruises || 0 : 0, fatigue: inj ? inj.fatigue || 0 : 0 },
    // The sheet's own checks. Name and parked-trait checks don't apply to a hero already approved, as on the website.
    issues: all.issues.filter(x => !(['approved', 'retired', 'dead'].includes(row.status) && (x.key === 'name' || x.key === 'parked'))),
    in_fight: !!fight,
    // Kept between fights: earned in them, spent in them, and staff can give or take one.
    hero_points: row.hero_points ?? 1, hero_points_max: B.CFG.heroMax
  });
}
