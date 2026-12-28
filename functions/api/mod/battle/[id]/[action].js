import { B, modKey, readJson, json, fail, STEAMID, SAFE_ID, npcLines, npcActor, grabsOf, runBattle, loadBattle, comeIn, stillIn, activeFightOf, sweepStale, mergePos, wallsOf, changeMark, stampAfter, fightLog, forThem } from '../../../../../lib/battle-db.js';

// The game server's calls about one fight:
//   GET  events?since=N   what happened since event N (play it out in the world). "rev" in the answer goes up
//                         whenever anything a player's window shows may have changed: an event, a turn, a roll
//                         asked for or answered, a position, a staff change, the end. Only time passing doesn't
//                         move it (the turn's and a roll's ends_in_s count down by themselves).
//                         "joined" {actor,initiative,acts,against} is anybody who comes in once the fight is on, hero or
//                         enemy. They are in the turn order from then on. acts: "this_round", or "next_round" when their
//                         number has passed. against: who they went for, in a fight between players. Before the first
//                         turn it's "joining" {actor}, and everybody rolls together when the fight begins.
//                         "leaving" {actor} is somebody who walks out, "left" {actor} when the round is over and they're
//                         gone, "staying" {actor} when they came back before that.
//                         "against" {actor,target,why}: a fighter goes for somebody they weren't fighting until now. In a street
//                         scene the men do too: why is "hit" (something of the target's caught them), "friend" (the target went
//                         for one of theirs) or "turned" (they mind what the target did to the cook). A player's own has no why.
//                         "waits" {actor,why:"watching"} is one of the men who stays out of it. A street scene ends with
//                         result "street" and "people", in this event and in "end": {"<steamid>":{"went","how"}}. went: "men",
//                         "bystander", "both" or (only another) "player". how: "won", "down", "left", or "over" when it just
//                         stopped, because the cook got away for one. In a fight
//                         between players "end" has everybody left standing in "winners"; winner is only there for one.
//                         Enemies and bystanders on the move: "move" {actor,to} is a walk to that spot, up to 9 m for one
//                         move and 18 m for two. With "around":true somebody goes for "target", who is behind a wall: to is where
//                         the target stands, m how far they may walk, and stop what ends it, "sight" (a shooter only has to
//                         see them) or "reach" (2 m). Lead them around the walls, then send positions with where they got to and
//                         the new blocked list. Until then the site has them where they were, and that was their turn. "left" {actor,why:"ran"} is an enemy who ran off: take them out of the
//                         world, they're beaten. "cleared" {actor,target,why:"ran"} is a bystander who got away by themselves.
//                         "crowd" {run,freeze,fight} lists the bystanders who just reacted that way, once a round.
//                         "nerve" {actor,ok}: ok false starts them running. "target" {actor,target,why} is who an enemy
//                         turns on. "grab" and "release" {actor,target}: a hostage is taken or let go; the holder stays put.
//                         Every grab gets one release. "why" is there when nobody let go: "down", the hostage is out of
//                         it, or "end", right before the fight's end. Those two come without a text.
//                         "pull_free" and "talk_down" {actor,target,ok} are a hero's try at getting one back.
//                         Heroes nobody can see (you.hiding in /api/battle/:id/:action says what it means for them):
//                         "hidden" {actor} the enemies have lost this hero, or never noticed them come in.
//                         "found" {actor,target,why} actor knows where target is: "ears", "smell", "heat", or "all" for one
//                         that nothing hides from. With the hero themself as actor: "attack", they gave themself away, or
//                         "moved", they went too fast for Chameleon. "search" {actor,why} an enemy listens and hears
//                         nobody; why "blast" when it fires at the place where they were last (an "area" line follows).
//                         Going there to look is an ordinary "move". "left" {actor,why:"hidden"} is a hero who got away
//                         unseen. "attack", "miss" and "dive" (whoever a blast caught) say "off_guard":true when it came
//                         from somebody they hadn't found.
//                         "hurt", "down", "dying" and "dead" say whose hit it was in "by" and with what in "attack". Neither
//                         is there when it was a fall or they wore themselves out. A "dead" after failed rolls names whoever
//                         left them dying.
//                         Attacks that leave a condition instead of an injury (what each one is: /api/battle/:id/:action):
//                         "afflict" {actor,target,attack,ok,degrees,conditions,sense} the roll against it, ok true when it did
//                         nothing. conditions are the keys the step comes to ("stunned", "immobile"...), or the sense it
//                         dulls is in sense and degrees says how far (3: gone). why "friend": a teammate let go at once.
//                         "shake_off" {target,attack,ok} ok true: it's gone, and why says how: "resisted" (their own roll),
//                         "wears_off", "hero" (a Hero Point), "threat", "shaken", "treatment" or "healing", with actor the one
//                         who helped. ok false: the roll failed, and degrees, conditions and sense say where that leaves them.
//                         "down" with why "asleep", "incapacitated", "paralyzed", "unaware" or "controlled": out of the fight
//                         and not hurt, by whom in by. "up" with why: they're back (they get up from the ground).
//                         "lost_turn" {actor,attack,by,conditions} a turn that goes by; "turn" has "lost":true then.
//                         "turned" {actor,by} an enemy does a hero's bidding from here on and goes for its own side, or a
//                         bystander stands and waits for them; "waits" {actor} an enemy like that has nobody left to go for.
//                         "assess" {actor,for,targets} is a hero with Assessment sizing people up. What they made of it is only in
//                         their own log (for), so it has no text here. "aid" {actor,target,foe,what,bonus,ok}: a hero helps another
//                         against foe. "lead" {actor,target,what}: Leadership takes "dazed", "stunned" or "fatigue" off somebody.
//   GET  views?since=N    every player's window in one answer: {"rev","seq","more","views":{"<steamid>":{"fight","log"}}}
//                         Each piece is exactly what GET /api/battle/current?since=N gives that player. Ask again
//                         only when events says rev has moved. Send back "seq" as the next since; "more" means
//                         there are log lines past this page, so ask once more.
//   GET  roster           everyone in the fight, their state and last position. "hidden": how a hero looks to the others who
//                         may still see them, "outline" or "hazy" (null: plainly). Somebody whose own senses show them
//                         plainly has no "hidden" on them in their view. "conditions": the keys of what's on them, for a
//                         look or a sign ("stunned", "immobile", "sight 3" for blind). "out": why somebody down isn't hurt
//                         ("asleep"...), or null. "turned": the hero an enemy is doing the bidding of, or null.
//                         "spared" with why "wall" {actor,ids}: a wall kept these out of a blast.
//   Walls. "blocked":[["<id>","<id>"], ...] is everybody with something solid between them, heroes, enemies and bystanders, each
//                         pair once in any order. positions, spawned, join, /start and /enter all take it. The newest list
//                         replaces the old one, [] means there are none, and without the field nothing changes. A fight that never
//                         got one plays as if there were no walls. Send it before a turn ends: the enemies act right then.
//                         Somebody who comes in with join or enter without the field: nobody can go for them, they can't go for
//                         anybody, and the enemies hold their turn, until the next list ([] counts) or for 5 seconds. A player
//                         who tries gets 409 with "blocked", and near[] shows them blocked. Only in a fight that has had a list.
//                         Nobody can attack, heal, treat, grab or pull free through a wall, and a mental attack doesn't reach
//                         either. Only an attack with "indirect":true does, at 5 worse to hit. Talking somebody down goes through.
//   POST spawned          {"npcs":[{"id","npc","kind","name","pos"}]}  who you spawned and where
//   POST positions        {"pos":{"<id>":[x,y,z]},"climbing":["<id>"]}  where people stand now (Unreal cm, +X north, +Y
//                         east); any or all of them. climbing (optional): the heroes in pos who are on a wall or a ceiling
//                         right now. Without both ranks of Wall-crawling that leaves them easier to hit (vulnerable).
//                         A hero past their walk or off their turn comes back in {"put_back":{"<id>":[x,y,z]}}
//                         An NPC's place is taken as it is, any time. Send it when a "move" or a "left" with why "ran" ended
//                         somewhere else in the game (a wall in the way): the site walks everybody in a straight line and
//                         doesn't know the walls. From then on distances, reach and blasts go by the place you sent.
//                         A hero's reach on their turn is their walk along the ground or, with Flight on or a leap or
//                         teleport, that power's distance in a straight line. Climbing comes off the walk: each metre up
//                         takes 1 m of it with Wall-crawling 2, 2 m with 1 and 4 m without (turn.climb_m in a player's
//                         window is how far up the whole walk goes). Height that stairs would give over the same ground, and
//                         2 m more for a jump, is free, unless they're in climbing. So is coming down.
//   POST fell             {"id":"<actor id>","m":12.5,"pos":[x,y,z]}  someone dropped m metres and landed (pos optional:
//                         where). Any time, on anyone's turn. Send it after a "falls" event (a flyer who can't stay
//                         up, or a climber whose Wall-crawling stops) once you've put them on the ground, and for any other
//                         real fall. The site works out the damage and answers {"ok","fell","m","rank","prone"}; rank 0
//                         means unhurt, as it always is for somebody with Safe fall. Don't send a hero's own jump inside
//                         their Leaping distance: that isn't a fall.
//                         "group": who belongs together in a street scene, "hostage": whether it takes one (see start).
//   POST join             {"steamid","against":"<steamid>","pos":[x,y,z],"on":[],"rerolls":true}  a fight between players that's
//                         going on: somebody from outside attacked one of them. Don't carry the attack out. This rolls their
//                         initiative and puts them in, fighting the one they went for and nobody else yet. The answer is the
//                         one /api/mod/battle/enter gives: {"encounter","joins"}, joins "this_round", "next_round" or
//                         "already". pos, on and rerolls are as in that call. 409 with the reason in "error" when they
//                         can't: words for the player. In a street scene against can be anybody in it, so an NPC's id too. For
//                         the cook or a player it needs "deliberate":true, or it's 409 with "needs":"deliberate".
//   POST leave            {"steamid"}  a player walked out of the zone
//   POST abort            {"reason"}   call the fight off (server restart, crash)
export async function onRequestGet({ request, env, params }) {
  const bad = modKey(request, env); if (bad) return bad;
  if (params.action === 'roster') return roster(env, params.id);
  if (params.action !== 'events' && params.action !== 'views') return fail(404, 'Unknown call.');
  const since = Math.max(0, Number(new URL(request.url).searchParams.get('since')) || 0);
  const r = await runBattle(env, params.id, null);
  if (r.error) return r.error;
  if (params.action === 'views') {
    const { log, last, more } = await fightLog(env, params.id, since, 200);
    const views = {};
    for (const a of Object.values(r.st.actors)) if (a.kind === 'player') views[a.id] = { fight: B.view(r.st, a.id, r.ctx), log: forThem(log, a.id) };
    return json({ id: r.st.id, rev: changeMark(r), seq: more ? last : Math.max(r.st.seq, since), more, views });
  }
  const rows = await env.DB.prepare('SELECT data FROM battle_events WHERE battle_id = ? AND seq > ? ORDER BY seq LIMIT 200').bind(params.id, since).all();
  const events = (rows.results || []).map(x => JSON.parse(x.data)).map(e => e.for ? { ...e, text: undefined } : e);
  const st = r.st;
  return json({
    id: st.id, rev: changeMark(r), seq: events.length ? events[events.length - 1].seq : Math.max(since, 0), last: st.seq,
    status: st.status === 'ended' ? 'ended' : st.status, round: st.round,
    turn: st.turn && st.turn.begun ? { actor: st.turn.id } : null,
    events, end: st.end ? { result: st.end.result, tally: st.end.tally, winner: st.end.winner, winners: st.end.winners, people: st.end.people } : null
  });
}

