import { json, fail } from '../../lib/server.js';
import { fromDiscord } from '../../lib/discord.js';
import { onDiscord } from '../../lib/discord-door.js';

// Discord calls this when somebody presses one of Smudge's buttons, and shows them what comes back. Every call is signed.
// It waits three seconds at most, so what takes longer is answered afterwards.
export async function onRequestPost({ request, env, waitUntil }) {
  const text = await request.text();
  if (text.length > 100000 || !await fromDiscord(env, request, text)) return fail(401, 'That isn’t signed by Discord.');
  let i; try { i = JSON.parse(text); } catch { return fail(400, 'Send JSON.'); }
  const r = await onDiscord(env, i, new URL(request.url).origin);
  if (r.later) waitUntil(r.later());
  return json(r.now);
}
