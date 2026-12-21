// The plugin store page. Everything from the server is put in as text, never as HTML.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var NS = 'http://www.w3.org/2000/svg';
  var LOOK = { group: ['i-group', 'cyan'], fun: ['i-star', 'pink'], autoreply: ['i-chat', 'sky'], other: ['i-puzzle', 'vio'] };
  var NAMES = { group: 'Groups', fun: 'Fun', autoreply: 'Auto reply', other: 'Other' };
  var PERMS = {
    'chat.send': 'Send messages in the chat where it is used',
    'chat.react': 'React to messages',
    storage: 'Keep its own notes on your bot',
    'group.members': 'See who is in the group',
    'events.message': 'Read messages in the groups you allow',
    'events.members': 'Notice when people join or leave',
    schedule: 'Run by itself at set times',
  };
  var WHO = { admin: ' (admins)', owner: ' (owner)' };
  var all = [], cat = '';

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function icon(id) {
    var s = document.createElementNS(NS, 'svg'), u = document.createElementNS(NS, 'use');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    u.setAttribute('href', '#' + id); s.appendChild(u);
    return s;
  }
  function title(c) { return NAMES[c] || c.charAt(0).toUpperCase() + c.slice(1); }

  function copy(btn, text) {
    var say = function (t) { btn.textContent = t; setTimeout(function () { btn.textContent = 'Copy'; }, 1600); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { say('Copied'); }, function () { say('Select it'); });
    else say('Select it');
  }

  function card(p) {
    var look = LOOK[p.category] || LOOK.other;
    var a = el('article', 'panel plug ' + look[1]), h = el('header'), pic = el('span', 'pic'), tx = el('div');
    pic.appendChild(icon(look[0]));
    tx.appendChild(el('h3', '', p.name));
    if (p.featured) tx.firstChild.appendChild(el('span', 'star', 'Recommended'));
    tx.appendChild(el('small', '', 'Version ' + p.version + ' by ' + p.author));
    h.appendChild(pic); h.appendChild(tx);
    a.appendChild(h);
    a.appendChild(el('p', '', p.description));

    var d = el('details'), body = el('div'), sum = el('summary', '', p.commands.length ? 'Commands and permissions' : 'Permissions');
    var part = function (name, items) {
      var s = el('div'), ul = el('ul');
      s.appendChild(el('h4', '', name));
      items.forEach(function (li) { ul.appendChild(li); });
      s.appendChild(ul); body.appendChild(s);
    };
    sum.appendChild(icon('i-plus'));
    d.appendChild(sum);
    if (p.commands.length) part('Commands', p.commands.map(function (c) {
      var li = el('li');
      li.appendChild(el('code', '', '.' + (c.usage || c.name)));
      li.appendChild(document.createTextNode(' ' + c.description + (WHO[c.who] || '')));
      return li;
    }));
    part('It may', p.permissions.map(function (x) { return el('li', '', PERMS[x] || x); }).concat(p.domains.map(function (x) { return el('li', '', 'Contact ' + x); })));
    d.appendChild(body);
    a.appendChild(d);

    var line = '.plugin install ' + p.id, c = el('div', 'cmd'), b = el('button', '', 'Copy');
    b.type = 'button';
    b.setAttribute('aria-label', 'Copy the install command of ' + p.name);
    b.addEventListener('click', function () { copy(b, line); });
    c.appendChild(el('code', '', line)); c.appendChild(b);
    a.appendChild(c);
    return a;
  }

  function draw() {
    var q = $('q').value.trim().toLowerCase();
    var hits = all.filter(function (p) {
      var words = [p.name, p.id, p.description].concat(p.commands.map(function (c) { return c.name; })).join(' ').toLowerCase();
      return (!cat || p.category === cat) && words.indexOf(q) >= 0;
    });
    $('list').replaceChildren.apply($('list'), hits.map(card));
    $('note').hidden = hits.length > 0;
    $('note').textContent = all.length ? 'No plugin matches that.' : 'There are no plugins yet.';
  }
  function cats() {
    var list = [''].concat(all.map(function (p) { return p.category; }).filter(function (c, i, a) { return a.indexOf(c) === i; }).sort());
    $('cats').replaceChildren.apply($('cats'), list.map(function (c) {
      var b = el('button', '', c ? title(c) : 'All');
      b.type = 'button';
      b.setAttribute('aria-pressed', c === cat ? 'true' : 'false');
      b.addEventListener('click', function () { cat = c; cats(); draw(); });
      return b;
    }));
  }

  $('q').addEventListener('input', draw);
  fetch('/api/store', { cache: 'no-store' }).then(function (r) {
    if (!r.ok) throw new Error('bad');
    return r.json();
  }).then(function (j) { all = j.plugins; cats(); draw(); }).catch(function () {
    $('note').hidden = false;
    $('note').textContent = 'The store could not be loaded. Reload the page to try again.';
  });
})();
