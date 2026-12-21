// Answers when the owner is tagged (@) in a group. c.mentionsOwner is worked out by the bot.
safful.on('message', async (c) => {
  if (!c.mentionsOwner || c.sender.isOwner) return;
  await c.quote(String(c.settings.reply || 'The owner is busy right now.'));
});
