// Jobs in the city: the places people can work, and the rules for shifts and pay. Nothing here touches the database
// (lib/jobs-db.js does).

/* ---------- the rules ---------- */
// The numbers are a first try for the alpha. Change them here and nowhere else.
export const RULES = {
  shift: 30,                 // minutes of work that make a full shift, and the most anybody is paid for in one day
  pay: 100,                  // dollars for a full shift. The same everywhere, so nobody picks a place for the money
  least: 2,                  // a place always has at least this many posts, so nobody works alone
  room: 1.2,                 // posts for this many times the people who play, so there's always some choice
  away: 10,                  // minutes somebody may be away from work before they're clocked out. The clock stands still meanwhile
  gone: 5,                   // and minutes they may be out of the game altogether. Back by then, the shift goes on
  silent: 3,                 // minutes without a word from the game server until everybody at work counts as out of the game
  tips: 75,                  // dollars on top of the pay that crates can bring somebody in one day
  ship: { crates: 10, more: 6 },            // the port: how many crates a ship takes, and how many more for each coworker on shift
  crate: { one: 2, heavy: 4, both: 2 },     // dollars for a normal crate, for a heavy one carried alone, and for each of the two when a coworker helps
  radio: { price: 300, days: 3 },   // a new police radio for whoever lost theirs. The first one is free
  idle: 14 * 864e5           // whoever hasn't played for this long loses their post to the next in line
};

// id: what the game calls the place too. at: how it reads in a sentence ("Server at the diner").
// roams: they clock in there, but the work is out in the city. The clock runs wherever they are, and nobody watches where that is.
// one: several people can have the job, but only one of them can be at work at a time.
const P = (id, title, name, at, district, what, roams = false, one = false) => ({ id, title, name, at, district, what, roams, one });
export const PLACES = [
  P('bank', 'Teller', 'Bank', 'the bank', 'Downtown', 'You work the counter. People bring money in, take money out and complain about the line.'),
  P('city_hall', 'City crew', 'City hall', 'city hall', 'Downtown', 'Something in the city is always broken. You clock in at city hall, then you go out and fix it.', true),
  P('hospital', 'Nurse', 'Hospital', 'the hospital', 'Uptown', 'You look after whoever gets brought in. Some nights are a lot busier than others.'),
  P('news', 'Reporter', 'News building', 'the news building', 'Uptown', 'You find out what happened and write it up before somebody else does.'),
  P('campus', 'Librarian', 'Campus', 'the campus', 'University', 'You look after the library and know where every book goes.'),
  P('diner', 'Server', 'Diner', 'the diner', 'University', 'You take orders, carry plates and keep the coffee coming.'),
  P('pier', 'Fisherman', 'Pier', 'the pier', 'Boardwalk', 'You spend the day on the pier with a fishing rod.'),
  P('coffee_shop', 'Barista', 'Coffee shop', 'the coffee shop', 'Boardwalk', 'You make coffee and try to spell people’s names right on the cup.'),
  P('nightclub', 'DJ', 'Nightclub', 'the nightclub', 'Boardwalk', 'You pick the songs, and the whole club dances to them.', false, true),
  P('bar', 'Bartender', 'Bar', 'the bar', 'Harborside', 'You pour drinks and listen. People tell you more than they should.'),
  P('port', 'Dockworker', 'Port and shipyard', 'the port', 'Harborside', 'You load and unload the ships. It’s heavy work and nobody asks many questions.'),
  P('police_station', 'Police officer', 'Police station', 'the police station', 'Harborside', 'You clock in at the station. After that you’re out in the city, where the trouble is.', true)
];
// What each job is going to be, for the phone. Every one of them is in the list there, also those the game doesn't have yet. Take a
// line out once the game has everything in it.
export const PLANS = {
  bank: 'People come to your window and ask for money. You count out the right bills and hand them over.',
  city_hall: 'A streetlight goes out, a hydrant leaks or somebody sprays a wall. You’re told where it is, and you go there and fix it.',
  hospital: 'Somebody comes in and tells you what’s wrong. You look at a chart, work out what they have and tell the doctor.',
  news: 'You write your own stories and publish them on Murmur. You can save a draft and finish it later. You’re paid once a day for them.',
  campus: 'Books get left all over the library. You carry them back to the right shelves.',
  diner: 'A customer sits down and orders. You take the order to the back, wait for the food and bring it to them.',
  pier: 'You cast, wait for a bite and reel the fish in. Anybody will be able to fish, and you’re paid for it.',
  coffee_shop: 'A customer orders a drink. You make it at the machine and hand it to them.',
  nightclub: 'You put songs on a list, and everybody in the club hears them. People can show you if they like one. There’s only one DJ at a time.',
  bar: 'A customer orders a drink. You mix it and hand it to them.',
  port: 'Crates show up around the port. You carry them onto the ship.',
  police_station: 'A police radio will tell you about crimes in the city, and you go and deal with them.'
};
export const placeOf = id => PLACES.find(p => p.id === id) || null;

/* ---------- the sums ---------- */
export const dollars = n => (n < 0 ? '−' : '') + '$' + Math.abs(n).toLocaleString('en-US');
export const minutes = n => n + (n === 1 ? ' minute' : ' minutes');
// What the first m minutes of a day's work are worth. Two short shifts pay what one of the same length does.
const worth = m => Math.floor(RULES.pay * Math.min(m, RULES.shift) / RULES.shift);
export const payFor = (had, m) => worth(had + m) - worth(had);
// Posts at each place, by how many people play and how many places are open.
export const postsEach = (people, open) => open ? Math.max(RULES.least, Math.ceil(Math.round(people * RULES.room * 1000) / 1000 / open)) : 0;
// Work counts for the Eastern day it began on.
export const dayOf = at => new Date(at).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
export const nth = n => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
