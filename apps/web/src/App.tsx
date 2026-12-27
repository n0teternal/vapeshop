import { Navigate, Route, Routes } from "react-router-dom";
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
          <ApplicationContent />
        </AppStateProvider>
      </CustomerAuthProvider>
    </TelegramProvider>
  );
}
