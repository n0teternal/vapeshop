import { ChevronDown, UserPlus } from "lucide-react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError, apiGet } from "../api/client";
import { trackProductEvent } from "../analytics/productAnalytics";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { useAppState } from "../state/AppStateProvider";
import { useTelegram } from "../telegram/TelegramProvider";

type ReferralStatus =
  | "joined_no_order"
  | "first_order_created_not_paid"
  | "first_order_done_rewarded";

type ReferralOverview = {
  referralCode: string;
  referralLink: string;
  rewardPoints: {
    inviter: number;
    inviteeDiscountPercent: number;
    pointsExpireAfterDays: number;
    pointsMaxSpendPercent: number;
  };
  pointsBalance: number;
  pointsNextExpiresAt: string | null;
  totalSpent: number;
  cashbackLevel: number;
  pointsHistory: Array<{
    id: number;
    deltaPoints: number;
    kind: string;
    orderId: string | null;
    referralId: number | null;
    comment: string | null;
    createdAt: string;
    expiresAt: string | null;
  }>;
  referrals: Array<{
    id: number;
    inviteeTgUserId: number;
    inviteeUsername: string | null;
    status: ReferralStatus;
    joinedAt: string;
    firstOrderId: string | null;
    firstOrderStatus: string | null;
    rewardedAt: string | null;
  }>;
  pagination: {
    limit: number;
    offset: number;
    hasMore: boolean;
  };
};

type ShareCapableWebApp = {
  openTelegramLink?: (url: string) => void;
};

const PAGE_SIZE = 20;

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function statusLabel(status: ReferralStatus): string {
  if (status === "joined_no_order") return "Присоединился, заказа нет";
  if (status === "first_order_created_not_paid") return "Первый заказ создан, ждём завершения";
  return "Первый заказ завершён, бонус начислен";
}

function inviteeDisplayName(row: ReferralOverview["referrals"][number]): string {
  const username = row.inviteeUsername?.trim();
  if (username) return `@${username}`;
  return "\u041f\u043e\u043b\u044c\u0437\u043e\u0432\u0430\u0442\u0435\u043b\u044c";
}

function inviteeAvatarLetter(row: ReferralOverview["referrals"][number]): string {
  const username = row.inviteeUsername?.trim();
  if (username) return username.slice(0, 1).toUpperCase();
  return "U";
}

function pointsKindLabel(kind: string): string {
  if (kind === "referral_inviter_bonus") return "Бонус за приглашенного";
  if (kind === "referral_invitee_bonus") return "Бонус за первый заказ";
  if (kind === "order_cashback") return "Кэшбек за заказ";
  if (kind === "order_points_spend") return "Списание баллов";
  if (kind === "points_expired") return "Сгорание баллов";
  if (kind === "manual_credit") return "Ручное начисление";
  if (kind === "manual_debit") return "Ручное списание";
  return kind;
}

function isAbsoluteHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

function buildTelegramShareUrl(referralLink: string): string {
  const text = "\nРады видеть тебя в магазине SDFG!";
  return `https://t.me/share/url?url=${encodeURIComponent(referralLink)}&text=${encodeURIComponent(text)}`;
}

async function copyToClipboard(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }

  const area = document.createElement("textarea");
  area.value = value;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  document.execCommand("copy");
  document.body.removeChild(area);
}

