// The dashboard page. It only talks to /api/dash; the bot checks and does everything.
// Everything that comes back is put in as text, never as HTML.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var status = null, tab = 'overview', groups = null, timer = 0;
  var view = 0; // goes up with every screen, so a late answer never draws over a newer one
  var dirty = null; // the name of the group with unsaved changes

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function add(n) {
    for (var i = 1; i < arguments.length; i++) if (arguments[i]) n.appendChild(arguments[i]);
    return n;
  }
  function button(text, cls, fn) {
    var b = el('button', 'btn ' + (cls || ''), text);
    b.type = 'button';
    b.addEventListener('click', function () { fn(b); });
    return b;
  }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  // ---------------------------------------------------------------- talking to the server
  function api(path, body) {
    var opt = { cache: 'no-store', credentials: 'same-origin' };
    if (body) {
      opt.method = 'POST';
      opt.headers = { 'Content-Type': 'application/json' };
      opt.body = JSON.stringify(body);
    }
    return fetch('/api/dash/' + path, opt).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 401 && path !== 'code' && path !== 'verify') { signedOut(path === 'open' ? j.error : ''); throw { quiet: true }; }
        if (!r.ok) throw { text: j.error };
        return j;
      });
    }, function () { throw { text: 'No connection. Check your internet and try again.' }; });
  }
  function run(type, args) {
    return api('run', { type: type, args: args || {} }).then(function (r) {
      live(!r.offline);
      if (!r.ok) throw { text: r.error };
      return r.data;
    });
  }
  var toastTimer = 0;
  function toast(text, bad) {
    var t = $('toast');
    t.textContent = text;
    t.className = 'toast' + (bad ? ' bad' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, bad ? 6000 : 2600);
  }
  function why(e) { return (e && e.text) || 'Something went wrong. Try again.'; }
  function fail(e) { if (!e || !e.quiet) toast(why(e), true); }
  function busy(b, p) {
    b.disabled = true;
    return p.catch(fail).then(function () { b.disabled = false; });
  }

  // ---------------------------------------------------------------- signed in or out
  function signedOut(text) {
    clearInterval(timer);
    groups = null; dirty = null; view++;
    $('page').replaceChildren();
    $('in').hidden = true;
    $('out').hidden = false;
    $('why').hidden = !text;
    $('why').textContent = text || '';
  }
  // ---------------------------------------------------------------- signing in with the number
  var ticket = '', canNumber = false, byLink = location.hash.length > 1;
  function way(name) {
    var n = name === 'number';
    $('pnum').hidden = !n;
    $('plink').hidden = n;
    $('wnum').setAttribute('aria-selected', String(n));
    $('wlink').setAttribute('aria-selected', String(!n));
    say('');
  }
  function say(text) { $('why').textContent = text || ''; $('why').hidden = !text; }
  function step(two) { $('fnum').hidden = two; $('fcode').hidden = !two; $(two ? 'code' : 'num').focus(); }
  $('wnum').addEventListener('click', function () { way('number'); });
  $('wlink').addEventListener('click', function () { way('link'); });
  $('again').addEventListener('click', function () { ticket = ''; $('code').value = ''; say(''); step(false); });
  $('code').addEventListener('input', function () { this.value = this.value.replace(/\D/g, '').slice(0, 6); });
  $('fnum').addEventListener('submit', function (e) {
    e.preventDefault();
    var typed = $('num').value.trim(), digits = typed.replace(/\D/g, '').replace(/^00/, '');
    if (!digits) return say('Type your bot\'s WhatsApp number first.');
    if (digits.charAt(0) === '0') return say('Start with the country code, for example 233 for Ghana, and leave out the first 0.');
    say('');
    $('send').disabled = true;
    api('code', { number: digits }).then(function (r) {
      ticket = r.ticket;
      $('sentto').textContent = 'If a bot runs on +' + digits + ', its code is on the way to WhatsApp. It works for ' + r.minutes + ' minutes.';
      $('code').value = '';
      step(true);
    }).catch(function (x) { say(why(x)); }).then(function () { $('send').disabled = false; });
  });
  $('fcode').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!/^\d{6}$/.test($('code').value)) return say('The code has 6 digits.');
    say('');
    $('enter').disabled = true;
    api('verify', { ticket: ticket, code: $('code').value }).then(function () {
      ticket = '';
      $('code').value = '';
      return api('me').then(signedIn).then(function () { $('fnum').hidden = false; $('fcode').hidden = true; });
    }).catch(function (x) { if (!x || !x.quiet) say(why(x)); }).then(function () { $('enter').disabled = false; });
  });
  // the link from the bot, pasted: the whole link, the message around it, or only the part after the #
  $('flink').addEventListener('submit', function (e) {
    e.preventDefault();
    var typed = $('link').value.trim(), m = /#([A-Za-z0-9_-]{20,100})(?![A-Za-z0-9_-])/.exec(typed) || /^([A-Za-z0-9_-]{20,100})$/.exec(typed);
    if (!typed) return say('Paste the link your bot sent you first.');
    if (!m) return say('That is not a dashboard link. Copy the whole link from your bot\'s message.');
    say('');
    $('golink').disabled = true;
    api('open', { token: m[1] }).then(function () { return api('me'); }).then(signedIn)
      .then(function () { $('link').value = ''; })
      .catch(function (x) { if (!x || !x.quiet) say(why(x)); }).then(function () { $('golink').disabled = false; });
  });
  fetch('/api/dash/status', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (s) {
    canNumber = !!s.number;
    $('ways').hidden = !canNumber;
    if (canNumber && !byLink) way('number'); // somebody who came with a link stays there, and can read why it did not work
  }).catch(function () { /* the link steps are already on the page */ });

  function signedIn(me) {
    status = me.status;
    $('out').hidden = true;
    $('in').hidden = false;
    live(me.online);
    show('overview');
    clearInterval(timer);
    timer = setInterval(function () {
      if (document.hidden) return;
      api('me').then(function (m) {
        live(m.online);
        if (m.status) { status = m.status; tiles(); }
      }).catch(function () { /* tried again in a moment */ });
    }, 15000);
  }
  function live(on) {
    var n = $('live');
    n.setAttribute('data-on', on ? 'yes' : 'no');
    n.lastElementChild.textContent = on ? 'Bot online' : 'Bot not answering';
  }

  // ---------------------------------------------------------------- controls
  function toggle(label, on, fn) {
    var b = el('button', 'sw');
    var set = function (v) { b.setAttribute('aria-checked', v ? 'true' : 'false'); };
    b.type = 'button';
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-label', label);
    set(on);
    b.addEventListener('click', function () {
      var v = b.getAttribute('aria-checked') !== 'true';
      set(v);
      fn(v, function () { set(!v); });
    });
    return b;
  }
  function select(label, options, value, fn, names) {
    var s = el('select', 'field ctl'), was = value;
    s.setAttribute('aria-label', label);
    options.forEach(function (o) { var x = el('option', '', (names && names[o]) || cap(o)); x.value = o; s.appendChild(x); });
    s.value = value;
    s.addEventListener('change', function () { var old = was; was = s.value; fn(s.value, function () { was = s.value = old; }); });
    return s;
  }
  function row(label, hint, control) {
    var t = add(el('div', 'tx'), el('b', '', label), hint ? el('span', 'd', hint) : null);
    return add(el('div', 'row'), t, control);
  }
  function ask(title, lines, yes, danger) {
    return new Promise(function (resolve) {
      var d = $('dlg'), ul = el('ul'), answer = false;
      lines.forEach(function (l) { ul.appendChild(el('li', '', l)); });
      d.replaceChildren(el('h2', '', title), ul, add(el('div', 'btns'),
        button('Cancel', '', function () { d.close(); }),
        button(yes, danger ? 'd' : 'p', function () { answer = true; d.close(); })));
      d.onclose = function () { resolve(answer); };
      d.showModal();
    });
  }
  function leave(go) {
    if (!dirty) { go(); return; }
    ask('Leave without saving?', ['Your changes to ' + dirty + ' are lost.'], 'Leave', true).then(function (ok) { if (ok) { dirty = null; go(); } });
  }

  // ---------------------------------------------------------------- overview
  function ago(s) {
    var d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
    return d ? d + 'd ' + h + 'h' : h ? h + 'h ' + m + 'm' : m + ' min';
  }
  function tiles() {
    var box = $('tiles');
    if (!box || !status) return;
    var list = [['WhatsApp', status.connected ? 'Connected' : 'Connecting'], ['Running for', ago(status.uptime)], ['Memory', status.memory + ' MB'], ['Version', status.version]];
    box.replaceChildren.apply(box, list.map(function (x) { return add(el('div', 'panel tile'), el('span', '', x[0]), el('b', '', x[1])); }));
  }
  function setting(key) {
    return function (value, undo) {
      var o = {};
      o[key] = value;
      run('settings.set', { set: o }).then(function (st) { status = st; toast('Saved'); }, function (e) { undo(); fail(e); });
    };
  }
  function overview(page) {
    var t = el('div', 'tiles'), panel = el('div', 'panel mt'), s = status && status.settings;
    t.id = 'tiles';
    if (s) {
      var prefix = el('input', 'field ctl');
      prefix.value = s.prefix; prefix.maxLength = 3; prefix.autocomplete = 'off';
      prefix.setAttribute('aria-label', 'Prefix');
      prefix.addEventListener('change', function () {
        var old = status.settings.prefix;
        setting('prefix')(prefix.value.trim(), function () { prefix.value = old; });
      });
      add(panel,
        row('Who can use the bot', 'Public: everyone. Private: only you.', select('Who can use the bot', ['public', 'private'], s.mode, setting('mode'))),
        row('Prefix', 'The symbol in front of commands.', prefix),
        row('Calls', 'What happens when somebody calls the bot.', select('Calls', ['off', 'reject', 'block'], s.anticall, setting('anticall'))),
        row('Automatic updates', 'Install new versions by itself.', toggle('Automatic updates', s.autoupdate, setting('autoupdate'))),
        row('Link previews', 'Show a picture and title for links the bot sends.', toggle('Link previews', s.linkpreview, setting('linkpreview'))));
    } else {
      panel.appendChild(el('p', 'msg', 'Waiting for the bot…'));
    }
    var restart = button('Restart', 'd', function (b) {
      ask('Restart the bot?', ['Commands do not work until it is back.'], 'Restart', true).then(function (ok) {
        if (ok) busy(b, run('restart').then(function () { live(false); toast('The bot is restarting'); }));
      });
    });
    page.replaceChildren(t, panel, add(el('div', 'panel mt'), row('Restart the bot', 'It is back in about a minute.', restart)));
    tiles();
  }

  // ---------------------------------------------------------------- groups
  function load(page, text, job, draw) {
    var v = ++view;
    page.replaceChildren(el('p', 'msg', text));
    job.then(function (d) { if (v === view) draw(d); }, function (e) {
      if (v === view && !(e && e.quiet)) page.replaceChildren(el('p', 'msg', why(e)));
    });
  }
  function groupTab(page) {
    load(page, 'Asking the bot for its groups…', run('groups'), function (g) { groups = g; groupList(page); });
  }
  function groupList(page) {
    if (!groups.list.length) { page.replaceChildren(el('p', 'msg', 'The bot is not in any group yet.')); return; }
    var i = el('input', 'field'), list = el('div', 'panel mt');
    i.type = 'search'; i.placeholder = 'Search groups'; i.setAttribute('aria-label', 'Search groups');
    var draw = function () {
      var q = i.value.trim().toLowerCase();
      var hits = groups.list.filter(function (g) { return g.name.toLowerCase().indexOf(q) >= 0; });
      list.replaceChildren.apply(list, hits.length ? hits.map(function (g) {
        var b = el('button', 'row');
        b.type = 'button';
        b.addEventListener('click', function () { load(page, 'Loading ' + g.name + '…', run('group.get', { h: g.h }), function (d) { groupForm(page, d); }); });
        return add(b, add(el('span', 'tx'), el('b', '', g.name), el('span', 'd', g.size + ' members' + (g.botAdmin ? '' : ', the bot is not an admin'))));
      }) : [el('p', 'msg', 'No group matches that.')]);
    };
    i.addEventListener('input', draw);
    draw();
    page.replaceChildren(i, list);
  }
  function groupForm(page, g) {
    var top = [add(el('div', 'dtop'), el('h2', '', g.name), button('All groups', 'q', function () { leave(function () { view++; groupList(page); }); }))];
    if (!g.botAdmin) top.push(el('p', 'msg', 'The bot is not an admin here. Make it one so it can delete messages and remove people.'));
    form(page, { name: g.name, values: g.values, modules: groups.manifest.modules, top: top, again: function () { groupForm(page, g); },
      save: function (set) { return run('group.set', { h: g.h, set: set }).then(function (d) { return function () { groupForm(page, d); }; }); } });
  }

  // ---------------------------------------------------------------- the bot's own settings
  function settingsTab(page) {
    load(page, 'Asking the bot for its settings…', run('bot.get').catch(function (e) {
      if (e && /does not know/.test(e.text || '')) throw { text: 'Your bot is older than this page. Send .update now to your bot, then come back.' };
      throw e;
    }), function (d) { settingsForm(page, d, ''); });
  }
  function settingsForm(page, d, q) {
    var i = el('input', 'field');
    i.type = 'search'; i.placeholder = 'Search settings'; i.value = q; i.setAttribute('aria-label', 'Search settings');
    var none = el('p', 'msg', 'No setting matches that.');
    var filter = function () {
      var want = i.value.trim().toLowerCase(), any = false;
      [].forEach.call(page.querySelectorAll('[data-find]'), function (p) {
        var title = p.getAttribute('data-find').toLowerCase().indexOf(want) >= 0, shown = 0;
        [].forEach.call(p.children, function (r) {
          r.hidden = !title && r.querySelector('.tx').textContent.toLowerCase().indexOf(want) < 0;
          if (!r.hidden) shown++;
        });
        p.hidden = p.previousElementSibling.hidden = !shown;
        any = any || !!shown;
      });
      none.hidden = any;
    };
    i.addEventListener('input', filter);
    form(page, { name: 'the settings', values: d.values, modules: d.manifest.modules, top: [i, none], again: function () { settingsForm(page, d, i.value); },
      save: function (set) { return run('bot.set', { set: set }).then(function (n) { return function () { settingsForm(page, n, i.value); }; }); } });
    filter();
  }

  // a page of settings with one Save button. o: { name, values, modules, top, again(), save(changes) -> what to draw after it }
  function form(page, o) {
    var g = o, changed = {}, bar = el('div', 'savebar'), count = el('span'), parts = o.top.slice();
    dirty = null;
    var touch = function (f, value) {
      if (JSON.stringify(value) === JSON.stringify(g.values[f.key])) delete changed[f.key];
      else changed[f.key] = value;
      var n = Object.keys(changed).length;
      dirty = n ? g.name : null;
      bar.hidden = !n;
      count.textContent = n === 1 ? '1 change' : n + ' changes';
    };
    var control = function (f) {
      var value = g.values[f.key], set = function (v) { touch(f, v); };
      if (f.type === 'toggle') return row(f.label, f.hint, toggle(f.label, value, set));
      if (f.type === 'select') return row(f.label, f.hint, select(f.label, f.options, value, set, f.names));
      var i = el(f.type === 'number' || f.line ? 'input' : 'textarea', 'field ctl');
      i.setAttribute('aria-label', f.label);
      if (f.type === 'number') {
        i.type = 'number'; i.min = f.min; i.max = f.max; i.value = value;
        i.addEventListener('input', function () { set(i.value === '' ? null : Number(i.value)); });
        return row(f.label, f.hint || cap(f.unit), i);
      }
      if (f.type === 'words') {
        i.value = value.join('\n');
        i.addEventListener('input', function () { set(i.value.split('\n').map(function (w) { return w.trim(); }).filter(Boolean)); });
      } else {
        i.maxLength = f.max; i.value = value || '';
        if (f.secret) { i.type = 'password'; i.autocomplete = 'off'; i.placeholder = 'Paste a new key'; }
        i.addEventListener('input', function () { set(i.value); });
      }
      var r = row(f.label, f.type === 'words' ? 'One word on each line.' : f.hint, i);
      r.classList.add('stack');
      return r;
    };
    o.modules.forEach(function (m) {
      if (!m.fields.length) return;
      var p = el('div', 'panel');
      p.setAttribute('data-find', m.title);
      m.fields.forEach(function (f) { p.appendChild(control(f)); });
      parts.push(el('h3', 'group', m.title), p);
    });
    add(bar, count,
      button('Discard', 'q', function () { o.again(); }),
      button('Save', 'p', function (b) {
        var v = view;
        busy(b, o.save(changed).then(function (draw) { toast('Saved'); if (v === view) draw(); }));
      }));
    bar.hidden = true;
    parts.push(bar);
    page.replaceChildren.apply(page, parts);
  }

  // ---------------------------------------------------------------- plugins
  function pluginTab(page) {
    load(page, 'Asking the bot for its plugins…', run('plugins'), function (d) { pluginList(page, d); });
  }
  function pluginList(page, d) {
    var again = function () { if (tab === 'plugins') pluginTab(page); };
    var install = function (p) {
      return function (b) {
        busy(b, run('plugin.prepare', { id: p.id }).then(function (r) {
          return ask((r.update ? 'Update ' : 'Install ') + r.name + ' ' + r.version + '?', r.asks, r.update ? 'Update' : 'Install').then(function (ok) {
            if (!ok) return undefined;
            return run('plugin.confirm', { code: r.code }).then(function () { toast(r.name + (r.update ? ' updated' : ' installed')); again(); });
          });
        }));
      };
    };
    var mine = el('div', 'panel'), shop = el('div', 'panel');
    d.installed.forEach(function (p) {
      var up = d.store.filter(function (s) { return s.id === p.id && s.update; })[0];
      var hint = 'Version ' + p.version + (p.enabled && !p.running ? '. Not running' + (p.reason ? ': ' + p.reason : '') : '');
      var remove = button('Remove', 'q', function (b) {
        ask('Remove ' + p.name + '?', ['Its commands stop working.'], 'Remove', true).then(function (ok) {
          if (ok) busy(b, run('plugin.remove', { id: p.id }).then(function () { toast(p.name + ' removed'); again(); }));
        });
      });
      var power = toggle(p.name, p.enabled, function (on, undo) {
        run('plugin.toggle', { id: p.id, on: on }).then(function () { toast(p.name + (on ? ' is on' : ' is off')); }, function (e) { undo(); fail(e); });
      });
      mine.appendChild(add(row(p.name, hint, up ? button('Update', 'p', install(up)) : null), remove, power));
    });
    if (!d.installed.length) mine.appendChild(el('p', 'msg', 'No plugins installed yet.'));
    var rest = d.store.filter(function (p) { return !p.have; });
    rest.forEach(function (p) { shop.appendChild(row(p.name, p.description, button('Install', '', install(p)))); });
    if (d.storeError) shop.appendChild(el('p', 'msg', d.storeError));
    else if (!rest.length) shop.appendChild(el('p', 'msg', 'You have everything from the store.'));
    page.replaceChildren(el('h3', 'group', 'On your bot'), mine, el('h3', 'group', 'From the store'), shop);
  }

  // ---------------------------------------------------------------- tabs and start
  var PAGES = { overview: overview, settings: settingsTab, groups: groupTab, plugins: pluginTab };
  var tabs = [].slice.call(document.querySelectorAll('[data-tab]'));
  function show(name) {
    tab = name;
    view++;
    tabs.forEach(function (b) { b.setAttribute('aria-selected', b.getAttribute('data-tab') === name ? 'true' : 'false'); });
    PAGES[name]($('page'));
  }
  tabs.forEach(function (b) { b.addEventListener('click', function () { leave(function () { show(b.getAttribute('data-tab')); }); }); });
  $('logout').addEventListener('click', function () { api('logout', {}).then(function () { signedOut(''); }, fail); });
  window.addEventListener('beforeunload', function (e) { if (dirty) e.preventDefault(); });

  function start() {
    var token = location.hash.slice(1);
    if (token) history.replaceState(null, '', '/dashboard'); // the link leaves the address bar and the history at once
    (token ? api('open', { token: token }) : Promise.resolve()).then(function () { return api('me'); }).then(signedIn)
      .catch(function (e) { if (!e || !e.quiet) signedOut(why(e)); });
  }
  window.addEventListener('hashchange', start); // a new link opened in the same tab
  start();
})();
