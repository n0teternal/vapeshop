import { ArrowRight, CalendarDays, Minus, Plus, ShoppingBag } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { trackProductEvent } from "../analytics/productAnalytics";
import { ApiError, apiGet, apiPost, buildApiHeaders } from "../api/client";
import { useCustomerAuth } from "../auth/CustomerAuthProvider";
import { ProductImagePreview } from "../components/ProductImagePreview";
import {
  DeliveryAddressMap,
  getDeliveryDistanceZone,
  type DeliveryMapSelection,
} from "../components/DeliveryAddressMap";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { buildApiUrl, DELIVERY_UPGRADES_ENABLED } from "../config";
import {
  calculateCartPromotionDiscount,
  type ActivePromotionRule,
  type ActivePromotionsResponse,
} from "../promotions/cartPromotions";
import {
  readCachedDeliveryPricingSettings,
  writeCachedDeliveryPricingSettings,
  type DeliveryPeakSurchargeRule,
  type DeliveryPricingSettings,
  type DeliveryPricingRule,
} from "../lib/deliveryPricingCache";
import {
  getOrderEditRemainingMs,
  useAppState,
  type CartItem,
  type City,
  type DeliveryMethod,
} from "../state/AppStateProvider";
import { fetchCatalog, type CatalogItem } from "../supabase/catalog";
import { useTelegram } from "../telegram/TelegramProvider";
import { playUiSound, prepareUiSound } from "../utils/uiSound";
import {
  normalizeCatalogCategoryId,
  type CatalogFilterCategoryId,
} from "./CatalogPage";

function formatPriceRub(value: number): string {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    maximumFractionDigits: 0,
  }).format(value);
}

type OrderApiSuccess = {
  ok: true;
  orderId: string;
  notified: boolean;
};

type OrderApiError = {
  ok: false;
  error: { code: string; message: string };
};

type OrderSuccessState = {
  notified: boolean;
  kind: "created" | "updated";
};

type ReferralOverviewBalance = {
  pointsBalance: number;
  rewardPoints?: {
    pointsExpireAfterDays?: number;
    pointsMaxSpendPercent?: number;
  };
};

type CouponPreviewResponse = {
  code: string;
  discountAmount: number;
  categorySlug: string | null;
  requiresPreviousOrder: boolean;
  minOrderSum?: number;
  source?: "referral_first_order" | "reactivation_30d";
  label?: string;
  expiresAt?: string | null;
};

const DEFAULT_POINTS_EXPIRE_AFTER_DAYS = 30;
const DEFAULT_POINTS_MAX_SPEND_PERCENT = 50;
const CHECKOUT_REQUEST_STORAGE_KEY = "vapeshop:checkout-request:v1";
const CHECKOUT_SERVER_ERROR_MESSAGE =
  "Не удалось подтвердить заказ. Корзина сохранена. Проверьте раздел «Мои заказы» перед повторной попыткой.";
const BLG_JUNE_2026_DELIVERY_TIME_SLOTS = [
  "11:00-13:00",
  "13:00-15:00",
  "15:00-17:00",
  "17:00-19:00",
  "19:00-21:00",
  "21:00-23:00",
  "23:00-00:00",
] as const;

const BLG_WEEKDAY_DELIVERY_TIME_SLOTS = [
  "11:00-13:00",
  "13:00-15:00",
  "15:00-17:00",
  "17:00-19:00",
  "19:00-21:00",
  "21:00-23:00",
  "23:00-00:00",
] as const;

const BLG_WEEKEND_DELIVERY_TIME_SLOTS = [
  "11:00-13:00",
  "13:00-15:00",
  "14:00-16:00",
  "16:00-18:00",
  "18:00-20:00",
  "20:00-22:00",
  "22:00-00:00",
] as const;

type DeliveryTimeSlot =
  | (typeof BLG_JUNE_2026_DELIVERY_TIME_SLOTS)[number]
  | (typeof BLG_WEEKEND_DELIVERY_TIME_SLOTS)[number];

type CheckoutRequestIdentity = {
  fingerprint: string;
  requestId: string;
};

async function getCheckoutRequestIdentity(
  payload: unknown,
  currentIdentity: CheckoutRequestIdentity | null,
): Promise<CheckoutRequestIdentity> {
  const serialized = JSON.stringify(payload);
  let fingerprint: string;
  let canPersist = false;

  try {
    const bytes = new TextEncoder().encode(serialized);
    const digest = await window.crypto.subtle.digest("SHA-256", bytes);
    fingerprint = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    canPersist = true;
  } catch {
    // Older or restricted browsers still get in-page duplicate protection.
    fingerprint = `memory:${serialized}`;
  }

  if (currentIdentity?.fingerprint === fingerprint) return currentIdentity;

  const storageKey = `${CHECKOUT_REQUEST_STORAGE_KEY}:${fingerprint}`;
  if (canPersist) {
    try {
      const requestId = window.sessionStorage.getItem(storageKey);
      if (
        requestId &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          requestId,
        )
      ) {
        return { fingerprint, requestId };
      }
    } catch {
      // Replace an invalid session cache with a fresh request id.
    }
  }

  const requestId = createRequestUuid();
  const identity = { fingerprint, requestId };
  if (canPersist) {
    try {
      window.sessionStorage.setItem(storageKey, requestId);
    } catch {
      // Session storage is optional; the component ref still protects retries.
    }
  }
  return identity;
}

