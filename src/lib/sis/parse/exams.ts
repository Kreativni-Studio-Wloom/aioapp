/** term_st2: my terms (`zapsane`), available terms (`zapsat`) and a term detail (`sub=detail`). */
import { czDate, detailPairs, dom, headerTable, intOrNull, linkParams, pick, type Parsed, type TableRow } from "./dom";

export const EXAMS_PARSER_VERSION = 1;

export type ExamTerm = {
  ztid: string;
  courseCode: string | null;
  courseTitle: string;
  type: string | null;
  start: string | null;
  room: string | null;
  examiner: string | null;
  capacity: number | null;
  enrolled: number | null;
  deregisterUntil: string | null;
  registerUntil: string | null;
  registerFrom: string | null;
  note: string | null;
  registered: boolean;
  /** action links SIS offers on this row: xzapsat / xskrt / xhlidat with their params */
  actions: Record<string, Record<string, string>>;
};

const COLS = {
  code: ["kód", "kod predmetu"],
  title: ["název", "předmět"],
  type: ["typ"],
  date: ["datum", "termín", "kdy"],
  time: ["čas", "hodina", "od"],
  room: ["místnost", "místo", "učebna"],
  building: ["budova"],
  examiner: ["učitel", "zkoušející", "vyučující", "examinátor"],
  garant: ["garant termínu", "garant"],
  capacity: ["kapacita", "limit", "max"],
  enrolled: ["přihlášeno", "obsazeno", "počet"],
  deregister: ["odhlásit do", "odhlášení do"],
  register: ["zápis do", "přihlásit do", "přihlašování do"],
  year: ["rok"],
  semester: ["semestr"],
  registerFrom: ["zápis od", "přihlašování od"],
  note: ["poznámka", "info"],
};

/** SIS writes the type in words in lists ("klasif. zápočet"); store the short code used everywhere else. */
export function examTypeCode(t: string | undefined | null) {
  const v = (t ?? "").trim().toLowerCase();
  if (!v) return null;
  if (/^(zk|zkouška)$/.test(v)) return "Zk";
  if (/klasif|^kz$/.test(v)) return "KZ";
  if (/^(z|zápočet)(\/|$)/.test(v)) return "Z"; // "zápočet/kolokvium" is a zápočet
  if (/kolokvium|^kv$/.test(v)) return "Kv";
  return t!.trim();
}

function rowToTerm(r: TableRow, registeredByDefault: boolean): ExamTerm | null {
  const actions: ExamTerm["actions"] = {};
  let ztid: string | undefined;
  for (const c of r.raw)
    for (const l of c.links) {
      const p = linkParams(l.href);
      if (p.ztid) ztid ??= p.ztid;
      if (p.do && /^x(zapsat|skrt|hlidat)/.test(p.do)) actions[p.do] = p;
    }
  if (!ztid) {
    const m = /ztid[=_](\d+)/.exec(r.el.toString());
    ztid = m?.[1];
  }
  if (!ztid) return null;
  const c = r.cells;
  const cap = c.capacity?.text ?? "";
  // "88/90" in one column, or separate columns
  const pair = /(\d+)\s*\/\s*(\d+)/.exec(cap) ?? /(\d+)\s*\/\s*(\d+)/.exec(c.enrolled?.text ?? "");
  const date = [c.date?.text, c.time?.text].filter(Boolean).join(" ");
  const codeFromLink = r.raw.flatMap((x) => x.links).map((l) => linkParams(l.href).kod ?? linkParams(l.href).povinn).find(Boolean);
  const code = c.code?.text || codeFromLink || /\(([A-Z]{2,}[A-Z0-9]*\d{2,})\)/.exec(c.title?.text ?? "")?.[1] || null;
  const title = (c.title?.text || "").replace(/\s*\([A-Z]{2,}[A-Z0-9]*\d{2,}\)\s*$/, "");
  return {
    ztid,
    courseCode: code,
    courseTitle: title,
    type: examTypeCode(c.type?.text),
    start: czDate(date) ?? null,
    room: [c.building?.text, c.room?.text].filter(Boolean).join(" ") || null,
    examiner: c.examiner?.text || null,
    capacity: pair ? Number(pair[2]) : intOrNull(cap),
    enrolled: pair ? Number(pair[1]) : intOrNull(c.enrolled?.text),
    deregisterUntil: czDate(c.deregister?.text) ?? null,
    registerUntil: czDate(c.register?.text) ?? null,
    registerFrom: czDate(c.registerFrom?.text) ?? null,
    note: c.note?.text || null,
    registered: registeredByDefault || "xskrt" in actions,
    actions,
  };
}

