import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  ApiError,
  apiDelete,
  apiGet,
  apiPost,
  apiPut,
  apiUpload,
} from "../api/client";
import { buildApiUrl } from "../config";
import {
  useAppState,
  type CartItem,
  type CheckoutDraft,
  type City,
} from "../state/AppStateProvider";
import { fetchCatalog, type CatalogItem, type CitySlug } from "../supabase/catalog";
import {
  CATALOG_FILTER_CATEGORIES_UI,
  normalizeCatalogCategoryId,
  normalizeManufacturerId,
  resolveCatalogManufacturerLabel,
} from "./CatalogPage";

type AdminMe = {
  tgUserId: number;
  username: string | null;
  displayName?: string;
  role: string;
};

type AdminCity = {
  id: number;
  name: string;
  slug: string;
};

type AdminDownloadTicket = {
  path: string;
  filename: string;
};

type AdminStaffMember = {
  id: number;
  name: string;
  isActive: boolean;
};

type AdminStaffInventoryProduct = {
  id: string;
  title: string;
  isActive: boolean;
  cityStockQty: number | null;
  allocations: Array<{ staffId: number; stockQty: number }>;
};

type AdminStaffInventorySnapshot = {
  city: AdminCity;
  staff: AdminStaffMember[];
  products: AdminStaffInventoryProduct[];
};

type ImportProductsCsvResult = {
  delimiter: ";" | "," | "\t";
  decodedEncoding?: "utf-8" | "windows-1251" | "ibm866" | "koi8-r" | "xlsx";
  cities: Array<{ id: number; slug: string; name: string }>;
  rows: { total: number; valid: number; invalid: number };
  products: { inserted: number; updated: number };
  inventoryRows: number;
  staffInventoryRows?: number;
  sync: {
    citySlug: string | null;
    inventoryDeleted: number;
    productsDeleted: number;
    productsArchived: number;
  };
  generatedIds: boolean;
  productIdRemap: Record<string, string>;
  errors: Array<{
    rowNum: number;
    id: string | null;
    title: string | null;
    messages: string[];
  }>;
  warnings: Array<{
    rowNum: number;
    id: string | null;
    title: string | null;
    messages: string[];
  }>;
};

type ImportPromoProductsCsvResult = {
  delimiter: ";" | "," | "\t";
  decodedEncoding?: "utf-8" | "windows-1251" | "ibm866" | "koi8-r" | "xlsx";
  cities: Array<{ id: number; slug: string; name: string }>;
  rows: { total: number; valid: number; invalid: number };
  promos: { upserted: number; deleted: number };
  errors: Array<{
    rowNum: number;
    productId: string | null;
    title: string | null;
    messages: string[];
  }>;
};

type UploadImagesResult = {
  saved: Array<{ originalName: string; fileName: string; size: number }>;
  errors: Array<{ originalName: string; message: string }>;
  baseUrl: string | null;
};

type AdminChangeVersion = {
  id: string;
  kind: "products" | "images";
  citySlug: string | null;
  label: string;
  createdAt: string;
  createdByTgUserId: number;
};

type UploadedImageFile = {
  name: string;
  size: number;
  updatedAt: string;
};

type AdminProductInventory = {
  city_id: number;
  city_slug: string;
  in_stock: boolean;
  stock_qty: number | null;
  price_override: number | null;
};

type AdminProduct = {
  id: string;
  title: string;
  description: string | null;
  base_price: number;
  image_url: string | null;
  is_active: boolean;
  inventory: AdminProductInventory[];
};

type AdminProductsTab = "active" | "archive";

type AdminProductsResponse = {
  tab: AdminProductsTab;
  limit: number;
  total: number;
  activeCount: number;
  archiveCount: number;
  items: AdminProduct[];
};

type OrderStatus = "new" | "processing" | "done" | "cancelled";

type PromotionRuleType =
  | "buy_2_get_3_cheapest_free"
  | "buy_pod_get_liquid_cheapest_free";

type AdminPromotionRule = {
  id: number;
  cityId: number | null;
  citySlug: string | null;
  cityName: string | null;
  type: PromotionRuleType;
  adminTitle: string;
  publicTitle: string;
  categorySlug: string;
  brand: string | null;
  productIds: string[];
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
  createdAt: string;
};

type AdminPromotionsResponse = {
  items: AdminPromotionRule[];
};

type AdminPromoCode = {
  code: string;
  discountAmount: number;
  startsAt: string;
  endsAt: string;
  maxUses: number;
  usedCount: number;
  isActive: boolean;
  requiresPreviousOrder: boolean;
  categorySlug: string | null;
  minOrderSum: number;
  createdAt: string;
};

type AdminPromoCodesResponse = {
  items: AdminPromoCode[];
};

type AdminPromoCodeDraft = {
  code: string;
  discountAmount: string;
  hasMinOrderSum: boolean;
  minOrderSum: string;
  startsAt: string;
  endsAt: string;
  maxUses: string;
  requiresPreviousOrder: boolean;
  categorySlug: string;
};

type AdminPromotionBrandOption = {
  brand: string;
  count: number;
};

type AdminPromotionModelOption = {
  productId: string;
  title: string;
  brand: string;
  price: number;
};

type AdminPromotionDraft = {
  type: PromotionRuleType;
  citySlug: string;
  categorySlug: string;
  brands: string[];
  modelScope: "brand" | "models";
  productIds: string[];
  startsAt: string;
  endsAt: string;
};

const PRODUCTS_PAGE_SIZE = 120;
const ORDERS_PAGE_SIZE = 50;
const ADMIN_REPORT_PASSWORD = "q81231";
const PROMOTION_TYPE_BUY_2_GET_3_CHEAPEST_FREE =
  "buy_2_get_3_cheapest_free" as const;
const PROMOTION_TYPE_BUY_POD_GET_LIQUID_CHEAPEST_FREE =
  "buy_pod_get_liquid_cheapest_free" as const;
const PROMOTION_CATEGORY_OPTIONS = CATALOG_FILTER_CATEGORIES_UI.map((category) => ({
  value: category.id,
  label: category.label,
}));

type OrderItem = {
  product_id: string | null;
  title: string | null;
  qty: number;
  unit_price: number;
};

type Order = {
  id: string;
  created_at: string;
  status: OrderStatus;
  city_id: number | null;
  city_slug: string | null;
  city_name: string | null;
  tg_user_id: number;
  tg_username: string | null;
  delivery_method: string;
  comment: string | null;
  total_price: number;
  total_before_discount: number | null;
  promotion_discount_amount: number;
  discount_amount: number;
  coupon_id: string | null;
  coupon_discount_amount: number;
  payment_method: "cash" | "card" | null;
  edited_at: string | null;
  seller_id: number | null;
  seller_name: string | null;
  items: OrderItem[];
};

type EligibleOrderStaff = Pick<AdminStaffMember, "id" | "name">;

type StartAdminOrderEditResponse = {
  orderId: string;
  city: City;
  expiresAt: string;
  discountAmount: number;
  cart: CartItem[];
  checkoutDraft: CheckoutDraft;
};

function formatRub(value: number): string {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    maximumFractionDigits: 0,
  }).format(value);
}

function formatDeliveryMethodLabel(value: string): string {
  if (value === "pickup") return "Самовывоз";
  if (value === "delivery") return "Доставка";
  if (value === "express") return "Экспресс";
  return value;
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ru-RU");
}

function getDateInputValue(daysFromToday = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + daysFromToday);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function buildPublicFileUrl(baseUrl: string, name: string): string {
  const normalizedBase = baseUrl.replace(/\/+$/g, "");
  const encodedPath = name
    .split("/")
    .filter((part) => part.length > 0)
    .map((part) => encodeURIComponent(part))
    .join("/");
  return `${normalizedBase}/${encodedPath}`;
}

function Card({ children }: { children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-2xl border border-border/70 bg-card/90 p-4 shadow-sm">
      {children}
    </div>
  );
}

function formatCityLabel(city: Pick<AdminCity, "name" | "slug">): string {
  return `${city.name} (${city.slug.toUpperCase()})`;
}

function getDownloadTicketUrl(path: string): string {
  const url = new URL(buildApiUrl(path), window.location.href);
  if (window.location.protocol === "https:" && url.protocol === "http:" && url.host === window.location.host) {
    url.protocol = "https:";
  }
  return url.toString();
}

function startTelegramDownload(url: string, filename: string): boolean {
  const webApp = window.Telegram?.WebApp;
  if (!webApp || typeof webApp.downloadFile !== "function") return false;

  webApp.downloadFile({ url, file_name: filename });
  return true;
}

