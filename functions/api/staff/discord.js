import { json, fail, requireUser, body } from '../../../lib/server.js';
import { links, unlink, mustLink, setMustLink } from '../../../lib/discord.js';
import { minors, letAnswer, doorState, setDoor } from '../../../lib/discord-door.js';
import { staffDid } from '../../../lib/staff-log.js';

const all = async (env, me) => ({ links: await links(env), minors: await minors(env), door: { ...await doorState(env), owner: !!me.owner } });

// Staff: whose Discord is whose, and what they answered.
//   {"links": [{id, state, discord, name, tag, sid, steam, plays, at, noes, call, found, in}], "minors": [{discord, name, tag, at}], "door": {on, since, key, play, owner}}
// state: "yes" is linked, "asked" waits for their answer in the game or on the website, "no" was answered No. noes: how often that Discord got a No.
// call, found, in: what to call them, how they found us, and when they passed Smudge's questions. minors: said they're under 18.
// door: whether people who don't connect are taken out after three days. key: the site has Smudge's key. play: nobody plays without a linked Discord. owner: you may switch both.
export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can see this.');
  return json(await all(env, u.me));
}
// {do:"unlink", id} takes a link apart, or drops a question that waits. They can link again whenever they like.
// {do:"again", discord} lets somebody who said they're under 18 answer again. {do:"door", on} is the owner's: the 3-day rule on or off, {do:"play", on} too.
export async function onRequestPost({ request, env }) {
  const u = await requireUser(request, env, { write: true }); if (u.error) return u.error;
  if (!u.me.staff) return fail(403, 'Only staff can do this.');
  const b = await body(request).catch(() => null);
  if (b && b.do === 'again') {
    const tag = await letAnswer(env, String(b.discord || '')); if (!tag) return fail(404, 'That isn’t there any more.');
    await staffDid(env, u.s.sid, 'let the Discord ' + tag + ' answer again, after an age under 18');
    return json({ ok: true, ...await all(env, u.me) });
  }
  if (b && b.do === 'door') {
    if (!u.me.owner) return fail(403, 'Only the owner can do this.');
    if (typeof b.on !== 'boolean') return fail(400, 'on must be true or false.');
    const now = await doorState(env); if (b.on && !now.key) return fail(409, 'Smudge’s key isn’t on the website yet.');
    if (now.on !== b.on) { await setDoor(env, b.on); await staffDid(env, u.s.sid, b.on ? 'turned the 3-day rule on Discord on' : 'turned the 3-day rule on Discord off'); }
    return json({ ok: true, ...await all(env, u.me) });
  }
  if (b && b.do === 'play') {
    if (!u.me.owner) return fail(403, 'Only the owner can do this.');
    if (typeof b.on !== 'boolean') return fail(400, 'on must be true or false.');
    if (await mustLink(env) !== b.on) { await setMustLink(env, b.on); await staffDid(env, u.s.sid, b.on ? 'made linking Discord a must for playing' : 'let people play without linking their Discord'); }
    return json({ ok: true, ...await all(env, u.me) });
  }
  if (!b || b.do !== 'unlink' || !Number.isSafeInteger(b.id)) return fail(400, 'do must be unlink, again, door or play.');
  const r = await unlink(env, u.s.sid, b.id);
  if (!r) return fail(404, 'That isn’t there any more.');
  await staffDid(env, u.s.sid, (r.state === 'yes' ? 'unlinked the Discord ' : 'dropped the question about the Discord ') + r.tag, { about: r.steamid, item: 'discord:' + r.id });
  return json({ ok: true, ...await all(env, u.me) });
}
