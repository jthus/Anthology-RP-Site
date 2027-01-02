// The way into the Discord server. Smudge asks five questions in a private form. Whoever passes gets the role that opens the rest,
// and staff read the answers in their own channel. The code from the game can go into the same form, or later into a short one (discord.js).
//   discord_people   one row for each Discord account that pressed something. The age itself is never kept, only that it was 18 or more.
//   passed_at        they're in. minor_at: they said they're under 18, so staff have to let them answer again.
//   draft            what they typed, when something in it has to be put right, so they don't type it all again. Gone once they're in.
import { clean } from './phone.js';
import { onLink, lastOf, linkText, useCode, linkNow, mustLink, badCode, codeField, say, button, plain } from './discord.js';
import { onGive } from './donations.js';
import { SERVER, ROLE, START, RULES_ROOM, bot, hasKey, letIn, tellStaff, finish } from './discord-bot.js';
import { isEdit, onEdit } from './discord-edit.js';
import { castFor, isPing, onPing, onlyPings } from './discord-roles.js';

const DAY = 864e5, ADULT = 18, REMIND = DAY, OUT = 3 * DAY;
const sql = (env, text, ...args) => env.DB.prepare(text).bind(...args);
const read = (t, or) => { try { return JSON.parse(t) || or; } catch { return or; } };

/* ---------- the form ---------- */
const field = (label, component, description) => ({ type: 18, label, ...(description ? { description } : {}), component });
const input = (id, max, value, x) => ({ type: 4, custom_id: id, style: 1, min_length: 1, max_length: max, required: true, ...(value ? { value } : {}), ...x });
const form = (d = {}) => ({ type: 9, data: { custom_id: 'join:send', title: 'Welcome to Anthology', components: [
  field('How old are you?', input('age', 20), 'Just the number. We don’t keep it.'),
  field('What should we call you?', input('call', 40, d.call)),
  field('How did you find us, or who invited you?', input('found', 200, d.found)),
  field('Will you follow the rules?', { type: 3, custom_id: 'rules', required: true, placeholder: 'Pick one', options: [
    { label: 'Yes, I’ve read them and I’ll follow them', value: 'yes' }, { label: 'I haven’t read them yet', value: 'no' }] }, 'They’re in the server-rules channel.'),
  codeField('The code from the game, if you have one', 'The game shows it when you join. You can leave this empty and type it later.', d.code, false)
] } });
const helpForm = { type: 9, data: { custom_id: 'help:send', title: 'Get help from staff', components: [
  field('What do you need help with?', { type: 4, custom_id: 'help', style: 2, min_length: 3, max_length: 1500, required: true }, 'This opens a private chat that only you and staff can see.')] } };
// Somebody donated without their code. Staff ask for proof in the ticket, and the owner gives them the payment on the staff desk.
const giftForm = { type: 9, data: { custom_id: 'help:gift', title: 'I forgot the code', components: [
  field('Tell us about your donation', { type: 4, custom_id: 'help', style: 2, min_length: 3, max_length: 1500, required: true, placeholder: 'The name you used on Ko-fi and the day you donated' }, 'Opens a private chat with staff. They’ll ask for proof it was yours, like your receipt.')] } };
const HELP = button('Get help', 'help');
const under = () => say('Anthology is only for people who are 18 or older, so I can’t let you in. If you typed the wrong number, staff can sort it out.', [HELP]);

export const personOf = (env, who) => sql(env, 'SELECT * FROM discord_people WHERE discord = ?', who).first();
// Writes some of a person's facts down, whether or not they have a row yet.
const keep = (env, u, facts) => {
  const k = Object.keys(facts), all = ['discord', 'name', 'tag', 'first_at', ...k];
  return sql(env, `INSERT INTO discord_people (${all.join(', ')}) VALUES (${all.map(() => '?').join(', ')}) ON CONFLICT (discord) DO UPDATE SET ${['name', 'tag', ...k].map(x => x + ' = excluded.' + x).join(', ')}`,
    u.id, u.name, u.tag, Date.now(), ...Object.values(facts));
};