function createRequestUuid(): string {
  if (typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();

  const bytes = new Uint8Array(16);
  if (typeof window.crypto.getRandomValues === "function") {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`;
}

function clearCheckoutRequestIdentity(identity: CheckoutRequestIdentity): void {
  try {
    window.sessionStorage.removeItem(
      `${CHECKOUT_REQUEST_STORAGE_KEY}:${identity.fingerprint}`,
    );
  } catch {
    // Session storage is optional.
  }
}

async function fetchOrderWithRetry(url: string, init: RequestInit): Promise<Response> {
  let lastError: unknown = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(url, init);
      if (response.status < 500 || attempt === 1) return response;
      await response.clone().arrayBuffer().catch(() => undefined);
      lastError = new Error("Temporary order service error");
    } catch (error) {
      lastError = error;
      if (attempt === 1) throw error;
    }

    await new Promise<void>((resolve) => window.setTimeout(resolve, 350));
  }

  throw lastError instanceof Error ? lastError : new Error("Order request failed");
}

const BLG_ORDER_CUTOFF_BY_TIME_SLOT: Record<
  DeliveryTimeSlot,
  { dayOffset: number; minutesOfDay: number }
> = {
  "11:00-13:00": { dayOffset: -1, minutesOfDay: 0 },
  "13:00-15:00": { dayOffset: 0, minutesOfDay: 13 * 60 },
  "15:00-17:00": { dayOffset: 0, minutesOfDay: 15 * 60 },
  "17:00-19:00": { dayOffset: 0, minutesOfDay: 17 * 60 },
  "19:00-21:00": { dayOffset: 0, minutesOfDay: 19 * 60 },
  "21:00-23:00": { dayOffset: 0, minutesOfDay: 21 * 60 },
  "23:00-00:00": { dayOffset: 0, minutesOfDay: 23 * 60 },
  "14:00-16:00": { dayOffset: 0, minutesOfDay: 0 },
  "16:00-18:00": { dayOffset: 0, minutesOfDay: 16 * 60 },
  "18:00-20:00": { dayOffset: 0, minutesOfDay: 18 * 60 },
  "20:00-22:00": { dayOffset: 0, minutesOfDay: 20 * 60 },
  "22:00-00:00": { dayOffset: 0, minutesOfDay: 22 * 60 },
};
const BLG_DELIVERY_FEE_RUB = 150;
const BLG_FREE_DELIVERY_THRESHOLD_RUB = 1500;
const BLG_DELIVERY_THRESHOLD_DISCOUNT_RUB = 150;
const EXPRESS_DELIVERY_SURCHARGE_RUB = 200;
const DEFAULT_BLG_DELIVERY_PRICING: DeliveryPricingSettings = {
  citySlug: "blg",
  freeDeliveryThresholdRub: BLG_FREE_DELIVERY_THRESHOLD_RUB,
  baseFeeRub: BLG_DELIVERY_FEE_RUB,
  // Must stay aligned with the backend fallback and the zones shown on the map.
  rules: [
    { minDistanceKm: 3, feeRub: 200 },
    { minDistanceKm: 5, feeRub: 250 },
  ],
  peakSurchargeRules: [],
};
const FREE_DELIVERY_RECOMMENDATION_LIMIT = 8;
const DELIVERY_FIELD_HIGHLIGHT_CLASS_NAME =
  "border-sky-300/70 focus:ring-sky-200/70 focus-visible:ring-sky-200/70";
const DELIVERY_MAP_SELECTION_STORAGE_KEY = "vapeshop:cart:delivery-map-selection:v1";
const DELIVERY_MAP_SELECTION_STORAGE_TTL_MS = 24 * 60 * 60 * 1000;
const DELIVERY_DISTANCE_DEBUG_TG_USER_ID = 1208488286;

const CITY_UTC_OFFSET_MINUTES: Record<City, number> = {
  vvo: 10 * 60,
  blg: 9 * 60,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

type StoredDeliveryMapSelection = {
  city: City;
  addressKey: string;
  selection: DeliveryMapSelection;
  updatedAt: number;
};

function normalizeDeliveryMapAddressKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function isDeliveryMapZoneId(value: unknown): value is DeliveryMapSelection["zone"]["id"] {
  return value === "near" || value === "middle" || value === "far" || value === "manual";
}

function isDeliveryMapSelection(value: unknown): value is DeliveryMapSelection {
  if (!isRecord(value)) return false;
  if (typeof value.address !== "string" || value.address.trim().length === 0) return false;
  if (
    typeof value.lat !== "number" ||
    !Number.isFinite(value.lat) ||
    Math.abs(value.lat) > 90 ||
    typeof value.lon !== "number" ||
    !Number.isFinite(value.lon) ||
    Math.abs(value.lon) > 180 ||
    typeof value.distanceKm !== "number" ||
    !Number.isFinite(value.distanceKm) ||
    value.distanceKm < 0
  ) {
    return false;
  }

  const zone = value.zone;
  return (
    isRecord(zone) &&
    isDeliveryMapZoneId(zone.id) &&
    typeof zone.title === "string" &&
    typeof zone.feeHint === "string" &&
    typeof zone.toneClassName === "string"
  );
}

function readStoredDeliveryMapSelection(): StoredDeliveryMapSelection | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = window.sessionStorage.getItem(DELIVERY_MAP_SELECTION_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;

    const city = parsed.city;
    const addressKey = parsed.addressKey;
    const updatedAt = parsed.updatedAt;
    const selection = parsed.selection;
    if (city !== "vvo" && city !== "blg") return null;
    if (typeof addressKey !== "string" || addressKey.length === 0) return null;
    if (typeof updatedAt !== "number" || !Number.isFinite(updatedAt)) return null;
    if (Date.now() - updatedAt > DELIVERY_MAP_SELECTION_STORAGE_TTL_MS) return null;
    if (!isDeliveryMapSelection(selection)) return null;

    return { city, addressKey, selection, updatedAt };
  } catch {
    return null;
  }
}

function writeStoredDeliveryMapSelection(params: {
  city: City;
  selection: DeliveryMapSelection;
}): void {
  if (typeof window === "undefined") return;

  try {
    const stored: StoredDeliveryMapSelection = {
      city: params.city,
      addressKey: normalizeDeliveryMapAddressKey(params.selection.address),
      selection: params.selection,
      updatedAt: Date.now(),
    };
    window.sessionStorage.setItem(
      DELIVERY_MAP_SELECTION_STORAGE_KEY,
      JSON.stringify(stored),
    );
  } catch {
    // Storage is a convenience cache; checkout validation still protects pricing.
  }
}

function clearStoredDeliveryMapSelection(): void {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.removeItem(DELIVERY_MAP_SELECTION_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function parseOrderApiResponse(value: unknown): OrderApiSuccess | OrderApiError {
  if (!isRecord(value) || typeof value.ok !== "boolean") {
    return {
      ok: false,
      error: { code: "BAD_RESPONSE", message: "Invalid API response" },
    };
  }

  if (value.ok === true) {
    const orderId = value.orderId;
    const notified = value.notified;
    if (typeof orderId === "string" && typeof notified === "boolean") {
      return { ok: true, orderId, notified };
    }
    return {
      ok: false,
      error: { code: "BAD_RESPONSE", message: "Invalid API response" },
    };
  }

  const error = value.error;
  if (
    isRecord(error) &&
    typeof error.code === "string" &&
    typeof error.message === "string"
  ) {
    return { ok: false, error: { code: error.code, message: error.message } };
  }

  return { ok: false, error: { code: "BAD_RESPONSE", message: "Invalid API response" } };
}

function getTodayIsoDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getTodayIsoDateForCity(city: City | null, nowMs: number = Date.now()): string {
  if (!city) return getTodayIsoDate();

  const offsetMinutes = CITY_UTC_OFFSET_MINUTES[city];
  const adjusted = new Date(nowMs + offsetMinutes * 60_000);
  const year = adjusted.getUTCFullYear();
  const month = String(adjusted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(adjusted.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getNextIsoDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;

  const next = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 1),
  );
  const year = next.getUTCFullYear();
  const month = String(next.getUTCMonth() + 1).padStart(2, "0");
  const day = String(next.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseIsoDate(value: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;

  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

function isWeekendIsoDate(value: string): boolean {
  const parsed = parseIsoDate(value);
  if (!parsed) return false;

  const dayOfWeek = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)).getUTCDay();
  return dayOfWeek === 0 || dayOfWeek === 6;
}

function isBlgJune2026DeliveryScheduleDate(value: string): boolean {
  const parsed = parseIsoDate(value);
  return parsed?.year === 2026 && parsed.month === 6;
}

function getBlgDeliveryTimeSlotsForDate(deliveryDate: string): readonly DeliveryTimeSlot[] {
  if (isBlgJune2026DeliveryScheduleDate(deliveryDate)) {
    return BLG_JUNE_2026_DELIVERY_TIME_SLOTS;
  }

  return isWeekendIsoDate(deliveryDate)
    ? BLG_WEEKEND_DELIVERY_TIME_SLOTS
    : BLG_WEEKDAY_DELIVERY_TIME_SLOTS;
}

function getCityLocalDateTimeMs(params: {
  city: City;
  parsedDate: { year: number; month: number; day: number };
  dayOffset?: number;
  minutesOfDay: number;
}): number {
  const hours = Math.floor(params.minutesOfDay / 60);
  const minutes = params.minutesOfDay % 60;

  return (
    Date.UTC(
      params.parsedDate.year,
      params.parsedDate.month - 1,
      params.parsedDate.day + (params.dayOffset ?? 0),
      hours,
      minutes,
    ) -
    CITY_UTC_OFFSET_MINUTES[params.city] * 60_000
  );
}

function formatDeliveryDatePickerValue(value: string): string {
  if (!value) return "";

  const [year, month, day] = value.split("-");
  if (!year || !month || !day) return value;
  return `${day}.${month}.${year}`;
}

function getMinDeliveryDateForCity(city: City | null, nowMs: number = Date.now()): string {
  const today = getTodayIsoDateForCity(city, nowMs);
  if (city !== "blg") return today;

  const hasOpenSlotsToday = getBlgDeliveryTimeSlotsForDate(today).some((slot) =>
    isDeliveryTimeSlotAvailable({
      city,
      deliveryDate: today,
      slot,
      nowMs,
    }),
  );

  return hasOpenSlotsToday ? today : getNextIsoDate(today);
}

function isDeliveryTimeSlotAvailable(params: {
  city: City | null;
  deliveryDate: string;
  slot: DeliveryTimeSlot;
  nowMs: number;
}): boolean {
  if (params.city !== "blg") return true;
  if (params.deliveryDate.trim().length === 0) return true;

  const parsedDate = parseIsoDate(params.deliveryDate);
  const cutoff = BLG_ORDER_CUTOFF_BY_TIME_SLOT[params.slot];
  if (!parsedDate || !cutoff) return false;

  const cutoffMs = getCityLocalDateTimeMs({
    city: params.city,
    parsedDate,
    dayOffset: cutoff.dayOffset,
    minutesOfDay: cutoff.minutesOfDay,
  });

  return params.nowMs < cutoffMs;
}

function getMatchedDeliveryPricingRule(params: {
  distanceKm?: number | null;
  pricing: DeliveryPricingSettings;
}): DeliveryPricingRule | null {
  const distanceKm = params.distanceKm;
  if (typeof distanceKm !== "number" || !Number.isFinite(distanceKm)) return null;

  let matchedRule: DeliveryPricingRule | null = null;
  for (const rule of [...params.pricing.rules].sort((a, b) => a.minDistanceKm - b.minDistanceKm)) {
    if (distanceKm > rule.minDistanceKm) {
      matchedRule = rule;
    }
  }

  return matchedRule;
}

function minutesFromTimeOfDay(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match?.[1] || !match[2]) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function splitTimeInterval(startMinutes: number, endMinutes: number): Array<[number, number]> {
  if (startMinutes < endMinutes) return [[startMinutes, endMinutes]];
  return [
    [startMinutes, 24 * 60],
    [0, endMinutes],
  ];
}

function timeIntervalsOverlap(
  firstStartMinutes: number,
  firstEndMinutes: number,
  secondStartMinutes: number,
  secondEndMinutes: number,
): boolean {
  const firstParts = splitTimeInterval(firstStartMinutes, firstEndMinutes);
  const secondParts = splitTimeInterval(secondStartMinutes, secondEndMinutes);

  return firstParts.some(([firstStart, firstEnd]) =>
    secondParts.some(
      ([secondStart, secondEnd]) =>
        Math.max(firstStart, secondStart) < Math.min(firstEnd, secondEnd),
    ),
  );
}

function parseDeliveryTimeSlotMinutes(value: string | null | undefined): {
  startMinutes: number;
  endMinutes: number;
} | null {
  if (!value) return null;
  const [startTime, endTime] = value.split("-");
  if (!startTime || !endTime) return null;
  const startMinutes = minutesFromTimeOfDay(startTime);
  const endMinutes = minutesFromTimeOfDay(endTime);
  if (startMinutes === null || endMinutes === null || startMinutes === endMinutes) return null;
  return { startMinutes, endMinutes };
}

function getMatchedPeakSurchargeRule(params: {
  deliveryTimeSlot: string | null | undefined;
  pricing: DeliveryPricingSettings;
}): DeliveryPeakSurchargeRule | null {
  const parsedSlot = parseDeliveryTimeSlotMinutes(params.deliveryTimeSlot);
  if (!parsedSlot) return null;

  let matchedRule: DeliveryPeakSurchargeRule | null = null;
  for (const rule of params.pricing.peakSurchargeRules) {
    const ruleStartMinutes = minutesFromTimeOfDay(rule.startTime);
    const ruleEndMinutes = minutesFromTimeOfDay(rule.endTime);
    if (ruleStartMinutes === null || ruleEndMinutes === null) continue;
    if (ruleStartMinutes === ruleEndMinutes) continue;
    if (
      timeIntervalsOverlap(
        parsedSlot.startMinutes,
        parsedSlot.endMinutes,
        ruleStartMinutes,
        ruleEndMinutes,
      ) &&
      (!matchedRule || rule.surchargeRub > matchedRule.surchargeRub)
    ) {
      matchedRule = rule;
    }
  }

  return matchedRule;
}

function getBlgDeliveryFeeRub(params: {
  itemsSubtotalRub: number;
  distanceKm?: number | null;
  deliveryTimeSlot: string | null | undefined;
  pricing: DeliveryPricingSettings;
  ignoreDeliveryThresholdDiscount?: boolean;
}): number {
  const matchedPeakSurchargeRule = getMatchedPeakSurchargeRule({
    deliveryTimeSlot: params.deliveryTimeSlot,
    pricing: params.pricing,
  });
  const peakSurchargeRub = matchedPeakSurchargeRule?.surchargeRub ?? 0;
  const matchedDistanceRule = getMatchedDeliveryPricingRule({
    distanceKm: params.distanceKm,
    pricing: params.pricing,
  });
  const paidDeliveryFee =
    (matchedDistanceRule?.feeRub ?? params.pricing.baseFeeRub) + peakSurchargeRub;

  if (
    params.ignoreDeliveryThresholdDiscount !== true &&
    params.itemsSubtotalRub >= params.pricing.freeDeliveryThresholdRub
  ) {
    return Math.max(0, paidDeliveryFee - BLG_DELIVERY_THRESHOLD_DISCOUNT_RUB);
  }

  return paidDeliveryFee;
}

function getCartItemUnitPrice(item: CartItem): number {
  return item.price;
}

type RecommendationCategoryId = CatalogFilterCategoryId | "other";

type FreeDeliveryRecommendation = {
  item: CatalogItem;
  reason: string;
};

const SMALL_DEFICIT_RECOMMENDATION_CATEGORIES = new Set<RecommendationCategoryId>([
  "cartridge",
  "liquid",
]);
const LARGE_DEFICIT_RECOMMENDATION_CATEGORIES = new Set<RecommendationCategoryId>([
  "disposable",
]);
const BLOCKED_FREE_DELIVERY_RECOMMENDATION_CATEGORIES = new Set<RecommendationCategoryId>([
  "pod",
  "tobacco",
]);

function normalizeRecommendationCategory(value: string | null | undefined): RecommendationCategoryId {
  return normalizeCatalogCategoryId(value ?? "") ?? "other";
}

function formatRecommendationCategory(value: string | null | undefined): string {
  const normalized = normalizeRecommendationCategory(value);
  const labels: Record<RecommendationCategoryId, string> = {
    liquid: "Жидкости",
    disposable: "Одноразки",
    pod: "Pod",
    cartridge: "Картриджи",
    tobacco: "Табак",
    other: "Товары",
  };
  return labels[normalized];
}

function getFreeDeliveryRecommendationCategories(
  amountToFreeDelivery: number,
): Set<RecommendationCategoryId> {
  return amountToFreeDelivery <= 500
    ? SMALL_DEFICIT_RECOMMENDATION_CATEGORIES
    : LARGE_DEFICIT_RECOMMENDATION_CATEGORIES;
}

function getFreeDeliveryRecommendationReason(amountToFreeDelivery: number): string {
  return amountToFreeDelivery <= 500 ? "Дешево добить" : "Одноразка до скидки";
}

function buildFreeDeliveryRecommendations(params: {
  catalogItems: CatalogItem[];
  amountToFreeDelivery: number;
}): FreeDeliveryRecommendation[] {
  const allowedCategories = getFreeDeliveryRecommendationCategories(params.amountToFreeDelivery);

  const uniqueEligibleItems = new Map<string, CatalogItem>();
  for (const item of params.catalogItems) {
    if (!item.inStock || item.price < params.amountToFreeDelivery) continue;
    const category = normalizeRecommendationCategory(item.categorySlug);
    if (BLOCKED_FREE_DELIVERY_RECOMMENDATION_CATEGORIES.has(category)) continue;
    if (!allowedCategories.has(category)) continue;
    uniqueEligibleItems.set(item.id, item);
  }

  return Array.from(uniqueEligibleItems.values())
    .sort((a, b) => a.price - b.price || a.title.localeCompare(b.title, "ru"))
    .slice(0, FREE_DELIVERY_RECOMMENDATION_LIMIT)
    .map((item) => ({
      item,
      reason: getFreeDeliveryRecommendationReason(params.amountToFreeDelivery),
    }));
}

function isValidPhoneInput(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 20 && value.trim().length <= 40;
}

function OrderSuccessScreen({
  order,
}: {
  order: OrderSuccessState;
}) {
  const isUpdate = order.kind === "updated";
  const title = isUpdate ? "Заказ обновлён" : "Заказ принят";
  const description = isUpdate
    ? "Изменения уже передали администратору."
    : order.notified
      ? "Мы уже передали его администратору."
      : "Заказ сохранён — администратор увидит его в системе.";

  return (
    <section className="order-success-screen" aria-labelledby="order-success-title">
      <div className="order-success-screen__mark" aria-hidden="true">
        <svg viewBox="0 0 48 48" fill="none">
          <circle className="order-success-screen__mark-ring" cx="24" cy="24" r="19" />
          <path className="order-success-screen__mark-check" d="m16 24.5 5.2 5.1L32.5 18" />
        </svg>
      </div>

      <div className="order-success-screen__copy">
        <h1 id="order-success-title">{title}</h1>
        <p>{description}</p>
      </div>

      <div className="order-success-screen__actions">
        <Button
          asChild
          className="h-12 w-full rounded-xl text-[15px] font-bold shadow-[0_12px_28px_rgba(0,164,255,0.16)]"
        >
          <Link to="/orders">
            Перейти к заказам
            <ArrowRight className="ml-2 h-4 w-4" strokeWidth={2.4} />
          </Link>
        </Button>
        <Button
          asChild
          variant="ghost"
          className="h-10 w-full rounded-xl text-sm font-semibold text-muted-foreground hover:bg-white/[0.05] hover:text-foreground"
        >
          <Link to="/">Вернуться в каталог</Link>
        </Button>
      </div>
    </section>
  );
}

export function CartPage() {
  const { state, dispatch } = useAppState();
  const { isTelegram, webApp } = useTelegram();
  const { user: websiteUser } = useCustomerAuth();
  const deliveryDateInputRef = useRef<HTMLInputElement | null>(null);
  const checkoutEventCityRef = useRef<City | null>(null);
  const checkoutRequestIdentityRef = useRef<CheckoutRequestIdentity | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [orderSuccess, setOrderSuccess] = useState<OrderSuccessState | null>(null);
  const [pointsBalance, setPointsBalance] = useState(0);
  const [pointsEnabled, setPointsEnabled] = useState(false);
  const [pointsLoading, setPointsLoading] = useState(false);
  const [pointsError, setPointsError] = useState<string | null>(null);
  const [pointsExpireAfterDays, setPointsExpireAfterDays] = useState(
    DEFAULT_POINTS_EXPIRE_AFTER_DAYS,
  );
  const [pointsMaxSpendPercent, setPointsMaxSpendPercent] = useState(
    DEFAULT_POINTS_MAX_SPEND_PERCENT,
  );
  const [activePromotionRules, setActivePromotionRules] = useState<ActivePromotionRule[]>([]);
  const [couponCode, setCouponCode] = useState("");
  const [couponPreview, setCouponPreview] = useState<CouponPreviewResponse | null>(null);
  const [automaticCouponPreview, setAutomaticCouponPreview] =
    useState<CouponPreviewResponse | null>(null);
  const [couponApplying, setCouponApplying] = useState(false);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [recommendationCatalogItems, setRecommendationCatalogItems] = useState<CatalogItem[]>([]);
  const [recommendationsLoading, setRecommendationsLoading] = useState(false);
  const [deliveryPricing, setDeliveryPricing] = useState<DeliveryPricingSettings>(() =>
    state.city === "blg"
      ? readCachedDeliveryPricingSettings("blg") ?? DEFAULT_BLG_DELIVERY_PRICING
      : DEFAULT_BLG_DELIVERY_PRICING,
  );
  const [deliveryMapSelection, setDeliveryMapSelection] =
    useState<DeliveryMapSelection | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const cityToday = useMemo(() => getTodayIsoDateForCity(state.city, nowMs), [state.city, nowMs]);
  const minDeliveryDate = useMemo(
    () => getMinDeliveryDateForCity(state.city, nowMs),
    [state.city, nowMs],
  );
  const checkoutDraft = state.checkoutDraft;
  const orderEditSession = state.orderEditSession;
  const isAdminOrderEditSession = orderEditSession?.source === "admin";
  const deliveryUpgradesAvailable = DELIVERY_UPGRADES_ENABLED && state.city === "blg";
  const effectiveDeliveryMethod =
    deliveryUpgradesAvailable || checkoutDraft.deliveryMethod !== "express"
      ? checkoutDraft.deliveryMethod
      : "delivery";
  const isExpressDelivery = effectiveDeliveryMethod === "express";
  const isAddressDeliveryMethod =
    effectiveDeliveryMethod === "delivery" || isExpressDelivery;
  const isRegularBlgDelivery =
    state.city === "blg" && effectiveDeliveryMethod === "delivery";
  const discountsAllowed =
    effectiveDeliveryMethod === "pickup" ||
    effectiveDeliveryMethod === "delivery" ||
    effectiveDeliveryMethod === "express";
  const showDeliveryMap = deliveryUpgradesAvailable && isAddressDeliveryMethod;
  const showDeliveryDistanceDebug =
    isTelegram && webApp.initDataUnsafe?.user?.id === DELIVERY_DISTANCE_DEBUG_TG_USER_ID;
  const canUseLoyalty = isTelegram || websiteUser !== null;
  const requiresWebsiteSignIn = !isTelegram && websiteUser === null && !orderEditSession;
  const requiresGuestPhone = !isTelegram && !orderEditSession;
  const hasRequiredGuestPhone =
    !requiresGuestPhone || isValidPhoneInput(checkoutDraft.phone);
  const editSessionExpired = orderEditSession && !isAdminOrderEditSession
    ? getOrderEditRemainingMs(orderEditSession, nowMs) <= 0
    : false;
  const showBlgDeliverySchedule = isRegularBlgDelivery;
  // An admin edit changes product lines only. The API keeps the order's
  // existing address, delivery method and slot, while those controls are
  // deliberately hidden in this mode. Do not make the item update depend on
  // hidden regular-delivery fields.
  const requiresBlgDeliverySchedule = showBlgDeliverySchedule && !isAdminOrderEditSession;
  const promoCodesAvailable = state.city === "blg" && discountsAllowed;
  const personalCouponsAvailable = discountsAllowed;

  useEffect(() => {
    if (!state.city || checkoutEventCityRef.current === state.city) return;

    checkoutEventCityRef.current = state.city;
    trackProductEvent("checkout_view", state.city);
  }, [state.city]);

  const availableDeliveryTimeSlots = useMemo(
    () =>
      getBlgDeliveryTimeSlotsForDate(checkoutDraft.deliveryDate).filter((slot) =>
        isDeliveryTimeSlotAvailable({
          city: state.city,
          deliveryDate: checkoutDraft.deliveryDate,
          slot,
          nowMs,
        }),
      ),
    [checkoutDraft.deliveryDate, nowMs, state.city],
  );
  const selectedDateHasNoAvailableSlots =
    showBlgDeliverySchedule &&
    checkoutDraft.deliveryDate.trim().length > 0 &&
    availableDeliveryTimeSlots.length === 0;
  const selectedDeliveryDateIsBeforeMin =
    showBlgDeliverySchedule &&
    checkoutDraft.deliveryDate.trim().length > 0 &&
    checkoutDraft.deliveryDate < minDeliveryDate;
  const regularItemsTotal = useMemo(() => {
    return state.cart.reduce((sum, item) => sum + item.price * item.qty, 0);
  }, [state.cart]);
  const expressItemsTotal = useMemo(() => {
    return state.cart.reduce(
      (sum, item) =>
        sum + getCartItemUnitPrice(item) * item.qty,
      0,
    );
  }, [state.cart]);
  const cartItemCount = useMemo(
    () => state.cart.reduce((sum, item) => sum + item.qty, 0),
    [state.cart],
  );
  const itemsTotal = isExpressDelivery ? expressItemsTotal : regularItemsTotal;
  const showDeliveryTypeOptions = state.city === "blg" && isAddressDeliveryMethod;
  const confirmedDeliveryMapSelection = useMemo(() => {
    if (
      !deliveryMapSelection ||
      normalizeDeliveryMapAddressKey(deliveryMapSelection.address) !==
        normalizeDeliveryMapAddressKey(checkoutDraft.address)
    ) {
      return null;
    }

    // A cached address selection may have been created before an operator
    // changed the tariff rules. Rebuild its label from current pricing so the
    // map, checkout preview and server all describe the same tier.
    return {
      ...deliveryMapSelection,
      zone: getDeliveryDistanceZone({
        distanceKm: deliveryMapSelection.distanceKm,
        baseFeeRub: deliveryPricing.baseFeeRub,
        pricingRules: deliveryPricing.rules,
      }),
    };
  }, [
    checkoutDraft.address,
    deliveryMapSelection,
    deliveryPricing.baseFeeRub,
    deliveryPricing.rules,
  ]);
  const regularDeliveryFee =
    state.city === "blg"
      ? getBlgDeliveryFeeRub({
          itemsSubtotalRub: regularItemsTotal,
          distanceKm: confirmedDeliveryMapSelection?.distanceKm ?? null,
          deliveryTimeSlot: checkoutDraft.deliveryTimeSlot || null,
          pricing: deliveryPricing,
        })
      : 0;
  const expressDeliveryFee =
    (state.city === "blg"
      ? getBlgDeliveryFeeRub({
          itemsSubtotalRub: expressItemsTotal,
          distanceKm: confirmedDeliveryMapSelection?.distanceKm ?? null,
          deliveryTimeSlot: null,
          pricing: deliveryPricing,
          ignoreDeliveryThresholdDiscount: true,
        })
      : 0) + EXPRESS_DELIVERY_SURCHARGE_RUB;
  // Distance only selects a higher tariff. If Maps cannot resolve an address,
  // checkout continues with the regular base delivery fee.
  const canUseBaseDeliveryFeeWithoutDistance = true;
  const deliveryMapSelectionRequired =
    showDeliveryMap &&
    deliveryPricing.rules.length > 0 &&
    checkoutDraft.address.trim().length > 0 &&
    !canUseBaseDeliveryFeeWithoutDistance;
  const matchedPeakSurchargeRule =
    isRegularBlgDelivery
      ? getMatchedPeakSurchargeRule({
        deliveryTimeSlot: checkoutDraft.deliveryTimeSlot || null,
        pricing: deliveryPricing,
      })
      : null;
  const deliveryFee =
    isExpressDelivery
      ? expressDeliveryFee
      : isRegularBlgDelivery
      ? regularDeliveryFee
      : 0;
  const amountToFreeDelivery = isRegularBlgDelivery
    ? Math.max(0, deliveryPricing.freeDeliveryThresholdRub - regularItemsTotal)
    : 0;
  const shouldShowFreeDeliveryRecommendations =
    isRegularBlgDelivery &&
    deliveryFee > 0 &&
    amountToFreeDelivery > 0 &&
    state.cart.length > 0;
  const freeDeliveryRecommendations = useMemo(() => {
    if (!shouldShowFreeDeliveryRecommendations) return [];
    return buildFreeDeliveryRecommendations({
      catalogItems: recommendationCatalogItems,
      amountToFreeDelivery,
    });
  }, [
    amountToFreeDelivery,
    recommendationCatalogItems,
    shouldShowFreeDeliveryRecommendations,
  ]);
  const total = itemsTotal + deliveryFee;
  const promotionDiscount = useMemo(() => {
    if (!discountsAllowed) {
      return { discountAmount: 0, freeQty: 0, title: null };
    }

    return calculateCartPromotionDiscount({
      cart: state.cart,
      rules: activePromotionRules,
      nowMs,
    });
  }, [activePromotionRules, discountsAllowed, nowMs, state.cart]);
  const promotionDiscountAmount = discountsAllowed
    ? Math.min(itemsTotal, promotionDiscount.discountAmount)
    : 0;
  const itemsAfterPromotionDiscount = Math.max(0, itemsTotal - promotionDiscountAmount);
  const totalAfterPromotionDiscount = itemsAfterPromotionDiscount + deliveryFee;
  const appliedCouponPreview = couponPreview ?? automaticCouponPreview;
  const couponDiscountAmount = orderEditSession || !personalCouponsAvailable
    ? 0
    : Math.min(itemsAfterPromotionDiscount, appliedCouponPreview?.discountAmount ?? 0);
  const totalAfterCouponDiscount = Math.max(
    0,
    totalAfterPromotionDiscount - couponDiscountAmount,
  );
  const itemsAfterCouponDiscount = Math.max(
    0,
    itemsAfterPromotionDiscount - couponDiscountAmount,
  );

  const maxPointsByOrderTotal = useMemo(() => {
    if (!discountsAllowed) return 0;
    return Math.max(0, Math.floor((itemsAfterCouponDiscount * pointsMaxSpendPercent) / 100));
  }, [discountsAllowed, itemsAfterCouponDiscount, pointsMaxSpendPercent]);

  const maxPointsToSpend = useMemo(() => {
    return Math.max(0, Math.min(pointsBalance, maxPointsByOrderTotal));
  }, [maxPointsByOrderTotal, pointsBalance]);

  const fixedEditPointsToSpend = orderEditSession
    ? Math.max(0, Math.min(orderEditSession.discountAmount, maxPointsByOrderTotal))
    : 0;
  const pointsToSpend = orderEditSession
    ? discountsAllowed
      ? fixedEditPointsToSpend
      : 0
    : pointsEnabled
      ? maxPointsToSpend
      : 0;
  const totalToPay = Math.max(0, totalAfterCouponDiscount - pointsToSpend);
  const checkoutHasDiscount = discountsAllowed && totalToPay < total;
  const checkoutButtonLabel = submitting
    ? orderEditSession
      ? "Обновляем..."
      : "Отправляем..."
    : orderEditSession
      ? "Обновить заказ"
      : "К оформлению";

  function openDeliveryDatePicker(): void {
    const input = deliveryDateInputRef.current;
    if (!input || submitting) return;

    if (typeof input.showPicker === "function") {
      input.showPicker();
      return;
    }

    input.focus();
    input.click();
  }

  const loadPointsBalance = useCallback(async (): Promise<void> => {
    if (!canUseLoyalty) {
      setPointsBalance(0);
      setPointsEnabled(false);
      setPointsError(null);
      return;
    }

    setPointsLoading(true);
    setPointsError(null);
    try {
      let data: ReferralOverviewBalance;
      try {
        data = await apiGet<ReferralOverviewBalance>(
          "/api/referrals/overview?limit=1&offset=0",
        );
      } catch (firstError: unknown) {
        if (firstError instanceof ApiError && firstError.status < 500) throw firstError;
        await new Promise<void>((resolve) => window.setTimeout(resolve, 350));
        data = await apiGet<ReferralOverviewBalance>(
          "/api/referrals/overview?limit=1&offset=0",
        );
      }
      setPointsBalance(Math.max(0, Math.trunc(data.pointsBalance)));
      const nextExpireAfterDays = data.rewardPoints?.pointsExpireAfterDays;
      if (
        typeof nextExpireAfterDays === "number" &&
        Number.isFinite(nextExpireAfterDays) &&
        nextExpireAfterDays > 0
      ) {
        setPointsExpireAfterDays(Math.trunc(nextExpireAfterDays));
      }

      const nextMaxSpendPercent = data.rewardPoints?.pointsMaxSpendPercent;
      if (
        typeof nextMaxSpendPercent === "number" &&
        Number.isFinite(nextMaxSpendPercent) &&
        nextMaxSpendPercent > 0 &&
        nextMaxSpendPercent <= 100
      ) {
        setPointsMaxSpendPercent(Math.trunc(nextMaxSpendPercent));
      }
    } catch (e: unknown) {
      if (e instanceof ApiError) {
        if (
          e.code === "TG_INIT_DATA_REQUIRED" ||
          e.code === "TG_INIT_DATA_INVALID" ||
          e.code === "TG_INIT_DATA_EXPIRED" ||
          e.code === "AUTH_REQUIRED" ||
          e.code === "AUTH_SESSION_INVALID"
        ) {
          setPointsBalance(0);
          setPointsEnabled(false);
          return;
        }
      }
      setPointsBalance(0);
      setPointsEnabled(false);
      setPointsError("Не удалось загрузить баллы. Заказ можно оформить без их списания.");
    } finally {
      setPointsLoading(false);
    }
  }, [canUseLoyalty]);

  useEffect(() => {
    void loadPointsBalance();
  }, [loadPointsBalance]);

  useEffect(() => {
    setDeliveryMapSelection(null);
    if (!isAddressDeliveryMethod || !state.city) {
      clearStoredDeliveryMapSelection();
    }
  }, [checkoutDraft.deliveryMethod, isAddressDeliveryMethod, state.city]);

  useEffect(() => {
    if (!deliveryMapSelection) return;
    if (
      normalizeDeliveryMapAddressKey(deliveryMapSelection.address) ===
      normalizeDeliveryMapAddressKey(checkoutDraft.address)
    ) {
      return;
    }

    setDeliveryMapSelection(null);
    clearStoredDeliveryMapSelection();
  }, [checkoutDraft.address, deliveryMapSelection]);

  useEffect(() => {
    if (!showDeliveryMap || !state.city) return;
    if (deliveryMapSelection) return;

    const addressKey = normalizeDeliveryMapAddressKey(checkoutDraft.address);
    if (!addressKey) return;

    const stored = readStoredDeliveryMapSelection();
    if (!stored) return;
    if (stored.city !== state.city) return;
    if (stored.addressKey !== addressKey) return;

    setDeliveryMapSelection(stored.selection);
  }, [checkoutDraft.address, deliveryMapSelection, showDeliveryMap, state.city]);

  useEffect(() => {
    let cancelled = false;

    if (!state.city || !discountsAllowed) {
      setActivePromotionRules([]);
      return () => {
        cancelled = true;
      };
    }

    const query = new URLSearchParams({ citySlug: state.city }).toString();
    apiGet<ActivePromotionsResponse>(`/api/promotions/active?${query}`, { withTelegramAuth: false })
      .then((data) => {
        if (cancelled) return;
        setActivePromotionRules(data.items);
      })
      .catch(() => {
        if (cancelled) return;
        setActivePromotionRules([]);
      });

    return () => {
      cancelled = true;
    };
  }, [discountsAllowed, state.city]);

  useEffect(() => {
    let cancelled = false;

    if (state.city !== "blg") {
      setDeliveryPricing(DEFAULT_BLG_DELIVERY_PRICING);
      return () => {
        cancelled = true;
      };
    }

    const cachedSettings = readCachedDeliveryPricingSettings("blg");
    setDeliveryPricing(cachedSettings ?? DEFAULT_BLG_DELIVERY_PRICING);

    const query = new URLSearchParams({ citySlug: state.city }).toString();
    apiGet<DeliveryPricingSettings>(`/api/delivery/pricing?${query}`, {
      withTelegramAuth: false,
    })
      .then((settings) => {
        if (cancelled) return;
        setDeliveryPricing(settings);
        writeCachedDeliveryPricingSettings(settings);
      })
      .catch(() => {
        if (cancelled) return;
        if (!cachedSettings) {
          setDeliveryPricing(DEFAULT_BLG_DELIVERY_PRICING);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [state.city]);

  useEffect(() => {
    let cancelled = false;

    if (!shouldShowFreeDeliveryRecommendations || !state.city) {
      setRecommendationCatalogItems([]);
      setRecommendationsLoading(false);
      return () => {
        cancelled = true;
      };
    }

    setRecommendationsLoading(true);
    fetchCatalog(state.city, { includePromos: true })
      .then((data) => {
        if (cancelled) return;
        setRecommendationCatalogItems(data.items);
      })
      .catch(() => {
        if (cancelled) return;
        setRecommendationCatalogItems([]);
      })
      .finally(() => {
        if (cancelled) return;
        setRecommendationsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [shouldShowFreeDeliveryRecommendations, state.city]);

  useEffect(() => {
    if (orderEditSession || !discountsAllowed) {
      setPointsEnabled(false);
      return;
    }
    if (maxPointsToSpend > 0) return;
    setPointsEnabled(false);
  }, [discountsAllowed, maxPointsToSpend, orderEditSession]);

  useEffect(() => {
    if (promoCodesAvailable) return;
    setCouponCode("");
    setCouponPreview(null);
    setCouponError(null);
  }, [promoCodesAvailable]);

  useEffect(() => {
    let cancelled = false;
    if (
      !personalCouponsAvailable ||
      !canUseLoyalty ||
      orderEditSession ||
      !state.city ||
      itemsAfterPromotionDiscount <= 0
    ) {
      setAutomaticCouponPreview(null);
      return () => {
        cancelled = true;
      };
    }

    void apiPost<CouponPreviewResponse | null>("/api/coupons/preview-active", {
      citySlug: state.city,
      total: itemsAfterPromotionDiscount,
    })
      .then((data) => {
        if (!cancelled) setAutomaticCouponPreview(data);
      })
      .catch(() => {
        if (!cancelled) setAutomaticCouponPreview(null);
      });

    return () => {
      cancelled = true;
    };
  }, [
    canUseLoyalty,
    itemsAfterPromotionDiscount,
    orderEditSession,
    personalCouponsAvailable,
    state.city,
  ]);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, []);

  useEffect(() => {
    if (!checkoutDraft.deliveryTimeSlot) return;
    if (availableDeliveryTimeSlots.includes(checkoutDraft.deliveryTimeSlot as DeliveryTimeSlot)) {
      return;
    }
    dispatch({
      type: "checkout/set",
      patch: { deliveryTimeSlot: "" },
    });
  }, [availableDeliveryTimeSlots, checkoutDraft.deliveryTimeSlot, dispatch]);

  useEffect(() => {
    if (!showBlgDeliverySchedule) return;
    if (!checkoutDraft.deliveryDate) return;
    if (checkoutDraft.deliveryDate >= minDeliveryDate) return;

    dispatch({
      type: "checkout/set",
      patch: { deliveryDate: "", deliveryTimeSlot: "" },
    });
  }, [checkoutDraft.deliveryDate, dispatch, minDeliveryDate, showBlgDeliverySchedule]);

  const hasRequiredBlgDeliverySchedule =
    !requiresBlgDeliverySchedule ||
    (checkoutDraft.deliveryDate.trim().length > 0 &&
      checkoutDraft.deliveryTimeSlot.trim().length > 0 &&
      !selectedDateHasNoAvailableSlots &&
      !selectedDeliveryDateIsBeforeMin);

  const canSubmit =
    state.cart.length > 0 &&
    state.city !== null &&
    !submitting &&
    !couponApplying &&
    !editSessionExpired &&
    !requiresWebsiteSignIn &&
    hasRequiredGuestPhone &&
    hasRequiredBlgDeliverySchedule &&
    (!isAddressDeliveryMethod || checkoutDraft.address.trim().length > 0);
  const canContinueWithoutManualCoupon =
    !orderEditSession &&
    promoCodesAvailable &&
    couponCode.trim().length > 0 &&
    !couponPreview;

  function updateCheckoutDraft(
    patch: Partial<{
      deliveryMethod: DeliveryMethod;
      phone: string;
      address: string;
      comment: string;
      deliveryDate: string;
      deliveryTimeSlot: string;
    }>,
  ): void {
    dispatch({ type: "checkout/set", patch });
  }

  function selectDeliveryMethod(deliveryMethod: DeliveryMethod): void {
    updateCheckoutDraft({
      deliveryMethod,
      deliveryDate: deliveryMethod === "delivery" ? checkoutDraft.deliveryDate : "",
      deliveryTimeSlot: deliveryMethod === "delivery" ? checkoutDraft.deliveryTimeSlot : "",
    });
  }

  function updateDeliveryMapSelection(selection: DeliveryMapSelection | null): void {
    setDeliveryMapSelection(selection);
    if (selection && state.city) {
      writeStoredDeliveryMapSelection({ city: state.city, selection });
      return;
    }
    clearStoredDeliveryMapSelection();
  }

  function updateCouponCode(value: string): void {
    setCouponCode(value);
    setCouponError(null);
    setSubmitError(null);
    setCouponPreview(null);
  }

  async function applyCouponCode(): Promise<void> {
    if (!promoCodesAvailable) {
      setCouponPreview(null);
      setCouponError(null);
      return;
    }

    const code = couponCode.trim();
    if (!code) {
      setCouponPreview(null);
      setCouponError(null);
      return;
    }

    setCouponApplying(true);
    setCouponError(null);
    setSubmitError(null);
    try {
      const data = await apiPost<CouponPreviewResponse>("/api/promocodes/preview", {
        code,
        citySlug: state.city,
        total: itemsAfterPromotionDiscount,
        lines: state.cart.map((item) => ({
          categorySlug: item.categorySlug ?? null,
          total: getCartItemUnitPrice(item) * item.qty,
        })),
      });
      setCouponCode(data.code);
      setCouponPreview(data);
    } catch (e: unknown) {
      setCouponPreview(null);
      setCouponError(e instanceof Error ? e.message : "Не удалось применить промокод");
    } finally {
      setCouponApplying(false);
    }
  }

  async function submitOrder(options: { withoutEnteredCoupon?: boolean } = {}): Promise<void> {
    setSubmitting(true);
    setSubmitError(null);
    let activeCheckoutRequestIdentity: CheckoutRequestIdentity | null = null;

    try {
      if (!state.city) {
        setSubmitError("Сначала выберите город в каталоге.");
        return;
      }

      if (requiresWebsiteSignIn) {
        setSubmitError("Войдите в аккаунт сайта в профиле, чтобы оформить заказ и сохранить бонусы.");
        return;
      }

      if (orderEditSession && editSessionExpired) {
        setSubmitError("Р’СЂРµРјСЏ РЅР° СЂРµРґР°РєС‚РёСЂРѕРІР°РЅРёРµ РёСЃС‚РµРєР»Рѕ. Р—Р°РїСѓСЃС‚РёС‚Рµ РµРіРѕ Р·Р°РЅРѕРІРѕ РІ СѓРїСЂР°РІР»РµРЅРёРё Р·Р°РєР°Р·Р°РјРё.");
        return;
      }

      const trimmedAddress = checkoutDraft.address.trim();
      const trimmedPhone = checkoutDraft.phone.trim();
      if (requiresGuestPhone && !isValidPhoneInput(trimmedPhone)) {
        setSubmitError("Укажите номер телефона.");
        return;
      }

      if (requiresBlgDeliverySchedule && checkoutDraft.deliveryDate.trim().length === 0) {
        setSubmitError("Р’С‹Р±РµСЂРёС‚Рµ РґР°С‚Сѓ РґРѕСЃС‚Р°РІРєРё.");
        return;
      }

      if (requiresBlgDeliverySchedule && checkoutDraft.deliveryDate < minDeliveryDate) {
        setSubmitError(
          minDeliveryDate > cityToday
            ? "На выбранную дату свободных слотов уже нет. Выберите другую дату."
            : "Выберите корректную дату доставки.",
        );
        return;
      }

      if (requiresBlgDeliverySchedule && selectedDateHasNoAvailableSlots) {
        setSubmitError(
          "РќР° РІС‹Р±СЂР°РЅРЅСѓСЋ РґР°С‚Сѓ СЃРІРѕР±РѕРґРЅС‹С… СЃР»РѕС‚РѕРІ СѓР¶Рµ РЅРµС‚. Р’С‹Р±РµСЂРёС‚Рµ РґСЂСѓРіСѓСЋ РґР°С‚Сѓ.",
        );
        return;
      }

      if (requiresBlgDeliverySchedule && checkoutDraft.deliveryTimeSlot.trim().length === 0) {
        setSubmitError("Р’С‹Р±РµСЂРёС‚Рµ РІСЂРµРјСЏ РґРѕСЃС‚Р°РІРєРё.");
        return;
      }
      if (isAddressDeliveryMethod && !trimmedAddress) {
        setSubmitError("Укажите адрес для доставки.");
        return;
      }

      if (deliveryMapSelectionRequired && !confirmedDeliveryMapSelection) {
        setSubmitError(
          "Нажмите поиск рядом с адресом, чтобы посчитать расстояние и доставку.",
        );
        return;
      }

      if (
        requiresBlgDeliverySchedule &&
        checkoutDraft.deliveryTimeSlot.trim().length > 0 &&
        checkoutDraft.deliveryDate.trim().length === 0
      ) {
        setSubmitError("Выберите дату доставки.");
        return;
      }

      if (
        requiresBlgDeliverySchedule &&
        selectedDateHasNoAvailableSlots &&
        checkoutDraft.deliveryTimeSlot.trim().length > 0
      ) {
        setSubmitError(
          selectedDateHasNoAvailableSlots
            ? "На выбранную дату свободных слотов уже нет. Выберите другую дату."
            : "Выберите время доставки.",
        );
        return;
      }

      const couponCodeForOrder =
        !discountsAllowed || orderEditSession
          ? null
          : options.withoutEnteredCoupon
            ? automaticCouponPreview?.code ?? null
            : couponPreview?.code ?? automaticCouponPreview?.code ?? null;
      if (
        !options.withoutEnteredCoupon &&
        !orderEditSession &&
        promoCodesAvailable &&
        couponCode.trim().length > 0 &&
        !couponPreview
      ) {
        setSubmitError("Примените промокод или очистите поле промокода.");
        return;
      }

      const pointsToSpendForOrder = discountsAllowed
        ? orderEditSession
          ? fixedEditPointsToSpend
          : pointsEnabled
            ? maxPointsToSpend
            : 0
        : 0;
      const tgInitData = window.Telegram?.WebApp?.initData ?? "";
      const headers = await buildApiHeaders({ "Content-Type": "application/json" });
      const requestPath = orderEditSession
        ? isAdminOrderEditSession
          ? `/api/admin/orders/${orderEditSession.orderId}/edit`
          : `/api/orders/${orderEditSession.orderId}/edit`
        : "/api/order";

      const requestPayload = isAdminOrderEditSession
        ? {
            items: state.cart.map((x) => ({ productId: x.productId, qty: x.qty })),
          }
        : {
            citySlug: state.city,
            deliveryMethod: effectiveDeliveryMethod,
            phone: trimmedPhone || null,
            address: trimmedAddress || null,
            comment: checkoutDraft.comment.trim() || null,
            deliveryDate: showBlgDeliverySchedule ? checkoutDraft.deliveryDate || null : null,
            deliveryTimeSlot: showBlgDeliverySchedule
              ? checkoutDraft.deliveryTimeSlot || null
              : null,
            deliveryLocation:
              showDeliveryMap && confirmedDeliveryMapSelection
                ? {
                    address: confirmedDeliveryMapSelection.address,
                    lat: confirmedDeliveryMapSelection.lat,
                    lon: confirmedDeliveryMapSelection.lon,
                    distanceKm: confirmedDeliveryMapSelection.distanceKm,
                    zone: confirmedDeliveryMapSelection.zone.id,
                  }
                : null,
            couponCode: couponCodeForOrder,
            pointsToSpend: pointsToSpendForOrder,
            items: state.cart.map((x) => ({ productId: x.productId, qty: x.qty })),
          };

      // Only a non-sensitive hash of the payload is persisted in session storage.
      // A retry of the same cart reuses its UUID; changed checkout details get a new one.
      if (!orderEditSession) {
        activeCheckoutRequestIdentity = await getCheckoutRequestIdentity(
          requestPayload,
          checkoutRequestIdentityRef.current,
        );
        checkoutRequestIdentityRef.current = activeCheckoutRequestIdentity;
      }
      const outgoingPayload = activeCheckoutRequestIdentity
        ? { ...requestPayload, clientRequestId: activeCheckoutRequestIdentity.requestId }
        : requestPayload;
      const requestInit: RequestInit = {
        method: orderEditSession ? "PUT" : "POST",
        headers,
        body: JSON.stringify(outgoingPayload),
      };
      const requestUrl = buildApiUrl(requestPath);
      const res = orderEditSession
        ? await fetch(requestUrl, requestInit)
        : await fetchOrderWithRetry(requestUrl, requestInit);

      const json = (await res.json().catch(() => null)) as unknown;
      const parsed = parseOrderApiResponse(json);

      if (!res.ok || parsed.ok === false) {
        const code = parsed.ok === false ? parsed.error.code : "HTTP_ERROR";
        const message = parsed.ok === false ? parsed.error.message : "Request failed";

        if (
          (code === "AUTH_REQUIRED" || code === "AUTH_SESSION_INVALID") &&
          !tgInitData
        ) {
          setSubmitError("Войдите в аккаунт сайта в профиле, чтобы сохранить бонусы и историю заказов.");
        } else if (
          couponCode.trim().length > 0 &&
          (code.startsWith("PROMO_CODE_") || code.startsWith("COUPON_"))
        ) {
          setCouponPreview(null);
          setCouponError(message);
          setSubmitError(null);
        } else if (res.status >= 500 || code === "INTERNAL") {
          const requestId = /Код обращения:\s*([a-z0-9-]+)/i.exec(message)?.[1];
          setSubmitError(
            requestId
              ? `${CHECKOUT_SERVER_ERROR_MESSAGE} Код обращения: ${requestId}.`
              : CHECKOUT_SERVER_ERROR_MESSAGE,
          );
        } else {
          setSubmitError(message);
        }
        return;
      }

      if (activeCheckoutRequestIdentity) {
        clearCheckoutRequestIdentity(activeCheckoutRequestIdentity);
        checkoutRequestIdentityRef.current = null;
      }

      if (orderEditSession) {
        dispatch({ type: "order-edit/complete" });
        void loadPointsBalance();
      } else {
        dispatch({ type: "cart/clear" });
        dispatch({ type: "checkout/reset" });
      }

      if (!orderEditSession && pointsToSpendForOrder > 0) {
        setPointsBalance((prev) => Math.max(0, prev - pointsToSpendForOrder));
      }
      setPointsEnabled(false);
      setCouponCode("");
      setCouponPreview(null);
      setCouponError(null);
      playUiSound("order-success");
      if (!orderEditSession) trackProductEvent("order_created", state.city);
      setOrderSuccess({
        notified: parsed.notified,
        kind: orderEditSession ? "updated" : "created",
      });
    } catch (e: unknown) {
      setSubmitError(
        e instanceof TypeError
          ? CHECKOUT_SERVER_ERROR_MESSAGE
          : e instanceof Error
            ? e.message
            : CHECKOUT_SERVER_ERROR_MESSAGE,
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (orderSuccess) {
    return (
      <OrderSuccessScreen
        order={orderSuccess}
      />
    );
  }

  if (state.cart.length === 0) {
    return (
      <Card className="overflow-hidden rounded-[1.35rem] border border-white/[0.1] bg-card/88 shadow-[0_16px_34px_-26px_rgba(3,10,24,0.92)]">
        <CardContent className="flex flex-col items-center py-10 text-center">
          <div className="mb-3 grid h-16 w-16 place-items-center rounded-full bg-primary/15 text-primary">
            <ShoppingBag className="h-8 w-8" />
          </div>
          <div className="text-lg font-semibold">Корзина пуста</div>
          <Button asChild className="mt-5">
            <Link to="/">Перейти в каталог</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold tracking-[-0.03em]">Корзина</h2>
        <Badge variant="secondary" className="rounded-full border border-white/[0.1] bg-card/82 px-2.5 py-1 text-xs font-semibold text-muted-foreground backdrop-blur-xl">
          {cartItemCount} шт.
        </Badge>
      </div>

      <button
        type="button"
        className="sticky top-3 z-20 flex w-full items-center justify-between rounded-2xl border border-primary/25 bg-card/92 px-4 py-3 text-left shadow-[0_14px_32px_rgba(0,0,0,0.24)] backdrop-blur-xl xl:hidden"
        onClick={() => document.getElementById("checkout")?.scrollIntoView({ block: "start" })}
      >
        <span className="flex items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/15 text-primary">
            <ShoppingBag className="h-4 w-4" />
          </span>
          <span>
            <span className="block text-sm font-semibold">К оформлению</span>
            <span className="block text-xs text-muted-foreground">{cartItemCount} товаров в корзине</span>
          </span>
        </span>
        <span className="text-base font-bold tracking-[-0.02em] text-primary">
          {formatPriceRub(totalToPay)}
        </span>
      </button>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.08fr)_minmax(22rem,0.92fr)] xl:items-start xl:gap-6">
        <div className="space-y-3">
        {state.cart.map((item) => {
          const itemUnitPrice = getCartItemUnitPrice(item);

          return (
            <Card
              key={item.productId}
              className="rounded-[1.25rem] border border-white/[0.1] bg-card/88 shadow-[0_10px_26px_rgba(0,0,0,0.16)]"
            >
              <CardContent className="p-3.5 sm:p-4">
                <div className="flex items-start gap-3">
                  <ProductImagePreview
                    imageUrl={item.imageUrl}
                    alt={item.title}
                    loading="lazy"
                    targetWidth={160}
                    className="h-20 w-20 shrink-0 rounded-xl object-cover sm:h-24 sm:w-24"
                    placeholderClassName="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-muted text-[10px] font-semibold uppercase text-muted-foreground sm:h-24 sm:w-24"
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="line-clamp-2 text-sm font-semibold leading-snug">{item.title}</div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          {formatPriceRub(itemUnitPrice)} / шт
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-8 rounded-lg px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() =>
                          dispatch({ type: "cart/remove", productId: item.productId })
                        }
                      >
                        Удалить
                      </Button>
                    </div>

                    <div className="mt-3 flex items-center justify-between">
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          className="h-8 w-8 rounded-lg border-white/[0.1] bg-background/50"
                          disabled={submitting}
                          onClick={() =>
                            dispatch({ type: "cart/dec", productId: item.productId })
                          }
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </Button>
                        <div className="min-w-9 text-center text-sm font-semibold">
                          {item.qty}
                        </div>
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          className="h-8 w-8 rounded-lg border-white/[0.1] bg-background/50"
                          disabled={
                            submitting ||
                            item.stockQty === undefined ||
                            (typeof item.stockQty === "number" && item.qty >= item.stockQty)
                          }
                          onClick={() =>
                            dispatch({ type: "cart/inc", productId: item.productId })
                          }
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                      <div className="text-base font-bold tracking-[-0.02em]">
                        {formatPriceRub(itemUnitPrice * item.qty)}
                      </div>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}

        {showDeliveryTypeOptions ? (
          <div className="space-y-2">
            <button
              type="button"
              disabled={submitting || isAdminOrderEditSession}
              aria-pressed={!isExpressDelivery}
              className={`w-full rounded-[1.15rem] border p-4 text-left transition-colors ${
                !isExpressDelivery
                  ? "border-primary/45 bg-primary/[0.12] backdrop-blur-xl"
                  : "border-white/[0.1] bg-card/76 backdrop-blur-xl"
              } ${submitting || isAdminOrderEditSession ? "cursor-not-allowed opacity-60" : "hover:border-primary/45"}`}
              onClick={() => selectDeliveryMethod("delivery")}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold">Доставка</div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {state.city === "blg" ? (
                      <>
                        По времени: выберите дату и слот ниже. Скидка{" "}
                        {formatPriceRub(BLG_DELIVERY_THRESHOLD_DISCOUNT_RUB)} от{" "}
                        {formatPriceRub(deliveryPricing.freeDeliveryThresholdRub)}
                      </>
                    ) : (
                      "Обычная доставка"
                    )}
                  </div>
                  {matchedPeakSurchargeRule ? (
                    <div className="mt-1 text-xs font-medium text-amber-500">
                      Час пик: +{formatPriceRub(matchedPeakSurchargeRule.surchargeRub)}
                    </div>
                  ) : null}
                </div>
                <div className="shrink-0 text-sm font-semibold">
                  {regularDeliveryFee === 0 ? "Бесплатно" : formatPriceRub(regularDeliveryFee)}
                </div>
              </div>
            </button>

            {deliveryUpgradesAvailable ? (
              <button
                type="button"
                disabled={submitting || isAdminOrderEditSession}
                aria-pressed={isExpressDelivery}
                className={`w-full rounded-[1.15rem] border p-4 text-left transition-colors ${
                  isExpressDelivery
                    ? "border-primary/45 bg-primary/[0.12] backdrop-blur-xl"
                    : "border-white/[0.1] bg-card/76 backdrop-blur-xl"
                } ${submitting || isAdminOrderEditSession ? "cursor-not-allowed opacity-60" : "hover:border-primary/45"}`}
                onClick={() => selectDeliveryMethod("express")}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold">Экспресс доставка</div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      Основная доставка + {formatPriceRub(EXPRESS_DELIVERY_SURCHARGE_RUB)}, от 30 минут
                    </div>
                  </div>
                  <div className="shrink-0 text-sm font-semibold">
                    {formatPriceRub(expressDeliveryFee)}
                  </div>
                </div>
              </button>
            ) : null}
          </div>
        ) : null}

        {promotionDiscountAmount > 0 ? (
          <Card className="rounded-[1.15rem] border border-emerald-300/35 bg-emerald-400/[0.08]">
            <CardContent className="p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold">
                    {promotionDiscount.title ?? "1+1=3"}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    Бесплатно: {promotionDiscount.freeQty} шт. Считаем самые дешёвые товары.
                  </div>
                </div>
                <div className="shrink-0 text-sm font-semibold text-emerald-500">
                  -{formatPriceRub(promotionDiscountAmount)}
                </div>
              </div>
            </CardContent>
          </Card>
        ) : null}

        {personalCouponsAvailable && couponDiscountAmount > 0 && appliedCouponPreview ? (
          <Card className="rounded-[1.15rem] border border-primary/30 bg-primary/[0.08]">
            <CardContent className="p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold">
                    {appliedCouponPreview.label ?? `Промокод ${appliedCouponPreview.code}`}
                  </div>
                </div>
                <div className="shrink-0 text-sm font-semibold text-sky-500">
                  -{formatPriceRub(couponDiscountAmount)}
                </div>
              </div>
            </CardContent>
          </Card>
        ) : null}
        </div>

        <aside className="xl:sticky xl:top-20">
      <Card id="checkout" className="rounded-[1.35rem] border border-white/[0.1] bg-card/88 shadow-[0_18px_42px_rgba(0,0,0,0.2)]">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">Оформление</CardTitle>
            <div className="text-right">
              {promotionDiscountAmount > 0 || couponDiscountAmount > 0 || pointsToSpend > 0 ? (
                <div className="text-xs text-muted-foreground line-through">
                  {formatPriceRub(total)}
                </div>
              ) : null}
              <div className="text-lg font-semibold">{formatPriceRub(totalToPay)}</div>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-3">
          {!isAdminOrderEditSession ? (
            <>
              {requiresWebsiteSignIn ? (
                <Alert>
                  <AlertDescription>
                    <Link to="/profile" className="font-semibold text-primary hover:underline">
                      Войдите в аккаунт
                    </Link>{" "}
                    перед оформлением — так заказ и бонусы останутся в вашем аккаунте.
                  </AlertDescription>
                </Alert>
              ) : null}
              {requiresGuestPhone ? (
                <label className="grid gap-1.5 text-sm">
              <span className="text-xs font-semibold text-muted-foreground">
                Номер телефона <span className="text-destructive">*</span>
              </span>
              <Input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                className={DELIVERY_FIELD_HIGHLIGHT_CLASS_NAME}
                value={checkoutDraft.phone}
                disabled={submitting}
                onChange={(e) => updateCheckoutDraft({ phone: e.target.value })}
                placeholder="+7 999 123-45-67"
              />
            </label>
          ) : null}

          <label className="grid gap-1.5 text-sm">
            <span className="text-xs font-semibold text-muted-foreground">Способ получения</span>
            <select
              className="h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background"
              value={isAddressDeliveryMethod ? "delivery" : "pickup"}
              disabled={submitting}
              onChange={(e) =>
                selectDeliveryMethod(e.target.value === "delivery" ? "delivery" : "pickup")
              }
            >
              <option value="pickup">Самовывоз</option>
              <option value="delivery">Доставка</option>
            </select>
          </label>

          {isAddressDeliveryMethod ? (
            <div className="space-y-3">
              {showDeliveryMap && state.city ? (
                <>
                  <DeliveryAddressMap
                    city={state.city}
                    address={checkoutDraft.address}
                    disabled={submitting}
                    baseFeeRub={deliveryPricing.baseFeeRub}
                    pricingRules={deliveryPricing.rules}
                    required
                    inputClassName={DELIVERY_FIELD_HIGHLIGHT_CLASS_NAME}
                    showDistanceStatus={showDeliveryDistanceDebug}
                    restoredSelection={confirmedDeliveryMapSelection}
                    onAddressChange={(address) => updateCheckoutDraft({ address })}
                    onSelectionChange={updateDeliveryMapSelection}
                  />
                  {deliveryMapSelectionRequired && !confirmedDeliveryMapSelection ? (
                    <p className="text-xs font-medium text-destructive">
                      Нажмите поиск рядом с адресом, чтобы посчитать расстояние и доставку.
                    </p>
                  ) : null}
                </>
              ) : (
                <label className="grid gap-1.5 text-sm">
                  <span className="text-xs font-semibold text-muted-foreground">
                    Ваш адрес <span className="text-destructive">*</span>
                  </span>
                  <Input
                    className={DELIVERY_FIELD_HIGHLIGHT_CLASS_NAME}
                    value={checkoutDraft.address}
                    disabled={submitting}
                    onChange={(e) => {
                      updateDeliveryMapSelection(null);
                      updateCheckoutDraft({ address: e.target.value });
                    }}
                    placeholder="Улица, дом"
                  />
                </label>
              )}

              {showBlgDeliverySchedule ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1.5 text-sm">
                    <span className="text-xs font-semibold text-muted-foreground">
                      Дата доставки
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={openDeliveryDatePicker}
                        className={`hidden h-10 flex-1 items-center gap-2 rounded-md border border-input bg-background px-3 text-left text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background sm:flex ${DELIVERY_FIELD_HIGHLIGHT_CLASS_NAME} ${
                          checkoutDraft.deliveryDate ? "text-foreground" : "text-muted-foreground"
                        } ${submitting ? "cursor-not-allowed opacity-50" : ""}`}
                      >
                        <span className="truncate">
                          {checkoutDraft.deliveryDate
                            ? formatDeliveryDatePickerValue(checkoutDraft.deliveryDate)
                            : "Выберите дату"}
                        </span>
                        <CalendarDays
                          className="ml-auto h-4 w-4 shrink-0 text-muted-foreground"
                          strokeWidth={2}
                        />
                      </button>

                      <Input
                        ref={deliveryDateInputRef}
                        className={`min-w-0 flex-1 sm:sr-only ${DELIVERY_FIELD_HIGHLIGHT_CLASS_NAME}`}
                        type="date"
                        value={checkoutDraft.deliveryDate}
                        min={minDeliveryDate}
                        required={showBlgDeliverySchedule}
                        disabled={submitting}
                        onChange={(e) =>
                          updateCheckoutDraft({
                            deliveryDate: e.target.value,
                            deliveryTimeSlot: e.target.value.trim().length
                              ? checkoutDraft.deliveryTimeSlot
                              : "",
                          })
                        }
                      />
                      {checkoutDraft.deliveryDate ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={submitting}
                          onClick={() =>
                            updateCheckoutDraft({
                              deliveryDate: "",
                              deliveryTimeSlot: "",
                            })
                          }
                        >
                          Сбросить
                        </Button>
                      ) : null}
                    </div>
                  </label>

                  <label className="grid gap-1.5 text-sm">
                    <span className="text-xs font-semibold text-muted-foreground">
                      Время доставки
                    </span>
                    <select
                      className={`h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background ${DELIVERY_FIELD_HIGHLIGHT_CLASS_NAME}`}
                      value={checkoutDraft.deliveryTimeSlot}
                      required={showBlgDeliverySchedule}
                      disabled={
                        submitting ||
                        checkoutDraft.deliveryDate.trim().length === 0 ||
                        selectedDateHasNoAvailableSlots
                      }
                      onChange={(e) =>
                        updateCheckoutDraft({ deliveryTimeSlot: e.target.value })
                      }
                    >
                      <option value="">
                        {checkoutDraft.deliveryDate.trim().length === 0
                          ? "Выберите время"
                          : selectedDateHasNoAvailableSlots
                            ? "Нет слотов"
                            : "Не выбрано"}
                      </option>
                      {availableDeliveryTimeSlots.map((slot) => (
                        <option key={slot} value={slot}>
                          {slot}
                        </option>
                      ))}
                    </select>
                    <span className="hidden">
                      Дату и время можно не указывать.
                    </span>
                    {selectedDateHasNoAvailableSlots ? (
                      <span className="text-xs text-muted-foreground">
                        На выбранную дату свободных слотов уже нет. Выберите другую дату.
                      </span>
                    ) : null}
                  </label>
                </div>
              ) : null}
            </div>
          ) : null}

          <label className="grid gap-1.5 text-sm">
            <span className="text-xs font-semibold text-muted-foreground">Комментарий</span>
            <Textarea
              value={checkoutDraft.comment}
              disabled={submitting}
              onChange={(e) => updateCheckoutDraft({ comment: e.target.value })}
              placeholder="Опционально"
            />
          </label>
            </>
          ) : null}

          {!orderEditSession && promoCodesAvailable ? (
            <div className="space-y-2 rounded-md border border-border/70 bg-background/50 p-3">
              <label className="grid gap-1.5 text-sm">
                <span className="text-xs font-semibold text-muted-foreground">Промокод</span>
                <div className="flex gap-2">
                  <Input
                    value={couponCode}
                    disabled={submitting || couponApplying}
                    className="uppercase"
                    placeholder="Введите промокод"
                    onChange={(e) => updateCouponCode(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void applyCouponCode();
                      }
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={submitting || couponApplying}
                    onClick={() => void applyCouponCode()}
                  >
                    {couponApplying ? "..." : "Применить"}
                  </Button>
                </div>
              </label>

              {appliedCouponPreview && couponDiscountAmount > 0 ? (
                <div className="text-xs text-emerald-500">
                  {appliedCouponPreview.label ?? appliedCouponPreview.code}: -{formatPriceRub(couponDiscountAmount)}
                  {appliedCouponPreview.minOrderSum && appliedCouponPreview.minOrderSum > 0
                    ? ` (от ${formatPriceRub(appliedCouponPreview.minOrderSum)})`
                    : ""}
                </div>
              ) : null}

              {couponError ? (
                <div className="space-y-1.5 text-xs text-destructive" aria-live="polite">
                  <div>{couponError}</div>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-auto p-0 text-xs text-primary"
                    disabled={submitting || couponApplying}
                    onClick={() => void submitOrder({ withoutEnteredCoupon: true })}
                  >
                    Оформить без промокода
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}

          {discountsAllowed ? (
            orderEditSession ? (
              orderEditSession.discountAmount > 0 ? (
                <div className="space-y-2 rounded-md border border-border/70 bg-background/50 p-3">
                  <div className="text-sm font-medium">
                    Скидка баллами при сохранении: -{formatPriceRub(pointsToSpend)}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    Если сумма заказа станет меньше или сработает лимит {pointsMaxSpendPercent}%,
                    лишние баллы автоматически вернутся на баланс.
                  </div>
                </div>
              ) : null
            ) : (
              <div className="space-y-2 rounded-md border border-border/70 bg-background/50 p-3">
                {!canUseLoyalty ? (
                  <div className="text-sm text-muted-foreground">
                    <Link to="/profile" className="font-semibold text-primary hover:underline">
                      Войдите в аккаунт
                    </Link>{" "}
                    — и бонусы будут доступны на сайте.
                  </div>
                ) : (
                  <>
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 rounded border-input"
                        checked={pointsEnabled}
                        disabled={submitting || pointsLoading || maxPointsToSpend <= 0}
                        onChange={(e) => setPointsEnabled(e.target.checked)}
                      />
                      <span>
                        Использовать баллы ({pointsBalance})
                        {maxPointsToSpend > 0
                          ? `, спишется до ${pointsToSpend || maxPointsToSpend}`
                          : ""}
                      </span>
                    </label>
                    <div className="text-xs text-muted-foreground">
                      Можно оплатить до {pointsMaxSpendPercent}% корзины. Баллы действуют{" "}
                      {pointsExpireAfterDays} дней с даты начисления. Новый заказ не продлевает срок уже начисленных баллов.
                    </div>
                    {pointsToSpend > 0 ? (
                      <div className="text-xs text-muted-foreground">
                        Скидка баллами: -{formatPriceRub(pointsToSpend)}. К оплате:{" "}
                        {formatPriceRub(totalToPay)}.
                      </div>
                    ) : null}
                    {pointsError ? (
                      <div className="text-xs text-muted-foreground" aria-live="polite">
                        {pointsError}
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            )
          ) : null}

          {submitError ? (
            <Alert variant="destructive">
              <AlertDescription>
                <div className="space-y-2">
                  <div>{submitError}</div>
                  {canContinueWithoutManualCoupon ? (
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-auto p-0 text-sm text-primary"
                      disabled={submitting || couponApplying}
                      onClick={() => void submitOrder({ withoutEnteredCoupon: true })}
                    >
                      Оформить без промокода
                    </Button>
                  ) : null}
                  {submitError.startsWith(CHECKOUT_SERVER_ERROR_MESSAGE) ? (
                    <Link to="/orders" className="block text-sm font-medium underline">
                      Проверить мои заказы
                    </Link>
                  ) : null}
                </div>
              </AlertDescription>
            </Alert>
          ) : null}

          <Button
            type="button"
            className="grid h-14 w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-0 rounded-xl px-3 text-base font-bold"
            disabled={!canSubmit}
            onClick={() => {
              prepareUiSound();
              void submitOrder();
            }}
          >
            <span className="col-start-2 justify-self-center">{checkoutButtonLabel}</span>
            <span className="col-start-3 flex min-w-0 items-baseline justify-self-end gap-1.5 pl-2">
              <span className="shrink-0 text-base font-black leading-none">
                {formatPriceRub(totalToPay)}
              </span>
              {checkoutHasDiscount ? (
                <span className="shrink-0 text-xs font-semibold leading-none text-primary-foreground/55 line-through decoration-primary-foreground/60">
                  {formatPriceRub(total)}
                </span>
              ) : null}
            </span>
          </Button>

          {orderEditSession && editSessionExpired ? (
            <div className="text-xs text-destructive">
              Время редактирования истекло. Выйдите из режима и запустите его заново в
              управлении заказами.
            </div>
          ) : null}

          {!state.city ? (
            <div className="text-xs text-muted-foreground">
              Для оформления сначала выберите город в каталоге.
            </div>
          ) : null}
        </CardContent>
      </Card>
        </aside>
      </div>

      {shouldShowFreeDeliveryRecommendations &&
      (recommendationsLoading || freeDeliveryRecommendations.length > 0) ? (
        <Card className="border-border/70 bg-card">
          <CardContent className="space-y-3 p-4">
            <div className="text-xl font-semibold leading-tight text-foreground">
              Любой товар до скидки на доставку:
            </div>

            {recommendationsLoading && freeDeliveryRecommendations.length === 0 ? (
              <div className="-mx-1 flex gap-3 overflow-hidden px-1">
                {Array.from({ length: 3 }).map((_, index) => (
                  <div
                    key={index}
                    className="h-32 w-32 shrink-0 animate-pulse rounded-xl bg-muted/60"
                  />
                ))}
              </div>
            ) : (
              <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                {freeDeliveryRecommendations.map((recommendation) => {
                  const item = recommendation.item;

                  return (
                    <div
                      key={item.id}
                      className="flex w-36 shrink-0 flex-col rounded-xl border border-border/70 bg-background/78 p-2 backdrop-blur-xl"
                    >
                      <ProductImagePreview
                        imageUrl={item.imageUrl}
                        alt={item.title}
                        loading="lazy"
                        targetWidth={140}
                        className="h-20 w-full rounded-lg object-cover"
                        placeholderClassName="flex h-20 w-full items-center justify-center rounded-lg bg-muted text-[10px] font-semibold uppercase text-muted-foreground"
                      />
                      <div className="mt-2 min-h-9 text-xs font-semibold leading-snug line-clamp-2">
                        {item.title}
                      </div>
                      <div className="mt-1 truncate text-[11px] text-muted-foreground">
                        {formatRecommendationCategory(item.categorySlug)}
                      </div>
                      <div className="mt-1 text-sm font-bold">
                        {formatPriceRub(item.price)}
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        className="mt-2 h-8 w-full rounded-lg text-xs"
                        disabled={submitting}
                        onClick={() => {
                          dispatch({
                            type: "cart/add",
                            item: {
                              productId: item.id,
                              title: item.title,
                              price: item.price,
                              categorySlug: item.categorySlug,
                              imageUrl: item.imageUrl,
                              stockQty: item.stockQty,
                            },
                          });
                          trackProductEvent("cart_add", state.city);
                          playUiSound("cart-add");
                        }}
                      >
                        Добавить
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

