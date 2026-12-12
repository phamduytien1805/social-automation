/**
 * Tiny, dependency-free language detection for the AI caption assistant. It only answers the question
 * "is this clearly Vietnamese / clearly English?"; everything else (short text, no diacritics, other scripts) is null
 * ("unknown"), so callers can fall back to a default instead of guessing. To add a language, add a code to
 * `LANGUAGES`, a name to `LANGUAGE_NAME` and a detector to `DETECTORS`.
 */

export const LANGUAGES = ["vi", "en"] as const;
export type LanguageCode = (typeof LANGUAGES)[number];

/** English names, used inside prompts. */
export const LANGUAGE_NAME: Record<LanguageCode, string> = { vi: "Vietnamese (tiếng Việt)", en: "English" };

/** The owner's setting: a fixed language, or follow the language of the text. */
export const AI_LANGUAGE_SETTINGS = ["auto", "vi", "en"] as const;
export type AiLanguageSetting = (typeof AI_LANGUAGE_SETTINGS)[number];
export const DEFAULT_AI_LANGUAGE_SETTING: AiLanguageSetting = "auto";
/** Used when the setting is "auto" and the text language is unknown. The owner writes Vietnamese. */
export const FALLBACK_LANGUAGE: LanguageCode = "vi";
export const LANGUAGE_SETTING_LABEL: Record<AiLanguageSetting, string> = { auto: "Auto (same as my text)", vi: "Tiếng Việt", en: "English" };

export const isLanguageSetting = (v: unknown): v is AiLanguageSetting => typeof v === "string" && (AI_LANGUAGE_SETTINGS as readonly string[]).includes(v);

const URL_RE = /(?:https?:\/\/|www\.)\S+/gi;
const MENTION_RE = /@[\p{L}\p{N}_.]+/gu;
const HASHTAG_RE = /#[\p{L}\p{N}_]+/gu;

/** Vietnamese-only letters: ă ơ ư đ and everything in Latin Extended Additional (ạ ả ấ ầ ẩ ẫ ậ ẹ ẻ ẽ ế ... ỵ ỷ ỹ). */
const VI_EXCLUSIVE = /[ăơưđẠ-ỹ]/gi;
/** Letters Vietnamese uses a lot but other languages (French, Spanish, Portuguese) share. Weak evidence only. */
const VI_SHARED = /[âêôàáãèéìíòóõùúý]/gi;

function detectVietnamese(text: string): boolean {
  const e = text.match(VI_EXCLUSIVE)?.length ?? 0;
  const w = text.match(VI_SHARED)?.length ?? 0;
  return e >= 2 || (e >= 1 && e + w >= 3);
}

const EN_STOPWORDS = new Set(
  "the and of is are was you your for with this that we our it its in on at be will from have has can not just new my they their there what when how all about out up more one get now join".split(" "),
);
const MIN_EN_LETTERS = 20;

function detectEnglish(text: string): boolean {
  if (/[^\p{Script=Latin}\p{N}\p{P}\p{S}\p{Z}\p{M}\p{C}]/u.test(text)) return false; // other scripts (CJK, Cyrillic...)
  if (text.match(VI_EXCLUSIVE)) return false;
  const words = text.toLowerCase().match(/[a-z']+/g) ?? [];
  const letters = words.join("").length;
  if (letters < MIN_EN_LETTERS || words.length < 5) return false;
  const hits = new Set(words.filter((w) => EN_STOPWORDS.has(w)));
  const hitCount = words.filter((w) => EN_STOPWORDS.has(w)).length;
  return hits.size >= 3 && hitCount / words.length >= 0.2;
}

const DETECTORS: [LanguageCode, (text: string) => boolean][] = [
  ["vi", detectVietnamese],
  ["en", detectEnglish],
];

function detectIn(text: string): LanguageCode | null {
  for (const [code, test] of DETECTORS) if (test(text)) return code;
  return null;
}

/**
 * Detects the language of caption text. URLs and @mentions are ignored; hashtags are only used when the rest of the text
 * says nothing (so an English caption with one Vietnamese hashtag stays English/unknown). Returns null when unsure.
 */
export function detectLanguage(input: string): LanguageCode | null {
  const text = input.normalize("NFC");
  const body = text.replace(URL_RE, " ").replace(MENTION_RE, " ");
  const tags = (body.match(HASHTAG_RE) ?? []).map((t) => t.slice(1)).join(" ");
  const prose = body.replace(HASHTAG_RE, " ");
  return detectIn(prose) ?? (tags ? detectIn(tags) : null);
}

/** Explicit setting wins; "auto" follows the detected language of `text`, falling back to Vietnamese. */
export function resolveOutputLanguage(setting: AiLanguageSetting | undefined, text: string): LanguageCode {
  if (setting === "vi" || setting === "en") return setting;
  return detectLanguage(text) ?? FALLBACK_LANGUAGE;
}
