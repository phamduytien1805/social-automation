import { getLocale, getTranslations } from "next-intl/server";
import { INTL_LOCALE, type Locale } from "./config";
import { translateServerMessage } from "./server-messages";

/** (text) => text translated into the request locale; for English messages returned by services/validators. */
export async function getServerMessage(): Promise<(text: string) => string> {
  const t = await getTranslations("msg");
  return (text) => translateServerMessage((key, values) => t(key, values), text);
}

/** The Intl tag (en-US / vi-VN) for the request locale. */
export async function getIntlLocale(): Promise<string> {
  return INTL_LOCALE[(await getLocale()) as Locale];
}
