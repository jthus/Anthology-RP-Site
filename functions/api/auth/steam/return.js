import { makeToken, sessionCookie, upsertPlayer, steamProfile, needSecret } from '../../../../lib/server.js';
import { safeNext } from './login.js';

const CLAIMED = /^https?:\/\/steamcommunity\.com\/openid\/id\/(7656119\d{10})$/;

function back(origin, next, problem) {
  const u = new URL(safeNext(next), origin);
  if (problem) u.searchParams.set('signin', problem);
  return Response.redirect(u.toString(), 302);
}

// Steam sends the player back here. Ask Steam itself whether the answer is genuine.
export async function onRequestGet({ request, env }) {
  const url = new URL(request.url), q = url.searchParams, next = q.get('next');
  if (needSecret(env)) return back(url.origin, next, 'unavailable');
  if (q.get('openid.mode') !== 'id_res') return back(url.origin, next, 'cancelled');

  const returnTo = q.get('openid.return_to') || '';
  let rt; try { rt = new URL(returnTo); } catch { return back(url.origin, next, 'failed'); }
  if (rt.origin !== url.origin || rt.pathname !== '/api/auth/steam/return') return back(url.origin, next, 'failed');

  const m = CLAIMED.exec(q.get('openid.claimed_id') || '');
  if (!m || q.get('openid.identity') !== q.get('openid.claimed_id')) return back(url.origin, next, 'failed');

  const verify = new URLSearchParams();
  for (const [k, v] of q) if (k.startsWith('openid.')) verify.set(k, v);
  verify.set('openid.mode', 'check_authentication');
  let valid = false;
  try {
    const r = await fetch('https://steamcommunity.com/openid/login', {
      method: 'POST', body: verify.toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' }
    });
    valid = /(^|\n)is_valid\s*:\s*true(\n|$)/.test(await r.text());
  } catch { valid = false; }
  if (!valid) return back(url.origin, next, 'failed');

  const sid = m[1];
  const prof = await steamProfile(env, sid);
  await upsertPlayer(env, sid, prof.name, prof.avatar);
  const { token } = await makeToken(env, sid, 'web');
  const res = back(url.origin, next);
  const out = new Response(null, { status: 302, headers: { location: res.headers.get('location') } });
  out.headers.append('set-cookie', sessionCookie(token, 30 * 86400));
  return out;
}
