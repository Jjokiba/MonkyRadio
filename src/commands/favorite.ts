import { SlashCommandBuilder, escapeMarkdown } from 'discord.js';
import type { AutocompleteInteraction } from 'discord.js';
import { favorites } from '../favorites.js';
import type { Favorite } from '../favorites.js';
import { normalize } from '../index/normalize.js';
import type { Search } from '../index/search.js';
import { fetchStations } from '../radiogarden/client.js';
import { UserError } from './context.js';
import type { Context } from './context.js';
import { HELP_HINT } from './help.js';
import { tune } from './play.js';
import { requireVoice } from './voice.js';

const PAGE_SIZE = 15;
const NOT_SAVED = `Você não tem essa favorita. ${HELP_HINT}`;
/** "", "list" or "list 2" */
const LIST = /^(?:lista?(?:\s+(\d+))?)?$/i;
/** "remove 2" */
const REMOVE = /^remover?(?:\s+(\d+))?$/i;

// Discord does not allow both `/favorites <number>` and subcommands,
// so one text option takes a number, "list" or "remove 2".
export const favoriteCommand = new SlashCommandBuilder()
  .setName('favorites')
  .setDescription('Toca, lista ou remove suas rádios favoritas')
  .addStringOption((o) =>
    o.setName('opcao').setDescription('Número da favorita, list ou remove 2').setRequired(true).setAutocomplete(true));

/** Listing and removing only touch the user's own list, so they do not need control of the radio. */
export function isPersonal(text: string): boolean {
  return LIST.test(text.trim()) || REMOVE.test(text.trim());
}

/** `/favorites 2` plays, `/favorites list` lists, `/favorites remove 2` removes. */
export async function favorite(ctx: Context, search: Search, text: string): Promise<void> {
  const listing = LIST.exec(text.trim());
  if (listing) return list(ctx, Number(listing[1] ?? 1));
  const removing = REMOVE.exec(text.trim());
  if (removing) return remove(ctx, Number(removing[1] ?? 0));

  requireVoice(ctx);
  const saved = /^\d+$/.test(text.trim()) ? favorites.list(ctx.member.id)[Number(text) - 1] : undefined;
  if (!saved) throw new UserError(NOT_SAVED);
  const place = search.place(saved.placeId);
  const stations = place ? await fetchStations(place.placeId) : [];
  const position = stations.findIndex((s) => s.id === saved.stationId);
  if (!place || position < 0) throw new UserError(`"${escapeMarkdown(saved.title)}" não está mais no Radio Garden.`);
  await tune(ctx, search, { place }, stations, position, { force: true });
}

function describeFavorite(f: Favorite, number: number): string {
  return `Rádio [${number}] "${escapeMarkdown(f.title.slice(0, 60))}" de ${f.city}, ${f.country}`;
}

async function remove(ctx: Context, number: number): Promise<void> {
  const removed = favorites.remove(ctx.member.id, number);
  if (!removed) throw new UserError(NOT_SAVED);
  await ctx.reply(`Removida das favoritas: ${describeFavorite(removed, number)}`);
}

async function list(ctx: Context, page: number): Promise<void> {
  const saved = favorites.list(ctx.member.id);
  if (!saved.length) throw new UserError('Você não tem rádios favoritas. Reaja com ⏺️ na mensagem da rádio para salvar.');
  const pages = Math.ceil(saved.length / PAGE_SIZE);
  const shown = Math.min(Math.max(page, 1), pages);
  const first = (shown - 1) * PAGE_SIZE;
  const lines = saved
    .slice(first, first + PAGE_SIZE)
    .map((f, i) => describeFavorite(f, first + i + 1));
  if (pages > 1) lines.push(`Página ${shown} de ${pages}. Para outra: \`/favorites list ${(shown % pages) + 1}\``);
  await ctx.reply(lines.join('\n'));
}

/** Suggests what the option accepts while the user types. */
export async function suggestFavorites(interaction: AutocompleteInteraction): Promise<void> {
  const typed = normalize(interaction.options.getFocused());
  const choicesFor = (prefix: string) =>
    favorites.list(interaction.user.id).map((f, i) => ({
      name: `${prefix}${i + 1}. ${f.title} (${f.city}, ${f.country})`.slice(0, 100),
      value: `${prefix}${i + 1}`,
    }));
  const choices = [{ name: 'list', value: 'list' }, ...choicesFor(''), ...choicesFor('remove ')];
  await interaction.respond(choices.filter((c) => normalize(c.name).includes(typed)).slice(0, 25));
}
