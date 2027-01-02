import { modKey, readJson, json, fail, STEAMID } from '../../../lib/battle-db.js';
import { radios, take, help, giveBackCall, doneCall, radioStart, dispatch, crimeOver } from '../../../lib/radio-db.js';

// What's on the police radios, for the game's server. One question for everybody, not one for each player.
// GET ?v=<the last v>                      {v, radios: [{steamid, num}], calls: [...]}, or {same: true} if nothing changed.
//                                          radios: only those that work and are on somebody (pockets or bag), not in a stash. Newest call first:
//                                          {id, where, text, who, at, took, kind, crime, pos, help, over}. at in seconds since 1970. took: "" or the number of
//                                          the radio that took it. kind: "crime" (the game reported it) or "player". crime: the game's id for it, or "". help: the
//                                          numbers of the radios that go along. over: "" while it goes on, or else what became of it. It stays for a minute then.
//                                          pos: "x|y" or "", ONLY for the map of whoever took the call. Nobody hears here who made a call without a name, who
//                                          has a call, or that there are calls for the hospital.
// A player's call is over after 30 minutes, when they take it back, or when it's "done". One for a crime only when the game says so.
// Everything below answers like GET, or 409 {error, why}. Each of them can be sent twice.
// POST {"do":"start"}                      the game server started: every call is gone. The game has to send this once each time, before anything else.
//                                          Until it ever has, it's treated like an older version: no lines about calls that are over, and nobody is busy.
// POST {"do":"take","steamid","id"}        that player goes there. "num" says which radio, if they have several on them. why: "taken" (with num, the
//                                          radio that was faster, as a string), "gone" (it's over), "busy" (they're on another one) or "no_radio".
// POST {"do":"help","steamid","id"}        goes along on a call somebody took. why: the same, without "taken", or "free" (nobody has it, so take it).
// POST {"do":"back","steamid","id"}        doesn't go after all. If they had it, it's open again and nobody helps anymore. Never refused.
// POST {"do":"done","steamid","id"}        a player's call is dealt with. Only from whoever has it. why: "gone", "not_yours", or "crime" (not for those).
// POST {"do":"dispatch","where","text","crime","pos"} the game reports something itself. It's from "Dispatch". The same crime again is the same call, also
//                                          once it's over, until the next "start". id in the answer is the call's. crime and pos may be left out.
// POST {"do":"over","crime","how","fight"} that crime is over. how: "stopped", "away", "gone" (off every radio at once, without a line), or "fight" with the
//                                          id of the fight, and the site looks up how it went. why: "running" (that fight isn't over).
const answer = r => r.error ? fail(r.status, r.error, r.why ? { why: r.why, ...(r.num ? { num: r.num } : {}) } : undefined) : json({ ok: true, ...r });
export async function onRequestGet({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  return answer(await radios(env, Date.now(), new URL(request.url).searchParams.get('v')));
}
const GAME = { start: (env, b, now) => radioStart(env, now), dispatch, over: crimeOver }, PLAYER = { take, help, back: giveBackCall, done: doneCall };
export async function onRequestPost({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const b = await readJson(request) || {}, now = Date.now(), what = String(b.do), sid = String(b.steamid || '');
  if (Object.hasOwn(GAME, what)) return answer(await GAME[what](env, b, now));
  if (!Object.hasOwn(PLAYER, what)) return fail(400, 'do is ' + [...Object.keys(PLAYER), ...Object.keys(GAME)].map(x => '"' + x + '"').join(', ') + '.');
  return STEAMID.test(sid) ? answer(await PLAYER[what](env, sid, b, now)) : fail(400, 'steamid must be a SteamID64');
}
