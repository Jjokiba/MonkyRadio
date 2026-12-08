import { readFile } from 'node:fs/promises';
import { config } from '../config.js';
import { buildIndex } from './build.js';

export interface Country {
  code: string;
  namePt: string;
  nameEn: string;
  aliases: string[];
  /** null when Radio Garden has no station in the country. */
  capitalPlaceId: string | null;
  /** True when the capital has no stations and the biggest city is used. */
  capitalIsFallback?: boolean;
}

export interface Place {
  placeId: string;
  titleEn: string;
  namePt: string;
  countryCode: string;
  lat: number;
  lon: number;
  stationCount: number;
  aliases: string[];
}

export interface RadioIndex {
  generatedAt: string;
  countries: Country[];
  places: Place[];
}

/** Reads the index, rebuilding it when missing or old. A stale index beats none. */
export async function loadIndex(): Promise<RadioIndex> {
  let current: RadioIndex | undefined;
  try {
    current = JSON.parse(await readFile(config.indexPath, 'utf8')) as RadioIndex;
  } catch {
    console.log('[index] No usable index on disk.');
  }
  if (current && Date.now() - Date.parse(current.generatedAt) < config.indexMaxAgeMs) return current;
  try {
    return await buildIndex();
  } catch (error) {
    if (!current) throw error;
    console.error('[index] Rebuild failed, keeping the old index:', error);
    return current;
  }
}
