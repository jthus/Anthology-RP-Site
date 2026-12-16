import { json, fail, makeToken, needSecret, sessionCookie, upsertPlayer } from '../../../lib/server.js';

// Test sign-in for preview copies of the site only. It never works on the real domain,
// and only when the DEV_LOGIN variable is set in the Preview environment.
export async function onRequestPost({ request, env }) {
  const host = new URL(request.url).hostname;
  if (env.DEV_LOGIN !== '1' || !/\.anthology-rp-site\.pages\.dev$/.test(host) || needSecret(env)) return fail(404, 'Not found.');
  let b = {}; try { b = await request.json(); } catch {}
  const n = Math.max(1, Math.min(9, parseInt(b.n, 10) || 1));
  const sid = '765611900000000' + String(n).padStart(2, '0');
  await upsertPlayer(env, sid, 'Test player ' + n, null);
  if (b.staff) await env.DB.prepare('UPDATE players SET staff = 1 WHERE steamid = ?').bind(sid).run();
  const { token } = await makeToken(env, sid, 'dev');
  return json({ steamid: sid }, 200, { 'set-cookie': sessionCookie(token, 3600) });
}
