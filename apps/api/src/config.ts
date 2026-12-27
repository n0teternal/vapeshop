import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";

export type NodeEnv = "development" | "production" | "test";

export type AppConfig = {
  nodeEnv: NodeEnv;
  isDev: boolean;
  host: string;
  port: number;
  webappUrl: string | null;
  corsOrigins: string[] | null; // null => allow all (dev)
  supabase: {
    url: string;
    serviceRoleKey: string;
  };
  telegram: {
    botToken: string;
    botUsername: string | null;
    miniAppShortName: string | null;
    webhookSecret: string;
    publicWebhookUrl: string | null;
    chatIdsOwner: string[];
    chatIdsVvo: string[] | null;
    chatIdsBlg: string[] | null;
    chatIdsOrderStatus: string[] | null;
    orderContactUsernameVvo: string;
    orderContactUsernameBlg: string;
  };
  referrals: {
    pointsInviter: number;
    pointsMaxSpendPercent: number;
  };
  loyalty: {
    expirationDays: number;
    timezone: string;
    cronSecret: string | null;
  };
  yandex: {
    geocoderApiKey: string | null;
    geosuggestApiKey: string | null;
  };
  moysklad: {
    token: string | null;
    organizationId: string | null;
  };
  features: {
    deliveryUpgradesEnabled: boolean;
    vvoEnabled: boolean;
  };
  security: {
    trustProxy: boolean;
  };
  productImagesBaseUrl: string | null;
  adminHistory: {
    ownerTgUserId: number;
  };
  dev: {
    adminTgUserId: number | null;
  };
};

function loadEnvFromRepoRoot(): void {
  // When started via `pnpm -C apps/api dev`, cwd is `apps/api`.
  const repoRoot = path.resolve(process.cwd(), "../..");
  const envLocal = path.join(repoRoot, ".env.local");
  const envDefault = path.join(repoRoot, ".env");

  if (fs.existsSync(envLocal)) {
    dotenv.config({ path: envLocal });
    return;
  }
  if (fs.existsSync(envDefault)) {
    dotenv.config({ path: envDefault });
  }
}

loadEnvFromRepoRoot();

function readEnv(key: string): string | null {
  const v = process.env[key];
  if (!v) return null;
  const s = v.trim();
  return s.length > 0 ? s : null;
}

function requireEnv(key: string): string {
  const v = readEnv(key);
  if (!v) {
    throw new Error(`Missing required env: ${key}`);
  }
  return v;
}

function parsePort(): number {
  const raw = readEnv("PORT");
  if (!raw) return 8787;
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) {
    throw new Error("Invalid PORT");
  }
  return n;
}

function parseHost(): string {
  const raw = readEnv("HOST");
  return raw ?? "0.0.0.0";
}

function parseCsvEnv(key: string): string[] {
  const raw = readEnv(key);
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function parseWebappUrl(isDev: boolean): string | null {
  const raw = readEnv("WEBAPP_URL");
  if (!raw) return null;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Invalid env WEBAPP_URL: expected an absolute http(s) URL");
  }

  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    (!isDev && url.protocol !== "https:") ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.search.length > 0 ||
    url.hash.length > 0
  ) {
    throw new Error("Invalid env WEBAPP_URL: expected an http(s) URL without credentials, query, or fragment");
  }

  return url.toString().replace(/\/$/, "");
}

function normalizeOrigin(value: string, envName: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Invalid env ${envName}: each value must be an absolute origin`);
  }

  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    (url.pathname !== "/" && url.pathname.length > 0) ||
    url.search.length > 0 ||
    url.hash.length > 0
  ) {
    throw new Error(`Invalid env ${envName}: each value must be an origin such as https://app.example`);
  }

  return url.origin;
}

