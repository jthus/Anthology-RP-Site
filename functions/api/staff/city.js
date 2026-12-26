import { json, fail, requireUser, body } from '../../../lib/server.js';
import { cityView, cityDo, beat } from '../../../lib/city-db.js';

// Staff: the city's own people on Murmur. Without ?view= everybody, with their relationships, the calendar, the settings and what it
// costs. ?view=posts what they wrote (&who=, &from=), tricks who tried to give them orders, bonds what players' characters are to one
// of them (&who=), job whether the AI has answered something staff asked for (&id=).
export async function onRequestGet(ctx) {
  const { request, env } = ctx, u = await requireUser(request, env); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can see this.');
  beat(ctx);
  const r = await cityView(env, u.s.sid, Object.fromEntries(new URL(request.url).searchParams), Date.now());
  return r.error && r.status ? fail(r.status, r.error) : json(r);
}
// {do, ...}: save a person ({id, sheet, ties}), rest ({id, on}), set ({key, value}), date ({when, what, going}), undate ({id}), mark ({id, ok, why}),
// memo ({id, text, off}), unbond ({id, char}), load ({file}); and, answered by the AI a little later: try ({id, what}), new ({idea}), next ({id}).
export async function onRequestPost({ request, env }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can do this.');
  const b = await body(request).catch(() => null); if (!b || typeof b !== 'object') return fail(400, 'That wasn’t a button.');
  const r = await cityDo(env, u.s.sid, b, Date.now());
  return r.error ? fail(r.status, r.error) : json(r);
}
