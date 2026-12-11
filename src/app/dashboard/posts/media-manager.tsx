"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CircleAlert, ImagePlus, LoaderCircle, RotateCw, Video, X } from "lucide-react";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { prepareImage } from "@/lib/media/client-image";
import { readVideoMeta } from "@/lib/media/client-video";
import { detectKind, formatDuration, moveItem, moveItemTo, remainingSlots, videoExtFor } from "@/lib/media/items";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { checkInstagramAspect, MAX_VIDEO_BYTES, type MediaKind } from "@/lib/validation/media";
import { MEDIA_LIMITS, type MediaSetItem } from "@/lib/validation/media-set";

export interface MediaEntry {
  key: string;
  kind: MediaKind;
  /** uploading: working; ready: has a media id; error: retry/remove; fix: image ratio not allowed on Instagram (pad or remove). */
  status: "uploading" | "ready" | "error" | "fix";
  mediaId?: string;
  /** Object URL (new uploads) or signed URL (already attached). Empty while an image is still being converted. */
  previewUrl: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  /** Already attached to this post: removing only detaches on save (the server deletes the object then). */
  attached: boolean;
  error?: string;
  file?: File;
}

export interface InitialMedia {
  id: string;
  url: string;
  type: MediaKind;
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

let seq = 0;
const newKey = () => `m${++seq}`;

/** A ready image whose ratio Instagram rejects: offer "Pad to fit" (re-processes the original with white padding). */
export const needsIgPad = (e: MediaEntry) =>
  e.kind === "image" && e.status === "ready" && e.width != null && e.height != null && checkInstagramAspect(e.width, e.height) !== null;

export const readyEntries = (e: MediaEntry[]) => e.filter((x) => x.status === "ready" && x.mediaId);
export const toSetItems = (e: MediaEntry[]): MediaSetItem[] => readyEntries(e).map((x) => ({ type: x.kind, width: x.width, height: x.height, durationMs: x.durationMs }));

async function uploadFile(kind: MediaKind, ext: string, body: Blob, dims: { width: number; height: number; durationMs?: number }): Promise<string> {
  const res = await fetch("/api/media/upload-url", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, ext }) });
  const info = (await res.json().catch(() => ({}))) as { path?: string; token?: string; contentType?: string; maxBytes?: number; error?: string };
  if (!res.ok || !info.path || !info.token || !info.contentType) throw new Error(info.error ?? "Could not prepare the upload");
  if (info.maxBytes && body.size > info.maxBytes) throw new Error(`File is larger than ${Math.round(info.maxBytes / 1048576)} MB`);
  const { error } = await createClient().storage.from("post-media").uploadToSignedUrl(info.path, info.token, body, { contentType: info.contentType });
  if (error) throw new Error("Upload failed. Please try again.");
  const fin = await fetch("/api/media/finalize", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: info.path, ...dims }) });
  const out = (await fin.json().catch(() => ({}))) as { id?: string; error?: string };
  if (!fin.ok || !out.id) throw new Error(out.error ?? "Could not save the file");
  return out.id;
}

