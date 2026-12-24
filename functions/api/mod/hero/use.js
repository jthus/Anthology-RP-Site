import { modKey, readJson, fail } from '../../../../lib/battle-db.js';
import { useOutside } from '../../../../lib/hero-use.js';

// Something a hero does when no fight is on, and the site rolls or takes off what it costs (settles 1 in the bar, skills and
// first aid): POST {"steamid":"7656...","do":...}
//   heal     {"power":"<id>","target":"7656..."}   a Healing power on another hero, or on themselves without a target
//            "roll":true rolls the die where a calm 10 would do. "effort":true tries again at once after a miss, with Extra Effort
//   treat    {"target":"7656..."}   first aid on a hero who is dying or out cold
//   skill    {"skill":"<key>"}   one of the bar's skills[]. "easy":true takes their time: the die counts as 10
//   switch   {"power":"<id>","on":true}   a power that costs something each time. The answer's "on" says whether it works, and
//            "lasts_s" how long until a Fades power is spent. Send "on":false when they stop using one
//   mind     {"power":"<id>","target":"7656..."}   Mind Reading on another hero
//   reroll   {"roll":"<roll>"}   whoever lost a Mind Reading roll spends Luck or a Hero Point on it. "use":"luck" or "hero" picks
// Healing somebody on their feet, and reading a mind, is the other player's to allow. Then the answer is only
//   {"ask":{"steamid","kind","text","note","answers":[...],"seconds","silence"}}
// and nothing has happened yet: show it to them, and send the same request again with "answer" (or "silence" when they don't).
// Otherwise: {"ok":true,"lines":[what happened, ready to show],"you":{...},"target":{...}}, both heroes with the injury and
// Hero Points they have now. Mind Reading adds for_reader and for_target (a line for each), depth, question (the reader asks
// one first), writes (the other player has something to write) and reroll (who still can).
// A hero in a fight can't do any of this here; a fight has its own actions.
export async function onRequestPost({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const b = await readJson(request);
  if (!b || typeof b !== 'object') return fail(400, 'Send JSON.');
  return useOutside(env, b);
}
