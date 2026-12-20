import test from "node:test";
import assert from "node:assert/strict";
import { candidates212, download212, withPreviousPrices } from "./trading212";

test("Trading 212 uses account currency, includes reserved cash and does not add pie shares twice", async t => {
  const account = { currency: "CZK", cash: { availableToTrade: 50, inPies: 10, reservedForOrders: 5 }, investments: { currentValue: 120 } };
  const position = { instrument: { ticker: "A_US_EQ", name: "A", currency: "USD" }, quantity: 0.5, quantityInPies: 0.2,
    walletImpact: { currency: "CZK", currentValue: 120, totalCost: 100 } };
  let rows = [position];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get("authorization"), "Basic test");
    assert.equal(init.method ?? "GET", "GET");
    assert.match(url, /^https:\/\/live\.trading212\.com\/api\/v0\/equity\/(positions|account\/summary)$/);
    return Response.json(url.endsWith("positions") ? rows : account);
  });
  assert.deepEqual(await download212("test"), { currency: "CZK", cash: 65,
    positions: [{ ticker: "A_US_EQ", name: "A", quantity: 0.5, value: 120, cost: 100 }] });
  rows = [];
  await assert.rejects(download212("test"), /Neúplná/);
  account.investments.currentValue = 0;
  assert.deepEqual((await download212("test")).positions, []);
});

test("Trading 212 rejects expired credentials and rate limits without returning response bodies", async t => {
  let status = 401;
  t.mock.method(globalThis, "fetch", async () => new Response("private", { status }));
  await assert.rejects(download212("test"), /Zkontroluj/);
  status = 429;
  await assert.rejects(download212("test"), /minutu/);
});

test("intraday refreshes keep the previous day's unit price after a buy", () => {
  const snapshot = (quantity: number, value: number) => ({
    currency: "CZK", cash: 0, positions: [{ ticker: "A", name: "A", quantity, value, cost: 50 }],
  });
  const morning = withPreviousPrices(snapshot(2, 220), snapshot(1, 100), false);
  const evening = withPreviousPrices(snapshot(3, 360), morning, true);
  assert.equal(evening.positions[0].previousPrice, 100);
});

test("pairing suggests common listings, prefers ISIN and keeps cash separate", () => {
  const local = { id: "local", class: "etf" as const, name: "Fund", symbol: "VWCE.DE", externalId: null, currency: "EUR", value: 100, quantity: 1 };
  const position = { ticker: "VWCEd_EQ", name: "Fund", isin: "IE00BK5BQT80", value: 100, quantity: 1, cost: 90 };
  const snapshot = { currency: "EUR", cash: 20, positions: [position, { ...position, ticker: "AAPL_US_EQ", isin: "US0378331005" }] };
  assert.deepEqual(candidates212(local, snapshot), ["VWCEd_EQ"]);
  assert.deepEqual(candidates212({ ...local, symbol: "aapl" }, snapshot), ["AAPL_US_EQ"]);
  assert.deepEqual(candidates212({ ...local, externalId: "US0378331005" }, snapshot), ["AAPL_US_EQ"]);
  assert.deepEqual(candidates212({ ...local, symbol: "MSFT" }, snapshot), []);
  assert.deepEqual(candidates212({ ...local, class: "cash" }, snapshot), ["cash"]);
  assert.deepEqual(candidates212({ ...local, class: "cash", currency: "USD" }, snapshot), []);
});
