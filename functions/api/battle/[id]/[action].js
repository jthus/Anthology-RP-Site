import { requireUser } from '../../../../lib/server.js';
import { B, json, fail, readJson, runBattle } from '../../../../lib/battle-db.js';

// What a player does in their fight. The site rolls every die.
//   attack     {"attack":"a1","target":"gunman_1","trade":{"type":"accurate","points":2},"effort":false}
//              several targets: {"attack":"a1","targets":["gunman_1","gunman_2"]} if the attack has spray (Multiattack:
//              one roll each, −1 per target to every roll) or split_max (Split: one roll, the rank shared out;
//              "split":[3,2] says how, or it's shared evenly). An attack with both takes "mode":"split" or "spray".
//   area       {"attack":"a2","center":"thug_1"} or {"at":[east_m,north_m]}; add "confirm":true to fire (without it you get a preview)
//              A blast is a ball, so height counts. For a spot higher or lower than the hero stands, send
//              {"at":[east_m,north_m,up_m]} (up_m below zero is down); with two numbers it's centred at the hero's height.
//   activate   {"power":"a3"} or {"power":"d0"}  switch on a power with Activation (a move action or the standard action,
//              as its "activate" field says), or bring back a Concentration power that dropped (standard action)
//              {"power":"m0"}  switch on a movement power from you.moves: Flight, or any with a flaw that has to be
//              paid (free unless its "activate" field says "move" or "standard"). A leap or teleport like that is on
//              for this turn only. One try per power per turn.
//   deactivate {"power":"m0"}  switch a lasting movement power off (free). Stop flying in the air and you fall.
//   stand      {}  get up from prone with your move action; {"quick":true} tries Acrobatics against 20 to do it for free
//   toughness  {}  roll your Toughness against the hit you just took (or the defense the prompt names)
//   reroll     {}  spend a Hero Point: roll again, keep the better, 1–10 counts as 11–20
//   accept     {}  take the result
//   clear      {}  get up to 2 bystanders within 5 m clear of the fight
//   recover    {}  once a fight, shake off your worst injury
//   double-move {} give up your standard action for a second move (twice your speed this turn)
//   end-turn   {}
// Send "round":N (the fight's round when the player chose) with any of these: if that turn already ended, the
// call is refused instead of landing on the next one. A result with "turn_over":true ended the turn by itself.
// Moving itself isn't a call: the game reports positions, and walking back to where a move began takes it back.
// you.moves lists how the hero can move and how far each way goes this turn; turn.walk_m is the walk (Speed
// counted in) and turn.fly_m the flight, when they are flying. turn.move_locked is true once a fall that hurt has
// settled this turn's move: going back to where the turn began no longer takes it back.
// The fight's view (you.attacks, you.powers) says which attacks are ready, and what each extra and flaw does.
const ACTIONS = ['attack', 'area', 'activate', 'deactivate', 'stand', 'toughness', 'reroll', 'accept', 'clear', 'recover', 'double-move', 'end-turn'];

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
