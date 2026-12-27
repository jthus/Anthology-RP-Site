// Discord accounts linked to Steam accounts. There is one way to link them: the game shows whoever isn't linked a code, and they type it to Smudge
// on Discord. The game knows who is playing and Discord knows who is typing, so nothing has to be confirmed. (Until 2026-12-26 people typed
// their Steam ID on Discord and answered a question in the game. Rows from then can still say 'asked' or 'no', and count for nothing.)
//   functions/api/discord.js          the buttons and forms on Discord (what a newcomer is asked first is in discord-door.js)
//   functions/api/mod/discord.js      whether somebody is linked, and their code, for the game (session.js has it too)
//   functions/api/staff/discord.js    who is linked, for staff. Players never see anybody else's.
// One row per link, and none is ever deleted. state: 'yes' is linked, 'over' is unlinked or replaced (over_by: 'self', 'new', or the SteamID
// of the staff member).
import { clean } from './phone.js';

// Public. It checks that a call really comes from Discord.
const KEY = 'a19b1af71ef5c4dc91ba7d30f160351741ad45c472a8177204ad2e1d07bf3fd8', DAY = 864e5;
const sql = (env, text, ...args) => env.DB.prepare(text).bind(...args);

/* ---------- is it Discord? ---------- */
const bytes = hex => /^([0-9a-f]{2})+$/i.test(hex || '') ? Uint8Array.from(hex.match(/../g), x => parseInt(x, 16)) : null;
export async function fromDiscord(env, request, text) {
  const sig = bytes(request.headers.get('x-signature-ed25519')), at = request.headers.get('x-signature-timestamp') || '';
  if (!sig || sig.length !== 64 || !/^\d{1,12}$/.test(at) || Math.abs(Date.now() / 1000 - Number(at)) > 300) return false;
  try {
    const key = await crypto.subtle.importKey('raw', bytes(env.DISCORD_PUBLIC_KEY || KEY), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'Ed25519' }, key, sig, new TextEncoder().encode(at + text));
  } catch (e) { console.error('Discord’s signature couldn’t be checked', e); return false; }
}

