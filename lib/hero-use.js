// Settles what happens to a hero outside a fight: Healing, first aid, a skill roll, a power whose flaws cost something each
// time, reading a mind, a fall, and running out of air (POST /api/mod/hero/use). The rules are the battler's own
// (lib/battle.js, "outside a fight"). This reads the heroes, asks the other player when it's theirs to decide, and saves what
// changed on both in one go.
import { json, fail, newId } from './server.js';
import { B, context, takeSpent, switchedOn, STEAMID } from './battle-db.js';
import { KNOWN, liftedOn } from './known.js';
import { heroesOf, powersOf, skillsOf, downFor, parse } from './hero-bar.js';

// The choices the rulebook leaves open, in one place. Two more are in B.CFG: a calm check counting as a 10 (calmTen), and
// injuries from a fall taking an hour each (slowMs).
export const RULE = {
  saveDying: true,              // a friend can save a hero a fight left dying, until staff have decided
  mindBlockMs: 60 * 60 * 1000,  // losing by two degrees or more: no new try on that mind for this long, unless they push with Extra Effort
  mindAskS: 45,                 // how long the other player has to answer. No answer means they resist
  healAskS: 20,                 // ...and to accept healing. No answer means no
  rerollS: 30,                  // how long a player has to spend a Hero Point or Luck on a roll
  helpMs: 2 * 60 * 1000         // help waits this long for the other one's roll
};
const SPENT = 30, AGAIN = Symbol('changed meanwhile');       // SPENT: rounds after which any Fades power is used up
const DC = { heal: 10, treat: 15 };                                       // what a check has to reach
const nameOf = pa => pa.actor.name;

/* ---------- who can do what ---------- */
// What stops this hero, or null. loose: a skill roll changes nothing on them, so an unsettled fight doesn't matter. faint: it's
// something that happens to them, so being out cold isn't in the way of it.
function stops(pa, { them = false, loose = false, faint = false } = {}) {
  if (pa.error) return fail(409, them ? 'That player has no approved character.' : pa.error);
  if (pa.fight && !pa.fight.gone) return fail(409, nameOf(pa) + ' is in a fight.');
  if (pa.fight && !loose) return fail(409, nameOf(pa) + ' walked out of a fight that’s still going. Wait until it’s over.');
  const j = pa.actor.inj, asleep = j.out && !j.dying && !j.dead && !pa.row.fight_death;
  return !them && pa.why && !(faint && asleep) ? fail(409, pa.why) : null;
}
// A hero as the game shows them after something was done to them.
function shown(pa) {
  const j = pa.actor.inj, a = pa.actor;
  return { steamid: pa.sid, hero: a.name, heroPoints: a.hero, luck: a.luck ? Math.max(0, a.luck - (a.luckUsed || 0)) : 0, down: !!(j.out || j.dying || j.dead),
    injury: { bruises: j.bruises, dazed: false, staggered: !!j.staggered, out: !!j.out, dying: !!j.dying, fails: j.fails || 0, dead: !!j.dead, fatigue: j.fatigue } };
}
// A question for the other player. The game shows it, and sends the same request again with their answer in "answer".
const ask = (pa, kind, text, more) => json({ ask: { steamid: pa.sid, kind, text, ...more } });
// A roll as the game gets it. rerolled: what paid for a second try, "luck" or "hero", or null.
const dice = (r, dc) => ({ d20: r.d20, bonus: r.bonus, total: r.d20 + r.bonus, ...(dc ? { dc } : {}), rerolled: r.rerolled || null });
// Who can still pay to roll again, or null: {steamid, use, seconds, roll, sure}. The game offers it for that long and sends
// {"do":"reroll","roll":<roll>}. Nobody is offered one that can't help. sure: it can't fail, because the second roll never
// counts as less than 11. dc: what the roll had to reach, if there was a number. flaw, x: the flaw it had to get that power
// past, and cap: the ranks a check before it gave. Then rank_least is how many ranks another try leaves them with at worst,
// and sure means that's more than now.
function offer(pa, r, id, dc, flaw, x, cap) {
  const met = d => d + r.bonus >= dc, again = flaw ? B.flawAgain(flaw, x, r, cap) : null;
  if (r.rerolled || r.d20 >= 20 || (again ? !again.ask : dc && (met(r.d20) || !met(20))) || shown(pa).down) return null;
  const c = card(pa, id);
  return c && (again ? { ...c, sure: again.least > again.now, rank_least: again.least } : { ...c, sure: !!dc && met(11) });
}
function card(pa, id) {
  const st = { round: 1 };
  return B.canSpend(st, pa.actor) ? { steamid: pa.sid, use: B.luckReady(st, pa.actor) ? 'luck' : 'hero', seconds: RULE.rerollS, roll: id } : null;
}
// The same for a fall or a breath: what the roll did to them stands already, even when it knocked them out, and a better one
// takes it back. bad(d): how many degrees a die of d misses by. sure: even an 11 comes out better.
function takeBack(pa, r, id, bad) {
  const now = r ? bad(r.d20) : 0, c = now && !r.rerolled && bad(20) < now ? card(pa, id) : null;
  return c && { ...c, sure: bad(11) < now };
}
const secs = ms => Math.max(1, Math.ceil(ms / 1000));
const waitText = s => s < 90 ? s + (s === 1 ? ' second' : ' seconds') : Math.ceil(s / 60) + ' minutes';