function parseAllowedOrigins(isDev: boolean, webappUrl: string | null): string[] | null {
  if (isDev) return null;

  // CORS_ORIGINS is still read as a migration alias so existing deployments
  // can roll out the new environment variable without interrupting the bot.
  const configured = parseCsvEnv("ALLOWED_ORIGINS");
  const legacy = configured.length === 0 ? parseCsvEnv("CORS_ORIGINS") : [];
  if (configured.length > 0 && !webappUrl) {
    throw new Error("WEBAPP_URL is required when ALLOWED_ORIGINS is configured");
  }
  const values = configured.length > 0 ? configured : legacy;
  const webappOrigin = webappUrl ? new URL(webappUrl).origin : null;
  const originEnvName = configured.length > 0 ? "ALLOWED_ORIGINS" : "CORS_ORIGINS";
  const origins = values.length > 0
    ? Array.from(new Set(values.map((value) => normalizeOrigin(value, originEnvName))))
    : webappOrigin
      ? [webappOrigin]
      : [];

  if (origins.length === 0) {
    throw new Error("Missing required env: ALLOWED_ORIGINS (or WEBAPP_URL) for production CORS");
  }
  if (webappOrigin && (origins.length !== 1 || origins[0] !== webappOrigin)) {
    throw new Error("ALLOWED_ORIGINS must contain only the origin from WEBAPP_URL");
  }

  return origins;
}

function parseOptionalAdminUserId(): number | null {
  const raw = readEnv("DEV_ADMIN_TG_USER_ID");
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) {
    throw new Error("Invalid env DEV_ADMIN_TG_USER_ID: expected positive integer");
  }
  return n;
}

function parseAdminHistoryOwnerUserId(): number {
  // This is the Telegram account that may view and restore admin upload history.
  // It can be moved to another account without changing application code.
  const raw = readEnv("ADMIN_HISTORY_OWNER_TG_USER_ID") ?? "1208488286";
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) {
    throw new Error("Invalid env ADMIN_HISTORY_OWNER_TG_USER_ID: expected positive integer");
  }
  return n;
}

function parsePositiveIntEnv(key: string, defaultValue: number): number {
  const raw = readEnv(key);
  if (!raw) return defaultValue;
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) {
    throw new Error(`Invalid env ${key}: expected positive integer`);
  }
  return n;
}

function parsePercentIntEnv(key: string, defaultValue: number): number {
  const n = parsePositiveIntEnv(key, defaultValue);
  if (n > 100) {
    throw new Error(`Invalid env ${key}: expected integer in range 1..100`);
  }
  return n;
}

function parseBooleanEnv(key: string, defaultValue: boolean): boolean {
  const raw = readEnv(key);
  if (!raw) return defaultValue;
  const normalized = raw.toLowerCase();
  if (normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on") {
    return true;
  }
  if (
    normalized === "0" ||
    normalized === "false" ||
    normalized === "no" ||
    normalized === "off"
  ) {
    return false;
  }
  throw new Error(`Invalid env ${key}: expected boolean`);
}

function parseTelegramChatIds(raw: string, envName: string): string[] {
  const ids = Array.from(
    new Set(
      raw
        .split(/[;,\s]+/)
        .map((value) => value.trim())
        .filter((value) => value.length > 0),
    ),
  );

  if (ids.length === 0) {
    throw new Error(`Invalid env ${envName}: expected at least one chat id`);
  }

  return ids;
}

function parseRequiredTelegramChatIds(key: string): string[] {
  return parseTelegramChatIds(requireEnv(key), key);
}

function parseOptionalTelegramChatIds(key: string): string[] | null {
  const raw = readEnv(key);
  if (!raw) return null;
  return parseTelegramChatIds(raw, key);
}

function parseTelegramUsernameEnv(key: string, fallbackValue: string): string {
  const raw = readEnv(key) ?? fallbackValue;
  const normalized = raw.trim().replace(/^@+/, "");
  if (normalized.length === 0) {
    throw new Error(`Invalid env ${key}: expected Telegram username`);
  }
  return normalized;
}

