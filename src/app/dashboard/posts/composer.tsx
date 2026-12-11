"use client";

import Link from "next/link";
import { ImagePlus, Plug, X } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { useActionState, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Notice } from "@/components/notice";
import { PlatformIcon } from "@/components/platform-icon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { prepareImage, type PreparedImage } from "@/lib/media/client-image";
import { createClient } from "@/lib/supabase/client";
import { countHashtags, GENERIC_CAPTION_MAX, INSTAGRAM_CAPTION_MAX, INSTAGRAM_HASHTAG_MAX, THREADS_TEXT_MAX, threadsLength } from "@/lib/validation/caption";
import { effectiveCaption, PLATFORMS, validateComposer, validateDraft, type Overrides, type Platform } from "@/lib/validation/composer";
import { formatLocal } from "@/lib/posts/format";
import { checkInstagramAspect } from "@/lib/validation/media";
import { localInputToIso, toLocalInput, validateScheduleTime } from "@/lib/validation/schedule";
import { composerAction, type ComposerState } from "./actions";
import { ComposerPreview } from "./composer-preview";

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

function Counter({ platform, text }: { platform: Platform; text: string }) {
  if (platform === "instagram") {
    const over = text.length > INSTAGRAM_CAPTION_MAX || countHashtags(text) > INSTAGRAM_HASHTAG_MAX;
    return <p className={`text-xs ${over ? "text-danger" : "text-muted-foreground"}`}>Instagram: {text.length}/{INSTAGRAM_CAPTION_MAX} characters, {countHashtags(text)}/{INSTAGRAM_HASHTAG_MAX} hashtags</p>;
  }
  if (platform === "threads") {
    return <p className={`text-xs ${threadsLength(text) > THREADS_TEXT_MAX ? "text-danger" : "text-muted-foreground"}`}>Threads: {threadsLength(text)}/{THREADS_TEXT_MAX} characters</p>;
  }
  return <p className={`text-xs ${text.length > GENERIC_CAPTION_MAX ? "text-danger" : "text-muted-foreground"}`}>Facebook: {text.length}/{GENERIC_CAPTION_MAX} characters</p>;
}

