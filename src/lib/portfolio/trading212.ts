import { isoDate } from "@/lib/format";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, t } from "@/db";
import { makeCipher } from "@/lib/crypto";
import { fxRate } from "@/lib/fx";
import type { Holding } from "./service";

const accounts = t.trading212Accounts;
const cipher = makeCipher("PORTFOLIO_ENCRYPTION_KEY");
const currency = z.string().regex(/^[A-Z]{3}$/);
const summary = z.object({
  currency,
  cash: z.object({ availableToTrade: z.number(), inPies: z.number(), reservedForOrders: z.number() }),
  investments: z.object({ currentValue: z.number() }),
});
const positions = z.array(z.object({
  instrument: z.object({ name: z.string(), ticker: z.string() }),
  quantity: z.number().positive(),
  walletImpact: z.object({ currency, currentValue: z.number(), totalCost: z.number() }),
}));

export class BrokerError extends Error {}

export async function download212(auth: string) {
  async function get(path: string) {
    const res = await fetch("https://live.trading212.com/api/v0/equity/" + path, {
      headers: { Authorization: "Basic " + auth }, redirect: "error", cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 401 || res.status === 403) throw new BrokerError("Zkontroluj API Key, API Secret a oprávnění ke čtení účtu a pozic.");
    if (res.status === 429) throw new BrokerError("Trading 212 omezuje počet požadavků. Zkus to za minutu.");
    if (!res.ok) throw new BrokerError("Trading 212 je dočasně nedostupné.");
    return res.json();
  }
  const [account, rows] = await Promise.all([get("account/summary").then(summary.parse), get("positions").then(positions.parse)]);
  if ((!rows.length && account.investments.currentValue > 0) || rows.some(p => p.walletImpact.currency !== account.currency)) {
    throw new BrokerError("Neúplná data z Trading 212. Zkus to později.");
  }
  const { availableToTrade, inPies, reservedForOrders } = account.cash;
  return {
    currency: account.currency,
    cash: availableToTrade + inPies + reservedForOrders,
    positions: rows.map(({ instrument, quantity, walletImpact }) => ({
      ...instrument, quantity, value: walletImpact.currentValue, cost: walletImpact.totalCost,
    })),
  };
}

export async function connect212(userId: string, key: string, secret: string) {
  if (!cipher.configured()) throw new BrokerError("Server nemá nastavené šifrování portfolia.");
  if (!key || !secret || key.includes(":") || key.length + secret.length > 2048) throw new BrokerError("Vyplň oba údaje.");
  const auth = Buffer.from(key + ":" + secret).toString("base64");
  const snapshot = await download212(auth);
  await db.insert(accounts).values({ userId, credentials: cipher.encrypt(JSON.stringify({ userId, auth })), snapshot, syncedAt: new Date() });
}

type Snapshot = typeof accounts.$inferSelect["snapshot"];

export function withPreviousPrices(snapshot: Snapshot, old: Snapshot, sameDay: boolean) {
  if (old.currency !== snapshot.currency) return snapshot;
  const previous = new Map(old.positions.map(p => [p.ticker, sameDay ? p.previousPrice : p.value / p.quantity]));
  return { ...snapshot, positions: snapshot.positions.map(p => ({ ...p, previousPrice: previous.get(p.ticker) })) };
}

export async function sync212(userId: string, auto = false) {
  const [row] = await db.select().from(accounts).where(eq(accounts.userId, userId));
  if (!row || (auto && Date.now() - row.syncedAt.getTime() < 15 * 60_000)) return;
  // A disconnect or a newer sync must win over an in-flight request.
  const current = and(eq(accounts.userId, userId), eq(accounts.syncedAt, row.syncedAt), eq(accounts.credentials, row.credentials));
  try {
    const data = JSON.parse(cipher.decrypt(row.credentials));
    if (data.userId !== userId) throw new Error();
    const fresh = await download212(data.auth);
    const syncedAt = new Date();
    const snapshot = withPreviousPrices(fresh, row.snapshot, isoDate(row.syncedAt) === isoDate(syncedAt));
    await db.update(accounts).set({ snapshot, syncedAt, failed: false }).where(current);
  } catch (e) {
    await db.update(accounts).set({ failed: true }).where(current);
    throw e instanceof BrokerError ? e : new BrokerError("Synchronizace Trading 212 selhala.");
  }
}

export async function read212(userId: string) {
  const [row] = await db.select({ snapshot: accounts.snapshot, syncedAt: accounts.syncedAt, failed: accounts.failed })
    .from(accounts).where(eq(accounts.userId, userId));
  if (!row) return null;
  const { currency, cash, positions } = row.snapshot;
  const fx = await fxRate(currency).catch(() => 0);
  const at = row.syncedAt.toISOString();
  const items = positions.map(p => ({ ...p, cash: false }));
  if (cash) items.push({ ticker: "cash", name: "Hotovost", quantity: 1, cost: cash, value: cash, cash: true });
  const holdings = items.map((p): Holding => {
    const prevPrice = isoDate(row.syncedAt) === isoDate() ? p.previousPrice ?? null : null;
    const dayChange = prevPrice === null ? 0 : p.value - prevPrice * p.quantity;
    return {
      id: "212:" + p.ticker, name: p.name, symbol: p.cash ? null : p.ticker, currency,
      class: p.cash ? "cash" : /\bETF\b/i.test(p.name) ? "etf" : "stock",
      priceSource: "manual", manual: p.cash, externalId: null, targetPct: null, archived: false,
      notes: null, createdAt: at, lastPriceAt: at, lastPrice: p.value / p.quantity,
      quantity: p.quantity, avgCost: p.cost / p.quantity, invested: p.cost, value: p.value,
      unrealized: p.value - p.cost, plPct: p.cost ? (p.value - p.cost) / p.cost * 100 : 0,
      fx, fxMissing: !fx, valueCzk: p.value * fx, investedCzk: p.cost * fx, unrealizedCzk: (p.value - p.cost) * fx,
      realized: 0, dividends: 0, withdrawn: 0, fees: 0, lastValuationDate: null,
      realizedCzk: 0, dividendsCzk: 0, prevPrice, dayChangeCzk: dayChange * fx,
      dayChangePct: prevPrice ? 100 * dayChange / (prevPrice * p.quantity) : 0, weightPct: 0, sparkline: [],
    };
  });
  return { holdings, syncedAt: at, failed: row.failed };
}
