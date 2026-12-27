import { ExternalLink, ShoppingBag } from "lucide-react";
import { TELEGRAM_BOT_URL } from "../config";
import { PasswordAuthCard } from "./PasswordAuthCard";
import { Button } from "./ui/button";

export function WebsiteAuthGate() {
  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-y-auto bg-background px-4 py-8">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[34rem] bg-[radial-gradient(ellipse_at_top,rgba(0,160,255,0.12),transparent_65%)]" />
      <div className="relative z-10 w-full max-w-sm space-y-5">
        <div className="px-2 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <ShoppingBag className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight">Откройте приложение</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Войдите в аккаунт или откройте Mini App через Telegram-бота. Каталог доступен после входа.
          </p>
        </div>

        {TELEGRAM_BOT_URL ? (
          <Button asChild size="lg" variant="outline" className="w-full">
            <a href={TELEGRAM_BOT_URL} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              Открыть в Telegram
            </a>
          </Button>
        ) : null}

        <PasswordAuthCard />
      </div>
    </main>
  );
}
