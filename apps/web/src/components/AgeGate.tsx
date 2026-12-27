import { ShieldCheck } from "lucide-react";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";

export function AgeGate({ onConfirm }: { onConfirm: () => void }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-8">
      <Card className="w-full max-w-sm border-border/80 bg-card/95 shadow-2xl">
        <CardHeader className="items-center pb-3 text-center">
          <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <ShieldCheck className="h-6 w-6" aria-hidden="true" />
          </div>
          <CardTitle className="text-xl">Подтвердите возраст</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5 text-center">
          <p className="text-sm leading-relaxed text-muted-foreground">
            Каталог предназначен только для совершеннолетних. Подтвердите, что вам есть 18 лет.
          </p>
          <Button type="button" className="w-full" onClick={onConfirm}>
            Мне есть 18 лет
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
