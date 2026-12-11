"use client";

import { AtSign, Camera, ImagePlus, ThumbsUp, X } from "lucide-react";
import { useActionState, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { prepareImage, type PreparedImage } from "@/lib/media/client-image";
import { createClient } from "@/lib/supabase/client";
import { countHashtags, INSTAGRAM_CAPTION_MAX, INSTAGRAM_HASHTAG_MAX, THREADS_TEXT_MAX, threadsLength, validateCaption } from "@/lib/validation/caption";
import { createQuickPost, type QuickPostState } from "./actions";

export interface ComposerAccount {
  id: string;
  name: string;
  platform: "facebook" | "instagram" | "threads";
}

interface Uploaded {
  mediaId: string;
  previewUrl: string;
  width: number;
  height: number;
  ratioError: string | null;
}
interface Pending {
  file: File;
  prepared: PreparedImage;
}

const PlatformIcon = ({ p }: { p: string }) => (p === "instagram" ? <Camera className="size-4" /> : p === "threads" ? <AtSign className="size-4" /> : <ThumbsUp className="size-4" />);

export function QuickPostForm({ accounts }: { accounts: ComposerAccount[] }) {
  const [caption, setCaption] = useState("");
  const [selected, setSelected] = useState<string[]>(accounts.length === 1 ? [accounts[0].id] : []);
  const [media, setMedia] = useState<Uploaded | null>(null);
  const [needsFix, setNeedsFix] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // After a successful send the composer resets (the image is now attached to the post).
  const [state, action, pending] = useActionState<QuickPostState, FormData>(async (prev, fd) => {
    const r = await createQuickPost(prev, fd);
    if (r.message) {
      setCaption("");
      setMedia(null);
      if (fileRef.current) fileRef.current.value = "";
    }
    return r;
  }, {});

  const platforms = useMemo(() => accounts.filter((a) => selected.includes(a.id)).map((a) => a.platform), [accounts, selected]);
  const igSelected = platforms.includes("instagram");
  const errors = [...validateCaption({ caption, hasImage: !!media, platforms }), ...(igSelected && media?.ratioError ? [media.ratioError] : [])];
  const showErrors = caption.length > 0 || media || selected.length > 0 ? errors : [];

  if (accounts.length === 0) return <p className="text-sm text-muted-foreground">Connect an active Facebook Page or Instagram account first (Social Accounts).</p>;

  async function upload(p: PreparedImage) {
    const res = await fetch("/api/media/upload-url", { method: "POST" });
    if (!res.ok) throw new Error("Could not prepare the upload");
    const { path, token } = (await res.json()) as { path: string; token: string };
    const { error } = await createClient().storage.from("post-media").uploadToSignedUrl(path, token, p.blob, { contentType: "image/jpeg" });
    if (error) throw new Error("Upload failed. Please try again.");
    const fin = await fetch("/api/media/finalize", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path, width: p.width, height: p.height }) });
    const body = (await fin.json().catch(() => ({}))) as { id?: string; error?: string };
    if (!fin.ok || !body.id) throw new Error(body.error ?? "Could not save the image");
    setMedia({ mediaId: body.id, previewUrl: URL.createObjectURL(p.blob), width: p.width, height: p.height, ratioError: p.ratioError });
  }

  async function handleFile(file: File, pad: boolean) {
    setBusy(true);
    setImageError(null);
    setNeedsFix(null);
    try {
      const prepared = await prepareImage(file, { pad });
      // A ratio Instagram rejects: let the user pad (white bars) or keep it for Facebook only.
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
    if (m) {
      URL.revokeObjectURL(m.previewUrl);
      await fetch(`/api/media/${m.mediaId}`, { method: "DELETE" }).catch(() => undefined);
    }
  }

  const hashtags = countHashtags(caption);
  return (
    <form action={action} className="space-y-4">
      <div className="space-y-1">
        <Textarea name="caption" rows={4} maxLength={5000} placeholder="What do you want to post?" value={caption} onChange={(e) => setCaption(e.target.value)} />
        {igSelected && (
          <p className="text-xs text-muted-foreground">
            Instagram: {caption.length}/{INSTAGRAM_CAPTION_MAX} characters, {hashtags}/{INSTAGRAM_HASHTAG_MAX} hashtags
          </p>
        )}
        {platforms.includes("threads") && (
          <p className={`text-xs ${threadsLength(caption) > THREADS_TEXT_MAX ? "text-destructive" : "text-muted-foreground"}`}>
            Threads: {threadsLength(caption)}/{THREADS_TEXT_MAX} characters
          </p>
        )}
      </div>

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
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              id="composer-image"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFile(f, false);
              }}
            />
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
            <input
              type="checkbox"
              name="account_id"
              value={a.id}
              className="size-4"
              checked={selected.includes(a.id)}
              onChange={(e) => setSelected((s) => (e.target.checked ? [...s, a.id] : s.filter((x) => x !== a.id)))}
            />
            <PlatformIcon p={a.platform} /> {a.name}
            <span className="text-xs text-muted-foreground">{a.platform === "instagram" ? "Instagram" : a.platform === "threads" ? "Threads" : "Facebook Page"}</span>
          </label>
        ))}
      </fieldset>

      {selected.length === 0 && <p className="text-sm text-muted-foreground">Select at least one account.</p>}
      {showErrors.map((e) => (
        <p key={e} role="alert" className="text-sm text-destructive">{e}</p>
      ))}
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.message && <p className="text-sm text-muted-foreground">{state.message}</p>}
      <Button type="submit" disabled={pending || busy || selected.length === 0 || errors.length > 0}>{pending ? "Publishing..." : "Publish now"}</Button>
    </form>
  );
}
