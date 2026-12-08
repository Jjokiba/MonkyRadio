import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { ChatInputCommandInteraction, Message } from 'discord.js';
import { RadioSession } from '../audio/player.js';
import { config } from '../config.js';
import type { Search } from '../index/search.js';
import { interactionContext, messageContext } from './context.js';
import type { Context } from './context.js';
import { NOT_OWNER, describe } from './errors.js';
import { favorite, favoriteCommand, isPersonal } from './favorite.js';
import { HELP } from './help.js';
import { list } from './list.js';
import { next, random } from './next.js';
import { nowPlaying } from './np.js';
import { play, playNumber, playPlace } from './play.js';
import { stop } from './stop.js';

/** Commands anyone can use. The others belong to the radio's owner. */
const OPEN_COMMANDS = new Set(['np', 'list', 'h', 'help', 'ajuda', 'agora', 'lista', 'favorite personal']);

function isLocked(guildId: string, userId: string, command: string): boolean {
  const session = RadioSession.get(guildId);
  return !!session && !session.canControl(userId) && !OPEN_COMMANDS.has(command);
}

type Handler = (ctx: Context, search: Search, args: string) => Promise<unknown>;

const prefixCommands: Record<string, Handler> = {
  p: play,
  play,
  n: next,
  next,
  r: random,
  random,
  np: nowPlaying,
  fav: favorite,
  favorite,
  favorites: favorite,
  favorito: favorite,
  s: stop,
  stop,
  list: (ctx, _search, args) => list(ctx, Number(args) || 1),
  h: (ctx) => ctx.reply(HELP),
  help: (ctx) => ctx.reply(HELP),
  ajuda: (ctx) => ctx.reply(HELP),
};

export async function handleMessage(message: Message<true>, search: Search): Promise<void> {
  if (!message.content.toLowerCase().startsWith(config.prefix.toLowerCase())) return;
  const match = /^\s*(\S+)\s*(.*)$/s.exec(message.content.slice(config.prefix.length));
  const name = match?.[1]!.toLowerCase() ?? '';
  if (!match || !Object.hasOwn(prefixCommands, name)) return;
  const args = match[2]!.trim();
  const action = prefixCommands[name] === favorite && isPersonal(args) ? 'favorite personal' : name;
  if (isLocked(message.guildId, message.author.id, action)) return;
  const member = message.member ?? (await message.guild.members.fetch(message.author.id));
  message.channel.sendTyping().catch(() => {});
  await run(messageContext(message, member), (ctx) => prefixCommands[name]!(ctx, search, args));
}

const radioCommand = new SlashCommandBuilder()
  .setName('radio')
  .setDescription('Rádios ao vivo do mundo todo')
  .addSubcommand((s) =>
    s.setName('tocar').setDescription('Toca uma cidade ou país')
      .addStringOption((o) => o.setName('busca').setDescription('Exemplo: Rússia, ou Springfield, EUA').setRequired(true)))
  .addSubcommand((s) =>
    s.setName('cidade').setDescription('Toca a primeira rádio de uma cidade')
      .addStringOption((o) => o.setName('nome').setDescription('Nome da cidade').setRequired(true)))
  .addSubcommand((s) =>
    s.setName('pais').setDescription('Toca a primeira rádio da capital de um país')
      .addStringOption((o) => o.setName('nome').setDescription('Nome do país').setRequired(true)))
  .addSubcommand((s) =>
    s.setName('numero').setDescription('Troca para uma rádio da cidade atual')
      .addIntegerOption((o) => o.setName('n').setDescription('Número da rádio na lista').setRequired(true).setMinValue(1)))
  .addSubcommand((s) => s.setName('proxima').setDescription('Próxima rádio da cidade atual'))
  .addSubcommand((s) => s.setName('aleatoria').setDescription('Rádio aleatória de qualquer país'))
  .addSubcommand((s) => s.setName('agora').setDescription('Mostra o que está tocando'))
  .addSubcommand((s) =>
    s.setName('lista').setDescription('Lista as rádios da cidade atual')
      .addIntegerOption((o) => o.setName('pagina').setDescription('Página').setMinValue(1)))
  .addSubcommand((s) => s.setName('parar').setDescription('Para a rádio e sai do canal'))
  .addSubcommand((s) => s.setName('ajuda').setDescription('Mostra os comandos'));

export const slashCommands = [radioCommand, favoriteCommand];

const slashHandlers: Record<string, (ctx: Context, search: Search, i: ChatInputCommandInteraction<'cached'>) => Promise<unknown>> = {
  tocar: (ctx, search, i) => play(ctx, search, i.options.getString('busca', true)),
  cidade: (ctx, search, i) => playPlace(ctx, search, i.options.getString('nome', true), 'cidade'),
  pais: (ctx, search, i) => playPlace(ctx, search, i.options.getString('nome', true), 'pais'),
  numero: (ctx, search, i) => playNumber(ctx, search, i.options.getInteger('n', true)),
  proxima: next,
  aleatoria: random,
  agora: nowPlaying,
  lista: (ctx, _search, i) => list(ctx, i.options.getInteger('pagina') ?? 1),
  parar: stop,
  ajuda: (ctx) => ctx.reply(HELP),
};

export async function handleSlash(interaction: ChatInputCommandInteraction, search: Search): Promise<void> {
  if (!interaction.inCachedGuild()) {
    await interaction.reply({ content: 'Use este comando em um servidor.', flags: MessageFlags.Ephemeral });
    return;
  }
  const option = interaction.commandName === 'favorites' ? interaction.options.getString('opcao', true) : null;
  const action = option === null ? interaction.options.getSubcommand() : isPersonal(option) ? 'favorite personal' : 'favorite';
  // Discord shows an error when a slash command gets no answer, so this one is private.
  if (isLocked(interaction.guildId, interaction.user.id, action)) {
    await interaction.reply({ content: NOT_OWNER, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply();
  await run(interactionContext(interaction), (ctx) =>
    option === null ? slashHandlers[action]!(ctx, search, interaction) : favorite(ctx, search, option),
  );
}

async function run(ctx: Context, command: (ctx: Context) => Promise<unknown>): Promise<void> {
  try {
    await command(ctx);
  } catch (error) {
    await ctx.reply(describe(error));
  }
}