// Everyone in the fight and where the site last had them, so a server that didn't spawn the NPCs
// (after a restart, or when the player whose game spawned them logs out) can put them back.
async function roster(env, id) {
  const r = await runBattle(env, id, null);
  if (r.error) return r.error;
  const st = r.st, pos = r.ctx.pos;
  return json({
    id: st.id, status: st.status, round: st.round,
    actors: Object.values(st.actors).map(a => ({
      id: a.id, kind: a.kind, npc: a.npc || null, look: a.look || null, name: a.name, minion: !!a.minion, group: a.group,
      down: !!a.down, gone: !!a.gone, cleared: !!a.cleared, pending: !!a.pending, heldBy: a.heldBy || null,
      flying: B.flying(a), prone: !!a.prone, running: !!a.fled, holding: a.holding || null, mood: a.mood || null, hidden: B.lookOf(a),
      conditions: B.condKeys(a), out: B.outOf(a), turned: a.kind === 'enemy' && B.turnedBy(a) || null,
      pos: pos[a.id] ? pos[a.id].slice(0, 3) : null, climbing: !!a.onWall
    }))
  });
}

// Only the places that were sent are written, so two calls at the same moment, or an enemy's own walk, don't undo each other.
// Walls come as a whole list, so the newest one takes the old one's place. Without one, what was known stays.
const savePlaces = (env, row, sent, walls) => env.DB.prepare("UPDATE battles SET pos = json_patch(COALESCE(pos, '{}'), ?1), walls = COALESCE(?2, walls), walls_at = CASE WHEN ?2 IS NULL THEN walls_at ELSE ?3 END, pos_at = MAX(COALESCE(pos_at, 0) + 1, ?3) WHERE id = ?4").bind(JSON.stringify(sent), walls ? JSON.stringify(walls) : null, stampAfter(row), row.id).run();