/* ---------- saving ---------- */
// A hero's injury as it goes back in the database: {injury, at}. The minutes already rested are used up, a part of one
// still counts, and being tired keeps its own clock (see injuryNow in lib/battle-db.js).
function kept(pa, now) {
  const was = parse(pa.row.injury), j = pa.actor.inj, had = pa.inj || {}, since = pa.row.injury_at || now, lit = { ...(was.lit || {}), ...(pa.lit || {}) };
  const drops = !had.out && j.out, dry = had.wet && !j.wet, stable = had.dying && !j.dying, off = drops && Object.keys(lit).length > 0;
  // Whoever passes out isn't using anything any more.
  if (drops) { for (const k of Object.keys(lit)) lit[k] = null; pa.caps = {}; }
  for (const k of Object.keys(lit)) {
    const on = lit[k] === null ? Infinity : Math.max(0, now - lit[k]);
    if (on > SPENT * B.CFG.roundMs) delete lit[k]; else lit[k] = now - on % B.CFG.roundMs;       // switched off, or spent long ago
  }
  const fades = j.fades || {}, more = Object.keys(fades).some(k => fades[k] > ((had.fades || {})[k] || 0)), out = {
    bruises: j.bruises, staggered: !!j.staggered, out: !!j.out, dying: !!j.dying, dead: !!j.dead, fatigue: Math.min(3, j.fatigue), fades
  };
  if (j.fatigue > 0 || Object.keys(fades).length || Object.keys(lit).length) out.tired_at = more || j.fatigue > (had.fatigue || 0) || pa.lit || off || dry ? now : was.tired_at || since;
  if (Object.keys(lit).length) out.lit = lit;
  if (Object.keys(pa.caps).length) out.caps = pa.caps;
  if (j.slow && (j.slow.staggered || j.slow.bruises > 0)) out.slow = dry || stable ? { ...j.slow, at: now } : j.slow;      // neither time mended anything
  if (j.wet) out.wet = true;
  // Resting starts over for somebody who has just been made stable, who has just passed out, or who's out of the water at last.
  const fresh = stable || drops || dry;
  return { injury: JSON.stringify(out), at: fresh ? now : now - Math.max(0, now - since) % 60000 };
}
// Everything a hero's roll was worked out from is still as it was read, and none of them is in a fight by now.
function still(list) {
  const one = `EXISTS (SELECT 1 FROM characters WHERE id = ? AND status = 'approved' AND injury IS ? AND injury_at IS ? AND fight_death IS ? AND hero_points = ? AND luck_used = ?)`;
  const ids = list.map(pa => pa.row.id);
  return {
    sql: list.map(() => one).join(' AND ') + ` AND NOT EXISTS (SELECT 1 FROM battle_players p JOIN battles b ON b.id = p.battle_id WHERE p.char_id IN (${ids.map(() => '?').join(',')}) AND b.status = 'running')`,
    args: [...list.flatMap(({ saved: r }) => [r.id, r.injury, r.injury_at, r.fight_death, r.hero_points, r.luck_used]), ...ids]
  };
}
const said = st => B.drain(st).filter(e => e.text).map(e => e.text);
// What was rolled goes in hero_rolls, and stays there: it's what the server knows about how somebody behaves outside a fight.
// So data says what came of it as well (healed, did, seen...). ok: a condition it depends on ({sql, args}).
const written = (env, id, now, kind, heroes, until, data, ok = { sql: '1', args: [] }) =>
  env.DB.prepare(`INSERT INTO hero_rolls (id, at, kind, char_id, target_id, until, data) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${ok.sql}`)
    .bind(id, now, kind, heroes[0].row.id, heroes[1] ? heroes[1].row.id : null, until, JSON.stringify(data), ...ok.args);

// Puts a hero's injuries back in the database, if ok holds.
function putBack(env, pa, now, ok) {
  const k = kept(pa, now), saved = pa.inj && pa.inj.dying && !pa.actor.inj.dying;
  pa.since = k.at;
  return env.DB.prepare(`UPDATE characters SET injury = ?, injury_at = ?, fight_death = CASE WHEN ? THEN NULL ELSE fight_death END WHERE id = ? AND ${ok.sql}`)
    .bind(k.injury, k.at, saved ? 1 : 0, pa.row.id, ...ok.args);
}
// Saves what happened to everyone in it, all of it or nothing. Its row in hero_rolls goes in first, and the rest only
// happens if that row did. extra(id) goes into the answer; until and data are for the row. who: whose row it is and who it was
// done to, when that isn't everybody it changes.
async function save(env, st, now, list, kind, { extra, until = null, data = {}, who }) {
  const heroes = [...new Set(list)], id = newId(), lines = said(st), done = { sql: 'EXISTS (SELECT 1 FROM hero_rolls WHERE id = ?)', args: [id] };
  const res = await env.DB.batch([
    written(env, id, now, kind, who || heroes, until, { ...data, lines }, still(heroes)),
    ...heroes.map(pa => putBack(env, pa, now, done))
  ]);
  if (res[0].meta.changes !== 1) return AGAIN;
  return json({ ok: true, lines, ...extra(id), you: shown(heroes[0]), ...(heroes[1] ? { target: shown(heroes[1]) } : {}) });
}
const table = (heroes, ctx) => B.calm([...new Set(heroes)].map(pa => pa.actor), ctx);

