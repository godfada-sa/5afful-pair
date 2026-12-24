// The admin page: which bots are online. It only talks to /api/admin.
// Names come from other people's phones, so everything is put in as text, never as HTML.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var data = null, show = 'online', pick = '', timer = 0, shown = 0;
  var EVERY = 20000, NEW_MS = 15 * 60 * 1000;
  var NS = 'http://www.w3.org/2000/svg';
  var COLORS = ['vio', 'sky', 'cyan', 'pink', 'fuc'];

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function svg(tag, attrs, text) {
    var n = document.createElementNS(NS, tag);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }
  // short: one unit is enough
  function ago(ms, short) {
    var m = Math.max(0, Math.round(ms / 60000));
    return m < 1 ? 'just now' : m < 60 ? m + ' min' : m < 1440 ? Math.floor(m / 60) + ' h ' + (m % 60 && !short ? (m % 60) + ' min' : '') : Math.floor(m / 1440) + ' d';
  }
  function clock(t) { return new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  function title(b) { return b.name || (b.username ? '@' + b.username : 'No name'); }
  // after a restart of the site every bot looks new, so nothing is called new in the first minutes
  function fresh(b) { return b.online && data.now - b.first < NEW_MS && b.first - data.since > NEW_MS; }

  function api(path, body) {
    var opt = { cache: 'no-store', credentials: 'same-origin' };
    if (body) { opt.method = 'POST'; opt.headers = { 'Content-Type': 'application/json' }; opt.body = JSON.stringify(body); }
    return fetch('/api/admin/' + path, opt).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw { status: r.status, text: j.error };
        return j;
      });
    }, function () { throw { text: 'No connection. Check your internet and try again.' }; });
  }

  function signedOut(text) {
    clearTimeout(timer);
    data = null;
    $('in').hidden = true;
    $('out').hidden = false;
    $('why').hidden = !text;
    $('why').textContent = text || '';
  }
  function scene(detail) { window.dispatchEvent(new CustomEvent('safful-bots', { detail: detail })); }

  function load() {
    clearTimeout(timer);
    return api('bots').then(function (d) {
      data = d;
      var first = $('in').hidden;
      $('out').hidden = true;
      $('in').hidden = false;
      if (first) window.scrollTo(0, 0);
      draw();
      // the scene gets its size first, then the bots fly in
      setTimeout(function () { if (data) scene({ bots: data.bots.filter(function (b) { return b.online; }).map(function (b) { return { key: b.key, label: b.name || b.username ? title(b) : '', fresh: fresh(b) }; }) }); }, first ? 350 : 0);
      live(true);
      timer = setTimeout(load, EVERY);
    }, function (e) {
      if (e.status === 401) { signedOut(data ? 'You were signed out. Sign in again.' : ''); return; }
      if (!data) { signedOut(e.text || 'Something went wrong. Try again.'); return; }
      live(false);
      timer = setTimeout(load, EVERY);
    });
  }
  function live(ok) {
    $('live').dataset.on = ok ? 'yes' : 'no';
    $('live').lastElementChild.textContent = ok ? 'Live' : 'No connection. Trying again';
  }

  function countTo(n) {
    var from = shown, at = performance.now();
    shown = n;
    if (from === n || matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) { $('n').textContent = n; return; }
    (function step(ms) {
      if (shown !== n) return;
      var k = Math.min(1, Math.max(0, (ms - at) / 700));
      $('n').textContent = Math.round(from + (n - from) * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(step);
    })(at);
  }

  function draw() {
    countTo(data.online);
    $('nl').textContent = data.online === 1 ? 'bot online' : 'bots online';
    $('sub').textContent = plural(data.day, 'bot') + ' seen ' + (data.now - data.since > 86400000 ? 'in the last 24 hours' : 'since ' + clock(data.since));
    $('c-on').textContent = data.online;
    $('c-off').textContent = data.day - data.online;
    chart();
    versions();
    list();
    panels();
    $('note').textContent = 'A bot counts as online when it was heard from in the last 25 minutes. Only bots on version 1.5.0 or later are seen, and a bot that was just linked can take a while to know its name.' +
      (data.now - data.since < 86400000 ? ' The site started at ' + clock(data.since) + ', and the numbers start from there.' : '');
  }

  function versions() {
    var ul = $('vers');
    ul.textContent = '';
    $('newest').textContent = '';
    if (!data.versions.length) { ul.appendChild(el('li', 'none', 'No bot is online yet.')); return; }
    var top = data.versions[0];
    $('newest').textContent = Math.round(top[1] / data.online * 100) + '% on ' + top[0];
    data.versions.slice(0, 6).forEach(function (v) {
      var li = el('li'), p = el('progress');
      p.max = data.online;
      p.value = v[1];
      p.setAttribute('aria-label', v[0]);
      li.appendChild(el('span', '', v[0]));
      li.appendChild(p);
      li.appendChild(el('span', '', v[1]));
      ul.appendChild(li);
    });
    var rest = data.versions.slice(6).reduce(function (n, v) { return n + v[1]; }, 0);
    if (rest) ul.appendChild(el('li', 'none', plural(rest, 'bot') + ' on older versions'));
  }

  function chart() {
    var box = $('chart'), s = data.samples, W = Math.max(260, box.clientWidth), H = box.clientHeight || 168;
    box.textContent = '';
    $('peak').textContent = '';
    box.classList.toggle('none', s.length < 3);
    if (s.length < 3) { box.appendChild(el('p', 'msg note', 'The chart fills up as time passes: one point every 10 minutes.')); return; }
    var L = 28, B = 20, T = 8, most = Math.max.apply(null, s.map(function (p) { return p[1]; }));
    var step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].filter(function (n) { return most / n <= 3; })[0] || 5000;
    var top = Math.max(step, Math.ceil(most / step) * step), t0 = s[0][0], t1 = s[s.length - 1][0];
    var x = function (t) { return L + (t - t0) / (t1 - t0) * (W - L - 4); }, y = function (n) { return T + (1 - n / top) * (H - T - B); };
    var g = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Bots online over time. Now ' + data.online + ', highest ' + most + '.' });
    for (var n = 0; n <= top; n += step) {
      g.appendChild(svg('line', { class: 'g', x1: L, x2: W, y1: y(n), y2: y(n) }));
      g.appendChild(svg('text', { x: L - 8, y: y(n) + 4, 'text-anchor': 'end' }, n));
    }
    [0, .5, 1].forEach(function (k) { g.appendChild(svg('text', { x: L + k * (W - L - 4), y: H - 3, 'text-anchor': k === 0 ? 'start' : k === 1 ? 'end' : 'middle' }, clock(t0 + k * (t1 - t0)))); });
    var line = s.map(function (p, i) { return (i ? 'L' : 'M') + x(p[0]).toFixed(1) + ' ' + y(p[1]).toFixed(1); }).join('');
    g.appendChild(svg('path', { class: 'a', d: line + 'L' + x(t1) + ' ' + y(0) + 'L' + x(t0) + ' ' + y(0) + 'Z' }));
    g.appendChild(svg('path', { class: 'l', d: line }));
    var rule = svg('line', { class: 'c', y1: T, y2: H - B, visibility: 'hidden' }), dot = svg('circle', { class: 'p', r: 4.5, visibility: 'hidden' }), tip = el('div', 'tip');
    tip.hidden = true;
    g.appendChild(rule);
    g.appendChild(dot);
    box.appendChild(g);
    box.appendChild(tip);
    $('peak').textContent = 'Highest ' + most;
    function at(e) {
      var t = t0 + ((e.clientX - box.getBoundingClientRect().left) / box.clientWidth * W - L) / (W - L - 4) * (t1 - t0);
      var p = s.reduce(function (a, b) { return Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a; });
      rule.setAttribute('x1', x(p[0])); rule.setAttribute('x2', x(p[0]));
      dot.setAttribute('cx', x(p[0])); dot.setAttribute('cy', y(p[1]));
      rule.setAttribute('visibility', 'visible'); dot.setAttribute('visibility', 'visible');
      tip.textContent = plural(p[1], 'bot') + ' at ' + clock(p[0]);
      tip.hidden = false;
      tip.style.left = Math.max(0, Math.min(box.clientWidth - tip.offsetWidth, x(p[0]) / W * box.clientWidth - tip.offsetWidth / 2)) + 'px';
    }
    box.onpointermove = box.onpointerdown = at;
    box.onpointerleave = function () { tip.hidden = true; rule.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); };
  }

  var opened = ''; // the bot whose buttons are open
  function list() {
    if (show === 'blocked') { blocked(); return; }
    var box = $('list'), q = $('find').value.trim().toLowerCase().replace(/^@/, '');
    var on = show === 'online', focus = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : '';
    var rows = data.bots.filter(function (b) { return b.online === on && (!q || (b.name + ' ' + b.username + ' ' + b.version).toLowerCase().indexOf(q) >= 0); });
    box.textContent = '';
    if (!rows.length) {
      box.appendChild(el('p', 'msg center', q ? 'Nobody fits "' + q + '".' : on ? 'No bot is online yet. Bots show up here once they run version 1.5.0 or later.' : 'No bot went offline in the last day.'));
      return;
    }
    rows.slice(0, 200).forEach(function (b) {
      var r = el('button', 'row'), tx = el('span', 'tx'), name = el('b', '', title(b)), end = el('span', 'end');
      var known = b.name || b.username, code = 0;
      for (var i = 0; i < b.key.length; i++) code += b.key.charCodeAt(i);
      r.appendChild(el('span', 'ava ' + COLORS[code % COLORS.length] + (b.online ? ' on' : ''), known ? Array.from(b.name || b.username)[0].toUpperCase() : '?'));
      if (fresh(b)) name.appendChild(el('span', 'new', 'New'));
      tx.appendChild(name);
      tx.appendChild(el('span', 'd', b.name && b.username ? '@' + b.username : known ? (b.username ? 'WhatsApp username' : 'No username set') : 'Not known yet'));
      end.appendChild(el('b', '', 'v' + b.version));
      end.appendChild(el('span', 'd', b.online ? 'online ' + ago(data.now - b.first) : ago(data.now - b.last, true) + ' ago'));
      r.appendChild(tx);
      r.appendChild(end);
      r.type = 'button';
      r.dataset.key = b.key;
      r.setAttribute('aria-expanded', String(b.key === opened));
      r.addEventListener('click', function () {
        opened = opened === b.key ? '' : b.key;
        pick = on ? opened : '';
        scene({ pick: pick });
        list();
      });
      box.appendChild(r);
      if (opened === b.key) box.appendChild(more(b, known));
      if (focus && b.key === focus) r.focus({ preventScroll: true });
    });
    if (rows.length > 200) box.appendChild(el('p', 'msg center', 'Showing 200 of ' + rows.length + '. Use the search to find the others.'));
  }

  // ---- the admin's controls. Every button goes to /api/admin/do, which answers with the new state of everything.
  var toastTimer = 0;
  function toast(text, bad) {
    var t = $('toast');
    t.textContent = text;
    t.className = 'toast' + (bad ? ' bad' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, bad ? 6000 : 2600);
  }
  function act(btn, body, said) {
    if (btn) btn.disabled = true;
    return api('do', body).then(function (d) {
      data = d;
      draw();
      toast(said);
      return true;
    }, function (e) {
      if (e.status === 401) signedOut('You were signed out. Sign in again.');
      else toast(e.text || 'Something went wrong. Try again.', true);
      return false;
    }).then(function (ok) { if (btn) btn.disabled = false; return ok; });
  }
  function sure(title, text, yes, danger) {
    var d = $('sure');
    $('sure-h').textContent = title;
    $('sure-p').textContent = text;
    $('sure-yes').textContent = yes;
    $('sure-yes').className = 'btn ' + (danger ? 'd' : 'p');
    d.returnValue = '';
    d.showModal();
    return new Promise(function (done) { d.addEventListener('close', function () { done(d.returnValue === 'yes'); }, { once: true }); });
  }
  $('sure-no').addEventListener('click', function () { $('sure').close(''); });
  $('sure-yes').addEventListener('click', function () { $('sure').close('yes'); });
  function btn(cls, text, fn) {
    var b = el('button', 'btn ' + cls, text);
    b.type = 'button';
    b.addEventListener('click', function () { fn(b); });
    return b;
  }
  function row(title, sub, end) {
    var r = el('div', 'row'), tx = el('span', 'tx');
    tx.appendChild(el('b', '', title));
    if (sub) tx.appendChild(el('span', 'd', sub));
    r.appendChild(tx);
    if (end) r.appendChild(end);
    return r;
  }
  function newer(a, b) { return a.localeCompare(b, undefined, { numeric: true }) > 0; }
  function bot(key) { return data.bots.filter(function (b) { return b.key === key; })[0]; }
  function trouble(b) {
    var out = [];
    if (b.fail) out.push(b.fail.why === 'crash' ? 'crashed on ' + b.fail.to + ' and went back' : 'could not install ' + b.fail.to);
    if (b.fail && b.fail.note) out[0] += ' (' + b.fail.note + ')';
    if (b.starts >= 4) out.push('started ' + b.starts + ' times in the last hour');
    return out.join(', ');
  }

  // a message to the owner of one bot. The box is outside the list, because the list is drawn again every 20 seconds
  var writeTo = null;
  function write(b) {
    writeTo = b.key;
    $('dm-h').textContent = 'Message the owner of ' + title(b);
    $('dmtext').value = b.fail ? 'Your bot could not start version ' + b.fail.to + ' and went back to ' + b.version + '. Send .update now to try it again.' : '';
    if (b.fail && b.fail.why !== 'crash') $('dmtext').value = 'Your bot could not install version ' + b.fail.to + '. Send .update now to try it again.';
    $('dmtext').dispatchEvent(new Event('input'));
    $('dm').showModal();
    $('dmtext').focus();
  }

  // what opens under a bot in the list
  function more(b, known) {
    var d = el('div', 'more'), c = data.control, t = trouble(b), line = el('div', 'btns wraps'), dm = c.direct[b.key], trying = c.trying.indexOf(b.key) >= 0;
    if (t) d.appendChild(el('p', 'bad', 'This bot ' + t + '.'));
    if (known && b.online) line.appendChild(btn('', 'Show in 3D', function () { window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }));
    if (c.latest && newer(c.latest, b.version)) {
      if (trying) d.appendChild(el('p', '', 'It tries ' + c.latest + ' again within about 10 minutes.'));
      else if (b.fail && b.fail.to === c.latest && b.up === 'auto' && b.again >= 0) line.appendChild(btn('p', 'Try ' + c.latest + ' again', function (x) { act(x, { do: 'update.again', key: b.key }, 'It tries again within about 10 minutes'); }));
      else if (b.fail && b.fail.why === 'crash' && b.fail.to === c.latest) d.appendChild(el('p', '', 'It does not take ' + c.latest + ' again by itself. Its owner can send .update now, or it gets the next version.'));
      else if (b.up === 'auto') line.appendChild(btn('', 'Update to ' + c.latest, function (x) { act(x, { do: 'update.one', key: b.key }, 'It updates within about 10 minutes'); }));
      else d.appendChild(el('p', '', b.up === 'ask' ? 'The owner switched auto-update off, so only they can update it.' : b.up === 'shared' ? 'It runs together with another bot, and updates with that one.' : 'Too old for the update button: its owner has to send .update now once.'));
    }
    if (dm) {
      var now = el('div', 'now'), foot = el('div', 'foot');
      now.appendChild(el('p', 'said', dm.text));
      foot.appendChild(el('span', '', dm.got ? 'The owner got it' : 'On its way. It waits up to 3 days'));
      foot.appendChild(btn('q', dm.got ? 'Clear' : 'Cancel', function (x) { act(x, { do: 'news.cancel', key: b.key }, dm.got ? 'Cleared' : 'Cancelled'); }));
      now.appendChild(foot);
      d.appendChild(now);
    }
    if (b.up) line.appendChild(btn('', 'Message owner', function () { write(b); }));
    line.appendChild(btn('d', 'Block', function (x) {
      sure('Block ' + title(b) + '?', 'It leaves your list and its signals are ignored. The bot itself keeps working. You can take it back under Blocked.', 'Block', true).then(function (ok) { if (ok) act(x, { do: 'block.add', key: b.key }, 'Blocked'); });
    }));
    d.appendChild(line);
    return d;
  }
  function blocked() {
    var box = $('list'), q = $('find').value.trim().toLowerCase();
    box.textContent = '';
    var rows = data.control.blocked.filter(function (b) { return !q || b.name.toLowerCase().indexOf(q) >= 0; });
    rows.forEach(function (b) { box.appendChild(row(b.name || 'No name', 'blocked ' + new Date(b.at).toLocaleDateString(), btn('', 'Take back', function (x) { act(x, { do: 'block.remove', key: b.key }, 'It shows up again with its next signal'); }))); });
    if (!rows.length) box.appendChild(el('p', 'msg center', 'Nobody is blocked.'));
  }

  function problems() {
    var c = data.control, ul = $('problist');
    ul.textContent = '';
    c.problems.commands.forEach(function (p) {
      var li = el('li'), t = el('span');
      t.appendChild(el('b', '', '.' + p.name));
      t.appendChild(document.createTextNode(' failed ' + p.bad + ' of ' + plural(p.n, 'time') + ' this week'));
      li.appendChild(t);
      li.appendChild(btn('', 'Pause it', function () { tab('cmds'); $('pname').value = p.name; $('pwhy').focus(); }));
      ul.appendChild(li);
    });
    c.problems.bots.slice(0, 5).forEach(function (k) {
      var b = bot(k);
      if (!b) return;
      var li = el('li'), t = el('span');
      t.appendChild(el('b', '', title(b)));
      t.appendChild(document.createTextNode(' ' + trouble(b)));
      li.appendChild(t);
      li.appendChild(btn('', 'Open', function () { opened = pick = b.key; choose('online'); $('find').value = b.name || b.username; list(); scene({ pick: pick }); $('list').scrollIntoView({ block: 'center' }); }));
      ul.appendChild(li);
    });
    if (c.problems.bots.length > 5) ul.appendChild(el('li', '', 'and ' + plural(c.problems.bots.length - 5, 'more bot')));
    $('probs').hidden = !ul.childNodes.length;
  }

  var STAGE = { 10: 'a few bots', 50: 'half of the bots', 100: 'all bots' };
  function updates() {
    var c = data.control, r = c.rollout, box = $('u-btns'), b = c.behind;
    var going = r && r.state === 'running', focus = box.contains(document.activeElement);
    box.textContent = '';
    $('u-run').hidden = !r;
    $('u-why').hidden = !(r && r.why);
    $('u-why').textContent = (r && r.why) || '';
    if (!c.latest && !r) {
      $('u-lbl').textContent = 'Newest version';
      $('u-ver').textContent = 'Not known';
      $('u-sub').textContent = 'GitHub could not be reached. The page tries again by itself.';
      return;
    }
    if (!r) {
      $('u-lbl').textContent = 'Newest version on GitHub';
      $('u-ver').textContent = c.latest;
      var say = [];
      if (b.auto) say.push(plural(b.auto, 'bot') + ' can take it now');
      if (b.ask) say.push(plural(b.ask, 'owner') + ' will be asked');
      if (b.old) say.push(plural(b.old, 'bot') + (b.old === 1 ? ' is' : ' are') + ' too old for this button');
      $('u-sub').textContent = say.length ? say.join(', ') + '.' : data.online ? 'Every bot online has it.' : 'No bot is online.';
      if (!b.auto && !b.ask) return;
      var start = function (n) { return function (x) {
        sure('Send ' + c.latest + ' to ' + STAGE[n] + '?', n === 100 ? 'Every bot online installs it and restarts within about 10 minutes. Starting with a few is safer.' : 'They install it and restart. You can go on with the others when they are running well.', 'Send').then(function (ok) { if (ok) act(x, { do: 'update.start', stage: n }, 'The update is going out'); });
      }; };
      box.appendChild(btn('p', 'Start with a few', start(10)));
      box.appendChild(btn('', 'All bots', start(100)));
      return;
    }
    $('u-lbl').textContent = going ? 'Going out to ' + STAGE[r.stage] : 'Stopped';
    $('u-ver').textContent = r.version;
    $('u-sub').textContent = 'Started ' + ago(data.now - r.at) + (data.now - r.at < 60000 ? '' : ' ago') + (c.latest && newer(c.latest, r.version) ? '. GitHub has ' + c.latest + ' now: finish this one to send it.' : '.');
    var bits = [['ok', 'Updated', r.done], ['wait', 'On the way', r.waiting], ['bad', 'Failed', r.failed], ['rest', 'Not sent yet', r.left]], sum = bits.reduce(function (n, x) { return n + x[2]; }, 0);
    $('u-meter').textContent = '';
    $('u-legend').textContent = '';
    $('u-meter').setAttribute('aria-label', bits.map(function (x) { return x[1] + ' ' + x[2]; }).join(', '));
    bits.forEach(function (x) {
      if (x[2]) { var s = el('span', x[0]); s.style.flexGrow = x[2] / sum; $('u-meter').appendChild(s); }
      $('u-legend').appendChild(el('li', x[0], x[1] + ' ' + x[2]));
    });
    if (going) {
      var next = r.stage === 10 ? 50 : r.stage === 50 ? 100 : 0;
      if (next) box.appendChild(btn('p', next === 50 ? 'Go on with half' : 'Go on with all', function (x) { act(x, { do: 'update.stage', stage: next }, 'More bots get it now'); }));
      box.appendChild(btn('d', 'Stop', function (x) { act(x, { do: 'update.stop' }, 'Stopped. No more bots get it'); }));
    } else {
      box.appendChild(btn('', 'Go on anyway', function (x) { sure('Go on with ' + r.version + '?', 'It will not stop by itself again.', 'Go on').then(function (ok) { if (ok) act(x, { do: 'update.go' }, 'The update is going out again'); }); }));
    }
    if (!going || !r.left) box.appendChild(btn(going ? '' : 'p', 'Finish', function (x) { act(x, { do: 'update.end' }, 'Finished'); }));
    if (focus && box.firstChild) box.firstChild.focus({ preventScroll: true });
  }

  function messages() {
    [['newsnow', data.control.news], ['sitenow', data.control.notice]].forEach(function (x) {
      var box = $(x[0]), m = x[1];
      box.hidden = !m;
      if (!m) return;
      box.querySelector('.said').textContent = m.text;
      box.querySelector('.foot span').textContent = m.got === undefined ? 'Showing now' : m.got ? plural(m.got, 'owner') + ' got it' : m.reach ? 'On its way, this takes a few minutes' : 'No bot online can get it yet. They need version 1.6.0 or later';
    });
  }

  function commands() {
    var c = data.control, ul = $('used'), most = c.commands.length ? c.commands[0].n : 1, p = $('paused');
    ul.textContent = '';
    c.commands.slice(0, 12).forEach(function (x) {
      var li = el('li'), bar = el('progress');
      bar.max = most;
      bar.value = x.n;
      bar.setAttribute('aria-label', x.name);
      li.appendChild(el('span', '', '.' + x.name));
      li.appendChild(bar);
      li.appendChild(el('span', '', x.n));
      if (x.bad) li.title = x.bad + ' of them failed';
      ul.appendChild(li);
    });
    if (!c.commands.length) ul.appendChild(el('li', 'none', 'Nothing yet. Bots on version 1.6.0 or later send these numbers, unless the owner switched that off.'));
    p.textContent = '';
    c.paused.forEach(function (x) { p.appendChild(row('.' + x.name, x.why || 'no reason given', btn('', 'Switch on', function (b) { act(b, { do: 'pause.remove', name: x.name }, '.' + x.name + ' works again within 10 minutes'); }))); });
  }

  // the keys for Instagram: a key goes in and never comes back, only its last four characters
  function keys() {
    var m = data.media, box = $('keys');
    box.textContent = '';
    $('k-used').textContent = plural(m.used, 'request') + ' this month';
    $('k-trouble').hidden = !m.trouble;
    $('k-trouble').textContent = m.trouble;
    m.keys.forEach(function (k) {
      var say = k.state === 'ready' ? 'Ready' : k.state === 'used up' ? 'Used up, tried again within the hour' : 'Refused by RapidAPI, tried again within the hour';
      box.appendChild(row('Ends in ' + k.end, say + (k.host ? '. Set in Render' : ''), k.host ? null : btn('', 'Remove', function (x) {
        sure('Remove the key ending in ' + k.end + '?', 'Bots stop using it at once.', 'Remove', true).then(function (ok) { if (ok) act(x, { do: 'keys.remove', id: k.id }, 'Removed'); });
      })));
    });
    if (!m.keys.length) box.appendChild(el('p', 'msg', 'No key yet. Bots only use the free way.'));
    $('k-note').textContent = 'The free way opens most posts, so your monthly limit is only used for the others. One bot can ask for 60 posts a day.' + (data.control.kept ? '' : ' No database is connected, so a key added here is gone when the site restarts. Put it in Render as RAPIDAPI_KEYS instead.');
  }

  function shop() {
    var box = $('shop');
    if (box.contains(document.activeElement)) return; // a choice is open
    box.textContent = '';
    data.control.store.forEach(function (p) {
      var s = el('select', 'field ctl');
      s.setAttribute('aria-label', p.name);
      [['', 'Normal'], ['featured', 'Recommended'], ['hidden', 'Hidden']].forEach(function (o) { var n = el('option', '', o[1]); n.value = o[0]; s.appendChild(n); });
      s.value = p.hidden ? 'hidden' : p.featured ? 'featured' : '';
      s.addEventListener('change', function () { var v = s.value; s.blur(); act(s, { do: 'store.set', id: p.id, hidden: v === 'hidden', featured: v === 'featured' }, p.name + (v === 'hidden' ? ' is hidden' : v ? ' is recommended' : ' is normal again')).then(shop); });
      box.appendChild(row(p.name, p.id + ', version ' + p.version, s));
    });
  }

  function history() {
    var c = data.control, d = c.days, box = $('days'), sums = $('sums');
    var add = function (list) { return list.reduce(function (n, x) { return n + x.fresh; }, 0); };
    var since = function (n) { return new Date(data.now - n * 86400000).toISOString().slice(0, 10); };
    var from = function (n) { var first = since(n - 1); return add(d.filter(function (x) { return x.day >= first; })); };
    sums.textContent = '';
    [['Bots ever seen', c.total], ['New today', from(1)], ['New in 7 days', from(7)], ['New in 30 days', from(30)]].forEach(function (x) { var t = el('div', 'panel tile'); t.appendChild(el('span', '', x[0])); t.appendChild(el('b', '', x[1])); sums.appendChild(t); });
    $('kept').textContent = c.kept ? 'Kept in your database for 90 days. A bot is new the first time it is seen.' : 'No database is connected, so this and your choices start again when the site restarts. A free Upstash database keeps them: put UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN in Render.';
    box.textContent = '';
    if ($('p-past').hidden) return;
    $('daypeak').textContent = '';
    if (!d.length) { box.appendChild(el('p', 'msg note', 'The first day is still empty.')); return; }
    d = d.slice(-30);
    var W = Math.max(260, box.clientWidth), H = 168, L = 28, B = 20, T = 8, most = Math.max.apply(null, d.map(function (x) { return x.seen; }).concat(1));
    var step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].filter(function (n) { return most / n <= 3; })[0] || 5000, top = Math.ceil(most / step) * step;
    var slot = Math.min(46, (W - L - 4) / d.length), wide = Math.max(3, slot - Math.max(2, slot * .25)), y = function (n) { return T + (1 - n / top) * (H - T - B); };
    var g = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Bots per day, the last ' + plural(d.length, 'day') });
    for (var n = 0; n <= top; n += step) { g.appendChild(svg('line', { class: 'g', x1: L, x2: W, y1: y(n), y2: y(n) })); g.appendChild(svg('text', { x: L - 8, y: y(n) + 4, 'text-anchor': 'end' }, n)); }
    var name = function (day) { return new Date(day + 'T12:00:00').toLocaleDateString([], { day: 'numeric', month: 'short' }); };
    var gap = Math.max(1, Math.ceil(56 / slot));
    d.forEach(function (x, i) {
      var left = L + 4 + i * slot, old = Math.max(0, x.seen - x.fresh), bar = svg('g', {});
      bar.appendChild(svg('title', {}, name(x.day) + ': ' + plural(x.seen, 'bot') + ', ' + x.fresh + ' new, at most ' + x.peak + ' at once'));
      bar.appendChild(svg('rect', { x: left, y: T, width: slot, height: H - T - B, fill: 'transparent' }));
      if (old) bar.appendChild(svg('rect', { class: 'b2', x: left, y: y(old), width: wide, height: y(0) - y(old), rx: 2 }));
      if (x.fresh) bar.appendChild(svg('rect', { class: 'b1', x: left, y: y(old + x.fresh), width: wide, height: Math.max(2, y(old) - y(old + x.fresh) - (old ? 2 : 0)), rx: 2 }));
      g.appendChild(bar);
      if (i % gap === 0 && (left < W - 44 || d.length === 1)) g.appendChild(svg('text', { x: left, y: H - 3 }, name(x.day)));
    });
    box.appendChild(g);
    $('daypeak').textContent = 'Most in a day ' + most;
  }

  function panels() {
    var c = data.control;
    $('trouble').hidden = !c.trouble;
    $('trouble').textContent = c.trouble;
    $('c-bl').textContent = c.blocked.length;
    $('t-update').classList.toggle('dot', !!(c.rollout && c.rollout.state === 'stopped') || !!(!c.rollout && c.latest && c.behind.auto));
    problems(); updates(); messages(); commands(); keys(); shop(); history();
  }

  function tab(name) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-tab]'), function (t) {
      var on = t.dataset.tab === name;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      $('p-' + t.dataset.tab).hidden = !on;
      if (on) t.parentNode.scrollLeft = t.offsetLeft - t.parentNode.clientWidth / 2 + t.offsetWidth / 2;
    });
    if (data && name === 'past') history();
    if (data && name === 'bots') chart();
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-tab]'), function (t, i, all) {
    t.addEventListener('click', function () {
      tab(t.dataset.tab);
      var y = t.parentNode.getBoundingClientRect().top; // the big scene makes room for what was asked for
      if (y > innerHeight * .4) window.scrollTo({ top: scrollY + y - 80, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
    t.addEventListener('keydown', function (e) {
      var to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : -9;
      if (to === -9) return;
      to = all[(to + all.length) % all.length];
      tab(to.dataset.tab);
      to.focus();
    });
  });
  tab('bots');

  [['newstext', 'newsleft'], ['sitetext', 'siteleft'], ['dmtext', 'dmleft']].forEach(function (x) { $(x[0]).addEventListener('input', function () { $(x[1]).textContent = $(x[0]).maxLength - $(x[0]).value.length + ' left'; }); });
  function form(id, field, go) {
    $(id).addEventListener('submit', function (e) {
      e.preventDefault();
      var f = e.target;
      if (!$(field).value.trim()) { $(field).focus(); return; }
      go(f.querySelector('[type=submit]'), function (ok) { if (ok) { f.reset(); $(field).dispatchEvent(new Event('input')); } });
    });
  }
  form('fnews', 'newstext', function (b, done) {
    sure('Send this to every bot owner?', $('newstext').value.trim(), 'Send').then(function (ok) { if (ok) act(b, { do: 'news.send', text: $('newstext').value }, 'It goes out over the next minutes').then(done); });
  });
  form('fdm', 'dmtext', function (b, done) { act(b, { do: 'news.one', key: writeTo, text: $('dmtext').value }, 'It goes out within a few minutes').then(function (ok) { done(ok); if (ok) $('dm').close(); }); });
  $('dm-no').addEventListener('click', function () { $('dm').close(); });
  form('fsite', 'sitetext', function (b, done) { act(b, { do: 'notice.set', text: $('sitetext').value }, 'It shows on the site now').then(done); });
  form('fpause', 'pname', function (b, done) {
    var name = $('pname').value.trim().toLowerCase().replace(/^[^a-z0-9]+/, '');
    sure('Pause .' + name + ' on all bots?', 'Nobody can use it until you switch it on again. It takes up to 10 minutes to reach every bot.', 'Pause it').then(function (ok) { if (ok) act(b, { do: 'pause.add', name: name, why: $('pwhy').value }, '.' + name + ' is paused').then(done); });
  });
  $('fkeys').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target, all = [1, 2, 3].map(function (i) { return $('kkey' + i).value.trim(); }).filter(Boolean);
    if (!all.length) { $('kkey1').focus(); return; }
    act(f.querySelector('[type=submit]'), { do: 'keys.add', keys: all.join(',') }, 'Added. Bots can use ' + (all.length > 1 ? 'them' : 'it') + ' now').then(function (ok) { if (ok) f.reset(); });
  });
  $('newsstop').addEventListener('click', function () { act(this, { do: 'news.stop' }, 'Nobody else gets it'); });
  $('sitestop').addEventListener('click', function () { act(this, { do: 'notice.set', text: '' }, 'Removed'); });

  $('fpass').addEventListener('submit', function (e) {
    e.preventDefault();
    var b = $('enter');
    if (!$('pass').value) { $('pass').focus(); return; }
    b.disabled = true;
    var typed = $('pass').value;
    api('login', { password: typed }).then(function () {
      $('why').hidden = true;
      // let the browser offer to save the password: Chrome asks at once, others when the form goes away
      if (window.PasswordCredential && navigator.credentials && navigator.credentials.store) {
        try { navigator.credentials.store(new window.PasswordCredential({ id: 'admin', password: typed, name: '5AFFUL admin' })).catch(function () {}); } catch (e) { /* not offered */ }
      }
      return load().then(function () { setTimeout(function () { $('pass').value = ''; }, 3000); });
    }, function (err) {
      $('why').textContent = err.text || 'Something went wrong. Try again.';
      $('why').hidden = false;
      $('pass').select();
    }).then(function () { b.disabled = false; });
  });
  $('logout').addEventListener('click', function () { api('logout', {}).then(function () { signedOut(''); }, function () { live(false); }); });
  function choose(what) {
    show = what;
    Array.prototype.forEach.call(document.querySelectorAll('[data-show]'), function (o) { o.setAttribute('aria-pressed', String(o.dataset.show === what)); });
  }
  $('find').addEventListener('input', function () { if (data) list(); });
  Array.prototype.forEach.call(document.querySelectorAll('[data-show]'), function (b) {
    b.addEventListener('click', function () { choose(b.dataset.show); list(); });
  });
  var wide = 0;
  window.addEventListener('resize', function () { clearTimeout(wide); wide = setTimeout(function () { if (data) { chart(); history(); } }, 150); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && data) load(); });
  load();
})();
