import { describe, expect, it, vi } from "vitest";
import { createTranslator } from "next-intl";
import en from "../../messages/en.json";
import vi_ from "../../messages/vi.json";
import { fromAcceptLanguage, negotiateLocale, isLocale, LOCALE_COOKIE } from "@/i18n/config";
import { SERVER_MESSAGE_RULES, translateServerMessage } from "@/i18n/server-messages";

const set = vi.fn();
vi.mock("next/headers", () => ({ cookies: async () => ({ set }) }));

function flatten(o: unknown, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object") Object.assign(out, flatten(v, key));
    else out[key] = String(v);
  }
  return out;
}

describe("locale negotiation", () => {
  it("prefers the cookie over Accept-Language", () => {
    expect(negotiateLocale("en", "vi-VN,vi;q=0.9")).toBe("en");
    expect(negotiateLocale("vi", "en-US")).toBe("vi");
  });
  it("falls back to Accept-Language, then the default", () => {
    expect(negotiateLocale(undefined, "vi-VN,vi;q=0.9,en;q=0.8")).toBe("vi");
    expect(negotiateLocale("fr", "vi")).toBe("vi");
    expect(negotiateLocale(undefined, "fr-FR")).toBe("en");
    expect(negotiateLocale(undefined, null)).toBe("en");
  });
  it("respects q-values", () => {
    expect(fromAcceptLanguage("en;q=0.5,vi;q=0.9")).toBe("vi");
    expect(fromAcceptLanguage("vi;q=0.2,en;q=0.9")).toBe("en");
  });
  it("validates locales", () => {
    expect(isLocale("vi")).toBe(true);
    expect(isLocale("de")).toBe(false);
  });
});

describe("setLocale action", () => {
  it("sets the cookie for a valid locale and rejects others", async () => {
    const { setLocale } = await import("@/i18n/actions");
    expect(await setLocale("vi")).toEqual({ ok: true });
    expect(set).toHaveBeenCalledWith(LOCALE_COOKIE, "vi", expect.objectContaining({ path: "/" }));
    set.mockClear();
    expect(await setLocale("xx")).toEqual({ ok: false });
    expect(set).not.toHaveBeenCalled();
  });
});

describe("message catalogs", () => {
  const a = flatten(en);
  const b = flatten(vi_);
  it("have identical key sets", () => {
    expect(Object.keys(b).sort()).toEqual(Object.keys(a).sort());
  });
  it("have no empty values", () => {
    for (const [k, v] of [...Object.entries(a), ...Object.entries(b)]) expect(v.trim(), k).not.toBe("");
  });
  it("use the same ICU placeholders", () => {
    const names = (s: string) => /select|plural/.test(s) ? [] : [...s.matchAll(/\{(\w+)\s*[,}]/g)].map((m) => m[1]);
    for (const k of Object.keys(a)) if (!/select|plural/.test(a[k] + b[k])) for (const n of names(a[k])) expect(names(b[k]), `${k}:${n}`).toContain(n);
  });
});

describe("server message rules", () => {
  const tr = (messages: object, locale: string) => {
    const t = createTranslator({ locale, messages, namespace: "msg" } as never) as unknown as (k: string, v?: Record<string, string | number>) => string;
    return (k: string, v?: Record<string, string | number>) => t(k, v);
  };
  it("translate every example in vi and keep en text", () => {
    const tEn = tr(en, "en");
    const tVi = tr(vi_, "vi");
    for (const [key, , example] of SERVER_MESSAGE_RULES) {
      expect(flatten(en)[`msg.${key}`], key).toBeDefined();
      expect(flatten(vi_)[`msg.${key}`], key).toBeDefined();
      expect(translateServerMessage(tVi, example), example).not.toBe(example);
      expect(translateServerMessage(tEn, example).replace(/\.$/, ""), example).toBe(example.replace(/\.$/, ""));
    }
  });
  it("passes unknown text through", () => {
    expect(translateServerMessage(tr(vi_, "vi"), "Graph API exploded")).toBe("Graph API exploded");
  });
});
