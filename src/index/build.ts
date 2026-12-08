import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Countries } from 'world-countries';
import { config } from '../config.js';
import { fetchPlaces } from '../radiogarden/client.js';
import type { Country, Place, RadioIndex } from './load.js';
import { normalize, normalizeAll, splitRegion } from './normalize.js';

// The package's ESM entry imports JSON without an attribute, which Node rejects.
const worldCountries = createRequire(import.meta.url)('world-countries/countries.json') as Countries;

interface CountryOverrides {
  /** Radio Garden country name -> code, for names the dataset does not know. */
  codes: Record<string, string>;
  /** Radio Garden "countries" that are not countries in the dataset. */
  extra: Record<string, { namePt: string; capital: string[] }>;
  aliases: Record<string, string[]>;
  /** Nicer Portuguese display names than the built-in ones. */
  names: Record<string, string>;
}

async function readData<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(new URL(`../../data/${file}`, import.meta.url), 'utf8')) as T;
}

export async function buildIndex(): Promise<RadioIndex> {
  console.log('[index] Building from Radio Garden...');
  const [placesEn, placesPt, cityAliases, capitalOverrides, overrides] = await Promise.all([
    fetchPlaces(),
    fetchPlaces(config.rgLang),
    readData<Record<string, string[]>>('city-aliases.pt.json'),
    readData<Record<string, string>>('capital-overrides.json'),
    readData<CountryOverrides>('country-overrides.json'),
  ]);

  const brazilian = new Intl.DisplayNames(['pt-BR'], { type: 'region' });
  const european = new Intl.DisplayNames(['pt-PT'], { type: 'region' });
  const countries = new Map<string, Country & { capitals: string[] }>();
  const codeByName = new Map<string, string>();

  for (const c of worldCountries) {
    const namePt = overrides.names[c.cca2] ?? brazilian.of(c.cca2) ?? c.name.common;
    const por = c.translations.por;
    countries.set(c.cca2, {
      code: c.cca2,
      namePt,
      nameEn: c.name.common,
      aliases: normalizeAll([
        namePt, brazilian.of(c.cca2), european.of(c.cca2), por?.common, por?.official, c.name.common, c.name.official,
        ...c.altSpellings, ...(overrides.aliases[c.cca2] ?? []),
      ]),
      capitalPlaceId: null,
      capitals: c.capital,
    });
  }
  // Common names win over alternative spellings when two countries share one.
  for (const c of worldCountries) for (const alt of c.altSpellings) codeByName.set(normalize(alt), c.cca2);
  for (const c of worldCountries) codeByName.set(normalize(c.name.common), c.cca2);
  for (const [code, extra] of Object.entries(overrides.extra)) {
    countries.set(code, {
      code, namePt: extra.namePt, nameEn: extra.namePt, aliases: normalizeAll([extra.namePt]),
      capitalPlaceId: null, capitals: extra.capital,
    });
  }
  for (const [name, code] of Object.entries(overrides.codes)) codeByName.set(normalize(name), code);

  const ptById = new Map(placesPt.map((p) => [p.id, p]));
  const unknownCountries = new Set<string>();
  const places: Place[] = [];
  for (const p of placesEn) {
    const name = normalize(p.country);
    const code = codeByName.get(name) ?? codeByName.get(name.replace(/^the /, ''));
    const country = code && countries.get(code);
    if (!country) {
      unknownCountries.add(p.country);
      continue;
    }
    country.aliases = normalizeAll([...country.aliases, p.country, ptById.get(p.id)?.country]);
    const [base, region] = splitRegion(p.title);
    const manual = cityAliases[p.title] ?? [];
    const titlePt = ptById.get(p.id)?.title ?? p.title;
    const [basePt] = splitRegion(titlePt);
    const namePt = manual[0] ?? basePt;
    places.push({
      placeId: p.id,
      titleEn: p.title,
      namePt: region ? `${namePt} ${region}` : namePt,
      countryCode: country.code,
      lat: p.geo[1],
      lon: p.geo[0],
      stationCount: p.size,
      aliases: normalizeAll([p.title, base, titlePt, basePt, ...manual, base.split(',')[0]]),
    });
  }

  const byCountry = Map.groupBy(
    places.sort((a, b) => b.stationCount - a.stationCount),
    (p) => p.countryCode,
  );
  const placeIds = new Set(places.map((p) => p.placeId));
  const unmatched: string[] = [];
  const result: Country[] = [];
  for (const { capitals, ...country } of countries.values()) {
    const local = byCountry.get(country.code) ?? [];
    const override = capitalOverrides[country.code];
    if (override && !placeIds.has(override)) console.warn(`[index] Capital override ${country.code} -> ${override} does not exist.`);
    const capital =
      (override && placeIds.has(override) ? override : undefined) ??
      capitals.map((name) => local.find((p) => p.aliases.includes(normalize(name)))?.placeId).find(Boolean);
    if (capital) {
      country.capitalPlaceId = capital;
    } else if (local[0]) {
      country.capitalPlaceId = local[0].placeId;
      country.capitalIsFallback = true;
      unmatched.push(`  ${country.code} ${country.namePt}: capital "${capitals.join('/')}" not found, using ${local[0].titleEn}`);
    }
    result.push(country);
  }

  const index: RadioIndex = { generatedAt: new Date().toISOString(), countries: result, places };
  // Write then rename, so a crash never leaves a half-written index.
  await mkdir(dirname(config.indexPath), { recursive: true });
  await writeFile(`${config.indexPath}.tmp`, JSON.stringify(index));
  await rename(`${config.indexPath}.tmp`, config.indexPath);

  console.log(`[index] ${places.length} of ${placesEn.length} places, ${byCountry.size} countries with stations.`);
  if (unknownCountries.size) console.warn(`[index] Unknown countries, add to country-overrides.json: ${[...unknownCountries].join(', ')}`);
  if (unmatched.length) console.warn(`[index] Countries without a matched capital:\n${unmatched.join('\n')}`);
  return index;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildIndex();
