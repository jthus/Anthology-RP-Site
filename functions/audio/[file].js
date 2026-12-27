// Songs for the game. Pages always sends a whole file, but a player who joins in the middle of a song has to be able to ask for a part
// of it (Range), so this does that. The files are in /audio.
export async function onRequest({ request, env, next }) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  const url = new URL(request.url), file = env.ASSETS ? await env.ASSETS.fetch(new Request(url.origin + url.pathname)) : await next();
  const type = file.headers.get('Content-Type') || '';
  if (!file.ok || !type.startsWith('audio/')) return new Response('There’s no such song.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  const all = await file.arrayBuffer(), size = all.byteLength, headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400' };
  const send = (body, status, more) => new Response(request.method === 'HEAD' ? null : body, { status, headers: { ...headers, ...more } });
  // One part, as bytes=from-to, bytes=from- or bytes=-last. Anything else gets the whole song, which is always allowed.
  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range') || '');
  if (!m || (!m[1] && !m[2]) || (m[1] && m[2] && +m[1] > +m[2])) return send(all, 200, { 'Content-Length': String(size) });
  const from = m[1] ? +m[1] : Math.max(0, size - +m[2]), to = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  if (from >= size || (!m[1] && !+m[2])) return send(null, 416, { 'Content-Range': `bytes */${size}` });
  return send(all.slice(from, to + 1), 206, { 'Content-Range': `bytes ${from}-${to}/${size}`, 'Content-Length': String(to - from + 1) });
}
