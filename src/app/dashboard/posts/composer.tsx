"use client";

import Link from "next/link";
import { PlugsConnected } from "@phosphor-icons/react/dist/ssr";
import { EmptyState } from "@/components/empty-state";
import { useActionState, useId, useMemo, useState, useSyncExternalStore } from "react";
import { Notice } from "@/components/notice";
import { PlatformIcon } from "@/components/platform-icon";
import { Tile } from "@/components/tile";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { groupIssues } from "@/lib/media/items";
import { countHashtags, GENERIC_CAPTION_MAX, INSTAGRAM_CAPTION_MAX, INSTAGRAM_HASHTAG_MAX, THREADS_TEXT_MAX, threadsLength } from "@/lib/validation/caption";
import { effectiveCaption, PLATFORMS, validateComposer, validateDraft, type Overrides, type Platform } from "@/lib/validation/composer";
import { formatLocal } from "@/lib/posts/format";
import { mediaIssueMessages, validateMediaSet } from "@/lib/validation/media-set";
import { localInputToIso, toLocalInput, validateScheduleTime } from "@/lib/validation/schedule";
import { composerAction, type ComposerState } from "./actions";
import { ComposerPreview } from "./composer-preview";
import { InitialMedia, MediaManager, readyEntries, toSetItems, useMediaEntries } from "./media-manager";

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
  /** Ordered attached media. */
  media: InitialMedia[];
  /** UTC ISO instant when editing a scheduled post, else null. */
  scheduledAt?: string | null;
}


const subscribe = () => () => {};

const LABEL: Record<Platform, string> = { facebook: "Facebook Page", instagram: "Instagram", threads: "Threads" };

function Counter({ platform, text }: { platform: Platform; text: string }) {
  if (platform === "instagram") {
    const over = text.length > INSTAGRAM_CAPTION_MAX || countHashtags(text) > INSTAGRAM_HASHTAG_MAX;
    return <p className={`text-[13px] ${over ? "text-danger" : "text-muted-foreground"}`}>Instagram: {text.length}/{INSTAGRAM_CAPTION_MAX} characters, {countHashtags(text)}/{INSTAGRAM_HASHTAG_MAX} hashtags</p>;
  }
  if (platform === "threads") {
    return <p className={`text-[13px] ${threadsLength(text) > THREADS_TEXT_MAX ? "text-danger" : "text-muted-foreground"}`}>Threads: {threadsLength(text)}/{THREADS_TEXT_MAX} characters</p>;
  }
  return <p className={`text-[13px] ${text.length > GENERIC_CAPTION_MAX ? "text-danger" : "text-muted-foreground"}`}>Facebook: {text.length}/{GENERIC_CAPTION_MAX} characters</p>;
}

