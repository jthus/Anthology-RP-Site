import { json, fail, requireUser, body } from '../../../lib/server.js';
import { links, unlink } from '../../../lib/discord.js';
import { staffDid } from '../../../lib/staff-log.js';

// Staff: whose Discord is whose.
//   {"links": [{id, state, discord, name, tag, sid, steam, plays, at, noes}]}
// state: "yes" is linked, "asked" waits for them to join the game, "no" was answered No there. noes: how often that Discord got a No.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can see this.');
  return json({ links: await links(env) });
}
// {do:"unlink", id} takes a link apart, or drops a question that waits. They can link again whenever they like.
export async function onRequestPost({ request, env }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can do this.');
  const b = await body(request).catch(() => null);
  if (!b || b.do !== 'unlink' || !Number.isSafeInteger(b.id)) return fail(400, 'do must be unlink, with an id.');
  const r = await unlink(env, u.s.sid, b.id);
  if (!r) return fail(404, 'That isn’t there any more.');
  await staffDid(env, u.s.sid, (r.state === 'yes' ? 'unlinked the Discord ' : 'dropped the question about the Discord ') + r.tag, { about: r.steamid, item: 'discord:' + r.id });
  return json({ ok: true, links: await links(env) });
}
