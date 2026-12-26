import { json, fail } from '../../lib/server.js';
import { fromDiscord, onDiscord } from '../../lib/discord.js';

// Discord calls this when somebody presses one of Smudge's buttons, and shows them what comes back. Every call is signed.
export async function onRequestPost({ request, env }) {
  const text = await request.text();
  if (text.length > 100000 || !await fromDiscord(env, request, text)) return fail(401, 'That isn’t signed by Discord.');
  let i; try { i = JSON.parse(text); } catch { return fail(400, 'Send JSON.'); }
  return json(await onDiscord(env, i));
}
