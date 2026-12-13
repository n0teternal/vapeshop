import { config } from "../config.js";
import { formatDeliveryMethodLabel } from "../order/deliveryMethod.js";
import { parseOrderComment } from "../order/orderComment.js";
import { isPrivateTestOrder } from "../order/testOrderNotifications.js";
import { createServiceSupabaseClient } from "../supabase/serviceClient.js";

const API_ROOT = "https://api.moysklad.ru/api/remap/1.2";
const DELIVERY_SERVICE_EXTERNAL_CODE = "vapeshop-delivery-service";
const MAX_ATTEMPTS = 8;
const MAX_RETRY_DELAY_MS = 6 * 60 * 60 * 1000;

type Logger = {
  info: (fields: Record<string, unknown>, message: string) => void;
  warn: (fields: Record<string, unknown>, message: string) => void;
  error: (fields: Record<string, unknown>, message: string) => void;
};

type MoySkladMeta = {
  href?: string;
  type?: string;
};

type MoySkladRow = {
  id?: string;
  name?: string;
  phone?: string;
  externalCode?: string;
  meta?: MoySkladMeta;
};

type MoySkladList = { rows?: MoySkladRow[] };

type MoySkladReference = {
  meta: { href: string; type: string; mediaType: "application/json" };
};

function numberValue(value: unknown, field: string): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`Invalid ${field} in order`);
  return parsed;
}

function normalizeText(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("ru-RU");
}

function normalizePhone(value: string): string {
  return value.replace(/\D/g, "");
}

function responseMessage(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "MoySklad returned an unreadable response";
  const record = payload as Record<string, unknown>;
  const errors = Array.isArray(record.errors) ? record.errors : [];
  const firstError = errors[0];
  if (firstError && typeof firstError === "object") {
    const error = firstError as Record<string, unknown>;
    if (typeof error.error === "string") return error.error;
    if (typeof error.message === "string") return error.message;
  }
  if (typeof record.message === "string") return record.message;
  return "MoySklad request failed";
}

async function moyskladRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const token = config.moysklad.token;
  if (!token) throw new Error("MOYSKLAD_TOKEN is not configured");

  const response = await fetch(`${API_ROOT}${path}`, {
    ...init,
    signal: AbortSignal.timeout(20_000),
    headers: {
      Accept: "application/json;charset=utf-8",
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { "Content-Type": "application/json;charset=utf-8" } : {}),
      ...init?.headers,
    },
  });

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      payload = null;
    }
  }
  if (!response.ok) {
    const message = responseMessage(payload).replaceAll(token, "[redacted]").slice(0, 800);
    throw new Error(`MoySklad API ${response.status}: ${message}`);
  }
  return payload as T;
}

function reference(row: MoySkladRow, expectedType: string): MoySkladReference {
  const href = row.meta?.href;
  if (!href) throw new Error(`MoySklad ${expectedType} did not include a reference`);
  return {
    meta: {
      href,
      type: row.meta?.type ?? expectedType,
      mediaType: "application/json",
    },
  };
}

function rowId(row: MoySkladRow): string | null {
  if (row.id) return row.id;
  const href = row.meta?.href;
  return href ? href.split("/").at(-1) ?? null : null;
}

async function listRows(path: string): Promise<MoySkladRow[]> {
  const response = await moyskladRequest<MoySkladList>(path);
  return Array.isArray(response.rows) ? response.rows : [];
}

function filterPath(entity: string, field: string, value: string): string {
  const params = new URLSearchParams({ filter: `${field}=${value}`, limit: "100" });
  return `/entity/${entity}?${params.toString()}`;
}

async function getOrganization(cityName: string, citySlug: string): Promise<MoySkladReference> {
  if (config.moysklad.organizationId) {
    const row = await moyskladRequest<MoySkladRow>(
      `/entity/organization/${encodeURIComponent(config.moysklad.organizationId)}`,
    );
    return reference(row, "organization");
  }

  const organizations = await listRows("/entity/organization?limit=100");
  if (organizations.length === 1) return reference(organizations[0]!, "organization");

  const cityTokens = [normalizeText(cityName), normalizeText(citySlug)].filter(Boolean);
  const matches = organizations.filter((organization) => {
    const name = normalizeText(organization.name ?? "");
    return cityTokens.some((token) => name.includes(token));
  });
  if (matches.length === 1) return reference(matches[0]!, "organization");
  throw new Error(
    `Could not choose a MoySklad organization for ${cityName}; set MOYSKLAD_ORGANIZATION_ID when the account has multiple organizations`,
  );
}

