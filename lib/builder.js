// The game's character creator, one step at a time. The website builder (js/studio.js) is the model for every step:
// the same rows, prices, limits and words. The game draws what this hands it and sends back one click at a time;
// it does no rule maths of its own. Answers come as JSON, or as plain lines for the game, which has no JSON reader:
// one record a line, fields split by a tab, the first field saying what the record is.
import { SHEET, HUMAN, isEnded } from './server.js';
import * as HUMANS from './human-steps.js';

export const BUILDER = (function () {
  const STEPS = ['budget', 'abilities', 'defenses', 'skills', 'advantages', 'powers', 'gear', 'story', 'profile', 'review'];
  const TITLES = ['Choose your budget', 'Abilities', 'Defenses', 'Skills', 'Advantages', 'Powers', 'Gear', 'Story', 'Profile', 'Review'];
  const TAGS = [
    'Pick your starting Power Points. You can decide who your character is after you’ve chosen their abilities and powers.',
    'Each rank costs 2 PP. Changes flow into your attacks, defenses and skills.',
    'Buy additional ranks for 1 PP each. Toughness comes from Stamina, armor, powers and Defensive Roll.',
    'Two skill ranks cost 1 PP across all skills. An odd rank rounds up.',
    'Each rank costs 1 PP. Buying gear includes the necessary Equipment ranks automatically.',
    'Choose a power, adjust its rank, then add extras or flaws.',
    'Choose items directly. Every 5 equipment points (EP) or fraction used costs one Equipment rank.',
    'Pick a motivation and at least one complication. Add details to make them your own.',
    'Give the city a face to remember and decide who lives behind the mask.',
    'Check the sheet over, then send it to staff.'
  ];
  // Where each of the sheet's checks is fixed, in the game's step names.
  const ISSUE_STEP = { who: 'profile', points: 'budget', abil: 'abilities', def: 'defenses', skills: 'skills', adv: 'advantages', powers: 'powers', gear: 'gear', story: 'story' };
  const IMPACT = ['Unarmed damage', 'Toughness & Fortitude', 'Dodge & initiative', 'Ranged attacks', 'Parry & close attacks', 'Investigation & technology', 'Will & perception', 'Persuasion & deception'];
  const DEF_NOTE = ['Evade ranged attacks', 'Block close attacks', 'Resist physical effects', 'Resist damage', 'Resist mental effects'];
  const GEAR_RENAMED = { 'Chain': 'Chain armor', 'Small': 'Small shield', 'Medium': 'Medium shield', 'Large': 'Large shield' };
  const SPECIALTIES = {
    'Expertise': ['Law', 'Medicine', 'Streetwise', 'Science', 'Journalism', 'Occult', 'Engineering', 'History', 'Criminology'],
    'Ranged Combat': ['Pistol', 'Bow', 'Rifle', 'Blast', 'Throwing stars'],
    'Close Combat': ['Unarmed', 'Sword', 'Knife', 'Staff', 'Claws']
  };
  const GENDERS = ['Woman', 'Man', 'Nonbinary', 'Agender', 'Genderfluid', 'Unknown'];

  const num = (v, d) => { v = Number(v); return isFinite(v) ? v : (d || 0); };
  const sgn = n => (n < 0 ? '-' : '+') + Math.abs(n);
  const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : '');
  const rk = n => (globalThis.ANTH_RANKS || {})[n];
  function rankInfo(n, r, pw) { const d = rk(n), f = typeof d === 'function' ? d : d && d.f; try { return f ? f(r, pw)[0] : ''; } catch (e) { return ''; } }
  function rankMax(n) { const d = rk(n); return (d && (d.max || (d.steps && d.steps[d.steps.length - 1]))) || 20; }
  function defaultRank(x) { const d = rk(x.n); return d && d.steps ? d.steps[0] : Math.min(rankMax(x.n), (x.c === 'attack' || /Attack/.test(x.tag)) ? 4 : 2); }
  // The +/− buttons a counter allows.
  const pm = (v, lo, hi) => [v > lo ? '-' : '', v < hi ? '+' : ''].filter(Boolean);
  const label = x => x.g || ({ move: 'Movement', sense: 'Senses' })[x.c] || (x.c ? cap(x.c) : String(x.ab || '').toUpperCase());
  const pid = (p, j) => String(p.id || 'i' + j);

  // One row the game draws. kind: step, add, drop, tog, pick, text, big or head.
  // text is only on a row that holds two answers: a choice, and the words that go with it.
  function row(id, kind, title, o) {
    o = o || {};
    const r = { id, kind, title, note: o.note || '', value: o.value == null ? '' : String(o.value), cost: o.cost || '', flags: o.flags || [], extra: o.extra == null ? '' : String(o.extra) };
    if (o.options) r.options = o.options;
    if (o.text != null) r.text = String(o.text);
    return r;
  }
  // A pick-list's choices, without repeats. A value already on the sheet stays a choice even if it is the player's own.
  function choices(list, cur) {
    const out = [], seen = new Set();
    list.forEach(o => {
      const v = Array.isArray(o) ? String(o[0]) : String(o), l = Array.isArray(o) ? String(o[1]) : String(o);
      if (seen.has(v)) return; seen.add(v); out.push({ value: v, label: l });
    });
    if (cur != null && cur !== '' && !seen.has(String(cur))) out.push({ value: String(cur), label: String(cur) });
    return out;
  }
  const advOf = (ch, n) => ch.adv.find(a => a.n === n);

  /* ---------- the choices some rows offer ---------- */
  function specChoices(c, a) {
    const r = a.n === 'Ranged Combat', active = a.n === 'Expertise' ? [] : c.cs.attacks.filter(t => !t.noRoll && !!t.ranged === r).map(t => t.name);
    return choices([['', 'Choose one'], ...active, ...(SPECIALTIES[a.n] || [])], a.s);
  }
  function specsOf(c, kind, cur) { return choices([['', 'None'], ...c.ch.spec.filter(s => s.s && s.n === kind).map(s => s.s)], cur); }
  function advNoteChoices(c, n, cur) {
    if (n === 'Precise Attack') {   // one thing for each rank, so the choices are whole sets; four ranks leave nothing to choose
      const sets = SHEET.preciseSets(Math.max(1, num((advOf(c.ch, n) || {}).r, 1)));
      return sets.length ? choices([['', 'Choose'], ...sets], cur) : null;
    }
    const skills = c.rules.skills.map(x => x.n), list = ({
      'Skill Mastery': skills, 'Fascinate': skills, 'Ultimate Effort': skills.concat(c.cs.attacks.map(x => x.name)),
      'Daze': ['Deception', 'Intimidation'], 'Favored Environment': ['Urban', 'Underwater', 'Airborne', 'Underground'],
      'Benefit': ['Wealth', 'Status', 'Security clearance', 'Alternate identity']
    })[n];
    return list ? choices([['', 'None'], ...list], cur) : null;
  }
  function traitChoices(c, cur) {
    return choices([['', 'Choose a trait'], ...SHEET.ABIL.map(([k, n]) => ['ab:' + k, n]), ...SHEET.DEFS.filter(d => d[0] !== 'tough').map(([k, n]) => ['def:' + k, n]),
      ...c.rules.skills.filter(x => !SHEET.SPECIALIZED[x.n]).map(x => ['sk:' + x.n, x.n]), ...c.ch.spec.filter(a => a.s).map(a => ['sk:' + a.n + ': ' + a.s, a.n + ': ' + a.s])], cur);
  }
  function checkChoices(c, cur) {
    return choices([['', 'Choose a roll'], ...c.rules.skills.filter(s => !SHEET.SPECIALIZED[s.n]).map(s => s.n), ...c.ch.spec.filter(s => s.s).map(s => s.n + ': ' + s.s), ...SHEET.ABIL.map(b => b[1])], cur);
  }

  // Each kind of complication is taken once, so a row is offered its own kind and the ones nothing else on the sheet has.
  function troubleKinds(rules, list, own) { return rules.complications.map(x => x.n).filter(n => n === own || !list.some(k => k.n === n)); }
  function troubleChoices(rules, list, k) { return choices(k.n ? troubleKinds(rules, list, k.n) : [['', 'Choose one'], ...troubleKinds(rules, list)], k.n); }

  /* ---------- lists: search, filter chips, paging ---------- */
  function chips(list, o) { return [...new Set(list.map(label))].map(l => ({ id: l, label: l, on: o.cat === l })).concat([{ id: 'yours', label: 'Yours', on: o.cat === 'yours' }]); }
  function keep(x, o, yours) {
    if (o.cat === 'yours' ? !yours : o.cat && label(x) !== o.cat) return false;
    return !o.q || (x.n + ' ' + (x.d || '') + ' ' + label(x) + ' ' + (x.tag || '')).toLowerCase().includes(o.q.toLowerCase());
  }
  // groups: one array of rows per thing on the list; a thing's rows stay on one page, and a heading goes with the
  // thing after it. A page holds at most count rows (one thing longer than that has a page to itself).
  // total and from count rows. A from inside a thing starts the page at that thing.
  function page(groups, o) {
    const gs = [];
    groups.forEach(g => {
      if (!g || !g.length) return;
      const prev = gs[gs.length - 1];
      if (prev && prev.every(r => r.kind === 'head')) prev.push(...g); else gs.push(g.slice());
    });
    const total = gs.reduce((n, g) => n + g.length, 0), want = Math.min(o.from, Math.max(0, total - 1));
    let at = 0, i = 0;
    while (i < gs.length && at + gs[i].length <= want) { at += gs[i].length; i++; }
    const rows = [];
    for (; i < gs.length; i++) { if (rows.length && rows.length + gs[i].length > o.count) break; rows.push(...gs[i]); }
    return { total, from: at, rows };
  }
  function head(i, chipList, info, pg, sel) { return { title: TITLES[i], sub: TAGS[i], chips: chipList, info: info || '', total: pg ? pg.total : 0, from: pg ? pg.from : 0, sel: sel || '' }; }

  /* ---------- the left panel, sent with every answer ---------- */
  function attackLine(a) {
    return (a.noRoll ? 'no roll to hit' : sgn(a.bonus) + ' to hit') + ' - ' + (a.eff || 'Damage') + ' ' + a.effRank + ', ' + (a.area ? 'area' : a.ranged ? 'ranged' : 'close') +
      (a.critOn && a.critOn < 20 ? ', crits on ' + a.critOn + '-20' : '');
  }
  function panel(c) {
    const { row: r, ch, cs } = c, nm = SHEET.namesOf(ch.id);
    const atk = cs.attacks.filter(a => a.name !== 'Unarmed').concat(cs.attacks.filter(a => a.name === 'Unarmed')).slice(0, 4);
    const ab = {}, defs = {};
    SHEET.ABIL.forEach(a => { ab[a[0]] = cs.ab[a[0]]; });
    SHEET.DEFS.forEach(d => { defs[d[0]] = cs.defs[d[0]]; });
    return {
      name: (nm.first + ' ' + nm.last).trim(), hero: String(ch.id.hero || ''), left: cs.left, budget: cs.budget, pl: cs.pl, status: r.status, ready: !!cs.ok,
      abilities: ab, defenses: defs, attacks: atk.map(a => ({ name: a.name, line: attackLine(a) })),
      todo: cs.issues.filter(x => x.lvl === 'err' || x.lvl === 'todo').map(x => ({ step: (ch.kind === 'human' ? HUMAN.PAGE_OF[x.step] || x.step : ISSUE_STEP[x.step]) || 'review', msg: x.msg })),
      warn: cs.issues.filter(x => x.lvl === 'warn').map(x => x.msg)
    };
  }

  // A trait's own words, then what a fight can't do with it yet (see sheet.js).
  const said = (d, note) => note ? d + (/[.!?]$/.test(d) ? ' ' : '. ') + note : d;

  /* ---------- the steps ---------- */
  const VIEW = {
    budget(c) {
      const { ch, cs, rules } = c, roll = ch.pp.roll, g = ch.pp.mode === 'gamble';
      const span = (rules.gamble + 2) + '-' + (rules.gamble + 20);
      const rows = [
        row('safe', 'big', 'Safe', { note: 'A fixed budget from the start.', value: rules.safe, flags: [ch.pp.mode === 'safe' ? 'on' : '', roll ? 'no:Rolled. It stays with this character.' : ''].filter(Boolean) }),
        row('gamble', 'big', 'Gamble', {
          note: roll ? 'Rolled ' + roll.a + ' + ' + roll.b + ' + ' + rules.gamble + '. It stays with this character.' : g ? 'Chosen. Roll 2d10 + ' + rules.gamble + ' when you’re ready.' : 'Choose it, then roll 2d10 + ' + rules.gamble + '.',
          value: roll ? roll.total : span, flags: [g ? 'on' : '', g && !roll ? 'roll' : ''].filter(Boolean)
        })
      ];
      return { head: head(0, [rules.safe + ' PP or ' + span, ch.pp.mode ? 'Budget ' + cs.budget + ' PP' : 'Not chosen yet'], 'Both choices average ' + rules.safe + ' points. The roll changes your budget. Your power level stays at ' + cs.pl + '.' + (cs.earned ? ' The ' + cs.earned + ' points you’ve earned are added to either one.' : '') + (g && !roll ? ' Counting on ' + rules.safe + ' until you roll.' : '')), rows };
    },

    abilities(c) {
      const { ch, cs } = c;
      const rows = SHEET.ABIL.map(([k, n], i) => {
        const b = num(ch.ab[k]);
        return row(k, 'step', n, { note: IMPACT[i] + ' · effective ' + sgn(cs.ab[k]) + (cs.ab[k] !== b ? ', changed by powers' : ''), value: b, cost: 2 * b + ' PP', flags: pm(b, -5, 12), extra: sgn(cs.ab[k]) });
      });
      rows.push(row('unarmed', 'pick', 'Unarmed specialty', { note: 'Add a Close Combat specialty in Skills to train a particular attack.', value: ch.unarmed || '', options: specsOf(c, 'Close Combat', ch.unarmed) }));
      return { head: head(1, ['2 PP a rank', cs.spent.ab + ' PP here'], 'Changes flow into your attacks, defenses and skills.'), rows };
    },

    defenses(c) {
      const { ch, cs } = c, d = cs.defs, CAP = cs.pl * 2;
      const vest = Number((cs.toughNotes.join('').match(/\+(\d+)/) || [])[1] || 0);
      const caps = [['Dodge', d.dodge, 'Toughness', d.tough + vest], ['Parry', d.parry, 'Toughness', d.tough + vest], ['Fortitude', d.fort, 'Will', d.will]]
        .map(([a, x, b, y]) => a + ' ' + x + ' + ' + b + ' ' + y + ' = ' + (x + y) + ' of ' + CAP).join(' · ');
      const rows = SHEET.DEFS.map(([k, n, b], i) => {
        const note = DEF_NOTE[i] + ' · ' + b.toUpperCase() + ' ' + sgn(cs.ab[b]);
        if (k === 'tough') return row(k, 'step', n, { note: note + ' · from Stamina, armor, powers and Defensive Roll', extra: sgn(d[k]) });
        const v = num(ch.def[k]);
        return row(k, 'step', n, { note, value: v, cost: v + ' PP', flags: pm(v, 0, 15), extra: sgn(d[k]) });
      });
      return { head: head(2, ['1 PP a rank', cs.spent.def + ' PP here'], caps), rows };
    },

    skills(c) {
      const { ch, cs, rules, o } = c;
      const items = rules.skills.filter(x => keep(x, o, SHEET.SPECIALIZED[x.n] ? ch.spec.some(a => a.n === x.n) : num(ch.sk[x.n]) > 0)).map(x => {
        const n = x.n;
        if (SHEET.SPECIALIZED[n]) {
          const out = [row('spec:' + n, 'add', n, { note: x.d, cost: x.ab.toUpperCase(), flags: ch.spec.some(a => a.n === n) ? ['yours'] : [] })];
          ch.spec.forEach((a, j) => {
            if (a.n !== n) return;
            const r = num(a.r), tot = cs.ab[x.ab] + r;
            out.push(row('spec#' + j, 'step', n + ': ' + (a.s || 'not named yet'), { note: 'Total ' + sgn(tot), value: r, flags: pm(r, 0, 20), extra: sgn(tot) }));
            out.push(row('spec#' + j + ':s', 'pick', '', { note: n === 'Expertise' ? 'Field of expertise' : 'Attack', value: a.s || '', options: specChoices(c, a), flags: ['own'], extra: 40 }));
          });
          return out;
        }
        const r = num(ch.sk[n]), t = cs.skills.find(s => s.n === n && s.s === undefined) || { total: 0, has: false };
        const shown = x.trained && !t.has ? 'training required' : 'total ' + sgn(t.total);
        return [row('sk:' + n, 'step', n, { note: x.ab.toUpperCase() + (x.trained ? ' · trained' : '') + ' · ' + shown, value: r, flags: pm(r, 0, 20), extra: x.trained && !t.has ? '' : sgn(t.total) })];
      });
      return { head: head(3, ['1 PP per 2 ranks', cs.spent.sk + ' PP here'], cs.skRanks % 2 ? 'Your next skill rank is already paid for.' : 'The next point buys two ranks.'), filters: chips(rules.skills, o), groups: items };
    },

    advantages(c) {
      const { ch, cs, rules, o } = c;
      const items = rules.advantages.filter(x => keep(x, o, !!advOf(ch, x.n))).map(x => {
        const n = x.n, a = advOf(ch, n), idx = ch.adv.indexOf(a), r = a ? Math.max(1, num(a.r, 1)) : 0, eq = n === 'Equipment', hi = SHEET.advMax(n, cs.pl) || 20;
        const base = { note: said(x.d, SHEET.advNote(n, a)), extra: label(x) };
        if (SHEET.PARKED[n] && !a) return [row('adv:' + n, 'add', n, Object.assign({}, base, { flags: ['no:Not available yet'] }))];
        let first;
        if (eq) { const lo = Math.ceil(cs.ep.spent / 5); first = row('adv:' + n, 'step', n, Object.assign({}, base, { note: 'At least ' + lo + ' for your gear · ' + cs.ep.have + ' EP to spend', value: r, cost: r + ' PP', flags: pm(r, lo, hi) })); }
        else if (x.ranked) first = a ? row('adv:' + n, 'step', n, Object.assign({}, base, { value: r, cost: r + ' PP', flags: ['yours', ...pm(r, 0, hi)] })) : row('adv:' + n, 'add', n, Object.assign({}, base, { cost: '1 PP a rank' }));
        else first = a ? row('adv:' + n, 'drop', n, Object.assign({}, base, { cost: '1 PP', flags: ['yours'] })) : row('adv:' + n, 'add', n, Object.assign({}, base, { cost: '1 PP' }));
        const out = [first];
        if (a && !eq) {
          if (n === 'Improved Critical') out.push(row('adv#' + idx + ':atk', 'pick', '', { note: 'With which attack', value: a.atk || '', options: choices([['', 'Choose an attack'], ...cs.attacks.map(k => k.name)], a.atk) }));
          const list = advNoteChoices(c, n, a.note);
          if (n === 'Precise Attack') out.push(...(list ? [row('adv#' + idx + ':note', 'pick', '', { note: 'What it ignores', value: a.note || '', options: list })] : []));
          else out.push(list ? row('adv#' + idx + ':note', 'pick', '', { note: 'Detail', value: a.note || '', options: list, flags: ['own'], extra: 60 })
            : row('adv#' + idx + ':note', 'text', '', { note: 'Details (optional)', value: a.note || '', extra: 60 }));
        }
        return out;
      });
      return { head: head(4, ['1 PP a rank', cs.spent.adv + ' PP here'], 'Buying gear takes the Equipment ranks it needs for you.'), filters: chips(rules.advantages, o), groups: items };
    },

    powers(c) {
      const { ch, cs, rules, o } = c;
      const j = o.sel ? ch.powers.findIndex((p, k) => pid(p, k) === o.sel) : -1;
      const rows = [];
      if (ch.powers.length) {
        rows.push(row('', 'head', 'Your powers'));
        ch.powers.forEach((p, j) => {
          const q = cs.powers[j];
          rows.push(row('open:' + pid(p, j), 'drop', p.name ? p.name + ' (' + p.n + ')' : p.n, { note: q.missing ? 'This power isn’t in the rules any more. Remove it.' : said(SHEET.powerLine(q, rules), SHEET.powerNote(p.n, p)), value: num(p.r, 1), cost: q.cost + ' PP', extra: 'Change', flags: pid(p, j) === o.sel ? ['on'] : [] }));
        });
        rows.push(row('', 'head', 'Add a power'));
      }
      const items = rules.powers.filter(x => keep(x, o, ch.powers.some(p => p.n === x.n))).map(x => {
        const mine = ch.powers.some(p => p.n === x.n);
        return [row('pw:' + x.n, 'add', x.n, { note: said(x.d, SHEET.powerNote(x.n)), cost: x.cost, extra: x.tag, flags: SHEET.PARKED[x.n] ? ['no:Not available yet'] : mine ? ['yours', 'no:Already on your sheet'] : [] })];
      });
      return { head: head(5, [ch.powers.length + (ch.powers.length === 1 ? ' power' : ' powers'), cs.spent.pw + ' PP here'], 'Add a power, then open it to set its rank, extras and flaws.', null, j >= 0 ? o.sel : ''), filters: chips(rules.powers, o), groups: rows.map(r => [r]).concat(items),
        x: j >= 0 ? onePower(c, j) : null, error: o.sel && j < 0 ? 'That power isn’t on your sheet any more.' : '' };
    },

    gear(c) {
      const { ch, cs, rules, o } = c;
      const owns = n => ch.gear.some(g => g.n === n);
      const items = rules.gear.filter(x => (x.offered !== false || owns(x.n)) && keep(x, o, owns(x.n))).map(x => {
        const first = ch.gear.findIndex(g => g.n === x.n);
        if (first < 0) {
          const more = Math.max(0, Math.ceil((cs.ep.spent + x.ep - cs.ep.have) / 5));
          return [row('gear:' + x.n, 'add', x.n, { note: x.d, cost: x.ep + ' EP' + (more ? ' · +' + more + ' PP' : ''), extra: x.g })];
        }
        const count = ch.gear.filter(g => g.n === x.n).length, hit = cs.attacks.find(a => a.item === x.n);
        const out = [row('gear:' + x.n, 'drop', x.n, { note: x.d, value: count, cost: x.ep + ' EP', extra: x.g, flags: ['yours'] }),
          row('gear#' + first + ':note', 'text', '', { note: 'Your name for it (optional)', value: ch.gear[first].note || '', extra: 32 })];
        if (hit) { const kind = hit.ranged ? 'Ranged Combat' : 'Close Combat', cur = (ch.gearSpec || {})[x.n] || ''; out.push(row('gearSpec:' + x.n, 'pick', '', { note: kind + ' specialty', value: cur, options: specsOf(c, kind, cur) })); }
        return out;
      });
      // Anything not on the list: the player names it and its price, and staff confirm it.
      if (!o.q && (!o.cat || (o.cat === 'yours' && ch.custom.length))) {
        const out = [row('custom', 'add', 'Something not on the lists', { note: 'A car, a hideout, a phone tap or special kit. Staff confirm the price.', cost: ch.custom.reduce((v, k) => v + Math.max(0, num(k.ep)), 0) + ' EP', flags: ch.custom.length ? ['yours'] : [] })];
        ch.custom.forEach((k, j) => {
          out.push(row('custom#' + j + ':n', 'text', 'Item', { value: k.n || '', extra: 40 }));
          out.push(row('custom#' + j + ':ep', 'step', '', { note: 'Equipment points', value: num(k.ep), flags: pm(num(k.ep), 0, 40) }));
          out.push(row('custom#' + j + ':note', 'text', '', { note: 'What it is and what it does', value: k.note || '', extra: 200 }));
          out.push(row('custom#' + j, 'drop', '', { note: 'Remove it' }));
        });
        items.push(out);
      }
      const free = cs.ep.have - cs.ep.spent, eq = advOf(ch, 'Equipment');
      return { head: head(6, [cs.ep.spent + ' of ' + cs.ep.have + ' EP', (eq ? Math.max(1, num(eq.r, 1)) : 0) + ' PP in Equipment'], free > 0 ? 'You can spend another ' + free + ' EP without adding Equipment ranks.' : 'Your next item adds Equipment ranks for you.'), filters: chips(rules.gear.filter(x => x.offered !== false || owns(x.n)), o), groups: items };
    },

    story(c) {
      const { row: r, ch, rules } = c, mo = ch.story.motivation || {}, mot = rules.motivations.find(m => m.n === mo.n);
      // A complication still waiting for its kind holds nothing, so a locked sheet leaves it out.
      const locked = r.status === 'approved' || isEnded(r), list = ch.story.complications.filter(k => k.n || !locked);
      const rows = [
        row('motivation', 'pick', 'Motivation', { note: mot ? mot.d : 'Choose what drives your character.', value: mo.n || '', options: choices([['', 'Choose one'], ...rules.motivations.map(m => m.n)], mo.n) }),
        row('motivation:note', 'text', 'Why it matters', { value: mo.note || '', extra: 600 }),
        row('mutation', 'text', 'Your mutation', { note: 'Where did their abilities come from?', value: ch.story.mutation || '', extra: 1000 }),
        row('', 'head', 'Complications')
      ];
      // One row per complication: its kind, and once that's picked, a box beside it for the details.
      list.forEach((k, j) => {
        const x = rules.complications.find(q => q.n === k.n);
        rows.push(row('comp:' + j, 'pick', '', Object.assign({ value: k.n || '', options: troubleChoices(rules, list, k) },
          k.n ? { note: x ? x.d : '', text: k.note || '', extra: 300, flags: ['own', 'drop'] } : { note: 'Choose what kind it is.', flags: ['drop'] })));
      });
      if (troubleKinds(rules, list).length) rows.push(row('addcomp', 'add', list.length ? 'Add another' : 'Add a complication', { flags: list.some(k => !k.n) ? ['no:Choose a kind for the empty one first'] : [] }));
      const n = list.filter(k => k.n).length;
      return { head: head(7, [mo.n || 'No motivation yet', n + (n === 1 ? ' complication' : ' complications')], 'Add as many complications as fit. Describe how each could change a scene.'), rows };
    },

    profile(c) {
      const { ch, cs } = c, nm = SHEET.namesOf(ch.id), bad = cs.issues.find(i => i.key === 'name' && i.lvl === 'err');
      const rows = [
        row('first', 'text', 'First name', { value: nm.first, extra: 32 }),
        row('last', 'text', 'Last name', { value: nm.last, extra: 32 }),
        row('hero', 'text', 'Alias', { note: 'Optional. What the city calls them.', value: ch.id.hero || '', extra: 40 }),
        row('gender', 'pick', 'Gender', { value: ch.id.gender || '', options: choices([['', 'Not given'], ...GENDERS], ch.id.gender), flags: ['own'], extra: 30 }),
        row('identity', 'pick', 'Identity', { note: ch.id.identity === 'public' ? 'Their civilian identity is public knowledge.' : 'The public doesn’t know their civilian identity.', value: ch.id.identity === 'public' ? 'public' : 'secret', options: choices([['secret', 'Secret'], ['public', 'Public']]) }),
        row('shows', 'pick', 'Can people tell by looking?', { value: ch.story.shows || '', options: choices([['', 'Not chosen'], ['no', 'No'], ['sometimes', 'Sometimes'], ['yes', 'Yes']]) }),
        row('look', 'text', 'Look', { note: 'Silhouette, costume, distinguishing marks', value: ch.story.look || '', extra: 300 })
      ];
      return { head: head(8, ['', ''], bad ? bad.msg : 'Letters, spaces, hyphens and apostrophes. First and last name together: 32 characters at most.'), rows };
    },

    review(c) {
      const { row: r, cs } = c, fix = cs.issues.filter(x => x.lvl === 'err' || x.lvl === 'todo').length;
      const flags = r.status === 'submitted' ? ['no:Already with staff'] : r.status === 'approved' ? ['no:Already approved'] : fix ? ['no:' + fix + ' to fix first'] : [];
      const info = r.status === 'submitted' ? 'With staff now. A change from here takes it back out of their queue.'
        : r.status === 'changes' && r.staff_note ? 'Staff sent it back: ' + r.staff_note : 'Check the sheet over, then send it to staff.';
      const todo = panel(c).todo, go = STEPS.map((s, i) => {
        const mine = todo.filter(t => t.step === s);
        return mine.length ? row('go:' + i, 'drop', TITLES[i], { note: mine[0].msg + (mine.length > 1 ? ' And ' + (mine.length - 1) + ' more.' : ''), extra: 'Go there' }) : null;
      }).filter(Boolean);
      return { head: head(9, [cs.spent.total + ' of ' + cs.budget + ' PP', fix + ' to fix'], info), rows: go.concat([row('send', 'add', 'Send to staff', { note: cs.ok ? 'Ready to send.' : 'Fix what’s listed first.', flags })]) };
    }
  };

  // One power, opened: its rank, its choices, and every extra and flaw it could take.
  function onePower(c, j) {
    const { ch, cs, rules, o } = c, p = ch.powers[j], id = pid(p, j), x = rules.powers.find(k => k.n === p.n), q = cs.powers[j];
    if (!x) return { head: head(5, ['', ''], ''), groups: [[row('pw#' + id, 'drop', p.name || p.n, { note: 'This power isn’t in the rules any more. Remove it.' })]] };
    const m = SHEET.powerModel(x), fixed = m.kind === 'form' || m.kind === 'total', pre = 'pw#' + id + ':', r = num(p.r, 1), rows = [];
    const picked = SHEET.byPicks(p.n) ? SHEET.picksOf(p) : null;       // Concealment, Senses, Movement and Immunity: their rank follows what's picked
    const list = SHEET.LISTS[p.n];                                     // the last three pick off a list
    if (picked) rows.push(row(pre + 'r', 'step', 'Rank', { note: SHEET.pickSays(p), value: r, cost: q.cost + ' PP' }));
    else if (!fixed) {
      const steps = rk(p.n) && rk(p.n).steps, max = rankMax(p.n);
      const fl = steps ? [steps.some(v => v < r && v >= 1) ? '-' : '', steps.some(v => v > r && v <= max) ? '+' : ''].filter(Boolean) : pm(r, 1, max);
      rows.push(row(pre + 'r', 'step', 'Rank', { note: rankInfo(p.n, r, p), value: r, cost: q.cost + ' PP', flags: fl }));
    }
    if (p.n === 'Concealment') SHEET.HIDE_FROM.forEach(k => rows.push(row(pre + k[0], 'pick', k[1], {
      value: num(p[k[0]]), options: choices([['0', 'Not hidden'], ...k[2].map((l, v) => [String(v + 1), cap(l[0]) + ' · ' + l[1] + (l[1] === 1 ? ' rank' : ' ranks')])]) })));
    if (m.totals && m.totals.length > 1) rows.push(row(pre + 'tot', 'pick', 'Version', { value: num(p.tot, m.totals[0]), options: choices(m.totals.map(t => [String(t), SHEET.versionName(p.n, t)])) }));
    if (m.kind === 'form') {
      rows.push(row(pre + 'formPts', 'text', 'Points in the powers of this form', { value: num(p.formPts), extra: 3 }));
      rows.push(row(pre + 'act', 'pick', 'Changing takes', { value: p.act === 'std' ? 'std' : 'move', options: choices([['move', 'A move action (-1)'], ['std', 'Your standard action (-2)']]) }));
    }
    if (m.prMax && !m.byStr) rows.push(row(pre + 'pr', 'pick', 'Price tier', { value: num(p.pr, m.prMin), options: choices(Array.from({ length: m.prMax - m.prMin + 1 }, (_, k) => [String(k + m.prMin), (k + m.prMin) + ' PP a rank'])) }));
    if (m.kind === 'trait' || p.n === 'Energy Absorption') rows.push(row(pre + 'trait', 'pick', 'Boosted trait', { value: p.trait || '', options: traitChoices(c, p.trait) }));
    SHEET.asksOf(p).forEach(a => rows.push(row(pre + a.k, 'pick', a.n, { value: a.value, options: choices(a.options) })));
    if (p.n === 'Damage') rows.push(row(pre + 'str', 'pick', 'Strength', { value: p.str === false ? 'false' : 'true', options: choices([['true', 'Add Strength'], ['false', 'Standalone damage']]) }));
    const atk = cs.attacks.find(a => a.power === p.n && a.name === (p.name || p.n));
    if (atk && !atk.noRoll) { const kind = atk.ranged ? 'Ranged Combat' : 'Close Combat'; rows.push(row(pre + 'spec', 'pick', kind + ' specialty', { value: p.spec || '', options: specsOf(c, kind, p.spec) })); }
    rows.push(row(pre + 'name', 'text', 'Power name (optional)', { value: p.name || '', extra: 32 }));
    rows.push(row(pre + 'look', 'text', 'What it looks like', { value: p.look || '', extra: 120 }));
    rows.push(row('pw#' + id, 'drop', 'Remove power', { note: 'Takes it off your sheet with its extras and flaws.' }));

    const has = n => p.mods.some(k => k.n === n);
    const mods = rules.mods.filter(md => {
      if (o.xcat === 'senses' && list) return false;
      if (!has(md.n) && fixed && SHEET.modModel(md).per === 'rank') return false;   // a fixed price has no ranks to change
      return !(o.xcat === 'extras' && md.k !== 'extra' || o.xcat === 'flaws' && md.k !== 'flaw' || o.xcat === 'yours' && !has(md.n));
    });
    const sorted = mods.filter(md => has(md.n)).concat(mods.filter(md => !has(md.n)));
    const items = sorted.map(md => {
      const k = p.mods.findIndex(y => y.n === md.n), y = p.mods[k], mm = SHEET.modModel(md), base = 'mod#' + id + ':' + md.n;
      const out = [row(base, 'tog', md.n, { note: said(md.d, SHEET.modNote(p, y || { n: md.n, v: 1 }, x)), value: y ? 1 : 0, cost: md.cost, extra: md.k })];
      if (y) {
        if (mm.opts.length > 1) out.push(row(base + ':v', 'pick', '', { note: 'How much', value: num(y.v, mm.opts[0]), options: choices(mm.opts.map(v => [String(v), String(v)])) }));
        if (mm.each) { const n = Math.max(1, num(y.c, 1)); out.push(row(base + ':c', 'step', '', { note: 'Times taken', value: n, flags: pm(n, 1, 20) })); }
        if (md.n === 'Alternate Resistance') out.push(row(base + ':def', 'pick', '', { note: 'Resisted by', value: y.def || '', options: choices([['', 'Choose a defense'], 'Dodge', 'Fortitude', 'Will', 'Toughness'], y.def) }));
        if (md.n === 'Check Required') out.push(row(base + ':skill', 'pick', '', { note: 'Roll', value: y.skill || '', options: checkChoices(c, y.skill) }));
        out.push(row(base + ':note', 'text', '', { note: 'Note (optional)', value: y.note || '', extra: 60 }));
      }
      return out;
    });
    // Sub-headings where the list moves from this power's own to extras to flaws.
    const groups = rows.map(r => [r]);
    // Everything on the list it could add, what they have first.
    const picks = !list || o.xcat === 'extras' || o.xcat === 'flaws' ? [] : picked.filter(s => s.now).concat(picked.filter(s => !s.now && o.xcat !== 'yours'));
    if (picks.length) groups.push([row('', 'head', list.head)]);
    picks.forEach(s => {
      const base = 'sense#' + id + ':' + s.k;
      const out = [row(base, 'tog', s.n, { note: said(s.d, s.idle), value: s.now ? 1 : 0, cost: s.each + (s.each === 1 ? ' rank' : ' ranks') + (s.most > 1 ? ' each' : ''), extra: 'extra' })];
      if (s.now && s.most > 1) out.push(row(base + ':c', 'step', '', { note: s.k === 'other' ? 'Ranks' : 'Times taken', value: s.now, flags: pm(s.now, 1, s.most) }));
      if (s.ask) out.push(row(base + ':note', 'text', '', { note: s.ask, value: s.note, extra: 60 }));
      groups.push(out);
    });
    let last = null;
    items.forEach(g => {
      const t = g[0], grp = t.value === '1' ? 'On this power' : t.extra === 'flaw' ? 'Flaws: make it cheaper' : 'Extras: make it better';
      if (grp !== last) { groups.push([row('', 'head', grp)]); last = grp; }
      groups.push(g);
    });
    const CAP = cs.pl * 2;
    const info = atk ? (atk.noRoll ? 'No attack roll' : sgn(atk.bonus) + ' to hit') + ' · ' + (atk.dc ? atk.resist + ' DC ' + atk.dc : 'effect rank ' + atk.effRank) + ' · limit ' + (atk.noRoll ? atk.effRank + ' of ' + cs.pl : (atk.bonus + atk.effRank) + ' of ' + CAP) : x.tag + ' · ' + x.cost;
    const h = { title: p.name || p.n, sub: x.d, chips: [q.cost + ' PP', fixed ? x.cost : 'rank ' + r], info, total: 0, from: 0, sel: id };
    return { head: h, filters: [...(list ? [{ id: 'senses', label: list.tab, on: o.xcat === 'senses' }] : []), { id: 'extras', label: 'Extras', on: o.xcat === 'extras' }, { id: 'flaws', label: 'Flaws', on: o.xcat === 'flaws' }, { id: 'yours', label: 'On this power', on: o.xcat === 'yours' }], groups };
  }

  /* ---------- reading a step ---------- */
  // Humans have steps of their own (lib/human-steps.js). A game from before that has the ten steps above built in and draws
  // nothing else, so it's told to finish the character on the website. One that asks with paths=1 gets every step's line
  // (id, name, done, open) with each answer, whatever the character is, and draws the steps it's given.
  const ELSEWHERE = 'This character is a human. The creator in your game doesn’t have those pages yet, so finish them on anthology-rp.com/builder.';
  const stepsOf = (ch, o) => (ch.kind === 'human' && o.paths ? HUMANS.STEPS : STEPS);
  function stepLines(c) {
    if (c.ch.kind === 'human') return HUMANS.stepLines(c.cs);
    const todo = panel(c).todo;
    return STEPS.map((s, i) => ({ id: s, name: ['Budget', 'Abilities', 'Defenses', 'Skills', 'Advantages', 'Powers', 'Gear', 'Story', 'Profile', 'Review'][i], done: s !== 'review' && !todo.some(t => t.step === s), open: true }));
  }
  // The step somebody comes back to: for a human the first with something left to answer.
  const firstStep = (ch, rules) => (ch.kind === 'human' ? HUMANS.firstOpen(SHEET.compute(ch, rules)) : STEPS[0]);
  function opts(src) {
    const g = k => (src && typeof src.get === 'function' ? src.get(k) : src && src[k]);
    const n = (k, d) => { const x = parseInt(g(k), 10); return isFinite(x) ? x : d; };
    return { q: String(g('q') || '').trim(), cat: String(g('cat') || ''), sel: String(g('sel') || ''), from: Math.max(0, n('from', 0)), count: Math.min(40, Math.max(1, n('count', 8))),
      xcat: String(g('xcat') || ''), xfrom: Math.max(0, n('xfrom', 0)), xcount: Math.min(40, Math.max(1, n('xcount', 10))), paths: String(g('paths') || '') === '1' };
  }
  function view(row0, data, rules, step, o, error, notice) {
    const cs = SHEET.compute(data, rules), c = { row: row0, ch: data, cs, rules, o };
    globalThis.ANTH_RANKS_AT(cs.pl);   // the rank tables quote this hero’s limits
    const human = data.kind === 'human', old = human && !o.paths, pn = panel(c);
    if (old) return { step, error: error || ELSEWHERE, panel: pn, head: { ...head(STEPS.indexOf(step), ['', ''], ''), sub: ELSEWHERE }, filters: [], rows: [], x: null };
    const part = human ? HUMANS.view(c, step, row, choices) : VIEW[step](c);
    if (notice) pn.warn.unshift(notice);
    const pg = page(part.groups || part.rows.map(r => [r]), o);
    Object.assign(part.head, { total: pg.total, from: pg.from });
    let x = null;
    if (part.x) {
      const xp = page(part.x.groups, { from: o.xfrom, count: o.xcount });
      x = { head: Object.assign(part.x.head, { total: xp.total, from: xp.from }), filters: part.x.filters || [], rows: xp.rows };
    }
    const more = o.paths ? { kind: human ? 'human' : 'mutant', steps: stepLines(c), story: human ? HUMAN.story(data, SHEET.ABIL) : [] } : {};
    return { step, error: error || part.error || '', panel: pn, head: part.head, filters: part.filters || [], rows: pg.rows, x, ...more };
  }

  /* ---------- one click ---------- */
  // Keep enough Equipment for the gear, as the website does on every change.
  function equip(ch, rules) {
    const ix = SHEET.index(rules.gear);
    const ep = ch.gear.reduce((v, g) => { const it = ix[g.n] || ix[GEAR_RENAMED[g.n]]; return v + (it ? it.ep : 0); }, 0) + ch.custom.reduce((v, k) => v + Math.max(0, num(k.ep)), 0);
    const need = Math.max(Math.ceil(ep / 5), num(ch.reserve)), e = advOf(ch, 'Equipment');
    if (need) { if (e) e.r = need; else ch.adv.push({ n: 'Equipment', r: need, note: '' }); }
    else if (e) ch.adv.splice(ch.adv.indexOf(e), 1);
  }
  // Naming a combat specialty also points the matching attacks at it, as on the website.
  function linkSpecial(ch, cs, j, s) {
    const a = ch.spec[j], ranged = a.n === 'Ranged Combat', old = a.s;
    a.s = s;
    if (a.n === 'Expertise') return;
    const match = (k, name) => (old && k === old) || (!k && s && name === s);
    if (!ranged && match(ch.unarmed, 'Unarmed')) ch.unarmed = s;
    cs.attacks.filter(t => !t.noRoll && !!t.ranged === ranged).forEach(t => {
      if (t.item && match((ch.gearSpec || {})[t.item], t.name)) { ch.gearSpec = ch.gearSpec || {}; ch.gearSpec[t.item] = s; }
      const p = ch.powers.find(q => q.n === t.power && (q.name || q.n) === t.name);
      if (p && match(p.spec, t.name)) p.spec = s;
    });
  }
  function newPower(x) {
    const m = SHEET.powerModel(x), id = Math.random().toString(36).slice(2, 9);
    const p = { id, n: x.n, name: '', r: defaultRank(x), mods: [], look: '' };
    if (m.kind === 'total') p.tot = m.totals[0];
    if (m.prMax) p.pr = m.prMin;
    if (m.kind === 'form') { p.formPts = 0; p.act = 'move'; }
    return SHEET.firstPicks(p);
  }

  // Apply one click to the sheet. Returns { sel } for the view to open, { roll } or { send } for the route to carry out,
  // or { error } with a sentence for the player when the click can't be made. The sheet may be half-changed after an error.
  function act(row0, ch, rules, b) {
    try { return ch.kind === 'human' ? humanClick(row0, ch, rules, b || {}) : click(row0, ch, rules, b || {}); } catch (e) { if (e && e.no) return { error: e.no }; throw e; }
  }
  function humanClick(row0, ch, rules, b) {
    const no = m => { throw { no: m }; };
    if (!opts(b).paths) no(ELSEWHERE);
    return HUMANS.click(row0, ch, rules, b, no);
  }
  function click(row0, ch, rules, b) {
    const no = m => { throw { no: m }; };
    const id = String(b.row == null ? '' : b.row), d = String(b.do || ''), v = b.v;
    if (d === 'view') return { view: true };
    const cs = SHEET.compute(ch, rules), c = { row: row0, ch, cs, rules, o: {} };
    const delta = d === 'inc' ? 1 : d === 'dec' ? -1 : 0;
    const bump = (cur, lo, hi, what) => {
      if (!delta) no('Use inc or dec on ' + what + '.');
      const n = cur + delta;
      if (n < lo) no(what + ' can’t go below ' + lo + '.');
      if (n > hi) no(what + ' can’t go above ' + hi + '.');
      return n;
    };
    const text = max => {
      if (d !== 'set' && d !== 'pick') no('Use set to change this.');
      const s = String(v == null ? '' : v);
      if (s.length > max) no('That’s too long: ' + max + ' characters at most.');
      return s;
    };
    const pick = (list, own) => {
      if (d !== 'pick' && d !== 'set') no('Use pick to choose.');
      const s = String(v == null ? '' : v);
      if (list.some(k => k.value === s)) return s;
      if (own && s.length <= own) return s;
      return no('That isn’t one of the choices.');
    };
    const onOff = () => {
      if (d === 'add') return true;
      if (d === 'drop') return false;
      if (d === 'set' || d === 'tog') return v === true || v === 1 || v === '1' || v === 'true' || v === 'on';
      return no('Use set with 1 or 0, or add and drop.');
    };
    const done = (o) => { equip(ch, rules); return o || {}; };
    // Splits "base:rest", where rest may be a field name from the list given.
    const tail = (s, fields) => { const i = s.lastIndexOf(':'); return i > 0 && fields.includes(s.slice(i + 1)) ? [s.slice(0, i), s.slice(i + 1)] : [s, '']; };

    /* budget */
    if (id === 'safe' || id === 'gamble') {
      if (d === 'roll') {
        if (id !== 'gamble') no('Only the Gamble rolls.');
        if (ch.pp.roll) no('This character has already rolled.');
        if (ch.pp.mode !== 'gamble') no('Choose Gamble first.');
        return { roll: true };
      }
      if (d !== 'pick' && d !== 'add' && d !== 'set') no('Use pick to choose Safe or Gamble.');
      if (ch.pp.roll) no('The dice are rolled. The Gamble stays with this character.');
      ch.pp.mode = id;
      return done();
    }
    /* abilities and defenses */
    const ab = SHEET.ABIL.find(a => a[0] === id);
    if (ab) { ch.ab[id] = bump(num(ch.ab[id]), -5, 12, ab[1]); return done(); }
    if (id === 'unarmed') { ch.unarmed = pick(specsOf(c, 'Close Combat', '')); return done(); }
    if (id === 'tough') no('Toughness isn’t bought. It comes from Stamina, armor, powers and Defensive Roll.');
    const df = SHEET.DEFS.find(k => k[0] === id);
    if (df) { ch.def[id] = bump(num(ch.def[id]), 0, 15, df[1]); return done(); }

    /* skills */
    if (id.startsWith('sk:')) {
      const n = id.slice(3), x = rules.skills.find(k => k.n === n);
      if (!x || SHEET.SPECIALIZED[n]) no('There’s no skill called that.');
      const r = bump(num(ch.sk[n]), 0, 20, n);
      if (r) ch.sk[n] = r; else delete ch.sk[n];
      return done();
    }
    if (id.startsWith('spec:')) {
      const n = id.slice(5);
      if (!SHEET.SPECIALIZED[n] || !rules.skills.some(k => k.n === n)) no('There’s no skill called that.');
      if (d !== 'add') no('Use add to take a new ' + n + ' specialty.');
      ch.spec.push({ n, r: 2, s: '' });
      return done();
    }
    if (id.startsWith('spec#')) {
      const [base, f] = tail(id.slice(5), ['s']), j = parseInt(base, 10), a = ch.spec[j];
      if (!a || String(j) !== base) no('That specialty isn’t on your sheet any more.');
      if (f === 's') { linkSpecial(ch, cs, j, pick(specChoices(c, a), 40)); return done(); }
      const r = d === 'drop' ? 0 : bump(num(a.r), 0, 20, a.n);
      if (r) a.r = r; else { linkSpecial(ch, cs, j, ''); ch.spec.splice(j, 1); }
      return done();
    }

    /* advantages */
    if (id.startsWith('adv:')) {
      const n = id.slice(4), x = rules.advantages.find(k => k.n === n), a = advOf(ch, n);
      if (!x) no('There’s no advantage called that.');
      if (n === 'Equipment') {
        const lo = Math.ceil(cs.ep.spent / 5), r = a ? Math.max(1, num(a.r, 1)) : 0;
        const want = d === 'add' ? r + 1 : d === 'drop' ? lo : bump(r, lo, SHEET.advMax(n, cs.pl) || 20, n);
        if (want < lo) no('Your gear needs at least ' + lo + ' Equipment.');
        if (want > (SHEET.advMax(n, cs.pl) || 20)) no(n + ' can’t go above ' + (SHEET.advMax(n, cs.pl) || 20) + '.');
        ch.reserve = want;
        return done();
      }
      if (SHEET.PARKED[n] && !a) no(n + ' isn’t available yet.');
      const up = d === 'add' || (d === 'inc' && !a), down = d === 'drop' || (d === 'dec' && (!x.ranked || num(a && a.r, 1) <= 1));
      if (up && !a) { ch.adv.push({ n, r: 1, note: '' }); return done(); }
      if (up && !x.ranked) no('Already on your sheet.');
      if (d === 'add') {   // add on a ranked advantage already taken: one more rank
        const r = Math.max(1, num(a.r, 1)) + 1, hi = SHEET.advMax(n, cs.pl) || 20;
        if (r > hi) no(n + ' can’t go above ' + hi + '.');
        a.r = r; return done();
      }
      if (down) { if (!a) no('That isn’t on your sheet.'); ch.adv.splice(ch.adv.indexOf(a), 1); return done(); }
      if (!a) no('Add it first.');
      a.r = bump(Math.max(1, num(a.r, 1)), 1, SHEET.advMax(n, cs.pl) || 20, n);
      return done();
    }
    if (id.startsWith('adv#')) {
      const [base, f] = tail(id.slice(4), ['atk', 'note']), a = ch.adv[parseInt(base, 10)];
      if (!a || !f) no('That advantage isn’t on your sheet any more.');
      if (f === 'atk') { if (a.n !== 'Improved Critical') no('Only Improved Critical names an attack.'); a.atk = pick(choices([['', ''], ...cs.attacks.map(k => k.name)])); return done(); }
      const list = advNoteChoices(c, a.n, '');
      a.note = list ? pick(list, a.n === 'Precise Attack' ? 0 : 60) : text(60);
      return done();
    }

    /* powers */
    if (id.startsWith('pw:')) {
      const n = id.slice(3), x = rules.powers.find(k => k.n === n);
      if (!x) no('There’s no power called that.');
      if (d !== 'add') no('Use add to take a power.');
      if (SHEET.PARKED[n]) no(n + ' isn’t available yet.');
      if (ch.powers.some(p => p.n === n)) no(n + ' is already on your sheet.');
      const p = newPower(x);
      ch.powers.push(p);
      return done({ sel: p.id });
    }
    if (id.startsWith('pw#')) {
      const [base, f] = tail(id.slice(3), ['r', 'tot', 'formPts', 'act', 'pr', 'trait', 'str', 'weak', 'resist', 'sense', 'step1', 'step2', 'step3', 'spec', 'name', 'look', 'sight', 'hear', 'smell']);
      const j = ch.powers.findIndex((p, k) => pid(p, k) === base), p = ch.powers[j];
      if (!p) no('That power isn’t on your sheet any more.');
      const x = rules.powers.find(k => k.n === p.n);
      if (!f) { if (d !== 'drop') no('Use drop to remove a power.'); ch.powers.splice(j, 1); return done({ sel: '' }); }
      if (!x) no('This power isn’t in the rules any more. Remove it.');
      const m = SHEET.powerModel(x), sel = { sel: base };
      if (f === 'r') {
        if (m.kind === 'form' || m.kind === 'total') no('This power has a set price, not ranks.');
        if (SHEET.byPicks(p.n)) no('Its rank follows what you pick for it.');
        const steps = rk(p.n) && rk(p.n).steps, max = rankMax(p.n), r = num(p.r, 1);
        if (!delta) no('Use inc or dec on its rank.');
        const next = steps ? (delta > 0 ? steps.find(k => k > r) : steps.filter(k => k < r).pop()) : r + delta;
        if (next == null || next < 1) no('Its rank can’t go any lower.');
        if (next > max) no(p.n + ' only goes up to rank ' + max + '.');
        p.r = next;
        return done(sel);
      }
      if (f === 'tot') { if (!(m.totals && m.totals.length > 1)) no('This power has one version.'); p.tot = +pick(choices(m.totals.map(t => String(t)))); return done(sel); }
      if (f === 'formPts') {
        if (m.kind !== 'form') no('Only a form counts the points of its powers.');
        const s = text(3), n = parseInt(s, 10);
        if (!/^\d+$/.test(s.trim()) || n > 150) no('Give a whole number from 0 to 150.');
        p.formPts = n; return done(sel);
      }
      if (f === 'act') { if (m.kind !== 'form') no('Only a form has a change action.'); p.act = pick(choices(['move', 'std'])); return done(sel); }
      if (f === 'pr') { if (!m.prMax || m.byStr) no('This power has one price.'); p.pr = +pick(choices(Array.from({ length: m.prMax - m.prMin + 1 }, (_, k) => String(k + m.prMin)))); return done(sel); }
      if (f === 'trait') { if (m.kind !== 'trait' && p.n !== 'Energy Absorption') no('This power doesn’t boost a trait.'); p.trait = pick(traitChoices(c, '')); return done(sel); }
      if (['weak', 'resist', 'sense', 'step1', 'step2', 'step3'].includes(f)) {
        const ask = SHEET.asksOf(p).find(a => a.k === f);
        if (!ask) no(p.n + ' doesn’t need that choice.');
        p[f] = pick(choices(ask.options.map(a => a[0]))); return done(sel);
      }
      if (f === 'str') { if (p.n !== 'Damage') no('Only Damage adds Strength.'); p.str = pick(choices(['true', 'false'])) === 'true'; return done(sel); }
      if (f === 'spec') {
        const atk = cs.attacks.find(a => a.power === p.n && a.name === (p.name || p.n));
        if (!atk || atk.noRoll) no('Only an attack with a roll to hit takes a specialty.');
        p.spec = pick(specsOf(c, atk.ranged ? 'Ranged Combat' : 'Close Combat', '')); return done(sel);
      }
      if (f === 'sight' || f === 'hear' || f === 'smell') {
        if (p.n !== 'Concealment') no('Only Concealment picks what it hides you from.');
        const k = SHEET.HIDE_FROM.find(y => y[0] === f);
        SHEET.setPick(p, f, +pick(choices(['0', ...k[2].map((l, v) => String(v + 1))])));
        return done(sel);
      }
      if (f === 'name') { p.name = text(32); return done(sel); }
      if (f === 'look') { p.look = text(120); return done(sel); }
    }
    if (id.startsWith('sense#')) {
      const [base, k, f] = id.slice(6).split(':'), p = ch.powers.find((q, j) => pid(q, j) === base), s = p && SHEET.LISTS[p.n] && SHEET.picksOf(p).find(y => y.k === k), sel = { sel: base };
      if (!p) no('That power isn’t on your sheet any more.');
      if (!s) no((SHEET.LISTS[p.n] || SHEET.LISTS.Senses).miss);
      if (!f) { const on = onOff(); if (on !== s.now > 0) SHEET.setPick(p, k, on ? 1 : 0); return done(sel); }
      if (!s.now) no('Put ' + s.n + ' on the power first.');
      if (f === 'c') { SHEET.setPick(p, k, bump(s.now, 1, s.most, s.n)); return done(sel); }
      if (f === 'note' && s.ask) { SHEET.setNote(p, k, text(60)); return done(sel); }
    }
    if (id.startsWith('mod#')) {
      const rest = id.slice(4), cut = rest.indexOf(':');
      const base = cut < 0 ? '' : rest.slice(0, cut), [mn, f] = tail(cut < 0 ? '' : rest.slice(cut + 1), ['v', 'c', 'def', 'skill', 'note']);
      const j = ch.powers.findIndex((p, k) => pid(p, k) === base), p = ch.powers[j];
      if (!p) no('That power isn’t on your sheet any more.');
      const md = rules.mods.find(k => k.n === mn), x = rules.powers.find(k => k.n === p.n);
      if (!md || !x) no('There’s no extra or flaw called that.');
      const mm = SHEET.modModel(md), k = p.mods.findIndex(y => y.n === mn), y = p.mods[k], m = SHEET.powerModel(x), sel = { sel: base };
      if (!f) {
        const on = onOff();
        if (on && !y) {
          if ((m.kind === 'form' || m.kind === 'total') && mm.per === 'rank') no(p.n + ' has a set price, so a per-rank ' + md.k + ' can’t go on it.');
          p.mods.push({ n: mn, v: mm.opts[0], c: 1, note: '' });
        } else if (!on && y) p.mods.splice(k, 1);
        return done(sel);
      }
      if (!y) no('Put ' + mn + ' on the power first.');
      if (f === 'v') { if (mm.opts.length < 2) no(mn + ' has one size.'); y.v = +pick(choices(mm.opts.map(String))); return done(sel); }
      if (f === 'c') { if (!mm.each) no(mn + ' can only be taken once.'); y.c = bump(Math.max(1, num(y.c, 1)), 1, 20, mn); return done(sel); }
      if (f === 'def') { if (mn !== 'Alternate Resistance') no('Only Alternate Resistance names a defense.'); y.def = pick(choices(['', 'Dodge', 'Fortitude', 'Will', 'Toughness'])); return done(sel); }
      if (f === 'skill') { if (mn !== 'Check Required') no('Only Check Required names a roll.'); y.skill = pick(checkChoices(c, '')); return done(sel); }
      if (f === 'note') { y.note = text(60); return done(sel); }
    }

    /* gear */
    if (id.startsWith('gear:')) {
      const n = id.slice(5), x = rules.gear.find(k => k.n === n), mine = ch.gear.some(g => g.n === n);
      if (!x) no('There’s no gear called that.');
      if (d === 'add') {
        if (mine) no(n + ' is already on your sheet.');
        if (x.offered === false) no('Staff aren’t offering ' + n + ' any more.');
        ch.gear.push({ n, note: '' });
        return done();
      }
      if (d !== 'drop') no('Use add or drop.');
      if (!mine) no('That isn’t on your sheet.');
      let last = -1; ch.gear.forEach((g, i) => { if (g.n === n) last = i; });
      ch.gear.splice(last, 1);
      if (!ch.gear.some(g => g.n === n) && ch.gearSpec) delete ch.gearSpec[n];
      return done();
    }
    if (id.startsWith('gear#')) {
      const [base, f] = tail(id.slice(5), ['note']), g = ch.gear[parseInt(base, 10)];
      if (!g || f !== 'note') no('That gear isn’t on your sheet any more.');
      g.note = text(32); return done();
    }
    if (id.startsWith('gearSpec:')) {
      const n = id.slice(9), hit = cs.attacks.find(a => a.item === n);
      if (!hit) no('Only a weapon on your sheet takes a specialty.');
      ch.gearSpec = ch.gearSpec || {};
      ch.gearSpec[n] = pick(specsOf(c, hit.ranged ? 'Ranged Combat' : 'Close Combat', ''));
      return done();
    }
    if (id === 'custom') { if (d !== 'add') no('Use add for a new item.'); ch.custom.push({ n: '', ep: 1, note: '' }); return done(); }
    if (id.startsWith('custom#')) {
      const [base, f] = tail(id.slice(7), ['n', 'ep', 'note']), j = parseInt(base, 10), k = ch.custom[j];
      if (!k || String(j) !== base) no('That item isn’t on your sheet any more.');
      if (!f) { if (d !== 'drop') no('Use drop to remove it.'); ch.custom.splice(j, 1); return done(); }
      if (f === 'n') k.n = text(40);
      else if (f === 'ep') k.ep = bump(num(k.ep), 0, 40, 'Its price');
      else k.note = text(200);
      return done();
    }

    /* story */
    if (id === 'motivation') { ch.story.motivation = ch.story.motivation || { n: '', note: '' }; ch.story.motivation.n = pick(choices(['', ...rules.motivations.map(m => m.n)])); return done(); }
    if (id === 'motivation:note') { ch.story.motivation = ch.story.motivation || { n: '', note: '' }; ch.story.motivation.note = text(600); return done(); }
    if (id === 'mutation') { ch.story.mutation = text(1000); return done(); }
    if (id === 'addcomp') {
      const list = ch.story.complications;
      if (d !== 'add') no('Use add for another complication.');
      if (list.some(k => !k.n)) no('Choose a kind for the empty one first.');
      if (!troubleKinds(rules, list).length) no('Every kind is on your sheet already.');
      list.push({ n: '', note: '' });
      return done();
    }
    if (id.startsWith('comp:')) {
      const base = id.slice(5), list = ch.story.complications, j = parseInt(base, 10), k = list[j];
      if (!k || String(j) !== base) no('That complication isn’t on your sheet any more.');
      if (d === 'drop') { list.splice(j, 1); return done(); }
      if (d === 'pick') { k.n = pick(troubleChoices(rules, list, k)); return done(); }
      if (!k.n) no('Choose what kind it is first.');
      k.note = text(300);
      return done();
    }

    /* profile */
    if (id === 'first' || id === 'last') {
      const nm = SHEET.namesOf(ch.id);
      ch.id.first = nm.first; ch.id.last = nm.last; ch.id[id] = text(32);
      return done();
    }
    if (id === 'hero') { ch.id.hero = text(40); return done(); }
    if (id === 'gender') { ch.id.gender = pick(choices(['', ...GENDERS]), 30); return done(); }
    if (id === 'identity') { ch.id.identity = pick(choices(['secret', 'public'])); return done(); }
    if (id === 'shows') { ch.story.shows = pick(choices(['', 'no', 'sometimes', 'yes'])); return done(); }
    if (id === 'look') { ch.story.look = text(300); return done(); }

    /* review */
    if (id === 'send') { if (d !== 'send' && d !== 'add') no('Use send to send it to staff.'); return { send: true }; }

    return no('Nothing here by that name. Read the step again.');
  }

  /* ---------- plain lines for the game ---------- */
  function lines(v) {
    const out = [], t = x => String(x == null ? '' : x).replace(/[\t\r\n]+/g, ' ');
    const put = (...f) => out.push(f.map(t).join('\t'));
    const putRow = (tag, r) => {
      put(tag, r.id, r.kind, r.title, r.note, r.value, r.cost, r.flags.join('|'), r.extra, ...(r.text == null ? [] : [r.text]));
      (r.options || []).forEach(o => put('O', r.id, o.value, o.label));
    };
    if (v.error) put('E', v.error);
    const p = v.panel;
    put('P', p.name, p.hero, p.left, p.budget, p.pl, p.status, p.ready ? 1 : 0);
    put('A', ...SHEET.ABIL.map(a => p.abilities[a[0]]));
    put('D', ...SHEET.DEFS.map(d => p.defenses[d[0]]));
    p.attacks.forEach(a => put('K', a.name, a.line));
    p.todo.forEach(x => put('T', x.step, x.msg));
    p.warn.forEach(m => put('W', m));
    // Only for a game that asked with paths=1: what the character is, every step, and a human so far in sentences.
    if (v.kind) put('C', v.kind);
    (v.steps || []).forEach((s, i) => put('N', i, s.id, s.name, s.done ? 1 : 0, s.open ? 1 : 0, s.id === v.step ? 1 : 0));
    (v.story || []).forEach(s => put('Y', s));
    const h = v.head;
    put('S', h.title, h.sub, h.chips[0], h.chips[1], h.info, h.total, h.from, h.sel);
    v.filters.forEach(f => put('F', f.id, f.label, f.on ? 1 : 0));
    v.rows.forEach(r => putRow('R', r));
    if (v.x) {
      const xh = v.x.head;
      put('H', xh.title, xh.sub, xh.chips[0], xh.chips[1], xh.info, xh.total, xh.from);
      (v.x.filters || []).forEach(f => put('G', f.id, f.label, f.on ? 1 : 0));
      v.x.rows.forEach(r => putRow('X', r));
    }
    return out.join('\n') + '\n';
  }
  // An error as one line, for a caller who asked for lines.
  const errorLine = msg => 'E\t' + String(msg || 'Something went wrong.').replace(/[\t\r\n]+/g, ' ') + '\n';

  return { STEPS, ELSEWHERE, stepsOf, firstStep, opts, view, act, lines, errorLine };
})();
