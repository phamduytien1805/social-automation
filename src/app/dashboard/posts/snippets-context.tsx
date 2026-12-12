"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { sortSnippets, type Snippet, type SnippetErrorCode, type SnippetInput } from "@/lib/snippets";
import type { TagSuggestions } from "./snippet-actions";
import { createSnippetAction, deleteSnippetAction, getTagSuggestionsAction, listSnippetsAction, markSnippetUsedAction, updateSnippetAction } from "./snippet-actions";

type Status = "idle" | "loading" | "ready" | "error";

interface SnippetsApi {
  items: Snippet[];
  status: Status;
  /** Load once (no-op when already loaded or loading). */
  load: () => void;
  create: (input: SnippetInput) => Promise<SnippetErrorCode | null>;
  update: (id: string, input: SnippetInput) => Promise<SnippetErrorCode | null>;
  remove: (id: string) => Promise<SnippetErrorCode | null>;
  /** Fire and forget: bumps use_count/last_used_at (moves the item to the top of the list straight away). */
  markUsed: (id: string) => void;
  /** Hashtags and mentions from the user's history, loaded on first use and cached for the session. */
  tags: TagSuggestions | null;
  loadTags: () => void;
}

const Ctx = createContext<SnippetsApi | null>(null);

export function useSnippets(): SnippetsApi | null {
  return useContext(Ctx);
}

/** Per-session cache of the user's snippets and tag suggestions (composer and Settings share it). */
export function SnippetsProvider({ initial, children }: { initial?: Snippet[]; children: React.ReactNode }) {
  const [items, setItems] = useState<Snippet[]>(() => sortSnippets(initial ?? []));
  const [status, setStatus] = useState<Status>(initial ? "ready" : "idle");
  const [tags, setTags] = useState<TagSuggestions | null>(null);
  const loading = useRef(initial ? true : false);
  const tagsLoading = useRef(false);

  const load = useCallback(() => {
    if (loading.current) return;
    loading.current = true;
    setStatus("loading");
    listSnippetsAction()
      .then((r) => {
        if (r.ok) {
          setItems(r.data);
          setStatus("ready");
        } else {
          loading.current = false;
          setStatus("error");
        }
      })
      .catch(() => {
        loading.current = false;
        setStatus("error");
      });
  }, []);

  const loadTags = useCallback(() => {
    if (tagsLoading.current) return;
    tagsLoading.current = true;
    getTagSuggestionsAction()
      .then((r) => {
        if (r.ok) setTags(r.data);
        else tagsLoading.current = false; // try again on the next # or @
      })
      .catch(() => {
        tagsLoading.current = false;
      });
  }, []);

  const api = useMemo<SnippetsApi>(
    () => ({
      items,
      status,
      load,
      tags,
      loadTags,
      create: async (input) => {
        const r = await createSnippetAction(input).catch(() => null);
        if (!r) return "failed";
        if (!r.ok) return r.error;
        setItems((l) => sortSnippets([r.data, ...l]));
        return null;
      },
      update: async (id, input) => {
        const r = await updateSnippetAction(id, input).catch(() => null);
        if (!r) return "failed";
        if (!r.ok) return r.error;
        setItems((l) => sortSnippets(l.map((s) => (s.id === id ? r.data : s))));
        return null;
      },
      remove: async (id) => {
        const r = await deleteSnippetAction(id).catch(() => null);
        if (!r) return "failed";
        if (!r.ok) return r.error;
        setItems((l) => l.filter((s) => s.id !== id));
        return null;
      },
      markUsed: (id) => {
        setItems((l) => sortSnippets(l.map((s) => (s.id === id ? { ...s, useCount: s.useCount + 1, lastUsedAt: new Date().toISOString() } : s))));
        void markSnippetUsedAction(id).catch(() => {});
      },
    }),
    [items, status, load, tags, loadTags],
  );
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}
