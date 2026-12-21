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
    $('note').textContent = 'A bot counts as online when it was heard from in the last 25 minutes. Only bots on version 1.5.0 or later are seen, and owners can hide their name or switch this off.' +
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

  function list() {
    var box = $('list'), q = $('find').value.trim().toLowerCase().replace(/^@/, '');
    var on = show === 'online', focus = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : '';
    var rows = data.bots.filter(function (b) { return b.online === on && (!q || (b.name + ' ' + b.username + ' ' + b.version).toLowerCase().indexOf(q) >= 0); });
    box.textContent = '';
    if (!rows.length) {
      box.appendChild(el('p', 'msg center', q ? 'Nobody fits "' + q + '".' : on ? 'No bot is online yet. Bots show up here once they run version 1.5.0 or later.' : 'No bot went offline in the last day.'));
      return;
    }
    rows.slice(0, 200).forEach(function (b) {
      var r = el(on ? 'button' : 'div', 'row'), tx = el('span', 'tx'), name = el('b', '', title(b)), end = el('span', 'end');
      var known = b.name || b.username, code = 0;
      for (var i = 0; i < b.key.length; i++) code += b.key.charCodeAt(i);
      r.appendChild(el('span', 'ava ' + COLORS[code % COLORS.length] + (b.online ? ' on' : ''), known ? Array.from(b.name || b.username)[0].toUpperCase() : '?'));
      if (fresh(b)) name.appendChild(el('span', 'new', 'New'));
      tx.appendChild(name);
      tx.appendChild(el('span', 'd', b.name && b.username ? '@' + b.username : known ? (b.username ? 'WhatsApp username' : 'No username set') : 'Not shared'));
      end.appendChild(el('b', '', 'v' + b.version));
      end.appendChild(el('span', 'd', b.online ? 'online ' + ago(data.now - b.first) : ago(data.now - b.last, true) + ' ago'));
      r.appendChild(tx);
      r.appendChild(end);
      if (on) {
        r.type = 'button';
        r.dataset.key = b.key;
        r.setAttribute('aria-pressed', String(b.key === pick));
        r.addEventListener('click', function () {
          pick = pick === b.key ? '' : b.key;
          scene({ pick: pick });
          list();
          if (pick && known) window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        });
      }
      box.appendChild(r);
      if (focus && b.key === focus) r.focus({ preventScroll: true });
    });
    if (rows.length > 200) box.appendChild(el('p', 'msg center', 'Showing 200 of ' + rows.length + '. Use the search to find the others.'));
  }

  $('fpass').addEventListener('submit', function (e) {
    e.preventDefault();
    var b = $('enter');
    if (!$('pass').value) { $('pass').focus(); return; }
    b.disabled = true;
    api('login', { password: $('pass').value }).then(function () { $('pass').value = ''; $('why').hidden = true; return load(); }, function (err) {
      $('why').textContent = err.text || 'Something went wrong. Try again.';
      $('why').hidden = false;
      $('pass').select();
    }).then(function () { b.disabled = false; });
  });
  $('logout').addEventListener('click', function () { api('logout', {}).then(function () { signedOut(''); }, function () { live(false); }); });
  $('find').addEventListener('input', function () { if (data) list(); });
  Array.prototype.forEach.call(document.querySelectorAll('[data-show]'), function (b) {
    b.addEventListener('click', function () {
      show = b.dataset.show;
      Array.prototype.forEach.call(document.querySelectorAll('[data-show]'), function (o) { o.setAttribute('aria-pressed', String(o === b)); });
      list();
    });
  });
  var wide = 0;
  window.addEventListener('resize', function () { clearTimeout(wide); wide = setTimeout(function () { if (data) chart(); }, 150); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && data) load(); });
  load();
})();
