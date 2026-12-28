// Shared helpers for the site's API (Cloudflare Pages Functions).
import '../js/ranks.js';
import '../js/human.js';
import '../js/sheet.js';
import RULES from '../data/rules.json';

export { RULES };
export const SHEET = globalThis.ANTH_SHEET;
export const HUMAN = globalThis.ANTH_HUMAN;
export const SEASON = 'mutants';
export const STEAMID = /^7656119\d{10}$/;
const COOKIE = 'anth_session';
const WEB_DAYS = 30, GAME_HOURS = 12;
const enc = new TextEncoder();

/* ---------- responses ---------- */
export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }
  });
}
export const fail = (status, error, extra = {}) => json({ error, ...extra }, status);

/* ---------- base64url + HMAC ---------- */
function b64url(bytes) {
  let s = ''; bytes = new Uint8Array(bytes);
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64url(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
export function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
export function sameText(a, b) { return sameBytes(enc.encode(String(a)), enc.encode(String(b))); }

/* ---------- sessions ---------- */
export function needSecret(env) {
  return !env.SESSION_SECRET || String(env.SESSION_SECRET).length < 16;
}
export async function makeToken(env, sid, src) {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + (src === 'game' ? GAME_HOURS * 3600 : WEB_DAYS * 86400);
  const body = b64url(enc.encode(JSON.stringify({ sid, iat, exp, src })));
  return { token: body + '.' + b64url(await hmac(env.SESSION_SECRET, body)), exp };
}
async function readToken(env, token) {
  if (!token || needSecret(env)) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  try {
    if (!sameBytes(unb64url(sig), await hmac(env.SESSION_SECRET, body))) return null;
    const p = JSON.parse(new TextDecoder().decode(unb64url(body)));
    if (!STEAMID.test(p.sid) || !(p.exp > Date.now() / 1000)) return null;
    return p;
  } catch { return null; }
}
function cookieValue(request, name) {
  const c = request.headers.get('cookie') || '';
  for (const part of c.split(/;\s*/)) { const i = part.indexOf('='); if (part.slice(0, i) === name) return part.slice(i + 1); }
  return null;
}
// Who is calling: a bearer token (the game) wins over the browser cookie.
export async function session(request, env) {
  const auth = request.headers.get('authorization') || '';
  const bearer = /^Bearer\s+(.+)$/i.exec(auth);
  const p = await readToken(env, bearer ? bearer[1].trim() : cookieValue(request, COOKIE));
  if (!p) return null;
  p.via = bearer ? 'bearer' : 'cookie';
  return p;
}
export function sessionCookie(token, maxAge) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
export function clearCookie() { return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`; }

// Browser writes must come from this site (the cookie is also SameSite=Lax).
export function sameOrigin(request, s) {
  if (s && s.via === 'bearer') return true;
  const origin = request.headers.get('origin');
  return !origin || origin === new URL(request.url).origin;
}

/* ---------- players ---------- */
// OWNER_STEAMID is who the site belongs to; without that setting it's the first in STAFF_STEAMIDS. Either way the owner is staff,
// and comes first here. Both are set at Cloudflare, so nobody can become the owner through the site.
export function staffList(env) {
  return [...new Set((String(env.OWNER_STEAMID || '') + ',' + String(env.STAFF_STEAMIDS || '')).split(',').map(s => s.trim()).filter(Boolean))];
}
export const ownerId = env => staffList(env)[0] || '';
export async function player(env, sid) {
  const row = await env.DB.prepare('SELECT steamid, name, avatar, staff FROM players WHERE steamid = ?').bind(sid).first();
  const owner = sid === ownerId(env), staff = staffList(env).includes(sid) || !!(row && row.staff);
  return { steamid: sid, name: row ? row.name : null, avatar: row ? row.avatar : null, staff, ...(owner ? { owner } : {}) };
}
export async function upsertPlayer(env, sid, name, avatar) {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO players (steamid, name, avatar, created_at, last_seen) VALUES (?1, ?2, ?3, ?4, ?4)
     ON CONFLICT(steamid) DO UPDATE SET name = COALESCE(?2, players.name), avatar = COALESCE(?3, players.avatar), last_seen = ?4`
  ).bind(sid, name || null, avatar || null, now).run();
}
// Steam name and picture: the Web API if a key is set, otherwise the public profile.
export async function steamProfile(env, sid) {
  const timeout = AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined;
  try {
    if (env.STEAM_API_KEY) {
      const r = await fetch(`https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/?key=${encodeURIComponent(env.STEAM_API_KEY)}&steamids=${sid}`, { signal: timeout });
      const p = (await r.json()).response.players[0];
      if (p) return { name: p.personaname, avatar: p.avatarmedium };
    }
    const r = await fetch(`https://steamcommunity.com/profiles/${sid}/?xml=1`, { signal: timeout });
    const x = await r.text();
    const name = (/<steamID><!\[CDATA\[(.*?)\]\]><\/steamID>/s.exec(x) || [])[1];
    const avatar = (/<avatarMedium><!\[CDATA\[(.*?)\]\]><\/avatarMedium>/s.exec(x) || [])[1];
    return { name: name || null, avatar: avatar || null };
  } catch { return { name: null, avatar: null }; }
}

// The signed-in player, or a ready-made error response.
export async function requireUser(request, env, { write = false } = {}) {
  if (needSecret(env)) return { error: fail(503, 'Sign-in isn’t switched on yet.') };
  const s = await session(request, env);
  if (!s) return { error: fail(401, 'Sign in with Steam first.') };
  if (write && !sameOrigin(request, s)) return { error: fail(403, 'That request didn’t come from this site.') };
  return { s, me: await player(env, s.sid) };
}
export async function body(request) {
  const t = await request.text();
  if (t.length > MAX_BYTES + 2000) throw Object.assign(new Error('too big'), { tooBig: true });
  try { return t ? JSON.parse(t) : {}; } catch { return null; }
}
export async function loadChar(env, id) {
  return env.DB.prepare('SELECT * FROM characters WHERE id = ?').bind(String(id || '')).first();
}

/* ---------- characters ---------- */
export const MAX_BYTES = 450000;
// One character at a time: a player's character stays active until staff retire it or it dies.
export const ENDED = ['retired', 'dead'];
export const ACTIVE = "status NOT IN ('retired', 'dead')";
export const isEnded = row => ENDED.includes(row.status);
export function endedMessage(row) {
  return row.status === 'dead' ? 'This character has died, so the sheet is locked.' : 'This character has been retired, so the sheet is locked.';
}
// Another active character on the same account, made before the one-at-a-time rule.
export async function otherActive(env, row) {
  return env.DB.prepare(`SELECT id, name FROM characters WHERE steamid = ? AND id <> ? AND ${ACTIVE} LIMIT 1`).bind(row.steamid, row.id).first();
}
// The Gamble's dice are kept for good. What they add up to follows the season's base points (rules.gamble).
export const rollOf = row => row.roll_total ? { a: row.roll_a, b: row.roll_b, total: RULES.gamble + row.roll_a + row.roll_b } : null;
export const TWO_OPEN = 'You have more than one character open. Keep one: delete the drafts you don’t need, or ask staff to retire one that has rolled.';
// A player can throw a character away only before its dice are rolled and before staff approve it.
export const deletable = row => !row.roll_total && row.status !== 'approved' && !isEnded(row);

// Put the server's facts back into a sheet: the roll and the points earned in play can only come from here.
export function withServerFacts(row, data) {
  const d = SHEET.blank();
  const merged = merge(d, data || {});
  const earned = row.earned || 0;
  // Human or mutant is said when a character is made, and only the row knows it. A human has a set number of points to start with.
  if (row.kind === 'human') {
    return Object.assign(merged, { kind: 'human', human: HUMAN.clean(merged.human), pp: { mode: 'safe', roll: null, earned } });
  }
  delete merged.kind; delete merged.human;
  if (row.roll_total) merged.pp = { mode: 'gamble', roll: rollOf(row), earned };
  else merged.pp = { mode: merged.pp && (merged.pp.mode === 'safe' || merged.pp.mode === 'gamble') ? merged.pp.mode : '', roll: null, earned };
  return merged;
}
function merge(base, x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return base;
  for (const k of Object.keys(x)) {
    if (base[k] && typeof base[k] === 'object' && !Array.isArray(base[k]) && x[k] && typeof x[k] === 'object' && !Array.isArray(x[k])) base[k] = merge(base[k], x[k]);
    else base[k] = x[k];
  }
  return base;
}
// `rules` is the season's rules with today's gear list (lib/gear.js); without it, the builder's own list.
export function check(data, rules) {
  const c = SHEET.compute(data, rules || RULES);
  return { spent: c.spent.total, budget: c.budget, ok: !!c.ok, issues: c.issues };
}
export function charName(data) {
  const id = (data && data.id) || {};
  return String(id.hero || id.name || '').trim().slice(0, 80) || 'Unnamed';
}
export function shape(row, opts = {}) {
  const rules = SHEET.rulesOf(row, RULES), out = {
    id: row.id, name: row.name, status: row.status, season: row.season, kind: row.kind === 'human' ? 'human' : 'mutant',
    spent: row.spent, budget: row.budget == null ? null : (rollOf(row) || { total: rules.safe }).total + (row.earned || 0), ok: !!row.ok, hero_points: row.hero_points ?? 1,
    earned: row.earned || 0, level: SHEET.levelAt(row.earned || 0, rules), change_asked_at: row.growth_asked_at || null,
    change_kind: !row.growth_asked_at ? null : /"t":"new"/.test(row.growth_change || '') ? 'power' : 'extra',
    rolled: !!row.roll_total, roll: rollOf(row),
    staff_note: row.staff_note || '',
    retire_reason: row.retire_reason || '', retire_requested_at: row.retire_requested_at || null,
    ended_at: row.ended_at || null, end_note: row.end_note || '',
    reviewed_at: row.reviewed_at, created_at: row.created_at, updated_at: row.updated_at, submitted_at: row.submitted_at
  };
  if (row.owner_name !== undefined) out.owner = { steamid: row.steamid, name: row.owner_name, ...(row.owner_discord ? { discord: row.owner_discord } : {}) };
  // Who approved it (or sent it back), and whether that was the owner themselves.
  if (row.reviewed_by) {
    out.reviewer = { steamid: row.reviewed_by, name: row.reviewer_name || null };
    out.own_review = row.reviewed_by === row.steamid;
  }
  if (row.ended_by) out.ender = { steamid: row.ended_by, name: row.ender_name || null };
  if (opts.data) {
    out.data = withServerFacts(row, JSON.parse(row.data || '{}'));
    // The game's creator can leave a complication still waiting for its kind. It holds nothing, so only the game shows it.
    const st = out.data.story;
    if (st && Array.isArray(st.complications)) st.complications = st.complications.filter(k => k && k.n);
    out.issues = JSON.parse(row.issues || '[]');
    out.steamid = row.steamid;
  }
  return out;
}
export function newId() {
  const b = new Uint8Array(9); crypto.getRandomValues(b);
  return b64url(b);
}
// A fair die roll from 1 to n.
export function die(n) {
  const lim = Math.floor(4294967296 / n) * n, b = new Uint32Array(1);
  do crypto.getRandomValues(b); while (b[0] >= lim);
  return (b[0] % n) + 1;
}