// An age as people type one: "25", "I'm 25", "25 years old". 0 when it isn't one.
export function readAge(t) {
  const all = String(t || '').match(/\d+/g) || [], n = all.length === 1 ? Number(all[0]) : 0;
  return n >= 1 && n <= 99 ? n : 0;
}

/* ---------- the answers ---------- */
async function answers(env, u, f) {
  const p = await personOf(env, u.id);
  if (p && p.passed_at) return welcomeBack(env, u, p);
  if (p && p.minor_at) return under();
  const age = readAge(f.age), draft = { code: clean(f.code, 40), call: clean(f.call, 40), found: clean(f.found, 200) };
  if (age && age < ADULT) {
    await keep(env, u, { minor_at: Date.now(), draft: null }).run();
    await tellStaff(env, '**Under 18.** <@' + u.id + '> (' + plain(u.tag) + ') gave an age under 18, so they weren’t let in. If it was a typing mistake, let them answer again on the staff desk, under People, Discord links.');
    return under();
  }
  const again = async text => { await keep(env, u, { draft: JSON.stringify(draft) }).run(); return say(text, [button('Try again', 'link', 1), HELP]); };
  if (!age) return again('Write your age as a number, like 25. The rest of what you wrote is still there.');
  if (f.rules !== 'yes') return again('Read the rules in <#' + RULES_ROOM + '> first, then come back here. What you wrote is still there.');
  if (!draft.call) return again('Tell us what to call you. The rest of what you wrote is still there.');
  // The code is looked at last, because it only works once.
  const sid = draft.code ? await useCode(env, draft.code) : null; if (draft.code && !sid) return again(badCode(draft.code) + ' You can also leave it empty for now. The rest of what you wrote is still there.');
  const r = sid ? await linkNow(env, u, sid) : await lastOf(env, u.id);
  // Sent twice at once: only the first one goes on to tell staff.
  const now = Date.now(); await keep(env, u, { draft: null }).run();
  const mine = await sql(env, 'UPDATE discord_people SET passed_at = ?, adult = 1, rules_at = ?, call_name = ?, found = ? WHERE discord = ? AND passed_at IS NULL', now, now, draft.call, draft.found || null, u.id).run();
  const open = await letIn(env, u.id);
  if (mine.meta.changes) {
    await tellStaff(env, '**New: ' + plain(draft.call) + '** · <@' + u.id + '> (' + plain(u.tag) + ')\nSteam: ' + (r ? plain(r.steam || 'name unknown') + ', <https://steamcommunity.com/profiles/' + r.steamid + '>' : 'not linked yet, that comes with the code from the game') + '\nFound us: ' + plain(draft.found || 'didn’t say') +
      '\n18 or older: yes. Rules: yes.' + (open ? '' : '\n**I couldn’t give them the role**, so they still can’t see the server.'));
  }
  if (r) await castFor(env, { discord: u.id });
  return inside(draft.call, r, open);
}
const inside = (name, r, open) => {
  const t = linkText(r);
  return say((open ? '**Welcome, ' + plain(name) + '!** The rest of the server is open for you now.' : '**Thanks, ' + plain(name) + '.** Your answers are fine, but the server didn’t open for you just now. Press the button on the page again in a minute.') + '\n\n' + t.text, open ? t.buttons : [HELP]);
};
// Somebody who passed before: they left and came back, or the role didn't reach them.
async function welcomeBack(env, u, p) {
  const open = await letIn(env, u.id); if (open) await castFor(env, { discord: u.id, back: true });
  return inside(p.call_name || u.name, await lastOf(env, u.id), open);
}

