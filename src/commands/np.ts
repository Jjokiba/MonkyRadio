import { escapeMarkdown } from 'discord.js';
import type { Search } from '../index/search.js';
import { fetchChannel } from '../radiogarden/client.js';
import type { Context } from './context.js';
import { requireTuned } from './voice.js';

export async function nowPlaying(ctx: Context, search: Search): Promise<void> {
  const { session, current } = requireTuned(ctx);
  const { target, stations, position } = current;
  const station = stations[position]!;
  const website = await fetchChannel(station.id).then((c) => c.website, () => undefined);
  const lines = [
    `${session.paused ? 'Pausada:' : 'Tocando'} **${escapeMarkdown(station.title)}** (${position + 1} de ${stations.length})`,
    `${target.place.namePt}, ${search.countryName(target.place)}`,
  ];
  if (website && URL.canParse(website)) lines.push(`<${new URL(website).href}>`);
  await ctx.reply(lines.join('\n'));
}
