import { HttpError } from "../httpError.js";
import { normalizePromotionCategorySlug } from "../promotions/rules.js";
import { createServiceSupabaseClient } from "../supabase/serviceClient.js";

type PromoCodeRow = {
  code: string;
  discount_amount: unknown;
  starts_at: string;
  ends_at: string;
  max_uses: number;
  used_count: number;
  is_active: boolean;
  requires_previous_order?: boolean | null;
  category_slug?: string | null;
  min_order_sum?: unknown;
};

export type PromoCodePreview = {
  code: string;
  discountAmount: number;
  categorySlug: string | null;
  requiresPreviousOrder: boolean;
  minOrderSum: number;
};

export type PromoCodeReservation = PromoCodePreview;

export type PromoCodeLine = {
  categorySlug: string | null | undefined;
  total: number;
};

export function normalizePromoCode(value: string | null | undefined): string | null {
  if (!value) return null;
  const normalized = value.trim().replace(/\s+/g, "").toUpperCase();
  return normalized.length > 0 ? normalized : null;
}

function numberFromUnknown(value: unknown, fieldName: string): number {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value)
        : Number.NaN;

  if (!Number.isFinite(n)) {
    throw new HttpError(500, "DB", `Invalid numeric field ${fieldName}`);
  }
  return n;
}

function isMissingPromoCodesTableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const maybeError = error as { code?: unknown; message?: unknown };
  const code = typeof maybeError.code === "string" ? maybeError.code : "";
  const message = typeof maybeError.message === "string" ? maybeError.message.toLowerCase() : "";
  return (
    code === "PGRST205" ||
    code === "42P01" ||
    (message.includes("promo_codes") &&
      (message.includes("schema cache") ||
        message.includes("relation") ||
        message.includes("does not exist")))
  );
}

function isOutdatedPromoCodesSchemaError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const maybeError = error as { code?: unknown; message?: unknown };
  const code = typeof maybeError.code === "string" ? maybeError.code : "";
  const message = typeof maybeError.message === "string" ? maybeError.message.toLowerCase() : "";
  return (
    code === "PGRST204" ||
    code === "PGRST202" ||
    code === "42703" ||
    ((message.includes("requires_previous_order") ||
      message.includes("category_slug") ||
      message.includes("min_order_sum") ||
      message.includes("reserve_promo_code_usage") ||
      message.includes("release_promo_code_usage")) &&
      (message.includes("schema cache") ||
        message.includes("column") ||
        message.includes("function") ||
        message.includes("does not exist")))
  );
}

function assertPromoCodeCanBeUsed(row: PromoCodeRow, nowMs: number): void {
  if (!row.is_active) {
    throw new HttpError(400, "PROMO_CODE_INACTIVE", "Промокод неактивен.");
  }

  const startsAtMs = new Date(row.starts_at).getTime();
  if (Number.isFinite(startsAtMs) && startsAtMs > nowMs) {
    throw new HttpError(400, "PROMO_CODE_NOT_STARTED", "Промокод еще не действует.");
  }

  const endsAtMs = new Date(row.ends_at).getTime();
  if (Number.isFinite(endsAtMs) && endsAtMs < nowMs) {
    throw new HttpError(400, "PROMO_CODE_EXPIRED", "Срок действия промокода истек.");
  }

  if (row.used_count >= row.max_uses) {
    throw new HttpError(400, "PROMO_CODE_LIMIT_REACHED", "Лимит использований промокода исчерпан.");
  }
}

function getPromoCodeCategorySlug(row: PromoCodeRow): string | null {
  const raw = row.category_slug;
  if (typeof raw !== "string" || raw.trim().length === 0) return null;
  return normalizePromotionCategorySlug(raw);
}

