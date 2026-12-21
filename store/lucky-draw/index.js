// Lucky Draw: picks random winners from the members of the group. The person who starts the draw is left out.
safful.command('luckydraw', async (c) => {
  const count = Math.min(5, Math.max(1, parseInt(c.args[0], 10) || 1));
  const prize = c.rest.replace(/^\s*\d+(\s+|$)/, '').trim().slice(0, 100);
  let pool = (await safful.group.members()).filter((m) => m.id !== c.sender.id);
  if (c.settings.skipadmins) pool = pool.filter((m) => !m.admin);
  if (pool.length < count) return c.reply('ℹ️ *There are not enough members to draw from.*');
  const win = [];
  while (win.length < count) win.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0].id);
  const lines = win.map((w, i) => (count > 1 ? (i + 1) + '. ' : '▸ *Winner:* ') + '{' + (i + 1) + '}');
  return c.mention('🎉 *Lucky draw*' + (prize ? '\n▸ *Prize:* ' + prize : '') + '\n' + lines.join('\n'), win);
});
