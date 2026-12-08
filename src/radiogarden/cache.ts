/**
 * LRU cache with a TTL. It stores promises, so concurrent calls for the same
 * key share one request. Rejected loads are not kept.
 */
export class TtlCache<T> {
  private readonly entries = new Map<string, { expires: number; value: Promise<T> }>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 500,
  ) {}

  get(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(key);
    this.entries.delete(key);
    if (hit && hit.expires > Date.now()) {
      this.entries.set(key, hit); // Re-insert as most recently used.
      return hit.value;
    }
    const entry = { expires: Date.now() + this.ttlMs, value: load() };
    this.entries.set(key, entry);
    entry.value.catch(() => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
    });
    if (this.entries.size > this.maxEntries) this.entries.delete(this.entries.keys().next().value!);
    return entry.value;
  }
}

/** Stations that failed in the last hour. */
export class FailedStations {
  private readonly until = new Map<string, number>();

  constructor(private readonly ttlMs = 3_600_000) {}

  add(id: string): void {
    const now = Date.now();
    for (const [key, expires] of this.until) if (expires <= now) this.until.delete(key);
    this.until.set(id, now + this.ttlMs);
  }

  has(id: string): boolean {
    return (this.until.get(id) ?? 0) > Date.now();
  }

  delete(id: string): void {
    this.until.delete(id);
  }
}
