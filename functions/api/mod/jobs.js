import { modKey, readJson, json, fail, STEAMID } from '../../../lib/battle-db.js';
import { overview, started, wentOff, walked } from '../../../lib/jobs-db.js';
import { visitor, question, serve } from '../../../lib/visits-db.js';

// Jobs, as far as the game server itself has to know. What players see and tap goes through the phone (screens jobs, job and bank).
// GET                                        every place with its id, whether it's open, its posts and who is clocked in where
// POST {"do":"start","open":["diner", ...]}  the game server started, and these places are standing. {"id","name"} instead of an id gives
//                                            a place its name in the city. Whoever was still clocked in is clocked out.
// POST {"do":"left","steamid":"..."}         somebody left the game: they're clocked out and paid for the time they worked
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
export async function onRequestGet({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  return json(await overview(env, Date.now()));
}
export async function onRequestPost({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const b = await readJson(request) || {}, now = Date.now();
  if (b.do === 'start') return Array.isArray(b.open) ? json({ ok: true, ...await started(env, b.open, now) }) : fail(400, 'Send {"do":"start","open":["diner","coffee_shop"]}. GET this address for every id.');
  if (b.do === 'left') return STEAMID.test(String(b.steamid || '')) ? json({ ok: true, ...await wentOff(env, String(b.steamid), now) }) : fail(400, 'steamid must be a SteamID64');
  if (b.do === 'in' || b.do === 'out') return STEAMID.test(String(b.steamid || '')) ? json({ ok: true, ...await walked(env, String(b.steamid), b.do === 'in', now) }) : fail(400, 'steamid must be a SteamID64');
  const visits = { visitor, ask: question, serve };
  if (Object.hasOwn(visits, String(b.do))) {
    if (!STEAMID.test(String(b.steamid || ''))) return fail(400, 'steamid must be a SteamID64');
    const r = await visits[b.do](env, String(b.steamid), b, now); return r.error ? fail(r.status, r.error, r.visit ? { visit: r.visit } : undefined) : json({ ok: true, ...r });
  }
  return fail(400, 'do is "start", "left", "in", "out", "visitor", "ask" or "serve".');
}
