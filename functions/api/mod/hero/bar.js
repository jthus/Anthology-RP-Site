import { modKey, json, fail, STEAMID } from '../../../../lib/battle-db.js';
import { barsOf, MOST } from '../../../../lib/hero-bar.js';

// What these heroes can use when they aren't in a fight, for the bar at the bottom of the game's screen:
// GET /api/mod/hero/bar?steamids=7656...,7656...  ->  {"bars": {"7656...": {...}}}
//   hero, injury, heroPoints, luck, attacks[], moves[], powers[], heals[], treatment   the same shapes as "you" in a fight's view
//   climb       the ranks of Wall-crawling they have right now, without switching anything on. 0: none, they climb with a roll.
//               1: they climb without one, at half their walking speed. 2: at full speed. Also there while they're down
//   air_s       how many seconds they can hold their breath under water, down or not. null: they never need to. Once it's gone,
//               send "breath" to POST /api/mod/hero/use every six seconds
//   everyday[]  every power that isn't an attack, in the order to show them:
//     key        the same key as in moves[], powers[] or heals[] if it is in one of those. It follows the order on the sheet,
//                so it can change when the sheet does. id is the power's own and never changes.
//     group      1a always on, 1b goes off when they're hit, 2a getting around, 2b body, 2c hidden, 2d talking and sensing far
//                away, 2e takes on a form, 3 a place or a thing, 4 Healing, 5 Mind Reading
//     target     none, self, person, place or thing. or_self: a person, or the hero themself.
//     rank, rank_now   how many ranks the power has, and how many of them there are to use: what Fades has worn off is gone,
//                and one that's on may have been switched on with fewer (see POST /api/mod/hero/use)
//     at_10      a power that takes a check: how many ranks they get without rolling. 0: they have to roll. null: no check.
//                Below rank they may want to roll for more ("roll":true)
//     reach_m    how close they have to be, or how far one leap or teleport goes. null: as far as they can see.
//     on         how it starts out (true or false). null: there is no switch, it's used once each time.
//     ready, why, short   whether it can be used now, and what stops it: a sentence, and the same in 25 letters
//     settles    1: tell POST /api/mod/hero/use when it's used, the site has something to roll or take off for it
//     look       the player's own words for what it looks like
//     hidden     how other players see whoever it's on, for as long as it is: "outline" (a faint one) or "hazy". null: as
//                always. The outline is for the players, so nobody can listen in on a scene without them knowing. It has no
//                name above it, and their heroes see nothing. With two of these on, "outline" goes first
//     only_slow  true: it hides them while they stand or walk, and stops while they run (Chameleon)
//     climb      only on a Movement power: the ranks of Wall-crawling it gives while it's on. When settles is 1 the answer to
//                switching it on says how many that gave
//     in_fight   empty when fights use it, otherwise the sentence to show during one
//   skills[]    {key, name, bonus}: only the ones this hero may roll. An advantage can add a row for a way to use one: "Persuasion
//               (looks)", "Calm an animal", "Stealth (luck)". They're rolled like any other
//   languages[] what they speak besides English (the Languages advantage), also there while they're down
//   helper      what Teamwork adds when they help somebody ("help" in POST /api/mod/hero/use), 0 without it
// A hero who can't do anything right now has "why" (a sentence to show) instead, with "down": true and their injury when
// they are out cold, dying or dead. Then "in_water" says that they passed out in the water, and "wakes_s" how many seconds until
// they come round by themselves. null: they won't (in the water, dying or dead), or it's a fight that counts.
export async function onRequestGet({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const ids = [...new Set((new URL(request.url).searchParams.get('steamids') || '').split(',').map(s => s.trim()).filter(Boolean))];
  if (!ids.length) return fail(400, 'Send ?steamids=7656...,7656...');
  if (!ids.every(x => STEAMID.test(x))) return fail(400, 'Every steamid must be a SteamID64.');
  if (ids.length > MOST) return fail(400, 'Ask for ' + MOST + ' characters at most in one call.');
  return json({ bars: await barsOf(env, ids) });
}
