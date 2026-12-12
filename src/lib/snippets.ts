import { z } from "zod";
import { foldForMatch } from "@/lib/tags";

export const SNIPPET_KINDS = ["snippet", "hashtags"] as const;
export type SnippetKind = (typeof SNIPPET_KINDS)[number];
export const SNIPPET_LIMITS = { nameMax: 60, bodyMax: 2200, perUser: 100 } as const;

export interface Snippet {
  id: string;
  kind: SnippetKind;
  name: string;
  body: string;
  useCount: number;
  lastUsedAt: string | null;
  createdAt: string;
}

export const snippetInputSchema = z.object({
  kind: z.enum(SNIPPET_KINDS),
  name: z.string().trim().min(1).max(SNIPPET_LIMITS.nameMax),
  body: z.string().min(1).max(SNIPPET_LIMITS.bodyMax).refine((b) => b.trim().length > 0),
});
export type SnippetInput = z.input<typeof snippetInputSchema>;

/** Machine-readable failure; the UI translates it (messages `snippets.errors.<code>`). */
export type SnippetErrorCode = "notSignedIn" | "invalid" | "duplicate" | "limit" | "notFound" | "failed";
export type SnippetResult<T = undefined> = ({ ok: true } & (T extends undefined ? object : { data: T })) | { ok: false; error: SnippetErrorCode };

/** Most recently used first, then most used, then newest; unused ones by name. */
export function sortSnippets(list: readonly Snippet[]): Snippet[] {
  return [...list].sort((a, b) => {
    const au = a.lastUsedAt ? Date.parse(a.lastUsedAt) : 0;
    const bu = b.lastUsedAt ? Date.parse(b.lastUsedAt) : 0;
    return bu - au || b.useCount - a.useCount || a.name.localeCompare(b.name);
  });
}

/** Diacritic-insensitive search over name and body. */
export function searchSnippets(list: readonly Snippet[], query: string): Snippet[] {
  const q = foldForMatch(query.trim());
  if (!q) return [...list];
  return list.filter((s) => foldForMatch(s.name).includes(q) || foldForMatch(s.body).includes(q));
}
