/** zkous_st (results, plan), predm_st2 (enrolled courses), grupicek (interim results). */
import { czDate, dom, headerTable, intOrNull, linkParams, norm, text, type Parsed } from "./dom";

export const STUDY_PARSER_VERSION = 1;

export type Result = {
  year: string | null;
  semester: string | null;
  courseCode: string;
  title: string;
  examType: string | null;
  attempt: number | null;
  grade: string | null;
  date: string | null;
  examiner: string | null;
  credits: number | null;
  obligation: string | null;
  passed: boolean;
};

const PASS = /^(1|2|3|A|B|C|D|E|Z|S|splněno|ano|výborně|velmi dobře|dobře|započteno)$/i;

export function isPassingGrade(g: string | null | undefined) {
  return !!g && PASS.test(g.trim());
}

const OBLIGATION: Record<string, string> = { povinny: "P", "povinne volitelny": "PV", volitelny: "V", p: "P", pv: "PV", v: "V" };
export const obligationCode = (t: string | undefined | null) => (t ? (OBLIGATION[norm(t)] ?? null) : null);

/** zkous_st?do=prehled: one table per academic year (caption "2026/2027"). */
export function parseResults(html: string): Parsed<Result[]> {
  const t = headerTable(
    dom(html),
    {
      code: ["kód"],
      title: ["název"],
      examType: ["typ examinace", "examinace"],
      attempt: ["pokus"],
      grade: ["výsl.", "výsledek", "známka", "hodnocení"],
      date: ["datum"],
      examiner: ["zkoušející"],
      credits: ["kredity", "kr."],
      obligation: ["typ"],
      passedTotal: ["splněno (celkem)"],
      passedSem: ["splněno (za sem)"],
      year: ["rok"],
      semester: ["semestr"],
      winter: ["zimní"],
      summer: ["letní"],
    },
    ["code", "grade"],
  );
  let year: string | null = null;
  let semester: string | null = null;
  const data: Result[] = [];
  for (const r of t.data) {
    const capYear = /(\d{4}\/\d{4})/.exec(r.caption)?.[1];
    if (!r.cells.code) {
      // group row "2026/2027 – zimní semestr"
      const g = r.raw.map((c) => c.text).join(" ");
      const y = /(\d{4}\/\d{4})/.exec(g)?.[1];
      if (y) year = y;
      if (/zimn/i.test(g)) semester = "ZS";
      else if (/letn/i.test(g)) semester = "LS";
      continue;
    }
    const c = r.cells;
    const code = c.code.text;
    if (!code || !/[A-Z]/.test(code) || /celkem|součet|průměr/i.test(code)) continue;
    const g = c.grade?.text?.trim();
    const grade = g && g !== "-" && g !== "—" ? g : null;
    const passedText = norm(c.passedTotal?.text ?? c.passedSem?.text ?? "");
    data.push({
      year: c.year?.text || capYear || year,
      // the Zimní / Letní columns hold a check icon in the semester the course is taught
      semester: c.semester?.text || (c.winter?.el.querySelector("img") ? "ZS" : c.summer?.el.querySelector("img") ? "LS" : semester),
      courseCode: code,
      title: c.title?.text ?? code,
      examType: c.examType?.text || null,
      attempt: intOrNull(c.attempt?.text),
      grade,
      date: czDate(c.date?.text)?.slice(0, 10) ?? null,
      examiner: c.examiner?.text || null,
      credits: intOrNull(c.credits?.text),
      obligation: obligationCode(c.obligation?.text),
      passed: passedText ? passedText.startsWith("splneno") : isPassingGrade(grade),
    });
  }
  return { data, warnings: t.warnings };
}

export type PlanCourse = {
  code: string;
  title: string;
  credits: number | null;
  obligation: string | null;
  recommendedYear: string | null;
  semester: string | null;
  completion: string | null;
  fulfilled: boolean;
  group: string | null;
  capacity?: string | null;
};

export type PlanGroup = { name: string; minCredits: number | null; earned: number | null; courses: PlanCourse[] };

