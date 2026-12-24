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
  rerollS: 30                   // how long whoever lost the roll has to spend a Hero Point or Luck on it
};
const DAY = 864e5, SPENT = 30, AGAIN = Symbol('changed meanwhile');       // SPENT: rounds after which any Fades power is used up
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
// Saves what happened to everyone in it, all of it or nothing. Its row in hero_rolls goes in first, and the rest only
// happens if that row did. extra goes into the answer.
async function save(env, st, now, list, kind, extra, { until = null, data = {} } = {}) {
  const heroes = [...new Set(list)], id = newId(), ok = still(heroes), lines = B.drain(st).filter(e => e.text).map(e => e.text);
  const stmts = [env.DB.prepare(`INSERT INTO hero_rolls (id, at, kind, char_id, target_id, until, data) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${ok.sql}`)
    .bind(id, now, kind, heroes[0].row.id, heroes[1] ? heroes[1].row.id : null, until, JSON.stringify({ ...data, lines }), ...ok.args)];
  for (const pa of heroes) {
    const k = kept(pa, now), saved = pa.inj && pa.inj.dying && !pa.actor.inj.dying;
    stmts.push(env.DB.prepare(`UPDATE characters SET injury = ?, injury_at = ?, fight_death = CASE WHEN ? THEN NULL ELSE fight_death END WHERE id = ? AND EXISTS (SELECT 1 FROM hero_rolls WHERE id = ?)`)
      .bind(k.injury, k.at, saved ? 1 : 0, pa.row.id, id));
  }
  stmts.push(env.DB.prepare('DELETE FROM hero_rolls WHERE at < ?').bind(now - DAY));
  const res = await env.DB.batch(stmts);
  if (res[0].meta.changes !== 1) return AGAIN;
  return json({ ok: true, lines, ...(typeof extra === 'function' ? extra(id) : extra), you: shown(heroes[0]), ...(heroes[1] ? { target: shown(heroes[1]) } : {}) });
}
const table = (heroes, ctx) => B.calm([...new Set(heroes)].map(pa => pa.actor), ctx);

