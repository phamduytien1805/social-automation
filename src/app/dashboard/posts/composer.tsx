"use client";

import { AtSign, Camera, ImagePlus, ThumbsUp, X } from "lucide-react";
import { useActionState, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { prepareImage, type PreparedImage } from "@/lib/media/client-image";
import { createClient } from "@/lib/supabase/client";
import { countHashtags, GENERIC_CAPTION_MAX, INSTAGRAM_CAPTION_MAX, INSTAGRAM_HASHTAG_MAX, THREADS_TEXT_MAX, threadsLength } from "@/lib/validation/caption";
import { effectiveCaption, PLATFORMS, validateComposer, validateDraft, type Overrides, type Platform } from "@/lib/validation/composer";
import { formatLocal } from "@/lib/posts/format";
import { checkInstagramAspect } from "@/lib/validation/media";
import { localInputToIso, toLocalInput, validateScheduleTime } from "@/lib/validation/schedule";
import { composerAction, type ComposerState } from "./actions";

export interface ComposerAccount {
  id: string;
  name: string;
  platform: Platform;
}

export interface ComposerInitial {
  postId: string;
  version: number;
  caption: string;
  overrides: Overrides;
  accountIds: string[];
  media: { id: string; url: string; width: number | null; height: number | null } | null;
  /** UTC ISO instant when editing a scheduled post, else null. */
  scheduledAt?: string | null;
}

interface Uploaded {
  mediaId: string;
  previewUrl: string;
  ratioError: string | null;
  /** Already attached to this draft: removing it only detaches on save (the server deletes the object then). */
  attached: boolean;
}
interface Pending {
  file: File;
  prepared: PreparedImage;
}

const subscribe = () => () => {};

const LABEL: Record<Platform, string> = { facebook: "Facebook Page", instagram: "Instagram", threads: "Threads" };
const PlatformIcon = ({ p }: { p: string }) => (p === "instagram" ? <Camera className="size-4" /> : p === "threads" ? <AtSign className="size-4" /> : <ThumbsUp className="size-4" />);

function Counter({ platform, text }: { platform: Platform; text: string }) {
  if (platform === "instagram") {
    const over = text.length > INSTAGRAM_CAPTION_MAX || countHashtags(text) > INSTAGRAM_HASHTAG_MAX;
    return <p className={`text-xs ${over ? "text-destructive" : "text-muted-foreground"}`}>Instagram: {text.length}/{INSTAGRAM_CAPTION_MAX} characters, {countHashtags(text)}/{INSTAGRAM_HASHTAG_MAX} hashtags</p>;
  }
  if (platform === "threads") {
    return <p className={`text-xs ${threadsLength(text) > THREADS_TEXT_MAX ? "text-destructive" : "text-muted-foreground"}`}>Threads: {threadsLength(text)}/{THREADS_TEXT_MAX} characters</p>;
  }
  return <p className={`text-xs ${text.length > GENERIC_CAPTION_MAX ? "text-destructive" : "text-muted-foreground"}`}>Facebook: {text.length}/{GENERIC_CAPTION_MAX} characters</p>;
}

export function Composer({ accounts, initial, initialError }: { accounts: ComposerAccount[]; initial?: ComposerInitial; initialError?: string }) {
  const [caption, setCaption] = useState(initial?.caption ?? "");
  const [overrides, setOverrides] = useState<Overrides>(initial?.overrides ?? {});
  const [openOverrides, setOpenOverrides] = useState<Platform[]>(PLATFORMS.filter((p) => initial?.overrides[p]));
  const [selected, setSelected] = useState<string[]>(initial?.accountIds ?? (accounts.length === 1 ? [accounts[0].id] : []));
  const [media, setMedia] = useState<Uploaded | null>(
    initial?.media
      ? { mediaId: initial.media.id, previewUrl: initial.media.url, attached: true, ratioError: initial.media.width && initial.media.height ? checkInstagramAspect(initial.media.width, initial.media.height) : null }
      : null,
  );
  const [needsFix, setNeedsFix] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Schedule: the picker works in the browser's local time; the UTC instant + IANA zone are attached at submit.
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false); // false on the server + hydration pass: no zone-dependent markup
  const [picked, setPicked] = useState<string | null>(null);
  const [pickedError, setPickedError] = useState<string | null>(null);
  const scheduleValue = picked ?? (hydrated && initial?.scheduledAt ? toLocalInput(new Date(initial.scheduledAt)) : "");
  const scheduleIso = scheduleValue ? localInputToIso(scheduleValue) : null;
  const [state, action, pending] = useActionState<ComposerState, FormData>((prev, fd) => {
    fd.set("scheduled_at", scheduleIso ?? "");
    fd.set("timezone", Intl.DateTimeFormat().resolvedOptions().timeZone);
    return composerAction(prev, fd);
  }, {});

  const platforms = useMemo(() => [...new Set(accounts.filter((a) => selected.includes(a.id)).map((a) => a.platform))], [accounts, selected]);
  const igSelected = platforms.includes("instagram");
  const publishErrors = [...validateComposer({ caption, overrides, hasImage: !!media, platforms }), ...(igSelected && media?.ratioError ? [media.ratioError] : [])];
  const draftErrors = validateDraft({ caption, hasImage: !!media, accountCount: selected.length });
  const touched = caption.length > 0 || !!media || selected.length > 0;

  if (accounts.length === 0) return <p className="text-sm text-muted-foreground">Connect an active Facebook Page, Instagram or Threads account first (Social Accounts).</p>;

  async function upload(p: PreparedImage) {
    const res = await fetch("/api/media/upload-url", { method: "POST" });
    if (!res.ok) throw new Error("Could not prepare the upload");
    const { path, token } = (await res.json()) as { path: string; token: string };
    const { error } = await createClient().storage.from("post-media").uploadToSignedUrl(path, token, p.blob, { contentType: "image/jpeg" });
    if (error) throw new Error("Upload failed. Please try again.");
    const fin = await fetch("/api/media/finalize", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path, width: p.width, height: p.height }) });
    const body = (await fin.json().catch(() => ({}))) as { id?: string; error?: string };
    if (!fin.ok || !body.id) throw new Error(body.error ?? "Could not save the image");
    setMedia({ mediaId: body.id, previewUrl: URL.createObjectURL(p.blob), ratioError: p.ratioError, attached: false });
  }

  async function handleFile(file: File, pad: boolean) {
    setBusy(true);
    setImageError(null);
    setNeedsFix(null);
    try {
      const prepared = await prepareImage(file, { pad });
      if (prepared.ratioError && !pad && igSelected) {
        setNeedsFix({ file, prepared });
        return;
      }
      await upload(prepared);
    } catch (e) {
      setImageError(e instanceof Error ? e.message : "Could not process the image");
    } finally {
      setBusy(false);
    }
  }

  async function removeMedia() {
    const m = media;
    setMedia(null);
    if (fileRef.current) fileRef.current.value = "";
    if (m && !m.attached) {
      URL.revokeObjectURL(m.previewUrl);
      await fetch(`/api/media/${m.mediaId}`, { method: "DELETE" }).catch(() => undefined);
    }
  }

  const toggleOverride = (p: Platform) => {
    if (openOverrides.includes(p)) {
      setOpenOverrides((o) => o.filter((x) => x !== p));
      setOverrides((o) => ({ ...o, [p]: "" }));
    } else setOpenOverrides((o) => [...o, p]);
  };

  const busyAll = pending || busy;
  return (
    <form action={action} className="space-y-5">
      {initial && <input type="hidden" name="post_id" value={initial.postId} />}
      {initial && <input type="hidden" name="version" value={initial.version} />}

      <div className="space-y-1">
        <label htmlFor="caption" className="text-sm font-medium">Caption</label>
        <Textarea id="caption" name="caption" rows={5} maxLength={GENERIC_CAPTION_MAX} placeholder="What do you want to post?" value={caption} onChange={(e) => setCaption(e.target.value)} />
        {platforms.map((p) => <Counter key={p} platform={p} text={effectiveCaption(caption, overrides, p)} />)}
      </div>

      {platforms.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium">Customize per platform (optional)</p>
          {platforms.map((p) => (
            <div key={p} className="space-y-1">
              <Button type="button" variant="outline" size="sm" onClick={() => toggleOverride(p)}>
                <PlatformIcon p={p} /> {openOverrides.includes(p) ? `Use the base caption for ${LABEL[p]}` : `Write a different caption for ${LABEL[p]}`}
              </Button>
              {openOverrides.includes(p) && (
                <>
                  <Textarea rows={3} maxLength={GENERIC_CAPTION_MAX} aria-label={`${LABEL[p]} caption`} value={overrides[p] ?? ""} onChange={(e) => setOverrides((o) => ({ ...o, [p]: e.target.value }))} placeholder={`${LABEL[p]} only. Leave empty to use the base caption.`} />
                  <Counter platform={p} text={effectiveCaption(caption, overrides, p)} />
                </>
              )}
            </div>
          ))}
        </div>
      )}
      {PLATFORMS.map((p) => <input key={p} type="hidden" name={`override_${p}`} value={platforms.includes(p) && openOverrides.includes(p) ? (overrides[p] ?? "") : ""} />)}

      <div className="space-y-2">
        <p className="text-sm font-medium">Image (optional for Facebook and Threads, required for Instagram)</p>
        {media ? (
          <div className="flex items-start gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={media.previewUrl} alt="Selected image preview" className="max-h-40 rounded-md border" />
            <Button type="button" variant="outline" size="sm" onClick={removeMedia}><X /> Remove</Button>
          </div>
        ) : (
          <div>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" id="composer-image" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleFile(f, false); }} />
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => fileRef.current?.click()}>
              <ImagePlus /> {busy ? "Processing..." : "Choose image"}
            </Button>
            <p className="mt-1 text-xs text-muted-foreground">Converted to JPEG in your browser, longest side 1440 px, max 8 MB. Instagram feed ratio: 4:5 to 1.91:1.</p>
          </div>
        )}
        {needsFix && (
          <div role="alert" className="space-y-2 rounded-md border p-3 text-sm">
            <p className="text-destructive">{needsFix.prepared.ratioError}</p>
            <div className="flex gap-2">
              <Button type="button" size="sm" onClick={() => void handleFile(needsFix.file, true)}>Pad with white to fit</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => { setNeedsFix(null); if (fileRef.current) fileRef.current.value = ""; }}>Cancel</Button>
            </div>
          </div>
        )}
        {imageError && <p role="alert" className="text-sm text-destructive">{imageError}</p>}
        <input type="hidden" name="media_id" value={media?.mediaId ?? ""} />
      </div>

      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">Publish to</legend>
        {accounts.map((a) => (
          <label key={a.id} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="account_id" value={a.id} className="size-4" checked={selected.includes(a.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, a.id] : s.filter((x) => x !== a.id)))} />
            <PlatformIcon p={a.platform} /> {a.name}
            <span className="text-xs text-muted-foreground">{LABEL[a.platform]}</span>
          </label>
        ))}
      </fieldset>

      <div className="space-y-1">
        <label htmlFor="schedule-at" className="text-sm font-medium">Schedule for (optional, your local time)</label>
        <input
          id="schedule-at"
          type="datetime-local"
          value={scheduleValue}
          onChange={(e) => {
            setPicked(e.target.value);
            const iso = e.target.value ? localInputToIso(e.target.value) : null;
            setPickedError(e.target.value ? (iso ? validateScheduleTime(new Date(iso)) : "Pick a valid date and time.") : null);
          }}
          className="h-9 rounded-md border bg-transparent px-2 text-sm"
        />
        {scheduleIso && !pickedError && <p className="text-xs text-muted-foreground">Will publish {formatLocal(scheduleIso)}. Between 2 minutes and 60 days from now.</p>}
        {pickedError && <p role="alert" className="text-sm text-destructive">{pickedError}</p>}
      </div>

      {touched && publishErrors.map((e) => <p key={e} role="alert" className="text-sm text-destructive">{e}</p>)}
      {(state.error || initialError) && <p role="alert" className="text-sm text-destructive">{state.error ?? initialError}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="intent" value="draft" variant="outline" disabled={busyAll || draftErrors.length > 0}>{pending ? "Saving..." : "Save as draft"}</Button>
        <Button type="submit" name="intent" value="schedule" variant="secondary" disabled={busyAll || publishErrors.length > 0 || selected.length === 0 || !scheduleIso || !!pickedError}>{pending ? "Working..." : initial?.scheduledAt ? "Save and keep scheduled" : "Schedule"}</Button>
        <Button type="submit" name="intent" value="publish" disabled={busyAll || publishErrors.length > 0 || selected.length === 0}>{pending ? "Working..." : "Publish now"}</Button>
      </div>
      {initial && <p className="text-xs text-muted-foreground">{initial.scheduledAt ? "Editing a scheduled post. Save as draft unschedules it. " : "Editing a draft. "}If it was changed in another tab, or publishing already started, saving is refused so nothing is overwritten.</p>}
    </form>
  );
}
