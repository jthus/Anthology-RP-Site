import { json, fail, requireUser, body } from '../../../lib/server.js';
import { overview, match, takeOff, addByHand, dropClaim, tellFound, sorted, listing, readPage, setPage, settle, showThanks } from '../../../lib/donations.js';
import { staffDid } from '../../../lib/staff-log.js';

const mine = async (request, env, x) => { const u = await requireUser(request, env, x); return u.error ? u : u.me.owner ? u : { error: fail(403, 'Only the owner can see this.') }; };
const all = (env, request) => overview(env, new URL(request.url).origin);

// The owner's page about donations. Other staff don't get to see it: it says who gave how much.
//   page: the Ko-fi page ('' while donations are closed). addresses: where Ko-fi and PayPal have to send their messages (secret).
//   heard: when each last did. donors, gifts (the ones nobody knows whose first), loose: money given back that the site can't place.
//   claims: people who forgot their code, with what they say they gave. Giving one of them a payment (match, add) closes it.
export async function onRequestGet({ request, env }) {
  const u = await mine(request, env); if (u.error) return u.error;
  return json(await all(env, request));
}
// {do:"page", url} ('' closes it). {do:"match", id, who} ("none": not on Discord, "": nobody after all). {do:"off"|"back", id}.
// {do:"add", who, amount, once}. {do:"sorted", id}. {do:"drop", id} closes a claim. {do:"list", who, on}.
export async function onRequestPost({ request, env, waitUntil }) {
  const u = await mine(request, env, { write: true }); if (u.error) return u.error;
  const b = await body(request).catch(() => null), by = u.s.sid; if (!b || typeof b !== 'object') return fail(400, 'Send JSON.');
  const id = Number.isSafeInteger(b.id) ? b.id : 0, who = typeof b.who === 'string' ? b.who : ''; let r;
  if (b.do === 'page') {
    const url = readPage(b.url); if (b.url && !url) return fail(400, 'That doesn’t look like a Ko-fi page. It should be like https://ko-fi.com/yourname');
    await setPage(env, url); r = { did: url ? 'opened donations' : 'closed donations', who: [] };
  } else if (b.do === 'match') r = await match(env, id, who);
  else if (b.do === 'off' || b.do === 'back') r = await takeOff(env, by, id, b.do === 'off');
  else if (b.do === 'add') r = await addByHand(env, by, who, b.amount, b.once);
  else if (b.do === 'sorted') r = await sorted(env, id);
  else if (b.do === 'drop') r = await dropClaim(env, id);
  else if (b.do === 'list') r = await listing(env, who, b.on === true);
  else return fail(400, 'do must be page, match, off, back, add, sorted, drop or list.');
  if (r.error) return fail(r.status, r.error);
  if (r.did) await staffDid(env, by, r.did);
  waitUntil((async () => { for (const w of new Set(r.who.filter(Boolean))) await settle(env, w); if (r.found) await tellFound(env, r.found); await showThanks(env); })().catch(e => console.error('Discord didn’t hear about a donation', e)));
  return json({ ok: true, ...await all(env, request) });
}
