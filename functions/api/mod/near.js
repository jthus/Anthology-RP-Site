import { modKey, json, fail, STEAMID } from '../../../lib/battle-db.js';
import { award, clock, seasonOf, NEAR_MIN } from '../../../lib/grow-db.js';

const MOST = 15;   // the most minutes one report can add for a player

// The game says who has spent time near another player since it last said so:
// {"minutes": 5, "players": ["7656...", ...]}. At 90 minutes in one day a hero earns a point, if the day and the
// week still have one for them. A player is never credited with more time than has really gone by since the last report.
export async function onRequestPost({ request, env }) {
  const bad = modKey(request, env); if (bad) return bad;
  let b; try { b = await request.json(); } catch { b = null; }
  const minutes = Number(b && b.minutes);
  if (!b || !Array.isArray(b.players) || !(minutes > 0)) return fail(400, 'Send JSON: {"minutes": 5, "players": ["7656..."]}');
  const ids = [...new Set(b.players.map(String).filter(x => STEAMID.test(x)))].slice(0, 100);
  if (!ids.length) return json({ ok: true, counted: 0, earned: [] });
  const now = Date.now(), day = clock(now).day, add = Math.min(MOST, minutes);
  const res = await env.DB.batch(ids.map(sid => env.DB.prepare(
    `UPDATE characters SET near_min = CASE WHEN near_day = ? THEN near_min ELSE 0 END + MIN(?, CASE WHEN near_at IS NULL THEN ? ELSE (? - near_at) / 60000.0 END), near_day = ?, near_at = ?
     WHERE steamid = ? AND status = 'approved'`
  ).bind(day, add, add, now, day, now, sid)));
  const { results } = await env.DB.prepare(
    `SELECT id, steamid, name, near_min FROM characters WHERE status = 'approved' AND near_day = ? AND near_at = ? AND near_min >= ? AND (grow_day IS NULL OR grow_day <> ?)`
  ).bind(day, now, NEAR_MIN, day).all();
  const due = results || [], got = due.length ? await award(env, due.map(r => ({ id: r.id, why: 'time', note: '' })), await seasonOf(env), now) : [];
  return json({ ok: true, counted: res.filter(r => r.meta.changes > 0).length, earned: due.filter(r => got.includes(r.id)).map(r => ({ steamid: r.steamid, name: r.name })) });
}