export async function onRequestPost({ request, env, params }) {
  const bad = modKey(request, env); if (bad) return bad;
  const b = await readJson(request);
  if (!b) return fail(400, 'Send JSON.');
  const id = params.id;

  if (params.action === 'positions') {
    const row = await loadBattle(env, id);
    if (!row) return fail(404, 'No fight here.');
    if (row.status !== 'running') return json({ ok: true, status: 'ended' });
    // A hero reported past their walk, or moving off their turn, keeps the spot the site had.
    // The reply lists those spots under put_back, so the game can move them there.
    const had = JSON.parse(row.pos || '{}'), sent = mergePos({}, b.pos);
    for (const k of Array.isArray(b.climbing) ? b.climbing.slice(0, 60).map(String) : []) if (Object.hasOwn(sent, k)) sent[k][3] = 1;
    const w = B.checkWalk(B.load(row.state), sent, had);
    await savePlaces(env, row, w.keep, wallsOf(b.blocked));
    return json(Object.keys(w.back).length ? { ok: true, put_back: w.back, why: w.why } : { ok: true });
  }

  if (params.action === 'spawned') {
    const npcs = (Array.isArray(b.npcs) ? b.npcs : []).slice(0, 60).filter(n => n && SAFE_ID.test(String(n.id || '')));
    const lines = await npcLines(env, npcs.map(n => String(n.npc || '')));
    const posIn = {};
    for (const n of npcs) if (n.pos) posIn[String(n.id)] = n.pos;
    const row = await loadBattle(env, id);
    if (!row) return fail(404, 'No fight here.');
    await savePlaces(env, row, mergePos({}, posIn), wallsOf(b.blocked));
    const added = [], walls = wallsOf(b.blocked);
    const r = await runBattle(env, id, (st, ctx) => {
      if (st.status === 'ended') return { error: 'That fight is over.', status: 409 };
      for (const n of npcs) {
        const nid = String(n.id);
        if (st.actors[nid]) continue;
        const a = npcActor({ id: nid, npc: String(n.npc || ''), kind: n.kind, name: n.name ? String(n.name).slice(0, 60) : '', group: st.source === 'street' ? n.group : '' }, lines), grabs = grabsOf(n, a, st.source === 'street', request);
        if (grabs !== undefined) a.grabs = grabs;
        B.addNpc(st, a, ctx);
        added.push(nid);
      }
      if (st.status === 'waiting') B.begin(st, ctx);   // everyone is in place: first turn
    });
    if (r.error) return r.error;
    // blocked: how many pairs with a wall between them it read out of this call, or null when it had no list.
    return json({ ok: true, added, status: r.st.status, round: r.st.round, blocked: walls && walls.length });
  }

  if (params.action === 'fell') {
    const who = String(b.id || '');
    if (!SAFE_ID.test(who)) return fail(400, 'id must be someone in the fight');
    const m = Number(b.m);
    if (!isFinite(m) || m < 0 || m > 100000) return fail(400, 'm must be the metres fallen');
    // Where they landed isn't a walk, so it's saved as it is.
    const landed = b.pos ? mergePos({}, { [who]: b.pos })[who] : null;
    let out = null;
    const r = await runBattle(env, id, (st, ctx) => {
      out = B.fall(st, who, m, ctx);
      if (out.error) return out;
      if (landed) ctx.pos[who] = landed;
    });
    if (r.error) return r.error;
    return json(Object.assign({ ok: true }, out));
  }

  if (params.action === 'join') {
    const sid = String(b.steamid || ''), against = String(b.against || '');
    if (!STEAMID.test(sid)) return fail(400, 'steamid must be a SteamID64');
    if (!SAFE_ID.test(against) || against === sid) return fail(400, 'against must be the SteamID64 of the player they attacked, or in a street scene the id of anybody in it');
    // A fight the game server walked away from would otherwise keep them "in a fight".
    await sweepStale(env);
    const mine = await activeFightOf(env, sid);
    if (mine) return mine.id === id ? stillIn(env, mine, sid) : fail(409, 'You’re already in another fight.');
    return comeIn(env, id, sid, b, st => {
      const x = st.actors[against];
      if (st.source !== 'pvp' && st.source !== 'street') return 'They’re in a fight that isn’t between players. You can’t attack them now.';
      if (!x || x.gone) return 'They’re not in that fight any more.';
      if (x.down) return x.name + ' is already down.';
      if (st.source === 'street' && x.kind !== 'enemy' && b.deliberate !== true) return { error: x.name + ' isn’t fighting you. Attack them anyway?', needs: 'deliberate', targets: [x.id] };
    }, against);
  }

  if (params.action === 'leave') {
    const sid = String(b.steamid || '');
    if (!STEAMID.test(sid)) return fail(400, 'steamid must be a SteamID64');
    const r = await runBattle(env, id, (st, ctx) => {
      if (!B.leave(st, sid, ctx)) return { error: 'They’re not in this fight.', status: 404 };
    });
    if (r.error) return r.error;
    return json({ ok: true, leaves: r.st.actors[sid] && r.st.actors[sid].gone ? 'now' : 'end_of_round', status: r.st.status });
  }

  if (params.action === 'abort') {
    const r = await runBattle(env, id, (st, ctx) => {
      if (st.status === 'ended') return { error: 'That fight is already over.', status: 409 };
      B.stop(st, 'aborted', 'game', ctx);
    });
    if (r.error) return r.error;
    return json({ ok: true, status: r.st.status });
  }

  return fail(404, 'Unknown call.');
}
