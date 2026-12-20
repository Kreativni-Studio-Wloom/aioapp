"use client";

import { useEffect, useState, useTransition } from "react";
import { Button, Input } from "@/components/ui";
import type { PortfolioOverview } from "@/lib/portfolio/service";
import { brokerAction } from "./actions";

export function BrokerPanel({ broker }: Pick<PortfolioOverview, "broker">) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const syncedAt = broker?.syncedAt;
  useEffect(() => {
    if (!syncedAt || Date.now() - Date.parse(syncedAt) < 900000) return;
    start(async () => setError(await brokerAction("auto")));
  }, [syncedAt]);

  function run(mode: "sync" | "connect" | "disconnect", form?: FormData) {
    start(async () => setError(await brokerAction(mode, form)));
  }

  return (
    <section className="mb-4 rounded-2xl border border-line p-4 text-sm">
      {broker ? (
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-auto">
            <strong>Trading 212</strong>
            <p className="text-xs text-muted">Aktualizováno {new Date(broker.syncedAt).toLocaleString("cs-CZ", { timeZone: "Europe/Prague" })}</p>
          </div>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => run("sync")}>Synchronizovat</Button>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => {
            if (confirm("Odpojit Trading 212 a odebrat jeho pozice a hotovost z přehledu? Historie čistého jmění zůstane.")) run("disconnect");
          }}>Odpojit</Button>
        </div>
      ) : (
        <details>
          <summary className="cursor-pointer font-medium">Připojit Trading 212 přes API</summary>
          <form className="mt-3 grid max-w-xl gap-3" onSubmit={e => {
            e.preventDefault();
            run("connect", new FormData(e.currentTarget));
          }}>
            <p className="text-muted">V Trading 212 otevři Nastavení → API (Beta). Pro živý účet vytvoř klíč jen pro čtení účtu a pozic. Oba údaje uložíme šifrovaně.</p>
            <p className="text-muted">Otevřené pozice a hotovost načteme denně a při otevření portfolia po 15 minutách. Historii obchodů nestahujeme. Stejná aktiva zadaná ručně nebo přes CSV se započítají dvakrát.</p>
            <label>API Key<Input name="key" type="password" autoComplete="new-password" required /></label>
            <label>API Secret<Input name="secret" type="password" autoComplete="new-password" required /></label>
            <Button type="submit" disabled={pending}>Připojit a načíst portfolio</Button>
          </form>
        </details>
      )}
      {pending ? <p role="status">Synchronizuji…</p> : (error || broker?.failed) && <p className="mt-2 text-neg" role="alert">{error ?? "Poslední synchronizace selhala."} {broker && "Zobrazuji poslední uložená data."}</p>}
    </section>
  );
}