function AdminRestoreHistory({
  kind,
  citySlug = null,
  refreshKey,
  onRestored,
}: {
  kind: "products" | "images";
  citySlug?: string | null;
  refreshKey: number;
  onRestored?: () => void;
}) {
  const [items, setItems] = useState<AdminChangeVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const search = new URLSearchParams({ kind });
      if (citySlug) search.set("citySlug", citySlug);
      const data = await apiGet<{ items: AdminChangeVersion[] }>(
        `/api/admin/change-versions?${search.toString()}`,
      );
      setItems(data.items);
      setUnavailable(false);
    } catch (e: unknown) {
      if (e instanceof ApiError && e.status === 403) {
        setUnavailable(true);
        setError(null);
        return;
      }
      setError(e instanceof Error ? e.message : "Не удалось загрузить историю версий");
    } finally {
      setLoading(false);
    }
  }, [citySlug, kind]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function restore(item: AdminChangeVersion): Promise<void> {
    const kindLabel = kind === "products" ? "таблицы и остатки" : "все изображения";
    const confirmed = window.confirm(
      `Вернуть ${kindLabel} к состоянию на ${formatDateTime(item.createdAt)}?\n\n` +
        "Текущее состояние тоже будет сохранено как новая версия.",
    );
    if (!confirmed) return;

    setRestoringId(item.id);
    setError(null);
    setNotice(null);
    try {
      await apiPost(`/api/admin/change-versions/${item.id}/restore`, {});
      setNotice("Версия восстановлена. Предыдущее текущее состояние сохранено в истории.");
      await load();
      onRestored?.();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Не удалось восстановить версию");
    } finally {
      setRestoringId(null);
    }
  }

  if (unavailable) return null;

  return (
    <div className="mt-4 rounded-xl border border-sky-400/25 bg-sky-400/5 p-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-foreground">Вернуть всё как было</div>
          <div className="mt-1 text-xs text-muted-foreground">
            Снимок создаётся перед каждой загрузкой. История доступна только владельцу.
          </div>
        </div>
        <button
          type="button"
          className="rounded-lg border border-border/70 bg-card/90 px-2 py-1 text-xs font-semibold text-foreground hover:bg-muted/55 disabled:opacity-60"
          disabled={loading}
          onClick={() => void load()}
        >
          Обновить
        </button>
      </div>

      {error ? <div className="mt-3 text-xs text-destructive">{error}</div> : null}
      {notice ? <div className="mt-3 text-xs text-emerald-300">{notice}</div> : null}
      {loading ? (
        <div className="mt-3 text-xs text-muted-foreground">Загрузка истории...</div>
      ) : items.length === 0 ? (
        <div className="mt-3 text-xs text-muted-foreground">Версий пока нет.</div>
      ) : (
        <div className="mt-3 max-h-48 space-y-2 overflow-y-auto pr-1">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-card/60 px-2.5 py-2"
            >
              <div className="min-w-0">
                <div className="truncate text-xs font-medium text-foreground">{item.label}</div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">
                  {formatDateTime(item.createdAt)}
                </div>
              </div>
              <button
                type="button"
                className="shrink-0 rounded-lg bg-sky-600 px-2 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-60"
                disabled={restoringId !== null}
                onClick={() => void restore(item)}
              >
                {restoringId === item.id ? "Возвращаю..." : "Вернуть"}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function AdminImportProductsCityCard({ city }: { city: AdminCity }) {
  const [file, setFile] = useState<File | null>(null);
  const [useImagePrefix, setUseImagePrefix] = useState(false);
  const [csvEncoding, setCsvEncoding] = useState<
    "auto" | "utf-8" | "windows-1251" | "ibm866" | "koi8-r"
  >("auto");
  const [submitting, setSubmitting] = useState(false);
  const [downloadingLastXlsx, setDownloadingLastXlsx] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [downloadName, setDownloadName] = useState("products.xlsx");
  const [result, setResult] = useState<ImportProductsCsvResult | null>(null);
  const [promoFile, setPromoFile] = useState<File | null>(null);
  const [promoCsvEncoding, setPromoCsvEncoding] = useState<
    "auto" | "utf-8" | "windows-1251" | "ibm866" | "koi8-r"
  >("auto");
  const [promoSubmitting, setPromoSubmitting] = useState(false);
  const [promoDownloading, setPromoDownloading] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [promoDownloadError, setPromoDownloadError] = useState<string | null>(null);
  const [promoDownloadUrl, setPromoDownloadUrl] = useState<string | null>(null);
  const [promoDownloadName, setPromoDownloadName] = useState("promo-products.xlsx");
  const [promoResult, setPromoResult] = useState<ImportPromoProductsCsvResult | null>(null);
  const [historyRefresh, setHistoryRefresh] = useState(0);

  async function runImport(): Promise<void> {
    if (!file) return;

    setSubmitting(true);
    setError(null);
    setDownloadError(null);
    setDownloadUrl(null);
    setResult(null);

    try {
      const form = new FormData();
      form.append("file", file);

      const search = new URLSearchParams();
      search.set("citySlug", city.slug);
      if (useImagePrefix) search.set("imageMode", "filename");
      if (csvEncoding !== "auto") search.set("encoding", csvEncoding);
      const query = search.toString() ? `?${search.toString()}` : "";
      const res = await apiUpload<ImportProductsCsvResult>(
        `/api/admin/import/products${query}`,
        form,
      );
      setResult(res);
      setHistoryRefresh((value) => value + 1);

      if (res.generatedIds) await downloadLastXlsx();
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Import failed";
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }

  async function downloadLastXlsx(): Promise<void> {
    setDownloadingLastXlsx(true);
    setDownloadError(null);
    setDownloadUrl(null);
    try {
      const ticket = await apiPost<AdminDownloadTicket>("/api/admin/download-tickets", {
        kind: "products",
        citySlug: city.slug,
      });
      setDownloadName(ticket.filename);
      setDownloadUrl(getDownloadTicketUrl(ticket.path));
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Failed to download XLSX";
      setDownloadError(message);
    } finally {
      setDownloadingLastXlsx(false);
    }
  }

  async function runPromoImport(): Promise<void> {
    if (!promoFile) return;

    setPromoSubmitting(true);
    setPromoError(null);
    setPromoDownloadError(null);
    setPromoDownloadUrl(null);
    setPromoResult(null);

    try {
      const form = new FormData();
      form.append("file", promoFile);

      const search = new URLSearchParams();
      search.set("citySlug", city.slug);
      if (promoCsvEncoding !== "auto") search.set("encoding", promoCsvEncoding);
      const query = search.toString() ? `?${search.toString()}` : "";
      const res = await apiUpload<ImportPromoProductsCsvResult>(
        `/api/admin/import/promos${query}`,
        form,
      );
      setPromoResult(res);
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Promo import failed";
      setPromoError(message);
    } finally {
      setPromoSubmitting(false);
    }
  }

  async function downloadPromoXlsx(): Promise<void> {
    setPromoDownloading(true);
    setPromoDownloadError(null);
    setPromoDownloadUrl(null);
    try {
      const ticket = await apiPost<AdminDownloadTicket>("/api/admin/download-tickets", {
        kind: "promos",
        citySlug: city.slug,
      });
      setPromoDownloadName(ticket.filename);
      setPromoDownloadUrl(getDownloadTicketUrl(ticket.path));
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Failed to download promo XLSX";
      setPromoDownloadError(message);
    } finally {
      setPromoDownloading(false);
    }
  }

  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">
            Import products: {formatCityLabel(city)}
          </div>
          <div className="mt-1 text-xs text-muted-foreground/80">
            Upload a CSV/XLSX file for this city only. The downloaded XLSX has a “Сверка” tab for viewing
            city and staff stock side by side; it is ignored during import.
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <button
            type="button"
            className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-slate-600"
            disabled={!file || submitting || downloadingLastXlsx}
            onClick={() => void runImport()}
          >
            {submitting ? "Importing..." : "Import"}
          </button>
          {downloadUrl ? (
            <a
              href={downloadUrl}
              download={downloadName}
              onClick={(event) => {
                if (startTelegramDownload(downloadUrl, downloadName)) event.preventDefault();
              }}
              className="rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55"
            >
              Download {city.slug.toUpperCase()} XLSX file
            </a>
          ) : (
            <button
              type="button"
              className="rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55 disabled:cursor-not-allowed disabled:opacity-60"
              disabled={downloadingLastXlsx || submitting}
              onClick={() => void downloadLastXlsx()}
            >
              {downloadingLastXlsx ? "Preparing..." : `Download ${city.slug.toUpperCase()} XLSX`}
            </button>
          )}
        </div>
      </div>

      <div className="mt-3">
        <input
          type="file"
          accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
          disabled={submitting}
          onChange={(e) => {
            const next = e.target.files?.[0] ?? null;
            setFile(next);
            setResult(null);
            setError(null);
            setDownloadUrl(null);
          }}
        />
      </div>

      <label className="mt-2 inline-flex items-center gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          className="h-4 w-4 rounded border-slate-600"
          checked={useImagePrefix}
          disabled={submitting}
          onChange={(e) => setUseImagePrefix(e.target.checked)}
        />
        image_url = имя файла (добавить префикс)
      </label>

      <label className="mt-2 block text-xs text-muted-foreground">
        CSV encoding
        <select
          className="mt-1 block rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-100"
          value={csvEncoding}
          disabled={submitting}
          onChange={(e) =>
            setCsvEncoding(
              e.target.value as "auto" | "utf-8" | "windows-1251" | "ibm866" | "koi8-r",
            )
          }
        >
          <option value="auto">auto (recommended)</option>
          <option value="utf-8">utf-8</option>
          <option value="windows-1251">windows-1251</option>
          <option value="ibm866">ibm866</option>
          <option value="koi8-r">koi8-r</option>
        </select>
      </label>

      {error ? (
        <div className="mt-3 rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      ) : null}
      {downloadError ? (
        <div className="mt-3 rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {downloadError}
        </div>
      ) : null}

      {result ? (
        <div className="mt-3 space-y-2 text-sm text-foreground/80">
          <div>Cities: {result.cities.map((item) => item.slug.toUpperCase()).join(", ")}</div>
          <div>
            Rows: total={result.rows.total} valid={result.rows.valid} invalid={result.rows.invalid}
          </div>
          {result.decodedEncoding ? <div>Decoded encoding: {result.decodedEncoding}</div> : null}
          <div>
            Products: inserted={result.products.inserted} updated={result.products.updated}
          </div>
          <div>Inventory rows: {result.inventoryRows}</div>
          {result.staffInventoryRows ? <div>Staff inventory rows: {result.staffInventoryRows}</div> : null}
          <div>
            Sync cleanup: city={result.sync.citySlug?.toUpperCase() ?? "ALL"}{" "}
            inventory deleted={result.sync.inventoryDeleted} products deleted=
            {result.sync.productsDeleted} archived={result.sync.productsArchived}
          </div>
          {result.generatedIds ? (
            <div className="text-xs text-muted-foreground">
              Для новых строк созданы UUID; актуальный XLSX с ними готов к скачиванию по кнопке выше.
            </div>
          ) : null}
          {result.errors.length > 0 ? (
            <details className="rounded-xl border border-border/70 bg-muted/55 px-3 py-2">
              <summary className="cursor-pointer text-sm font-semibold text-foreground">
                Errors ({result.errors.length})
              </summary>
              <div className="mt-2 space-y-2 text-xs text-foreground/80">
                {result.errors.slice(0, 20).map((er) => (
                  <div key={`row-${er.rowNum}`}>
                    <div className="font-semibold">
                      row {er.rowNum}
                      {er.title ? ` (${er.title})` : ""}
                    </div>
                    <div className="text-foreground/80">{er.messages.join("; ")}</div>
                  </div>
                ))}
                {result.errors.length > 20 ? (
                  <div className="text-muted-foreground">...and {result.errors.length - 20} more</div>
                ) : null}
              </div>
            </details>
          ) : null}

          {result.warnings.length > 0 ? (
            <details className="rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-2">
              <summary className="cursor-pointer text-sm font-semibold text-foreground">
                Image warnings ({result.warnings.length})
              </summary>
              <div className="mt-2 space-y-2 text-xs text-foreground/80">
                {result.warnings.slice(0, 20).map((warning) => (
                  <div key={`image-warning-${warning.rowNum}`}>
                    <div className="font-semibold">
                      row {warning.rowNum}
                      {warning.title ? ` (${warning.title})` : ""}
                    </div>
                    <div className="text-foreground/80">{warning.messages.join("; ")}</div>
                  </div>
                ))}
                {result.warnings.length > 20 ? (
                  <div className="text-muted-foreground">
                    ...and {result.warnings.length - 20} more
                  </div>
                ) : null}
              </div>
            </details>
          ) : null}
        </div>
      ) : null}

      <AdminRestoreHistory
        kind="products"
        citySlug={city.slug}
        refreshKey={historyRefresh}
      />

      <div className="mt-5 border-t border-border/70 pt-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold">
              Promo products: {formatCityLabel(city)}
            </div>
            <div className="mt-1 text-xs text-muted-foreground/80">
              Download the city table, fill promo_old_price and promo_new_price, then import it.
            </div>
          </div>
          <div className="flex flex-col items-end gap-2">
            <button
              type="button"
              className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-slate-600"
              disabled={!promoFile || promoSubmitting || promoDownloading}
              onClick={() => void runPromoImport()}
            >
              {promoSubmitting ? "Importing..." : "Import promo"}
            </button>
            {promoDownloadUrl ? (
              <a
                href={promoDownloadUrl}
                download={promoDownloadName}
                onClick={(event) => {
                  if (startTelegramDownload(promoDownloadUrl, promoDownloadName)) event.preventDefault();
                }}
                className="rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55"
              >
                Download promo {city.slug.toUpperCase()} XLSX file
              </a>
            ) : (
              <button
                type="button"
                className="rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55 disabled:cursor-not-allowed disabled:opacity-60"
                disabled={promoDownloading || promoSubmitting}
                onClick={() => void downloadPromoXlsx()}
              >
                {promoDownloading ? "Preparing..." : `Download promo ${city.slug.toUpperCase()} XLSX`}
              </button>
            )}
          </div>
        </div>

        <div className="mt-3">
          <input
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
            disabled={promoSubmitting}
            onChange={(e) => {
              const next = e.target.files?.[0] ?? null;
              setPromoFile(next);
              setPromoResult(null);
              setPromoError(null);
              setPromoDownloadUrl(null);
            }}
          />
        </div>

        <label className="mt-2 block text-xs text-muted-foreground">
          CSV encoding
          <select
            className="mt-1 block rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-100"
            value={promoCsvEncoding}
            disabled={promoSubmitting}
            onChange={(e) =>
              setPromoCsvEncoding(
                e.target.value as "auto" | "utf-8" | "windows-1251" | "ibm866" | "koi8-r",
              )
            }
          >
            <option value="auto">auto (recommended)</option>
            <option value="utf-8">utf-8</option>
            <option value="windows-1251">windows-1251</option>
            <option value="ibm866">ibm866</option>
            <option value="koi8-r">koi8-r</option>
          </select>
        </label>

        {promoError ? (
          <div className="mt-3 rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {promoError}
          </div>
        ) : null}
        {promoDownloadError ? (
          <div className="mt-3 rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {promoDownloadError}
          </div>
        ) : null}

        {promoResult ? (
          <div className="mt-3 space-y-2 text-sm text-foreground/80">
            <div>
              Rows: total={promoResult.rows.total} valid={promoResult.rows.valid} invalid=
              {promoResult.rows.invalid}
            </div>
            {promoResult.decodedEncoding ? (
              <div>Decoded encoding: {promoResult.decodedEncoding}</div>
            ) : null}
            <div>
              Promo rows: upserted={promoResult.promos.upserted} deleted=
              {promoResult.promos.deleted}
            </div>

            {promoResult.errors.length > 0 ? (
              <details className="rounded-xl border border-border/70 bg-muted/55 px-3 py-2">
                <summary className="cursor-pointer text-sm font-semibold text-foreground">
                  Promo errors ({promoResult.errors.length})
                </summary>
                <div className="mt-2 space-y-2 text-xs text-foreground/80">
                  {promoResult.errors.slice(0, 20).map((er) => (
                    <div key={`promo-row-${er.rowNum}`}>
                      <div className="font-semibold">
                        row {er.rowNum}
                        {er.title ? ` (${er.title})` : ""}
                      </div>
                      <div className="text-foreground/80">{er.messages.join("; ")}</div>
                    </div>
                  ))}
                  {promoResult.errors.length > 20 ? (
                    <div className="text-muted-foreground">
                      ...and {promoResult.errors.length - 20} more
                    </div>
                  ) : null}
                </div>
              </details>
            ) : null}
          </div>
        ) : null}
      </div>
    </Card>
  );
}

function AdminImportProductsCsv() {
  const [cities, setCities] = useState<AdminCity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadCities = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiGet<AdminCity[]>("/api/admin/cities");
      setCities(data);
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Failed to load cities";
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCities();
  }, [loadCities]);

  if (loading) {
    return (
      <Card>
        <div className="text-sm font-semibold">Import products by city</div>
        <div className="mt-3 h-20 animate-pulse rounded-2xl bg-muted/60" />
      </Card>
    );
  }

  if (error) {
    return (
      <Card>
        <div className="text-sm font-semibold">Import products by city</div>
        <div className="mt-3 rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
        <button
          type="button"
          className="mt-3 rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55"
          onClick={() => void loadCities()}
        >
          Reload
        </button>
      </Card>
    );
  }

  if (cities.length === 0) {
    return (
      <Card>
        <div className="text-sm font-semibold">Import products by city</div>
        <div className="mt-2 text-sm text-muted-foreground">No cities found.</div>
      </Card>
    );
  }

  return (
    <div className="grid gap-4">
      {cities.map((city) => (
        <AdminImportProductsCityCard key={city.id} city={city} />
      ))}
    </div>
  );
}

function AdminStaffInventoryManager() {
  const [cities, setCities] = useState<AdminCity[]>([]);
  const [staff, setStaff] = useState<AdminStaffMember[]>([]);
  const [selectedCitySlug, setSelectedCitySlug] = useState("");
  const [snapshot, setSnapshot] = useState<AdminStaffInventorySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingInventory, setLoadingInventory] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newStaffName, setNewStaffName] = useState("");
  const [nameDrafts, setNameDrafts] = useState<Record<number, string>>({});
  const [stockDrafts, setStockDrafts] = useState<Record<string, string>>({});
  const [productFilter, setProductFilter] = useState("");
  const [operationKind, setOperationKind] = useState<"defect" | "replacement">("defect");
  const [operationStaffId, setOperationStaffId] = useState("");
  const [operationProductId, setOperationProductId] = useState("");
  const [returnedProductId, setReturnedProductId] = useState("");
  const [operationQty, setOperationQty] = useState("1");
  const [operationNote, setOperationNote] = useState("");
  const [savingOperation, setSavingOperation] = useState(false);

  const loadSetup = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const [nextCities, nextStaff] = await Promise.all([
        apiGet<AdminCity[]>("/api/admin/cities"),
        apiGet<AdminStaffMember[]>("/api/admin/staff"),
      ]);
      setCities(nextCities);
      setStaff(nextStaff);
      setNameDrafts(Object.fromEntries(nextStaff.map((member) => [member.id, member.name])));
      setSelectedCitySlug((current) => current || nextCities[0]?.slug || "");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить сотрудников");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadInventory = useCallback(async (): Promise<void> => {
    if (!selectedCitySlug) {
      setSnapshot(null);
      return;
    }

    setLoadingInventory(true);
    setError(null);
    try {
      const next = await apiGet<AdminStaffInventorySnapshot>(
        `/api/admin/staff-inventory?citySlug=${encodeURIComponent(selectedCitySlug)}`,
      );
      setSnapshot(next);
      setStaff(next.staff);
      setNameDrafts((current) => ({
        ...Object.fromEntries(next.staff.map((member) => [member.id, member.name])),
        ...current,
      }));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить остатки сотрудников");
    } finally {
      setLoadingInventory(false);
    }
  }, [selectedCitySlug]);

  useEffect(() => {
    void loadSetup();
  }, [loadSetup]);

  useEffect(() => {
    void loadInventory();
  }, [loadInventory]);

  const activeStaff = useMemo(() => staff.filter((member) => member.isActive), [staff]);
  const visibleProducts = useMemo(() => {
    const query = productFilter.trim().toLocaleLowerCase("ru-RU");
    const products = snapshot?.products ?? [];
    if (!query) return products;
    return products.filter((product) => product.title.toLocaleLowerCase("ru-RU").includes(query));
  }, [productFilter, snapshot?.products]);

  function allocationKey(staffId: number, productId: string): string {
    return `${staffId}:${productId}`;
  }

  function getAllocationQty(staffId: number, product: AdminStaffInventoryProduct): number {
    return product.allocations.find((allocation) => allocation.staffId === staffId)?.stockQty ?? 0;
  }

  function getStaffTotalQty(product: AdminStaffInventoryProduct): number {
    return product.allocations.reduce((sum, allocation) => sum + allocation.stockQty, 0);
  }

  function getStockDifference(product: AdminStaffInventoryProduct): number | null {
    return product.cityStockQty === null ? null : product.cityStockQty - getStaffTotalQty(product);
  }

  async function addStaff(): Promise<void> {
    const name = newStaffName.trim();
    if (!name) return;

    setError(null);
    setNotice(null);
    try {
      const created = await apiPost<AdminStaffMember>("/api/admin/staff", { name });
      setStaff((current) => [...current, created].sort((a, b) => a.name.localeCompare(b.name, "ru")));
      setNameDrafts((current) => ({ ...current, [created.id]: created.name }));
      setNewStaffName("");
      setNotice("Сотрудник добавлен");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Не удалось добавить сотрудника");
    }
  }

  async function saveStaff(member: AdminStaffMember, patch: Partial<Pick<AdminStaffMember, "name" | "isActive">>): Promise<void> {
    setError(null);
    setNotice(null);
    try {
      const updated = await apiPut<AdminStaffMember>(`/api/admin/staff/${member.id}`, patch);
      setStaff((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      setNameDrafts((current) => ({ ...current, [updated.id]: updated.name }));
      setNotice("Сотрудник обновлён");
      await loadInventory();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Не удалось обновить сотрудника");
    }
  }

  async function saveStaffStock(staffId: number, product: AdminStaffInventoryProduct): Promise<void> {
    const key = allocationKey(staffId, product.id);
    const rawValue = stockDrafts[key];
    if (rawValue === undefined) return;

    const stockQty = Number(rawValue);
    if (!Number.isInteger(stockQty) || stockQty < 0) {
      setError("Остаток сотрудника должен быть целым числом от нуля");
      return;
    }
    if (stockQty === getAllocationQty(staffId, product)) {
      setStockDrafts((current) => {
        const copy = { ...current };
        delete copy[key];
        return copy;
      });
      return;
    }

    setError(null);
    setNotice(null);
    try {
      await apiPut("/api/admin/staff-inventory", {
        citySlug: selectedCitySlug,
        staffId,
        productId: product.id,
        stockQty,
      });
      setStockDrafts((current) => {
        const copy = { ...current };
        delete copy[key];
        return copy;
      });
      await loadInventory();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Не удалось обновить остаток сотрудника");
    }
  }

  async function submitOperation(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const staffId = Number(operationStaffId);
    const qty = Number(operationQty);
    if (!Number.isInteger(staffId) || staffId <= 0 || !operationProductId || !Number.isInteger(qty) || qty <= 0) {
      setError("Выберите сотрудника и товар, затем укажите количество");
      return;
    }
    if (operationKind === "replacement" && !returnedProductId) {
      setError("Для замены выберите возвращённый бракованный товар");
      return;
    }

    setSavingOperation(true);
    setError(null);
    setNotice(null);
    try {
      await apiPost("/api/admin/inventory-operations", {
        kind: operationKind,
        citySlug: selectedCitySlug,
        staffId,
        productId: operationProductId,
        qty,
        ...(operationKind === "replacement" ? { returnedProductId } : {}),
        ...(operationNote.trim() ? { note: operationNote.trim() } : {}),
      });
      setOperationQty("1");
      setOperationNote("");
      setNotice(operationKind === "defect" ? "Брак списан без создания продажи" : "Замена проведена без создания продажи");
      await loadInventory();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Не удалось провести операцию");
    } finally {
      setSavingOperation(false);
    }
  }

  if (loading) {
    return (
      <Card>
        <div className="text-sm font-semibold">Сотрудники и остатки</div>
        <div className="mt-3 h-28 animate-pulse rounded-xl bg-muted/60" />
      </Card>
    );
  }

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-base font-semibold">Сотрудники и остатки</div>
          <div className="mt-1 text-xs text-muted-foreground">
            Остаток сотрудника списывается после выбора продавца в рабочем боте.
          </div>
        </div>
        <select
          value={selectedCitySlug}
          onChange={(event) => setSelectedCitySlug(event.target.value)}
          className="rounded-xl border border-border/70 bg-card px-3 py-2 text-sm"
        >
          {cities.map((city) => (
            <option key={city.id} value={city.slug}>
              {formatCityLabel(city)}
            </option>
          ))}
        </select>
      </div>

      {error ? (
        <div className="mt-3 rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      ) : null}
      {notice ? <div className="mt-3 text-sm text-emerald-300">{notice}</div> : null}

      <div className="mt-4 rounded-xl border border-border/70 bg-background/20 p-3">
        <div className="text-sm font-semibold">Имена сотрудников</div>
        <div className="mt-3 grid gap-2">
          {staff.map((member) => (
            <div key={member.id} className="flex flex-wrap items-center gap-2">
              <input
                value={nameDrafts[member.id] ?? member.name}
                onChange={(event) =>
                  setNameDrafts((current) => ({ ...current, [member.id]: event.target.value }))
                }
                className="min-w-40 flex-1 rounded-lg border border-border/70 bg-card px-3 py-2 text-sm"
              />
              <button
                type="button"
                className="rounded-lg border border-border/70 bg-card px-3 py-2 text-xs font-semibold hover:bg-muted/55"
                onClick={() => void saveStaff(member, { name: (nameDrafts[member.id] ?? member.name).trim() })}
              >
                Сохранить
              </button>
              <button
                type="button"
                className="rounded-lg border border-border/70 bg-card px-3 py-2 text-xs font-semibold hover:bg-muted/55"
                onClick={() => void saveStaff(member, { isActive: !member.isActive })}
              >
                {member.isActive ? "Отключить" : "Включить"}
              </button>
            </div>
          ))}
          {staff.length === 0 ? <div className="text-sm text-muted-foreground">Сотрудников пока нет.</div> : null}
        </div>
        <div className="mt-3 flex gap-2">
          <input
            value={newStaffName}
            onChange={(event) => setNewStaffName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void addStaff();
            }}
            placeholder="Имя нового сотрудника"
            className="min-w-0 flex-1 rounded-lg border border-border/70 bg-card px-3 py-2 text-sm"
          />
          <button
            type="button"
            className="rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60"
            disabled={!newStaffName.trim()}
            onClick={() => void addStaff()}
          >
            Добавить
          </button>
        </div>
      </div>

      <form onSubmit={(event) => void submitOperation(event)} className="mt-4 rounded-xl border border-border/70 bg-background/20 p-3">
        <div className="text-sm font-semibold">Брак / замена</div>
        <div className="mt-1 text-xs text-muted-foreground">
          Эти операции меняют склад, но не создают заказ и не попадают в выручку.
        </div>
        <div className="mt-3 grid min-w-0 grid-cols-1 gap-2 md:grid-cols-2">
          <select
            value={operationKind}
            onChange={(event) => setOperationKind(event.target.value as "defect" | "replacement")}
            className="min-w-0 w-full rounded-lg border border-border/70 bg-card px-3 py-2 text-sm"
          >
            <option value="defect">Брак — списать товар</option>
            <option value="replacement">Замена — выдать новый товар</option>
          </select>
          <select
            value={operationStaffId}
            onChange={(event) => setOperationStaffId(event.target.value)}
            className="min-w-0 w-full rounded-lg border border-border/70 bg-card px-3 py-2 text-sm"
          >
            <option value="">Кто проводит операцию</option>
            {activeStaff.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
          <select
            value={operationProductId}
            onChange={(event) => setOperationProductId(event.target.value)}
            className="min-w-0 w-full rounded-lg border border-border/70 bg-card px-3 py-2 text-sm"
          >
            <option value="">{operationKind === "defect" ? "Какой товар списать" : "Какой новый товар выдать"}</option>
            {(snapshot?.products ?? []).map((product) => (
              <option key={product.id} value={product.id}>
                {product.title}
              </option>
            ))}
          </select>
          {operationKind === "replacement" ? (
            <select
              value={returnedProductId}
              onChange={(event) => setReturnedProductId(event.target.value)}
              className="min-w-0 w-full rounded-lg border border-border/70 bg-card px-3 py-2 text-sm"
            >
              <option value="">Какой товар вернули как брак</option>
              {(snapshot?.products ?? []).map((product) => (
                <option key={product.id} value={product.id}>
                  {product.title}
                </option>
              ))}
            </select>
          ) : (
            <input
              value={operationQty}
              onChange={(event) => setOperationQty(event.target.value)}
              inputMode="numeric"
              placeholder="Количество"
              className="min-w-0 w-full rounded-lg border border-border/70 bg-card px-3 py-2 text-sm"
            />
          )}
          {operationKind === "replacement" ? (
            <input
              value={operationQty}
              onChange={(event) => setOperationQty(event.target.value)}
              inputMode="numeric"
              placeholder="Количество"
              className="min-w-0 w-full rounded-lg border border-border/70 bg-card px-3 py-2 text-sm"
            />
          ) : null}
          <input
            value={operationNote}
            onChange={(event) => setOperationNote(event.target.value)}
            placeholder="Комментарий (необязательно)"
            className="min-w-0 w-full rounded-lg border border-border/70 bg-card px-3 py-2 text-sm"
          />
        </div>
        <button
          type="submit"
          disabled={savingOperation || activeStaff.length === 0 || !snapshot}
          className="mt-3 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60"
        >
          {savingOperation ? "Сохраняю..." : operationKind === "defect" ? "Списать брак" : "Провести замену"}
        </button>
      </form>

      <div className="mt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-semibold">Кто что держит: {snapshot?.city.name ?? ""}</div>
            <div className="mt-1 text-xs text-muted-foreground">
              Общий остаток, сумма у сотрудников и разница. Минус означает, что у сотрудников товара больше,
              чем числится в городе.
            </div>
          </div>
          <input
            value={productFilter}
            onChange={(event) => setProductFilter(event.target.value)}
            placeholder="Найти товар"
            className="rounded-lg border border-border/70 bg-card px-3 py-2 text-sm"
          />
        </div>

        <div className="mt-3 max-h-[34rem] overflow-auto rounded-xl border border-border/70">
          <table className="min-w-full text-left text-xs">
            <thead className="sticky top-0 bg-card text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Товар</th>
                <th className="px-3 py-2 text-right font-medium">Город</th>
                <th className="px-3 py-2 text-right font-medium">У сотрудников</th>
                <th className="px-3 py-2 text-right font-medium" title="Общий остаток города минус сумма у сотрудников">
                  Разница
                </th>
                {activeStaff.map((member) => (
                  <th key={member.id} className="min-w-28 px-3 py-2 text-right font-medium">
                    {member.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleProducts.map((product) => (
                <tr key={product.id} className="border-t border-border/55">
                  <td className="max-w-72 px-3 py-2">{product.title}</td>
                  <td className="px-3 py-2 text-right text-muted-foreground">
                    {product.cityStockQty === null ? "∞" : product.cityStockQty}
                  </td>
                  <td className="px-3 py-2 text-right text-muted-foreground">{getStaffTotalQty(product)}</td>
                  {(() => {
                    const difference = getStockDifference(product);
                    const className =
                      difference === null || difference === 0
                        ? "text-muted-foreground"
                        : difference > 0
                          ? "text-amber-300"
                          : "font-semibold text-destructive";
                    const label =
                      difference === null ? "—" : difference > 0 ? `+${difference}` : String(difference);
                    return <td className={`px-3 py-2 text-right ${className}`}>{label}</td>;
                  })()}
                  {activeStaff.map((member) => {
                    const key = allocationKey(member.id, product.id);
                    return (
                      <td key={member.id} className="px-3 py-1.5 text-right">
                        <input
                          value={stockDrafts[key] ?? String(getAllocationQty(member.id, product))}
                          onChange={(event) =>
                            setStockDrafts((current) => ({ ...current, [key]: event.target.value }))
                          }
                          onBlur={() => void saveStaffStock(member.id, product)}
                          inputMode="numeric"
                          aria-label={`${product.title}, ${member.name}`}
                          className="w-16 rounded-md border border-border/70 bg-card px-2 py-1 text-right"
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
              {!loadingInventory && visibleProducts.length === 0 ? (
                <tr>
                  <td colSpan={Math.max(4, activeStaff.length + 4)} className="px-3 py-5 text-center text-muted-foreground">
                    Товары не найдены.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        {loadingInventory ? <div className="mt-2 text-xs text-muted-foreground">Обновляю остатки…</div> : null}
      </div>
    </Card>
  );
}

function AdminUploadImages() {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<UploadImagesResult | null>(null);
  const [baseUrl, setBaseUrl] = useState<string | null>(null);
  const [files, setFiles] = useState<UploadedImageFile[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [deletingFiles, setDeletingFiles] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [renameDrafts, setRenameDrafts] = useState<Record<string, string>>({});
  const [selectedFiles, setSelectedFiles] = useState<string[]>([]);
  const [filesOpen, setFilesOpen] = useState(false);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const selectedFilesSet = useMemo(() => new Set(selectedFiles), [selectedFiles]);
  const selectedCount = selectedFiles.length;

  const loadFiles = useCallback(async (): Promise<void> => {
    setLoadingFiles(true);
    setListError(null);
    try {
      const res = await apiGet<{ files: UploadedImageFile[]; baseUrl: string | null }>(
        "/api/admin/upload/items",
      );
      setFiles(res.files);
      if (res.baseUrl) setBaseUrl(res.baseUrl);
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Failed to load files";
      setListError(message);
    } finally {
      setLoadingFiles(false);
    }
  }, []);

  useEffect(() => {
    if (!filesOpen) return;
    void loadFiles();
  }, [filesOpen, loadFiles]);

  useEffect(() => {
    setSelectedFiles((prev) =>
      prev.filter((name) => files.some((file) => file.name === name)),
    );
  }, [files]);

  useEffect(() => {
    if (filesOpen) return;
    setSelectedFiles([]);
  }, [filesOpen]);

  async function handleUpload(files: FileList | null): Promise<void> {
    const list = files ? Array.from(files) : [];
    if (list.length === 0) {
      setError("Не выбран ни один файл");
      return;
    }

    setUploading(true);
    setError(null);
    setResult(null);

    try {
      const form = new FormData();
      for (const f of list) {
        form.append("files", f, f.name);
      }

      const res = await apiUpload<UploadImagesResult>("/api/admin/upload/items", form);
      setResult(res);
      setHistoryRefresh((value) => value + 1);
      if (res.baseUrl) setBaseUrl(res.baseUrl);
      await loadFiles();
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Upload failed";
      setError(message);
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(name: string): Promise<void> {
    setError(null);
    setDeletingFiles(true);
    try {
      await apiDelete(`/api/admin/upload/items/${encodeURIComponent(name)}`);
      await loadFiles();
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Delete failed";
      setError(message);
    } finally {
      setDeletingFiles(false);
    }
  }

  async function deleteFiles(names: string[]): Promise<string[]> {
    const failed: string[] = [];
    for (const name of names) {
      try {
        await apiDelete(`/api/admin/upload/items/${encodeURIComponent(name)}`);
      } catch {
        failed.push(name);
      }
    }

    await loadFiles();
    return failed;
  }

  async function handleDeleteSelected(): Promise<void> {
    if (selectedCount === 0) return;
    const names = [...selectedFiles];
    const confirmed = window.confirm(
      names.length === 1
        ? `Удалить выбранный файл "${names[0]}"?`
        : `Удалить выбранные файлы (${names.length})?`,
    );
    if (!confirmed) return;

    setDeletingFiles(true);
    setError(null);
    try {
      const failed = await deleteFiles(names);
      if (failed.length > 0) {
        setError(`Failed to delete ${failed.length} of ${names.length} selected files`);
      }
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Delete failed";
      setError(message);
    } finally {
      setDeletingFiles(false);
    }
  }

  async function handleDeleteAll(): Promise<void> {
    if (files.length === 0) return;
    const names = files.map((file) => file.name);
    const confirmed = window.confirm(`Delete all files (${names.length})?`);
    if (!confirmed) return;

    setDeletingFiles(true);
    setError(null);
    try {
      const failed = await deleteFiles(names);
      if (failed.length > 0) {
        setError(`Failed to delete ${failed.length} of ${names.length} files`);
      }
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Delete failed";
      setError(message);
    } finally {
      setDeletingFiles(false);
    }
  }

  async function handleRename(from: string): Promise<void> {
    const next = (renameDrafts[from] ?? "").trim();
    if (!next) {
      setError("Введите новое имя файла");
      return;
    }
    setError(null);
    try {
      await apiPost("/api/admin/upload/items/rename", { from, to: next });
      setRenameDrafts((prev) => {
        const copy = { ...prev };
        delete copy[from];
        return copy;
      });
      await loadFiles();
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Rename failed";
      setError(message);
    }
  }

  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">Upload product images</div>
          <div className="mt-1 text-xs text-muted-foreground/80">
            Назови файлы как id/slug товара (например: pods-grape.jpg).
          </div>
        </div>
      </div>

      <div className="mt-3">
        <input
          type="file"
          multiple
          accept=".webp,image/webp,.jpg,.jpeg,.png,.heic,image/*"
          disabled={uploading}
          onChange={(e) => {
            void handleUpload(e.target.files);
            e.currentTarget.value = "";
          }}
        />
      </div>

      {error ? (
        <div className="mt-3 rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      {result ? (
        <div className="mt-3 space-y-2 text-sm text-foreground/80">
          <div>Загружено: {result.saved.length}</div>
          {result.errors.length > 0 ? (
            <div className="text-destructive/85">Ошибки: {result.errors.length}</div>
          ) : null}
          {result.baseUrl ? (
            <div className="text-xs text-muted-foreground/80">Base URL: {result.baseUrl}</div>
          ) : null}
        </div>
      ) : null}

      <AdminRestoreHistory
        kind="images"
        refreshKey={historyRefresh}
        onRestored={() => void loadFiles()}
      />

      <div className="mt-4">
        <button
          type="button"
          className="rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55"
          onClick={() => setFilesOpen(true)}
        >
          Файлы
        </button>
      </div>

      {filesOpen ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto px-4 py-4 sm:py-10">
          <button
            type="button"
            className="absolute inset-0 bg-slate-900/40"
            onClick={() => setFilesOpen(false)}
            aria-label="Закрыть"
          />
          <div className="relative flex max-h-[calc(100dvh-2rem)] w-full max-w-3xl flex-col rounded-2xl bg-card/90 p-4 shadow-xl">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-lg font-semibold">Файлы</div>
                {baseUrl ? (
                  <div className="mt-1 break-all text-xs text-muted-foreground/80">Base URL: {baseUrl}</div>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {files.length > 0 ? (
                  <div className="text-xs text-muted-foreground/80">Выбрано: {selectedCount}</div>
                ) : null}
                <button
                  type="button"
                  className="rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55"
                  disabled={loadingFiles || deletingFiles}
                  onClick={() => void loadFiles()}
                >
                  Обновить
                </button>
                <button
                  type="button"
                  className="rounded-xl bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-70"
                  disabled={loadingFiles || deletingFiles || selectedCount === 0}
                  onClick={() => void handleDeleteSelected()}
                >
                  Удалить выбранные
                </button>
                <button
                  type="button"
                  className="rounded-xl bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-70"
                  disabled={loadingFiles || deletingFiles || files.length === 0}
                  onClick={() => void handleDeleteAll()}
                >
                  Delete all
                </button>
                <button
                  type="button"
                  className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary/90"
                  onClick={() => setFilesOpen(false)}
                >
                  Закрыть
                </button>
              </div>
            </div>

            <div className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1">
            {listError ? (
              <div className="mt-3 rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {listError}
              </div>
            ) : null}

            {loadingFiles ? (
              <div className="mt-3 text-xs text-muted-foreground/80">Загрузка...</div>
            ) : files.length === 0 ? (
              <div className="mt-3 text-xs text-muted-foreground/80">Файлов нет</div>
            ) : (
              <div className="mt-3 space-y-2">
                {files.map((f) => {
                  const isSelected = selectedFilesSet.has(f.name);

                  return (
                    <div
                    key={f.name}
                    className={`grid grid-cols-[minmax(0,1fr)_40px_96px] gap-3 rounded-xl border p-3 text-xs transition-colors sm:grid-cols-[minmax(0,1fr)_48px_200px] ${
                      isSelected
                        ? "border-primary/60 bg-primary/10"
                        : "border-border/70 bg-muted/55"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-foreground">
                        {f.name}
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        {Math.round(f.size / 1024)} KB
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <input
                          className="h-8 w-44 rounded-lg border border-border/70 bg-card/90 px-2 text-xs"
                          placeholder="Новое имя"
                          value={renameDrafts[f.name] ?? ""}
                          disabled={deletingFiles}
                          onChange={(e) =>
                            setRenameDrafts((prev) => ({ ...prev, [f.name]: e.target.value }))
                          }
                        />
                        <button
                          type="button"
                          className="rounded-lg border border-border/70 bg-card/90 px-2 py-1 text-xs font-semibold text-foreground hover:bg-muted/60"
                          disabled={deletingFiles}
                          onClick={() => void handleRename(f.name)}
                        >
                          Переименовать
                        </button>
                        <button
                          type="button"
                          className="rounded-lg bg-rose-600 px-2 py-1 text-xs font-semibold text-white hover:bg-rose-700"
                          disabled={deletingFiles}
                          onClick={() => void handleDelete(f.name)}
                        >
                          Удалить
                        </button>
                      </div>
                    </div>

                    <label className="flex items-start justify-center pt-1">
                      <span className="sr-only">{`Выбрать ${f.name}`}</span>
                      <input
                        type="checkbox"
                        className="h-5 w-5 rounded border-border/70 bg-card/90 text-primary"
                        checked={isSelected}
                        disabled={deletingFiles}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setSelectedFiles((prev) => {
                            if (checked) {
                              if (prev.includes(f.name)) return prev;
                              return [...prev, f.name];
                            }

                            return prev.filter((name) => name !== f.name);
                          });
                        }}
                      />
                    </label>

                    {baseUrl ? (
                      <div className="overflow-hidden rounded-xl border border-border/70 bg-card/90">
                        <img
                          src={buildPublicFileUrl(baseUrl, f.name)}
                          alt={f.name}
                          className="aspect-square w-full object-cover"
                          loading="lazy"
                        />
                      </div>
                    ) : (
                      <div className="flex aspect-square items-center justify-center rounded-xl border border-border/70 bg-card/90 text-[10px] text-muted-foreground/80">
                        no preview
                      </div>
                    )}
                    </div>
                  );
                })}
              </div>
            )}
            </div>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function dateInputToIso(value: string, endOfDay: boolean): string | null {
  if (!value) return null;
  const suffix = endOfDay ? "T23:59:59.999" : "T00:00:00.000";
  const date = new Date(`${value}${suffix}`);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function formatPromotionDate(value: string | null): string {
  if (!value) return "без ограничения";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toLocaleDateString("ru-RU");
}

function formatPromotionCategory(categorySlug: string): string {
  return (
    PROMOTION_CATEGORY_OPTIONS.find((category) => category.value === categorySlug)?.label ??
    categorySlug
  );
}

function formatPromotionBrandScope(brand: string | null): string {
  if (!brand) return "Все бренды";
  return brand.includes(",") ? `Бренды: ${brand}` : `Бренд: ${brand}`;
}

function formatPromotionProductScope(productIds: string[]): string | null {
  if (productIds.length === 0) return null;
  return `Конкретных моделей: ${productIds.length}`;
}

function formatPromoCodeCategoryScope(categorySlug: string | null): string {
  return categorySlug ? formatPromotionCategory(categorySlug) : "Все товары";
}

function parseCatalogCitySlug(value: string): CitySlug | null {
  return value === "vvo" || value === "blg" ? value : null;
}

function getCatalogItemCategoryId(item: CatalogItem): string {
  return typeof item.categorySlug === "string" && item.categorySlug.trim().length > 0
    ? normalizeCatalogCategoryId(item.categorySlug) ?? item.categorySlug.trim().toLowerCase()
    : "other";
}

function buildPromotionBrandOptionsFromCatalog(params: {
  items: CatalogItem[];
  citySlug: CitySlug;
  categorySlug: string;
}): AdminPromotionBrandOption[] {
  const selectedCategoryId =
    normalizeCatalogCategoryId(params.categorySlug) ?? params.categorySlug.trim().toLowerCase();
  const stats = new Map<string, { label: string; count: number }>();

  for (const item of params.items) {
    if (!item.inStock) continue;

    const categoryId = getCatalogItemCategoryId(item);
    if (categoryId !== selectedCategoryId) continue;

    const manufacturerLabel = resolveCatalogManufacturerLabel({
      title: item.title,
      categoryId,
      citySlug: params.citySlug,
    });
    const manufacturerId = normalizeManufacturerId(manufacturerLabel);
    const prev = stats.get(manufacturerId);
    if (prev) {
      prev.count += 1;
    } else {
      stats.set(manufacturerId, { label: manufacturerLabel, count: 1 });
    }
  }

  return Array.from(stats.values())
    .map((value) => ({ brand: value.label, count: value.count }))
    .sort((a, b) => b.count - a.count || a.brand.localeCompare(b.brand, "ru"));
}

function buildPromotionModelOptionsFromCatalog(params: {
  items: CatalogItem[];
  citySlug: CitySlug;
  categorySlug: string;
  brands: string[];
}): AdminPromotionModelOption[] {
  if (params.brands.length === 0) return [];

  const selectedCategoryId =
    normalizeCatalogCategoryId(params.categorySlug) ?? params.categorySlug.trim().toLowerCase();
  const selectedBrandIds = new Set(params.brands.map((brand) => normalizeManufacturerId(brand)));
  const models = new Map<string, AdminPromotionModelOption>();

  for (const item of params.items) {
    if (!item.inStock) continue;

    const categoryId = getCatalogItemCategoryId(item);
    if (categoryId !== selectedCategoryId) continue;

    const manufacturerLabel = resolveCatalogManufacturerLabel({
      title: item.title,
      categoryId,
      citySlug: params.citySlug,
    });
    const manufacturerId = normalizeManufacturerId(manufacturerLabel);
    if (!selectedBrandIds.has(manufacturerId)) continue;

    models.set(item.id, {
      productId: item.id,
      title: item.title,
      brand: manufacturerLabel,
      price: item.price,
    });
  }

  return Array.from(models.values()).sort(
    (a, b) =>
      a.brand.localeCompare(b.brand, "ru") ||
      a.title.localeCompare(b.title, "ru") ||
      a.productId.localeCompare(b.productId),
  );
}

function AdminPromotionsManager() {
  const [modalOpen, setModalOpen] = useState(false);
  const [promotions, setPromotions] = useState<AdminPromotionRule[]>([]);
  const [cities, setCities] = useState<AdminCity[]>([]);
  const [brandOptions, setBrandOptions] = useState<AdminPromotionBrandOption[]>([]);
  const [promotionCatalogItems, setPromotionCatalogItems] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [brandsLoading, setBrandsLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState<AdminPromotionDraft>({
    type: PROMOTION_TYPE_BUY_2_GET_3_CHEAPEST_FREE,
    citySlug: "blg",
    categorySlug: "disposable",
    brands: [] as string[],
    modelScope: "brand",
    productIds: [],
    startsAt: "",
    endsAt: "",
  });

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const [promotionsData, citiesData] = await Promise.all([
        apiGet<AdminPromotionsResponse>("/api/admin/promotions"),
        apiGet<AdminCity[]>("/api/admin/cities"),
      ]);
      setPromotions(promotionsData.items);
      setCities(citiesData);
      setDraft((prev) => {
        if (citiesData.some((city) => city.slug === prev.citySlug)) return prev;
        return {
          ...prev,
          citySlug: citiesData[0]?.slug ?? "blg",
          brands: [],
          modelScope: "brand",
          productIds: [],
        };
      });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load promotions");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const citySlug = parseCatalogCitySlug(draft.citySlug);
    if (!modalOpen || !citySlug) {
      setBrandOptions([]);
      setPromotionCatalogItems([]);
      setBrandsLoading(false);
      return;
    }

    let cancelled = false;
    setBrandsLoading(true);
    fetchCatalog(citySlug)
      .then((data) => {
        if (cancelled) return;
        setPromotionCatalogItems(data.items);
        const items = buildPromotionBrandOptionsFromCatalog({
          items: data.items,
          citySlug,
          categorySlug: draft.categorySlug,
        });
        setBrandOptions(items);
        setDraft((prev) => {
          const availableBrands = new Set(items.map((item) => item.brand));
          const brands = prev.brands.filter((brand) => availableBrands.has(brand));
          const modelOptions = buildPromotionModelOptionsFromCatalog({
            items: data.items,
            citySlug,
            categorySlug: draft.categorySlug,
            brands,
          });
          const availableProductIds = new Set(
            modelOptions.map((model) => model.productId),
          );
          const productIds = prev.productIds.filter((productId) =>
            availableProductIds.has(productId),
          );
          const modelScope =
            brands.length > 0 && productIds.length > 0 ? prev.modelScope : "brand";

          if (
            brands.length === prev.brands.length &&
            productIds.length === prev.productIds.length &&
            modelScope === prev.modelScope
          ) {
            return prev;
          }
          return { ...prev, brands, productIds, modelScope };
        });
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setBrandOptions([]);
        setPromotionCatalogItems([]);
        setError(e instanceof Error ? e.message : "Failed to load promotion brands");
      })
      .finally(() => {
        if (!cancelled) setBrandsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [modalOpen, draft.citySlug, draft.categorySlug]);

  const latestPromotions = promotions.slice(0, 3);
  const brandTotalCount = brandOptions.reduce((sum, item) => sum + item.count, 0);
  const isPodLiquidDraft =
    draft.type === PROMOTION_TYPE_BUY_POD_GET_LIQUID_CHEAPEST_FREE;
  const canUseModelMode = !isPodLiquidDraft && draft.brands.length > 0;
  const promotionModelOptions = useMemo(() => {
    const citySlug = parseCatalogCitySlug(draft.citySlug);
    if (!citySlug || !canUseModelMode) return [];

    return buildPromotionModelOptionsFromCatalog({
      items: promotionCatalogItems,
      citySlug,
      categorySlug: draft.categorySlug,
      brands: draft.brands,
    });
  }, [
    canUseModelMode,
    draft.brands,
    draft.categorySlug,
    draft.citySlug,
    promotionCatalogItems,
  ]);
  const selectedModelCount = draft.productIds.length;

  useEffect(() => {
    const availableProductIds = new Set(
      promotionModelOptions.map((model) => model.productId),
    );

    setDraft((prev) => {
      const nextProductIds =
        canUseModelMode && prev.modelScope === "models"
          ? prev.productIds.filter((productId) => availableProductIds.has(productId))
          : [];
      const nextModelScope = canUseModelMode ? prev.modelScope : "brand";

      if (
        nextProductIds.length === prev.productIds.length &&
        nextModelScope === prev.modelScope
      ) {
        return prev;
      }

      return {
        ...prev,
        modelScope: nextModelScope,
        productIds: nextProductIds,
      };
    });
  }, [canUseModelMode, promotionModelOptions]);

  async function createPromotion(): Promise<void> {
    setSaving(true);
    setError(null);
    setNotice(null);

    try {
      if (draft.startsAt && draft.endsAt && draft.endsAt < draft.startsAt) {
        setError("Дата окончания должна быть позже даты начала.");
        return;
      }
      if (canUseModelMode && draft.modelScope === "models" && draft.productIds.length === 0) {
        setError("Выберите хотя бы одну модель для режима «Конкретные модели».");
        return;
      }

      const created = await apiPost<AdminPromotionRule>("/api/admin/promotions", {
        type: draft.type,
        citySlug: draft.citySlug,
        categorySlug: draft.categorySlug,
        brands: draft.brands,
        productIds:
          canUseModelMode && draft.modelScope === "models" ? draft.productIds : [],
        startsAt: dateInputToIso(draft.startsAt, false),
        endsAt: dateInputToIso(draft.endsAt, true),
      });

      setPromotions((prev) => [created, ...prev]);
      setNotice("Акция создана.");
      setModalOpen(false);
      setDraft({
        type: PROMOTION_TYPE_BUY_2_GET_3_CHEAPEST_FREE,
        citySlug: draft.citySlug,
        categorySlug: "disposable",
        brands: [],
        modelScope: "brand",
        productIds: [],
        startsAt: "",
        endsAt: "",
      });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to create promotion");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">Акции</div>
          <div className="mt-1 text-xs text-muted-foreground/80">
            Создание правил для автоматической скидки в корзине.
          </div>
        </div>

        <button
          type="button"
          className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary/90"
          onClick={() => setModalOpen(true)}
        >
          Создать акцию
        </button>
      </div>

      {error ? (
        <div className="mt-3 rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      {notice ? (
        <div className="mt-3 rounded-xl border border-emerald-400/35 bg-emerald-400/10 px-3 py-2 text-sm text-emerald-500">
          {notice}
        </div>
      ) : null}

      <div className="mt-3 space-y-2">
        {loading ? (
          <div className="h-16 animate-pulse rounded-2xl bg-muted/60" />
        ) : latestPromotions.length === 0 ? (
          <div className="rounded-2xl border border-border/70 bg-card/90 p-3 text-sm text-muted-foreground">
            Акций пока нет
          </div>
        ) : (
          latestPromotions.map((promotion) => (
            <div
              key={promotion.id}
              className="rounded-2xl border border-border/70 bg-card/90 p-3 text-sm"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold">
                    {promotion.cityName
                      ? `${promotion.cityName} (${promotion.citySlug?.toUpperCase() ?? ""})`
                      : "Все города"}{" "}
                    · {promotion.adminTitle} · {formatPromotionCategory(promotion.categorySlug)}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {formatPromotionBrandScope(promotion.brand)}
                    {formatPromotionProductScope(promotion.productIds) ? (
                      <> · {formatPromotionProductScope(promotion.productIds)}</>
                    ) : null}{" "}
                    ·{" "}
                    {formatPromotionDate(promotion.startsAt)} -{" "}
                    {formatPromotionDate(promotion.endsAt)}
                  </div>
                </div>
                <span
                  className={[
                    "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold",
                    promotion.isActive
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-muted/60 text-foreground/80",
                  ].join(" ")}
                >
                  {promotion.isActive ? "active" : "off"}
                </span>
              </div>
            </div>
          ))
        )}
      </div>

      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 px-4 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            className="max-h-[calc(100vh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-border/70 bg-card p-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-base font-semibold">Создать акцию</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  1+1=3 дарит самые дешёвые товары в группе.
                </div>
              </div>
              <button
                type="button"
                className="rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55"
                disabled={saving}
                onClick={() => setModalOpen(false)}
              >
                Закрыть
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <label className="grid gap-1.5 text-sm">
                <span className="text-xs font-semibold text-muted-foreground">Вид акции</span>
                <select
                  className="h-10 rounded-xl border border-border/70 bg-card/90 px-3 text-sm"
                  value={draft.type}
                  disabled={saving}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      type: e.target.value as PromotionRuleType,
                      categorySlug:
                        e.target.value === PROMOTION_TYPE_BUY_POD_GET_LIQUID_CHEAPEST_FREE
                          ? "pod"
                          : prev.categorySlug === "pod"
                            ? "disposable"
                            : prev.categorySlug,
                      brands: [],
                      modelScope: "brand",
                      productIds: [],
                    }))
                  }
                >
                  <option value={PROMOTION_TYPE_BUY_2_GET_3_CHEAPEST_FREE}>
                    1+1=3
                  </option>
                  <option value={PROMOTION_TYPE_BUY_POD_GET_LIQUID_CHEAPEST_FREE}>
                    Pod + жижа
                  </option>
                </select>
              </label>

              <label className="grid gap-1.5 text-sm">
                <span className="text-xs font-semibold text-muted-foreground">Город</span>
                <select
                  className="h-10 rounded-xl border border-border/70 bg-card/90 px-3 text-sm"
                  value={draft.citySlug}
                  disabled={saving || cities.length === 0}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      citySlug: e.target.value,
                      brands: [],
                      modelScope: "brand",
                      productIds: [],
                    }))
                  }
                >
                  {cities.map((city) => (
                    <option key={city.id} value={city.slug}>
                      {formatCityLabel(city)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="grid gap-1.5 text-sm">
                <span className="text-xs font-semibold text-muted-foreground">
                  Категория товара
                </span>
                <select
                  className="h-10 rounded-xl border border-border/70 bg-card/90 px-3 text-sm"
                  value={draft.categorySlug}
                  disabled={saving || isPodLiquidDraft}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      categorySlug: e.target.value,
                      brands: [],
                      modelScope: "brand",
                      productIds: [],
                    }))
                  }
                >
                  {PROMOTION_CATEGORY_OPTIONS.map((category) => (
                    <option key={category.value} value={category.value}>
                      {category.label}
                    </option>
                  ))}
                </select>
              </label>

              <fieldset className="grid gap-1.5 text-sm">
                <legend className="text-xs font-semibold text-muted-foreground">
                  Бренд компании
                </legend>
                <div className="max-h-44 overflow-y-auto rounded-xl border border-border/70 bg-card/90 p-2">
                  <label className="flex min-h-9 items-center gap-2 rounded-lg px-2 text-sm hover:bg-muted/45">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      checked={draft.brands.length === 0}
                      disabled={saving || brandsLoading}
                      onChange={() =>
                        setDraft((prev) => ({
                          ...prev,
                          brands: [],
                          modelScope: "brand",
                          productIds: [],
                        }))
                      }
                    />
                    <span className="min-w-0 flex-1">
                      {brandsLoading ? "Загружаем..." : "Все бренды"}
                    </span>
                    {!brandsLoading && brandTotalCount > 0 ? (
                      <span className="shrink-0 text-xs font-semibold text-muted-foreground">
                        {brandTotalCount}
                      </span>
                    ) : null}
                  </label>
                  {brandOptions.map((option) => {
                    const checked = draft.brands.includes(option.brand);
                    return (
                      <label
                        key={option.brand}
                        className="flex min-h-9 items-center gap-2 rounded-lg px-2 text-sm hover:bg-muted/45"
                      >
                        <input
                          type="checkbox"
                          className="size-4 accent-primary"
                          checked={checked}
                          disabled={saving || brandsLoading}
                          onChange={(e) =>
                            setDraft((prev) => {
                              const brands = e.target.checked
                                ? [...prev.brands, option.brand]
                                : prev.brands.filter(
                                    (selectedBrand) => selectedBrand !== option.brand,
                                  );
                              return {
                                ...prev,
                                brands,
                                modelScope: brands.length > 0 ? prev.modelScope : "brand",
                                productIds: [],
                              };
                            })
                          }
                        />
                        <span className="min-w-0 flex-1 truncate">{option.brand}</span>
                        <span className="shrink-0 text-xs font-semibold text-muted-foreground">
                          {option.count}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              {canUseModelMode ? (
                <fieldset className="grid gap-1.5 text-sm">
                  <legend className="text-xs font-semibold text-muted-foreground">
                    Охват выбранных брендов
                  </legend>
                  <div className="grid grid-cols-2 gap-1 rounded-xl border border-border/70 bg-card/90 p-1">
                    <button
                      type="button"
                      className={[
                        "min-h-9 rounded-lg px-2 text-xs font-semibold",
                        draft.modelScope === "brand"
                          ? "bg-primary text-white"
                          : "text-muted-foreground hover:bg-muted/45",
                      ].join(" ")}
                      disabled={saving}
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          modelScope: "brand",
                          productIds: [],
                        }))
                      }
                    >
                      Все модели брендов
                    </button>
                    <button
                      type="button"
                      className={[
                        "min-h-9 rounded-lg px-2 text-xs font-semibold",
                        draft.modelScope === "models"
                          ? "bg-primary text-white"
                          : "text-muted-foreground hover:bg-muted/45",
                      ].join(" ")}
                      disabled={saving || promotionModelOptions.length === 0}
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          modelScope: "models",
                        }))
                      }
                    >
                      Конкретные модели
                    </button>
                  </div>

                  {draft.modelScope === "models" ? (
                    <div className="rounded-xl border border-border/70 bg-card/90 p-2">
                      <div className="mb-2 flex items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
                        <span>
                          Выбрано {selectedModelCount} из {promotionModelOptions.length}
                        </span>
                        <button
                          type="button"
                          className="font-semibold text-primary disabled:text-muted-foreground"
                          disabled={saving || selectedModelCount === 0}
                          onClick={() =>
                            setDraft((prev) => ({ ...prev, productIds: [] }))
                          }
                        >
                          Сбросить
                        </button>
                      </div>

                      {promotionModelOptions.length === 0 ? (
                        <div className="px-2 py-3 text-xs text-muted-foreground">
                          Для выбранных брендов нет доступных карточек.
                        </div>
                      ) : (
                        <div className="max-h-52 overflow-y-auto">
                          {promotionModelOptions.map((model) => {
                            const checked = draft.productIds.includes(model.productId);
                            return (
                              <label
                                key={model.productId}
                                className="flex min-h-11 items-start gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-muted/45"
                              >
                                <input
                                  type="checkbox"
                                  className="mt-0.5 size-4 shrink-0 accent-primary"
                                  checked={checked}
                                  disabled={saving}
                                  onChange={(e) =>
                                    setDraft((prev) => ({
                                      ...prev,
                                      productIds: e.target.checked
                                        ? [...prev.productIds, model.productId]
                                        : prev.productIds.filter(
                                            (productId) => productId !== model.productId,
                                          ),
                                    }))
                                  }
                                />
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate font-semibold">
                                    {model.title}
                                  </span>
                                  <span className="block truncate text-xs text-muted-foreground">
                                    {model.brand}
                                  </span>
                                </span>
                                <span className="shrink-0 text-xs font-semibold text-muted-foreground">
                                  {formatRub(model.price)}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : null}
                </fieldset>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1.5 text-sm">
                  <span className="text-xs font-semibold text-muted-foreground">Начало</span>
                  <input
                    type="date"
                    className="h-10 rounded-xl border border-border/70 bg-card/90 px-3 text-sm"
                    value={draft.startsAt}
                    disabled={saving}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, startsAt: e.target.value }))
                    }
                  />
                </label>

                <label className="grid gap-1.5 text-sm">
                  <span className="text-xs font-semibold text-muted-foreground">
                    Окончание
                  </span>
                  <input
                    type="date"
                    className="h-10 rounded-xl border border-border/70 bg-card/90 px-3 text-sm"
                    value={draft.endsAt}
                    disabled={saving}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, endsAt: e.target.value }))
                    }
                  />
                </label>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className="rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55"
                disabled={saving}
                onClick={() => setModalOpen(false)}
              >
                Отмена
              </button>
              <button
                type="button"
                className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-slate-600"
                disabled={saving || cities.length === 0}
                onClick={() => void createPromotion()}
              >
                {saving ? "Создаём..." : "Создать"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function AdminBusinessReportsManager() {
  const [password, setPassword] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [downloadName, setDownloadName] = useState("business-report-done-orders.xlsx");

  function openReports(): void {
    setError(null);
    setNotice(null);
    setDownloadUrl(null);

    if (password !== ADMIN_REPORT_PASSWORD) {
      setError("Неверный пароль.");
      return;
    }

    setModalOpen(true);
  }

  async function downloadReport(): Promise<void> {
    setDownloading(true);
    setError(null);
    setNotice(null);
    setDownloadUrl(null);

    try {
      const ticket = await apiPost<AdminDownloadTicket>("/api/admin/download-tickets", {
        kind: "business",
        password,
      });
      setDownloadName(ticket.filename);
      setDownloadUrl(getDownloadTicketUrl(ticket.path));
      setNotice("Отчёт подготовлен. Нажмите «Скачать файл».");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Не удалось скачать отчёт");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">Отчётность</div>
          <div className="mt-1 text-xs text-muted-foreground/80">
            Выполненные заказы, товары, клиенты, адреса, рефералка и промокоды.
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <input
          type="password"
          className="h-10 min-w-0 flex-1 rounded-xl border border-border/70 bg-card/90 px-3 text-sm"
          value={password}
          placeholder="Пароль"
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") openReports();
          }}
        />
        <button
          type="button"
          className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary/90"
          onClick={openReports}
        >
          Открыть
        </button>
      </div>

      {error ? (
        <div className="mt-3 rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      {notice ? (
        <div className="mt-3 rounded-xl border border-emerald-400/35 bg-emerald-400/10 px-3 py-2 text-sm text-emerald-500">
          {notice}
        </div>
      ) : null}

      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 px-4 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md rounded-2xl border border-border/70 bg-card p-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-base font-semibold">Бизнес-отчёт</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  XLSX по двум городам только по выполненным заказам.
                </div>
              </div>
              <button
                type="button"
                className="rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55"
                disabled={downloading}
                onClick={() => setModalOpen(false)}
              >
                Закрыть
              </button>
            </div>

            <div className="mt-4 rounded-xl border border-border/70 bg-muted/25 p-3 text-xs text-muted-foreground">
              Листы: заказы, позиции, города, товары, клиенты, адреса, рефералка, промокоды.
            </div>

            {error ? (
              <div role="alert" className="mt-3 rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {error}
              </div>
            ) : null}

            {notice ? (
              <div aria-live="polite" className="mt-3 rounded-xl border border-emerald-400/35 bg-emerald-400/10 px-3 py-2 text-sm text-emerald-500">
                {notice}
              </div>
            ) : null}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className="rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55"
                disabled={downloading}
                onClick={() => setModalOpen(false)}
              >
                Отмена
              </button>
              {downloadUrl ? (
                <a
                  href={downloadUrl}
                  download={downloadName}
                  onClick={(event) => {
                    if (startTelegramDownload(downloadUrl, downloadName)) event.preventDefault();
                  }}
                  className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary/90"
                >
                  Скачать файл
                </a>
              ) : (
                <button
                  type="button"
                  className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-slate-600"
                  disabled={downloading}
                  onClick={() => void downloadReport()}
                >
                  {downloading ? "Готовим..." : "Подготовить отчёт"}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function createDefaultPromoCodeDraft(): AdminPromoCodeDraft {
  return {
    code: "",
    discountAmount: "",
    hasMinOrderSum: false,
    minOrderSum: "",
    startsAt: getDateInputValue(),
    endsAt: getDateInputValue(7),
    maxUses: "1",
    requiresPreviousOrder: false,
    categorySlug: "",
  };
}

function AdminPromoCodesManager() {
  const [items, setItems] = useState<AdminPromoCode[]>([]);
  const [draft, setDraft] = useState<AdminPromoCodeDraft>(() =>
    createDefaultPromoCodeDraft(),
  );
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const intervalId = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(intervalId);
  }, []);

  const visibleItems = items.filter((item) => {
    const endsAtMs = new Date(item.endsAt).getTime();
    return !Number.isFinite(endsAtMs) || endsAtMs >= nowMs;
  });

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiGet<AdminPromoCodesResponse>("/api/admin/promo-codes");
      setItems(data.items);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить промокоды");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function updateDraft(patch: Partial<AdminPromoCodeDraft>): void {
    setDraft((prev) => ({ ...prev, ...patch }));
  }

  async function createPromoCode(): Promise<void> {
    const code = draft.code.trim();
    const discountAmount = Number(draft.discountAmount);
    const maxUses = Number(draft.maxUses);
    const minOrderSum = draft.hasMinOrderSum ? Number(draft.minOrderSum) : 0;
    if (
      !code ||
      !Number.isFinite(discountAmount) ||
      !Number.isFinite(maxUses) ||
      !Number.isFinite(minOrderSum) ||
      minOrderSum < 0 ||
      (draft.hasMinOrderSum && minOrderSum < 1)
    ) {
      setError("Заполните код, скидку и лимит. При включённом пороге укажите сумму от 1 ₽.");
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const created = await apiPost<AdminPromoCode>("/api/admin/promo-codes", {
        code,
        discountAmount,
        minOrderSum,
        startsAt: draft.startsAt,
        endsAt: draft.endsAt,
        maxUses,
        requiresPreviousOrder: draft.requiresPreviousOrder,
        categorySlug: draft.categorySlug || null,
      });
      setItems((prev) => [created, ...prev.filter((item) => item.code !== created.code)]);
      setDraft((prev) => ({ ...createDefaultPromoCodeDraft(), startsAt: prev.startsAt }));
      setModalOpen(false);
      setNotice(`Промокод ${created.code} создан.`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Не удалось создать промокод");
    } finally {
      setSaving(false);
    }
  }

  const canCreate =
    draft.code.trim().length > 0 &&
    draft.discountAmount.trim().length > 0 &&
    draft.startsAt.trim().length > 0 &&
    draft.endsAt.trim().length > 0 &&
    draft.maxUses.trim().length > 0 &&
    !saving;

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">Промокоды</div>
          <div className="mt-1 text-xs text-muted-foreground/80">
            Скидки по коду, условия применения и лимиты.
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            className="rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55 disabled:cursor-not-allowed disabled:opacity-60"
            disabled={loading || saving}
            onClick={() => void load()}
          >
            Обновить
          </button>
          <button
            type="button"
            className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-slate-600"
            disabled={saving}
            onClick={() => setModalOpen(true)}
          >
            Создать
          </button>
        </div>
      </div>

      {error ? (
        <div className="mt-3 rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      {notice ? (
        <div className="mt-3 rounded-xl border border-emerald-400/35 bg-emerald-400/10 px-3 py-2 text-sm text-emerald-500">
          {notice}
        </div>
      ) : null}

      <div className="mt-4 grid gap-2">
        {loading ? (
          <div className="h-16 animate-pulse rounded-2xl bg-muted/60" />
        ) : visibleItems.length === 0 ? (
          <div className="rounded-2xl border border-border/70 bg-card/90 p-3 text-sm text-muted-foreground">
            Промокодов пока нет.
          </div>
        ) : (
          visibleItems.slice(0, 8).map((item) => (
            <div
              key={item.code}
              className="rounded-xl border border-border/70 bg-card/90 px-3 py-2.5"
            >
              <div className="flex min-w-0 items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold">
                    {item.code}
                    {!item.isActive ? (
                      <span className="ml-2 text-xs text-muted-foreground">off</span>
                    ) : null}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                    <span>
                      {formatDateTime(item.startsAt)} - {formatDateTime(item.endsAt)}
                    </span>
                    <span>{item.usedCount}/{item.maxUses}</span>
                    <span>{formatPromoCodeCategoryScope(item.categorySlug)}</span>
                    {item.minOrderSum > 0 ? <span>от {formatRub(item.minOrderSum)}</span> : null}
                    {item.requiresPreviousOrder ? <span>после 1-й покупки</span> : null}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-sm font-semibold">
                    -{formatRub(item.discountAmount)}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {item.usedCount}/{item.maxUses}
                  </div>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 px-4 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            className="max-h-[calc(100vh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-border/70 bg-card p-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-base font-semibold">Создать промокод</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  Скидка, период, лимит и условия применения.
                </div>
              </div>
              <button
                type="button"
                className="rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55"
                disabled={saving}
                onClick={() => setModalOpen(false)}
              >
                Закрыть
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <label className="grid gap-1.5 text-sm">
                <span className="text-xs font-semibold text-muted-foreground">Название / код</span>
                <input
                  className="h-10 rounded-xl border border-border/70 bg-card/90 px-3 text-sm uppercase"
                  value={draft.code}
                  disabled={saving}
                  placeholder="SALE500"
                  onChange={(e) => updateDraft({ code: e.target.value })}
                />
              </label>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1.5 text-sm">
                  <span className="text-xs font-semibold text-muted-foreground">Скидка, ₽</span>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    className="h-10 rounded-xl border border-border/70 bg-card/90 px-3 text-sm"
                    value={draft.discountAmount}
                    disabled={saving}
                    placeholder="500"
                    onChange={(e) => updateDraft({ discountAmount: e.target.value })}
                  />
                </label>

                <label className="grid gap-1.5 text-sm">
                  <span className="text-xs font-semibold text-muted-foreground">Использований</span>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    className="h-10 rounded-xl border border-border/70 bg-card/90 px-3 text-sm"
                    value={draft.maxUses}
                    disabled={saving}
                    onChange={(e) => updateDraft({ maxUses: e.target.value })}
                  />
                </label>
              </div>

              <div className="rounded-xl border border-border/70 bg-card/90 p-3">
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0 accent-primary"
                    checked={draft.hasMinOrderSum}
                    disabled={saving}
                    onChange={(e) => updateDraft({ hasMinOrderSum: e.target.checked })}
                  />
                  <span>
                    Применять от суммы корзины
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      Промокод сработает, только когда сумма товаров достигнет указанного порога.
                    </span>
                  </span>
                </label>

                {draft.hasMinOrderSum ? (
                  <label className="mt-3 grid gap-1.5 text-sm">
                    <span className="text-xs font-semibold text-muted-foreground">
                      Минимальная сумма корзины, ₽
                    </span>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      className="h-10 rounded-xl border border-border/70 bg-background/60 px-3 text-sm"
                      value={draft.minOrderSum}
                      disabled={saving}
                      placeholder="Например, 1600"
                      onChange={(e) => updateDraft({ minOrderSum: e.target.value })}
                    />
                    <span className="text-xs text-muted-foreground">
                      Считается по товарам после автоскидок, без доставки.
                    </span>
                  </label>
                ) : null}
              </div>

              <label className="grid gap-1.5 text-sm">
                <span className="text-xs font-semibold text-muted-foreground">Группа товаров</span>
                <select
                  className="h-10 rounded-xl border border-border/70 bg-card/90 px-3 text-sm"
                  value={draft.categorySlug}
                  disabled={saving}
                  onChange={(e) => updateDraft({ categorySlug: e.target.value })}
                >
                  <option value="">Все товары</option>
                  {PROMOTION_CATEGORY_OPTIONS.map((category) => (
                    <option key={category.value} value={category.value}>
                      {category.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex min-h-10 items-start gap-2 rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0 accent-primary"
                  checked={draft.requiresPreviousOrder}
                  disabled={saving}
                  onChange={(e) => updateDraft({ requiresPreviousOrder: e.target.checked })}
                />
                <span>
                  Только после первой покупки
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    Клиент должен иметь хотя бы один завершённый заказ.
                  </span>
                </span>
              </label>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1.5 text-sm">
                  <span className="text-xs font-semibold text-muted-foreground">Начало</span>
                  <input
                    type="date"
                    className="h-10 rounded-xl border border-border/70 bg-card/90 px-3 text-sm"
                    value={draft.startsAt}
                    disabled={saving}
                    onChange={(e) => updateDraft({ startsAt: e.target.value })}
                  />
                </label>

                <label className="grid gap-1.5 text-sm">
                  <span className="text-xs font-semibold text-muted-foreground">Окончание</span>
                  <input
                    type="date"
                    className="h-10 rounded-xl border border-border/70 bg-card/90 px-3 text-sm"
                    value={draft.endsAt}
                    disabled={saving}
                    onChange={(e) => updateDraft({ endsAt: e.target.value })}
                  />
                </label>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className="rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55"
                disabled={saving}
                onClick={() => setModalOpen(false)}
              >
                Отмена
              </button>
              <button
                type="button"
                className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-slate-600"
                disabled={!canCreate}
                onClick={() => void createPromoCode()}
              >
                {saving ? "Создаём..." : "Создать"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function AdminProductsManager() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<AdminProductsTab>("active");
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [activeCount, setActiveCount] = useState<number | null>(null);
  const [archiveCount, setArchiveCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiGet<AdminProductsResponse>(
        `/api/admin/products?tab=${tab}&limit=${PRODUCTS_PAGE_SIZE}`,
      );
      setProducts(data.items);
      setActiveCount(data.activeCount);
      setArchiveCount(data.archiveCount);
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Ошибка загрузки";
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    void load();
  }, [tab, load]);

  const activeCountLabel =
    activeCount === null ? (loading ? "..." : "—") : String(activeCount);
  const archiveCountLabel =
    archiveCount === null ? (loading ? "..." : "—") : String(archiveCount);

  async function setProductActive(product: AdminProduct, isActive: boolean): Promise<void> {
    setSavingId(product.id);
    setError(null);
    try {
      await apiPut(`/api/admin/products/${product.id}`, {
        title: product.title,
        description: product.description,
        basePrice: product.base_price,
        isActive,
      });

      setProducts((prev) => prev.filter((p) => p.id !== product.id));
      setActiveCount((prev) => {
        if (prev === null) return prev;
        return isActive ? prev + 1 : Math.max(0, prev - 1);
      });
      setArchiveCount((prev) => {
        if (prev === null) return prev;
        return isActive ? Math.max(0, prev - 1) : prev + 1;
      });
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Ошибка сохранения";
      setError(message);
    } finally {
      setSavingId(null);
    }
  }

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">Manage products</div>
          <div className="mt-1 text-xs text-muted-foreground/80">
            Активные: {activeCountLabel} • Архив: {archiveCountLabel}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary/90"
            onClick={() => setOpen((v) => !v)}
          >
            {open ? "Закрыть" : "Редактировать"}
          </button>

          <button
            type="button"
            className="rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55 disabled:cursor-not-allowed disabled:opacity-60"
            disabled={!open || loading || savingId !== null}
            onClick={() => void load()}
          >
            Обновить
          </button>
        </div>
      </div>

      {open ? (
        <>
          {error ? (
            <div className="mt-3 rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </div>
          ) : null}

          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              className={[
                "rounded-xl px-3 py-2 text-xs font-semibold border",
                tab === "active"
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-border/70 bg-card/90 text-foreground hover:bg-muted/55",
              ].join(" ")}
              disabled={loading}
              onClick={() => setTab("active")}
            >
              Активные
            </button>
            <button
              type="button"
              className={[
                "rounded-xl px-3 py-2 text-xs font-semibold border",
                tab === "archive"
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-border/70 bg-card/90 text-foreground hover:bg-muted/55",
              ].join(" ")}
              disabled={loading}
              onClick={() => setTab("archive")}
            >
              Архив
            </button>
          </div>

          {loading ? (
            <div className="mt-3 grid gap-3">
              <div className="h-20 animate-pulse rounded-2xl bg-muted/60" />
              <div className="h-20 animate-pulse rounded-2xl bg-muted/60" />
            </div>
          ) : products.length === 0 ? (
            <div className="mt-3 rounded-2xl border border-border/70 bg-card/90 p-4 text-sm text-muted-foreground">
              Пусто
            </div>
          ) : (
            <div className="mt-3 grid gap-3">
              {products.map((p) => {
                const isSaving = savingId === p.id;
                const nextActive = tab === "archive";

                return (
                  <div
                    key={p.id}
                    className="rounded-2xl border border-border/70 bg-card/90 p-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold">{p.title}</div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          {formatRub(p.base_price)}
                        </div>
                      </div>

                      <button
                        type="button"
                        className={[
                          "shrink-0 rounded-xl px-3 py-2 text-xs font-semibold",
                          tab === "active"
                            ? "bg-rose-600 text-white hover:bg-rose-700"
                            : "bg-emerald-600 text-white hover:bg-emerald-700",
                          "disabled:cursor-not-allowed disabled:bg-slate-600",
                        ].join(" ")}
                        disabled={loading || isSaving}
                        onClick={() => void setProductActive(p, nextActive)}
                      >
                        {isSaving ? "..." : tab === "active" ? "В архив" : "В активные"}
                      </button>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-1">
                      {p.inventory.map((inv) => (
                        <span
                          key={`${p.id}:${inv.city_slug}`}
                          className={[
                            "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                            inv.in_stock
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-muted/60 text-foreground/80",
                          ].join(" ")}
                        >
                          {inv.city_slug.toUpperCase()}: {inv.in_stock ? "в наличии" : "нет"}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : null}
    </Card>
  );
}

function AdminOrdersView() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const focusedOrderId = searchParams.get("orderId");
  const { state, dispatch } = useAppState();
  const focusedOrderRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<OrderStatus>("new");
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(false);
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [actionOrderId, setActionOrderId] = useState<string | null>(null);
  const [workflow, setWorkflow] = useState<
    | { type: "complete"; orderId: string; paymentMethod: "cash" | "card" | null; staff: EligibleOrderStaff[] }
    | { type: "cancel"; orderId: string }
    | null
  >(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (
    nextStatus: OrderStatus,
    orderId: string | null = null,
  ): Promise<void> => {
    setLoading(true);
    setError(null);
    if (orderId) setOrders([]);
    try {
      const query = orderId
        ? `orderId=${encodeURIComponent(orderId)}`
        : `status=${nextStatus}&limit=${ORDERS_PAGE_SIZE}`;
      const data = await apiGet<Order[]>(`/api/admin/orders?${query}`);
      setOrders(data);
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Ошибка загрузки";
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(status, focusedOrderId);
  }, [status, focusedOrderId, load]);

  useEffect(() => {
    if (!loading && focusedOrderId && orders.some((order) => order.id === focusedOrderId)) {
      focusedOrderRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [focusedOrderId, loading, orders]);

  function beginCompletion(order: Order): void {
    setError(null);
    setNotice(null);
    setWorkflow({ type: "complete", orderId: order.id, paymentMethod: null, staff: [] });
  }

  async function choosePaymentMethod(order: Order, paymentMethod: "cash" | "card"): Promise<void> {
    setActionOrderId(order.id);
    setError(null);
    setNotice(null);
    try {
      const staff = await apiGet<EligibleOrderStaff[]>(`/api/admin/orders/${order.id}/eligible-staff`);
      setWorkflow({ type: "complete", orderId: order.id, paymentMethod, staff });
      if (staff.length === 0) setNotice("Нет сотрудников с полным комплектом товаров для этого заказа.");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить сотрудников");
    } finally {
      setActionOrderId(null);
    }
  }

  async function updateOrderStatus(
    orderId: string,
    nextStatus: OrderStatus,
    completion?: { paymentMethod: "cash" | "card"; staffId: number },
  ): Promise<void> {
    setActionOrderId(orderId);
    setError(null);
    setNotice(null);
    try {
      await apiPut(`/api/admin/orders/${orderId}/status`, {
        status: nextStatus,
        ...(completion ?? {}),
      });
      setWorkflow(null);
      setNotice(
        nextStatus === "done"
          ? "Заказ завершён."
          : nextStatus === "cancelled"
            ? "Заказ отменён."
            : nextStatus === "new"
              ? "Заказ возвращён в новые."
              : "Статус заказа обновлён.",
      );
      if (nextStatus === "new" && status !== "new") {
        setStatus("new");
      } else {
        await load(status, focusedOrderId);
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Не удалось обновить заказ");
    } finally {
      setActionOrderId(null);
    }
  }

  async function refreshOrderTelegramNotification(order: Order): Promise<void> {
    setActionOrderId(order.id);
    setError(null);
    setNotice(null);
    try {
      await apiPut(`/api/admin/orders/${order.id}/status`, { status: order.status });
      setNotice("Сообщение в Telegram обновлено.");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Не удалось обновить сообщение в Telegram");
    } finally {
      setActionOrderId(null);
    }
  }

  async function handleStartEdit(order: Order): Promise<void> {
    if (state.orderEditSession?.source === "admin" && state.orderEditSession.orderId === order.id) {
      navigate("/cart", { replace: false });
      return;
    }

    const hasDraftToReplace =
      state.cart.length > 0 ||
      state.checkoutDraft.phone.trim().length > 0 ||
      state.checkoutDraft.address.trim().length > 0 ||
      state.checkoutDraft.comment.trim().length > 0 ||
      state.checkoutDraft.deliveryDate.trim().length > 0 ||
      state.checkoutDraft.deliveryTimeSlot.trim().length > 0 ||
      state.orderEditSession !== null;

    if (hasDraftToReplace) {
      const confirmed = window.confirm(
        "Запустить редактирование этого заказа? Текущая корзина и черновик оформления будут заменены.",
      );
      if (!confirmed) return;
    }

    setError(null);
    setEditingOrderId(order.id);
    try {
      const result = await apiPut<StartAdminOrderEditResponse>(
        `/api/admin/orders/${order.id}/edit-session`,
        {},
      );

      dispatch({
        type: "order-edit/start",
        session: {
          orderId: result.orderId,
          city: result.city,
          expiresAt: result.expiresAt,
          discountAmount: result.discountAmount,
          source: "admin",
        },
        cart: result.cart,
        checkoutDraft: result.checkoutDraft,
      });
      navigate("/cart", { replace: false });
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Ошибка запуска редактирования";
      setError(message);
    } finally {
      setEditingOrderId(null);
    }
  }

  return (
    <Card>
      <div className="-mx-1 overflow-x-auto px-1 pb-1">
        <div className="flex min-w-max items-center justify-between gap-4">
          <div className="text-lg font-semibold">Заказы</div>
          <div className="flex items-center gap-2">
            {focusedOrderId ? (
              <button
                type="button"
                className="rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55"
                onClick={() => {
                  const nextParams = new URLSearchParams(searchParams);
                  nextParams.delete("orderId");
                  setSearchParams(nextParams, { replace: true });
                }}
              >
                Все заказы
              </button>
            ) : null}
            <select
              className="h-10 rounded-xl border border-border/70 bg-card/90 px-3 text-sm font-semibold"
              value={status}
              disabled={loading || Boolean(focusedOrderId)}
              onChange={(e) => {
                const v = e.target.value;
                setStatus(v === "done" ? "done" : v === "cancelled" ? "cancelled" : v === "processing" ? "processing" : "new");
              }}
            >
              <option value="new">Новые</option>
              <option value="processing">В работе</option>
              <option value="done">Готово</option>
              <option value="cancelled">Отменены</option>
            </select>
            {notice ? (
              <span className="text-xs text-emerald-300">{notice}</span>
            ) : null}
            <button
              type="button"
              className="rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55"
              onClick={() => void load(status, focusedOrderId)}
              disabled={loading}
            >
              Обновить
            </button>
          </div>
        </div>
      </div>
      {error ? (
        <div className="mt-3 rounded-2xl border border-destructive/35 bg-destructive/10 p-4 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="mt-3 grid gap-3">
          <div className="h-24 animate-pulse rounded-2xl bg-muted/60" />
          <div className="h-24 animate-pulse rounded-2xl bg-muted/60" />
        </div>
      ) : focusedOrderId && orders.length === 0 ? (
        <div className="mt-3 text-sm text-muted-foreground">
          Заказ не найден или у вас нет доступа к нему.
        </div>
      ) : orders.length === 0 ? (
        <div className="mt-3 text-sm text-muted-foreground">Пусто</div>
      ) : (
        <div className="mt-3 grid min-w-0 gap-3">
          {orders.map((o) => (
            <div key={o.id} ref={o.id === focusedOrderId ? focusedOrderRef : undefined}>
              <Card>
              <div className="mb-3 rounded-xl border border-primary/20 bg-primary/[0.04] px-3 py-2 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">#{o.id.slice(-6).toUpperCase()}</span>
                {" · "}{o.city_name ?? o.city_slug?.toUpperCase() ?? "Город не указан"}
                {" · "}{o.tg_username ? `@${o.tg_username}` : o.tg_user_id > 0 ? o.tg_user_id : "Аккаунт сайта"}
                {" · "}{formatDateTime(o.created_at)}
              </div>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold">
                    {formatDateTime(o.created_at)} •{" "}
                    {o.city_slug ? o.city_slug.toUpperCase() : "—"} •{" "}
                    <span className="text-muted-foreground">
                      {o.status === "new" ? "Новый заказ" : o.status === "processing" ? "В работе" : o.status === "done" ? "Готово" : "Отменён"}
                      {o.edited_at ? " · Изменено" : ""}
                    </span>
                  </div>
                  <div className="mt-1 break-words text-xs text-muted-foreground">
                    Юзер:{" "}
                    {o.tg_username ? `@${o.tg_username} (${o.tg_user_id})` : o.tg_user_id}
                    {" • "}
                    {formatRub(o.total_price)}
                    {" • "}
                    {formatDeliveryMethodLabel(o.delivery_method)}
                  </div>
                  {o.status === "done" ? (
                    <div className="mt-1 text-xs text-muted-foreground">
                      Закрыл заказ:{" "}
                      {o.seller_name ??
                        (o.seller_id !== null ? `сотрудник #${o.seller_id}` : "не указан")}
                    </div>
                  ) : null}
                </div>

                <div className="flex items-center gap-2">
                  {o.status !== "done" && o.status !== "cancelled" ? (
                    <>
                    <button
                      type="button"
                      className="rounded-xl border border-border/70 bg-card/90 px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted/55 disabled:opacity-60"
                      disabled={loading || actionOrderId !== null}
                      onClick={() => void refreshOrderTelegramNotification(o)}
                    >
                      {actionOrderId === o.id ? "..." : "Обновить уведомление"}
                    </button>
                    <button
                      type="button"
                      className="rounded-xl border border-primary/45 bg-primary/15 px-3 py-2 text-xs font-semibold text-primary hover:bg-primary/25 disabled:cursor-not-allowed disabled:border-slate-600 disabled:bg-slate-700/40 disabled:text-slate-400"
                      disabled={loading || editingOrderId !== null}
                      onClick={() => void handleStartEdit(o)}
                    >
                      {editingOrderId === o.id ? "..." : "Редактировать"}
                    </button>
                    </>
                  ) : null}
                </div>
              </div>

              <div className="mt-3 border-t border-border/70 pt-3">
                {o.status !== "done" && o.status !== "cancelled" ? (
                  <div className="mb-3 flex flex-wrap gap-2">
                    {o.status === "processing" ? (
                      <button
                        type="button"
                        className="rounded-xl border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-400/20 disabled:opacity-60"
                        disabled={actionOrderId !== null || loading}
                        onClick={() => void updateOrderStatus(o.id, "new")}
                      >
                        Вернуть в новые
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-400/20 disabled:opacity-60"
                      disabled={actionOrderId !== null || loading}
                      onClick={() => beginCompletion(o)}
                    >
                      Готово
                    </button>
                    <button
                      type="button"
                      className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/20 disabled:opacity-60"
                      disabled={actionOrderId !== null || loading}
                      onClick={() => setWorkflow({ type: "cancel", orderId: o.id })}
                    >
                      Отменить
                    </button>
                  </div>
                ) : null}

                {workflow?.orderId === o.id && workflow.type === "complete" ? (
                  <div className="mb-3 rounded-xl border border-emerald-400/25 bg-emerald-400/5 p-3">
                    {!workflow.paymentMethod ? (
                      <>
                        <div className="text-xs font-semibold text-foreground">Выберите способ оплаты</div>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button
                            type="button"
                            className="rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60"
                            disabled={actionOrderId === o.id}
                            onClick={() => void choosePaymentMethod(o, "cash")}
                          >
                            Наличные
                          </button>
                          <button
                            type="button"
                            className="rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60"
                            disabled={actionOrderId === o.id}
                            onClick={() => void choosePaymentMethod(o, "card")}
                          >
                            Карта
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="text-xs font-semibold text-foreground">
                          Кто совершил продажу · {workflow.paymentMethod === "cash" ? "наличные" : "карта"}
                        </div>
                        {workflow.staff.length === 0 ? (
                          <div className="mt-2 text-xs text-muted-foreground">Подходящие сотрудники не найдены.</div>
                        ) : (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {workflow.staff.map((member) => (
                              <button
                                key={member.id}
                                type="button"
                                className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
                                disabled={actionOrderId !== null}
                                onClick={() =>
                                  void updateOrderStatus(o.id, "done", {
                                    paymentMethod: workflow.paymentMethod!,
                                    staffId: member.id,
                                  })
                                }
                              >
                                {member.name}
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      className="mt-2 rounded-lg px-2 py-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
                      onClick={() => setWorkflow(null)}
                    >
                      Назад
                    </button>
                  </div>
                ) : null}

                {workflow?.orderId === o.id && workflow.type === "cancel" ? (
                  <div className="mb-3 rounded-xl border border-destructive/30 bg-destructive/5 p-3">
                    <div className="text-sm font-semibold">Подтвердить отмену заказа?</div>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        className="rounded-lg bg-destructive px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
                        disabled={actionOrderId !== null}
                        onClick={() => void updateOrderStatus(o.id, "cancelled")}
                      >
                        Подтвердить отмену
                      </button>
                      <button
                        type="button"
                        className="rounded-lg border border-border/70 px-3 py-2 text-xs font-semibold"
                        onClick={() => setWorkflow(null)}
                      >
                        Назад
                      </button>
                    </div>
                  </div>
                ) : null}

                <div className="text-xs font-semibold text-muted-foreground/80">Позиции</div>
                <div className="mt-2 space-y-1 text-sm">
                  {o.items.map((it, idx) => (
                    <div key={`${o.id}:${idx}`} className="flex min-w-0 justify-between gap-3">
                      <div className="min-w-0 truncate">
                        {it.title ?? it.product_id ?? "unknown"} ×{it.qty}
                      </div>
                      <div className="shrink-0 font-semibold text-foreground/80">
                        {formatRub(it.unit_price)}
                      </div>
                    </div>
                  ))}
                </div>

                {o.promotion_discount_amount > 0 ? (
                  <div className="mt-2 text-xs text-emerald-300">Акция: −{formatRub(o.promotion_discount_amount)}</div>
                ) : null}
                {o.coupon_discount_amount > 0 ? (
                  <div className="mt-1 text-xs text-emerald-300">
                    Промокод{o.coupon_id ? ` ${o.coupon_id}` : ""}: −{formatRub(o.coupon_discount_amount)}
                  </div>
                ) : null}
                {o.discount_amount > 0 ? (
                  <div className="mt-1 text-xs text-emerald-300">Баллы: −{formatRub(o.discount_amount)}</div>
                ) : null}
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/50 pt-3 text-sm">
                  <div><span className="font-semibold">Итого:</span> {formatRub(o.total_price)}</div>
                  <div><span className="font-semibold">Получение:</span> {formatDeliveryMethodLabel(o.delivery_method)}</div>
                  {o.payment_method ? (
                    <div><span className="font-semibold">Оплата:</span> {o.payment_method === "cash" ? "Наличные" : "Карта"}</div>
                  ) : null}
                </div>

                {o.comment ? (
                  <div className="mt-3 whitespace-pre-line rounded-xl bg-muted/55 px-3 py-2 text-sm text-foreground/80">
                    <span className="text-xs font-semibold text-muted-foreground/80">
                      Комментарий:
                    </span>{" "}
                    {o.comment}
                  </div>
                ) : null}
              </div>
              </Card>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export function AdminPage() {
  const [me, setMe] = useState<AdminMe | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [adminTab, setAdminTab] = useState<"orders" | "manage">("orders");

  const isTelegram = Boolean(window.Telegram?.WebApp?.initData);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    apiGet<AdminMe>("/api/admin/me")
      .then((data) => {
        if (cancelled) return;
        setMe(data);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setMe(null);
        setError(
          e instanceof ApiError
            ? e
            : new ApiError({ code: "UNKNOWN", message: "Error", status: 0 }),
        );
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const accessState = useMemo(() => {
    if (loading) return "loading";
    if (me) return "ok";
    if (!error) return "unknown";
    if (error.status === 403) return "forbidden";
    if (error.status === 401) return "unauthorized";
    return "error";
  }, [loading, me, error]);

  return (
    <div className="space-y-4">
      <div>
        <div className="text-lg font-semibold">Admin</div>
        <div className="mt-1 text-sm text-muted-foreground">
          {accessState === "ok"
            ? `Logged in as ${me?.username ? `@${me.username}` : me?.displayName ?? me?.tgUserId} (role: ${me?.role})`
            : "Admin access is restricted to allowlisted Telegram and website accounts."}
        </div>
      </div>

      {accessState === "loading" ? (
        <div className="h-24 animate-pulse rounded-2xl bg-muted/60" />
      ) : null}

      {accessState !== "ok" && accessState !== "loading" ? (
        <Card>
          <div className="text-sm font-semibold">No access</div>
          <div className="mt-2 text-sm text-muted-foreground">
            {accessState === "forbidden"
              ? "This account is not in the admin allowlist."
              : accessState === "unauthorized"
                ? "Sign in to your website account or open the mini app inside Telegram."
                : "Failed to check access."}
          </div>

          {!isTelegram && import.meta.env.DEV ? (
            <div className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
              DEV: enable bypass (server): `DEV_ADMIN_TG_USER_ID` + header `x-dev-admin=1` (frontend sends automatically
              in dev).
            </div>
          ) : null}
        </Card>
      ) : null}

      {accessState === "ok" ? (
        <>
          <div className="grid grid-cols-2 gap-2 rounded-2xl border border-border/70 bg-card/70 p-1.5">
            <button
              type="button"
              className={`rounded-xl px-3 py-3 text-sm font-bold transition-colors ${adminTab === "orders" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"}`}
              onClick={() => setAdminTab("orders")}
            >
              Заказы
            </button>
            <button
              type="button"
              className={`rounded-xl px-3 py-3 text-sm font-bold transition-colors ${adminTab === "manage" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"}`}
              onClick={() => setAdminTab("manage")}
            >
              Управление
            </button>
          </div>
          {adminTab === "orders" ? (
            <AdminOrdersView />
          ) : (
            <div className="space-y-4">
              <AdminImportProductsCsv />
              <AdminStaffInventoryManager />
              <AdminUploadImages />
              <AdminPromotionsManager />
              <AdminBusinessReportsManager />
              <AdminPromoCodesManager />
              <AdminProductsManager />
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