/* ---------- tickets ---------- */
// A private thread under the start page. Only the person and staff can see it.
async function ticket(env, u, text) {
  const p = await personOf(env, u.id), said = clean(text, 1500);
  if (p && p.ticket_id && p.ticket_at > Date.now() - DAY) {
    const more = await bot(env, 'POST', `/channels/${p.ticket_id}/messages`, { content: '<@' + u.id + '> adds:\n>>> ' + plain(said).slice(0, 1800), allowed_mentions: { parse: [] } });
    if (more.ok) return say('You already have a chat with staff, so I added that to it: <#' + p.ticket_id + '>');
  }
  const t = await bot(env, 'POST', `/channels/${START}/threads`, { name: ('help ' + u.tag).slice(0, 100), type: 12, invitable: false, auto_archive_duration: 10080 }, 'Asked staff for help');
  if (!t.ok) return say('I couldn’t open a chat with staff just now. Try again in a few minutes.');
  const id = t.data.id;
  await keep(env, u, { ticket_id: id, ticket_at: Date.now() }).run();
  await bot(env, 'PUT', `/channels/${id}/thread-members/${u.id}`);
  await bot(env, 'POST', `/channels/${id}/messages`, { content: '<@' + u.id + '> asks:\n>>> ' + plain(said).slice(0, 1800), allowed_mentions: { parse: [] } });
  await tellStaff(env, '**Needs help:** <@' + u.id + '> (' + plain(u.tag) + ') in <#' + id + '>\n>>> ' + plain(said).slice(0, 700));
  return say('Staff can see it now and will answer you here: <#' + id + '>');
}

/* ---------- what somebody pressed ---------- */
// Gives back what Discord shows right away, and later: the slow part, whose answer takes its place.
export async function onDiscord(env, i) {
  if (i.type === 1) return { now: { type: 1 } };
  const m = i.member && i.member.user, what = i.data && i.data.custom_id;
  const later = work => ({ now: { type: 5, data: { flags: 64 } }, later: async () => {
    let r; try { r = await work(); } catch (e) { console.error('A press on Discord went wrong', e); r = say('Something went wrong on our side. Try again in a minute.'); }
    await finish(i.application_id, i.token, r.data);
  } });
  // The Owners' button to change a post comes in a private message, so there's no server around it. onEdit looks up who they are.
  if (isEdit(what) && (m || i.user)) return onEdit(env, i, later);
  if (i.guild_id !== SERVER || !m || !/^\d{5,20}$/.test(m.id)) return { now: say('This only works on the Anthology server.') };
  const u = { id: m.id, name: clean(m.global_name || m.username, 64), tag: clean(m.username, 40) };
  if (i.type === 3 && what === 'help') return { now: helpForm };
  if (i.type === 3 && what === 'give:forgot') return { now: giftForm };
  if (i.type === 5) {
    const f = Object.fromEntries((i.data.components || []).map(c => c.component || {}).map(c => [c.custom_id, c.values ? c.values[0] : c.value]));
    if (what === 'join:send') return later(() => answers(env, u, f));
    if (what === 'help:send') return later(() => ticket(env, u, f.help));
    if (what === 'help:gift') return later(() => ticket(env, u, 'I donated but forgot the code.\n' + f.help));
  }
  const p = await personOf(env, u.id);
  if (p && p.minor_at && !p.passed_at) return { now: under() };
  // Neither pings nor giving need a Steam account.
  if (i.type === 3 && isPing(what)) return later(() => onPing(env, u, i.member.roles, what));
  if (i.type === 3 && /^give(:hide|:show)?$/.test(what)) return onGive(env, u, i);
  if (!p || !p.passed_at) return { now: i.type === 3 ? form(read(p && p.draft, {})) : say('Press the button on the page once more.') };
  if (i.type === 3 && what === 'link' && !(i.member.roles || []).includes(ROLE)) return later(() => welcomeBack(env, u, p));
  const now = await onLink(env, u, i);
  return i.type === 5 ? { now, later: () => castFor(env, { discord: u.id }) } : { now };        // linked just now, maybe with an approved character
}

/* ---------- three days ---------- */
// The owner turns this on (staff desk). From then on, somebody new who hasn't answered the questions is reminded after a day and
// taken out after three. Nobody who was here before that, has any role (what they're pinged for doesn't count), or has an open ticket is touched, and it's never a ban.
export async function doorState(env) {
  const r = await env.DB.prepare("SELECT at, value FROM site_facts WHERE id = 'door_on'").first();
  return { on: !!(r && r.value === '1'), since: r && r.value === '1' ? r.at : null, key: hasKey(env), play: await mustLink(env) };
}
export const setDoor = (env, on) => sql(env, "INSERT INTO site_facts (id, at, value) VALUES ('door_on', ?, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at, value = excluded.value", Date.now(), on ? '1' : '0').run();

