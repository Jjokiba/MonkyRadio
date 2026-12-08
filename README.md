# MonkyRadio

Discord bot that plays live [Radio Garden](https://radio.garden) stations. Ask for a city or a country in Portuguese.

## Setup

Needs Node.js 22.12 or newer. ffmpeg comes with the install.

1. In the [Discord Developer Portal](https://discord.com/developers/applications), create an application. On the **Bot** page, copy the token and turn on **Message Content Intent**.
2. On **OAuth2 > URL Generator**, pick the scopes `bot` and `applications.commands`, with the permissions View Channels, Send Messages, Read Message History, Add Reactions, Manage Messages, Connect and Speak. Open the URL to invite the bot.
3. Copy `.env.example` to `.env` and paste the token in `DISCORD_TOKEN`.
4. Run `npm install`, `npm run build` and `npm start`. For development, use `npm run dev`.

With Docker, do steps 1 to 3, then run `docker compose up -d --build`.

## Commands

| Prefix | Slash | What it does |
| --- | --- | --- |
| `r!p Rússia`, `r!p Springfield, EUA` | `/radio tocar` | Country (plays its capital) or city |
| `r!p cidade Moscou` | `/radio cidade` | City only |
| `r!p pais Rússia` | `/radio pais` | Country only |
| `r!p 2` | `/radio numero` | Station 2 of the current city |
| `r!n` | `/radio proxima` | Next station of the current city |
| `r!r` | `/radio aleatoria` | Random station from any country |
| `r!list 2` | `/radio lista` | Stations of the current city, by page |
| `r!fav 2` | `/favorites 2` | Play your favorite number 2 |
| `r!fav list` | `/favorites list` | List your favorites |
| `r!fav remove 2` | `/favorites remove 2` | Remove your favorite number 2 |
| `r!np` | `/radio agora` | What is playing |
| `r!s` | `/radio parar` | Stop and leave |
| `r!help`, `r!h` | `/radio ajuda` | Help |

Only the person who started the radio controls it. When they leave the call or react with 🟩, the first person there to react or use a command takes over. Other people can still use list, now playing and help. The owner can also react to the bot's message: ⏹️ leave, ⏮️ previous, ⏯️ pause or resume, ⏭️ next, 🔀 random in the same city, 🟩 let someone else take control. Anyone can press ⏺️ to save the station as a favorite, and again to remove it. Favorites are kept in `data/favorites.json`, or in a Docker volume. Manage Messages lets the bot remove each click; without it, click the reaction again.

The bot leaves the voice channel as soon as it is alone there.

## Data

`npm run build-index` creates `data/index.json` from Radio Garden. The bot also does it when the file is missing or older than 7 days. Fix names by hand in these files, then rebuild:

- `city-aliases.pt.json`: Radio Garden's English title to Portuguese names. The first one is displayed.
- `capital-overrides.json`: country code to place ID. The build prints the countries that need one.
- `country-overrides.json`: country names, aliases and codes.

## Checks

- `npm test` tests the name search.
- `npm run check-stream -- "Moscou"` checks real streams without Discord. Run it on a new host first, to see if Radio Garden blocks its IP.

Radio Garden has no official API, so it can change or block the bot at any time. All calls to it are in `src/radiogarden/client.ts`.
