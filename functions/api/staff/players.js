import { json, fail, requireUser } from '../../../lib/server.js';
import { findPlayers } from '../../../lib/players.js';

// Staff: look a player up. ?q= is part of a character's name (one they had before counts too), of their real name, @name or
// phone number, of a Steam or Discord name, or a whole SteamID or link to a Steam profile. Without q: whoever was here last.
//   {"players": [{sid, steam, name, real_name, character, status, handle, number, staff, owner, off, hush, seen, before, discord, discord_name}], "more": false}
// sid is what the other calls want. character: the id of the sheet they have now, name and status with it (all empty without one).
// off: staff took them off the server. hush: staff stopped them posting and texting. before: characters they had earlier.
// discord and discord_name: their Discord username and what they're called there, once they said in the game that it's theirs.
// 25 come at most, the best fit first. more: there are others, so type more of the name.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can see this.');
  return json(await findPlayers(env, new URL(request.url).searchParams.get('q')));
}
