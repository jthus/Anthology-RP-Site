// The phone in the game: the city's own people, how names, numbers and times read, what a player can set, and how a
// screen is written out for the game. Nothing here touches the database (lib/phone-db.js does).

/* ---------- the city's own people ---------- */
// Nobody plays them. City Wire writes up real fights (lib/news.js) and the others talk about it.
export const CITY = {
  'city:wire': { name: 'City Wire', handle: 'citywire', ini: 'CW', tint: '#c81e2d', ok: true, fans: 58300, bio: 'News from every corner of the city.' },
  'city:marv': { name: 'Marv’s Diner', handle: 'marvsdiner', ini: 'M', tint: '#b3261e', fans: 2210, bio: 'Open all night. Cash or phone.' },
  'city:elaine': { name: 'Elaine Foster', handle: 'elainefoster62', ini: 'E', tint: '#70525c', fans: 288, bio: '' },
  'city:june': { name: 'June Park', handle: 'junepark_', ini: 'J', tint: '#c2447a', fans: 4870, bio: '' },
  'city:truth': { name: 'truthseeker88', handle: 'truthseeker88', ini: 't', tint: '#4f6b58', fans: 88, bio: 'they don’t want you to scroll down' },
  // These two don't post anymore. Their old posts still need a name.
  'city:dolores': { name: 'Dolores P.', handle: 'dolores.p', ini: 'D', tint: '#a8452a', fans: 341, bio: 'I know your mother.' },
  'city:priya': { name: 'Priya N.', handle: 'priya_n', ini: 'P', tint: '#1f7a4d', fans: 612, bio: 'The 14 bus, mostly. Me and one nervous dog.' }
};
export const isCity = who => Object.hasOwn(CITY, String(who));
// (Staff's own people come out of the database: loadCity in lib/city-db.js puts them in here too.)
const reserved = h => ['noname', 'emergency', 'staff', 'admin', 'anthology'].includes(h) || Object.values(CITY).some(c => c.handle === h);

