// The plugin store: every folder in store/ is one plugin (index.js + safful-plugin.json).
//
// The list is built once at start. Each plugin carries the SHA-256 of both files; the bot
// downloads them and refuses anything that does not match. To publish a plugin, add its
// folder here and deploy. To withdraw one, delete the folder.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'store');
const FILES = ['index.js', 'safful-plugin.json'];
const RE_ID = /^[a-z0-9-]{3,32}$/;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

function loadStore({ dir = DIR, log = console.log } = {}) {
  const files = new Map(); // "id/file" -> Buffer
  const plugins = [];
  let ids = [];
  try {
    ids = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && RE_ID.test(d.name)).map((d) => d.name).sort();
  } catch (err) {
    log(`[store] no plugins: ${err.message}`);
  }
  for (const id of ids) {
    try {
      const [entry, manifest] = FILES.map((name) => fs.readFileSync(path.join(dir, id, name)));
      const m = JSON.parse(manifest.toString('utf8'));
      if (m.id !== id) throw new Error('the id in the manifest is not the folder name');
      if (m.entry !== undefined && m.entry !== 'index.js') throw new Error('entry must be index.js');
      if (!/^\d+\.\d+\.\d+$/.test(m.version)) throw new Error('bad version');
      plugins.push({
        id,
        name: String(m.name),
        version: m.version,
        description: String(m.description),
        author: String((m.author && m.author.name) || ''),
        category: m.category || 'other',
        permissions: m.permissions || [],
        domains: (m.network && m.network.domains) || [],
        commands: (m.commands || []).map((c) => ({ name: c.name, who: c.who, description: c.description, usage: c.usage || '' })),
        events: m.events || [],
        size: entry.length,
        files: { entry: sha(entry), manifest: sha(manifest) },
      });
      files.set(`${id}/index.js`, entry);
      files.set(`${id}/safful-plugin.json`, manifest);
    } catch (err) {
      // one bad plugin never takes the store (or pairing) down
      log(`[store] ${id} is left out: ${err.message}`);
    }
  }
  return { plugins, file: (id, name) => files.get(`${id}/${name}`) || null };
}

module.exports = { loadStore };
