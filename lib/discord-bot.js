// The website speaking as Smudge. The key is a secret of the site's (DISCORD_BOT_TOKEN). Without it Smudge's buttons still work,
// and what needs the key (giving the role, telling staff, tickets, taking people out) waits.
export const SERVER = '1583051176264466466', ROLE = '1586501268807884873';                    // who's in has this role
export const OWNER = '1583184864004411565';                                                    // may change Smudge's posts (discord-edit.js); smudge.ps1 knows it too
export const DONOR = '1586540774844010688', COSTS = { channel: '1586525153855279104', message: '1586525158284464282' };   // for donations (donations.js)
export const STAFF_ROOM = '1586501274080379052', START = '1585919788964643037', RULES_ROOM = '1583052046548860928';

const API = 'https://discord.com/api/v10';
export const hasKey = env => !!String(env.DISCORD_BOT_TOKEN || '').trim();
// One call to Discord as Smudge: {ok, status, data}. status 0: no key, or no answer.
export async function bot(env, method, path, body, why) {
  if (!hasKey(env)) return { ok: false, status: 0 };
  try {
    const files = body instanceof FormData;                                                    // with pictures: fetch writes the content-type itself
    const r = await fetch(API + path, { method, signal: AbortSignal.timeout(files ? 20000 : 8000), body: files ? body : body ? JSON.stringify(body) : undefined, headers: {
      authorization: 'Bot ' + env.DISCORD_BOT_TOKEN.trim(), 'user-agent': 'DiscordBot (https://example.com, 1.0)', ...(body && !files ? { 'content-type': 'application/json' } : {}), ...(why ? { 'x-audit-log-reason': encodeURIComponent(why) } : {}) } });
    if (!r.ok) console.error('Discord said ' + r.status + ' to ' + method + ' ' + path.replace(/\d{5,}/g, 'x'));
    return { ok: r.ok, status: r.status, data: r.status === 204 ? null : await r.json().catch(() => null) };
  } catch { console.error('Discord didn’t answer ' + method); return { ok: false, status: 0 }; }
}
export const letIn = (env, who) => bot(env, 'PUT', `/guilds/${SERVER}/members/${who}/roles/${ROLE}`, null, 'Answered the questions').then(r => r.ok);
// A line in the hidden channel. Nobody is pinged, and links don't unfold.
export const tellStaff = (env, text) => bot(env, 'POST', `/channels/${STAFF_ROOM}/messages`, { content: text.slice(0, 1990), flags: 4, allowed_mentions: { parse: [] } }).then(r => r.ok);
// The rest of an answer Discord is already waiting for. The address itself is the permission here, so this needs no key.
export async function finish(app, token, data) {
  try {
    const r = await fetch(`${API}/webhooks/${app}/${token}/messages/@original`, { method: 'PATCH', headers: { 'content-type': 'application/json', 'user-agent': 'DiscordBot (https://example.com, 1.0)' }, body: JSON.stringify(data), signal: AbortSignal.timeout(8000) });
    if (!r.ok) console.error('Discord didn’t take the answer: ' + r.status);
  } catch { console.error('Discord didn’t take the answer.'); }
}