async function getStore(cityName: string, citySlug: string): Promise<MoySkladReference | null> {
  let stores: MoySkladRow[];
  try {
    stores = await listRows("/entity/store?limit=100");
  } catch {
    return null;
  }
  const tokens = [normalizeText(cityName), normalizeText(citySlug)].filter(Boolean);
  const matches = stores.filter((store) => {
    const name = normalizeText(store.name ?? "");
    return tokens.some((token) => name.includes(token));
  });
  if (matches.length > 1) return null;
  return matches.length === 1 ? reference(matches[0]!, "store") : null;
}

async function getProductReference(title: string): Promise<MoySkladReference> {
  const params = new URLSearchParams({ search: title, limit: "100" });
  const rows = await listRows(`/entity/assortment?${params.toString()}`);
  const matches = rows.filter((row) => normalizeText(row.name ?? "") === normalizeText(title));
  if (matches.length === 0) {
    throw new Error(`No exact MoySklad product match for "${title}"`);
  }
  if (matches.length > 1) {
    throw new Error(`More than one MoySklad item is named "${title}"; product mapping is ambiguous`);
  }
  return reference(matches[0]!, matches[0]!.meta?.type ?? "product");
}

async function getDeliveryServiceReference(): Promise<MoySkladReference> {
  const rows = await listRows(
    filterPath("service", "externalCode", DELIVERY_SERVICE_EXTERNAL_CODE),
  );
  if (rows.length > 1) throw new Error("Duplicate MoySklad delivery service external code");
  if (rows.length === 1) return reference(rows[0]!, "service");

  const created = await moyskladRequest<MoySkladRow>("/entity/service", {
    method: "POST",
    body: JSON.stringify({
      name: "Доставка с сайта",
      externalCode: DELIVERY_SERVICE_EXTERNAL_CODE,
    }),
  });
  return reference(created, "service");
}

async function getCounterpartyReference(params: {
  tgUserId: number;
  phone: string | null;
}): Promise<MoySkladReference> {
  const externalCode = `vapeshop-customer-${params.tgUserId}`;
  const byExternalCode = await listRows(filterPath("counterparty", "externalCode", externalCode));
  if (byExternalCode.length > 1) throw new Error("Duplicate MoySklad customer external code");
  if (byExternalCode.length === 1) return reference(byExternalCode[0]!, "counterparty");

  if (params.phone) {
    const search = new URLSearchParams({ search: params.phone, limit: "100" });
    const candidates = await listRows(`/entity/counterparty?${search.toString()}`);
    const digits = normalizePhone(params.phone);
    const phoneMatches = candidates.filter(
      (candidate) => candidate.phone && normalizePhone(candidate.phone) === digits,
    );
    if (phoneMatches.length > 1) {
      throw new Error(`Several MoySklad customers use phone ${params.phone}`);
    }
    if (phoneMatches.length === 1) return reference(phoneMatches[0]!, "counterparty");
  }

  const created = await moyskladRequest<MoySkladRow>("/entity/counterparty", {
    method: "POST",
    body: JSON.stringify({
      name: params.phone ? `Клиент сайта ${params.phone}` : `Клиент сайта ${params.tgUserId}`,
      companyType: "individual",
      ...(params.phone ? { phone: params.phone } : {}),
      externalCode,
    }),
  });
  return reference(created, "counterparty");
}

type OrderItem = {
  product_id: string | null;
  qty: number;
  unit_price: number;
};

