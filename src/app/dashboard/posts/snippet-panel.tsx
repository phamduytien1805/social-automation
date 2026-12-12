"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Hash, Loader2, Pencil, Plus, Search, Trash2, TextQuote } from "lucide-react";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SNIPPET_LIMITS, searchSnippets, type Snippet, type SnippetErrorCode, type SnippetInput, type SnippetKind } from "@/lib/snippets";
import { cn } from "@/lib/utils";
import { useSnippets } from "./snippets-context";

/** Name + kind + body form, used to create (prefilled from the caption) and to edit. Never submits an enclosing <form>. */
export function SnippetForm({ initial, submitLabel, onSubmit, onCancel, autoFocus = true }: {
  initial: { kind: SnippetKind; name: string; body: string };
  submitLabel: string;
  onSubmit: (input: SnippetInput) => Promise<SnippetErrorCode | null>;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const t = useTranslations("snippets");
  const uid = useId();
  const [kind, setKind] = useState<SnippetKind>(initial.kind);
  const [name, setName] = useState(initial.name);
  const [body, setBody] = useState(initial.body);
  const [error, setError] = useState<SnippetErrorCode | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) nameRef.current?.focus();
  }, [autoFocus]);

  const valid = name.trim().length > 0 && body.trim().length > 0;
  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    const err = await onSubmit({ kind, name: name.trim(), body });
    setBusy(false);
    if (err) setError(err);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing && (e.target as HTMLElement).tagName === "INPUT") {
      e.preventDefault();
      void submit();
    }
    if (e.key === "Escape" && onCancel) {
      e.stopPropagation();
      onCancel();
    }
  };

  return (
    <div role="group" aria-label={submitLabel} className="space-y-3 border border-border bg-surface-2 p-3" onKeyDown={onKey}>
      {error && <Notice tone="error">{t(`errors.${error}`, { max: SNIPPET_LIMITS.perUser })}</Notice>}
      <div className="grid gap-1.5">
        <Label htmlFor={`${uid}-kind`}>{t("kind")}</Label>
        <Select id={`${uid}-kind`} value={kind} onChange={(e) => setKind(e.target.value as SnippetKind)}>
          <option value="snippet">{t("kindSnippet")}</option>
          <option value="hashtags">{t("kindHashtags")}</option>
        </Select>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${uid}-name`}>{t("name")}</Label>
        <Input ref={nameRef} id={`${uid}-name`} value={name} maxLength={SNIPPET_LIMITS.nameMax} placeholder={t("namePlaceholder")} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${uid}-body`}>{kind === "hashtags" ? t("bodyHashtags") : t("body")}</Label>
        <Textarea id={`${uid}-body`} rows={4} className="min-h-20" value={body} maxLength={SNIPPET_LIMITS.bodyMax} placeholder={kind === "hashtags" ? t("bodyHashtagsPlaceholder") : t("bodyPlaceholder")} onChange={(e) => setBody(e.target.value)} />
        <p className="type-meta tabular">{body.length} / {SNIPPET_LIMITS.bodyMax}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={!valid || busy} onClick={() => void submit()}>
          {busy && <Loader2 aria-hidden className="motion-safe:animate-spin" />} {submitLabel}
        </Button>
        {onCancel && <Button type="button" size="sm" variant="outline" onClick={onCancel}>{t("cancel")}</Button>}
      </div>
    </div>
  );
}

function Row({ s, onPick, picking }: { s: Snippet; onPick?: (s: Snippet) => void; picking: boolean }) {
  const t = useTranslations("snippets");
  const api = useSnippets()!;
  const [mode, setMode] = useState<"view" | "edit" | "confirm">("view");
  const [error, setError] = useState<SnippetErrorCode | null>(null);
  const [busy, setBusy] = useState(false);

  if (mode === "edit") {
    return (
      <li>
        <SnippetForm
          initial={{ kind: s.kind, name: s.name, body: s.body }}
          submitLabel={t("saveChanges")}
          onCancel={() => setMode("view")}
          onSubmit={async (input) => {
            const err = await api.update(s.id, input);
            if (!err) setMode("view");
            return err;
          }}
        />
      </li>
    );
  }
  const Icon = s.kind === "hashtags" ? Hash : TextQuote;
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-sm font-medium"><Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /><span className="truncate">{s.name}</span></span>
      <span className="line-clamp-2 text-xs break-words whitespace-pre-wrap text-muted-foreground">{s.body}</span>
    </>
  );
  return (
    <li className="flex items-start gap-1 py-1">
      {picking ? (
        <button type="button" onClick={() => onPick?.(s)} aria-label={t("insertNamed", { name: s.name })} className="grid min-w-0 flex-1 cursor-pointer gap-0.5 rounded-md px-2 py-1.5 text-left outline-none transition-colors duration-150 hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring">
          {body}
        </button>
      ) : (
        <div className="grid min-w-0 flex-1 gap-0.5 px-2 py-1.5">{body}</div>
      )}
      {mode === "confirm" ? (
        <div role="alert" className="flex shrink-0 flex-col items-end gap-1 py-1">
          <p className="text-xs">{t("deleteConfirm", { name: s.name })}</p>
          {error && <p className="text-xs text-danger">{t(`errors.${error}`, { max: SNIPPET_LIMITS.perUser })}</p>}
          <div className="flex gap-1">
            <Button type="button" size="xs" variant="destructive" disabled={busy} onClick={async () => { setBusy(true); const err = await api.remove(s.id); setBusy(false); if (err) setError(err); }}>{t("delete")}</Button>
            <Button type="button" size="xs" variant="outline" autoFocus onClick={() => { setMode("view"); setError(null); }}>{t("cancel")}</Button>
          </div>
        </div>
      ) : (
        <div className="flex shrink-0">
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t("editNamed", { name: s.name })} onClick={() => setMode("edit")}><Pencil aria-hidden /></Button>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t("deleteNamed", { name: s.name })} onClick={() => setMode("confirm")}><Trash2 aria-hidden /></Button>
        </div>
      )}
    </li>
  );
}