function parseList(html: string, registered: boolean): Parsed<ExamTerm[]> {
  const t = headerTable(dom(html), COLS, ["date"]);
  // SIS puts the term's note on its own one-cell row right below the term
  const data: ExamTerm[] = [];
  for (const r of t.data) {
    const term = rowToTerm(r, registered);
    if (term) data.push(term);
    else if (data.length && r.raw.filter((c) => c.text).length === 1) {
      const last = data[data.length - 1];
      last.note = [last.note, r.raw.find((c) => c.text)!.text].filter(Boolean).join(" · ");
    }
  }
  if (!data.length && t.data.length) t.warnings.push("řádky bez ztid");
  return { data, warnings: t.warnings };
}

export const parseMyTerms = (html: string) => parseList(html, true);
export const parseAvailableTerms = (html: string) => parseList(html, false);

export type ExamDetail = Partial<ExamTerm> & { garant?: string; building?: string; address?: string; end?: string | null; subjects?: string };

export function parseTermDetail(html: string, ztid: string): Parsed<ExamDetail> {
  const root = dom(html);
  const p = detailPairs(root);
  const warnings: string[] = [];
  const cap = pick(p, "kapacita", "maximální počet");
  const enrolled = pick(p, "počet přihlášených", "přihlášeno", "obsazeno");
  if (!cap) warnings.push("chybí kapacita");
  const actions: ExamTerm["actions"] = {};
  for (const a of root.querySelectorAll("a")) {
    const q = linkParams(a.getAttribute("href") ?? "");
    if (q.do && /^x(zapsat|skrt|hlidat)/.test(q.do)) actions[q.do] = q;
  }
  const date = pick(p, "datum");
  const time = pick(p, "hodina", "čas", "začátek");
  const endTime = pick(p, "konec");
  // "H215, Hollar, Smetanovo nábřeží 6" → room + address
  const [room, ...addr] = (pick(p, "místnost") ?? "").split(/,\s*/);
  // course name: the "Zkoušené předměty" table (Kód | Fakulta | Jméno …)
  const subj = headerTable(root, { code: ["kód"], name: ["jméno", "název"], faculty: ["fakulta"] }).data.find((r) => r.cells.code?.text);
  return {
    data: {
      ztid,
      courseCode: subj?.cells.code?.text ?? null,
      courseTitle: pick(p, "předmět", "název") ?? subj?.cells.name?.text ?? "",
      start: czDate([date, time].filter(Boolean).join(" ")) ?? null,
      // "Konec" is a date, sometimes with a time; a bare date says nothing about the hour
      end: endTime && /\d:\d/.test(endTime) ? (/\d{4}/.test(endTime) ? czDate(endTime) : czDate(`${date} ${endTime}`)) ?? null : null,
      deregisterUntil: czDate(pick(p, "odhlásit do")) ?? null,
      registerUntil: czDate(pick(p, "zápis do", "přihlásit do")) ?? null,
      registerFrom: czDate(pick(p, "zápis od", "přihlašování od")) ?? null,
      building: pick(p, "budova")?.replace(/^[A-Z0-9]+\s*-\s*/, ""),
      room: room || null,
      address: pick(p, "adresa") ?? (addr.join(", ") || undefined),
      examiner: pick(p, "učitel", "zkoušející") ?? null,
      garant: pick(p, "garant"),
      capacity: intOrNull(cap),
      enrolled: intOrNull(enrolled),
      note: pick(p, "poznámka") ?? null,
      subjects: pick(p, "zkoušené předměty", "předměty"),
      actions,
      registered: "xskrt" in actions,
    },
    warnings,
  };
}
