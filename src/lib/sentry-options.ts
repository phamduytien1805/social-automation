import { redact } from "./redact";

/**
 * Shared Sentry init options (server, edge and browser). Sentry is OFF unless a DSN is configured; callers check the DSN
 * before importing the SDK. Every event goes through the redactor (C8), PII is not attached, traces are sampled low.
 */
export function sentryOptions(dsn: string) {
  return {
    dsn,
    sendDefaultPii: false,
    tracesSampleRate: 0.05,
    beforeSend: <T extends object>(event: T): T | null => redact(event),
    beforeSendTransaction: <T extends object>(event: T): T | null => redact(event),
  };
}
