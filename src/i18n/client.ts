"use client";

import { useCallback } from "react";
import { useLocale, useTranslations } from "next-intl";
import { INTL_LOCALE, type Locale } from "./config";
import { translateServerMessage } from "./server-messages";

/** Client twin of getServerMessage(): translates English service/validator messages for display. */
export function useServerMessage(): (text: string) => string {
  const t = useTranslations("msg");
  return useCallback((text: string) => translateServerMessage((key, values) => t(key, values), text), [t]);
}

/** The Intl tag (en-US / vi-VN) for the current locale. */
export function useIntlLocale(): string {
  return INTL_LOCALE[useLocale() as Locale];
}