async function syncCompletedOrder(orderId: string): Promise<{ id: string; href: string } | { skipped: true }> {
  const supabase = createServiceSupabaseClient();
  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select("*")
    .eq("id", orderId)
    .maybeSingle();
  if (orderError) throw new Error(`Failed to load order: ${orderError.message}`);
  if (!order) throw new Error("Order not found");
  if (order.status !== "done") throw new Error(`Order has status ${order.status}, not done`);
  if (isPrivateTestOrder(order.tg_user_id)) return { skipped: true };
  if (!order.city_id) throw new Error("Order has no city");

  const [{ data: city, error: cityError }, { data: staff, error: staffError }, { data: items, error: itemsError }] =
    await Promise.all([
      supabase.from("cities").select("id,name,slug").eq("id", order.city_id).maybeSingle(),
      order.seller_id
        ? supabase.from("staff_members").select("id,name").eq("id", order.seller_id).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      supabase.from("order_items").select("product_id,qty,unit_price").eq("order_id", orderId),
    ]);
  if (cityError) throw new Error(`Failed to load order city: ${cityError.message}`);
  if (staffError) throw new Error(`Failed to load closing staff member: ${staffError.message}`);
  if (itemsError) throw new Error(`Failed to load order items: ${itemsError.message}`);
  if (!city) throw new Error("Order city not found");
  if (!staff) throw new Error("Completed order has no closing staff member");

  const orderItems = (items ?? []) as OrderItem[];
  if (orderItems.length === 0 || orderItems.some((item) => !item.product_id)) {
    throw new Error("Order contains an item without a linked website product");
  }
  const productIds = Array.from(new Set(orderItems.map((item) => item.product_id!)));
  const { data: products, error: productsError } = await supabase
    .from("products")
    .select("id,title")
    .in("id", productIds);
  if (productsError) throw new Error(`Failed to load website products: ${productsError.message}`);
  const titleById = new Map((products ?? []).map((product) => [product.id, product.title]));

  const positions: Array<Record<string, unknown>> = [];
  let itemSubtotal = 0;
  for (const item of orderItems) {
    const title = titleById.get(item.product_id!);
    if (!title) throw new Error(`Website product ${item.product_id} was not found`);
    const priceRub = numberValue(item.unit_price, `unit price for ${title}`);
    if (!Number.isInteger(item.qty) || item.qty <= 0 || priceRub < 0) {
      throw new Error(`Invalid quantity or price for ${title}`);
    }
    const assortment = await getProductReference(title);
    positions.push({
      assortment,
      quantity: item.qty,
      price: Math.round(priceRub * 100),
    });
    itemSubtotal += priceRub * item.qty;
  }

  const totalBeforeDiscount = numberValue(order.total_before_discount ?? order.total_price, "order total before discount");
  const deliveryFee = Math.max(0, Math.round((totalBeforeDiscount - itemSubtotal) * 100) / 100);
  if (deliveryFee > 0) {
    positions.push({
      assortment: await getDeliveryServiceReference(),
      quantity: 1,
      price: Math.round(deliveryFee * 100),
    });
  }

  const totalPrice = numberValue(order.total_price, "order total");
  const discountPercent = totalBeforeDiscount > 0
    ? Math.max(0, Math.min(100, Math.round((1 - totalPrice / totalBeforeDiscount) * 10_000) / 100))
    : 0;
  if (discountPercent > 0) {
    for (const position of positions) position.discount = discountPercent;
  }

  const orderExternalCode = `vapeshop-order-${orderId}`;
  const existing = await listRows(filterPath("customerorder", "externalCode", orderExternalCode));
  if (existing.length > 1) throw new Error("Duplicate MoySklad customer order external code");
  if (existing.length === 1) {
    const existingId = rowId(existing[0]!);
    const href = existing[0]!.meta?.href;
    if (!existingId || !href) throw new Error("Existing MoySklad order has no ID or reference");
    return { id: existingId, href };
  }

  const [organization, store, agent] = await Promise.all([
    getOrganization(city.name, city.slug),
    getStore(city.name, city.slug),
    getCounterpartyReference({ tgUserId: order.tg_user_id, phone: parseOrderComment(order.comment).phone }),
  ]);
  const parsedComment = parseOrderComment(order.comment);
  const details = [
    `Заказ сайта #${orderId}`,
    `Город: ${city.name}`,
    `Получение: ${formatDeliveryMethodLabel(order.delivery_method)}`,
    parsedComment.phone ? `Телефон: ${parsedComment.phone}` : null,
    parsedComment.address ? `Адрес: ${parsedComment.address}` : null,
    parsedComment.deliveryDate ? `Дата доставки: ${parsedComment.deliveryDate}` : null,
    parsedComment.deliveryTimeSlot ? `Время доставки: ${parsedComment.deliveryTimeSlot}` : null,
    parsedComment.comment ? `Комментарий: ${parsedComment.comment}` : null,
    `Оплата: ${order.payment_method === "card" ? "карта" : order.payment_method === "cash" ? "наличные" : "не указана"}`,
    `Закрыл заказ: ${staff.name}`,
    `Сумма сайта: ${totalPrice.toFixed(2)} ₽`,
  ].filter((line): line is string => Boolean(line));

  const customerOrder = await moyskladRequest<MoySkladRow>("/entity/customerorder", {
    method: "POST",
    body: JSON.stringify({
      externalCode: orderExternalCode,
      moment: order.created_at,
      organization,
      agent,
      ...(store ? { store } : {}),
      description: details.join("\n").slice(0, 4000),
      positions,
    }),
  });
  const createdId = rowId(customerOrder);
  const createdHref = customerOrder.meta?.href;
  if (!createdId || !createdHref) throw new Error("MoySklad created the order without returning its reference");
  return { id: createdId, href: createdHref };
}

