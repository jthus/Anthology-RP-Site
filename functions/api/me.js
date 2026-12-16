import { json, session, player, needSecret } from '../../lib/server.js';

export async function onRequestGet({ request, env }) {
  if (needSecret(env)) return json({ signedIn: false, available: false });
  const s = await session(request, env);
  if (!s) return json({ signedIn: false, available: true });
  const p = await player(env, s.sid);
  return json({ signedIn: true, available: true, ...p });
}
