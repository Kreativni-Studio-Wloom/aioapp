"use client";

import { useState, useTransition } from "react";
import { Button, Input, Select } from "@/components/ui";
import type { PortfolioOverview } from "@/lib/portfolio/service";
import { money, num } from "@/lib/format";
import { brokerAction, previewBrokerAction } from "../portfolio/actions";

export function BrokerPanel({ broker }: Pick<PortfolioOverview, "broker">) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<NonNullable<Awaited<ReturnType<typeof previewBrokerAction>>["data"]> | null>(null);
  const [choices, setChoices] = useState<Record<string, string>>({});
  function load(form?: FormData) {
    start(async () => {
      const result = await previewBrokerAction(form);
      if (!result.data) return setError(result.error);
      setError(null);
      setPreview(result.data);
      setChoices(Object.fromEntries(result.data.assets.map(a => [a.id, a.linked ?? (!broker && a.matches.length ? "?" : "")])));
    });
  }
  function run(mode: "sync" | "confirm" | "disconnect") {
    start(async () => {
      const message = await brokerAction(mode, preview?.token, choices);
      setError(message);
      if (!message) setPreview(null);
    });
  }

  return (
    <section className="text-sm">
      {preview ? (
        <div className="space-y-4">
          <div>
            <strong>Trading 212 · náhled před uložením</strong>
            <p className="mt-1 text-muted">Z účtu se načtou všechny otevřené pozice a hotovost. U každého původního záznamu vyber, jestli patří k Trading 212. Pozice od jiných brokerů ponech samostatně.</p>
          </div>
          <details open>
            <summary className="cursor-pointer font-medium">Z Trading 212 ({preview.positions.length} pozic)</summary>
            <div className="mt-2 max-h-60 overflow-y-auto divide-y divide-line">
              {preview.positions.map(p => (
                <div key={p.ticker} className="flex items-center justify-between gap-3 py-2">
                  <div>{p.name}<div className="text-xs text-muted">{p.ticker} · {num(p.quantity, 8)} ks {p.isin && `· ${p.isin}`}</div></div>
                  <span className="num shrink-0">{money(p.value, preview.currency)}</span>
                </div>
              ))}
              <div className="flex justify-between py-2">Hotovost <span>{money(preview.cash, preview.currency)}</span></div>
            </div>
          </details>
          {!!preview.assets.length && (
            <div>
              <strong>Stávající portfolio · možné shody ({preview.assets.filter(a => a.matches.length).length})</strong>
              <p className="mt-1 text-muted">Spárováním vyřadíš z hodnoty portfolia celý původní záznam. Transakce zůstanou uložené. Pokud máš v jednom záznamu více brokerů, nejdřív ho rozděl.</p>
              {[...preview.assets].sort((a,b) => Number(!!b.matches.length) - Number(!!a.matches.length)).map(a => {
                const options = a.class === "cash"
                  ? (preview.cash ? [{ ticker: "cash", name: "Hotovost", quantity: 0, value: preview.cash }] : [])
                  : preview.positions;
                if (!options.length && !a.linked) return null;
                const current = choices[a.id];
                const matches = options.filter(p => a.matches.includes(p.ticker));
                return (
                  <label key={a.id} className="block border-b border-line py-3">
                    <span className="font-medium">{a.name} {a.symbol}</span>
                    <span className="ml-2 text-muted">{a.quantity > 0 && a.class !== "cash" && `${num(a.quantity, 8)} ks · `}{money(a.value, a.currency)}</span>
                    {matches.map(p => (
                      <span key={p.ticker} className="mt-1 block text-xs text-muted">
                        Možná shoda · {p.ticker === "cash" ? "Hotovost" : `${p.ticker} · ${num(p.quantity, 8)} ks`} · {money(p.value, preview.currency)}
                      </span>
                    ))}
                    <Select className="mt-2" value={current} disabled={pending} onChange={e => setChoices({ ...choices, [a.id]: e.target.value })}>
                      {current === "?" && <option disabled value="?">Vyber, kam pozice patří</option>}
                      <option value="">Ponechat samostatně</option>
                      {a.linked && !options.some(p => p.ticker === a.linked) && <option value={a.linked}>Ponechat spárované · {a.linked} (uzavřeno)</option>}
                      {[...matches, ...options.filter(p => !a.matches.includes(p.ticker))].map(p =>
                        <option key={p.ticker} value={p.ticker}>Převzít z Trading 212 · {p.name} {p.ticker !== "cash" && p.ticker}</option>
                      )}
                    </Select>
                    {!current && matches.length > 0 && <span className="text-xs text-muted">Obě hodnoty se započítají.</span>}
                  </label>
                );
              })}
            </div>
          )}
          <p>Spárováno {Object.values(choices).filter(v => v && v !== "?").length} · Zbývá rozhodnout {Object.values(choices).filter(v => v === "?").length}</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={pending || Object.values(choices).includes("?")} onClick={() => run("confirm")}>{broker ? "Uložit párování" : "Potvrdit a připojit"}</Button>
            <Button variant="ghost" disabled={pending} onClick={() => { setPreview(null); setError(null); }}>Zrušit</Button>
          </div>
        </div>
      ) : broker ? (
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-auto">
            <strong>Trading 212</strong>
            <p className="text-xs text-muted">Aktualizováno {new Date(broker.syncedAt).toLocaleString("cs-CZ", { timeZone: "Europe/Prague" })}</p>
          </div>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => load()}>Upravit párování</Button>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => run("sync")}>Synchronizovat</Button>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => {
            if (confirm("Odpojit Trading 212 a odebrat jeho pozice a hotovost z přehledu? Původní spárované záznamy se znovu započítají. Historie čistého jmění zůstane.")) run("disconnect");
          }}>Odpojit</Button>
        </div>
      ) : (
        <details>
          <summary className="cursor-pointer font-medium">Připojit Trading 212 přes API</summary>
          <form className="mt-3 grid max-w-xl gap-3" onSubmit={e => {
            e.preventDefault();
            load(new FormData(e.currentTarget));
          }}>
            <p className="text-muted">V Trading 212 otevři Nastavení → API (Beta). Pro živý účet vytvoř klíč jen pro čtení účtu a pozic. Oba údaje uložíme šifrovaně.</p>
            <p className="text-muted">Otevřené pozice a hotovost načteme denně a při otevření portfolia po 15 minutách. Historii obchodů nestahujeme. Před připojením zkontroluješ možné shody se stávajícím portfoliem.</p>
            <label>API Key<Input name="key" type="password" autoComplete="new-password" required /></label>
            <label>API Secret<Input name="secret" type="password" autoComplete="new-password" required /></label>
            <Button type="submit" disabled={pending}>Načíst náhled</Button>
          </form>
        </details>
      )}
      {pending ? <p role="status">Načítám…</p> : (error || broker?.failed) && <p className="mt-2 text-neg" role="alert">{error ?? "Poslední synchronizace selhala."} {broker && "Zobrazuji poslední uložená data."}</p>}
    </section>
  );
}