function getPromoCodeEligibleTotal(row: PromoCodeRow, orderTotal: number, lines: PromoCodeLine[]): number {
  const categorySlug = getPromoCodeCategorySlug(row);
  if (!categorySlug) return Math.max(0, Math.trunc(orderTotal));

  let eligibleTotal = 0;
  for (const line of lines) {
    const lineCategory =
      typeof line.categorySlug === "string" && line.categorySlug.trim().length > 0
        ? normalizePromotionCategorySlug(line.categorySlug)
        : null;
    if (lineCategory !== categorySlug) continue;

    const lineTotal = Math.trunc(line.total);
    if (Number.isFinite(lineTotal) && lineTotal > 0) {
      eligibleTotal += lineTotal;
    }
  }

  return eligibleTotal;
}

function getPromoCodeMinOrderSum(row: PromoCodeRow): number {
  return Math.max(
    0,
    Math.trunc(numberFromUnknown(row.min_order_sum ?? 0, "promo_codes.min_order_sum")),
  );
}

function assertPromoCodeMinimumOrderSum(row: PromoCodeRow, orderTotal: number): void {
  const minOrderSum = getPromoCodeMinOrderSum(row);
  if (Math.max(0, Math.trunc(orderTotal)) < minOrderSum) {
    throw new HttpError(
      400,
      "PROMO_CODE_MIN_ORDER_SUM",
      `Промокод действует при сумме товаров от ${minOrderSum} ₽.`,
    );
  }
}

function getPromoDiscountAmount(row: PromoCodeRow, orderTotal: number, lines: PromoCodeLine[]): number {
  const discountAmount = Math.max(
    0,
    Math.trunc(numberFromUnknown(row.discount_amount, "promo_codes.discount_amount")),
  );
  return Math.min(
    Math.max(0, Math.trunc(orderTotal)),
    getPromoCodeEligibleTotal(row, orderTotal, lines),
    discountAmount,
  );
}

async function assertPromoCodeCustomerCanUse(params: {
  row: PromoCodeRow;
  tgUserId: number | null | undefined;
}): Promise<void> {
  if (params.row.requires_previous_order !== true) return;
  const tgUserId = params.tgUserId;
  // Website accounts use negative internal customer ids; only `0` means an
  // anonymous legacy checkout with no order history to verify.
  if (!tgUserId || !Number.isSafeInteger(tgUserId) || tgUserId === 0) {
    throw new HttpError(
      400,
      "PROMO_CODE_REQUIRES_PREVIOUS_ORDER",
      "Промокод доступен после первой покупки.",
    );
  }

  const supabase = createServiceSupabaseClient();
  const { count, error } = await supabase
    .from("orders")
    .select("id", { count: "exact", head: true })
    .eq("tg_user_id", tgUserId)
    .eq("status", "done");

  if (error) {
    throw new HttpError(500, "DB", `Failed to check previous orders: ${error.message}`);
  }

  if ((count ?? 0) <= 0) {
    throw new HttpError(
      400,
      "PROMO_CODE_REQUIRES_PREVIOUS_ORDER",
      "Промокод доступен после первой покупки.",
    );
  }
}

async function loadPromoCode(code: string): Promise<PromoCodeRow> {
  const supabase = createServiceSupabaseClient();
  const { data, error } = await supabase
    .from("promo_codes")
    .select(
      "code,discount_amount,starts_at,ends_at,max_uses,used_count,is_active,requires_previous_order,category_slug,min_order_sum",
    )
    .eq("code", code)
    .maybeSingle();

  if (error) {
    if (isMissingPromoCodesTableError(error)) {
      throw new HttpError(500, "PROMO_CODES_NOT_CONFIGURED", "Таблица промокодов еще не настроена.");
    }
    if (isOutdatedPromoCodesSchemaError(error)) {
      throw new HttpError(
        500,
        "PROMO_CODES_SCHEMA_OUTDATED",
        "Схема промокодов устарела. Выполните supabase/alter_promo_codes_hardening.sql.",
      );
    }
    throw new HttpError(500, "DB", `Failed to load promo code: ${error.message}`);
  }
  if (!data) {
    throw new HttpError(400, "PROMO_CODE_NOT_FOUND", "Промокод не найден.");
  }

  return data as PromoCodeRow;
}

