// Writes down what people did (lib/deeds.js reads it off a fight or a roll) and looks it up for the staff desk. Only staff get to
// see any of it. A fight or a roll is written down as soon as it's over; whatever was missed is caught up on when staff open the page.
import { KINDS, ofFight, ofRoll, ofScene, say } from './deeds.js';

const V = 2;                          // raise it when lib/deeds.js learns to see more: then every old fight and roll is read again
const FIGHTS = 3, ROLLS = 40;         // how much of what was missed is read in one go
const PAGE = 60, ALL = 500;
const ROLL = "kind IN ('heal', 'treat', 'mind', 'fall', 'breath', 'ashore')";      // the ones that do something to somebody
const parse = t => { try { return JSON.parse(t) || {}; } catch { return {}; } };
const marks = n => Array(n).fill('?').join(', ');
const ask = env => (text, ...args) => env.DB.prepare(text).bind(...args);

/* ---------- writing down ---------- */
const COLS = ['mark', 'char_id', 'at', 'kind', 'n', 'to_id', 'battle_id', 'seen', 'hidden', 'off', 'data', 'v'];
const cell = (d, c) => c === 'data' ? JSON.stringify(d.data) : c === 'v' ? V : typeof d[c] === 'boolean' ? Number(d[c]) : d[c] ?? null;
// A deed that's on the list already is brought up to date. What staff crossed out stays crossed out.
function put(env, list) {
  const out = [], each = 8;           // rows in one go: twelve values each, and the database takes a hundred
  for (let i = 0; i < list.length; i += each) {
    const part = list.slice(i, i + each);
    out.push(ask(env)(`INSERT INTO deeds (${COLS.join(', ')}) VALUES ${part.map(() => '(' + marks(COLS.length) + ')').join(', ')}
      ON CONFLICT(mark) DO UPDATE SET ${COLS.slice(2).map(c => c + ' = excluded.' + c).join(', ')}`, ...part.flatMap(d => COLS.map(c => cell(d, c)))));
  }
  return out;
}

// st: the fight that just ended. Without it, a few that nobody has read yet, newest first.
export async function fromFights(env, st) {
  const q = ask(env);
  const fights = st ? [{ id: st.id, st }] : ((await q(`SELECT id, state FROM battles WHERE id IN (SELECT id FROM battles WHERE status = 'ended' AND deeds < ? ORDER BY ended_at DESC LIMIT ?)`, V, FIGHTS).all()).results || []).map(r => ({ id: r.id, st: parse(r.state) }));
  if (!fights.length) return;
  const events = {}, { results } = await q(`SELECT battle_id, at, data FROM battle_events WHERE battle_id IN (${marks(fights.length)}) ORDER BY battle_id, seq`, ...fights.map(f => f.id)).all();
  for (const e of results || []) (events[e.battle_id] = events[e.battle_id] || []).push({ at: e.at || 0, data: parse(e.data) });
  const list = fights.flatMap(f => {
    let l = []; try { l = ofFight({ ...f.st, id: f.id }, events[f.id] || []); } catch (e) { console.error('Fight ' + f.id + ' couldn’t be read for what people did in it', e); }
    // (What a new reading doesn't find any more goes, unless staff had something to say about it.)
    return [...put(env, l.map(d => ({ ...d, battle_id: f.id }))), q('DELETE FROM deeds WHERE battle_id = ? AND v < ? AND notes IS NULL', f.id, V), q('UPDATE battles SET deeds = ? WHERE id = ?', V, f.id)];
  });
  await env.DB.batch(list);
}
// What people did in a scene that was over without a fight: the statements, so they're saved in the same step as the scene.
export const fromScene = (env, s, who) => put(env, who.map(w => ofScene(s, w)));
// What was done outside a fight, newest first.
export async function fromRolls(env) {
  const q = ask(env), rows = (await q(`SELECT id, at, kind, char_id, target_id, data FROM hero_rolls WHERE ${ROLL} AND deeds < ? ORDER BY at DESC LIMIT ?`, V, ROLLS).all()).results || [];
  if (!rows.length) return;
  const got = [], none = [];
  for (const r of rows) { let d = null; try { d = ofRoll(r); } catch (e) { console.error('Roll ' + r.id + ' couldn’t be read for what somebody did', e); } if (d) got.push(d); else none.push('r:' + r.id); }
  await env.DB.batch([
    ...put(env, got), ...(none.length ? [q(`DELETE FROM deeds WHERE mark IN (${marks(none.length)}) AND notes IS NULL`, ...none)] : []),
    // (Not if somebody rolled it again meanwhile: then it has more to tell.)
    ...rows.map(r => q('UPDATE hero_rolls SET deeds = ? WHERE id = ? AND data = ?', V, r.id, r.data))
  ]);
}
// Reads a little of what was missed. The answer: how much is left.
export async function catchUp(env) {
  try { await fromRolls(env); await fromFights(env); } catch (e) { console.error('What people did couldn’t be caught up on', e); }
  return (await ask(env)(`SELECT (SELECT COUNT(*) FROM battles WHERE status = 'ended' AND deeds < ?) + (SELECT COUNT(*) FROM hero_rolls WHERE ${ROLL} AND deeds < ?) AS n`, V, V).first()).n;
}

