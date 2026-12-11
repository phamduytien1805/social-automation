/** Merge helper for the activity feed. Events are derived only from data the database actually holds. */
export interface ActivityEvent { key: string; at: string; kind: string; text: string; href?: string; status?: string }

export function mergeEvents(lists: ActivityEvent[][], limit = 50): ActivityEvent[] {
  return lists.flat().sort((a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key)).slice(0, limit);
}