export function ReferralPage() {
  const { webApp } = useTelegram();
  const { state } = useAppState();
  const [copyState, setCopyState] = useState<"idle" | "ok" | "error">("idle");
  const [historyNowMs] = useState(() => Date.now());
  const referralViewTrackedRef = useRef(false);

  useEffect(() => {
    if (!state.city || referralViewTrackedRef.current) return;

    referralViewTrackedRef.current = true;
    trackProductEvent("referral_view", state.city);
  }, [state.city]);

  const overviewQuery = useInfiniteQuery({
    queryKey: ["referrals-overview"],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      apiGet<ReferralOverview>(`/api/referrals/overview?limit=${PAGE_SIZE}&offset=${pageParam}`),
    getNextPageParam: (lastPage) =>
      lastPage.pagination.hasMore
        ? lastPage.pagination.offset + lastPage.pagination.limit
        : undefined,
  });

  const firstPage = overviewQuery.data?.pages[0] ?? null;
  const referralRows = useMemo(
    () => overviewQuery.data?.pages.flatMap((page) => page.referrals) ?? [],
    [overviewQuery.data?.pages],
  );

  const errorMessage = useMemo(() => {
    if (!overviewQuery.error) return null;
    const err = overviewQuery.error;
    if (err instanceof ApiError) {
      if (err.code === "TG_INIT_DATA_REQUIRED" || err.code === "AUTH_REQUIRED") {
        return "Войдите через Telegram или в аккаунт сайта в профиле.";
      }
      if (err.code === "NOT_FOUND") {
        return "Раздел недоступен.";
      }
    }
    return err instanceof Error ? err.message : "Не удалось загрузить рефералку";
  }, [overviewQuery.error]);

  async function handleCopy(link: string): Promise<void> {
    try {
      await copyToClipboard(link);
      setCopyState("ok");
      window.setTimeout(() => setCopyState("idle"), 1800);
    } catch {
      setCopyState("error");
      window.setTimeout(() => setCopyState("idle"), 2200);
    }
  }

  function handleInvite(link: string): void {
    trackProductEvent("referral_share", state.city);

    const shareUrl = buildTelegramShareUrl(link);
    const maybeShareWebApp = webApp as ShareCapableWebApp;

    if (typeof maybeShareWebApp.openTelegramLink === "function") {
      maybeShareWebApp.openTelegramLink(shareUrl);
      return;
    }

    window.open(shareUrl, "_blank", "noopener,noreferrer");
  }

  if (overviewQuery.isPending && !firstPage) {
    return (
      <Card className="border-border/80 bg-card/90">
        <CardContent className="p-5 text-sm text-muted-foreground">Загружаем рефералку…</CardContent>
      </Card>
    );
  }

  if (errorMessage && !firstPage) {
    return (
      <div className="space-y-4">
        <Alert variant="destructive">
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
        <Button asChild variant="outline">
          <Link to="/profile">Назад в профиль</Link>
        </Button>
      </div>
    );
  }

  if (!firstPage) {
    return null;
  }

  const hasPublicReferralLink = isAbsoluteHttpUrl(firstPage.referralLink);
  const reward = firstPage.rewardPoints;

  return (
    <div className="space-y-4">
      <section className="rounded-[1.75rem] border border-primary/35 bg-primary/[0.07] p-5 shadow-[0_18px_38px_-30px_rgba(0,164,255,0.75)]">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Приглашай — получай</p>
        <h2 className="mt-2 text-2xl font-bold tracking-[-0.035em] text-foreground">Пригласи друга</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Другу — <span className="font-semibold text-foreground">{reward.inviteeDiscountPercent}% на первый заказ</span>.
          <br />
          Тебе — <span className="font-semibold text-primary">+{reward.inviter} баллов</span> после его первого заказа.
        </p>

        <div className="mt-6 grid gap-3">
          <Button
            type="button"
            size="lg"
            className="h-14 text-base font-semibold"
            disabled={!hasPublicReferralLink}
            onClick={() => handleInvite(firstPage.referralLink)}
          >
            <UserPlus className="h-5 w-5" />
            Пригласить друга
          </Button>
          <Button
            type="button"
            size="lg"
            variant="outline"
            className="h-12 text-sm font-semibold"
            onClick={() => void handleCopy(firstPage.referralLink)}
          >
            {copyState === "ok"
              ? "Ссылка скопирована"
              : copyState === "error"
                ? "Не удалось скопировать"
                : "Скопировать ссылку"}
          </Button>
        </div>

        <p className="mt-4 text-center text-xs leading-5 text-muted-foreground">
          Баллы действуют {reward.pointsExpireAfterDays} дней и покрывают до {reward.pointsMaxSpendPercent}% корзины.
        </p>
      </section>

      <details className="group rounded-2xl border border-border/75 bg-card/75 px-4">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 [&::-webkit-details-marker]:hidden">
          <div>
            <div className="text-sm font-semibold text-foreground">Баланс и приглашённые</div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {firstPage.pointsBalance} баллов · приглашённых: {referralRows.length}
            </div>
          </div>
          <ChevronDown className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>

        <div className="space-y-4 border-t border-border/65 py-4">
          {firstPage.pointsNextExpiresAt ? (
            <div className="text-xs leading-5 text-muted-foreground">
              Ближайшая часть баллов сгорит {formatDate(firstPage.pointsNextExpiresAt)}.
            </div>
          ) : null}

          <Card className="border-border/80 bg-card/90">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">История баллов</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {firstPage.pointsHistory.length === 0 ? (
            <div className="text-sm text-muted-foreground">Пока нет операций.</div>
          ) : (
            firstPage.pointsHistory.map((row) => (
              <div
                key={row.id}
                className="flex items-center justify-between rounded-xl border border-border/70 bg-background/70 px-3 py-2"
              >
                <div>
                  <div className="text-sm font-medium">{pointsKindLabel(row.kind)}</div>
                  <div className="text-xs text-muted-foreground">{formatDate(row.createdAt)}</div>
                  {row.comment ? <div className="text-xs text-muted-foreground">{row.comment}</div> : null}
                  {row.expiresAt ? (
                    <div className="text-xs text-muted-foreground">
                      {new Date(row.expiresAt).getTime() <= historyNowMs ? "Сгорели" : "Сгорят"}{" "}
                      {formatDate(row.expiresAt)}
                    </div>
                  ) : null}
                </div>
                <div className={row.deltaPoints >= 0 ? "text-emerald-500" : "text-rose-500"}>
                  {row.deltaPoints >= 0 ? "+" : ""}
                  {row.deltaPoints}
                </div>
              </div>
            ))
          )}
        </CardContent>
          </Card>

          <Card className="border-border/80 bg-card/90">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Ваши приглашенные</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {referralRows.length === 0 ? (
            <div className="text-sm text-muted-foreground">Пока никто не присоединился.</div>
          ) : (
            referralRows.map((row) => (
              <div
                key={row.id}
                className="rounded-xl border border-border/70 bg-background/70 p-3"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-sky-400/40 bg-sky-500/15 text-sm font-bold text-sky-200">
                    {inviteeAvatarLetter(row)}
                  </div>
                  <div className="min-w-0 flex-1 overflow-hidden">
                    <div className="truncate text-sm font-semibold text-foreground">
                      {inviteeDisplayName(row)}
                    </div>
                  </div>
                </div>
                <div className="mt-3 border-t border-border/60 pt-2">
                  <div className="inline-flex rounded-full border border-sky-400/30 bg-sky-500/15 px-2.5 py-1 text-xs font-semibold text-sky-200">
                    {statusLabel(row.status)}
                  </div>
                </div>
              </div>
            ))
          )}

          {overviewQuery.hasNextPage ? (
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={overviewQuery.isFetchingNextPage}
              onClick={() => void overviewQuery.fetchNextPage()}
            >
              {overviewQuery.isFetchingNextPage ? "Загружаем…" : "Показать ещё"}
            </Button>
          ) : null}
        </CardContent>
          </Card>
        </div>
      </details>

      {errorMessage ? (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