/* ---------- looking up ---------- */
const WHO = `SELECT c.id, c.name, c.steamid, c.status, p.name AS owner, (SELECT tag FROM discord_links WHERE steamid = c.steamid AND state = 'yes') AS discord`;
// Everybody in play and everybody who was, whoever did something last first.
export async function people(env) {
  const { results } = await ask(env)(`SELECT * FROM (${WHO}, (SELECT d.at FROM deeds d WHERE d.char_id = c.id ORDER BY d.at DESC LIMIT 1) AS last
    FROM characters c LEFT JOIN players p ON p.steamid = c.steamid) WHERE last IS NOT NULL OR status IN ('approved', 'retired', 'dead') ORDER BY last DESC, name LIMIT ?`, ALL).all();
  return results || [];
}

// The other player's character a deed was done to, as they are now. Only staff can say that a fight killed somebody.
const ONE = `SELECT d.*, t.name AS to_name, t.status AS to_status, json_extract(t.fight_death, '$.battle') AS to_fight, s.name AS struck_name
  FROM deeds d LEFT JOIN characters t ON t.id = d.to_id LEFT JOIN players s ON s.steamid = d.struck_by`;
function shape(r, owner) {
  const same = r.to_fight && r.to_fight === r.battle_id, to = r.to_name ? { name: r.to_name, died: !!same && r.to_status === 'dead', waiting: !!same && !['dead', 'retired'].includes(r.to_status) } : null;
  return {
    id: r.id, at: r.at, kind: r.kind, n: r.n, text: say({ kind: r.kind, n: r.n, data: parse(r.data) }, to), fight: r.battle_id, seen: r.seen, hidden: !!r.hidden, off: !!r.off,
    struck: r.struck_at ? { at: r.struck_at, by: r.struck_by, name: r.struck_name, own: r.struck_by === owner, why: r.struck_why } : null
  };
}
// How much of each kind there is. Not what was crossed out or called off, and not a killing staff haven't confirmed.
const COUNT = `SELECT d.kind, COUNT(*) AS rows, SUM(d.struck_at IS NOT NULL) AS struck, SUM(CASE WHEN d.struck_at IS NOT NULL OR d.off = 1 THEN 0
    WHEN d.kind = 'killed' AND d.to_id IS NOT NULL AND NOT (COALESCE(t.status, '') = 'dead' AND COALESCE(json_extract(t.fight_death, '$.battle'), '') = d.battle_id) THEN 0 ELSE d.n END) AS n
  FROM deeds d LEFT JOIN characters t ON t.id = d.to_id WHERE d.char_id = ? GROUP BY d.kind`;
function counts(rows) {
  const by = Object.fromEntries((rows || []).map(r => [r.kind, r])), sum = k => (rows || []).reduce((s, r) => s + (r[k] || 0), 0);
  return { all: sum('rows'), struck: sum('struck'), kinds: Object.keys(KINDS).filter(k => by[k]).map(k => ({ kind: k, label: KINDS[k], n: by[k].n || 0 })) };
}

