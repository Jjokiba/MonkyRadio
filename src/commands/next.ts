import { AllStationsFailedError } from '../audio/player.js';
import type { Search } from '../index/search.js';
import { fetchStations } from '../radiogarden/client.js';
import type { Context } from './context.js';
import { leaveIfSilent, tune } from './play.js';
import { requireTuned, requireVoice } from './voice.js';

const MAX_RANDOM_CITIES = 5;

export async function next(ctx: Context, search: Search): Promise<void> {
  requireVoice(ctx);
  const { target, stations, position } = requireTuned(ctx).current;
  await tune(ctx, search, target, stations, (position + 1) % stations.length);
}

/** Any station in the world, playing already or not. */
export async function random(ctx: Context, search: Search): Promise<void> {
  requireVoice(ctx);
  try {
    // Many towns have a single station, so a dead one means trying another town.
    for (let i = 0; i < MAX_RANDOM_CITIES; i++) {
      const target = search.random();
      const stations = await fetchStations(target.place.placeId);
      if (!stations.length) continue;
      try {
        return await tune(ctx, search, target, stations, Math.floor(Math.random() * stations.length), { stay: true });
      } catch (error) {
        if (!(error instanceof AllStationsFailedError)) throw error;
      }
    }
    throw new AllStationsFailedError();
  } catch (error) {
    leaveIfSilent(ctx, error);
    throw error;
  }
}
