// Settles what a hero does outside a fight: Healing, first aid, a skill roll, a power whose flaws cost something each time,
// and reading a mind (POST /api/mod/hero/use). The rules are the battler's own (lib/battle.js, "outside a fight"). This
// reads the heroes, asks the other player when it's theirs to decide, and saves what changed on both in one go.
import { json, fail, newId } from './server.js';
import { B, context, takeSpent, STEAMID } from './battle-db.js';
import { heroesOf, powersOf, skillsOf, parse } from './hero-bar.js';

// The choices the rulebook leaves open, in one place. The fifth, a calm check counting as a 10, is B.CFG.calmTen.
export const RULE = {
  saveDying: true,              // a friend can save a hero a fight left dying, until staff have decided
  mindBlockMs: 60 * 60 * 1000,  // losing by two degrees or more: no new try on that mind for this long, unless they push with Extra Effort
  mindAskS: 45,                 // how long the other player has to answer. No answer means they resist
  healAskS: 20,                 // ...and to accept healing. No answer means no
  rerollS: 30                   // how long a player has to spend a Hero Point or Luck on a roll
};
const SPENT = 30, AGAIN = Symbol('changed meanwhile');       // SPENT: rounds after which any Fades power is used up
const DC = { heal: 10, treat: 15 };                                       // what a check has to reach
const nameOf = pa => pa.actor.name;

/* ---------- who can do what ---------- */
// What stops this hero, or null. loose: a skill roll changes nothing on them, so an unsettled fight doesn't matter.
function stops(pa, { them = false, loose = false } = {}) {
  if (pa.error) return fail(409, them ? 'That player has no approved hero.' : pa.error);
  if (pa.fight && !pa.fight.gone) return fail(409, nameOf(pa) + ' is in a fight.');
  if (pa.fight && !loose) return fail(409, nameOf(pa) + ' walked out of a fight that’s still going. Wait until it’s over.');
  return !them && pa.why ? fail(409, pa.why) : null;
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
  const st = { round: 1 }, met = d => d + r.bonus >= dc, again = flaw ? B.flawAgain(flaw, x, r, cap) : null;
  if (r.rerolled || r.d20 >= 20 || (again ? !again.ask : dc && (met(r.d20) || !met(20))) || shown(pa).down || !B.canSpend(st, pa.actor)) return null;
  const card = { steamid: pa.sid, use: B.luckReady(st, pa.actor) ? 'luck' : 'hero', seconds: RULE.rerollS, roll: id };
  return again ? { ...card, sure: again.least > again.now, rank_least: again.least } : { ...card, sure: !!dc && met(11) };
}
const secs = ms => Math.max(1, Math.ceil(ms / 1000));
const waitText = s => s < 90 ? s + (s === 1 ? ' second' : ' seconds') : Math.ceil(s / 60) + ' minutes';

