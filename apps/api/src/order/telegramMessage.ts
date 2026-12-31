import { config } from "../config.js";
import type { TelegramInlineKeyboardButton, TelegramReplyMarkup } from "../telegram/api.js";
import {
  buildConversationRequestButton,
  buildConversationRequestConfirmButton,
} from "./conversationRequest.js";
import { formatDeliveryMethodLabel } from "./deliveryMethod.js";

export type OrderStatus = "new" | "processing" | "done" | "cancelled";
export type OrderPaymentMethod = "cash" | "card";

export type CitySlug = "vvo" | "blg";

export type OrderLine = {
  title: string;
  qty: number;
  unitPrice: number;
};

export type TelegramOrderMessage = {
  text: string;
  reply_markup: TelegramReplyMarkup;
};

export type TelegramStaffOption = {
  id: number;
  name: string;
};

type TelegramOrderActionsView = "main" | "done_confirm" | "cancel_confirm" | "contact_confirm";

type OrderMessageBaseParams = {
  cityName: string;
  citySlug: CitySlug;
  createdAt: string;
  deliveryMethod: string;
  deliveryDate?: string | null;
  deliveryTimeSlot?: string | null;
  lines: OrderLine[];
  totalPrice: number;
  discountApplied?: boolean;
  promotionDiscountAmount?: number;
  couponCode?: string | null;
  couponDiscountAmount?: number;
  pointsDiscountAmount?: number;
  paymentMethod?: OrderPaymentMethod;
  showSelectedStaffName?: boolean;
  sellerName?: string | null;
  orderId: string;
};

function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatRub(value: number): string {
  return `${Math.round(value)} ₽`;
}

export function formatOrderPaymentMethodLabel(method: OrderPaymentMethod): string {
  return method === "cash" ? "\u041d\u0430\u043b\u0438\u0447\u043d\u044b\u0435" : "\u041a\u0430\u0440\u0442\u0430";
}

export function buildStaffSelectionMessage(params: {
  orderId: string;
  paymentMethod: OrderPaymentMethod;
  staff: TelegramStaffOption[];
}): TelegramOrderMessage {
  const paymentLabel = formatOrderPaymentMethodLabel(params.paymentMethod);
  const inline_keyboard = params.staff.map((staff) => [
    {
      text: staff.name.slice(0, 48),
      callback_data: `staff:${params.paymentMethod}:${staff.id.toString(36)}:${params.orderId}`,
    },
  ]);

  inline_keyboard.push([
    {
      text: "\u2b05 \u041d\u0430\u0437\u0430\u0434",
      callback_data: `ui:done_confirm:${params.orderId}`,
    },
  ]);

  return {
    text: `\u0412\u044b\u0431\u0435\u0440\u0438\u0442\u0435, \u043a\u0442\u043e \u0441\u043e\u0432\u0435\u0440\u0448\u0438\u043b \u043f\u0440\u043e\u0434\u0430\u0436\u0443. \u041e\u043f\u043b\u0430\u0442\u0430: <b>${escapeHtml(paymentLabel)}</b>`,
    reply_markup: { inline_keyboard },
  };
}

function statusPrefix(status: OrderStatus): string {
  if (status === "processing") return "🟡 <b>В работе</b>\n";
  if (status === "done") return "✅ <b>Готово</b>\n";
  if (status === "cancelled") return "❌ <b>Отменён</b>\n";
  return "";
}

function editedPrefix(isEdited: boolean | undefined): string {
  return isEdited ? "✏️ <b>Изменено</b>\n" : "";
}

function shortOrderId(orderId: string): string {
  return orderId.slice(-6).toUpperCase();
}

function getAdminMiniAppButton(orderId: string): TelegramInlineKeyboardButton | null {
  const webappUrl = config.webappUrl?.trim();
  if (webappUrl) {
    const url = new URL(`/admin?orderId=${encodeURIComponent(orderId)}`, webappUrl).toString();
    return { text: "Открыть админку", web_app: { url } };
  }

  const botUsername = config.telegram.botUsername?.trim().replace(/^@+/, "") ?? "";
  const miniAppShortName =
    config.telegram.miniAppShortName?.trim().replace(/^\/+|\/+$/g, "") ?? "";
  if (!botUsername || !miniAppShortName) return null;
  const url = `https://t.me/${botUsername}/${miniAppShortName}?startapp=order_${encodeURIComponent(orderId)}`;
  return { text: "Открыть админку", url };
}

function formatRequestedDelivery(
  date: string | null | undefined,
  timeSlot: string | null | undefined,
): string | null {
  const trimmedDate = date?.trim() ?? "";
  const trimmedTimeSlot = timeSlot?.trim() ?? "";
  if (!trimmedDate && !trimmedTimeSlot) return null;

  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmedDate);
  const formattedDate = dateMatch
    ? `${dateMatch[3]}.${dateMatch[2]}.${dateMatch[1]}`
    : trimmedDate;
  return [formattedDate, trimmedTimeSlot].filter(Boolean).join(", ");
}