/* ---------- powers with a flaw to get past ---------- */
// An Unreliable or Check Required power may not go off at all (r.fizzled). Then the answer says in stopped which roll it was,
// {flaw: "unreliable" or "check", roll}, and whoever used it may pay to roll that again. stop is what the row keeps for that,
// with the ranks an earlier check gave (cap). x: the power.
const plain = r => ({ d20: r.d20, bonus: r.bonus, ...(r.dc ? { dc: r.dc } : {}), ...(r.rerolled ? { rerolled: r.rerolled } : {}) });
const stop = r => r.fizzled && r.roll ? { stop: { flaw: r.flaw, roll: plain(r.roll), cap: r.cap } } : {};
const halt = (pa, r, id, x) => r.fizzled && r.roll ? { stopped: { flaw: r.flaw, roll: dice(r.roll, r.roll.dc) }, reroll: offer(pa, r.roll, id, 0, r.flaw, x, r.cap) } : { stopped: null, reroll: null };
// Why a power can't be used now, or null. effort: they push themselves, so they needn't wait out a miss.
const unready = (p, effort) => p.ready || (p.wait_s && effort) ? null : fail(409, p.why, p.wait_s ? { wait_s: p.wait_s } : {});
// One that lasts and Fades: it isn't a rank each use, but a rank a round for as long as it's on.
const ebbs = p => p.lasting && !!p.x.fades;
// A power as the battler uses it. p.x stays as it was before.
const used = (me, p) => p.group === '4' ? me.actor.heals.find(h => h.key === p.key) : ebbs(p) ? { ...p.x, fades: false } : { ...p.x };
// The ranks a power can work at, and how many ms one that fades lasts.
const has = x => B.inSteps(x, Math.max(0, x.rank - x.lost)), burns = x => (x.rank - x.lost - B.leastOf(x) + 1) * B.CFG.roundMs;
const slotOf = p => p.x.slot + p.name, litOf = pa => parse(pa.row.injury).lit || {};
// Remembers how many ranks a power that's on has, when its check didn't give all of them (n), or forgets it (0). The bar and
// the next fight go by it until it's switched off or on again.
function capped(pa, key, n) {
  const { [key]: _, ...rest } = pa.caps;
  pa.caps = n ? { ...rest, [key]: n } : rest;
}

