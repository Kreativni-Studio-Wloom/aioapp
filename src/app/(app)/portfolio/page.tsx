import Link from "next/link";
import { after } from "next/server";
import { Card, Empty, PageHeader, SectionTitle, Stat } from "@/components/ui";
import { AnimatedNumber } from "@/components/ui/client";
import { requireUser } from "@/lib/auth";
import { isoDate, money, pct } from "@/lib/format";
import { getNetWorthHistory, getPortfolioOverview, pricesStale, storeNetWorthSnapshot } from "@/lib/portfolio/service";
import { NetWorthChart } from "./charts";
import { AddAssetButton, BrokerSync, Collapsible, LiabilitiesSection, RefreshButton } from "./overview-client";
import { AllocationBars, HoldingCard, PlText, RebalanceList } from "./parts";

export default async function PortfolioPage() {
  const user = await requireUser();
  // never wait for price providers: show the stored prices (dated in the header) right away; when they
  // are stale the refresh button starts a refresh on its own and the page updates when it lands
  const [stale, overview, stored] = await Promise.all([
    pricesStale(user.id).catch(() => false),
    getPortfolioOverview(user.id),
    getNetWorthHistory(user.id, 3650),
  ]);
  // today's net worth from the values just computed; saved after the response, shown in the chart now
  let history = stored;
  if ((overview.holdings.length || overview.liabilities.length) && !overview.fxMissing.length) {
    const today = { date: isoDate(), assetsCzk: overview.totalCzk, liabilitiesCzk: overview.liabilitiesCzk, netCzk: overview.netWorthCzk };
    history = [...stored.filter((p) => p.date !== today.date), today];
    after(() => storeNetWorthSnapshot(user.id, today).catch((e) => console.error("snapshotNetWorth", e)));
  }
  const o = overview;
  const hasAssets = o.holdings.length > 0;

  return (
    <>
      <PageHeader
        title="Portfolio"
        subtitle={o.pricesAsOf ? `Ceny k ${new Date(o.pricesAsOf).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}` : undefined}
        action={
          <>
            {o.holdings.some(h => !h.id.startsWith("212:")) && <RefreshButton asOf={o.pricesAsOf} auto={stale} />}
            <AddAssetButton />
          </>
        }
      />

      {o.broker && <BrokerSync {...o.broker} />}

      {o.linked.length > 0 && (
        <Collapsible title={`Původní záznamy Trading 212 (${o.linked.length})`}>
          <p className="text-sm text-muted">Tyto pozice se do hodnoty portfolia už nepočítají. Párování upravíš v Nastavení.</p>
          {o.linked.map(h => <HoldingCard key={h.id} h={h} />)}
        </Collapsible>
      )}

      {!hasAssets && !o.liabilities.length ? (
        <Empty title="Zatím žádná aktiva" action={<AddAssetButton label="Přidat první aktivum" />}>
          Přidej akcie, ETF, krypto, hotovost nebo nemovitosti – ceny se aktualizují automaticky a čisté jmění se ukládá každý den.
          <div className="mt-3">
            <Link href="/portfolio/import" className="underline underline-offset-4 hover:text-fg">
              nebo importuj CSV
            </Link>
          </div>
        </Empty>
      ) : (
        <>
          <Card className="p-5 md:p-6">
            <div className="text-xs text-muted">Čisté jmění</div>
            <div className="mt-1 text-4xl font-semibold tracking-tight md:text-5xl">
              <AnimatedNumber value={o.netWorthCzk} preset="money" />
            </div>
            <div className="mt-1 text-sm text-muted">
              Aktiva <span className="num text-fg-soft">{money(o.totalCzk)}</span>
              {o.liabilitiesCzk > 0 && (
                <>
                  {" "}
                  · Závazky <span className="num text-fg-soft">−{money(o.liabilitiesCzk)}</span>
                </>
              )}
            </div>
            {o.fxMissing.length > 0 && (
              <p className="mt-2 text-xs text-muted">
                Chybí kurz {o.fxMissing.join(", ")} – tato aktiva nejsou v součtech započtena a dnešní snapshot se neuloží.
              </p>
            )}
            <div className="mt-5">
              <NetWorthChart data={history} />
            </div>
          </Card>

          {hasAssets && (
            <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
              <Card>
                <Stat label="Hodnota portfolia" value={money(o.totalCzk)} />
              </Card>
              <Card>
                <Stat label="Dnes" value={<PlText value={o.dayChangeCzk} />} sub={pct(o.dayChangePct, 2, true)} />
              </Card>
              <Card>
                <Stat label="Investováno" value={money(o.investedCzk)} sub={o.dividendsCzk > 0 ? `Dividendy ${money(o.dividendsCzk)}` : undefined} />
              </Card>
              <Card>
                <Stat
                  label="Nerealizovaný zisk"
                  value={<PlText value={o.unrealizedCzk} />}
                  sub={`${pct(o.unrealizedPct, 1, true)}${o.realizedCzk ? ` · realiz. ${money(o.realizedCzk, "CZK", { sign: true })}` : ""}`}
                />
              </Card>
            </div>
          )}

          {hasAssets && (
            <>
              <SectionTitle>Aktiva</SectionTitle>
              <div className="grid gap-2">
                {o.holdings.map((h) => (
                  <HoldingCard key={h.id} h={h} />
                ))}
              </div>
              {o.archived.length > 0 && (
                <Collapsible title={`Archivované (${o.archived.length})`}>
                  {o.archived.map((h) => (
                    <HoldingCard key={h.id} h={h} />
                  ))}
                </Collapsible>
              )}
            </>
          )}

          {o.allocation.length > 0 && (
            <div className="mt-8 grid gap-3 md:grid-cols-2">
              <div>
                <SectionTitle className="mt-0">Alokace</SectionTitle>
                <Card>
                  <AllocationBars rows={o.allocation} />
                </Card>
              </div>
              <div>
                <SectionTitle className="mt-0">Cílová alokace</SectionTitle>
                <Card>
                  {o.rebalance.length ? (
                    <RebalanceList rows={o.rebalance} />
                  ) : (
                    <p className="text-sm text-muted">Nastav u aktiv cílové procento a uvidíš, co dokoupit nebo prodat při odchylce nad 5 p. b.</p>
                  )}
                </Card>
              </div>
            </div>
          )}

          <SectionTitle>Závazky</SectionTitle>
          <LiabilitiesSection items={o.liabilities} />

          <div className="mt-8 text-center">
            <Link href="/portfolio/import" className="text-sm text-muted underline-offset-4 hover:text-fg hover:underline">
              Import transakcí z CSV
            </Link>
          </div>
        </>
      )}
    </>
  );
}
