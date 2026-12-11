import { VideoCamera } from "@phosphor-icons/react/dist/ssr";
import { formatDuration } from "@/lib/media/items";

export interface StripItem {
  url: string;
  type: "image" | "video";
  durationMs: number | null;
}

/** Read-only ordered media strip: numbered thumbnails, video marker + length. Videos load metadata only and are not playable here. */
export function MediaStrip({ items }: { items: StripItem[] }) {
  return (
    <ol aria-label={`${items.length} media item${items.length === 1 ? "" : "s"} in publishing order`} className="flex flex-wrap gap-2">
      {items.map((m, i) => (
        <li key={i} className="relative size-24 overflow-hidden rounded-md bg-surface-2 sm:size-28">
          {m.type === "video" ? (
            <video src={`${m.url}#t=0.1`} preload="metadata" muted playsInline aria-hidden className="size-full object-cover" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={m.url} alt={`Item ${i + 1}`} className="size-full object-cover" />
          )}
          <span className="tabular absolute top-1 left-1 rounded-pill bg-surface px-2 text-xs font-semibold">{i + 1}</span>
          {m.type === "video" && (
            <span className="tabular absolute right-1 bottom-1 flex items-center gap-1 rounded-pill bg-surface px-2 text-xs">
              <VideoCamera aria-hidden className="size-3.5" /><span className="sr-only">Video </span>{formatDuration(m.durationMs) || "video"}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}
