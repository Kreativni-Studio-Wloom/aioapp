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
  instrument: z.object({ name: z.string(), ticker: z.string(), isin: z.string().nullish().transform(v => v ?? undefined) }),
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
  const current = and(eq(accounts.userId, userId), eq(accounts.syncedAt, row.syncedAt), eq(accounts.credentials, row.credentials), eq(accounts.snapshot, row.snapshot));
  try {
    const data = JSON.parse(cipher.decrypt(row.credentials));
    if (data.userId !== userId) throw new Error();
    const fresh = await download212(data.auth);
    const syncedAt = new Date();
    const snapshot = { ...withPreviousPrices(fresh, row.snapshot, isoDate(row.syncedAt) === isoDate(syncedAt)), links: row.snapshot.links };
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
  return { holdings, links: row.snapshot.links ?? {}, syncedAt: at, failed: row.failed };
}

type Local = Pick<Holding, "id" | "class" | "currency" | "name" | "symbol" | "externalId" | "value" | "quantity">;

export function candidates212(asset: Local, snapshot: Snapshot) {
  if (asset.class === "cash") return snapshot.cash && asset.currency === snapshot.currency ? ["cash"] : [];
  const ids = [asset.symbol, asset.externalId].map(s => s?.trim().toUpperCase()).filter(Boolean);
  const isin = ids.find(s => s && /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(s));
  return snapshot.positions.filter(p => {
    if (isin && p.isin) return isin === p.isin.toUpperCase();
    const raw = p.ticker.toUpperCase();
    // European tickers may carry a lowercase exchange suffix, e.g. VWCEd_EQ.
    const base = p.ticker.split("_")[0].replace(/(?<=[A-Z0-9])[a-z]$/, "").toUpperCase();
    return ids.some(id => id === raw || id === base || id?.replace(/\.[A-Z]{1,3}$/, "") === base);
  }).map(p => p.ticker);
}

type Draft = {
  userId: string; created: number; auth?: string; snapshot: Snapshot;
  locals: Local[];
};

export async function preview212(userId: string, locals: Local[], form?: FormData) {
  if (!cipher.configured()) throw new BrokerError("Server nemá nastavené šifrování portfolia.");
  let auth: string | undefined;
  let snapshot: Snapshot;
  let created: number;
  if (form) {
    const key = String(form.get("key") ?? "").trim();
    const secret = String(form.get("secret") ?? "").trim();
    if (!key || !secret || key.includes(":") || key.length + secret.length > 2048) throw new BrokerError("Vyplň oba údaje.");
    auth = Buffer.from(key + ":" + secret).toString("base64");
    snapshot = await download212(auth);
    created = Date.now();
  } else {
    const [row] = await db.select({ snapshot: accounts.snapshot, syncedAt: accounts.syncedAt })
      .from(accounts).where(eq(accounts.userId, userId));
    if (!row) throw new BrokerError("Účet už není připojený.");
    snapshot = row.snapshot;
    created = row.syncedAt.getTime();
  }
  const assets = locals.filter(a => ["stock", "etf", "bond", "commodity", "other", "cash"].includes(a.class))
    .map(({ id, name, symbol, externalId, currency, quantity, value, class: cls }) =>
      ({ id, name, symbol, externalId, currency, quantity, value, class: cls }));
  const draft: Draft = { userId, created, auth, snapshot, locals: assets };
  return {
    token: cipher.encrypt(JSON.stringify(draft)),
    currency: snapshot.currency, cash: snapshot.cash, positions: snapshot.positions,
    assets: assets.map(a => ({ ...a, matches: candidates212(a, snapshot), linked: snapshot.links?.[a.id] })),
  };
}

export async function confirm212(userId: string, token: string, selected: Record<string, string>) {
  const draft: Draft = JSON.parse(cipher.decrypt(token));
  if (draft.userId !== userId || !draft.locals || (draft.auth && Date.now() - draft.created > 15 * 60_000)) {
    throw new BrokerError("Náhled vypršel. Načti ho znovu.");
  }
  const { snapshot, auth, created } = draft;
  const links: Record<string, string> = {};
  const tickers = new Set(snapshot.positions.map(p => p.ticker));
  for (const asset of draft.locals) {
    const ticker = selected[asset.id];
    if (ticker === undefined || ticker === "?") throw new BrokerError("Dokonči výběr u všech pozic.");
    if (!ticker) continue;
    const valid = asset.class === "cash" ? ticker === "cash" && snapshot.cash !== 0 : tickers.has(ticker);
    if (!valid && snapshot.links?.[asset.id] !== ticker) throw new BrokerError("Neplatná pozice.");
    links[asset.id] = ticker;
  }
  const syncedAt = new Date(created);
  if (auth) {
    await db.insert(accounts).values({ userId, credentials: cipher.encrypt(JSON.stringify({ userId, auth })), snapshot: { ...snapshot, links }, syncedAt });
  } else {
    const [updated] = await db.update(accounts).set({ snapshot: { ...snapshot, links } })
      .where(and(eq(accounts.userId, userId), eq(accounts.syncedAt, syncedAt), eq(accounts.snapshot, snapshot))).returning({ id: accounts.userId });
    if (!updated) throw new BrokerError("Portfolio se mezitím změnilo. Načti náhled znovu.");
  }
}