/** Study plan (`studijni_plan` / `prehled_plneni_planu` / `zapis_plan`): groups are the spanned rows. */
export function parsePlan(html: string): Parsed<PlanGroup[]> {
  const t = headerTable(
    dom(html),
    {
      code: ["kód"],
      title: ["název"],
      semester: ["semestr"],
      hours: ["rozsah"],
      completion: ["zakončení", "examinace"],
      credits: ["kredity", "kr.", "kredity/body"],
      obligation: ["typ", "povinnost"],
      recommendedYear: ["doporučený ročník", "ročník"],
      start: ["začátek"],
      fulfilled: ["plnění", "splněno", "stav"],
      capacity: ["kapacita", "zapsáno"],
    },
    ["code"],
  );
  const groups: PlanGroup[] = [];
  let cur: PlanGroup | null = null;
  for (const r of t.data) {
    if (!r.cells.code || !/[A-Z]{2,}/.test(r.cells.code.text)) {
      const name = r.raw.map((c) => c.text).filter(Boolean).join(" ");
      if (!name) continue;
      const min = /minimum pro splnění skupiny:\s*(\d+)/i.exec(name) ?? /min(?:imum|\.)?\D{0,12}(\d+)\s*kr/i.exec(name);
      cur = { name: name.replace(/\s*\((minimum|min\.).*\)\s*$/i, "").replace(/\s*\(.*kred.*\)\s*$/i, ""), minCredits: min ? Number(min[1]) : null, earned: null, courses: [] };
      groups.push(cur);
      continue;
    }
    if (!cur) {
      cur = { name: "Předměty", minCredits: null, earned: null, courses: [] };
      groups.push(cur);
    }
    const c = r.cells;
    const fulfilledText = norm(c.fulfilled?.text ?? "");
    cur.courses.push({
      code: c.code.text,
      title: c.title?.text ?? c.code.text,
      credits: intOrNull(c.credits?.text),
      obligation: obligationCode(c.obligation?.text) ?? (c.obligation?.text || null),
      recommendedYear: c.recommendedYear?.text || null,
      semester: c.semester?.text || c.start?.text || null,
      completion: c.completion?.text || null,
      fulfilled: /splnen|ano|^s$|^z$|^\d$/.test(fulfilledText) && !/nesplnen/.test(fulfilledText),
      group: cur.name,
      capacity: c.capacity?.text || null,
    });
  }
  for (const g of groups) g.earned = g.courses.filter((c) => c.fulfilled).reduce((s, c) => s + (c.credits ?? 0), 0);
  return { data: groups.filter((g) => g.courses.length), warnings: t.warnings };
}

export type EnrolledCourse = { code: string; title: string; semester: string | null; credits: number | null; hours: string | null; completion: string | null; obligation: string | null; tickets: string[] };

/** predm_st2?do=zapsane: header in 3 rows (Kredity zim./let., Rozsah zim./let.). */
export function parseEnrolled(html: string): Parsed<EnrolledCourse[]> {
  const t = headerTable(
    dom(html),
    {
      code: ["kód"],
      title: ["název"],
      semester: ["semestr"],
      credits: ["počet", "kredity", "kr."],
      hours: ["rozsah"],
      completion: ["zakončení", "examinace"],
      obligation: ["typ", "povinnost"],
      faculty: ["fakulta"],
      tickets: ["rozvrh", "lístky"],
    },
    ["code", "title"],
  );
  const data = t.data
    .filter((r) => r.cells.code && /^[A-Z][A-Z0-9]{3,}$/.test(r.cells.code.text))
    .map((r) => {
      const c = r.cells;
      // "2/0 KZ" = hours + completion
      const rz = /^(\d+\/\d+)\s*(.*)$/.exec(c.hours?.text ?? "");
      return {
        code: c.code.text,
        title: c.title?.text ?? c.code.text,
        semester: c.semester?.text || null,
        credits: intOrNull(c.credits?.text),
        hours: rz?.[1] ?? (c.hours?.text || null),
        completion: c.completion?.text || rz?.[2] || null,
        obligation: obligationCode(c.obligation?.text) ?? (c.obligation?.text || null),
        tickets: [...(c.tickets?.text ?? "").matchAll(/\b(\d{2}[a-z][A-Za-z0-9]+[pxs]\d+)\b/g)].map((m) => m[1]),
      };
    });
  return { data, warnings: t.warnings };
}

export type InterimGroup = { id: string; year: string | null; code: string | null; title: string; when: string | null; note: string | null };

export function parseInterimGroups(html: string): Parsed<InterimGroup[]> {
  const t = headerTable(dom(html), { year: ["rok"], code: ["kód"], kind: ["typ"], title: ["název"], when: ["kdy", "kde"], note: ["poznámka"] }, ["title"]);
  const data: InterimGroup[] = [];
  for (const r of t.data) {
    const link = r.raw.flatMap((c) => c.links).find((l) => /id_skupiny=/.test(l.href));
    const id = link ? linkParams(link.href).id_skupiny : undefined;
    if (!id) continue;
    data.push({ id, year: r.cells.year?.text || null, code: r.cells.code?.text || null, title: r.cells.title?.text || link!.text, when: r.cells.when?.text || null, note: r.cells.note?.text || null });
  }
  return { data, warnings: t.warnings };
}

export type InterimResult = { label: string; value: string };

/** Points / partial results of one group: every non-empty label:value cell pair in the student's row. */
export function parseInterimResults(html: string): Parsed<InterimResult[]> {
  const root = dom(html);
  const out: InterimResult[] = [];
  for (const table of root.querySelectorAll("table")) {
    const rows = table.querySelectorAll("tr");
    if (rows.length < 2) continue;
    const head = rows[0].querySelectorAll("th, td").map((h) => text(h));
    const body = rows.slice(1).find((r) => r.querySelectorAll("td").length === head.length);
    if (!body || head.length < 2) continue;
    body.querySelectorAll("td").forEach((td, i) => {
      const v = text(td);
      if (v && head[i] && !/jméno|příjmení|login|číslo/i.test(head[i])) out.push({ label: head[i], value: v });
    });
    if (out.length) break;
  }
  return { data: out, warnings: out.length ? [] : ["mezivýsledky nenalezeny"] };
}
