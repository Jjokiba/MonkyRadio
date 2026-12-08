import { escapeMarkdown } from 'discord.js';
import type { Context } from './context.js';
import { HELP_HINT } from './help.js';
import { requireTuned } from './voice.js';

const PAGE_SIZE = 15;

export async function list(ctx: Context, page = 1): Promise<void> {
  const { target, stations, position } = requireTuned(ctx).current;
  const pages = Math.ceil(stations.length / PAGE_SIZE);
  const shown = Math.min(Math.max(Math.trunc(page) || 1, 1), pages);
  const first = (shown - 1) * PAGE_SIZE;
  const lines = stations.slice(first, first + PAGE_SIZE).map((station, i) => {
    const line = `\`${first + i + 1}\` ${escapeMarkdown(station.title.slice(0, 80))}`;
    return first + i === position ? `**${line}** (tocando)` : line;
  });
  await ctx.reply(
    [`Rádios de ${target.place.namePt}, página ${shown} de ${pages}:`, ...lines, HELP_HINT].join('\n'),
  );
}
