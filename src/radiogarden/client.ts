import { setTimeout as sleep } from 'node:timers/promises';
import { config } from '../config.js';
import { TtlCache } from './cache.js';
import type { ChannelDetails, RgPlace, Station } from './types.js';

// The only module that talks to Radio Garden. Its API is undocumented.

/** Radio Garden is unreachable, blocking us, or changed its format. */
export class RadioGardenError extends Error {}

let nextSlot = 0;

async function request(path: string, init: RequestInit = {}, retries = 1): Promise<Response> {
  const now = Date.now();
  const slot = Math.max(now, nextSlot);
  nextSlot = slot + 1000 / config.rgRateLimit;
  if (slot > now) await sleep(slot - now);
  try {
    return await fetch(config.rgBaseUrl + path, {
      ...init,
      headers: { 'user-agent': config.userAgent },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    if (retries > 0) return request(path, init, retries - 1);
    throw new RadioGardenError(`Request to ${path} failed`, { cause: error });
  }
}

async function getJson<T>(path: string, parse: (data: any) => T): Promise<T> {
  const response = await request(path);
  let body = '';
  try {
    body = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return parse(JSON.parse(body).data);
  } catch (error) {
    console.error(`[radiogarden] Unexpected response from ${path} (HTTP ${response.status}):`, body.slice(0, 500));
    throw new RadioGardenError(`Unexpected response from ${path}`, { cause: error });
  }
}

/** Without `lang` the titles come in English or in the local language. */
export function fetchPlaces(lang?: string): Promise<RgPlace[]> {
  return getJson(`/places${lang ? `?hl=${encodeURIComponent(lang)}` : ''}`, (data) => {
    const list = data.list as RgPlace[];
    const first = list[0];
    if (!first?.id || !first.title || !first.country || !Array.isArray(first.geo)) {
      throw new Error('The places format changed');
    }
    return list;
  });
}

const stationCache = new TtlCache<Station[]>(30 * 60_000);
const channelCache = new TtlCache<ChannelDetails>(6 * 3_600_000);

export function fetchStations(placeId: string): Promise<Station[]> {
  return stationCache.get(placeId, () =>
    getJson(`/page/${encodeURIComponent(placeId)}/channels`, (data) =>
      (data.content as any[])
        .filter((section) => section.itemsType === 'channel')
        .flatMap((section) => section.items as any[])
        .map((item) => {
          const page = item.page ?? item;
          // "/listen/radio-calvia/MFUhnkdl": the last segment is the channel ID.
          const id = String(page.url).split('/').pop();
          if (!id || !page.title) throw new Error('The station format changed');
          return { id, title: String(page.title) };
        }),
    ),
  );
}

export function fetchChannel(channelId: string): Promise<ChannelDetails> {
  return channelCache.get(channelId, () =>
    getJson(`/channel/${encodeURIComponent(channelId)}?hl=${encodeURIComponent(config.rgLang)}`, (data) => ({
      id: channelId,
      title: String(data.title),
      website: data.website ? String(data.website) : undefined,
    })),
  );
}

/**
 * Real stream URL of a station, or null when the station is gone.
 * Never cached, because redirect targets can expire.
 */
export async function fetchStreamUrl(channelId: string): Promise<string | null> {
  const path = `/listen/${encodeURIComponent(channelId)}/channel.mp3`;
  const response = await request(path, { redirect: 'manual' });
  await response.body?.cancel();
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get('location');
    return location ? new URL(location, config.rgBaseUrl).href : null;
  }
  if (response.ok) return config.rgBaseUrl + path;
  if (response.status === 404 || response.status === 410) return null;
  throw new RadioGardenError(`${path} answered HTTP ${response.status}`);
}
