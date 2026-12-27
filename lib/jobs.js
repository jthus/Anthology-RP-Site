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
  idle: 14 * 864e5           // whoever hasn't played for this long loses their post to the next in line
};

// id: what the game calls the place too. at: how it reads in a sentence ("Server at the diner").
// roams: they clock in there, but the work is out in the city. The clock runs wherever they are, and nobody watches where that is.
const P = (id, title, name, at, district, what, roams = false) => ({ id, title, name, at, district, what, roams });
export const PLACES = [
  P('bank', 'Teller', 'Bank', 'the bank', 'Downtown', 'You work the counter. People bring money in, take money out and complain about the line.'),
  P('city_hall', 'Clerk', 'City hall', 'city hall', 'Downtown', 'Permits, forms and stamps. You hear about most things before the rest of the city does.'),
  P('hospital', 'Nurse', 'Hospital', 'the hospital', 'Uptown', 'You look after whoever gets brought in. Some nights are a lot busier than others.'),
  P('news', 'Reporter', 'News building', 'the news building', 'Uptown', 'You find out what happened and write it up before somebody else does.'),
  P('campus', 'Teaching assistant', 'Campus', 'the campus', 'University', 'You help with classes, grade papers and answer the same question ten times a day.'),
  P('diner', 'Server', 'Diner', 'the diner', 'University', 'You take orders, carry plates and keep the coffee coming.'),
  P('pier', 'Boat rental', 'Pier', 'the pier', 'Boardwalk', 'You rent out the boats and make sure they all come back.'),
  P('amusement_park', 'Ride operator', 'Amusement park', 'the amusement park', 'Boardwalk', 'You check the bars, start the ride and stop it again when somebody gets sick.'),
  P('coffee_shop', 'Barista', 'Coffee shop', 'the coffee shop', 'Boardwalk', 'You make coffee and try to spell people’s names right on the cup.'),
  P('movie_theater', 'Usher', 'Movie theater', 'the movie theater', 'Boardwalk', 'You check tickets, sell popcorn and tell people to put their phones away.'),
  P('nightclub', 'Doorman', 'Nightclub', 'the nightclub', 'Boardwalk', 'You decide who gets in and who goes home.'),
  P('bar', 'Bartender', 'Bar', 'the bar', 'Harborside', 'You pour drinks and listen. People tell you more than they should.'),
  P('port', 'Dockworker', 'Port and shipyard', 'the port', 'Harborside', 'You load and unload the ships. It’s heavy work and nobody asks many questions.'),
  P('police_station', 'Police officer', 'Police station', 'the police station', 'Harborside', 'You clock in at the station. After that you’re out in the city, where the trouble is.', true)
];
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
