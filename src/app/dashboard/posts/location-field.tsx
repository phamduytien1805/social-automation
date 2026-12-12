"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Loader2, MapPin, X } from "lucide-react";
import { Notice } from "@/components/notice";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { locationAvailability, moveActive, placeSubtitle, storedLocationName, type Location, type LocationPlatform, type PlaceOption } from "@/lib/location";

type Status =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ok"; places: PlaceOption[] }
  | { kind: "error"; reason: string };

const ERROR_TEXT: Record<string, string> = {
  unavailable: "Location search is unavailable right now. Try again in a moment.",
  rate_limited: "Too many searches. Wait a minute and try again.",
  not_configured: "Location search is not configured.",
  invalid_query: "Type 2 to 80 characters.",
  unauthorized: "Your session expired. Reload the page.",
};

/**
 * Location combobox (ARIA 1.2 combobox with a listbox popup). Posts two hidden fields, location_id and location_name.
 * Enter selects the active option and never submits the form; Esc closes; the input keeps focus (aria-activedescendant).
 * Search is debounced 300 ms and aborts the previous request.
 */
export function LocationField({
  value,
  onChange,
  platforms,
  media,
  facebookAccountId,
}: {
  value: Location | null;
  onChange: (v: Location | null) => void;
  platforms: LocationPlatform[];
  media: { type: string }[];
  /** A selected Facebook Page (its token is tried first for the search). */
  facebookAccountId?: string;
}) {
  const uid = useId();
  const inputId = `${uid}-input`;
  const listId = `${uid}-list`;
  const hintId = `${uid}-hint`;
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abort = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    abort.current?.abort();
  }, []);

  const places = status.kind === "ok" ? status.places : [];
  const optionId = (i: number) => `${uid}-opt-${i}`;

  const run = (q: string) => {
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    const params = new URLSearchParams({ q });
    if (facebookAccountId) params.set("account", facebookAccountId);
    fetch(`/api/places/search?${params}`, { signal: ctl.signal, headers: { Accept: "application/json" } })
      .then(async (r) => {
        const body = (await r.json().catch(() => ({}))) as { places?: PlaceOption[]; error?: string };
        if (ctl.signal.aborted) return;
        if (r.ok && Array.isArray(body.places)) {
          setStatus({ kind: "ok", places: body.places });
          setActive(-1);
        } else setStatus({ kind: "error", reason: body.error ?? "unavailable" });
      })
      .catch((e: unknown) => {
        if (ctl.signal.aborted || (e instanceof DOMException && e.name === "AbortError")) return;
        setStatus({ kind: "error", reason: "unavailable" });
      });
  };

  const onInput = (text: string) => {
    setQuery(text);
    setOpen(true);
    if (timer.current) clearTimeout(timer.current);
    abort.current?.abort();
    const q = text.trim();
    if (q.length < 2) {
      setStatus({ kind: "idle" });
      setActive(-1);
      return;
    }
    setStatus({ kind: "loading" });
    timer.current = setTimeout(() => run(q.slice(0, 80)), 300);
  };

  const select = (p: PlaceOption) => {
    onChange({ id: p.id, name: storedLocationName(p) });
    setQuery("");
    setStatus({ kind: "idle" });
    setOpen(false);
    setActive(-1);
  };

  const clear = () => {
    onChange(null);
    // Return focus to the search box once it is back in the DOM.
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const listVisible = open && query.trim().length >= 2;
  const avail = locationAvailability(platforms, media);

  return (
    <div className="space-y-2">
      <Label htmlFor={inputId}>Location <span className="font-normal text-muted-foreground">(optional)</span></Label>
      <input type="hidden" name="location_id" value={value?.id ?? ""} />
      <input type="hidden" name="location_name" value={value?.name ?? ""} />

      {value ? (
        <div className="flex max-w-xl items-center gap-2 border border-input bg-surface-2 py-1 pr-1 pl-3 text-sm">
          <MapPin aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 break-words">{value.name}</span>
          <button type="button" onClick={clear} aria-label={`Remove location ${value.name}`} className="flex size-8 shrink-0 items-center justify-center rounded-sm transition-colors duration-150 hover:bg-background focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <X aria-hidden className="size-4" />
          </button>
        </div>
      ) : (
        <div className="relative max-w-xl">
          <MapPin aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={inputRef}
            id={inputId}
            role="combobox"
            aria-expanded={listVisible}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={listVisible && active >= 0 ? optionId(active) : undefined}
            aria-describedby={hintId}
            autoComplete="off"
            maxLength={80}
            placeholder="Search a place, e.g. Ho Chi Minh City"
            className="pl-9"
            value={query}
            onChange={(e) => onInput(e.target.value)}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                if (open) {
                  e.preventDefault();
                  e.stopPropagation();
                  setOpen(false);
                  setActive(-1);
                }
              } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setOpen(true);
                setActive((a) => moveActive(a, e.key as "ArrowDown" | "ArrowUp", places.length));
              } else if (e.key === "Home" || e.key === "End") {
                if (listVisible && places.length) {
                  e.preventDefault();
                  setActive(moveActive(active, e.key, places.length));
                }
              } else if (e.key === "Enter") {
                e.preventDefault(); // never submit the composer from the search box
                if (listVisible && active >= 0 && places[active]) select(places[active]);
              }
            }}
          />
          {listVisible && (
            <ul id={listId} role="listbox" aria-label="Places" className="absolute z-20 mt-1 max-h-72 w-full overflow-auto border border-input bg-background">
              {status.kind === "ok" && places.map((p, i) => (
                <li
                  key={p.id}
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => select(p)}
                  onMouseMove={() => setActive(i)}
                  className={`cursor-pointer border-b border-border px-3 py-2 text-sm last:border-b-0 ${i === active ? "bg-surface-2" : ""}`}
                >
                  <span className="block font-medium">{p.name}</span>
                  {(placeSubtitle(p) || p.street) && <span className="type-meta block">{[p.street, placeSubtitle(p)].filter(Boolean).join(" · ")}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {!value && (
        <div id={hintId} role="status" aria-live="polite" className="type-meta max-w-xl">
          {status.kind === "loading" && <span className="flex items-center gap-1.5"><Loader2 aria-hidden className="size-3.5 animate-spin" /> Searching…</span>}
          {status.kind === "ok" && (places.length === 0 ? "No places found. Try another spelling or a nearby city." : `${places.length} place${places.length === 1 ? "" : "s"} found. Use the arrow keys, then Enter.`)}
          {status.kind === "idle" && "Type at least 2 characters to search Facebook places."}
        </div>
      )}
      {!value && status.kind === "error" && (
        <Notice tone={status.reason === "reconnect" ? "info" : "error"} className="max-w-xl">
          {status.reason === "reconnect" ? (
            <>Reconnect Facebook to enable location search. <Link href="/dashboard/social-accounts" className="font-medium underline underline-offset-4">Open Accounts</Link></>
          ) : (ERROR_TEXT[status.reason] ?? ERROR_TEXT.unavailable)}
        </Notice>
      )}

      {value && platforms.length > 0 && <p className="type-meta">{avail.text}</p>}
      {value && platforms.length === 0 && <p className="type-meta">Select accounts to see where the location is tagged.</p>}
    </div>
  );
}
