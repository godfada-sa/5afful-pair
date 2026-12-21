// Daily Check-in: everybody says in one line what they are doing today. The list starts again every day (UTC).
const today = () => new Date().toISOString().slice(0, 10);
const load = async () => {
  try {
    const d = JSON.parse((await safful.storage.chat.get('day')) || '{}');
    if (d.date === today()) return d;
  } catch (e) { /* start again */ }
  return { date: today(), rows: [] };
};

safful.command('checkin', async (c) => {
  const text = c.rest.trim().slice(0, 100);
  if (!text) return c.reply('📋 *What are you doing today?*\n▸ ' + c.prefix + 'checkin Finishing the poster');
  const d = await load();
  const row = d.rows.find((r) => r.id === c.sender.id);
  if (row) row.text = text;
  else if (d.rows.length >= 20) return c.reply('ℹ️ *The list for today is full.*');
  else d.rows.push({ id: c.sender.id, name: String(c.sender.name || 'Member').slice(0, 25), text });
  await safful.storage.chat.set('day', JSON.stringify(d));
  return c.reply('✅ *Checked in.* ' + d.rows.length + ' so far today.');
});

safful.command('checkins', async (c) => {
  const d = await load();
  if (!d.rows.length) return c.reply('📋 *Nobody has checked in today.*\n▸ _Be the first:_ ' + c.prefix + 'checkin Finishing the poster');
  return c.reply('📋 *Today*\n' + d.rows.map((r) => '▸ *' + r.name + ':* ' + r.text).join('\n'));
});