// One person. show: only that kind, or "struck" for what was crossed out. from: where the page before ended.
export async function person(env, id, { show, from } = {}) {
  const q = ask(env), [at, last] = String(from || '').split('.').map(Number), old = at > 0 && last > 0;
  const where = 'd.char_id = ?' + (show === 'struck' ? ' AND d.struck_at IS NOT NULL' : KINDS[show] ? ' AND d.kind = ?' : '') + (old ? ' AND (d.at, d.id) < (?, ?)' : '');
  const [who, by, skills, rows] = (await env.DB.batch([
    q(`${WHO} FROM characters c LEFT JOIN players p ON p.steamid = c.steamid WHERE c.id = ?`, id), q(COUNT, id),
    q("SELECT json_extract(data, '$.name') AS name, COUNT(*) AS n FROM hero_rolls WHERE char_id = ? AND kind = 'skill' GROUP BY 1 ORDER BY 2 DESC, 1", id),
    q(`${ONE} WHERE ${where} ORDER BY d.at DESC, d.id DESC LIMIT ?`, id, ...(show !== 'struck' && KINDS[show] ? [show] : []), ...(old ? [at, last] : []), PAGE + 1)
  ])).map(r => r.results || []);
  if (!who[0]) return null;
  const page = rows.slice(0, PAGE), end = page[page.length - 1];
  return { person: who[0], counts: counts(by), skills, deeds: page.map(r => shape(r, who[0].steamid)), fights: await about(env, id, [...new Set(page.map(r => r.battle_id).filter(Boolean))]), next: rows.length > PAGE ? end.at + '.' + end.id : null };
}
// The fights those deeds were in: what it was, when and where, who else was in it and how many bystanders.
async function about(env, id, ids) {
  if (!ids.length) return {};
  const q = ask(env), [fights, others] = (await env.DB.batch([
    q(`SELECT b.id, b.name, b.source, b.result, b.tally, b.created_at, b.zone, z.name AS place, z.district FROM battles b LEFT JOIN zones z ON z.id = b.zone WHERE b.id IN (${marks(ids.length)})`, ...ids),
    q(`SELECT w.battle_id, c.id, c.name FROM battle_players w JOIN characters c ON c.id = w.char_id WHERE w.battle_id IN (${marks(ids.length)}) AND w.char_id <> ? ORDER BY w.joined_at, c.name`, ...ids, id)
  ])).map(r => r.results || []);
  return Object.fromEntries(fights.map(b => {
    const t = parse(b.tally), hurt = (t.hurt || 0) + (t.attacked || 0);
    return [b.id, { name: b.name || '', source: b.source, result: b.result, at: b.created_at, place: b.place || b.zone || '', district: b.district || '', crowd: (t.safe || 0) + (t.clear || 0) + hurt, hurt, others: others.filter(o => o.battle_id === b.id).map(o => ({ id: o.id, name: o.name })) }];
  }));
}

// Staff cross a deed out (on), or put it back. all: everything that character did in the same fight. by: the staff member.
// who: whose deeds they are. changed: how many it was, because some of them can have been crossed out before.
export async function cross(env, by, { id, on, why, all }) {
  const q = ask(env), now = Date.now(), row = await q('SELECT d.id, d.char_id, d.battle_id, c.steamid, c.name FROM deeds d JOIN characters c ON c.id = d.char_id WHERE d.id = ?', Number(id) || 0).first();
  if (!row) return null;
  const [where, args] = all && row.battle_id ? ['char_id = ? AND battle_id = ?', [row.char_id, row.battle_id]] : ['id = ?', [row.id]];
  const [did, seen, count] = await env.DB.batch([
    q(`UPDATE deeds SET struck_at = ?, struck_by = ?, struck_why = ?, notes = json_insert(COALESCE(notes, '[]'), '$[#]', json(?)) WHERE ${where} AND struck_at IS ${on ? 'NULL' : 'NOT NULL'}`,
      on ? now : null, on ? by : null, on ? why : null, JSON.stringify({ at: now, by, on: !!on, ...(on ? { why } : {}) }), ...args),
    q(`${ONE} WHERE ${where.replace(/(char_id|battle_id|^id)/g, 'd.$1')}`, ...args), q(COUNT, row.char_id)
  ]);
  return { deeds: (seen.results || []).map(r => shape(r, row.steamid)), counts: counts(count.results), who: { id: row.char_id, name: row.name || 'Unnamed', steamid: row.steamid }, changed: did.meta.changes };
}
