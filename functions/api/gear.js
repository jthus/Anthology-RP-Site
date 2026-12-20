import { json } from '../../lib/server.js';
import { gearList, SLOTS } from '../../lib/gear.js';

// The gear list as it stands: the builder's own items and the ones staff added.
export async function onRequestGet({ env }) {
  const gear = await gearList(env);
  return json({
    gear: gear.map(g => ({ n: g.n, g: g.g, d: g.d, ep: g.ep, carry: g.carry, stock: g.stock, offered: g.offered, ...(g.fx ? { fx: g.fx } : {}) })),
    slots: SLOTS
  });
}
