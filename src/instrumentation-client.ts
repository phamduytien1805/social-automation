import { sentryOptions } from "@/lib/sentry-options";

// Browser Sentry: only when NEXT_PUBLIC_SENTRY_DSN was set at build time. Otherwise a no-op (the SDK is not loaded).
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) {
  void import("@sentry/nextjs").then((Sentry) => Sentry.init(sentryOptions(dsn)));
}
