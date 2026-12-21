// Quick Vote: one short command, one real WhatsApp poll.
safful.command('yesno', async (c) => {
  const q = c.rest.trim() || (c.quoted && c.quoted.text) || '';
  if (!q) return c.reply('🗳️ *Ask a question*\n▸ ' + c.prefix + 'yesno Meet at 6 today?');
  return c.poll(q.slice(0, 200), c.settings.maybe ? ['Yes', 'No', 'Maybe'] : ['Yes', 'No']);
});

safful.command('ratefive', async (c) => {
  const q = c.rest.trim();
  if (!q) return c.reply('⭐ *What should people rate?*\n▸ ' + c.prefix + 'ratefive The new group picture');
  return c.poll('Rate: ' + q.slice(0, 190), ['1 star', '2 stars', '3 stars', '4 stars', '5 stars']);
});