function TileHeading({ id, children, hint }: { id: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <h2 id={id} className="type-section">{children}</h2>
      {hint && <p className="text-[14px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Composer({ accounts, initial, initialError }: { accounts: ComposerAccount[]; initial?: ComposerInitial; initialError?: string }) {
  const [caption, setCaption] = useState(initial?.caption ?? "");
  const [overrides, setOverrides] = useState<Overrides>(initial?.overrides ?? {});
  const [openOverrides, setOpenOverrides] = useState<Platform[]>(PLATFORMS.filter((p) => initial?.overrides[p]));
  const [selected, setSelected] = useState<string[]>(initial?.accountIds ?? (accounts.length === 1 ? [accounts[0].id] : []));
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
  const manager = useMediaEntries(initial?.media, igSelected);
  const ready = readyEntries(manager.entries);
  const hasMedia = ready.length > 0;
  const mediaIssues = useMemo(() => validateMediaSet(toSetItems(manager.entries), platforms), [manager.entries, platforms]);
  const brokenCount = manager.entries.filter((e) => e.status === "error" || e.status === "fix").length;
  const brokenMessage = brokenCount ? `${brokenCount} item${brokenCount === 1 ? " has" : "s have"} a problem: retry, fix or remove ${brokenCount === 1 ? "it" : "them"}.` : null;
  const mediaBlocking = [...mediaIssueMessages(mediaIssues), ...(brokenMessage ? [brokenMessage] : [])];
  const issueGroups = [...groupIssues(mediaIssues), ...(brokenMessage ? [{ label: "Upload", messages: [brokenMessage] }] : [])];
  const mediaIssuesId = useId();
  const composerErrors = validateComposer({ caption, overrides, hasImage: hasMedia, platforms });
  const publishErrors = [...composerErrors, ...mediaBlocking];
  const draftErrors = validateDraft({ caption, hasImage: hasMedia, accountCount: selected.length });
  const touched = caption.length > 0 || manager.entries.length > 0 || selected.length > 0;
  const previewMedia = ready.map((e) => ({ type: e.kind, url: e.previewUrl, durationMs: e.durationMs }));

  if (accounts.length === 0) return <EmptyState icon={PlugsConnected} tone="orange" title="No connected accounts" description="Connect an active Facebook Page, Instagram or Threads account before composing a post." action={<Button asChild variant="default"><Link href="/dashboard/social-accounts">Go to Accounts</Link></Button>} />;

  const toggleOverride = (p: Platform) => {
    if (openOverrides.includes(p)) {
      setOpenOverrides((o) => o.filter((x) => x !== p));
      setOverrides((o) => ({ ...o, [p]: "" }));
    } else setOpenOverrides((o) => [...o, p]);
  };

  const busyAll = pending || manager.busy;
  return (
    <form action={action} className="grid grid-cols-1 gap-5 md:grid-cols-12">
      {initial && <input type="hidden" name="post_id" value={initial.postId} />}
      {initial && <input type="hidden" name="version" value={initial.version} />}

      {/* Left column: tiles for caption, media, accounts, schedule and the actions. */}
      <div className="min-w-0 space-y-5 md:col-span-7">
        <Tile as="section" aria-labelledby="composer-content" className="space-y-5">
          <TileHeading id="composer-content">Caption</TileHeading>
          <div className="space-y-2">
            <Label htmlFor="caption" className="sr-only">Caption</Label>
            <Textarea id="caption" name="caption" rows={6} maxLength={GENERIC_CAPTION_MAX} placeholder="What do you want to post?" value={caption} onChange={(e) => setCaption(e.target.value)} />
            <div className="space-y-0.5">
              {platforms.map((p) => <Counter key={p} platform={p} text={effectiveCaption(caption, overrides, p)} />)}
            </div>
          </div>

          {platforms.length > 0 && (
            <div className="space-y-4">
              <p className="type-label">Customize per platform <span className="font-normal text-muted-foreground">(optional)</span></p>
              {platforms.map((p) => (
                <div key={p} className="space-y-3">
                  <div className="flex items-center gap-3">
                    <Switch id={`override-${p}`} checked={openOverrides.includes(p)} onCheckedChange={() => toggleOverride(p)} />
                    <Label htmlFor={`override-${p}`} className="cursor-pointer text-[15px] font-normal">
                      <PlatformIcon platform={p} /> {openOverrides.includes(p) ? `Using a different caption for ${LABEL[p]}` : `Write a different caption for ${LABEL[p]}`}
                    </Label>
                  </div>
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
        </Tile>

        <Tile as="section" aria-labelledby="composer-media" className="space-y-5">
          <TileHeading id="composer-media">Media</TileHeading>
          <MediaManager manager={manager} issues={issueGroups} issuesId={mediaIssuesId} />
        </Tile>

        <Tile as="section" aria-labelledby="composer-channels" className="space-y-5">
          <TileHeading id="composer-channels">Publish to</TileHeading>
          <fieldset>
            <legend className="sr-only">Accounts to publish to</legend>
            <ul className="grid gap-3 sm:grid-cols-2">
              {accounts.map((a) => (
                <li key={a.id}>
                  <label className="motion-bento flex min-h-16 items-center gap-3 rounded-md border border-input px-4 py-3 text-[15px] transition-colors hover:bg-surface-2 has-[:checked]:border-primary has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-focus">
                    <input type="checkbox" name="account_id" value={a.id} className="size-5 shrink-0" checked={selected.includes(a.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, a.id] : s.filter((x) => x !== a.id)))} />
                    <PlatformIcon platform={a.platform} className="size-5" />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{a.name}</span>
                      <span className="type-meta block">{LABEL[a.platform]}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        </Tile>

        <Tile as="section" aria-labelledby="composer-schedule" className="space-y-5">
          <TileHeading id="composer-schedule">Schedule</TileHeading>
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
            {pickedError && <p role="alert" className="text-[14px] text-danger">{pickedError}</p>}
          </div>
        </Tile>

        <Tile as="section" aria-label="Submit" className="space-y-5">
          {touched && composerErrors.length > 0 && (
            <Notice tone="error">
              <ul className="space-y-1">{composerErrors.map((e) => <li key={e}>{e}</li>)}</ul>
            </Notice>
          )}
          {(state.error || initialError) && <Notice tone="error">{state.error ?? initialError}</Notice>}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" name="intent" value="publish" variant="accent" size="lg" aria-describedby={mediaBlocking.length ? mediaIssuesId : undefined} disabled={busyAll || publishErrors.length > 0 || selected.length === 0}>{pending ? "Working…" : "Publish now"}</Button>
            <Button type="submit" name="intent" value="schedule" variant="secondary" size="lg" aria-describedby={mediaBlocking.length ? mediaIssuesId : undefined} disabled={busyAll || publishErrors.length > 0 || selected.length === 0 || !scheduleIso || !!pickedError}>{pending ? "Working…" : initial?.scheduledAt ? "Save and keep scheduled" : "Schedule"}</Button>
            <Button type="submit" name="intent" value="draft" variant="outline" size="lg" disabled={busyAll || draftErrors.length > 0}>{pending ? "Saving…" : "Save as draft"}</Button>
          </div>
          {initial && <p className="type-meta">{initial.scheduledAt ? "Editing a scheduled post. Save as draft unschedules it. " : "Editing a draft. "}If it was changed in another tab, or publishing already started, saving is refused so nothing is overwritten.</p>}
        </Tile>
      </div>

      {/* Right column: live platform previews. */}
      <aside className="min-w-0 md:col-span-5" aria-label="Preview">
        <div className="md:sticky md:top-20">
          <ComposerPreview
            caption={caption}
            overrides={overrides}
            platforms={platforms}
            accounts={accounts.filter((a) => selected.includes(a.id))}
            media={previewMedia}
            scheduledAtIso={scheduleIso && !pickedError ? scheduleIso : null}
          />
        </div>
      </aside>
    </form>
  );
}
