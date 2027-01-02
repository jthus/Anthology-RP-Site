// What somebody in the street can tell about a character: what they look like, and which powers they've been seen using. City Wire
// (lib/news.js) writes from this. Nobody knows a stranger's name, and nobody calls somebody a mutant who didn't use a power.

const words = s => String(s || '').toLowerCase().match(/[a-z]+/g) || [];
const COLOR = { black: 'black', dark: 'dark', brown: 'brown', brunette: 'brown', brunet: 'brown', blond: 'blond', blonde: 'blond', red: 'red', ginger: 'red', auburn: 'red', gray: 'gray', grey: 'gray', white: 'white' };
const CUT = { long: 'long', short: 'short', curly: 'curly' };
// From the sheet's gender, age and hair, and only the plain words in them: whatever else is written there may say more than anybody
// saw. long: "an older man with short gray hair". short: "an older man".
export function lookOf(id) {
  const g = words(id && id.gender), n = Number((/\d{1,3}/.exec(String(id && id.age || '')) || [])[0]), hair = words(id && id.hair), has = (...l) => g.some(w => l.includes(w));
  const who = has('woman', 'female', 'f', 'girl', 'lady') ? 'woman' : has('man', 'male', 'm', 'boy', 'guy') ? 'man' : 'stranger', age = n >= 60 && n < 120 ? 'older' : n >= 18 && n <= 25 ? 'young' : '';
  const bald = hair.includes('bald') || hair.includes('shaved'), color = hair.map(w => Object.hasOwn(COLOR, w) && COLOR[w]).find(Boolean), cut = hair.map(w => Object.hasOwn(CUT, w) && CUT[w]).find(Boolean);
  const short = (age === 'older' ? 'an older ' : age ? 'a young ' : 'a ') + who;
  return { short, long: bald ? (age ? short.replace(' ' + who, ' bald ' + who) : 'a bald ' + who) : color ? short + ' with ' + (cut ? cut + ' ' : '') + color + ' hair' : short };
}

// What using one looks like from outside, when the player gave it no name of their own. The ones with a name that says it already
// (acidic spit, a tongue lash) aren't in here. '': nobody sees that somebody does it.
const SEEN = {
  Damage: 'hitting people without touching them', Blast: 'blasts', Strike: 'hitting harder than anybody can', Affliction: 'doing something to people without touching them', Dazzle: 'blinding people', Snare: 'tying people up out of nowhere',
  Suffocation: 'taking people’s breath away', Weaken: 'making people weak', Nullify: 'switching off other people’s powers', Protection: 'a shield', 'Force Field': 'a shield', 'Protection Field': 'a shield', Deflect: 'turning things away in the air',
  'Superior Deflection': 'turning things away in the air', 'Matter Deflection': 'turning things away in the air', 'Energy Deflection': 'turning things away in the air', Flight: 'flying', Speed: 'running faster than anybody can', 'Super-Speed': 'running faster than anybody can',
  Leaping: 'jumping farther than anybody can', Swimming: 'swimming faster than anybody can', Teleport: 'vanishing and turning up somewhere else', Burrowing: 'digging through the ground', Movement: 'moving in ways nobody else can', Concealment: 'vanishing', Invisibility: 'vanishing',
  'Superior Invisibility': 'vanishing', 'Unseen & Unheard': 'vanishing', Chameleon: 'vanishing into the background', Shimmer: 'blurring until nobody could look at them', 'Move Object': 'moving things without touching them', Telekinesis: 'moving things without touching them',
  'Element Control': 'moving things without touching them', Create: 'making things out of nothing', Environment: 'changing the air around them', Illusion: 'making people see things', Transform: 'turning things into something else', Summon: 'calling something to help them',
  Duplication: 'being in two places at once', Healing: 'healing somebody by touch', 'Energy Absorption': 'soaking up whatever hit them', Growth: 'growing', Shrinking: 'shrinking', Elongation: 'stretching', Insubstantial: 'walking through things', Morph: 'changing their face',
  Shapeshift: 'changing shape', 'Alternate Form': 'changing into something else', Mimic: 'copying somebody else’s powers', 'Extra Limbs': 'extra arms', 'Power-Lifting': 'lifting more than anybody can', 'Cold Aura': 'freezing the air around them',
  'Mental Blast': '', 'Mind Control': '', 'Mind Reading': '', Sleep: '', Lull: '', Possession: '', 'Remote Sensing': '', Communication: '', Comprehend: '', Senses: '', 'Luck Control': '', 'Enhanced Trait': '', Immunity: '', Regeneration: '', Immortality: '', Quickness: '', Feature: '', Variable: ''
};
// pw: a power from the sheet. A name the player gave it is their own word for what it looks like, unless it would say who they are.
export function powerLook(pw, id) {
  const n = String(pw && pw.n || ''); if (!n || SEEN[n] === '') return '';
  const own = String(pw.name || '').trim(), who = new Set(['hero', 'name', 'first', 'last'].flatMap(k => words(id && id[k])).filter(w => w.length > 2));
  if (own && own !== n && /^[\p{L}][\p{L} ’'-]{2,31}$/u.test(own) && !words(own).some(w => who.has(w))) return own.toLowerCase();
  return SEEN[n] || n.toLowerCase();
}
// Which of their powers somebody used in a fight, by its own record: an attack or something they switched on. What only makes them
// tougher or never shows doesn't count. Returns one line for each power, and none when nobody could have seen any.
export function powersSeen(a, events, sheet) {
  const all = Object.values(a).filter(Array.isArray).flat().filter(x => x && typeof x === 'object' && x.key), list = (sheet && sheet.powers) || [], out = new Map();
  for (const e of events || []) {
    if (e.actor !== a.id || e.type === 'power_off' || !(e.attack || e.power)) continue;
    const x = all.find(x => x.key === (e.attack || e.power)); if (!x || (e.attack && x.from && x.from !== 'power') || (e.attack && !x.from && !x.id)) continue;
    const pw = list.find((p, i) => String(p.id || 'i' + i) === String(x.id)), says = pw ? powerLook(pw, sheet.id) : powerLook({ n: x.power || 'a power nobody can name', name: x.name }, sheet && sheet.id);
    if (says) out.set(says, 1);
  }
  return [...out.keys()];
}
