"use client";

import { useTranslations } from "next-intl";
import { Section } from "@/components/section";
import type { Snippet } from "@/lib/snippets";
import { SnippetManager } from "../posts/snippet-panel";
import { SnippetsProvider } from "../posts/snippets-context";

/** Settings > Snippets: the same list/edit/delete components as the composer popover, plus "New snippet". */
export function SnippetsSection({ initial }: { initial: Snippet[] }) {
  const t = useTranslations("snippets");
  return (
    <Section eyebrow={t("settingsEyebrow")} title={t("settingsTitle")} description={t("settingsHint")}>
      <SnippetsProvider initial={initial}>
        <SnippetManager />
      </SnippetsProvider>
    </Section>
  );
}
