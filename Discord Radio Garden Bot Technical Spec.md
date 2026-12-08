# Discord Radio Garden Bot: Technical Spec

Version 0.1 · Status: Draft

## 1. Goal

A Discord bot that joins the user's voice channel and plays a live radio station from Radio Garden. The user picks a station by **city** or **country** using Portuguese names. For a country, the bot plays a station from the **capital**.

Examples:

- `r!p cidade Moscou` plays a station from Moscow.
- `r!p Rússia` plays a station from Moscow (the capital of Russia).
- `r!p cidade Palma de Maiorca` plays a station from Palma de Maiorca.

For compatibility with the original idea, `city` and `country` are accepted as aliases of `cidade` and `pais`.

## 2. Important caveat

Radio Garden has **no public or documented API**. The endpoints below are what the web client calls, observed through the browser's network tab. They can change without notice, so:

- Isolate all Radio Garden calls in a single module (`radiogarden/client.ts`).
- Cache aggressively and rate-limit outgoing requests.
- Send an honest `User-Agent` (for example `RadioGardenDiscordBot/0.1 (contact: you@example.com)`).
- Do not rely on the web client's browser-only headers (`Sec-Fetch-*`, `sec-ch-ua`, `Referer`). They are not needed server-side. If requests get blocked, add `Referer: https://radio.garden/` first.

## 3. Radio Garden endpoints used

Base URL: `https://radio.garden/api/ara/content`

| Purpose | Request | Notes |
| --- | --- | --- |
| All places (cities) | `GET /places` | One large JSON with every city: id, title, country, geo (lon, lat), station count. This is the key to the city ID problem. |
| Stations of a city | `GET /page/{placeId}/channels` | Returns the list of stations for a city. Each item carries the channel ID, either directly or inside a URL such as `/listen/radio-calvia/MFUhnkdl`. The last path segment is the channel ID. |
| Station details | `GET /channel/{channelId}` | Title, place, country, website, image. Used for the "now playing" message. |
| Audio stream | `GET /listen/{channelId}/channel.mp3` | Replies **302** with a `Location` header pointing to the real stream. |
| Search (optional) | `GET /search?q={text}` | Useful as a fallback when the local index finds nothing. |

The examples you captured match this exactly. For Palma de Maiorca the call to `/listen/c4sorE5G/channel.mp3` returned a 302 to `https://sound.gigaradius.eu/proxy/fibwiradio/stream`. The `hl=pt-BR` parameter and the numeric cache-buster (`&1793666597063`) are optional.

If the response shapes differ from the assumptions above, check them with a quick `curl` before coding the parsers. The JSON structure was not part of your captures, so treat field names as to be verified.

## 4. Solving the city ID problem: the index builder

The `/places` endpoint returns every city with its ID in one request, so no scraping per city is needed.

### 4.1 Build job

A script `npm run build-index` (also run automatically at startup when the file is older than 7 days):

1. Fetch `/places`.
2. For each place keep: `placeId`, `title` (English), `country` (English), `lat`, `lon`, `stationCount`.
3. Resolve the **Portuguese country name** and **capital** (section 4.2).
4. Resolve **Portuguese city names** (section 4.3).
5. Normalize all names for matching (lowercase, strip accents, collapse spaces and punctuation).
6. Write `data/index.json`.

### 4.2 Countries and capitals

Radio Garden does not say which city is the capital, so it comes from an external dataset.

- Source: REST Countries v3.1 (`https://restcountries.com/v3.1/all?fields=name,translations,capital,cca2,altSpellings`) or a static copy committed to the repo.
- Portuguese name: `translations.por.common` plus `translations.por.official` plus `altSpellings`.
- Capital: `capital[0]` in English, matched against Radio Garden's place titles in the same country.
- Some capitals will not match by name (spelling differences, or a capital with no stations). Keep a manual override file `data/capital-overrides.json` (`{ "RU": "<placeId>" }`) and a report of unmatched countries printed by the build job.
- If the capital has zero stations, fall back to the **most populated place with stations** in that country (approximated by `stationCount`) and tell the user.