/* ---------- saving ---------- */
// A hero's injury as it goes back in the database: {injury, at}. The minutes already rested are used up, a part of one
// still counts, and being tired keeps its own clock (see injuryNow in lib/battle-db.js).
function kept(pa, now) {
  const was = parse(pa.row.injury), j = pa.actor.inj, had = pa.inj || {}, since = pa.row.injury_at || now, lit = { ...(was.lit || {}), ...(pa.lit || {}) };
  for (const k of Object.keys(lit)) {
    const on = lit[k] === null ? Infinity : Math.max(0, now - lit[k]);
    if (on > SPENT * B.CFG.roundMs) delete lit[k]; else lit[k] = now - on % B.CFG.roundMs;       // switched off, or spent long ago
  }
  const fades = j.fades || {}, more = Object.keys(fades).some(k => fades[k] > ((had.fades || {})[k] || 0)), out = {
    bruises: j.bruises, staggered: !!j.staggered, out: !!j.out, dying: !!j.dying, dead: !!j.dead, fatigue: Math.min(3, j.fatigue), fades
  };
  if (j.fatigue > 0 || Object.keys(fades).length || Object.keys(lit).length) out.tired_at = more || j.fatigue > (had.fatigue || 0) || pa.lit ? now : was.tired_at || since;
  if (Object.keys(lit).length) out.lit = lit;
  if (Object.keys(pa.caps).length) out.caps = pa.caps;
  // Resting starts over for somebody who has just been made stable, or who has just passed out.
  const fresh = (had.dying && !j.dying) || (!had.out && j.out);
  return { injury: JSON.stringify(out), at: fresh ? now : now - Math.max(0, now - since) % 60000 };
}
// Everything a hero's roll was worked out from is still as it was read, and none of them is in a fight by now.
function still(list) {
  const one = `EXISTS (SELECT 1 FROM characters WHERE id = ? AND status = 'approved' AND injury IS ? AND injury_at IS ? AND fight_death IS ? AND hero_points = ? AND luck_used = ?)`;
  const ids = list.map(pa => pa.row.id);
  return {
    sql: list.map(() => one).join(' AND ') + ` AND NOT EXISTS (SELECT 1 FROM battle_players p JOIN battles b ON b.id = p.battle_id WHERE p.char_id IN (${ids.map(() => '?').join(',')}) AND b.status = 'running')`,
    args: [...list.flatMap(pa => [pa.row.id, pa.row.injury, pa.row.injury_at, pa.row.fight_death, pa.row.hero_points, pa.row.luck_used]), ...ids]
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
  return env.DB.prepare(`UPDATE characters SET injury = ?, injury_at = ?, fight_death = CASE WHEN ? THEN NULL ELSE fight_death END WHERE id = ? AND ${ok.sql}`)
    .bind(k.injury, k.at, saved ? 1 : 0, pa.row.id, ...ok.args);
}
// Saves what happened to everyone in it, all of it or nothing. Its row in hero_rolls goes in first, and the rest only
// happens if that row did. extra(id) goes into the answer; until and data are for the row.
async function save(env, st, now, list, kind, { extra, until = null, data = {} }) {
  const heroes = [...new Set(list)], id = newId(), lines = said(st), done = { sql: 'EXISTS (SELECT 1 FROM hero_rolls WHERE id = ?)', args: [id] };
  const res = await env.DB.batch([
    written(env, id, now, kind, heroes, until, { ...data, lines }, still(heroes)),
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
  const st = table([me], ctx), r = B.calmSkill(st, me.sid, s.name, s.bonus, easy, ctx), lines = said(st), id = newId();
  const again = easy || me.fight ? null : offer(me, r.roll, id);
  await written(env, id, now, 'skill', [me], null, { by: me.sid, name: s.name, ...(easy ? { easy } : {}), roll: plain(r.roll), lines }).run();
  return json({ ok: true, lines, roll: dice(r.roll), reroll: again, you: shown(me) });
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

/* ---------- rolling again ---------- */
// {"do":"reroll","roll":"<roll>"} from whoever an answer's "reroll" named, once for each roll: Luck if there is some, else a
// Hero Point ("use" picks). In a mind reading that's whoever lost. Any other roll belongs to whoever made it, and its first
// result already stands: a better one is added to it. If it's the roll that stopped a power (stop) and the power goes off now,
// it does what it was for. The rolls that takes are new ones, so they get a row of their own in hero_rolls (came). Once they've
// switched that power on or off again (newer), what the old roll was for doesn't matter any more.
async function reroll(env, b, sid, now) {
  const row = await env.DB.prepare(`SELECT r.*, EXISTS (SELECT 1 FROM hero_rolls x WHERE x.char_id = r.char_id AND x.at > r.at AND x.kind = 'switch' AND r.kind = 'switch'
    AND COALESCE(json_extract(x.data, '$.power'), json_extract(r.data, '$.power')) = json_extract(r.data, '$.power')) AS newer FROM hero_rolls r WHERE r.id = ?`).bind(String(b.roll || '')).first();
  const d = row ? parse(row.data) : {}, mind = !!d.r;
  const own = d.stop ? d.stop.roll : d.part ? d.part.roll : mind ? (sid === d.by ? d.r : d.t) : d.roll;
  if (!own || (sid !== d.by && !(mind && sid === d.to))) return fail(404, 'There’s no roll of theirs like that.');
  if (now - (d.again_at || row.at) > (RULE.rerollS + 15) * 1000) return fail(409, 'It’s too late to reroll that one.');      // the game's own clock runs out first
  if (mind && (d.degrees > 0) !== (own === d.t)) return fail(409, 'They won that roll.');
  if (!mind && !d.stop && DC[row.kind] && own.d20 + own.bonus >= DC[row.kind]) return fail(409, 'That roll already worked.');
  if (own.rerolled) return fail(409, 'That one was already rerolled.');
  if (d.stop && row.newer) return fail(409, 'They’ve used that power again since.');
  const ids = [...new Set([d.by, d.to].filter(Boolean))], all = await heroesOf(env, ids, now), me = all[d.by], them = all[d.to] || null, who = all[sid], heroes = ids.map(x => all[x]);
  for (const pa of heroes) { const no = stops(pa, { them: pa !== who }); if (no) return no; }
  const ctx = Object.assign(context({}), { now }), st = table(heroes, ctx);
  let r, came = null, until = null, extra, moved = [], note = 'Mind Reading';
  if (d.stop) {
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
const DO = { heal, treat, skill, switch: flick, mind };
export async function useOutside(env, b) {
  const sid = String(b.steamid || ''), act = String(b.do || ''), target = b.target === undefined || b.target === null || b.target === '' ? '' : String(b.target);
  if (!STEAMID.test(sid)) return fail(400, 'steamid must be a SteamID64.');
  if (act !== 'reroll' && !Object.hasOwn(DO, act)) return fail(400, 'do must be heal, treat, skill, switch, mind or reroll.');
  if (target && !STEAMID.test(target)) return fail(400, 'target must be another player’s SteamID64. Only heroes can be helped or read outside a fight for now.');
  // Somebody else's change can land between reading the heroes and saving them. Then it is worked out again from the start.
  for (let tries = 0; tries < 4; tries++) {
    const now = Date.now();
    let r;
    if (act === 'reroll') r = await reroll(env, b, sid, now);
    else {
      const two = target && target !== sid && act !== 'skill' && act !== 'switch', all = await heroesOf(env, two ? [sid, target] : [sid], now), me = all[sid], them = two ? all[target] : target === sid && act !== 'heal' ? me : null;
      const no = stops(me, { loose: act === 'skill' }) || (two ? stops(them, { them: true }) : null); if (no) return no;
      r = await DO[act](env, b, me, them, now, Object.assign(context({}), { now }));
    }
    if (r !== AGAIN) return r;
  }
  return fail(409, 'Something else happened to them at the same moment. Try again.');
}