/* ---------- what they can do ---------- */
// {"do":"heal","power":"<id>","target":"<steamid>"}. No target: themselves. Healing someone who is on their feet asks them first.
async function heal(env, b, me, them, now, ctx) {
  const all = powersOf(me, now).filter(p => p.group === '4'), p = all.find(x => x.id === String(b.power || '')) || (all.length === 1 && !b.power ? all[0] : null);
  if (!p) return fail(400, 'Pick one of their healing powers.');
  if (!p.ready && !(p.wait_s && b.effort === true)) return fail(409, p.why, p.wait_s ? { wait_s: p.wait_s } : {});
  const who = them || me, j = who.actor.inj;
  if (j.dying && !RULE.saveDying) return fail(409, 'Staff are deciding what happens to ' + nameOf(who) + '.');
  const hurt = j.dying || j.out || j.staggered || j.bruises > 0;
  if (who !== me && !j.dead && hurt && !shown(who).down) {
    if (b.answer === 'no') return json({ ok: false, refused: true, lines: [nameOf(who) + ' turns it down.'] });
    if (b.answer !== 'yes') return ask(who, 'heal', nameOf(me) + ' wants to use ' + p.name + ' on ' + nameOf(who) + '.', { answers: ['yes', 'no'], seconds: RULE.healAskS, silence: 'no' });
  }
  const st = table([me, who], ctx); st.insist = b.roll === true;
  const r = B.calmHeal(st, me.sid, p.key, who.sid, { effort: b.effort === true }, ctx);
  if (r.error) return fail(r.status || 409, r.error);
  const missed = !r.fizzled && !r.degrees;
  return save(env, st, now, [me, who], 'heal', { roll: r.roll || null, healed: r.healed || [], wait_s: missed ? secs(B.CFG.calmWaitMs) : 0 }, { until: missed ? now + B.CFG.calmWaitMs : null, data: { power: p.id } });
}
// {"do":"treat","target":"<steamid>"}: first aid on somebody dying or out cold. They can't answer, so nobody is asked.
async function treat(env, b, me, them, now, ctx) {
  if (!them) return fail(400, 'Say who it’s for: "target" is their steamid.');
  if (them.actor.inj.dying && !RULE.saveDying) return fail(409, 'Staff are deciding what happens to ' + nameOf(them) + '.');
  const st = table([me, them], ctx); st.insist = b.roll === true;
  const r = B.calmTreat(st, me.sid, them.sid, ctx);
  if (r.error) return fail(r.status || 409, r.error);
  return save(env, st, now, [me, them], 'treat', { roll: r.roll, did: r.did });
}
// {"do":"skill","skill":"<key>"}. "easy":true takes their time over it: the die counts as 10. Nothing is saved.
async function skill(env, b, me, them, now, ctx) {
  const s = skillsOf(me).find(x => x.key === String(b.skill || ''));
  if (!s) return fail(400, 'Pick one of their skills.');
  const st = table([me], ctx), r = B.calmSkill(st, me.sid, s.name, s.bonus, b.easy === true, ctx);
  return json({ ok: true, lines: B.drain(st).map(e => e.text), roll: r.roll, you: shown(me) });
}
// {"do":"switch","power":"<id>","on":true}: a power that costs something each time it's used (settles 1 in the bar). The
// answer says whether it works. lasts_s: a Fades power is spent after that long. "on":false when they stop using one, so it
// stops fading.
async function flick(env, b, me, them, now, ctx) {
  const p = powersOf(me, now).find(x => x.id === String(b.power || ''));
  if (!p || p.group === '4' || p.group === '5') return fail(400, 'Pick one of their powers.');
  if (!p.settles) return fail(400, 'There is nothing to settle for ' + p.name + '.');
  const st = table([me], ctx), key = p.x.slot + p.name, lit = parse(me.row.injury).lit || {};
  if (b.on === false) {
    if (!lit[key]) return json({ ok: true, on: false, lines: [], you: shown(me) });
    me.lit = { [key]: null };
    return save(env, st, now, [me], 'switch', { on: false }, { data: { power: p.id, on: false } });
  }
  if (!p.ready) return fail(409, p.why);
  const slow = p.lasting && p.x.fades, r = B.calmUse(st, me.sid, slow ? { ...p.x, fades: false } : p.x, ctx);
  if (r.error) return fail(r.status || 409, r.error);
  if (r.works && slow) me.lit = { [key]: now };
  const lasts = r.works && slow ? (p.x.rank - p.x.lost) * B.CFG.roundMs / 1000 : null;
  return save(env, st, now, [me], 'switch', { on: r.works && !shown(me).down, lasts_s: lasts }, { data: { power: p.id, on: r.works } });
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
  const loser = d.let || d.missed || d.fizzled ? null : won ? them : me, side = loser === me ? 'r' : 't';
  const can = loser && !d[side].rerolled && B.canSpend({ round: 1 }, loser.actor, 'mind');
  const said = d.let ? [t + ' lets you in. How much they share is up to them.', 'You let ' + r + ' in. Share as much or as little as you like.']
    : won ? LAYERS[depth](r, t) : [t + ' keeps you out.' + (d.degrees <= -2 ? ' You can’t try them again for ' + waitText(RULE.mindBlockMs / 1000) + ', unless you push yourself with Extra Effort.' : ''), 'You keep ' + r + ' out.'];
  const roll = x => x ? { d20: x.d20, bonus: x.bonus, total: x.d20 + x.bonus, rerolled: x.rerolled || null } : null;
  return {
    roll: id, let: !!d.let, in: won, depth, question: depth === 2, writes: won, for_reader: said[0], for_target: said[1], rolls: { reader: roll(d.r), target: roll(d.t) },
    wait_s: !d.let && d.degrees <= -2 ? secs(RULE.mindBlockMs) : 0,
    reroll: can ? { steamid: loser.sid, use: B.luckReady({ round: 1 }, loser.actor) ? 'luck' : 'hero', seconds: RULE.rerollS } : null
  };
}
// {"do":"mind","power":"<id>","target":"<steamid>"}. The first call answers with the question for the other player; the
// second carries their "answer": "let" or "resist" (also what silence means).
async function mind(env, b, me, them, now, ctx) {
  const all = powersOf(me, now).filter(p => p.group === '5'), p = all.find(x => x.id === String(b.power || '')) || (all.length === 1 && !b.power ? all[0] : null);
  if (!p) return fail(400, 'Pick their Mind Reading power.');
  if (!them) return fail(400, 'Say whose mind: "target" is their steamid.');
  if (them === me) return fail(400, 'That’s their own mind.');
  if (them.why) return fail(409, 'There’s nothing to read. ' + them.why);
  if (!p.ready) return fail(409, p.why);
  const shut = me.rolls.find(r => r.kind === 'mind' && r.target_id === them.row.id && r.until > now);
  if (shut && b.effort !== true) return fail(409, nameOf(them) + '’s mind is closed to ' + nameOf(me) + ' for another ' + waitText(secs(shut.until - now)) + ', unless they push themselves with Extra Effort.', { wait_s: secs(shut.until - now) });
  if (b.answer !== 'let' && b.answer !== 'resist') {
    // Plain Mind Reading is noticed. With the Subtle extra it takes a Perception of 20, counting the die as 10; with two ranks nobody can tell.
    const eyes = skillsOf(them).find(s => s.key === 'Perception'), seen = !p.subtle || (p.subtle === 1 && 10 + (eyes ? eyes.bonus : 0) - (them.actor.inj.fatigue >= 2 ? 2 : 0) >= 20);
    return ask(them, 'mind', nameOf(me) + ' wants to read ' + nameOf(them) + '’s mind.', {
      notices: seen, note: seen ? nameOf(them) + ' feels someone reaching into their head.' : nameOf(them) + ' doesn’t notice a thing, so play it that way.',
      answers: ['let', 'resist'], seconds: RULE.mindAskS, silence: 'resist'
    });
  }
  const st = table([me, them], ctx), r = B.calmMind(st, me.sid, p.x, them.sid, { let: b.answer === 'let', effort: b.effort === true }, ctx);
  if (r.error) return fail(r.status || 409, r.error);
  if (r.fizzled || r.missed) return save(env, st, now, [me, them], 'mind', { let: false, in: false, depth: 0, writes: false, reroll: null, for_reader: 'It doesn’t work this time.', for_target: 'Nothing comes of it.', wait_s: 0 }, { data: { power: p.id } });
  const d = r.let ? { let: true } : { r: r.reader, t: r.target, degrees: r.degrees };
  Object.assign(d, { power: p.id, surface: p.surface, reader: me.sid, target: them.sid });
  return save(env, st, now, [me, them], 'mind', id => mindResult(id, d, me, them, now), { until: d.degrees <= -2 ? now + RULE.mindBlockMs : null, data: d });
}
// {"do":"reroll","roll":"<roll>"} from whoever lost it, once each: Luck if there is some, else a Hero Point ("use" picks).
async function reroll(env, b, sid, now) {
  const row = await env.DB.prepare(`SELECT * FROM hero_rolls WHERE id = ? AND kind = 'mind'`).bind(String(b.roll || '')).first(), d = row ? parse(row.data) : {};
  if (!row || !d.r || (sid !== d.reader && sid !== d.target)) return fail(404, 'There’s no roll of theirs like that.');
  if (now - (d.again_at || row.at) > (RULE.rerollS + 15) * 1000) return fail(409, 'It’s too late to reroll that one.');      // the game's own clock runs out first
  const side = sid === d.reader ? 'r' : 't';
  if ((d.degrees > 0) !== (side === 't')) return fail(409, 'They won that roll.');
  if (d[side].rerolled) return fail(409, 'That one was already rerolled.');
  const all = await heroesOf(env, [d.reader, d.target], now), me = all[d.reader], them = all[d.target], who = side === 'r' ? me : them;
  const no = stops(me, { them: side !== 'r' }) || stops(them, { them: side !== 't' }); if (no) return no;
  const ctx = Object.assign(context({}), { now }), st = table([me, them], ctx), r = B.calmReroll(st, sid, d[side], b.use, ctx);
  if (r.error) return fail(r.status || 409, r.error);
  d.degrees = B.mindSays(st, me.actor, them.actor, d.r, d.t, ctx).degrees; d.again_at = now; d.rev = newId();
  const lines = B.drain(st).filter(e => e.text).map(e => e.text), data = JSON.stringify({ ...d, lines: (d.lines || []).concat(lines) }), ok = still([me, them]);
  const spent = { charId: who.row.id, n: who.actor.heroSpent || 0, luck: who.actor.luckSpent || 0 };
  const res = await env.DB.batch([
    env.DB.prepare(`UPDATE hero_rolls SET data = ?, until = ? WHERE id = ? AND data = ? AND ${ok.sql}`).bind(data, d.degrees <= -2 ? now + RULE.mindBlockMs : null, row.id, row.data, ...ok.args),
    ...takeSpent(env, spent, now, 'Mind Reading', null, 'EXISTS (SELECT 1 FROM hero_rolls WHERE id = ? AND data = ?)', [row.id, data])
  ]);
  if (res[0].meta.changes !== 1) return AGAIN;
  return json({ ok: true, lines, ...mindResult(row.id, d, me, them, now), you: shown(me), target: shown(them) });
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
