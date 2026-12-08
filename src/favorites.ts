import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from './config.js';

export interface Favorite {
  stationId: string;
  placeId: string;
  title: string;
  city: string;
  country: string;
}

/** Favorite stations by Discord user ID, kept in a JSON file. */
class Favorites {
  private readonly byUser: Map<string, Favorite[]>;

  constructor(private readonly path: string) {
    let text = '{}';
    try {
      text = readFileSync(path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    // A damaged file stops the bot here, instead of being overwritten later.
    this.byUser = new Map(Object.entries(JSON.parse(text) as Record<string, Favorite[]>));
  }

  list(userId: string): readonly Favorite[] {
    return this.byUser.get(userId) ?? [];
  }

  /** Saves the station, or removes it when already saved. Returns its number, or null when removed. */
  toggle(userId: string, favorite: Favorite): number | null {
    const old = this.list(userId);
    const others = old.filter((f) => f.stationId !== favorite.stationId);
    const removed = others.length < old.length;
    const updated = removed ? others : [...old, favorite];
    this.save(userId, updated);
    return removed ? null : updated.length;
  }

  /** Removes by number, starting at 1. Returns what was removed. */
  remove(userId: string, number: number): Favorite | undefined {
    const old = this.list(userId);
    const removed = old[number - 1];
    if (removed) this.save(userId, old.filter((f) => f !== removed));
    return removed;
  }

  /** Writes the file first, so memory never holds what the disk does not. */
  private save(userId: string, updated: Favorite[]): void {
    const data = { ...Object.fromEntries(this.byUser), [userId]: updated };
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(`${this.path}.tmp`, JSON.stringify(data, null, 2));
    renameSync(`${this.path}.tmp`, this.path);
    this.byUser.set(userId, updated);
  }
}

export const favorites = new Favorites(config.favoritesPath);
