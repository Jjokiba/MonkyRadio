import type { Country, Place, RadioIndex } from './load.js';
import { normalize } from './normalize.js';

export type Mode = 'cidade' | 'pais' | 'auto';

/** A place to tune in to. `viaCountry` is set when the user asked for a country. */
export interface Target {
  place: Place;
  viaCountry?: Country;
}

export type SearchResult =
  | { kind: 'found'; target: Target }
  | { kind: 'choose'; targets: Target[] }
  | { kind: 'empty-country'; country: Country }
  | { kind: 'not-found'; suggestions: string[] };

/** Highest edit distance, relative to the longer text, still accepted as a typo. */
const MAX_TYPO = 0.25;
/** A match with this many times more stations than the next one wins without asking. */
const DOMINANCE = 10;
const MAX_CHOICES = 5;

const MODES: Record<string, Mode> = { cidade: 'cidade', city: 'cidade', pais: 'pais', country: 'pais' };

export class Search {
  private readonly placeById: Map<string, Place>;
  private readonly countryByCode: Map<string, Country>;
  private readonly placesByName: Map<string, Place[]>;
  private readonly countriesByName: Map<string, Country[]>;

  constructor(private readonly index: RadioIndex) {
    this.placeById = new Map(index.places.map((p) => [p.placeId, p]));
    this.countryByCode = new Map(index.countries.map((c) => [c.code, c]));
    this.placesByName = groupByAlias(index.places);
    this.countriesByName = groupByAlias(index.countries);
  }

  place(placeId: string): Place | undefined {
    return this.placeById.get(placeId);
  }

  countryName(place: Place): string {
    return this.countryByCode.get(place.countryCode)?.namePt ?? place.countryCode;
  }

  label(target: Target): string {
    const country = this.countryName(target.place);
    return target.viaCountry ? `${country} (país)` : `${target.place.namePt}, ${country}`;
  }

  /** Splits "cidade Moscou" into mode and name. "Cidade do México" stays a name. */
  parse(text: string): { mode: Mode; query: string } {
    const query = text.trim();
    const match = /^(\S+)\s+(.+)$/s.exec(query);
    const mode = match && MODES[normalize(match[1]!)];
    if (!mode || this.placesByName.has(normalize(query))) return { mode: 'auto', query };
    return { mode, query: match[2]! };
  }

  find(query: string, mode: Mode): SearchResult {
    const name = normalize(query);
    if (!name) return { kind: 'not-found', suggestions: [] };

    const countries = mode === 'cidade' ? [] : (this.countriesByName.get(name) ?? []);
    const places = mode === 'pais' ? [] : (this.placesByName.get(name) ?? []);
    if (countries.length || places.length) return this.pick(countries, places);

    const comma = query.lastIndexOf(',');
    if (comma > 0 && mode !== 'pais') return this.findInCountry(query.slice(0, comma), query.slice(comma + 1));

    const nearCountries = mode === 'cidade' ? [] : closest(this.index.countries, name);
    const nearPlaces = mode === 'pais' ? [] : closest(this.index.places, name);
    const best = Math.min(nearCountries[0]?.distance ?? 1, nearPlaces[0]?.distance ?? 1);
    if (best <= MAX_TYPO) {
      const tied = <T>(list: Near<T>[]) => list.filter((n) => n.distance === best).map((n) => n.item);
      return this.pick(tied(nearCountries), tied(nearPlaces));
    }
    const near = [
      ...nearCountries.slice(0, 3).map((n) => ({ distance: n.distance, text: n.item.namePt })),
      ...nearPlaces.slice(0, 3).map((n) => ({ distance: n.distance, text: this.label({ place: n.item }) })),
    ];
    near.sort((a, b) => a.distance - b.distance);
    return { kind: 'not-found', suggestions: near.slice(0, 3).map((n) => n.text) };
  }

  /** A random city of a random country, so that big countries do not dominate. */
  random(): Target {
    const country = sample(this.index.countries.filter((c) => c.capitalPlaceId));
    return { place: sample(this.index.places.filter((p) => p.countryCode === country.code)) };
  }

  nearest(from: Place): Place | undefined {
    let best: Place | undefined;
    let bestDistance = Infinity;
    for (const place of this.index.places) {
      if (place.placeId === from.placeId || place.stationCount === 0) continue;
      const distance = angularDistance(from, place);
      if (distance < bestDistance) [best, bestDistance] = [place, distance];
    }
    return best;
  }

  /** "Springfield, EUA" */
  private findInCountry(city: string, countryText: string): SearchResult {
    const countryName = normalize(countryText);
    let countries = this.countriesByName.get(countryName) ?? [];
    if (!countries.length) {
      countries = closest(this.index.countries, countryName)
        .filter((n) => n.distance <= MAX_TYPO)
        .slice(0, 1)
        .map((n) => n.item);
    }
    const codes = new Set(countries.map((c) => c.code));
    const name = normalize(city);
    const local = this.index.places.filter((p) => codes.has(p.countryCode));
    const exact = local.filter((p) => p.aliases.includes(name));
    if (exact.length) return this.pick([], exact);
    const near = closest(local, name);
    const best = near[0]?.distance ?? 1;
    if (best <= MAX_TYPO) return this.pick([], near.filter((n) => n.distance === best).map((n) => n.item));
    return { kind: 'not-found', suggestions: near.slice(0, 3).map((n) => this.label({ place: n.item })) };
  }

  private pick(countries: Country[], places: Place[]): SearchResult {
    const targets: Target[] = [];
    for (const country of countries) {
      const place = country.capitalPlaceId && this.placeById.get(country.capitalPlaceId);
      if (place) targets.push({ place, viaCountry: country });
    }
    // "Luxemburgo" is a country and its own capital: the same place, no need to ask.
    const seen = new Set(targets.map((t) => t.place.placeId));
    // A country without stations must not silently become a homonymous town.
    if (countries[0] && !targets.length) return { kind: 'empty-country', country: countries[0] };
    for (const place of places) if (!seen.has(place.placeId)) targets.push({ place });

    const sorted = targets.toSorted((a, b) => b.place.stationCount - a.place.stationCount);
    const [first, second] = sorted;
    if (!first) return { kind: 'not-found', suggestions: [] };
    if (!second || first.place.stationCount >= second.place.stationCount * DOMINANCE) {
      return { kind: 'found', target: first };
    }
    return { kind: 'choose', targets: sorted.slice(0, MAX_CHOICES) };
  }
}

function sample<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)]!;
}

function groupByAlias<T extends { aliases: string[] }>(items: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    for (const alias of item.aliases) {
      const list = map.get(alias);
      if (list) list.push(item);
      else map.set(alias, [item]);
    }
  }
  return map;
}

interface Near<T> {
  item: T;
  distance: number;
}

/** Items by similarity to the name, closest first. */
function closest<T extends { aliases: string[] }>(items: T[], name: string): Near<T>[] {
  return items
    .map((item) => ({ item, distance: Math.min(...item.aliases.map((alias) => typoDistance(name, alias))) }))
    .filter((near) => near.distance < 0.6)
    .sort((a, b) => a.distance - b.distance);
}

/** Levenshtein distance divided by the longer length: 0 is equal, 1 is unrelated. */
function typoDistance(a: string, b: string): number {
  const longest = Math.max(a.length, b.length);
  if (Math.abs(a.length - b.length) / longest >= 0.6) return 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current.push(Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost));
    }
    previous = current;
  }
  return previous[b.length]! / longest;
}

function angularDistance(a: Place, b: Place): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return Math.asin(Math.min(1, Math.sqrt(h)));
}