/* ---------- what they can do ---------- */
// {"do":"heal","power":"<id>","target":"<steamid>"}. No target: themselves. Healing someone who is on their feet asks them first.
async function heal(env, b, me, them, now, ctx) {
  const all = powersOf(me, now).filter(p => p.group === '4'), p = all.find(x => x.id === String(b.power || '')) || (all.length === 1 && !b.power ? all[0] : null);
  if (!p) return fail(400, 'Pick one of their healing powers.');
  const effort = b.effort === true, no = unready(p, effort); if (no) return no;
  const who = them || me, j = who.actor.inj;
  if (j.dying && !RULE.saveDying) return fail(409, 'Staff are deciding what happens to ' + nameOf(who) + '.');
  const hurt = j.dying || j.out || j.staggered || j.bruises > 0;
  if (who !== me && !j.dead && hurt && !shown(who).down) {
    if (b.answer === 'no') {
      const lines = [nameOf(who) + ' turns it down.'];
      await written(env, newId(), now, 'heal', [me, who], null, { by: me.sid, to: who.sid, power: p.id, name: p.name, refused: true, lines }).run();
      return json({ ok: false, refused: true, lines });
    }
    if (b.answer !== 'yes') return ask(who, 'heal', nameOf(me) + ' wants to use ' + p.name + ' on ' + nameOf(who) + '.', { answers: ['yes', 'no'], seconds: RULE.healAskS, silence: 'no' });
  }
  const st = table([me, who], ctx), insist = st.insist = b.roll === true;
  const r = B.calmHeal(st, me.sid, p.key, who.sid, { effort }, ctx);
  if (r.error) return fail(r.status || 409, r.error);
  return save(env, st, now, [me, who], 'heal', healing(me, who, p, r, now, { effort, insist }));
}
// What a healing came to: {until, data, extra} for save. The same once a reroll got the power to go off. effort and insist
// (they'd rather roll than take a 10) are how they went about it, which still holds then.
function healing(me, who, p, r, now, { effort, insist }) {
  const until = r.fizzled || r.degrees ? null : now + B.CFG.calmWaitMs, data = { by: me.sid, to: who.sid, power: p.id, name: p.name };
  if (r.fizzled) return { data: { ...data, effort, insist, ...stop(r) }, extra: id => ({ roll: null, healed: [], wait_s: 0, ...halt(me, r, id, used(me, p)) }) };
  return { until, data: { ...data, roll: plain(r.roll), healed: r.healed }, extra: id => healed(me, r, id, until, now) };
}
// What a healing, first aid or skill roll adds to the answer, the first time and after a reroll.
const healed = (me, r, id, until, now) => ({ roll: dice(r.roll, DC.heal), healed: r.healed, wait_s: until ? secs(until - now) : 0, stopped: null, reroll: offer(me, r.roll, id, DC.heal) });
const treated = (me, r, id) => ({ roll: dice(r.roll, DC.treat), did: r.did, reroll: offer(me, r.roll, id, DC.treat) });
// {"do":"treat","target":"<steamid>"}: first aid on somebody dying or out cold. They can't answer, so nobody is asked.
async function treat(env, b, me, them, now, ctx) {
  if (!them) return fail(400, 'Say who it’s for: "target" is their steamid.');
  if (them.actor.inj.dying && !RULE.saveDying) return fail(409, 'Staff are deciding what happens to ' + nameOf(them) + '.');
  const st = table([me, them], ctx); st.insist = b.roll === true;
  const r = B.calmTreat(st, me.sid, them.sid, ctx);
  if (r.error) return fail(r.status || 409, r.error);
  return save(env, st, now, [me, them], 'treat', { data: { by: me.sid, to: them.sid, what: r.what, roll: plain(r.roll), did: r.did }, extra: id => treated(me, r, id) });
}
// {"do":"skill","skill":"<key>"}. "easy":true takes their time over it: the die counts as 10, so there's nothing to reroll.
async function skill(env, b, me, them, now, ctx) {
  const s = skillsOf(me).find(x => x.key === String(b.skill || '')), easy = b.easy === true;
  if (!s) return fail(400, 'Pick one of their skills.');
  if (s.spends && me.fight) return fail(409, 'You can’t do that while a fight you were in is still going.');
  // Whoever offered to help with this. Everybody's degrees count together: 2 better for one, 5 for three, 2 worse for two failed.
  const { results } = await env.DB.prepare("SELECT id, data FROM hero_rolls WHERE target_id = ? AND kind = 'help' AND until > ?").bind(me.row.id, now).all();
  const helps = (results || []).map(r => ({ id: r.id, ...parse(r.data) })).filter(h => h.of === s.of), deg = helps.reduce((n, h) => n + h.degrees, 0), more = helpFor(deg);
  const st = table([me], ctx), r = B.calmSkill(st, me.sid, s.name, s.bonus + more, easy, ctx), lines = said(st), id = newId();
  if (more) lines.unshift(listed(helps.map(h => h.name)) + (helps.length > 1 ? ' help ' : ' helps ') + nameOf(me) + ': ' + (more > 0 ? '+' : '−') + Math.abs(more) + ' on this roll.');
  const paid = { sql: 'EXISTS (SELECT 1 FROM hero_rolls WHERE id = ?)', args: [id] }, stmts = [];
  if (s.spends) {
    me.actor.hero--;
    lines.unshift(nameOf(me) + ' spends a Hero Point: ' + s.of + ' counts as 5 steps of training for an hour.');
    stmts.push(env.DB.prepare('UPDATE characters SET skill_up = ? WHERE id = ? AND ' + paid.sql).bind(JSON.stringify({ ...liftedOn(me.row, now), [s.of]: now + KNOWN.scene }), me.row.id, ...paid.args),
      ...takeSpent(env, { charId: me.row.id, n: 1, luck: 0 }, now, 'Beginner’s Luck', null, paid.sql, paid.args));
  }
  helps.forEach(h => stmts.push(env.DB.prepare('UPDATE hero_rolls SET until = ? WHERE id = ? AND ' + paid.sql).bind(now, h.id, ...paid.args)));
  const again = easy || me.fight ? null : offer(me, r.roll, id);
  const res = await env.DB.batch([written(env, id, now, 'skill', [me], null, { by: me.sid, name: s.name, ...(easy ? { easy } : {}), ...(more ? { helped: more } : {}), roll: plain(r.roll), lines },
    s.spends ? { sql: 'EXISTS (SELECT 1 FROM characters WHERE id = ? AND hero_points >= 1)', args: [me.row.id] } : undefined), ...stmts]);
  if (res[0].meta.changes !== 1) return AGAIN;
  return json({ ok: true, lines, roll: dice(r.roll), helped: more, reroll: again, you: shown(me) });
}
const listed = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const helpFor = deg => deg >= 3 ? 5 : deg >= 1 ? 2 : deg <= -2 ? -2 : 0;
// {"do":"help","target":"7656...","skill":"<key>"}: help somebody with a skill they're about to roll. The helper rolls the same
// skill against 10, 5 better with Teamwork, and it counts on the other one's next roll of it.
async function help(env, b, me, them, now, ctx) {
  const s = skillsOf(me).find(x => x.key === String(b.skill || '') && !x.spends);
  if (!them || them === me) return fail(400, 'Pick somebody to help.');
  if (!s || s.key !== s.of) return fail(400, 'Pick one of your skills.');
  if (!skillsOf(them).some(x => x.of === s.of)) return fail(409, nameOf(them) + ' can’t roll ' + s.name + '.');
  const was = await env.DB.prepare("SELECT data FROM hero_rolls WHERE target_id = ? AND char_id = ? AND kind = 'help' AND until > ?").bind(them.row.id, me.row.id, now).all();
  if ((was.results || []).some(r => parse(r.data).of === s.of)) return fail(409, 'You’re already helping ' + nameOf(them) + ' with that.');
  const d20 = ctx.d20(), bonus = s.bonus + (me.actor.helper || 0) - (me.actor.inj.fatigue >= 2 ? 2 : 0), total = d20 + bonus, degrees = total >= 10 ? 1 + Math.floor((total - 10) / 5) : -1 - Math.floor((9 - total) / 5);
  const n = helpFor(degrees), lines = [nameOf(me) + ' helps ' + nameOf(them) + ' with ' + s.name + ': ' + d20 + ' ' + (bonus < 0 ? '−' : '+') + Math.abs(bonus) + ' = ' + total + ' against 10. ' +
    (n > 0 ? 'That’s +' + n + ' on ' + nameOf(them) + '’s next roll of it.' : n < 0 ? 'That only gets in the way: −2 on ' + nameOf(them) + '’s next roll of it.' : 'It doesn’t help.')];
  const id = newId();
  await written(env, id, now, 'help', [me, them], now + RULE.helpMs, { by: me.sid, to: them.sid, name: nameOf(me), of: s.of, degrees, roll: { d20, bonus, dc: 10 }, lines }).run();
  return json({ ok: true, lines, roll: dice({ d20, bonus }, 10), bonus: n, seconds: RULE.helpMs / 1000, reroll: null, you: shown(me), target: shown(them) });
}
// {"do":"switch","power":"<id>","on":true}: a power that costs something each time it's used (settles 1 in the bar). The
// answer says whether it works (on), how many ranks of it (rank) and, for movement, how far one move takes them (move_m). For
// a Movement power climb says how many ranks of Wall-crawling that gives.
// lasts_s: a Fades power is spent after that long. "on":false when they stop using one, so it stops fading and the ranks a
// check gave it are forgotten. Without a power that's all of them, for a player who logs in or out.
async function flick(env, b, me, them, now, ctx) {
  const all = b.on === false && !b.power, p = all ? null : powersOf(me, now).find(x => x.id === String(b.power || ''));
  if (!all && (!p || p.group === '4' || p.group === '5')) return fail(400, 'Pick one of their powers.');
  if (!all && !p.settles) return fail(400, 'There is nothing to settle for ' + p.name + '.');
  const st = table([me], ctx), insist = st.insist = b.roll === true;
  if (b.on === false) {
    const mine = k => all || k === slotOf(p), lit = Object.keys(litOf(me)).filter(mine), caps = Object.keys(me.caps).filter(mine);
    if (!lit.length && !caps.length) return json({ ok: true, on: false, lines: [], you: shown(me) });
    if (lit.length) me.lit = Object.fromEntries(lit.map(k => [k, null]));
    caps.forEach(k => capped(me, k, 0));
    return save(env, st, now, [me], 'switch', { data: { power: p && p.id, on: false }, extra: () => ({ on: false }) });
  }
  const no = unready(p); if (no) return no;
  const r = B.calmUse(st, me.sid, used(me, p), ctx);
  if (r.error) return fail(r.status || 409, r.error);
  return save(env, st, now, [me], 'switch', flicked(me, null, p, r, now, { insist }));
}
// What switching it on came to, for save. A check that gave only part of the power can be rolled again too. The power is on
// already then, and a better roll gives it more ranks (see more). part is what the row keeps for that.
function flicked(me, _, p, r, now, { insist }) {
  // If using it tired them until they dropped, it's off again.
  const on = !!r.works && !shown(me).down, key = slotOf(p), slow = on && ebbs(p), short = on && r.rank < has(p.x), part = short && r.die;
  if (slow) me.lit = { [key]: now }; else if (litOf(me)[key]) me.lit = { [key]: null };
  if (p.lasting) capped(me, key, short ? r.rank : 0);
  return {
    data: { by: me.sid, power: p.id, on, ranks: on ? r.rank : 0, insist, ...stop(r), ...(part ? { part: { roll: plain(r.die), rank: r.rank, lost: p.x.lost } } : {}) },
    extra: id => ({ ...running(p, on ? r.rank : 0, slow ? burns(p.x) : 0), ...halt(me, r, id, p.x), ...(part ? { reroll: offer(me, r.die, id, 0, 'check', p.x) } : {}) })
  };
}
// How a power runs once it has been switched on: with how many ranks (0: it's off), and for how many ms more if it fades.
const running = (p, rank, ms) => ({ on: rank > 0, rank, move_m: rank && p.goes ? p.goes(rank) : null, ...(p.climbs ? { climb: rank ? p.climbs(rank) : 0 } : {}), lasts_s: ms ? Math.round(ms / 1000) : null });
// The check for a power they have on, rolled again. d: its row's data. Gives {extra} or an answer that refuses.
function more(me, st, p, d, use, now, ctx) {
  // One that's used once was as strong as it was then. One that stays on may have faded since.
  const x = p.lasting ? p.x : { ...p.x, lost: d.part.lost }, key = slotOf(p), no = p.lasting ? unready(p) : null; if (no) return no;
  if (p.lasting && me.caps[key] !== d.part.rank) return fail(409, p.name + ' isn’t on with that roll any more.');
  const r = B.calmMore(st, me.sid, x, d.part.roll, use, ctx), since = litOf(me)[key];
  if (r.error) return fail(r.status || 409, r.error);
  if (p.lasting) capped(me, key, r.rank < has(x) ? r.rank : 0);
  return { extra: { ...running(p, r.rank, ebbs(p) && since ? burns(x) - (now - since) % B.CFG.roundMs : 0), stopped: null, reroll: null } };
}

