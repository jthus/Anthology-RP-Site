import { requireUser } from '../../../../lib/server.js';
import { B, json, fail, readJson, runBattle } from '../../../../lib/battle-db.js';

// What a player does in their fight. The site rolls every die.
//   attack     {"attack":"a1","target":"gunman_1","trade":{"type":"accurate","points":2},"effort":false}
//              several targets: {"attack":"a1","targets":["gunman_1","gunman_2"]} if the attack has spray (Multiattack:
//              one roll each, −1 per target to every roll) or split_max (Split: one roll, the rank shared out;
//              "split":[3,2] says how, or it's shared evenly). An attack with both takes "mode":"split" or "spray".
//              "routine":true takes one attack without a roll, the die counting as 10: against a minion, or against
//              somebody who can't defend themselves (near[].helpless). It can't be a critical hit then.
//              An attack with "full_turn":true (the Increased Action flaw) takes the move as well as the standard
//              action, so it is refused once the hero has moved or when they have only one action. Same for heals.
//              Takedown plays by itself: a hit that drops a minion goes on to the next one, and each extra attack
//              is in the result as "takedown" (one inside the other), with "takedown" and "attack" lines in the log.
//              When there is something to decide, the free attack is held open instead: turn.takedown names the
//              attack, and the same action with that attack and another minion takes it, though turn.standard is
//              false. At rank 2 the hero may walk up to them first. end-turn gives it up.
//              Going for a bystander takes "deliberate":true. Without it the answer is 409 with "needs":"deliberate" and
//              "targets":[ids], and nothing has happened: ask whether they're sure, then send the same attack with it.
//              The attack or miss line says "deliberate":true too. A hurt bystander's down line always says who did it
//              ("by") and with what ("attack"), and "deliberate":true when it was on purpose. A stray shot isn't.
//              In a fight between players it's the same for somebody the hero isn't against (near[].opponent false), most
//              likely a friend who came in to help: 409 "You're not fighting <name>. Attack them anyway?". With
//              "deliberate":true it goes ahead, and from then on the two of them are against each other.
//              Somebody behind a wall can't be attacked: 409 with "blocked":[ids], and nothing is used up. The same goes for area
//              with "center", heal, treat, wake and pull-free. near[].blocked and radar[].blocked say so beforehand, and toHit
//              then only has the attacks that get around walls ("indirect":true).
//   area       {"attack":"a2","center":"thug_1"} or {"at":[east_m,north_m]}; add "confirm":true to fire (without it you get a preview)
//              A blast that catches bystanders and no enemy still standing is meant for them: the preview has
//              "needs":"deliberate", and firing it takes "deliberate":true like an attack on one. With an enemy in it
//              whoever else it catches is an accident. In a fight between players that goes by who the hero is against:
//              a blast that catches only others asks the same question, and one that catches both makes no new enemies.
//              Whoever has a wall between them and the middle isn't caught. With "center", or a blast around the hero, the site
//              works that out from the list of walls. For a spot ("at") send "behind":[ids] with it, both times: whoever has a
//              wall between them and that spot. The preview lists them in "walled".
//              A blast is a ball, so height counts. For a spot higher or lower than the hero stands, send
//              {"at":[east_m,north_m,up_m]} (up_m below zero is down); with two numbers it's centred at the hero's height.
//   activate   {"power":"a3"} or {"power":"d0"}  switch on a power with Activation (a move action or the standard action,
//              as its "activate" field says), or bring back a Concentration power that dropped (standard action)
//              {"power":"m0"}  switch on a movement power from you.moves: Flight, or any with a flaw that has to be
//              paid (free unless its "activate" field says "move" or "standard"). A leap or teleport like that is on
//              for this turn only. One try per power per turn.
//              {"power":"d1"}  switch on a power that hides you (it has "hides" in you.powers), just as freely
//              An Unreliable or Check Required power that lasts is rolled for here: the result's "on" says if it worked, and
//              "rank" at how many ranks.
//   deactivate {"power":"m0"}  switch a lasting movement power off, or one that hides you (free). Stop flying in the air and
//              you fall.
//   stand      {}  get up from prone with your move action; {"quick":true} tries Acrobatics against 20 to do it for free
//              With you.instant_up it is always free and needs no roll.
//   toughness  {}  roll your Toughness against the hit you just took (or the defense the prompt names)
//   reroll     {}  spend a Hero Point: roll again, keep the better, 1–10 counts as 11–20. The Luck advantage pays for
//              it instead when there is some (once a round): the prompt's "use" says which it will be, "luck" or
//              "hero", and {"use":"hero"} or {"use":"luck"} picks. So canReroll can be true with heroPoints 0.
//   accept     {}  take the result
//   clear      {}  get up to 2 bystanders within 5 m clear of the fight
//   pull-free  {"target":"<enemy or hostage>"}  pull a hostage loose: the standard action, in reach (2.5 m) of the enemy or the
//              hostage, Athletics against near[].hostage.pull_dc
//   talk-down  {"target":"<enemy>"}  talk the enemy into letting go, from anywhere: the standard action, once a fight, their
//              better of Intimidation and Persuasion (you.rescue; "skill" picks one) against near[].hostage.talk_dc.
//              talk_dc is null for a machine: it can't be tried. Both answer {"freed":"<hostage>" or null, "roll"}, and with
//              "rerolls" a roll that fails waits as a "check" prompt of kind "pull" or "talk".
//   recover    {}  once a fight, catch your breath: your worst injury goes ({"what":"fatigue"} takes a level of
//              fatigue off instead), and Dodge and Parry are 2 better until your next turn
//              {"what":"resist","effect":"<id from you.conditions>"}  use it for another roll against that instead. With
//              "effort":true it is Extra Effort: no action, and catching your breath is kept for later
//   heal       {"power":"h0","target":"<id>"}  a Healing power from you.heals on a hero or a hurt bystander
//              (no target: yourself). The standard action and a check against 10; each degree lifts one injury,
//              worst first, and the first makes the dying stable. A check that fails leaves that power waiting
//              (wait_rounds) unless "effort":true pays Extra Effort. Touch range unless the power says otherwise.
//   treat      {"target":"<id>","do":"stabilize"|"revive"}  first aid, if you.treatment is set: the standard action
//              and a check against 15, in touch range, on another hero. stabilize stops someone dying; revive
//              brings round someone knocked out (they wake Staggered), clears Dazed or Stunned, or brings somebody out of
//              the third step of an attack that doesn't injure (near[].aid.treat_dc). Without "do": what they need.
//   wake       {"target":"<id>"}  shake a hero or a bystander who is asleep or entranced out of it: the standard action, in
//              reach (2.5 m), no roll. near[].aid.wake (bystanders: radar[].aid.wake) says who it works on
//   hero-recover {"what":"stunned"|"dazed"|"fatigue"}  spend a Hero Point to shake that off at once (one level of
//              fatigue). No action, and it works off your turn too. you.shake_off lists what there is.
//   on-hand {"item":"s0"}  spend a Hero Point to have a piece of gear you left stowed on hand for the rest of
//              the fight (the view's you.stowed lists them). No action. Its attacks join you.attacks.
// A Scorpion Stinger hit also poisons: Fortitude, rolled by the site, with "poison" and "poison_fades" lines. When the
// hero's own roll fails and they can pay for a reroll, it waits as a "check" prompt of kind "poison". you.weakened
// lists the abilities it has lowered.
// Attacks that leave a condition instead of an injury (Affliction, Dazzle, Snare, Sleep, Mind Control and the like, and pepper
// spray, stun gun, Taser and Bolas) are used with "attack" and "area" like the others. In you.attacks they have effect:
//   {resist, later, sense, builds, dc, steps[{name,conditions}]}. Whoever is hit rolls resist against dc, and how badly that
//   fails is the step they're on. later: what they shake it off with at the end of each of their turns, or null when they
//   have to break loose. sense: "sight", "hear" or "smell" when it takes that away. builds: "cumulative", another hit adds to
//   the step, "progressive", every failed roll to shake it off does, or null.
// The answer has effect {ok, degrees, conditions, name} where another attack has the injury; ok true: it did nothing. Or
//   {"pending":true,"prompt"}: the other player may still roll again, a prompt of type "check" and kind "resist" with defense, from,
//   attack, stakes {step,name,conditions,sense} (what this roll leaves them with) and again (true: a roll to shake one off).
// you.conditions: what the hero is under, {id, attack, name, by, by_name, step, steps, says, conditions, sense, worsens,
//   rounds_left, roll}. says has the words ("Stunned", "Nearly blind"). roll {name,bonus,dc} comes at the end of each of their
//   turns; a third step has none and wears off by itself in rounds_left. you.helpless: hitting them takes no roll ("routine").
// turn.lost: they lose this turn (Stunned, or following orders in a duel), and it passes by itself, within the same call. So it
//   only shows here while somebody else's roll holds the turn up; the "lost_turn" event always says it. With a Hero Point in hand
//   a prompt of type "stunned" comes first: reroll spends it and the turn is theirs, accept lets the turn go. turn.stuck: the
//   name of what holds them where they are (walk_m 0; leaps and teleports are refused too).
// near[] and radar[]: conditions, the keys of what's on somebody ("stunned", "immobile"; a sense and how far gone it is: "sight 3");
//   helpless; turned, the hero an enemy is doing the bidding of. near[].out {why, rounds_left}: down without being hurt, why
//   "asleep", "incapacitated", "paralyzed", "unaware" or "controlled". Attacks can't aim at them. aid {wake, treat_dc, heal_dc}:
//   what would help them, on other heroes in near and on bystanders in radar. bystanders.out: those not hurt, only out like that.
// A fight between players. Everybody it starts with is against everybody else. Somebody who joins later (POST
// /api/mod/battle/:id/join) is only against the one they attacked, and an attack on somebody new adds those two. near[].opponent
//   says whether this hero and that one are against each other; it's missing in other fights. The fight is over when no two people
//   still standing are against each other: end.winners has everybody left standing, and end.winner is only there for one.
// order[] is everybody's place in the turn order with their initiative total in "init". Whoever comes in later, hero or enemy, is
//   in it from the very next answer on, with a "joined" line in the log: {actor, initiative, acts, against}.
// Luck (you.luck: left, max, ready, back_at) comes back a day after the first of it was used.
// Hero Points on your own rolls: send "rerolls":true with every action if the game can show the offer, and with
// /api/mod/battle/start and /enter, so that rolls before a player's first action can wait as well. Then
// an attack that misses, a Healing, Treatment or quick-stand check that fails, a dying hero's Fortitude roll that
// isn't stable, and the roll a power needs before it works come back as {"pending":true,"prompt":"p7","rolls":[...]}
// ("roll" for a check) and show up as the hero's prompt (type "attack", "dying" or "check"): answer with reroll or
// accept within 20 seconds. Without that field nothing waits. reroll on an attack with several rolls takes "index"
// (which roll; default the first miss). A check prompt with "sure":true can't fail once it's rerolled.
// Powers that need a roll before they work: Unreliable takes an 11 or more, Check Required a check. The check decides how much
// of the power works: one rank for each point it comes to over its number, so matching the number does nothing, and a
// natural 1 always fails. The "check" line in the log has the ranks in "rank". The Strength in a Strength-based attack isn't
// part of that. A Split attack shares out what there is, and leaves out the last targets when there isn't enough.
// When that roll falls short the prompt has kind "power", the power's name in "attack", its key in "power", and "flaw":
// "unreliable" or "check". rank is how many ranks the power has, rank_now what this roll gives (0: it doesn't work) and
// rank_least what a reroll would leave them with at worst. "sure":true means that is more than now. They are asked when the
// power doesn't work but could, or when it works in part and a reroll should make it a rank better or more. "accept" uses
// what the roll gave. What the power was for waits too, and is in "result" of the answer, just as the action
// would have given it. That can be {"pending":true} again: the power's other flaw, or the attack roll that comes next.
// If it doesn't work the action is spent: {"fizzled":true,"flaw"}, or "on":false for a power being switched on.
// An Unreliable power that stays on is rolled for when it's switched on, and again just before each of the hero's turns. A
// question about that comes while turn.id is theirs but turn.you is still false. Their "turn" line follows once it's settled,
// with flying and fly_m as they are by then, and a "falls" line after it if they were in the air and can't stay there.
// Hiding. While a power hides the hero (Invisibility, Chameleon, Shimmer, Concealment...) you.hiding is set, and null otherwise:
//   look       how to draw them, for themself, their friends and the other player in a duel: "outline" or "hazy"
//   from       what they're hidden from, in words: ["every kind of sight","ordinary hearing"]
//   known      the enemies know where they are. why: "seen" (it was switched on in front of them), "ears", "smell", "heat",
//              "all" (nothing hides from that one) or "attack". by: the name of the enemy who found them. Known without a why:
//              nobody has to find them, because nothing keeps them out of sight right now (hazy, only muffled, blending in too
//              fast) or because it's a duel. Before the fight begins, and until they join one, somebody hidden is not known
//   until_turn an attack gave them away, or talking somebody down, or pulling a hostage free: the enemies know until the
//              hero's next turn begins, wherever they go
//   stealth    what an enemy's Perception has to come to before it hears them. null: known already, or nobody can hear them
//   quiet_m, quiet_fly_m   on their own turn: how far they can go without hurrying, from where the turn began (all of their
//              move with Hide in Plain Sight). hurried: they've gone further, which makes Stealth 5 worse, and Chameleon stops
//              working for as long as they're that far
//   lose_in_m  on their own turn, while they're known about: how much further before the enemies lose them (0: far enough)
//   away_in    nobody knows where any hero is: how many more rounds like that until they've got away and the fight is over.
//              This round counts too, unless somebody was known about in it
// In near and radar "hidden" is how this player sees another hero, "outline" or "hazy" (missing: plainly), and in near "found"
// says whether the enemies know where that hero is. "off_guard" on an enemy: "yes", an attack now catches it unaware (toHit
// counts that already), or "maybe", it gets one chance to hear them coming (toHit is for when it does).
//   aid        {"target":"<friend>","against":"<enemy>","what":"attack" or "defense"} help a friend against somebody you could attack
//              from here: your attack roll against 10 gives them +2 (+5 with three degrees) to hit that enemy, or on their defense
//              against them, until the end of their next turn. Teamwork (you.helper) makes the roll 5 better. The standard action.
//              Result {helped, bonus, what, roll}. near[].helped and you.helped {against, what, bonus}; toHit counts it already
//   lead       {"target":"<friend>","what":"stunned", "dazed" or "fatigue"} Leadership (you.lead): a Hero Point and the standard action
//              take that off them. near[].lead lists what it could take off each friend now. Result {helped, what, heroPoints}
//   Assessment (you.assess) needs no call. At the start of the hero's turn they size up whoever is new to them, and near[].sized says
//   what they got: {hits, defends} "better", "worse" or "same" next to the hero, hit and defense the numbers or null; false: they
//   couldn't tell. There's a line about it in their own log, type "assess".
//   double-move {} give up your standard action for a second move (twice your speed this turn)
//   end-turn   {}
// Send "round":N (the fight's round when the player chose) with any of these: if that turn already ended, the
// call is refused instead of landing on the next one. A result with "turn_over":true ended the turn by itself.
// Moving itself isn't a call: the game reports positions, and walking back to where a move began takes it back.
// you.moves lists how the hero can move and how far each way goes this turn; turn.walk_m is the walk (Speed
// counted in) and turn.fly_m the flight, when they are flying. turn.move_locked is true once a fall that hurt has
// settled this turn's move: going back to where the turn began no longer takes it back.
// Climbing comes off the walk. you.climb is the ranks of Wall-crawling they can use this moment (0 to 2), turn.climb_m how far
// up a wall their whole walk takes them (null without it) and you.on_wall whether the game last said they're on one. The row of
// a Movement power in you.moves has mode "special" and ways[]: each way to get around it gives, {key, name, rank, rank_now,
// in_fight}. With in_fight false the fight can't use that one.
// The fight's view (you.attacks, you.powers) says which attacks are ready, and what each extra and flaw does.
const ACTIONS = ['attack', 'area', 'activate', 'deactivate', 'stand', 'toughness', 'reroll', 'accept', 'clear', 'pull-free', 'talk-down', 'recover', 'heal', 'treat', 'wake', 'aid', 'lead', 'hero-recover', 'on-hand', 'double-move', 'end-turn'];

export async function onRequestPost({ request, env, params }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!ACTIONS.includes(params.action)) return fail(404, 'Unknown action.');
  const b = await readJson(request);
  if (!b) return fail(400, 'Send JSON.');
  const sid = u.s.sid;
  const r = await runBattle(env, params.id, (st, ctx) => {
    if (!st.actors[sid]) return { error: 'You’re not in this fight.', status: 403 };
    return B.act(st, sid, params.action, b, ctx);
  });
  if (r.error) return r.error;
  return json({ ok: true, result: r.out && r.out.result, fight: B.view(r.st, sid, r.ctx) });
}
