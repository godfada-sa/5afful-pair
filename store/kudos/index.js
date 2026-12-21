// Kudos: say thank you, and see who was thanked most in this group.
const load = async () => { try { return JSON.parse((await safful.storage.chat.get('kudos')) || '{}'); } catch (e) { return {}; } };

safful.command('kudos', async (c) => {
  const who = (c.mentions || [])[0] || (c.quoted && c.quoted.sender);
  if (!who) return c.reply('🙌 *Who do you want to thank?*\n▸ ' + c.prefix + 'kudos @person');
  if (who === c.sender.id) return c.reply('😄 *Nice try!* You cannot give kudos to yourself.');
  const all = await load();
  all[who] = (all[who] || 0) + 1;
  const kept = Object.entries(all).sort((a, b) => b[1] - a[1]).slice(0, 100);
  await safful.storage.chat.set('kudos', JSON.stringify(Object.fromEntries(kept)));
  return c.mention('🙌 *Kudos to* {1}*!*\n▸ *Total:* ' + all[who], [who]);
});

safful.command('kudostop', async (c) => {
  const here = new Set((await safful.group.members()).map((m) => m.id));
  const top = Object.entries(await load()).filter(([id]) => here.has(id)).sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (!top.length) return c.reply('🏆 *Nobody has kudos yet.*\n▸ _Start with_ ' + c.prefix + 'kudos @person');
  return c.mention('🏆 *Most thanked*\n' + top.map(([, n], i) => (i + 1) + '. {' + (i + 1) + '}  ' + n).join('\n'), top.map(([id]) => id));
});