export async function previewPromoCode(params: {
  code: string;
  orderTotal: number;
  lines?: PromoCodeLine[];
  tgUserId?: number | null;
}): Promise<PromoCodePreview> {
  const normalizedCode = normalizePromoCode(params.code);
  if (!normalizedCode) {
    throw new HttpError(400, "BAD_REQUEST", "Введите промокод.");
  }

  const row = await loadPromoCode(normalizedCode);
  assertPromoCodeCanBeUsed(row, Date.now());
  await assertPromoCodeCustomerCanUse({ row, tgUserId: params.tgUserId });
  assertPromoCodeMinimumOrderSum(row, params.orderTotal);
  const discountAmount = getPromoDiscountAmount(row, params.orderTotal, params.lines ?? []);
  if (discountAmount <= 0) {
    throw new HttpError(400, "PROMO_CODE_ZERO_DISCOUNT", "Промокод не дает скидку для этой корзины.");
  }

  return {
    code: row.code,
    discountAmount,
    categorySlug: getPromoCodeCategorySlug(row),
    requiresPreviousOrder: row.requires_previous_order === true,
    minOrderSum: getPromoCodeMinOrderSum(row),
  };
}

export async function reservePromoCode(params: {
  code: string | null;
  orderTotal: number;
  lines?: PromoCodeLine[];
  tgUserId?: number | null;
}): Promise<PromoCodeReservation | null> {
  const normalizedCode = normalizePromoCode(params.code);
  if (!normalizedCode) return null;

  const row = await loadPromoCode(normalizedCode);
  assertPromoCodeCanBeUsed(row, Date.now());
  await assertPromoCodeCustomerCanUse({ row, tgUserId: params.tgUserId });
  assertPromoCodeMinimumOrderSum(row, params.orderTotal);
  const discountAmount = getPromoDiscountAmount(row, params.orderTotal, params.lines ?? []);
  if (discountAmount <= 0) {
    throw new HttpError(400, "PROMO_CODE_ZERO_DISCOUNT", "Промокод не дает скидку для этой корзины.");
  }

  const supabase = createServiceSupabaseClient();
  const { data, error } = await supabase.rpc("reserve_promo_code_usage", {
    p_code: row.code,
  });

  if (error) {
    if (isOutdatedPromoCodesSchemaError(error)) {
      throw new HttpError(
        500,
        "PROMO_CODES_SCHEMA_OUTDATED",
        "Схема промокодов устарела. Выполните supabase/alter_promo_codes_hardening.sql.",
      );
    }
    throw new HttpError(500, "DB", `Failed to reserve promo code: ${error.message}`);
  }
  if (data !== true) {
    // Give an accurate response if the code changed state in the tiny interval
    // between the validation above and the atomic reservation in PostgreSQL.
    const latestRow = await loadPromoCode(row.code);
    assertPromoCodeCanBeUsed(latestRow, Date.now());
    throw new HttpError(409, "PROMO_CODE_CONFLICT", "Промокод только что использовали. Попробуйте еще раз.");
  }

  return {
    code: row.code,
    discountAmount,
    categorySlug: getPromoCodeCategorySlug(row),
    requiresPreviousOrder: row.requires_previous_order === true,
    minOrderSum: getPromoCodeMinOrderSum(row),
  };
}

export async function releasePromoCodeUsage(code: string | null | undefined): Promise<void> {
  const normalizedCode = normalizePromoCode(code);
  if (!normalizedCode) return;

  const supabase = createServiceSupabaseClient();
  const { error } = await supabase.rpc("release_promo_code_usage", {
    p_code: normalizedCode,
  });
  if (error) {
    if (isOutdatedPromoCodesSchemaError(error)) {
      throw new HttpError(
        500,
        "PROMO_CODES_SCHEMA_OUTDATED",
        "Схема промокодов устарела. Выполните supabase/alter_promo_codes_hardening.sql.",
      );
    }
    throw new HttpError(500, "DB", `Failed to release promo code: ${error.message}`);
  }
}
