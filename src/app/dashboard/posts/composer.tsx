"use client";

import Link from "next/link";
import { Plug } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { EmptyState } from "@/components/empty-state";
import { useActionState, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Notice } from "@/components/notice";
import { PlatformIcon } from "@/components/platform-icon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useServerMessage } from "@/i18n/client";
import { accountsNeedingVideoReconnect, VIDEO_RECONNECT_MESSAGE } from "@/lib/accounts";
import { groupIssues } from "@/lib/media/items";
import { countHashtags, GENERIC_CAPTION_MAX, INSTAGRAM_CAPTION_MAX, INSTAGRAM_HASHTAG_MAX, THREADS_TEXT_MAX, threadsLength } from "@/lib/validation/caption";
import { effectiveCaption, PLATFORMS, validateComposer, validateDraft, type Overrides, type Platform } from "@/lib/validation/composer";
import { formatLocal } from "@/lib/posts/format";
import { mediaIssueMessages, validateMediaSet } from "@/lib/validation/media-set";
import { localInputToIso, toLocalInput, validateScheduleTime } from "@/lib/validation/schedule";
import { LocationField } from "./location-field";
import { type Location } from "@/lib/location";
import { composerAction, type ComposerState } from "./actions";
import { AppliedBar, AssistField } from "./assist-field";
import { AssistProvider } from "./assist-context";
import { CaptionTextarea } from "./caption-textarea";
import { SnippetsProvider } from "./snippets-context";
import { useUnsavedGuard } from "./unsaved-guard";
import { ComposerPreview } from "./composer-preview";
import { InitialMedia, MediaManager, readyEntries, toSetItems, useMediaEntries } from "./media-manager";

export interface ComposerAccount {
  id: string;
  name: string;
  platform: Platform;
  /** social_accounts.metadata.can_publish_video: true / false / null (unknown). Only meaningful for Facebook Pages. */
  canPublishVideo: boolean | null;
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
  /** Saved location tag (id + label), if any. */
  location?: Location | null;
}


const subscribe = () => () => {};

function Counter({ platform, text }: { platform: Platform; text: string }) {
  const t = useTranslations("composer");
  if (platform === "instagram") {
    const over = text.length > INSTAGRAM_CAPTION_MAX || countHashtags(text) > INSTAGRAM_HASHTAG_MAX;
    return <p className={`text-xs ${over ? "text-danger" : "text-muted-foreground"}`}>{t("counterInstagram", { chars: text.length, charMax: INSTAGRAM_CAPTION_MAX, tags: countHashtags(text), tagMax: INSTAGRAM_HASHTAG_MAX })}</p>;
  }
  if (platform === "threads") {
    return <p className={`text-xs ${threadsLength(text) > THREADS_TEXT_MAX ? "text-danger" : "text-muted-foreground"}`}>{t("counterChars", { platform: "Threads", count: threadsLength(text), max: THREADS_TEXT_MAX })}</p>;
  }
  return <p className={`text-xs ${text.length > GENERIC_CAPTION_MAX ? "text-danger" : "text-muted-foreground"}`}>{t("counterChars", { platform: "Facebook", count: text.length, max: GENERIC_CAPTION_MAX })}</p>;
}

function Eyebrow({ n, children }: { n: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline gap-3 border-b border-border pb-2">
      <span className="type-eyebrow tabular">{n}</span>
      <h2 className="type-label uppercase tracking-[0.08em]">{children}</h2>
    </div>
  );
}

