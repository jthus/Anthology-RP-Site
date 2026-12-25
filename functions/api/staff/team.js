import { json, fail, requireUser, body } from '../../../lib/server.js';
import { team, setStaff } from '../../../lib/players.js';

// The owner: who is staff, and adding somebody or taking them off. Staff can use the whole staff desk, on the site and in the game.
//   {"staff": [{sid, name, steam, owner, since, set, seen}]}, the owner first
// since: when they were added. set: they're staff by the site's own settings (the owner always is), so there's no button for them.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  if (!u.me.owner) return fail(403, 'Only the owner can see this.');
  return json({ staff: await team(env) });
}
// {do:"add", sid} or {do:"remove", sid}. Answers with the new list. It counts from their next click: no signing in again.
export async function onRequestPost({ request, env }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.owner) return fail(403, 'Only the owner can do this.');
  const b = await body(request).catch(() => null);
  if (!b || !['add', 'remove'].includes(b.do)) return fail(400, 'do must be add or remove.');
  const r = await setStaff(env, u.s.sid, String(b.sid || ''), b.do === 'add');
  return r.error ? fail(r.status, r.error) : json(r);
}
