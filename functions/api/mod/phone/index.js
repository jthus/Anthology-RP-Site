import { modKey, readJson, json, fail, STEAMID } from '../../../../lib/battle-db.js';
import { phoneFor, view, tap } from '../../../../lib/phone-db.js';
import { linesOf } from '../../../../lib/phone.js';
import { forTests, setUp } from '../../../../lib/test-setup.js';

// The phone in the game. GET ?steamid=...&screen=feed reads one screen; POST {"steamid", "do", ..., "show": {"screen"}}
// makes one tap and answers with the screen after it. ?fmt=lines answers in plain lines (see lib/phone.js), anything else
// is JSON. murmur=1 (in a POST: inside "show") says the game has the screens for accounts on Murmur (lib/murmur-db.js).
// The game server only, with the mod key: there is no way to a phone from the website.

function answer(fmt, v) {
  const { status = 200, ...rest } = v, code = v.error && !v.screen ? status : 200;
  return fmt === 'lines' ? new Response(linesOf(rest), { status: code, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } }) : json(rest, code);
}
const refuse = (fmt, error, status) => answer(fmt, { error, status });

export async function onRequestGet({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const q = Object.fromEntries(new URL(request.url).searchParams), now = Date.now();
  if (!STEAMID.test(q.steamid || '')) return refuse(q.fmt, 'steamid must be a SteamID64', 400);
  const p = await phoneFor(env, q.steamid, now); if (p.error) return refuse(q.fmt, p.error, p.status);
  return answer(q.fmt, await view(env, p.me, { ...q, screen: q.screen || 'home' }, now));
}

export async function onRequestPost({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const b = await readJson(request), fmt = new URL(request.url).searchParams.get('fmt') || (b && b.fmt), now = Date.now();
  if (!b || typeof b !== 'object' || Array.isArray(b)) return refuse(fmt, 'Send JSON: {"steamid": "...", "do": "like", "id": 12, "show": {"screen": "feed"}}', 400);
  if (!STEAMID.test(String(b.steamid || ''))) return refuse(fmt, 'steamid must be a SteamID64', 400);
  // Test characters on the preview (lib/test-setup.js). With only a draft they have no phone, so then it says that it worked.
  const test = forTests(request, b), no = test && await setUp(env, request, b); if (no) return refuse(fmt, no, 409);
  const p = await phoneFor(env, String(b.steamid), now); if (p.error) return refuse(fmt, (test ? 'Done. ' : '') + p.error, p.status);
  if (test) return answer(fmt, await view(env, p.me, { ...(b.show || {}), screen: 'home' }, now));
  return answer(fmt, await tap(env, p.me, b, now));
}
