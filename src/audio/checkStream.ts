// Plays nothing: checks that a city or country resolves and delivers audio, without Discord.
// Usage: npm run check-stream -- "Moscou"      or with a channel ID: npm run check-stream -- id:c4sorE5G
import { setTimeout as sleep } from 'node:timers/promises';
import { loadIndex } from '../index/load.js';
import { Search } from '../index/search.js';
import { fetchStations } from '../radiogarden/client.js';
import { openStation } from './resolveStream.js';

for (const text of process.argv.slice(2)) {
  let ids = [{ id: text.slice(3), title: text }];
  if (!text.startsWith('id:')) {
    const search = new Search(await loadIndex());
    const { mode, query } = search.parse(text);
    const result = search.find(query, mode);
    if (result.kind !== 'found') {
      console.log(text, '->', result.kind, 'targets' in result ? result.targets.map((t) => search.label(t)) : result);
      continue;
    }
    const stations = await fetchStations(result.target.place.placeId);
    console.log(`${text} -> ${search.label(result.target)} [${result.target.place.titleEn}] (${stations.length} stations)`);
    ids = stations.slice(0, 3);
  }
  for (const station of ids) {
    const started = Date.now();
    try {
      const stream = await openStation(station.id);
      const delay = Date.now() - started;
      let bytes = 0;
      stream.audio.on('data', (chunk: Buffer) => (bytes += chunk.length));
      await sleep(4000);
      stream.stop();
      console.log(`  OK   ${station.title}: first audio in ${delay} ms, ${Math.round(bytes / 1024)} KB in 4 s`);
    } catch (error) {
      console.log(`  FAIL ${station.title}: ${error instanceof Error ? error.message : error}`);
    }
  }
}