export function Composer({ accounts, initial, initialError, aiConfigured }: { accounts: ComposerAccount[]; initial?: ComposerInitial; initialError?: string; aiConfigured: boolean }) {
  const t = useTranslations("composer");
  const tm = useServerMessage();
  const locale = useLocale();
  const LABEL = (p: Platform) => t(`platformLabel.${p}`);
  const tMedia = useTranslations("media");
  const [caption, setCaption] = useState(initial?.caption ?? "");
  const [overrides, setOverrides] = useState<Overrides>(initial?.overrides ?? {});
  const [openOverrides, setOpenOverrides] = useState<Platform[]>(PLATFORMS.filter((p) => initial?.overrides[p]));
  const [location, setLocation] = useState<Location | null>(initial?.location ?? null);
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
  const brokenMessage = brokenCount ? tMedia("broken", { count: brokenCount }) : null;
  const mediaBlocking = [...mediaIssueMessages(mediaIssues), ...(brokenMessage ? [brokenMessage] : [])];
  const issueGroups = [...groupIssues(mediaIssues).map((g) => ({ ...g, label: g.label === "All platforms" ? tMedia("groupAll") : g.label })), ...(brokenMessage ? [{ label: tMedia("groupUpload"), messages: [brokenMessage] }] : [])];
  const mediaIssuesId = useId();
  const composerErrors = validateComposer({ caption, overrides, hasImage: hasMedia, platforms });
  const publishErrors = [...composerErrors, ...mediaBlocking];
  const draftErrors = validateDraft({ caption, hasImage: hasMedia, accountCount: selected.length });
  const touched = caption.length > 0 || manager.entries.length > 0 || selected.length > 0;
  const videoReconnect = accountsNeedingVideoReconnect(accounts.filter((a) => selected.includes(a.id)), ready.some((e) => e.kind === "video"));
  const previewMedia = ready.map((e) => ({ type: e.kind, url: e.previewUrl, durationMs: e.durationMs }));

  // Unsaved-changes tracking: a snapshot of everything the user can edit vs. the snapshot at load / last saved version.
  const snapshot = JSON.stringify([
    caption,
    PLATFORMS.filter((p) => openOverrides.includes(p)).map((p) => [p, overrides[p] ?? ""]),
    [...selected].sort(),
    manager.entries.map((e) => (e.status === "ready" ? e.mediaId : e.status)),
    picked,
    location?.id ?? null,
  ]);
  const [base, setBase] = useState({ version: initial?.version, snapshot });
  if (base.version !== initial?.version) setBase({ version: initial?.version, snapshot }); // a newer saved version loaded: start clean
  const dirty = snapshot !== base.snapshot;
  const leaveDialog = useUnsavedGuard(dirty && !pending);
  const draftButton = useRef<HTMLButtonElement>(null);

  if (accounts.length === 0) return <EmptyState icon={Plug} title={t("noAccountsTitle")} description={t("noAccountsHint")} action={<Button asChild variant="outline"><Link href="/dashboard/social-accounts">{t("goToAccounts")}</Link></Button>} />;

  const toggleOverride = (p: Platform) => {
    if (openOverrides.includes(p)) {
      setOpenOverrides((o) => o.filter((x) => x !== p));
      setOverrides((o) => ({ ...o, [p]: "" }));
    } else setOpenOverrides((o) => [...o, p]);
  };

  const busyAll = pending || manager.busy;
  // Ctrl/Cmd + Enter in a caption box saves the DRAFT, never publishes or schedules. A scheduled post is left alone
  // (Save draft would unschedule it), as is anything that cannot currently be saved as a draft.
  const onShortcut = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.nativeEvent.isComposing) return;
    if (!(e.target as HTMLElement).hasAttribute("data-caption-box")) return;
    e.preventDefault();
    if (busyAll || draftErrors.length > 0 || !draftButton.current) return;
    if (initial?.scheduledAt) {
      toast.info(t("shortcutScheduled"));
      return;
    }
    e.currentTarget.requestSubmit(draftButton.current);
  };
  return (
    <SnippetsProvider>
    <AssistProvider
      configured={aiConfigured}
      platforms={platforms}
      texts={{ base: caption, facebook: overrides.facebook ?? "", instagram: overrides.instagram ?? "", threads: overrides.threads ?? "" }}
      boxes={["base", ...platforms.filter((p) => openOverrides.includes(p))]}
      setText={(t, v) => (t === "base" ? setCaption(v) : setOverrides((o) => ({ ...o, [t]: v })))}
    >
    <form action={action} onKeyDown={onShortcut} className="grid grid-cols-1 gap-x-6 gap-y-10 md:grid-cols-12">
      {initial && <input type="hidden" name="post_id" value={initial.postId} />}
      {initial && <input type="hidden" name="version" value={initial.version} />}

      {/* Left column: the form. */}
      <div className="min-w-0 space-y-10 md:col-span-7">
        <section className="space-y-4" aria-label={t("sectionContent")}>
          <Eyebrow n="01">{t("sectionContent")}</Eyebrow>
          <div className="space-y-2">
            <Label htmlFor="caption">{t("caption")}</Label>
            <AssistField target="base">
              <CaptionTextarea id="caption" name="caption" maxLength={GENERIC_CAPTION_MAX} placeholder={t("captionPlaceholder")} value={caption} onChange={setCaption} />
            </AssistField>
            <div className="space-y-0.5">
              {platforms.map((p) => <Counter key={p} platform={p} text={effectiveCaption(caption, overrides, p)} />)}
            </div>
            <AppliedBar target="base" />
          </div>

          {platforms.length > 0 && (
            <div className="space-y-3">
              <p className="type-label">{t("customize")} <span className="font-normal text-muted-foreground">{t("optional")}</span></p>
              {platforms.map((p) => (
                <div key={p} className="space-y-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => toggleOverride(p)}>
                    <PlatformIcon platform={p} /> {openOverrides.includes(p) ? t("useBase", { platform: LABEL(p) }) : t("writeDifferent", { platform: LABEL(p) })}
                  </Button>
                  {openOverrides.includes(p) && (
                    <>
                      <AssistField target={p}>
                        <CaptionTextarea maxLength={GENERIC_CAPTION_MAX} aria-label={t("overrideCaption", { platform: LABEL(p) })} value={overrides[p] ?? ""} onChange={(v) => setOverrides((o) => ({ ...o, [p]: v }))} placeholder={t("overridePlaceholder", { platform: LABEL(p) })} />
                      </AssistField>
                      <Counter platform={p} text={effectiveCaption(caption, overrides, p)} />
                      <AppliedBar target={p} />
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
          {PLATFORMS.map((p) => <input key={p} type="hidden" name={`override_${p}`} value={platforms.includes(p) && openOverrides.includes(p) ? (overrides[p] ?? "") : ""} />)}

          <MediaManager manager={manager} issues={issueGroups} issuesId={mediaIssuesId} />
          <LocationField
            value={location}
            onChange={setLocation}
            platforms={platforms}
            media={ready.map((e) => ({ type: e.kind }))}
            facebookAccountId={accounts.find((a) => selected.includes(a.id) && a.platform === "facebook")?.id}
          />
          {videoReconnect.length > 0 && (
            <Notice tone="info">
              <p className="font-medium">{tm(VIDEO_RECONNECT_MESSAGE)}</p>
              <p>{t.rich("videoNotice", { names: videoReconnect.map((a) => a.name).join(", "), link: (c) => <Link href="/dashboard/social-accounts" className="font-medium underline underline-offset-4">{c}</Link> })}</p>
            </Notice>
          )}
        </section>

        <section className="space-y-4" aria-label={t("sectionPublishTo")}>
          <Eyebrow n="02">{t("sectionPublishTo")}</Eyebrow>
          <fieldset>
            <legend className="sr-only">{t("accountsLegend")}</legend>
            <ul className="divide-y divide-border border-y border-border">
              {accounts.map((a) => (
                <li key={a.id}>
                  <label className="flex min-h-12 items-center gap-3 py-2 text-sm transition-colors duration-150 hover:bg-surface-2/60">
                    <input type="checkbox" name="account_id" value={a.id} className="size-4" checked={selected.includes(a.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, a.id] : s.filter((x) => x !== a.id)))} />
                    <PlatformIcon platform={a.platform} />
                    <span className="font-medium">{a.name}</span>
                    <span className="type-meta">{LABEL(a.platform)}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        </section>

        <section className="space-y-4" aria-label={t("sectionSchedule")}>
          <Eyebrow n="03">{t("sectionSchedule")}</Eyebrow>
          <div className="space-y-2">
            <Label htmlFor="schedule-at">{t("scheduleFor")} <span className="font-normal text-muted-foreground">{t("scheduleOptional")}</span></Label>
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
            {scheduleIso && !pickedError && <p className="type-meta">{t("willPublish", { when: formatLocal(scheduleIso, undefined, locale) })}</p>}
            {pickedError && <p role="alert" className="text-sm text-danger">{tm(pickedError)}</p>}
          </div>
        </section>

        <section className="space-y-4" aria-label={t("submit")}>
          {touched && composerErrors.length > 0 && (
            <Notice tone="error">
              <ul className="space-y-1">{composerErrors.map((e) => <li key={e}>{tm(e)}</li>)}</ul>
            </Notice>
          )}
          {(state.error || initialError) && <Notice tone="error">{tm(state.error ?? initialError ?? "")}</Notice>}
          <div className="flex flex-wrap gap-2 border-t border-border pt-5">
            <Button type="submit" name="intent" value="publish" variant="accent" aria-describedby={mediaBlocking.length ? mediaIssuesId : undefined} disabled={busyAll || publishErrors.length > 0 || selected.length === 0}>{pending ? t("working") : t("publishNow")}</Button>
            <Button type="submit" name="intent" value="schedule" aria-describedby={mediaBlocking.length ? mediaIssuesId : undefined} disabled={busyAll || publishErrors.length > 0 || selected.length === 0 || !scheduleIso || !!pickedError}>{pending ? t("working") : initial?.scheduledAt ? t("keepScheduled") : t("scheduleBtn")}</Button>
            <Button ref={draftButton} type="submit" name="intent" value="draft" variant="outline" title={t("saveDraftHint")} aria-keyshortcuts="Control+Enter Meta+Enter" disabled={busyAll || draftErrors.length > 0}>{pending ? t("saving") : t("saveDraft")}</Button>
          </div>
          {initial && <p className="type-meta">{initial.scheduledAt ? t("editingScheduled") : t("editingDraft")}{t("conflictNote")}</p>}
        </section>
      </div>

      {/* Right column: preview only. */}
      <aside className="min-w-0 md:col-span-5" aria-label={t("previewAria")}>
        <div className="md:sticky md:top-8">
          <ComposerPreview
            caption={caption}
            overrides={overrides}
            platforms={platforms}
            accounts={accounts.filter((a) => selected.includes(a.id))}
            media={previewMedia}
            location={location}
            scheduledAtIso={scheduleIso && !pickedError ? scheduleIso : null}
          />
        </div>
      </aside>
    </form>
    {leaveDialog}
    </AssistProvider>
    </SnippetsProvider>
  );
}
