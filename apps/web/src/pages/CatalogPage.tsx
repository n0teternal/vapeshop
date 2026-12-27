import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, BadgePercent, Check, Gift, Heart } from "lucide-react";
import { Link } from "react-router-dom";
import { trackProductEvent } from "../analytics/productAnalytics";
import { useCustomerAuth } from "../auth/CustomerAuthProvider";
import { useTelegram } from "../telegram/TelegramProvider";
import { ProductImagePreview } from "../components/ProductImagePreview";
import { VVO_ENABLED } from "../config";
import { PRODUCTS } from "../data/products";
import { useAppState } from "../state/AppStateProvider";
import { isSupabaseConfigured } from "../supabase/client";
import {
  fetchCatalog,
  type CatalogItem,
  type CatalogData,
  type PromoCatalogItem,
  SupabaseQueryError,
} from "../supabase/catalog";
import { fetchProductRecommendations } from "../supabase/recommendations";
import { buildImageCandidates } from "../utils/imageCandidates";
import { playUiSound } from "../utils/uiSound";

const CATALOG_INITIAL_RENDER_COUNT = 24;
const CATALOG_RENDER_STEP = 20;
const CATALOG_IMAGE_PREFETCH_AHEAD = 12;
const TOBACCO_LABEL = "\u0422\u0430\u0431\u0430\u043a";
const CARTRIDGE_LABEL =
  "\u0421\u043c\u0435\u043d\u043d\u044b\u0435 \u043a\u0430\u0440\u0442\u0440\u0438\u0434\u0436\u0438 \u0438 \u0438\u0441\u043f\u0430\u0440\u0438\u0442\u0435\u043b\u0438";

function formatPriceRub(value: number): string {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    maximumFractionDigits: 0,
  }).format(value);
}

function FullscreenGate({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-md rounded-2xl border border-border/70 bg-card/90 p-6 shadow-sm">
        <div className="text-lg font-semibold">{title}</div>
        {description ? (
          <div className="mt-2 text-sm text-muted-foreground">{description}</div>
        ) : null}
        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}

function CatalogSkeleton({ count }: { count: number }) {
  return (
    <div className="grid grid-cols-2 auto-rows-fr gap-3 md:grid-cols-3 md:gap-4 lg:grid-cols-4 xl:gap-5 2xl:grid-cols-5">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={`sk-${idx}`}
          className="flex h-full flex-col overflow-hidden rounded-[1.35rem] border border-white/[0.08] bg-card/75 shadow-[0_14px_30px_-24px_rgba(3,10,24,0.9)]"
        >
          <div className="aspect-[4/5] animate-pulse bg-muted/60" />
          <div className="flex flex-1 flex-col space-y-2 p-3.5">
            <div className="h-4 w-3/4 animate-pulse rounded bg-muted/60" />
            <div className="h-4 w-1/2 animate-pulse rounded bg-muted/60" />
            <div className="mt-auto h-8 w-2/5 animate-pulse rounded-lg bg-muted/60" />
          </div>
        </div>
      ))}
    </div>
  );
}

function formatCategoryLabel(categorySlug: string): string {
  const normalized = normalizeCatalogCategoryId(categorySlug) ?? categorySlug.trim().toLowerCase();
  if (normalized === "tobacco") return TOBACCO_LABEL;
  if (normalized === "cartridge") return CARTRIDGE_LABEL;

  const ruLabelsBySlug: Record<string, string> = {
    other: "Прочее",
    liquid: "Жидкости",
    disposable: "Одноразки",
    pod: "Pod",
    tobacco: "РўР°Р±Р°Рє",
    cartridge: "Картриджи",
  };
  const mapped = ruLabelsBySlug[normalized];
  if (mapped) return mapped;

  const words = normalized.split(/[_-]+/g).filter((x) => x.length > 0);
  if (words.length === 0) return "Прочее";

  return words
    .map((word) => word.slice(0, 1).toUpperCase() + word.slice(1))
    .join(" ");
}

export type CatalogFilterCategoryId = "liquid" | "disposable" | "pod" | "cartridge" | "tobacco";

const CATALOG_FILTER_CATEGORIES: Array<{ id: CatalogFilterCategoryId; label: string }> = [
  { id: "liquid", label: "Жидкости" },
  { id: "disposable", label: "Одноразки" },
  { id: "pod", label: "Pod" },
  { id: "tobacco", label: "РўР°Р±Р°Рє" },
  { id: "cartridge", label: "Картриджи" },
];

export const CATALOG_FILTER_CATEGORIES_UI: Array<{ id: CatalogFilterCategoryId; label: string }> =
  CATALOG_FILTER_CATEGORIES.map((category) =>
    category.id === "tobacco"
      ? { ...category, label: TOBACCO_LABEL }
      : category.id === "cartridge"
        ? { ...category, label: CARTRIDGE_LABEL }
        : category,
  );

export function normalizeCatalogCategoryId(value: string): CatalogFilterCategoryId | null {
  const normalized = value.trim().toLowerCase();

  if (
    normalized === "liquid" ||
    normalized === "liquids" ||
    normalized === "жидкость" ||
    normalized === "жидкости"
  ) {
    return "liquid";
  }

  if (
    normalized === "disposable" ||
    normalized === "disposables" ||
    normalized === "одноразка" ||
    normalized === "одноразки"
  ) {
    return "disposable";
  }

  if (
    normalized === "pod" ||
    normalized === "pods" ||
    normalized === "pod-system" ||
    normalized === "pod_system" ||
    normalized === "podsystem"
  ) {
    return "pod";
  }

  if (
    normalized === "cartridge" ||
    normalized === "cartridges" ||
    normalized === "картридж" ||
    normalized === "картриджи" ||
    normalized === "испаритель" ||
    normalized === "испарители"
  ) {
    return "cartridge";
  }

  if (
    normalized === "tobacco" ||
    normalized === "tabacco" ||
    normalized === "С‚Р°Р±Р°Рє" ||
    normalized === "snus" ||
    normalized === "СЃРЅСЋСЃ"
  ) {
    return "tobacco";
  }

  return null;
}

function normalizeSearchText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replaceAll(/\p{M}+/gu, "")
    .replaceAll("ё", "е")
    .replaceAll(/[^\p{L}\p{N}\s]+/gu, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
}

const SEARCH_CYRILLIC_TO_LATIN_MAP: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "e",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "h",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
};

const EN_TO_RU_KEYBOARD_MAP: Record<string, string> = {
  q: "й",
  w: "ц",
  e: "у",
  r: "к",
  t: "е",
  y: "н",
  u: "г",
  i: "ш",
  o: "щ",
  p: "з",
  a: "ф",
  s: "ы",
  d: "в",
  f: "а",
  g: "п",
  h: "р",
  j: "о",
  k: "л",
  l: "д",
  z: "я",
  x: "ч",
  c: "с",
  v: "м",
  b: "и",
  n: "т",
  m: "ь",
};

const RU_TO_EN_KEYBOARD_MAP = Object.fromEntries(
  Object.entries(EN_TO_RU_KEYBOARD_MAP).map(([left, right]) => [right, left]),
) as Record<string, string>;

const MANUFACTURER_SYNONYM_GROUPS = [
  ["CATSWILL", "catswill", "кэтсвилл", "кэтсвил", "кетсвилл"],
  ["D.L.T.A.", "dlta", "d l t a", "длта", "д л т а"],
  ["DUAL EXTREME", "dual", "dual extreme", "дуал", "дуал экстрим", "дуал экстрем"],
  ["Elf Bar", "elf", "elf bar", "эльф", "эльф бар"],
  ["FEDRS", "fedrs", "федрс"],
  ["Fummo", "fummo", "фуммо"],
  ["Geekvape", "aegis", "geek", "geek vape", "geekvape", "эгис", "эйгис", "гик", "гиквейп", "гик вейп"],
  ["HQD", "hqd", "хкд", "ашкьюди"],
  ["Lost Mary", "lost mary", "лост мэри", "лост мари", "лостмери", "лостмэри"],
  ["ODENS", "odens", "оденс"],
  ["OGGO", "oggo", "огго"],
  ["Podonki", "podonki", "подонки"],
  ["Puffmi", "puffmi", "пуффми", "паффми"],
  ["RnM", "rnm", "рнм", "эрэнэм"],
  ["SMOANT", "pasito", "smoant", "пасито", "смоант"],
  ["Vozol", "vozol", "возол"],
  ["WAKA", "waka", "вака"],
  ["XROS", "xros", "иксрос", "ксрос"],
  ["ГРЕХ", "greh", "грех"],
] as const;

