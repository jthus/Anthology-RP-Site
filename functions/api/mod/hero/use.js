import { modKey, readJson, fail } from '../../../../lib/battle-db.js';
import { useOutside } from '../../../../lib/hero-use.js';
import { fromRolls } from '../../../../lib/deeds-db.js';

// Something a hero does when no fight is on, and the site rolls or takes off what it costs (settles 1 in the bar, skills and
// first aid), or something that happens to them: POST {"steamid":"7656...","do":...}
//   heal     {"power":"<id>","target":"7656..."}   a Healing power on another hero, or on themselves without a target
//            "roll":true rolls the die where a calm 10 would do. "effort":true tries again at once after a miss, with Extra Effort
//   treat    {"target":"7656..."}   first aid on a hero who is dying or out cold
//   skill    {"skill":"<key>"}   one of the bar's skills[]. "easy":true takes their time: the die counts as 10
//            Rows that end in (luck) take a Hero Point first (Beginner's Luck). "helped" in the answer: what help added to the roll
//   help     {"target":"7656...","skill":"<key>"}   help another hero with a skill: a roll of the same skill against 10, and the other
//            one's next roll of it in the next two minutes (seconds) is 2 or 5 better, or 2 worse (bonus). Teamwork adds 5 to it
//   switch   {"power":"<id>","on":true}   a power that costs something each time. The answer's "on" says whether it works, "rank"
//            how many ranks of it, "move_m" how far one move takes them if it's movement, "climb" (a Movement power only) how
//            many ranks of Wall-crawling that gives, and "lasts_s" how long until a Fades power is spent. "roll":true as for heal. Send "on":false when they stop using one (without a power: all of
//            them, for somebody who logs in or out). Until then the bar and the next fight go by the ranks it was switched
//            on with
//   mind     {"power":"<id>","target":"7656..."}   Mind Reading on another hero. "roll":true as for heal
//   fall     {"m":12.5}   they hit the ground after dropping that many metres (4 or more; deep water doesn't count)
//   breath   {"held":0}   another six seconds under water once their air_s (see the bar) is gone. held: how many of these they've
//            made already. When it fails they pass out in the water
//   ashore   {"by":"7656..."}   somebody who passed out in the water is on land. by: the player who pulled them out, if one did
//   wake     {}   somebody who's out cold, in the water or on land, wakes up at the hospital instead of waiting
//   reroll   {"roll":"<roll>"}   the same roll again for Luck or a Hero Point, when an answer offers it. "use":"luck" or "hero" picks
// Healing somebody on their feet, and reading a mind, is the other player's to allow. Then the answer is only
//   {"ask":{"steamid","kind","text","note","answers":[...],"seconds","silence"}}
// and nothing has happened yet: show it to them, and send the same request again with "answer" (or "silence" when they don't).
// Otherwise: {"ok":true,"lines":[what happened, ready to show],"you":{...},"target":{...}}, both heroes with the injury and
// Hero Points they have now. Mind Reading adds for_reader and for_target (a line for each), depth, question (the reader asks
// one first) and writes (the other player has something to write).
// "reroll" says who can still pay to roll again, or null (skill rolls, healing, first aid, switching a power on, Mind Reading):
//   {"steamid","use":"luck"|"hero","seconds","roll":"<roll>","sure"}. The better die stands, once for each roll. "sure":true means
//   it can't fail, because the second roll never counts as less than 11. The answer to it has the same shape as the first.
// A Check Required roll gives one rank of the power for each point it comes to over its number, and says so in its line. switch
// offers another try when that wasn't all of them: the power is on already, and a better roll gives it more. For that offer,
// and for a power that didn't go off, "rank_least" is how many ranks a second roll leaves them with at worst.
// An Unreliable or Check Required power may not go off at all. Then heal, switch and mind say in "stopped" which roll it was:
//   {"flaw":"unreliable"|"check","roll":{"d20","bonus","total","dc","rerolled"}}. It's null when the power went off. If a reroll
//   gets it to go off, that answer is what the power did, and it can offer a reroll of its own for the next roll.
// fall, breath, ashore and wake say how that leaves them: "out", "in_water" and "wakes_s" (the seconds until they come round by
// themselves: a minute on land, null in the water). Somebody can be out cold already, so an answer that got lost can be asked
// for again. "on":[...] on a fall or a breath are the ids of the powers they have switched on, as for a fight.
//   fall adds "result" ("none", "bruised", "dazed", "staggered" or "out"), "m", "rank" (0: it did nothing) and "rolls":
//   {"acrobatics","toughness"}, each like a roll above, or null. breath adds "roll" and "held", which counts this one if they made it.
//   Both may offer a "reroll", even to somebody they knocked out: it stands already, and a better roll takes it back.
// A hero in a fight can't do any of this here; a fight has its own actions, and its own falls (/api/mod/battle/<id>/fell).
export async function onRequestPost({ request, env, waitUntil }) {
  const bad = modKey(request, env); if (bad) return bad;
  const b = await readJson(request);
  if (!b || typeof b !== 'object') return fail(400, 'Send JSON.');
  const r = await useOutside(env, b);
  // The game has its answer already when this goes on the list staff can look up. What goes wrong here is caught up on later.
  if (r.status === 200 && ['heal', 'treat', 'mind', 'reroll', 'fall', 'breath', 'ashore'].includes(b.do)) waitUntil(fromRolls(env).catch(e => console.error('Nothing written down about a roll', e)));
  return r;
}
