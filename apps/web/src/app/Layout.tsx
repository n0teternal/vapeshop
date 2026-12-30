import { useEffect, useState, type ReactNode } from "react";
import { BadgePercent, Heart, Home, ShieldCheck, ShoppingBag, UserRound } from "lucide-react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { apiDelete, apiGet } from "../api/client";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import {
  getOrderEditRemainingMs,
  useAppState,
} from "../state/AppStateProvider";
import { useTelegram } from "../telegram/TelegramProvider";
import { useCustomerAuth } from "../auth/CustomerAuthProvider";

type TabLinkProps = {
  to: string;
  label: string;
  badge?: number;
  end?: boolean;
  icon: (isActive: boolean, photoUrl: string | null) => ReactNode;
  photoUrl: string | null;
};

function TabLink({ to, label, badge, end, icon, photoUrl }: TabLinkProps) {
  return (
    <NavLink to={to} end={end} className="group min-w-0">
      {({ isActive }) => (
        <span
          className={cn(
            "flex min-h-[58px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 text-[10px] font-semibold leading-tight transition-colors sm:px-2 sm:text-[11px] xl:min-h-[68px] xl:gap-1 xl:rounded-xl xl:px-1 xl:text-[11px]",
            isActive
              ? "bg-primary/12 text-primary"
              : "text-muted-foreground hover:bg-accent/55 hover:text-foreground",
          )}
        >
          <span className="relative">
            {icon(isActive, photoUrl)}
            {badge && badge > 0 ? (
              <span className="absolute -right-2.5 -top-2 min-w-5 rounded-full bg-primary px-1 text-center text-[10px] font-bold leading-5 text-primary-foreground shadow-glow">
                {badge > 99 ? "99+" : badge}
              </span>
            ) : null}
          </span>
          <span className="max-w-full truncate">{label}</span>
        </span>
      )}
    </NavLink>
  );
}

