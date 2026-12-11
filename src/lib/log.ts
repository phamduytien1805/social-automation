import { redact } from "./redact";

/** console.* wrapper for server code: every argument goes through the redactor first. */
export const log = {
  error: (...args: unknown[]) => console.error(...args.map((a) => redact(a))),
  warn: (...args: unknown[]) => console.warn(...args.map((a) => redact(a))),
  info: (...args: unknown[]) => console.info(...args.map((a) => redact(a))),
};
