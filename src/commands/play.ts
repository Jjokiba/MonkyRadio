import { escapeMarkdown } from 'discord.js';
import { NotOwnerError, RadioSession, SupersededError } from '../audio/player.js';
import type { Mode, Search, Target } from '../index/search.js';
import { fetchStations } from '../radiogarden/client.js';
import type { Station } from '../radiogarden/types.js';
import { UserError, choose } from './context.js';
import type { Context } from './context.js';
import { HELP_HINT } from './help.js';
import { Panel, stationText } from './panel.js';
import { requireTuned, requireVoice } from './voice.js';

/** `r!p <text>`: a station number, or a city or country with an optional mode word. */
export async function play(ctx: Context, search: Search, text: string): Promise<void> {
  if (/^\d+$/.test(text.trim())) return playNumber(ctx, search, Number(text));
  const { mode, query } = search.parse(text);
  return playPlace(ctx, search, query, mode);
}

export async function playPlace(ctx: Context, search: Search, query: string, mode: Mode): Promise<void> {
  requireVoice(ctx);
  if (!query.trim()) throw new UserError(`Faltou a cidade ou o país. ${HELP_HINT}`);

  const result = search.find(query, mode);
  let target: Target;
  switch (result.kind) {
    case 'not-found': {
      const hint = result.suggestions.length ? ` Você quis dizer: ${result.suggestions.join('; ')}?` : '';
      throw new UserError(`Não encontrei "${escapeMarkdown(query.slice(0, 100))}".${hint}`);
    }
    case 'empty-country':
      throw new UserError(`O Radio Garden não tem rádios em ${result.country.namePt}.`);
    case 'choose': {
      const choice = await choose(ctx, 'Encontrei mais de um lugar. Qual deles?', result.targets.map((t) => search.label(t)));
      if (choice === null) return;
      target = result.targets[choice]!;
      break;
    }
    case 'found':
      target = result.target;
  }

  let stations = await fetchStations(target.place.placeId);
  if (!stations.length) {
    const nearest = search.nearest(target.place);
    if (!nearest) throw new UserError(`${target.place.namePt} não tem rádios.`);
    const label = search.label({ place: nearest });
    if ((await choose(ctx, `${target.place.namePt} não tem rádios. Tocar a cidade mais próxima?`, [label])) === null) return;
    target = { place: nearest };
    stations = await fetchStations(nearest.placeId);
    if (!stations.length) throw new UserError(`${nearest.namePt} também não tem rádios.`);
  }
  await tune(ctx, search, target, stations, 0);
}

export async function playNumber(ctx: Context, search: Search, number: number): Promise<void> {
  requireVoice(ctx);
  const { current } = requireTuned(ctx);
  if (number < 1 || number > current.stations.length) {
    throw new UserError(`Escolha um número de 1 a ${current.stations.length}.`);
  }
  await tune(ctx, search, current.target, current.stations, number - 1, { force: true });
}

export async function tune(
  ctx: Context, search: Search, target: Target, stations: Station[], position: number,
  // `stay` keeps the bot in the channel after a failure, for callers that try again.
  { force = false, stay = false }: { force?: boolean; stay?: boolean } = {},
): Promise<void> {
  // Checked again: the user may have left while choosing.
  const session = await RadioSession.join(requireVoice(ctx), ctx.member.id);
  session.checkListeners();

  let tuned;
  try {
    tuned = await session.tune(target, stations, position, { force });
  } catch (error) {
    if (!(error instanceof SupersededError) && session.display instanceof Panel) session.display.resetClicks();
    if (!stay) leaveIfSilent(ctx, error);
    throw error;
  }
  const lines = [stationText(search, tuned)];
  if (target.viaCountry) {
    lines.push(
      target.viaCountry.capitalIsFallback
        ? `A capital não tem rádios, então usei ${target.place.namePt}.`
        : `Usei a capital, ${target.place.namePt}.`,
    );
  }
  if (force && tuned.position !== position) lines.push(`A rádio ${position + 1} não respondeu, então fui para a ${tuned.position + 1}.`);
  const text = lines.join('\n');
  // Keep using the same message, unless it is in another channel or was deleted.
  const panel = session.display;
  if (panel instanceof Panel && panel.channelId === ctx.channelId && (await panel.show(tuned, text))) {
    await ctx.dismiss().catch(() => {});
    return;
  }
  const message = await ctx.reply(text);
  Panel.attach(session, search, message, tuned);
}

/** After a failed command, leaves the channel if nothing is playing. */
export function leaveIfSilent(ctx: Context, error: unknown): void {
  // In these cases someone else, or a newer command, is using the session.
  if (error instanceof SupersededError || error instanceof NotOwnerError) return;
  const session = RadioSession.get(ctx.member.guild.id);
  if (session?.canControl(ctx.member.id) && !session.current) session.leave();
}
