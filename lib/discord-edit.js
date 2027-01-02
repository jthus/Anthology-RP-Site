// An Owner changes what one of Smudge's posts says. They put 📝 under the post, Smudge's program (discord-bot/smudge.ps1) sends them a private
// message with a button, and the button opens a window with the post's text in it. A reaction can't open a window, only a button can.
// Right-clicking a post and picking Apps, "Change the text" opens the same window, and needs nothing but the website. smudge.ps1 puts
// that entry on the server when it starts.
//   edit:<channel>:<message>        the button, and the window it opens
//   edit:<channel>:<message>:pick   which texts, when a post has more than fit into one window
// Every change is kept in smudge_edits with the old text. The pages also have a copy on the owner's PC: page.ps1 and help-forum.ps1 look whether
// somebody changed the post here before they write over it.
import { say } from './discord.js';
import { SERVER, OWNER, COSTS, bot, hasKey } from './discord-bot.js';
import { BAR, TITLE } from './donations.js';

const DESIGNED = 32768, FIT = 5, LONGEST = 4000, WAIT = 2300;             // Discord: five boxes in a window, 4000 letters in a box, an answer within three seconds
const ENTRY = 'Change the text', wellFormed = id => /^edit:\d{5,20}:\d{5,20}(:pick)?$/.test(id || '');
const idOf = i => i.type === 2 && i.data && i.data.type === 3 && i.data.name === ENTRY ? 'edit:' + i.channel_id + ':' + i.data.target_id : i.data && i.data.custom_id;
export const isEdit = i => wellFormed(idOf(i));
const hash = t => { let h = 2166136261; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619); return (h >>> 0).toString(36); };
const same = t => String(t || '').replace(/\r\n?/g, '\n').trim();

// Every text in a post: what it says, how long it may be, and how to put another one there.
export function textsOf(m) {
  const out = [], add = (on, key, max) => { if (typeof on[key] === 'string' && on[key].trim()) out.push({ text: on[key], max, set: t => { on[key] = t; } }); };
  if (m.flags & DESIGNED) { const walk = all => { for (const c of all || []) { if (c.type === 10) add(c, 'content', LONGEST); walk(c.components); } }; walk(m.components); return out; }
  add(m, 'content', 2000);
  for (const e of m.embeds || []) if (e.type === 'rich') { add(e, 'title', 256); add(e, 'description', LONGEST); }
  return out;
}

const NOT = 'Only the Owners of the server can change my posts.', GONE = 'I can’t find that post any more.', NONE = 'There’s no text of mine in that post.';
// The post, if whoever pressed may change it. Otherwise what to tell them.
async function look(env, i, channel, message) {
  if (!hasKey(env)) return { no: 'I can’t change my posts right now, because the website doesn’t have my key.' };
  const who = (i.member || i).user, here = i.guild_id === SERVER && i.member;
  const [m, p] = await Promise.all([bot(env, 'GET', `/channels/${channel}/messages/${message}`), here ? { ok: true, data: i.member } : bot(env, 'GET', `/guilds/${SERVER}/members/${who.id}`)]);
  if (!p.ok && p.status !== 404) return { no: 'Discord didn’t answer just now. Try again in a minute.' };
  if (!p.ok || !(p.data.roles || []).includes(OWNER)) return { no: NOT };
  if (!m.ok) return { no: m.status === 404 ? GONE : 'Discord didn’t answer just now. Try again in a minute.' };
  if (m.data.author.id !== i.application_id) return { no: 'That post isn’t mine, so I can’t change it.' };
  const texts = textsOf(m.data); return texts.length ? { m: m.data, texts } : { no: NONE };
}

