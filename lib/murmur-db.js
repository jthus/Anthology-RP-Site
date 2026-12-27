// Accounts on Murmur. A character opens the app, accepts the rules and picks a username. From then on that's all anybody on Murmur sees of them.
// Which character is behind a name is for staff only, so an account has an id of its own ("m:..."), and posts, likes and follows go by that.
// A phone shows this once the game says it knows the two new screens (murmur: 1). Until every game does, posts from before the accounts
// (`who` is a character's id) and posts from accounts are kept apart: a phone only ever shows one kind.
import { newId } from './server.js';
import { CITY, clean, nameHit } from './phone.js';

const sql = (env, text, ...args) => env.DB.prepare(text).bind(...args);
const no = (error, status = 409) => ({ error, status });
export const isAccount = who => String(who).startsWith('m:');
export const NOT_YET = 'm:0';                       // stands in for somebody without an account. Nobody has this id.

// The owner's text (2026-12-26).
export const RULES = [
  'You can be mean here. Your character can insult people, argue and pick fights.',
  'No slurs. Not as a joke, and not in character.',
  'Nothing obscene.',
  'Keep it between characters. Never go after the person who plays one.',
  'Staff can see who’s behind every name. They take posts down and close accounts that break these rules.'
];
const MIN = 3, MAX = 20, TAKEN = ['noname', 'emergency', 'staff', 'admin', 'anthology', 'murmur', 'mod', 'moderator', 'owner', 'smudge'];

/* ---------- the two screens before the account ---------- */
export const rules = me => ({ screen: { screen: 'rules', title: 'Murmur rules', sub: '' },
  rows: RULES.map((r, i) => ({ t: 'O', row: 'rule', value: i + 1, label: r })).concat(me.acc ? [] : { t: 'G', id: 'accept', label: 'I accept', value: 1 }) });
export const username = () => ({ screen: { screen: 'username', title: 'Pick a username', sub: 'This is all people on Murmur see of you. Nobody sees which character it is, and you can’t change it later.' },
  rows: [{ t: 'G', id: 'min', label: 'Letters', value: MIN, shown: String(MIN) }, { t: 'G', id: 'max', label: 'Letters', value: MAX, shown: String(MAX) }] });

/* ---------- making one ---------- */
export async function accept(env, me, b, now) {
  if (!me.acc) {
    await sql(env, 'INSERT OR IGNORE INTO murmur_accounts (id, char_id, steamid, accepted_at) VALUES (?, ?, ?, ?)', 'm:' + newId(), me.id, me.sid, now).run();
    me.acc = await sql(env, 'SELECT id, name, bio FROM murmur_accounts WHERE char_id = ?', me.id).first();
  }
  return { go: { screen: 'username' } };
}
// What they typed as a username, or why it won't do. Capitals don't count.
export function readName(typed, words) {
  const name = clean(typed, 60).normalize('NFKC').toLowerCase().replace(/^@/, '');
  if (!name) return { bad: 'Type a username first.' };
  if (/[^a-z0-9._]/.test(name)) return { bad: 'Only letters from a to z, digits, dots and underscores work.' };
  if (name.length < MIN || name.length > MAX) return { bad: 'A username has ' + MIN + ' to ' + MAX + ' letters.' };
  if (/^\.|\.$|\.\./.test(name)) return { bad: 'A dot can’t be first or last, and there can’t be two in a row.' };
  if (!/[a-z]/.test(name)) return { bad: 'Put at least one letter in it.' };
  if (nameHit(words, name)) return { bad: 'That username isn’t allowed. Pick another one.' };
  return TAKEN.includes(name) || Object.values(CITY).some(c => c.handle === name) ? { bad: taken(name) } : { name };
}
const taken = name => '“' + name + '” is taken. Pick another one.';
// Every name anybody ever had stays in murmur_names, so none is free again. `from`: the name it replaces, when staff give another one.
async function claim(env, id, name, from, now) {
  const at = from ? 'name = ?' : 'name IS NULL', a = from ? [from] : [];
  const r = await env.DB.batch([
    sql(env, `INSERT OR IGNORE INTO murmur_names (name, account, at) SELECT ?, id, ? FROM murmur_accounts WHERE id = ? AND ${at}`, name, now, id, ...a),
    sql(env, `UPDATE murmur_accounts SET name = ?1, made_at = COALESCE(made_at, ?2) WHERE id = ?3 AND ${at.replace('?', '?4')} AND EXISTS (SELECT 1 FROM murmur_names WHERE name = ?1 AND account = ?3)`, name, now, id, ...a),
    // Everyone starts out following City Wire.
    sql(env, "INSERT OR IGNORE INTO phone_marks (owner, kind, target, at) SELECT id, 'follow', 'city:wire', ? FROM murmur_accounts WHERE id = ? AND made_at = ?", now, id, now)
  ]);
  return r[1].meta.changes > 0;
}
const wordsOf = async env => (await env.DB.prepare('SELECT word FROM phone_words').all()).results.map(w => w.word);
export async function pickName(env, me, b, now) {
  if (!me.acc) return { go: { screen: 'rules' } };
  if (me.acc.name) return no('You already have a username: ' + me.acc.name + '.');
  const r = readName(b.name, await wordsOf(env)); if (r.bad) return no(r.bad, 400);
  if (!await claim(env, me.acc.id, r.name, '', now)) {
    // Sent twice, or somebody was faster.
    me.acc = await sql(env, 'SELECT id, name, bio FROM murmur_accounts WHERE id = ?', me.acc.id).first();
    return me.acc.name ? { go: { screen: 'feed' } } : no(taken(r.name));
  }
  me.acc = { ...me.acc, name: r.name };
  return { go: { screen: 'feed' } };
}
// Staff give somebody another username. Their posts go with it. `sid`'s newest character is the one that counts.
export async function giveName(env, sid, typed, now) {
  const a = await sql(env, 'SELECT a.id, a.name FROM murmur_accounts a JOIN phones f ON f.char_id = a.char_id WHERE f.steamid = ? AND a.name IS NOT NULL ORDER BY f.created_at DESC LIMIT 1', sid).first();
  if (!a) return no('They don’t have a username yet.', 404);
  const r = readName(typed, await wordsOf(env)); if (r.bad) return no(r.bad, 400);
  return await claim(env, a.id, r.name, a.name, now) ? { was: a.name, name: r.name } : no(taken(r.name));
}
