// Donations. People give on Ko-fi, which tells the site about every payment. PayPal, where the money lands, tells it about refunds
// and disputes. Smudge's Donate button gives each person a code to put in their Ko-fi message, so the site knows whose Discord it is.
//   functions/api/donations/[from]/[key].js   where Ko-fi and PayPal send their messages
//   functions/api/staff/donations.js          the owner's page. Nobody else sees who gave how much, staff included.
//   donors         one row for each person: their code, and whether they want to be on the thank-you list (hide: null is "didn't say")
//   gifts          one row for each payment, never deleted. cents: what came in. off: how much of it was given back. who: null until
//                  the site knows whose it is. The email address isn't kept, only a fingerprint of it, to know a second one by.
//   gift_changes   what was given back, and why. gift: null when PayPal sent one the site can't place.
//   gift_claims    somebody forgot their code and says which payment was theirs. The owner decides (match), and Smudge tells them.
//   gift_paypal    PayPal's own note of each payment, since its refunds only name that.
// Nothing happens on Discord until the owner has put the Ko-fi page in: no link, no role, no list.
import { clean } from './phone.js';
import { sameText } from './server.js';
import { say, button, plain } from './discord.js';
import { SERVER, DONOR, COSTS, bot, hasKey, tellStaff } from './discord-bot.js';
import { eastern } from './city.js';

export const VOTE = 5000, GOAL = 13100;                  // cents: what it takes to help pick the next chapter, and what a month costs
const MIN = 6e4, NEAR = 15 * MIN, LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const sql = (env, text, ...args) => env.DB.prepare(text).bind(...args);
export const dollars = c => '$' + (c % 100 ? (c / 100).toFixed(2) : c / 100);
const random = n => [...crypto.getRandomValues(new Uint8Array(n))].map(x => LETTERS[x % LETTERS.length]).join('');

