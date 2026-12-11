import { EmptyState } from "@/components/empty-state";
import { PLATFORM_NAME, PlatformIcon } from "@/components/platform-icon";
import { effectiveCaption, type Overrides, type Platform } from "@/lib/validation/composer";
import { Eye } from "lucide-react";
import type { ComposerAccount } from "./composer";

export interface ComposerPreviewProps {
  caption: string;
  overrides: Overrides;
  /** Distinct platforms of the selected accounts. */
  platforms: Platform[];
  /** Selected accounts (name + platform). */
  accounts: ComposerAccount[];
  /** Object URL or signed URL of the attached image, if any. */
  imageUrl: string | null;
  /** UTC ISO instant of the chosen schedule, if valid. */
  scheduledAtIso: string | null;
}

/**
 * STEP 2 SLOT. The composer renders this in the right-hand column (md:col-span-5, sticky) with live form state.
 * Replace the body with per-platform previews (Facebook / Instagram / Threads). Keep the props contract above.
 * Interim behaviour: the effective caption per selected platform in a plain bordered block.
 */
export function ComposerPreview({ caption, overrides, platforms, imageUrl }: ComposerPreviewProps) {
  return (
    <div className="space-y-4">
      <div className="flex items-baseline gap-3 border-b border-border pb-2">
        <span className="type-eyebrow">Preview</span>
      </div>
      {platforms.length === 0 ? (
        <EmptyState icon={Eye} title="Nothing to preview" description="Select an account to see how the post will look." className="border-y-0 py-4" />
      ) : (
        <ul className="space-y-4">
          {platforms.map((p) => (
            <li key={p} className="space-y-3 border border-border p-4">
              <p className="flex items-center gap-2 text-[13px] font-medium"><PlatformIcon platform={p} /> {PLATFORM_NAME[p]}</p>
              {imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={imageUrl} alt="" className="max-h-48 rounded-sm border border-border" />
              )}
              <p className="text-sm whitespace-pre-wrap">{effectiveCaption(caption, overrides, p) || <span className="text-muted-foreground">(no caption)</span>}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
