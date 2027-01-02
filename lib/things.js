// Things people have on them: what each one is, how many squares it takes, and how squares are filled.
// Gear comes from the gear list (lib/gear.js). Everything else is in here. The database part is lib/things-db.js.
export const POCKETS = { w: 3, h: 2 };                       // without a bag
export const BAGS = { purse: { w: 2, h: 2 }, backpack: { w: 4, h: 2 } };   // what a bag adds while it's worn
// Until a stash can be placed in the world, it can be reached from everywhere. Then this goes.
export const STASH_ANYWHERE = true;

const I = (kind, name, text, w = 1, h = 1) => ({ kind, name, text, w, h });
export const ITEMS = {
  black_coffee: I('drink', 'Black coffee', 'Hot coffee with nothing in it.'), espresso: I('drink', 'Espresso', 'A small cup of very strong coffee.'),
  tea: I('drink', 'Tea', 'Hot tea.'), latte: I('drink', 'Latte', 'Espresso with a little milk.'),
  cappuccino: I('drink', 'Cappuccino', 'Espresso with a lot of milk foam.'), mocha: I('drink', 'Mocha', 'Espresso with milk and chocolate.'),
  hot_chocolate: I('drink', 'Hot chocolate', 'Milk and chocolate. There’s no coffee in it.'), iced_coffee: I('drink', 'Iced coffee', 'Cold coffee with ice.'),
  gin_and_tonic: I('drink', 'Gin and tonic', 'Gin with tonic water.'), rum_and_cola: I('drink', 'Rum and cola', 'Rum with cola.'),
  screwdriver: I('drink', 'Screwdriver', 'Vodka with orange juice.'), old_fashioned: I('drink', 'Old fashioned', 'Whiskey with a bit of syrup.'),
  whiskey_sour: I('drink', 'Whiskey sour', 'Whiskey, lemon and syrup, shaken.'), daiquiri: I('drink', 'Daiquiri', 'Rum, lemon and syrup, shaken.'),
  margarita: I('drink', 'Margarita', 'Tequila, lemon and syrup, shaken.'), lemonade: I('drink', 'Lemonade', 'Lemon and syrup. No alcohol.'),
  milkshake: I('drink', 'Milkshake', 'Vanilla, with a cherry on top.'),
  burger: I('food', 'Burger', 'A burger with lettuce, tomato and onion.'), fries: I('food', 'Fries', 'A basket of fries.'),
  pancakes: I('food', 'Pancakes', 'Three pancakes with butter and syrup.'), bacon_and_eggs: I('food', 'Bacon and eggs', 'Two fried eggs with bacon.'),
  grilled_cheese: I('food', 'Grilled cheese', 'Toasted bread with melted cheese.'), chicken_soup: I('food', 'Chicken soup', 'Hot soup with noodles.'),
  apple_pie: I('food', 'Apple pie', 'One slice, still warm.'),
  mackerel: I('fish', 'Mackerel', 'Small, with stripes on its back.', 2), flounder: I('fish', 'Flounder', 'Flat, with both eyes on one side.'),
  bluefish: I('fish', 'Bluefish', 'It bites, so watch your fingers.', 2), striped_bass: I('fish', 'Striped bass', 'The big one everybody wants to catch.', 3),
  eel: I('fish', 'Eel', 'Long and slippery.', 2), crab: I('fish', 'Crab', 'It held on to the line.'),
  old_boot: I('fish', 'Old boot', 'Somebody lost it a long time ago.'), strange_fish: I('fish', 'Strange fish', 'It has more fins than it should.', 2),
  mystery_cup: I('drink', 'Mystery drink', 'From the coffee machine. Nobody knows what’s in it.'), mystery_glass: I('drink', 'Mystery drink', 'From the bar. Nobody knows what’s in it.'),
  book: I('book', 'Book', 'Borrowed from the library.'), police_radio: { ...I('radio', 'Police radio', 'Calls for the police come in on it.', 1, 2), carry: 'belt' },
  bait: I('bait', 'Bait', 'A box of worms. One for each cast.'),
  purse: I('bag', 'Purse', 'Room for four more small things.', 2), backpack: I('bag', 'Backpack', 'Room for eight more small things.', 2, 2)
};
// How big gear is. What isn't here goes by where it's carried, and so does what staff add.
const GEAR_SIZE = {
  'Spear': [3, 1], 'Javelin': [3, 1], 'Bow': [3, 1], 'Crossbow': [2, 2], 'Medical kit': [2, 1], 'Undershirt vest': [2, 1], 'Full plate': [3, 2],
  'Small shield': [2, 1], 'Medium shield': [2, 2], 'Large shield': [3, 2]
};
const CARRY_SIZE = { belt: [1, 1], hand: [2, 1], back: [2, 1], worn: [2, 2] };
export const picOf = name => String(name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
// A fish is as long as its weight makes it, whatever kind it is.
export const fishLength = lb => lb <= 3 ? 1 : lb <= 12 ? 2 : 3;
// What a row is: its name, text, squares, picture word, and for gear where it's carried. null: nobody knows it anymore.
// data: what's saved about this one, like the weight of a fish.
export function defOf(kind, item, gear, data) {
  if (kind !== 'gear') {
    if (!Object.hasOwn(ITEMS, item)) return null;
    const i = ITEMS[item]; return { ...i, w: data && data.lb > 0 ? fishLength(data.lb) : i.w, carry: i.carry || '', pic: item, gear: null };
  }
  const g = gear.find(x => x.n === item); if (!g) return null;
  const [w, h] = GEAR_SIZE[g.n] || CARRY_SIZE[g.carry] || [1, 1];
  return { kind, name: g.n, text: g.d, w, h, carry: g.carry, pic: picOf(g.n), gear: g };
}

/* ---------- squares ---------- */
export const spanOf = t => t.turn ? [t.def.h, t.def.w] : [t.def.w, t.def.h];
const clash = (a, b) => a.box === b.box && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const areaOf = t => { const [w, h] = spanOf(t); return { box: t.box, x: t.x, y: t.y, w, h }; };
// Whether a thing fits exactly there. boxes: {pockets: {w, h}, bag: {w, h}}. used: the areas that are taken.
export function fitsAt(boxes, used, area) {
  const b = boxes[area.box];
  return !!b && area.x >= 0 && area.y >= 0 && area.x + area.w <= b.w && area.y + area.h <= b.h && !used.some(u => clash(u, area));
}
// A bag never goes into another bag, only into the pockets.
export const boxesFor = kind => kind === 'bag' ? ['pockets'] : ['pockets', 'bag'];
// Finds room for all of `list` ([{id, w, h, kind}]) without moving what's there, turning things where that helps. null: they don't all fit.
export function findRoom(boxes, used, list) {
  const todo = [...list].sort((a, b) => b.w * b.h - a.w * a.h || Math.max(b.w, b.h) - Math.max(a.w, a.h)), out = {};
  let tries = 0;
  const next = (i, full) => {
    if (i === todo.length) return true;
    const t = todo[i];
    for (const turn of t.w === t.h ? [0] : [0, 1]) for (const box of boxesFor(t.kind)) {
      const b = boxes[box]; if (!b) continue; const [w, h] = turn ? [t.h, t.w] : [t.w, t.h];
      for (let y = 0; y + h <= b.h; y++) for (let x = 0; x + w <= b.w; x++) {
        const area = { box, x, y, w, h }; if (++tries > 20000) return false;
        if (!fitsAt(boxes, full, area)) continue;
        out[t.id] = { box, x, y, turn };
        if (next(i + 1, [...full, area])) return true;
      }
    }
    return false;
  };
  const free = Object.values(boxes).reduce((n, b) => n + b.w * b.h, 0) - used.reduce((n, u) => n + u.w * u.h, 0);
  return todo.reduce((n, t) => n + t.w * t.h, 0) <= free && next(0, used) ? out : null;
}

/* ---------- good and bad ---------- */
const MYSTERY = new Set(['mystery_cup', 'mystery_glass']);
// The small sign over the picture. The number behind it never leaves the website, and a mystery drink never has a sign.
export const signOf = (item, q) => typeof q !== 'number' || MYSTERY.has(item) ? '' : q >= 80 ? 'good' : q < 60 ? 'bad' : '';
const TASTE = [
  [95, ['That’s the best {n} you’ve had in weeks.', 'Wow. That’s a really good {n}.', 'You could have this every day.', 'It’s perfect. You want another one.', 'This is exactly how it should taste.']],
  [80, ['That’s a good {n}.', 'It’s good. You’d order it again.', 'That tastes really nice.', 'Pretty good.', 'You’d come back for this.']],
  [60, ['It’s all right.', 'It’s fine. Nothing special.', 'It’s decent.', 'Not bad, not great.', 'It’ll do.']],
  [30, ['It’s not great.', 'Something’s off.', 'You finish it, but you don’t want another one.', 'That’s not how it usually tastes.', 'You try not to make a face.']],
  [-1, ['It’s awful.', 'That’s really bad.', 'You want to spit it out.', 'One bite or sip is enough.', 'What did they put in this?']]
];
const ODD = {
  good: ['It’s amazing. No idea what it is, but you feel great.', 'You don’t know what that was, but you want more.', 'That shouldn’t taste this good.', 'Wow. You need to know what’s in it.', 'It tastes strange for a second, then it’s great.'],
  bad: ['That was a mistake. Your stomach turns.', 'You don’t know what that was, and you don’t want to.', 'You feel sick.', 'It burns, and not in a good way.', 'You put it down and don’t pick it up again.']
};
// What whoever eats or drinks it reads. Without a number it's an ordinary one.
export function tasteOf(item, name, q, rand = Math.random) {
  const any = l => l[Math.floor(rand() * l.length)], n = typeof q === 'number' ? q : 70;
  return any(MYSTERY.has(item) ? (n >= 50 ? ODD.good : ODD.bad) : TASTE.find(t => n >= t[0])[1]).replace('{n}', String(name).toLowerCase());
}
