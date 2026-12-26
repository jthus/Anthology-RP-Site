// Discord accounts linked to Steam accounts. Smudge asks for the Steam ID on Discord, and the game asks whoever joins with it
// whether that Discord is theirs: a Steam ID is public, so typing one proves nothing by itself.
//   functions/api/discord.js          the button and its window on Discord
//   functions/api/mod/discord.js      the question in the game, and its answer (session.js hands the question over too)
//   functions/api/staff/discord.js    who is linked, for staff. Players never see anybody else's.
// One row per try, and none is ever deleted. state: 'asked' waits for the game, 'yes' is linked, 'no' was answered No, 'over' is
// taken back, unlinked or replaced (over_by: 'self', 'new', or the SteamID of the staff member).
import { STEAMID } from './server.js';
import { clean } from './phone.js';

// Both are public. The key checks that a call really comes from Discord.
const KEY = 'a19b1af71ef5c4dc91ba7d30f160351741ad45c472a8177204ad2e1d07bf3fd8', SERVER = '1583051176264466466';
const TRIES = 5, DAY = 864e5;                       // how often somebody can send a Steam ID in one day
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

/* ---------- which Steam account they mean ---------- */
// What people paste: the number, a link to a profile, or the name at the end of one.
export function readSteam(typed) {
  const t = clean(typed, 200), id = /(?:^|\D)(7656119\d{10})(?!\d)/.exec(t);
  if (id) return { id: id[1] };
  const name = /steamcommunity\.com\/id\/([\w-]{2,32})(?:[/?#]|$)/i.exec(t) || /^([\w-]{2,32})$/.exec(t);
  return name && !/^\d{12,}$/.test(name[1]) ? { name: name[1] } : null;
}
// {id, name}, 'none' when Steam knows no such account, or null when Steam didn't answer. Discord waits three seconds at most.
async function askSteam({ id, name }) {
  try {
    const r = await fetch('https://steamcommunity.com/' + (id ? 'profiles/' + id : 'id/' + encodeURIComponent(name)) + '/?xml=1', { signal: AbortSignal.timeout(1700) });
    if (!r.ok) return null;
    const x = await r.text(), got = (/<steamID64>(\d{17})<\/steamID64>/.exec(x) || [])[1];
    if (got && STEAMID.test(got)) return { id: got, name: clean((/<steamID><!\[CDATA\[(.*?)\]\]><\/steamID>/s.exec(x) || [])[1], 64) };
    return /<error>/.test(x) ? 'none' : null;
  } catch { return null; }
}

/* ---------- on Discord ---------- */
const shown = 64;                                   // only the one who pressed sees it
const say = (text, buttons = [], type = 4) => ({ type, data: { content: text, flags: shown, allowed_mentions: { parse: [] }, components: buttons.length ? [{ type: 1, components: buttons }] : [] } });
const button = (label, id, style = 2) => ({ type: 2, style, label, custom_id: id });
const plain = s => String(s).replace(/([\\*_~`|>\[\]()#@<:-])/g, '\\$1');         // a name can't be bold, a link or a mention
const steamName = r => r.steam ? '**' + plain(r.steam) + '** (' + r.steamid + ')' : '**' + r.steamid + '**';
const KEEPS = '-# We keep your Discord name and ID next to your Steam account. Only you and staff can see it.';
const form = again => ({ type: 9, data: { custom_id: 'link:steam', title: 'Link your Steam account', components: [{
  type: 18, label: 'Your Steam ID or a link to your profile',
  description: again ? 'Last time the answer in the game was No. If that was a slip, just send it again.' : 'In Steam, right-click your profile page and pick Copy Page URL. Then paste it here.',
  component: { type: 4, custom_id: 'steam', style: 1, min_length: 2, max_length: 200, required: true, placeholder: 'https://steamcommunity.com/id/yourname' }
}] } });

const lastOf = (env, who) => sql(env, `SELECT * FROM discord_links WHERE discord = ? ORDER BY (state = 'yes') DESC, (state = 'asked') DESC, id DESC LIMIT 1`, who).first();
const over = (env, by, where, ...args) => sql(env, `UPDATE discord_links SET state = 'over', over_at = ?, over_by = ? WHERE ${where}`, Date.now(), by, ...args);
const waits = r => say('Almost done. The next time you join the server as ' + steamName(r) + ', the game asks if this Discord is yours. Press **Yes** there.\n' + KEEPS, [button('Use another account', 'link:new'), button('Never mind', 'link:never')]);
const linked = r => say('This Discord is linked to ' + steamName(r) + '.\n' + KEEPS, [button('Unlink', 'link:undo')]);

// One press of a button, or one Steam ID sent in. Gives back what Discord should show.
export async function onDiscord(env, i) {
  if (i.type === 1) return { type: 1 };
  const u = i.member && i.member.user;
  if (i.guild_id !== SERVER || !u || !/^\d{5,20}$/.test(u.id)) return say('This only works on the Anthology server.');
  const what = i.data && i.data.custom_id, r = await lastOf(env, u.id), name = clean(u.global_name || u.username, 64), tag = clean(u.username, 40), at = Date.now();
  if (r && (r.name !== name || r.tag !== tag)) await sql(env, "UPDATE discord_links SET name = ?, tag = ? WHERE discord = ? AND state IN ('asked', 'yes')", name, tag, u.id).run();
  if (i.type === 3) {
    if (what === 'link:undo' || what === 'link:never') {
      const from = what === 'link:undo' ? 'yes' : 'asked', done = await over(env, 'self', 'discord = ? AND state = ?', u.id, from).run();
      return say(!done.meta.changes ? 'That was already done.' : from === 'yes' ? 'Unlinked. You can link again any time with the button on the page.' : 'Okay, nothing was linked.', [], 7);
    }
    if (what !== 'link' && what !== 'link:new') return say('That button doesn’t do anything any more.');
    if (r && r.state === 'yes') return linked(r);
    if (r && r.state === 'asked' && what === 'link') return waits(r);
    return form(r && r.state === 'no');
  }
  if (i.type !== 5 || what !== 'link:steam') return say('That doesn’t do anything any more.');
  if (r && r.state === 'yes') return linked(r);
  const fields = (i.data.components || []).map(c => c.component || {}), typed = (fields.find(f => f.custom_id === 'steam') || {}).value;
  const again = [button('Try again', 'link:new', 1)], want = readSteam(typed);
  if (!want) return say('That doesn’t look like a Steam ID or a link to a Steam profile. The ID is 17 digits long and starts with 7656119.', again);
  const n = await sql(env, 'SELECT COUNT(*) AS n FROM discord_links WHERE discord = ? AND at > ?', u.id, at - DAY).first();
  if (n.n >= TRIES) return say('You’ve tried this ' + TRIES + ' times today. Try again tomorrow, or ask staff for help.');
  const s = await askSteam(want);
  if (s === 'none') return say('Steam doesn’t know that account. Check it and try again.', again);
  if (!s && !want.id) return say('Steam didn’t answer just now. Try again in a minute, or send the 17-digit Steam ID instead.', again);
  const steamid = s ? s.id : want.id;
  const [, put] = await env.DB.batch([
    over(env, 'new', "discord = ? AND state = 'asked'", u.id),
    sql(env, "INSERT INTO discord_links (discord, name, tag, steamid, steam, state, at) VALUES (?, ?, ?, ?, ?, 'asked', ?) RETURNING *", u.id, name, tag, steamid, (s && s.name) || null, at)
  ]);
  return waits(put.results[0]);
}

/* ---------- in the game ---------- */
const question = r => ({ id: r.id, name: r.name, tag: r.tag });
// The question for a player who joins, oldest first, or null. Somebody with two gets the second one after the first.
export async function questionFor(env, sid) {
  const r = await sql(env, "SELECT id, name, tag FROM discord_links WHERE steamid = ? AND state = 'asked' ORDER BY id LIMIT 1", sid).first();
  return r ? question(r) : null;
}
export async function questions(env) {
  const { results } = await env.DB.prepare("SELECT id, name, tag, steamid FROM discord_links WHERE state = 'asked' ORDER BY id LIMIT 500").all();
  return results.map(r => ({ steamid: r.steamid, ...question(r) }));
}
// A made-up question, for trying the game's window with test characters Steam doesn't know.
export const testQuestion = (env, sid) => env.DB.batch([
  over(env, 'new', "discord = ? AND state = 'asked'", 'test:' + sid),
  sql(env, "INSERT INTO discord_links (discord, name, tag, steamid, state, at) VALUES (?, 'Test Discord', 'test.discord', ?, 'asked', ?)", 'test:' + sid, sid, Date.now())
]);
// Their answer. Sending the same one twice is fine. tell: what Smudge should tell staff, after a No.
export async function answer(env, sid, id, yes) {
  const r = await sql(env, 'SELECT * FROM discord_links WHERE id = ? AND steamid = ?', id, sid).first(), want = yes ? 'yes' : 'no', at = Date.now();
  if (!r) return { status: 404, error: 'There’s no such question for this player.' };
  if (r.state === want) return { linked: yes };
  if (r.state !== 'asked') return { status: 409, error: 'That question is over.' };
  // One Discord for each Steam account and the other way round, so a Yes replaces what was linked before.
  const still = "EXISTS (SELECT 1 FROM discord_links WHERE id = ? AND state = 'asked')";
  const done = (await env.DB.batch([
    ...(yes ? [over(env, 'new', `state = 'yes' AND (discord = ? OR steamid = ?) AND ${still}`, r.discord, sid, id)] : []),
    sql(env, "UPDATE discord_links SET state = ?, answered_at = ? WHERE id = ? AND state = 'asked'", want, at, id)
  ])).pop();
  if (!done.meta.changes) return { status: 409, error: 'That question is over.' };
  if (yes || r.discord.startsWith('test:')) return { linked: yes };
  const [p, c] = (await env.DB.batch([
    sql(env, "SELECT p.name, (SELECT name FROM characters WHERE steamid = p.steamid AND status NOT IN ('retired', 'dead') ORDER BY (status = 'approved') DESC, updated_at DESC LIMIT 1) AS plays FROM players p WHERE p.steamid = ?", sid),
    sql(env, "SELECT COUNT(*) AS n FROM discord_links WHERE discord = ? AND state = 'no'", r.discord)
  ])).map(x => (x.results || [])[0] || {});
  const who = plain(p.name || r.steam || sid) + (p.plays ? ' (plays ' + plain(p.plays) + ')' : '');
  return { linked: false, tell: '**Somebody pressed No.** ' + who + ' was asked in the game if <@' + r.discord + '> (' + plain(r.tag) + ') is their Discord, and said no.' +
    (c.n > 1 ? ' That’s ' + c.n + ' times now for this Discord.' : ' It can be a slip.') + ' Nothing is linked, and they can try again.\n-# Steam ID ' + sid };
}
// Smudge's post in the staff channel. The address is a secret of the site's, so without one it's only on the staff desk.
export async function tellStaff(env, text) {
  const to = String(env.DISCORD_STAFF_WEBHOOK || '').trim();
  if (!/^https:\/\/(?:\w+\.)?discord\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(to)) return false;
  try {
    const r = await fetch(to, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: text, allowed_mentions: { parse: [] } }), signal: AbortSignal.timeout(8000) });
    if (!r.ok) console.error('Discord didn’t take the message for staff: ' + r.status);
    return r.ok;
  } catch { console.error('Discord didn’t take the message for staff.'); return false; }
}

/* ---------- for staff ---------- */
// Everybody whose newest try still says something: linked, waiting for the game, or answered No.
export async function links(env) {
  const { results } = await env.DB.prepare(`SELECT l.id, l.discord, l.name, l.tag, l.steamid, l.steam, l.state, l.at, l.answered_at, p.name AS here,
      (SELECT name FROM characters WHERE steamid = l.steamid AND status NOT IN ('retired', 'dead') ORDER BY (status = 'approved') DESC, updated_at DESC LIMIT 1) AS plays,
      (SELECT COUNT(*) FROM discord_links n WHERE n.discord = l.discord AND n.state = 'no') AS noes
    FROM discord_links l LEFT JOIN players p ON p.steamid = l.steamid
    WHERE l.state IN ('yes', 'asked') OR (l.state = 'no' AND NOT EXISTS (SELECT 1 FROM discord_links x WHERE x.discord = l.discord AND x.id > l.id))
    ORDER BY COALESCE(l.answered_at, l.at) DESC LIMIT 1000`).all();
  return results.map(r => ({ id: r.id, state: r.state, discord: r.discord, name: r.name, tag: r.tag, sid: r.steamid, steam: r.here || r.steam || '', plays: r.plays || '', at: r.answered_at || r.at, noes: r.noes }));
}
export async function linkCounts(env) {
  const all = await links(env), n = s => all.filter(x => x.state === s).length;
  return { yes: n('yes'), asked: n('asked'), no: n('no') };
}
export async function unlink(env, me, id) {
  const r = await sql(env, 'SELECT * FROM discord_links WHERE id = ?', id).first();
  if (!r || !['yes', 'asked'].includes(r.state)) return null;
  const done = await over(env, me, 'id = ? AND state = ?', id, r.state).run();
  return done.meta.changes ? r : null;
}
