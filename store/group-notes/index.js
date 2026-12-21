// Group Notes: short notes every member can read, kept separately for each group.
const load = async () => { try { return JSON.parse((await safful.storage.chat.get('notes')) || '{}'); } catch (e) { return {}; } };
const save = (n) => safful.storage.chat.set('notes', JSON.stringify(n));
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const key = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 20);

safful.command('gnote', async (c) => {
  const name = key(c.args[0]);
  const notes = await load();
  if (!name) {
    const names = Object.keys(notes).sort();
    if (!names.length) return c.reply('📒 *No notes yet.*\n▸ _An admin can add one:_ ' + c.prefix + 'gnoteadd rules Be kind');
    return c.reply('📒 *Notes*\n' + names.map((n) => '▸ ' + n).join('\n') + '\n_Read one:_ ' + c.prefix + 'gnote ' + names[0]);
  }
  return c.reply(has(notes, name) ? '📒 *' + name + '*\n' + notes[name] : 'ℹ️ *There is no note called ' + name + '.*');
});

safful.command('gnoteadd', async (c) => {
  const name = key(c.args[0]);
  const text = c.rest.trim().slice(String(c.args[0] || '').length).trim() || (c.quoted && c.quoted.text) || '';
  if (!name || !text) return c.reply('ℹ️ *How to add a note*\n▸ ' + c.prefix + 'gnoteadd rules Be kind to each other');
  const notes = await load();
  if (!has(notes, name) && Object.keys(notes).length >= 10) return c.reply('⚠️ *This group already has 10 notes.* Delete one first.');
  notes[name] = text.slice(0, 300);
  await save(notes);
  return c.reply('✅ *Saved.*\n▸ _Read it with_ ' + c.prefix + 'gnote ' + name);
});

safful.command('gnotedel', async (c) => {
  const name = key(c.args[0]);
  const notes = await load();
  if (!name || !has(notes, name)) return c.reply('ℹ️ *Which note?*\n▸ _See them with_ ' + c.prefix + 'gnote');
  delete notes[name];
  await save(notes);
  return c.reply('✅ *Deleted ' + name + '.*');
});
