import { modKey, readJson, json, fail, STEAMID, SAFE_ID } from '../../../lib/battle-db.js';
import { clean } from '../../../lib/phone.js';
import { addLines } from '../../../lib/staff-log.js';

const MOST = 50, SOON = 5 * 60 * 1000;

// The game adds what staff did in the game itself, so the owner has one list of who did what (functions/api/staff/log.js).
// What goes through one of the site's staff calls is on it already: don't send that too.
// One line {by, did, why, at, id, about}, or {"lines": [...]} with 50 at most:
//   by     the SteamID of whoever did it, or "game" when nobody did
//   did    what they did, as it reads after their name and without a full stop: "set the weather to Snow"
//   why    the reason they gave, if there is one
//   at     when, in Unix seconds or milliseconds; without it, now
//   id     your own id for the line (letters, digits, _ . : -, 40 at most). A line sent again with the same id isn't added twice
//   about  the SteamID of the player it was done to, if there is one
// Reply: {"ok": true, "added": 2, "known": 0, "bad": [{"n": 3, "error": "..."}]}. The good lines go in, whatever the others are like.
export async function onRequestPost({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  const b = await readJson(request), list = b && typeof b === 'object' ? (Array.isArray(b.lines) ? b.lines : [b]) : [], now = Date.now();
  if (!list.length) return fail(400, 'Send {"by", "did"}, or {"lines": [...]}.');
  if (list.length > MOST) return fail(400, 'Send ' + MOST + ' lines at most in one call.');
  const good = [], wrong = [];
  list.forEach((l, i) => {
    const r = read(l, now); if (r.error) wrong.push({ n: i + 1, error: r.error }); else good.push(r);
  });
  if (!good.length) return fail(400, wrong[0].error, { bad: wrong });
  const added = await addLines(env, good);
  return json({ ok: true, added, known: good.length - added, bad: wrong });
}
function read(l, now) {
  if (!l || typeof l !== 'object') return { error: 'A line is {"by", "did"}.' };
  const by = String(l.by || ''), about = String(l.about || ''), id = String(l.id == null ? '' : l.id), did = clean(l.did, 160).replace(/\.$/, '');
  if (by !== 'game' && !STEAMID.test(by)) return { error: 'by must be a SteamID64, or "game".' };
  if (!did) return { error: 'did must say what they did.' };
  if (about && !STEAMID.test(about)) return { error: 'about must be a SteamID64.' };
  if (id && !SAFE_ID.test(id)) return { error: 'id can only have letters, digits and _ . : - and 40 of them at most.' };
  let at = l.at == null ? now : Number(l.at); if (at < 1e11) at *= 1000;
  if (!(at > 1.7e12) || at > now + SOON) return { error: 'at must be a Unix time that isn’t in the future.' };
  return { by: by === 'game' ? '' : by, did, why: l.why, at: Math.min(Math.round(at), now), about, tap: id };
}
