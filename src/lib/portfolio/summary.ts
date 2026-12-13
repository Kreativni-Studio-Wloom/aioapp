import { getPortfolioOverview } from "./service";

export type PortfolioSummary = {
  totalCzk: number;
  dayChangeCzk: number;
  dayChangePct: number;
  investedCzk: number;
  unrealizedCzk: number;
  liabilitiesCzk: number;
  netWorthCzk: number;
  unrealizedPct: number;
  realizedCzk: number;
  dividendsCzk: number;
  allocation: { class: string; label: string; valueCzk: number; pct: number }[];
  holdings: {
    id: string;
    name: string;
    symbol: string | null;
    valueCzk: number;
    dayChangePct: number;
    plPct: number;
    unrealizedCzk: number;
    weightPct: number;
    sparkline: number[];
  }[];
};

/** Compact portfolio numbers for the home dashboard (CZK). */
export async function getPortfolioSummary(userId: string): Promise<PortfolioSummary> {
  const o = await getPortfolioOverview(userId);
  return {
    totalCzk: o.totalCzk,
    dayChangeCzk: o.dayChangeCzk,
    dayChangePct: o.dayChangePct,
    investedCzk: o.investedCzk,
    unrealizedCzk: o.unrealizedCzk,
    liabilitiesCzk: o.liabilitiesCzk,
    netWorthCzk: o.netWorthCzk,
    unrealizedPct: o.unrealizedPct,
    realizedCzk: o.realizedCzk,
    dividendsCzk: o.dividendsCzk,
    allocation: o.allocation.map((a) => ({ class: a.class, label: a.label, valueCzk: a.valueCzk, pct: a.pct })),
    holdings: o.holdings.map((h) => ({
      id: h.id,
      name: h.name,
      symbol: h.symbol ?? null,
      valueCzk: h.valueCzk,
      dayChangePct: h.dayChangePct,
      plPct: h.plPct,
      unrealizedCzk: h.unrealizedCzk,
      weightPct: h.weightPct,
      sparkline: h.sparkline.slice(-30),
    })),
  };
}
