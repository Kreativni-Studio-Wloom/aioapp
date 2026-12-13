/** Public pages (course detail, search, harmonogram), iCal token, profile, and a generic table for agenda pages. */
import { clean, czDate, detailPairs, dom, headerTable, norm, pick, text, type Parsed } from "./dom";

export const MISC_PARSER_VERSION = 1;

/* ── predmety: course detail (public) ── */

export type CourseDetail = {
  code: string;
  title: string;
  titleEn?: string;
  faculty?: string;
  department?: string;
  semester?: string;
  credits?: string;
  hours?: string;
  capacity?: string;
  language?: string;
  garant?: string;
  teachers?: string;
  incompatible?: string;
  interchangeable?: string;
  moodle?: string;
  sections: { title: string; text: string }[];
};

const SECTION_NAMES = ["Anotace", "Podmínky zakončení předmětu", "Podmínky zakončení", "Sylabus", "Literatura", "Výsledky učení", "Vstupní požadavky", "Cíl předmětu", "Metody výuky"];

export function parseCourseDetail(html: string, code: string): Parsed<CourseDetail> {
  const root = dom(html);
  const p = detailPairs(root);
  const warnings: string[] = [];
  const heading = text(root.querySelector("h1, .form_div_title, .nadpis"));
  const title = heading.replace(new RegExp(`\\s*-?\\s*${code}\\s*$`), "").replace(/^Předmět,\s*/i, "") || pick(p, "název") || code;
  // sections: <table class="tab1"><tr class="head3">…<b>Anotace</b>…</tr><tr><td><div id="pamela_A_CZE">…</div><div id="pamela_A_ENG">…
  const sections: CourseDetail["sections"] = [];
  for (const head of root.querySelectorAll("tr.head3")) {
    const title = text(head.querySelector("b"));
    const table = head.closest("table");
    if (!title || !table) continue;
    const bodies = table.querySelectorAll("div").filter((d) => /^pamela_\w+_(CZE|ENG)$/.test(d.getAttribute("id") ?? ""));
    const pickBody = bodies.find((d) => d.getAttribute("id")!.endsWith("_CZE") && text(d)) ?? bodies.find((d) => text(d));
    if (!pickBody) continue;
    for (const meta of pickBody.querySelectorAll("div")) if (/Poslední úprava/.test(meta.textContent)) meta.remove();
    const body = htmlToText(pickBody.innerHTML);
    if (body.length > 3 && !sections.some((x) => x.title === title)) sections.push({ title, text: body });
  }
  // older layout fallback: a titled block
  if (!sections.length)
    for (const name of SECTION_NAMES)
      for (const blk of root.querySelectorAll(".form_div, fieldset")) {
        const titleEl = blk.querySelector(".form_div_title, legend, h2, h3, b, strong");
        if (!titleEl || !norm(text(titleEl)).startsWith(norm(name))) continue;
        const body = htmlToText(blk.innerHTML.replace(titleEl.outerHTML, ""));
        if (body.length > 3) {
          sections.push({ title: name, text: body });
          break;
        }
      }
  if (!sections.length) warnings.push("žádné sekce (anotace, sylabus…)");
  const moodleHref = root.querySelectorAll("a").map((a) => a.getAttribute("href") ?? "").find((h) => /dl\.cuni\.cz|moodle/i.test(h));
  const moodle = moodleHref ? new URL(moodleHref.replace(/&amp;/g, "&"), "https://is.cuni.cz/studium/predmety/").toString() : undefined;
  return {
    data: {
      code,
      title,
      titleEn: pick(p, "anglický název"),
      faculty: pick(p, "fakulta"),
      department: pick(p, "zajišťuje"),
      semester: pick(p, "semestr"),
      credits: pick(p, "e-kredity", "počet kreditů", "kredity"),
      hours: pick(p, "rozsah, examinace", "rozsah"),
      capacity: pick(p, "kapacita", "počet míst"),
      language: pick(p, "jazyk výuky", "jazyk"),
      garant: pick(p, "garant"),
      teachers: pick(p, "vyučující"),
      incompatible: pick(p, "neslučitelnost"),
      interchangeable: pick(p, "záměnnost"),
      moodle,
      sections,
    },
    warnings,
  };
}

