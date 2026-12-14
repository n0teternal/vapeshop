import {
  sendMessage,
  type TelegramMessage,
  type TelegramReplyMarkup,
} from "../telegram/api.js";

type LoggerLike = {
  error?: (...args: unknown[]) => void;
  warn?: (...args: unknown[]) => void;
};

function logWarn(logger: LoggerLike | undefined, fields: Record<string, unknown>, message: string): void {
  if (logger?.warn) {
    logger.warn(fields, message);
    return;
  }
  console.warn(message, fields);
}

function logError(logger: LoggerLike | undefined, fields: Record<string, unknown>, message: string): void {
  if (logger?.error) {
    logger.error(fields, message);
    return;
  }
  console.error(message, fields);
}

function isRetryableTelegramError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  const telegramCode = message.match(/Telegram \w+ failed:\s*(\d{3})/)?.[1];
  if (!telegramCode) return true;

  const code = Number(telegramCode);
  return code === 429 || code >= 500;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function sendOrderNotificationToChats(params: {
  botToken: string;
  chatIds: string[];
  text: string;
  replyMarkup?: TelegramReplyMarkup;
  logger?: LoggerLike;
}): Promise<{
  sentMessages: TelegramMessage[];
  failedChatIds: string[];
}> {
  const sentMessages: TelegramMessage[] = [];
  const failedChatIds: string[] = [];

  for (const chatId of params.chatIds) {
    let sent: TelegramMessage | null = null;
    let lastError: unknown;

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        sent = await sendMessage({
          botToken: params.botToken,
          chatId,
          text: params.text,
          ...(params.replyMarkup ? { replyMarkup: params.replyMarkup } : {}),
        });
        break;
      } catch (error) {
        lastError = error;
        const shouldRetry = attempt < 3 && isRetryableTelegramError(error);
        if (!shouldRetry) break;

        logWarn(
          params.logger,
          { err: error, chatId, attempt, nextAttempt: attempt + 1 },
          "Telegram order notification failed; retrying with reply markup",
        );
        await delay(attempt * 250);
      }
    }

    if (sent) {
      sentMessages.push(sent);
    } else {
      failedChatIds.push(chatId);
      logError(
        params.logger,
        { err: lastError, chatId },
        "Failed to notify Telegram chat with order controls after retries",
      );
    }
  }

  return { sentMessages, failedChatIds };
}