/** State + upload logic for the media list. `igSelected` decides whether an out-of-range image ratio asks for padding. */
export function useMediaEntries(initial: InitialMedia[] | undefined, igSelected: boolean) {
  const [entries, setEntries] = useState<MediaEntry[]>(() =>
    (initial ?? []).map((m) => ({ key: newKey(), kind: m.type, status: "ready", mediaId: m.id, previewUrl: m.url, width: m.width, height: m.height, durationMs: m.durationMs, attached: true })),
  );
  const [notice, setNotice] = useState<string | null>(null);
  const igRef = useRef(igSelected);
  const entriesRef = useRef(entries);
  const removed = useRef(new Set<string>());
  useEffect(() => {
    igRef.current = igSelected;
    entriesRef.current = entries;
  });

  const patch = useCallback((key: string, p: Partial<MediaEntry>) => setEntries((l) => l.map((e) => (e.key === key ? { ...e, ...p } : e))), []);

  const process = useCallback(
    async (key: string, file: File, kind: MediaKind, pad: boolean) => {
      const before = entriesRef.current.find((x) => x.key === key);
      const replaces = before?.mediaId ? { id: before.mediaId, attached: before.attached } : null;
      patch(key, { status: "uploading", error: undefined });
      let url = "";
      try {
        let id: string;
        if (kind === "image") {
          const prepared = await prepareImage(file, { pad });
          url = URL.createObjectURL(prepared.blob);
          if (prepared.ratioError && !pad && igRef.current) {
            patch(key, { status: "fix", error: prepared.ratioError, previewUrl: url, width: prepared.width, height: prepared.height });
            return;
          }
          patch(key, { previewUrl: url, width: prepared.width, height: prepared.height });
          id = await uploadFile("image", "jpg", prepared.blob, { width: prepared.width, height: prepared.height });
        } else {
          const ext = videoExtFor(file);
          if (!ext) throw new Error("Only MP4 and MOV videos are accepted");
          if (file.size > MAX_VIDEO_BYTES) throw new Error("Video is larger than 50 MB");
          url = URL.createObjectURL(file);
          const meta = await readVideoMeta(url);
          if (!meta) throw new Error("Could not read this video. Try an MP4 (H.264) file.");
          patch(key, { previewUrl: url, width: meta.width, height: meta.height, durationMs: meta.durationMs });
          id = await uploadFile("video", ext, file, meta);
        }
        if (removed.current.has(key)) {
          await fetch(`/api/media/${id}`, { method: "DELETE" }).catch(() => undefined);
          return;
        }
        // Keep the original file so the image can still be padded later (e.g. Instagram selected after upload).
        patch(key, { status: "ready", mediaId: id, attached: false });
        // Re-processed (padded) image replaced an earlier upload: delete the old unattached object; an attached one
        // is simply no longer listed and the server removes it on save.
        if (replaces && replaces.id !== id && !replaces.attached) void fetch(`/api/media/${replaces.id}`, { method: "DELETE" }).catch(() => undefined);
      } catch (e) {
        if (!removed.current.has(key)) patch(key, { status: "error", error: e instanceof Error ? e.message : "Could not process the file", previewUrl: url });
      }
    },
    [patch],
  );

  const addFiles = useCallback(
    (files: File[]) => {
      setNotice(null);
      const accepted: { file: File; kind: MediaKind }[] = [];
      const problems: string[] = [];
      for (const f of files) {
        const k = detectKind(f);
        if (k === "image" || k === "video") accepted.push({ file: f, kind: k });
        else problems.push(k === "unsupported-video" ? `${f.name}: only MP4 and MOV videos are accepted.` : `${f.name}: not an image or video.`);
      }
      const { accepted: n, dropped } = remainingSlots(entriesRef.current.length, accepted.length);
      if (dropped > 0) problems.push(`A post can have at most ${MEDIA_LIMITS.maxItems} items; ${dropped} file${dropped === 1 ? " was" : "s were"} not added.`);
      if (problems.length) setNotice(problems.join(" "));
      const take = accepted.slice(0, n).map((a) => ({ ...a, key: newKey() }));
      if (!take.length) return;
      setEntries((l) => [...l, ...take.map((t): MediaEntry => ({ key: t.key, kind: t.kind, status: "uploading", previewUrl: "", width: null, height: null, durationMs: null, attached: false, file: t.file }))]);
      for (const t of take) void process(t.key, t.file, t.kind, false);
    },
    [process],
  );

  const retry = (key: string, pad = false) => {
    const e = entriesRef.current.find((x) => x.key === key);
    if (e?.file) void process(key, e.file, e.kind, pad);
  };

  /** Pad a ready image to an Instagram ratio. Uses the original file, or re-downloads an already attached image. */
  const padToFit = useCallback(
    async (key: string) => {
      const e = entriesRef.current.find((x) => x.key === key);
      if (!e || e.kind !== "image") return;
      let file = e.file;
      if (!file) {
        try {
          const res = await fetch(e.previewUrl);
          if (!res.ok) throw new Error();
          file = new File([await res.blob()], "image.jpg", { type: "image/jpeg" });
        } catch {
          patch(key, { status: "error", error: "Could not load this image to pad it. Remove it and add it again." });
          return;
        }
        patch(key, { file });
      }
      await process(key, file, "image", true);
    },
    [patch, process],
  );
  const padAll = () => {
    for (const e of entriesRef.current) if (needsIgPad(e)) void padToFit(e.key);
  };

  const remove = (key: string) => {
    const e = entriesRef.current.find((x) => x.key === key);
    if (!e) return;
    removed.current.add(key);
    setEntries((l) => l.filter((x) => x.key !== key));
    if (e.previewUrl && !e.attached) URL.revokeObjectURL(e.previewUrl);
    if (e.mediaId && !e.attached) void fetch(`/api/media/${e.mediaId}`, { method: "DELETE" }).catch(() => undefined);
  };

  const move = (key: string, delta: number) => setEntries((l) => moveItem(l, l.findIndex((x) => x.key === key), delta));
  const moveTo = (from: string, to: string) =>
    setEntries((l) => {
      const a = l.findIndex((x) => x.key === from);
      const b = l.findIndex((x) => x.key === to);
      return a < 0 || b < 0 ? l : moveItemTo(l, a, b);
    });

  const busy = entries.some((e) => e.status === "uploading");
  return { entries, notice, addFiles, retry, padToFit, padAll, remove, move, moveTo, busy, igSelected };
}

