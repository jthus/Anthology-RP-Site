// Send the player to Steam to sign in. Steam sends them back to /api/auth/steam/return.
export function safeNext(n) {
  return typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') && !n.includes('\\') ? n.slice(0, 300) : '/builder';
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const back = new URL('/api/auth/steam/return', url.origin);
  back.searchParams.set('next', safeNext(url.searchParams.get('next')));
  const p = new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'checkid_setup',
    'openid.return_to': back.toString(),
    'openid.realm': url.origin,
    'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
    'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select'
  });
  return Response.redirect('https://steamcommunity.com/openid/login?' + p.toString(), 302);
}