export function Layout() {
  const location = useLocation();
  const { webApp } = useTelegram();
  const { status: customerAuthStatus } = useCustomerAuth();
  const { state, dispatch, cartCount, favoritesCount } = useAppState();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [exitingEditMode, setExitingEditMode] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  const photoUrl =
    typeof webApp.initDataUnsafe?.user?.photo_url === "string"
      ? webApp.initDataUnsafe.user.photo_url
      : null;
  const orderEditSession = state.orderEditSession;
  const isAdminOrderEditSession = orderEditSession?.source === "admin";
  const isWideWorkspace =
    location.pathname === "/" || location.pathname === "/promos" || location.pathname === "/cart";

  useEffect(() => {
    if (!orderEditSession) return;

    const intervalId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [orderEditSession]);

  const remainingMs = orderEditSession && !isAdminOrderEditSession
    ? getOrderEditRemainingMs(orderEditSession, nowMs)
    : 0;
  const remainingMinutes = Math.ceil(remainingMs / 60_000);
  const editModeExpired = orderEditSession && !isAdminOrderEditSession
    ? remainingMs <= 0
    : false;

  useEffect(() => {
    const hasTelegramSession = Boolean(webApp.initData);
    if (!hasTelegramSession && customerAuthStatus !== "authenticated") {
      setIsAdmin(false);
      return;
    }

    let active = true;
    void apiGet("/api/admin/me")
      .then(() => {
        if (active) setIsAdmin(true);
      })
      .catch(() => {
        if (active) setIsAdmin(false);
      });
    return () => {
      active = false;
    };
  }, [customerAuthStatus, webApp.initData]);

  async function handleExitEditMode(): Promise<void> {
    const session = orderEditSession;
    if (!session) return;

    setExitingEditMode(true);
    try {
      const endpoint = session.source === "admin"
        ? `/api/admin/orders/${session.orderId}/edit-session`
        : `/api/orders/${session.orderId}/edit-session`;
      await apiDelete(endpoint);
    } catch {
      // Keep local exit resilient even if backend cleanup fails.
    } finally {
      dispatch({ type: "order-edit/cancel" });
      setExitingEditMode(false);
    }
  }

  return (
    <div className="relative min-h-[100dvh] overflow-x-clip text-foreground xl:pl-28 2xl:pl-32">
      <div className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[54rem] overflow-hidden">
        <div className="app-background-pattern absolute inset-0" />
      </div>
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div className="absolute -top-[28vh] left-[-28vw] h-[62vh] w-[88vw] rounded-full bg-primary/10 blur-[110px]" />
        <div className="absolute top-[18vh] right-[-26vw] h-[42vh] w-[76vw] rounded-full bg-accent/20 blur-[120px]" />
        <div className="absolute inset-x-0 top-0 h-[30rem] bg-[linear-gradient(180deg,rgba(30,64,99,0.14),transparent)]" />
      </div>

      <div className="relative z-10">
        {orderEditSession ? (
          <div className="sticky top-0 z-20 border-b border-amber-500/25 bg-amber-500/10 backdrop-blur-xl">
            <div className="mx-auto flex w-full max-w-md items-center justify-between gap-3 px-4 py-3 lg:max-w-7xl lg:px-8">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white">
                  {isAdminOrderEditSession
                    ? "Админ редактирует заказ"
                    : editModeExpired
                      ? "Режим редактирования заказа истёк"
                      : `Включен режим редактирования, осталось минут: ${remainingMinutes}`}
                </div>
                <div className="mt-1 text-xs text-white/80">
                  {isAdminOrderEditSession
                    ? "Изменения сохранятся после обновления заказа."
                    : editModeExpired
                      ? "Можно выйти из режима и запустить редактирование заново из управления заказами."
                      : "Изменения применятся только после повторного оформления заказа."}
                </div>
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                className="shrink-0 border-amber-950/20 bg-white/70 text-amber-950 hover:bg-white"
                disabled={exitingEditMode}
                onClick={() => void handleExitEditMode()}
              >
                {exitingEditMode ? "Выходим..." : "Выйти"}
              </Button>
            </div>
          </div>
        ) : null}

        <main
          className={cn(
            "mx-auto w-full px-4 pb-[8.6rem] pt-5 lg:px-8 xl:pb-8",
            isWideWorkspace ? "max-w-md lg:max-w-7xl" : "max-w-md lg:max-w-3xl",
          )}
        >
          <Outlet />
        </main>

        <nav className="fixed inset-x-0 bottom-0 z-40 px-2 pb-1 [padding-bottom:calc(env(safe-area-inset-bottom,0px)+0.35rem)] xl:inset-y-0 xl:left-0 xl:right-auto xl:flex xl:w-28 xl:items-center xl:px-3 xl:py-5 2xl:w-32 2xl:px-4">
          <div className="mx-auto w-full max-w-md rounded-[1.7rem] border border-white/[0.08] bg-card/82 px-2 py-1.5 shadow-[0_-16px_42px_-24px_rgba(3,10,24,0.9)] backdrop-blur-2xl xl:mx-0 xl:max-w-none xl:rounded-[1.75rem] xl:px-2 xl:py-2 xl:shadow-[0_18px_44px_-26px_rgba(3,10,24,0.78)]">
            <div className={cn("grid gap-1 xl:grid-cols-1 xl:gap-2", isAdmin ? "grid-cols-6" : "grid-cols-5")}>
              <TabLink
                to="/"
                end
                label="Каталог"
                photoUrl={photoUrl}
                icon={(isActive) => (
                  <Home
                    className={cn("h-5 w-5", isActive ? "text-primary" : "text-muted-foreground")}
                    strokeWidth={2.2}
                  />
                )}
              />
              <TabLink
                to="/promos"
                label={"\u0410\u043a\u0446\u0438\u0438"}
                photoUrl={photoUrl}
                icon={(isActive) => (
                  <BadgePercent
                    className={cn("h-5 w-5", isActive ? "text-primary" : "text-muted-foreground")}
                    strokeWidth={2.2}
                  />
                )}
              />
              <TabLink
                to="/favorites"
                label="Избранное"
                badge={favoritesCount}
                photoUrl={photoUrl}
                icon={(isActive) => (
                  <Heart
                    className={cn("h-5 w-5", isActive ? "fill-primary text-primary" : "text-muted-foreground")}
                    strokeWidth={2.2}
                  />
                )}
              />
              <TabLink
                to="/cart"
                label="Корзина"
                badge={cartCount}
                photoUrl={photoUrl}
                icon={(isActive) => (
                  <ShoppingBag
                    className={cn("h-5 w-5", isActive ? "text-primary" : "text-muted-foreground")}
                    strokeWidth={2.2}
                  />
                )}
              />
              <TabLink
                to="/profile"
                label="Профиль"
                photoUrl={photoUrl}
                icon={(isActive, navPhotoUrl) =>
                  navPhotoUrl ? (
                    <span
                      className={cn(
                        "block h-6 w-6 overflow-hidden rounded-full border",
                        isActive ? "border-primary" : "border-border",
                      )}
                    >
                      <img
                        src={navPhotoUrl}
                        alt="Profile"
                        className="h-full w-full object-cover"
                      />
                    </span>
                  ) : (
                    <UserRound
                      className={cn("h-5 w-5", isActive ? "text-primary" : "text-muted-foreground")}
                      strokeWidth={2.2}
                    />
                  )
                }
              />
              {isAdmin ? (
                <TabLink
                  to="/admin"
                  label="Админка"
                  photoUrl={photoUrl}
                  icon={(isActive) => (
                    <ShieldCheck
                      className={cn("h-5 w-5", isActive ? "text-primary" : "text-muted-foreground")}
                      strokeWidth={2.2}
                    />
                  )}
                />
              ) : null}
            </div>
          </div>
        </nav>
      </div>
    </div>
  );
}