/* ---------- small facts ---------- */
const fact = async (env, id) => (await sql(env, 'SELECT at, value FROM site_facts WHERE id = ?', id).first()) || {};
const setFact = (env, id, value) => sql(env, 'INSERT INTO site_facts (id, at, value) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at, value = excluded.value', id, Date.now(), value).run();
// The secret end of the two addresses. Made the first time the owner looks.
export async function giftKey(env) {
  await sql(env, "INSERT INTO site_facts (id, at, value) VALUES ('gift_key', ?, ?) ON CONFLICT (id) DO NOTHING", Date.now(), random(32)).run();
  return (await fact(env, 'gift_key')).value;
}
export async function rightKey(env, key) { const k = (await fact(env, 'gift_key')).value; return !!k && sameText(k, key) ? k : null; }
export const pageUrl = async env => (await fact(env, 'gift_page')).value || '';
// A Ko-fi page's address, however it's pasted. '' when it isn't one.
export function readPage(t) { const m = /^(?:https?:\/\/)?(?:www\.)?ko-fi\.com\/([\w-]{2,60})\/?(?:[?#].*)?$/i.exec(clean(t, 200)); return m ? 'https://ko-fi.com/' + m[1] : ''; }
export const setPage = (env, url) => setFact(env, 'gift_page', url);

async function print(key, mail) {
  const m = clean(mail, 200).toLowerCase(); if (!m.includes('@')) return null;
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key + '|' + m));
  return [...new Uint8Array(h)].slice(0, 16).map(x => x.toString(16).padStart(2, '0')).join('');
}
export function toCents(t) { const s = String(t ?? '').replace(/,/g, '').trim(); return /^\d{1,6}(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : 0; }

/* ---------- who somebody is ---------- */
export const donorOf = (env, who) => sql(env, 'SELECT * FROM donors WHERE who = ?', who).first();
export async function makeDonor(env, u) {
  for (let i = 0; i < 5; i++) {
    try {
      return await sql(env, 'INSERT INTO donors (who, name, tag, code, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (who) DO UPDATE SET name = excluded.name, tag = excluded.tag RETURNING *', u.id, u.name, u.tag || '', 'BOOK-' + random(5), Date.now()).first();
    } catch (e) { if (i === 4 || !/UNIQUE/i.test(String(e))) throw e; }
  }
}
const readCodes = t => [...new Set([...String(t || '').toUpperCase().matchAll(/BOOK[\s_–—-]*([A-Z2-9]{5})(?![A-Z0-9])/g)].map(m => 'BOOK-' + m[1]))].slice(0, 5);
const LEFT = 'g.cents - g.off';
export const givenBy = async (env, who) => (await sql(env, `SELECT COALESCE(SUM(${LEFT}), 0) AS n FROM gifts g WHERE who = ?`, who).first()).n;

/* ---------- Ko-fi ---------- */
// One payment. Sent again (Ko-fi does that when it doesn't get an answer), it's still one payment.
export async function fromKofi(env, key, p) {
  const cents = toCents(p && p.amount), ref = clean(p && p.kofi_transaction_id, 80) || clean(p && p.message_id, 80);
  if (!cents || !ref) return { bad: true };
  // The button on Ko-fi's page that sends a made-up one.
  if (/^0{8}-1111-/.test(ref) || /@example\.com$/i.test(p.email || '')) { await setFact(env, 'gift_kofi', 'test'); return { test: true }; }
  await setFact(env, 'gift_kofi', 'real');
  const now = Date.now(), said = clean(p.message, 400), currency = (clean(p.currency, 8) || 'USD').toUpperCase(), mail = await print(key, p.email), at = Math.min(now, Date.parse(p.timestamp) || now);
  let who = null, how = null;
  if (currency === 'USD') {
    const codes = readCodes(p.message), hit = codes.length ? (await sql(env, `SELECT who FROM donors WHERE code IN (${codes.map(() => '?').join(',')})`, ...codes).all()).results : [], disc = String(p.discord_userid || '');
    if (hit.length === 1) { who = hit[0].who; how = 'code'; }
    else if (!hit.length && /^\d{15,20}$/.test(disc)) { who = disc; how = 'kofi'; if (!await donorOf(env, disc)) await makeDonor(env, { id: disc, name: clean(p.discord_username, 64) || clean(p.from_name, 64) || 'Somebody', tag: clean(p.discord_username, 40).replace(/#0$/, '') }); }
    // Monthly ones have no message, so whoever gave with that email before gave this one too.
    else if (!hit.length && mail) { const b = await sql(env, 'SELECT who FROM gifts WHERE mail = ? AND who IS NOT NULL ORDER BY at DESC, id DESC LIMIT 1', mail).first(); if (b) { who = b.who; how = 'before'; } }
  }
  const r = await sql(env, `INSERT INTO gifts (src, ref, at, cents, currency, name, said, open, mail, monthly, who, how) VALUES ('kofi', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (ref) DO NOTHING RETURNING id`,
    'kofi:' + ref, at, cents, currency, clean(p.from_name, 80), said || null, p.is_public === false ? 0 : 1, mail, p.is_subscription_payment ? 1 : 0, who, how).first();
  return r ? { id: r.id, who, tell: who ? '' : '**Somebody donated and I can’t tell who.** ' + (currency === 'USD' ? 'Their code wasn’t in the message.' : 'It wasn’t in dollars.') + ' The owner can sort it out on the staff desk, under People, Donations.' } : { known: true };
}

/* ---------- PayPal ---------- */
// Asks PayPal whether it really sent this: true, false, or null when it doesn't answer.
async function reallyPaypal(text) {
  try {
    const r = await fetch('https://ipnpb.paypal.com/cgi-bin/webscr', { method: 'POST', body: 'cmd=_notify-validate&' + text, signal: AbortSignal.timeout(10000), headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'IPN-VerificationScript' } });
    const t = (await r.text()).trim(); return t === 'VERIFIED' ? true : t === 'INVALID' ? false : null;
  } catch { return null; }
}
// Which gift a PayPal payment was. Ko-fi doesn't say, so it's the same amount within a few minutes, and the same email if there is one.
async function giftFor(env, txn) {
  const p = await sql(env, 'SELECT * FROM gift_paypal WHERE txn = ?', txn).first(); if (!p) return null; if (p.gift) return p.gift;
  const near = (await sql(env, `SELECT id, mail, ABS(at - ?1) AS far FROM gifts WHERE src = 'kofi' AND cents = ?2 AND currency = ?3 AND ABS(at - ?1) <= ${NEAR} AND id NOT IN (SELECT gift FROM gift_paypal WHERE gift IS NOT NULL) ORDER BY far, id`, p.at, p.cents, p.currency).all()).results;
  let hit = p.mail && near.find(g => g.mail === p.mail);
  if (!hit && near.length === 1 && (await sql(env, `SELECT COUNT(*) AS n FROM gift_paypal WHERE gift IS NULL AND cents = ? AND currency = ? AND ABS(at - ?) <= ${2 * NEAR}`, p.cents, p.currency, p.at).first()).n === 1) hit = near[0];
  if (!hit) return null;
  await sql(env, 'UPDATE gift_paypal SET gift = ? WHERE txn = ? AND gift IS NULL', hit.id, txn).run();
  return hit.id;
}
const recount = (env, gift) => sql(env, 'UPDATE gifts SET off = MAX(0, MIN(cents, (SELECT COALESCE(SUM(c.cents), 0) FROM gift_changes c WHERE c.gift = gifts.id))) WHERE id = ? RETURNING who', gift);
// Writes a change down once, and works the gift out again. cents: how much went back (less than nothing when it came in again).
async function change(env, { ref, gift, cents, kind, by }) {
  const r = await sql(env, 'INSERT INTO gift_changes (ref, gift, at, cents, kind, by_id) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (ref) DO NOTHING RETURNING id', ref, gift || null, Date.now(), cents, kind, by || null).first();
  const g = gift ? await recount(env, gift).first() : null;
  return { new: !!r, who: g && g.who };
}
export async function fromPaypal(env, key, text) {
  const real = await reallyPaypal(text); if (real === null) return { again: true }; if (!real) return { bad: true };
  const f = new URLSearchParams(text), get = k => clean(f.get(k), 120), txn = get('txn_id'), parent = get('parent_txn_id'), state = get('payment_status'), type = get('txn_type');
  await setFact(env, 'gift_paypal', 'real');
  const gross = get('mc_gross'), cents = toCents(gross.replace(/^-/, '')), currency = get('mc_currency').toUpperCase() || 'USD', mail = await print(key, f.get('payer_email'));
  if (type === 'new_case') {
    const gift = txn && await giftFor(env, txn), r = await change(env, { ref: 'paypal:case:' + (get('case_id') || txn), gift, cents: 0, kind: 'case' });
    return { who: null, tell: r.new ? '**Somebody opened a dispute on PayPal** about a payment. It has to be answered there before a deadline, so the owner should look soon.' : '' };
  }
  if (state === 'Completed' && txn && !parent && cents && !gross.startsWith('-')) {
    await sql(env, 'INSERT INTO gift_paypal (txn, at, cents, currency, mail) VALUES (?, ?, ?, ?, ?) ON CONFLICT (txn) DO NOTHING', txn, Date.parse(get('payment_date')) || Date.now(), cents, currency, mail).run();
    return {};
  }
  const kind = { Refunded: 'refund', Reversed: 'reversal', Canceled_Reversal: 'won' }[state]; if (!kind || !txn) return {};
  let gift = parent ? await giftFor(env, parent) : null;
  // A payment from before PayPal was set up to tell the site: the only one from that email it can be.
  if (!gift && kind !== 'won' && mail && cents) { const m = (await sql(env, `SELECT id FROM gifts g WHERE mail = ? AND currency = ? AND ${LEFT} >= ? LIMIT 2`, mail, currency, cents).all()).results; if (m.length === 1) gift = m[0].id; }
  // A dispute that was won gives back what it took, whatever PayPal calls the amount.
  const took = kind === 'won' ? gift ? (await sql(env, "SELECT COALESCE(SUM(cents), 0) AS n FROM gift_changes WHERE gift = ? AND kind IN ('reversal', 'won') AND ref <> ?", gift, 'paypal:' + txn + ':' + state).first()).n : 0 : 0;
  const r = await change(env, { ref: 'paypal:' + txn + ':' + state, gift, cents: kind === 'won' ? -took : cents, kind });
  return { who: r.who, tell: !r.new ? '' : gift ? { refund: '**A donation was refunded.** I took it off.', reversal: '**PayPal took a donation back**, after a dispute or something like it. I took it off.', won: '**A dispute was settled in our favor.** That donation counts again.' }[kind] :
    '**PayPal gave some money back and I can’t tell whose it was.** The owner can sort it out on the staff desk, under People, Donations.' };
}

/* ---------- on Discord ---------- */
// Who gets the role. Somebody who only gave privately doesn't, until they say what they want: a role is there for everybody to see.
const WANT = `EXISTS (SELECT 1 FROM gifts g WHERE g.who = d.who AND ${LEFT} > 0 AND (g.open = 1 OR d.hide IS NOT NULL))`;
// The role for whoever has given something. again: even if the site thinks they have it already (they may have left and come back).
export async function settle(env, who, again) {
  if (!/^\d{15,20}$/.test(who || '') || !hasKey(env) || !await pageUrl(env)) return;
  const d = await sql(env, `SELECT d.*, ${WANT} AS want FROM donors d WHERE d.who = ?`, who).first(); if (!d) return;
  const want = d.want; if (d.role === want && !(again && want)) return;
  const r = await bot(env, want ? 'PUT' : 'DELETE', `/guilds/${SERVER}/members/${who}/roles/${DONOR}`, null, want ? 'Donated' : 'Their donation was given back');
  // Somebody who isn't in the server (404) gets it when they're back and press Donate.
  await sql(env, 'UPDATE donors SET role = ?, role_at = ? WHERE who = ?', r.ok ? want : d.role, Date.now(), who).run();
}
// Everybody to thank, the newest donation first. A private one doesn't put anybody there unless they said yes themselves.
export async function thanked(env) {
  const { results } = await env.DB.prepare(`SELECT d.name, MAX(g.at) AS at, MAX(g.id) AS id FROM donors d JOIN gifts g ON g.who = d.who WHERE ${LEFT} > 0 AND (d.hide = 0 OR (d.hide IS NULL AND g.open = 1)) GROUP BY d.who ORDER BY at DESC, id DESC LIMIT 1000`).all();
  return results.map(r => r.name);
}
const month = at => { const e = eastern(at); return e.y + '-' + e.m; }, MONTH = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'long' });
export async function thisMonth(env, now = Date.now()) {
  const { results } = await sql(env, `SELECT at, ${LEFT} AS n FROM gifts g WHERE at > ? AND currency = 'USD' AND ${LEFT} > 0`, now - 32 * 864e5).all();
  return results.filter(r => month(r.at) === month(now)).reduce((n, r) => n + r.n, 0);
}
// In tenths and without the sum. Next to a list of names, the exact sum would tell everybody what the newest one gave.
export function barText(cents, now = Date.now()) {
  const tenths = cents <= 0 ? 0 : cents >= GOAL ? 10 : Math.min(9, Math.max(1, Math.round(cents / GOAL * 10))), of = dollars(GOAL) + ' for ' + MONTH.format(now);
  return '▰'.repeat(tenths) + '▱'.repeat(10 - tenths) + ' **' + (tenths === 10 ? 'All of ' + of + ' is covered' : tenths ? 'About ' + tenths * 10 + '% of ' + of : 'Nothing yet toward ' + of) + '**';
}
export function listText(names, room = 1700) {
  if (!names.length) return 'No names yet.';
  let t = '', n = 0; for (const x of names) { const next = (n ? ' · ' : '') + plain(x); if (t.length + next.length > room) break; t += next; n++; }
  return t + (n < names.length ? ' · and ' + (names.length - n) + ' more' : '');
}
const TITLE = '### Thank you to everyone who’s donated\n', BAR = /[▰▱]{10} \*\*[^*\n]*\*\*/;
// The page with the costs is written on this PC (page.ps1). The site changes two things in it: the bar and the names.
const fill = (parts, bar, names) => (parts || []).map(p => p.components ? { ...p, components: fill(p.components, bar, names) } : typeof p.content !== 'string' ? p :
  p.content.startsWith(TITLE) ? { ...p, content: TITLE + names + (/\n\n-# [^]*$/.exec(p.content) || [''])[0] } : { ...p, content: p.content.replace(BAR, () => bar) });
export async function showThanks(env, now = Date.now(), again) {
  if (!hasKey(env) || !await pageUrl(env)) return null;
  const bar = barText(await thisMonth(env, now), now), names = listText(await thanked(env)), want = bar + '\n' + names;
  if (!again && (await fact(env, 'gift_shown')).value === want) return false;
  const at = `/channels/${COSTS.channel}/messages/${COSTS.message}`, old = await bot(env, 'GET', at); if (!old.ok) return null;
  const parts = fill(old.data.components, bar, names);
  if (JSON.stringify(parts) !== JSON.stringify(old.data.components) && !(await bot(env, 'PATCH', at, { flags: 32768, components: parts, allowed_mentions: { parse: [] } })).ok) return null;
  await setFact(env, 'gift_shown', want);
  return true;
}
// After something changed. What doesn't get through now is tried again by minding().
export async function after(env, who, tell) {
  if (tell) await tellStaff(env, tell);
  if (who) await settle(env, who);
  await showThanks(env);
}
// On a call the game makes every minute or so: a new month, a role or a list that didn't get through.
// due() says yes once every ten minutes. That call then leaves the city alone (off.js): a visit may make 50 database calls, no more.
export const due = async (env, now = Date.now()) => hasKey(env) && (await sql(env, `INSERT INTO site_facts (id, at) SELECT 'gift_look', ?1 WHERE EXISTS (SELECT 1 FROM site_facts WHERE id = 'gift_page' AND value <> '')
  ON CONFLICT (id) DO UPDATE SET at = excluded.at WHERE at <= ?1 - 600000`, now).run()).meta.changes > 0;
export async function minding(env, now = Date.now()) {
  const { results } = await sql(env, `SELECT d.who FROM donors d WHERE COALESCE(d.role_at, 0) < ? AND d.role <> ${WANT} AND d.who GLOB '[0-9]*' ORDER BY d.role_at LIMIT 5`, now - 6 * 36e5).all();
  for (const r of results) await settle(env, r.who);
  await showThanks(env, now);
  return results.length;
}
export function mindGifts(ctx) { if (ctx.waitUntil) ctx.waitUntil(minding(ctx.env).catch(e => console.error('Looking after the donations went wrong', e))); }

// Somebody pressed Donate, or whether they want to be on the list. Only they see the answer.
export async function onGive(env, u, i) {
  const what = i.data.custom_id, page = await pageUrl(env);
  if (!page) return { now: say('Donations aren’t open yet. Thank you for wanting to help!') };
  if (what === 'give:forgot') return { now: claimForm };
  await makeDonor(env, u);
  if (what === 'give:hide' || what === 'give:show') await sql(env, 'UPDATE donors SET hide = ? WHERE who = ?', what === 'give:hide' ? 1 : 0, u.id).run();
  const d = await sql(env, `SELECT d.*, ${WANT} AS want FROM donors d WHERE d.who = ?`, u.id).first(), sum = await givenBy(env, u.id), off = d.hide === 1, quiet = sum > 0 && !d.want;
  const text = 'Thank you for helping out! Put this code in the message when you donate, so I know it’s you:\n# ' + d.code + '\n' +
    (sum > 0 ? 'You’ve given **' + dollars(sum) + '** so far. Only you and the owner can see that.\n' + (sum >= VOTE ? 'That’s enough to help pick the next chapter when the time comes.' : 'With ' + dollars(VOTE) + ' in total you get to help pick the next chapter.') + '\n' : 'The code stays the same every time.\n') +
    (quiet ? 'You gave privately, so I haven’t put your name on the thank-you list or given you the donor role. Pick one below if you’d like the role.' : off ? 'Your name isn’t on the thank-you list.' : 'Your name goes on the thank-you list, without the amount.') + '\n-# Donations only pay for the server and never give you an advantage in the game. We keep what you gave and when next to your Discord name.';
  const r = say(text, [{ type: 2, style: 5, label: 'Open Ko-fi', url: page }, ...(off || quiet ? [button('Put me on the list', 'give:show')] : []), ...(off ? [] : [button('Keep me off the list', 'give:hide')]), button('I forgot the code', 'give:forgot')], what === 'give' ? 4 : 7);
  const back = !!d.want && !(i.member.roles || []).includes(DONOR);
  return { now: r, ...(what !== 'give' || back ? { later: async () => { if (back) await settle(env, u.id, true); if (what !== 'give') await showThanks(env); } } : {}) };
}

/* ---------- a donation without the code ---------- */
const ask = (label, id, max, description) => ({ type: 18, label, description, component: { type: 4, custom_id: id, style: 1, min_length: 1, max_length: max, required: true } });
const claimForm = { type: 9, data: { custom_id: 'give:claim', title: 'I forgot the code', components: [
  ask('What name did you use on Ko-fi?', 'name', 80, 'The name you typed in when you donated.'), ask('How much did you give?', 'amount', 20, 'Only you and the owner can see this.'), ask('What day was it?', 'day', 60, 'About is fine, like yesterday or December 23.')] } };
export async function onClaim(env, u, i) {
  const f = Object.fromEntries((i.data.components || []).map(c => c.component || {}).map(c => [c.custom_id, c.value])), name = clean(f.name, 80), amount = clean(f.amount, 20), day = clean(f.day, 60);
  if (!name || !amount || !day) return { now: say('Fill in all three, so we can find it.', [button('Try again', 'give:forgot', 1)]) };
  await makeDonor(env, u);
  // Sent again, it's the same request with the newer answers, and staff aren't told twice.
  const had = await sql(env, 'UPDATE gift_claims SET name = ?, amount = ?, day = ? WHERE who = ? AND done IS NULL', name, amount, day, u.id).run();
  const r = had.meta.changes ? null : await sql(env, 'INSERT INTO gift_claims (who, at, name, amount, day) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', u.id, Date.now(), name, amount, day).run();
  return { now: say('Got it, thank you! The owner will look for it and add it to your name. I’ll send you a message when that’s done. If something’s unclear, staff will ask you.', [button('Get help', 'help')]),
    ...(r && r.meta.changes ? { later: () => tellStaff(env, '**Somebody donated without their code** and told me which one was theirs. The owner can add it on the staff desk, under People, Donations.') } : {}) };
}
// Closes a request once that person has their donation, and gives back who to tell.
const answered = async (env, who) => (await sql(env, 'UPDATE gift_claims SET done = 1 WHERE who = ? AND done IS NULL', who).run()).meta.changes ? who : null;
export async function tellFound(env, who) {
  const dm = await bot(env, 'POST', '/users/@me/channels', { recipient_id: who });
  if (dm.ok) await bot(env, 'POST', `/channels/${dm.data.id}/messages`, { content: 'We found your donation to Anthology, and it’s under your name now. Thank you for helping out!' });
}

/* ---------- the owner's page ---------- */
export async function overview(env, origin) {
  const key = await giftKey(env), now = Date.now(), all = (await env.DB.batch([
    env.DB.prepare("SELECT id, at, value FROM site_facts WHERE id IN ('gift_page', 'gift_kofi', 'gift_paypal')"),
    env.DB.prepare(`SELECT d.who, d.name, d.tag, d.code, d.hide, COALESCE(d.hide = 0, MAX(g.open = 1 AND ${LEFT} > 0)) AS listed, d.role, COUNT(g.id) AS n, COALESCE(SUM(${LEFT}), 0) AS cents, MAX(g.at) AS at FROM donors d JOIN gifts g ON g.who = d.who GROUP BY d.who ORDER BY at DESC LIMIT 1000`),
    env.DB.prepare(`SELECT g.id, g.src, g.at, g.cents, g.off, g.currency, g.name, g.said, g.monthly, g.how, g.who, d.name AS donor, (SELECT GROUP_CONCAT(DISTINCT kind) FROM gift_changes c WHERE c.gift = g.id) AS kinds, (SELECT COALESCE(SUM(cents), 0) FROM gift_changes c WHERE c.gift = g.id AND kind = 'hand') AS mine
      FROM gifts g LEFT JOIN donors d ON d.who = g.who ORDER BY (g.who IS NULL AND ${LEFT} > 0) DESC, g.at DESC, g.id DESC LIMIT 300`),
    env.DB.prepare('SELECT id, at, cents, kind FROM gift_changes WHERE gift IS NULL AND done IS NULL ORDER BY id DESC LIMIT 50'),
    env.DB.prepare(`SELECT who, name, tag FROM donors UNION SELECT discord, name, tag FROM discord_people WHERE discord NOT IN (SELECT who FROM donors) UNION SELECT discord, name, tag FROM discord_links WHERE state = 'yes' AND discord NOT IN (SELECT who FROM donors) AND discord NOT IN (SELECT discord FROM discord_people) ORDER BY name LIMIT 2000`),
    env.DB.prepare(`SELECT COALESCE(SUM(${LEFT}), 0) AS n FROM gifts g WHERE currency = 'USD'`),
    env.DB.prepare('SELECT c.id, c.who, c.at, c.name, c.amount, c.day, d.name AS donor, d.tag FROM gift_claims c JOIN donors d ON d.who = c.who WHERE c.done IS NULL ORDER BY c.id LIMIT 100')
  ])).map(r => r.results), f = Object.fromEntries(all[0].map(r => [r.id, r]));
  return { page: (f.gift_page || {}).value || '', key: hasKey(env), addresses: { kofi: origin + '/api/donations/kofi/' + key, paypal: origin + '/api/donations/paypal/' + key }, heard: { kofi: f.gift_kofi ? { at: f.gift_kofi.at, test: f.gift_kofi.value === 'test' } : null, paypal: f.gift_paypal ? { at: f.gift_paypal.at } : null },
    vote: VOTE, goal: GOAL, month: await thisMonth(env, now), total: all[5][0].n, donors: all[1], gifts: all[2], loose: all[3], people: all[4], claims: all[6] };
}
export const waiting = async env => (await env.DB.prepare(`SELECT (SELECT COUNT(*) FROM gifts g WHERE who IS NULL AND ${LEFT} > 0) + (SELECT COUNT(*) FROM gift_changes WHERE gift IS NULL AND done IS NULL) + (SELECT COUNT(*) FROM gift_claims WHERE done IS NULL) AS n, (SELECT COUNT(DISTINCT who) FROM gifts g WHERE ${LEFT} > 0) AS donors`).first());

const no = (status, error) => ({ status, error });
async function somebody(env, who) {
  const d = await donorOf(env, who); if (d) return d;
  const p = await sql(env, "SELECT name, tag FROM discord_people WHERE discord = ?1 UNION ALL SELECT name, tag FROM discord_links WHERE discord = ?1 AND state = 'yes' LIMIT 1", who).first();
  return p ? makeDonor(env, { id: who, ...p }) : null;
}
// Says whose a payment is, or (who: '') that nobody's sure any more. 'none' is somebody who isn't on Discord: they go by their Ko-fi name.
export async function match(env, id, who) {
  const g = await sql(env, 'SELECT * FROM gifts WHERE id = ?', id).first(); if (!g) return no(404, 'That payment isn’t there any more.');
  if (g.currency !== 'USD') return no(409, 'That one isn’t in dollars. Take it off, then add it by hand in dollars.');
  const d = who === 'none' ? await makeDonor(env, { id: 'off:' + (g.mail || g.id), name: g.name || 'Somebody', tag: '' }) : who ? await somebody(env, who) : null;
  if (who && !d) return no(404, 'I don’t know that person.');
  await sql(env, 'UPDATE gifts SET who = ?, how = ? WHERE id = ?', d ? d.who : null, d ? 'hand' : null, id).run();
  return { did: d ? 'matched a donation to ' + d.name : 'took a name off a donation', who: [g.who, d && d.who], found: d ? await answered(env, d.who) : null };
}
// By hand: all that's left of a payment off, or what was taken off by hand back on.
export async function takeOff(env, by, id, off) {
  const g = await sql(env, "SELECT *, (SELECT COALESCE(SUM(cents), 0) FROM gift_changes WHERE gift = gifts.id AND kind = 'hand') AS mine FROM gifts WHERE id = ?", id).first(); if (!g) return no(404, 'That payment isn’t there any more.');
  const cents = off ? g.cents - g.off : -g.mine; if (off ? cents <= 0 : cents >= 0) return no(409, 'That was already done.');
  // The number of changes so far is in the reference, so pressing twice at once takes it off once.
  const n = (await sql(env, 'SELECT COUNT(*) AS n FROM gift_changes WHERE gift = ?', id).first()).n;
  const r = await change(env, { ref: 'hand:' + id + ':' + n, gift: id, cents, kind: 'hand', by });
  return { did: !r.new ? '' : (off ? 'took a donation off' : 'put a donation back') + (g.who ? ' for ' + ((await donorOf(env, g.who)) || {}).name : ''), who: [g.who] };
}
export async function addByHand(env, by, who, amount, once) {
  const cents = toCents(String(amount ?? '').replace(/^\s*\$/, '')), d = who && await somebody(env, who); if (!d) return no(404, 'Pick who gave it.'); if (!cents) return no(400, 'Write the amount like 10 or 12.50.');
  const r = await sql(env, "INSERT INTO gifts (src, ref, at, cents, currency, name, open, who, how) VALUES ('hand', ?, ?, ?, 'USD', ?, 1, ?, 'hand') ON CONFLICT (ref) DO NOTHING", 'hand:' + (clean(once, 40) || crypto.randomUUID()), Date.now(), cents, d.name, d.who).run();
  return { did: r.meta.changes ? 'added a donation by hand for ' + d.name : '', who: [d.who], found: await answered(env, d.who) };
}
// Nothing to add for this one. Smudge doesn't tell them, so the owner or staff should.
export async function dropClaim(env, id) {
  const r = await sql(env, 'UPDATE gift_claims SET done = 1 WHERE id = ? AND done IS NULL', id).run();
  return r.meta.changes ? { did: 'closed a request about a forgotten donation code', who: [] } : no(404, 'That was already done.');
}
export async function sorted(env, id) {
  const r = await sql(env, 'UPDATE gift_changes SET done = 1 WHERE id = ? AND gift IS NULL AND done IS NULL', id).run();
  return r.meta.changes ? { did: 'sorted out money PayPal gave back', who: [] } : no(404, 'That was already done.');
}
export async function listing(env, who, on) {
  const r = await sql(env, 'UPDATE donors SET hide = ? WHERE who = ? RETURNING name', on ? 0 : 1, who).first();
  return r ? { did: (on ? 'put ' + r.name + ' on the thank-you list' : 'took ' + r.name + ' off the thank-you list'), who: [] } : no(404, 'I don’t know that person.');
}