function buildOrderBody(params: OrderMessageBaseParams): string {
  const cityLine = `${escapeHtml(params.cityName)} (${params.citySlug.toUpperCase()})`;
  const requestedDelivery = formatRequestedDelivery(
    params.deliveryDate,
    params.deliveryTimeSlot,
  );

  const paymentPart = params.paymentMethod
    ? `\n\u041e\u043f\u043b\u0430\u0442\u0430: <b>${escapeHtml(formatOrderPaymentMethodLabel(params.paymentMethod))}</b>`
    : "";
  const sellerName = params.sellerName?.trim();
  const closerPart = params.showSelectedStaffName && sellerName
    ? `\n\u0417\u0430\u043a\u0440\u044b\u043b \u0437\u0430\u043a\u0430\u0437: <b>${escapeHtml(sellerName)}</b>`
    : "";

  const discountLines: string[] = [];
  const promotionDiscountAmount = Math.max(
    0,
    Math.trunc(params.promotionDiscountAmount ?? 0),
  );
  const pointsDiscountAmount = Math.max(0, Math.trunc(params.pointsDiscountAmount ?? 0));
  if (promotionDiscountAmount > 0) {
    discountLines.push(`\u0410\u043a\u0446\u0438\u044f: -${formatRub(promotionDiscountAmount)}`);
  }
  const couponDiscountAmount = Math.max(0, Math.trunc(params.couponDiscountAmount ?? 0));
  if (couponDiscountAmount > 0) {
    const code = params.couponCode ? ` ${escapeHtml(params.couponCode)}` : "";
    discountLines.push(`Промокод${code}: -${formatRub(couponDiscountAmount)}`);
  }
  if (pointsDiscountAmount > 0) {
    discountLines.push(`\u0411\u0430\u043b\u043b\u044b: -${formatRub(pointsDiscountAmount)}`);
  }
  const discountsPart = discountLines.length > 0 ? `\n${discountLines.join("\n")}` : "";
  const requestedDeliveryPart = requestedDelivery
    ? `Желаемая доставка: ${escapeHtml(requestedDelivery)}\n`
    : "";

  const promotionBadgePart =
    promotionDiscountAmount > 0 ? `<b>\u0410\u041a\u0426\u0418\u042f!</b>\n` : "";
  const totalSuffix =
    promotionDiscountAmount > 0 || couponDiscountAmount > 0
      ? " - \u0410\u041a\u0426\u0418\u042f!"
      : params.discountApplied
        ? " - \u0421\u041a\u0418\u0414\u041a\u0410!"
        : "";

  return (
    `Город: ${cityLine}\n` +
    `Заказ: <b>#${escapeHtml(shortOrderId(params.orderId))}</b>\n` +
    requestedDeliveryPart +
    "\n" +
    promotionBadgePart +
    `${discountsPart}\n\n` +
    `<b>Итого:</b> ${formatRub(params.totalPrice)}${totalSuffix}\n` +
    `Получение: ${escapeHtml(formatDeliveryMethodLabel(params.deliveryMethod))}` +
    paymentPart +
    closerPart +
    `\nКонтактные данные и комментарий — в админке.`
  );
}

export function buildOrderTelegramMessage(
  params: OrderMessageBaseParams & {
    status: OrderStatus;
    actionsView?: TelegramOrderActionsView;
    isEdited?: boolean;
  },
): TelegramOrderMessage {
  const actionsView: TelegramOrderActionsView = params.actionsView ?? "main";
  const hasFinalStatus = params.status === "done" || params.status === "cancelled";
  const actionPromptPrefix =
    actionsView === "done_confirm" && !hasFinalStatus
      ? "\u0412\u044b\u0431\u0435\u0440\u0438\u0442\u0435 \u0441\u043f\u043e\u0441\u043e\u0431 \u043e\u043f\u043b\u0430\u0442\u044b:\n"
      : "";
  const text =
    statusPrefix(params.status) +
    editedPrefix(params.isEdited) +
    actionPromptPrefix +
    `<b>Новый заказ</b>\n` +
    buildOrderBody(params);
  const adminMiniAppButton = getAdminMiniAppButton(params.orderId);
  const adminKeyboardRow = adminMiniAppButton ? [[adminMiniAppButton]] : [];
  const inline_keyboard =
    actionsView === "contact_confirm"
      ? [
          [buildConversationRequestConfirmButton(params.orderId)],
          [{ text: "⬅ Назад", callback_data: `ui:main:${params.orderId}` }],
        ]
      : [
          ...(!hasFinalStatus
            ? actionsView === "done_confirm"
              ? [
                  [
                    {
                      text: "\u041d\u0430\u043b\u0438\u0447\u043d\u044b\u0435",
                      callback_data: `status:done:cash:${params.orderId}`,
                    },
                    {
                      text: "\u041a\u0430\u0440\u0442\u0430",
                      callback_data: `status:done:card:${params.orderId}`,
                    },
                  ],
                  [{ text: "⬅ Назад", callback_data: `ui:main:${params.orderId}` }],
                ]
              : actionsView === "cancel_confirm"
                ? [
                    [
                      {
                        text: "Подтвердить ❌",
                        callback_data: `status:cancelled:${params.orderId}`,
                      },
                    ],
                    [{ text: "⬅ Назад", callback_data: `ui:main:${params.orderId}` }],
                  ]
                : [
                    [
                      { text: "✅ Готово", callback_data: `ui:done_confirm:${params.orderId}` },
                      { text: "❌ Отменить", callback_data: `ui:cancel_confirm:${params.orderId}` },
                    ],
                  ]
            : []),
          ...adminKeyboardRow,
          [buildConversationRequestButton(params.orderId)],
        ];

  return {
    text,
    reply_markup: {
      inline_keyboard,
    },
  };
}

export function buildOrderStatusTelegramText(
  params: OrderMessageBaseParams & {
    status: Extract<OrderStatus, "done" | "cancelled">;
    isEdited?: boolean;
  },
): string {
  return (
    statusPrefix(params.status) +
    editedPrefix(params.isEdited) +
    `<b>Обновление заказа</b>\n` +
    buildOrderBody(params)
  );
}