const CATEGORY_SEARCH_TERMS: Record<string, string[]> = {
  liquid: ["liquid", "liquids", "juice", "жидкость", "жидкости", "жижа", "жижи"],
  disposable: ["disposable", "disposables", "одноразка", "одноразки", "одноразовый", "одноразовые"],
  pod: ["pod", "pods", "pod system", "под", "поды", "подик", "подики"],
  tobacco: ["tobacco", "tabacco", "snus", "pouch", "pouches", "табак", "снюс", "пауч", "паучи"],
  cartridge: ["cartridge", "cartridges", "coil", "coils", "картридж", "картриджи", "испаритель", "испарители"],
};

function transliterateSearchText(value: string): string {
  const normalized = normalizeSearchText(value);
  if (normalized.length === 0) return "";

  let result = "";
  for (const char of normalized) {
    result += SEARCH_CYRILLIC_TO_LATIN_MAP[char] ?? char;
  }

  return normalizeSearchText(result);
}

function buildPhoneticSearchText(value: string): string {
  const latin = transliterateSearchText(value);
  if (latin.length === 0) return "";

  return latin
    .replaceAll("shch", "sch")
    .replaceAll("zh", "j")
    .replaceAll("kh", "h")
    .replaceAll("ts", "c")
    .replaceAll("ph", "f")
    .replaceAll("ck", "k")
    .replaceAll("qu", "k")
    .replaceAll("x", "ks")
    .replaceAll("w", "v")
    .replaceAll("c", "k")
    .replaceAll("y", "i")
    .replaceAll(/[aeiou]+/g, "")
    .replaceAll(/(.)\1+/g, "$1")
    .replaceAll(/\s+/g, " ")
    .trim();
}

function switchKeyboardLayout(value: string, map: Record<string, string>): string {
  let changed = false;
  let result = "";

  for (const char of value.toLowerCase()) {
    const next = map[char] ?? char;
    if (next !== char) changed = true;
    result += next;
  }

  return changed ? result : value;
}

function addSearchVariant(variants: Set<string>, value: string): void {
  const normalized = normalizeSearchText(value);
  if (normalized.length > 0) {
    variants.add(normalized);

    const compact = normalized.replaceAll(" ", "");
    if (compact.length >= 3) {
      variants.add(compact);
    }
  }

  const transliterated = transliterateSearchText(value);
  if (transliterated.length > 0) {
    variants.add(transliterated);

    const compact = transliterated.replaceAll(" ", "");
    if (compact.length >= 3) {
      variants.add(compact);
    }
  }

  const phonetic = buildPhoneticSearchText(value);
  if (phonetic.length > 0) {
    variants.add(phonetic);

    const compact = phonetic.replaceAll(" ", "");
    if (compact.length >= 3) {
      variants.add(compact);
    }
  }
}

function buildManufacturerAliasMaps(groups: readonly (readonly string[])[]): {
  labelAliases: Map<string, string>;
  searchAliases: Map<string, string[]>;
} {
  const labelAliases = new Map<string, string>();
  const searchAliases = new Map<string, string[]>();

  for (const group of groups) {
    const [canonicalLabel, ...terms] = group;
    const searchableTerms = Array.from(new Set([canonicalLabel, ...terms]));
    const normalizedTerms = searchableTerms
      .map((value) => normalizeSearchText(value))
      .filter((value) => value.length > 0);

    for (const normalizedTerm of normalizedTerms) {
      labelAliases.set(normalizedTerm, canonicalLabel);
      searchAliases.set(normalizedTerm, searchableTerms);
    }
  }

  return { labelAliases, searchAliases };
}

const { labelAliases: MANUFACTURER_LABEL_ALIASES, searchAliases: MANUFACTURER_SEARCH_ALIASES } =
  buildManufacturerAliasMaps(MANUFACTURER_SYNONYM_GROUPS);

const DUALL_EXTREME_CANONICAL_LABEL = "DUALL EXTREME";
const DUALL_EXTREME_TERMS = [
  DUALL_EXTREME_CANONICAL_LABEL,
  "DUAL EXTREME",
  "dual",
  "duall",
  "dual extreme",
  "duall extreme",
];

for (const alias of DUALL_EXTREME_TERMS) {
  const normalizedAlias = normalizeSearchText(alias);
  MANUFACTURER_LABEL_ALIASES.set(normalizedAlias, DUALL_EXTREME_CANONICAL_LABEL);
  MANUFACTURER_SEARCH_ALIASES.set(normalizedAlias, DUALL_EXTREME_TERMS);
}

function getManufacturerSearchTerms(value: string): string[] {
  const normalized = normalizeSearchText(value);
  if (normalized.length === 0) return [];

  const directAliases = MANUFACTURER_SEARCH_ALIASES.get(normalized);
  if (directAliases) {
    return directAliases;
  }

  const canonicalLabel = MANUFACTURER_LABEL_ALIASES.get(normalized);
  if (!canonicalLabel) {
    return [value];
  }

  return MANUFACTURER_SEARCH_ALIASES.get(normalizeSearchText(canonicalLabel)) ?? [canonicalLabel];
}

function buildCatalogSearchTexts(
  item: CatalogItem,
  manufacturerLabel: string,
  categoryId: string,
): string[] {
  const fragments = new Set<string>();
  fragments.add(item.title);
  fragments.add(manufacturerLabel);

  if (item.description) {
    fragments.add(item.description);
  }

  for (const alias of getManufacturerSearchTerms(manufacturerLabel)) {
    fragments.add(alias);
  }

  for (const categoryTerm of CATEGORY_SEARCH_TERMS[categoryId] ?? []) {
    fragments.add(categoryTerm);
  }

  const variants = new Set<string>();
  addSearchVariant(variants, Array.from(fragments).join(" "));
  return Array.from(variants);
}

function buildSearchQueryVariants(value: string): string[] {
  const rawCandidates = new Set<string>([
    value,
    switchKeyboardLayout(value, RU_TO_EN_KEYBOARD_MAP),
    switchKeyboardLayout(value, EN_TO_RU_KEYBOARD_MAP),
  ]);
  const variants = new Set<string>();

  for (const candidate of rawCandidates) {
    addSearchVariant(variants, candidate);
  }

  return Array.from(variants);
}


function isSubsequence(query: string, target: string): boolean {
  if (query.length === 0) return true;
  let queryIndex = 0;

  for (let i = 0; i < target.length && queryIndex < query.length; i += 1) {
    if (target[i] === query[queryIndex]) {
      queryIndex += 1;
    }
  }

  return queryIndex === query.length;
}

function levenshteinDistanceWithinLimit(
  left: string,
  right: string,
  maxDistance: number,
): number {
  if (left === right) return 0;
  if (left.length === 0) return right.length;
  if (right.length === 0) return left.length;
  if (Math.abs(left.length - right.length) > maxDistance) {
    return maxDistance + 1;
  }

  let previous = Array.from({ length: right.length + 1 }, (_, idx) => idx);
  let current = new Array<number>(right.length + 1).fill(0);

  for (let i = 1; i <= left.length; i += 1) {
    current[0] = i;
    let rowMin = current[0];

    for (let j = 1; j <= right.length; j += 1) {
      const substitutionCost = left[i - 1] === right[j - 1] ? 0 : 1;
      const nextValue = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + substitutionCost,
      );
      current[j] = nextValue;
      if (nextValue < rowMin) rowMin = nextValue;
    }

    if (rowMin > maxDistance) {
      return maxDistance + 1;
    }

    [previous, current] = [current, previous];
  }

  return previous[right.length];
}

