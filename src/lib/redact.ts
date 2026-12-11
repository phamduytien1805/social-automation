/**
 * Secret redaction (C8). Pure, no imports: usable in server code, the browser, scripts and Sentry hooks.
 * `redact(value)` accepts strings, Errors, arrays and plain objects and returns a copy without tokens/secrets.
 * It is deliberately aggressive: over-redacting a log line is fine, leaking a token is not.
 */
export const REDACTED = "[REDACTED]";

// Object keys whose values are always replaced (case-insensitive substring match).
const SENSITIVE_KEY = /token|secret|password|passwd|authorization|api[-_]?key|apikey|signed_request|appsecret_proof|cookie|credential|private[-_]?key|service[-_]?role/i;
// Query-string / key=value / "key": "value" pairs with a sensitive key name.
const KEY_VALUE = /(["']?[\w.-]*(?:token|secret|password|passwd|authorization|api[-_]?key|apikey|signed_request|appsecret_proof|cookie|credential)[\w.-]*["']?\s*[:=]\s*)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s,&;}"')]+)/gi;
const PATTERNS: [RegExp, string][] = [
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, `$1 ${REDACTED}`],
  // JWTs: Supabase anon/service keys, n8n API keys, Supabase access tokens.
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, REDACTED],
  // Meta (Facebook/Instagram) access tokens.
  [/\bEA[A-Za-z]{1,3}[A-Za-z0-9]{20,}/g, REDACTED],
  // Threads tokens (TH...).
  [/\bTH[A-Za-z0-9_-]{40,}/g, REDACTED],
  // New-style Supabase keys.
  [/\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{8,}/g, REDACTED],
];

export function redactString(input: string): string {
  let out = input;
  for (const [re, sub] of PATTERNS) out = out.replace(re, sub);
  out = out.replace(KEY_VALUE, (m, key: string, value: string) => (value.includes(REDACTED) ? m : `${key}${REDACTED}`));
  return out;
}

export function redact<T>(value: T, depth = 0): T {
  if (typeof value === "string") return redactString(value) as T;
  if (value === null || typeof value !== "object") return value;
  if (depth > 25) return REDACTED as T;
  if (value instanceof Error) {
    return `${value.name}: ${redactString(value.message)}` as T;
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1)) as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SENSITIVE_KEY.test(k) && v !== null && v !== undefined && v !== "" ? REDACTED : redact(v, depth + 1);
  }
  return out as T;
}

/** Redacted, human-readable message of anything thrown. */
export function safeErrorMessage(e: unknown, fallback = "unknown error"): string {
  if (e instanceof Error) return redactString(e.message) || fallback;
  if (typeof e === "string") return redactString(e) || fallback;
  return fallback;
}