/* ---------- Mind Reading ---------- */
// What getting in by so many degrees gives: a line for the reader, and one for the player whose mind it is.
const LAYERS = [null,
  (r, t) => ['You hear what ' + t + ' is thinking right now.', r + ' hears what ' + t + ' is thinking right now. Write that one thought.'],
  (r, t) => ['Ask one question. ' + t + '’s mind answers it truthfully, even if the answer is that they don’t know.', r + ' gets a true answer to one question. If ' + t + ' doesn’t know, say so.'],
  (r, t) => ['You see one of ' + t + '’s memories, just as they remember it.', r + ' sees one of ' + t + '’s memories, just as they remember it. Write it.'],
  (r, t) => ['You find something ' + t + ' doesn’t know about themself.', r + ' finds something ' + t + ' doesn’t know about themself, like a buried memory or an old fear. Write it.']
];
// The answer for a mind that was reached for: how deep they got, the two lines, and who may still reroll.
function mindResult(id, d, me, them, now) {
  const r = nameOf(me), t = nameOf(them), won = d.let || d.degrees > 0, depth = d.let ? 0 : won ? Math.min(d.surface ? 1 : 4, d.degrees) : 0;
  const words = d.let ? [t + ' lets you in. How much they share is up to them.', 'You let ' + r + ' in. Share as much or as little as you like.']
    : won ? LAYERS[depth](r, t) : [t + ' keeps you out.' + (d.degrees <= -2 ? ' You can’t try them again for ' + waitText(RULE.mindBlockMs / 1000) + ', unless you push yourself with Extra Effort.' : ''), 'You keep ' + r + ' out.'];
  return {
    roll: id, let: !!d.let, in: won, depth, question: depth === 2, writes: won, for_reader: words[0], for_target: words[1],
    rolls: { reader: d.r ? dice(d.r) : null, target: d.t ? dice(d.t) : null }, wait_s: !d.let && d.degrees <= -2 ? secs(RULE.mindBlockMs) : 0,
    stopped: null, reroll: d.let ? null : won ? offer(them, d.t, id) : offer(me, d.r, id)
  };
}
// What keeps this mind out of reach right now, or null. effort: they push themselves, so having been shut out doesn't matter.
function closed(me, them, effort, now) {
  if (them.why) return fail(409, 'There’s nothing to read. ' + them.why);
  const r = effort ? null : me.rolls.find(x => x.kind === 'mind' && x.target_id === them.row.id && x.until > now);
  return r ? fail(409, nameOf(them) + '’s mind is closed to ' + nameOf(me) + ' for another ' + waitText(secs(r.until - now)) + ', unless they push themselves with Extra Effort.', { wait_s: secs(r.until - now) }) : null;
}
// {"do":"mind","power":"<id>","target":"<steamid>"}. The first call answers with the question for the other player; the
// second carries their "answer": "let" or "resist" (also what silence means). "roll":true rolls a check the power needs where
// a calm 10 would do.
async function mind(env, b, me, them, now, ctx) {
  const all = powersOf(me, now).filter(p => p.group === '5'), p = all.find(x => x.id === String(b.power || '')) || (all.length === 1 && !b.power ? all[0] : null);
  if (!p) return fail(400, 'Pick their Mind Reading power.');
  if (!them) return fail(400, 'Say whose mind: "target" is their steamid.');
  if (them === me) return fail(400, 'That’s their own mind.');
  const effort = b.effort === true, no = unready(p) || closed(me, them, effort, now); if (no) return no;
  // Plain Mind Reading is noticed. With the Subtle extra it takes a Perception of 20, counting the die as 10; with two ranks nobody can tell.
  const eyes = skillsOf(them).find(s => s.key === 'Perception'), seen = !p.subtle || (p.subtle === 1 && 10 + (eyes ? eyes.bonus : 0) - (them.actor.inj.fatigue >= 2 ? 2 : 0) >= 20);
  if (b.answer !== 'let' && b.answer !== 'resist') {
    return ask(them, 'mind', nameOf(me) + ' wants to read ' + nameOf(them) + '’s mind.', {
      notices: seen, note: seen ? nameOf(them) + ' feels someone reaching into their head.' : nameOf(them) + ' doesn’t notice a thing, so play it that way.',
      answers: ['let', 'resist'], seconds: RULE.mindAskS, silence: 'resist'
    });
  }
  const allowed = b.answer === 'let', st = table([me, them], ctx), insist = st.insist = b.roll === true, r = B.calmMind(st, me.sid, used(me, p), them.sid, { let: allowed, effort }, ctx);
  if (r.error) return fail(r.status || 409, r.error);
  return save(env, st, now, [me, them], 'mind', read(me, them, p, r, now, { effort, allowed, insist, seen }));
}
// What reaching into a mind came to, for save. allowed: the other player lets them, which still holds if the power has to be
// tried again. seen: the one it happens to notices.
function read(me, them, p, r, now, { effort, allowed, insist, seen }) {
  const d = { by: me.sid, to: them.sid, power: p.id, name: p.name, seen };
  if (r.fizzled || r.missed) return { data: { ...d, effort, allowed, insist, ...stop(r) }, extra: id => ({
    roll: null, let: false, in: false, depth: 0, question: false, writes: false, for_reader: 'It doesn’t work this time.', for_target: 'Nothing comes of it.', rolls: { reader: null, target: null }, wait_s: 0, ...halt(me, r, id, p.x)
  }) };
  Object.assign(d, { surface: p.surface }, r.let ? { let: true } : { r: r.reader, t: r.target, degrees: r.degrees });
  return { until: d.degrees <= -2 ? now + RULE.mindBlockMs : null, data: d, extra: id => mindResult(id, d, me, them, now) };
}

