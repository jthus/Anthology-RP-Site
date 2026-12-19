import { modKey, json, bestiary } from '../../../lib/battle-db.js';

// The game server reads the bestiary: the ids it can name as "npc" when it starts a fight itself, and the look staff picked for each.
export async function onRequestGet({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const list = await bestiary(env);
  return json({ bestiary: list.map(e => ({ id: e.id, name: e.name, group: e.group, kind: e.kind, look: e.look || null })) });
}