function getSearchMatchScoreSingle(searchText: string, normalizedQuery: string): number {
  if (normalizedQuery.length === 0) return 1;

  const normalizedTitle = normalizeSearchText(searchText);
  if (normalizedTitle.length === 0) return 0;

  const exactIndex = normalizedTitle.indexOf(normalizedQuery);
  if (exactIndex >= 0) {
    return 120 - Math.min(exactIndex, 40);
  }

  const titleWords = normalizedTitle.split(" ").filter((x) => x.length > 0);
  const queryWords = normalizedQuery.split(" ").filter((x) => x.length > 0);
  if (titleWords.length === 0 || queryWords.length === 0) return 0;

  let totalScore = 0;

  for (const queryWord of queryWords) {
    let bestWordScore = 0;

    for (const titleWord of titleWords) {
      if (titleWord.includes(queryWord)) {
        bestWordScore = Math.max(bestWordScore, 88 - Math.min(titleWord.length, 30));
        continue;
      }

      if (queryWord.length >= 3) {
        const maxDistance =
          queryWord.length >= 9 ? 3 : queryWord.length >= 6 ? 2 : 1;
        const distance = levenshteinDistanceWithinLimit(
          queryWord,
          titleWord,
          maxDistance,
        );
        if (distance <= maxDistance) {
          const distancePenalty = distance * 12;
          const lengthPenalty = Math.min(Math.abs(titleWord.length - queryWord.length), 8);
          bestWordScore = Math.max(bestWordScore, 64 - distancePenalty - lengthPenalty);
        }
      }
    }

    if (bestWordScore <= 0) {
      return 0;
    }

    totalScore += bestWordScore;
  }

  const compactQuery = normalizedQuery.replaceAll(" ", "");
  const compactTitle = normalizedTitle.replaceAll(" ", "");
  if (compactQuery.length >= 3 && isSubsequence(compactQuery, compactTitle)) {
    totalScore += 6;
  }

  return totalScore;
}

function getSearchMatchScore(searchTexts: string[], queryVariants: string[]): number {
  if (queryVariants.length === 0) return 1;
  if (searchTexts.length === 0) return 0;

  let bestScore = 0;

  for (const queryVariant of queryVariants) {
    for (const searchText of searchTexts) {
      const score = getSearchMatchScoreSingle(searchText, queryVariant);
      if (score > bestScore) {
        bestScore = score;
      }
    }
  }

  return bestScore;
}

const MANUFACTURER_STOP_WORDS = new Set([
  "одноразка",
  "одноразовый",
  "одноразовая",
  "одноразовые",
  "disposable",
  "pod",
  "pods",
  "salt",
  "vape",
  "вейп",
  "жидкость",
  "жидкости",
  "liquid",
  "cartridge",
  "картридж",
  "испаритель",
]);

function normalizeManufacturerLabel(value: string): string {
  const normalized = normalizeSearchText(value);
  return MANUFACTURER_LABEL_ALIASES.get(normalized) ?? value;
}

export function normalizeManufacturerId(value: string): string {
  return normalizeSearchText(normalizeManufacturerLabel(value)).replaceAll(" ", "-");
}

function extractManufacturerLabel(title: string): string {
  const tokens = title
    .replaceAll("_", " ")
    .replaceAll("/", " ")
    .split(/\s+/g)
    .map((token) => token.replaceAll(/[^\p{L}\p{N}-]+/gu, ""))
    .filter((token) => token.length > 0);

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? "";
    const normalized = normalizeSearchText(token);
    if (normalized.length < 2) continue;
    if (/^\d/.test(normalized)) continue;
    if (MANUFACTURER_STOP_WORDS.has(normalized)) continue;

    const nextNormalized = normalizeSearchText(tokens[index + 1] ?? "");
    const compoundManufacturer =
      nextNormalized.length > 0
        ? MANUFACTURER_LABEL_ALIASES.get(`${normalized} ${nextNormalized}`)
        : undefined;
    if (compoundManufacturer) {
      return compoundManufacturer;
    }

    return normalizeManufacturerLabel(token);
  }

  return "Other";
}

export function resolveCatalogManufacturerLabel(params: {
  title: string;
  categoryId: string;
  citySlug: string | null;
}): string {
  const extracted = extractManufacturerLabel(params.title);

  if (
    params.citySlug === "blg" &&
    params.categoryId === "pod" &&
    normalizeSearchText(extracted) === "xros"
  ) {
    return "Vaporesso";
  }

  return extracted;
}


type CatalogImagePreview = { src: string; alt: string };

function ProductCard({
  item,
  isFavorite,
  imageLoading,
  onAdd,
  onToggleFavorite,
  onImageUnavailable,
}: {
  item: CatalogItem;
  isFavorite: boolean;
  imageLoading: "eager" | "lazy";
  onAdd: () => void;
  onToggleFavorite: () => void;
  onImageUnavailable: () => void;
}) {
  const previewImageSrc = useMemo(
    () => buildImageCandidates(item.imageUrl, { targetWidth: 1280 })[0] ?? null,
    [item.imageUrl],
  );

  return (
    <article className="group flex h-full flex-col overflow-hidden rounded-[1.35rem] border border-white/[0.1] bg-card/90 shadow-[0_16px_34px_-26px_rgba(3,10,24,0.92)] backdrop-blur-xl transition-[border-color,transform,box-shadow] duration-200 hover:border-primary/30 hover:shadow-[0_22px_42px_-26px_rgba(3,10,24,0.94)] md:hover:-translate-y-0.5">
      <div className="relative aspect-[4/5] overflow-hidden bg-muted/45">
        {previewImageSrc ? (
          <button
            type="button"
            className="block h-full w-full"
            aria-label={item.title}
            disabled
          >
            <ProductImagePreview
              imageUrl={item.imageUrl}
              alt={item.title}
              loading={imageLoading}
              targetWidth={360}
              className="h-full w-full object-cover transition-transform duration-300 md:group-hover:scale-[1.025]"
              placeholderClassName="flex h-full w-full items-center justify-center bg-muted text-xs font-semibold uppercase tracking-wide text-muted-foreground"
              onImageUnavailable={onImageUnavailable}
            />
          </button>
        ) : (
          <ProductImagePreview
            imageUrl={item.imageUrl}
            alt={item.title}
            loading={imageLoading}
            targetWidth={360}
            className="h-full w-full object-cover"
            placeholderClassName="flex h-full w-full items-center justify-center bg-muted text-xs font-semibold uppercase tracking-wide text-muted-foreground"
            onImageUnavailable={onImageUnavailable}
          />
        )}

        <button
          type="button"
          aria-label={isFavorite ? "Remove from favorites" : "Add to favorites"}
          aria-pressed={isFavorite}
          className={[
            "absolute right-2.5 top-2.5 z-10 grid h-9 w-9 place-items-center rounded-full border border-white/[0.12] backdrop-blur-md transition-colors",
            isFavorite
              ? "bg-destructive text-destructive-foreground"
              : "bg-background/72 text-foreground hover:bg-background/90",
          ].join(" ")}
          onClick={onToggleFavorite}
        >
          <Heart
            aria-hidden="true"
            className="h-5 w-5 translate-y-px fill-current stroke-0"
          />
        </button>

        <button
          type="button"
          aria-label="Add to cart"
          className="absolute bottom-2.5 right-2.5 z-10 grid h-10 w-10 place-items-center rounded-full bg-primary text-primary-foreground shadow-[0_0_0_1px_rgba(255,255,255,0.08),0_0_18px_rgba(0,152,255,0.3)] transition-transform hover:scale-105 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground"
          disabled={!item.inStock}
          onClick={onAdd}
        >
          <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
            <path
              d="M7 7.5A5 5 0 0 1 17 7.5v.5h1.2c.8 0 1.4.6 1.4 1.4L18.8 19A2 2 0 0 1 16.8 21H7.2a2 2 0 0 1-2-2L4.4 9.4c0-.8.6-1.4 1.4-1.4H7zm2 0V8h6v-.5a3 3 0 1 0-6 0"
              className="fill-current"
            />
          </svg>
        </button>
      </div>

      <div className="flex flex-1 flex-col px-3.5 pb-3.5 pt-3">
        <div className="text-[clamp(1.12rem,4.3vw,1.42rem)] font-extrabold leading-none tracking-[-0.045em] text-foreground">
          {item.promoOldPrice && item.promoOldPrice > item.price ? (
            <span className="mb-1 block text-[11px] font-semibold leading-none tracking-normal text-muted-foreground line-through">
              {formatPriceRub(item.promoOldPrice)}
            </span>
          ) : null}
          {formatPriceRub(item.price)}
        </div>
        <div className="mt-2 line-clamp-2 min-h-[2.65em] text-[clamp(0.82rem,2.2vw,0.95rem)] font-medium leading-snug text-foreground/82">
          {item.title}
        </div>
      </div>
    </article>
  );
}