/* ---------- falls, air, and waking up ---------- */
// How they are after something that can knock them out.
const state = (pa, now) => ({ out: shown(pa).down, ...downFor(pa, now) });
// Their body mends by itself, so a fall is no worse for them than any other injury.
const mends = pa => pa.actor.regen > 0 || (pa.data.powers || []).some(p => p.n === 'Fast Healer');
// What a fall and a breath add to the answer, the first time and after a reroll.
const fell = (pa, r, id, now) => ({ m: r.m, rank: r.rank, result: r.result, rolls: { acrobatics: r.acro && dice(r.acro, r.acro.dc), toughness: r.roll && dice(r.roll, r.roll.dc) }, ...state(pa, now),
  reroll: takeBack(pa, r.roll, id, d => Math.max(r.least || 0, Math.min(4, B.degreesOf(d + r.roll.bonus, r.roll.dc, d === 20)))) });
const breathed = (pa, r, id, now) => ({ held: r.held, roll: dice(r.roll, r.roll.dc), ...state(pa, now),
  reroll: takeBack(pa, r.roll, id, d => Math.min(1, B.degreesOf(d + r.roll.bonus, r.roll.dc, d === 20))) });
// Saves one of the two. When it did nothing to them, that's a row in hero_rolls and nothing else. Otherwise the row keeps how
// they were before it (was) and how it left them (is), in case they roll again.
async function settle(env, st, now, me, kind, bad, data, extra) {
  if (bad) {
    const k = kept(me, now);
    return save(env, st, now, [me], kind, { data: { ...data, was: { injury: me.row.injury, injury_at: me.row.injury_at }, is: { injury: k.injury, injury_at: k.at } }, extra });
  }
  const id = newId(), lines = said(st);
  await written(env, id, now, kind, [me], null, { ...data, lines }).run();
  return json({ ok: true, lines, ...extra(id), you: shown(me) });
}
// {"do":"fall","m":12.5}: they hit the ground after dropping that many metres.
async function fall(env, b, me, them, now, ctx) {
  if (typeof b.m !== 'number' || !(b.m >= 0)) return fail(400, 'Say how far they fell: "m", in metres.');
  if (me.actor.inj.out) return json({ ok: true, lines: [], ...fell(me, { m: b.m, rank: 0, acro: null, roll: null, result: 'none' }, '', now), you: shown(me) });
  const st = table([me], ctx), heals = mends(me), r = B.calmFall(st, me.sid, b.m, { mends: heals }, ctx);
  return settle(env, st, now, me, 'fall', r.degrees > 0, { by: me.sid, m: r.m, rank: r.rank, acro: r.acro, roll: r.roll && plain(r.roll), degrees: r.degrees, result: r.result, mends: heals }, id => fell(me, r, id, now));
}
// {"do":"breath","held":0}: another six seconds under water, after their air (air_s in the bar) is gone. held: how often they've
// made this roll already.
async function breath(env, b, me, them, now, ctx) {
  const held = Math.max(0, Math.min(99, Math.floor(Number(b.held)) || 0));
  // They need no air, or they've passed out by now (the answer to that may have got lost).
  if (me.actor.proof.air || me.actor.inj.out) return json({ ok: true, lines: [], held, roll: null, ...state(me, now), reroll: null, you: shown(me) });
  const st = table([me], ctx), r = B.calmBreath(st, me.sid, { held, enduring: (me.data.adv || []).some(a => a.n === 'Great Endurance') }, ctx);
  return settle(env, st, now, me, 'breath', !r.ok, { by: me.sid, held, roll: plain(r.roll), made: r.ok }, id => breathed(me, r, id, now));
}
// {"do":"ashore"}: somebody who passed out in the water has reached land, and their minute starts. "by": the player who pulled
// them out, if one did (them, who needn't have a hero). Whoever isn't lying in the water stays as they are, so it can be sent twice.
async function ashore(env, b, me, them, now, ctx) {
  if (!me.actor.inj.wet) return json({ ok: true, lines: [], ...state(me, now), you: shown(me) });
  const st = table([me], ctx), by = them && !them.error ? them : null;
  B.calmAshore(st, me.sid, by && nameOf(by));
  return save(env, st, now, [me], 'ashore', { data: { by: them ? them.sid : null, to: me.sid }, extra: () => state(me, now), who: by ? [by, me] : [me] });
}
// {"do":"wake"}: they don't wait for anybody and wake up at the hospital, from the water or from land. On land that's what a
// minute would have done for them, only sooner: what a fall did to them stays.
async function wake(env, b, me, them, now, ctx) {
  if (!me.actor.inj.out) return json({ ok: true, lines: [], ...state(me, now), you: shown(me) });
  const st = table([me], ctx);
  B.calmWake(st, me.sid);
  return save(env, st, now, [me], 'wake', { data: { by: me.sid }, extra: () => state(me, now) });
}

