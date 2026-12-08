import { setTimeout as sleep } from 'node:timers/promises';
import { Client, Events, GatewayIntentBits, Partials } from 'discord.js';
import type { MessageReaction, PartialMessageReaction, PartialUser, User } from 'discord.js';
import { RadioSession } from './audio/player.js';
import { handleMessage, handleSlash, slashCommands } from './commands/index.js';
import { suggestFavorites } from './commands/favorite.js';
import { Panel } from './commands/panel.js';
import { config } from './config.js';
import { loadIndex } from './index/load.js';
import { Search } from './index/search.js';

if (!config.token) {
  console.error('DISCORD_TOKEN is missing. Copy .env.example to .env and fill it in.');
  process.exit(1);
}

let search = new Search(await loadIndex());
// loadIndex only rebuilds once the file passes its maximum age.
setInterval(() => {
  loadIndex().then((index) => (search = new Search(index)), (error) => console.error('[index]', error));
}, 86_400_000);

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.MessageContent,
  ],
  // Keeps the controls working after Discord.js drops an old message from its cache.
  partials: [Partials.Message, Partials.Reaction, Partials.User],
  allowedMentions: { parse: [], repliedUser: false },
});

client.once(Events.ClientReady, async (ready) => {
  console.log(`Logged in as ${ready.user.tag}, in ${ready.guilds.cache.size} server(s).`);
  await ready.application.commands.set(slashCommands).catch((error) => console.error('[slash] Registration failed:', error));
});

client.on(Events.MessageCreate, (message) => {
  if (message.author.bot || !message.inGuild()) return;
  handleMessage(message, search).catch((error) => console.error('[message]', error));
});

client.on(Events.InteractionCreate, (interaction) => {
  if (interaction.isAutocomplete()) {
    suggestFavorites(interaction).catch((error) => console.error('[autocomplete]', error));
    return;
  }
  if (!interaction.isChatInputCommand()) return; // Buttons are awaited where they are created.
  handleSlash(interaction, search).catch((error) => console.error('[slash]', error));
});

function onReaction(reaction: MessageReaction | PartialMessageReaction, user: User | PartialUser, added: boolean): void {
  Panel.handleReaction(reaction, user, added).catch((error) => console.error('[reaction]', error));
}
client.on(Events.MessageReactionAdd, (reaction, user) => onReaction(reaction, user, true));
client.on(Events.MessageReactionRemove, (reaction, user) => onReaction(reaction, user, false));

client.on(Events.VoiceStateUpdate, (_old, state) => RadioSession.get(state.guild.id)?.checkListeners());
client.on(Events.Error, (error) => console.error('[discord]', error));

async function shutdown(): Promise<void> {
  for (const guildId of client.guilds.cache.keys()) RadioSession.get(guildId)?.leave();
  await sleep(1000); // Time to update the panels.
  await client.destroy();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await client.login(config.token);
