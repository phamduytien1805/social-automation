/** Per-platform publishing stats from publish_attempts rows (pure). */
export const STAT_PLATFORMS = ["facebook", "instagram", "threads"] as const;
export interface PlatformStat { platform: string; published: number; failed: number; unknown: number; rate: number | null }
export interface AttemptRow { outcome: string | null; platform: string }

/** Success rate = published / (published + failed), null when there is nothing to divide (no finished attempts). In-progress attempts are ignored. */
export const successRate = (published: number, failed: number): number | null => (published + failed === 0 ? null : published / (published + failed));

export function platformStats(rows: AttemptRow[]): { perPlatform: PlatformStat[]; overall: PlatformStat } {
  const acc = new Map<string, { published: number; failed: number; unknown: number }>(STAT_PLATFORMS.map((p) => [p, { published: 0, failed: 0, unknown: 0 }]));
  for (const r of rows) {
    const a = acc.get(r.platform);
    if (!a) continue;
    if (r.outcome === "success") a.published++;
    else if (r.outcome === "failed") a.failed++;
    else if (r.outcome === "unknown") a.unknown++;
  }
  const perPlatform = [...acc].map(([platform, v]) => ({ platform, ...v, rate: successRate(v.published, v.failed) }));
  const sum = perPlatform.reduce((t, p) => ({ published: t.published + p.published, failed: t.failed + p.failed, unknown: t.unknown + p.unknown }), { published: 0, failed: 0, unknown: 0 });
  return { perPlatform, overall: { platform: "all", ...sum, rate: successRate(sum.published, sum.failed) } };
}

export const formatRate = (r: number | null) => (r === null ? "No data" : `${Math.round(r * 100)}%`);