function PromoProductsBanner({
  items,
  onAdd,
}: {
  items: PromoCatalogItem[];
  onAdd: (item: PromoCatalogItem) => void;
}) {
  if (items.length === 0) return null;

  return (
    <section className="rounded-2xl border border-primary/30 bg-[linear-gradient(135deg,hsl(var(--primary)/0.18),hsl(var(--accent)/0.25))] px-3 py-3 shadow-sm backdrop-blur-xl">
      <div className="mb-3 flex items-center justify-between gap-3 px-1">
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-xl bg-primary text-primary-foreground">
            <BadgePercent className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="text-3xl font-black uppercase leading-none tracking-wide text-primary">
            АКЦИИ
          </div>
        </div>
      </div>

      <div className="promo-products-scroll -mx-1 flex gap-3 overflow-x-auto px-1 pb-1">
        {items.map((item) => (
          <article
            key={item.id}
            className="w-[210px] shrink-0 overflow-hidden rounded-xl border border-border/70 bg-background/90 backdrop-blur-xl"
          >
            <div className="flex gap-3 p-2.5">
              <ProductImagePreview
                imageUrl={item.imageUrl}
                alt={item.title}
                loading="lazy"
                targetWidth={180}
                className="h-20 w-20 shrink-0 rounded-lg object-cover"
                placeholderClassName="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg bg-muted text-[10px] font-semibold uppercase text-muted-foreground"
              />
              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 min-h-[2.5rem] text-xs font-semibold leading-5 text-foreground">
                  {item.title}
                </div>
                <div className="mt-1 text-[11px] font-semibold text-muted-foreground line-through">
                  {formatPriceRub(item.oldPrice)}
                </div>
                <div className="text-base font-black leading-5 text-primary">
                  {formatPriceRub(item.newPrice)}
                </div>
              </div>
            </div>
            <button
              type="button"
              className="flex h-9 w-full items-center justify-center bg-primary px-3 text-xs font-bold text-primary-foreground transition-colors hover:bg-primary/90"
              onClick={() => onAdd(item)}
            >
              В корзину
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}

function mapMockCatalog(): CatalogData {
  return {
    items: PRODUCTS.map((p) => ({
      id: p.id,
      title: p.title,
      description: null,
      imageUrl: null,
      categorySlug: "other",
      price: p.price,
      regularPrice: p.price,
      inStock: p.inStock,
      stockQty: null,
    })),
    promoItems: [],
  };
}

type CategoryStat = {
  id: string;
  label: string;
  count: number;
};

function MainCategoryRoll({
  categories,
  selectedCategoryId,
  onSelectCategory,
}: {
  categories: CategoryStat[];
  selectedCategoryId: CatalogFilterCategoryId | null;
  onSelectCategory: (categoryId: CatalogFilterCategoryId | null) => void;
}) {
  const visibleCategories = categories.filter((category) => category.count > 0);
  if (visibleCategories.length === 0) return null;

  return (
    <div className="w-full overflow-x-auto py-1 [scrollbar-width:none] md:overflow-visible [&::-webkit-scrollbar]:hidden">
      <div className="flex w-max min-w-full gap-2 md:w-full md:flex-wrap" aria-label="Основные разделы">
        <button
          type="button"
          className={[
            "h-10 shrink-0 rounded-xl border px-4 text-sm font-semibold transition-colors",
            selectedCategoryId === null
              ? "border-primary bg-primary text-primary-foreground"
              : "border-white/[0.08] bg-background/40 text-foreground/85 hover:bg-muted/55",
          ].join(" ")}
          onClick={() => onSelectCategory(null)}
        >
          Все
        </button>

        {visibleCategories.map((category) => {
          const active = selectedCategoryId === category.id;

          return (
            <button
              key={category.id}
              type="button"
              className={[
                "h-10 shrink-0 rounded-xl border px-4 text-sm font-semibold transition-colors",
                active
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-white/[0.08] bg-background/40 text-foreground/85 hover:bg-muted/55",
              ].join(" ")}
              onClick={() => onSelectCategory(category.id as CatalogFilterCategoryId)}
            >
              {category.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

type CatalogRow = {
  item: CatalogItem;
  categoryId: string;
  manufacturerId: string;
  manufacturerLabel: string;
  searchTexts: string[];
};

type CatalogSortMode =
  | "none"
  | "price_asc"
  | "price_desc"
  | "title_asc"
  | "title_desc";
type CatalogToast = { key: number; message: string };
type CatalogLoadError = { message: string; devDetails?: string };
type CatalogPageMode = "catalog" | "promos";

function mapCatalogLoadError(error: unknown): CatalogLoadError {
  if (error instanceof SupabaseQueryError) {
    const details = `table=${error.table} status=${error.status ?? "n/a"} code=${error.code ?? "n/a"} msg=${error.message}`;

    if (error.code === "BAD_RESPONSE") {
      return {
        message:
          "API вернул неожиданный ответ. Проверьте, что `/api/catalog` доступен и возвращает JSON.",
        devDetails: details,
      };
    }

    const msgLower = error.message.toLowerCase();

    const isInvalidKey =
      error.status === 401 &&
      (msgLower.includes("invalid api key") ||
        (msgLower.includes("apikey") && msgLower.includes("invalid")));
    if (isInvalidKey) {
      return {
        message: "Supabase env не задан или ключ относится к другому проекту.",
        devDetails: details,
      };
    }

    const isSchemaCache =
      error.status === 404 || error.code === "PGRST205" || msgLower.includes("schema cache");
    if (isSchemaCache) {
      return {
        message: `В базе нет таблицы ${error.table} или не обновился API-кэш.`,
        devDetails: details,
      };
    }

    const isPermission =
      error.status === 401 ||
      error.status === 403 ||
      error.code === "42501" ||
      msgLower.includes("permission");
    if (isPermission) {
      return { message: "Нет прав доступа (RLS).", devDetails: details };
    }

    return { message: `Supabase error: ${error.message}`, devDetails: details };
  }

  const message =
    error instanceof Error
      ? error.message.includes("Supabase is not configured")
        ? "Supabase env не задан или ключ относится к другому проекту."
        : error.message
      : "Unknown error";

  return { message, devDetails: error instanceof Error ? error.message : String(error) };
}

export function CatalogPage({ mode = "catalog" }: { mode?: CatalogPageMode } = {}) {
  const { state, dispatch } = useAppState();
  const { user: websiteUser } = useCustomerAuth();
  const { isTelegram, webApp } = useTelegram();
  const hasCustomerSession = isTelegram || websiteUser !== null || import.meta.env.DEV;
  const orderEditSessionActive = state.orderEditSession !== null;

  useEffect(() => {
    if (state.city) trackProductEvent("catalog_view", state.city);
  }, [mode, state.city]);

  const [selectedCategoryId, setSelectedCategoryId] = useState<CatalogFilterCategoryId | null>(
    null,
  );
  const [selectedManufacturerIds, setSelectedManufacturerIds] = useState<string[]>([]);
  const [sortMode, setSortMode] = useState<CatalogSortMode>("none");
  const [sortOpen, setSortOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [imagePreview, setImagePreview] = useState<CatalogImagePreview | null>(null);
  const [toast, setToast] = useState<CatalogToast | null>(null);
  const toastKeyRef = useRef(0);
  const [renderedCount, setRenderedCount] = useState(CATALOG_INITIAL_RENDER_COUNT);
  const [imageUnavailableProductIds, setImageUnavailableProductIds] = useState<Set<string>>(
    () => new Set(),
  );
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const prefetchedImageUrlsRef = useRef<Set<string>>(new Set());

  const mockItems = useMemo(() => mapMockCatalog(), []);
  const supabaseEnabled = isSupabaseConfigured();
  const catalogQuery = useQuery({
    queryKey: ["catalog", state.city, true] as const,
    queryFn: ({ queryKey }) => {
      const [, citySlug, includePromos] = queryKey;
      if (!citySlug) {
        throw new Error("City is not selected");
      }
      return fetchCatalog(citySlug, { includePromos });
    },
    enabled:
      supabaseEnabled &&
      state.city !== null &&
      state.isAdultConfirmed &&
      hasCustomerSession,
  });
  const supabaseCatalog = catalogQuery.data ?? { items: [], promoItems: [] };
  const loading = supabaseEnabled && catalogQuery.isPending;
  const error = useMemo(() => {
    if (!catalogQuery.error) return null;
    return mapCatalogLoadError(catalogQuery.error);
  }, [catalogQuery.error]);
  const catalogData = supabaseEnabled ? supabaseCatalog : mockItems;
  const items = catalogData.items;
  const promoItems = catalogData.promoItems;
  const markProductImageUnavailable = (productId: string) => {
    setImageUnavailableProductIds((previous) => {
      if (previous.has(productId)) return previous;
      const next = new Set(previous);
      next.add(productId);
      return next;
    });
  };
  const recommendationQuery = useQuery({
    queryKey: [
      "recommendations",
      state.city,
      websiteUser?.id ?? webApp.initDataUnsafe?.user?.id ?? "anonymous",
    ] as const,
    queryFn: ({ queryKey }) => {
      const [, citySlug] = queryKey;
      if (!citySlug) throw new Error("City is not selected");
      return fetchProductRecommendations(citySlug);
    },
    enabled:
      supabaseEnabled &&
      state.city !== null &&
      state.isAdultConfirmed &&
      hasCustomerSession &&
      mode === "catalog",
    staleTime: 2 * 60 * 1000,
  });
  const resolvedRecommendations = useMemo<CatalogItem[] | null>(() => {
    const recommendations = recommendationQuery.data;
    if (!recommendations) return null;

    const catalogItemById = new Map(items.map((item) => [item.id, item]));
    const resolvedItems = recommendations.items.flatMap((recommendation) => {
      const item = catalogItemById.get(recommendation.productId);
      return item && item.inStock ? [item] : [];
    });

    return resolvedItems;
  }, [items, recommendationQuery.data]);

  const cityLabel = useMemo(() => {
    if (state.city === "vvo") return "Владивосток (VVO)";
    if (state.city === "blg") return "Благовещенск (BLG)";
    return null;
  }, [state.city]);

  const catalogRows = useMemo<CatalogRow[]>(() => {
    const sourceItems: CatalogItem[] = mode === "promos" ? promoItems : items;

    return sourceItems.filter((item) => item.inStock).map((item) => {
      const categoryId =
        typeof item.categorySlug === "string" && item.categorySlug.trim().length > 0
          ? normalizeCatalogCategoryId(item.categorySlug) ?? item.categorySlug.trim().toLowerCase()
          : "other";
      const manufacturerLabel = resolveCatalogManufacturerLabel({
        title: item.title,
        categoryId,
        citySlug: state.city,
      });

      return {
        item,
        categoryId,
        manufacturerLabel,
        manufacturerId: normalizeManufacturerId(manufacturerLabel),
        searchTexts: buildCatalogSearchTexts(item, manufacturerLabel, categoryId),
      };
    });
  }, [items, mode, promoItems, state.city]);

  const categories = useMemo<CategoryStat[]>(() => {
    const counts = new Map<string, number>();
    for (const row of catalogRows) {
      counts.set(row.categoryId, (counts.get(row.categoryId) ?? 0) + 1);
    }

    return CATALOG_FILTER_CATEGORIES_UI.map((category) => ({
      id: category.id,
      label: category.label,
      count: counts.get(category.id) ?? 0,
    }));
  }, [catalogRows]);

  const manufacturers = useMemo<CategoryStat[]>(() => {
    const stats = new Map<string, { label: string; count: number }>();
    for (const row of catalogRows) {
      if (selectedCategoryId && row.categoryId !== selectedCategoryId) continue;
      const prev = stats.get(row.manufacturerId);
      if (prev) {
        prev.count += 1;
      } else {
        stats.set(row.manufacturerId, { label: row.manufacturerLabel, count: 1 });
      }
    }

    return Array.from(stats.entries())
      .map(([id, value]) => ({ id, label: value.label, count: value.count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "ru"));
  }, [catalogRows, selectedCategoryId]);

  useEffect(() => {
    const available = new Set(manufacturers.map((x) => x.id));
    setSelectedManufacturerIds((prev) => {
      const next = prev.filter((id) => available.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [manufacturers]);

  const selectedManufacturersSet = useMemo(() => {
    return new Set(selectedManufacturerIds);
  }, [selectedManufacturerIds]);

  const searchQueryVariants = useMemo(() => {
    return buildSearchQueryVariants(searchQuery);
  }, [searchQuery]);

  const activeFilterCount = useMemo(() => {
    return (selectedCategoryId ? 1 : 0) + selectedManufacturerIds.length;
  }, [selectedCategoryId, selectedManufacturerIds.length]);

  const filtersSummary = useMemo(() => {
    const parts: string[] = [];
    if (selectedCategoryId) {
      parts.push(formatCategoryLabel(selectedCategoryId));
    }
    if (selectedManufacturerIds.length > 0) {
      parts.push(`Брендов: ${selectedManufacturerIds.length}`);
    }
    return parts.join(" • ");
  }, [selectedCategoryId, selectedManufacturerIds.length]);

  useEffect(() => {
    if (!toast) return;
    const timeoutId = window.setTimeout(() => {
      setToast(null);
    }, 1700);
    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [toast]);

  useEffect(() => {
    if (!imagePreview || typeof window === "undefined") return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setImagePreview(null);
      }
    };

    const { body } = document;
    const previousOverflow = body.style.overflow;
    body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);

    return () => {
      body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [imagePreview]);

  const shouldPrioritizeRecommendations =
    mode === "catalog" &&
    searchQuery.trim().length === 0 &&
    sortMode === "none";

  const visibleItems = useMemo(() => {
    const placeUnavailableImagesLast = (candidateItems: CatalogItem[]): CatalogItem[] => {
      const visibleImageItems: CatalogItem[] = [];
      const unavailableImageItems: CatalogItem[] = [];

      for (const item of candidateItems) {
        const hasImageCandidate = buildImageCandidates(item.imageUrl, { targetWidth: 360 }).length > 0;
        if (hasImageCandidate && !imageUnavailableProductIds.has(item.id)) {
          visibleImageItems.push(item);
        } else {
          unavailableImageItems.push(item);
        }
      }

      return [...visibleImageItems, ...unavailableImageItems];
    };

    const preFilteredRows = catalogRows.filter((row) => {
      if (selectedCategoryId && row.categoryId !== selectedCategoryId) {
        return false;
      }
      if (
        selectedManufacturerIds.length > 0 &&
        !selectedManufacturersSet.has(row.manufacturerId)
      ) {
        return false;
      }
      return true;
    });

    const scoredItems =
      searchQueryVariants.length > 0
        ? preFilteredRows
            .map((row) => ({
              item: row.item,
              score: getSearchMatchScore(row.searchTexts, searchQueryVariants),
            }))
            .filter((entry) => entry.score > 0)
        : preFilteredRows.map((row) => ({ item: row.item, score: 0 }));

    if (sortMode === "price_asc") {
      return placeUnavailableImagesLast(
        [...scoredItems]
          .sort(
          (a, b) =>
            a.item.price - b.item.price ||
            b.score - a.score ||
            a.item.title.localeCompare(b.item.title, "ru"),
          )
          .map((entry) => entry.item),
      );
    }

    if (sortMode === "price_desc") {
      return placeUnavailableImagesLast(
        [...scoredItems]
          .sort(
          (a, b) =>
            b.item.price - a.item.price ||
            b.score - a.score ||
            a.item.title.localeCompare(b.item.title, "ru"),
          )
          .map((entry) => entry.item),
      );
    }

    if (sortMode === "title_asc") {
      return placeUnavailableImagesLast(
        [...scoredItems]
          .sort(
          (a, b) =>
            a.item.title.localeCompare(b.item.title, "ru") ||
            b.score - a.score ||
            a.item.price - b.item.price,
          )
          .map((entry) => entry.item),
      );
    }

    if (sortMode === "title_desc") {
      return placeUnavailableImagesLast(
        [...scoredItems]
          .sort(
          (a, b) =>
            b.item.title.localeCompare(a.item.title, "ru") ||
            b.score - a.score ||
            a.item.price - b.item.price,
          )
          .map((entry) => entry.item),
      );
    }

    if (searchQueryVariants.length > 0) {
      return placeUnavailableImagesLast(
        [...scoredItems]
          .sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title, "ru"))
          .map((entry) => entry.item),
      );
    }

    const defaultItems = scoredItems.map((entry) => entry.item);
    if (!shouldPrioritizeRecommendations || !resolvedRecommendations?.length) {
      return placeUnavailableImagesLast(defaultItems);
    }

    // Recommendations live in the ordinary product feed: no separate shelf
    // and no duplicate cards. Filters narrow this same smart order; search and
    // an explicit sort still win.
    const recommendedIds = new Set(resolvedRecommendations.map((item) => item.id));
    const itemsById = new Map(defaultItems.map((item) => [item.id, item]));
    const prioritizedItems = resolvedRecommendations.flatMap((item) => {
      const catalogItem = itemsById.get(item.id);
      return catalogItem ? [catalogItem] : [];
    });

    return placeUnavailableImagesLast([
      ...prioritizedItems,
      ...defaultItems.filter((item) => !recommendedIds.has(item.id)),
    ]);
  }, [
    catalogRows,
    imageUnavailableProductIds,
    resolvedRecommendations,
    searchQueryVariants,
    selectedCategoryId,
    selectedManufacturerIds.length,
    selectedManufacturersSet,
    sortMode,
    shouldPrioritizeRecommendations,
  ]);

  useEffect(() => {
    setRenderedCount(Math.min(CATALOG_INITIAL_RENDER_COUNT, visibleItems.length));
    prefetchedImageUrlsRef.current.clear();
  }, [visibleItems]);

  const renderedItems = useMemo(() => {
    return visibleItems.slice(0, renderedCount);
  }, [visibleItems, renderedCount]);

  const hasMoreToRender = renderedItems.length < visibleItems.length;

  useEffect(() => {
    if (!hasMoreToRender) return;
    if (typeof window === "undefined" || typeof window.IntersectionObserver === "undefined") {
      return;
    }

    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel) return;

    const observer = new window.IntersectionObserver(
      (entries) => {
        const shouldLoadMore = entries.some((entry) => entry.isIntersecting);
        if (!shouldLoadMore) return;
        setRenderedCount((prev) => Math.min(prev + CATALOG_RENDER_STEP, visibleItems.length));
      },
      {
        root: null,
        rootMargin: "900px 0px 900px 0px",
        threshold: 0.01,
      },
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreToRender, visibleItems.length]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (renderedCount >= visibleItems.length) return;

    const prefetched = prefetchedImageUrlsRef.current;
    const queue: string[] = [];
    const nextBatch = visibleItems.slice(
      renderedCount,
      Math.min(renderedCount + CATALOG_IMAGE_PREFETCH_AHEAD, visibleItems.length),
    );

    for (const item of nextBatch) {
      const bestCandidate = buildImageCandidates(item.imageUrl, { targetWidth: 360 })[0] ?? null;
      if (!bestCandidate) continue;
      if (prefetched.has(bestCandidate)) continue;
      prefetched.add(bestCandidate);
      queue.push(bestCandidate);
    }

    if (queue.length === 0) return;

    const preload = () => {
      for (const url of queue) {
        const img = new Image();
        img.decoding = "async";
        img.src = url;
      }
    };

    const idleWindow = window as Window & {
      requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    if (typeof idleWindow.requestIdleCallback === "function") {
      const idleId = idleWindow.requestIdleCallback(preload, { timeout: 600 });
      return () => {
        if (typeof idleWindow.cancelIdleCallback === "function") {
          idleWindow.cancelIdleCallback(idleId);
        }
      };
    }

    const timeoutId = window.setTimeout(preload, 120);
    return () => window.clearTimeout(timeoutId);
  }, [visibleItems, renderedCount]);

  const favoriteIds = useMemo(() => {
    return new Set(state.favorites.map((item) => item.productId));
  }, [state.favorites]);

  function toggleCategory(categoryId: CatalogFilterCategoryId | null): void {
    setSelectedCategoryId((prev) => (prev === categoryId ? null : categoryId));
    setSelectedManufacturerIds([]);
  }

  function toggleManufacturer(manufacturerId: string): void {
    setSelectedManufacturerIds((prev) =>
      prev.includes(manufacturerId)
        ? prev.filter((id) => id !== manufacturerId)
        : [...prev, manufacturerId],
    );
  }

  function showToast(message: string): void {
    toastKeyRef.current += 1;
    setToast({ key: toastKeyRef.current, message });
  }

  if (!state.city) {
    return (
      <FullscreenGate title="Выберите город">
        <div className="grid gap-3">
          {VVO_ENABLED ? (
            <button
              type="button"
              className="w-full rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white hover:bg-slate-800"
              onClick={() => dispatch({ type: "city/set", city: "vvo" })}
            >
              Владивосток (VVO)
            </button>
          ) : null}
          <button
            type="button"
            className="w-full rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white hover:bg-slate-800"
            onClick={() => dispatch({ type: "city/set", city: "blg" })}
          >
            Благовещенск (BLG)
          </button>
        </div>
      </FullscreenGate>
    );
  }

  return (
    <div className="space-y-5">
      <section className="rounded-[1.45rem] border border-white/[0.1] bg-card/78 px-4 py-4 shadow-[0_14px_32px_-28px_rgba(3,10,24,0.9)] backdrop-blur-xl md:px-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground/75">
              Город
            </div>
            <div className="mt-1.5 text-[1.15rem] font-semibold tracking-[-0.035em] text-foreground">
              {cityLabel ?? "Не выбран"}
            </div>
          </div>

          <button
            type="button"
            className="rounded-xl border border-white/[0.09] bg-background/45 px-3.5 py-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-background/80"
            disabled={orderEditSessionActive}
            onClick={() => dispatch({ type: "city/clear" })}
          >
            {orderEditSessionActive ? "Город зафиксирован" : "Сменить город"}
          </button>
        </div>

        <Link
          to="/referrals"
          className="group mt-4 block rounded-2xl border border-primary/25 bg-primary/[0.075] p-4 transition-colors hover:border-primary/45 hover:bg-primary/[0.11]"
          onClick={() => trackProductEvent("referral_cta_click", state.city)}
        >
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground shadow-[0_8px_20px_rgba(0,164,255,0.2)]">
              <Gift className="h-[18px] w-[18px]" strokeWidth={2.1} aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                Пригласить друга
              </span>
            </span>
            <ArrowUpRight
              className="h-4 w-4 shrink-0 text-primary transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
              strokeWidth={2.1}
              aria-hidden="true"
            />
          </div>
          <span className="mt-2 flex items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">Другу — 10% на первый заказ</span>
            <span className="text-sm font-bold text-primary">+200 баллов</span>
          </span>
        </Link>
      </section>

      <section className="space-y-2.5 rounded-[1.45rem] border border-white/[0.09] bg-card/74 p-2.5 shadow-[0_14px_30px_-28px_rgba(3,10,24,0.78)] backdrop-blur-xl md:p-3">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex flex-1 items-center gap-2">
              <button
                type="button"
                className={[
                  "inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition-colors",
                  sortMode === "none"
                    ? "border-white/[0.08] bg-background/45 text-foreground/85 hover:bg-muted/55"
                    : "border-primary bg-primary text-primary-foreground accent-chip-active",
                ].join(" ")}
                onClick={() => setSortOpen(true)}
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
                  <path
                    d="M7 5v14m0 0-3-3m3 3 3-3M17 19V5m0 0-3 3m3-3 3 3"
                    className="fill-none stroke-current"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                Сортировка
              </button>

              <button
                type="button"
                className={[
                  "inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition-colors",
                  activeFilterCount === 0
                    ? "border-white/[0.08] bg-background/45 text-foreground hover:bg-muted/55"
                    : "border-primary bg-primary text-primary-foreground accent-chip-active",
                ].join(" ")}
                onClick={() => setFiltersOpen(true)}
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
                  <path
                    d="M4 6.5h16M7 12h10M10 17.5h4"
                    className="fill-none stroke-current"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
                Фильтры
                {activeFilterCount > 0 ? (
                  <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] font-bold text-white">
                    {activeFilterCount}
                  </span>
                ) : null}
              </button>
          </div>

          <button
            type="button"
            aria-label={searchOpen ? "Закрыть поиск" : "Открыть поиск"}
            className={[
              "grid h-10 w-10 shrink-0 place-items-center rounded-xl border transition-colors",
              searchOpen
                ? "border-primary bg-primary text-primary-foreground accent-chip-active"
                : "border-white/[0.08] bg-background/45 text-foreground/80 hover:bg-muted/55",
            ].join(" ")}
            onClick={() =>
              setSearchOpen((prev) => {
                if (prev) {
                  setSearchQuery("");
                }
                return !prev;
              })
            }
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
              <path
                d="M15.8 14.4 20 18.6l-1.4 1.4-4.2-4.2a7 7 0 1 1 1.4-1.4ZM10 15a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z"
                className="fill-current"
              />
            </svg>
          </button>
        </div>

        {searchOpen ? (
          <label className="relative block">
            <span className="sr-only">Поиск по названию</span>
            <svg
              viewBox="0 0 24 24"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/80"
              aria-hidden="true"
            >
              <path
                d="M15.8 14.4 20 18.6l-1.4 1.4-4.2-4.2a7 7 0 1 1 1.4-1.4ZM10 15a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z"
                className="fill-current"
              />
            </svg>
            <input
              type="text"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Поиск по названию"
              className="h-10 w-full rounded-xl border border-white/[0.09] bg-background/55 pl-9 pr-3 text-xs font-medium text-foreground placeholder:text-muted-foreground/80 focus:border-primary focus:outline-none"
              autoFocus
            />
          </label>
        ) : null}

        <MainCategoryRoll
          categories={categories}
          selectedCategoryId={selectedCategoryId}
          onSelectCategory={toggleCategory}
        />
      </section>

      {mode === "promos" ? (
        <section className="rounded-2xl border border-primary/30 bg-primary/10 px-3 py-3">
          <div className="flex items-center justify-between gap-3 px-1">
            <div className="flex items-center gap-2">
              <span className="grid h-8 w-8 place-items-center rounded-xl bg-primary text-primary-foreground">
                <BadgePercent className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="text-3xl font-black uppercase leading-none tracking-wide text-primary">
                АКЦИИ
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {mode === "catalog" ? (
        <PromoProductsBanner
          items={state.city === "blg" ? promoItems : []}
          onAdd={(item) => {
            dispatch({
              type: "cart/add",
              item: {
                productId: item.id,
                title: item.title,
                price: item.newPrice,
                regularPrice: item.regularPrice,
                categorySlug: item.categorySlug,
                imageUrl: item.imageUrl,
                stockQty: item.stockQty,
              },
            });
            trackProductEvent("cart_add", state.city);
            playUiSound("cart-add");
            showToast("Промо-товар добавлен в корзину");
          }}
        />
      ) : null}

      {!supabaseEnabled ? (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200">
          Supabase env не задан: используется мок-каталог (DEV).
          <div className="mt-1 text-xs text-amber-300">
            Заполните `VITE_SUPABASE_URL` и `VITE_SUPABASE_ANON_KEY` в `.env.local`.
          </div>
        </div>
      ) : null}

      {supabaseEnabled && error ? (
        <div className="rounded-2xl border border-destructive/35 bg-destructive/10 p-4">
          <div className="text-sm font-semibold text-destructive">Ошибка загрузки каталога</div>
          <div className="mt-1 text-xs text-destructive/90">{error.message}</div>
          {import.meta.env.DEV && error.devDetails ? (
            <div className="mt-2 rounded-xl border border-destructive/35 bg-background px-3 py-2 font-mono text-[11px] text-destructive">
              <div>{error.devDetails}</div>
              {error.devDetails.includes("code=BAD_RESPONSE") ? (
                <div className="mt-1 text-destructive/90">
                  DEV: проверьте, что API доступен (`/api/catalog?citySlug=vvo`), и что
                  dev-proxy направлен на рабочий backend (`VITE_DEV_API_TARGET`) или локальный
                  API запущен.
                </div>
              ) : (
                <div className="mt-1 text-destructive/90">
                  DEV: выполните `supabase/schema.sql`, затем `supabase/seed.sql` в Supabase
                  SQL Editor. Если ошибка "schema cache" не исчезает, выполните `notify pgrst,
                  'reload schema';`.
                </div>
              )}
            </div>
          ) : null}
          <button
            type="button"
            className="mt-3 rounded-xl bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700"
            onClick={() => {
              void catalogQuery.refetch();
            }}
          >
            Повторить
          </button>
        </div>
      ) : null}

      {supabaseEnabled && loading ? (
        <CatalogSkeleton count={6} />
      ) : visibleItems.length === 0 ? (
        <div className="rounded-2xl border border-border/70 bg-card/90 p-6 text-center">
          <div className="text-lg font-semibold">Нет товаров</div>
          <div className="mt-2 text-sm text-muted-foreground">
            Попробуйте снять часть фильтров или выбрать другой город.
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 auto-rows-fr gap-3 md:grid-cols-3 md:gap-4 lg:grid-cols-4 xl:gap-5 2xl:grid-cols-5">
            {renderedItems.map((item, index) => (
              <ProductCard
                key={item.id}
                item={item}
                isFavorite={favoriteIds.has(item.id)}
                imageLoading={index < 2 ? "eager" : "lazy"}
                onImageUnavailable={() => markProductImageUnavailable(item.id)}
                onAdd={() => {
                  dispatch({
                    type: "cart/add",
                    item: {
                      productId: item.id,
                      title: item.title,
                      price: item.price,
                      regularPrice: item.regularPrice ?? item.promoOldPrice ?? item.price,
                      categorySlug: item.categorySlug,
                      imageUrl: item.imageUrl,
                      stockQty: item.stockQty,
                    },
                  });
                  trackProductEvent("cart_add", state.city);
                  playUiSound("cart-add");
                  showToast("\u0422\u043e\u0432\u0430\u0440 \u0434\u043e\u0431\u0430\u0432\u043b\u0435\u043d \u0432 \u043a\u043e\u0440\u0437\u0438\u043d\u0443");
                }}
                onToggleFavorite={() => {
                  const wasFavorite = favoriteIds.has(item.id);
                  dispatch({
                    type: "favorite/toggle",
                    item: {
                      productId: item.id,
                      title: item.title,
                      price: item.price,
                      categorySlug: item.categorySlug,
                      imageUrl: item.imageUrl,
                      inStock: item.inStock,
                      stockQty: item.stockQty,
                    },
                  });
                  showToast(
                    wasFavorite
                      ? "\u0422\u043e\u0432\u0430\u0440 \u0443\u0434\u0430\u043b\u0435\u043d \u0438\u0437 \u0438\u0437\u0431\u0440\u0430\u043d\u043d\u043e\u0433\u043e"
                      : "\u0422\u043e\u0432\u0430\u0440 \u0434\u043e\u0431\u0430\u0432\u043b\u0435\u043d \u0432 \u0438\u0437\u0431\u0440\u0430\u043d\u043d\u043e\u0435",
                  );
                }}
              />
            ))}
          </div>

          {hasMoreToRender ? (
            <div className="pt-2">
              <div ref={loadMoreSentinelRef} className="h-4 w-full" />
              <button
                type="button"
                className="mt-2 w-full rounded-xl border border-white/[0.08] bg-card/72 px-3 py-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted/55"
                onClick={() =>
                  setRenderedCount((prev) =>
                    Math.min(prev + CATALOG_RENDER_STEP, visibleItems.length),
                  )
                }
              >
                {`Показать ещё (${renderedItems.length} из ${visibleItems.length})`}
              </button>
            </div>
          ) : null}
        </>
      )}

      {imagePreview ? (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 p-3 sm:p-6">
          <button
            type="button"
            className="absolute inset-0 cursor-zoom-out"
            aria-label="Закрыть превью изображения"
            onClick={() => setImagePreview(null)}
          />
          <div className="relative z-10 flex max-h-full w-full max-w-6xl items-center justify-center">
            <img
              src={imagePreview.src}
              alt={imagePreview.alt}
              className="max-h-[92vh] w-full max-w-[94vw] rounded-xl object-contain"
              loading="eager"
              decoding="sync"
              referrerPolicy="no-referrer"
            />
            <button
              type="button"
              className="absolute right-2 top-2 grid h-10 w-10 place-items-center rounded-full bg-black/55 text-white transition-colors hover:bg-black/75"
              aria-label="Закрыть превью изображения"
              onClick={() => setImagePreview(null)}
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                <path
                  d="M6 6 18 18M18 6 6 18"
                  className="fill-none stroke-current"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>
        </div>
      ) : null}

      {sortOpen ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center px-4 pb-4 pt-16 sm:items-center">
          <button
            type="button"
            className="absolute inset-0 bg-background/70"
            aria-label="Закрыть сортировку"
            onClick={() => setSortOpen(false)}
          />

          <div className="relative w-full max-w-sm rounded-2xl border border-border/70 bg-card/90 p-4 shadow-xl">
            <div className="text-base font-semibold text-foreground">Сортировать по</div>

            <div className="mt-4 grid gap-2">

              <button
                type="button"
                className={[
                  "flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-sm font-medium transition-colors",
                  sortMode === "price_asc"
                    ? "border-primary bg-primary/20 text-[#b9d4ff]"
                    : "border-border/70 bg-background text-foreground/85 hover:bg-muted/55",
                ].join(" ")}
                onClick={() => {
                  setSortMode((prev) => (prev === "price_asc" ? "none" : "price_asc"));
                  setSortOpen(false);
                }}
              >
                <span>По возрастанию цены</span>
                {sortMode === "price_asc" ? <span aria-hidden="true">✓</span> : null}
              </button>

              <button
                type="button"
                className={[
                  "flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-sm font-medium transition-colors",
                  sortMode === "price_desc"
                    ? "border-primary bg-primary/20 text-[#b9d4ff]"
                    : "border-border/70 bg-background text-foreground/85 hover:bg-muted/55",
                ].join(" ")}
                onClick={() => {
                  setSortMode((prev) => (prev === "price_desc" ? "none" : "price_desc"));
                  setSortOpen(false);
                }}
              >
                <span>По убыванию цены</span>
                {sortMode === "price_desc" ? <span aria-hidden="true">✓</span> : null}
              </button>

              <button
                type="button"
                className={[
                  "flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-sm font-medium transition-colors",
                  sortMode === "title_asc"
                    ? "border-primary bg-primary/20 text-[#b9d4ff]"
                    : "border-border/70 bg-background text-foreground/85 hover:bg-muted/55",
                ].join(" ")}
                onClick={() => {
                  setSortMode((prev) => (prev === "title_asc" ? "none" : "title_asc"));
                  setSortOpen(false);
                }}
              >
                <span>По названию (А-Я)</span>
                {sortMode === "title_asc" ? <span aria-hidden="true">✓</span> : null}
              </button>

              <button
                type="button"
                className={[
                  "flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-sm font-medium transition-colors",
                  sortMode === "title_desc"
                    ? "border-primary bg-primary/20 text-[#b9d4ff]"
                    : "border-border/70 bg-background text-foreground/85 hover:bg-muted/55",
                ].join(" ")}
                onClick={() => {
                  setSortMode((prev) => (prev === "title_desc" ? "none" : "title_desc"));
                  setSortOpen(false);
                }}
              >
                <span>По названию (Я-А)</span>
                {sortMode === "title_desc" ? <span aria-hidden="true">✓</span> : null}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {filtersOpen ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center px-4 pb-4 pt-16 sm:items-center">
          <button
            type="button"
            className="absolute inset-0 bg-background/70"
            aria-label="Закрыть фильтры"
            onClick={() => setFiltersOpen(false)}
          />

          <div className="relative max-h-[calc(100vh-5rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-border/70 bg-card/90 p-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-base font-semibold text-foreground">Фильтры каталога</div>
              </div>

              <button
                type="button"
                className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary/90"
                onClick={() => setFiltersOpen(false)}
              >
                Готово
              </button>
            </div>

            <div className="mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Категории
            </div>
            <div className="mt-2 overflow-hidden rounded-2xl border border-border/70 bg-background/40">
              <button
                type="button"
                className={[
                  "flex w-full items-center justify-between px-4 py-3.5 text-left text-sm font-medium transition-colors",
                  selectedCategoryId === null
                    ? "bg-primary/14 text-[#8fbeff]"
                    : "text-foreground/90 hover:bg-muted/45",
                ].join(" ")}
                onClick={() => toggleCategory(null)}
              >
                <span>Весь магазин</span>
                {selectedCategoryId === null ? (
                  <Check aria-hidden="true" className="h-5 w-5" />
                ) : null}
              </button>

              {categories.map((category) => {
                const active = selectedCategoryId === category.id;
                const disabled = category.count === 0;

                return (
                  <div key={category.id} className="border-t border-border/70">
                    <button
                      type="button"
                      disabled={disabled}
                      className={[
                        "flex w-full items-center justify-between px-4 py-3.5 text-left text-sm font-medium transition-colors",
                        disabled
                          ? "cursor-not-allowed text-muted-foreground/45"
                          : active
                            ? "bg-primary/14 text-[#8fbeff]"
                            : "text-foreground/90 hover:bg-muted/45",
                      ].join(" ")}
                      onClick={() => toggleCategory(category.id as CatalogFilterCategoryId)}
                    >
                      <span>{category.label}</span>
                      {active ? <Check aria-hidden="true" className="h-5 w-5" /> : null}
                    </button>

                    {active ? (
                      manufacturers.length === 0 ? (
                        <div className="border-t border-border/70 bg-background/60 px-5 py-3 text-sm text-muted-foreground">
                          Для этой категории бренды пока не определились.
                        </div>
                      ) : (
                        <div className="max-h-72 overflow-y-auto border-t border-primary/25 bg-primary/[0.07]">
                          {manufacturers.map((manufacturer, manufacturerIndex) => {
                            const manufacturerActive = selectedManufacturersSet.has(
                              manufacturer.id,
                            );

                            return (
                              <button
                                key={manufacturer.id}
                                type="button"
                                aria-pressed={manufacturerActive}
                                className={[
                                  "flex w-full items-center justify-between px-5 py-3 text-left text-sm font-semibold transition-colors",
                                  manufacturerIndex === 0 ? "" : "border-t border-primary/20",
                                  manufacturerActive
                                    ? "bg-primary/[0.12] text-[#a9d5ff]"
                                    : "text-[#d2e8ff] hover:bg-primary/[0.09]",
                                ].join(" ")}
                                onClick={() => toggleManufacturer(manufacturer.id)}
                              >
                                <span className="min-w-0 flex-1 truncate">
                                  {manufacturer.label}
                                </span>
                                {manufacturerActive ? (
                                  <Check aria-hidden="true" className="ml-3 h-4 w-4 shrink-0" />
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      )
                    ) : null}
                  </div>
                );
              })}
            </div>

            <div className="mt-4 flex items-center justify-between gap-3">
              <button
                type="button"
                className="rounded-xl border border-border/70 bg-background px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55 disabled:cursor-not-allowed disabled:opacity-60"
                disabled={activeFilterCount === 0}
                onClick={() => {
                  setSelectedCategoryId(null);
                  setSelectedManufacturerIds([]);
                }}
              >
                Сбросить
              </button>

              <div className="text-right text-xs text-muted-foreground">
                {activeFilterCount === 0 ? "Показаны все товары" : filtersSummary}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {toast ? (
        <div className="pointer-events-none fixed inset-x-0 z-30 flex justify-center px-4 [bottom:calc(env(safe-area-inset-bottom,0px)+5.2rem)]">
          <div
            key={toast.key}
            className="catalog-toast-enter w-full max-w-md rounded-2xl border border-border/80 bg-[linear-gradient(135deg,hsl(var(--card))_0%,hsl(var(--secondary))_100%)] px-4 py-3.5 text-sm font-semibold text-card-foreground shadow-[0_14px_40px_rgba(15,23,42,0.18)] backdrop-blur-xl"
          >
            <div className="flex items-center gap-3">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary/16 text-primary">
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" aria-hidden="true">
                  <path
                    d="M9.6 16.2 5.8 12.4 4.4 13.8l5.2 5.2L20 8.6l-1.4-1.4z"
                    className="fill-current"
                  />
                </svg>
              </span>
              <span className="leading-tight">{toast.message}</span>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