function Thumb({ e }: { e: MediaEntry }) {
  if (!e.previewUrl) return <div className="flex size-full items-center justify-center bg-surface-2 text-muted-foreground"><LoaderCircle aria-hidden className="size-5 animate-spin" /></div>;
  if (e.kind === "video") {
    return <video src={`${e.previewUrl}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} aria-hidden className="size-full bg-surface-2 object-cover" />;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={e.previewUrl} alt="" className="size-full bg-surface-2 object-cover" />;
}

interface Props {
  manager: ReturnType<typeof useMediaEntries>;
  /** Grouped issues from validateMediaSet, already formatted. */
  issues: { label: string; messages: string[] }[];
  issuesId: string;
}

export function MediaManager({ manager, issues, issuesId }: Props) {
  const { entries, notice, addFiles, retry, padToFit, padAll, remove, move, moveTo, igSelected } = manager;
  const padCount = igSelected ? entries.filter(needsIgPad).length : 0;
  const inputId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [live, setLive] = useState("");
  const full = entries.length >= MEDIA_LIMITS.maxItems;
  const count = useMemo(() => entries.length, [entries]);

  const moveBtn = (key: string, i: number, delta: number) => {
    move(key, delta);
    setLive(`Item ${i + 1} moved to position ${i + 1 + delta} of ${count}.`);
  };

  return (
    <div className="space-y-3">
      <p className="type-label">Images and videos <span className="font-normal text-muted-foreground">(up to {MEDIA_LIMITS.maxItems}; optional for Facebook and Threads, Instagram needs at least one)</span></p>

      <div
        onDragOver={(e) => { if (dragKey === null && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          if (dragKey !== null) return;
          e.preventDefault();
          setOver(false);
          addFiles([...e.dataTransfer.files]);
        }}
        className={cn("space-y-3 border border-dashed p-3 transition-colors duration-150", over ? "border-foreground bg-surface-2" : "border-input")}
      >
        <input
          ref={fileRef}
          id={inputId}
          type="file"
          multiple
          accept="image/*,video/mp4,video/quicktime,.mp4,.mov"
          className="hidden"
          onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = ""; }}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" disabled={full} onClick={() => fileRef.current?.click()}>
            <ImagePlus /> {entries.length ? "Add more" : "Choose images or videos"}
          </Button>
          <span className="type-meta">{count}/{MEDIA_LIMITS.maxItems} · or drop files here</span>
        </div>
        <p className="type-meta">Images are converted to JPEG in your browser (longest side 1440 px, max 8 MB). Videos: MP4 or MOV, max 50 MB, uploaded as they are. Instagram images: ratio 4:5 to 1.91:1.</p>

        {entries.length > 0 && (
          <ol aria-label="Media in publishing order" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {entries.map((e, i) => (
              <li
                key={e.key}
                draggable={e.status === "ready"}
                onDragStart={() => setDragKey(e.key)}
                onDragEnd={() => setDragKey(null)}
                onDragOver={(ev) => { if (dragKey && dragKey !== e.key) ev.preventDefault(); }}
                onDrop={(ev) => { if (dragKey && dragKey !== e.key) { ev.preventDefault(); ev.stopPropagation(); moveTo(dragKey, e.key); } setDragKey(null); }}
                className={cn("flex min-w-0 flex-col border bg-background", e.status === "error" || e.status === "fix" ? "border-danger" : "border-border", dragKey === e.key && "opacity-50")}
              >
                <div className="relative aspect-square overflow-hidden border-b border-border">
                  <Thumb e={e} />
                  <span className="tabular absolute top-1 left-1 bg-background px-1.5 text-xs font-semibold border border-border">{i + 1}</span>
                  {e.kind === "video" && (
                    <span className="tabular absolute right-1 bottom-1 flex items-center gap-1 border border-border bg-background px-1.5 text-xs">
                      <Video aria-hidden className="size-3" /><span className="sr-only">Video </span>{formatDuration(e.durationMs) || "video"}
                    </span>
                  )}
                </div>
                <div className="min-h-9 space-y-1 px-2 py-1.5 text-xs">
                  {e.status === "uploading" && <p role="status" className="flex items-center gap-1.5 text-muted-foreground"><LoaderCircle aria-hidden className="size-3.5 animate-spin" /> {e.kind === "video" ? "Uploading video…" : "Processing…"}</p>}
                  {e.status === "ready" && <p className="text-muted-foreground">{e.kind === "video" ? "Video" : "Image"} · ready</p>}
                  {(e.status === "error" || e.status === "fix") && <p role="alert" className="flex items-start gap-1.5 text-danger"><CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" /><span className="break-words">{e.error}</span></p>}
                </div>
                <div className="mt-auto flex flex-wrap items-center gap-1 border-t border-border p-1">
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Move item ${i + 1} earlier`} disabled={i === 0} onClick={() => moveBtn(e.key, i, -1)}><ArrowLeft /></Button>
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Move item ${i + 1} later`} disabled={i === count - 1} onClick={() => moveBtn(e.key, i, 1)}><ArrowRight /></Button>
                  {e.status === "error" && e.file && <Button type="button" variant="outline" size="sm" onClick={() => retry(e.key)}><RotateCw /> Retry</Button>}
                  {e.status === "fix" && <Button type="button" variant="outline" size="sm" onClick={() => retry(e.key, true)}>Pad to fit</Button>}
                  {igSelected && needsIgPad(e) && <Button type="button" variant="outline" size="sm" onClick={() => void padToFit(e.key)}>Pad to fit</Button>}
                  <Button type="button" variant="ghost" size="icon-sm" className="ml-auto" aria-label={`Remove item ${i + 1}`} onClick={() => remove(e.key)}><X /></Button>
                </div>
              </li>
            ))}
          </ol>
        )}
        <p className="sr-only" role="status" aria-live="polite">{live}</p>
      </div>

      {notice && <Notice tone="error">{notice}</Notice>}
      <div id={issuesId}>
        {issues.length > 0 && (
          <Notice tone="error">
            <p className="font-medium">Fix these before publishing or scheduling (saving a draft is still possible):</p>
            <ul className="mt-1 space-y-1">
              {issues.map((g) => (
                <li key={g.label}>
                  <span className="font-medium">{g.label}</span>
                  <ul className="list-disc pl-5">{g.messages.map((m) => <li key={m}>{m}</li>)}</ul>
                </li>
              ))}
            </ul>
            {padCount > 0 && (
              <Button type="button" variant="outline" size="sm" className="mt-2" onClick={padAll}>
                Pad {padCount === 1 ? "image" : `all ${padCount} images`} to fit Instagram
              </Button>
            )}
          </Notice>
        )}
      </div>
      {entries.filter((e) => e.status === "ready" && e.mediaId).map((e) => <input key={e.key} type="hidden" name="media_id" value={e.mediaId} />)}
    </div>
  );
}
