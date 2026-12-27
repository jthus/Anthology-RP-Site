import { modKey, json } from '../../../../lib/battle-db.js';
import { whatsNew } from '../../../../lib/phone-db.js';
import { beat } from '../../../../lib/city-db.js';
import { look } from '../../../../lib/jobs-db.js';

// What to pop up on players' phones since `mark`. The game asks once every 10 or 15 seconds for everybody at once, and
// sends back the mark it got last time; without one the answer is only a mark to start from. murmur=1: the game has the
// screens for accounts on Murmur, so somebody without one hears nothing from there. With ?fmt=lines:
//   K  mark  more                                        more is 1 when there's a second helping: ask again right away
//   A  steamid  app  id  title  text  screen  open  at   tapping it opens `screen` on `open` (a chat, a post or a person)
export async function onRequestGet(ctx) {
  const { request, env } = ctx, bad = modKey(request, env); if (bad) return bad;
  beat(ctx);
  // Shifts and jobs are looked after on the way. Whatever goes wrong with that, the phones still get their news.
  try { await look(env, Date.now()); } catch (e) { console.error('Jobs: ' + (e && e.stack || e)); }
  const q = new URL(request.url).searchParams, r = await whatsNew(env, Math.floor(Number(q.get('since')) || 0), Date.now(), q.get('murmur') === '1');
  if (q.get('fmt') !== 'lines') return json(r);
  const text = [['K', r.mark, r.more ? 1 : 0]].concat(r.rows.map(x => ['A', x.steamid, x.app, x.id, x.title, x.text, x.screen, x.open, x.at])).map(l => l.map(c => String(c).replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n') + '\n';
  return new Response(text, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}