/* ---------- rolling again ---------- */
// {"do":"reroll","roll":"<roll>"} from whoever an answer's "reroll" named, once for each roll: Luck if there is some, else a
// Hero Point ("use" picks). In a mind reading that's whoever lost. Any other roll belongs to whoever made it, and its first
// result already stands: a better one is added to it. If it's the roll that stopped a power (stop) and the power goes off now,
// it does what it was for. The rolls that takes are new ones, so they get a row of their own in hero_rolls (came). Once they've
// switched that power on or off again (newer), what the old roll was for doesn't matter any more.
// A fall or a breath (self) starts from how they were before the first roll, which only works while nothing else has happened to them.
async function reroll(env, b, sid, now) {
  const row = await env.DB.prepare(`SELECT r.*, EXISTS (SELECT 1 FROM hero_rolls x WHERE x.char_id = r.char_id AND x.at > r.at AND x.kind = 'switch' AND r.kind = 'switch'
    AND COALESCE(json_extract(x.data, '$.power'), json_extract(r.data, '$.power')) = json_extract(r.data, '$.power')) AS newer FROM hero_rolls r WHERE r.id = ?`).bind(String(b.roll || '')).first();
  const d = row ? parse(row.data) : {}, mind = !!d.r, self = !!row && (row.kind === 'fall' || row.kind === 'breath');
  const own = d.stop ? d.stop.roll : d.part ? d.part.roll : mind ? (sid === d.by ? d.r : d.t) : d.roll;
  if (!own || (sid !== d.by && !(mind && sid === d.to))) return fail(404, 'There’s no roll of theirs like that.');
  if (now - (d.again_at || row.at) > (RULE.rerollS + 15) * 1000) return fail(409, 'It’s too late to reroll that one.');      // the game's own clock runs out first
  if (mind && (d.degrees > 0) !== (own === d.t)) return fail(409, 'They won that roll.');
  if (self ? !d.was : !mind && !d.stop && DC[row.kind] && own.d20 + own.bonus >= DC[row.kind]) return fail(409, 'That roll already worked.');
  if (own.rerolled) return fail(409, 'That one was already rerolled.');
  if (d.stop && row.newer) return fail(409, 'They’ve used that power again since.');
  const ids = [...new Set([d.by, d.to].filter(Boolean))], all = await heroesOf(env, ids, now, self ? { before: { [sid]: d.was } } : {}), me = all[d.by], them = all[d.to] || null, who = all[sid], heroes = ids.map(x => all[x]);
  for (const pa of heroes) { const no = stops(pa, { them: pa !== who }); if (no) return no; }
  if (self && (me.saved.injury !== d.is.injury || me.saved.injury_at !== d.is.injury_at)) return fail(409, 'Something else has happened to them since.');
  const ctx = Object.assign(context({}), { now }), st = table(heroes, ctx);
  let r, came = null, until = null, extra, moved = [], note = 'Mind Reading';
  if (self) {
    r = B.calmUndo(st, sid, { ...d, kind: row.kind, roll: own }, b.use, ctx);
    if (r.error) return fail(r.status || 409, r.error);
    const k = kept(me, now); me.since = k.at; moved = [me];
    if (row.kind === 'fall') { note = 'A fall'; Object.assign(d, { degrees: r.degrees, result: r.result }); extra = fell(me, r, row.id, now); }
    else { note = 'Holding their breath'; d.made = r.ok; extra = breathed(me, r, row.id, now); }
  } else if (d.stop) {
    const p = powersOf(me, now).find(x => x.id === d.power);
    if (!p) return fail(409, 'They don’t have that power any more.');
    const no = unready(p, d.effort) || (row.kind === 'mind' ? closed(me, them, d.effort, now) : null); if (no) return no;
    st.insist = !!d.insist;
    r = B.calmRetry(st, sid, used(me, p), { do: row.kind === 'switch' ? 'use' : row.kind, flaw: d.stop.flaw, roll: own, cap: d.stop.cap, subject: d.to, let: d.allowed }, b.use, ctx);
    if (r.error) return fail(r.status || 409, r.error);
    came = { heal: healing, switch: flicked, mind: read }[row.kind](me, them, p, r, now, d);
    if (!r.fizzled) moved = heroes;
    if (row.kind !== 'mind') note = p.name;
  } else if (d.part) {
    const p = powersOf(me, now).find(x => x.id === d.power);
    if (!p) return fail(409, 'They don’t have that power any more.');
    r = more(me, st, p, d, b.use, now, ctx);
    if (!r.extra) return r;
    extra = r.extra; moved = [me]; note = p.name;
  } else if (mind) {
    r = B.calmReroll(st, sid, own, b.use, ctx);
    if (r.error) return fail(r.status || 409, r.error);
    d.degrees = B.mindSays(st, me.actor, them.actor, d.r, d.t, ctx).degrees;
    if (d.degrees <= -2) until = now + RULE.mindBlockMs;
    extra = mindResult(row.id, d, me, them, now);
  } else {
    const p = row.kind === 'heal' ? powersOf(me, now).find(x => x.id === d.power) : null;
    if (row.kind === 'heal' && !p) return fail(409, 'They don’t have that power any more.');
    r = B.calmAgain(st, sid, d.to, { kind: row.kind, key: p && p.key, what: d.what, name: d.name, roll: own }, b.use, ctx);
    if (r.error) return fail(r.status || 409, r.error);
    r.roll.rerolled = own.rerolled;
    if (r.degrees > 0 || r.ok) moved = [them];
    if (row.kind === 'heal') { until = r.degrees > 0 ? null : row.until; note = p.name; extra = healed(me, r, row.id, until, now); d.healed = r.healed; }
    else if (row.kind === 'treat') { note = 'First aid'; extra = treated(me, r, row.id); d.did = r.did; }
    else { note = d.name + ' roll'; extra = { roll: dice(r.roll), reroll: null }; }
  }
  const lines = said(st), data = JSON.stringify({ ...d, again_at: now, rev: newId(), lines: (d.lines || []).concat(lines) }), ok = still(heroes), id = newId();
  const done = { sql: 'EXISTS (SELECT 1 FROM hero_rolls WHERE id = ? AND data = ?)', args: [row.id, data] };
  const res = await env.DB.batch([
    env.DB.prepare(`UPDATE hero_rolls SET data = ?, until = ?, deeds = 0 WHERE id = ? AND data = ? AND ${ok.sql}`).bind(data, until, row.id, row.data, ...ok.args),
    ...(came ? [written(env, id, now, row.kind, heroes, came.until || null, { ...came.data, lines }, done)] : []),
    ...moved.map(pa => putBack(env, pa, now, done)),
    ...takeSpent(env, { charId: who.row.id, n: who.actor.heroSpent || 0, luck: who.actor.luckSpent || 0 }, now, note, null, done.sql, done.args)
  ]);
  if (res[0].meta.changes !== 1) return AGAIN;
  return json({ ok: true, lines, ...(came ? came.extra(id) : extra), you: shown(me), ...(them && them !== me ? { target: shown(them) } : {}) });
}