### 4.3 Portuguese city names

Radio Garden titles are in English or in the local language. To accept `Moscou`, `Nova York`, `Palma de Maiorca`:

- Primary source: GeoNames `alternateNames` filtered to `pt` / `pt-BR`, joined to the place by country plus nearest coordinates (within about 25 km) or by exact English name.
- Alternative: Wikidata labels (`pt-br`, `pt`) via SPARQL for items with coordinates.
- Manual file `data/city-aliases.pt.json` always wins (for example `"Moscow": ["Moscou"]`).
- Matching always also accepts the original Radio Garden title.

### 4.4 Index shape

```json
{
  "generatedAt": "2026-11-02T00:00:00Z",
  "countries": [
    {
      "code": "RU",
      "namePt": "Rússia",
      "nameEn": "Russia",
      "aliases": ["russia", "federacao russa"],
      "capitalPlaceId": "XXXXXXXX"
    }
  ],
  "places": [
    {
      "placeId": "XXXXXXXX",
      "titleEn": "Moscow",
      "namePt": "Moscou",
      "countryCode": "RU",
      "lat": 55.75,
      "lon": 37.61,
      "stationCount": 40,
      "aliases": ["moscou", "moscow"]
    }
  ]
}
```

## 5. Commands

Prefix: `r!`. Every command also exists as a slash command from v1.

| Command | Behavior |
| --- | --- |
| `r!p cidade <nome>` | Plays the first station of that city. |
| `r!p pais <nome>` | Plays the first station of that country's capital. |
| `r!p <nome>` | Smart mode: tries country first, then city. If both match (rare), asks the user to choose. |
| `r!p <cidade>, <país>` | Disambiguates repeated names (for example `Springfield, EUA`). |
| `r!p <n>` | While tuned in, switches to station number n of the current city (`r!p 2` goes to the second station). |
| `r!n` / `r!next` | Next station in the current city. |
| `r!r` / `r!random` | Random station in the current city. |
| `r!np` | Shows the current station (name, city, country, website). |
| `r!s` / `r!stop` | Stops and leaves the voice channel. |
| `r!list [n]` | Lists stations of the current city (paged). |

## 6. Resolution flow for `r!p`

1. Check the user is in a voice channel and the bot has Connect and Speak permissions.
2. Parse mode and query. Normalize the query (lowercase, strip accents).
3. Look up in the index:
   - `pais` mode: exact match, then fuzzy match (Fuse.js, threshold about 0.25) on countries, then use `capitalPlaceId`.
   - `cidade` mode: exact match, then fuzzy match on places.
   - Multiple city matches: show up to 5 options with country names and wait for a reply (reactions or buttons, 20 s timeout).
4. Fetch `GET /page/{placeId}/channels`. Cache for 30 minutes.
5. Pick the first station in the list, always. Other stations are reached with r!n or r!p \<n>. Skip stations that failed recently (blacklist cached 1 hour).
6. Resolve the stream: `GET /listen/{channelId}/channel.mp3` with `redirect: 'manual'`, read `Location`. If there is no redirect, use the same URL directly.
7. Connect to the voice channel and play (section 7).
8. Reply with: Sintonizado na \<rádio> de \<país> (Total de \<NumeroRadios> disponíveis), where NumeroRadios is the station count of the city.

## 7. Audio pipeline

