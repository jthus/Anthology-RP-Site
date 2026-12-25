import { json, fail, requireUser } from '../../../lib/server.js';
import { staffLines } from '../../../lib/staff-log.js';

// The owner: who did what, newest first. Everything staff change on the site or through its calls is on it, and what the game adds.
//   {"lines": [{id, at, by, name, steam, did, text, why, about, game}], "next": "…"}
// text is the whole sentence ("Lady Lantern approved Ozone’s sheet"), name and did are its two halves. name: the character they had
// then, or else their Steam name. by and about are SteamIDs. at: in milliseconds. game: the game added it.
// ?from=<next> gives the page after, until next is empty. ?n= how many at once: 40, or up to 100.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  if (!u.me.owner) return fail(403, 'Only the owner can see this.');
  const p = new URL(request.url).searchParams;
  return json(await staffLines(env, { from: p.get('from'), n: p.get('n') }));
}
