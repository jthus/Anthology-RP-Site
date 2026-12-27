import { json, fail, requireUser, body } from '../../../lib/server.js';
import { staffView, staffDo } from '../../../lib/phone-staff.js';

// Staff: everything players write on the phone in the game. ?view= feed, thread, texts, chat, reports, removed, person, words,
// or mark, which only says whether anything has changed since.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can see this.');
  const r = await staffView(env, u.s.sid, Object.fromEntries(new URL(request.url).searchParams), Date.now());
  return r.error ? fail(r.status, r.error) : json(r);
}
// {do, ...}: remove, restore, why, leave or reopen one thing ({kind, id}); wipe, undo, hush, off, bio or username (with a name) for one account ({sid});
// title takes the name off a group ({chat}); word adds to the word list or takes off it.
export async function onRequestPost({ request, env }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can do this.');
  const b = await body(request).catch(() => null); if (!b || typeof b !== 'object') return fail(400, 'That wasn’t a button.');
  const r = await staffDo(env, u.s.sid, b, Date.now());
  return r.error ? fail(r.status, r.error) : json(r);
}
