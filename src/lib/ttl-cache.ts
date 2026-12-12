/** Tiny in-memory helpers for per-instance rate limiting and short caches (serverless instances do not share them: best effort). */

export function createRateLimiter(limit: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  return {
    /** Records a hit and returns true when it is allowed. */
    allow(key: string): boolean {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((x) => t - x < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return false;
      }
      recent.push(t);
      hits.set(key, recent);
      if (hits.size > 5000) for (const [k, v] of hits) if (v.every((x) => t - x >= windowMs)) hits.delete(k);
      return true;
    },
  };
}

export function createTtlCache<V>(ttlMs: number, maxEntries: number, now: () => number = Date.now) {
  const map = new Map<string, { at: number; value: V }>();
  return {
    get(key: string): V | undefined {
      const e = map.get(key);
      if (!e) return undefined;
      if (now() - e.at >= ttlMs) {
        map.delete(key);
        return undefined;
      }
      return e.value;
    },
    set(key: string, value: V): void {
      if (map.size >= maxEntries) map.delete(map.keys().next().value as string);
      map.set(key, { at: now(), value });
    },
  };
}
