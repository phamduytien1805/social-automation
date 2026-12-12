// Test stand-in for `next-intl/server` (which needs a Next.js request): always English.
import { createTranslator } from "next-intl";
import messages from "../../messages/en.json";

export async function getTranslations(arg?: string | { namespace?: string }) {
  const namespace = typeof arg === "string" ? arg : arg?.namespace;
  return createTranslator({ locale: "en", messages, namespace } as never);
}
export async function getLocale() {
  return "en";
}
export async function getFormatter() {
  const { createFormatter } = await import("next-intl");
  return createFormatter({ locale: "en" });
}
