/**
 * Shared helpers for the pure SIS parsers: DOM, forms, header-mapped tables and Czech dates.
 * Tables are read by their header text, not by column position, so a reordered or added column in
 * SIS doesn't break anything; a missing expected column only adds a warning.
 */
import { parse, type HTMLElement } from "node-html-parser";

export type Parsed<T> = { data: T; warnings: string[] };

export function dom(html: string) {
  return parse(html, { lowerCaseTagName: true, comment: false, blockTextElements: { script: false, style: false, noscript: false, pre: true } });
}

export const clean = (s: string | undefined | null) =>
  (s ?? "")
    .replace(/&nbsp;| /g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();

export const text = (el: HTMLElement | null | undefined) => clean(el?.textContent);

/** Lowercase, no diacritics – for matching header labels. */
export const norm = (s: string) =>
  clean(s)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

/** The 32-char SIS session id from any link or URL in the page. */
export function findSisId(html: string) {
  return /[?&;]id=([0-9a-f]{32})\b/.exec(html)?.[1];
}

export function isLoggedOut(html: string, url: string) {
  if (/\/login\.php|cas\.cuni\.cz\/cas\/login/.test(url)) return true;
  if (/Neoprávněný přístup|neplatné přihlašovací údaje|předchozí přihlášení bylo ukončeno|Vaše přihlášení vypršelo/i.test(html)) return true;
  return !/logoff\.php|odhl[aá]sit/i.test(html);
}

export type Form = { action: string; method: string; fields: Record<string, string> };

/** All forms with their hidden/text/select defaults (no file inputs, no unchecked checkboxes). */
export function forms(root: HTMLElement): Form[] {
  return root.querySelectorAll("form").map((f) => {
    const fields: Record<string, string> = {};
    for (const i of f.querySelectorAll("input")) {
      const name = i.getAttribute("name");
      const type = (i.getAttribute("type") ?? "text").toLowerCase();
      if (!name || type === "file" || type === "submit" || type === "button" || type === "image") continue;
      if ((type === "checkbox" || type === "radio") && !i.hasAttribute("checked")) continue;
      fields[name] = i.getAttribute("value") ?? "";
    }
    for (const s of f.querySelectorAll("select")) {
      const name = s.getAttribute("name");
      if (!name) continue;
      const opt = s.querySelector("option[selected]") ?? s.querySelector("option");
      fields[name] = opt?.getAttribute("value") ?? text(opt);
    }
    return { action: f.getAttribute("action") ?? "", method: (f.getAttribute("method") ?? "get").toLowerCase(), fields };
  });
}

export type Cell = { text: string; links: { href: string; text: string }[]; el: HTMLElement };
/** `caption`: text of the rows above the header (e.g. "2026/2027" when SIS renders one table per year). */
export type TableRow = { cells: Record<string, Cell>; raw: Cell[]; el: HTMLElement; caption: string };

function cell(el: HTMLElement): Cell {
  return { text: text(el), el, links: el.querySelectorAll("a").map((a) => ({ href: a.getAttribute("href") ?? "", text: text(a) })) };
}

const directCells = (tr: HTMLElement) => tr.querySelectorAll("th, td").filter((c) => c.parentNode === tr);

/** Cells expanded by colspan, so header slots and data slots line up in multi-row SIS headers. */
function slots(tr: HTMLElement) {
  const out: HTMLElement[] = [];
  for (const c of directCells(tr)) {
    const span = Math.max(1, Math.min(20, Number(c.getAttribute("colspan")) || 1));
    for (let i = 0; i < span; i++) out.push(c);
  }
  return out;
}

/**
 * Finds the table(s) whose header matches the most of `columns` (key → header substrings, compared
 * without diacritics) and returns their body rows keyed by column key. When SIS renders the same
 * table several times (one per year), all of them are returned, each row with its `caption`.
 * A column spanning several slots (Kredity zim./let.) yields its first non-empty slot.
 * Spanned/section rows (one cell) are returned with `cells` empty and the text in `raw`.
 */
export function headerTable(root: HTMLElement, columns: Record<string, string[]>, required: string[] = []): Parsed<TableRow[]> {
  const warnings: string[] = [];
  type Hit = { table: HTMLElement; map: Record<string, number[]>; headerRow: HTMLElement; score: number };
  const hits: Hit[] = [];
  for (const table of root.querySelectorAll("table")) {
    if (table.querySelector("table")) continue; // layout table around the page
    if (table.querySelector("select, textarea, input[type=text]")) continue; // filter form
    let best: Hit | null = null;
    for (const hr of table.querySelectorAll("tr").slice(0, 4)) {
      const hs = slots(hr);
      if (hs.length < 2) continue;
      const labels = hs.map((h) => norm(h.textContent));
      const map: Record<string, number[]> = {};
      const taken = new Set<HTMLElement>();
      for (const [key, needles] of Object.entries(columns)) {
        const free = (i: number) => !!labels[i] && !taken.has(hs[i]);
        let idx = labels.findIndex((l, i) => free(i) && needles.some((n) => l === norm(n)));
        if (idx < 0) idx = labels.findIndex((l, i) => free(i) && needles.some((n) => l.includes(norm(n))));
        if (idx < 0) continue;
        taken.add(hs[idx]);
        map[key] = hs.map((h, i) => (h === hs[idx] ? i : -1)).filter((i) => i >= 0);
      }
      const score = Object.keys(map).length;
      if (score >= 2 && (!best || score > best.score)) best = { table, map, headerRow: hr, score };
    }
    if (best) hits.push(best);
  }
  if (!hits.length) return { data: [], warnings: ["tabulka nenalezena"] };
  const top = Math.max(...hits.map((h) => h.score));
  const chosen = hits.filter((h) => h.score === top);
  for (const r of required) if (!(r in chosen[0].map)) warnings.push(`chybí sloupec ${r}`);
  const out: TableRow[] = [];
  for (const hit of chosen) {
    let past = false;
    const above: string[] = [];
    for (const tr of hit.table.querySelectorAll("tr")) {
      if (tr === hit.headerRow) {
        past = true;
        continue;
      }
      if (tr.closest("table") !== hit.table) continue;
      if (!past) {
        above.push(text(tr));
        continue;
      }
      const tds = tr.querySelectorAll("td").filter((td) => td.parentNode === tr);
      if (!tds.length || /\bhead\d+\b/.test(tr.getAttribute("class") ?? "") && tds.every((td) => !text(td))) continue;
      const raw = tds.map(cell);
      const sl = slots(tr).map(cell);
      const cells: Record<string, Cell> = {};
      if (tds.length > 1)
        for (const [key, idxs] of Object.entries(hit.map)) {
          const c = idxs.map((i) => sl[i]).find((x) => x?.text) ?? sl[idxs[0]];
          if (c) cells[key] = c;
        }
      out.push({ cells, raw, el: tr, caption: above.filter(Boolean).join(" ") });
    }
  }
  return { data: out, warnings };
}

/** Label → value pairs from a two-column detail table (`<th>Kapacita:</th><td>90</td>`). */
export function detailPairs(root: HTMLElement): Record<string, string> {
  const out: Record<string, string> = {};
  for (const tr of root.querySelectorAll("tr")) {
    if (tr.querySelector("table")) continue;
    const c = tr.querySelectorAll("th, td").filter((x) => x.parentNode === tr);
    if (c.length < 2) continue;
    const label = norm(c[0].textContent).replace(/\s*:$/, "").trim();
    if (!label || label.length > 60) continue;
    const value = text(c[1]);
    if (value && !(label in out)) out[label] = value;
  }
  return out;
}

export const pick = (pairs: Record<string, string>, ...labels: string[]) => {
  for (const l of labels) {
    const k = Object.keys(pairs).find((x) => x === norm(l) || x.startsWith(norm(l)));
    if (k) return pairs[k];
  }
  return undefined;
};

export function intOrNull(s: string | undefined) {
  const m = /-?\d+/.exec(s ?? "");
  return m ? Number(m[0]) : null;
}

/** Query params of a link (relative or absolute). */
export function linkParams(href: string): Record<string, string> {
  try {
    const u = new URL(href.replace(/&amp;/g, "&"), "https://is.cuni.cz/studium/");
    return Object.fromEntries(u.searchParams.entries());
  } catch {
    return {};
  }
}

/**
 * Czech SIS date/time → ISO with Prague offset. Accepts `27.01.2027`, `27. 1. 2027 8:30`,
 * `27.01.2027 08:30`; returns undefined for anything else.
 */
export function czDate(s: string | undefined): string | undefined {
  const m = /(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})(?:\D+(\d{1,2}):(\d{2}))?/.exec(s ?? "");
  if (!m) return undefined;
  const [, d, mo, y, h, mi] = m;
  return pragueIso(Number(y), Number(mo), Number(d), h ? Number(h) : 0, mi ? Number(mi) : 0);
}

/** Wall-clock time in Europe/Prague → ISO UTC string. */
export function pragueIso(y: number, mo: number, d: number, h = 0, mi = 0) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const offset = pragueOffsetMin(new Date(guess));
  let t = guess - offset * 60_000;
  const off2 = pragueOffsetMin(new Date(t));
  if (off2 !== offset) t = guess - off2 * 60_000;
  return new Date(t).toISOString();
}

function pragueOffsetMin(d: Date) {
  const s = d.toLocaleString("en-US", { timeZone: "Europe/Prague", timeZoneName: "longOffset" });
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(s);
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 60;
}