export async function minding(env, now = Date.now()) {
  if (!hasKey(env)) return null;
  const d = await doorState(env); if (!d.on) return null;
  const mine = await sql(env, "INSERT INTO site_facts (id, at) VALUES ('door_look', ?1) ON CONFLICT (id) DO UPDATE SET at = excluded.at WHERE at <= ?1 - 600000", now).run();
  if (!mine.meta.changes) return null;
  const all = []; let after = '0';
  for (let n = 0; n < 5; n++) {
    const r = await bot(env, 'GET', `/guilds/${SERVER}/members?limit=1000&after=${after}`); if (!r.ok || !Array.isArray(r.data)) return null;
    all.push(...r.data); if (r.data.length < 1000) break; after = r.data[r.data.length - 1].user.id;
  }
  const late = all.map(m => ({ m, at: Date.parse(m.joined_at) })).filter(x => x.m.user && !x.m.user.bot && onlyPings(x.m.roles) && x.at > d.since && now - x.at > REMIND).sort((a, b) => a.at - b.at).slice(0, 60);
  if (!late.length) return { reminded: 0, out: 0 };
  const rows = (await sql(env, `SELECT * FROM discord_people WHERE discord IN (${late.map(() => '?').join(',')})`, ...late.map(x => x.m.user.id)).all()).results, out = [], write = []; let reminded = 0;
  for (const { m, at } of late) {
    const u = { id: m.user.id, name: clean(m.user.global_name || m.user.username, 64), tag: clean(m.user.username, 40) }, p = rows.find(r => r.discord === u.id) || {};
    if (p.passed_at || p.ticket_at > now - 7 * DAY) continue;
    if (!(p.reminded_at > at)) {
      if (reminded >= 8) continue; reminded++;
      const dm = await bot(env, 'POST', '/users/@me/channels', { recipient_id: u.id });
      // (Plenty of people don't take messages from bots. They still get their three days.)
      if (dm.ok) await bot(env, 'POST', `/channels/${dm.data.id}/messages`, { content: 'Hi, I’m Smudge from the Anthology server. Most of the server is still closed for you, because you haven’t answered my questions yet. The button is in <#' + START + '>, and it takes a minute.\n\nIf you don’t get to it in the next two days, I’ll take you off the server. You can always come back later.' });
      write.push(keep(env, u, { reminded_at: now }));
    } else if (now - at > OUT && now - p.reminded_at > DAY && out.length < 10) {
      const r = await bot(env, 'DELETE', `/guilds/${SERVER}/members/${u.id}`, null, 'Didn’t answer the questions within three days');
      if (r.ok) { out.push(u.tag); write.push(keep(env, u, { removed_at: now })); }
    }
  }
  if (write.length) await env.DB.batch(write);
  if (out.length) await tellStaff(env, '**Taken out:** ' + (out.length === 1 ? 'one person' : out.length + ' people') + ' who didn’t answer the questions in three days: ' + out.map(plain).join(', ') + '. They can come back.');
  return { reminded, out: out.length };
}
// On a call the game makes every minute or so, after it has its answer.
export function mindDoor(ctx) { if (hasKey(ctx.env) && ctx.waitUntil) ctx.waitUntil(minding(ctx.env).catch(e => console.error('Looking after the Discord went wrong', e))); }

/* ---------- for staff ---------- */
export async function minors(env) {
  const { results } = await env.DB.prepare('SELECT discord, name, tag, minor_at AS at FROM discord_people WHERE minor_at IS NOT NULL AND passed_at IS NULL ORDER BY minor_at DESC LIMIT 200').all();
  return results;
}
export async function letAnswer(env, who) {
  const r = await sql(env, 'UPDATE discord_people SET minor_at = NULL WHERE discord = ? AND minor_at IS NOT NULL AND passed_at IS NULL RETURNING tag', who).first();
  return r ? r.tag : null;
}