/** Readable plain text with paragraph breaks, no markup (safe to render as text). */
export function htmlToText(html: string) {
  return clean(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<(br|\/p|\/div|\/li|\/h\d)[^>]*>/gi, " ¶¶ ")
      .replace(/<li[^>]*>/gi, " ¶¶ • ")
      .replace(/<[^>]+>/g, " "),
  )
    .split(/\s*¶¶\s*/)
    .filter(Boolean)
    .join("\n");
}

export type CourseHit = { code: string; title: string; faculty: string | null; semester: string | null };

export function parseCourseSearch(html: string): Parsed<CourseHit[]> {
  const t = headerTable(dom(html), { code: ["kód"], title: ["název"], faculty: ["fakulta", "katedra"], semester: ["semestr"] }, ["code"]);
  return {
    data: t.data
      .filter((r) => r.cells.code?.text)
      .map((r) => ({ code: r.cells.code.text, title: r.cells.title?.text ?? r.cells.code.text, faculty: r.cells.faculty?.text || null, semester: r.cells.semester?.text || null })),
    warnings: t.warnings,
  };
}

/* ── harmonogram (public) ── */

export type Deadline = { from: string | null; to: string | null; title: string; faculty: string | null; note: string | null };

export function parseHarmonogram(html: string): Parsed<Deadline[]> {
  const t = headerTable(dom(html), { from: ["od", "začátek"], to: ["do", "konec"], title: ["název", "událost", "akce"], faculty: ["fakulta"], note: ["poznámka"] }, ["title"]);
  return {
    data: t.data
      .filter((r) => r.cells.title?.text)
      .map((r) => ({ from: czDate(r.cells.from?.text) ?? null, to: czDate(r.cells.to?.text) ?? null, title: r.cells.title.text, faculty: r.cells.faculty?.text || null, note: r.cells.note?.text || null })),
    warnings: t.warnings,
  };
}

