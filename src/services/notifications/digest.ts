/** Pure digest builder (no env, no I/O): turns outbox events into a plain-text + HTML e-mail. Never includes tokens. */
import { redactString } from "@/lib/redact";

export interface OutboxEvent {
  id: string;
  kind: "target_failed" | "target_unknown" | "account_needs_reconnect" | string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface Digest {
  subject: string;
  text: string;
  html: string;
}

const str = (v: unknown, max = 300) => (typeof v === "string" ? redactString(v).slice(0, max) : "");
const PLATFORM: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", threads: "Threads" };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

interface Line {
  text: string;
  href: string;
}

function describe(e: OutboxEvent, base: string): Line {
  const p = e.payload ?? {};
  const where = [PLATFORM[str(p.platform)] ?? str(p.platform), str(p.account, 80)].filter(Boolean).join(" - ");
  if (e.kind === "account_needs_reconnect") {
    const msg = str(p.message);
    return { text: `${where || "An account"} needs to be reconnected.${msg ? ` ${msg}` : ""}`, href: `${base}/dashboard/social-accounts` };
  }
  const state = e.kind === "target_unknown" ? "outcome unknown (check the platform before retrying)" : "failed";
  const caption = str(p.caption, 80);
  const err = str(p.error);
  const postId = typeof p.post_id === "string" && /^[0-9a-f-]{36}$/i.test(p.post_id) ? p.post_id : null;
  return {
    text: `${where || "A post"}: ${state}${caption ? ` - "${caption}"` : ""}${err ? `. ${err}` : ""}`,
    href: postId ? `${base}/dashboard/posts/${postId}` : `${base}/dashboard/posts`,
  };
}

export function buildDigest(events: OutboxEvent[], appBaseUrl: string): Digest {
  const base = appBaseUrl.replace(/\/+$/, "");
  const lines = events.map((e) => describe(e, base));
  const n = lines.length;
  const subject = n === 1 ? "Social publisher: 1 item needs attention" : `Social publisher: ${n} items need attention`;
  const text = [`${n === 1 ? "1 item needs" : `${n} items need`} your attention:`, "", ...lines.map((l) => `- ${l.text}\n  ${l.href}`), "", `Open the app: ${base}/dashboard`, "", "You can turn these emails off in Settings."].join("\n");
  const html = `<div style="font-family:Helvetica,Arial,sans-serif;font-size:14px;color:#111">
<p><strong>${n === 1 ? "1 item needs" : `${n} items need`} your attention</strong></p>
<ul>${lines.map((l) => `<li><a href="${esc(l.href)}" style="color:#111">${esc(l.text)}</a></li>`).join("")}</ul>
<p><a href="${esc(base)}/dashboard" style="color:#111">Open the app</a></p>
<p style="color:#666;font-size:12px">You can turn these emails off in Settings.</p></div>`;
  return { subject, text, html };
}
