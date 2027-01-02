import { modKey, readJson, json, fail, STEAMID } from '../../../lib/battle-db.js';
import { overview, started, wentOff, walked, cameBack, heard, sawPay, giveBack, setPosts } from '../../../lib/jobs-db.js';
import { visitor, question, serve } from '../../../lib/visits-db.js';
import { ship, crate } from '../../../lib/port-db.js';

// Jobs, as far as the game server itself has to know. What players see and tap goes through the phone (screens jobs, job and bank).
// GET                                        every place with its id, whether it's open, its posts (set: staff set the number), who is clocked in
//                                            where, and what to tell people they were paid:
//                                            on: [{steamid, id, title, since, ends, away, roams, left, earned, back}]. left: whole seconds still to work, standing
//                                            still while they're away. earned: whole dollars so far, without tips. back: seconds until they're clocked out, while they're away, or else 0.
//                                            paid: [{steamid, id, place, title, amount, minutes, tips}], every shift that ended, however it did, until "seen" says it was shown.
// POST {"do":"seen","steamid","id"}          that player is in the game and has seen that one. id as in paid
// POST {"do":"start","open":["diner", ...]}  the game server started, and these places are standing. {"id","name"} instead of an id gives
//                                            a place its name in the city. Whoever was still clocked in has 5 minutes from now to get back in.
// POST {"do":"left","steamid":"..."}         somebody left the game: their clock stands still. Back within 5 minutes, the shift goes on: POST /api/mod/session
//                                            does that by itself when they join, and "back" does too. After that they're clocked out and paid
//                                            until the moment they left, whether or not the game server is there. Answers {waiting, back}: seconds left.
// POST {"do":"out","steamid":"..."}          somebody who is clocked in walked out of their workplace, and "in" when they're back. The clock stands
//                                            still in between. Only ever for whoever is clocked in: nobody asks where people are otherwise.
//                                            Answers {on, id, roams, away, ends}. on:false: they aren't clocked in anymore, so stop watching.
//                                            roams:true (police officers): their work is out in the city. Don't watch them at all.
// The people who come to a workplace (so far only the hospital). Send these when the player does it, and show the lines in the chat:
// POST {"do":"visitor","steamid":"..."}      who is with them: {visit, wait}. The same one until they're done, with everything asked so far. visit null:
//                                            nobody yet, ask again in `wait` seconds. "patient":"steamid" when another player sits down instead.
// POST {"do":"ask","steamid","visit","sign"} one question: {line, answer, yes, visit}. line is what the nurse says, answer what the patient says.
//                                            With a player as the patient: "tick" is "yes", "no" or "", and only {visit} comes back.
// POST {"do":"serve","steamid","visit","ill"} what the nurse tells the doctor: {right, says, tip}. The tip is in their bank by then. Once for each visit.
//                                            "bodies":["man","woman"] with "visitor" says what the game can show. Without it, only men come.
// The ship at the port, for whoever is on shift there (all of them load the same one):
// POST {"do":"ship","steamid"}               {ship, name, on, of, heavy, pay, today, most}: crates on it, how many it takes, how many heavy ones still fit (one counts
//                                            as two), pay: {one, heavy, both} in dollars, what they've had for crates today, and the most there is in a day
// POST {"do":"crate","steamid","heavy","with","id"} a crate lies on the deck, and the carrier is paid at once. heavy: true for a heavy one. with: the coworker who
//                                            walked along with a heavy one (both are paid), or empty. One who isn't at work doesn't count. id: your own for this
//                                            crate, never used again, also not after a restart. Sent twice with the same id, it's paid once and the answer is the same.
//                                            Answers {ship, name, on, of, heavy, paid, today, most, says, mate, full, next}. says is for the carrier, and
//                                            mate: {steamid, paid, today, says} for the helper, or null. full: this crate filled the ship, and next is the one
//                                            that comes now, or null. A full ship pays nothing extra. paid is 0 once today has reached most.
// For staff, by is the SteamID of whoever does it. Both are on the owner's list of who did what already:
// POST {"do":"reset","by","steamid"}         today's shift back for that player: {cleared, on}. Money stays as it is. cleared 0: there was nothing to give back.
//                                            on: they're clocked in right now, and that shift just goes on
// POST {"do":"posts","by","id","posts"}      how many posts that place has, or null for the number the site works out: {id, posts, set, taken, line}
export async function onRequestGet({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  return json(await overview(env, Date.now()));
}
export async function onRequestPost({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const b = await readJson(request) || {}, now = Date.now(), sid = String(b.steamid || ''), good = STEAMID.test(sid), say = r => r.error ? fail(r.status, r.error, r.visit ? { visit: r.visit } : undefined) : json({ ok: true, ...r });
  if (b.do !== 'start') await heard(env, now);
  if (b.do === 'start') return Array.isArray(b.open) ? json({ ok: true, ...await started(env, b.open, now) }) : fail(400, 'Send {"do":"start","open":["diner","coffee_shop"]}. GET this address for every id.');
  if (b.do === 'posts') return say(await setPosts(env, b.by, b.id, b.posts === undefined || b.posts === null || b.posts === '' ? null : Number(b.posts), now));
  const calls = {
    left: () => wentOff(env, sid, now), back: async () => ({ resumed: await cameBack(env, sid, now) }), in: () => walked(env, sid, true, now), out: () => walked(env, sid, false, now),
    seen: () => sawPay(env, sid, b.id), reset: () => giveBack(env, b.by, sid, now),
    visitor: () => visitor(env, sid, b, now), ask: () => question(env, sid, b, now), serve: () => serve(env, sid, b, now),
    ship: () => ship(env, sid, now), crate: () => crate(env, sid, b, now)
  };
  if (!Object.hasOwn(calls, String(b.do))) return fail(400, 'do is "start", ' + Object.keys(calls).map(k => '"' + k + '"').join(', ') + ' or "posts".');
  return good ? say(await calls[b.do]()) : fail(400, 'steamid must be a SteamID64');
}