function parseNodeEnv(): NodeEnv {
  const raw = readEnv("NODE_ENV");
  if (!raw) return "development";
  if (raw === "development" || raw === "production" || raw === "test") return raw;
  throw new Error("Invalid env NODE_ENV: expected development|production|test");
}

export const config: AppConfig = (() => {
  const nodeEnv = parseNodeEnv();
  const isDev = nodeEnv === "development";
  const webappUrl = parseWebappUrl(isDev);
  const corsOrigins = parseAllowedOrigins(isDev, webappUrl);
  const botToken = readEnv("BOT_TOKEN") ?? readEnv("TELEGRAM_BOT_TOKEN");
  if (!botToken) throw new Error("Missing required env: BOT_TOKEN");

  return {
    nodeEnv,
    isDev,
    host: parseHost(),
    port: parsePort(),
    webappUrl,
    corsOrigins,
    supabase: {
      url: requireEnv("SUPABASE_URL"),
      serviceRoleKey: requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
    },
    telegram: {
      botToken,
      botUsername: readEnv("TELEGRAM_BOT_USERNAME"),
      miniAppShortName: readEnv("TELEGRAM_MINI_APP_SHORT_NAME"),
      webhookSecret: requireEnv("TELEGRAM_WEBHOOK_SECRET"),
      publicWebhookUrl: readEnv("PUBLIC_WEBHOOK_URL"),
      chatIdsOwner: parseRequiredTelegramChatIds("TELEGRAM_CHAT_ID_OWNER"),
      chatIdsVvo: parseOptionalTelegramChatIds("TELEGRAM_CHAT_ID_VVO"),
      chatIdsBlg: parseOptionalTelegramChatIds("TELEGRAM_CHAT_ID_BLG"),
      chatIdsOrderStatus: parseOptionalTelegramChatIds("TELEGRAM_CHAT_ID_ORDER_STATUS"),
      orderContactUsernameVvo: parseTelegramUsernameEnv(
        "TELEGRAM_ORDER_CONTACT_USERNAME_VVO",
        "sdfgshopinss",
      ),
      orderContactUsernameBlg: parseTelegramUsernameEnv(
        "TELEGRAM_ORDER_CONTACT_USERNAME_BLG",
        "Smoke_Diller_Admin",
      ),
    },
    referrals: {
      // Product rule: the friend receives a personal 10% first-order
      // coupon; only the inviter gets loyalty points after completion.
      pointsInviter: 200,
      pointsMaxSpendPercent: parsePercentIntEnv("REFERRAL_POINTS_MAX_SPEND_PERCENT", 50),
    },
    loyalty: {
      expirationDays: 30,
      timezone: readEnv("LOYALTY_TIMEZONE") ?? "Asia/Vladivostok",
      cronSecret: readEnv("LOYALTY_CRON_SECRET"),
    },
    yandex: {
      geocoderApiKey: readEnv("YANDEX_GEOCODER_API_KEY"),
      geosuggestApiKey: readEnv("YANDEX_GEOSUGGEST_API_KEY"),
    },
    moysklad: {
      token: readEnv("MOYSKLAD_TOKEN"),
      organizationId: readEnv("MOYSKLAD_ORGANIZATION_ID"),
    },
    features: {
      deliveryUpgradesEnabled: parseBooleanEnv("DELIVERY_UPGRADES_ENABLED", true),
      vvoEnabled: parseBooleanEnv("VVO_ENABLED", false),
    },
    security: {
      // Fastify uses X-Forwarded-For for request.ip and X-Forwarded-Proto for
      // request.protocol only when a trusted hosting/Cloudflare proxy is on.
      // Direct deployments should set TRUST_PROXY=false.
      trustProxy: parseBooleanEnv("TRUST_PROXY", !isDev),
    },
    productImagesBaseUrl: readEnv("PRODUCT_IMAGES_BASE_URL"),
    adminHistory: {
      ownerTgUserId: parseAdminHistoryOwnerUserId(),
    },
    dev: {
      adminTgUserId: isDev ? parseOptionalAdminUserId() : null,
    },
  };
})();
