"use client";

import { useSyncExternalStore } from "react";
import { useLocale } from "next-intl";
import { formatLocal, formatUtc } from "@/lib/posts/format";

const subscribe = () => () => {};

/**
 * Renders a UTC ISO timestamp in the browser's local time zone. The server (and the hydration pass) render the UTC
 * form via getServerSnapshot, then React switches to the local form: no hydration mismatch.
 */
export function LocalTime({ iso, prefix }: { iso: string | null | undefined; prefix?: string }) {
  const locale = useLocale();
  const text = useSyncExternalStore(
    subscribe,
    () => formatLocal(iso, undefined, locale),
    () => formatUtc(iso, locale),
  );
  if (!iso) return null;
  return (
    <time dateTime={iso} suppressHydrationWarning>
      {prefix}
      {text}
    </time>
  );
}
