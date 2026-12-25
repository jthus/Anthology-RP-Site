import { modKey, readJson, fail } from '../../../../lib/battle-db.js';
import { useOutside } from '../../../../lib/hero-use.js';
import { fromRolls } from '../../../../lib/deeds-db.js';

// Something a hero does when no fight is on, and the site rolls or takes off what it costs (settles 1 in the bar, skills and
// first aid): POST {"steamid":"7656...","do":...}
//   heal     {"power":"<id>","target":"7656..."}   a Healing power on another hero, or on themselves without a target
//            "roll":true rolls the die where a calm 10 would do. "effort":true tries again at once after a miss, with Extra Effort
//   treat    {"target":"7656..."}   first aid on a hero who is dying or out cold
//   skill    {"skill":"<key>"}   one of the bar's skills[]. "easy":true takes their time: the die counts as 10
//   switch   {"power":"<id>","on":true}   a power that costs something each time. The answer's "on" says whether it works, "rank"
//            how many ranks of it, "move_m" how far one move takes them if it's movement, "climb" (a Movement power only) how
//            many ranks of Wall-crawling that gives, and "lasts_s" how long until a Fades power is spent. "roll":true as for heal. Send "on":false when they stop using one (without a power: all of
//            them, for somebody who logs in or out). Until then the bar and the next fight go by the ranks it was switched
//            on with
//   mind     {"power":"<id>","target":"7656..."}   Mind Reading on another hero. "roll":true as for heal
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
// A hero in a fight can't do any of this here; a fight has its own actions.
export async function onRequestPost({ request, env, waitUntil }) {
  const bad = modKey(request, env); if (bad) return bad;
  const b = await readJson(request);
  if (!b || typeof b !== 'object') return fail(400, 'Send JSON.');
  const r = await useOutside(env, b);
  // The game has its answer already when this goes on the list staff can look up. What goes wrong here is caught up on later.
  if (r.status === 200 && ['heal', 'treat', 'mind', 'reroll'].includes(b.do)) waitUntil(fromRolls(env).catch(e => console.error('Nothing written down about a roll', e)));
  return r;
}
