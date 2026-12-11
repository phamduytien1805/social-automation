/** Timestamps are rendered on the server, so show them in UTC explicitly instead of guessing the viewer's zone. */
const fmt = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
export const formatTime = (iso: string | null | undefined) => (iso ? `${fmt.format(new Date(iso))} UTC` : "");

export function snippet(text: string, max = 120): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t || "(no caption)";
}

export const PLATFORM_LABEL: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", threads: "Threads" };