- Stack: Node.js 20+, TypeScript, `discord.js` v14, `@discordjs/voice`, `ffmpeg-static` (or system ffmpeg), `opusscript` or `@discordjs/opus`, `libsodium-wrappers`, `undici` for HTTP.
- Pass the resolved stream URL to ffmpeg as the input (`-i <url>`) and output to Opus, instead of piping it through Node. This copes better with odd formats.
- Add ffmpeg reconnect flags: `-reconnect 1 -reconnect_streamed 1 -reconnect_delay_max 5`.
- Streams are not always MP3. Expect AAC, Ogg, HLS (`.m3u8`) and Shoutcast-style URLs such as `/;*.nsv` (seen in your Ancara example). ffmpeg handles these, but test each type.
- Request `Icy-MetaData: 0` so metadata is not mixed into the audio.
- Resolve the 302 **again** on every reconnect, because redirect targets can expire.
- Create one `AudioPlayer` per guild. Handle `Idle`, `Error` and `Disconnected` states.
- Auto-retry up to 3 times with backoff, then try another station in the same city.
- Leave the voice channel after 5 minutes alone.

## 8. Caching and rate limiting

| Data | Storage | TTL |
| --- | --- | --- |
| Places index (`index.json`) | Disk | 7 days, rebuilt by job |
| Stations per city | Memory (LRU) | 30 min |
| Channel details | Memory (LRU) | 6 h |
| Failed stations | Memory | 1 h |

Limit outgoing requests to Radio Garden to about 5 per second globally. Use a single in-flight request per key to avoid duplicate calls.

## 9. Error handling

All user-facing messages are in Portuguese.

| Case | Message / action |
| --- | --- |
| User not in voice channel | "Entre em um canal de voz primeiro." |
| City or country not found | Suggest the 3 closest matches. |
| City has no stations | Offer the nearest city with stations. |
| Stream fails | Silently try the next station, then report if all fail. |
| Radio Garden unreachable or format changed | "Serviço do Radio Garden indisponível." Log the raw response for debugging. |

## 10. Configuration

```env
DISCORD_TOKEN=
PREFIX=r!
INDEX_PATH=./data/index.json
INDEX_MAX_AGE_DAYS=7
RG_BASE_URL=https://radio.garden/api/ara/content
RG_LANG=pt-BR
RG_RATE_LIMIT_PER_SEC=5
IDLE_LEAVE_MINUTES=5
```

The bot needs the **Message Content** privileged intent for prefix commands, plus Guilds and Guild Voice States.

## 11. Suggested project structure

```
src/
  index.ts
  config.ts
  commands/        play.ts stop.ts next.ts list.ts np.ts
  radiogarden/     client.ts types.ts cache.ts
  index/           build.ts load.ts search.ts normalize.ts
  audio/           player.ts resolveStream.ts
data/
  index.json                (generated)
  city-aliases.pt.json      (manual)
  capital-overrides.json    (manual)
```

## 12. Acceptance criteria

1. `npm run build-index` produces an index with every Radio Garden place and a Portuguese name for every country.
2. The report lists countries whose capital could not be matched, and overrides fix them.
3. `r!p cidade Moscou` and `r!p cidade Moscow` both play a Moscow station.
4. `r!p Rússia` plays a Moscow station and says it used the capital.
5. `r!p cidade Palma de Maiorca` resolves the 302 flow shown in the captured requests and plays audio.
6. A station using a Shoutcast-style URL (as in the Ancara example) plays correctly.
7. A dead stream triggers automatic fallback to another station.
8. Ambiguous names (for example Springfield) prompt the user to choose.

## 13. Decisions and deferred items

- **Slash commands:** supported from v1. Every `r!` command has a slash equivalent (`/radio cidade`, `/radio pais`, `/radio proxima`, `/radio parar`). Needs the Application ID and the `applications.commands` scope.
- **Station choice:** always the first station of the city or capital. The bot answers `Sintonizado na <rádio> de <país> (Total de <NumeroRadios> disponíveis)`.
- **Changing station:** while tuned in, `r!p 2` switches to the second station of the same city.
- **Favorites and history:** not now.
- **Hosting:** not decided yet. Keep in mind that ffmpeg availability and datacenter IPs can affect Radio Garden and stream hosts.