export function startMoyskladOrderSyncWorker(logger: Logger): void {
  if (!config.moysklad.token) {
    logger.info({}, "MoySklad order sync is disabled: MOYSKLAD_TOKEN is not configured");
    return;
  }

  let active = false;
  const processBatch = async (): Promise<void> => {
    if (active) return;
    active = true;
    try {
      const supabase = createServiceSupabaseClient();
      const { data: jobs, error: claimError } = await supabase.rpc("claim_moysklad_order_sync", {
        p_limit: 5,
      });
      if (claimError) throw new Error(`Failed to claim MoySklad order sync jobs: ${claimError.message}`);

      for (const job of jobs ?? []) {
        try {
          const remote = await syncCompletedOrder(job.order_id);
          if ("skipped" in remote) {
            const { error } = await supabase
              .from("moysklad_order_sync")
              .update({
                status: "skipped",
                last_error: null,
                processing_started_at: null,
                updated_at: new Date().toISOString(),
              })
              .eq("order_id", job.order_id);
            if (error) throw new Error(`Failed to save skipped order status: ${error.message}`);
            logger.info({ orderId: job.order_id }, "Private test order was skipped by MoySklad sync");
            continue;
          }
          const { error } = await supabase
            .from("moysklad_order_sync")
            .update({
              status: "synced",
              moysklad_order_id: remote.id,
              moysklad_order_href: remote.href,
              last_error: null,
              processing_started_at: null,
              synced_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })
            .eq("order_id", job.order_id);
          if (error) throw new Error(`Failed to save sync result: ${error.message}`);
          logger.info({ orderId: job.order_id, moyskladOrderId: remote.id }, "Order synced to MoySklad");
        } catch (error) {
          const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
          const failedPermanently = job.attempts >= MAX_ATTEMPTS;
          const retryDelay = Math.min(15_000 * 2 ** Math.max(0, job.attempts - 1), MAX_RETRY_DELAY_MS);
          const { error: saveError } = await supabase
            .from("moysklad_order_sync")
            .update({
              status: failedPermanently ? "failed" : "pending",
              next_attempt_at: new Date(Date.now() + retryDelay).toISOString(),
              processing_started_at: null,
              last_error: message,
              updated_at: new Date().toISOString(),
            })
            .eq("order_id", job.order_id);
          if (saveError) {
            logger.error(
              { err: saveError, orderId: job.order_id },
              "Failed to store MoySklad sync error",
            );
          }
          logger.warn(
            { err: error, orderId: job.order_id, attempts: job.attempts, failedPermanently },
            "Order sync to MoySklad failed",
          );
        }
      }
    } catch (error) {
      logger.error({ err: error }, "MoySklad order sync worker failed");
    } finally {
      active = false;
    }
  };

  const timer = setInterval(() => void processBatch(), 30_000);
  timer.unref();
  void processBatch();
  logger.info({}, "MoySklad order sync worker started");
}

export async function getMoyskladOrderSyncStatus(orderId: string) {
  const { data, error } = await createServiceSupabaseClient()
    .from("moysklad_order_sync")
    .select("order_id,status,attempts,last_error,moysklad_order_id,moysklad_order_href,synced_at,updated_at")
    .eq("order_id", orderId)
    .maybeSingle();
  if (error) throw new Error(`Failed to load MoySklad sync status: ${error.message}`);
  return data;
}

export async function retryMoyskladOrderSync(orderId: string): Promise<boolean> {
  const { data, error } = await createServiceSupabaseClient()
    .from("moysklad_order_sync")
    .update({
      status: "pending",
      attempts: 0,
      next_attempt_at: new Date().toISOString(),
      processing_started_at: null,
      last_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("order_id", orderId)
    .select("order_id")
    .maybeSingle();
  if (error) throw new Error(`Failed to queue MoySklad order retry: ${error.message}`);
  return Boolean(data);
}