/** harmonogram?do=exporty → the iCal token (same token for all feed types). */
export function parseIcalToken(html: string) {
  return /ical\.php\?[^"'\s]*token=([0-9a-f]{32})/i.exec(html.replace(/&amp;/g, "&"))?.[1];
}

/* ── omne: only non-sensitive study info (no birth number, addresses, card numbers) ── */

export type StudyInfo = { name?: string; faculty?: string; program?: string; plan?: string; field?: string; year?: string; form?: string; state?: string; enrolledSince?: string; maxStudyUntil?: string; emails?: string };

export function parseStudyInfo(html: string): Parsed<StudyInfo> {
  const p = detailPairs(dom(html));
  const data: StudyInfo = {
    name: pick(p, "jméno", "příjmení a jméno"),
    faculty: pick(p, "fakulta"),
    program: pick(p, "studijní program", "program"),
    plan: pick(p, "studijní plán", "plán"),
    field: pick(p, "obor"),
    year: pick(p, "ročník"),
    form: pick(p, "forma studia", "druh a forma"),
    state: pick(p, "stav studia", "stav"),
    enrolledSince: pick(p, "datum zápisu"),
    maxStudyUntil: pick(p, "maximální doba studia", "max. doba"),
  };
  return { data: Object.fromEntries(Object.entries(data).filter(([, v]) => v)) as StudyInfo, warnings: data.faculty ? [] : ["údaje o studiu nenalezeny"] };
}

export const studyLabel = (s: StudyInfo) => [s.faculty, s.field ?? s.program, s.year ? `${s.year}. ročník`.replace(/\.\.\s/, ". ") : undefined].filter(Boolean).join(", ");

/* ── generic table (agenda pages: requests, fees, stipends, documents, notice board, SZZ, theses…) ── */

export type GenericTable = { headers: string[]; rows: { cells: string[]; links: { text: string; href: string }[] }[] };

/**
 * The data table of a page (header row `tr.head1` or `<th>`s, no form controls), as plain strings.
 * Returns the headers even when the table has no rows yet. Links are SIS paths (for the PDF proxy).
 */
export function parseGenericTable(html: string): Parsed<GenericTable> {
  const root = dom(html);
  let best: (GenericTable & { score: number }) | null = null;
  for (const table of root.querySelectorAll("table")) {
    if (table.querySelector("table") || table.querySelector("select, textarea, input[type=text]")) continue;
    const cls = table.getAttribute("class") ?? "";
    if (/menu|tab2|warning/.test(cls) || table.getAttribute("id") === "foot") continue;
    const trs = table.querySelectorAll("tr");
    const hi = trs.findIndex((tr, i) => i < 3 && (/head1/.test(tr.getAttribute("class") ?? "") || tr.querySelectorAll("th").length > 1));
    if (hi < 0) continue;
    const headers = trs[hi].querySelectorAll("th, td").map(text);
    if (headers.filter(Boolean).length < 2) continue;
    const rows = trs
      .slice(hi + 1)
      .filter((tr) => /row\d/.test(tr.getAttribute("class") ?? "") || !/head/.test(tr.getAttribute("class") ?? ""))
      .map((tr) => ({
        cells: tr.querySelectorAll("td").map(text),
        links: tr
          .querySelectorAll("a")
          .map((a) => ({ text: text(a), href: a.getAttribute("href") ?? "" }))
          .filter((l) => l.href && !l.href.startsWith("javascript") && !/[?&]do=x/.test(l.href) && !/bookmarks/.test(l.href)),
      }))
      .filter((r) => r.cells.some(Boolean));
    const score = headers.filter(Boolean).length + rows.length * 2;
    if (!best || score > best.score) best = { headers, rows, score };
  }
  return best ? { data: { headers: best.headers, rows: best.rows }, warnings: [] } : { data: { headers: [], rows: [] }, warnings: ["tabulka nenalezena"] };
}

/* ── home page: news ── */

export type NewsItem = { title: string; text: string; date: string | null };

/** Home page: grey label "Aktuality" followed by a box of <p><strong>TITLE</strong></p><p>text</p>. */
export function parseNews(html: string): Parsed<NewsItem[]> {
  const root = dom(html);
  const items: NewsItem[] = [];
  const label = root.querySelectorAll("div").find((d) => text(d) === "Aktuality");
  const box = label?.nextElementSibling;
  if (box) {
    let cur: NewsItem | null = null;
    for (const p of box.querySelectorAll("p, li")) {
      const strong = p.querySelector("strong, b");
      if (strong && text(strong) === text(p)) {
        cur = { title: text(p), text: "", date: null };
        items.push(cur);
      } else if (text(p)) {
        if (!cur) items.push((cur = { title: text(p).slice(0, 80), text: "", date: null }));
        cur.text = [cur.text, text(p)].filter(Boolean).join(" ");
      }
    }
    for (const it of items) it.date = czDate(it.text)?.slice(0, 10) ?? null;
  }
  return { data: items.slice(0, 20), warnings: label ? [] : ["aktuality nenalezeny"] };
}

/** Link of a SIS page that stays inside SIS and is not an action (`do=x…`). */
export function safeSisLink(href: string) {
  return !!sisDocTarget(href, null);
}

/** SIS modules whose documents (PDF) the proxy may download. */
export const DOC_MODULES = ["stev_tisky", "zkous_st", "omne", "prezkumy_st", "wstip_st", "szz_st", "dipl_st", "nastenka"];

/**
 * The one parse of a SIS link used both for the check and for the request, so the two can never
 * disagree: same-host `/studium/<module>/…`, plain unique parameter names, no `do=x…` action, never
 * `loginy`/LDAP. `modules` limits the module (null = any SIS module). Returns null when unsafe.
 */
export function sisDocTarget(href: string, modules: readonly string[] | null = DOC_MODULES): { path: string; params: Record<string, string> } | null {
  if (!href || /^\s*(javascript|mailto|data):/i.test(href)) return null;
  let u: URL;
  try {
    u = new URL(href.replace(/&amp;/g, "&"), "https://is.cuni.cz/studium/stev_tisky/");
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.hostname !== "is.cuni.cz" || u.port || u.username || u.password) return null;
  const m = /^\/studium\/([a-z0-9_]+)\/[a-z0-9_]+\.php$/i.exec(u.pathname);
  if (!m || /loginy|ldap/i.test(u.pathname) || (modules && !modules.includes(m[1]))) return null;
  const params: Record<string, string> = {};
  for (const [k, v] of u.searchParams) {
    if (!/^[A-Za-z0-9_]+$/.test(k) || k in params) return null; // `amp;do`, duplicates, …
    if (k.toLowerCase() === "do" && /^x/i.test(v.trim())) return null;
    if (/loginy|ldap/i.test(v)) return null;
    if (k !== "id") params[k] = v;
  }
  return { path: u.pathname.replace(/^\/studium\//, ""), params };
}
