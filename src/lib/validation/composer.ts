import { validateCaption } from "./caption";

export type Platform = "facebook" | "instagram" | "threads";
export const PLATFORMS: Platform[] = ["facebook", "instagram", "threads"];
export type Overrides = Partial<Record<Platform, string>>;

/** The text a platform will actually publish: its (non-blank) override, else the base caption. Mirrors claim_dispatch. */
export function effectiveCaption(caption: string, overrides: Overrides, platform: Platform): string {
  const o = overrides[platform];
  return o !== undefined && o.trim() ? o : caption;
}

/** Blank overrides dropped, kept only for the platforms that are selected. */
export function cleanOverrides(overrides: Overrides, platforms: Platform[]): Overrides {
  const out: Overrides = {};
  for (const p of new Set(platforms)) if (overrides[p]?.trim()) out[p] = overrides[p];
  return out;
}

export interface ComposerInput {
  caption: string;
  overrides: Overrides;
  hasImage: boolean;
  platforms: Platform[];
}

/** Per-platform errors for publishing, each prefixed with the platform when it comes from an override. Deduplicated. */
export function validateComposer({ caption, overrides, hasImage, platforms }: ComposerInput): string[] {
  const errors = new Set<string>();
  for (const p of new Set(platforms)) {
    const text = effectiveCaption(caption, overrides, p);
    const hasOverride = text !== caption;
    for (const e of validateCaption({ caption: text, hasImage, platforms: [p] })) {
      errors.add(hasOverride && !e.startsWith("Instagram needs") ? `${p[0].toUpperCase()}${p.slice(1)} override: ${e}` : e);
    }
  }
  return [...errors];
}

/** A draft may be saved incomplete: it needs something to hold on to and at least one account. */
export function validateDraft({ caption, hasImage, accountCount }: { caption: string; hasImage: boolean; accountCount: number }): string[] {
  const errors: string[] = [];
  if (!caption.trim() && !hasImage) errors.push("Write a caption or add an image or video.");
  if (caption.length > 5000) errors.push("Caption is longer than 5000 characters.");
  if (accountCount === 0) errors.push("Select at least one account.");
  return errors;
}