function Eyebrow({ n, children }: { n: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline gap-3 border-b border-border pb-2">
      <span className="type-eyebrow tabular">{n}</span>
      <h2 className="type-label uppercase tracking-[0.08em]">{children}</h2>
    </div>
  );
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

  if (accounts.length === 0) return <EmptyState icon={Plug} title="No connected accounts" description="Connect an active Facebook Page, Instagram or Threads account before composing a post." action={<Button asChild variant="outline"><Link href="/dashboard/social-accounts">Go to Accounts</Link></Button>} />;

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
    <form action={action} className="grid grid-cols-1 gap-x-6 gap-y-10 md:grid-cols-12">
      {initial && <input type="hidden" name="post_id" value={initial.postId} />}
      {initial && <input type="hidden" name="version" value={initial.version} />}

      {/* Left column: the form. */}
      <div className="min-w-0 space-y-10 md:col-span-7">
        <section className="space-y-4" aria-label="Content">
          <Eyebrow n="01">Content</Eyebrow>
          <div className="space-y-2">
            <Label htmlFor="caption">Caption</Label>
            <Textarea id="caption" name="caption" rows={6} maxLength={GENERIC_CAPTION_MAX} placeholder="What do you want to post?" value={caption} onChange={(e) => setCaption(e.target.value)} />
            <div className="space-y-0.5">
              {platforms.map((p) => <Counter key={p} platform={p} text={effectiveCaption(caption, overrides, p)} />)}
            </div>
          </div>

          {platforms.length > 0 && (
            <div className="space-y-3">
              <p className="type-label">Customize per platform <span className="font-normal text-muted-foreground">(optional)</span></p>
              {platforms.map((p) => (
                <div key={p} className="space-y-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => toggleOverride(p)}>
                    <PlatformIcon platform={p} /> {openOverrides.includes(p) ? `Use the base caption for ${LABEL[p]}` : `Write a different caption for ${LABEL[p]}`}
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
            <p className="type-label">Image <span className="font-normal text-muted-foreground">(optional for Facebook and Threads, required for Instagram)</span></p>
            {media ? (
              <div className="flex items-start gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={media.previewUrl} alt="Selected image preview" className="max-h-40 rounded-sm border border-border" />
                <Button type="button" variant="outline" size="sm" onClick={removeMedia}><X /> Remove</Button>
              </div>
            ) : (
              <div className="space-y-2">
                <input ref={fileRef} type="file" accept="image/*" className="hidden" id="composer-image" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleFile(f, false); }} />
                <Button type="button" variant="outline" disabled={busy} onClick={() => fileRef.current?.click()}>
                  <ImagePlus /> {busy ? "Processing…" : "Choose image"}
                </Button>
                <p className="type-meta">Converted to JPEG in your browser, longest side 1440 px, max 8 MB. Instagram feed ratio: 4:5 to 1.91:1.</p>
              </div>
            )}
            {needsFix && (
              <div role="alert" className="space-y-3 border border-danger p-3 text-sm">
                <p className="text-danger">{needsFix.prepared.ratioError}</p>
                <div className="flex gap-2">
                  <Button type="button" size="sm" onClick={() => void handleFile(needsFix.file, true)}>Pad with white to fit</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => { setNeedsFix(null); if (fileRef.current) fileRef.current.value = ""; }}>Cancel</Button>
                </div>
              </div>
            )}
            {imageError && <Notice tone="error">{imageError}</Notice>}
            <input type="hidden" name="media_id" value={media?.mediaId ?? ""} />
          </div>
        </section>

        <section className="space-y-4" aria-label="Channels">
          <Eyebrow n="02">Publish to</Eyebrow>
          <fieldset>
            <legend className="sr-only">Accounts to publish to</legend>
            <ul className="divide-y divide-border border-y border-border">
              {accounts.map((a) => (
                <li key={a.id}>
                  <label className="flex min-h-12 items-center gap-3 py-2 text-sm transition-colors duration-150 hover:bg-surface-2/60">
                    <input type="checkbox" name="account_id" value={a.id} className="size-4" checked={selected.includes(a.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, a.id] : s.filter((x) => x !== a.id)))} />
                    <PlatformIcon platform={a.platform} />
                    <span className="font-medium">{a.name}</span>
                    <span className="type-meta">{LABEL[a.platform]}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        </section>

        <section className="space-y-4" aria-label="Schedule">
          <Eyebrow n="03">Schedule</Eyebrow>
          <div className="space-y-2">
            <Label htmlFor="schedule-at">Schedule for <span className="font-normal text-muted-foreground">(optional, your local time)</span></Label>
            <Input
              id="schedule-at"
              type="datetime-local"
              className="max-w-xs"
              value={scheduleValue}
              aria-invalid={pickedError ? true : undefined}
              onChange={(e) => {
                setPicked(e.target.value);
                const iso = e.target.value ? localInputToIso(e.target.value) : null;
                setPickedError(e.target.value ? (iso ? validateScheduleTime(new Date(iso)) : "Pick a valid date and time.") : null);
              }}
            />
            {scheduleIso && !pickedError && <p className="type-meta">Will publish {formatLocal(scheduleIso)}. Between 2 minutes and 60 days from now.</p>}
            {pickedError && <p role="alert" className="text-sm text-danger">{pickedError}</p>}
          </div>
        </section>

        <section className="space-y-4" aria-label="Submit">
          {touched && publishErrors.length > 0 && (
            <Notice tone="error">
              <ul className="space-y-1">{publishErrors.map((e) => <li key={e}>{e}</li>)}</ul>
            </Notice>
          )}
          {(state.error || initialError) && <Notice tone="error">{state.error ?? initialError}</Notice>}
          <div className="flex flex-wrap gap-2 border-t border-border pt-5">
            <Button type="submit" name="intent" value="publish" variant="accent" disabled={busyAll || publishErrors.length > 0 || selected.length === 0}>{pending ? "Working…" : "Publish now"}</Button>
            <Button type="submit" name="intent" value="schedule" disabled={busyAll || publishErrors.length > 0 || selected.length === 0 || !scheduleIso || !!pickedError}>{pending ? "Working…" : initial?.scheduledAt ? "Save and keep scheduled" : "Schedule"}</Button>
            <Button type="submit" name="intent" value="draft" variant="outline" disabled={busyAll || draftErrors.length > 0}>{pending ? "Saving…" : "Save as draft"}</Button>
          </div>
          {initial && <p className="type-meta">{initial.scheduledAt ? "Editing a scheduled post. Save as draft unschedules it. " : "Editing a draft. "}If it was changed in another tab, or publishing already started, saving is refused so nothing is overwritten.</p>}
        </section>
      </div>

      {/* Right column: live platform previews. Step 2 builds ComposerPreview; it receives the live form state. */}
      <aside className="min-w-0 md:col-span-5" aria-label="Preview">
        <div className="md:sticky md:top-8">
          <ComposerPreview
            caption={caption}
            overrides={overrides}
            platforms={platforms}
            accounts={accounts.filter((a) => selected.includes(a.id))}
            imageUrl={media?.previewUrl ?? null}
            scheduledAtIso={scheduleIso && !pickedError ? scheduleIso : null}
          />
        </div>
      </aside>
    </form>
  );
}