/* ---------- on Discord ---------- */
const shown = 64;                                   // only the one who pressed sees it
export const say = (text, buttons = [], type = 4) => ({ type, data: { content: text, flags: shown, allowed_mentions: { parse: [] }, components: buttons.length ? [{ type: 1, components: buttons }] : [] } });
export const button = (label, id, style = 2) => ({ type: 2, style, label, custom_id: id });
export const plain = s => String(s).replace(/([\\*_~`|>\[\]()#@<:-])/g, '\\$1');         // a name can't be bold, a link or a mention
export const steamName = r => r.steam ? '**' + plain(r.steam) + '** (' + r.steamid + ')' : '**' + r.steamid + '**';
const KEEPS = '-# We keep your Discord name and ID and your answers next to your Steam account, but not your age. Only you and staff can see it.';
export const codeField = (label, description, value, must) => ({ type: 18, label, description, component: { type: 4, custom_id: 'code', style: 1, max_length: 40, required: must, placeholder: 'Like K7Q-X2M', ...(value ? { value } : {}) } });
const form = { type: 9, data: { custom_id: 'link:code', title: 'Connect your Steam', components: [codeField('The code from the game', 'Join our server in the game with your Steam account, and it shows you a code.', '', true)] } };

export const lastOf = (env, who) => sql(env, "SELECT * FROM discord_links WHERE discord = ? AND state = 'yes'", who).first();
const over = (env, by, where, ...args) => sql(env, `UPDATE discord_links SET state = 'over', over_at = ?, over_by = ? WHERE ${where}`, Date.now(), by, ...args);
// How it stands with their Steam account, and what they can press.
export const linkText = r => r ? { text: (r.fresh ? 'That worked, and the game lets you in now. ' : '') + 'This Discord is linked to ' + steamName(r) + '.\n' + KEEPS, buttons: [button('Unlink', 'link:undo')] } :
  { text: 'You still have to connect your Steam before you can play. Join our server in the game, and it shows you a code. Then come back, press the button and type it in.', buttons: [button('Type the code', 'link:new', 1)] };
const shows = r => { const t = linkText(r); return say(t.text, t.buttons); };

// A press or a code from somebody who has answered the questions already. Gives back what Discord should show.
export async function onLink(env, u, i) {
  const what = i.data && i.data.custom_id, r = await lastOf(env, u.id), { name, tag } = u;
  if (r && (r.name !== name || r.tag !== tag)) await sql(env, "UPDATE discord_links SET name = ?, tag = ? WHERE id = ?", name, tag, r.id).run();
  if (i.type === 3) {
    if (what === 'link:undo') {
      const done = await over(env, 'self', "discord = ? AND state = 'yes'", u.id).run();
      return say(done.meta.changes ? 'Unlinked. Before you can play again, you have to link one. The game shows you a code for it.' : 'That was already done.', [], 7);
    }
    if (what !== 'link' && what !== 'link:new') return say('That button doesn’t do anything any more.');
    return r ? shows(r) : form;
  }
  if (i.type !== 5 || what !== 'link:code') return say('That doesn’t do anything any more. Press the button on the page once more.');
  const typed = ((i.data.components || []).map(c => c.component || {}).find(f => f.custom_id === 'code') || {}).value, sid = await useCode(env, typed);
  return sid ? shows(await linkNow(env, u, sid)) : say(badCode(typed), [button('Try again', 'link:new', 1)]);
}

/* ---------- the code ---------- */
// Nobody plays without a linked Discord (the owner, 2026-12-26). The owner can switch the rule off on the staff desk, for a day when Discord
// or Smudge doesn't work.
const LETTERS = 'BCDFGHJKMNPQRSTVWXYZ23456789', LIVES = DAY;                // no vowels, and nothing that looks like something else
const newCode = () => { const c = [...crypto.getRandomValues(new Uint32Array(6))].map(n => LETTERS[n % LETTERS.length]).join(''); return c.slice(0, 3) + '-' + c.slice(3); };
export const mustLink = async env => { const r = await env.DB.prepare("SELECT value FROM site_facts WHERE id = 'link_to_play'").first(); return !r || r.value !== '0'; };
export const setMustLink = (env, on) => sql(env, "INSERT INTO site_facts (id, at, value) VALUES ('link_to_play', ?, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at, value = excluded.value", Date.now(), on ? '1' : '0').run();
// Test characters have Steam IDs that can't exist, so nobody can link them for real. On the preview they only have to while the code screen is
// being tried (tryCode): they get a code, and a minute later they count as linked, as if somebody had typed it.
const madeUp = sid => sid < '76561197960265728', newRow = (env, sid, at) => sql(env, 'INSERT INTO discord_codes (steamid, code, at, until) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (steamid) DO UPDATE SET code = CASE WHEN until > ?3 THEN code ELSE excluded.code END, at = CASE WHEN until > ?3 THEN at ELSE excluded.at END, until = CASE WHEN until > ?3 THEN until ELSE excluded.until END RETURNING code', sid, newCode(), at, at + LIVES).first();
export const tryCode = async (env, sid) => { await sql(env, 'DELETE FROM discord_codes WHERE steamid = ?', sid).run(); await newRow(env, sid, Date.now()); };
// The real game can't ask for that itself, so on the preview this one gets it at the first sign-in after `from`.
export const ROUND = { from: 1798347064000, who: '76561190000000901' };
export async function testRound(env, sid) {
  if (sid !== ROUND.who) return;
  const r = await sql(env, "INSERT INTO site_facts (id, at) VALUES ('code_round', ?1) ON CONFLICT (id) DO UPDATE SET at = excluded.at WHERE at < ?2", Date.now(), ROUND.from).run();
  if (r.meta.changes) await tryCode(env, sid);
}
// {need, code, title, text} for the game.
export async function linkState(env, sid, test) {
  const at = Date.now(), free = { need: false, code: null, title: '', text: '' };
  let row = await sql(env, "SELECT (SELECT 1 FROM discord_links WHERE steamid = ?1 AND state = 'yes') AS linked, (SELECT code FROM discord_codes WHERE steamid = ?1 AND until > ?2) AS code, (SELECT at FROM discord_codes WHERE steamid = ?1) AS since", sid, at).first();
  if (test && madeUp(sid) ? !row.code || at - row.since > 6e4 : row.linked) return free;
  if (!await mustLink(env)) return free;
  if (!row.code) row = await newRow(env, sid, at);
  return { need: true, code: row.code, title: 'Link your Discord', text: 'You need to be on our Discord to play here. Open the start-here channel, press “Connect your Steam” and type this code where it asks for it.' };
}
// The SteamID that what they typed belongs to, or null (then badCode says why). A code works once.
export async function useCode(env, typed) {
  const t = clean(typed, 40).toUpperCase().replace(/[\s–—_]+/g, '-'), m = /^([A-Z0-9]{3})-?([A-Z0-9]{3})$/.exec(t); if (!m) return null;
  const r = await sql(env, 'DELETE FROM discord_codes WHERE code = ? AND until > ? RETURNING steamid', m[1] + '-' + m[2], Date.now()).first();
  return r ? r.steamid : null;
}
export async function linkNow(env, u, sid) {
  const at = Date.now(), out = await env.DB.batch([
    over(env, 'new', "state = 'yes' AND (discord = ? OR steamid = ?)", u.id, sid),
    sql(env, "INSERT INTO discord_links (discord, name, tag, steamid, steam, state, at, answered_at) VALUES (?1, ?2, ?3, ?4, (SELECT name FROM players WHERE steamid = ?4), 'yes', ?5, ?5) RETURNING *", u.id, u.name, u.tag, sid, at)
  ]);
  return { ...out[1].results[0], fresh: true };
}
export const badCode = typed => /^[a-z0-9]{3}\W?[a-z0-9]{3}$/i.test(clean(typed, 40)) ? 'That code isn’t good any more. Look at the game again and type the one it shows now.' : 'That doesn’t look like the code. It has six letters and numbers, like K7Q-X2M, and the game shows it when you join.';

/* ---------- for staff ---------- */
// Everybody who's linked (state "yes"), and whoever answered Smudge's questions and hasn't typed a code yet ("open").
export async function links(env) {
  const { results } = await env.DB.prepare(`SELECT l.id, l.discord, l.name, l.tag, l.steamid, l.steam, l.state, COALESCE(l.answered_at, l.at) AS at, p.name AS here, d.call_name, d.found, d.passed_at,
      (SELECT name FROM characters WHERE steamid = l.steamid AND status NOT IN ('retired', 'dead') ORDER BY (status = 'approved') DESC, updated_at DESC LIMIT 1) AS plays
    FROM discord_links l LEFT JOIN players p ON p.steamid = l.steamid LEFT JOIN discord_people d ON d.discord = l.discord WHERE l.state = 'yes'
    UNION ALL SELECT NULL, d.discord, d.name, d.tag, '', '', 'open', d.passed_at, '', d.call_name, d.found, d.passed_at, '' FROM discord_people d
    WHERE d.passed_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM discord_links x WHERE x.discord = d.discord AND x.state = 'yes') ORDER BY at DESC LIMIT 1000`).all();
  return results.map(r => ({ id: r.id, state: r.state, discord: r.discord, name: r.name, tag: r.tag, sid: r.steamid, steam: r.here || r.steam || '', plays: r.plays || '', at: r.at, call: r.call_name || '', found: r.found || '', in: r.passed_at }));
}
export async function linkCounts(env) {
  const all = await links(env), n = s => all.filter(x => x.state === s).length;
  return { yes: n('yes'), open: n('open') };
}
export async function unlink(env, me, id) {
  const r = await sql(env, "SELECT * FROM discord_links WHERE id = ? AND state = 'yes'", id).first(); if (!r) return null;
  const done = await over(env, me, "id = ? AND state = 'yes'", id).run();
  return done.meta.changes ? r : null;
}
