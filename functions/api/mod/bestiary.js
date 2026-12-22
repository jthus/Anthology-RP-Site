import { modKey, json, bestiary } from '../../../lib/battle-db.js';

// The game server reads the bestiary: the ids it can name as "npc" when it starts a fight itself, the look staff picked for each,
// and how hard one is for this season's heroes: tier is pawn, easy, challenge or boss.
export async function onRequestGet({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const list = await bestiary(env);
  return json({ bestiary: list.map(e => ({ id: e.id, name: e.name, group: e.group, kind: e.kind, level: e.level, tier: e.tier || null, look: e.look || null })) });
}
