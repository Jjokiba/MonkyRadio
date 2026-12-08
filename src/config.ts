try {
  process.loadEnvFile();
} catch {
  // No .env file: variables come from the environment (Docker, hosting panel).
}

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number, got "${raw}"`);
  return value;
}

export const config = {
  token: process.env.DISCORD_TOKEN ?? '',
  prefix: process.env.PREFIX || 'r!',
  indexPath: process.env.INDEX_PATH || './data/index.json',
  favoritesPath: process.env.FAVORITES_PATH || './data/favorites.json',
  indexMaxAgeMs: num('INDEX_MAX_AGE_DAYS', 7) * 86_400_000,
  rgBaseUrl: process.env.RG_BASE_URL || 'https://radio.garden/api/ara/content',
  rgLang: process.env.RG_LANG || 'pt-BR',
  rgRateLimit: num('RG_RATE_LIMIT_PER_SEC', 5),
  ffmpegPath: process.env.FFMPEG_PATH || '',
  // Radio Garden answers 403 to generic agents such as curl's default one.
  userAgent: 'RadioGardenDiscordBot/0.1',
};