const short = t => { const s = t.replace(/<[#@][^>]*>/g, '…').replace(/[*_#`>~|]|\[|\]\([^)]*\)/g, '').replace(/\s+/g, ' ').trim(); return s.length > 90 ? s.slice(0, 89) + '…' : s || '…'; };
function show(at, texts, picked) {
  const all = texts.map((t, n) => ({ ...t, n }));
  if (!picked && all.length > FIT) return say('This post has ' + all.length + ' texts. Which ones do you want to change? You can pick up to ' + FIT + '.',
    [{ type: 3, custom_id: at + ':pick', placeholder: 'Pick what to change', min_values: 1, max_values: FIT, options: all.slice(0, 25).map(t => ({ label: short(t.text), value: String(t.n) })) }]);
  const some = picked ? all.filter(t => picked.includes(String(t.n))) : all;
  if (!some.length) return say(NONE);
  if (some.some(t => t.text.length > LONGEST)) return say('That text is too long for Discord’s window.');
  return { type: 9, data: { custom_id: at, title: 'Change my post', components: some.map(t => ({ type: 18, label: all.length > 1 ? 'Text ' + (t.n + 1) + ' of ' + all.length : 'The text',
    ...(/<(#|@|a?:|t:)/.test(t.text) ? { description: 'Leave codes like <#123> as they are. They turn into links and names.' } : {}),
    component: { type: 4, custom_id: t.n + ':' + hash(same(t.text)), style: 2, min_length: 1, max_length: t.max, required: true, value: t.text } })) } };
}

// Discord doesn't promise that a designed post keeps its pictures when it's changed, so they're sent along again. Gives back what to send, or null.
async function withPictures(body) {
  const media = [], walk = all => { for (const c of all || []) { for (const x of [c, ...(c.items || [])]) for (const k of ['media', 'file']) if (x[k] && x[k].url) media.push([x, k]); walk(c.components); if (c.accessory) walk([c.accessory]); } }; walk(body.components);
  const files = new Map(), form = new FormData();
  for (const [x, k] of media) {
    const { url, attachment_id: id } = x[k]; if (!id) { x[k] = { url }; continue; }
    if (!files.has(id)) {
      const u = new URL(url); if (!/^(cdn|media)\.discordapp\.(com|net)$/.test(u.hostname)) return null;
      const r = await fetch(url, { signal: AbortSignal.timeout(8000) }).catch(() => null); if (!r || !r.ok) return null;
      const n = files.size, name = (n ? n + '-' : '') + u.pathname.split('/').pop().replace(/[^\w.-]/g, '_'); files.set(id, { id: n, filename: name }); form.append('files[' + n + ']', await r.blob(), name);
    }
    x[k] = { url: 'attachment://' + files.get(id).filename };
  }
  if (!files.size) return body;
  form.append('payload_json', JSON.stringify({ ...body, attachments: [...files.values()] })); return form;
}

/* ---------- saving ---------- */
// What they typed goes back to them when it can't be used, so nobody has to type it twice.
const sorry = (text, typed) => {
  const r = say(text + (typed.length ? '\nThis is what you wrote, so you can copy it:' : '')); let room = 5800;
  r.data.embeds = typed.map(t => { const d = t.slice(0, Math.min(4096, room)); room -= d.length; return d; }).filter(Boolean).map(description => ({ description }));
  return r;
};
async function save(env, i, channel, message) {
  const fields = (i.data.components || []).map(c => c.component || {}).filter(c => c.custom_id).map(c => ({ n: Number(c.custom_id.split(':')[0]), was: c.custom_id.split(':')[1], to: same(c.value) }));
  const r = await look(env, i, channel, message); if (r.no) return sorry(r.no, fields.map(f => f.to));
  // Only what they changed. The rest may be different by now, and that's fine.
  const mine = fields.filter(f => hash(f.to) !== f.was), typed = mine.map(f => f.to);
  if (!mine.length) return say('You didn’t change anything, so the post stays as it is.');
  const was = r.texts.map(t => t.text);
  for (const f of mine) {
    const t = r.texts[f.n]; if (!f.to) return sorry('A text can’t be empty.', typed);
    if (!t || hash(same(t.text)) !== f.was) return sorry('Somebody changed this post while you were writing, so I left it alone. Open the window again to see what it says now.', typed);
    if (message === COSTS.message && (BAR.test(t.text) && !BAR.test(f.to) || t.text.startsWith(TITLE) && !f.to.startsWith(TITLE))) return sorry('I fill in the bar and the thank-you list on that page myself. Leave the line with the bar and the “Thank you” heading as they are, and change the rest.', typed);
  }
  for (const f of mine) r.texts[f.n].set(f.to);
  const now = textsOf(r.m).map(t => t.text), designed = r.m.flags & DESIGNED, long = designed ? now.join('').length - LONGEST : 0;
  if (long > 0) return sorry('That’s ' + long + ' letters too long. All the texts in this post together can have ' + LONGEST + '.', typed);
  const plain = designed ? { flags: DESIGNED, components: r.m.components } : { ...(was[0] === r.m.content || !r.m.content ? {} : { content: r.m.content }), ...(r.m.embeds && r.m.embeds.some(e => e.type === 'rich') ? { embeds: r.m.embeds.filter(e => e.type === 'rich') } : {}) };
  if (!designed && r.m.attachments && r.m.attachments.length) plain.attachments = r.m.attachments.map(a => ({ id: a.id }));
  plain.allowed_mentions = { parse: [] };
  const body = designed ? await withPictures(plain) : plain; if (!body) return sorry('I couldn’t get at the pictures in that post just now, so I left it alone. Try again in a minute.', typed);
  const done = await bot(env, 'PATCH', `/channels/${channel}/messages/${message}`, body);
  if (!done.ok) return sorry('Discord didn’t take that. The post is still the way it was.', typed);
  const who = (i.member || i).user;
  try { await env.DB.prepare('INSERT INTO smudge_edits (at, who, tag, channel, message, was, now) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(Date.now(), who.id, String(who.username || ''), channel, message, JSON.stringify(was), JSON.stringify(now)).run(); }
  catch (e) { console.error('A change to a post wasn’t written down', e); }
  return say('Done, the post says it now: https://discord.com/channels/' + SERVER + '/' + channel + '/' + message);
}

// later: answers Discord right away and does the work afterwards (discord-door.js).
export async function onEdit(env, i, later) {
  const id = idOf(i), at = id.replace(/:pick$/, ''), [, channel, message] = at.split(':');
  if (i.type === 5) return later(() => save(env, i, channel, message));
  if (i.type !== 2 && i.type !== 3) return { now: say('That doesn’t do anything.') };
  const slow = new Promise(r => setTimeout(r, WAIT, { no: 'Discord was slow just now. Try that again.' })), r = await Promise.race([look(env, i, channel, message), slow]);
  return { now: r.no ? say(r.no) : show(at, r.texts, /:pick$/.test(id) ? i.data.values || [] : null) };
}
