/**
 * Tests of the mailbox rules: no e-mail may get lost between mailboxes or land in the wrong one, and
 * the Gmail queries must select exactly what the plain functions say (a small evaluator of the
 * Gmail query syntax used here checks the queries against the same messages).
 *
 * Run: npm test
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { countsAsUnread, mailboxQuery, messageInMailbox, threadMailboxes, unreadQuery, type MsgAddrs } from "./mailbox-rules";

const GMAIL = "grigar.adam@gmail.com";
const CHACHA = "info@chachamatcha.cz";
const NOMU = "info@drinknomu.cz";
const RAJ = "projekty@rajmazlicku.eu";
const IDS = [
  { email: CHACHA, isPrimary: false },
  { email: NOMU, isPrimary: false },
  { email: RAJ, isPrimary: false },
  { email: GMAIL, isPrimary: true },
];
const box = (e: string) => IDS.find((i) => i.email === e)!;
const CUSTOMER = "zakaznik@seznam.cz";

const msg = (p: Partial<MsgAddrs> & { from: string }): MsgAddrs => ({ to: [], cc: [], bcc: [], deliveredTo: [], ...p });
const boxesOf = (m: MsgAddrs) => threadMailboxes([m], IDS);

/* ───────────── a tiny evaluator of the Gmail query subset built by mailbox-rules ───────────── */

type Unread = { unread: boolean };
type Node = { op: "and" | "or"; items: Node[] } | { op: "not"; item: Node } | { op: "term"; key: string; value: string };

