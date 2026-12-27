import { json, fail } from '../../../../lib/server.js';
import { rightKey, fromKofi, fromPaypal, after } from '../../../../lib/donations.js';

// Ko-fi and PayPal send a message here for every payment, refund and dispute. The address ends in a secret only the owner sees.
// Both send a message again when they don't get a 200, and one that comes twice counts once.
export async function onRequestPost({ request, env, params, waitUntil }) {
  const key = await rightKey(env, String(params.key || '')); if (!key || !['kofi', 'paypal'].includes(params.from)) return fail(404, 'There’s nothing here.');
  const text = await request.text(); if (text.length > 60000) return fail(413, 'Too long.');
  let r;
  if (params.from === 'kofi') {
    let p; try { p = JSON.parse(new URLSearchParams(text).get('data')); } catch { p = null; }
    r = p && typeof p === 'object' ? await fromKofi(env, key, p) : { bad: true };
  } else r = await fromPaypal(env, key, text);
  if (r.again) return fail(503, 'PayPal didn’t confirm it. Send it again.');
  if (r.bad) return fail(400, 'That isn’t a payment.');
  if (r.who || r.tell || r.id) waitUntil(after(env, r.who, r.tell).catch(e => console.error('A donation came in, but Discord didn’t hear of it', e)));
  return json({ ok: true });
}
