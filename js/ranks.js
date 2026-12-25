/* Rank tables for every power on the season page. Shared by the rules page and the character builder. */
(function (root) {
    // Measurements, rank -5 upward
    var DIST = ['6 inches','1 foot','3 feet','6 feet','15 feet','30 feet','60 feet','120 feet','250 feet','500 feet','900 feet','1,800 feet','half a mile','1 mile','2 miles','4 miles','8 miles','16 miles','30 miles','60 miles','120 miles','250 miles','500 miles','1,000 miles','2,000 miles','4,000 miles'];
    var MASS = ['1.5 lb','3 lb','6 lb','12 lb','25 lb','50 lb','100 lb','200 lb','400 lb','800 lb','1,600 lb','3,200 lb','3 tons','6 tons','12 tons','25 tons','50 tons','100 tons','200 tons','400 tons','800 tons','1,600 tons'];
    var TIME = ['an eighth of a second','a quarter second','half a second','1 second','3 seconds','6 seconds','12 seconds','30 seconds','1 minute','2 minutes','4 minutes','8 minutes','15 minutes','30 minutes','1 hour','2 hours','4 hours','8 hours','16 hours','1 day','2 days','4 days','1 week','2 weeks','1 month'];
    var VOL = ['1/32','1/16','1/8','1/4','1/2','1','2','4','8','15','30','60','125','250','500','1,000'];
    var MPH = ['2','4','8','16','30','60','120','250','500','1,000','2,000','4,000'];
    function at(arr, r) { return arr[Math.max(0, Math.min(arr.length - 1, r + 5))]; }
    function mph(r) { return r < 0 ? 'under 2 mph, slower than walking' : 'about ' + MPH[Math.min(r, 11)] + ' mph'; }
    function s(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
    var PL = 8, CAP = PL * 2, NOROLL, DEF;   // the season's starting level, as "pl" in data/rules.json. A hero who has grown sets their own: ANTH_RANKS_AT.
    function setLevel(n) {
        PL = n; CAP = n * 2;
        NOROLL = 'At PL ' + PL + ', attacks with no roll to hit stop at rank ' + PL + '.';
        DEF = 'Counts toward your Dodge + Toughness and Parry + Toughness limits of ' + CAP + '.';
    }
    setLevel(PL);
    function hitCap(r) { return r > CAP ? 'At PL ' + PL + ' this rank is over the limit of ' + CAP + ' on its own.' : 'At PL ' + PL + ' your attack bonus with it can be +' + (CAP - r) + ' at most.'; }

    // The defense against an attack whose player picks it. p: the power on a sheet. Without one, on the rules page, it could be either.
    function versus(p) { var S = root.ANTH_SHEET, h = p && S && S.holdsOf ? S.holdsOf(p) : null; return h ? h.first : p && p.resist || 'Fortitude or Will'; }

    var R = {
      'Damage': function (r) { return ['Target rolls Toughness against DC ' + (15 + r) + ' on its own. If it adds to your Strength, add your Strength too.', 'At PL ' + PL + ', your attack bonus plus the total damage can\'t go over ' + CAP + '.']; },
      'Blast': function (r) { return ['Target rolls Toughness against DC ' + (15 + r) + '.', hitCap(r)]; },
      'Strike': function (r) { return ['Target rolls Toughness against DC 15 + your Strength + ' + r + '.', 'At PL ' + PL + ', your attack bonus plus Strength plus this can\'t go over ' + CAP + '.']; },
      'Energy Aura': { get max() { return PL; }, f: function (r) { return ['Anyone touching you rolls Toughness against DC ' + (15 + r) + '.', NOROLL]; } },
      'Affliction': function (r, p) { return ['Target rolls ' + versus(p) + ' against DC ' + (10 + r) + '.', hitCap(r)]; },
      'Dazzle': function (r, p) { return ['Target rolls ' + versus(p) + ' against DC ' + (10 + r) + ' to keep the sense.', hitCap(r)]; },
      'Snare': function (r) { return ['Target rolls Dodge against DC ' + (10 + r) + ' to stay free.', hitCap(r)]; },
      'Sleep': function (r) { return ['Target rolls Fortitude against DC ' + (10 + r) + '.', hitCap(r)]; },
      'Suffocation': function (r) { return ['Target rolls Fortitude against DC ' + (10 + r) + ', and it gets worse each time they fail.', hitCap(r)]; },
      'Mental Blast': { get max() { return PL; }, f: function (r) { return ['Target rolls Will against DC ' + (15 + r) + '.', NOROLL]; } },
      'Mind Control': { get max() { return PL; }, f: function (r) { return ['Target rolls Will against DC ' + (10 + r) + '.', NOROLL]; } },
      'Weaken': function (r) { return ['Target rolls against DC ' + (10 + r) + ' and can lose up to ' + r + ' points of the trait. One comes back each round.', hitCap(r)]; },
      'Nullify': function (r) { return ['You roll d20 + ' + r + ' against d20 + their power\'s rank, or their Will if that\'s higher.', hitCap(r)]; },

      'Energy Absorption': function (r) { return ['When that kind of attack hits you, one trait goes up by its rank or ' + r + ', whichever is lower, then fades a point a turn.', 'Costs what the boosted trait normally costs.']; },
      'Protection': function (r) { return ['+' + r + ' Toughness, always on.', DEF]; },
      'Force Field': function (r) { return ['+' + r + ' Toughness while it\'s up.', DEF]; },
      'Immunity': { max: 120, steps: [1, 2, 5, 10, 20, 30], f: function (r) {     // (a sheet adds up what was picked, so it can be any number)
        var t = { 1: 'One small thing, like disease, poison, aging or one kind of harsh weather.', 2: 'Critical hits, or never needing to breathe.', 5: 'One kind of harm, like fire or bullets, or all emotion effects.', 10: 'A whole family, like everything cold or everything fire, or never needing food, air or sleep.', 20: 'A very common kind of harm, like all blunt force or all energy.', 30: 'Everything resisted by Fortitude, or everything resisted by Will.' };
        return [t[r], 'Ranks can also be split across several smaller immunities.']; } },
      'Regeneration': function (r) { return [r >= 10 ? 'Shake off an injury every round, worst first.' : 'Shake off ' + s(r, 'injury', 'injuries') + ' a minute, worst first.']; },
      'Immortality': { max: 20, f: function (r) { return [r >= 20 ? 'Back from death at the start of every round.' : 'Back from death after ' + at(TIME, 19 - r) + '.', 'You come back unhurt, but with no Hero Points.']; } },
      'Deflect': function (r) { return ['Knock away an attack on someone else using ' + r + ' as your defense.', '−2 at medium range, −5 at long range.']; },

      'Flight': function (r) { return ['Fly at ' + mph(r) + '.']; },
      'Speed': function (r) { return ['Run at ' + mph(r) + '.', 'An ordinary person walks about 2 mph.']; },
      'Super-Speed': function (r) { return ['Run at ' + mph(r) + ', +' + (4 * r) + ' initiative, and an hour\'s work done in ' + at(TIME, 9 - r) + '.']; },
      'Leaping': function (r) { return ['Jump up to ' + at(DIST, r - 2) + ' from a standing start.']; },
      'Swimming': function (r) { return ['Swim at ' + mph(r - 2) + '.']; },
      'Teleport': function (r) { return ['Jump up to ' + at(DIST, r) + ' in an instant, carrying 50 lb.']; },
      'Burrowing': function (r) { return ['Dig through soil at ' + mph(r - 5) + '.', 'One step slower through clay, two through rock.']; },
      'Movement': function (r) { return [s(r, 'way', 'ways') + ' of getting around.', 'A few, like walking through walls, take 2 or 3 ranks.']; },

      'Senses': function (r) { return [s(r, 'rank', 'ranks') + ' of extra senses, and you pick which.', 'Low-light vision takes 1. Seeing in total darkness takes 2.']; },
      'Communication': { max: 5, f: function (r) { return [['Up to 100 feet away.', 'Up to a mile away.', 'Across a whole region.', 'Anywhere in the world.', 'Anywhere at all.'][r - 1]]; } },
      'Comprehend': function (r) { return [s(r, 'rank', 'ranks') + ' of understanding.', 'Talking with animals takes 2. Every spoken language takes 2.']; },
      'Concealment': { max: 8, f: function (r) { return ['Enough to hide from ' + ['ordinary hearing', 'ordinary sight', 'ordinary sight and hearing', 'every kind of sight', 'every kind of sight and ordinary hearing', 'every kind of sight and hearing', 'every kind of sight, ordinary hearing and smell', 'every kind of sight, hearing and smell'][Math.max(1, Math.min(8, r)) - 1] + '.', 'You pick: ordinary sight takes 2 ranks, every kind of sight 4, ordinary hearing 1, every kind of hearing 2, smell 2.']; } },
      'Mind Reading': function (r) { return ['You roll d20 + ' + r + ' against their Will. Each degree you win by reaches a layer deeper.']; },
      'Remote Sensing': function (r) { return ['Send your senses up to ' + at(DIST, r) + ' away.', 'Each extra sense you send raises the price per rank.']; },

      'Move Object': function (r) { return ['Lift up to ' + at(MASS, r) + ' from a distance, as if with Strength ' + r + '.']; },
      'Element Control': function (r) { return ['Move up to ' + at(MASS, r) + ' of your element, as if with Strength ' + r + '.']; },
      'Create': function (r) { return ['Objects up to ' + at(VOL, r) + ' cubic feet, with Toughness ' + r + '.']; },
      'Environment': function (r) { return ['Changes everything within ' + at(DIST, r - 1) + ' of you.']; },
      'Illusion': function (r) { return ['Fills up to ' + at(VOL, r) + ' cubic feet. Seeing through it takes Insight against DC ' + (10 + r) + '.']; },
      'Transform': function (r) { return ['Changes up to ' + at(MASS, r - 6) + ' at a time.']; },
      'Summon': function (r) { return ['One minion built on ' + (15 * r) + ' points, up to PL ' + r + '.']; },
      'Duplication': function (r) { return ['A copy built on ' + (15 * r) + ' points, up to PL ' + r + '.', 'A full copy of a ' + PL * 15 + '-point character takes rank ' + PL + '.']; },
      'Luck Control': { max: 4, f: function (r) { return [s(r, 'trick', 'tricks') + ' from the list: spend Hero Points for others, hand yours over, cancel someone\'s luck, or force a reroll.']; } },

      'Healing': function (r) { return ['Roll d20 + ' + r + ' against DC 10 and clear one injury per degree.', '+' + r + ' to their next roll against disease or poison.']; },
      'Enhanced Trait': function (r) { return ['+' + r + ' to one ability, skill or defense.', 'Costs what that trait normally costs.']; },
      'Growth': function (r) { return ['+' + r + ' Strength and Stamina, −' + Math.ceil(r / 2) + ' Dodge and Parry, −' + r + ' Stealth.', r >= 8 ? 'Around 30 feet tall.' : 'Every 4 ranks you\'re a size bigger.']; },
      'Shrinking': function (r) { return ['+' + Math.floor(r / 2) + ' Dodge and Parry, +' + r + ' Stealth' + (r >= 4 ? ', −' + Math.floor(r / 4) + ' Strength' : '') + '.', 'Every 4 ranks you\'re a size smaller.']; },
      'Elongation': function (r) { return ['Reach up to ' + at(DIST, r - 2) + ', and +' + r + ' to grab.']; },
      'Insubstantial': { max: 4, f: function (r) { return [['Liquid. Flow through gaps and slip out of holds.', 'Gas. Physical blows pass through you.', 'Energy. Physical blows pass through, and so do some walls.', 'Ghost. Walk through walls. Only mental and sensory attacks reach you.'][r - 1]]; } },
      'Morph': { max: 4, f: function (r) { return [['One other look.', 'Any of a narrow group, like people your size.', 'Any of a broad group, like all animals.', 'Any shape the same weight as you.'][r - 1], '+20 to Deception when disguised.']; } },
      'Shapeshift': function (r) { return ['Take on ' + (5 * r) + ' points of the creature\'s traits.']; },
      'Mimic': function (r) { return ['Copy up to ' + (5 * r) + ' points of someone\'s traits.']; },
      'Extra Limbs': function (r) { return [s(r, 'extra limb', 'extra limbs') + '.', 'They help you grab. They don\'t give you more actions.']; },
      'Quickness': function (r) { return ['An hour\'s routine work done in ' + at(TIME, 9 - r) + '.']; },
      'Power-Lifting': function (r) { return ['Lift as if your Strength were ' + r + ' higher. Every rank doubles the weight.']; },
      'Variable': function (r) { return ['A pool of ' + (5 * r) + ' points to reshape into powers.']; },
      'Feature': function (r) { return [s(r, 'small trick', 'small tricks') + '.']; },

      'Acidic Secretions': function (r) { return ['Toughness against DC ' + (15 + r) + ', then again next round.', hitCap(r)]; },
      'Acidic Spit': function (r) { return ['Toughness against DC ' + (15 + r) + ', then again next round.', hitCap(r)]; },
      'Acidic Spray': { get max() { return PL; }, f: function (r) { return ['Everyone in the cone rolls Toughness against DC ' + (15 + r) + ', then again next round. A good Dodge roll halves it.', 'Area attacks need no roll to hit, so they stop at rank ' + PL + ' at PL ' + PL + '.']; } },
      'Slice': function (r) { return ['Toughness against DC 15 + your Strength + ' + r + ', with +2 to hit.', 'At PL ' + PL + ', your attack bonus plus Strength plus this can\'t go over ' + CAP + '.']; },
      'Powerful Bite': function (r) { return ['Toughness against DC 15 + your Strength + ' + r + ', and it bites through armor that would stop weaker hits.', 'Costs 1 per rank up to your Strength, then 2 per rank.']; },
      'Scorpion Stinger': function (r) { return ['Toughness against DC ' + (15 + r) + ', and Fortitude against DC ' + (10 + r) + ' or lose up to ' + r + ' points of one ability (2 points is 1 rank).', hitCap(r)]; },
      'Paralyzing Bite': function (r) { return ['Fortitude against DC ' + (10 + r) + '. Slowed, then rooted, then paralyzed.', hitCap(r)]; },
      'Diseased Bite': function (r) { return ['Fortitude against DC ' + (10 + r) + ' or lose up to ' + r + ' points of one ability. It worsens every hour.', hitCap(r)]; },
      'Entangle': function (r) { return ['Dodge against DC ' + (10 + r) + '. Slowed and open, then stuck and helpless.', hitCap(r)]; },
      'Mire': function (r) { return ['Dodge against DC ' + (10 + r) + '. Slowed and open, then stuck and helpless.', 'Only where there\'s mud, snow or plants to work with.']; },
      'Lull': { get max() { return PL; }, f: function (r) { return ['Will against DC ' + (10 + r) + '. Dazed, then stunned, then out.', NOROLL]; } },
      'Screech': { get max() { return PL; }, f: function (r) { return ['Everyone in the burst rolls Fortitude against DC ' + (10 + r) + '. Hearing dulled, then gone.', 'Area attacks need no roll to hit, so they stop at rank ' + PL + ' at PL ' + PL + '.']; } },
      'Suffocating Spit': function (r) { return ['Dodge against DC ' + (10 + r) + ' to avoid it. Then dazed, stunned and out, worse each round.', hitCap(r)]; },
      'Cold Aura': function (r) { return ['Freezing cold everywhere within ' + at(DIST, r - 1) + ' of you.']; },
      'Appendage Grab': function (r) { return [s(r, 'grasping limb', 'grasping limbs') + ', and you can grab without being left open.']; },
      'Phantom Army of Limbs': function (r) { return [s(r, 'limb', 'limbs') + ' that can reach out from anywhere nearby.']; },
      'Fast Healer': function (r) { return [r >= 10 ? 'Shake off an injury every round, even lasting ones.' : 'Shake off ' + s(r, 'injury', 'injuries') + ' a minute, even lasting ones.']; },
      'Scaly Tough': function (r) { return ['+' + r + ' Toughness, and weak hits can\'t get through at all.', DEF]; },
      'Protection Field': function (r) { return ['+' + r + ' Toughness while it\'s up, and weak hits can\'t get through at all.', DEF]; },
      'Damage Berserker': function (r) { return ['Each hit of that kind gives you up to +' + r + ' Strength for a while, and +' + r + ' Toughness against it that weak hits can\'t pass.', DEF]; },
      'Super-Dense': function (r) { return ['+' + r + ' Strength and Stamina, and much heavier, without getting any bigger.']; },
      'Tongue Lash': function (r) { return ['Toughness against DC 15 + your Strength + ' + r + '.', 'Reach costs 1 more point per 5 feet.']; },
      'Tongue Snare': { cost: function (r) { return r + ' ranks \u00F7 2 = ' + Math.ceil(r / 2) + ' PP'; }, f: function (r) { return ['Pull up to ' + at(MASS, r) + ' toward you, as if with Strength ' + r + '.']; } },
      'Possession': { get max() { return PL; }, f: function (r) { return ['Will against DC ' + (10 + r) + '. Dazed, then following your orders, then yours completely.', NOROLL]; } },
      'Telekinesis': function (r) { return ['Lift up to ' + at(MASS, r) + ' with Strength ' + r + ', or hit with it for Toughness DC ' + (15 + r) + '.']; },
      'Regenerative Absorption': function (r) { return ['Hits of that kind heal you, up to ' + r + ' extra, fading. +' + r + ' Toughness against them that weak hits can\'t pass.', DEF]; },
      'Regenerative Absorption Plus': function (r) { return ['Any hit heals you, up to ' + r + ' extra, fading. +' + r + ' Toughness that weak hits can\'t pass.', DEF]; },
      'Damage Berserker Plus': function (r) { return ['Any hit gives you up to +' + r + ' Strength for a while, and +' + r + ' Toughness that weak hits can\'t pass.', DEF]; },
      'Improved Reflexive Immunity': function (r) { return [(5 * r) + ' points of immunity, shifted on the spot to whatever is hurting you.']; },
      'Superior Deflection': function (r) { return ['Knock away an attack on someone else using ' + r + ' as your defense, and send it back at the attacker.', '\u22122 at medium range, \u22125 at long range.']; }
    };
    root.ANTH_RANKS = R;
    root.ANTH_RANKS_AT = setLevel;
})(typeof self !== 'undefined' ? self : globalThis);