function parse(q: string): Node {
  const tokens = q.match(/[{}()]|-?[a-z]+:[^\s{}()]+|-(?=[{(])/g) ?? [];
  let i = 0;
  const seq = (end?: string): Node[] => {
    const out: Node[] = [];
    while (i < tokens.length && tokens[i] !== end) out.push(one());
    if (end) {
      assert.equal(tokens[i], end, `missing ${end} in ${q}`);
      i++;
    }
    return out;
  };
  const one = (): Node => {
    const t = tokens[i++];
    if (t === "-") return { op: "not", item: one() };
    if (t === "{") return { op: "or", items: seq("}") };
    if (t === "(") return { op: "and", items: seq(")") };
    const neg = t.startsWith("-");
    const [key, ...rest] = (neg ? t.slice(1) : t).split(":");
    const term: Node = { op: "term", key, value: rest.join(":") };
    return neg ? { op: "not", item: term } : term;
  };
  const items = seq();
  assert.equal(tokens.join("").replace(/\s/g, ""), q.replace(/\s/g, ""), `query has parts the test parser does not know: ${q}`);
  return { op: "and", items };
}

function evaluate(n: Node, m: MsgAddrs & Partial<Unread>): boolean {
  const has = (list: string[] | undefined, v: string) => (list ?? []).some((a) => a.toLowerCase() === v.toLowerCase());
  switch (n.op) {
    case "and":
      return n.items.every((x) => evaluate(x, m));
    case "or":
      return n.items.some((x) => evaluate(x, m));
    case "not":
      return !evaluate(n.item, m);
    case "term":
      switch (n.key) {
        case "from":
          return m.from.toLowerCase() === n.value.toLowerCase();
        case "to":
          return has(m.to, n.value);
        case "cc":
          return has(m.cc, n.value);
        case "bcc":
          return has(m.bcc, n.value);
        case "deliveredto":
          return has(m.deliveredTo, n.value);
        case "is":
          assert.equal(n.value, "unread");
          return !!m.unread;
      }
      throw new Error(`unknown operator ${n.key}`);
  }
}

const matches = (q: string, m: MsgAddrs & Partial<Unread>) => evaluate(parse(q), m);

/* ───────────────────────────── cases from real life ───────────────────────────── */

describe("which mailbox an e-mail belongs to", () => {
  it("mail from Ráj mazlíčků to the Gmail address shows under the Gmail address (and Ráj, which sent it)", () => {
    const m = msg({ from: RAJ, to: [GMAIL], deliveredTo: [GMAIL] });
    assert.ok(boxesOf(m).includes(GMAIL), "must show under grigar.adam@gmail.com");
    assert.ok(boxesOf(m).includes(RAJ));
    assert.ok(!boxesOf(m).includes(CHACHA) && !boxesOf(m).includes(NOMU));
  });

  it("mail from the Gmail address to an alias shows under both", () => {
    const m = msg({ from: GMAIL, to: [NOMU], deliveredTo: [NOMU, GMAIL] });
    assert.deepEqual(boxesOf(m), [NOMU, GMAIL]);
  });

  it("customer mail forwarded from an alias belongs to the alias only (Gmail is just the forwarding target)", () => {
    for (const alias of [CHACHA, NOMU, RAJ]) {
      const m = msg({ from: CUSTOMER, to: [alias], deliveredTo: [alias, GMAIL] });
      assert.deepEqual(boxesOf(m), [alias]);
    }
  });

  it("forwarded mail known only from Delivered-To / X-Forwarded-To still belongs to the alias", () => {
    const m = msg({ from: CUSTOMER, to: ["seznam-list@firma.cz"], deliveredTo: [RAJ, GMAIL] });
    assert.deepEqual(boxesOf(m), [RAJ]);
  });

  it("customer mail to the Gmail address belongs to Gmail only", () => {
    const m = msg({ from: CUSTOMER, to: [GMAIL], deliveredTo: [GMAIL] });
    assert.deepEqual(boxesOf(m), [GMAIL]);
  });

  it("newsletters and lists that name none of my addresses fall to Gmail (never lost)", () => {
    assert.deepEqual(boxesOf(msg({ from: "news@shop.cz", to: ["undisclosed-recipients:;"], deliveredTo: [GMAIL] })), [GMAIL]);
    assert.deepEqual(boxesOf(msg({ from: "news@shop.cz" })), [GMAIL]);
  });

  it("mail to an alias and the Gmail address explicitly shows under both", () => {
    const m = msg({ from: CUSTOMER, to: [CHACHA, GMAIL], deliveredTo: [CHACHA, GMAIL] });
    assert.deepEqual(boxesOf(m), [CHACHA, GMAIL]);
  });

  it("Bcc to the Gmail address counts", () => {
    const m = msg({ from: NOMU, to: [CUSTOMER], bcc: [GMAIL] });
    assert.deepEqual(boxesOf(m), [NOMU, GMAIL]);
  });

  it("addresses are compared without case", () => {
    const m = msg({ from: CUSTOMER, to: ["Projekty@RajMazlicku.eu"], deliveredTo: [GMAIL] });
    assert.deepEqual(boxesOf(m), [RAJ]);
  });

  it("a thread belongs to every mailbox of its messages", () => {
    const thread = [msg({ from: CUSTOMER, to: [NOMU], deliveredTo: [NOMU, GMAIL] }), msg({ from: NOMU, to: [CUSTOMER] }), msg({ from: CUSTOMER, to: [NOMU, CHACHA] })];
    assert.deepEqual(threadMailboxes(thread, IDS), [CHACHA, NOMU]);
  });

  it("Odeslané of a mailbox holds only what that address sent", () => {
    const m = msg({ from: RAJ, to: [GMAIL] });
    assert.ok(messageInMailbox(m, box(RAJ), IDS, true));
    assert.ok(!messageInMailbox(m, box(GMAIL), IDS, true));
  });
});

describe("unread counts", () => {
  it("copies of my own sent mail are not unread news", () => {
    assert.ok(!countsAsUnread(msg({ from: RAJ, to: [RAJ], deliveredTo: [RAJ, GMAIL] }), IDS));
    assert.ok(!countsAsUnread(msg({ from: NOMU, to: [CUSTOMER] }), IDS));
  });
  it("mail of others is", () => {
    assert.ok(countsAsUnread(msg({ from: CUSTOMER, to: [NOMU] }), IDS));
  });
  it("mail I sent from one of my addresses to another one is", () => {
    assert.ok(countsAsUnread(msg({ from: RAJ, to: [GMAIL] }), IDS));
    assert.ok(countsAsUnread(msg({ from: GMAIL, to: [CUSTOMER], cc: [CHACHA] }), IDS));
  });
});

/* ───────────────────── exhaustive: every combination of addresses ───────────────────── */

/** Every message built from my addresses, a customer and a list address in every header. */
function* allMessages(): Generator<MsgAddrs> {
  const people = [...IDS.map((i) => i.email), CUSTOMER];
  const subsets = (xs: string[], max: number): string[][] => {
    const out: string[][] = [[]];
    for (const x of xs) for (const s of [...out]) if (s.length < max) out.push([...s, x]);
    return out;
  };
  const recips = subsets([...people, "list@firma.cz"], 2);
  const delivered = [[], [GMAIL], ...IDS.filter((i) => !i.isPrimary).map((i) => [i.email, GMAIL])];
  for (const from of [...people, "news@shop.cz"])
    for (const to of recips)
      for (const cc of [[], [CHACHA], [GMAIL], [CUSTOMER]])
        for (const bcc of [[], [GMAIL], [RAJ]])
          for (const deliveredTo of delivered) yield { from, to, cc, bcc, deliveredTo };
}

describe("for every possible combination of addresses", () => {
  const all = [...allMessages()];

  it(`no e-mail is lost: each of ${all.length} messages belongs to at least one mailbox`, () => {
    for (const m of all) assert.ok(boxesOf(m).length > 0, `lost: ${JSON.stringify(m)}`);
  });

  it("an e-mail is never shown under a mailbox that has nothing to do with it", () => {
    for (const m of all) {
      for (const b of boxesOf(m)) {
        const named = [m.from, ...m.to, ...m.cc, ...(m.bcc ?? []), ...m.deliveredTo].some((a) => a.toLowerCase() === b);
        const fallback = b === GMAIL && !IDS.some((i) => !i.isPrimary && messageInMailbox(m, i, IDS));
        assert.ok(named || fallback, `${b} has nothing to do with ${JSON.stringify(m)}`);
      }
    }
  });

  it("mail named explicitly to or from a mailbox always shows there", () => {
    for (const m of all)
      for (const i of IDS) {
        const explicit = [m.from, ...m.to, ...m.cc, ...(m.bcc ?? [])].some((a) => a.toLowerCase() === i.email);
        if (explicit) assert.ok(boxesOf(m).includes(i.email), `${i.email} missing for ${JSON.stringify(m)}`);
      }
  });

  it("the Gmail query of every mailbox selects exactly the same mail as the rules", () => {
    for (const i of IDS)
      for (const sentOnly of [false, true]) {
        const q = mailboxQuery(i, IDS, sentOnly);
        for (const m of all) assert.equal(matches(q, m), messageInMailbox(m, i, IDS, sentOnly), `${q}\n${JSON.stringify(m)}`);
      }
  });

  it("the Gmail unread query selects exactly the same mail as the rules", () => {
    const q = unreadQuery(IDS);
    for (const m of all) {
      assert.equal(matches(q, { ...m, unread: true }), countsAsUnread(m, IDS), `${q}\n${JSON.stringify(m)}`);
      assert.equal(matches(q, { ...m, unread: false }), false);
    }
  });

  it("works with only the Gmail address (no aliases) too", () => {
    const only = [{ email: GMAIL, isPrimary: true }];
    for (const m of all.slice(0, 2000)) {
      assert.equal(matches(mailboxQuery(only[0], only), m), messageInMailbox(m, only[0], only));
      assert.ok(messageInMailbox(m, only[0], only), "the only mailbox holds all mail");
    }
  });
});
