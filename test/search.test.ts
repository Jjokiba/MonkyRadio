import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Country, Place } from '../src/index/load.js';
import { normalize, normalizeAll, splitRegion } from '../src/index/normalize.js';
import { Search } from '../src/index/search.js';

const place = (id: string, names: string[], countryCode: string, stationCount: number): Place => ({
  placeId: id, titleEn: names[0]!, namePt: names[0]!, countryCode, lat: 0, lon: stationCount, stationCount, aliases: normalizeAll(names),
});
const country = (code: string, names: string[], capitalPlaceId: string | null): Country => ({
  code, namePt: names[0]!, nameEn: names[0]!, aliases: normalizeAll(names), capitalPlaceId,
});

const search = new Search({
  generatedAt: '',
  countries: [
    country('RU', ['Rússia', 'Russia'], 'mow'),
    country('US', ['Estados Unidos', 'EUA'], 'dc'),
    country('MX', ['México'], 'mex'),
    country('LU', ['Luxemburgo'], 'lux'),
    country('MV', ['Maldivas'], null),
    country('GE', ['Geórgia'], 'tbi'),
  ],
  places: [
    place('mow', ['Moscou', 'Moscow'], 'RU', 317),
    place('mow-id', ['Moscow ID', 'Moscow'], 'US', 2),
    place('spr-mo', ['Springfield MO', 'Springfield'], 'US', 17),
    place('spr-il', ['Springfield IL', 'Springfield'], 'US', 6),
    place('dc', ['Washington DC', 'Washington'], 'US', 22),
    place('mex', ['Cidade do México'], 'MX', 110),
    place('lux', ['Luxemburgo'], 'LU', 11),
    place('tbi', ['Tbilisi'], 'GE', 20),
    place('geo', ['Geórgia'], 'US', 9),
  ],
});

function ask(text: string): string {
  const { mode, query } = search.parse(text);
  const result = search.find(query, mode);
  if (result.kind === 'found') return result.target.place.placeId;
  return result.kind === 'choose' ? `choose ${result.targets.map((t) => t.place.placeId)}` : result.kind;
}

test('normalizes names', () => {
  assert.equal(normalize('  São-Tomé,  "X" '), 'sao tome x');
  assert.deepEqual(splitRegion('New York NY'), ['New York', 'NY']);
  assert.deepEqual(splitRegion('Palma de Mallorca'), ['Palma de Mallorca', '']);
});

for (const [text, expected] of [
  ['cidade Moscou', 'mow'],
  ['city moscow', 'mow'],
  ['Rússia', 'mow'],
  ['país russia', 'mow'],
  ['Moscow, EUA', 'mow-id'],
  ['Moscoou', 'mow'],
  ['cidade Springfield', 'choose spr-mo,spr-il'],
  ['Springfield, IL', 'spr-il'],
  ['Cidade do México', 'mex'],
  ['cidade Cidade do México', 'mex'],
  ['Luxemburgo', 'lux'],
  ['Geórgia', 'choose tbi,geo'],
  ['cidade Geórgia', 'geo'],
  ['Maldivas', 'empty-country'],
  ['xyzxyzxyz', 'not-found'],
  ['!!!', 'not-found'],
] as const) {
  test(`"${text}" -> ${expected}`, () => assert.equal(ask(text), expected));
}
