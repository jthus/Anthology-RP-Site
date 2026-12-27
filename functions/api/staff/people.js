import { json, fail, requireUser, body } from '../../../lib/server.js';
import { catchUp, people, person, cross } from '../../../lib/deeds-db.js';
import { staffDid } from '../../../lib/staff-log.js';
import { linkCounts } from '../../../lib/discord.js';
import { waiting } from '../../../lib/donations.js';

// Staff: what everybody's character has done (lib/deeds.js says what's on the list). Players don't get to see any of it.
//   (nothing)          everybody, whoever did something last first. "left": older fights and rolls that still have to be read for
//                      this. Every call reads a few, so ask again until it's 0. "discord": {yes, asked, no}, how many of each (discord.js).
//                      "gifts": {n, donors}, only for the owner: payments to sort out, and how many people have given (donations.js).
//   ?id=<character>    how much of each kind (counts), their skill rolls outside fights, and what they did, newest first, with the
//                      fights it was in. &show=<kind> gives one kind, &show=struck what was crossed out, &from=<next> the page after.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can see this.');
  const p = new URL(request.url).searchParams, id = p.get('id');
  if (!id) { const left = await catchUp(env); return json({ people: await people(env), left, discord: await linkCounts(env), ...(u.me.owner ? { gifts: await waiting(env) } : {}) }); }
  const r = await person(env, id, { show: p.get('show'), from: p.get('from') });
  return r ? json(r) : fail(404, 'There’s no character here.');
}
// {do:"strike", id, why} crosses one of those out: it stays on the list and stops counting. {do:"back", id} puts it back. With
// all:true it goes for everything that character did in the same fight. Answers with the ones that changed, and the counts.
export async function onRequestPost({ request, env }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can do this.');
  const b = await body(request).catch(() => null);
  if (!b || !['strike', 'back'].includes(b.do)) return fail(400, 'do must be strike or back.');
  const on = b.do === 'strike', why = String(b.why || '').trim().slice(0, 300);
  if (on && !why) return fail(400, 'Say why first.');
  const r = await cross(env, u.s.sid, { id: b.id, on, why, all: b.all === true });
  if (!r) return fail(404, 'That isn’t on the list any more.');
  const { who, changed, ...rest } = r, text = r.deeds[0].text, what = r.deeds.length > 1 ? changed + (changed === 1 ? ' thing' : ' things') + ' from one fight' : '“' + (text.length > 70 ? text.slice(0, 69).trim() + '…' : text) + '”';
  if (changed) await staffDid(env, u.s.sid, on ? 'crossed out ' + what + ' for ' + who.name : 'put ' + what + ' back for ' + who.name, { why, about: who.steamid, item: 'deeds:' + who.id });
  return json({ ok: true, ...rest });
}
