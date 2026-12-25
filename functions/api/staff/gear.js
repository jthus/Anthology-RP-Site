import { json, fail, requireUser, RULES, newId, ACTIVE } from '../../../lib/server.js';
import { gearList, cleanFx, priceOf, totalOf, GROUPS, CARRY, ownedGear } from '../../../lib/gear.js';
import { staffDid } from '../../../lib/staff-log.js';

// Who owns what, among characters still in play: item name -> hero names.
async function owners(env, gear) {
  const { results } = await env.DB.prepare(`SELECT name, data FROM characters WHERE ${ACTIVE}`).all();
  const out = {};
  (results || []).forEach(r => {
    let data; try { data = JSON.parse(r.data || '{}'); } catch { return; }
    ownedGear(data, gear).forEach(o => { (out[o.n] = out[o.n] || []).push(r.name || 'Unnamed'); });
  });
  return out;
}
async function staff(request, env, write) {
  const u = await requireUser(request, env, { write }); if (u.error) return u;
  return u.me.staff ? u : { error: fail(403, 'Only staff can do this.') };
}

// Staff: the gear list, with who owns each item and how a made item's price adds up.
export async function onRequestGet({ request, env }) {
  const u = await staff(request, env, false); if (u.error) return u.error;
  const gear = await gearList(env), own = await owners(env, gear);
  const names = {};
  const ids = [...new Set(gear.map(g => g.by).filter(Boolean))];
  for (const sid of ids) { const p = await env.DB.prepare('SELECT name FROM players WHERE steamid = ?').bind(sid).first(); names[sid] = p && p.name || null; }
  return json({
    gear: gear.map(g => ({ ...g, owners: own[g.n] || [], ...(g.stock ? {} : { bill: priceOf(g.fx), by_name: names[g.by] || null }) })),
    groups: GROUPS, carry: CARRY
  });
}

// Staff: add an item, change one they made, or switch one of the builder's own on or off.
export async function onRequestPost({ request, env }) {
  const u = await staff(request, env, true); if (u.error) return u.error;
  let b; try { b = await request.json(); } catch { return fail(400, 'Send JSON.'); }
  if (!b || typeof b !== 'object') return fail(400, 'Send JSON.');
  const now = Date.now(), offered = b.offered === false ? 0 : 1;
  if (b.stock) {
    const it = RULES.gear.find(g => g.n === b.stock);
    if (!it) return fail(404, 'That item isn’t on the builder’s list.');
    const was = await env.DB.prepare('SELECT offered FROM gear_items WHERE id = ?').bind('stock:' + it.n).first(), before = was ? was.offered : 1;
    await env.DB.prepare(
      `INSERT INTO gear_items (id, name, offered, stock, created_by, created_at, updated_at, updated_by) VALUES (?, ?, ?, 1, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET offered = excluded.offered, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
    ).bind('stock:' + it.n, it.n, offered, u.s.sid, now, now, u.s.sid).run();
    if (before !== offered) await staffDid(env, u.s.sid, offered ? 'put ' + it.n + ' back on sale' : 'took ' + it.n + ' off sale', { item: 'gear:stock:' + it.n });
    return json({ ok: true, item: { n: it.n, stock: true, offered: !!offered } });
  }
  const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (name.length < 2) return fail(400, 'Give it a name.');
  const grp = GROUPS.includes(b.grp) ? b.grp : null, carry = CARRY.includes(b.carry) ? b.carry : null;
  if (!grp) return fail(400, 'Pick its group from the list.');
  if (!carry) return fail(400, 'Say where it’s carried.');
  const fx = cleanFx(b.fx || {});
  if (fx.t === 'armor' && carry !== 'worn') return fail(400, 'Armor is worn.');
  if (fx.t !== 'armor' && carry === 'worn') return fail(400, 'Only armor is worn.');
  const descr = String(b.descr || '').trim().slice(0, 160);
  const gear = await gearList(env), id = String(b.id || '');
  const old = id ? gear.find(g => !g.stock && g.id === id) : null;
  if (id && !old) return fail(404, 'That item isn’t on the list any more.');
  if (gear.some(g => g.n.toLowerCase() === name.toLowerCase() && (!old || g.id !== old.id))) return fail(409, 'There’s already an item called ' + name + '.');
  if (old && old.n !== name) {
    const own = await owners(env, gear);
    if ((own[old.n] || []).length) return fail(409, 'Heroes already own it, so the name stays as it is.');
  }
  const ep = totalOf(fx), key = old ? old.id : newId();
  await env.DB.prepare(
    `INSERT INTO gear_items (id, name, grp, carry, descr, fx, ep, offered, stock, created_by, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, grp = excluded.grp, carry = excluded.carry, descr = excluded.descr, fx = excluded.fx, ep = excluded.ep,
       offered = excluded.offered, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).bind(key, name, grp, carry, descr, JSON.stringify(fx), ep, offered, u.s.sid, now, now, u.s.sid).run();
  await staffDid(env, u.s.sid, (old ? 'changed ' + name + ' on the gear list' : 'added ' + name + ' to the gear list') + (!old || !old.offered === !offered ? '' : offered ? ' and put it on sale' : ' and took it off sale'), { item: 'gear:' + key });
  return json({ ok: true, item: { id: key, n: name, g: grp, carry, ep, fx, stock: false, offered: !!offered } }, old ? 200 : 201);
}

// Staff: take an item they made off the list, once no hero owns it.
export async function onRequestDelete({ request, env }) {
  const u = await staff(request, env, true); if (u.error) return u.error;
  const id = new URL(request.url).searchParams.get('id') || '';
  const gear = await gearList(env), it = gear.find(g => !g.stock && g.id === id);
  if (!it) return fail(404, 'That item isn’t on the list any more.');
  const own = (await owners(env, gear))[it.n] || [];
  if (own.length) return fail(409, (own.length === 1 ? own[0] + ' owns' : own.length + ' heroes own') + ' it. Switch off “Heroes can buy it” instead.');
  await env.DB.prepare('DELETE FROM gear_items WHERE id = ? AND stock = 0').bind(id).run();
  await staffDid(env, u.s.sid, 'deleted ' + it.n + ' from the gear list', { item: 'gear:' + id });
  return json({ ok: true });
}