/**
 * Search + two tabs (Snippets / Hashtag groups) + the list. With `onPick` a click inserts; without it the list is for
 * managing only (Settings). Must be inside <SnippetsProvider>.
 */
export function SnippetList({ onPick, className }: { onPick?: (s: Snippet) => void; className?: string }) {
  const t = useTranslations("snippets");
  const api = useSnippets()!;
  const uid = useId();
  const [tab, setTab] = useState<SnippetKind>("snippet");
  const [query, setQuery] = useState("");
  const { load } = api;
  useEffect(() => {
    load();
  }, [load]);

  const ofKind = api.items.filter((s) => s.kind === tab);
  const shown = searchSnippets(ofKind, query);
  const tabs: { kind: SnippetKind; label: string }[] = [{ kind: "snippet", label: t("tabSnippets") }, { kind: "hashtags", label: t("tabHashtags") }];
  const onTabKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const next: SnippetKind = tab === "snippet" ? "hashtags" : "snippet";
      setTab(next);
      document.getElementById(`${uid}-tab-${next}`)?.focus();
    }
  };

  return (
    <div className={cn("flex min-h-0 flex-col gap-3", className)}>
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" aria-label={t("search")} placeholder={t("search")} className="pl-9" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
      </div>
      <div role="tablist" aria-label={t("tabsLabel")} className="flex border-b border-border" onKeyDown={onTabKey}>
        {tabs.map((x) => (
          <button
            key={x.kind}
            id={`${uid}-tab-${x.kind}`}
            type="button"
            role="tab"
            aria-selected={tab === x.kind}
            aria-controls={`${uid}-panel`}
            tabIndex={tab === x.kind ? 0 : -1}
            onClick={() => setTab(x.kind)}
            className={cn("-mb-px cursor-pointer border-b-2 px-3 py-2 text-sm outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring", tab === x.kind ? "border-foreground font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {x.label} <span className="tabular text-xs text-muted-foreground">{api.items.filter((s) => s.kind === x.kind).length}</span>
          </button>
        ))}
      </div>
      <div id={`${uid}-panel`} role="tabpanel" aria-labelledby={`${uid}-tab-${tab}`} className="min-h-0 overflow-y-auto">
        {api.status === "loading" || api.status === "idle" ? (
          <p className="flex items-center gap-2 py-3 text-sm text-muted-foreground"><Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> {t("loading")}</p>
        ) : api.status === "error" ? (
          <div className="space-y-2 py-2">
            <Notice tone="error">{t("errors.failed")}</Notice>
            <Button type="button" size="sm" variant="outline" onClick={api.load}>{t("retry")}</Button>
          </div>
        ) : ofKind.length === 0 ? (
          <div className="space-y-1 py-3 text-sm">
            <p className="font-medium">{tab === "snippet" ? t("emptySnippetsTitle") : t("emptyHashtagsTitle")}</p>
            <p className="text-muted-foreground">{tab === "snippet" ? t("emptySnippetsHint") : t("emptyHashtagsHint")}</p>
          </div>
        ) : shown.length === 0 ? (
          <p className="py-3 text-sm text-muted-foreground" role="status">{t("noMatches")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {shown.map((s) => <Row key={s.id} s={s} onPick={onPick} picking={!!onPick} />)}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Settings: the list above plus a "New snippet" form. */
export function SnippetManager() {
  const t = useTranslations("snippets");
  const api = useSnippets()!;
  const [adding, setAdding] = useState(false);
  return (
    <div className="max-w-2xl space-y-4">
      <p className="type-meta">{t("limitHint", { count: api.items.length, max: SNIPPET_LIMITS.perUser })}</p>
      {adding ? (
        <SnippetForm
          initial={{ kind: "snippet", name: "", body: "" }}
          submitLabel={t("create")}
          onCancel={() => setAdding(false)}
          onSubmit={async (input) => {
            const err = await api.create(input);
            if (!err) setAdding(false);
            return err;
          }}
        />
      ) : (
        <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}><Plus aria-hidden /> {t("new")}</Button>
      )}
      <SnippetList className="max-h-[32rem]" />
    </div>
  );
}