/* ---------- the way in ---------- */
const DO = { heal, treat, skill, help, switch: flick, mind, fall, breath, ashore, wake };
const ALONE = ['skill', 'switch', 'fall', 'breath', 'wake'], HAPPENS = ['fall', 'breath', 'ashore', 'wake'];      // nobody else in it; and what happens to them, rather than something they do
export async function useOutside(env, b) {
  const sid = String(b.steamid || ''), act = String(b.do || ''), other = act === 'ashore' ? b.by : b.target, target = other === undefined || other === null || other === '' ? '' : String(other);
  if (!STEAMID.test(sid)) return fail(400, 'steamid must be a SteamID64.');
  if (act !== 'reroll' && !Object.hasOwn(DO, act)) return fail(400, 'do must be heal, treat, skill, help, switch, mind, reroll, fall, breath, ashore or wake.');
  if (target && !STEAMID.test(target)) return fail(400, act === 'ashore' ? 'by must be a player’s SteamID64. Leave it out when nobody pulled them out.' : 'target must be another player’s SteamID64. Only players can be helped or read outside a fight for now.');
  // Somebody else's change can land between reading the heroes and saving them. Then it is worked out again from the start.
  for (let tries = 0; tries < 4; tries++) {
    const now = Date.now();
    let r;
    if (act === 'reroll') r = await reroll(env, b, sid, now);
    else {
      const two = target && target !== sid && !ALONE.includes(act), faint = HAPPENS.includes(act), all = await heroesOf(env, two ? [sid, target] : [sid], now, faint ? { on: switchedOn(b.on) } : {});
      const me = all[sid], them = two ? all[target] : target === sid && act !== 'heal' && !faint ? me : null;
      const no = stops(me, { loose: act === 'skill', faint }) || (two && !faint ? stops(them, { them: true }) : null); if (no) return no;
      r = await DO[act](env, b, me, them, now, Object.assign(context({}), { now }));
    }
    if (r !== AGAIN) return r;
  }
  return fail(409, 'Something else happened to them at the same moment. Try again.');
}