/* ---------- small things ---------- */
export const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
export function hash(s) { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0; return h; }
// What someone typed, as one line: the game reads a screen line by line, so no tabs or line breaks, and none of the
// invisible characters or piled-up accents that can scramble one.
export function clean(x, max) {
  const s = String(x == null ? '' : x).normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
    .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '').replace(/(\p{M}{2})\p{M}+/gu, '$1').replace(/ {2,}/g, ' ').trim();
  return Array.from(s).slice(0, max).join('').trim();
}
// The start of something longer, for a pop-up or one line in a list: it stops between words, with … to say there's more.
export function short(x, max) {
  const s = clean(x, 5000), a = Array.from(s); if (a.length <= max) return s;
  const t = a.slice(0, max - 1).join(''), at = / /.test(a[max - 1]) ? t.length : t.lastIndexOf(' ');
  return (at > max / 2 ? t.slice(0, at) : t).replace(/[\s,;:.…–—“‘(-]+$/u, '') + '…';
}
const INK = ['#1f4f9c', '#8a3a5e', '#54627a', '#5a3f9e', '#94602a', '#2f6f9c', '#3c7a5a', '#6b4a35', '#4a2458', '#2f5d50', '#8c2f39', '#3b4252'];
export const tintOf = who => isCity(who) ? CITY[who].tint : INK[hash(who) % INK.length];
export const initial = name => (Array.from(String(name || '').replace(/^the\s+/i, '').replace(/[^\p{L}\p{N}]/gu, ''))[0] || '?').toUpperCase();
export const NOBODY = { who: '', name: 'No name', handle: '', ini: '', tint: '#34343b', face: 'noname' };
// A number that isn't in your contacts. The same gray for every one of them: a hero's own color would be a hint.
export const STRANGER = { handle: '', ini: '', tint: '#8b90a0', face: 'stranger', stranger: true };

/* ---------- @names and numbers ---------- */
export function handleFrom(name, n = 0) {
  let h = String(name || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 18);
  if (h.length < 2) h = 'mutant' + h;
  if (n || reserved(h)) h += n || 1;
  return h;
}
export const HANDLE = /@([a-z0-9](?:[a-z0-9._]{0,22}[a-z0-9])?)/gi;
// (555) 010-xxxx is kept for the city's businesses.
export const makeNumber = die => '(555) 01' + die(9) + '-' + String(die(10000) - 1).padStart(4, '0');
export function readNumber(x) {
  const d = String(x || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  const n = d.length === 10 ? d : d.length === 7 ? '555' + d : '';
  return n ? '(' + n.slice(0, 3) + ') ' + n.slice(3, 6) + '-' + n.slice(6) : '';
}

/* ---------- time ---------- */
const DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' });
const CLOCK = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
const WEEKDAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long' });
export function ago(at, now) {
  const m = Math.floor((now - at) / 60000);
  return m < 1 ? 'now' : m < 60 ? m + 'm' : m < 1440 ? Math.floor(m / 60) + 'h' : m < 10080 ? Math.floor(m / 1440) + 'd' : DAY.format(at);
}
// How many Eastern days ago: 0 is today.
const daysAgo = (at, now) => { const d = [at, now].map(t => { const [y, m, n] = new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).split('-').map(Number); return Date.UTC(y, m - 1, n) / 864e5; }); return d[1] - d[0]; };
export const dayWord = (at, now) => { const d = daysAgo(at, now); return d <= 0 ? 'Today' : d === 1 ? 'Yesterday' : d < 7 ? WEEKDAY.format(at) : DAY.format(at); };
export const clockOf = at => CLOCK.format(at).replace(/\u202f/g, ' ');
// The time on a chat in the list ("9:40 PM", "Monday"), and the line between texts ("Today 9:22 PM").
export const stamp = (at, now) => daysAgo(at, now) <= 0 ? clockOf(at) : dayWord(at, now);
export const dayLine = (at, now) => dayWord(at, now) + ' ' + clockOf(at);

/* ---------- the city's likes ---------- */
// The city reads Murmur too. What a post ends up with is settled when it's written (pop); it comes in over the first hours.
export const cityLikes = (p, now) => Math.floor((p.pop || 0) * (1 - Math.exp(-Math.max(0, now - p.at) / 9e6)));
export const cityReposts = (p, likes) => Math.floor(likes * (12 + hash('r' + p.id) % 20) / 100);
// What a new post ends up with: mostly the followers who see it. One with no name gets by on luck.
export function popOf(fans, anon, reply, r) {
  const n = anon ? 4 + 60 * r * r : 3 + fans * (.02 + .05 * r);
  return Math.round(reply ? n / 6 : n);
}

/* ---------- the staff word list ---------- */
// Catches a word whole, however it's dressed up (capitals, accents, 1 for i, stretched letters). "word*" also catches longer ones.
const LOOKS = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
const plain = s => String(s).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
function tokens(text, runs) {
  return plain(text).split(/[^\p{L}\p{N}@$!]+/u).map(t => (/\p{L}/u.test(t) ? t.replace(/[013457@$!]/g, c => LOOKS[c]) : t).replace(/(.)\1{2,}/gu, runs)).filter(Boolean);
}
export function wordHit(words, text) {
  const ways = ['$1', '$1$1'].map(r => ' ' + tokens(text, r).join(' ') + ' ');
  for (const w of words) {
    const open = /\*$/.test(w), k = tokens(w.replace(/\*+$/, ''), '$1$1').join(' ');
    if (k && ways.some(t => t.includes(' ' + k + (open ? '' : ' ')))) return w;
  }
  return '';
}

// The same for a username, which has no spaces: a longer word is caught in the middle of one too.
export function nameHit(words, name) {
  const flat = (s, runs) => tokens(String(s).replace(/[._*\s]+/g, ''), runs).join('');
  return words.find(w => wordHit([w], name) || ['$1', '$1$1'].some(r => flat(w, r).length > 3 && flat(name, r).includes(flat(w, r)))) || '';
}

/* ---------- settings ---------- */
// What a player can change. The first choice is what a new phone starts on.
export const SETTINGS = {
  wall: ['Pattern', [['dots', 'Dots'], ['rays', 'Rays'], ['stripes', 'Stripes'], ['checks', 'Checks'], ['zigzag', 'Zigzag'], ['scales', 'Scales'], ['bricks', 'Bricks'], ['stars', 'Stars'], ['bolts', 'Bolts'], ['plain', 'Plain']]],
  tint: ['Color', [['plum', 'Plum'], ['berry', 'Berry'], ['navy', 'Navy'], ['teal', 'Teal'], ['green', 'Green'], ['rust', 'Rust'], ['black', 'Black'], ['gold', 'Gold']]],
  photo: ['Photo', [['', 'None']]],
  case: ['Case', [['black', 'Black'], ['white', 'White'], ['red', 'Red'], ['blue', 'Blue'], ['gold', 'Gold'], ['green', 'Green']]],
  big: ['Bigger text', [['0', 'Off'], ['1', 'On']]],
  murmur: ['Murmur notifications', [['1', 'On'], ['0', 'Off']]],
  texts: ['Text notifications', [['1', 'On'], ['0', 'Off']]],
  from: ['Who can text me', [['all', 'Anyone'], ['known', 'Only my contacts']]]
};
export const PIC = /^[a-z]{2,12}:[A-Za-z0-9_.-]{1,40}$/;    // a picture the game has built in
export function settingsOf(text) {
  let s = {}; try { s = JSON.parse(text || '{}') || {}; } catch { s = {}; }
  const out = {};
  for (const k of Object.keys(SETTINGS)) {
    const v = String(s[k] ?? ''), ok = SETTINGS[k][1].some(o => o[0] === v) || (k === 'photo' && PIC.test(v));
    out[k] = ok ? v : SETTINGS[k][1][0][0];
  }
  return out;
}

/* ---------- writing a screen out ---------- */
// Every kind of line, and its fields in order. With ?fmt=lines each becomes a letter and its fields with tabs between;
// flags are words joined with |. The JSON answer has the same rows with the same names.
export const LINES = {
  P: ['name', 'handle', 'number', 'ini', 'tint', 'texts', 'alerts', 'write', 'why'],
  S: ['screen', 'title', 'sub', 'next'],
  F: ['id', 'label', 'on'],
  W: ['who', 'name', 'handle', 'ini', 'tint', 'face', 'bio', 'followers', 'following', 'state', 'number', 'candles', 'flags'],
  H: ['chat', 'name', 'sub', 'ini', 'tint', 'face', 'who', 'number', 'flags'],
  I: ['who', 'name', 'handle', 'ini', 'tint', 'face', 'flags', 'number'],
  M: ['id', 'kind', 'who', 'name', 'handle', 'ini', 'tint', 'face', 'when', 'at', 'text', 'head', 'pic', 'place', 'tag', 'likes', 'reposts', 'replies', 'parent', 'via', 'flags', 'candles'],
  Q: ['id', 'title', 'sub', 'way'],
  L: ['id', 'kind', 'who', 'name', 'ini', 'tint', 'face', 'did', 'when', 'at', 'text', 'post', 'flags'],
  C: ['chat', 'name', 'ini', 'tint', 'face', 'who', 'last', 'when', 'at', 'unread', 'flags'],
  T: ['id', 'kind', 'who', 'name', 'ini', 'tint', 'face', 'text', 'extra', 'when', 'at', 'status', 'flags'],
  B: ['who', 'name', 'number', 'ini', 'tint', 'face', 'letter', 'met', 'last', 'flags'],
  G: ['id', 'label', 'value', 'shown'],
  O: ['row', 'value', 'label', 'note'],
  J: ['id', 'title', 'place', 'district', 'pay', 'per', 'posts', 'now', 'ini', 'tint', 'do', 'label', 'text', 'flags', 'plan'],
  U: ['id', 'title', 'place', 'on', 'since', 'ends', 'pay', 'per', 'today', 'ini', 'tint', 'do', 'label', 'text', 'flags', 'left'],
  R: ['id', 'kind', 'title', 'sub', 'amount', 'when', 'at', 'ini', 'tint', 'flags'],
  V: ['cash', 'shown']
};
const cell = x => String(x === true ? 1 : x === false || x == null ? '' : Array.isArray(x) ? x.join('|') : x).replace(/[\t\r\n]+/g, ' ');
const line = (t, o) => [t].concat(LINES[t].map(k => cell(o[k]))).join('\t');
export function linesOf(v) {
  const out = [];
  if (v.error) out.push('E\t' + cell(v.error));
  if (v.notice) out.push('N\t' + cell(v.notice));
  if (v.phone) out.push(line('P', v.phone));
  if (v.screen) out.push(line('S', v.screen));
  (v.tabs || []).forEach(t => out.push(line('F', t)));
  (v.rows || []).forEach(r => out.push(line(r.t, r)));
  return out.join('\n') + '\n';
}
