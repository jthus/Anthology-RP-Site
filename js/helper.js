/* Anthology RP: Smudge, the builder's helper.
   Three short tips a step, a word when a limit fills up, and a mute button.
   The builder calls SMUDGE.update() each time it draws; what Smudge has said is kept in this browser. */
(function (root) {
  'use strict';
  var KEY = 'anthology.smudge', $ = function (id) { return document.getElementById(id); };
  var C = '#f3eee2', K = '#0b0b16', Y = '#ffcd43', R = '#d83232', B = '#8ecaff';
  var POSES = ['Budget', 'Abilities', 'Defenses', 'Skills', 'Advantages', 'Powers', 'Gear', 'Story', 'Profile', 'Review'];

  /* ---------- what Smudge says: numbers come from the season's rules ---------- */
  function tips(v) {
    var r = v.rules, pl = v.cs.pl, cap = pl * 2, more = v.cs.earned;
    return [
      ['Safe gives you ' + r.safe + ' points. The Gamble rolls two ten-sided dice and gives you ' + (r.gamble + 2) + ' to ' + (r.gamble + 20) + '.', 'Once the dice land, that number is yours. No rerolls, and no going back to Safe.', 'More points buy you more things. The roll doesn’t raise your limits: those come from your power level, which is ' + pl + (more ? '. The ' + more + ' points you’ve earned are on top of it.' : ' for a new hero.')],
      ['These are your hero’s basics. An ordinary person has 0 in all eight, so 0 is fine for any you don’t care about.', 'Fighting helps you hit up close. Dexterity helps you hit from a distance. Stamina keeps you on your feet.', 'Not sure? Start with the one your hero uses most in a fight.'],
      ['Dodge is for shots and blasts. Parry is for fists and blades. Toughness is for when they hit you anyway.', 'You can’t buy Toughness here. It comes from Stamina, armor, powers and the Defensive Roll advantage.', 'Dodge and Toughness share a limit of ' + cap + '. Parry and Toughness do too, and so do Fortitude and Will.'],
      ['One point buys two ranks, and the ability behind the skill is added for free.', 'Close Combat and Ranged Combat make one kind of attack hit more often.', 'Two or three good skills beat a little of everything.'],
      ['Small tricks that set your hero apart. A few are plenty.', 'Good first picks: Improved Initiative to act sooner, or Defensive Roll to get tougher.', 'Leave Equipment alone. The Gear step adds it for you.'],
      ['Pick your main power first. The rank is how strong it is.', 'If you roll to hit, your bonus and the rank share ' + cap + '. Attacks that never miss stop at rank ' + pl + '.', 'Extras make a power better and cost more. Flaws hold it back and make it cheaper.'],
      ['Ordinary things: weapons, armor, tools. One of your points buys five points of gear.', 'Armor and weapons count toward the same limits as powers.', 'If your powers do the job, you can skip this step.'],
      ['Why does your hero get involved? That’s their motivation.', 'A complication is trouble that follows them: a secret, an enemy, someone they can’t let down.', 'Staff read this part, so say it in your own words. A few lines is enough.'],
      ['This is how the city sees your hero: a name, a look, a picture.', 'Choose whether people know who is behind the mask, or it stays secret.', 'You need a first name, a last name and a few words about the mutation. The rest can wait.'],
      ['Anything still missing is listed here. Click one to go straight to it.', 'When it’s ready, send it in. A real person on staff reads it.', 'Once it’s approved, this is who you play. A new hero comes only after this one dies or retires.']
    ];
  }

  /* ---------- the drawing ---------- */
  function limb(d) { return '<path d="' + d + '" fill="none" stroke="' + C + '" stroke-width="21" stroke-linecap="round"/><path d="' + d + '" fill="none" stroke="' + K + '" stroke-width="13" stroke-linecap="round"/>'; }
  var MOUTH = {
    smile: '<path d="M82 128 Q100 144 118 128" fill="none" stroke="' + C + '" stroke-width="5" stroke-linecap="round"/>',
    grin: '<path d="M80 126 Q100 130 120 126 Q116 148 100 148 Q84 148 80 126Z" fill="' + C + '"/>',
    oh: '<ellipse cx="100" cy="134" rx="8" ry="9" fill="' + C + '"/>',
    flat: '<path d="M86 134 Q100 128 114 134" fill="none" stroke="' + C + '" stroke-width="5" stroke-linecap="round"/>'
  };
  var line = 'stroke="' + K + '" stroke-width="4" stroke-linejoin="round"', pale = 'stroke="' + C + '" stroke-width="5" stroke-linejoin="round"';
  // [mouth, what they hold, drawn in front with one hand]
  var POSE = {
    hello: ['grin', ''],
    limit: ['oh', '<path d="M218 18 V50 M218 66 V67" stroke="' + Y + '" stroke-width="12" stroke-linecap="round"/>'],
    Budget: ['oh', '<g transform="translate(196 62)"><path d="M0 -30 L27 -13 L27 15 L0 32 L-27 15 L-27 -13Z" fill="' + Y + '" ' + line + '/><path d="M0 -30 L17 8 L-17 8Z M-17 8 L-27 15 M17 8 L27 15 M0 32 L-17 8 M0 32 L17 8" fill="none" stroke="' + K + '" stroke-width="3" stroke-linejoin="round"/></g>'],
    Abilities: ['grin', '<path d="M22 46 H178" stroke="' + C + '" stroke-width="9"/><rect x="2" y="20" width="18" height="52" rx="3" fill="' + R + '" ' + pale + '/><rect x="180" y="20" width="18" height="52" rx="3" fill="' + R + '" ' + pale + '/>'],
    Defenses: ['flat', '<path d="M192 62 Q210 74 228 68 Q230 122 192 140 Q154 122 156 68 Q174 74 192 62Z" fill="' + R + '" ' + pale + '/><path d="M192 82 L198 97 L214 98 L202 108 L206 123 L192 114 L178 123 L182 108 L170 98 L186 97Z" fill="' + Y + '"/>', 1],
    Skills: ['smile', '<path d="M188 86 L176 112" stroke="' + C + '" stroke-width="11" stroke-linecap="round"/><circle cx="200" cy="62" r="25" fill="' + B + '" fill-opacity=".85" stroke="' + C + '" stroke-width="7"/><path d="M188 58 Q192 48 203 47" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/>'],
    Advantages: ['grin', '<path d="M198 24 L208 48 L234 50 L214 67 L221 92 L198 78 L175 92 L182 67 L162 50 L188 48Z" fill="' + Y + '" ' + line + '/>'],
    Powers: ['grin', '<path d="M204 14 L178 58 L196 58 L186 98 L224 46 L204 46 L216 14Z" fill="' + Y + '" ' + line + '/><path d="M-8 44 L10 52 M-12 68 L6 68" stroke="' + Y + '" stroke-width="6" stroke-linecap="round"/>'],
    Gear: ['smile', '<g transform="rotate(28 196 70)"><path d="M189 58 V118 H203 V58 Q216 50 212 30 L202 42 H190 L180 30 Q176 50 189 58Z" fill="#c3c9d2" ' + line + '/></g>'],
    Story: ['smile', '<g transform="rotate(24 196 70)"><path d="M187 24 H205 V96 L196 116 L187 96Z" fill="' + Y + '" ' + line + '/><path d="M187 24 H205 V36 H187Z" fill="' + R + '"/><path d="M191 105 L196 116 L201 105Z" fill="' + K + '"/></g>'],
    Profile: ['grin', '<rect x="164" y="34" width="62" height="74" fill="' + Y + '" ' + line + '/><rect x="173" y="43" width="44" height="56" fill="' + K + '"/><circle cx="195" cy="65" r="11" fill="' + C + '"/><path d="M177 99 Q179 80 195 80 Q211 80 213 99Z" fill="' + C + '"/>', 1],
    Review: ['smile', '<rect x="164" y="34" width="62" height="78" rx="3" fill="' + C + '" ' + line + '/><rect x="182" y="26" width="26" height="14" fill="' + Y + '" ' + line + '/><path d="M178 74 L190 87 L213 58" fill="none" stroke="' + R + '" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>', 1]
  };
  function draw(pose, face) {
    var p = POSE[pose], look = p[1] && pose !== 'limit' && pose !== 'Abilities' ? 4 : 0;
    var arms = p[2] ? limb('M36 112 Q6 126 34 140') : limb('M36 112 Q8 104 14 74') + limb('M164 112 Q192 104 186 74');
    return '<svg aria-hidden="true" viewBox="' + (face ? '20 -4 160 136' : '-20 -4 260 190') + '">' + arms +
      '<path d="M96 18 C104 -2 126 0 121 20 C152 26 172 54 172 92 C172 128 161 149 141 156 C141 176 121 177 121 159 C108 162 92 162 79 159 C79 180 58 178 59 156 C39 148 28 126 28 92 C28 50 56 22 96 18Z" fill="' + K + '" stroke="' + C + '" stroke-width="7" stroke-linejoin="round"/><path d="M44 74 Q52 48 76 38" fill="none" stroke="#3d3d63" stroke-width="7" stroke-linecap="round"/>' +
      '<path d="M38 80 C58 68 84 70 100 79 C116 70 142 68 162 80 C163 103 151 116 132 116 C116 116 107 105 100 101 C93 105 84 116 68 116 C49 116 37 103 38 80Z" fill="' + Y + '"/><g class="eyes"><ellipse cx="72" cy="93" rx="15" ry="13" fill="#fff"/><ellipse cx="128" cy="93" rx="15" ry="13" fill="#fff"/><circle cx="' + (73 + look) + '" cy="93" r="7" fill="' + K + '"/><circle cx="' + (127 + look) + '" cy="93" r="7" fill="' + K + '"/></g>' +
      MOUTH[p[0]] + (p[2] ? limb('M160 116 Q176 124 184 108') : '') + p[1] + '</svg>';
  }

  /* ---------- the limits Smudge watches ---------- */
  // Every pair and attack the power level caps: how much is used, how much there is, and what to say.
  function limits(cs, pl) {
    var cap = pl * 2, d = cs.defs, tough = d.tough + (cs.bullets || 0), out = {};
    function pair(k, a, x, b, y, up) { out[k] = { used: x + y, cap: cap, what: a + ' and ' + b + ' share ' + cap, sum: 'yours add up to ', up: up }; }
    pair('dodge', 'Dodge', d.dodge, 'Toughness', tough, 'To raise one, give up some of the other. Or spend your points on something else.');
    pair('parry', 'Parry', d.parry, 'Toughness', tough, 'To raise one, give up some of the other. Or spend your points on something else.');
    pair('will', 'Fortitude', d.fort, 'Will', d.will, 'To raise one, give up some of the other. Or spend your points on something else.');
    (cs.attacks || []).forEach(function (a) {
      out['atk:' + a.name] = a.noRoll
        ? { used: a.effRank, cap: pl, what: a.name + ' never misses, so its rank stops at ' + pl, sum: 'it’s now ', up: 'Extras can still make it do more.' }
        : { used: a.bonus + a.effRank, cap: cap, what: a.name + '’s bonus to hit and its rank share ' + cap, sum: 'they add up to ', up: 'To hit harder, hit less often. Most extras don’t use this limit.' };
    });
    return out;
  }
  // What just changed: anything newly over its limit first, then anything that has just filled up.
  function news(was, now, told) {
    var k, full = null;
    for (k in now) if (now[k].used > now[k].cap && !(was[k] && was[k].used > was[k].cap)) return { key: k, over: true };
    for (k in now) if (now[k].used === now[k].cap && !told[k] && (!was[k] || was[k].used < was[k].cap)) full = full || { key: k, over: false };
    return full;
  }
  function warning(l, over) {
    return over
      ? { t: 'That’s over the limit', x: l.what + ', and ' + l.sum + l.used + '. Bring it down by ' + (l.used - l.cap) + ' before you send this in.' }
      : { t: 'That’s as high as it goes', x: l.what + ', and ' + l.sum + l.used + '. ' + l.up };
  }

  /* ---------- on the page ---------- */
  var mem = { muted: false, met: false, seen: {} }, view = null, prev = null, who = null, told = {}, mode = '', tip = 0, warn = null, now = {}, painted = '';
  function load() { try { var m = JSON.parse(localStorage.getItem(KEY) || 'null'); if (m) mem = { muted: !!m.muted, met: !!m.met, seen: m.seen || {} }; } catch (e) { /* private window: Smudge just forgets */ } }
  function keep() { try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch (e) { /* as above */ } }
  function build() {
    $('helper').innerHTML = '<div class="says" id="smSays"><div role="status"><h3 id="smTitle"></h3><span id="smCount"></span><p id="smText"></p></div>' +
      '<div class="saysActs"><button type="button" class="on" data-sm="yes" id="smYes"></button><button type="button" data-sm="no" id="smNo"></button><a href="/mutants#limits" target="_blank" rel="noopener" id="smLink">About limits</a></div></div>' +
      '<div class="stand"><button type="button" class="ink" data-sm="ask" id="smInk"></button><button type="button" class="hush" data-sm="mute">Mute Smudge</button></div>' +
      '<button type="button" class="wake" data-sm="wake">' + draw('hello', true) + 'Ask Smudge</button>';
    $('helper').addEventListener('click', function (e) { var b = e.target.closest('[data-sm]'); if (b) press(b.dataset.sm); });
    $('helper').addEventListener('keydown', function (e) { if (e.key === 'Escape' && mode) { mode = ''; paint(); $('smInk').focus(); } });
  }
  function talk() { mode = 'tip'; tip = 0; mem.seen[view.step] = 1; keep(); }
  function press(a) {
    var last;
    if (a === 'mute') { mem.muted = true; mem.met = true; mode = ''; keep(); }
    if (a === 'wake') { mem.muted = false; talk(); }
    if (a === 'ask') { if (mode) mode = ''; else talk(); }
    if (a === 'no') { if (mode === 'hello') { mem.met = true; mem.muted = true; keep(); } mode = ''; }
    if (a === 'yes') {
      last = tips(view)[view.step].length - 1;
      if (mode === 'hello') { mem.met = true; talk(); }
      else if (mode === 'tip' && tip < last) tip++;
      else mode = '';
    }
    paint();
    var f = mem.muted ? document.querySelector('#helper .wake') : mode ? $('smYes') : $('smInk');
    if (f) f.focus({ preventScroll: true });
  }
  function paint() {
    var el = $('helper'), says = { t: '', x: '', n: '', yes: '', no: '' }, list = tips(view)[view.step], pose = POSES[view.step];
    el.hidden = view.locked;
    el.className = mem.muted ? 'muted' : mode ? 'talking' : '';
    if (mode === 'hello') { says = { t: 'Hi, I’m Smudge', x: 'First hero? I can explain each step as you go. If you’d rather work it out yourself, I’ll keep quiet.', n: '', yes: 'Show me around', no: 'No thanks' }; pose = 'hello'; }
    if (mode === 'tip') says = { t: POSES[view.step], x: list[tip], n: (tip + 1) + ' of ' + list.length, yes: tip < list.length - 1 ? 'Next tip' : 'Got it', no: tip < list.length - 1 ? 'Got it' : '' };
    if (mode === 'warn') { var w = warning(now[warn.key], warn.over); says = { t: w.t, x: w.x, n: '', yes: 'Got it', no: '' }; pose = 'limit'; }
    if (mode) {
      if ($('smTitle').textContent !== says.t) $('smTitle').textContent = says.t;
      if ($('smText').textContent !== says.x) $('smText').textContent = says.x;
      $('smCount').textContent = says.n; $('smYes').textContent = says.yes; $('smNo').textContent = says.no; $('smNo').hidden = !says.no;
    }
    $('smSays').hidden = !mode; $('smLink').hidden = mode !== 'warn';
    if (painted !== pose) { $('smInk').innerHTML = draw(pose); painted = pose; }
    $('smInk').setAttribute('aria-label', mode ? 'Close Smudge’s tip' : 'Ask Smudge about this step');
  }
  // v: { id, step, rules, cs, locked }
  function update(v) {
    if (!$('helper')) return;
    var fresh = v.id !== who, moved = fresh || !view || view.step !== v.step, n;
    if (!view) { load(); build(); }
    view = v; now = limits(v.cs, v.cs.pl);
    if (fresh) { who = v.id; told = {}; prev = null; warn = null; mode = ''; }
    if (!v.locked && !mem.muted) {
      if (moved) { mode = !mem.met ? 'hello' : ''; warn = null; if (!mode && !mem.seen[v.step]) talk(); }
      n = prev && mem.met ? news(prev, now, told) : null;
      if (n) { mode = 'warn'; warn = n; if (!n.over) told[n.key] = 1; }
      else if (mode === 'warn' && (!now[warn.key] || (warn.over ? now[warn.key].used <= now[warn.key].cap : now[warn.key].used !== now[warn.key].cap))) { mode = ''; warn = null; }
    }
    prev = now;
    paint();
  }
  root.SMUDGE = { update: update, tips: tips, limits: limits, news: news, warning: warning };
})(typeof window !== 'undefined' ? window : globalThis);
