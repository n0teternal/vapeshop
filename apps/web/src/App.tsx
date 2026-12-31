import { useEffect } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { CustomerAuthProvider, useCustomerAuth } from "./auth/CustomerAuthProvider";
import { Layout } from "./app/Layout";
import { AgeGate } from "./components/AgeGate";
import { ProductAnalyticsBootstrap } from "./components/ProductAnalyticsBootstrap";
import { ReferralBootstrap } from "./components/ReferralBootstrap";
import { WebsiteAuthGate } from "./components/WebsiteAuthGate";
import { AdminPage } from "./pages/AdminPage";
import { CartPage } from "./pages/CartPage";
import { CatalogPage } from "./pages/CatalogPage";
import { FavoritesPage } from "./pages/FavoritesPage";
import { OrdersPage } from "./pages/OrdersPage";
import { ProfilePage } from "./pages/ProfilePage";
import { ReferralPage } from "./pages/ReferralPage";
import { AppStateProvider, useAppState } from "./state/AppStateProvider";
import { TelegramProvider, useTelegram } from "./telegram/TelegramProvider";

function TelegramStartRoute() {
  const { isTelegram, webApp } = useTelegram();
  const location = useLocation();
  const navigate = useNavigate();
  const startParam = webApp.initDataUnsafe?.start_param;

  useEffect(() => {
    if (!isTelegram) return;

    if (startParam === "admin") {
      if (location.pathname !== "/admin") navigate("/admin", { replace: true });
      return;
    }

    const orderMatch = startParam?.match(/^order_([0-9a-f-]{36})$/i);
    if (
      !orderMatch ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        orderMatch[1],
      )
    ) {
      return;
    }

    const target = `/admin?orderId=${encodeURIComponent(orderMatch[1])}`;
    if (`${location.pathname}${location.search}` !== target) {
      navigate(target, { replace: true });
    }
  }, [isTelegram, location.pathname, location.search, navigate, startParam]);

  return null;
}

function ApplicationContent() {
  const { isTelegram } = useTelegram();
  const { status, user } = useCustomerAuth();
  const { state, dispatch } = useAppState();

  if (!isTelegram && status === "loading") {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background px-4 text-sm text-muted-foreground">
        Проверяем вход…
      </main>
    );
  }

  if (!isTelegram && !user && !import.meta.env.DEV) {
    return <WebsiteAuthGate />;
  }

  if (!state.isAdultConfirmed) {
    return <AgeGate onConfirm={() => dispatch({ type: "adult/confirm" })} />;
  }

  return (
    <>
      <ProductAnalyticsBootstrap />
      <ReferralBootstrap />
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<CatalogPage />} />
          <Route path="/promos" element={<CatalogPage mode="promos" />} />
          <Route path="/favorites" element={<FavoritesPage />} />
          <Route path="/cart" element={<CartPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="/referrals" element={<ReferralPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </>
  );
}

export default function App() {
  return (
    <TelegramProvider>
      <CustomerAuthProvider>
        <AppStateProvider>
          <TelegramStartRoute />
          <ApplicationContent />
        </AppStateProvider>
      </CustomerAuthProvider>
    </TelegramProvider>
  );
}
